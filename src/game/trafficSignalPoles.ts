import {
  getRoadNodeById,
  groundHeightAtXZ,
  latLngToMetersXZ,
  latToZ,
  lngToX,
  surfaceHeightAtXZ,
  xToLng,
  zToLat,
} from './geo';
import { CALDAS_SIGNALIZED_NODES } from './trafficSignals';
import type { Pedestrian, PlayerState, Vehicle } from './types';
import {
  MOTO_EJECT_DV_THRESHOLD,
  shouldEjectMotoRider,
  triggerMotoCrashEjection,
} from './vehicleImpactPhysics';
import { applyVehiclePanelImpact, classifyVehicleContactZone } from './vehiclePanelDamage';

export const POLE_COLLISION_RADIUS = 0.28;
export const POLE_HEIGHT_M = 5.4;
export const POLE_MASS_KG = 170;
export const CAR_POLE_KNOCK_MIN_SPEED = 5.0; // m/s (~18 km/h)
/** Motorcycles must reach max speed (>= 90% of moto.maxSpeed) to shear down a traffic signal pole */
export const MOTO_POLE_KNOCK_SPEED_RATIO = 0.90;

const POLE_GRAVITY = 22.0;
const POLE_INV_MASS = 1 / POLE_MASS_KG;
const POLE_INV_INERTIA = 1 / 310;
const POLE_RESTITUTION = 0.26;
const POLE_FRICTION_MU = 0.68;

const CM_LOCAL_X = -0.55;
const CM_LOCAL_Y = 3.05;
const CM_LOCAL_Z = 0.0;

// Contact spheres in pole-local space (relative to pole base origin (0, 0, 0))
const POLE_CONTACT_POINTS: ReadonlyArray<{ x: number; y: number; z: number; r: number }> = [
  { x: 0.0, y: 0.16, z: 0.0, r: 0.16 }, // Base flange
  { x: 0.0, y: 2.05, z: 0.0, r: 0.14 }, // Mid shaft
  { x: 0.0, y: 5.25, z: 0.0, r: 0.16 }, // Top elbow
  { x: -1.45, y: 5.25, z: 0.0, r: 0.14 }, // Cantilever arm
  { x: -2.65, y: 4.82, z: 0.0, r: 0.34 }, // Signal light housing head
];

export type TrafficSignalPoleState = 'intact' | 'dynamic' | 'settled';

export interface TrafficSignalPole {
  index: number;
  nodeId: string;
  side: 'ns' | 'ew';
  baseX: number;
  baseY: number;
  baseZ: number;
  rotY: number;
  state: TrafficSignalPoleState;
  /** World position of the pole base origin (matches local (0,0,0) of sigPostIronGeo) */
  x: number;
  y: number;
  z: number;
  /** Center-of-mass world position */
  cmX: number;
  cmY: number;
  cmZ: number;
  /** Center-of-mass linear velocity (m/s) */
  vx: number;
  vy: number;
  vz: number;
  /** Unit quaternion rotating pole-local axes into world axes */
  qx: number;
  qy: number;
  qz: number;
  qw: number;
  /** World-space angular velocity (rad/s) */
  wx: number;
  wy: number;
  wz: number;
  restTimer: number;
  bumpCooldown: number;
}

export interface TrafficPoleCollisionCallbacks {
  onPoleKnocked?: (
    pole: TrafficSignalPole,
    veh: Vehicle,
    impactSpeed: number,
    involvesPlayer: boolean
  ) => void;
  onPoleBump?: (
    pole: TrafficSignalPole,
    veh: Vehicle,
    intoSpeed: number,
    involvesPlayer: boolean
  ) => void;
  onMotoEject?: (moto: Vehicle, isPlayer: boolean, impactDv: number) => void;
}

const _vecOut = { x: 0, y: 0, z: 0 };
const _obbCircleOut = { hit: false, nx: 0, nz: 0, overlap: 0, contactX: 0, contactZ: 0 };

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function rotateLocalVecInPlace(
  qx: number,
  qy: number,
  qz: number,
  qw: number,
  lx: number,
  ly: number,
  lz: number,
  out: { x: number; y: number; z: number }
): void {
  const tx = 2 * (qy * lz - qz * ly);
  const ty = 2 * (qz * lx - qx * lz);
  const tz = 2 * (qx * ly - qy * lx);
  out.x = lx + qw * tx + (qy * tz - qz * ty);
  out.y = ly + qw * ty + (qz * tx - qx * tz);
  out.z = lz + qw * tz + (qx * ty - qy * tx);
}

function syncBaseFromCm(pole: TrafficSignalPole): void {
  rotateLocalVecInPlace(pole.qx, pole.qy, pole.qz, pole.qw, CM_LOCAL_X, CM_LOCAL_Y, CM_LOCAL_Z, _vecOut);
  pole.x = pole.cmX - _vecOut.x;
  pole.y = pole.cmY - _vecOut.y;
  pole.z = pole.cmZ - _vecOut.z;
}

/**
 * Resolves 2D OBB (vehicle) vs upright pole circle `(cx, cz, radius)`.
 * Output normal `(nx, nz)` points FROM pole center TOWARD the vehicle.
 */
function resolveObbVsPoleCircleInPlace(
  vx: number,
  vz: number,
  heading: number,
  halfL: number,
  halfW: number,
  cx: number,
  cz: number,
  radius: number
): boolean {
  const fwdX = Math.cos(heading);
  const fwdZ = Math.sin(heading);
  const rightX = -fwdZ;
  const rightZ = fwdX;

  const dx = cx - vx;
  const dz = cz - vz;
  const lf = dx * fwdX + dz * fwdZ;
  const lr = dx * rightX + dz * rightZ;

  const cf = clamp(lf, -halfL, halfL);
  const cr = clamp(lr, -halfW, halfW);

  const qx = vx + fwdX * cf + rightX * cr;
  const qz = vz + fwdZ * cf + rightZ * cr;
  const px = qx - cx;
  const pz = qz - cz;
  const distSq = px * px + pz * pz;

  if (distSq >= radius * radius) {
    _obbCircleOut.hit = false;
    return false;
  }

  if (distSq > 1e-8) {
    const dist = Math.sqrt(distSq);
    _obbCircleOut.hit = true;
    _obbCircleOut.nx = px / dist;
    _obbCircleOut.nz = pz / dist;
    _obbCircleOut.overlap = radius - dist;
    _obbCircleOut.contactX = cx + _obbCircleOut.nx * radius * 0.5;
    _obbCircleOut.contactZ = cz + _obbCircleOut.nz * radius * 0.5;
    return true;
  }

  // Pole center lies inside the vehicle OBB: push along shallowest local box face
  const df = halfL - Math.abs(lf);
  const dr = halfW - Math.abs(lr);
  if (df < dr) {
    const sign = lf >= 0 ? -1 : 1;
    _obbCircleOut.nx = fwdX * sign;
    _obbCircleOut.nz = fwdZ * sign;
    _obbCircleOut.overlap = df + radius;
  } else {
    const sign = lr >= 0 ? -1 : 1;
    _obbCircleOut.nx = rightX * sign;
    _obbCircleOut.nz = rightZ * sign;
    _obbCircleOut.overlap = dr + radius;
  }
  _obbCircleOut.hit = true;
  _obbCircleOut.contactX = cx;
  _obbCircleOut.contactZ = cz;
  return true;
}

/**
 * Creates all 28 traffic signal poles matching the exact world placements in `worldProps3d.ts`.
 */
export function createInitialTrafficSignalPoles(
  groundFn: (x: number, z: number) => number = groundHeightAtXZ
): TrafficSignalPole[] {
  const poles: TrafficSignalPole[] = [];
  for (const cfg of CALDAS_SIGNALIZED_NODES) {
    const node = getRoadNodeById(cfg.nodeId);
    if (!node) continue;
    const xz = latLngToMetersXZ(node.lat, node.lng);
    const offset = node.isMain ? 6.2 : 5.2;

    const specs: Array<{ side: 'ns' | 'ew'; px: number; pz: number; rotY: number }> = [
      { side: 'ns', px: xz.x + offset, pz: xz.z + offset, rotY: 0 },
      { side: 'ew', px: xz.x - offset, pz: xz.z - offset, rotY: Math.PI / 2 },
    ];

    for (let s = 0; s < specs.length; s++) {
      const sp = specs[s];
      const py = groundFn(sp.px, sp.pz);
      const qy = Math.sin(sp.rotY * 0.5);
      const qw = Math.cos(sp.rotY * 0.5);
      rotateLocalVecInPlace(0, qy, 0, qw, CM_LOCAL_X, CM_LOCAL_Y, CM_LOCAL_Z, _vecOut);
      poles.push({
        index: poles.length,
        nodeId: cfg.nodeId,
        side: sp.side,
        baseX: sp.px,
        baseY: py,
        baseZ: sp.pz,
        rotY: sp.rotY,
        state: 'intact',
        x: sp.px,
        y: py,
        z: sp.pz,
        cmX: sp.px + _vecOut.x,
        cmY: py + _vecOut.y,
        cmZ: sp.pz + _vecOut.z,
        vx: 0,
        vy: 0,
        vz: 0,
        qx: 0,
        qy,
        qz: 0,
        qw,
        wx: 0,
        wy: 0,
        wz: 0,
        restTimer: 0,
        bumpCooldown: 0,
      });
    }
  }
  return poles;
}

export function resetTrafficSignalPole(
  pole: TrafficSignalPole,
  groundFn: (x: number, z: number) => number = groundHeightAtXZ
): void {
  pole.baseY = groundFn(pole.baseX, pole.baseZ);
  pole.state = 'intact';
  pole.x = pole.baseX;
  pole.y = pole.baseY;
  pole.z = pole.baseZ;
  pole.qy = Math.sin(pole.rotY * 0.5);
  pole.qw = Math.cos(pole.rotY * 0.5);
  pole.qx = 0;
  pole.qz = 0;
  rotateLocalVecInPlace(0, pole.qy, 0, pole.qw, CM_LOCAL_X, CM_LOCAL_Y, CM_LOCAL_Z, _vecOut);
  pole.cmX = pole.baseX + _vecOut.x;
  pole.cmY = pole.baseY + _vecOut.y;
  pole.cmZ = pole.baseZ + _vecOut.z;
  pole.vx = 0;
  pole.vy = 0;
  pole.vz = 0;
  pole.wx = 0;
  pole.wy = 0;
  pole.wz = 0;
  pole.restTimer = 0;
  pole.bumpCooldown = 0;
}

function launchPoleFromImpact(
  pole: TrafficSignalPole,
  veh: Vehicle,
  velX: number,
  velZ: number,
  nx: number,
  nz: number,
  contactX: number,
  contactZ: number,
  vehX: number,
  vehZ: number
): void {
  const speed = Math.hypot(velX, velZ);
  // Blend vehicle velocity direction with inward push from bumper toward pole
  let dirX = velX;
  let dirZ = velZ;
  const dirLen = Math.hypot(dirX, dirZ);
  if (dirLen > 0.5) {
    dirX /= dirLen;
    dirZ /= dirLen;
  } else {
    dirX = -nx;
    dirZ = -nz;
  }

  const massBoost = veh.kind === 'moto' ? 0.58 : clamp(0.68 + veh.mass / 5200, 0.72, 0.94);
  const linearSpd = clamp(speed * massBoost, 4.5, 27.0);
  pole.state = 'dynamic';
  pole.bumpCooldown = 0.25;
  pole.restTimer = 0;

  // Lift slightly off concrete anchor so ground solver doesn't catch base lip at t=0
  pole.cmY += 0.14;
  syncBaseFromCm(pole);

  pole.vx = dirX * linearSpd;
  pole.vz = dirZ * linearSpd;
  pole.vy = clamp(2.1 + speed * 0.14, 2.2, 6.2);

  // Axis u = (dirZ, 0, -dirX) rotates local +Y forward along (dirX, 0, dirZ)
  const tipRate = clamp(3.6 + speed * 0.13, 3.8, 7.6);
  const leverX = contactX - vehX;
  const leverZ = contactZ - vehZ;
  const cornerSpin = clamp((leverX * dirZ - leverZ * dirX) * 1.4, -3.4, 3.4);

  pole.wx = dirZ * tipRate;
  pole.wy = cornerSpin;
  pole.wz = -dirX * tipRate;
}

/**
 * Checks whether a motorcycle qualifies as "at max speed" to knock down a traffic signal pole.
 */
export function isMotoAtPoleKnockSpeed(moto: Vehicle, planarSpeed: number, intoSpeed: number): boolean {
  if (moto.kind !== 'moto') return false;
  const threshold = moto.maxSpeed * MOTO_POLE_KNOCK_SPEED_RATIO;
  return planarSpeed >= threshold && intoSpeed >= threshold * 0.65;
}

/**
 * Resolves collisions between all active vehicles and traffic signal poles:
 * - Intact poles:
 *   - 4-wheel cars (`kind !== 'moto'`): knock pole down above `CAR_POLE_KNOCK_MIN_SPEED`.
 *   - Motorcycles (`kind === 'moto'`): ONLY knock pole down at max speed (`>= 90% maxSpeed`),
 *     and launch BOTH the motorcycle AND its rider flying forward/upward together!
 *     Below max speed, the pole stays standing and the motorcycle crashes solidly into it.
 * - Dynamic / settled poles lying in the street: no standing obstruction, gently bumped/spun if driven over.
 */
export function stepVehicleTrafficPoleCollisions(
  vehicles: Vehicle[],
  poles: TrafficSignalPole[],
  player: PlayerState,
  peds: Pedestrian[],
  callbacks?: TrafficPoleCollisionCallbacks
): void {
  const vLen = vehicles.length;
  const pLen = poles.length;
  if (vLen === 0 || pLen === 0) return;

  for (let vi = 0; vi < vLen; vi++) {
    const v = vehicles[vi];
    const vx = lngToX(v.lng);
    const vz = latToZ(v.lat);
    const halfL = v.lengthM * 0.5;
    const halfW = v.widthM * 0.5;
    const vehBoundR = Math.hypot(halfL, halfW) + POLE_COLLISION_RADIUS + 0.6;
    const vehBodyY = v.bodyY ?? surfaceHeightAtXZ(vx, vz);

    const fwdX = Math.cos(v.heading);
    const fwdZ = Math.sin(v.heading);
    const rightX = -fwdZ;
    const rightZ = fwdX;
    const velX = fwdX * v.speed + rightX * v.lateralSpeed;
    const velZ = fwdZ * v.speed + rightZ * v.lateralSpeed;
    const planarSpeed = Math.hypot(velX, velZ);
    const involvesPlayer = v.occupiedBy === 'player' && player.vehicleId === v.id;

    for (let pi = 0; pi < pLen; pi++) {
      const pole = poles[pi];

      if (pole.state === 'intact') {
        if (Math.abs(vx - pole.baseX) > vehBoundR || Math.abs(vz - pole.baseZ) > vehBoundR) continue;
        // Skip collision if vehicle jumped completely over the top of the 5.4m pole
        if (vehBodyY > pole.baseY + POLE_HEIGHT_M + 0.2) continue;

        if (!resolveObbVsPoleCircleInPlace(vx, vz, v.heading, halfL, halfW, pole.baseX, pole.baseZ, POLE_COLLISION_RADIUS)) {
          continue;
        }

        const nx = _obbCircleOut.nx;
        const nz = _obbCircleOut.nz;
        const intoSpeed = Math.max(0, -(velX * nx + velZ * nz));

        if (v.kind === 'moto') {
          if (isMotoAtPoleKnockSpeed(v, planarSpeed, intoSpeed)) {
            // Max-speed motorcycle knocks down the traffic signal pole AND launches BOTH bike & player flying!
            launchPoleFromImpact(
              pole,
              v,
              velX,
              velZ,
              nx,
              nz,
              _obbCircleOut.contactX,
              _obbCircleOut.contactZ,
              vx,
              vz
            );
            v.hp = Math.max(0, v.hp - 18);
            v.frontDamage = Math.min(1, v.frontDamage + 0.45);
            v.hitFlash = 1;
            v.impactShudder = 1.0;

            const bikeLaunchVy = clamp(7.4 + planarSpeed * 0.08, 7.4, 10.6);
            if (v.occupiedBy === 'player' || v.occupiedBy === 'npc') {
              triggerMotoCrashEjection(
                v,
                -nx,
                -nz,
                Math.max(MOTO_EJECT_DV_THRESHOLD + 6.0, planarSpeed * 0.65),
                player,
                peds,
                {
                  onMotoEject: callbacks?.onMotoEject,
                  preVx: velX,
                  preVz: velZ,
                  forceDynamicCrash: true,
                  launchTogetherWithMoto: true,
                  motoLaunchSpeedScale: 0.72,
                  motoLaunchVy: bikeLaunchVy,
                }
              );
            } else {
              // Unoccupied rolling moto at max speed still launches into the air
              v.fallen = true;
              v.fallSide = 1;
              v.fallAngularVel = 6.5;
              const postVx = velX * 0.72;
              const postVz = velZ * 0.72;
              v.speed = postVx * fwdX + postVz * fwdZ;
              v.lateralSpeed = postVx * rightX + postVz * rightZ;
              v.verticalVel = Math.max(v.verticalVel ?? 0, bikeLaunchVy);
              if (v.bodyY !== undefined) v.bodyY += 0.22;
              v.verticalY = Math.max(v.verticalY ?? 0, 0.22);
              v.groundedWheelCount = 0;
            }

            callbacks?.onPoleKnocked?.(pole, v, planarSpeed, involvesPlayer);
          } else {
            // Below max speed: pole holds firm! Push moto out & apply solid steel crash
            const outX = vx + nx * _obbCircleOut.overlap;
            const outZ = vz + nz * _obbCircleOut.overlap;
            v.lng = outX === vx ? v.lng : xToLng(outX);
            v.lat = outZ === vz ? v.lat : zToLat(outZ);

            const tangVx = velX + intoSpeed * nx;
            const tangVz = velZ + intoSpeed * nz;
            const bounce = intoSpeed > 6.5 ? 0.16 : 0.08;
            const tangRetain = intoSpeed > 6.5 ? 0.62 : 0.85;
            const postVx = tangVx * tangRetain + nx * intoSpeed * bounce;
            const postVz = tangVz * tangRetain + nz * intoSpeed * bounce;
            v.speed = postVx * fwdX + postVz * fwdZ;
            v.lateralSpeed = postVx * rightX + postVz * rightZ;

            const dvX = postVx - velX;
            const dvZ = postVz - velZ;
            const leverX = _obbCircleOut.contactX - outX;
            const leverZ = _obbCircleOut.contactZ - outZ;
            const inertia = Math.max(40, (v.mass * (v.lengthM * v.lengthM + v.widthM * v.widthM)) / 12);
            const leverTorque = (leverX * dvZ - leverZ * dvX) * (v.mass / inertia) * 0.36;
            v.yawVel = clamp((v.yawVel ?? 0) + leverTorque, -7.5, 7.5);
            v.hitFlash = intoSpeed > 3.5 ? 1 : v.hitFlash;

            if (intoSpeed > 5.0) {
              const sev = Math.min(1, intoSpeed / v.maxSpeed);
              v.hp = Math.max(0, v.hp - sev * 12);
              v.frontDamage = Math.min(1, v.frontDamage + sev * 0.32);
              v.impactShudder = Math.max(v.impactShudder ?? 0, Math.min(1.0, intoSpeed / 12.0));
              v.tractionLossTimer = Math.max(v.tractionLossTimer ?? 0, Math.min(0.6, intoSpeed * 0.035));
              callbacks?.onPoleBump?.(pole, v, intoSpeed, involvesPlayer);
            }

            if (intoSpeed >= MOTO_EJECT_DV_THRESHOLD && shouldEjectMotoRider(v, velX, velZ, intoSpeed)) {
              triggerMotoCrashEjection(v, nx, nz, intoSpeed, player, peds, {
                onMotoEject: callbacks?.onMotoEject,
                preVx: velX,
                preVz: velZ,
              });
            }
          }
          continue;
        }

        // Four-wheel vehicles (sedan, taxi, suv, police, chiva)
        if (planarSpeed >= CAR_POLE_KNOCK_MIN_SPEED && intoSpeed >= 3.0) {
          launchPoleFromImpact(
            pole,
            v,
            velX,
            velZ,
            nx,
            nz,
            _obbCircleOut.contactX,
            _obbCircleOut.contactZ,
            vx,
            vz
          );

          // Momentum loss proportional to pole mass (170kg) vs vehicle mass
          const retain = clamp(v.mass / (v.mass + POLE_MASS_KG * 1.45), 0.78, 0.94);
          const postVx = velX * retain;
          const postVz = velZ * retain;
          v.speed = postVx * fwdX + postVz * fwdZ;
          v.lateralSpeed = postVx * rightX + postVz * rightZ;

          const leverX = _obbCircleOut.contactX - vx;
          const leverZ = _obbCircleOut.contactZ - vz;
          const inertia = Math.max(120, (v.mass * (v.lengthM * v.lengthM + v.widthM * v.widthM)) / 12);
          const dvX = postVx - velX;
          const dvZ = postVz - velZ;
          const yawKick = clamp((leverX * dvZ - leverZ * dvX) * (v.mass / inertia) * 0.45, -3.5, 3.5);
          v.yawVel = clamp((v.yawVel ?? 0) + yawKick, -6.5, 6.5);
          v.pitchVel = clamp((v.pitchVel ?? 0) + 1.15, -4.0, 4.0);
          v.suspVel = (v.suspVel ?? 0) + 0.55;
          const sev = Math.min(1, intoSpeed / Math.max(14, v.maxSpeed));
          v.hp = Math.max(0, v.hp - sev * 7.5);
          const { zone, sideSign } = classifyVehicleContactZone(
            leverX,
            leverZ,
            -nx,
            -nz,
            v.heading,
            v.lengthM,
            v.widthM
          );
          applyVehiclePanelImpact(v, zone, sideSign, intoSpeed * 0.72, 0.06 + sev * 0.16);
          v.hitFlash = 1;
          v.impactShudder = Math.max(v.impactShudder ?? 0, clamp(0.32 + sev * 0.5, 0.32, 0.95));

          callbacks?.onPoleKnocked?.(pole, v, intoSpeed, involvesPlayer);
        } else {
          // Gentle/slow bump against steel pole: keep pole standing, stop car smoothly
          const outX = vx + nx * _obbCircleOut.overlap;
          const outZ = vz + nz * _obbCircleOut.overlap;
          v.lng = outX === vx ? v.lng : xToLng(outX);
          v.lat = outZ === vz ? v.lat : zToLat(outZ);

          const tangVx = velX + intoSpeed * nx;
          const tangVz = velZ + intoSpeed * nz;
          const postVx = tangVx * 0.88 + nx * Math.min(0.45, intoSpeed * 0.08);
          const postVz = tangVz * 0.88 + nz * Math.min(0.45, intoSpeed * 0.08);
          v.speed = postVx * fwdX + postVz * fwdZ;
          v.lateralSpeed = (postVx * rightX + postVz * rightZ) * 0.65;
          if (intoSpeed > 1.8) {
            v.impactShudder = Math.max(v.impactShudder ?? 0, Math.min(0.36, intoSpeed * 0.07));
            callbacks?.onPoleBump?.(pole, v, intoSpeed, involvesPlayer);
          }
        }
      } else if (planarSpeed > 2.8 && pole.bumpCooldown <= 0) {
        // Knocked-down pole on the road: wake & nudge slightly if a moving vehicle drives over it
        const midX = pole.cmX;
        const midZ = pole.cmZ;
        if (Math.abs(vx - midX) > vehBoundR + 2.8 || Math.abs(vz - midZ) > vehBoundR + 2.8) continue;
        if (vehBodyY > pole.y + 1.4 || vehBodyY + 1.4 < pole.cmY - 0.6) continue;

        if (resolveObbVsPoleCircleInPlace(vx, vz, v.heading, halfL, halfW, midX, midZ, 0.55)) {
          pole.state = 'dynamic';
          pole.restTimer = 0;
          pole.bumpCooldown = 0.25;
          pole.vx += velX * 0.28 + (Math.random() - 0.5) * 1.2;
          pole.vz += velZ * 0.28 + (Math.random() - 0.5) * 1.2;
          pole.vy = Math.max(pole.vy, clamp(1.2 + planarSpeed * 0.09, 1.2, 3.6));
          pole.wy += clamp((velX * _obbCircleOut.nz - velZ * _obbCircleOut.nx) * 0.35, -3.5, 3.5);
          pole.wx += (Math.random() - 0.5) * 2.2;
          pole.wz += (Math.random() - 0.5) * 2.2;
          v.suspVel = (v.suspVel ?? 0) - Math.min(1.3, 0.4 + planarSpeed * 0.04);
        }
      }
    }
  }
}

/**
 * Advances 3D rigid-body physics (gravity, 5-point ground collision, bounce, Coulomb friction,
 * angular tumble, and resting sleep) for all dynamic traffic signal poles.
 */
export function stepTrafficSignalPoles(
  poles: TrafficSignalPole[],
  dt: number,
  surfaceFn: (x: number, z: number) => number = surfaceHeightAtXZ
): void {
  const clampedDt = Math.min(0.05, Math.max(0.0001, dt));
  const subSteps = clampedDt > 0.012 ? 2 : 1;
  const h = clampedDt / subSteps;

  for (let i = 0; i < poles.length; i++) {
    const p = poles[i];
    if (p.bumpCooldown > 0) {
      p.bumpCooldown = Math.max(0, p.bumpCooldown - clampedDt);
    }
    if (p.state !== 'dynamic') continue;

    for (let s = 0; s < subSteps; s++) {
      // Gravity & mild air drag
      p.vy -= POLE_GRAVITY * h;
      const airDamp = Math.exp(-0.35 * h);
      p.vx *= airDamp;
      p.vz *= airDamp;
      p.wx *= airDamp;
      p.wy *= airDamp;
      p.wz *= airDamp;

      // Integrate linear CoM & quaternion orientation
      p.cmX += p.vx * h;
      p.cmY += p.vy * h;
      p.cmZ += p.vz * h;

      const halfH = 0.5 * h;
      const dqx = halfH * (p.wx * p.qw + p.wy * p.qz - p.wz * p.qy);
      const dqy = halfH * (-p.wx * p.qz + p.wy * p.qw + p.wz * p.qx);
      const dqz = halfH * (p.wx * p.qy - p.wy * p.qx + p.wz * p.qw);
      const dqw = halfH * (-p.wx * p.qx - p.wy * p.qy - p.wz * p.qz);
      p.qx += dqx;
      p.qy += dqy;
      p.qz += dqz;
      p.qw += dqw;

      const qLen = Math.hypot(p.qx, p.qy, p.qz, p.qw) || 1;
      p.qx /= qLen;
      p.qy /= qLen;
      p.qz /= qLen;
      p.qw /= qLen;

      // Rotate CM local vector to find current base world position
      rotateLocalVecInPlace(p.qx, p.qy, p.qz, p.qw, CM_LOCAL_X, CM_LOCAL_Y, CM_LOCAL_Z, _vecOut);
      const basePosX = p.cmX - _vecOut.x;
      const basePosY = p.cmY - _vecOut.y;
      const basePosZ = p.cmZ - _vecOut.z;

      // Check 5 shape spheres against ground height surfaceFn(wx, wz)
      let maxPen = 0;
      let groundContacts = 0;
      for (let pass = 0; pass < 2; pass++) {
        maxPen = 0;
        groundContacts = 0;
        for (let ci = 0; ci < POLE_CONTACT_POINTS.length; ci++) {
          const cp = POLE_CONTACT_POINTS[ci];
          rotateLocalVecInPlace(p.qx, p.qy, p.qz, p.qw, cp.x, cp.y, cp.z, _vecOut);
          const wx = basePosX + _vecOut.x;
          const wy = basePosY + _vecOut.y;
          const wz = basePosZ + _vecOut.z;

          const gy = surfaceFn(wx, wz);
          const pen = gy + cp.r - wy;
          if (pen > 0) {
            groundContacts++;
            if (pen > maxPen) maxPen = pen;

            // Lever arm from CoM to contact point
            const rx = wx - p.cmX;
            const ry = wy - p.cmY;
            const rz = wz - p.cmZ;

            // Contact point velocity: v_pt = v + w x r
            const vPtX = p.vx + (p.wy * rz - p.wz * ry);
            const vPtY = p.vy + (p.wz * rx - p.wx * rz);
            const vPtZ = p.vz + (p.wx * ry - p.wy * rx);

            // Normal n = (0, 1, 0): r x n = (-rz, 0, rx)
            const rCrossN_Sq = rz * rz + rx * rx;
            const effMassN = 1 / (POLE_INV_MASS + rCrossN_Sq * POLE_INV_INERTIA);

            if (vPtY < 0) {
              const e = vPtY < -1.4 ? POLE_RESTITUTION : 0;
              const jN = -(1 + e) * vPtY * effMassN;

              p.vy += jN * POLE_INV_MASS;
              p.wx += -rz * jN * POLE_INV_INERTIA;
              p.wz += rx * jN * POLE_INV_INERTIA;

              // Tangential Coulomb friction on asphalt/sidewalk
              const vTanX = p.vx + (p.wy * rz - p.wz * ry);
              const vTanZ = p.vz + (p.wx * ry - p.wy * rx);
              const tanSpeed = Math.hypot(vTanX, vTanZ);
              if (tanSpeed > 1e-4) {
                const tx = vTanX / tanSpeed;
                const tz = vTanZ / tanSpeed;
                // (r x t) for tangential direction t = (tx, 0, tz)
                const rxtX = -ry * tz;
                const rxtY = rz * tx - rx * tz;
                const rxtZ = ry * tx;
                const effMassT = 1 / (POLE_INV_MASS + (rxtX * rxtX + rxtY * rxtY + rxtZ * rxtZ) * POLE_INV_INERTIA);
                const maxJt = jN * POLE_FRICTION_MU;
                const jT = Math.min(maxJt, tanSpeed * effMassT);

                const ix = -tx * jT;
                const iz = -tz * jT;
                p.vx += ix * POLE_INV_MASS;
                p.vz += iz * POLE_INV_MASS;
                p.wx += -ry * iz * POLE_INV_INERTIA;
                p.wy += (rz * ix - rx * iz) * POLE_INV_INERTIA;
                p.wz += ry * ix * POLE_INV_INERTIA;
              }
            }
          }
        }
      }

      if (maxPen > 0) {
        p.cmY += maxPen;
        if (groundContacts >= 2 && p.vy < 0 && p.vy > -0.6) {
          p.vy = 0;
        }
        // Extra rolling/sliding ground damping when multiple parts rest on pavement
        const slideDamp = Math.exp(-(groundContacts >= 2 ? 4.8 : 2.2) * h);
        p.vx *= slideDamp;
        p.vz *= slideDamp;
        p.wx *= slideDamp;
        p.wy *= slideDamp;
        p.wz *= slideDamp;
      }

      // Clamp angular speed to prevent high-energy impulse spikes
      const angSpd = Math.hypot(p.wx, p.wy, p.wz);
      if (angSpd > 14) {
        const sClamp = 14 / angSpd;
        p.wx *= sClamp;
        p.wy *= sClamp;
        p.wz *= sClamp;
      }
    }

    syncBaseFromCm(p);

    // Check sleep condition once pole settles flat on street/sidewalk
    const linSpd = Math.hypot(p.vx, p.vy, p.vz);
    const angSpd = Math.hypot(p.wx, p.wy, p.wz);
    if (linSpd < 0.14 && angSpd < 0.20) {
      p.restTimer += clampedDt;
      if (p.restTimer >= 0.35) {
        p.vx = 0;
        p.vy = 0;
        p.vz = 0;
        p.wx = 0;
        p.wy = 0;
        p.wz = 0;
        p.state = 'settled';
      }
    } else {
      p.restTimer = 0;
    }
  }
}
