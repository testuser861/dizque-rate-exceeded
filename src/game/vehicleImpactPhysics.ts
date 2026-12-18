import {
  CALDAS_URBAN_BOUNDS,
  createWaterSample,
  getSurfaceAtXZ,
  getTerrainSlopeXZInPlace,
  getWaterStateAtXZInPlace,
  latToZ,
  lngToX,
  metersXZToLatLng,
  projectToSidewalkXZ,
  surfaceHeightAtXZ,
  xToLng,
  zToLat,
} from './geo';
import { stepEuphoriaBody } from './euphoriaPhysics';
import { RN_PELVIS, resetRagdollState, stepRagdoll, triggerRagdoll } from './ragdollPhysics';
import type { Pedestrian, PlayerState, UrbanBounds, Vehicle } from './types';
import { getVehicleCabinBallisticSpec } from './vehicleBallistics';
import {
  applyVehiclePanelImpact,
  classifyVehicleContactZone,
  stepVehicleHoodTrunkPhysics,
} from './vehiclePanelDamage';
import { getVehicleChassisSpec, getVehicleHullBounds } from './vehicleSuspension';

const _passiveWaterScratch = createWaterSample();

export const VEHICLE_GRAVITY = 24.5;
export const RIDER_GRAVITY = 24.5;
/** Minimum impact delta-V (m/s) required to throw a rider off a motorcycle and topple the bike */
export const MOTO_EJECT_DV_THRESHOLD = 7.8;
/** Minimum pre-impact motorcycle speed (m/s, ~65 km/h) required to eject the player */
export const MOTO_PLAYER_EJECT_MIN_SPEED = 18.0;
/** Resting lean angle (radians, ~79 deg) when a motorcycle has toppled onto the asphalt */
export const MOTO_FALL_REST_RAD = 1.38;

/**
 * Determines whether a motorcycle impact should eject its rider and topple the bike.
 * For the player, BOTH high pre-impact speed AND a momentum-stopping impact are required:
 * glancing scrapes, low-speed bumps, or impacts where forward momentum continues do NOT eject.
 */
export function shouldEjectMotoRider(
  moto: Pick<Vehicle, 'kind' | 'occupiedBy' | 'heading' | 'speed' | 'lateralSpeed' | 'fallen'>,
  preVx: number,
  preVz: number,
  impactDv: number,
  forceDynamicCrash = false
): boolean {
  if (moto.kind !== 'moto') return false;
  if (impactDv < MOTO_EJECT_DV_THRESHOLD && !moto.fallen && !forceDynamicCrash) return false;
  if (moto.occupiedBy !== 'player') {
    return true;
  }

  const preSpeed = Math.hypot(preVx, preVz);
  if (forceDynamicCrash) {
    return preSpeed >= 10.5 || impactDv >= 5.2;
  }
  if (preSpeed < MOTO_PLAYER_EJECT_MIN_SPEED) {
    return false;
  }

  const fwdX = Math.cos(moto.heading);
  const fwdZ = Math.sin(moto.heading);
  const rightX = -fwdZ;
  const rightZ = fwdX;
  const postVx = fwdX * moto.speed + rightX * moto.lateralSpeed;
  const postVz = fwdZ * moto.speed + rightZ * moto.lateralSpeed;

  const preDirX = preVx / preSpeed;
  const preDirZ = preVz / preSpeed;
  const postAlongPre = postVx * preDirX + postVz * preDirZ;
  const momentumLoss = preSpeed - postAlongPre;
  const maxSurvivingForward = Math.max(5.5, preSpeed * 0.28);

  return postAlongPre <= maxSurvivingForward && momentumLoss >= 12.5;
}

/** Suspension contact rebound span (m) before a tire leaves the ground surface */
const WHEEL_CONTACT_SPAN = 0.14;
/** Maximum visual/physical wheel droop below chassis while airborne (m) */
export const WHEEL_MAX_DROOP = 0.10;
/** Spring constant per unit vehicle mass so equilibrium sag === WHEEL_CONTACT_SPAN exactly */
const WHEEL_SPRING_K = VEHICLE_GRAVITY / WHEEL_CONTACT_SPAN; // 175 s^-2
/** Critically-tuned vertical suspension damping (zeta ~ 0.78) for heavy, planted bump absorption */
const WHEEL_DAMPER_C = 20.5;

const _slopeScratch = { pitch: 0, roll: 0 };
const _wheelGroundScratch = [0, 0, 0, 0];

let _ejectedMotoPedCounter = 1;

export type VehicleHitZone = 'front' | 'rear' | 'side';

export interface RigidBodyCollisionOutput {
  /** Linear impulse magnitude along contact normal */
  jNormal: number;
  /** Delta-V experienced by body A (m/s) */
  deltaVa: number;
  /** Delta-V experienced by body B (m/s) */
  deltaVb: number;
  /** Closing speed along normal prior to impulse (m/s) */
  closingSpeed: number;
  /** Striker share for A in [0..1] (1 = A was the faster/ramming vehicle, 0 = B was the faster/ramming vehicle) */
  strikerShareA?: number;
  /** Hit zone on vehicle A */
  hitZoneA?: VehicleHitZone;
  /** Hit zone on vehicle B */
  hitZoneB?: VehicleHitZone;
  /** Local side sign on vehicle A (-1 = left/driver, +1 = right/passenger) */
  hitSideA?: -1 | 1;
  /** Local side sign on vehicle B (-1 = left/driver, +1 = right/passenger) */
  hitSideB?: -1 | 1;
}

export function createRigidBodyCollisionOutput(): RigidBodyCollisionOutput {
  return {
    jNormal: 0,
    deltaVa: 0,
    deltaVb: 0,
    closingSpeed: 0,
    strikerShareA: 0.5,
    hitZoneA: 'front',
    hitZoneB: 'front',
    hitSideA: 1,
    hitSideB: 1,
  };
}

function normAngle(angle: number): number {
  if (!Number.isFinite(angle)) return 0;
  if (angle > -Math.PI && angle <= Math.PI) return angle;
  const twoPi = Math.PI * 2;
  let a = ((angle + Math.PI) % twoPi + twoPi) % twoPi - Math.PI;
  if (a <= -Math.PI) a += twoPi;
  return a;
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function classifyHitZone(uF: number): VehicleHitZone {
  if (uF > 0.36) return 'front';
  if (uF < -0.36) return 'rear';
  return 'side';
}

/**
 * Exact 2D rigid-body moment of inertia for a rectangular vehicle hull:
 * I = (1/12) * m * (L^2 + W^2).
 */
export function computeVehicleInertia(v: Vehicle): number {
  return Math.max(85, (v.mass * (v.lengthM * v.lengthM + v.widthM * v.widthM)) / 12);
}

/**
 * Resolves a genuine 3D-coupled rigid-body vehicle-vs-vehicle collision impulse factoring in:
 * - Pre-collision speed dominance (who struck whom vs. head-on symmetry)
 * - Vehicle mass & footprint bulk asymmetry (heavy Chivas/SUVs plow lighter cars without bouncing)
 * - Exact local hit zone (front bumper, rear bumper, side T-bone, or fender/quarter corner for PIT spin-outs)
 * - Rotational inertia & lever-arm yaw torque + tangential Coulomb friction
 * - Localized 3D suspension pitch/roll impulses scaled by CG height & hit zone
 * - Asymmetric transient tire traction shock & AI stun so struck/slower cars skid and spin naturally
 */
export function applyRigidBodyVehicleCollisionInPlace(
  a: Vehicle,
  b: Vehicle,
  ax: number,
  az: number,
  bx: number,
  bz: number,
  nx: number,
  nz: number,
  contactX: number,
  contactZ: number,
  out: RigidBodyCollisionOutput
): RigidBodyCollisionOutput {
  const aFwdX = Math.cos(a.heading);
  const aFwdZ = Math.sin(a.heading);
  const aRightX = -aFwdZ;
  const aRightZ = aFwdX;

  const bFwdX = Math.cos(b.heading);
  const bFwdZ = Math.sin(b.heading);
  const bRightX = -bFwdZ;
  const bRightZ = bFwdX;

  const vAx = aFwdX * a.speed + aRightX * a.lateralSpeed;
  const vAz = aFwdZ * a.speed + aRightZ * a.lateralSpeed;
  const vBx = bFwdX * b.speed + bRightX * b.lateralSpeed;
  const vBz = bFwdZ * b.speed + bRightZ * b.lateralSpeed;

  const wA = a.yawVel ?? 0;
  const wB = b.yawVel ?? 0;

  // Contact lever arms from each vehicle's center of mass
  const rAx = contactX - ax;
  const rAz = contactZ - az;
  const rBx = contactX - bx;
  const rBz = contactZ - bz;

  // Normalized local hit coordinates: uF in [-1..1] (rear..front), uR in [-1..1] (left..right)
  const aHalfL = Math.max(0.5, a.lengthM * 0.5);
  const aHalfW = Math.max(0.3, a.widthM * 0.5);
  const bHalfL = Math.max(0.5, b.lengthM * 0.5);
  const bHalfW = Math.max(0.3, b.widthM * 0.5);

  const aHitF = rAx * aFwdX + rAz * aFwdZ;
  const aHitR = rAx * aRightX + rAz * aRightZ;
  const aUf = clamp(aHitF / aHalfL, -1, 1);
  const aUr = clamp(aHitR / aHalfW, -1, 1);

  const bHitF = rBx * bFwdX + rBz * bFwdZ;
  const bHitR = rBx * bRightX + rBz * bRightZ;
  const bUf = clamp(bHitF / bHalfL, -1, 1);
  const bUr = clamp(bHitR / bHalfW, -1, 1);

  const hitZoneA = classifyHitZone(aUf);
  const hitZoneB = classifyHitZone(bUf);

  // Determine which vehicle was driving faster into the impact
  const preSpeedA = Math.hypot(vAx, vAz);
  const preSpeedB = Math.hypot(vBx, vBz);
  const driveInA = Math.max(0, vAx * nx + vAz * nz);
  const driveInB = Math.max(0, -(vBx * nx + vBz * nz));
  const strikerScoreA = driveInA + preSpeedA * 0.25;
  const strikerScoreB = driveInB + preSpeedB * 0.25;
  const strikerShareA =
    strikerScoreA + strikerScoreB > 1e-4 ? clamp(strikerScoreA / (strikerScoreA + strikerScoreB), 0, 1) : 0.5;
  const strikerShareB = 1 - strikerShareA;

  // Contact point velocities including angular velocity: v_pt = v + w x r
  const vpAx = vAx - wA * rAz;
  const vpAz = vAz + wA * rAx;
  const vpBx = vBx - wB * rBz;
  const vpBz = vBz + wB * rBx;

  const relVx = vpAx - vpBx;
  const relVz = vpAz - vpBz;
  const closing = relVx * nx + relVz * nz;

  out.closingSpeed = closing;
  out.jNormal = 0;
  out.deltaVa = 0;
  out.deltaVb = 0;
  out.strikerShareA = strikerShareA;
  out.hitZoneA = hitZoneA;
  out.hitZoneB = hitZoneB;
  const nAR = nx * aRightX + nz * aRightZ;
  const nBR = -(nx * bRightX + nz * bRightZ);
  out.hitSideA = nAR * 0.62 + aUr * 0.38 < 0 ? -1 : 1;
  out.hitSideB = nBR * 0.62 + bUr * 0.38 < 0 ? -1 : 1;

  if (closing <= 0) {
    return out;
  }

  const massA = Math.max(120, a.mass);
  const massB = Math.max(120, b.mass);
  const bulkA = Math.max(1.2, a.lengthM * a.widthM);
  const bulkB = Math.max(1.2, b.lengthM * b.widthM);
  // Blend nominal mass with structural bulk (20%) so large/long chassis (Chiva/SUV) feel solidly planted
  const effMassA = massA * (0.85 + 0.15 * Math.min(2.2, bulkA / 8.5));
  const effMassB = massB * (0.85 + 0.15 * Math.min(2.2, bulkB / 8.5));

  const invMa = 1 / effMassA;
  const invMb = 1 / effMassB;
  const invIa = 1 / computeVehicleInertia(a);
  const invIb = 1 / computeVehicleInertia(b);

  const rAxN = rAx * nz - rAz * nx;
  const rBxN = rBx * nz - rBz * nx;

  // Plastic structural crush restitution: lower when heavy striker plows lighter target or head-on crumple
  const massAsymmetry = Math.max(effMassA, effMassB) / Math.max(1, Math.min(effMassA, effMassB));
  const heavyStrikeAtten = massAsymmetry > 1.45 ? 0.72 : 1.0;
  const baseRestitution = closing > 15 ? 0.16 : closing > 7 ? 0.11 : 0.06;
  const restitution = baseRestitution * heavyStrikeAtten;

  const denomN = invMa + invMb + rAxN * rAxN * invIa + rBxN * rBxN * invIb;
  const jN = ((1 + restitution) * closing) / Math.max(1e-6, denomN);

  // Tangential Coulomb friction impulse (metallic scrape / PIT lateral bite):
  // shallow sideswipes glide with sparks instead of hooking bumpers, while head-on/T-bone hits bite realistically
  const tx = -nz;
  const tz = nx;
  const relVt = relVx * tx + relVz * tz;
  const relTotal = Math.hypot(relVx, relVz);
  const impactAngleRatio = relTotal > 0.25 ? clamp(closing / relTotal, 0, 1) : 1;
  const rAxT = rAx * tz - rAz * tx;
  const rBxT = rBx * tz - rBz * tx;
  const denomT = invMa + invMb + rAxT * rAxT * invIa + rBxT * rBxT * invIb;
  const mu = clamp(0.14 + 0.30 * impactAngleRatio, 0.14, 0.44);
  let jT = -relVt / Math.max(1e-6, denomT);
  const maxJt = jN * mu;
  if (jT > maxJt) jT = maxJt;
  else if (jT < -maxJt) jT = -maxJt;

  const impX = jN * nx + jT * tx;
  const impZ = jN * nz + jT * tz;

  const dvAx = -impX * invMa;
  const dvAz = -impZ * invMa;
  const dvBx = impX * invMb;
  const dvBz = impZ * invMb;

  const postAx = vAx + dvAx;
  const postAz = vAz + dvAz;
  const postBx = vBx + dvBx;
  const postBz = vBz + dvBz;

  a.speed = postAx * aFwdX + postAz * aFwdZ;
  a.lateralSpeed = postAx * aRightX + postAz * aRightZ;
  b.speed = postBx * bFwdX + postBz * bFwdZ;
  b.lateralSpeed = postBx * bRightX + postBz * bRightZ;

  // Rotational yaw impulse: corner/PIT hits on the slower/struck car induce stronger whip spin,
  // while a heavy straight-on striker tracks cleanly through impact.
  const cornerA = Math.abs(aUf) * Math.abs(aUr);
  const cornerB = Math.abs(bUf) * Math.abs(bUr);
  const strikerFrontA = strikerShareA > 0.65 && hitZoneA === 'front';
  const strikerFrontB = strikerShareB > 0.65 && hitZoneB === 'front';
  const torqueGainA =
    (strikerFrontA ? 0.66 : strikerShareA > 0.6 && aUf > 0.45 ? 0.90 : 1.18) +
    (strikerShareA < 0.45 ? 0.48 * cornerA : 0.12 * cornerA);
  const torqueGainB =
    (strikerFrontB ? 0.66 : strikerShareB > 0.6 && bUf > 0.45 ? 0.90 : 1.18) +
    (strikerShareB < 0.45 ? 0.48 * cornerB : 0.12 * cornerB);

  const torqueA = rAx * -impZ - rAz * -impX;
  const torqueB = rBx * impZ - rBz * impX;
  a.yawVel = clamp(wA + torqueA * invIa * torqueGainA, -8.8, 8.8);
  b.yawVel = clamp(wB + torqueB * invIb * torqueGainB, -8.8, 8.8);

  const deltaVa = Math.hypot(dvAx, dvAz);
  const deltaVb = Math.hypot(dvBx, dvBz);

  // Local-frame delta-V components drive zone-accurate 3D pitch/roll, shudder, and asymmetric tire slip
  const aLatHit = dvAx * aRightX + dvAz * aRightZ;
  const aLongHit = dvAx * aFwdX + dvAz * aFwdZ;
  const bLatHit = dvBx * bRightX + dvBz * bRightZ;
  const bLongHit = dvBx * bFwdX + dvBz * bFwdZ;

  const applyBodyDynamics = (
    v: Vehicle,
    otherMass: number,
    longHit: number,
    latHit: number,
    dv: number,
    uF: number,
    uR: number,
    strikerShare: number,
    hitZone: VehicleHitZone
  ) => {
    const cgRollScale =
      v.kind === 'chiva' ? 0.32 : v.kind === 'suv' ? 0.24 : v.kind === 'moto' ? 0.28 : 0.18;
    const cgPitchScale = v.kind === 'chiva' ? 0.16 : v.kind === 'moto' ? 0.38 : 0.17;

    // Hit-zone leverage: bumper impacts pitch more; side T-bones roll more; corner hits couple both
    const longLever = hitZone === 'side' ? 0.72 : 0.92 + 0.42 * Math.abs(uF);
    const latLever = hitZone === 'side' ? 1.12 + 0.40 * Math.abs(uR) : 0.78 + 0.38 * Math.abs(uR);
    const cornerCrossRoll = -uR * Math.abs(longHit) * 0.055;
    const cornerCrossPitch = uF * Math.abs(latHit) * 0.050;

    // Only extreme broadside impacts trip high-CG / struck cars; driven cars stay far more planted
    const heavyRollTripBoost =
      v.kind !== 'moto' && Math.abs(latHit) > 16.0
        ? 1.0 + Math.min(0.45, (Math.abs(latHit) - 16.0) * (v.kind === 'chiva' || v.kind === 'suv' ? 0.055 : 0.04))
        : 1.0;
    const playerDriveStability =
      v.kind !== 'moto' && v.occupiedBy === 'player' ? (strikerShare > 0.45 ? 0.38 : 0.52) : 1.0;

    // 3D-coupled pitch & roll angular velocity impulses
    const rawPitchKick = (longHit * cgPitchScale * longLever + cornerCrossPitch) * playerDriveStability;
    const rawRollKick = (-latHit * cgRollScale * latLever + cornerCrossRoll) * heavyRollTripBoost * playerDriveStability;
    const maxColPitch = v.occupiedBy === 'player' && v.kind !== 'moto' ? 3.8 : 9.0;
    const maxColRoll = v.occupiedBy === 'player' && v.kind !== 'moto' ? 4.2 : 10.0;
    v.pitchVel = clamp((v.pitchVel ?? 0) + rawPitchKick, -maxColPitch, maxColPitch);
    v.rollVel = clamp((v.rollVel ?? 0) + rawRollKick, -maxColRoll, maxColRoll);
    v.pitchImpulse = clamp(v.pitchImpulse + longHit * 0.014 * longLever, -0.22, 0.22);
    v.rollAngle = clamp((v.rollAngle ?? 0) - latHit * 0.02 * latLever, -0.28, 0.28);

    // Kinetic suspension & chassis shudder recoil (stronger on bumper/side impacts, zero white flash)
    const victimShock = 1 + (1 - strikerShare) * 0.38;
    const massDisadvantage = clamp(otherMass / Math.max(120, v.mass), 0.52, 1.55);
    v.suspVel = (v.suspVel ?? 0) + Math.min(3.4, dv * 0.17 * (hitZone === 'side' ? 1.15 : 1.0));
    if (dv > 1.0) {
      v.impactShudder = Math.max(v.impactShudder ?? 0, clamp((dv * victimShock) / 10.5, 0.1, 1.0));
    }

    // Transient tire traction shock: slower/struck, lighter, and laterally-hit vehicles break grip far more easily
    // than a heavy fast striker plowing straight ahead (gentle low-speed taps < 2.2 m/s dv never break grip).
    const isFrontStriker = strikerShare > 0.65 && hitZone === 'front';
    const strikerHoldScale = isFrontStriker ? 0.58 : 1.0;
    const lateralBias = hitZone === 'side' ? 1.32 : Math.abs(uF) > 0.45 && Math.abs(uR) > 0.45 ? 1.24 : 0.92;
    const effectiveSlipDv = dv * victimShock * lateralBias * strikerHoldScale * (0.72 + 0.28 * massDisadvantage);
    if (dv > 2.2 && effectiveSlipDv > 4.1) {
      const lossSec = clamp(0.16 + (effectiveSlipDv - 4.1) * 0.06, 0.16, 1.05) * (isFrontStriker ? 0.55 : 1.0);
      v.tractionLossTimer = Math.max(v.tractionLossTimer ?? 0, lossSec);
    }

    // Only heavy-energy impacts briefly unweight the suspension (driven player car stays planted; struck/parked cars hop)
    const popThreshold =
      v.kind === 'moto'
        ? 7.8
        : v.occupiedBy === 'player'
        ? 14.5
        : v.kind === 'chiva'
        ? 10.2
        : 7.8;
    if (dv > popThreshold) {
      const popScale = v.kind === 'moto' ? 0.26 : v.occupiedBy === 'player' ? 0.10 : 0.165;
      const hop = Math.min(2.2, (dv - popThreshold) * popScale);
      v.verticalVel = Math.max(v.verticalVel ?? 0, hop);
      if (v.bodyY !== undefined && hop > 0.65) {
        v.bodyY += 0.014;
      }
      if ((v.verticalY ?? 0) < 0.014 && hop > 0.65) {
        v.verticalY = 0.014;
      }
    }

    // NPC AI stun so struck traffic cars skid/spin authentically before resuming AI throttle
    const stunTriggerDv = dv * (1 + (1 - strikerShare) * 0.35);
    if (v.occupiedBy === 'npc' && stunTriggerDv > 2.6) {
      v.impactStunTimer = Math.max(v.impactStunTimer ?? 0, clamp(0.42 + stunTriggerDv * 0.085, 0.42, 1.85));
    }
  };

  applyBodyDynamics(a, massB, aLongHit, aLatHit, deltaVa, aUf, aUr, strikerShareA, hitZoneA);
  applyBodyDynamics(b, massA, bLongHit, bLatHit, deltaVb, bUf, bUr, strikerShareB, hitZoneB);

  out.jNormal = jN;
  out.deltaVa = deltaVa;
  out.deltaVb = deltaVb;
  return out;
}

/**
 * Triggers authentic motorcycle topple & Euphoria rider ejection (for BOTH Player and NPC riders)
 * when a motorcycle takes a collision above `MOTO_EJECT_DV_THRESHOLD`.
 */
export function triggerMotoCrashEjection(
  moto: Vehicle,
  pushDirX: number,
  pushDirZ: number,
  impactDv: number,
  player: PlayerState,
  peds: Pedestrian[],
  callbacks?: {
    onMotoEject?: (moto: Vehicle, isPlayer: boolean, impactDv: number) => void;
    /** Pre-collision motorcycle world X velocity (m/s) before wall/vehicle rebound */
    preVx?: number;
    /** Pre-collision motorcycle world Z velocity (m/s) before wall/vehicle rebound */
    preVz?: number;
    /** Optional striking vehicle pre-collision world X velocity (m/s) for T-bone/rear-end transfer */
    otherPreVx?: number;
    /** Optional striking vehicle pre-collision world Z velocity (m/s) for T-bone/rear-end transfer */
    otherPreVz?: number;
    /** Optional striking vehicle mass (kg) so heavy cars send lightweight motos flying */
    otherMass?: number;
    /** Optional striking vehicle kind */
    otherKind?: Vehicle['kind'];
    /** Dynamic instability crash override (e.g. heavy pedestrian/ragdoll hit while leaned or wheelieing) */
    forceDynamicCrash?: boolean;
    /** Launch BOTH the motorcycle and its rider flying together through the air */
    launchTogetherWithMoto?: boolean;
    /** Fraction of pre-impact horizontal speed retained by the flying motorcycle (default 0.72) */
    motoLaunchSpeedScale?: number;
    /** Explicit upward launch velocity (m/s) when launching motorcycle and rider together */
    motoLaunchVy?: number;
  }
): boolean {
  if (moto.kind !== 'moto') return false;

  const fwdX = Math.cos(moto.heading);
  const fwdZ = Math.sin(moto.heading);
  const rightX = -fwdZ;
  const rightZ = fwdX;

  const bikeVx = callbacks?.preVx ?? (fwdX * moto.speed + rightX * moto.lateralSpeed);
  const bikeVz = callbacks?.preVz ?? (fwdZ * moto.speed + rightZ * moto.lateralSpeed);
  if (!shouldEjectMotoRider(moto, bikeVx, bikeVz, impactDv, Boolean(callbacks?.forceDynamicCrash))) return false;

  const latPush = pushDirX * rightX + pushDirZ * rightZ;
  const fallSide: -1 | 1 =
    moto.fallSide ?? (Math.abs(latPush) > 0.15 ? (latPush >= 0 ? 1 : -1) : (moto.yawVel ?? 0) >= 0 ? 1 : -1);

  moto.fallen = true;
  moto.fallSide = fallSide;
  const tipKick = Math.min(9.5, 3.8 + impactDv * 0.34);
  moto.fallAngularVel = (moto.fallAngularVel ?? 0) + fallSide * tipKick;

  const mx = lngToX(moto.lng);
  const mz = latToZ(moto.lat);

  const pLen = Math.hypot(pushDirX, pushDirZ);
  const ux = pLen > 1e-4 ? pushDirX / pLen : fwdX;
  const uz = pLen > 1e-4 ? pushDirZ / pLen : fwdZ;

  // Real-world Newtonian inertia:
  // - Heavy car/SUV/chiva plowing into a lighter moto sends BOTH moto and rider flying together
  // - Max-speed moto pole knockdown launches BOTH moto and rider soaring together
  // - Fast moto ramming a slower car/wall: rider vaults OVER the handlebars preserving pre-impact forward velocity
  // - Side T-bone or rear-end hit while slow/stationary: rider inherits striking vehicle's push along ux/uz
  const preSpeed = Math.hypot(bikeVx, bikeVz);
  const preAlongPush = bikeVx * ux + bikeVz * uz;
  const otherAlongPush =
    callbacks?.otherPreVx !== undefined && callbacks?.otherPreVz !== undefined
      ? callbacks.otherPreVx * ux + callbacks.otherPreVz * uz
      : 0;
  const otherMass = callbacks?.otherMass ?? 0;
  const isHeavyVehicleHit =
    otherMass > moto.mass * 1.8 &&
    callbacks?.otherKind !== undefined &&
    callbacks.otherKind !== 'moto' &&
    impactDv >= 8.0;
  const motoHeadOnResist = Math.max(0, -preAlongPush);
  const carDrive = Math.max(0, otherAlongPush);
  const heavyVehicleOverpowers =
    isHeavyVehicleHit &&
    carDrive > Math.max(3.5, motoHeadOnResist * (moto.occupiedBy === 'player' ? 0.65 : 0.45));

  const forwardCarry = clamp(0.86 + Math.min(0.08, preSpeed * 0.002), 0.86, 0.94);

  let launchVx: number;
  let launchVz: number;
  let launchDirX: number;
  let launchDirZ: number;
  let launchVy: number;

  if (callbacks?.launchTogetherWithMoto) {
    // Launch BOTH the motorcycle and its rider together along the pre-impact forward path
    const keepFrac = callbacks.motoLaunchSpeedScale ?? 0.72;
    const bikePostVx = bikeVx * keepFrac + rightX * fallSide * 1.15;
    const bikePostVz = bikeVz * keepFrac + rightZ * fallSide * 1.15;
    moto.speed = bikePostVx * fwdX + bikePostVz * fwdZ;
    moto.lateralSpeed = bikePostVx * rightX + bikePostVz * rightZ;

    const bikeLaunchVy = callbacks.motoLaunchVy ?? clamp(7.2 + preSpeed * 0.08, 7.2, 10.6);
    moto.verticalVel = Math.max(moto.verticalVel ?? 0, bikeLaunchVy);
    if (moto.bodyY !== undefined) {
      moto.bodyY += 0.22;
    }
    if ((moto.verticalY ?? 0) < 0.22) {
      moto.verticalY = 0.22;
    }
    moto.groundedWheelCount = 0;
    moto.yawVel = clamp((moto.yawVel ?? 0) + fallSide * 4.8, -9.5, 9.5);
    moto.pitchVel = clamp((moto.pitchVel ?? 0) - 3.6, -5.0, 5.0);

    launchVx = bikePostVx * 1.03 + rightX * fallSide * 0.85;
    launchVz = bikePostVz * 1.03 + rightZ * fallSide * 0.85;
    const lLen = Math.hypot(launchVx, launchVz) || 1;
    launchDirX = launchVx / lLen;
    launchDirZ = launchVz / lLen;
    launchVy = clamp(bikeLaunchVy + 0.45, 7.5, 11.2);
  } else if (heavyVehicleOverpowers) {
    // Launch BOTH the lighter motorcycle and its rider upward & forward along the heavy vehicle's impact path
    let bikePostVx = fwdX * moto.speed + rightX * moto.lateralSpeed;
    let bikePostVz = fwdZ * moto.speed + rightZ * moto.lateralSpeed;
    const postAlong = bikePostVx * ux + bikePostVz * uz;
    const minBikePush = Math.min(34, Math.max(12.5, carDrive * 0.88 + 4.0));
    if (postAlong < minBikePush) {
      const addPush = minBikePush - postAlong;
      bikePostVx += ux * addPush;
      bikePostVz += uz * addPush;
      moto.speed = bikePostVx * fwdX + bikePostVz * fwdZ;
      moto.lateralSpeed = bikePostVx * rightX + bikePostVz * rightZ;
    }

    const bikeLaunchVy = clamp(4.6 + (impactDv - MOTO_EJECT_DV_THRESHOLD) * 0.16, 4.6, 9.4);
    moto.verticalVel = Math.max(moto.verticalVel ?? 0, bikeLaunchVy);
    // Clear WHEEL_CONTACT_SPAN (0.14m) immediately so suspension dampers do not absorb the launch velocity
    if (moto.bodyY !== undefined) {
      moto.bodyY += 0.16;
    }
    if ((moto.verticalY ?? 0) < 0.16) {
      moto.verticalY = 0.16;
    }
    moto.groundedWheelCount = 0;
    moto.yawVel = clamp((moto.yawVel ?? 0) + fallSide * Math.min(6.2, 2.2 + impactDv * 0.12), -9.5, 9.5);
    moto.pitchVel = clamp((moto.pitchVel ?? 0) - 3.4, -5.0, 5.0);

    launchVx = bikePostVx * 0.96 + rightX * fallSide * 0.95;
    launchVz = bikePostVz * 0.96 + rightZ * fallSide * 0.95;
    const lLen = Math.hypot(launchVx, launchVz) || 1;
    launchDirX = launchVx / lLen;
    launchDirZ = launchVz / lLen;
    launchVy = clamp(bikeLaunchVy + 0.6, 5.2, 9.8);
  } else {
    moto.verticalVel = Math.max(
      moto.verticalVel ?? 0,
      Math.min(2.6, 0.8 + (impactDv - MOTO_EJECT_DV_THRESHOLD) * 0.12)
    );
    if (moto.bodyY !== undefined) {
      moto.bodyY += 0.018;
    }
    if ((moto.verticalY ?? 0) < 0.018) {
      moto.verticalY = 0.018;
    }

    if (preAlongPush < -3.0) {
      // Head-on / forward crash: preserve rider's pre-impact forward momentum over the bars
      launchVx = bikeVx * forwardCarry + rightX * fallSide * 0.75;
      launchVz = bikeVz * forwardCarry + rightZ * fallSide * 0.75;
      if (preSpeed < 10.0 && callbacks?.otherPreVx !== undefined && callbacks?.otherPreVz !== undefined) {
        const otherPush = Math.max(0, callbacks.otherPreVx * ux + callbacks.otherPreVz * uz);
        if (otherPush > preSpeed * 1.35) {
          const shove = Math.min(6.0, (otherPush - preSpeed) * 0.35);
          launchVx += ux * shove;
          launchVz += uz * shove;
        }
      }
      const lLen = Math.hypot(launchVx, launchVz) || 1;
      launchDirX = launchVx / lLen;
      launchDirZ = launchVz / lLen;
    } else {
      // Side/rear impact on slow or stationary bike: combine existing bike momentum with impact push
      const launchBoost = Math.min(10.5, 3.4 + impactDv * 0.34);
      launchVx = bikeVx * 0.85 + ux * launchBoost + rightX * fallSide * 0.85;
      launchVz = bikeVz * 0.85 + uz * launchBoost + rightZ * fallSide * 0.85;
      const lLen = Math.hypot(launchVx, launchVz) || 1;
      launchDirX = launchVx / lLen;
      launchDirZ = launchVz / lLen;
    }
    launchVy = Math.min(5.2, 2.3 + Math.max(preSpeed, impactDv) * 0.095);
  }

  const spinRate = fallSide * Math.min(7.5, 3.6 + impactDv * 0.16);
  const flyTogether = Boolean(heavyVehicleOverpowers || callbacks?.launchTogetherWithMoto);

  if (moto.occupiedBy === 'player' && player.vehicleId === moto.id) {
    moto.occupiedBy = 'none';
    player.vehicleId = null;

    // Position rider slightly forward/up over handlebars when flying forward, staying outside walls
    const spawnPushX = flyTogether
      ? launchDirX * 0.35
      : preAlongPush < -3.0
      ? ux * 0.32 + launchDirX * 0.25
      : ux * 0.65;
    const spawnPushZ = flyTogether
      ? launchDirZ * 0.35
      : preAlongPush < -3.0
      ? uz * 0.32 + launchDirZ * 0.25
      : uz * 0.65;
    const startX = mx + spawnPushX + rightX * fallSide * (flyTogether ? 0.65 : 0.45);
    const startZ = mz + spawnPushZ + rightZ * fallSide * (flyTogether ? 0.65 : 0.45);
    const ll = metersXZToLatLng(startX, startZ);
    player.lat = clamp(ll.lat, CALDAS_URBAN_BOUNDS.south, CALDAS_URBAN_BOUNDS.north);
    player.lng = clamp(ll.lng, CALDAS_URBAN_BOUNDS.west, CALDAS_URBAN_BOUNDS.east);
    player.heading = Math.atan2(launchDirZ, launchDirX);
    player.speed = Math.hypot(launchVx, launchVz);
    const startVertY = Math.max(0.55, (moto.verticalY ?? 0) + 0.55);
    const holdDur = Math.min(0.95, 0.45 + impactDv * 0.02);
    player.knockTimer = holdDur + 0.7;
    player.hitFlash = 1;

    // Very light initial ejection seat shock; real HP loss happens on ragdoll ground/wall/vehicle impact
    const dmg = Math.min(5, Math.max(2, Math.round(impactDv * 0.16)));
    player.hp = Math.max(0, player.hp - dmg);

    triggerRagdoll(player, {
      vx: launchVx,
      vy: launchVy,
      vz: launchVz,
      spinRate,
      impactZone: 'moto_eject',
      impactDirX: launchDirX,
      impactDirY: 0.35,
      impactDirZ: launchDirZ,
      impactStrength: Math.min(9.5, Math.max(preSpeed, impactDv) * 0.42),
      startVertY,
      holdDurationSec: holdDur,
      alive: player.hp > 0,
      fromMotoSeat: true,
    });

    callbacks?.onMotoEject?.(moto, true, impactDv);
    return true;
  }

  if (moto.occupiedBy === 'npc') {
    moto.occupiedBy = 'none';
    const spawnPushX = flyTogether
      ? launchDirX * 0.35
      : preAlongPush < -3.0
      ? ux * 0.32 + launchDirX * 0.25
      : ux * 0.65;
    const spawnPushZ = flyTogether
      ? launchDirZ * 0.35
      : preAlongPush < -3.0
      ? uz * 0.32 + launchDirZ * 0.25
      : uz * 0.65;
    const startX = mx + spawnPushX + rightX * fallSide * (flyTogether ? 0.65 : 0.45);
    const startZ = mz + spawnPushZ + rightZ * fallSide * (flyTogether ? 0.65 : 0.45);
    const sw = projectToSidewalkXZ(startX, startZ, 1);
    const ll = metersXZToLatLng(startX, startZ);
    const idNum = _ejectedMotoPedCounter++;
    const dmg = Math.min(75, Math.max(18, Math.round(impactDv * 3.1)));
    const hpLeft = Math.max(0, (moto.driverHp ?? 80) - dmg);
    const startVertY = Math.max(0.55, (moto.verticalY ?? 0) + 0.55);
    const ped: Pedestrian = {
      id: `ped-moto-fall-${idNum}`,
      lat: clamp(ll.lat, CALDAS_URBAN_BOUNDS.south, CALDAS_URBAN_BOUNDS.north),
      lng: clamp(ll.lng, CALDAS_URBAN_BOUNDS.west, CALDAS_URBAN_BOUNDS.east),
      heading: Math.atan2(launchDirZ, launchDirX),
      speed: Math.hypot(launchVx, launchVz),
      walkSpeed: 1.65,
      shirtColor: '#334155',
      hairColor: '#111827',
      role: 'citizen',
      state: 'ko',
      koTimer: hpLeft > 0 ? 4.8 : 999,
      walkPhase: 0,
      hitFlash: 1,
      targetNodeId: moto.aiTargetNodeId,
      prevNodeId: moto.aiPrevNodeId,
      sidewalkSide: sw.side,
      hp: hpLeft,
      maxHp: 80,
      dialogueText: hpLeft > 0 ? '¡Ay, mi moto!' : null,
      dialogueKind: 'danger',
      dialogueTimer: hpLeft > 0 ? 4.5 : 0,
    };
    triggerRagdoll(ped, {
      vx: launchVx,
      vy: launchVy,
      vz: launchVz,
      spinRate,
      impactZone: 'moto_eject',
      impactDirX: launchDirX,
      impactDirY: 0.35,
      impactDirZ: launchDirZ,
      impactStrength: Math.min(9.5, Math.max(preSpeed, impactDv) * 0.42),
      startVertY,
      holdDurationSec: hpLeft > 0 ? 2.2 : 999,
      alive: hpLeft > 0,
      fromMotoSeat: true,
    });
    peds.push(ped);
    callbacks?.onMotoEject?.(moto, false, impactDv);
    return true;
  }

  return true;
}

export interface MotoPedImpactOutput {
  ejected: boolean;
  pedDv: number;
  bikeDv: number;
  crashSeverity: number;
  pushBikeX: number;
  pushBikeZ: number;
  eccentricity: number;
}

export function createMotoPedImpactOutput(): MotoPedImpactOutput {
  return {
    ejected: false,
    pedDv: 0,
    bikeDv: 0,
    crashSeverity: 0,
    pushBikeX: 0,
    pushBikeZ: 0,
    eccentricity: 0,
  };
}

/**
 * Dynamic Newtonian collision solver for motorcycle-vs-pedestrian impacts:
 * - Unlike heavy 4-wheel cars, a 240 kg motorcycle + rider (~315 kg) feels real resistance
 *   against a ~75 kg NPC body: losing momentum, kicking handlebar yaw & roll, compressing forks,
 *   losing brief traction, and toppling / ejecting the rider when hit fast or off-balance
 *   (mid-lean, wheelie, stoppie, or consecutive hits).
 */
export function resolveMotoPedestrianImpactInPlace(
  moto: Vehicle,
  ped: Pedestrian,
  localF: number,
  localR: number,
  fx: number,
  fz: number,
  rx: number,
  rz: number,
  isRagdollBody: boolean,
  player: PlayerState,
  peds: Pedestrian[],
  callbacks:
    | {
        onCrash?: (lat: number, lng: number, severity: number, involvesPlayer: boolean) => void;
        onMotoEject?: (moto: Vehicle, isPlayer: boolean, impactDv: number) => void;
      }
    | undefined,
  out: MotoPedImpactOutput
): void {
  out.ejected = false;
  out.pedDv = 0;
  out.bikeDv = 0;
  out.crashSeverity = 0;
  out.pushBikeX = 0;
  out.pushBikeZ = 0;
  out.eccentricity = 0;

  if (moto.kind !== 'moto' || moto.fallen) return;

  const vAx = fx * moto.speed + rx * moto.lateralSpeed;
  const vAz = fz * moto.speed + rz * moto.lateralSpeed;
  const bikeSpeed = Math.hypot(vAx, vAz);
  if (bikeSpeed < 0.8) return;

  const moveSign = moto.speed >= -0.2 ? 1 : -1;
  const afx = fx * moveSign;
  const afz = fz * moveSign;

  let vPx: number;
  let vPz: number;
  if (isRagdollBody && ped.ragdoll && ped.ragdoll.pos.length >= 3 && ped.ragdoll.prev.length >= 3) {
    vPx = clamp((ped.ragdoll.pos[0] - ped.ragdoll.prev[0]) * 60, -45, 45);
    vPz = clamp((ped.ragdoll.pos[2] - ped.ragdoll.prev[2]) * 60, -45, 45);
  } else {
    const pedSpd = ped.speed ?? 0;
    vPx = Math.cos(ped.heading) * pedSpd;
    vPz = Math.sin(ped.heading) * pedSpd;
  }

  const halfW = moto.widthM * 0.5 + 0.24;
  const eccentricity = clamp(Math.abs(localR) / Math.max(0.25, halfW), 0, 1);
  const sideSign = localR >= 0 ? 1 : -1;
  out.eccentricity = eccentricity;

  // Normal vector pointing from pedestrian back onto motorcycle
  const rawNx = -afx * (1 - 0.35 * eccentricity) - rx * sideSign * (0.22 + 0.52 * eccentricity);
  const rawNz = -afz * (1 - 0.35 * eccentricity) - rz * sideSign * (0.22 + 0.52 * eccentricity);
  const nLen = Math.hypot(rawNx, rawNz) || 1;
  const nx = rawNx / nLen;
  const nz = rawNz / nLen;

  const mBike = moto.mass + 75; // Bike + rider mass (~315 kg)
  const basePedMass = ped.role === 'police' ? 82 : 75;
  const mPed = isRagdollBody ? basePedMass * 0.55 : basePedMass;
  const iBike = (mBike * (moto.lengthM * moto.lengthM + moto.widthM * moto.widthM)) / 12;
  const leverLat = localR * 0.85;
  const invMBike = 1 / mBike + (leverLat * leverLat) / Math.max(40, iBike);
  const invMPed = 1 / mPed;

  const relVx = vAx - vPx;
  const relVz = vAz - vPz;
  const closing = Math.max(0.6, -(relVx * nx + relVz * nz));
  const restitution = isRagdollBody ? 0.16 : 0.24;
  const jNormal = ((1 + restitution) * closing) / (invMBike + invMPed);
  const bikeDv = jNormal / mBike;
  const pedDv = jNormal / mPed;

  // Snapshot pre-hit stability before injecting shock
  const preAbsRoll = Math.abs(moto.rollAngle ?? 0);
  const preWheelie = moto.motoWheelie ?? 0;
  const preStoppie = moto.motoStoppie ?? 0;
  const preTractionLoss = moto.tractionLossTimer ?? 0;

  // Apply wall-like momentum reduction, scrub, handlebar deflection & balance knock
  const postVx = vAx + nx * bikeDv;
  const postVz = vAz + nz * bikeDv;
  const scrubFactor = isRagdollBody ? 0.96 : 0.92 - 0.08 * (1 - eccentricity);
  moto.speed = (postVx * fx + postVz * fz) * scrubFactor;
  moto.lateralSpeed = postVx * rx + postVz * rz;

  // Off-center handlebar torque yanks steering & adds yaw spin
  const yawKick = sideSign * Math.min(5.2, (0.32 + 1.05 * eccentricity) * bikeDv * 1.15);
  moto.yawVel = clamp((moto.yawVel ?? 0) + yawKick, -7.2, 7.2);

  const sev = clamp(bikeSpeed / Math.max(12, moto.maxSpeed), 0.08, 1);
  const rollKick = -sideSign * Math.min(4.8, 0.95 + bikeDv * (0.45 + 0.55 * eccentricity));
  moto.rollVel = clamp((moto.rollVel ?? 0) + rollKick, -5.5, 5.5);
  moto.motoLeanVel = clamp((moto.motoLeanVel ?? 0) + rollKick * 0.55, -5.5, 5.5);
  moto.rollAngle = clamp((moto.rollAngle ?? 0) - sideSign * Math.min(0.16, bikeDv * 0.032), -0.54, 0.54);
  moto.pitchVel = clamp((moto.pitchVel ?? 0) - Math.min(4.2, bikeDv * 0.52), -4.8, 4.8);
  moto.suspVel = (moto.suspVel ?? 0) + Math.min(1.2, 0.25 + bikeDv * 0.14);
  moto.impactShudder = Math.max(moto.impactShudder ?? 0, clamp(bikeDv / 4.2, 0.2, 1.0));
  moto.tractionLossTimer = Math.max(
    moto.tractionLossTimer ?? 0,
    clamp(0.14 + bikeDv * 0.075 + eccentricity * 0.12, 0.14, 0.72)
  );
  moto.hitFlash = 1;

  if (bikeSpeed > 5.0 && !isRagdollBody) {
    moto.hp = Math.max(0, moto.hp - sev * 6.5);
    moto.frontDamage = Math.min(1, moto.frontDamage + sev * 0.22);
  }
  if (bikeDv > 3.0) {
    moto.verticalVel = Math.max(moto.verticalVel ?? 0, Math.min(1.15, (bikeDv - 2.6) * 0.22));
  }

  const recoilDist = isRagdollBody ? 0.05 : clamp(0.08 + bikeDv * 0.025, 0.08, 0.24);
  out.pushBikeX = nx * recoilDist;
  out.pushBikeZ = nz * recoilDist;
  out.bikeDv = bikeDv;
  out.pedDv = pedDv;
  out.crashSeverity = sev;

  if (bikeSpeed > 6.5) {
    callbacks?.onCrash?.(moto.lat, moto.lng, Math.min(0.75, sev * 0.65), moto.occupiedBy === 'player');
  }

  // Combined dynamic fall & rider ejection rule:
  // Combines impact energy, frontal vs rear contact, lean angle, wheelie/stoppie, and prior traction loss
  const frontalFactor = localF >= -0.2 ? 1.0 - 0.22 * eccentricity : 0.52;
  const stabilityMult =
    1.0 + preAbsRoll * 0.95 + Math.max(preWheelie, preStoppie) * 1.1 + (preTractionLoss > 0.08 ? 0.35 : 0);
  const effectiveCrashScore = bikeSpeed * frontalFactor * stabilityMult * (isRagdollBody ? 0.68 : 1.0);
  const minRawSpeed = moto.occupiedBy === 'player' ? 10.5 : 7.5;

  if (effectiveCrashScore >= 15.2 && bikeSpeed >= minRawSpeed) {
    out.ejected = triggerMotoCrashEjection(
      moto,
      nx,
      nz,
      Math.max(MOTO_EJECT_DV_THRESHOLD + 1.8, bikeDv * 2.4),
      player,
      peds,
      {
        onMotoEject: callbacks?.onMotoEject,
        preVx: vAx,
        preVz: vAz,
        otherPreVx: vPx,
        otherPreVz: vPz,
        forceDynamicCrash: true,
      }
    );
  }
}

/**
 * Wheel-Driven 4-Wheel (2-Wheel Moto) Spring-Damper Vertical, Pitch, Roll & Airborne Solver.
 *
 * Replaces artificial center-point bump jumps:
 * - Samples ground elevation strictly beneath EVERY individual wheel contact patch `(wx, wz)`.
 * - Each wheel touching the road pushes up with a spring-damper force proportional to tire compression,
 *   contributing both vertical lift AND exact axle-lever pitch & roll torques!
 * - Crossing a 6cm sidewalk curb lifts the front axle smoothly first, then the rear axle follows — ZERO
 *   ugly center-point snap or fake hop!
 * - Launching off a steep slope/crest arises 100% organically from the wheels' upward velocity, while
 *   unweighted wheels droop smoothly down to `WHEEL_MAX_DROOP` until touchdown!
 */
export function stepWheelDrivenVehiclePhysics(
  v: Vehicle,
  vx: number,
  vz: number,
  dt: number,
  surfaceHeightFn: (x: number, z: number) => number = surfaceHeightAtXZ
): void {
  const spec = getVehicleChassisSpec(v.kind);
  const hull = getVehicleHullBounds(v.kind);
  const wCount = spec.wheels.length;
  const cosH = Math.cos(v.heading);
  const sinH = Math.sin(v.heading);
  const rightX = -sinH;
  const rightZ = cosH;

  let groundSum = 0;
  let frontGroundSum = 0;
  let frontCount = 0;
  let rearGroundSum = 0;
  let rearCount = 0;
  let leftGroundSum = 0;
  let leftCount = 0;
  let rightGroundSum = 0;
  let rightCount = 0;
  let axleXSum = 0;
  let maxWheelGround = -Infinity;

  for (let i = 0; i < wCount; i++) {
    const w = spec.wheels[i];
    const wx = vx + cosH * w.x + rightX * w.z;
    const wz = vz + sinH * w.x + rightZ * w.z;
    const gy = surfaceHeightFn(wx, wz);
    _wheelGroundScratch[i] = gy;
    groundSum += gy;
    axleXSum += w.x;
    if (gy > maxWheelGround) maxWheelGround = gy;
    if (w.x > 0) {
      frontGroundSum += gy;
      frontCount++;
    } else {
      rearGroundSum += gy;
      rearCount++;
    }
    if (w.z < -0.05) {
      leftGroundSum += gy;
      leftCount++;
    } else if (w.z > 0.05) {
      rightGroundSum += gy;
      rightCount++;
    }
  }

  const wheelMeanY = wCount > 0 ? groundSum / wCount : surfaceHeightFn(vx, vz);
  const midAxleX = wCount > 0 ? axleXSum / wCount : 0;
  const halfWheelbase = Math.max(0.65, (spec.wheels[0].x - spec.wheels[wCount - 1].x) * 0.5);
  const halfTrack = Math.max(0.45, Math.abs(spec.wheels[0].z));

  const terrainPitch =
    frontCount > 0 && rearCount > 0
      ? Math.atan2(frontGroundSum / frontCount - rearGroundSum / rearCount, halfWheelbase * 2)
      : 0;
  const terrainRoll =
    leftCount > 0 && rightCount > 0
      ? Math.atan2(leftGroundSum / leftCount - rightGroundSum / rightCount, halfTrack * 2)
      : 0;

  const clampedDt = Math.min(0.05, Math.max(0.0001, dt));
  if ((v.lastLandingCooldown ?? 0) > 0) {
    v.lastLandingCooldown = Math.max(0, (v.lastLandingCooldown ?? 0) - clampedDt);
  }

  const isMoto = v.kind === 'moto';
  const relRollInit = Math.abs(normAngle((v.bodyRoll ?? terrainRoll) - terrainRoll));
  const relPitchInit = Math.abs(normAngle((v.bodyPitch ?? terrainPitch) - terrainPitch));
  const wasAirbornePrev =
    Boolean(v.wasAirborne) ||
    ((v.groundedWheelCount ?? wCount) === 0 && (v.verticalY ?? 0) > 0.14) ||
    (v.verticalVel ?? 0) < -2.6;
  const groundedDrivingCar =
    !isMoto && v.occupiedBy === 'player' && !Boolean(v.fallen) && !wasAirbornePrev && (v.verticalY ?? 0) < 0.14;
  const rollSpinEnter = groundedDrivingCar ? 5.2 : 3.1;
  const pitchSpinEnter = groundedDrivingCar ? 5.5 : 3.4;
  const hasAngularFlipSpin =
    Math.abs(v.rollVel ?? 0) > rollSpinEnter || Math.abs(v.pitchVel ?? 0) > pitchSpinEnter;
  const tippingIntoRoll =
    (relRollInit > 0.42 && Math.abs(v.rollVel ?? 0) > (groundedDrivingCar ? 2.4 : 1.35)) ||
    (relPitchInit > 0.45 && Math.abs(v.pitchVel ?? 0) > (groundedDrivingCar ? 2.6 : 1.45));
  const initialOverturned =
    !isMoto &&
    (Boolean(v.fallen) || relRollInit >= hull.rollTipRad || relPitchInit >= hull.pitchTipRad);

  // Lazy initialization (or safe reset after teleport/spawn/terrain jump; never overwrite overturned resting elevation)
  if (
    v.bodyY === undefined ||
    !Number.isFinite(v.bodyY) ||
    (!initialOverturned &&
      !hasAngularFlipSpin &&
      Math.abs(v.bodyY - (wheelMeanY + (v.verticalY ?? 0))) > 1.5 &&
      Math.abs(v.verticalVel ?? 0) < 0.2)
  ) {
    v.bodyY = wheelMeanY + (v.verticalY ?? 0);
    v.bodyPitch = terrainPitch;
    v.bodyRoll = isMoto ? 0 : terrainRoll;
    v.pitchVel = v.pitchVel ?? 0;
    v.rollVel = v.rollVel ?? 0;
  }

  let bodyY = v.bodyY;
  let vertVel = v.verticalVel ?? 0;
  let bodyPitch = v.bodyPitch ?? terrainPitch;
  let pitchVel = v.pitchVel ?? 0;
  let bodyRoll = v.bodyRoll ?? (isMoto ? 0 : terrainRoll);
  let rollVel = v.rollVel ?? 0;

  if (!v.wheelDroop) {
    v.wheelDroop = [0, 0, 0, 0];
  }
  const droops = v.wheelDroop;

  let inCarRolloverMode =
    !isMoto &&
    (Boolean(v.fallen) ||
      relRollInit >= hull.rollTipRad ||
      relPitchInit >= hull.pitchTipRad ||
      hasAngularFlipSpin ||
      tippingIntoRoll);

  let lastGroundedWheels = wCount;
  let lastContactCorners = 0;

  if (inCarRolloverMode) {
    // Full 3D SO(3) Rigid-Body Rollover & Tumbling Solver (gimbal-lock-free 360° tumbling)
    // Uses a true 3x3 rotation matrix M = R_x(roll) * R_z(pitch) in the vehicle's heading frame,
    // genuine anisotropic principal inertia tensor, contoured 3-tier hull contact (tires, doors/fenders,
    // tapered roof), and anisotropic Coulomb friction. Horizontal yaw twist is smoothly folded into v.heading.
    const subSteps = 6;
    const h = clampedDt / subSteps;
    const cgY = hull.cgY;
    let cgWorldY = bodyY + cgY;

    const cHalfL = hull.halfL * 0.90;
    const cBottomY = -cgY;
    const isChiva = v.kind === 'chiva';
    const isSuv = v.kind === 'suv';
    const cTopY = (isChiva ? hull.hullH : hull.hullH * (isSuv ? 0.93 : 0.92)) - cgY;
    const cBeltY = hull.hullH * 0.42 - cgY;
    const cHalfW = hull.halfW * (isChiva ? 0.90 : 0.86);
    const cBeltHalfW = hull.halfW * (isChiva ? 0.92 : 1.00);
    const cBeltHalfL = hull.halfL * (isChiva ? 0.90 : 0.30);
    const cRoofHalfW = hull.halfW * (isChiva ? 0.86 : isSuv ? 0.70 : 0.62);
    const cRoofHalfL = hull.halfL * (isChiva ? 0.88 : isSuv ? 0.70 : 0.54);
    const pitchInvInertia = 1 / ((cHalfL * cHalfL + cgY * cgY) * 0.58);
    const rollInvInertia = 1 / ((cHalfW * cHalfW + cgY * cgY) * 0.58);
    const yawInvInertia = 1 / ((cHalfL * cHalfL + cHalfW * cHalfW) * 0.44);

    const surface = getSurfaceAtXZ(vx, vz);
    const surfMuScale =
      surface === 'grass' ? 0.82 : surface === 'offroad' ? 0.90 : surface === 'cobblestone' ? 0.92 : 1.0;
    const waterScale = v.inWater ? 0.36 : 1.0;

    let linFwd = Number.isFinite(v.speed) ? v.speed : 0;
    let linLat = Number.isFinite(v.lateralSpeed) ? v.lateralSpeed : 0;
    let yawVel = Number.isFinite(v.yawVel ?? 0) ? (v.yawVel ?? 0) : 0;

    // Initialize 3x3 rotation matrix M = R_x(bodyRoll) * R_z(bodyPitch)
    const initCosP = Math.cos(bodyPitch);
    const initSinP = Math.sin(bodyPitch);
    const initCosR = Math.cos(bodyRoll);
    const initSinR = Math.sin(bodyRoll);
    let m00 = initCosP;
    let m01 = -initSinP;
    let m02 = 0;
    let m10 = initSinP * initCosR;
    let m11 = initCosP * initCosR;
    let m12 = -initSinR;
    let m20 = initSinP * initSinR;
    let m21 = initCosP * initSinR;
    let m22 = initCosR;

    // Recover 3D angular velocity omega = (wx, wy, wz) in heading frame, honoring any external impulse delta
    let wxSpin: number;
    let wySpin: number;
    let wzSpin: number;
    if (
      v.rollSpinX !== undefined &&
      v.rollSpinY !== undefined &&
      v.rollSpinZ !== undefined &&
      Number.isFinite(v.rollSpinX) &&
      Number.isFinite(v.rollSpinY) &&
      Number.isFinite(v.rollSpinZ)
    ) {
      const dRoll = rollVel - (v.rollSyncRollVel ?? rollVel);
      const dPitch = pitchVel - (v.rollSyncPitchVel ?? pitchVel);
      const dYaw = yawVel - (v.rollSyncYawVel ?? yawVel);
      wxSpin = v.rollSpinX + dRoll;
      wySpin = v.rollSpinY - dYaw - dPitch * initSinR;
      wzSpin = v.rollSpinZ + dPitch * initCosR;
    } else {
      wxSpin = rollVel;
      wySpin = -yawVel - pitchVel * initSinR;
      wzSpin = pitchVel * initCosR;
    }

    let curHeading = v.heading;
    let peakCornerImpactVy = 0;
    let peakImpactIsRoofOrSide = false;
    let peakImpactRx = 0;
    let peakImpactRz = 0;
    let peakImpactWx = vx;
    let peakImpactWy = wheelMeanY;
    let peakImpactWz = vz;

    for (let s = 0; s < subSteps; s++) {
      const cosHCur = Math.cos(curHeading);
      const sinHCur = Math.sin(curHeading);
      const rightXCur = -sinHCur;
      const rightZCur = cosHCur;

      // Local terrain normal approx in heading frame (terrain slopes are small)
      const upY = m11;
      const relPitchSigned = Math.atan2(-m01, m00) - terrainPitch;
      const relRollSigned = Math.atan2(-m12, m22) - terrainRoll;
      const relRollCur = Math.abs(normAngle(relRollSigned));
      const relPitchCur = Math.abs(normAngle(relPitchSigned));
      const tiresUprightForRoll = upY > 0.68 && relRollCur < 0.72 && relPitchCur < 0.62;
      const onSidewaysPillarCrush = !isChiva && upY > -0.76 && upY < 0.58;
      const tiresBraked =
        Boolean(v.braking || v.handbraking || v.waterDamaged || v.onFire || v.exploded) ||
        v.hp <= 0;

      const planarNowInit = Math.hypot(linFwd, linLat);
      let totalUpForce = 0;
      let totalFwdForce = 0;
      let totalLatForce = 0;
      let tauX = 0;
      let tauY = 0;
      let tauZ = 0;
      let contactCorners = 0;
      let roofOrSideContacts = 0;
      let maxPen = 0;

      const tierCount = isChiva ? 2 : 3;
      for (let iy = 0; iy < tierCount; iy++) {
        const isRoofTier = iy === tierCount - 1;
        const isBeltTier = !isChiva && iy === 1;
        const ly = iy === 0 ? cBottomY : isBeltTier ? cBeltY : cTopY;
        const tierHalfL = iy === 0 ? cHalfL : isBeltTier ? cBeltHalfL : cRoofHalfL;
        const tierHalfW = iy === 0 ? cHalfW : isBeltTier ? cBeltHalfW : cRoofHalfW;

        for (let ix = 0; ix < 2; ix++) {
          const lx = ix === 0 ? -tierHalfL : tierHalfL;
          for (let iz = 0; iz < 2; iz++) {
            const lz = iz === 0 ? -tierHalfW : tierHalfW;
            const rx = m00 * lx + m01 * ly + m02 * lz;
            const ry = m10 * lx + m11 * ly + m12 * lz;
            const rz = m20 * lx + m21 * ly + m22 * lz;

            const wx = vx + cosHCur * rx + rightXCur * rz;
            const wz = vz + sinHCur * rx + rightZCur * rz;
            const gy = surfaceHeightFn(wx, wz);
            const cy = cgWorldY + ry;
            const pen = gy - cy;

            if (pen > 0) {
              contactCorners++;
              const cVf = linFwd + wySpin * rz - wzSpin * ry;
              const cVy = vertVel + wzSpin * rx - wxSpin * rz;
              const cVr = linLat + wxSpin * ry - wySpin * rx;

              const isTireBottom = iy === 0 && tiresUprightForRoll;
              if (!isTireBottom) roofOrSideContacts++;
              const sideCrushScale = onSidewaysPillarCrush && iy >= 1 ? 0.52 : 1.0;
              const kCorner = (isTireBottom ? 1520 : isRoofTier ? 1120 : 1340) * sideCrushScale;
              const cCorner = (isTireBottom ? 40 : isRoofTier ? 74 : 52) * sideCrushScale;
              const fn = Math.max(0, kCorner * pen - cCorner * cVy);

              totalUpForce += fn;
              tauX -= rz * fn;
              tauZ += rx * fn;

              if (cVy < -2.6 && pen < 0.14 && -cVy > peakCornerImpactVy) {
                peakCornerImpactVy = -cVy;
                peakImpactIsRoofOrSide = isRoofTier || upY < 0.55;
                peakImpactRx = rx;
                peakImpactRz = rz;
                peakImpactWx = wx;
                peakImpactWy = gy + 0.08;
                peakImpactWz = wz;
              }

              // Anisotropic Coulomb ground friction at corner
              if (fn > 0) {
                const noseDigging =
                  !isTireBottom &&
                  relPitchCur > 0.35 &&
                  normAngle(relPitchSigned) < -0.35 &&
                  cVf > 12.0 &&
                  iy === 0;
                const tireLateralTrip =
                  isTireBottom && Math.abs(cVr) > 5.0 && (relRollCur > 0.16 || cVr * wxSpin > 0.5);
                const roofSideMu = planarNowInit > 8.0 ? 0.60 : 0.56;
                const muF = isTireBottom
                  ? tiresBraked
                    ? 0.62
                    : 0.045
                  : noseDigging
                  ? 1.38
                  : roofSideMu;
                const muR = isTireBottom ? (tireLateralTrip ? 1.48 : 0.88) : roofSideMu;
                const maxMuF = muF * surfMuScale * waterScale * fn;
                const maxMuR = muR * surfMuScale * waterScale * fn;

                const effInvF = 0.25 * (1 + ry * ry * pitchInvInertia + rz * rz * yawInvInertia);
                const effInvR = 0.25 * (1 + ry * ry * rollInvInertia + rx * rx * yawInvInertia);

                const slipSpd = Math.hypot(cVf, cVr);
                let ftF = 0;
                let ftR = 0;
                if (slipSpd > 0.0005) {
                  const rampF = Math.abs(cVf) < 0.14 ? Math.abs(cVf) / 0.14 : 1.0;
                  const rampR = Math.abs(cVr) < 0.14 ? Math.abs(cVr) / 0.14 : 1.0;
                  const rawDesF = maxMuF > 0 ? (-cVf / Math.max(0.05, Math.abs(cVf))) * maxMuF * rampF : 0;
                  const rawDesR = maxMuR > 0 ? (-cVr / Math.max(0.05, Math.abs(cVr))) * maxMuR * rampR : 0;
                  const coneScale =
                    Math.hypot(
                      maxMuF > 0.001 ? rawDesF / maxMuF : 0,
                      maxMuR > 0.001 ? rawDesR / maxMuR : 0
                    ) || 1;
                  const normScale = coneScale > 1 ? 1 / coneScale : 1;
                  const maxStepF = Math.abs(cVf) / (Math.max(0.25, effInvF) * h * 1.65);
                  const maxStepR = Math.abs(cVr) / (Math.max(0.25, effInvR) * h * 1.65);
                  ftF = clamp(rawDesF * normScale, -maxStepF, maxStepF);
                  ftR = clamp(rawDesR * normScale, -maxStepR, maxStepR);
                }

                totalFwdForce += ftF;
                totalLatForce += ftR;
                tauX += ry * ftR;
                tauY += rz * ftF - rx * ftR;
                tauZ -= ry * ftF;
              }

              if (pen > maxPen) maxPen = pen;
            }
          }
        }
      }
      lastContactCorners = contactCorners;

      // Exact SO(3) gravity overturning on curved side/nose faces:
      // Real passenger cars cannot rest balanced on curved sides or bumpers (upY near 0).
      // toWheelsAxis = up x +Y = (-m21, 0, m01); toRoofAxis = -Y x up = (m21, 0, -m01).
      const onUnstableSide = !isChiva && upY > -0.82 && upY < 0.72;
      if (onUnstableSide && contactCorners >= 1) {
        const horizLen = Math.hypot(m21, m01);
        const pitchDominated = Math.abs(m01) > Math.abs(m21) * 1.15;
        const dUpY = wzSpin * m01 - wxSpin * m21;
        const activelyVaultingOverNose = pitchDominated && upY > 0.08 && dUpY < -0.9;
        if ((!pitchDominated || upY < 0.52) && !activelyVaultingOverNose) {
          const tipUpY = isSuv ? 0.08 : 0.16;
          const toRoof = upY <= tipUpY;
          const bell = Math.sqrt(Math.max(0.18, 1 - upY * upY));
          const horizSpinMag = Math.hypot(wxSpin, wzSpin);
          const stalledOnSide = Math.abs(upY) < 0.68 && horizSpinMag < 1.65;
          const baseLever = toRoof ? 1.05 * bell + 0.45 : 0.78 * bell + 0.28;
          const leverArm = stalledOnSide ? Math.max(baseLever, 2.05) : baseLever;
          const torqueMag = 4 * VEHICLE_GRAVITY * leverArm;
          if (horizLen > 0.06) {
            const ax = toRoof ? m21 / horizLen : -m21 / horizLen;
            const az = toRoof ? -m01 / horizLen : m01 / horizLen;
            tauX += ax * torqueMag;
            tauZ += az * torqueMag;
          } else {
            tauX += (m22 >= 0 ? -1 : 1) * torqueMag;
          }
        }
      }

      const avgAccelUp = totalUpForce * 0.25;
      vertVel += (avgAccelUp - VEHICLE_GRAVITY) * h;
      if (v.inWater) {
        vertVel *= Math.exp(-3.4 * h);
      }
      cgWorldY += vertVel * h;

      if (maxPen > 0.075) {
        const pushOut = maxPen - 0.075;
        cgWorldY += pushOut;
        if (vertVel < 0) {
          vertVel = -vertVel > 2.8 ? -vertVel * 0.26 : 0;
        }
      }

      linFwd += totalFwdForce * 0.25 * h;
      linLat += totalLatForce * 0.25 * h;
      const airLinDrag = Math.exp(-(v.inWater ? 2.4 : 0.16) * h);
      linFwd *= airLinDrag;
      linLat *= airLinDrag;

      const planarNow = Math.hypot(linFwd, linLat);
      const angNow = Math.hypot(wxSpin, wzSpin);
      const onStableUprightFace = upY >= 0.86;
      const onStableRoofFace = upY <= -0.82;
      const settledOnGround =
        contactCorners >= 2 &&
        planarNow < 2.2 &&
        angNow < 1.35 &&
        (onStableUprightFace || onStableRoofFace || (isChiva && contactCorners >= 4));
      const angDamp =
        contactCorners === 0
          ? 0.22
          : settledOnGround
          ? 4.2
          : onUnstableSide
          ? 0.28
          : onStableRoofFace
          ? planarNow > 7.5
            ? 1.65
            : 2.25
          : roofOrSideContacts > 0
          ? planarNow > 7.5
            ? 1.45
            : 1.85
          : 0.36;
      const yawDamp = contactCorners > 0 ? (settledOnGround ? 3.8 : 0.95) : 0.22;

      // Exact anisotropic 3D angular acceleration: alpha = M * I_local^-1 * (M^T * tau) * 0.25
      const tlx = m00 * tauX + m10 * tauY + m20 * tauZ;
      const tly = m01 * tauX + m11 * tauY + m21 * tauZ;
      const tlz = m02 * tauX + m12 * tauY + m22 * tauZ;
      const alx = tlx * 0.25 * rollInvInertia;
      const aly = tly * 0.25 * yawInvInertia;
      const alz = tlz * 0.25 * pitchInvInertia;
      const ax = m00 * alx + m01 * aly + m02 * alz;
      const ay = m10 * alx + m11 * aly + m12 * alz;
      const az = m20 * alx + m21 * aly + m22 * alz;

      wxSpin = clamp(wxSpin + (ax - wxSpin * angDamp) * h, -16, 16);
      wySpin = clamp(wySpin + (ay - wySpin * yawDamp) * h, -9.5, 9.5);
      wzSpin = clamp(wzSpin + (az - wzSpin * angDamp) * h, -16, 16);

      // Integrate 3x3 rotation matrix by omega * h (2nd-order Taylor + Gram-Schmidt orthonormalization)
      const h2 = 0.5 * h * h;
      const c0dx = wySpin * m20 - wzSpin * m10;
      const c0dy = wzSpin * m00 - wxSpin * m20;
      const c0dz = wxSpin * m10 - wySpin * m00;
      const n00 = m00 + c0dx * h + (wySpin * c0dz - wzSpin * c0dy) * h2;
      const n10 = m10 + c0dy * h + (wzSpin * c0dx - wxSpin * c0dz) * h2;
      const n20 = m20 + c0dz * h + (wxSpin * c0dy - wySpin * c0dx) * h2;

      const c1dx = wySpin * m21 - wzSpin * m11;
      const c1dy = wzSpin * m01 - wxSpin * m21;
      const c1dz = wxSpin * m11 - wySpin * m01;
      const n01 = m01 + c1dx * h + (wySpin * c1dz - wzSpin * c1dy) * h2;
      const n11 = m11 + c1dy * h + (wzSpin * c1dx - wxSpin * c1dz) * h2;
      const n21 = m21 + c1dz * h + (wxSpin * c1dy - wySpin * c1dx) * h2;

      // Orthonormalize col0 & col1, derive col2 = col0 x col1
      const len0 = Math.hypot(n00, n10, n20) || 1;
      m00 = n00 / len0;
      m10 = n10 / len0;
      m20 = n20 / len0;
      const dot01 = m00 * n01 + m10 * n11 + m20 * n21;
      const o01 = n01 - dot01 * m00;
      const o11 = n11 - dot01 * m10;
      const o21 = n21 - dot01 * m20;
      const len1 = Math.hypot(o01, o11, o21) || 1;
      m01 = o01 / len1;
      m11 = o11 / len1;
      m21 = o21 / len1;
      m02 = m10 * m21 - m20 * m11;
      m12 = m20 * m01 - m00 * m21;
      m22 = m00 * m11 - m10 * m01;

      // Fold horizontal world-Y yaw twist cleanly into v.heading so M remains R_x(roll) * R_z(pitch)
      const zHoriz = Math.hypot(m02, m22);
      if (zHoriz > 0.08) {
        const psi = m22 >= 0 ? Math.atan2(m02, m22) : Math.atan2(-m02, -m22);
        if (Math.abs(psi) > 1e-6 && Math.abs(psi) < 0.25) {
          const cosPsi = Math.cos(psi);
          const sinPsi = Math.sin(psi);
          const rm00 = m00 * cosPsi - m20 * sinPsi;
          const rm20 = m00 * sinPsi + m20 * cosPsi;
          const rm01 = m01 * cosPsi - m21 * sinPsi;
          const rm21 = m01 * sinPsi + m21 * cosPsi;
          const rm02 = m02 * cosPsi - m22 * sinPsi;
          const rm22 = m02 * sinPsi + m22 * cosPsi;
          m00 = rm00;
          m20 = rm20;
          m01 = rm01;
          m21 = rm21;
          m02 = rm02;
          m22 = rm22;

          curHeading = normAngle(curHeading - psi);
          const nextFwd = linFwd * cosPsi - linLat * sinPsi;
          const nextLat = linFwd * sinPsi + linLat * cosPsi;
          linFwd = nextFwd;
          linLat = nextLat;

          const nextWx = wxSpin * cosPsi - wzSpin * sinPsi;
          const nextWz = wxSpin * sinPsi + wzSpin * cosPsi;
          wxSpin = nextWx;
          wzSpin = nextWz;
        }
      }
    }

    bodyPitch = normAngle(Math.atan2(-m01, m00));
    bodyRoll = normAngle(Math.atan2(-m12, m22));
    const finalCosR = Math.cos(bodyRoll);
    const finalSinR = Math.sin(bodyRoll);
    v.heading = curHeading;

    if (Math.hypot(linFwd, linLat) < 0.07 && lastContactCorners >= 2) {
      linFwd = 0;
      linLat = 0;
    }
    v.speed = clamp(linFwd, -65, 65);
    v.lateralSpeed = clamp(linLat, -55, 55);
    const unstableAfter = !isChiva && m11 > -0.82 && m11 < 0.72;
    if (!unstableAfter && lastContactCorners >= 2 && Math.abs(wxSpin) < 0.02) wxSpin = 0;
    if (!unstableAfter && lastContactCorners >= 2 && Math.abs(wzSpin) < 0.02) wzSpin = 0;
    if (!unstableAfter && lastContactCorners >= 2 && Math.abs(wySpin) < 0.015) wySpin = 0;

    rollVel = wxSpin;
    pitchVel = Math.abs(finalCosR) > 0.25 ? clamp(wzSpin / finalCosR, -16, 16) : wzSpin * (finalCosR >= 0 ? 1 : -1);
    yawVel = clamp(-wySpin - pitchVel * finalSinR, -9.5, 9.5);
    v.yawVel = !unstableAfter && Math.abs(yawVel) < 0.015 ? 0 : yawVel;

    v.rollSpinX = wxSpin;
    v.rollSpinY = wySpin;
    v.rollSpinZ = wzSpin;
    v.rollSyncRollVel = !unstableAfter && Math.abs(rollVel) < 0.005 ? 0 : rollVel;
    v.rollSyncPitchVel = !unstableAfter && Math.abs(pitchVel) < 0.005 ? 0 : pitchVel;
    v.rollSyncYawVel = v.yawVel;

    // Ground impact FX, shudder, glass shatter & panel denting on violent corner touchdowns
    if (peakCornerImpactVy > 4.2 && (v.lastLandingCooldown ?? 0) <= 0) {
      const slamSev = clamp((peakCornerImpactVy - 4.2) / 13.0, 0.14, 1.0);
      v.pendingLandImpact = Math.max(v.pendingLandImpact ?? 0, slamSev);
      v.pendingLandX = peakImpactWx;
      v.pendingLandY = peakImpactWy;
      v.pendingLandZ = peakImpactWz;
      v.lastLandingCooldown = 0.14;
      v.impactShudder = Math.max(v.impactShudder ?? 0, clamp(0.28 + slamSev * 0.72, 0, 1));
      v.tractionLossTimer = Math.max(v.tractionLossTimer ?? 0, clamp(0.25 + slamSev * 0.55, 0, 0.85));

      if (peakCornerImpactVy > 6.2) {
        const hpLoss = slamSev * (peakImpactIsRoofOrSide ? 7.5 : 4.5);
        v.hp = Math.max(0, v.hp - hpLoss);
        if (Math.abs(peakImpactRx) > 0.75) {
          applyVehiclePanelImpact(
            v,
            peakImpactRx > 0 ? 'front' : 'rear',
            peakImpactRz >= 0 ? 1 : -1,
            peakCornerImpactVy * 1.15,
            slamSev * 0.36
          );
        } else {
          applyVehiclePanelImpact(
            v,
            'side',
            peakImpactRz >= 0 ? 1 : -1,
            peakCornerImpactVy * 1.15,
            slamSev * 0.36
          );
        }
        if (peakImpactIsRoofOrSide && slamSev > 0.32) {
          const bw = v.brokenWindows ?? { front: false, rear: false, left: false, right: false };
          bw.front = true;
          bw.left = true;
          bw.right = true;
          v.brokenWindows = bw;
        }
      }
    }

    bodyY = cgWorldY - cgY;
    const relRollAfter = Math.abs(normAngle(bodyRoll - terrainRoll));
    const relPitchAfter = Math.abs(normAngle(bodyPitch - terrainPitch));
    const upYAfter = m11;
    const isUpright = upYAfter > 0.88 && relRollAfter < 0.42 && relPitchAfter < 0.42;

    if (upYAfter < 0.60 || relRollAfter > 0.92 || relPitchAfter > 0.92) {
      v.fallen = true;
      if (v.occupiedBy === 'npc') {
        v.impactStunTimer = Math.max(v.impactStunTimer ?? 0, 1.8);
      }
      if (v.occupiedBy === 'none' && Math.hypot(v.speed, v.lateralSpeed) > 0.3) {
        v.coastingDriverless = true;
      }
    } else if (
      isUpright &&
      lastContactCorners >= 2 &&
      Math.hypot(wxSpin, wzSpin) < 0.85 &&
      Math.abs(vertVel) < 1.1 &&
      v.hp > 0 &&
      !v.onFire &&
      !v.exploded
    ) {
      // Completed roll cleanly onto 4 wheels: hand seamlessly back to wheel suspension & driving
      v.fallen = false;
    }

    lastGroundedWheels = isUpright && lastContactCorners > 0 ? Math.min(4, lastContactCorners) : 0;
    for (let i = 0; i < wCount; i++) {
      droops[i] = lastContactCorners === 0 ? WHEEL_MAX_DROOP : 0;
    }
    if (lastContactCorners >= 2 && Math.abs(vertVel) < 0.025) {
      vertVel = 0;
    }
  } else {
    v.rollSpinX = undefined;
    v.rollSpinY = undefined;
    v.rollSpinZ = undefined;
    v.rollSyncPitchVel = undefined;
    v.rollSyncRollVel = undefined;
    v.rollSyncYawVel = undefined;
    const subSteps = clampedDt > 0.016 ? 2 : 1;
    const h = clampedDt / subSteps;
    const pitchInvInertia = 1 / (halfWheelbase * halfWheelbase * 1.25);
    const rollInvInertia = 1 / (halfTrack * halfTrack * 1.45);
    const motoAllowFreePitch =
      isMoto &&
      (bodyY - wheelMeanY > 0.14 ||
        vertVel > 2.0 ||
        Math.abs(pitchVel) > 1.45 ||
        Math.abs(normAngle(bodyPitch - terrainPitch)) > 0.45);

    let wasAirInLoop = wasAirbornePrev;
    let touchdownHandledThisStep = false;

    for (let s = 0; s < subSteps; s++) {
      let totalForce = 0;
      let totalPitchTorque = 0;
      let totalRollTorque = 0;
      let groundedWheels = 0;

      for (let i = 0; i < wCount; i++) {
        const w = spec.wheels[i];
        const gy = _wheelGroundScratch[i];
        const wxRel = w.x - midAxleX;
        const wzRel = w.z;

        // Corner elevation & vertical speed derived from rigid chassis center + pitch + roll
        const cornerY = bodyY + wxRel * Math.sin(bodyPitch) - (isMoto ? 0 : wzRel * Math.sin(bodyRoll));
        const cornerVy = vertVel + wxRel * pitchVel - (isMoto ? 0 : wzRel * rollVel);
        const compression = gy - cornerY; // > 0 means ground pushes up into tire

        if (compression > -WHEEL_CONTACT_SPAN) {
          groundedWheels++;
          const springTravel = compression + WHEEL_CONTACT_SPAN; // === WHEEL_CONTACT_SPAN at flat equilibrium
          let cornerForce = WHEEL_SPRING_K * springTravel - WHEEL_DAMPER_C * cornerVy;

          // Progressive bump-stop when tire hits maximum compression (prevents chassis floor ever clipping road)
          if (compression > spec.maxCompression) {
            const over = compression - spec.maxCompression;
            cornerForce += over * WHEEL_SPRING_K * 3.2 - Math.min(0, cornerVy) * 18;
          }
          if (cornerForce < 0) cornerForce = 0;

          totalForce += cornerForce;
          totalPitchTorque += cornerForce * wxRel;
          if (!isMoto) {
            totalRollTorque -= cornerForce * wzRel;
          }
          droops[i] = 0;
        } else {
          // Wheel has left the ground: zero spring force, smooth droop extension up to WHEEL_MAX_DROOP
          const airGap = -compression - WHEEL_CONTACT_SPAN;
          droops[i] = Math.min(WHEEL_MAX_DROOP, airGap);
        }
      }
      lastGroundedWheels = groundedWheels;

      // Ground Touchdown Physics: transfer horizontal/lateral/pitch impact energy into suspension squat,
      // tire bite roll/trip, nose-down dig-in vault, skid chirp, and ground-slam FX!
      const impactVyNow = -vertVel;
      if (groundedWheels > 0 && wasAirInLoop && !touchdownHandledThisStep && impactVyNow > 1.6) {
        touchdownHandledThisStep = true;
        wasAirInLoop = false;

        const relPitchNow = normAngle(bodyPitch - terrainPitch);
        const relRollNow = normAngle(bodyRoll - terrainRoll);
        const absLat = Math.abs(v.lateralSpeed);

        if (impactVyNow > 2.2) {
          v.suspVel = clamp((v.suspVel ?? 0) - Math.min(3.4, impactVyNow * 0.38), -6.5, 6.5);
          v.impactShudder = Math.max(v.impactShudder ?? 0, clamp((impactVyNow - 2.0) / 13.5, 0, 0.85));
        }
        if (impactVyNow > 4.2) {
          v.tractionLossTimer = Math.max(
            v.tractionLossTimer ?? 0,
            clamp((impactVyNow - 4.0) * 0.048, 0.10, 0.42)
          );
        }

        if (!isMoto) {
          const cgLever = hull.cgY / Math.max(0.5, hull.halfW);

          // 1) Sideways / crooked touchdown: mild/medium slides absorb into suspension cleanly;
          //    only extreme high-speed sideways landings trip tires into a full barrel-roll.
          if (absLat > 7.8 || (Math.abs(relRollNow) > 0.34 && impactVyNow > 4.2)) {
            const latSign = absLat > 0.4 ? Math.sign(v.lateralSpeed) : Math.sign(relRollNow || 1);
            const impactFactor = clamp((impactVyNow - 1.4) / 5.5, 0.35, 1.55);
            const latScrub = clamp(0.10 + 0.020 * impactVyNow, 0.10, 0.28);
            v.lateralSpeed *= 1 - latScrub;
            v.speed *= 0.96;

            const rollKickFromSlide =
              Math.max(0, absLat - 6.8) * 0.65 * impactFactor * (0.72 + 0.52 * cgLever);
            const rollKickFromTilt =
              Math.abs(relRollNow) > 0.22
                ? Math.abs(relRollNow) * (2.2 + 0.18 * Math.hypot(v.speed, absLat)) * impactFactor
                : 0;
            rollVel = clamp(rollVel + latSign * (rollKickFromSlide + rollKickFromTilt), -10.5, 10.5);

            if (absLat > 7.5) {
              v.yawVel = clamp(
                (v.yawVel ?? 0) + latSign * clamp((absLat - 6.5) * 0.10, 0, 1.4),
                -7.5,
                7.5
              );
            }
          }

          // 2) Nose-down or tail-down ramp touchdown: mild dives bounce & squat smoothly; only extreme
          //    steep high-speed nose-dives dig front bumper into asphalt and vault end-over-end!
          if (relPitchNow < -0.22 && (v.speed > 10.0 || impactVyNow > 4.8)) {
            if (relPitchNow < -0.40 && v.speed > 16.5) {
              const digScrub = clamp(0.16 + Math.abs(relPitchNow) * 0.30, 0.16, 0.42);
              v.speed *= 1 - digScrub;
              const vaultTorque = clamp(
                (v.speed - 9.5) * 0.32 + (Math.abs(relPitchNow) - 0.30) * 8.5,
                3.2,
                8.5
              );
              pitchVel = clamp(pitchVel - vaultTorque, -10.5, 10.5);
              vertVel = Math.max(vertVel, clamp(v.speed * 0.14, 1.2, 3.4));
            } else {
              v.pitchImpulse = clamp(v.pitchImpulse + relPitchNow * 0.22, -0.09, 0.09);
              pitchVel = clamp(pitchVel + clamp(impactVyNow * 0.16, 0.25, 1.6), -6, 6);
            }
          } else if (relPitchNow > 0.26 && impactVyNow > 4.2) {
            // Tail-heavy landing slaps front axle down cleanly
            pitchVel = clamp(pitchVel - clamp(impactVyNow * 0.18, 0.3, 1.8), -6, 6);
          }
        }

        // Emit ground-slam FX & chassis bottom-out damage on heavy landings
        if (impactVyNow > 3.8 && (v.lastLandingCooldown ?? 0) <= 0) {
          const landSev = clamp((impactVyNow - 3.6) / 13.0, 0.12, 1.0);
          v.pendingLandImpact = Math.max(v.pendingLandImpact ?? 0, landSev);
          v.pendingLandX = vx;
          v.pendingLandY = wheelMeanY + 0.08;
          v.pendingLandZ = vz;
          v.lastLandingCooldown = 0.16;

          if (impactVyNow > 7.0) {
            const hpLoss = landSev * (isMoto ? 9.0 : 6.5);
            v.hp = Math.max(0, v.hp - hpLoss);
            if (!isMoto && impactVyNow > 8.2) {
              const zone = relPitchNow < -0.2 ? 'front' : relPitchNow > 0.2 ? 'rear' : 'side';
              applyVehiclePanelImpact(v, zone, relRollNow >= 0 ? 1 : -1, impactVyNow, landSev * 0.28);
            }
          }
        }

        // If touchdown immediately tripped the car into violent rollover/endo spin, preserve the kick cleanly
        // without normal wheel springs cancelling it on this step!
        if (!isMoto && (Math.abs(rollVel) > 3.1 || Math.abs(pitchVel) > 3.4)) {
          bodyPitch = normAngle(bodyPitch + pitchVel * h);
          bodyRoll = normAngle(bodyRoll + rollVel * h);
          break;
        }
      } else if (groundedWheels > 0) {
        wasAirInLoop = false;
      }

      const avgUpAccel = wCount > 0 ? totalForce / wCount : VEHICLE_GRAVITY;
      const ay = avgUpAccel - VEHICLE_GRAVITY;
      vertVel += ay * h;
      if (v.inWater) {
        vertVel *= Math.exp(-3.4 * h);
      }
      bodyY += vertVel * h;

      const isAirSubstep = groundedWheels === 0 && bodyY - wheelMeanY > 0.12;

      // Pitch & roll angular integration from individual wheel forces + realistic airborne momentum
      if (motoAllowFreePitch) {
        if (groundedWheels > 0) {
          const pitchErr = normAngle(bodyPitch - terrainPitch);
          const restorePitch = -28 * pitchErr - pitchVel * 8.5;
          pitchVel += restorePitch * h;
        } else {
          pitchVel *= Math.exp(-0.32 * h);
        }
        bodyPitch = normAngle(bodyPitch + pitchVel * h);
      } else {
        const pitchAngDamp = isAirSubstep ? 0.28 : 7.0;
        const alphaPitch =
          (wCount > 0 ? totalPitchTorque / wCount : 0) * pitchInvInertia - pitchVel * pitchAngDamp;
        pitchVel += alphaPitch * h;
        if (isAirSubstep) {
          bodyPitch = normAngle(bodyPitch + pitchVel * h);
        } else {
          bodyPitch = clamp(bodyPitch + pitchVel * h, -hull.pitchTipRad - 0.06, hull.pitchTipRad + 0.06);
        }
      }

      if (!isMoto) {
        const rollAngDamp = isAirSubstep ? 0.30 : 7.2;
        const alphaRoll =
          (wCount > 0 ? totalRollTorque / wCount : 0) * rollInvInertia - rollVel * rollAngDamp;
        rollVel += alphaRoll * h;
        if (isAirSubstep) {
          bodyRoll = normAngle(bodyRoll + rollVel * h);
        } else {
          bodyRoll = clamp(bodyRoll + rollVel * h, -hull.rollTipRad - 0.06, hull.rollTipRad + 0.06);
        }
      } else {
        bodyRoll = 0;
        rollVel = 0;
      }

      // Hard chassis floor anti-penetration guard (never sink below maxCompression under high-G landings)
      const minBodyY = maxWheelGround - spec.maxCompression * 0.92;
      if (bodyY < minBodyY) {
        const hardLandVy = -vertVel;
        bodyY = minBodyY;
        if (vertVel < 0) {
          vertVel = hardLandVy > 4.2 ? hardLandVy * 0.14 : 0;
        }
        if (hardLandVy > 2.2) {
          v.suspVel = clamp((v.suspVel ?? 0) - Math.min(2.8, hardLandVy * 0.32), -6.5, 6.5);
        }
      }
    }

    // Clamp tiny idle micro-drift so stationary cars settle cleanly at exact equilibrium
    const relHeight = bodyY - wheelMeanY;
    if (Math.abs(relHeight) < 0.0008 && Math.abs(vertVel) < 0.008) {
      bodyY = wheelMeanY;
      vertVel = 0;
    }
  }

  v.bodyY = bodyY;
  v.verticalY = Math.max(0, bodyY - wheelMeanY);
  v.verticalVel = vertVel;
  v.groundedWheelCount = lastGroundedWheels;
  v.wasAirborne =
    inCarRolloverMode
      ? lastContactCorners === 0 && v.verticalY > 0.14
      : lastGroundedWheels === 0 && v.verticalY > 0.14;
  v.bodyPitch = bodyPitch;
  v.pitchVel = Math.abs(pitchVel) < 0.005 ? 0 : pitchVel;
  v.bodyRoll = bodyRoll;
  v.rollVel = Math.abs(rollVel) < 0.005 ? 0 : rollVel;

  // Decay kinetic chassis shudder & transient traction loss cleanly
  if ((v.impactShudder ?? 0) > 0) {
    const nextShudder = (v.impactShudder ?? 0) * Math.exp(-9.5 * clampedDt);
    v.impactShudder = nextShudder < 0.008 ? 0 : nextShudder;
  }
  if ((v.tractionLossTimer ?? 0) > 0) {
    v.tractionLossTimer = Math.max(0, (v.tractionLossTimer ?? 0) - clampedDt);
  }

  // Motorcycle angular gravity topple & airborne spin physics (spins freely in air, bounces & settles onto side on asphalt)
  if (isMoto && v.fallen) {
    let side: -1 | 1 = v.fallSide ?? 1;
    let ang = v.fallAngle ?? 0;
    let angVel = v.fallAngularVel ?? 0;
    const motoAirborne = (v.verticalY ?? 0) > 0.16;

    if (motoAirborne) {
      angVel *= Math.exp(-0.32 * clampedDt);
      ang = normAngle(ang + angVel * clampedDt);
      if (Math.abs(ang) > 0.12) {
        side = ang >= 0 ? 1 : -1;
        v.fallSide = side;
      }
    } else {
      ang = normAngle(ang);
      if (Math.abs(ang) > 0.25 && Math.sign(ang) !== side) {
        side = ang >= 0 ? 1 : -1;
        v.fallSide = side;
      }
      const target = side * MOTO_FALL_REST_RAD;
      const gravTorque = side * (6.5 + 16.5 * Math.min(1, Math.abs(Math.sin(ang)) + 0.18));
      angVel += gravTorque * clampedDt;
      angVel *= Math.exp(-1.55 * clampedDt);
      ang += angVel * clampedDt;

      if ((side > 0 && ang >= target) || (side < 0 && ang <= target)) {
        ang = target;
        if (Math.abs(angVel) > 1.8) {
          if (Math.abs(angVel) > 4.2 && (v.verticalY ?? 0) < 0.08) {
            v.verticalVel = Math.max(v.verticalVel ?? 0, Math.min(2.2, Math.abs(angVel) * 0.22));
          }
          angVel = -angVel * 0.30;
        } else {
          angVel = 0;
        }
      }
    }

    v.fallAngle = ang;
    v.fallAngularVel = angVel;
  } else if (v.fallAngle) {
    v.fallAngle = 0;
    v.fallAngularVel = 0;
  }
}

/**
 * Backwards-compatible wrapper that routes to the wheel-driven physics solver.
 */
export function stepVehicleVerticalAndFallPhysics(
  v: Vehicle,
  _prevSurfY: number,
  _nextSurfY: number,
  dt: number
): void {
  const vx = lngToX(v.lng);
  const vz = latToZ(v.lat);
  const surfY = surfaceHeightAtXZ(vx, vz);
  if (
    v.verticalY !== undefined &&
    v.bodyY !== undefined &&
    Math.abs(v.bodyY - (surfY + v.verticalY)) > 0.04
  ) {
    v.bodyY = surfY + v.verticalY;
  }
  stepWheelDrivenVehiclePhysics(v, vx, vz, dt, surfaceHeightAtXZ);
}

/**
 * Transitions a vehicle whose driver exited or died while moving (or whose rider was shot off a moto)
 * into momentum-preserving passive coasting without throttle, triggering natural balance loss on motos.
 */
export function triggerDriverlessCoasting(v: Vehicle, leanHintSide: -1 | 1 = 1): void {
  const moving = Math.hypot(v.speed, v.lateralSpeed) > 0.35;
  v.braking = false;
  v.handbraking = false;
  v.reversing = false;
  v.coastingDriverless = moving;

  if (v.kind === 'moto' && !v.fallen) {
    v.motoUnbalanced = true;
    const curRoll = v.rollAngle ?? 0;
    const side: -1 | 1 = Math.abs(curRoll) > 0.06 ? (curRoll >= 0 ? 1 : -1) : leanHintSide;
    v.fallSide = side;
    if (Math.abs(curRoll) < 0.14) {
      const speedKick = 0.44 + 0.14 * Math.min(1, Math.abs(v.speed) / 22);
      v.motoLeanVel = (v.motoLeanVel ?? 0) + side * speedKick;
      v.steerAngle = clamp(v.steerAngle + side * 0.06, -0.5, 0.5);
    }
  }
}

/**
 * Steps rigid-body coasting, spin-out (`yawVel`), slope gravity, wheel-driven vertical/pitch/roll physics,
 * fallen-moto sliding, riderless motorcycle balance-loss toppling, and static world wall bounces.
 */
export function stepPassiveVehiclePhysics(
  v: Vehicle,
  gripMultiplier: number,
  dt: number,
  bounds: UrbanBounds,
  pushVehicleOutOfWorld: (
    x: number,
    z: number,
    heading: number,
    lengthM: number,
    widthM: number
  ) => { x: number; z: number; hit: boolean; normalX: number; normalZ: number; contactX?: number; contactZ?: number },
  onCrash?: (lat: number, lng: number, severity: number) => void
): void {
  if (v.hitFlash > 0) v.hitFlash = Math.max(0, v.hitFlash - dt * 4);
  if ((v.impactStunTimer ?? 0) > 0) {
    v.impactStunTimer = Math.max(0, (v.impactStunTimer ?? 0) - dt);
  }

  const yawVel = v.yawVel ?? 0;
  const vertY = v.verticalY ?? 0;
  const vertVel = v.verticalVel ?? 0;
  const hasFallMotion =
    v.kind === 'moto' &&
    Boolean(v.fallen) &&
    (Math.abs((v.fallAngle ?? 0) - (v.fallSide ?? 1) * MOTO_FALL_REST_RAD) > 0.005 ||
      Math.abs(v.fallAngularVel ?? 0) > 0.02);
  const isUnbalancedMoto = v.kind === 'moto' && Boolean(v.motoUnbalanced) && !v.fallen;
  const hasLinearMotion = Math.abs(v.speed) > 0.04 || Math.abs(v.lateralSpeed) > 0.04;
  const hasRotMotion = Math.abs(yawVel) > 0.015;
  const isOverturnedCar =
    v.kind !== 'moto' &&
    (Boolean(v.fallen) || Math.abs(v.bodyRoll ?? 0) > 0.30 || Math.abs(v.bodyPitch ?? 0) > 0.30);
  const upYCheck = Math.cos(v.bodyPitch ?? 0) * Math.cos(v.bodyRoll ?? 0);
  const isUnstableCarPose =
    v.kind !== 'moto' && v.kind !== 'chiva' && upYCheck > -0.82 && upYCheck < 0.72;
  const hasVertMotion =
    (!isOverturnedCar && vertY > 0.003) ||
    Math.abs(vertVel) > 0.02 ||
    Math.abs(v.pitchVel ?? 0) > 0.02 ||
    Math.abs(v.rollVel ?? 0) > 0.02;
  const hasSuspMotion =
    Math.abs(v.suspOffset ?? 0) > 0.003 ||
    Math.abs(v.suspVel ?? 0) > 0.01 ||
    Math.abs(v.pitchImpulse) > 0.003 ||
    Math.abs(v.rollAngle ?? 0) > 0.003 ||
    (v.impactShudder ?? 0) > 0.008 ||
    (v.tractionLossTimer ?? 0) > 0;

  // Fast sleep check for completely stationary parked/overturned vehicles
  if (!hasLinearMotion && !hasRotMotion && !hasVertMotion && !hasFallMotion && !hasSuspMotion && !isUnbalancedMoto && !isUnstableCarPose) {
    if (!isOverturnedCar) {
      const sx = lngToX(v.lng);
      const sz = latToZ(v.lat);
      const surfY = surfaceHeightAtXZ(sx, sz);
      if (v.bodyY === undefined || !Number.isFinite(v.bodyY) || Math.abs(v.bodyY - surfY) > 0.2) {
        v.bodyY = surfY;
        v.verticalY = 0;
        v.verticalVel = 0;
      }
    }
    v.speed = 0;
    v.lateralSpeed = 0;
    v.yawVel = 0;
    v.braking = false;
    v.reversing = false;
    v.coastingDriverless = false;
    if (v.hoodDamaged || v.trunkDamaged) {
      stepVehicleHoodTrunkPhysics(v, dt);
    }
    return;
  }

  const curX = lngToX(v.lng);
  const curZ = latToZ(v.lat);
  const passiveWater = _passiveWaterScratch;
  getWaterStateAtXZInPlace(curX, curZ, passiveWater);
  const subRefY = v.bodyY ?? surfaceHeightAtXZ(curX, curZ);
  const waterDepth = passiveWater.inWater ? Math.max(0, passiveWater.waterSurfaceY - subRefY) : 0;
  const inWaterNow = passiveWater.inWater && waterDepth > 0.25;
  v.inWater = inWaterNow;
  if (inWaterNow && waterDepth > 0.40) {
    if (v.onFire) {
      v.onFire = false;
      v.fireTimer = 0;
    }
    v.waterSubmergeTime = (v.waterSubmergeTime ?? 0) + dt * Math.min(1.6, 0.75 + waterDepth * 0.75);
    if ((v.waterSubmergeTime ?? 0) >= 2.35) {
      v.waterDamaged = true;
      v.sirenOn = false;
      v.rpmNorm = 0;
    }
  }
  const hullPassive = getVehicleHullBounds(v.kind);
  const carIn3dRollover =
    v.kind !== 'moto' &&
    (Boolean(v.fallen) ||
      Math.abs(normAngle(v.bodyRoll ?? 0)) >= hullPassive.rollTipRad ||
      Math.abs(normAngle(v.bodyPitch ?? 0)) >= hullPassive.pitchTipRad ||
      Math.abs(v.rollVel ?? 0) > 3.1 ||
      Math.abs(v.pitchVel ?? 0) > 3.4);
  const airborne =
    (v.groundedWheelCount !== undefined ? v.groundedWheelCount === 0 && vertY > 0.12 : vertY > 0.12) ||
    Boolean(v.wasAirborne);

  // Riderless front-wheel Ackermann path & motorcycle inverted-pendulum balance physics
  if (!airborne && !v.fallen && !carIn3dRollover) {
    const absSpdNow = Math.abs(v.speed);
    if (v.kind !== 'moto' && v.coastingDriverless && absSpdNow > 0.45 && Math.abs(v.steerAngle) > 0.012) {
      const wb = v.kind === 'chiva' ? 4.2 : 2.65;
      const steerYaw = (v.speed * Math.tan(v.steerAngle)) / wb;
      v.heading = normAngle(v.heading + steerYaw * dt);
      v.steerAngle *= Math.exp(-1.5 * dt);
    } else if (isUnbalancedMoto) {
      let theta = v.rollAngle ?? 0;
      let omega = v.motoLeanVel ?? 0;
      const gyroStab = clamp((absSpdNow - 4.5) / 18.0, 0, 1);
      const biasSide: -1 | 1 =
        Math.abs(theta) > 0.025 ? (theta >= 0 ? 1 : -1) : (v.fallSide ?? 1);
      const gravTorque = 15.8 * Math.sin(theta) + (Math.abs(theta) < 0.05 ? biasSide * 1.15 : 0);
      const gyroRestore = -gyroStab * 12.2 * theta;
      const dampTorque = -omega * (0.85 + 2.2 * gyroStab);
      omega += (gravTorque + gyroRestore + dampTorque) * dt;
      theta += omega * dt;

      // Front fork caster trails into lean angle, curving the riderless motorcycle gently
      const targetSteer = clamp(theta * 0.65, -0.45, 0.45);
      v.steerAngle += (targetSteer - v.steerAngle) * Math.min(1, dt * 3.4);
      const leanYaw =
        (theta * 0.58 + v.steerAngle * 0.88) *
        Math.min(1, absSpdNow / 7.5) *
        (v.speed >= 0 ? 1 : -1);
      v.heading = normAngle(v.heading + leanYaw * dt);

      if (Math.abs(theta) >= 0.54 || (absSpdNow < 1.25 && Math.abs(theta) >= 0.24)) {
        v.fallen = true;
        v.fallSide = theta >= 0 ? 1 : -1;
        v.fallAngle = theta;
        v.fallAngularVel = omega;
        v.motoUnbalanced = false;
        v.coastingDriverless = false;
        v.impactShudder = Math.max(v.impactShudder ?? 0, 0.35);
      } else {
        v.rollAngle = clamp(theta, -0.62, 0.62);
        v.motoLeanVel = clamp(omega, -6.5, 6.5);
      }
    }
  }

  // Transform velocity vector across angular spin (`yawVel`) & steer/lean curvature
  const oldFwdX = Math.cos(v.heading);
  const oldFwdZ = Math.sin(v.heading);
  const oldRightX = -oldFwdZ;
  const oldRightZ = oldFwdX;
  let worldVx = oldFwdX * v.speed + oldRightX * v.lateralSpeed;
  let worldVz = oldFwdZ * v.speed + oldRightZ * v.lateralSpeed;

  if (hasRotMotion) {
    v.heading = normAngle(v.heading + yawVel * dt);
    const impactSlipMult = (v.tractionLossTimer ?? 0) > 0 ? 0.58 : 1.0;
    const rotDrag =
      airborne || carIn3dRollover
        ? 0.45
        : inWaterNow
        ? 4.4
        : v.fallen
        ? 3.4
        : 5.2 * gripMultiplier * impactSlipMult;
    const nextYaw = yawVel * Math.exp(-rotDrag * dt);
    v.yawVel = Math.abs(nextYaw) < 0.02 ? 0 : nextYaw;
  }

  const fwdX = Math.cos(v.heading);
  const fwdZ = Math.sin(v.heading);
  const rightX = -fwdZ;
  const rightZ = fwdX;

  // Slope gravity pulls coasting/knocked vehicles naturally downhill
  if (!airborne) {
    getTerrainSlopeXZInPlace(curX, curZ, v.heading, _slopeScratch);
    const slopeLong = -Math.sin(_slopeScratch.pitch) * 8.2;
    const slopeLat = -Math.sin(_slopeScratch.roll) * 5.2;
    worldVx += (fwdX * slopeLong + rightX * slopeLat) * dt;
    worldVz += (fwdZ * slopeLong + rightZ * slopeLat) * dt;
  }

  v.speed = worldVx * fwdX + worldVz * fwdZ;
  v.lateralSpeed = worldVx * rightX + worldVz * rightZ;

  // Ground rolling/coasting/asphalt friction: driverless coasting vehicles preserve real momentum;
  // cars in 3D rollover receive exact per-corner tangential ground friction inside stepWheelDrivenVehiclePhysics.
  if (!airborne && !carIn3dRollover) {
    if (inWaterNow) {
      const waterDrag = 2.05 + waterDepth * 1.35;
      v.speed *= Math.exp(-waterDrag * dt);
      v.lateralSpeed *= Math.exp(-waterDrag * dt);
    } else if (v.fallen) {
      // Fallen motorcycle sliding on fairing/pegs
      const slideDrag = 2.6 * gripMultiplier;
      v.speed *= Math.exp(-slideDrag * dt);
      v.lateralSpeed *= Math.exp(-slideDrag * dt);
    } else if (v.coastingDriverless && !v.handbraking) {
      const surface = getSurfaceAtXZ(curX, curZ);
      const aeroDecel = 0.00046 * v.speed * Math.abs(v.speed);
      v.speed -= aeroDecel * dt;
      const baseCoastDrag =
        surface === 'offroad'
          ? 1.95
          : surface === 'grass'
          ? 1.65
          : v.kind === 'moto'
          ? 0.56
          : 0.48;
      const lossT = clamp((v.tractionLossTimer ?? 0) / 0.55, 0, 1);
      const longDrag = baseCoastDrag * gripMultiplier * (1 - 0.25 * lossT);
      const latDrag = (v.kind === 'moto' ? 12.0 : 6.6) * gripMultiplier * (1 - 0.58 * lossT);
      v.speed *= Math.exp(-longDrag * dt);
      v.lateralSpeed *= Math.exp(-latDrag * dt);
      if (Math.hypot(v.speed, v.lateralSpeed) < 0.22 && (!isUnbalancedMoto || v.fallen)) {
        v.coastingDriverless = false;
      }
    } else {
      const lossT = clamp((v.tractionLossTimer ?? 0) / 0.55, 0, 1);
      const parkedBrake =
        v.occupiedBy === 'none' && (v.impactStunTimer ?? 0) <= 0 && lossT <= 0 ? 3.6 : 1.75;
      const longDrag = parkedBrake * gripMultiplier * (1 - 0.35 * lossT);
      const latDrag = 6.6 * gripMultiplier * (1 - 0.58 * lossT);
      v.speed *= Math.exp(-longDrag * dt);
      v.lateralSpeed *= Math.exp(-latDrag * dt);
    }

    if (Math.abs(v.speed) < 0.06) v.speed = 0;
    if (Math.abs(v.lateralSpeed) < 0.06) v.lateralSpeed = 0;
  } else if (!carIn3dRollover) {
    v.speed *= Math.exp(-0.18 * dt);
    v.lateralSpeed *= Math.exp(-0.18 * dt);
  }

  // Relax suspension spring & impact pitch/roll (preserve motoUnbalanced tilt!)
  v.pitchImpulse *= Math.exp(-8.5 * dt);
  if (!(v.kind === 'moto' && v.motoUnbalanced && !v.fallen)) {
    v.rollAngle = (v.rollAngle ?? 0) * Math.exp(-8.5 * dt);
  }
  let suspOffset = v.suspOffset ?? 0;
  let suspVel = v.suspVel ?? 0;
  const springForce = -150 * suspOffset - 18 * suspVel;
  suspVel += springForce * dt;
  suspOffset = clamp(suspOffset + suspVel * dt, -0.15, 0.15);
  v.suspOffset = Math.abs(suspOffset) < 0.001 && Math.abs(suspVel) < 0.01 ? 0 : suspOffset;
  v.suspVel = Math.abs(suspVel) < 0.01 ? 0 : suspVel;

  const riverCurrent = inWaterNow ? Math.min(1.4, 0.4 + waterDepth * 0.85) * 1.45 : 0;
  const rawX = curX + (fwdX * v.speed + rightX * v.lateralSpeed + passiveWater.flowX * riverCurrent) * dt;
  const rawZ = curZ + (fwdZ * v.speed + rightZ * v.lateralSpeed + passiveWater.flowZ * riverCurrent) * dt;
  const push = pushVehicleOutOfWorld(rawX, rawZ, v.heading, v.lengthM, v.widthM);

  if (push.hit) {
    const velX = fwdX * v.speed + rightX * v.lateralSpeed;
    const velZ = fwdZ * v.speed + rightZ * v.lateralSpeed;
    const nx = push.normalX;
    const nz = push.normalZ;
    const intoWall = Math.max(0, -(velX * nx + velZ * nz));
    const totalWallSpeed = Math.hypot(velX, velZ);
    const impactRatio = totalWallSpeed > 0.5 ? clamp(intoWall / totalWallSpeed, 0, 1) : 1;
    const leverX = (push.contactX ?? push.x) - push.x;
    const leverZ = (push.contactZ ?? push.z) - push.z;
    const vehInertia = computeVehicleInertia(v);
    if (intoWall > 1.2) {
      const tangVx = velX + intoWall * nx;
      const tangVz = velZ + intoWall * nz;
      const tangRetain = Math.max(0.58, 0.90 - 0.32 * impactRatio);
      const bounce = intoWall > 6 ? 0.16 : 0.08;
      const postVx = tangVx * tangRetain + nx * intoWall * bounce;
      const postVz = tangVz * tangRetain + nz * intoWall * bounce;
      const dvWallX = postVx - velX;
      const dvWallZ = postVz - velZ;
      v.speed = postVx * fwdX + postVz * fwdZ;
      v.lateralSpeed = postVx * rightX + postVz * rightZ;

      const leverTorque = (leverX * dvWallZ - leverZ * dvWallX) * (v.mass / vehInertia) * 0.35;
      const tangDot = tangVx * -nz + tangVz * nx;
      const scrapeAlignTorque = Math.sign(tangDot) * Math.min(2.4, intoWall * 0.14) * (1 - 0.32 * impactRatio);
      v.yawVel = clamp((v.yawVel ?? 0) + leverTorque + scrapeAlignTorque, -7.5, 7.5);
      v.pitchVel = clamp((v.pitchVel ?? 0) + (dvWallX * fwdX + dvWallZ * fwdZ) * 0.095, -2.8, 2.8);
      v.rollVel = clamp((v.rollVel ?? 0) - (dvWallX * rightX + dvWallZ * rightZ) * 0.105, -2.8, 2.8);
      v.impactShudder = Math.max(v.impactShudder ?? 0, clamp(intoWall / 12, 0.12, 1.0));
      if (intoWall > 5.0) {
        v.tractionLossTimer = Math.max(v.tractionLossTimer ?? 0, clamp(intoWall * 0.04, 0.2, 0.7));
      }
      if (intoWall > 6.5) {
        const sev = Math.min(1, intoWall / Math.max(18, v.maxSpeed));
        v.hp = Math.max(0, v.hp - sev * 8.5);
        v.hitFlash = 1;
        v.suspVel = (v.suspVel ?? 0) + 1.3 * sev;
        const { zone, sideSign } = classifyVehicleContactZone(
          leverX,
          leverZ,
          -nx,
          -nz,
          v.heading,
          v.lengthM,
          v.widthM
        );
        applyVehiclePanelImpact(v, zone, sideSign, intoWall, sev * 0.34);
        onCrash?.(v.lat, v.lng, sev);
      }
    }
  }

  stepWheelDrivenVehiclePhysics(v, push.x, push.z, dt, surfaceHeightAtXZ);
  stepVehicleHoodTrunkPhysics(v, dt);

  const rawLat = zToLat(push.z);
  const rawLng = xToLng(push.x);
  v.lat = clamp(rawLat, bounds.south, bounds.north);
  v.lng = clamp(rawLng, bounds.west, bounds.east);
  v.braking = false;
  v.reversing = false;
}

export const CAR_WINDSHIELD_EJECT_CHANCE = 0.08;
export const CAR_WINDSHIELD_EJECT_MIN_SPEED_RATIO = 0.88;

export interface WindshieldEjectResult {
  ejected: true;
  glassX: number;
  glassY: number;
  glassZ: number;
  fwdX: number;
  fwdZ: number;
  impactSpeed: number;
}

/**
 * Checks whether a head-on top-speed car crash ejects the player through the front windshield (8% chance).
 * When triggered, shatters `veh.brokenWindows.front = true` and launches the player forward into Verlet ragdoll.
 */
export function tryCarWindshieldEjection(
  veh: Vehicle,
  preVx: number,
  preVz: number,
  impactNormalX: number,
  impactNormalZ: number,
  impactSpeed: number,
  player: PlayerState,
  rng: () => number = Math.random,
  onWindshieldEject?: (
    veh: Vehicle,
    impactSpeed: number,
    glassX: number,
    glassY: number,
    glassZ: number,
    fwdX: number,
    fwdZ: number
  ) => void,
  pushPointOutOfWorld?: (x: number, z: number, radius: number) => { x: number; z: number; hit: boolean }
): WindshieldEjectResult | null {
  if (veh.kind === 'moto') return null;
  if (veh.occupiedBy !== 'player' || player.vehicleId !== veh.id) return null;
  if (player.ragdoll && player.ragdoll.phase !== 'none') return null;

  const fwdX = Math.cos(veh.heading);
  const fwdZ = Math.sin(veh.heading);
  const preFwdSpeed = preVx * fwdX + preVz * fwdZ;
  if (preFwdSpeed < veh.maxSpeed * CAR_WINDSHIELD_EJECT_MIN_SPEED_RATIO) {
    return null;
  }

  const nLen = Math.hypot(impactNormalX, impactNormalZ);
  const nx = nLen > 1e-4 ? impactNormalX / nLen : -fwdX;
  const nz = nLen > 1e-4 ? impactNormalZ / nLen : -fwdZ;
  const headOnDot = -(fwdX * nx + fwdZ * nz);
  if (headOnDot < 0.65 || impactSpeed < veh.maxSpeed * 0.68) {
    return null;
  }

  if (rng() >= CAR_WINDSHIELD_EJECT_CHANCE) {
    return null;
  }

  if (!veh.brokenWindows) {
    veh.brokenWindows = {};
  }
  veh.brokenWindows.front = true;
  veh.frontDamage = Math.min(1, veh.frontDamage + 0.35);
  veh.occupiedBy = 'none';
  player.vehicleId = null;

  const spec = getVehicleCabinBallisticSpec(veh.kind);
  const vx = lngToX(veh.lng);
  const vz = latToZ(veh.lat);
  const baseY =
    veh.bodyY !== undefined && Number.isFinite(veh.bodyY) ? veh.bodyY : surfaceHeightAtXZ(vx, vz);

  const glassX = vx + fwdX * spec.cabFrontX;
  const glassZ = vz + fwdZ * spec.cabFrontX;
  const glassY = baseY + (spec.beltY + spec.roofY) * 0.52;

  const rawStartX = vx + fwdX * (spec.cabFrontX + 0.14);
  const rawStartZ = vz + fwdZ * (spec.cabFrontX + 0.14);
  const safeStart = pushPointOutOfWorld
    ? pushPointOutOfWorld(rawStartX, rawStartZ, 0.42)
    : { x: rawStartX, z: rawStartZ, hit: false };

  const startLL = metersXZToLatLng(safeStart.x, safeStart.z);
  player.lat = clamp(startLL.lat, CALDAS_URBAN_BOUNDS.south, CALDAS_URBAN_BOUNDS.north);
  player.lng = clamp(startLL.lng, CALDAS_URBAN_BOUNDS.west, CALDAS_URBAN_BOUNDS.east);

  const launchVx = preVx * 0.88;
  const launchVz = preVz * 0.88;
  const launchSpd = Math.hypot(launchVx, launchVz);
  const launchDirX = launchSpd > 0.1 ? launchVx / launchSpd : fwdX;
  const launchDirZ = launchSpd > 0.1 ? launchVz / launchSpd : fwdZ;
  const launchVy = Math.min(4.8, 2.3 + preFwdSpeed * 0.075);

  player.heading = Math.atan2(launchDirZ, launchDirX);
  player.speed = launchSpd;

  const startVertY = Math.max(0.72, (veh.verticalY ?? 0) + (spec.beltY + spec.roofY) * 0.42);
  const holdDur = Math.min(1.05, 0.5 + impactSpeed * 0.018);
  player.knockTimer = holdDur + 0.7;
  player.hitFlash = 1;

  // Very light initial glass/seat shock; major injury comes from hitting wall/ground/vehicles in ragdoll
  const initDmg = Math.min(5, Math.max(2, Math.round(impactSpeed * 0.14)));
  player.hp = Math.max(0, player.hp - initDmg);

  triggerRagdoll(
    player,
    {
      vx: launchVx,
      vy: launchVy,
      vz: launchVz,
      spinRate: (rng() < 0.5 ? -1 : 1) * Math.min(6.2, 2.6 + preFwdSpeed * 0.1),
      impactZone: 'windshield_eject',
      impactDirX: launchDirX,
      impactDirY: 0.35,
      impactDirZ: launchDirZ,
      impactStrength: Math.min(10, preFwdSpeed * 0.4),
      startVertY,
      holdDurationSec: holdDur,
      alive: player.hp > 0,
      fromMotoSeat: false,
      rng,
    },
    surfaceHeightAtXZ
  );

  onWindshieldEject?.(veh, impactSpeed, glassX, glassY, glassZ, fwdX, fwdZ);
  return {
    ejected: true,
    glassX,
    glassY,
    glassZ,
    fwdX,
    fwdZ,
    impactSpeed,
  };
}

/**
 * Steps 12-node 3D Verlet ragdoll OR Euphoria active-balance stumble for the player.
 * Applies heavy impact damage when the ragdoll slams into ground, walls, or vehicles at speed.
 * Returns true while the player is controlled by ragdoll/stumble physics.
 */
export function stepPlayerKnockdown(
  player: PlayerState,
  dt: number,
  bounds: UrbanBounds,
  pushPointOutOfWorld: (x: number, z: number, radius: number) => { x: number; z: number; hit: boolean },
  vehicles?: ReadonlyArray<Vehicle>,
  onRagdollImpact?: (impactSpeedMps: number, damage: number) => void
): boolean {
  const skipDoorVehId =
    player.exitGraceVehicleId && (player.exitGraceTimer ?? 0) > 0.30 ? player.exitGraceVehicleId : null;
  if (player.ragdoll && player.ragdoll.phase !== 'none') {
    const active = stepRagdoll(
      player,
      dt,
      bounds,
      pushPointOutOfWorld,
      player.hp > 0,
      surfaceHeightAtXZ,
      vehicles,
      skipDoorVehId
    );
    const r = player.ragdoll;
    if (r.phase === 'ragdoll') {
      const pelX = r.pos[RN_PELVIS * 3];
      const pelY = r.pos[RN_PELVIS * 3 + 1];
      const pelZ = r.pos[RN_PELVIS * 3 + 2];
      const wSample = getWaterStateAtXZInPlace(pelX, pelZ, _passiveWaterScratch);
      const inDeepWater = wSample.inWater && wSample.depth > 0.66;

      const imp = r.pendingImpactSpeedMps ?? 0;
      r.pendingImpactSpeedMps = 0;
      if (imp >= 6.8 && (r.impactHurtCooldown ?? 0) <= 0) {
        const dmg = inDeepWater
          ? imp >= 18.0
            ? Math.min(35, Math.max(2, Math.round((imp - 18.0) * 1.4)))
            : 0
          : imp > 22
          ? Math.min(200, Math.round((22 - 5.2) * 2.55 + (imp - 22) * 6.5))
          : Math.min(72, Math.max(4, Math.round((imp - 5.2) * 2.55)));
        if (dmg > 0) {
          player.hp = Math.max(0, player.hp - dmg);
          player.hitFlash = 1;
          r.impactHurtCooldown = 0.28;
          r.alive = player.hp > 0;
          onRagdollImpact?.(imp, dmg);
        }
      }

      if (inDeepWater && player.hp > 0 && pelY <= wSample.waterSurfaceY - 0.15 && r.phaseTime > 0.25) {
        resetRagdollState(r);
        player.knockTimer = 0;
        player.fallTime = 0;
        player.inWater = true;
        player.swimming = true;
        player.waterDepth = wSample.depth;
        player.verticalY = Math.max(0, wSample.depth - 1.08);
        player.verticalVel = -1.0;
        return false;
      }
    }
    if (!active) {
      player.knockTimer = 0;
      player.fallTime = 0;
      return false;
    }
    player.knockTimer = Math.max(0.05, r.holdTimer + (r.phase === 'getup' ? 0.45 : 0.7));
    return true;
  }

  if (player.euphoria && player.euphoria.phase !== 'none') {
    const active = stepEuphoriaBody(player, dt, bounds, pushPointOutOfWorld, player.hp > 0);
    if (!active) {
      player.knockTimer = 0;
      return false;
    }
    if (player.euphoria.phase === 'tumble' || player.euphoria.phase === 'airborne') {
      const e = player.euphoria;
      triggerRagdoll(player, {
        vx: e.vx,
        vy: Math.max(1.0, e.vertVel),
        vz: e.vz,
        spinRate: e.impactSide * 3.8,
        impactZone: 'general',
        startVertY: e.vertY,
        holdDurationSec: 0.75,
        alive: player.hp > 0,
      });
      return true;
    }
    player.knockTimer = Math.max(0.05, player.euphoria.holdTimer + 0.5);
    return true;
  }

  // Legacy fallback if knockTimer was set without ragdoll/euphoria state
  const timer = player.knockTimer ?? 0;
  if (timer <= 0) return false;
  triggerRagdoll(player, {
    vx: player.knockVx ?? 0,
    vy: player.verticalVel ?? 2.0,
    vz: player.knockVz ?? 0,
    spinRate: player.knockSpin ?? 4.0,
    startVertY: player.verticalY ?? 0.2,
    holdDurationSec: Math.max(0.5, timer * 0.6),
    alive: player.hp > 0,
  });
  return stepRagdoll(player, dt, bounds, pushPointOutOfWorld, player.hp > 0, surfaceHeightAtXZ, vehicles);
}

/**
 * Steps genuine 12-node 3D Verlet ragdoll ballistics, ground/curb draping, wall & vehicle-hull impacts,
 * sleeping, and smooth get-up for knocked-out / dead pedestrians.
 */
export function stepPedestrianBallistics(
  ped: Pedestrian,
  dt: number,
  bounds: UrbanBounds,
  pushPointOutOfWorld: (x: number, z: number, radius: number) => { x: number; z: number; hit: boolean },
  allowGetup = false,
  vehicles?: ReadonlyArray<Vehicle>
): boolean {
  if (ped.ragdoll && ped.ragdoll.phase !== 'none') {
    return stepRagdoll(ped, dt, bounds, pushPointOutOfWorld, allowGetup, surfaceHeightAtXZ, vehicles);
  }
  if (ped.euphoria && ped.euphoria.phase !== 'none') {
    return stepEuphoriaBody(ped, dt, bounds, pushPointOutOfWorld, allowGetup);
  }
  const vx0 = ped.knockVx ?? 0;
  const vz0 = ped.knockVz ?? 0;
  const vertY = ped.verticalY ?? 0;
  const vertVel = ped.verticalVel ?? 0;
  triggerRagdoll(ped, {
    vx: vx0,
    vy: Math.max(0.3, vertVel),
    vz: vz0,
    spinRate: ped.knockSpin ?? 2.4,
    startVertY: vertY,
    holdDurationSec: (ped.hp ?? 100) > 0 ? Math.max(0.9, ped.koTimer * 0.45) : 999,
    alive: (ped.hp ?? 100) > 0,
  });
  return stepRagdoll(ped, dt, bounds, pushPointOutOfWorld, allowGetup, surfaceHeightAtXZ, vehicles);
}
