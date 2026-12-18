import test from 'node:test';
import assert from 'node:assert/strict';

import { createEuphoriaState } from './euphoriaPhysics';
import { CALDAS_URBAN_BOUNDS, latToZ, lngToX, metersXZToLatLng } from './geo';
import { getVehicleAnchors, startHijackSequence, stepHijackSequence } from './hijack';
import { triggerRagdoll } from './ragdollPhysics';
import type { InputSnapshot, Vehicle } from './types';
import {
  canPlayerBoardVehicle,
  hasManualMovementInput,
  planPathToVehicleDoor,
  startVehicleApproach,
  stepVehicleApproach,
} from './vehicleApproach';
import { createInitialPedestrians, createInitialPlayer, createInitialVehicles } from './worldInit';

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

function makeTestVehicle(
  baseList: Vehicle[],
  kind: Vehicle['kind'],
  id: string,
  x: number,
  z: number,
  heading = 0
): Vehicle {
  const template = baseList.find((v) => v.kind === kind)!;
  const ll = metersXZToLatLng(x, z);
  return {
    ...template,
    id,
    lat: ll.lat,
    lng: ll.lng,
    heading,
    speed: 0,
    lateralSpeed: 0,
    steerAngle: 0,
    pitchImpulse: 0,
    rollAngle: 0,
    yawVel: 0,
    occupiedBy: 'none',
    hp: template.maxHp,
    doorOpenAngle: 0,
  };
}

test('cannot initiate vehicle approach or boarding while player is in ragdoll, euphoria, or knockTimer', () => {
  const baseVehs = createInitialVehicles();
  const sedan = makeTestVehicle(baseVehs, 'sedan', 'veh-ragdoll-guard', 20, -36, 0);

  // Active ragdoll
  const pRag = createInitialPlayer();
  triggerRagdoll(pRag, {
    vx: 3,
    vy: 1.5,
    vz: 0,
    impactZone: 'chest',
    impactDirX: 1,
    impactDirY: 0,
    impactDirZ: 0,
    impactStrength: 4.5,
    alive: true,
  });
  assert.equal(canPlayerBoardVehicle(pRag), false);
  assert.equal(startVehicleApproach(pRag, sedan, [sedan]), null);
  assert.equal(startHijackSequence(pRag, sedan), null);

  // Active euphoria stumble
  const pEuph = createInitialPlayer();
  pEuph.euphoria = {
    ...createEuphoriaState(),
    phase: 'stumble',
  };
  assert.equal(canPlayerBoardVehicle(pEuph), false);
  assert.equal(startVehicleApproach(pEuph, sedan, [sedan]), null);
  assert.equal(startHijackSequence(pEuph, sedan), null);

  // Residual knockTimer
  const pKnock = createInitialPlayer();
  pKnock.knockTimer = 0.4;
  assert.equal(canPlayerBoardVehicle(pKnock), false);
  assert.equal(startVehicleApproach(pKnock, sedan, [sedan]), null);
});

test('pathfinder routes cleanly around vehicle chassis from passenger side to driver door without clipping hull', () => {
  const baseVehs = createInitialVehicles();
  // Car at (20, -36) heading 0 (+X forward, +Z passenger right side, -Z driver left side)
  const sedan = makeTestVehicle(baseVehs, 'sedan', 'veh-path-car', 20, -36, 0);
  const anchors = getVehicleAnchors(sedan);

  // Start on opposite/passenger (+Z) side of car
  const startX = 20.0;
  const startZ = -36 + 2.6;
  const plan = planPathToVehicleDoor(startX, startZ, sedan, [sedan]);

  assert.ok(plan.waypoints.length >= 2, 'path from opposite side must route around bumper, not straight through hull');
  const lastWp = plan.waypoints[plan.waypoints.length - 1];
  assert.ok(Math.hypot(lastWp.x - anchors.standX, lastWp.z - anchors.standZ) < 0.75);

  // Sample segments to ensure path never walks straight through vehicle center
  let prevX = startX;
  let prevZ = startZ;
  for (const wp of plan.waypoints) {
    for (let s = 1; s <= 10; s++) {
      const t = s / 10;
      const sx = prevX + (wp.x - prevX) * t;
      const sz = prevZ + (wp.z - prevZ) * t;
      const distToCenter = Math.hypot(sx - 20, sz - -36);
      assert.ok(distToCenter > 0.75, `path clipped too close to vehicle center (${distToCenter.toFixed(2)}m)`);
    }
    prevX = wp.x;
    prevZ = wp.z;
  }
});

test('autonomous approach walks player smoothly to door and triggers door-opening hijack animation on arrival', () => {
  const baseVehs = createInitialVehicles();
  const sedan = makeTestVehicle(baseVehs, 'sedan', 'veh-auto-board', 20, -36, 0);
  const player = createInitialPlayer();
  const startLL = metersXZToLatLng(24.8, -33.2); // Front-right of vehicle
  player.lat = startLL.lat;
  player.lng = startLL.lng;

  const approach = startVehicleApproach(player, sedan, [sedan]);
  assert.ok(approach, 'approach should start when standing near car on foot');
  assert.equal(player.vehicleId, null, 'player must NOT teleport into vehicle immediately');

  let arrived = false;
  for (let i = 0; i < 240; i++) {
    const res = stepVehicleApproach(approach!, player, sedan, [sedan], IDLE_INPUT, 1 / 60, CALDAS_URBAN_BOUNDS);
    assert.notEqual(res.status, 'aborted');
    assert.notEqual(res.status, 'cancelled');
    if (res.status === 'arrived') {
      arrived = true;
      break;
    }
  }
  assert.equal(arrived, true, 'autonomous walk must reach door stand position');

  const anchors = getVehicleAnchors(sedan);
  const px = lngToX(player.lng);
  const pz = latToZ(player.lat);
  assert.ok(Math.hypot(px - anchors.standX, pz - anchors.standZ) <= 0.65);
  assert.equal(player.vehicleId, null, 'player still outside until door-opening sequence runs');

  // Arrival immediately triggers door-forcing / boarding animation without re-approaching
  const seq = startHijackSequence(player, sedan, () => 0.5, { skipApproach: true });
  assert.ok(seq);
  assert.equal(seq!.phase, 'force_door');

  const peds = createInitialPedestrians().slice(0, 1);
  let completed = false;
  for (let i = 0; i < 120; i++) {
    const stepRes = stepHijackSequence(seq!, player, sedan, peds, 1 / 60);
    if (stepRes.done) {
      completed = !stepRes.aborted;
      break;
    }
  }
  assert.equal(completed, true);
  assert.equal(player.vehicleId, sedan.id);
});

test('manual movement input immediately cancels autonomous vehicle approach and restores player control', () => {
  const baseVehs = createInitialVehicles();
  const sedan = makeTestVehicle(baseVehs, 'sedan', 'veh-cancel-walk', 20, -36, 0);
  const player = createInitialPlayer();
  const startLL = metersXZToLatLng(26.5, -36.0);
  player.lat = startLL.lat;
  player.lng = startLL.lng;

  const approach = startVehicleApproach(player, sedan, [sedan]);
  assert.ok(approach);

  // Take a few autonomous steps first
  for (let i = 0; i < 15; i++) {
    const res = stepVehicleApproach(approach!, player, sedan, [sedan], IDLE_INPUT, 1 / 60, CALDAS_URBAN_BOUNDS);
    assert.equal(res.status, 'walking');
  }

  // Player presses W / Left / Jump -> must cancel immediately
  const manualInput: InputSnapshot = { ...IDLE_INPUT, up: true };
  assert.equal(hasManualMovementInput(manualInput), true);
  const cancelRes = stepVehicleApproach(
    approach!,
    player,
    sedan,
    [sedan],
    manualInput,
    1 / 60,
    CALDAS_URBAN_BOUNDS
  );
  assert.equal(cancelRes.status, 'cancelled');
  assert.equal(player.vehicleId, null);

  assert.equal(hasManualMovementInput({ analogMoveX: 0.45, analogMoveY: 0 }), true);
  assert.equal(hasManualMovementInput({ jumpJustPressed: true }), true);
  assert.equal(hasManualMovementInput(IDLE_INPUT), false);
});
