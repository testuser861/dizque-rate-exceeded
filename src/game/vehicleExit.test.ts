import test from 'node:test';
import assert from 'node:assert/strict';

import {
  CALDAS_URBAN_BOUNDS,
  groundHeightAtXZ,
  latToZ,
  lngToX,
  metersXZToLatLng,
} from './geo';
import { startHijackSequence, stepHijackSequence } from './hijack';
import {
  exitVehicle,
  pushPointOutOfWorld,
  resolveCollisions,
  stepPlayerOnFoot,
  stepTrafficAI,
} from './physics';
import { RN_HEAD, RN_PELVIS } from './ragdollPhysics';
import type { InputSnapshot, Pedestrian, Vehicle } from './types';
import {
  MOVING_EXIT_MIN_SPEED,
  startVehicleExit,
  stepVehicleExitSequence,
} from './vehicleExit';
import { applyWeaponShotImpact, castWeaponRay } from './weapons';
import { createInitialPlayer, createInitialVehicles } from './worldInit';

const IDLE_INPUT: InputSnapshot = {
  up: false,
  down: false,
  left: false,
  right: false,
  sprintOrBrake: false,
  sprint: false,
  handbrake: false,
  jumpJustPressed: false,
  interactJustPressed: false,
  honkJustPressed: false,
  missionJustPressed: false,
};

function placeEntity(entity: { lat: number; lng: number }, x: number, z: number): void {
  const ll = metersXZToLatLng(x, z);
  entity.lat = ll.lat;
  entity.lng = ll.lng;
}

function makeTestVehicle(
  baseList: Vehicle[],
  kind: Vehicle['kind'],
  id: string,
  x: number,
  z: number,
  heading = 0,
  speed = 0,
  occupiedBy: Vehicle['occupiedBy'] = 'player'
): Vehicle {
  const template = baseList.find((v) => v.kind === kind)!;
  const v: Vehicle = {
    ...template,
    id,
    heading,
    speed,
    lateralSpeed: 0,
    steerAngle: 0,
    pitchImpulse: 0,
    rollAngle: 0,
    yawVel: 0,
    occupiedBy,
    driverHp: kind === 'police' ? 110 : 80,
    hp: template.maxHp,
    fallen: false,
    fallAngle: 0,
    fallAngularVel: 0,
    fallSide: undefined,
    coastingDriverless: false,
    motoUnbalanced: false,
    driverDead: false,
    doorOpenAngle: 0,
    braking: false,
    handbraking: false,
    reversing: false,
  };
  placeEntity(v, x, z);
  return v;
}

test('stationary car animated exit runs open_door -> exit_seat -> close_door smoothly without ragdoll', () => {
  const player = createInitialPlayer();
  const baseVehs = createInitialVehicles();
  const sedan = makeTestVehicle(baseVehs, 'sedan', 'veh-exit-sedan-static', 20, -36, 0, 0, 'player');
  player.vehicleId = sedan.id;
  player.lat = sedan.lat;
  player.lng = sedan.lng;
  player.heading = sedan.heading;

  const res = startVehicleExit(player, sedan, { pushOutFn: pushPointOutOfWorld });
  assert.equal(res.mode, 'animated');
  assert.ok(res.sequence);
  assert.equal(player.vehicleId, null);

  const phasesSeen = new Set<string>();
  let doorOpened = false;
  let doorClosed = false;
  let maxDoorAngle = 0;

  for (let i = 0; i < 60; i++) {
    const stepRes = stepVehicleExitSequence(
      res.sequence!,
      player,
      sedan,
      0.025,
      pushPointOutOfWorld,
      {
        onDoorOpen: () => {
          doorOpened = true;
        },
        onDoorClose: () => {
          doorClosed = true;
        },
      }
    );
    phasesSeen.add(res.sequence!.phase);
    maxDoorAngle = Math.max(maxDoorAngle, sedan.doorOpenAngle ?? 0);
    assert.ok(!player.ragdoll || player.ragdoll.phase === 'none', 'Stationary exit must not trigger ragdoll');
    if (stepRes.done) break;
  }

  assert.equal(phasesSeen.has('open_door'), true);
  assert.equal(phasesSeen.has('exit_seat'), true);
  assert.equal(phasesSeen.has('close_door'), true);
  assert.equal(doorOpened, true);
  assert.equal(doorClosed, true);
  assert.ok(maxDoorAngle > 1.0, 'Door swings wide during stationary exit');
  assert.equal(sedan.doorOpenAngle, 0, 'Door shuts cleanly at end of stationary exit');

  // Verify protagonist landed cleanly beside left door (vehicle local -Z for heading=0 -> z < -36)
  const px = lngToX(player.lng);
  const pz = latToZ(player.lat);
  const vx = lngToX(sedan.lng);
  const vz = latToZ(sedan.lat);
  assert.ok(pz < vz - 0.8, 'Player exited onto left driver-side pavement');
  assert.ok(Math.hypot(px - vx, pz - vz) < 3.0);
});

test('stationary motorcycle animated dismount leaves kickstand bike upright without ragdoll', () => {
  const player = createInitialPlayer();
  const baseVehs = createInitialVehicles();
  const moto = makeTestVehicle(baseVehs, 'moto', 'veh-exit-moto-static', 20, -36, 0, 0, 'player');
  player.vehicleId = moto.id;
  player.lat = moto.lat;
  player.lng = moto.lng;
  player.heading = moto.heading;

  const res = startVehicleExit(player, moto, { pushOutFn: pushPointOutOfWorld });
  assert.equal(res.mode, 'animated');
  assert.ok(res.sequence);
  assert.equal(res.sequence!.isMoto, true);

  let done = false;
  for (let i = 0; i < 40; i++) {
    const stepRes = stepVehicleExitSequence(res.sequence!, player, moto, 0.025, pushPointOutOfWorld);
    stepTrafficAI([moto], player, 1.0, 0.025, i * 0.025);
    assert.ok(!player.ragdoll || player.ragdoll.phase === 'none');
    if (stepRes.done) {
      done = true;
      break;
    }
  }

  assert.equal(done, true);
  assert.equal(moto.fallen, false, 'Parked motorcycle remains upright on kickstand after stationary dismount');
  assert.equal(Boolean(moto.motoUnbalanced), false);
});

test('exiting a moving car launches Verlet ragdoll roll while car preserves momentum and coasts driverless', () => {
  const player = createInitialPlayer();
  const baseVehs = createInitialVehicles();
  const sedan = makeTestVehicle(baseVehs, 'sedan', 'veh-bail-sedan', -10, -36, 0, 22, 'player');
  player.vehicleId = sedan.id;
  player.lat = sedan.lat;
  player.lng = sedan.lng;
  player.heading = sedan.heading;
  player.hp = 100;

  const startCarX = lngToX(sedan.lng);
  const res = startVehicleExit(player, sedan, { pushOutFn: pushPointOutOfWorld });
  assert.equal(res.mode, 'ragdoll_bail');
  assert.equal(player.vehicleId, null);
  assert.equal(sedan.occupiedBy, 'none');
  assert.equal(sedan.coastingDriverless, true);
  assert.equal(sedan.speed, 22, 'Car must retain its exact forward momentum at exit');
  assert.ok((sedan.doorOpenAngle ?? 0) > 0.9, 'Car door swings open during high-speed bailout');

  assert.ok(player.ragdoll && player.ragdoll.phase === 'ragdoll', 'Moving exit uses Verlet ragdoll');
  // Check ragdoll initial velocity carries forward car momentum & rotational pitch rate
  const pos = player.ragdoll!.pos;
  const prev = player.ragdoll!.prev;
  const pelVx = (pos[RN_PELVIS * 3] - prev[RN_PELVIS * 3]) * 60;
  const headVx = (pos[RN_HEAD * 3] - prev[RN_HEAD * 3]) * 60;
  assert.ok(pelVx > 12, `Expected forward ragdoll pelvis velocity > 12 m/s, got ${pelVx.toFixed(2)}`);
  assert.ok(
    headVx !== pelVx,
    'Expected forward shoulder-roll angular velocity across head vs pelvis nodes'
  );

  // Simulate 4.5s of pure physics (car coasting + player rolling & recovering)
  let recoveredToFoot = false;
  for (let i = 0; i < 270; i++) {
    const dt = 1 / 60;
    stepPlayerOnFoot(player, IDLE_INPUT, dt, CALDAS_URBAN_BOUNDS, 0, undefined, [sedan]);
    stepTrafficAI([sedan], player, 1.0, dt, i * dt);
    resolveCollisions([sedan], player, [], dt);
    if ((player.ragdoll?.phase as string | undefined) === 'none' && i > 20) {
      recoveredToFoot = true;
    }
  }

  const endCarX = lngToX(sedan.lng);
  const carCoastDist = endCarX - startCarX;
  assert.ok(
    carCoastDist > 18,
    `Coasting car should travel naturally on momentum (>18m), traveled ${carCoastDist.toFixed(2)}m`
  );
  assert.ok(sedan.speed < 22 && sedan.speed >= 0, 'Coasting car decelerates smoothly via rolling drag');
  assert.equal(recoveredToFoot, true, 'Surviving player recovers cleanly from bail-out ragdoll roll');
});

test('exiting a moving motorcycle triggers ragdoll roll AND riderless bike coasts forward before losing balance and falling', () => {
  const player = createInitialPlayer();
  const baseVehs = createInitialVehicles();
  const moto = makeTestVehicle(baseVehs, 'moto', 'veh-bail-moto', 20, -36, 0, 20, 'player');
  const parkedMoto = makeTestVehicle(baseVehs, 'moto', 'veh-parked-moto', 20, -44, 0, 0, 'none');
  player.vehicleId = moto.id;
  player.lat = moto.lat;
  player.lng = moto.lng;
  player.heading = moto.heading;
  player.hp = 100;

  assert.ok(MOVING_EXIT_MIN_SPEED > 3 && MOVING_EXIT_MIN_SPEED < 10);

  const startMotoX = lngToX(moto.lng);
  // Use public exitVehicle() helper too to confirm backward-compatible wrapper preserves moving bail behavior
  exitVehicle(player, [moto, parkedMoto]);

  assert.equal(player.vehicleId, null);
  assert.equal(moto.occupiedBy, 'none');
  assert.equal(moto.speed, 20, 'Riderless moving motorcycle preserves full pre-exit forward speed');
  assert.equal(moto.motoUnbalanced, true);
  assert.ok(player.ragdoll && player.ragdoll.phase === 'ragdoll', 'Moving moto bail triggers Verlet ragdoll');

  let fallStep = -1;
  let rollAngleAtHalfSec = 0;
  for (let i = 0; i < 360; i++) {
    const dt = 1 / 60;
    stepPlayerOnFoot(player, IDLE_INPUT, dt, CALDAS_URBAN_BOUNDS, 0, undefined, [moto, parkedMoto]);
    stepTrafficAI([moto, parkedMoto], player, 1.0, dt, i * dt);
    resolveCollisions([moto, parkedMoto], player, [], dt);
    if (i === 30) {
      rollAngleAtHalfSec = Math.abs(moto.rollAngle ?? 0);
    }
    if (moto.fallen && fallStep === -1) {
      fallStep = i;
    }
  }

  const motoTravelDist = lngToX(moto.lng) - startMotoX;
  assert.ok(
    motoTravelDist > 12,
    `Riderless moto must coast forward significantly before stopping, traveled ${motoTravelDist.toFixed(2)}m`
  );
  assert.ok(
    fallStep > 25,
    `Moto should keep rolling upright briefly on gyro momentum before toppling (fell at step ${fallStep})`
  );
  assert.ok(rollAngleAtHalfSec > 0.02, 'Riderless moto develops physical lean oscillation while coasting');
  assert.equal(moto.fallen, true, 'Riderless motorcycle must eventually fall over due to balance loss');
  assert.ok(
    Math.abs(moto.fallAngle ?? 0) > 1.25,
    `Fallen moto settles onto side (~1.38 rad), got ${moto.fallAngle?.toFixed(3)}`
  );
  assert.equal(parkedMoto.fallen, false, 'Untouched parked motorcycle stays upright');
});

test('killing NPC driver in moving car or motorcycle preserves momentum, removes dead rider cleanly, and topples moto', () => {
  const player = createInitialPlayer();
  const baseVehs = createInitialVehicles();

  // 1) Moving NPC sedan (clear road at x=-10, z=-36)
  const sgy = groundHeightAtXZ(-10, -36) + 0.14;
  const sedan = makeTestVehicle(baseVehs, 'sedan', 'veh-npc-sedan-moving', -10, -36, 0, 18, 'npc');
  const startCarX = lngToX(sedan.lng);
  const winHit = castWeaponRay(-10.14, sgy + 1.32, -31, 0, 0, -1, 20, [sedan], [], null);
  assert.equal(winHit.kind, 'occupant');
  const outcomeCar = applyWeaponShotImpact(winHit, -10.14, -31, player, [sedan], [], () => 0.1);
  assert.equal(outcomeCar.pedKilled, true);
  assert.equal(sedan.occupiedBy, 'none');
  assert.equal(sedan.driverDead, true);
  assert.equal(sedan.handbraking, false, 'Shot NPC driver must NOT lock handbrake');
  assert.equal(sedan.braking, false, 'Shot NPC driver must NOT snap brakes');
  assert.equal(sedan.coastingDriverless, true);
  assert.equal(sedan.speed, 18, 'Moving car preserves full momentum when NPC driver is killed');

  // 2) Moving NPC motorcycle (clear road at x=-10, z=36)
  const mgy = groundHeightAtXZ(-10, 36) + 0.14;
  const moto = makeTestVehicle(baseVehs, 'moto', 'veh-npc-moto-moving', -10, 36, 0, 19, 'npc');
  const startMotoX = lngToX(moto.lng);
  const peds: Pedestrian[] = [];
  const motoHit = castWeaponRay(-10.18, mgy + 1.45, 41, 0, 0, -1, 20, [moto], peds, null);
  assert.equal(motoHit.kind, 'occupant');
  const outcomeMoto = applyWeaponShotImpact(motoHit, -10.18, 41, player, [moto], peds, () => 0.1);
  assert.equal(outcomeMoto.pedKilled, true);
  assert.equal(moto.occupiedBy, 'none');
  assert.equal(Boolean(moto.driverDead), false);
  assert.equal(moto.motoUnbalanced, true);
  assert.equal(moto.speed, 19, 'Moving moto keeps forward speed after rider is shot dead');

  const deadRider = peds.find((p) => p.state === 'ko');
  assert.ok(deadRider?.ragdoll && deadRider.ragdoll.phase === 'ragdoll');
  const riderVx = (deadRider!.ragdoll!.pos[RN_PELVIS * 3] - deadRider!.ragdoll!.prev[RN_PELVIS * 3]) * 60;
  assert.ok(riderVx > 10, `Killed moto rider inherits bike forward velocity (got ${riderVx.toFixed(2)} m/s)`);

  for (let i = 0; i < 360; i++) {
    stepTrafficAI([sedan, moto], player, 1.0, 1 / 60, i / 60);
  }

  assert.ok(
    lngToX(sedan.lng) - startCarX > 15,
    'Car with dead driver coasts >15m forward naturally on momentum'
  );
  assert.ok(
    lngToX(moto.lng) - startMotoX > 12,
    'Riderless moto with killed driver coasts forward before falling'
  );
  assert.equal(moto.fallen, true, 'Riderless moto with killed driver loses balance and falls onto its side');

  // 3) Hijacking the car with dead driver dumps corpse cleanly without extra wanted bump
  player.wantedLevel = 0;
  player.wantedState = 'none';
  player.lat = sedan.lat;
  player.lng = sedan.lng;
  const hijackSeq = startHijackSequence(player, sedan);
  assert.ok(hijackSeq);
  assert.equal(hijackSeq!.hadDeadDriver, true);
  for (let i = 0; i < 120; i++) {
    const hRes = stepHijackSequence(hijackSeq!, player, sedan, peds, 0.025);
    if (hRes.done) break;
  }
  assert.equal(player.vehicleId, sedan.id);
  assert.equal(Boolean(sedan.driverDead), false);
  assert.equal(player.wantedLevel, 0, 'Extracting a corpse does not double-trigger carjack wanted level');
  assert.ok(peds.some((p) => p.id.startsWith('ped-ejected-') && p.state === 'ko' && (p.hp ?? 0) <= 0));
});
