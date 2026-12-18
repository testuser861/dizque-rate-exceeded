import {
  getWaterStateAtXZ,
  groundHeightAtXZ,
  latToZ,
  lngToX,
  metersXZToLatLng,
  queryStaticCollidersNear,
  surfaceHeightAtXZ,
} from './geo';
import { setPedReactionDialogue, triggerWitnessKillPanic } from './pedDialogue';
import { triggerCrimeAlert } from './physics';
import { triggerRagdoll } from './ragdollPhysics';
import type { Pedestrian, PlayerState, StaticCollider, Vehicle } from './types';
import {
  applyExplosionBlastToVehicles,
  computeExplosionBlastForDistance,
  igniteVehicle,
} from './vehicleFireExplosion';
import { triggerDriverlessCoasting } from './vehicleImpactPhysics';

export type ThrowableKind = 'molotov' | 'grenade';

export const MOLOTOV_MAX_AMMO = 8;
export const MOLOTOV_INITIAL_AMMO = 6;
export const MOLOTOV_THROW_COOLDOWN_SEC = 0.58;
export const MOLOTOV_GRAVITY = 16.2;
export const MOLOTOV_FIRE_RADIUS_M = 4.2;
export const MOLOTOV_FIRE_DURATION_SEC = 9.5;
export const MOLOTOV_FIRE_PED_DPS = 28;
export const MOLOTOV_FIRE_VEH_DPS = 72;
export const MOLOTOV_FIRE_PLAYER_DPS = 16;
export const MOLOTOV_MAX_PROJECTILES = 8;
export const MOLOTOV_MAX_ACTIVE_ZONES = 12;
export const MOLOTOV_ARC_SAMPLE_COUNT = 28;

export const GRENADE_MAX_AMMO = 6;
export const GRENADE_INITIAL_AMMO = 4;
export const GRENADE_THROW_COOLDOWN_SEC = 0.62;
export const GRENADE_FUSE_SEC = 2.4;
export const GRENADE_BOUNCE_RESTITUTION = 0.22;
export const GRENADE_GROUND_FRICTION = 0.48;
export const GRENADE_EXPLOSION_LETHAL_RADIUS_M = 2.0;
export const GRENADE_EXPLOSION_MAX_RADIUS_M = 8.5;
export const GRENADE_PLAYER_LETHAL_RADIUS_M = 1.6;
export const GRENADE_PLAYER_MAX_DAMAGE = 115;
export const GRENADE_VEHICLE_MAX_DAMAGE = 165;

export interface MolotovProjectile {
  id: string;
  kind: ThrowableKind;
  active: boolean;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  spinX: number;
  spinY: number;
  spinZ: number;
  ageSec: number;
  fuseTimer: number;
  bounces: number;
  settled: boolean;
  fromVehicleId: string | null;
}

export interface MolotovFireFlameOffset {
  dx: number;
  dz: number;
  scale: number;
  phase: number;
}

export interface MolotovFireZone {
  id: string;
  active: boolean;
  x: number;
  y: number;
  z: number;
  radiusM: number;
  ageSec: number;
  maxLifeSec: number;
  seed: number;
  flames: MolotovFireFlameOffset[];
  damageTickAcc: number;
}

export interface MolotovArcPoint {
  x: number;
  y: number;
  z: number;
  t: number;
}

export interface MolotovArcPreview {
  points: MolotovArcPoint[];
  count: number;
  impactX: number;
  impactY: number;
  impactZ: number;
  hitKind: 'ground' | 'building' | 'vehicle' | 'water' | 'none';
  kind?: ThrowableKind;
}

export interface MolotovImpactEvent {
  x: number;
  y: number;
  z: number;
  inWater: boolean;
  zone: MolotovFireZone | null;
  ignitedVehicles: Vehicle[];
  directKilledPeds: Pedestrian[];
}

export interface GrenadeExplosionEvent {
  x: number;
  y: number;
  z: number;
  inWater: boolean;
  killedPeds: Pedestrian[];
  ignitedVehicles: Vehicle[];
  playerBlastHit: boolean;
  playerBlastDamage: number;
}

export interface MolotovStepCallbacks {
  onShatter?: (ev: MolotovImpactEvent) => void;
  onPedBurnKill?: (ped: Pedestrian) => void;
  onIgniteVehicle?: (v: Vehicle) => void;
  onGrenadeBounce?: (x: number, y: number, z: number, speed: number) => void;
  onGrenadeExplode?: (ev: GrenadeExplosionEvent) => void;
}

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function pointInPoly2D(px: number, pz: number, pts: ReadonlyArray<readonly [number, number]>): boolean {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const xi = pts[i][0];
    const zi = pts[i][1];
    const xj = pts[j][0];
    const zj = pts[j][1];
    if ((zi > pz) !== (zj > pz) && px < ((xj - xi) * (pz - zi)) / (zj - zi) + xi) {
      inside = !inside;
    }
  }
  return inside;
}

function isPointInsideCollider3D(px: number, py: number, pz: number, col: StaticCollider): boolean {
  const gy = groundHeightAtXZ(col.x, col.z);
  const maxY = gy + (col.height ?? 6.5);
  if (py < gy - 0.5 || py > maxY) return false;
  if (col.kind === 'circle') {
    const dx = px - col.x;
    const dz = pz - col.z;
    return dx * dx + dz * dz <= (col.radius + 0.16) * (col.radius + 0.16);
  }
  if (col.kind === 'box') {
    return (
      Math.abs(px - col.x) <= col.halfW + 0.16 &&
      Math.abs(pz - col.z) <= col.halfD + 0.16
    );
  }
  return pointInPoly2D(px, pz, col.pts);
}

function findVehicleHitAtPoint(
  px: number,
  py: number,
  pz: number,
  vehicles: ReadonlyArray<Vehicle>,
  ignoreVehicleId: string | null
): Vehicle | null {
  for (let i = 0; i < vehicles.length; i++) {
    const v = vehicles[i];
    if (v.id === ignoreVehicleId) continue;
    const vx = lngToX(v.lng);
    const vz = latToZ(v.lat);
    const dx = px - vx;
    const dz = pz - vz;
    if (dx * dx + dz * dz > 22) continue;
    const vyBase = surfaceHeightAtXZ(vx, vz) + (v.verticalY ?? 0);
    const topY = vyBase + (v.kind === 'chiva' ? 2.6 : v.kind === 'suv' ? 1.95 : 1.72);
    if (py < vyBase - 0.15 || py > topY + 0.15) continue;

    const cosH = Math.cos(v.heading);
    const sinH = Math.sin(v.heading);
    const localFwd = dx * cosH + dz * sinH;
    const localSide = -dx * sinH + dz * cosH;
    if (
      Math.abs(localFwd) <= v.lengthM * 0.52 + 0.18 &&
      Math.abs(localSide) <= v.widthM * 0.52 + 0.18
    ) {
      return v;
    }
  }
  return null;
}

/**
 * Computes launch origin & velocity vector for throwing a Molotov cocktail
 * based on character/camera yaw, pitch, and whether aiming or quick-throwing.
 */
export function computeMolotovThrowLaunch(opts: {
  originX: number;
  originY: number;
  originZ: number;
  throwYaw: number;
  aimPitchRad: number;
  isAiming: boolean;
  carrierSpeed?: number;
  carrierHeading?: number;
}): {
  startX: number;
  startY: number;
  startZ: number;
  vx: number;
  vy: number;
  vz: number;
} {
  const cosY = Math.cos(opts.throwYaw);
  const sinY = Math.sin(opts.throwYaw);
  const rightX = -sinY;
  const rightZ = cosY;

  // Launch slightly right and forward of shoulder/hand
  const startX = opts.originX + cosY * 0.42 + rightX * 0.24;
  const startY = opts.originY + (opts.isAiming ? 0.18 : 0.12);
  const startZ = opts.originZ + sinY * 0.42 + rightZ * 0.24;

  // Map camera pitch (- = looking up at sky, + = looking down at ground) into clean upward lob angle
  // Default (level cam) gives ~24 deg loft; looking slightly up adds loft & throw power
  const pitchClamped = clamp(opts.aimPitchRad, -0.78, 0.72);
  const lobAngle = opts.isAiming
    ? clamp(0.42 - pitchClamped * 0.78, -0.18, 1.02)
    : 0.36;
  const throwPower = opts.isAiming
    ? clamp(16.8 + (-pitchClamped) * 6.4, 11.5, 22.8)
    : 15.2;

  const horizSpeed = Math.cos(lobAngle) * throwPower;
  const vertSpeed = Math.sin(lobAngle) * throwPower;

  let vx = cosY * horizSpeed;
  let vz = sinY * horizSpeed;
  if (opts.carrierSpeed && opts.carrierHeading !== undefined && Math.abs(opts.carrierSpeed) > 0.3) {
    const inherit = clamp(opts.carrierSpeed * 0.55, -10, 12);
    vx += Math.cos(opts.carrierHeading) * inherit;
    vz += Math.sin(opts.carrierHeading) * inherit;
  }

  return {
    startX,
    startY,
    startZ,
    vx,
    vy: vertSpeed,
    vz,
  };
}

export function createMolotovArcPreviewScratch(): MolotovArcPreview {
  const points: MolotovArcPoint[] = [];
  for (let i = 0; i < MOLOTOV_ARC_SAMPLE_COUNT; i++) {
    points.push({ x: 0, y: 0, z: 0, t: 0 });
  }
  return {
    points,
    count: 0,
    impactX: 0,
    impactY: 0,
    impactZ: 0,
    hitKind: 'none',
    kind: 'molotov',
  };
}

/**
 * Predicts exact parabolic trajectory & landing impact point in zero-GC scratch memory.
 */
export function sampleMolotovTrajectoryArcInPlace(
  startX: number,
  startY: number,
  startZ: number,
  vx: number,
  vy: number,
  vz: number,
  vehicles: ReadonlyArray<Vehicle>,
  ignoreVehicleId: string | null,
  out: MolotovArcPreview,
  kind: ThrowableKind = out.kind ?? 'molotov'
): MolotovArcPreview {
  const stepDt = 0.085;
  const maxSteps = out.points.length - 1;
  out.points[0].x = startX;
  out.points[0].y = startY;
  out.points[0].z = startZ;
  out.points[0].t = 0;
  out.count = 1;
  out.hitKind = 'none';
  out.kind = kind;
  out.impactX = startX;
  out.impactY = startY;
  out.impactZ = startZ;

  let prevX = startX;
  let prevY = startY;
  let prevZ = startZ;
  let curVy = vy;

  for (let i = 1; i <= maxSteps; i++) {
    const nx = prevX + vx * stepDt;
    const nz = prevZ + vz * stepDt;
    const ny = prevY + curVy * stepDt - 0.5 * MOLOTOV_GRAVITY * stepDt * stepDt;
    curVy -= MOLOTOV_GRAVITY * stepDt;

    // Interpolate 2 midpoint subsamples for snappy wall/car detection
    let hitFound = false;
    for (let sub = 1; sub <= 2; sub++) {
      const u = sub * 0.5;
      const sx = prevX + (nx - prevX) * u;
      const sy = prevY + (ny - prevY) * u;
      const sz = prevZ + (nz - prevZ) * u;

      const nearbyCols = queryStaticCollidersNear(sx, sz, 14);
      for (let c = 0; c < nearbyCols.length; c++) {
        if (isPointInsideCollider3D(sx, sy, sz, nearbyCols[c])) {
          out.points[i].x = sx;
          out.points[i].y = sy;
          out.points[i].z = sz;
          out.points[i].t = (i - 1 + u) * stepDt;
          out.count = i + 1;
          out.impactX = sx;
          out.impactY = sy;
          out.impactZ = sz;
          out.hitKind = 'building';
          hitFound = true;
          break;
        }
      }
      if (hitFound) break;

      const vHit = findVehicleHitAtPoint(sx, sy, sz, vehicles, ignoreVehicleId);
      if (vHit) {
        out.points[i].x = sx;
        out.points[i].y = sy;
        out.points[i].z = sz;
        out.points[i].t = (i - 1 + u) * stepDt;
        out.count = i + 1;
        out.impactX = sx;
        out.impactY = sy;
        out.impactZ = sz;
        out.hitKind = 'vehicle';
        hitFound = true;
        break;
      }

      const w = getWaterStateAtXZ(sx, sz);
      if (w.inWater && sy <= w.waterSurfaceY + 0.05) {
        out.points[i].x = sx;
        out.points[i].y = w.waterSurfaceY;
        out.points[i].z = sz;
        out.points[i].t = (i - 1 + u) * stepDt;
        out.count = i + 1;
        out.impactX = sx;
        out.impactY = w.waterSurfaceY;
        out.impactZ = sz;
        out.hitKind = 'water';
        hitFound = true;
        break;
      }

      const surfY = surfaceHeightAtXZ(sx, sz);
      if (sy <= surfY + 0.06) {
        out.points[i].x = sx;
        out.points[i].y = surfY;
        out.points[i].z = sz;
        out.points[i].t = (i - 1 + u) * stepDt;
        out.count = i + 1;
        out.impactX = sx;
        out.impactY = surfY;
        out.impactZ = sz;
        out.hitKind = 'ground';
        hitFound = true;
        break;
      }
    }

    if (hitFound) break;

    out.points[i].x = nx;
    out.points[i].y = ny;
    out.points[i].z = nz;
    out.points[i].t = i * stepDt;
    out.count = i + 1;
    out.impactX = nx;
    out.impactY = ny;
    out.impactZ = nz;
    prevX = nx;
    prevY = ny;
    prevZ = nz;
  }

  return out;
}

function buildFlameOffsetsForZone(radiusM: number, seed: number): MolotovFireFlameOffset[] {
  const flames: MolotovFireFlameOffset[] = [
    { dx: 0, dz: 0, scale: 1.25, phase: seed * 1.1 },
  ];
  // 4 inner ring flames
  for (let i = 0; i < 4; i++) {
    const a = (Math.PI * 2 * i) / 4 + seed * 0.7;
    const r = radiusM * 0.36;
    flames.push({
      dx: Math.cos(a) * r,
      dz: Math.sin(a) * r,
      scale: 0.98 + ((i + Math.round(seed)) % 3) * 0.09,
      phase: seed * 2.1 + i * 1.37,
    });
  }
  // 5 outer perimeter flames spanning the full drop radius
  for (let i = 0; i < 5; i++) {
    const a = (Math.PI * 2 * i) / 5 + seed * 1.3 + 0.35;
    const r = radiusM * 0.76;
    flames.push({
      dx: Math.cos(a) * r,
      dz: Math.sin(a) * r,
      scale: 0.76 + (i % 2) * 0.14,
      phase: seed * 3.4 + i * 1.9,
    });
  }
  return flames;
}

export function spawnMolotovProjectile(
  projectiles: MolotovProjectile[],
  opts: {
    id: string;
    kind?: ThrowableKind;
    startX: number;
    startY: number;
    startZ: number;
    vx: number;
    vy: number;
    vz: number;
    fromVehicleId: string | null;
    fuseSec?: number;
  }
): MolotovProjectile {
  const kind: ThrowableKind = opts.kind ?? 'molotov';
  let slot = projectiles.find((p) => !p.active);
  if (!slot && projectiles.length < MOLOTOV_MAX_PROJECTILES) {
    slot = {
      id: opts.id,
      kind,
      active: false,
      x: 0,
      y: 0,
      z: 0,
      vx: 0,
      vy: 0,
      vz: 0,
      spinX: 0,
      spinY: 0,
      spinZ: 0,
      ageSec: 0,
      fuseTimer: GRENADE_FUSE_SEC,
      bounces: 0,
      settled: false,
      fromVehicleId: null,
    };
    projectiles.push(slot);
  } else if (!slot) {
    // Recycle oldest active projectile if full
    slot = projectiles[0];
    for (let i = 1; i < projectiles.length; i++) {
      if (projectiles[i].ageSec > slot.ageSec) slot = projectiles[i];
    }
  }

  slot.id = opts.id;
  slot.kind = kind;
  slot.active = true;
  slot.x = opts.startX;
  slot.y = opts.startY;
  slot.z = opts.startZ;
  slot.vx = opts.vx;
  slot.vy = opts.vy;
  slot.vz = opts.vz;
  slot.spinX = 0;
  slot.spinY = Math.atan2(opts.vz, opts.vx);
  slot.spinZ = 0;
  slot.ageSec = 0;
  slot.fuseTimer = kind === 'grenade' ? (opts.fuseSec ?? GRENADE_FUSE_SEC) : 0;
  slot.bounces = 0;
  slot.settled = false;
  slot.fromVehicleId = opts.fromVehicleId;
  return slot;
}

export function spawnMolotovFireZone(
  zones: MolotovFireZone[],
  x: number,
  y: number,
  z: number,
  seed: number,
  radiusM = MOLOTOV_FIRE_RADIUS_M,
  durationSec = MOLOTOV_FIRE_DURATION_SEC
): MolotovFireZone {
  let slot = zones.find((zSlot) => !zSlot.active);
  if (!slot && zones.length < MOLOTOV_MAX_ACTIVE_ZONES) {
    slot = {
      id: `mol-zone-${zones.length}`,
      active: false,
      x: 0,
      y: 0,
      z: 0,
      radiusM,
      ageSec: 0,
      maxLifeSec: durationSec,
      seed: 0,
      flames: [],
      damageTickAcc: 0,
    };
    zones.push(slot);
  } else if (!slot) {
    slot = zones[0];
    for (let i = 1; i < zones.length; i++) {
      if (zones[i].ageSec > slot.ageSec) slot = zones[i];
    }
  }

  slot.active = true;
  slot.x = x;
  slot.y = y;
  slot.z = z;
  slot.radiusM = radiusM;
  slot.ageSec = 0;
  slot.maxLifeSec = durationSec;
  slot.seed = seed;
  slot.flames = buildFlameOffsetsForZone(radiusM, seed);
  slot.damageTickAcc = 0;
  return slot;
}

function applyMolotovSplashAndIgnition(
  x: number,
  y: number,
  z: number,
  directVehicle: Vehicle | null,
  player: PlayerState,
  vehicles: Vehicle[],
  peds: Pedestrian[],
  zones: MolotovFireZone[],
  seed: number,
  callbacks?: MolotovStepCallbacks
): MolotovImpactEvent {
  const water = getWaterStateAtXZ(x, z);
  const inWater = water.inWater && water.depth >= 0.45 && y <= water.waterSurfaceY + 0.25;
  const ignitedVehicles: Vehicle[] = [];
  const directKilledPeds: Pedestrian[] = [];

  if (inWater) {
    const ev: MolotovImpactEvent = {
      x,
      y: water.waterSurfaceY,
      z,
      inWater: true,
      zone: null,
      ignitedVehicles,
      directKilledPeds,
    };
    callbacks?.onShatter?.(ev);
    return ev;
  }

  // Clamp ground height for fire pool base
  const surfY = surfaceHeightAtXZ(x, z);
  const zoneY = Math.abs(y - surfY) < 1.2 ? surfY : surfY;
  const zone = spawnMolotovFireZone(zones, x, zoneY, z, seed);

  // Instant splash damage on impact radius
  const splashRadiusSq = 3.6 * 3.6;
  for (let i = 0; i < peds.length; i++) {
    const ped = peds[i];
    if (ped.state === 'ko') continue;
    const px = lngToX(ped.lng);
    const pz = latToZ(ped.lat);
    const dSq = (px - x) * (px - x) + (pz - z) * (pz - z);
    if (dSq > splashRadiusSq) continue;

    const falloff = 1 - Math.sqrt(dSq) / 4.2;
    ped.hp = Math.max(0, (ped.hp ?? 100) - Math.round(45 * falloff));
    ped.hitFlash = 1;
    ped.panicTimer = Math.max(ped.panicTimer ?? 0, 7.5);
    ped.state = 'flee';
    if (ped.hp <= 0) {
      ped.state = 'ko';
      ped.koTimer = 60;
      const d = Math.max(0.2, Math.sqrt(dSq));
      const ux = (px - x) / d;
      const uz = (pz - z) / d;
      triggerRagdoll(
        ped,
        {
          vx: ux * 3.5,
          vy: 2.2,
          vz: uz * 3.5,
          spinRate: 2.5,
          impactZone: 'chest',
          impactDirX: ux,
          impactDirY: 0.35,
          impactDirZ: uz,
          impactStrength: 5.2,
          holdDurationSec: 60,
          alive: false,
        },
        surfaceHeightAtXZ
      );
      directKilledPeds.push(ped);
      callbacks?.onPedBurnKill?.(ped);
    } else {
      setPedReactionDialogue(
        ped,
        ped.role === 'police' ? '¡CÓCTEL MOLOTOV! ¡CÚBRANSE!' : '¡FUEGO! ¡AUXILIO!',
        ped.role === 'police' ? 'police' : 'danger',
        3.5
      );
    }
  }

  for (let i = 0; i < vehicles.length; i++) {
    const v = vehicles[i];
    if (v.exploded || v.waterDamaged) continue;
    const vx = lngToX(v.lng);
    const vz = latToZ(v.lat);
    const dist = Math.hypot(vx - x, vz - z);
    const isDirect = directVehicle && directVehicle.id === v.id;
    if (!isDirect && dist > MOLOTOV_FIRE_RADIUS_M + v.widthM * 0.5) continue;

    const dmg = isDirect ? Math.max(140, Math.round(v.maxHp * 0.58)) : 85;
    v.hp = Math.max(0, v.hp - dmg);
    v.hitFlash = 1;
    if (v.hp <= 0 && !v.onFire) {
      if (igniteVehicle(v)) {
        ignitedVehicles.push(v);
        callbacks?.onIgniteVehicle?.(v);
      }
    }
  }

  const impactLL = metersXZToLatLng(x, z);
  triggerCrimeAlert(player, impactLL.lat, impactLL.lng, 36);

  const ev: MolotovImpactEvent = {
    x,
    y: zoneY,
    z,
    inWater: false,
    zone,
    ignitedVehicles,
    directKilledPeds,
  };
  callbacks?.onShatter?.(ev);
  return ev;
}

function detonateGrenadeExplosion(
  x: number,
  y: number,
  z: number,
  player: PlayerState,
  vehicles: Vehicle[],
  peds: Pedestrian[],
  godMode: boolean,
  callbacks?: MolotovStepCallbacks
): GrenadeExplosionEvent {
  const water = getWaterStateAtXZ(x, z);
  const inWater = water.inWater && water.depth >= 0.45 && y <= water.waterSurfaceY + 0.15;
  const killedPeds: Pedestrian[] = [];
  const ignitedVehicles: Vehicle[] = [];
  let playerBlastHit = false;
  let playerBlastDamage = 0;

  if (inWater) {
    const ev: GrenadeExplosionEvent = {
      x,
      y: water.waterSurfaceY,
      z,
      inWater: true,
      killedPeds,
      ignitedVehicles,
      playerBlastHit: false,
      playerBlastDamage: 0,
    };
    callbacks?.onGrenadeExplode?.(ev);
    return ev;
  }

  const surfY = surfaceHeightAtXZ(x, z);
  const blastY = Math.max(surfY + 0.15, y);

  // Blast pedestrians radially: NPCs suffer instant death inside lethal core
  for (let i = 0; i < peds.length; i++) {
    const ped = peds[i];
    const px = lngToX(ped.lng);
    const pz = latToZ(ped.lat);
    const dx = px - x;
    const dz = pz - z;
    const dist = Math.hypot(dx, dz);
    if (dist > GRENADE_EXPLOSION_MAX_RADIUS_M) continue;

    const pedMaxHp = ped.maxHp ?? (ped.role === 'police' ? 130 : 100);
    const blast = computeExplosionBlastForDistance(dist, pedMaxHp, {
      isPlayer: false,
      lethalRadiusM: GRENADE_EXPLOSION_LETHAL_RADIUS_M,
      maxRadiusM: GRENADE_EXPLOSION_MAX_RADIUS_M,
    });
    if (!blast.hit) continue;

    const curHp = ped.hp ?? pedMaxHp;
    const nextHp = Math.max(0, curHp - blast.damage);
    ped.hp = nextHp;
    ped.hitFlash = 1;
    ped.state = 'ko';
    ped.koTimer = nextHp <= 0 ? 60 : Math.max(ped.koTimer, blast.holdSec + 1.8);
    ped.panicTimer = 0;
    ped.combatAggroTimer = 0;
    ped.combatReactionTimer = 0;
    ped.combatMoveSpeed = 0;
    ped.equippedWeapon = 'unarmed';
    ped.dialogueText = null;

    const invD = dist > 0.05 ? 1 / dist : 1;
    const ux = dist > 0.05 ? dx * invD : 1;
    const uz = dist > 0.05 ? dz * invD : 0;

    triggerRagdoll(
      ped,
      {
        vx: ux * blast.knockSpeed,
        vy: blast.knockUp,
        vz: uz * blast.knockSpeed,
        spinRate: (ux >= 0 ? 1 : -1) * 3.8,
        impactZone: 'chest',
        impactDirX: ux,
        impactDirY: 0.35,
        impactDirZ: uz,
        impactStrength: blast.impactStrength,
        startVertY: (ped.verticalY ?? 0) + 0.08,
        holdDurationSec: nextHp <= 0 ? 999 : blast.holdSec,
        alive: nextHp > 0,
      },
      surfaceHeightAtXZ
    );

    if (nextHp <= 0) {
      killedPeds.push(ped);
      callbacks?.onPedBurnKill?.(ped);
    }
  }

  if (killedPeds.length > 0) {
    triggerWitnessKillPanic(x, z, player, peds, killedPeds[0].id);
  }

  // Blast vehicles within radius using shared rigid-body blast, upward launch, and directional flip physics
  applyExplosionBlastToVehicles({
    x,
    y: blastY,
    z,
    vehicles,
    player,
    peds,
    maxRadiusM: GRENADE_EXPLOSION_MAX_RADIUS_M,
    lethalRadiusM: GRENADE_EXPLOSION_LETHAL_RADIUS_M,
    maxDamage: GRENADE_VEHICLE_MAX_DAMAGE,
    ignitedVehicles,
    onIgniteVehicle: callbacks?.onIgniteVehicle,
  });

  // Blast player: point-blank core is fatal, mid-range deals heavy damage (kills if low HP, survivable at full 200 HP)
  if (!godMode && player.hp > 0) {
    const px = lngToX(player.lng);
    const pz = latToZ(player.lat);
    const dx = px - x;
    const dz = pz - z;
    const dist = Math.hypot(dx, dz);
    const blast = computeExplosionBlastForDistance(dist, player.maxHp, {
      isPlayer: true,
      maxPlayerDamage: GRENADE_PLAYER_MAX_DAMAGE,
      lethalRadiusM: GRENADE_EXPLOSION_LETHAL_RADIUS_M,
      playerLethalRadiusM: GRENADE_PLAYER_LETHAL_RADIUS_M,
      maxRadiusM: GRENADE_EXPLOSION_MAX_RADIUS_M,
    });

    if (blast.hit) {
      playerBlastHit = true;
      playerBlastDamage = blast.damage;
      player.hp = Math.max(0, player.hp - blast.damage);
      player.hitFlash = 1;

      const invD = dist > 0.05 ? 1 / dist : 1;
      const ux = dist > 0.05 ? dx * invD : 1;
      const uz = dist > 0.05 ? dz * invD : 0;

      if (player.vehicleId) {
        const playerVeh = vehicles.find((vh) => vh.id === player.vehicleId);
        if (playerVeh && (player.hp <= 0 || (playerVeh.kind === 'moto' && (blast.damage >= 55 || playerVeh.fallen)))) {
          player.vehicleId = null;
          playerVeh.occupiedBy = 'none';
          triggerDriverlessCoasting(playerVeh, -1);
          player.heading = Math.atan2(uz, ux);
          player.speed = blast.knockSpeed;
          player.knockTimer = player.hp <= 0 ? 60 : blast.holdSec + 0.55;
          triggerRagdoll(
            player,
            {
              vx: ux * blast.knockSpeed,
              vy: blast.knockUp,
              vz: uz * blast.knockSpeed,
              spinRate: (ux >= 0 ? 1 : -1) * 3.4,
              impactZone: 'chest',
              impactDirX: ux,
              impactDirY: 0.35,
              impactDirZ: uz,
              impactStrength: blast.impactStrength,
              startVertY: (playerVeh.verticalY ?? 0) + 0.28,
              holdDurationSec: player.hp <= 0 ? 60 : blast.holdSec,
              alive: player.hp > 0,
              fromMotoSeat: playerVeh.kind === 'moto',
            },
            surfaceHeightAtXZ
          );
        }
      } else {
        player.heading = Math.atan2(uz, ux);
        player.speed = blast.knockSpeed;
        player.knockTimer = player.hp <= 0 ? 60 : blast.holdSec + 0.55;
        player.swimming = false;
        player.verticalY = Math.max(player.verticalY ?? 0, 0.12);

        triggerRagdoll(
          player,
          {
            vx: ux * blast.knockSpeed,
            vy: blast.knockUp,
            vz: uz * blast.knockSpeed,
            spinRate: (ux >= 0 ? 1 : -1) * 3.2,
            impactZone: 'chest',
            impactDirX: ux,
            impactDirY: 0.35,
            impactDirZ: uz,
            impactStrength: blast.impactStrength,
            startVertY: player.verticalY,
            holdDurationSec: player.hp <= 0 ? 60 : blast.holdSec,
            alive: player.hp > 0,
          },
          surfaceHeightAtXZ
        );
      }
    }
  }

  const impactLL = metersXZToLatLng(x, z);
  triggerCrimeAlert(player, impactLL.lat, impactLL.lng, 2, 2);

  const ev: GrenadeExplosionEvent = {
    x,
    y: blastY,
    z,
    inWater: false,
    killedPeds,
    ignitedVehicles,
    playerBlastHit,
    playerBlastDamage,
  };
  callbacks?.onGrenadeExplode?.(ev);
  return ev;
}

/**
 * Advances active Molotov bottles, bouncing grenades, and ground fire zones.
 */
export function stepMolotovSystem(
  projectiles: MolotovProjectile[],
  zones: MolotovFireZone[],
  player: PlayerState,
  vehicles: Vehicle[],
  peds: Pedestrian[],
  dt: number,
  options?: {
    godMode?: boolean;
    callbacks?: MolotovStepCallbacks;
  }
): void {
  if (dt <= 0) return;
  const callbacks = options?.callbacks;
  const godMode = Boolean(options?.godMode);

  // 1) Advance flying Molotov bottles & bouncing grenades
  for (let i = 0; i < projectiles.length; i++) {
    const p = projectiles[i];
    if (!p.active) continue;

    const subSteps = 2;
    const subDt = dt / subSteps;
    for (let s = 0; s < subSteps && p.active; s++) {
      p.ageSec += subDt;

      if (p.kind === 'grenade') {
        p.fuseTimer -= subDt;
        const prevX = p.x;
        const prevY = p.y;
        const prevZ = p.z;

        if (!p.settled) {
          p.x += p.vx * subDt;
          p.z += p.vz * subDt;
          p.y += p.vy * subDt - 0.5 * MOLOTOV_GRAVITY * subDt * subDt;
          p.vy -= MOLOTOV_GRAVITY * subDt;
          const horizSpd = Math.hypot(p.vx, p.vz);
          p.spinX += (4.5 + horizSpd * 0.7) * subDt;
          p.spinZ += (2.5 + horizSpd * 0.35) * subDt;

          // Wall/building bounce
          let hitCol: StaticCollider | null = null;
          const nearbyCols = queryStaticCollidersNear(p.x, p.z, 12);
          for (let c = 0; c < nearbyCols.length; c++) {
            if (isPointInsideCollider3D(p.x, p.y, p.z, nearbyCols[c])) {
              hitCol = nearbyCols[c];
              break;
            }
          }
          if (hitCol) {
            p.x = prevX;
            p.z = prevZ;
            const nx = prevX - hitCol.x;
            const nz = prevZ - hitCol.z;
            if (Math.abs(nx) >= Math.abs(nz)) {
              p.vx = -p.vx * 0.26;
              p.vz *= 0.62;
            } else {
              p.vz = -p.vz * 0.26;
              p.vx *= 0.62;
            }
            p.bounces++;
            const impactSpd = Math.hypot(p.vx, p.vy, p.vz);
            if (impactSpd > 1.2) {
              callbacks?.onGrenadeBounce?.(p.x, p.y, p.z, impactSpd);
            }
          }

          // Vehicle bounce
          const hitVeh =
            p.ageSec > 0.06
              ? findVehicleHitAtPoint(p.x, p.y, p.z, vehicles, p.fromVehicleId)
              : null;
          if (hitVeh) {
            p.x = prevX;
            p.y = prevY;
            p.z = prevZ;
            p.vx = -p.vx * 0.28;
            p.vz = -p.vz * 0.28;
            p.vy = Math.min(2.2, Math.max(0.9, Math.abs(p.vy) * 0.24));
            p.bounces++;
            const impactSpd = Math.hypot(p.vx, p.vy, p.vz);
            if (impactSpd > 1.2) {
              callbacks?.onGrenadeBounce?.(p.x, p.y, p.z, impactSpd);
            }
          }

          // Water / ground contact
          const water = getWaterStateAtXZ(p.x, p.z);
          const surfY = surfaceHeightAtXZ(p.x, p.z);
          const inDeepWater = water.inWater && water.depth >= 0.45 && p.y <= water.waterSurfaceY + 0.06;

          if (inDeepWater) {
            const drag = Math.exp(-5.0 * subDt);
            p.vx *= drag;
            p.vz *= drag;
            p.vy = Math.max(-1.6, p.vy * 0.72);
            if (p.y < surfY + 0.07) {
              p.y = surfY + 0.07;
              p.vy = 0;
            }
          } else if (p.y <= surfY + 0.07) {
            p.y = surfY + 0.07;
            if (Math.abs(p.vy) > 2.2) {
              const impactSpd = Math.abs(p.vy);
              p.vy = Math.min(2.4, impactSpd * GRENADE_BOUNCE_RESTITUTION);
              p.vx *= GRENADE_GROUND_FRICTION;
              p.vz *= GRENADE_GROUND_FRICTION;
              p.bounces++;
              callbacks?.onGrenadeBounce?.(p.x, p.y, p.z, impactSpd);
            } else {
              p.vy = 0;
              const rollDrag = Math.exp(-8.5 * subDt);
              p.vx *= rollDrag;
              p.vz *= rollDrag;
              if (Math.hypot(p.vx, p.vz) < 0.35) {
                p.vx = 0;
                p.vz = 0;
                p.settled = true;
              }
            }
          }
        }

        if (p.fuseTimer <= 0 || p.ageSec > 8.0) {
          p.active = false;
          detonateGrenadeExplosion(p.x, p.y, p.z, player, vehicles, peds, godMode, callbacks);
        }
        continue;
      }

      p.x += p.vx * subDt;
      p.z += p.vz * subDt;
      p.y += p.vy * subDt - 0.5 * MOLOTOV_GRAVITY * subDt * subDt;
      p.vy -= MOLOTOV_GRAVITY * subDt;
      p.spinX += 11.5 * subDt;
      p.spinZ += 6.2 * subDt;

      // Check static collider wall hit
      let hitWall = false;
      const nearbyCols = queryStaticCollidersNear(p.x, p.z, 12);
      for (let c = 0; c < nearbyCols.length; c++) {
        if (isPointInsideCollider3D(p.x, p.y, p.z, nearbyCols[c])) {
          hitWall = true;
          break;
        }
      }

      const hitVeh =
        !hitWall && p.ageSec > 0.06
          ? findVehicleHitAtPoint(p.x, p.y, p.z, vehicles, p.fromVehicleId)
          : null;
      const water = getWaterStateAtXZ(p.x, p.z);
      const surfY = surfaceHeightAtXZ(p.x, p.z);
      const hitWater = water.inWater && p.y <= water.waterSurfaceY + 0.08;
      const hitGround = p.y <= surfY + 0.08;

      if (hitWall || hitVeh || hitWater || hitGround || p.ageSec > 6.0) {
        p.active = false;
        applyMolotovSplashAndIgnition(
          p.x,
          p.y,
          p.z,
          hitVeh,
          player,
          vehicles,
          peds,
          zones,
          p.ageSec * 7.3 + i * 2.1,
          callbacks
        );
      }
    }
  }

  // 2) Advance active ground fire zones & apply heat/burn damage
  const px = lngToX(player.lng);
  const pz = latToZ(player.lat);
  const pSurfY = surfaceHeightAtXZ(px, pz) + (player.verticalY ?? 0);

  for (let zi = 0; zi < zones.length; zi++) {
    const zZone = zones[zi];
    if (!zZone.active) continue;

    zZone.ageSec += dt;
    if (zZone.ageSec >= zZone.maxLifeSec) {
      zZone.active = false;
      continue;
    }

    // Smooth heat intensity ramp: full heat for first 80%, gradual cool-off in final 20%
    const lifeRatio = zZone.ageSec / Math.max(0.1, zZone.maxLifeSec);
    const heatScale = lifeRatio > 0.8 ? Math.max(0.15, (1 - lifeRatio) / 0.2) : 1.0;

    // Damage & frighten pedestrians inside or approaching fire pool
    const burnR = zZone.radiusM * 0.96;
    const burnRSq = burnR * burnR;
    const panicR = zZone.radiusM + 8.5;
    const panicRSq = panicR * panicR;

    for (let pi = 0; pi < peds.length; pi++) {
      const ped = peds[pi];
      if (ped.state === 'ko') continue;
      const pedX = lngToX(ped.lng);
      const pedZ = latToZ(ped.lat);
      const dSq = (pedX - zZone.x) * (pedX - zZone.x) + (pedZ - zZone.z) * (pedZ - zZone.z);

      if (dSq <= burnRSq) {
        ped.hp = Math.max(0, (ped.hp ?? 100) - MOLOTOV_FIRE_PED_DPS * heatScale * dt);
        ped.hitFlash = Math.max(ped.hitFlash, 0.45);
        ped.panicTimer = Math.max(ped.panicTimer ?? 0, 5.0);
        ped.state = 'flee';
        if (ped.hp <= 0) {
          ped.state = 'ko';
          ped.koTimer = 60;
          triggerRagdoll(
            ped,
            {
              vx: 0,
              vy: 1.1,
              vz: 0,
              spinRate: 1.2,
              impactZone: 'chest',
              impactDirX: 0,
              impactDirY: 1,
              impactDirZ: 0,
              impactStrength: 2.8,
              holdDurationSec: 60,
              alive: false,
            },
            surfaceHeightAtXZ
          );
          callbacks?.onPedBurnKill?.(ped);
        }
      } else if (dSq <= panicRSq && (ped.panicTimer ?? 0) < 1.5) {
        ped.panicTimer = 4.2;
        if (ped.role !== 'police') {
          ped.state = 'flee';
        }
      }
    }

    // Heat & ignite vehicles standing inside or rolling over the flames
    for (let vi = 0; vi < vehicles.length; vi++) {
      const v = vehicles[vi];
      if (v.exploded || v.onFire || v.waterDamaged) continue;
      const vx = lngToX(v.lng);
      const vz = latToZ(v.lat);
      const d = Math.hypot(vx - zZone.x, vz - zZone.z);
      if (d <= zZone.radiusM + v.widthM * 0.48) {
        v.hp = Math.max(0, v.hp - MOLOTOV_FIRE_VEH_DPS * heatScale * dt);
        v.hitFlash = Math.max(v.hitFlash, 0.35);
        if (v.hp <= 0 && igniteVehicle(v)) {
          callbacks?.onIgniteVehicle?.(v);
        }
      }
    }

    // Burn on-foot player standing inside flames (unless godMode or jumping high above)
    if (!godMode && !player.vehicleId && !player.swimming && player.hp > 0) {
      const pdSq = (px - zZone.x) * (px - zZone.x) + (pz - zZone.z) * (pz - zZone.z);
      if (pdSq <= burnRSq * 0.85 && Math.abs(pSurfY - zZone.y) < 1.65) {
        player.hp = Math.max(0, player.hp - MOLOTOV_FIRE_PLAYER_DPS * heatScale * dt);
        player.hitFlash = Math.max(player.hitFlash, 0.45);
      }
    }
  }
}
