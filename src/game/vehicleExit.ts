import {
  CALDAS_URBAN_BOUNDS,
  latToZ,
  lngToX,
  metersXZToLatLng,
  surfaceHeightAtXZ,
} from './geo';
import { triggerRagdoll } from './ragdollPhysics';
import type { PlayerState, Vehicle, VehicleKind } from './types';
import { triggerDriverlessCoasting } from './vehicleImpactPhysics';

/** Minimum vehicle speed (m/s, ~17 km/h) at which exiting triggers a Verlet ragdoll roll instead of a step-out */
export const MOVING_EXIT_MIN_SPEED = 4.8;

export type VehicleExitPhase =
  | 'open_door'
  | 'exit_seat'
  | 'close_door'
  | 'moto_dismount';

export type VehicleExitPoseKind =
  | 'car_open_door'
  | 'car_exit_seat'
  | 'car_close_door'
  | 'moto_dismount';

export interface VehicleExitSequenceState {
  vehicleId: string;
  vehicleKind: VehicleKind;
  isMoto: boolean;
  phase: VehicleExitPhase;
  elapsed: number;
  phaseElapsed: number;
  pose: VehicleExitPoseKind;
  posePhase01: number;
  playerAttachedToSeat: boolean;
  /** Vertical offset applied to character root/pelvis height during seat->ground step-down (m) */
  seatHeightOffsetM: number;
  doorOpenedSoundSent: boolean;
  doorClosedSoundSent: boolean;
  startHeading: number;
}

export interface VehicleExitCallbacks {
  onDoorOpen?: (v: Vehicle) => void;
  onDoorClose?: (v: Vehicle) => void;
  onComplete?: (v: Vehicle) => void;
}

export type ExitMode = 'none' | 'animated' | 'ragdoll_bail' | 'instant';

export interface StartVehicleExitResult {
  mode: ExitMode;
  sequence: VehicleExitSequenceState | null;
}

export type PushOutPointFn = (
  x: number,
  z: number,
  radius: number
) => { x: number; z: number; hit: boolean };

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function normAngle(angle: number): number {
  if (!Number.isFinite(angle)) return 0;
  const twoPi = Math.PI * 2;
  let a = ((angle + Math.PI) % twoPi + twoPi) % twoPi - Math.PI;
  if (a <= -Math.PI) a += twoPi;
  return a;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * clamp(t, 0, 1);
}

function lerpAngle(a: number, b: number, t: number): number {
  return normAngle(a + normAngle(b - a) * clamp(t, 0, 1));
}

function smoothstep(t: number): number {
  const u = clamp(t, 0, 1);
  return u * u * (3 - 2 * u);
}

function defaultPushOut(x: number, z: number): { x: number; z: number; hit: boolean } {
  return { x, z, hit: false };
}

export function getExitVehicleAnchors(v: Vehicle) {
  const vx = lngToX(v.lng);
  const vz = latToZ(v.lat);
  const fwdX = Math.cos(v.heading);
  const fwdZ = Math.sin(v.heading);
  // Vehicle local -Z is the left/driver side
  const leftX = Math.sin(v.heading);
  const leftZ = -Math.cos(v.heading);
  const rightX = -fwdZ;
  const rightZ = fwdX;

  const seatLocalX =
    v.kind === 'moto'
      ? -0.18
      : v.kind === 'chiva'
      ? 2.25
      : v.kind === 'suv'
      ? -0.08
      : -0.14;
  const standLocalX =
    v.kind === 'moto'
      ? -0.18
      : v.kind === 'chiva'
      ? 2.05
      : v.kind === 'suv'
      ? -0.06
      : -0.1;
  const standLat = v.kind === 'moto' ? 0.88 : v.widthM * 0.5 + 0.72;
  const seatLat =
    v.kind === 'moto'
      ? 0
      : v.kind === 'chiva'
      ? 0.58
      : v.kind === 'suv'
      ? 0.38
      : 0.36;

  // Height difference between seated driverPose pelvis height and standing ground pelvis height
  const seatHeightOffsetM =
    v.kind === 'moto'
      ? 0.18
      : v.kind === 'chiva'
      ? 0.62
      : v.kind === 'suv'
      ? 0.10
      : -0.06;

  return {
    vx,
    vz,
    fwdX,
    fwdZ,
    leftX,
    leftZ,
    rightX,
    rightZ,
    seatLocalX,
    standLocalX,
    seatLat,
    standLat,
    seatHeightOffsetM,
    standX: vx + fwdX * standLocalX + leftX * standLat,
    standZ: vz + fwdZ * standLocalX + leftZ * standLat,
    seatX: vx + fwdX * seatLocalX + leftX * seatLat,
    seatZ: vz + fwdZ * seatLocalX + leftZ * seatLat,
    outwardLeftHeading: normAngle(v.heading - Math.PI * 0.44),
    faceDoorHeading: Math.atan2(-leftZ, -leftX),
  };
}

/**
 * Initiates exiting a car or motorcycle:
 * - Moving (`>= MOVING_EXIT_MIN_SPEED`): Player bails out into the 12-node Verlet ragdoll
 *   preserving velocity into a physical tumble/roll (`bail_roll`), while the vehicle preserves
 *   its momentum and coasts driverless (motorcycles lose gyro stability and topple physically).
 * - Stationary / slow (`< MOVING_EXIT_MIN_SPEED`): Plays a fluid dismount sequence (or instant
 *   step-out when `forceImmediate` is requested for headless/synchronous paths), while any
 *   slight creep still coasts naturally.
 */
export function startVehicleExit(
  player: PlayerState,
  vehicle: Vehicle | null | undefined,
  options?: {
    forceImmediate?: boolean;
    pushOutFn?: PushOutPointFn;
    rng?: () => number;
  }
): StartVehicleExitResult {
  if (!vehicle || !player.vehicleId || player.vehicleId !== vehicle.id) {
    return { mode: 'none', sequence: null };
  }

  const pushOutFn = options?.pushOutFn ?? defaultPushOut;
  const rng = options?.rng ?? Math.random;

  vehicle.occupiedBy = 'none';
  if (vehicle.kind === 'police') {
    vehicle.maxSpeed = 47;
    vehicle.accel = 16.5;
    vehicle.turnRate = 3.1;
  }
  player.vehicleId = null;

  const totalSpeed = Math.hypot(vehicle.speed, vehicle.lateralSpeed);
  const isMovingFast = totalSpeed >= MOVING_EXIT_MIN_SPEED;
  const anchors = getExitVehicleAnchors(vehicle);

  if (isMovingFast) {
    // Check whether left bailout corridor is obstructed by a tight wall; pick open side if blocked
    const leftTestX = anchors.vx + anchors.fwdX * anchors.seatLocalX + anchors.leftX * (anchors.standLat + 0.35);
    const leftTestZ = anchors.vz + anchors.fwdZ * anchors.seatLocalX + anchors.leftZ * (anchors.standLat + 0.35);
    const leftSafe = pushOutFn(leftTestX, leftTestZ, 0.45);
    const leftBlockedDist = Math.hypot(leftSafe.x - leftTestX, leftSafe.z - leftTestZ);

    let exitDirX = anchors.leftX;
    let exitDirZ = anchors.leftZ;
    let leanHintSide: -1 | 1 = -1;

    if (leftSafe.hit && leftBlockedDist > 0.35) {
      const rightTestX =
        anchors.vx + anchors.fwdX * anchors.seatLocalX - anchors.leftX * (anchors.standLat + 0.35);
      const rightTestZ =
        anchors.vz + anchors.fwdZ * anchors.seatLocalX - anchors.leftZ * (anchors.standLat + 0.35);
      const rightSafe = pushOutFn(rightTestX, rightTestZ, 0.45);
      const rightBlockedDist = Math.hypot(rightSafe.x - rightTestX, rightSafe.z - rightTestZ);
      if (!rightSafe.hit || rightBlockedDist < leftBlockedDist) {
        exitDirX = -anchors.leftX;
        exitDirZ = -anchors.leftZ;
        leanHintSide = 1;
      }
    }

    // Preserve vehicle momentum & initiate natural driverless coasting / moto balance loss
    triggerDriverlessCoasting(vehicle, leanHintSide);
    if (vehicle.kind !== 'moto') {
      vehicle.doorOpenAngle = 1.15;
    }

    const bailClearLat = vehicle.kind === 'moto' ? 0.64 : vehicle.widthM * 0.5 + 0.56;
    const rawBailX = anchors.vx + anchors.fwdX * anchors.seatLocalX + exitDirX * bailClearLat;
    const rawBailZ = anchors.vz + anchors.fwdZ * anchors.seatLocalX + exitDirZ * bailClearLat;
    const safeBail = pushOutFn(rawBailX, rawBailZ, 0.42);
    const bailLL = metersXZToLatLng(safeBail.x, safeBail.z);
    player.lat = clamp(bailLL.lat, CALDAS_URBAN_BOUNDS.south, CALDAS_URBAN_BOUNDS.north);
    player.lng = clamp(bailLL.lng, CALDAS_URBAN_BOUNDS.west, CALDAS_URBAN_BOUNDS.east);

    const vehVx = anchors.fwdX * vehicle.speed + anchors.rightX * vehicle.lateralSpeed;
    const vehVz = anchors.fwdZ * vehicle.speed + anchors.rightZ * vehicle.lateralSpeed;
    const pushOutLat = 2.35 + Math.min(1.1, totalSpeed * 0.04);
    const launchVx = vehVx * 0.82 + exitDirX * pushOutLat;
    const launchVz = vehVz * 0.82 + exitDirZ * pushOutLat;
    const launchVy = clamp(0.75 + totalSpeed * 0.032, 0.75, 1.38);
    const launchSpd = Math.hypot(launchVx, launchVz);
    const launchDirX = launchSpd > 0.05 ? launchVx / launchSpd : anchors.fwdX;
    const launchDirZ = launchSpd > 0.05 ? launchVz / launchSpd : anchors.fwdZ;

    player.heading = Math.atan2(launchDirZ, launchDirX);
    player.speed = launchSpd;
    const holdDur = clamp(0.42 + totalSpeed * 0.02, 0.46, 0.88);
    player.knockTimer = holdDur + 0.7;
    player.hitFlash = 0;
    player.exitGraceVehicleId = vehicle.id;
    player.exitGraceTimer = 0.65;

    triggerRagdoll(
      player,
      {
        vx: launchVx,
        vy: launchVy,
        vz: launchVz,
        spinRate: leanHintSide * clamp(1.6 + totalSpeed * 0.09, 1.6, 3.6),
        impactZone: 'bail_roll',
        impactDirX: launchDirX,
        impactDirY: 0.14,
        impactDirZ: launchDirZ,
        impactStrength: clamp(4.0 + totalSpeed * 0.28, 4.0, 9.6),
        startVertY: (vehicle.verticalY ?? 0) + (vehicle.kind === 'moto' ? 0.22 : 0.14),
        holdDurationSec: holdDur,
        alive: player.hp > 0,
        fromMotoSeat: vehicle.kind === 'moto',
        rng,
      },
      surfaceHeightAtXZ
    );

    return { mode: 'ragdoll_bail', sequence: null };
  }

  // Slow or stationary exit
  if (totalSpeed > 0.35) {
    triggerDriverlessCoasting(vehicle, -1);
  } else {
    vehicle.coastingDriverless = false;
  }

  if (options?.forceImmediate) {
    if (vehicle.kind !== 'moto') {
      vehicle.doorOpenAngle = 1.05;
    }
    const safe = pushOutFn(anchors.standX, anchors.standZ, 0.54);
    const exitLL = metersXZToLatLng(safe.x, safe.z);
    player.lat = clamp(exitLL.lat, CALDAS_URBAN_BOUNDS.south, CALDAS_URBAN_BOUNDS.north);
    player.lng = clamp(exitLL.lng, CALDAS_URBAN_BOUNDS.west, CALDAS_URBAN_BOUNDS.east);
    player.speed = 0;
    player.exitGraceVehicleId = vehicle.id;
    player.exitGraceTimer = 0.45;
    return { mode: 'instant', sequence: null };
  }

  const isMoto = vehicle.kind === 'moto';
  player.speed = 0;
  player.exitGraceVehicleId = vehicle.id;
  player.exitGraceTimer = 0.90;

  if (isMoto) {
    return {
      mode: 'animated',
      sequence: {
        vehicleId: vehicle.id,
        vehicleKind: vehicle.kind,
        isMoto: true,
        phase: 'moto_dismount',
        elapsed: 0,
        phaseElapsed: 0,
        pose: 'moto_dismount',
        posePhase01: 0,
        playerAttachedToSeat: false,
        seatHeightOffsetM: anchors.seatHeightOffsetM,
        doorOpenedSoundSent: false,
        doorClosedSoundSent: false,
        startHeading: vehicle.heading,
      },
    };
  }

  return {
    mode: 'animated',
    sequence: {
      vehicleId: vehicle.id,
      vehicleKind: vehicle.kind,
      isMoto: false,
      phase: 'open_door',
      elapsed: 0,
      phaseElapsed: 0,
      pose: 'car_open_door',
      posePhase01: 0,
      playerAttachedToSeat: true,
      seatHeightOffsetM: anchors.seatHeightOffsetM,
      doorOpenedSoundSent: false,
      doorClosedSoundSent: false,
      startHeading: vehicle.heading,
    },
  };
}

/**
 * Advances the slow/stationary dismount animation sequence by `dt` seconds.
 * Tracks live vehicle coordinates so even a gently creeping vehicle keeps zero visual detachment.
 */
export function stepVehicleExitSequence(
  seq: VehicleExitSequenceState,
  player: PlayerState,
  vehicle: Vehicle | null,
  dt: number,
  pushOutFn: PushOutPointFn = defaultPushOut,
  callbacks?: VehicleExitCallbacks
): { done: boolean; aborted: boolean } {
  if (!vehicle) {
    player.speed = 0;
    return { done: true, aborted: true };
  }

  seq.elapsed += dt;
  const anchors = getExitVehicleAnchors(vehicle);

  if (seq.isMoto) {
    const dismountDur = 0.36;
    if (seq.elapsed < dismountDur) {
      const t = seq.elapsed / dismountDur;
      const e = smoothstep(t);
      seq.phase = 'moto_dismount';
      seq.phaseElapsed = seq.elapsed;
      seq.pose = 'moto_dismount';
      seq.posePhase01 = t;
      seq.playerAttachedToSeat = false;
      seq.seatHeightOffsetM = anchors.seatHeightOffsetM * (1 - e);

      // Gentle parked kickstand lean if stationary; unbalanced moving motos keep dynamic physics roll
      if (!vehicle.motoUnbalanced && !vehicle.fallen) {
        vehicle.rollAngle = lerp(vehicle.rollAngle ?? 0, -0.075, Math.min(1, dt * 8));
      }

      const px = lerp(anchors.seatX, anchors.standX, e);
      const pz = lerp(anchors.seatZ, anchors.standZ, e);
      const ll = metersXZToLatLng(px, pz);
      player.lat = clamp(ll.lat, CALDAS_URBAN_BOUNDS.south, CALDAS_URBAN_BOUNDS.north);
      player.lng = clamp(ll.lng, CALDAS_URBAN_BOUNDS.west, CALDAS_URBAN_BOUNDS.east);
      player.heading = lerpAngle(seq.startHeading, anchors.outwardLeftHeading, e);
      player.exitGraceVehicleId = vehicle.id;
      player.exitGraceTimer = 0.45;
      return { done: false, aborted: false };
    }

    const safe = pushOutFn(anchors.standX, anchors.standZ, 0.45);
    const finLL = metersXZToLatLng(safe.x, safe.z);
    player.lat = clamp(finLL.lat, CALDAS_URBAN_BOUNDS.south, CALDAS_URBAN_BOUNDS.north);
    player.lng = clamp(finLL.lng, CALDAS_URBAN_BOUNDS.west, CALDAS_URBAN_BOUNDS.east);
    player.heading = anchors.outwardLeftHeading;
    player.speed = 0;
    player.exitGraceVehicleId = vehicle.id;
    player.exitGraceTimer = 0.45;
    seq.seatHeightOffsetM = 0;
    callbacks?.onComplete?.(vehicle);
    return { done: true, aborted: false };
  }

  // --- ENCLOSED VEHICLE (SEDAN / TAXI / SUV / POLICE / CHIVA) ---
  const openDur = 0.16;
  const exitDur = 0.32;
  const closeDur = 0.18;
  const tExitStart = openDur;
  const tCloseStart = openDur + exitDur;
  const tTotal = tCloseStart + closeDur;

  if (seq.elapsed < tExitStart) {
    const t = seq.elapsed / openDur;
    seq.phase = 'open_door';
    seq.phaseElapsed = seq.elapsed;
    seq.pose = 'car_open_door';
    seq.posePhase01 = t;
    seq.playerAttachedToSeat = true;
    seq.seatHeightOffsetM = anchors.seatHeightOffsetM;
    vehicle.doorOpenAngle = lerp(0, 1.15, smoothstep(t));
    if (!seq.doorOpenedSoundSent) {
      seq.doorOpenedSoundSent = true;
      callbacks?.onDoorOpen?.(vehicle);
    }
    player.lat = vehicle.lat;
    player.lng = vehicle.lng;
    player.heading = vehicle.heading;
    player.exitGraceVehicleId = vehicle.id;
    player.exitGraceTimer = 0.65;
    return { done: false, aborted: false };
  }

  if (seq.elapsed < tCloseStart) {
    const t = (seq.elapsed - tExitStart) / exitDur;
    const e = smoothstep(t);
    seq.phase = 'exit_seat';
    seq.phaseElapsed = seq.elapsed - tExitStart;
    seq.pose = 'car_exit_seat';
    seq.posePhase01 = t;
    seq.playerAttachedToSeat = false;
    seq.seatHeightOffsetM = anchors.seatHeightOffsetM * (1 - e);
    vehicle.doorOpenAngle = 1.15;

    const px = lerp(anchors.seatX, anchors.standX, e);
    const pz = lerp(anchors.seatZ, anchors.standZ, e);
    const ll = metersXZToLatLng(px, pz);
    player.lat = clamp(ll.lat, CALDAS_URBAN_BOUNDS.south, CALDAS_URBAN_BOUNDS.north);
    player.lng = clamp(ll.lng, CALDAS_URBAN_BOUNDS.west, CALDAS_URBAN_BOUNDS.east);
    player.heading = lerpAngle(vehicle.heading, anchors.outwardLeftHeading, e);
    player.exitGraceVehicleId = vehicle.id;
    player.exitGraceTimer = 0.60;
    return { done: false, aborted: false };
  }

  if (seq.elapsed < tTotal) {
    const t = (seq.elapsed - tCloseStart) / closeDur;
    const e = smoothstep(t);
    seq.phase = 'close_door';
    seq.phaseElapsed = seq.elapsed - tCloseStart;
    seq.pose = 'car_close_door';
    seq.posePhase01 = t;
    seq.playerAttachedToSeat = false;
    seq.seatHeightOffsetM = 0;

    // If vehicle is creeping fast enough, leave door slightly ajar; otherwise swing cleanly shut
    const stillCreepingFast = Math.hypot(vehicle.speed, vehicle.lateralSpeed) > 1.8;
    vehicle.doorOpenAngle = stillCreepingFast ? lerp(1.15, 0.72, e) : lerp(1.15, 0, e);
    if (!seq.doorClosedSoundSent && !stillCreepingFast) {
      seq.doorClosedSoundSent = true;
      callbacks?.onDoorClose?.(vehicle);
    }

    const stepOutX = anchors.standX + anchors.leftX * (0.16 * e);
    const stepOutZ = anchors.standZ + anchors.leftZ * (0.16 * e);
    const ll = metersXZToLatLng(stepOutX, stepOutZ);
    player.lat = clamp(ll.lat, CALDAS_URBAN_BOUNDS.south, CALDAS_URBAN_BOUNDS.north);
    player.lng = clamp(ll.lng, CALDAS_URBAN_BOUNDS.west, CALDAS_URBAN_BOUNDS.east);
    player.heading = lerpAngle(anchors.outwardLeftHeading, anchors.faceDoorHeading, Math.min(1, e * 0.6));
    player.exitGraceVehicleId = vehicle.id;
    player.exitGraceTimer = 0.50;
    return { done: false, aborted: false };
  }

  const stillCreeping = Math.hypot(vehicle.speed, vehicle.lateralSpeed) > 1.8;
  vehicle.doorOpenAngle = stillCreeping ? 0.72 : 0;
  const finalRawX = anchors.standX + anchors.leftX * 0.16;
  const finalRawZ = anchors.standZ + anchors.leftZ * 0.16;
  const safe = pushOutFn(finalRawX, finalRawZ, 0.45);
  const finLL = metersXZToLatLng(safe.x, safe.z);
  player.lat = clamp(finLL.lat, CALDAS_URBAN_BOUNDS.south, CALDAS_URBAN_BOUNDS.north);
  player.lng = clamp(finLL.lng, CALDAS_URBAN_BOUNDS.west, CALDAS_URBAN_BOUNDS.east);
  player.speed = 0;
  player.exitGraceVehicleId = vehicle.id;
  player.exitGraceTimer = 0.45;
  seq.seatHeightOffsetM = 0;
  callbacks?.onComplete?.(vehicle);
  return { done: true, aborted: false };
}
