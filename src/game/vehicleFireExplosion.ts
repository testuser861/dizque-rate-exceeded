import {
  CALDAS_URBAN_BOUNDS,
  latToZ,
  lngToX,
  metersXZToLatLng,
  surfaceHeightAtXZ,
} from './geo';
import { triggerRagdoll } from './ragdollPhysics';
import type { Pedestrian, PlayerState, Vehicle } from './types';
import {
  triggerDriverlessCoasting,
  triggerMotoCrashEjection,
} from './vehicleImpactPhysics';
import {
  applyVehiclePanelImpact,
  classifyVehicleContactZone,
} from './vehiclePanelDamage';
import { getVehicleHullBounds } from './vehicleSuspension';

/** Seconds a vehicle burns at 0 HP before exploding */
export const VEHICLE_FIRE_DURATION_SEC = 5.0;

/** Distance from explosion center within which NPCs suffer instant direct death */
export const EXPLOSION_LETHAL_RADIUS_M = 2.0;

/** Outer radius beyond which explosion deals no damage or blast push */
export const EXPLOSION_MAX_RADIUS_M = 9.5;

/** Distance from explosion center within which a player outside a vehicle also suffers lethal blast damage */
export const PLAYER_EXPLOSION_LETHAL_RADIUS_M = 1.75;

/** Maximum blast damage a player outside an exploding vehicle can take outside the point-blank core */
export const PLAYER_EXPLOSION_MAX_DAMAGE = 128;

/** Maximum structural damage an explosion deals to nearby vehicles */
export const VEHICLE_EXPLOSION_VEHICLE_MAX_DAMAGE = 175;

export interface ExplosionBlastSample {
  hit: boolean;
  damage: number;
  knockSpeed: number;
  knockUp: number;
  holdSec: number;
  impactStrength: number;
}

export interface VehicleExplosionEvent {
  vehicle: Vehicle;
  x: number;
  y: number;
  z: number;
  playerInsideKilled: boolean;
  playerBlastHit: boolean;
  playerBlastDamage: number;
}

export interface FireExplosionCallbacks {
  onIgnite?: (v: Vehicle) => void;
  onExplosion?: (ev: VehicleExplosionEvent) => void;
  rng?: () => number;
}

export interface ExplosionVehicleBlastOptions {
  x: number;
  y: number;
  z: number;
  vehicles: Vehicle[];
  player: PlayerState;
  peds: Pedestrian[];
  maxRadiusM?: number;
  lethalRadiusM?: number;
  maxDamage?: number;
  excludeVehicleId?: string | null;
  ignitedVehicles?: Vehicle[];
  onIgniteVehicle?: (v: Vehicle) => void;
  onMotoEject?: (moto: Vehicle, isPlayer: boolean, impactDv: number) => void;
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

export interface ExplosionBlastOptions {
  isPlayer?: boolean;
  maxPlayerDamage?: number;
  lethalRadiusM?: number;
  playerLethalRadiusM?: number;
  maxRadiusM?: number;
}

/**
 * Computes distance-scaled damage and ragdoll launch impulse for an explosion.
 * NPCs suffer instant lethal damage within `lethalRadiusM`; players suffer instant lethal
 * damage within the tighter `playerLethalRadiusM` point-blank core and heavy distance-scaled
 * blast damage outside it (fatal when HP is already low, survivable at full 200 HP).
 */
export function computeExplosionBlastForDistance(
  distM: number,
  maxHp = 100,
  options?: ExplosionBlastOptions
): ExplosionBlastSample {
  const lethalRadiusM = options?.lethalRadiusM ?? EXPLOSION_LETHAL_RADIUS_M;
  const playerLethalRadiusM = options?.playerLethalRadiusM ?? PLAYER_EXPLOSION_LETHAL_RADIUS_M;
  const maxRadiusM = options?.maxRadiusM ?? EXPLOSION_MAX_RADIUS_M;

  if (!Number.isFinite(distM) || distM > maxRadiusM) {
    return {
      hit: false,
      damage: 0,
      knockSpeed: 0,
      knockUp: 0,
      holdSec: 0,
      impactStrength: 0,
    };
  }

  const clampedMaxHp = Math.max(1, Math.round(maxHp));

  if (options?.isPlayer) {
    if (distM <= playerLethalRadiusM) {
      return {
        hit: true,
        damage: clampedMaxHp,
        knockSpeed: 9.8,
        knockUp: 3.7,
        holdSec: 1.05,
        impactStrength: 8.2,
      };
    }

    const peakDamage = Math.min(
      clampedMaxHp,
      Math.max(1, Math.round(options.maxPlayerDamage ?? PLAYER_EXPLOSION_MAX_DAMAGE))
    );
    const u = clamp(
      (distM - playerLethalRadiusM) / Math.max(0.1, maxRadiusM - playerLethalRadiusM),
      0,
      1
    );
    const dmgFalloff = Math.pow(1 - u, 2.05);
    const pushFalloff = Math.pow(1 - u, 1.5);

    return {
      hit: true,
      damage: Math.max(1, Math.round(1 + (peakDamage - 1) * dmgFalloff)),
      knockSpeed: 1.2 + 8.0 * pushFalloff,
      knockUp: 0.4 + 3.0 * pushFalloff,
      holdSec: 0.3 + 0.7 * pushFalloff,
      impactStrength: 1.8 + 5.6 * pushFalloff,
    };
  }

  if (distM <= lethalRadiusM) {
    return {
      hit: true,
      damage: clampedMaxHp,
      knockSpeed: 9.5,
      knockUp: 3.6,
      holdSec: 1.05,
      impactStrength: 7.8,
    };
  }

  const u = clamp((distM - lethalRadiusM) / Math.max(0.1, maxRadiusM - lethalRadiusM), 0, 1);
  const dmgFalloff = Math.pow(1 - u, 2.35);
  const pushFalloff = Math.pow(1 - u, 1.55);

  const damage = Math.max(1, Math.round(1 + (clampedMaxHp - 1) * dmgFalloff));
  const knockSpeed = 1.2 + 8.0 * pushFalloff;
  const knockUp = 0.4 + 3.0 * pushFalloff;
  const holdSec = 0.3 + 0.7 * pushFalloff;
  const impactStrength = 1.8 + 5.6 * pushFalloff;

  return {
    hit: true,
    damage,
    knockSpeed,
    knockUp,
    holdSec,
    impactStrength,
  };
}

/**
 * Transitions a wrecked (0 HP) vehicle into the 5-second burning state prior to detonation.
 */
export function igniteVehicle(v: Vehicle): boolean {
  if (v.exploded || v.onFire || v.waterDamaged) return false;
  v.hp = 0;
  v.onFire = true;
  v.fireTimer = VEHICLE_FIRE_DURATION_SEC;
  v.sirenOn = false;
  v.hitFlash = Math.max(v.hitFlash, 0.9);
  v.frontDamage = Math.max(v.frontDamage, 0.72);
  if (v.occupiedBy === 'npc') {
    v.aiWaitTimer = 0;
  }
  return true;
}

/**
 * Unified explosion blast solver applied identically to vehicles for BOTH grenades and vehicle explosions:
 * - Samples shortest distance from explosion `(x, z)` to each vehicle's oriented hull footprint
 * - Blasts under-chassis targets upward and induces position-accurate 3D pitch/roll flip torques
 *   (e.g., bomb under front -> nose blasts up; under rear -> tail blasts up; under left/right -> rolls dynamically)
 * - Transfers horizontal knockback, yaw spin, traction loss, AI stun, panel denting, broken glass,
 *   motorcycle knockover + rider ejection, and fire ignition at 0 HP.
 */
export function applyExplosionBlastToVehicles(opts: ExplosionVehicleBlastOptions): Vehicle[] {
  const {
    x,
    y,
    z,
    vehicles,
    player,
    peds,
    maxRadiusM = EXPLOSION_MAX_RADIUS_M,
    lethalRadiusM = EXPLOSION_LETHAL_RADIUS_M,
    maxDamage = VEHICLE_EXPLOSION_VEHICLE_MAX_DAMAGE,
    excludeVehicleId = null,
    ignitedVehicles = [],
    onIgniteVehicle,
    onMotoEject,
  } = opts;

  for (let i = 0; i < vehicles.length; i++) {
    const v = vehicles[i];
    if (v.id === excludeVehicleId || v.exploded || v.waterDamaged) continue;

    const vx = lngToX(v.lng);
    const vz = latToZ(v.lat);
    const vFwdX = Math.cos(v.heading);
    const vFwdZ = Math.sin(v.heading);
    const vRightX = -vFwdZ;
    const vRightZ = vFwdX;

    const halfL = Math.max(0.55, v.lengthM * 0.5);
    const halfW = Math.max(0.32, v.widthM * 0.5);

    // Explosion position relative to vehicle center in vehicle-local XZ coords (+fwd = nose, +right = right door)
    const bx = x - vx;
    const bz = z - vz;
    const relFwd = bx * vFwdX + bz * vFwdZ;
    const relRight = bx * vRightX + bz * vRightZ;

    const clampedF = clamp(relFwd, -halfL, halfL);
    const clampedR = clamp(relRight, -halfW, halfW);
    const surfDist = Math.hypot(relFwd - clampedF, relRight - clampedR);
    if (surfDist > maxRadiusM) continue;

    const blast = computeExplosionBlastForDistance(surfDist, maxDamage, {
      isPlayer: false,
      lethalRadiusM,
      maxRadiusM,
    });
    if (!blast.hit) continue;

    const blastRatio = clamp(1 - surfDist / maxRadiusM, 0, 1);
    const edgeMargin = Math.max(Math.abs(relFwd) - halfL, Math.abs(relRight) - halfW);
    const underFactor = clamp(1 - Math.max(0, edgeMargin) / 1.4, 0, 1);
    const hull = getVehicleHullBounds(v.kind);
    const surfY = surfaceHeightAtXZ(vx, vz);
    const aboveRoof = y > surfY + (v.verticalY ?? 0) + hull.hullH + 0.45;

    const massScale = clamp(1500 / Math.max(220, v.mass || 1400), 0.45, 1.55);
    const vertMassScale = clamp(1450 / Math.max(220, v.mass || 1400), 0.55, 1.32);
    const torqueMassScale = clamp(1450 / Math.max(220, v.mass || 1400), 0.58, 1.35);
    const motoScale = v.kind === 'moto' ? 1.3 : 1.0;

    // Outward push vector from explosion center -> vehicle center
    const dx = vx - x;
    const dz = vz - z;
    const centerDist = Math.hypot(dx, dz);
    const invD = centerDist > 0.05 ? 1 / centerDist : 1;
    const ux = centerDist > 0.05 ? dx * invD : 1;
    const uz = centerDist > 0.05 ? dz * invD : 0;

    const underCenterAtten = 1 - 0.35 * underFactor * (1 - Math.min(1, centerDist / 1.4));
    const pushMag =
      (2.8 + 13.5 * Math.pow(blastRatio, 1.08)) * massScale * motoScale * underCenterAtten;
    const pushFwd = ux * vFwdX + uz * vFwdZ;
    const pushRight = ux * vRightX + uz * vRightZ;

    v.speed = (Number.isFinite(v.speed) ? v.speed : 0) + pushFwd * pushMag;
    v.lateralSpeed = (Number.isFinite(v.lateralSpeed) ? v.lateralSpeed : 0) + pushRight * pushMag;

    // Vertical upward launch & suspension compression jolt
    if (!aboveRoof) {
      const liftVel =
        (0.4 + 4.8 * Math.pow(blastRatio, 1.35) + 5.4 * underFactor * blastRatio) *
        vertMassScale *
        (v.kind === 'moto' ? 1.15 : 1.0);
      v.verticalVel = clamp(
        Math.max(Number.isFinite(v.verticalVel ?? 0) ? (v.verticalVel ?? 0) : 0, liftVel),
        -12,
        13.5
      );
      const hopClearY = Math.max(0.05, 0.16 * underFactor * blastRatio + 0.06 * blastRatio);
      v.verticalY = Math.max(v.verticalY ?? 0, hopClearY);
      if (v.bodyY !== undefined && Number.isFinite(v.bodyY)) {
        v.bodyY += hopClearY;
      }
      v.groundedWheelCount = 0;
    }
    v.suspVel = clamp((v.suspVel ?? 0) - (1.8 + 2.6 * blastRatio), -6, 6);

    // Position-dependent flip/roll/pitch torque according to where the explosive sits relative to chassis
    let uFwd = clamp(relFwd / Math.max(0.45, halfL), -1.35, 1.35);
    let uRight = clamp(relRight / Math.max(0.35, halfW), -1.35, 1.35);
    if (underFactor > 0.45 && Math.hypot(uFwd, uRight) < 0.2) {
      // Near dead-center underneath: launch high and pick up a crisp natural mid-air tumble
      uRight += v.heading >= 0 ? 0.28 : -0.28;
      uFwd += 0.18;
    }

    const leverX = vFwdX * clampedF + vRightX * clampedR;
    const leverZ = vFwdZ * clampedF + vRightZ * clampedR;
    const yawCross = leverX * uz - leverZ * ux;

    const curYawVel = Number.isFinite(v.yawVel ?? 0) ? (v.yawVel ?? 0) : 0;
    const curPitchVel = Number.isFinite(v.pitchVel ?? 0) ? (v.pitchVel ?? 0) : 0;
    const curRollVel = Number.isFinite(v.rollVel ?? 0) ? (v.rollVel ?? 0) : 0;

    // +pitchVel lifts nose UP (when blast is at +relFwd); +rollVel lifts left (-Z) UP (when blast is at -relRight)
    const pitchKick =
      uFwd * (2.6 + 4.4 * Math.pow(blastRatio, 1.15) + 3.2 * underFactor * blastRatio) * torqueMassScale * (aboveRoof ? -0.45 : 1.0);
    const rollKick =
      -uRight * (3.0 + 4.8 * Math.pow(blastRatio, 1.15) + 3.6 * underFactor * blastRatio) * torqueMassScale * (aboveRoof ? -0.45 : 1.0);

    v.yawVel = clamp(curYawVel + yawCross * pushMag * 0.24, -7.5, 7.5);
    v.pitchVel = clamp(curPitchVel + pitchKick, -11.5, 11.5);
    v.rollVel = clamp(curRollVel + rollKick, -12.5, 12.5);

    v.tractionLossTimer = Math.max(v.tractionLossTimer ?? 0, 0.55 + 1.25 * blastRatio);
    v.impactShudder = Math.max(v.impactShudder ?? 0, Math.min(1, 0.45 + 0.55 * blastRatio));

    if (v.occupiedBy === 'npc') {
      v.impactStunTimer = Math.max(v.impactStunTimer ?? 0, 0.75 + 1.55 * blastRatio);
    } else if (v.occupiedBy === 'none') {
      v.coastingDriverless = true;
    }

    const { zone, sideSign } = classifyVehicleContactZone(
      leverX,
      leverZ,
      -ux,
      -uz,
      v.heading,
      v.lengthM,
      v.widthM
    );
    applyVehiclePanelImpact(v, zone, sideSign, 10 + 18 * blastRatio, 0.25 + 0.75 * blastRatio);

    if (v.kind !== 'moto' && blastRatio >= 0.45) {
      const bw = v.brokenWindows ?? { front: false, rear: false, left: false, right: false };
      if (zone === 'front') bw.front = true;
      else if (zone === 'rear') bw.rear = true;
      else if (sideSign < 0) bw.left = true;
      else bw.right = true;
      if (blastRatio >= 0.75) {
        bw.front = true;
        bw.left = true;
        bw.right = true;
      }
      v.brokenWindows = bw;
    }

    // Motorcycle blast topple + dynamic mid-air spin (+ NPC ejection; player dismount handled by player blast)
    if (v.kind === 'moto' && blastRatio >= 0.25) {
      const fallSide: -1 | 1 = uRight <= 0 ? 1 : -1;
      if (!v.fallen) {
        if (v.occupiedBy === 'npc') {
          triggerMotoCrashEjection(
            v,
            ux,
            uz,
            Math.max(9.5, 14.5 * blastRatio),
            player,
            peds,
            {
              onMotoEject,
              forceDynamicCrash: true,
              launchTogetherWithMoto: underFactor > 0.25 || blastRatio >= 0.65,
              motoLaunchVy: Math.max(3.5, v.verticalVel ?? 0),
            }
          );
        } else {
          v.fallen = true;
          v.fallSide = fallSide;
          v.fallAngle = fallSide * 0.28;
          v.fallAngularVel = fallSide * (5.2 + 4.2 * blastRatio);
          v.motoUnbalanced = false;
        }
      } else {
        v.fallAngularVel = (v.fallAngularVel ?? 0) + fallSide * (4.0 + 3.5 * blastRatio);
      }
    }

    v.hp = Math.max(0, v.hp - blast.damage);
    v.hitFlash = 1;

    if (v.hp <= 0 && !v.onFire && igniteVehicle(v)) {
      ignitedVehicles.push(v);
      onIgniteVehicle?.(v);
    }
  }

  return ignitedVehicles;
}

/**
 * Detonates a vehicle immediately, killing anyone still inside and blasting/damaging
 * nearby players, pedestrians, and neighboring vehicles using unified rigid-body & ragdoll physics.
 */
export function detonateVehicleExplosion(
  v: Vehicle,
  vehicles: Vehicle[],
  player: PlayerState,
  peds: Pedestrian[],
  callbacks?: FireExplosionCallbacks
): VehicleExplosionEvent | null {
  if (v.exploded) return null;

  const rng = callbacks?.rng ?? Math.random;
  v.exploded = true;
  v.onFire = false;
  v.fireTimer = 0;
  v.hp = 0;
  v.sirenOn = false;
  v.frontDamage = 1;
  v.rearDamage = 1;
  v.sideDamage = 1;
  if (v.kind !== 'moto') {
    v.leftSideDamage = 1;
    v.rightSideDamage = 1;
    v.hoodDamaged = true;
    v.trunkDamaged = true;
    v.leftDoorDamaged = true;
    v.rightDoorDamaged = true;
    v.hoodAngle = Math.max(v.hoodAngle ?? 0, 0.48);
    v.hoodVel = 5.4;
    v.trunkAngle = Math.max(v.trunkAngle ?? 0, 0.42);
    v.trunkVel = 4.6;
  }
  v.brokenWindows = { front: true, rear: true, left: true, right: true };
  v.hitFlash = 1;

  // Hull shock-wave blast kick on the exploding vehicle itself (launches upward & rolls/pitches dynamically)
  const selfMassScale = clamp(1450 / Math.max(220, v.mass || 1400), 0.55, 1.35);
  v.verticalVel = clamp(Math.max(v.verticalVel ?? 0, 5.8 * selfMassScale), -12, 12);
  v.verticalY = Math.max(v.verticalY ?? 0, 0.14);
  if (v.bodyY !== undefined && Number.isFinite(v.bodyY)) {
    v.bodyY += 0.14;
  }
  v.groundedWheelCount = 0;
  v.pitchVel = clamp((v.pitchVel ?? 0) + (rng() > 0.5 ? 4.4 : -4.4) * selfMassScale, -10.5, 10.5);
  v.rollVel = clamp((v.rollVel ?? 0) + (rng() > 0.5 ? 5.2 : -5.2) * selfMassScale, -11.5, 11.5);
  v.impactShudder = 1.0;

  if (v.occupiedBy === 'npc') {
    v.driverHp = 0;
    v.driverDead = true;
    v.occupiedBy = 'none';
    triggerDriverlessCoasting(v, -1);
  }

  const vx = lngToX(v.lng);
  const vz = latToZ(v.lat);
  const vy = surfaceHeightAtXZ(vx, vz) + (v.verticalY ?? 0) + 0.55;

  // Blast all neighboring vehicles identically to a grenade explosion (before player check so moto/car states are updated)
  applyExplosionBlastToVehicles({
    x: vx,
    y: vy,
    z: vz,
    vehicles,
    player,
    peds,
    maxRadiusM: EXPLOSION_MAX_RADIUS_M,
    lethalRadiusM: EXPLOSION_LETHAL_RADIUS_M,
    maxDamage: VEHICLE_EXPLOSION_VEHICLE_MAX_DAMAGE,
    excludeVehicleId: v.id,
    onIgniteVehicle: callbacks?.onIgnite,
  });

  let playerInsideKilled = false;
  let playerBlastHit = false;
  let playerBlastDamage = 0;

  if (player.vehicleId === v.id) {
    playerInsideKilled = true;
    playerBlastHit = true;
    playerBlastDamage = Math.max(1, player.hp);
    player.vehicleId = null;
    player.hp = 0;
    player.hitFlash = 1;
    player.swimming = false;

    const ejectAng = v.heading + Math.PI * 0.42;
    const ux = Math.cos(ejectAng);
    const uz = Math.sin(ejectAng);
    const exitLL = metersXZToLatLng(vx + ux * (v.widthM * 0.5 + 0.65), vz + uz * (v.widthM * 0.5 + 0.65));
    player.lat = clamp(exitLL.lat, CALDAS_URBAN_BOUNDS.south, CALDAS_URBAN_BOUNDS.north);
    player.lng = clamp(exitLL.lng, CALDAS_URBAN_BOUNDS.west, CALDAS_URBAN_BOUNDS.east);
    player.heading = ejectAng;
    player.speed = 6.5;
    player.knockTimer = 6.0;
    player.verticalY = (v.verticalY ?? 0) + 0.45;

    triggerRagdoll(
      player,
      {
        vx: ux * 7.8,
        vy: 5.2,
        vz: uz * 7.8,
        spinRate: 4.5,
        impactZone: 'chest',
        impactDirX: ux,
        impactDirY: 0.4,
        impactDirZ: uz,
        impactStrength: 10.5,
        startVertY: player.verticalY,
        holdDurationSec: 60,
        alive: false,
        rng,
      },
      surfaceHeightAtXZ
    );
  } else if (player.hp > 0) {
    const px = lngToX(player.lng);
    const pz = latToZ(player.lat);
    const dx = px - vx;
    const dz = pz - vz;
    const dist = Math.hypot(dx, dz);
    const blast = computeExplosionBlastForDistance(dist, player.maxHp, { isPlayer: true });

    if (blast.hit) {
      playerBlastHit = true;
      playerBlastDamage = blast.damage;
      player.hp = Math.max(0, player.hp - blast.damage);
      player.hitFlash = 1;

      const invD = dist > 0.05 ? 1 / dist : 0;
      const ux = dist > 0.05 ? dx * invD : -Math.sin(v.heading);
      const uz = dist > 0.05 ? dz * invD : Math.cos(v.heading);

      let playerOtherVeh: Vehicle | null = null;
      if (player.vehicleId !== null) {
        for (let vi = 0; vi < vehicles.length; vi++) {
          if (vehicles[vi].id === player.vehicleId) {
            playerOtherVeh = vehicles[vi];
            break;
          }
        }
      }

      if (playerOtherVeh) {
        if (player.hp <= 0 || (playerOtherVeh.kind === 'moto' && (blast.damage >= 28 || playerOtherVeh.fallen))) {
          player.vehicleId = null;
          playerOtherVeh.occupiedBy = 'none';
          triggerDriverlessCoasting(playerOtherVeh, -1);
          player.heading = Math.atan2(uz, ux);
          player.speed = blast.knockSpeed;
          player.knockTimer = player.hp <= 0 ? 60 : blast.holdSec + 0.65;
          triggerRagdoll(
            player,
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
              startVertY: (playerOtherVeh.verticalY ?? 0) + 0.28,
              holdDurationSec: player.hp <= 0 ? 60 : blast.holdSec,
              alive: player.hp > 0,
              fromMotoSeat: playerOtherVeh.kind === 'moto',
              rng,
            },
            surfaceHeightAtXZ
          );
        }
      } else {
        player.heading = Math.atan2(uz, ux);
        player.speed = blast.knockSpeed;
        player.knockTimer = player.hp <= 0 ? 60 : blast.holdSec + 0.65;
        player.swimming = false;
        player.verticalY = Math.max(player.verticalY ?? 0, 0.12);

        triggerRagdoll(
          player,
          {
            vx: ux * blast.knockSpeed,
            vy: blast.knockUp,
            vz: uz * blast.knockSpeed,
            spinRate: (ux >= 0 ? 1 : -1) * 3.6,
            impactZone: 'chest',
            impactDirX: ux,
            impactDirY: 0.35,
            impactDirZ: uz,
            impactStrength: blast.impactStrength,
            startVertY: player.verticalY,
            holdDurationSec: player.hp <= 0 ? 60 : blast.holdSec,
            alive: player.hp > 0,
            rng,
          },
          surfaceHeightAtXZ
        );
      }
    }
  }

  // Blast nearby pedestrians radially using 12-node Verlet ragdolls
  for (let p = 0; p < peds.length; p++) {
    const ped = peds[p];
    const px = lngToX(ped.lng);
    const pz = latToZ(ped.lat);
    const dx = px - vx;
    const dz = pz - vz;
    const dist = Math.hypot(dx, dz);
    if (dist > EXPLOSION_MAX_RADIUS_M) continue;

    const pedMaxHp = ped.maxHp ?? (ped.role === 'police' ? 130 : 100);
    const blast = computeExplosionBlastForDistance(dist, pedMaxHp, { isPlayer: false });
    if (!blast.hit) continue;

    const curHp = ped.hp ?? pedMaxHp;
    const nextHp = Math.max(0, curHp - blast.damage);
    ped.hp = nextHp;
    ped.hitFlash = 1;
    ped.state = 'ko';
    ped.koTimer = nextHp <= 0 ? 45 : Math.max(ped.koTimer, blast.holdSec + 1.8);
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
        rng,
      },
      surfaceHeightAtXZ
    );
  }

  const ev: VehicleExplosionEvent = {
    vehicle: v,
    x: vx,
    y: vy,
    z: vz,
    playerInsideKilled,
    playerBlastHit,
    playerBlastDamage,
  };
  callbacks?.onExplosion?.(ev);
  return ev;
}

/**
 * Steps fire ignition and 5-second burn countdowns across all world vehicles.
 */
export function stepBurningVehicles(
  vehicles: Vehicle[],
  player: PlayerState,
  peds: Pedestrian[],
  dt: number,
  callbacks?: FireExplosionCallbacks
): VehicleExplosionEvent[] {
  const explosions: VehicleExplosionEvent[] = [];
  if (dt <= 0) return explosions;

  for (let i = 0; i < vehicles.length; i++) {
    const v = vehicles[i];
    if (v.exploded) continue;

    if (v.inWater && v.onFire) {
      v.onFire = false;
      v.fireTimer = 0;
      v.waterDamaged = true;
      continue;
    }

    if (!v.onFire && !v.waterDamaged && v.hp <= 0) {
      if (igniteVehicle(v)) {
        callbacks?.onIgnite?.(v);
      }
      continue;
    }

    if (v.onFire) {
      const nextTimer = Math.max(0, (v.fireTimer ?? VEHICLE_FIRE_DURATION_SEC) - dt);
      v.fireTimer = nextTimer;
      if (nextTimer <= 0) {
        const ev = detonateVehicleExplosion(v, vehicles, player, peds, callbacks);
        if (ev) explosions.push(ev);
      }
    }
  }

  return explosions;
}
