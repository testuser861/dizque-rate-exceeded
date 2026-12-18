import { latToZ, lngToX, surfaceHeightAtXZ, xToLng, zToLat } from './geo';
import {
  isPedestrianEntity,
  resolvePedWalkSpeed,
  type Pedestrian,
  type PlayerState,
  type RagdollState,
  type UrbanBounds,
  type Vehicle,
  type VehicleKind,
} from './types';

function capturePedWalkSpeed(entity: PlayerState | Pedestrian): void {
  if (
    isPedestrianEntity(entity) &&
    entity.walkSpeed === undefined &&
    entity.state !== 'ko' &&
    Number.isFinite(entity.speed) &&
    entity.speed > 0.1 &&
    entity.speed <= 3.5
  ) {
    entity.walkSpeed = entity.speed;
  }
}

/**
 * 12-node 3D Verlet / Position-Based Dynamics (PBD) articulated ragdoll engine.
 * Every bone (spine, neck/head, upper/lower arms, thighs/shins) is simulated as real
 * 3D mass particles with inverse-mass distance constraints, anatomical knee/elbow/neck
 * limits, and per-node ground, curb, wall, and vehicle collisions.
 */
export const RAGDOLL_NODE_COUNT = 12;

export const RN_PELVIS = 0;
export const RN_SHOULDER_L = 1;
export const RN_SHOULDER_R = 2;
export const RN_HEAD = 3;
export const RN_ELBOW_L = 4;
export const RN_HAND_L = 5;
export const RN_ELBOW_R = 6;
export const RN_HAND_R = 7;
export const RN_KNEE_L = 8;
export const RN_FOOT_L = 9;
export const RN_KNEE_R = 10;
export const RN_FOOT_R = 11;

export const RAGDOLL_GRAVITY = 25.0;
const RAGDOLL_GETUP_DURATION_SEC = 0.72;
const SOLVER_ITERATIONS = 10;

// Inverse masses (1 / kg) per node for realistic momentum transfer & limb inertia
const NODE_INV_MASS = new Float32Array([
  1 / 18.0, // PELVIS
  1 / 12.0, // SHOULDER_L
  1 / 12.0, // SHOULDER_R
  1 / 5.5, // HEAD
  1 / 2.6, // ELBOW_L
  1 / 1.4, // HAND_L
  1 / 2.6, // ELBOW_R
  1 / 1.4, // HAND_R
  1 / 4.8, // KNEE_L
  1 / 2.4, // FOOT_L
  1 / 4.8, // KNEE_R
  1 / 2.4, // FOOT_R
]);

// Collision sphere radii per node (m) so limbs rest cleanly ON TOP of asphalt & curbs
export const RAGDOLL_NODE_RADIUS = new Float32Array([
  0.165, // PELVIS
  0.155, // SHOULDER_L
  0.155, // SHOULDER_R
  0.18, // HEAD
  0.075, // ELBOW_L
  0.072, // HAND_L
  0.075, // ELBOW_R
  0.072, // HAND_R
  0.09, // KNEE_L
  0.08, // FOOT_L
  0.09, // KNEE_R
  0.08, // FOOT_R
]);

// Exact standing anatomical local coordinates in character frame (+X forward, +Y up, +Z right)
const STANDING_LOCAL = new Float32Array([
  0.0, 0.66, 0.0, // 0: PELVIS
  0.0, 1.18, -0.29, // 1: SHOULDER_L
  0.0, 1.18, 0.29, // 2: SHOULDER_R
  0.0, 1.45, 0.0, // 3: HEAD
  0.0, 0.94, -0.29, // 4: ELBOW_L
  0.02, 0.7, -0.29, // 5: HAND_L
  0.0, 0.94, 0.29, // 6: ELBOW_R
  0.02, 0.7, 0.29, // 7: HAND_R
  0.01, 0.34, -0.12, // 8: KNEE_L
  0.0, 0.08, -0.12, // 9: FOOT_L
  0.01, 0.34, 0.12, // 10: KNEE_R
  0.0, 0.08, 0.12, // 11: FOOT_R
]);

// Motorcycle seated posture local coordinates (straddling saddle, leaning forward, hands on bars)
const MOTO_SEATED_LOCAL = new Float32Array([
  -0.06, 0.62, 0.0, // 0: PELVIS
  0.08, 1.12, -0.29, // 1: SHOULDER_L
  0.08, 1.12, 0.29, // 2: SHOULDER_R
  0.14, 1.38, 0.0, // 3: HEAD
  0.27, 0.96, -0.31, // 4: ELBOW_L
  0.48, 0.98, -0.26, // 5: HAND_L
  0.27, 0.96, 0.31, // 6: ELBOW_R
  0.48, 0.98, 0.26, // 7: HAND_R
  0.16, 0.44, -0.24, // 8: KNEE_L
  0.02, 0.22, -0.22, // 9: FOOT_L
  0.16, 0.44, 0.24, // 10: KNEE_R
  0.02, 0.22, 0.22, // 11: FOOT_R
]);

function localDist(a: number, b: number): number {
  const ax = STANDING_LOCAL[a * 3];
  const ay = STANDING_LOCAL[a * 3 + 1];
  const az = STANDING_LOCAL[a * 3 + 2];
  const bx = STANDING_LOCAL[b * 3];
  const by = STANDING_LOCAL[b * 3 + 1];
  const bz = STANDING_LOCAL[b * 3 + 2];
  return Math.hypot(bx - ax, by - ay, bz - az);
}

// Rigid bone & torso-triangle distance constraints: [nodeA, nodeB, restLength]
export const RAGDOLL_BONES: ReadonlyArray<readonly [number, number, number]> = [
  // Rigid torso triangle (PELVIS, SHOULDER_L, SHOULDER_R) — gives exact 3D roll/pitch/twist!
  [RN_PELVIS, RN_SHOULDER_L, localDist(RN_PELVIS, RN_SHOULDER_L)],
  [RN_PELVIS, RN_SHOULDER_R, localDist(RN_PELVIS, RN_SHOULDER_R)],
  [RN_SHOULDER_L, RN_SHOULDER_R, localDist(RN_SHOULDER_L, RN_SHOULDER_R)],
  // Neck / head tripod
  [RN_SHOULDER_L, RN_HEAD, localDist(RN_SHOULDER_L, RN_HEAD)],
  [RN_SHOULDER_R, RN_HEAD, localDist(RN_SHOULDER_R, RN_HEAD)],
  // Arms (upper arm + forearm)
  [RN_SHOULDER_L, RN_ELBOW_L, 0.24],
  [RN_ELBOW_L, RN_HAND_L, 0.24],
  [RN_SHOULDER_R, RN_ELBOW_R, 0.24],
  [RN_ELBOW_R, RN_HAND_R, 0.24],
  // Legs (pelvis-to-knee + knee-to-foot)
  [RN_PELVIS, RN_KNEE_L, localDist(RN_PELVIS, RN_KNEE_L)],
  [RN_KNEE_L, RN_FOOT_L, 0.265],
  [RN_PELVIS, RN_KNEE_R, localDist(RN_PELVIS, RN_KNEE_R)],
  [RN_KNEE_R, RN_FOOT_R, 0.265],
];

// Anatomical minimum-separation & bend-limit constraints: [nodeA, nodeB, minDist, maxDist]
// Prevents origami folding, inside-out necks, crossed thighs, and unnaturally hyperextended knees/elbows.
const ANATOMICAL_LIMITS: ReadonlyArray<readonly [number, number, number, number]> = [
  // Head cannot fold down into pelvis or hyper-stretch
  [RN_PELVIS, RN_HEAD, 0.62, 0.82],
  // Thighs keep natural hip-width clearance and never cross through each other
  [RN_KNEE_L, RN_KNEE_R, 0.17, 0.68],
  [RN_FOOT_L, RN_FOOT_R, 0.14, 1.05],
  // Natural knee bend range (shin cannot fold completely flat into pelvis)
  [RN_PELVIS, RN_FOOT_L, 0.34, 0.64],
  [RN_PELVIS, RN_FOOT_R, 0.34, 0.64],
  // Natural elbow bend range (hand cannot stab through shoulder)
  [RN_SHOULDER_L, RN_HAND_L, 0.18, 0.48],
  [RN_SHOULDER_R, RN_HAND_R, 0.18, 0.48],
  // Keep legs below torso triangle (prevents full jackknife fold into shoulders)
  [RN_SHOULDER_L, RN_KNEE_L, 0.56, 1.05],
  [RN_SHOULDER_R, RN_KNEE_R, 0.56, 1.05],
];

// Zero-GC scratch variables for torso frame computation
const _frame = {
  chestX: 0,
  chestY: 0,
  chestZ: 0,
  upX: 0,
  upY: 1,
  upZ: 0,
  rightX: 0,
  rightY: 0,
  rightZ: 1,
  fwdX: 1,
  fwdY: 0,
  fwdZ: 0,
};

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

/**
 * Computes orthonormal torso basis (chest center, up, right, fwd) directly from
 * the 3D positions of PELVIS, SHOULDER_L, and SHOULDER_R.
 */
export function computeRagdollTorsoFrameInPlace(
  pos: Float32Array,
  out: typeof _frame = _frame
): typeof _frame {
  const px = pos[RN_PELVIS * 3];
  const py = pos[RN_PELVIS * 3 + 1];
  const pz = pos[RN_PELVIS * 3 + 2];

  const slx = pos[RN_SHOULDER_L * 3];
  const sly = pos[RN_SHOULDER_L * 3 + 1];
  const slz = pos[RN_SHOULDER_L * 3 + 2];

  const srx = pos[RN_SHOULDER_R * 3];
  const sry = pos[RN_SHOULDER_R * 3 + 1];
  const srz = pos[RN_SHOULDER_R * 3 + 2];

  const cx = (slx + srx) * 0.5;
  const cy = (sly + sry) * 0.5;
  const cz = (slz + srz) * 0.5;
  out.chestX = cx;
  out.chestY = cy;
  out.chestZ = cz;

  let ux = cx - px;
  let uy = cy - py;
  let uz = cz - pz;
  const uLen = Math.hypot(ux, uy, uz) || 1;
  ux /= uLen;
  uy /= uLen;
  uz /= uLen;

  let rx = srx - slx;
  let ry = sry - sly;
  let rz = srz - slz;
  // Gram-Schmidt orthogonalize right against up
  const dotRU = rx * ux + ry * uy + rz * uz;
  rx -= ux * dotRU;
  ry -= uy * dotRU;
  rz -= uz * dotRU;
  const rLen = Math.hypot(rx, ry, rz) || 1;
  rx /= rLen;
  ry /= rLen;
  rz /= rLen;

  // fwd = up x right (matches +X = +Y x +Z right-handed character frame!)
  let fx = uy * rz - uz * ry;
  let fy = uz * rx - ux * rz;
  let fz = ux * ry - uy * rx;
  const fLen = Math.hypot(fx, fy, fz) || 1;
  fx /= fLen;
  fy /= fLen;
  fz /= fLen;

  out.upX = ux;
  out.upY = uy;
  out.upZ = uz;
  out.rightX = rx;
  out.rightY = ry;
  out.rightZ = rz;
  out.fwdX = fx;
  out.fwdY = fy;
  out.fwdZ = fz;
  return out;
}

export function createRagdollState(): RagdollState {
  return {
    phase: 'none',
    pos: new Float32Array(RAGDOLL_NODE_COUNT * 3),
    prev: new Float32Array(RAGDOLL_NODE_COUNT * 3),
    getupStartPos: new Float32Array(RAGDOLL_NODE_COUNT * 3),
    phaseTime: 0,
    holdTimer: 0,
    sleepTimer: 0,
    sleeping: false,
    alive: true,
    getupProgress: 0,
    getupHeading: 0,
    pelvisGroundY: 0,
    pelvisHeightAboveGround: 0,
    getupStartX: 0,
    getupStartZ: 0,
    getupTargetX: 0,
    getupTargetZ: 0,
    pendingImpactSpeedMps: 0,
    impactHurtCooldown: 0,
    prevStepDt: 1 / 60,
  };
}

export function resetRagdollState(r: RagdollState): void {
  r.phase = 'none';
  r.phaseTime = 0;
  r.holdTimer = 0;
  r.sleepTimer = 0;
  r.sleeping = false;
  r.alive = true;
  r.getupProgress = 0;
  r.pelvisHeightAboveGround = 0;
  r.getupStartX = 0;
  r.getupStartZ = 0;
  r.getupTargetX = 0;
  r.getupTargetZ = 0;
  r.pendingImpactSpeedMps = 0;
  r.impactHurtCooldown = 0;
  r.prevStepDt = 1 / 60;
}

export function ensureRagdollState(entity: PlayerState | Pedestrian): RagdollState {
  if (!entity.ragdoll) {
    entity.ragdoll = createRagdollState();
  }
  return entity.ragdoll;
}

export interface RagdollLaunchOptions {
  /** Base linear world velocity imparted to whole body (m/s) */
  vx: number;
  vy: number;
  vz: number;
  /** Additional angular spin around vertical/forward axes (rad/s) */
  spinRate?: number;
  /** Optional localized impact zone & extra delta-V for authentic hood-flips, headshots, chest shots, moving vehicle bail rolls */
  impactZone?: 'bumper_legs' | 'chest' | 'head' | 'moto_eject' | 'windshield_eject' | 'bail_roll' | 'general';
  impactDirX?: number;
  impactDirY?: number;
  impactDirZ?: number;
  impactStrength?: number;
  /** Starting elevation offset above local ground surface (m) */
  startVertY?: number;
  /** Minimum grounded rest time before living character begins smooth get-up (s) */
  holdDurationSec?: number;
  /** True if character is alive (enables subtle airborne reflex & eventual stand-up) */
  alive?: boolean;
  /** Initialize skeleton from motorcycle seated pose instead of standing pose */
  fromMotoSeat?: boolean;
  /** Optional deterministic RNG (defaults to Math.random) */
  rng?: () => number;
}

/**
 * Spawns or wakes a genuine 12-node 3D Verlet ragdoll directly from the character's
 * current world position, heading, and posture (standing or seated on motorcycle),
 * applying realistic localized impact impulses so limbs bend, whip, and tumble naturally.
 */
export function triggerRagdoll(
  entity: PlayerState | Pedestrian,
  opts: RagdollLaunchOptions,
  surfaceHeightFn: (x: number, z: number) => number = surfaceHeightAtXZ
): RagdollState {
  capturePedWalkSpeed(entity);
  const r = ensureRagdollState(entity);
  const rand = opts.rng ?? Math.random;
  const cx = lngToX(entity.lng);
  const cz = latToZ(entity.lat);
  const surfY = surfaceHeightFn(cx, cz);
  const baseY = surfY + Math.max(0, opts.startVertY ?? (entity.verticalY ?? 0));

  const fwdX = Math.cos(entity.heading);
  const fwdZ = Math.sin(entity.heading);
  const rightX = -fwdZ;
  const rightZ = fwdX;

  const template = opts.fromMotoSeat ? MOTO_SEATED_LOCAL : STANDING_LOCAL;
  const dtRef = 1 / 60;

  // Populate initial 3D node positions from exact character orientation
  for (let i = 0; i < RAGDOLL_NODE_COUNT; i++) {
    const lx = template[i * 3];
    const ly = template[i * 3 + 1];
    const lz = template[i * 3 + 2];
    const wx = cx + fwdX * lx + rightX * lz;
    const wz = cz + fwdZ * lx + rightZ * lz;
    const wy = Math.max(surfaceHeightFn(wx, wz) + RAGDOLL_NODE_RADIUS[i], baseY + ly);
    r.pos[i * 3] = wx;
    r.pos[i * 3 + 1] = wy;
    r.pos[i * 3 + 2] = wz;
  }

  // Compute body center of mass for realistic angular tumble velocity (v_i = v + w x r_i)
  const comX = r.pos[RN_PELVIS * 3];
  const comY = (r.pos[RN_PELVIS * 3 + 1] + r.pos[RN_SHOULDER_L * 3 + 1] + r.pos[RN_SHOULDER_R * 3 + 1]) / 3;
  const comZ = r.pos[RN_PELVIS * 3 + 2];

  const spin = opts.spinRate ?? 0;
  const zone = opts.impactZone ?? 'general';
  const idLen = Math.hypot(opts.impactDirX ?? opts.vx, opts.impactDirY ?? 0, opts.impactDirZ ?? opts.vz) || 1;
  const idx = (opts.impactDirX ?? opts.vx) / idLen;
  const idy = (opts.impactDirY ?? 0) / idLen;
  const idz = (opts.impactDirZ ?? opts.vz) / idLen;
  const impStr = opts.impactStrength ?? Math.hypot(opts.vx, opts.vz) * 0.45;

  // Pitch tumble axis perpendicular to horizontal impulse vector (produces natural forward/back flips!)
  const hLen = Math.hypot(idx, idz) || 1;
  const hux = idx / hLen;
  const huz = idz / hLen;
  const pitchAxisX = -huz;
  const pitchAxisZ = hux;
  const pitchRate =
    zone === 'bumper_legs'
      ? clamp(impStr * 0.72, 2.8, 7.8) // Legs swept forward -> torso/head pitch back over hood!
      : zone === 'head'
      ? -clamp(impStr * 0.55, 2.0, 6.5) // Headshot snaps head & chest backward
      : zone === 'bail_roll'
      ? -clamp(4.4 + Math.hypot(opts.vx, opts.vz) * 0.28, 4.4, 8.8) // Tight shoulder-first momentum roll
      : zone === 'moto_eject' || zone === 'windshield_eject'
      ? -clamp(2.8 + Math.hypot(opts.vx, opts.vz) * 0.24, 2.6, 7.2) // Head-first forward tumble
      : clamp(impStr * 0.3, -4.5, 4.5);

  for (let i = 0; i < RAGDOLL_NODE_COUNT; i++) {
    const rx = r.pos[i * 3] - comX;
    const ry = r.pos[i * 3 + 1] - comY;
    const rz = r.pos[i * 3 + 2] - comZ;

    // Cross product: (pitchAxis * pitchRate + up * spin) x r
    let vx = opts.vx + (-spin * rz + 0 * ry - pitchAxisZ * pitchRate * ry);
    let vy = opts.vy + (pitchAxisZ * pitchRate * rx - pitchAxisX * pitchRate * rz);
    let vz = opts.vz + (spin * rx + pitchAxisX * pitchRate * ry);

    // Localized impact weighting per body part (gives real articulated whip & knee/elbow bending!)
    let localBoost = 0;
    if (zone === 'bumper_legs') {
      if (i === RN_PELVIS || i === RN_KNEE_L || i === RN_KNEE_R) localBoost = impStr * 0.72;
      else if (i === RN_FOOT_L || i === RN_FOOT_R) localBoost = impStr * 0.55;
      else if (i === RN_HEAD) localBoost = -impStr * 0.25; // inertial head lag
    } else if (zone === 'head') {
      if (i === RN_HEAD) localBoost = impStr * 1.15;
      else if (i === RN_SHOULDER_L || i === RN_SHOULDER_R) localBoost = impStr * 0.42;
      else if (i === RN_FOOT_L || i === RN_FOOT_R) {
        vx *= 0.25;
        vz *= 0.25; // feet stay planted momentarily as body buckles!
      }
    } else if (zone === 'chest') {
      if (i === RN_SHOULDER_L || i === RN_SHOULDER_R) localBoost = impStr * 0.78;
      else if (i === RN_PELVIS) localBoost = impStr * 0.42;
      else if (i === RN_HEAD) localBoost = impStr * 0.28;
      else if (i === RN_FOOT_L || i === RN_FOOT_R) {
        vx *= 0.22;
        vz *= 0.22;
      }
    } else if (zone === 'bail_roll') {
      // Tuck knees & elbows gently on bail-out so momentum converts into an organic shoulder/asphalt roll
      if (i === RN_HAND_L || i === RN_HAND_R || i === RN_ELBOW_L || i === RN_ELBOW_R) {
        vy -= 0.45;
      } else if (i === RN_KNEE_L || i === RN_KNEE_R) {
        vy += 0.55;
      } else if (i === RN_FOOT_L || i === RN_FOOT_R) {
        vx *= 0.85;
        vz *= 0.85;
        vy += 0.4;
      }
    } else if (zone === 'moto_eject' || zone === 'windshield_eject') {
      // Arms brace forward on release while lower legs trail slightly out of seat/windshield
      if (i === RN_HAND_L || i === RN_HAND_R || i === RN_ELBOW_L || i === RN_ELBOW_R) {
        localBoost = impStr * 0.22;
        vy += 0.8 + rand() * 0.9;
      } else if (i === RN_FOOT_L || i === RN_FOOT_R) {
        vx *= zone === 'windshield_eject' ? 0.88 : 0.82;
        vz *= zone === 'windshield_eject' ? 0.88 : 0.82;
      }
    }

    vx += idx * localBoost;
    vy += idy * localBoost;
    vz += idz * localBoost;

    // Slight organic limb asymmetry so no two ragdoll falls ever look identical or robotic
    if (i >= RN_ELBOW_L) {
      vx += (rand() - 0.5) * 1.35;
      vy += (rand() - 0.5) * 1.1;
      vz += (rand() - 0.5) * 1.35;
    }

    r.prev[i * 3] = r.pos[i * 3] - vx * dtRef;
    r.prev[i * 3 + 1] = r.pos[i * 3 + 1] - vy * dtRef;
    r.prev[i * 3 + 2] = r.pos[i * 3 + 2] - vz * dtRef;
  }

  r.phase = 'ragdoll';
  r.phaseTime = 0;
  r.holdTimer = Math.max(0.45, opts.holdDurationSec ?? 1.1);
  r.sleepTimer = 0;
  r.sleeping = false;
  r.alive = opts.alive ?? true;
  r.getupProgress = 0;
  r.getupHeading = entity.heading;
  r.pelvisGroundY = surfY;
  r.pelvisHeightAboveGround = Math.max(0, r.pos[RN_PELVIS * 3 + 1] - surfY);
  r.pendingImpactSpeedMps = 0;
  r.impactHurtCooldown = 0;

  // Clear legacy euphoria state if active so ragdoll owns rendering cleanly
  if (entity.euphoria) {
    entity.euphoria.phase = 'none';
  }
  entity.verticalY = r.pelvisHeightAboveGround;
  entity.verticalVel = opts.vy;
  entity.knockVx = opts.vx;
  entity.knockVz = opts.vz;

  return r;
}

/**
 * Applies a live physical velocity impulse to an already-active (or sleeping!) ragdoll,
 * e.g. when a vehicle drives into a fallen NPC or a bullet hits a body on the ground.
 */
export function applyRagdollImpulse(
  r: RagdollState,
  dvx: number,
  dvy: number,
  dvz: number,
  hitX?: number,
  hitZ?: number,
  radius = 0.85
): void {
  if (r.phase !== 'ragdoll') return;
  r.sleeping = false;
  r.sleepTimer = 0;
  r.holdTimer = Math.max(r.holdTimer, 0.75);
  const dtRef = r.prevStepDt && r.prevStepDt > 0 ? r.prevStepDt : 1 / 60;
  const rSq = radius * radius;
  for (let i = 0; i < RAGDOLL_NODE_COUNT; i++) {
    let w = 1.0;
    if (hitX !== undefined && hitZ !== undefined) {
      const dx = r.pos[i * 3] - hitX;
      const dz = r.pos[i * 3 + 2] - hitZ;
      const d2 = dx * dx + dz * dz;
      w = d2 < rSq ? 1.0 - (d2 / rSq) * 0.55 : 0.35;
    }
    r.prev[i * 3] -= dvx * w * dtRef;
    r.prev[i * 3 + 1] -= dvy * w * dtRef;
    r.prev[i * 3 + 2] -= dvz * w * dtRef;
  }
}

function solveDistanceConstraint(
  pos: Float32Array,
  idxA: number,
  idxB: number,
  restLen: number,
  stiffness = 1.0
): void {
  const a3 = idxA * 3;
  const b3 = idxB * 3;
  const dx = pos[b3] - pos[a3];
  const dy = pos[b3 + 1] - pos[a3 + 1];
  const dz = pos[b3 + 2] - pos[a3 + 2];
  const dist = Math.hypot(dx, dy, dz);
  if (dist < 1e-6) return;

  const wA = NODE_INV_MASS[idxA];
  const wB = NODE_INV_MASS[idxB];
  const wSum = wA + wB;
  if (wSum <= 0) return;

  const diff = ((dist - restLen) / dist) * stiffness;
  const sA = (wA / wSum) * diff;
  const sB = (wB / wSum) * diff;

  pos[a3] += dx * sA;
  pos[a3 + 1] += dy * sA;
  pos[a3 + 2] += dz * sA;
  pos[b3] -= dx * sB;
  pos[b3 + 1] -= dy * sB;
  pos[b3 + 2] -= dz * sB;
}

function solveMinMaxConstraint(
  pos: Float32Array,
  idxA: number,
  idxB: number,
  minDist: number,
  maxDist: number,
  stiffness = 0.72
): void {
  const a3 = idxA * 3;
  const b3 = idxB * 3;
  const dx = pos[b3] - pos[a3];
  const dy = pos[b3 + 1] - pos[a3 + 1];
  const dz = pos[b3 + 2] - pos[a3 + 2];
  const dist = Math.hypot(dx, dy, dz);
  if (dist < 1e-6) return;

  let target = dist;
  if (dist < minDist) target = minDist;
  else if (dist > maxDist) target = maxDist;
  else return;

  const wA = NODE_INV_MASS[idxA];
  const wB = NODE_INV_MASS[idxB];
  const wSum = wA + wB;
  const diff = ((dist - target) / dist) * stiffness;
  const sA = (wA / wSum) * diff;
  const sB = (wB / wSum) * diff;

  pos[a3] += dx * sA;
  pos[a3 + 1] += dy * sA;
  pos[a3 + 2] += dz * sA;
  pos[b3] -= dx * sB;
  pos[b3 + 1] -= dy * sB;
  pos[b3 + 2] -= dz * sB;
}

/**
 * Computes target standing world positions for all 12 nodes at `(cx, surfY, cz)` facing `heading`
 * with an optional crouch dip `crouch01` (used during the smooth crouch-to-stand get-up phase).
 */
function writeTargetStandPos(
  outPos: Float32Array,
  cx: number,
  surfY: number,
  cz: number,
  heading: number,
  crouch01: number
): void {
  const fwdX = Math.cos(heading);
  const fwdZ = Math.sin(heading);
  const rightX = -fwdZ;
  const rightZ = fwdX;

  for (let i = 0; i < RAGDOLL_NODE_COUNT; i++) {
    let lx = STANDING_LOCAL[i * 3];
    let ly = STANDING_LOCAL[i * 3 + 1];
    const lz = STANDING_LOCAL[i * 3 + 2];

    if (crouch01 > 0.001) {
      if (i === RN_PELVIS) {
        ly -= 0.22 * crouch01;
        lx -= 0.08 * crouch01;
      } else if (i === RN_SHOULDER_L || i === RN_SHOULDER_R || i === RN_HEAD) {
        ly -= 0.28 * crouch01;
        lx += 0.14 * crouch01;
      } else if (i === RN_HAND_L || i === RN_HAND_R) {
        ly -= 0.34 * crouch01;
        lx += 0.24 * crouch01;
      } else if (i === RN_KNEE_L || i === RN_KNEE_R) {
        lx += 0.16 * crouch01;
        ly -= 0.06 * crouch01;
      }
    }

    outPos[i * 3] = cx + fwdX * lx + rightX * lz;
    outPos[i * 3 + 1] = surfY + ly;
    outPos[i * 3 + 2] = cz + fwdZ * lx + rightZ * lz;
  }
}

const _getupTargetBuf = new Float32Array(RAGDOLL_NODE_COUNT * 3);
const _nodeGrounded = new Uint8Array(RAGDOLL_NODE_COUNT);
const _nodeGroundMinY = new Float32Array(RAGDOLL_NODE_COUNT);
const _nodeImpactVy = new Float32Array(RAGDOLL_NODE_COUNT);
const _nodeWallHit = new Uint8Array(RAGDOLL_NODE_COUNT);
const _nodeWallPushX = new Float32Array(RAGDOLL_NODE_COUNT);
const _nodeWallPushZ = new Float32Array(RAGDOLL_NODE_COUNT);
const _nodeWallInVn = new Float32Array(RAGDOLL_NODE_COUNT);
const _nodeVehHit = new Uint8Array(RAGDOLL_NODE_COUNT);
const _nodeVehTopSupport = new Uint8Array(RAGDOLL_NODE_COUNT);
const _nodeVehNx = new Float32Array(RAGDOLL_NODE_COUNT);
const _nodeVehNy = new Float32Array(RAGDOLL_NODE_COUNT);
const _nodeVehNz = new Float32Array(RAGDOLL_NODE_COUNT);
const _nodeVehVx = new Float32Array(RAGDOLL_NODE_COUNT);
const _nodeVehVz = new Float32Array(RAGDOLL_NODE_COUNT);
const _nodeVehInVn = new Float32Array(RAGDOLL_NODE_COUNT);

const RAGDOLL_THUD_THRESHOLD_MPS = 5.0;
const RAGDOLL_THUD_RESTITUTION = 0.08;

interface NearbyVehHull {
  x: number;
  baseY: number;
  z: number;
  fx: number;
  fz: number;
  rx: number;
  rz: number;
  vx: number;
  vz: number;
  halfL: number;
  halfW: number;
  kind: VehicleKind;
  fallen: boolean;
}
const MAX_NEARBY_HULLS = 4;
const _nearbyVehHulls: NearbyVehHull[] = Array.from({ length: MAX_NEARBY_HULLS }, () => ({
  x: 0,
  baseY: 0,
  z: 0,
  fx: 1,
  fz: 0,
  rx: 0,
  rz: 1,
  vx: 0,
  vz: 0,
  halfL: 2.2,
  halfW: 0.95,
  kind: 'sedan',
  fallen: false,
}));
const _hullSampleScratch = { roofH: 1.5, slopeNx: 0, slopeNy: 1 };

function sampleVehicleHullProfileInPlace(
  kind: VehicleKind,
  fallen: boolean,
  lx: number,
  halfL: number,
  out: { roofH: number; slopeNx: number; slopeNy: number }
): void {
  if (kind === 'chiva') {
    const noseStart = halfL - 0.22;
    if (lx > noseStart) {
      const t = clamp((halfL - lx) / 0.22, 0, 1);
      out.roofH = 0.58 + t * (2.42 - 0.58);
      out.slopeNx = 0.85;
      out.slopeNy = 0.52;
    } else {
      out.roofH = 2.48;
      out.slopeNx = 0;
      out.slopeNy = 1;
    }
    return;
  }

  if (kind === 'moto') {
    if (fallen) {
      out.roofH = 0.44;
      out.slopeNx = 0;
      out.slopeNy = 1;
      return;
    }
    out.roofH = lx > 0 ? 0.96 : 0.84;
    out.slopeNx = lx > 0.42 ? 0.22 : 0;
    out.slopeNy = lx > 0.42 ? 0.975 : 1;
    return;
  }

  const hoodH = kind === 'suv' ? 1.12 : 0.96;
  const roofH = kind === 'suv' ? 1.86 : 1.64;
  const bumperLipX = halfL - 0.18;
  const hoodEndX = kind === 'suv' ? halfL * 0.34 : halfL * 0.28;
  const windshieldEndX = kind === 'suv' ? halfL * 0.08 : -halfL * 0.02;
  const roofBackX = -halfL * (kind === 'suv' ? 0.78 : 0.48);

  if (lx > bumperLipX) {
    const t = clamp((halfL - lx) / 0.18, 0, 1);
    out.roofH = 0.52 + t * (hoodH - 0.52);
    out.slopeNx = 0.52;
    out.slopeNy = 0.854;
  } else if (lx > hoodEndX) {
    const span = Math.max(0.1, bumperLipX - hoodEndX);
    const t = clamp((bumperLipX - lx) / span, 0, 1);
    out.roofH = hoodH + t * 0.09;
    out.slopeNx = 0.09;
    out.slopeNy = 0.996;
  } else if (lx > windshieldEndX) {
    const span = Math.max(0.1, hoodEndX - windshieldEndX);
    const t = clamp((hoodEndX - lx) / span, 0, 1);
    out.roofH = hoodH + 0.09 + t * (roofH - (hoodH + 0.09));
    // Windshield ramp normal points upward & forward so hitting torso rolls smoothly up & over roof
    const dy = roofH - (hoodH + 0.09);
    const invLen = 1 / Math.hypot(dy, span);
    out.slopeNx = dy * invLen;
    out.slopeNy = span * invLen;
  } else if (lx > roofBackX) {
    out.roofH = roofH;
    out.slopeNx = 0;
    out.slopeNy = 1;
  } else {
    const span = Math.max(0.1, roofBackX + halfL);
    const t = clamp((roofBackX - lx) / span, 0, 1);
    out.roofH = roofH - t * (roofH - (hoodH + 0.06));
    out.slopeNx = -0.4;
    out.slopeNy = 0.916;
  }
}

/**
 * Advances the 12-node 3D Verlet ragdoll by `dt` seconds.
 * Resolves gravity, airborne Euphoria reflex bracing (if alive), 10 iterations of rigid bone
 * & anatomical constraints, per-node terrain/curb contact with asphalt friction & bounce,
 * building/wall & 3D vehicle-hull collisions, sleeping, and smooth zero-snap crouch-to-stand get-up!
 *
 * Returns `true` while the ragdoll owns the character's movement & pose; `false` once standing.
 */
export function stepRagdoll(
  entity: PlayerState | Pedestrian,
  dt: number,
  bounds: UrbanBounds,
  pushPointOutOfWorld: (x: number, z: number, radius: number) => { x: number; z: number; hit: boolean },
  allowGetup: boolean,
  surfaceHeightFn: (x: number, z: number) => number = surfaceHeightAtXZ,
  vehicles?: ReadonlyArray<Vehicle>,
  excludeVehicleId?: string | null
): boolean {
  const r = entity.ragdoll;
  if (!r || r.phase === 'none') return false;

  const stepDt = Math.min(0.033, Math.max(0.0001, dt));
  r.phaseTime += stepDt;
  r.impactHurtCooldown = Math.max(0, (r.impactHurtCooldown ?? 0) - stepDt);
  r.pendingImpactSpeedMps = 0;

  // =========================================================================
  // PHASE B: SMOOTH ZERO-SNAP GET-UP (Draped Ragdoll -> Hand Brace -> Crouch -> Standing)
  // =========================================================================
  if (r.phase === 'getup') {
    r.getupProgress = Math.min(1, r.phaseTime / RAGDOLL_GETUP_DURATION_SEC);
    const t = r.getupProgress;
    const smooth = t * t * (3 - 2 * t);
    const crouchWave = Math.sin(smooth * Math.PI);

    const startX = r.getupStartX ?? lngToX(entity.lng);
    const startZ = r.getupStartZ ?? latToZ(entity.lat);
    const targetX = r.getupTargetX ?? startX;
    const targetZ = r.getupTargetZ ?? startZ;
    const curX = startX + (targetX - startX) * smooth;
    const curZ = startZ + (targetZ - startZ) * smooth;
    const targetSurfY = surfaceHeightFn(targetX, targetZ);
    const curSurfY = surfaceHeightFn(curX, curZ);

    writeTargetStandPos(_getupTargetBuf, targetX, targetSurfY, targetZ, r.getupHeading, crouchWave);
    for (let i = 0; i < RAGDOLL_NODE_COUNT * 3; i++) {
      r.pos[i] = r.getupStartPos[i] + (_getupTargetBuf[i] - r.getupStartPos[i]) * smooth;
      r.prev[i] = r.pos[i];
    }

    entity.lat = clamp(zToLat(curZ), bounds.south, bounds.north);
    entity.lng = clamp(xToLng(curX), bounds.west, bounds.east);
    entity.heading = r.getupHeading;
    entity.verticalY = Math.max(0, r.pos[RN_PELVIS * 3 + 1] - (curSurfY + RAGDOLL_NODE_RADIUS[RN_PELVIS]));
    entity.verticalVel = 0;
    entity.speed = 0;
    r.pelvisGroundY = curSurfY;
    r.pelvisHeightAboveGround = entity.verticalY;

    if (r.getupProgress >= 1) {
      resetRagdollState(r);
      entity.speed = isPedestrianEntity(entity) ? resolvePedWalkSpeed(entity) : 0;
      entity.verticalY = 0;
      entity.knockVx = 0;
      entity.knockVz = 0;
      entity.knockPitch = 0;
      entity.knockRoll = 0;
      entity.knockSpin = 0;
      return false;
    }
    return true;
  }

  // Gather nearby vehicles once for 3D hull collisions & sleeping wake-up
  let nearbyHullCount = 0;
  if (vehicles && vehicles.length > 0) {
    const px0 = r.pos[RN_PELVIS * 3];
    const pz0 = r.pos[RN_PELVIS * 3 + 2];
    for (let vIdx = 0; vIdx < vehicles.length && nearbyHullCount < MAX_NEARBY_HULLS; vIdx++) {
      const v = vehicles[vIdx];
      if (excludeVehicleId && v.id === excludeVehicleId) continue;
      const vx = lngToX(v.lng);
      const vz = latToZ(v.lat);
      const halfL = v.lengthM * 0.5;
      const maxReach = halfL + 1.9;
      const dx = px0 - vx;
      if (dx > maxReach || dx < -maxReach) continue;
      const dz = pz0 - vz;
      if (dz > maxReach || dz < -maxReach) continue;

      const isFallenMoto = v.kind === 'moto' && Boolean(v.fallen);
      const halfW =
        v.kind === 'moto'
          ? isFallenMoto
            ? Math.max(0.56, v.widthM * 0.72)
            : Math.min(v.widthM * 0.5, 0.42)
          : v.widthM * 0.5;

      const vSpdTotal = Math.hypot(v.speed, v.lateralSpeed);
      if (r.sleeping && vSpdTotal > 0.6) {
        const fx = Math.cos(v.heading);
        const fz = Math.sin(v.heading);
        const lx = dx * fx + dz * fz;
        const lz = dx * -fz + dz * fx;
        if (Math.abs(lx) < halfL + 0.65 && Math.abs(lz) < halfW + 0.65) {
          r.sleeping = false;
          r.sleepTimer = 0;
        }
      }

      const h = _nearbyVehHulls[nearbyHullCount++];
      h.x = vx;
      h.baseY = v.bodyY !== undefined && Number.isFinite(v.bodyY) ? v.bodyY : surfaceHeightFn(vx, vz);
      h.z = vz;
      h.fx = Math.cos(v.heading);
      h.fz = Math.sin(v.heading);
      h.rx = -h.fz;
      h.rz = h.fx;
      h.vx = h.fx * v.speed + h.rx * v.lateralSpeed;
      h.vz = h.fz * v.speed + h.rz * v.lateralSpeed;
      h.halfL = halfL;
      h.halfW = halfW;
      h.kind = v.kind;
      h.fallen = isFallenMoto;
    }
  }

  // =========================================================================
  // PHASE A: FULL 12-NODE 3D VERLET RAGDOLL SIMULATION
  // =========================================================================
  if (r.sleeping) {
    // Sleeping dead/settled ragdoll costs near-zero CPU until woken or permitted to stand up
    r.holdTimer = Math.max(0, r.holdTimer - stepDt);
    if (allowGetup && r.alive && r.holdTimer <= 0) {
      beginRagdollGetup(entity, r, surfaceHeightFn, pushPointOutOfWorld, bounds, vehicles);
    }
    return true;
  }

  const pos = r.pos;
  const prev = r.prev;
  const prevDt = r.prevStepDt && r.prevStepDt > 0 ? r.prevStepDt : stepDt;
  const velDtRatio = stepDt / prevDt;
  const airDamp = Math.exp(-0.55 * stepDt);
  const dtSq = stepDt * stepDt;
  const gravStep = -RAGDOLL_GRAVITY * dtSq;
  const dtScale = stepDt * 60;

  // 1) Time-corrected Verlet integration: scales (pos - prev) cleanly across variable / slow-mo dt
  for (let i = 0; i < RAGDOLL_NODE_COUNT; i++) {
    const i3 = i * 3;
    const x = pos[i3];
    const y = pos[i3 + 1];
    const z = pos[i3 + 2];

    const vx = (x - prev[i3]) * velDtRatio * airDamp;
    const vy = (y - prev[i3 + 1]) * velDtRatio * airDamp;
    const vz = (z - prev[i3 + 2]) * velDtRatio * airDamp;

    // Velocity clamping safety guard in m/s so slow-mo and full-speed caps match physically
    const maxStep = 51 * stepDt;
    const stepLen = Math.hypot(vx, vy, vz);
    const scale = stepLen > maxStep ? maxStep / stepLen : 1;

    prev[i3] = x;
    prev[i3 + 1] = y;
    prev[i3 + 2] = z;

    pos[i3] = x + vx * scale;
    pos[i3 + 1] = y + vy * scale + gravStep;
    pos[i3 + 2] = z + vz * scale;

    _nodeGrounded[i] = 0;
    _nodeImpactVy[i] = 0;
    _nodeWallHit[i] = 0;
    _nodeWallPushX[i] = 0;
    _nodeWallPushZ[i] = 0;
    _nodeWallInVn[i] = 0;
    _nodeVehHit[i] = 0;
    _nodeVehTopSupport[i] = 0;
    _nodeVehNx[i] = 0;
    _nodeVehNy[i] = 1;
    _nodeVehNz[i] = 0;
    _nodeVehVx[i] = 0;
    _nodeVehVz[i] = 0;
    _nodeVehInVn[i] = 0;
  }

  // 2) Subtle Euphoria active-muscle reflex for living characters while airborne in early flight
  //    (arms instinctively reach out slightly to brace & head resists extreme neck snap)
  if (r.alive && r.phaseTime < 0.75) {
    const pSurfY = surfaceHeightFn(pos[RN_PELVIS * 3], pos[RN_PELVIS * 3 + 2]);
    const pelvisAlt = pos[RN_PELVIS * 3 + 1] - pSurfY;
    if (pelvisAlt > 0.45) {
      const f = computeRagdollTorsoFrameInPlace(pos, _frame);
      const bracePull = 0.012 * dtScale * Math.max(0, 1 - r.phaseTime / 0.75);
      // Hands reach gently forward & downward toward incoming ground
      pos[RN_HAND_L * 3] += f.fwdX * bracePull;
      pos[RN_HAND_L * 3 + 1] -= bracePull * 0.6;
      pos[RN_HAND_L * 3 + 2] += f.fwdZ * bracePull;
      pos[RN_HAND_R * 3] += f.fwdX * bracePull;
      pos[RN_HAND_R * 3 + 1] -= bracePull * 0.6;
      pos[RN_HAND_R * 3 + 2] += f.fwdZ * bracePull;
    }
  }

  // 3) Constraint & World-Collision Solver (10 PBD iterations for crisp, zero-stretch bones)
  const invStepDt = 1 / stepDt;
  for (let iter = 0; iter < SOLVER_ITERATIONS; iter++) {
    // 3a) Anatomical joint limits (neck, hip clearance, knee & elbow bend bounds)
    for (let c = 0; c < ANATOMICAL_LIMITS.length; c++) {
      const lim = ANATOMICAL_LIMITS[c];
      solveMinMaxConstraint(pos, lim[0], lim[1], lim[2], lim[3], 0.7);
    }

    // 3b) Soft anatomical knee hinge preference (encourages knees to bend naturally, not hyperextend)
    if (iter === 2 || iter === SOLVER_ITERATIONS - 2) {
      const f = computeRagdollTorsoFrameInPlace(pos, _frame);
      for (let side = 0; side < 2; side++) {
        const kIdx = side === 0 ? RN_KNEE_L : RN_KNEE_R;
        const fIdx = side === 0 ? RN_FOOT_L : RN_FOOT_R;
        const midX = (pos[RN_PELVIS * 3] + pos[fIdx * 3]) * 0.5;
        const midY = (pos[RN_PELVIS * 3 + 1] + pos[fIdx * 3 + 1]) * 0.5;
        const midZ = (pos[RN_PELVIS * 3 + 2] + pos[fIdx * 3 + 2]) * 0.5;
        const kx = pos[kIdx * 3] - midX;
        const ky = pos[kIdx * 3 + 1] - midY;
        const kz = pos[kIdx * 3 + 2] - midZ;
        const dotFwd = kx * f.fwdX + ky * f.fwdY + kz * f.fwdZ;
        if (dotFwd < -0.05) {
          const corr = (-0.05 - dotFwd) * 0.35;
          pos[kIdx * 3] += f.fwdX * corr;
          pos[kIdx * 3 + 1] += f.fwdY * corr;
          pos[kIdx * 3 + 2] += f.fwdZ * corr;
        }
      }
    }

    // 3c) Rigid bone lengths + torso triangle (solved after soft limits so bones never stretch)
    for (let b = 0; b < RAGDOLL_BONES.length; b++) {
      const bone = RAGDOLL_BONES[b];
      solveDistanceConstraint(pos, bone[0], bone[1], bone[2], 1.0);
    }

    // 3d) Per-node ground/curb contact + building/wall collisions
    for (let i = 0; i < RAGDOLL_NODE_COUNT; i++) {
      const i3 = i * 3;
      const rad = RAGDOLL_NODE_RADIUS[i];

      // Building & static obstacle wall collision (on core & key extremity nodes)
      if (iter === 0 || iter === SOLVER_ITERATIONS - 1) {
        const safe = pushPointOutOfWorld(pos[i3], pos[i3 + 2], rad + 0.14);
        if (safe.hit) {
          const wpx = safe.x - pos[i3];
          const wpz = safe.z - pos[i3 + 2];
          const wpLen = Math.hypot(wpx, wpz);
          if (wpLen > 1e-6) {
            const preVx = (pos[i3] - prev[i3]) * invStepDt;
            const preVz = (pos[i3 + 2] - prev[i3 + 2]) * invStepDt;
            const wallIn = -(preVx * (wpx / wpLen) + preVz * (wpz / wpLen));
            if (wallIn > _nodeWallInVn[i]) {
              _nodeWallInVn[i] = wallIn;
            }
          }
          _nodeWallHit[i] = 1;
          _nodeWallPushX[i] += wpx;
          _nodeWallPushZ[i] += wpz;
          pos[i3] = safe.x;
          pos[i3 + 2] = safe.z;
        }
      }

      // 3d-b) 3D Contoured Vehicle Hull Collision (hood, windshield, roof, saddle, sides, bumpers)
      for (let vIdx = 0; vIdx < nearbyHullCount; vIdx++) {
        const vh = _nearbyVehHulls[vIdx];
        const dx = pos[i3] - vh.x;
        const dz = pos[i3 + 2] - vh.z;
        const lx = dx * vh.fx + dz * vh.fz;
        const lz = dx * vh.rx + dz * vh.rz;
        const ly = pos[i3 + 1] - vh.baseY;

        if (Math.abs(lx) >= vh.halfL + rad || Math.abs(lz) >= vh.halfW + rad || ly <= 0.16) {
          continue;
        }

        sampleVehicleHullProfileInPlace(vh.kind, vh.fallen, lx, vh.halfL, _hullSampleScratch);
        const topRoof = _hullSampleScratch.roofH + rad;
        if (ly >= topRoof) continue;

        const penTop = topRoof - ly;
        const penSide = vh.halfW + rad - Math.abs(lz);
        const penEnd = vh.halfL + rad - Math.abs(lx);

        let localPushX = 0;
        let localPushY = 0;
        let localPushZ = 0;
        let localNx = 0;
        let localNy = 0;
        let localNz = 0;

        // Sloped front hood & windshield ramp lifts bodies cleanly up onto the hood & over the roof
        if (vh.kind !== 'chiva' && vh.kind !== 'moto' && lx > 0 && ly >= 0.42 && penTop < 0.62) {
          localNx = _hullSampleScratch.slopeNx;
          localNy = _hullSampleScratch.slopeNy;
          localPushY = penTop;
          localPushX = localNx * penTop * 0.45;
        } else if (penTop <= penSide && penTop <= penEnd) {
          localNx = _hullSampleScratch.slopeNx;
          localNy = _hullSampleScratch.slopeNy;
          localPushY = penTop;
          localPushX = localNx * penTop * 0.45;
        } else if (penSide <= penEnd) {
          localNz = lz >= 0 ? 1 : -1;
          localPushZ = localNz * penSide;
        } else {
          localNx = lx >= 0 ? 1 : -1;
          localPushX = localNx * penEnd;
        }

        const worldNx = vh.fx * localNx + vh.rx * localNz;
        const worldNz = vh.fz * localNx + vh.rz * localNz;
        const preRelVx = (pos[i3] - prev[i3]) * invStepDt - vh.vx;
        const preRelVy = (pos[i3 + 1] - prev[i3 + 1]) * invStepDt;
        const preRelVz = (pos[i3 + 2] - prev[i3 + 2]) * invStepDt - vh.vz;
        const vehIn = -(preRelVx * worldNx + preRelVy * localNy + preRelVz * worldNz);
        if (vehIn > _nodeVehInVn[i]) {
          _nodeVehInVn[i] = vehIn;
        }

        pos[i3] += vh.fx * localPushX + vh.rx * localPushZ;
        pos[i3 + 1] += localPushY;
        pos[i3 + 2] += vh.fz * localPushX + vh.rz * localPushZ;

        _nodeVehHit[i] = 1;
        if (localNy >= 0.45) {
          _nodeVehTopSupport[i] = 1;
        }
        _nodeVehNx[i] = worldNx;
        _nodeVehNy[i] = localNy;
        _nodeVehNz[i] = worldNz;
        _nodeVehVx[i] = vh.vx;
        _nodeVehVz[i] = vh.vz;
      }

      // Per-node terrain & curb elevation clamping (feet, knees, hands, elbows, pelvis, chest, head ALL drape over real ground!)
      const gY = surfaceHeightFn(pos[i3], pos[i3 + 2]);
      const minY = gY + rad;
      _nodeGroundMinY[i] = minY;
      if (pos[i3 + 1] < minY) {
        const downMps = (prev[i3 + 1] - pos[i3 + 1]) * invStepDt;
        if (downMps > _nodeImpactVy[i]) _nodeImpactVy[i] = downMps;
        pos[i3 + 1] = minY;
        _nodeGrounded[i] = 1;
      }
    }
  }

  // 3e) Unified Post-Solver Contact Physics (Ground, Walls, and All Vehicle Hulls share identical thud & friction rules)
  for (let i = 0; i < RAGDOLL_NODE_COUNT; i++) {
    const i3 = i * 3;
    if (_nodeWallHit[i]) {
      const wLen = Math.hypot(_nodeWallPushX[i], _nodeWallPushZ[i]);
      if (wLen > 1e-6) {
        const wnx = _nodeWallPushX[i] / wLen;
        const wnz = _nodeWallPushZ[i] / wLen;
        const nvx = (pos[i3] - prev[i3]) * invStepDt;
        const nvz = (pos[i3 + 2] - prev[i3 + 2]) * invStepDt;
        const vn = nvx * wnx + nvz * wnz;
        if (vn < 0) {
          const inVn = -vn;
          const outVn = inVn > RAGDOLL_THUD_THRESHOLD_MPS ? Math.min(2.6, inVn * RAGDOLL_THUD_RESTITUTION) : 0;
          const tx = nvx - vn * wnx;
          const tz = nvz - vn * wnz;
          prev[i3] = pos[i3] - (tx * 0.62 + wnx * outVn) * stepDt;
          prev[i3 + 2] = pos[i3 + 2] - (tz * 0.62 + wnz * outVn) * stepDt;
        }
      }
    }

    if (_nodeVehHit[i]) {
      const nvx = (pos[i3] - prev[i3]) * invStepDt;
      const nvy = (pos[i3 + 1] - prev[i3 + 1]) * invStepDt;
      const nvz = (pos[i3 + 2] - prev[i3 + 2]) * invStepDt;
      const nx = _nodeVehNx[i];
      const ny = _nodeVehNy[i];
      const nz = _nodeVehNz[i];
      const vehVx = _nodeVehVx[i];
      const vehVz = _nodeVehVz[i];

      const rvx = nvx - vehVx;
      const rvy = nvy;
      const rvz = nvz - vehVz;
      const rvDotN = rvx * nx + rvy * ny + rvz * nz;
      const rvTx = rvx - rvDotN * nx;
      const rvTy = rvy - rvDotN * ny;
      const rvTz = rvz - rvDotN * nz;

      if (ny >= 0.45) {
        // Vehicle top surface (saddle/hood/windshield/roof): same Coulomb friction & zero-bounce rest as asphalt
        const tSpd = Math.hypot(rvTx, rvTy, rvTz);
        const baseTopFric = tSpd > 1.8 ? 0.71 : tSpd > 0.08 ? 0.36 : 0;
        const friction = baseTopFric === 0 ? 0 : Math.pow(baseTopFric, dtScale);
        const inVn = rvDotN < 0 ? -rvDotN : 0;
        const outVn =
          inVn > RAGDOLL_THUD_THRESHOLD_MPS ? Math.min(2.6, inVn * RAGDOLL_THUD_RESTITUTION) : 0;
        if (rvDotN < 0 || Math.abs(rvy) < 1.2) {
          const outVx = vehVx + rvTx * friction + nx * outVn;
          const outVy =
            outVn > 0 ? rvTy * friction + ny * outVn : ny > 0.78 ? 0 : Math.min(0, rvTy * friction);
          const outVz = vehVz + rvTz * friction + nz * outVn;
          prev[i3] = pos[i3] - outVx * stepDt;
          prev[i3 + 1] = pos[i3 + 1] - outVy * stepDt;
          prev[i3 + 2] = pos[i3 + 2] - outVz * stepDt;
        }
      } else if (rvDotN < 0) {
        // Vehicle vertical side / bumper: same impact thud & slide as colliding with a wall
        const inVn = -rvDotN;
        const outVn =
          inVn > RAGDOLL_THUD_THRESHOLD_MPS ? Math.min(2.6, inVn * RAGDOLL_THUD_RESTITUTION) : 0;
        const outVx = vehVx + rvTx * 0.62 + nx * outVn;
        const outVy = rvTy * 0.62 + ny * outVn;
        const outVz = vehVz + rvTz * 0.62 + nz * outVn;
        prev[i3] = pos[i3] - outVx * stepDt;
        prev[i3 + 1] = pos[i3 + 1] - outVy * stepDt;
        prev[i3 + 2] = pos[i3 + 2] - outVz * stepDt;
      }
    }

    const minY = _nodeGroundMinY[i];
    if (pos[i3 + 1] <= minY + 0.002) {
      if (pos[i3 + 1] < minY) pos[i3 + 1] = minY;
      _nodeGrounded[i] = 1;
    }

    if (_nodeGrounded[i]) {
      // Heavy asphalt Coulomb friction: time-scale invariant so slow-mo never brakes 6.25x harder
      const vxMps = (pos[i3] - prev[i3]) * invStepDt;
      const vzMps = (pos[i3 + 2] - prev[i3 + 2]) * invStepDt;
      const hSpeedMps = Math.hypot(vxMps, vzMps);
      const baseFric = hSpeedMps > 1.8 ? 0.71 : 0.36;
      const friction = Math.pow(baseFric, dtScale);
      prev[i3] = pos[i3] - (pos[i3] - prev[i3]) * friction;
      prev[i3 + 2] = pos[i3 + 2] - (pos[i3 + 2] - prev[i3 + 2]) * friction;

      // Heavy body thud on asphalt with minimal bounce; zero micro-jitter when resting
      const impactMps = _nodeImpactVy[i];
      if (impactMps > RAGDOLL_THUD_THRESHOLD_MPS) {
        const bounceMps = Math.min(2.6, impactMps * RAGDOLL_THUD_RESTITUTION);
        prev[i3 + 1] = pos[i3 + 1] + bounceMps * stepDt;
      } else if (pos[i3 + 1] <= minY + 0.003) {
        prev[i3 + 1] = pos[i3 + 1];
      }
    }
  }

  let peakImpactMps = 0;
  for (let i = 0; i < RAGDOLL_NODE_COUNT; i++) {
    const isCoreNode = i === RN_PELVIS || i === RN_SHOULDER_L || i === RN_SHOULDER_R || i === RN_HEAD;
    const nodeWeight = isCoreNode ? 1.0 : 0.85;
    const rawImp = Math.max(_nodeImpactVy[i], _nodeWallInVn[i], _nodeVehInVn[i]);
    if (rawImp * nodeWeight > peakImpactMps) {
      peakImpactMps = rawImp * nodeWeight;
    }
  }
  r.pendingImpactSpeedMps = peakImpactMps;

  // 4) Sync entity logical coordinates (lat/lng, verticalY, speed) from PELVIS node
  const pelX = pos[RN_PELVIS * 3];
  const pelY = pos[RN_PELVIS * 3 + 1];
  const pelZ = pos[RN_PELVIS * 3 + 2];
  const pelSurfY = surfaceHeightFn(pelX, pelZ);

  const clampedLat = clamp(zToLat(pelZ), bounds.south, bounds.north);
  const clampedLng = clamp(xToLng(pelX), bounds.west, bounds.east);
  entity.lat = clampedLat;
  entity.lng = clampedLng;

  r.pelvisGroundY = pelSurfY;
  const pelAlt = Math.max(0, pelY - (pelSurfY + RAGDOLL_NODE_RADIUS[RN_PELVIS]));
  r.pelvisHeightAboveGround = pelAlt;

  const invDt = 1 / stepDt;
  const pelVx = (pelX - prev[RN_PELVIS * 3]) * invDt;
  const pelVy = (pelY - prev[RN_PELVIS * 3 + 1]) * invDt;
  const pelVz = (pelZ - prev[RN_PELVIS * 3 + 2]) * invDt;

  entity.verticalY = pelAlt;
  entity.verticalVel = pelVy;
  entity.knockVx = pelVx;
  entity.knockVz = pelVz;
  entity.speed = Math.hypot(pelVx, pelVz);

  // Check if ragdoll is resting/supported on ground OR on top of any vehicle hull
  let vehTopSupportCount = 0;
  let supportVx = 0;
  let supportVz = 0;
  for (let i = 0; i < RAGDOLL_NODE_COUNT; i++) {
    if (_nodeVehTopSupport[i]) {
      vehTopSupportCount++;
      supportVx += _nodeVehVx[i];
      supportVz += _nodeVehVz[i];
    }
  }
  if (vehTopSupportCount > 0) {
    supportVx /= vehTopSupportCount;
    supportVz /= vehTopSupportCount;
  }

  let pelOnVeh = false;
  for (let vIdx = 0; vIdx < nearbyHullCount; vIdx++) {
    const vh = _nearbyVehHulls[vIdx];
    const dx = pelX - vh.x;
    const dz = pelZ - vh.z;
    const lx = dx * vh.fx + dz * vh.fz;
    const lz = dx * vh.rx + dz * vh.rz;
    if (Math.abs(lx) <= vh.halfL + 0.25 && Math.abs(lz) <= vh.halfW + 0.25) {
      sampleVehicleHullProfileInPlace(vh.kind, vh.fallen, lx, vh.halfL, _hullSampleScratch);
      const roofWorldY = vh.baseY + _hullSampleScratch.roofH + RAGDOLL_NODE_RADIUS[RN_PELVIS];
      if (Math.abs(pelY - roofWorldY) < 0.28) {
        pelOnVeh = true;
        if (vehTopSupportCount === 0) {
          supportVx = vh.vx;
          supportVz = vh.vz;
        }
        break;
      }
    }
  }

  // Measure total ragdoll kinetic speed relative to supporting surface for clean sleeping & get-up
  let maxRelNodeSpd = 0;
  for (let i = 0; i < RAGDOLL_NODE_COUNT; i++) {
    const i3 = i * 3;
    const rvx = (pos[i3] - prev[i3]) * invDt - supportVx;
    const rvy = (pos[i3 + 1] - prev[i3 + 1]) * invDt;
    const rvz = (pos[i3 + 2] - prev[i3 + 2]) * invDt - supportVz;
    const ns = Math.hypot(rvx, rvy, rvz);
    if (ns > maxRelNodeSpd) maxRelNodeSpd = ns;
  }

  const grounded = pelAlt < 0.22;
  const supported = grounded || pelOnVeh || (vehTopSupportCount > 0 && Math.abs(pelVy) < 1.2);
  if (supported || (r.phaseTime > 1.5 && maxRelNodeSpd < 0.55)) {
    r.holdTimer = Math.max(0, r.holdTimer - stepDt);
  }

  if (supported && maxRelNodeSpd < 0.55) {
    r.sleepTimer += stepDt;
    // Extra settling micro-damping relative to supporting surface so resting limbs never twitch
    const settleDamp = Math.pow(0.65, dtScale);
    for (let i = 0; i < RAGDOLL_NODE_COUNT; i++) {
      const i3 = i * 3;
      const rdx = pos[i3] - prev[i3] - supportVx * stepDt;
      const rdy = pos[i3 + 1] - prev[i3 + 1];
      const rdz = pos[i3 + 2] - prev[i3 + 2] - supportVz * stepDt;
      prev[i3] = pos[i3] - (supportVx * stepDt + rdx * settleDamp);
      prev[i3 + 1] = pos[i3 + 1] - rdy * settleDamp;
      prev[i3 + 2] = pos[i3 + 2] - (supportVz * stepDt + rdz * settleDamp);
    }
    if (r.sleepTimer > 0.35 && Math.hypot(supportVx, supportVz) < 0.4) {
      for (let i = 0; i < RAGDOLL_NODE_COUNT * 3; i++) {
        prev[i] = pos[i];
      }
      r.sleeping = true;
    }
  } else {
    r.sleepTimer = 0;
  }

  r.prevStepDt = stepDt;

  // Transition living character smoothly into crouch-to-stand get-up once settled & holdTimer elapsed
  if (allowGetup && r.alive && (supported || r.phaseTime > 2.2) && maxRelNodeSpd < 0.9 && r.holdTimer <= 0) {
    beginRagdollGetup(entity, r, surfaceHeightFn, pushPointOutOfWorld, bounds, vehicles);
  }

  return true;
}

function resolveSafeGetupXZInPlace(
  pelX: number,
  pelZ: number,
  pushPointOutOfWorld: (x: number, z: number, radius: number) => { x: number; z: number; hit: boolean },
  bounds: UrbanBounds,
  vehicles?: ReadonlyArray<Vehicle>
): { x: number; z: number } {
  let tx = pelX;
  let tz = pelZ;

  if (vehicles && vehicles.length > 0) {
    for (let pass = 0; pass < 2; pass++) {
      let moved = false;
      for (let vIdx = 0; vIdx < vehicles.length; vIdx++) {
        const v = vehicles[vIdx];
        const vx = lngToX(v.lng);
        const vz = latToZ(v.lat);
        const halfL = v.lengthM * 0.5 + 0.52;
        const isFallenMoto = v.kind === 'moto' && Boolean(v.fallen);
        const baseHalfW =
          v.kind === 'moto'
            ? isFallenMoto
              ? Math.max(0.56, v.widthM * 0.72)
              : Math.min(v.widthM * 0.5, 0.42)
            : v.widthM * 0.5;
        const halfW = baseHalfW + 0.52;

        const dx = tx - vx;
        const dz = tz - vz;
        if (Math.abs(dx) > halfL + 1.5 && Math.abs(dz) > halfL + 1.5) continue;

        const fx = Math.cos(v.heading);
        const fz = Math.sin(v.heading);
        const rx = -fz;
        const rz = fx;
        const localF = dx * fx + dz * fz;
        const localR = dx * rx + dz * rz;

        if (Math.abs(localF) < halfL && Math.abs(localR) < halfW) {
          const penR = halfW - Math.abs(localR);
          const penF = halfL - Math.abs(localF);
          if (penR <= penF) {
            const s = localR >= 0 ? 1 : -1;
            const candX = tx + rx * s * (penR + 0.08);
            const candZ = tz + rz * s * (penR + 0.08);
            const chk = pushPointOutOfWorld(candX, candZ, 0.48);
            if (!chk.hit) {
              tx = candX;
              tz = candZ;
            } else {
              tx = tx - rx * s * (halfW + Math.abs(localR) + 0.08);
              tz = tz - rz * s * (halfW + Math.abs(localR) + 0.08);
            }
          } else {
            const s = localF >= 0 ? 1 : -1;
            tx += fx * s * (penF + 0.08);
            tz += fz * s * (penF + 0.08);
          }
          moved = true;
        }
      }
      if (!moved) break;
    }
  }

  const safeWorld = pushPointOutOfWorld(tx, tz, 0.48);
  tx = safeWorld.x;
  tz = safeWorld.z;
  const clampedLat = clamp(zToLat(tz), bounds.south, bounds.north);
  const clampedLng = clamp(xToLng(tx), bounds.west, bounds.east);
  return { x: lngToX(clampedLng), z: latToZ(clampedLat) };
}

function beginRagdollGetup(
  entity: PlayerState | Pedestrian,
  r: RagdollState,
  surfaceHeightFn: (x: number, z: number) => number,
  pushPointOutOfWorld: (x: number, z: number, radius: number) => { x: number; z: number; hit: boolean },
  bounds: UrbanBounds,
  vehicles?: ReadonlyArray<Vehicle>
): void {
  r.phase = 'getup';
  r.phaseTime = 0;
  r.getupProgress = 0;
  r.sleeping = false;
  r.getupStartPos.set(r.pos);

  // Preserve natural facing direction from lying torso (chest - pelvis projected on XZ)
  const f = computeRagdollTorsoFrameInPlace(r.pos, _frame);
  const hx = Math.hypot(f.upX, f.upZ) > 0.15 ? f.upX : f.fwdX;
  const hz = Math.hypot(f.upX, f.upZ) > 0.15 ? f.upZ : f.fwdZ;
  if (Math.hypot(hx, hz) > 0.05) {
    r.getupHeading = Math.atan2(hz, hx);
  } else {
    r.getupHeading = entity.heading;
  }

  const px = r.pos[RN_PELVIS * 3];
  const pz = r.pos[RN_PELVIS * 3 + 2];
  const safeTarget = resolveSafeGetupXZInPlace(px, pz, pushPointOutOfWorld, bounds, vehicles);
  r.getupStartX = px;
  r.getupStartZ = pz;
  r.getupTargetX = safeTarget.x;
  r.getupTargetZ = safeTarget.z;
  r.pelvisGroundY = surfaceHeightFn(px, pz);
}
