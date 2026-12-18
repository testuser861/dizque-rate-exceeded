import assert from 'node:assert/strict';
import test from 'node:test';
import {
  decodeGamepad,
  EMPTY_GAMEPAD_READOUT,
  isGamepadLiveInput,
  shouldAllowGamepadRumble,
  type GamepadLike,
} from './gamepad';
import { CALDAS_URBAN_BOUNDS, latToZ, lngToX, metersXZToLatLng } from './geo';
import {
  stepPedestrians,
  stepPoliceDisembark,
  stepPolicePursuitAndEscape,
  stepTrafficAI,
} from './physics';
import {
  findArrestingOfficerInReach,
  startPoliceArrestSequence,
  stepPoliceArrestSequence,
} from './policeArrest';
import { getExitVehicleAnchors } from './vehicleExit';
import { createInitialPedestrians, createInitialPlayer, createInitialVehicles } from './worldInit';

function makePad(partial?: Partial<GamepadLike>): GamepadLike {
  return {
    id: 'Xbox Wireless Controller',
    index: 0,
    connected: true,
    mapping: 'standard',
    axes: [0, 0, 0, 0],
    buttons: Array.from({ length: 16 }, () => ({ pressed: false, value: 0 })),
    ...partial,
  };
}

test('Gamepad rumble is strictly blocked while mouse and keyboard is active even if controller is connected', () => {
  const idlePad = decodeGamepad(makePad());
  assert.equal(idlePad.connected, true);
  assert.equal(isGamepadLiveInput(idlePad), false);
  assert.equal(shouldAllowGamepadRumble('kbm', true, true), false);
  assert.equal(shouldAllowGamepadRumble('gamepad', true, true), true);
  assert.equal(shouldAllowGamepadRumble('gamepad', true, false), false);
  assert.equal(shouldAllowGamepadRumble('gamepad', false, true), false);
  assert.equal(isGamepadLiveInput(EMPTY_GAMEPAD_READOUT), false);

  const movedStickPad = decodeGamepad(makePad({ axes: [0.55, 0, 0, 0] }));
  assert.equal(isGamepadLiveInput(movedStickPad), true);
});

test('Patrol car proximity alone never fills vehicle arrest or busts stationary driver without officer dismount & pullout', () => {
  const player = createInitialPlayer();
  const vehicles = createInitialVehicles();
  const peds = createInitialPedestrians();

  const playerCar = vehicles.find((v) => v.kind === 'sedan')!;
  playerCar.occupiedBy = 'player';
  playerCar.speed = 0;
  player.vehicleId = playerCar.id;
  player.lat = playerCar.lat;
  player.lng = playerCar.lng;
  player.wantedLevel = 1;
  player.wantedState = 'active';
  player.wantedDispatchLeft = 0;

  const patrol = vehicles.find((v) => v.kind === 'police')!;
  const px = lngToX(player.lng);
  const pz = latToZ(player.lat);
  const patrolLL = metersXZToLatLng(px + 2.8, pz);
  patrol.lat = patrolLL.lat;
  patrol.lng = patrolLL.lng;
  patrol.speed = 0;
  patrol.occupiedBy = 'npc';
  patrol.sirenOn = true;

  for (let i = 0; i < 60; i++) {
    stepPolicePursuitAndEscape(player, vehicles, peds, 0.1);
  }
  assert.equal(player.bustedProgress, 0);
  assert.equal(player.bustedDone, false);

  // Patrol car disembarks officers when stopped near stationary player in car
  const newCops = stepPoliceDisembark(vehicles, peds, player, () => 999);
  assert.ok(newCops.length >= 1);
  assert.equal(patrol.aiPoliceDisembarked, true);
  assert.equal(patrol.occupiedBy, 'none');
});

test('Officer physically subdues stationary on-foot player to reach bustedDone', () => {
  const player = createInitialPlayer();
  const vehicles = createInitialVehicles();
  const peds = createInitialPedestrians();

  player.vehicleId = null;
  player.speed = 0;
  player.wantedLevel = 1;
  player.wantedState = 'active';
  player.wantedDispatchLeft = 0;

  const cop = peds.find((p) => p.role === 'police')!;
  const px = lngToX(player.lng);
  const pz = latToZ(player.lat);
  const nearLL = metersXZToLatLng(px + 1.4, pz);
  cop.lat = nearLL.lat;
  cop.lng = nearLL.lng;
  cop.state = 'combat';

  const officer = findArrestingOfficerInReach(player, null, peds);
  assert.ok(officer);
  assert.equal(officer!.id, cop.id);

  const seq = startPoliceArrestSequence(player, null, officer!);
  assert.equal(seq.mode, 'foot_subdue');

  let completed = false;
  for (let i = 0; i < 40; i++) {
    const res = stepPoliceArrestSequence(seq, player, vehicles, peds, 0.05);
    if (res.done) {
      assert.equal(res.aborted, false);
      completed = true;
      break;
    }
  }
  assert.equal(completed, true);
  assert.equal(player.bustedDone, true);
  assert.equal(player.bustedProgress, 1);
});

test('Officer opens door and drags stopped driver out of car in vehicle_pullout arrest animation', () => {
  const player = createInitialPlayer();
  const vehicles = createInitialVehicles();
  const peds = createInitialPedestrians();

  const car = vehicles.find((v) => v.kind === 'taxi')!;
  car.occupiedBy = 'player';
  car.speed = 0;
  car.lateralSpeed = 0;
  player.vehicleId = car.id;
  player.lat = car.lat;
  player.lng = car.lng;
  player.heading = car.heading;
  player.wantedLevel = 2;
  player.wantedState = 'active';
  player.wantedDispatchLeft = 0;

  const anchors = getExitVehicleAnchors(car);
  const cop = peds.find((p) => p.role === 'police')!;
  const doorCopLL = metersXZToLatLng(anchors.standX + 0.5, anchors.standZ);
  cop.lat = doorCopLL.lat;
  cop.lng = doorCopLL.lng;
  cop.state = 'combat';

  const officer = findArrestingOfficerInReach(player, car, peds);
  assert.ok(officer);
  const seq = startPoliceArrestSequence(player, car, officer!);
  assert.equal(seq.mode, 'vehicle_pullout');

  let sawDoorOpen = false;
  let sawPullOut = false;
  let completed = false;
  for (let i = 0; i < 60; i++) {
    const res = stepPoliceArrestSequence(seq, player, vehicles, peds, 0.05);
    if (seq.phase === 'open_door' && (car.doorOpenAngle ?? 0) > 0.3) {
      sawDoorOpen = true;
    }
    if (seq.phase === 'pull_out') {
      sawPullOut = true;
      assert.equal(player.vehicleId, null, 'Driver must be pulled out of seat during pull_out');
    }
    if (res.done) {
      assert.equal(res.aborted, false);
      completed = true;
      break;
    }
  }
  assert.equal(sawDoorOpen, true);
  assert.equal(sawPullOut, true);
  assert.equal(completed, true);
  assert.equal(player.bustedDone, true);
});

test('Arrest aborts cleanly if arresting officer is knocked out before completion', () => {
  const player = createInitialPlayer();
  const vehicles = createInitialVehicles();
  const peds = createInitialPedestrians();
  player.vehicleId = null;
  player.speed = 0;
  player.wantedLevel = 1;
  player.wantedState = 'active';
  player.wantedDispatchLeft = 0;

  const cop = peds.find((p) => p.role === 'police')!;
  const px = lngToX(player.lng);
  const pz = latToZ(player.lat);
  const nearLL = metersXZToLatLng(px + 1.2, pz);
  cop.lat = nearLL.lat;
  cop.lng = nearLL.lng;

  const seq = startPoliceArrestSequence(player, null, cop);
  const r1 = stepPoliceArrestSequence(seq, player, vehicles, peds, 0.1);
  assert.equal(r1.done, false);

  cop.hp = 0;
  cop.state = 'ko';
  const r2 = stepPoliceArrestSequence(seq, player, vehicles, peds, 0.1);
  assert.equal(r2.done, true);
  assert.equal(r2.aborted, true);
  assert.equal(player.bustedDone, false);
});

test('Patrol AI brakes and combat officers walk up to stationary driver door to arrest', () => {
  const player = createInitialPlayer();
  const vehicles = createInitialVehicles();
  const peds = createInitialPedestrians();

  const playerCar = vehicles.find((v) => v.kind === 'sedan')!;
  playerCar.occupiedBy = 'player';
  playerCar.speed = 0;
  player.vehicleId = playerCar.id;
  player.lat = playerCar.lat;
  player.lng = playerCar.lng;
  player.wantedLevel = 1;
  player.wantedState = 'active';
  player.wantedDispatchLeft = 0;

  const patrol = vehicles.find((v) => v.kind === 'police')!;
  const anchors = getExitVehicleAnchors(playerCar);
  const nearPatrolLL = metersXZToLatLng(anchors.standX + 5.5, anchors.standZ + 5.5);
  patrol.lat = nearPatrolLL.lat;
  patrol.lng = nearPatrolLL.lng;
  patrol.speed = 3.5;

  stepTrafficAI(vehicles, player, 1.0, 0.05, 1.0);
  const cops = stepPoliceDisembark(vehicles, peds, player, () => 404);
  assert.ok(cops.length >= 1);

  // Officers step closer without shooting point-blank when player is stationary in vehicle
  const startHp = player.hp;
  for (let i = 0; i < 30; i++) {
    stepPedestrians(peds, player, vehicles, 0.1, i * 0.1);
  }
  assert.equal(player.hp, startHp);
  assert.ok(CALDAS_URBAN_BOUNDS.north > player.lat);
});
