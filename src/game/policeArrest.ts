import {
  CALDAS_URBAN_BOUNDS,
  latToZ,
  lngToX,
  metersXZToLatLng,
} from './geo';
import type { Pedestrian, PlayerState, Vehicle } from './types';
import { getExitVehicleAnchors, type PushOutPointFn } from './vehicleExit';

export type PoliceArrestMode = 'foot_subdue' | 'vehicle_pullout';

export type PoliceArrestPhase = 'approach_grab' | 'open_door' | 'pull_out' | 'subdue';

export interface PoliceArrestSequenceState {
  mode: PoliceArrestMode;
  officerId: string;
  vehicleId: string | null;
  phase: PoliceArrestPhase;
  elapsed: number;
  phaseElapsed: number;
  posePhase01: number;
  doorOpenedSoundSent: boolean;
  completed: boolean;
  startPlayerX: number;
  startPlayerZ: number;
  startPlayerHeading: number;
  officerStartX: number;
  officerStartZ: number;
}

export interface PoliceArrestCallbacks {
  onDoorOpen?: (v: Vehicle) => void;
  onSubdueStart?: () => void;
  onComplete?: () => void;
}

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

function findVehicleById(vehicles: ReadonlyArray<Vehicle>, id: string | null): Vehicle | null {
  if (!id) return null;
  for (let i = 0; i < vehicles.length; i++) {
    if (vehicles[i].id === id) return vehicles[i];
  }
  return null;
}

export function isPlayerStationaryForArrest(
  player: PlayerState,
  playerVeh: Vehicle | null | undefined
): boolean {
  if (player.hp <= 0 || player.bustedDone) return false;
  if (playerVeh) {
    if (playerVeh.exploded) return false;
    return Math.hypot(playerVeh.speed, playerVeh.lateralSpeed) < 1.35;
  }
  if (player.swimming) return false;
  if (player.ragdoll && player.ragdoll.phase !== 'none') return false;
  return Math.abs(player.speed) < 0.85;
}

/**
 * Finds the nearest standing, alive on-foot police officer close enough to grab
 * and physically arrest a stationary wanted player (either on foot or stopped inside a vehicle).
 */
export function findArrestingOfficerInReach(
  player: PlayerState,
  playerVeh: Vehicle | null | undefined,
  peds: ReadonlyArray<Pedestrian>
): Pedestrian | null {
  if (
    player.wantedLevel <= 0 ||
    player.wantedState !== 'active' ||
    (player.wantedDispatchLeft ?? 0) > 0 ||
    player.bustedDone ||
    player.hp <= 0
  ) {
    return null;
  }
  if (!isPlayerStationaryForArrest(player, playerVeh)) {
    return null;
  }

  let targetX = lngToX(player.lng);
  let targetZ = latToZ(player.lat);
  let maxGrabDist = 2.35;

  if (playerVeh) {
    const anchors = getExitVehicleAnchors(playerVeh);
    targetX = anchors.standX;
    targetZ = anchors.standZ;
    maxGrabDist = playerVeh.kind === 'moto' ? 2.5 : 2.85;
  }

  let best: Pedestrian | null = null;
  let bestDist = maxGrabDist;

  for (let i = 0; i < peds.length; i++) {
    const cop = peds[i];
    if (cop.role !== 'police' || cop.state === 'ko' || (cop.hp ?? 130) <= 0) continue;
    if (cop.euphoria && cop.euphoria.phase !== 'none') continue;
    if (cop.ragdoll && cop.ragdoll.phase !== 'none') continue;

    const cx = lngToX(cop.lng);
    const cz = latToZ(cop.lat);
    const dDoor = Math.hypot(cx - targetX, cz - targetZ);
    const dCenter = playerVeh
      ? Math.hypot(cx - lngToX(playerVeh.lng), cz - latToZ(playerVeh.lat))
      : dDoor;
    const d = Math.min(dDoor, playerVeh ? dCenter - (playerVeh.widthM * 0.5) + 0.55 : dCenter);

    if (d <= bestDist) {
      bestDist = d;
      best = cop;
    }
  }

  return best;
}

export function startPoliceArrestSequence(
  player: PlayerState,
  playerVeh: Vehicle | null | undefined,
  officer: Pedestrian
): PoliceArrestSequenceState {
  const mode: PoliceArrestMode = playerVeh ? 'vehicle_pullout' : 'foot_subdue';
  const phase: PoliceArrestPhase = mode === 'vehicle_pullout' ? 'open_door' : 'approach_grab';

  officer.state = 'combat';
  officer.equippedWeapon = 'unarmed';
  officer.combatMoveSpeed = 0;
  officer.fireCooldown = 2.0;
  officer.dialogueText =
    mode === 'vehicle_pullout'
      ? '¡BÁJESE DEL VEHÍCULO! ¡QUEDA DETENIDO!'
      : '¡QUIETO AHÍ! ¡MANOS A LA ESPALDA!';
  officer.dialogueTimer = 4.0;

  if (mode === 'foot_subdue') {
    player.speed = 0;
  } else if (playerVeh) {
    playerVeh.speed = 0;
    playerVeh.lateralSpeed = 0;
    playerVeh.braking = true;
    playerVeh.handbraking = true;
  }

  return {
    mode,
    officerId: officer.id,
    vehicleId: playerVeh ? playerVeh.id : null,
    phase,
    elapsed: 0,
    phaseElapsed: 0,
    posePhase01: 0,
    doorOpenedSoundSent: false,
    completed: false,
    startPlayerX: lngToX(player.lng),
    startPlayerZ: latToZ(player.lat),
    startPlayerHeading: player.heading,
    officerStartX: lngToX(officer.lng),
    officerStartZ: latToZ(officer.lat),
  };
}

/**
 * Advances either an on-foot physical subdue takedown OR a vehicle door-open + pullout arrest.
 * Cancels cleanly if the arresting officer is incapacitated before completion.
 */
export function stepPoliceArrestSequence(
  seq: PoliceArrestSequenceState,
  player: PlayerState,
  vehicles: Vehicle[],
  peds: ReadonlyArray<Pedestrian>,
  dt: number,
  pushOutFn: PushOutPointFn = defaultPushOut,
  callbacks?: PoliceArrestCallbacks
): { done: boolean; aborted: boolean } {
  const officer = peds.find((p) => p.id === seq.officerId) ?? null;
  if (
    !officer ||
    officer.state === 'ko' ||
    (officer.hp ?? 130) <= 0 ||
    (officer.ragdoll && officer.ragdoll.phase !== 'none') ||
    player.hp <= 0
  ) {
    return { done: true, aborted: true };
  }

  seq.elapsed += dt;
  officer.state = 'combat';
  officer.equippedWeapon = 'unarmed';
  officer.combatMoveSpeed = 0;
  officer.fireCooldown = 1.5;

  if (seq.mode === 'foot_subdue') {
    const grabDur = 0.38;
    const subdueDur = 1.25;
    const totalDur = grabDur + subdueDur;

    const px = seq.startPlayerX;
    const pz = seq.startPlayerZ;
    const pFwdX = Math.cos(seq.startPlayerHeading);
    const pFwdZ = Math.sin(seq.startPlayerHeading);
    const holdCopX = px - pFwdX * 0.68;
    const holdCopZ = pz - pFwdZ * 0.68;

    player.speed = 0;

    if (seq.elapsed < grabDur) {
      const t = seq.elapsed / grabDur;
      const e = smoothstep(t);
      seq.phase = 'approach_grab';
      seq.phaseElapsed = seq.elapsed;
      seq.posePhase01 = t;

      const copX = lerp(seq.officerStartX, holdCopX, e);
      const copZ = lerp(seq.officerStartZ, holdCopZ, e);
      const copSafe = pushOutFn(copX, copZ, 0.42);
      const copLL = metersXZToLatLng(copSafe.x, copSafe.z);
      officer.lat = clamp(copLL.lat, CALDAS_URBAN_BOUNDS.south, CALDAS_URBAN_BOUNDS.north);
      officer.lng = clamp(copLL.lng, CALDAS_URBAN_BOUNDS.west, CALDAS_URBAN_BOUNDS.east);
      officer.heading = Math.atan2(pz - copSafe.z, px - copSafe.x);
      player.bustedProgress = Math.max(player.bustedProgress, lerp(0.15, 0.42, e));
      return { done: false, aborted: false };
    }

    if (seq.elapsed < totalDur) {
      const t = (seq.elapsed - grabDur) / subdueDur;
      const e = smoothstep(t);
      if (seq.phase !== 'subdue') {
        callbacks?.onSubdueStart?.();
      }
      seq.phase = 'subdue';
      seq.phaseElapsed = seq.elapsed - grabDur;
      seq.posePhase01 = t;

      const copSafe = pushOutFn(holdCopX, holdCopZ, 0.42);
      const copLL = metersXZToLatLng(copSafe.x, copSafe.z);
      officer.lat = clamp(copLL.lat, CALDAS_URBAN_BOUNDS.south, CALDAS_URBAN_BOUNDS.north);
      officer.lng = clamp(copLL.lng, CALDAS_URBAN_BOUNDS.west, CALDAS_URBAN_BOUNDS.east);
      officer.heading = seq.startPlayerHeading;

      player.heading = seq.startPlayerHeading;
      player.bustedProgress = lerp(0.42, 0.98, e);
      return { done: false, aborted: false };
    }

    seq.completed = true;
    seq.posePhase01 = 1;
    player.bustedProgress = 1;
    player.bustedDone = true;
    callbacks?.onComplete?.();
    return { done: true, aborted: false };
  }

  // --- VEHICLE PULLOUT ARREST ---
  const veh = findVehicleById(vehicles, seq.vehicleId);
  if (!veh) {
    return { done: true, aborted: true };
  }
  veh.speed = 0;
  veh.lateralSpeed = 0;
  veh.braking = true;
  veh.handbraking = true;

  const anchors = getExitVehicleAnchors(veh);
  const openDur = 0.48;
  const pullDur = 0.78;
  const subdueDur = 0.78;
  const tPullStart = openDur;
  const tSubdueStart = openDur + pullDur;
  const tTotal = tSubdueStart + subdueDur;

  const doorCopX = anchors.standX + anchors.leftX * 0.14 - anchors.fwdX * 0.22;
  const doorCopZ = anchors.standZ + anchors.leftZ * 0.14 - anchors.fwdZ * 0.22;
  const pullCopX = anchors.standX + anchors.leftX * 0.62 - anchors.fwdX * 0.12;
  const pullCopZ = anchors.standZ + anchors.leftZ * 0.62 - anchors.fwdZ * 0.12;

  if (seq.elapsed < tPullStart) {
    const t = seq.elapsed / openDur;
    const e = smoothstep(t);
    seq.phase = 'open_door';
    seq.phaseElapsed = seq.elapsed;
    seq.posePhase01 = t;

    if (veh.kind !== 'moto') {
      veh.doorOpenAngle = lerp(veh.doorOpenAngle ?? 0, 1.18, e);
      if (!seq.doorOpenedSoundSent) {
        seq.doorOpenedSoundSent = true;
        callbacks?.onDoorOpen?.(veh);
      }
    }

    const copX = lerp(seq.officerStartX, doorCopX, e);
    const copZ = lerp(seq.officerStartZ, doorCopZ, e);
    const copSafe = pushOutFn(copX, copZ, 0.42);
    const copLL = metersXZToLatLng(copSafe.x, copSafe.z);
    officer.lat = clamp(copLL.lat, CALDAS_URBAN_BOUNDS.south, CALDAS_URBAN_BOUNDS.north);
    officer.lng = clamp(copLL.lng, CALDAS_URBAN_BOUNDS.west, CALDAS_URBAN_BOUNDS.east);
    officer.heading = anchors.faceDoorHeading;

    player.lat = veh.lat;
    player.lng = veh.lng;
    player.heading = veh.heading;
    player.bustedProgress = Math.max(player.bustedProgress, lerp(0.15, 0.35, e));
    return { done: false, aborted: false };
  }

  if (seq.elapsed < tSubdueStart) {
    const t = (seq.elapsed - tPullStart) / pullDur;
    const e = smoothstep(t);
    seq.phase = 'pull_out';
    seq.phaseElapsed = seq.elapsed - tPullStart;
    seq.posePhase01 = t;

    if (player.vehicleId === veh.id) {
      player.vehicleId = null;
      veh.occupiedBy = 'none';
      if (veh.kind === 'police') {
        veh.maxSpeed = 47;
        veh.accel = 16.5;
        veh.turnRate = 3.1;
      }
    }
    if (veh.kind !== 'moto') {
      veh.doorOpenAngle = 1.18;
    }

    const copX = lerp(doorCopX, pullCopX, e);
    const copZ = lerp(doorCopZ, pullCopZ, e);
    const copSafe = pushOutFn(copX, copZ, 0.42);
    const copLL = metersXZToLatLng(copSafe.x, copSafe.z);
    officer.lat = clamp(copLL.lat, CALDAS_URBAN_BOUNDS.south, CALDAS_URBAN_BOUNDS.north);
    officer.lng = clamp(copLL.lng, CALDAS_URBAN_BOUNDS.west, CALDAS_URBAN_BOUNDS.east);
    officer.heading = anchors.faceDoorHeading;

    const px = lerp(anchors.seatX, anchors.standX, e);
    const pz = lerp(anchors.seatZ, anchors.standZ, e);
    const pSafe = pushOutFn(px, pz, 0.42);
    const pLL = metersXZToLatLng(pSafe.x, pSafe.z);
    player.lat = clamp(pLL.lat, CALDAS_URBAN_BOUNDS.south, CALDAS_URBAN_BOUNDS.north);
    player.lng = clamp(pLL.lng, CALDAS_URBAN_BOUNDS.west, CALDAS_URBAN_BOUNDS.east);
    player.heading = lerpAngle(veh.heading, anchors.outwardLeftHeading, e);
    player.speed = 0;
    player.bustedProgress = lerp(0.35, 0.72, e);
    return { done: false, aborted: false };
  }

  if (seq.elapsed < tTotal) {
    const t = (seq.elapsed - tSubdueStart) / subdueDur;
    const e = smoothstep(t);
    if (seq.phase !== 'subdue') {
      callbacks?.onSubdueStart?.();
    }
    seq.phase = 'subdue';
    seq.phaseElapsed = seq.elapsed - tSubdueStart;
    seq.posePhase01 = t;

    const holdX = anchors.standX + anchors.leftX * 0.25;
    const holdZ = anchors.standZ + anchors.leftZ * 0.25;
    const pSafe = pushOutFn(holdX, holdZ, 0.42);
    const pLL = metersXZToLatLng(pSafe.x, pSafe.z);
    player.lat = clamp(pLL.lat, CALDAS_URBAN_BOUNDS.south, CALDAS_URBAN_BOUNDS.north);
    player.lng = clamp(pLL.lng, CALDAS_URBAN_BOUNDS.west, CALDAS_URBAN_BOUNDS.east);
    player.heading = anchors.outwardLeftHeading;
    player.speed = 0;

    const copHoldX = pSafe.x - Math.cos(anchors.outwardLeftHeading) * 0.62;
    const copHoldZ = pSafe.z - Math.sin(anchors.outwardLeftHeading) * 0.62;
    const copSafe = pushOutFn(copHoldX, copHoldZ, 0.42);
    const copLL = metersXZToLatLng(copSafe.x, copSafe.z);
    officer.lat = clamp(copLL.lat, CALDAS_URBAN_BOUNDS.south, CALDAS_URBAN_BOUNDS.north);
    officer.lng = clamp(copLL.lng, CALDAS_URBAN_BOUNDS.west, CALDAS_URBAN_BOUNDS.east);
    officer.heading = anchors.outwardLeftHeading;

    player.bustedProgress = lerp(0.72, 0.98, e);
    return { done: false, aborted: false };
  }

  seq.completed = true;
  seq.posePhase01 = 1;
  player.bustedProgress = 1;
  player.bustedDone = true;
  callbacks?.onComplete?.();
  return { done: true, aborted: false };
}
