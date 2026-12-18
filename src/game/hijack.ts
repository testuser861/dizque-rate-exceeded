import {
  latToZ,
  lngToX,
  metersXZToLatLng,
  projectToSidewalkXZ,
} from './geo';
import { normalizeAngle, pushPointOutOfWorld, triggerCrimeAlert } from './physics';
import { triggerRagdoll } from './ragdollPhysics';
import type { Pedestrian, PlayerState, Vehicle } from './types';

export type HijackPhase =
  | 'approach'
  | 'force_door'
  | 'open_door'
  | 'pull_driver'
  | 'enter_seat'
  | 'close_door'
  | 'moto_mount';

export type HijackPoseKind =
  | 'walk'
  | 'force_door'
  | 'open_door'
  | 'pull_driver'
  | 'enter_seat'
  | 'moto_mount';

export interface EjectedDriverVisual {
  active: boolean;
  x: number;
  z: number;
  heading: number;
  pitchRad: number;
  flailPhase: number;
  role: 'citizen' | 'police';
  shirtColor: string;
  hairColor: string;
}

export interface HijackSequenceState {
  vehicleId: string;
  hadDriver: boolean;
  hadDeadDriver?: boolean;
  isMoto: boolean;
  phase: HijackPhase;
  elapsed: number;
  phaseElapsed: number;
  startX: number;
  startZ: number;
  startHeading: number;
  driverRole: 'citizen' | 'police';
  driverShirtColor: string;
  driverHairColor: string;
  ejectedSpawned: boolean;
  wantedApplied: boolean;
  doorSoundStep: number;
  pose: HijackPoseKind;
  posePhase01: number;
  playerAttachedToSeat: boolean;
  ejectedDriver: EjectedDriverVisual | null;
  skipApproach?: boolean;
}

export interface HijackCallbacks {
  onDoorForce?: (v: Vehicle, yankIndex: number) => void;
  onDoorOpen?: (v: Vehicle, forced: boolean) => void;
  onDoorClose?: (v: Vehicle) => void;
  onOwnerEjected?: (v: Vehicle, ped: Pedestrian) => void;
  onComplete?: (v: Vehicle, hadDriver: boolean) => void;
}

const DRIVER_SHIRTS = ['#334155', '#0284c7', '#b45309', '#475569', '#0f766e'];
const DRIVER_HAIRS = ['#111827', '#3f2e21', '#27272a'];
const EJECT_QUOTES = [
  '¡Ey, ese carro es mío!',
  '¡Auxilio, me bajaron del carro!',
  '¡Ladrón! ¡Policía!',
];
const POLICE_EJECT_QUOTES = [
  '¡Alto ahí! ¡Está robando una patrulla!',
  '¡Central, sujeto robando vehículo oficial!',
];

let ejectedPedCounter = 1;

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * Math.max(0, Math.min(1, t));
}

function lerpAngle(a: number, b: number, t: number): number {
  return normalizeAngle(a + normalizeAngle(b - a) * Math.max(0, Math.min(1, t)));
}

export function getVehicleAnchors(v: Vehicle) {
  const vx = lngToX(v.lng);
  const vz = latToZ(v.lat);
  const fwdX = Math.cos(v.heading);
  const fwdZ = Math.sin(v.heading);
  // Vehicle local -Z is the left/driver side
  const leftX = Math.sin(v.heading);
  const leftZ = -Math.cos(v.heading);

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

  return {
    vx,
    vz,
    fwdX,
    fwdZ,
    leftX,
    leftZ,
    standX: vx + fwdX * standLocalX + leftX * standLat,
    standZ: vz + fwdZ * standLocalX + leftZ * standLat,
    seatX: vx + fwdX * seatLocalX + leftX * seatLat,
    seatZ: vz + fwdZ * seatLocalX + leftZ * seatLat,
    seatLat,
    standLat,
    faceDoorHeading: Math.atan2(-leftZ, -leftX),
  };
}

export function startHijackSequence(
  player: PlayerState,
  vehicle: Vehicle,
  rng: () => number = Math.random,
  opts?: { skipApproach?: boolean }
): HijackSequenceState | null {
  if (
    vehicle.hp <= 0 ||
    vehicle.onFire ||
    vehicle.exploded ||
    vehicle.waterDamaged ||
    player.hp <= 0 ||
    player.vehicleId !== null ||
    (player.ragdoll && player.ragdoll.phase !== 'none') ||
    (player.euphoria && player.euphoria.phase !== 'none') ||
    (player.knockTimer ?? 0) > 0
  ) {
    return null;
  }
  const hadDriver = vehicle.occupiedBy === 'npc';
  const isMoto = vehicle.kind === 'moto';
  const hadDeadDriver = !hadDriver && Boolean(vehicle.driverDead) && !isMoto;
  const driverRole: 'citizen' | 'police' = vehicle.kind === 'police' ? 'police' : 'citizen';

  // Immediately brake target vehicle so an intercepted car halts smoothly beside player
  vehicle.coastingDriverless = false;
  vehicle.motoUnbalanced = false;
  vehicle.speed *= 0.25;
  vehicle.lateralSpeed = 0;
  vehicle.yawVel = 0;
  vehicle.impactStunTimer = 0;
  vehicle.braking = true;
  vehicle.aiWaitTimer = 99;
  if (!isMoto) {
    vehicle.doorOpenAngle = 0;
  }

  return {
    vehicleId: vehicle.id,
    hadDriver,
    hadDeadDriver,
    isMoto,
    phase: opts?.skipApproach
      ? isMoto
        ? hadDriver
          ? 'pull_driver'
          : 'moto_mount'
        : hadDriver || hadDeadDriver
        ? 'open_door'
        : 'force_door'
      : 'approach',
    elapsed: 0,
    phaseElapsed: 0,
    startX: lngToX(player.lng),
    startZ: latToZ(player.lat),
    startHeading: player.heading,
    driverRole,
    driverShirtColor:
      driverRole === 'police'
        ? '#15803d'
        : DRIVER_SHIRTS[Math.floor(rng() * DRIVER_SHIRTS.length)],
    driverHairColor: DRIVER_HAIRS[Math.floor(rng() * DRIVER_HAIRS.length)],
    ejectedSpawned: false,
    wantedApplied: false,
    doorSoundStep: 0,
    pose: opts?.skipApproach
      ? isMoto
        ? hadDriver
          ? 'pull_driver'
          : 'moto_mount'
        : hadDriver || hadDeadDriver
        ? 'open_door'
        : 'force_door'
      : 'walk',
    posePhase01: 0,
    playerAttachedToSeat: false,
    ejectedDriver: null,
    skipApproach: Boolean(opts?.skipApproach),
  };
}

function spawnEjectedDriverPed(
  seq: HijackSequenceState,
  v: Vehicle,
  peds: Pedestrian[],
  exX: number,
  exZ: number
): Pedestrian {
  const safe = pushPointOutOfWorld(exX, exZ, 0.52);
  const sw = projectToSidewalkXZ(safe.x, safe.z, 1);
  const ll = metersXZToLatLng(safe.x, safe.z);
  const idNum = ejectedPedCounter++;
  const quotes = seq.driverRole === 'police' ? POLICE_EJECT_QUOTES : EJECT_QUOTES;
  const isDeadBody = Boolean(seq.hadDeadDriver);
  const outHeading = Math.atan2(exZ - latToZ(v.lat), exX - lngToX(v.lng));
  const ped: Pedestrian = {
    id: `ped-ejected-${idNum}`,
    lat: ll.lat,
    lng: ll.lng,
    heading: outHeading,
    speed: isDeadBody ? 0 : seq.driverRole === 'police' ? 2.4 : 1.95,
    walkSpeed: seq.driverRole === 'police' ? 1.85 : 1.65,
    shirtColor: seq.driverShirtColor,
    hairColor: seq.driverHairColor,
    role: seq.driverRole,
    state: isDeadBody ? 'ko' : 'flee',
    koTimer: isDeadBody ? 999 : 0,
    walkPhase: 0,
    hitFlash: 0,
    hp: isDeadBody ? 0 : 80,
    maxHp: 80,
    targetNodeId: v.aiTargetNodeId,
    prevNodeId: v.aiPrevNodeId,
    sidewalkSide: sw.side,
    dialogueText: isDeadBody ? null : quotes[idNum % quotes.length],
    dialogueKind: seq.driverRole === 'police' ? 'police' : 'danger',
    dialogueTimer: isDeadBody ? 0 : 5.0,
  };
  if (isDeadBody) {
    const outX = Math.cos(outHeading);
    const outZ = Math.sin(outHeading);
    triggerRagdoll(ped, {
      vx: outX * 1.4,
      vy: 0.4,
      vz: outZ * 1.4,
      spinRate: 1.5,
      impactZone: 'chest',
      impactDirX: outX,
      impactDirY: 0,
      impactDirZ: outZ,
      impactStrength: 1.8,
      startVertY: 0.12,
      holdDurationSec: 999,
      alive: false,
    });
  }
  peds.push(ped);
  return ped;
}

/**
 * Advances the deterministic hijack / door-forcing animation sequence by dt seconds.
 * Returns `{ done: boolean }` — when `true`, the player now controls `vehicle`.
 */
export function stepHijackSequence(
  seq: HijackSequenceState,
  player: PlayerState,
  vehicle: Vehicle | null,
  peds: Pedestrian[],
  dt: number,
  callbacks?: HijackCallbacks
): { done: boolean; aborted: boolean } {
  if (!vehicle || vehicle.hp <= 0) {
    player.speed = 0;
    return { done: true, aborted: true };
  }

  // Smoothly brake vehicle to standstill while player hijacks/boards
  vehicle.speed *= Math.exp(-10 * dt);
  if (Math.abs(vehicle.speed) < 0.08) vehicle.speed = 0;
  vehicle.lateralSpeed = 0;
  vehicle.braking = true;

  seq.elapsed += dt;
  const anchors = getVehicleAnchors(vehicle);
  const settleT = seq.skipApproach ? Math.min(1, seq.elapsed / 0.12) : 1;
  const settledStandX = lerp(seq.startX, anchors.standX, settleT);
  const settledStandZ = lerp(seq.startZ, anchors.standZ, settleT);
  const settledStandHeading = lerpAngle(seq.startHeading, anchors.faceDoorHeading, settleT);

  if (seq.isMoto) {
    const approachDur = seq.skipApproach ? 0 : 0.2;
    const pullDur = seq.hadDriver ? 0.5 : 0;
    const mountDur = 0.36;
    const totalDur = approachDur + pullDur + mountDur;

    if (seq.elapsed < approachDur) {
      const t = seq.elapsed / approachDur;
      seq.phase = 'approach';
      seq.phaseElapsed = seq.elapsed;
      seq.pose = 'walk';
      seq.posePhase01 = t;
      const px = lerp(seq.startX, anchors.standX, t);
      const pz = lerp(seq.startZ, anchors.standZ, t);
      const ll = metersXZToLatLng(px, pz);
      player.lat = ll.lat;
      player.lng = ll.lng;
      player.heading = lerpAngle(seq.startHeading, anchors.faceDoorHeading, t);
      player.speed = 3.2;
      player.walkPhase += dt * 10;
      return { done: false, aborted: false };
    }

    if (seq.hadDriver && seq.elapsed < approachDur + pullDur) {
      const t = (seq.elapsed - approachDur) / pullDur;
      seq.phase = 'pull_driver';
      seq.phaseElapsed = seq.elapsed - approachDur;
      seq.pose = 'pull_driver';
      seq.posePhase01 = t;

      if (vehicle.occupiedBy === 'npc') {
        vehicle.occupiedBy = 'none';
      }
      if (!seq.wantedApplied) {
        seq.wantedApplied = true;
        triggerCrimeAlert(player, vehicle.lat, vehicle.lng, 1, 1);
      }

      const ll = metersXZToLatLng(settledStandX, settledStandZ);
      player.lat = ll.lat;
      player.lng = ll.lng;
      player.heading = settledStandHeading;

      const ejectLat = lerp(0, anchors.standLat + 0.9, t);
      const exX = anchors.vx - anchors.fwdX * (0.2 + 0.7 * t) + anchors.leftX * ejectLat;
      const exZ = anchors.vz - anchors.fwdZ * (0.2 + 0.7 * t) + anchors.leftZ * ejectLat;

      if (t >= 0.9 && !seq.ejectedSpawned) {
        seq.ejectedSpawned = true;
        seq.ejectedDriver = null;
        const spawned = spawnEjectedDriverPed(seq, vehicle, peds, exX, exZ);
        callbacks?.onOwnerEjected?.(vehicle, spawned);
      } else if (!seq.ejectedSpawned) {
        seq.ejectedDriver = {
          active: true,
          x: exX,
          z: exZ,
          heading: normalizeAngle(vehicle.heading - t * 1.4),
          pitchRad: Math.sin(t * Math.PI) * 0.36,
          flailPhase: t * 10,
          role: seq.driverRole,
          shirtColor: seq.driverShirtColor,
          hairColor: seq.driverHairColor,
        };
      }
      return { done: false, aborted: false };
    }

    if (seq.hadDriver && !seq.ejectedSpawned) {
      seq.ejectedSpawned = true;
      seq.ejectedDriver = null;
      const exX = anchors.standX + anchors.leftX * 0.9;
      const exZ = anchors.standZ + anchors.leftZ * 0.9;
      const spawned = spawnEjectedDriverPed(seq, vehicle, peds, exX, exZ);
      callbacks?.onOwnerEjected?.(vehicle, spawned);
    }

    const mountStart = approachDur + pullDur;
    if (seq.elapsed < totalDur) {
      const t = (seq.elapsed - mountStart) / mountDur;
      seq.phase = 'moto_mount';
      seq.phaseElapsed = seq.elapsed - mountStart;
      seq.pose = 'moto_mount';
      seq.posePhase01 = t;
      if (vehicle.fallen && vehicle.fallAngle) {
        vehicle.fallAngle *= Math.max(0, 1 - t * 1.15);
      }
      const mountOriginX = seq.skipApproach && !seq.hadDriver ? seq.startX : anchors.standX;
      const mountOriginZ = seq.skipApproach && !seq.hadDriver ? seq.startZ : anchors.standZ;
      const mountOriginHeading = seq.skipApproach && !seq.hadDriver ? seq.startHeading : anchors.faceDoorHeading;
      const px = lerp(mountOriginX, anchors.seatX, t);
      const pz = lerp(mountOriginZ, anchors.seatZ, t);
      const ll = metersXZToLatLng(px, pz);
      player.lat = ll.lat;
      player.lng = ll.lng;
      player.heading = lerpAngle(mountOriginHeading, vehicle.heading, t);
      return { done: false, aborted: false };
    }

    // Complete moto boarding (uprights a fallen motorcycle cleanly)
    vehicle.fallen = false;
    vehicle.fallAngle = 0;
    vehicle.fallAngularVel = 0;
    vehicle.fallSide = undefined;
    vehicle.bodyPitch = 0;
    vehicle.bodyRoll = 0;
    vehicle.pitchVel = 0;
    vehicle.rollVel = 0;
    vehicle.coastingDriverless = false;
    vehicle.motoUnbalanced = false;
    vehicle.driverDead = false;
    vehicle.yawVel = 0;
    vehicle.impactStunTimer = 0;
    vehicle.occupiedBy = 'player';
    player.vehicleId = vehicle.id;
    player.lat = vehicle.lat;
    player.lng = vehicle.lng;
    player.heading = vehicle.heading;
    player.speed = 0;
    seq.playerAttachedToSeat = true;
    callbacks?.onComplete?.(vehicle, seq.hadDriver);
    return { done: true, aborted: false };
  }

  // --- CAR / SUV / POLICE / CHIVA SEQUENCES ---
  const approachDur = seq.skipApproach ? 0 : 0.22;
  if (seq.elapsed < approachDur) {
    const t = seq.elapsed / approachDur;
    seq.phase = 'approach';
    seq.phaseElapsed = seq.elapsed;
    seq.pose = 'walk';
    seq.posePhase01 = t;
    vehicle.doorOpenAngle = 0;
    const px = lerp(seq.startX, anchors.standX, t);
    const pz = lerp(seq.startZ, anchors.standZ, t);
    const ll = metersXZToLatLng(px, pz);
    player.lat = ll.lat;
    player.lng = ll.lng;
    player.heading = lerpAngle(seq.startHeading, anchors.faceDoorHeading, t);
    player.speed = 3.2;
    player.walkPhase += dt * 10;
    return { done: false, aborted: false };
  }

  if (seq.hadDriver || seq.hadDeadDriver) {
    // OCCUPIED CAR (or dead driver slump): Open door -> Pull occupant out -> Enter seat -> Close door
    const tOpenStart = approachDur;
    const openDur = 0.22;
    const tPullStart = tOpenStart + openDur;
    const pullDur = 0.6;
    const tEnterStart = tPullStart + pullDur;
    const enterDur = 0.32;
    const tCloseStart = tEnterStart + enterDur;
    const closeDur = 0.2;
    const tTotal = tCloseStart + closeDur;

    if (seq.elapsed < tPullStart) {
      const t = (seq.elapsed - tOpenStart) / openDur;
      seq.phase = 'open_door';
      seq.phaseElapsed = seq.elapsed - tOpenStart;
      seq.pose = 'open_door';
      seq.posePhase01 = t;
      vehicle.doorOpenAngle = lerp(0, 1.15, t);
      if (seq.doorSoundStep < 1) {
        seq.doorSoundStep = 1;
        callbacks?.onDoorOpen?.(vehicle, false);
      }
      const ll = metersXZToLatLng(settledStandX, settledStandZ);
      player.lat = ll.lat;
      player.lng = ll.lng;
      player.heading = settledStandHeading;
      return { done: false, aborted: false };
    }

    if (seq.elapsed < tEnterStart) {
      const t = (seq.elapsed - tPullStart) / pullDur;
      seq.phase = 'pull_driver';
      seq.phaseElapsed = seq.elapsed - tPullStart;
      seq.pose = 'pull_driver';
      seq.posePhase01 = t;
      vehicle.doorOpenAngle = 1.15;
      if (vehicle.occupiedBy === 'npc') {
        vehicle.occupiedBy = 'none';
      }
      vehicle.driverDead = false;
      if (!seq.wantedApplied && seq.hadDriver) {
        seq.wantedApplied = true;
        const bump = vehicle.kind === 'police' ? 2 : 1;
        triggerCrimeAlert(player, vehicle.lat, vehicle.lng, bump, 1);
      }

      // Protagonist leans back as they drag owner out
      const pullStepBack = Math.sin(t * Math.PI) * 0.24;
      const px = anchors.standX + anchors.leftX * pullStepBack;
      const pz = anchors.standZ + anchors.leftZ * pullStepBack;
      const ll = metersXZToLatLng(px, pz);
      player.lat = ll.lat;
      player.lng = ll.lng;
      player.heading = anchors.faceDoorHeading;

      // Ejected owner slides out of driver seat onto road/sidewalk behind the open door
      const ejectLat = lerp(anchors.seatLat, anchors.standLat + 0.95, t);
      const ejectBack = t * 0.95;
      const exX = anchors.vx + anchors.fwdX * (-0.1 - ejectBack) + anchors.leftX * ejectLat;
      const exZ = anchors.vz + anchors.fwdZ * (-0.1 - ejectBack) + anchors.leftZ * ejectLat;

      if (t >= 0.88 && !seq.ejectedSpawned) {
        seq.ejectedSpawned = true;
        seq.ejectedDriver = null;
        const spawned = spawnEjectedDriverPed(seq, vehicle, peds, exX, exZ);
        callbacks?.onOwnerEjected?.(vehicle, spawned);
      } else if (!seq.ejectedSpawned) {
        seq.ejectedDriver = {
          active: true,
          x: exX,
          z: exZ,
          heading: normalizeAngle(vehicle.heading - t * 1.65),
          pitchRad: Math.sin(t * Math.PI) * 0.44,
          flailPhase: t * 11,
          role: seq.driverRole,
          shirtColor: seq.driverShirtColor,
          hairColor: seq.driverHairColor,
        };
      }
      return { done: false, aborted: false };
    }

    if (!seq.ejectedSpawned) {
      seq.ejectedSpawned = true;
      seq.ejectedDriver = null;
      const exX = anchors.standX - anchors.fwdX * 0.9 + anchors.leftX * 0.95;
      const exZ = anchors.standZ - anchors.fwdZ * 0.9 + anchors.leftZ * 0.95;
      const spawned = spawnEjectedDriverPed(seq, vehicle, peds, exX, exZ);
      callbacks?.onOwnerEjected?.(vehicle, spawned);
    }

    if (seq.elapsed < tCloseStart) {
      const t = (seq.elapsed - tEnterStart) / enterDur;
      seq.phase = 'enter_seat';
      seq.phaseElapsed = seq.elapsed - tEnterStart;
      seq.pose = 'enter_seat';
      seq.posePhase01 = t;
      vehicle.doorOpenAngle = 1.15;
      const px = lerp(anchors.standX, anchors.seatX, t);
      const pz = lerp(anchors.standZ, anchors.seatZ, t);
      const ll = metersXZToLatLng(px, pz);
      player.lat = ll.lat;
      player.lng = ll.lng;
      player.heading = lerpAngle(anchors.faceDoorHeading, vehicle.heading, t);
      return { done: false, aborted: false };
    }

    if (seq.elapsed < tTotal) {
      const t = (seq.elapsed - tCloseStart) / closeDur;
      seq.phase = 'close_door';
      seq.phaseElapsed = seq.elapsed - tCloseStart;
      seq.pose = 'enter_seat';
      seq.posePhase01 = 1;
      seq.playerAttachedToSeat = true;
      vehicle.doorOpenAngle = lerp(1.15, 0, t);
      if (seq.doorSoundStep < 2) {
        seq.doorSoundStep = 2;
        callbacks?.onDoorClose?.(vehicle);
      }
      player.lat = vehicle.lat;
      player.lng = vehicle.lng;
      player.heading = vehicle.heading;
      return { done: false, aborted: false };
    }

    vehicle.doorOpenAngle = 0;
    vehicle.driverDead = false;
    vehicle.coastingDriverless = false;
    vehicle.motoUnbalanced = false;
    vehicle.occupiedBy = 'player';
    if (vehicle.kind === 'police') {
      vehicle.sirenOn = true;
      vehicle.maxSpeed = 36;
      vehicle.accel = 10.4;
      vehicle.turnRate = 2.6;
    }
    player.vehicleId = vehicle.id;
    player.lat = vehicle.lat;
    player.lng = vehicle.lng;
    player.heading = vehicle.heading;
    player.speed = 0;
    seq.playerAttachedToSeat = true;
    callbacks?.onComplete?.(vehicle, seq.hadDriver);
    return { done: true, aborted: false };
  }

  // PARKED / UNOCCUPIED CAR: Force locked door (3 yanks + rattling door) -> Pop open -> Enter seat -> Close door
  const tForceStart = approachDur;
  const forceDur = 0.8;
  const tOpenStart = tForceStart + forceDur;
  const openDur = 0.22;
  const tEnterStart = tOpenStart + openDur;
  const enterDur = 0.28;
  const tCloseStart = tEnterStart + enterDur;
  const closeDur = 0.18;
  const tTotal = tCloseStart + closeDur;

  if (seq.elapsed < tOpenStart) {
    const t = (seq.elapsed - tForceStart) / forceDur;
    seq.phase = 'force_door';
    seq.phaseElapsed = seq.elapsed - tForceStart;
    seq.pose = 'force_door';
    seq.posePhase01 = t;

    const yankCycle = t * 3;
    const yankIdx = Math.min(2, Math.floor(yankCycle)) + 1;
    const yankWave = Math.max(0, Math.sin(yankCycle * Math.PI));
    vehicle.doorOpenAngle = 0.02 + Math.pow(yankWave, 1.4) * 0.095;
    vehicle.rollAngle = -yankWave * 0.045;
    if (seq.doorSoundStep < yankIdx) {
      seq.doorSoundStep = yankIdx;
      callbacks?.onDoorForce?.(vehicle, yankIdx);
    }

    const braceBack = yankWave * 0.08;
    const px = settledStandX + anchors.leftX * braceBack;
    const pz = settledStandZ + anchors.leftZ * braceBack;
    const ll = metersXZToLatLng(px, pz);
    player.lat = ll.lat;
    player.lng = ll.lng;
    player.heading = settledStandHeading;
    return { done: false, aborted: false };
  }

  if (seq.elapsed < tEnterStart) {
    const t = (seq.elapsed - tOpenStart) / openDur;
    seq.phase = 'open_door';
    seq.phaseElapsed = seq.elapsed - tOpenStart;
    seq.pose = 'open_door';
    seq.posePhase01 = t;
    vehicle.doorOpenAngle = lerp(0.08, 1.15, t);
    vehicle.rollAngle = 0;
    if (seq.doorSoundStep < 4) {
      seq.doorSoundStep = 4;
      callbacks?.onDoorOpen?.(vehicle, true);
    }
    const ll = metersXZToLatLng(anchors.standX, anchors.standZ);
    player.lat = ll.lat;
    player.lng = ll.lng;
    player.heading = anchors.faceDoorHeading;
    return { done: false, aborted: false };
  }

  if (seq.elapsed < tCloseStart) {
    const t = (seq.elapsed - tEnterStart) / enterDur;
    seq.phase = 'enter_seat';
    seq.phaseElapsed = seq.elapsed - tEnterStart;
    seq.pose = 'enter_seat';
    seq.posePhase01 = t;
    vehicle.doorOpenAngle = 1.15;
    const px = lerp(anchors.standX, anchors.seatX, t);
    const pz = lerp(anchors.standZ, anchors.seatZ, t);
    const ll = metersXZToLatLng(px, pz);
    player.lat = ll.lat;
    player.lng = ll.lng;
    player.heading = lerpAngle(anchors.faceDoorHeading, vehicle.heading, t);
    return { done: false, aborted: false };
  }

  if (seq.elapsed < tTotal) {
    const t = (seq.elapsed - tCloseStart) / closeDur;
    seq.phase = 'close_door';
    seq.phaseElapsed = seq.elapsed - tCloseStart;
    seq.pose = 'enter_seat';
    seq.posePhase01 = 1;
    seq.playerAttachedToSeat = true;
    vehicle.doorOpenAngle = lerp(1.15, 0, t);
    if (seq.doorSoundStep < 5) {
      seq.doorSoundStep = 5;
      callbacks?.onDoorClose?.(vehicle);
    }
    player.lat = vehicle.lat;
    player.lng = vehicle.lng;
    player.heading = vehicle.heading;
    return { done: false, aborted: false };
  }

  vehicle.doorOpenAngle = 0;
  vehicle.occupiedBy = 'player';
  if (vehicle.kind === 'police') {
    vehicle.sirenOn = true;
    vehicle.maxSpeed = 36;
    vehicle.accel = 10.4;
    vehicle.turnRate = 2.6;
  }
  player.vehicleId = vehicle.id;
  player.lat = vehicle.lat;
  player.lng = vehicle.lng;
  player.heading = vehicle.heading;
  player.speed = 0;
  seq.playerAttachedToSeat = true;
  callbacks?.onComplete?.(vehicle, false);
  return { done: true, aborted: false };
}
