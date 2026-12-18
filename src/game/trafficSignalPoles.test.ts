import test from 'node:test';
import assert from 'node:assert/strict';
import {
  groundHeightAtXZ,
  latToZ,
  lngToX,
  surfaceHeightAtXZ,
  xToLng,
  zToLat,
} from './geo';
import { CALDAS_SIGNALIZED_NODES } from './trafficSignals';
import {
  CAR_POLE_KNOCK_MIN_SPEED,
  MOTO_POLE_KNOCK_SPEED_RATIO,
  createInitialTrafficSignalPoles,
  resetTrafficSignalPole,
  stepTrafficSignalPoles,
  stepVehicleTrafficPoleCollisions,
} from './trafficSignalPoles';
import { VEHICLE_SPECS, createInitialPlayer } from './worldInit';
import type { Pedestrian, Vehicle, VehicleKind } from './types';

function makeVehicle(
  id: string,
  kind: VehicleKind,
  x: number,
  z: number,
  heading: number,
  speed: number,
  occupiedBy: Vehicle['occupiedBy'] = 'player'
): Vehicle {
  const spec = VEHICLE_SPECS[kind];
  const gy = surfaceHeightAtXZ(x, z);
  return {
    id,
    kind,
    name: spec.name,
    lat: zToLat(z),
    lng: xToLng(x),
    heading,
    speed,
    lateralSpeed: 0,
    steerAngle: 0,
    maxSpeed: spec.maxSpeed,
    accel: spec.accel,
    turnRate: spec.turnRate,
    lengthM: spec.lengthM,
    widthM: spec.widthM,
    mass: spec.mass,
    color: spec.colors[0],
    accentColor: spec.accentColor,
    occupiedBy,
    hp: spec.hp,
    maxHp: spec.hp,
    frontDamage: 0,
    rearDamage: 0,
    sideDamage: 0,
    smokeTimer: 0,
    hitFlash: 0,
    sirenOn: false,
    pitchImpulse: 0,
    rollAngle: 0,
    suspOffset: 0,
    suspVel: 0,
    gear: 1,
    rpmNorm: 0.3,
    braking: false,
    reversing: false,
    handbraking: false,
    verticalY: 0,
    verticalVel: 0,
    bodyY: gy,
    aiTargetNodeId: 'n1',
    aiPrevNodeId: 'n0',
    aiWaitTimer: 0,
  };
}

test('createInitialTrafficSignalPoles initializes all signalized intersection poles cleanly', () => {
  const poles = createInitialTrafficSignalPoles();
  assert.equal(poles.length, CALDAS_SIGNALIZED_NODES.length * 2);
  for (let i = 0; i < poles.length; i++) {
    const p = poles[i];
    assert.equal(p.index, i);
    assert.equal(p.state, 'intact');
    assert.ok(Number.isFinite(p.baseX) && Number.isFinite(p.baseY) && Number.isFinite(p.baseZ));
    const qNorm = Math.hypot(p.qx, p.qy, p.qz, p.qw);
    assert.ok(Math.abs(qNorm - 1) < 1e-5);
  }
});

test('slow car bumps into intact pole without knocking it down; fast car knocks it down and pole settles on street', () => {
  const poles = createInitialTrafficSignalPoles();
  const pole = poles[0];
  const player = createInitialPlayer();
  const peds: Pedestrian[] = [];

  // Slow car (< CAR_POLE_KNOCK_MIN_SPEED) heading east (+X) into pole 0
  const slowCar = makeVehicle(
    'car-slow',
    'sedan',
    pole.baseX - VEHICLE_SPECS.sedan.lengthM * 0.45,
    pole.baseZ,
    0,
    CAR_POLE_KNOCK_MIN_SPEED * 0.5,
    'player'
  );
  player.vehicleId = slowCar.id;

  let knockedCount = 0;
  stepVehicleTrafficPoleCollisions([slowCar], poles, player, peds, {
    onPoleKnocked: () => {
      knockedCount++;
    },
  });
  assert.equal(knockedCount, 0);
  assert.equal(pole.state, 'intact');

  // Fast car (>= CAR_POLE_KNOCK_MIN_SPEED) knocks pole down cleanly
  const fastCar = makeVehicle(
    'car-fast',
    'sedan',
    pole.baseX - VEHICLE_SPECS.sedan.lengthM * 0.45,
    pole.baseZ,
    0,
    18.0,
    'player'
  );
  player.vehicleId = fastCar.id;

  stepVehicleTrafficPoleCollisions([fastCar], poles, player, peds, {
    onPoleKnocked: () => {
      knockedCount++;
    },
  });
  assert.equal(knockedCount, 1);
  assert.equal(pole.state, 'dynamic');
  assert.ok(pole.vx > 5, `pole should launch forward, got vx=${pole.vx}`);

  // Simulate pole falling & bouncing until it settles on the surface
  for (let step = 0; step < 360; step++) {
    stepTrafficSignalPoles(poles, 1 / 60);
    assert.ok(Number.isFinite(pole.x) && Number.isFinite(pole.y) && Number.isFinite(pole.z));
    assert.ok(Number.isFinite(pole.qx) && Number.isFinite(pole.qy) && Number.isFinite(pole.qz) && Number.isFinite(pole.qw));
  }
  assert.equal(pole.state, 'settled');
  const groundAtPole = groundHeightAtXZ(pole.x, pole.z);
  assert.ok(pole.y >= groundAtPole - 0.15, `settled pole base y=${pole.y} should not sink under ground=${groundAtPole}`);

  // Second car driving over settled pole should not get stopped by phantom standing collision
  const secondCar = makeVehicle('car-2', 'taxi', pole.x, pole.z, 0, 14.0, 'npc');
  stepVehicleTrafficPoleCollisions([secondCar], poles, player, peds);
  assert.ok(secondCar.speed > 13.0, 'car passing fallen pole keeps moving');

  resetTrafficSignalPole(pole);
  assert.equal(pole.state, 'intact');
  assert.equal(pole.x, pole.baseX);
});

test('motorcycle below max speed cannot knock down pole', () => {
  const poles = createInitialTrafficSignalPoles();
  const pole = poles[2];
  const player = createInitialPlayer();
  const peds: Pedestrian[] = [];

  const moto = makeVehicle(
    'moto-mid',
    'moto',
    pole.baseX - VEHICLE_SPECS.moto.lengthM * 0.45,
    pole.baseZ,
    0,
    VEHICLE_SPECS.moto.maxSpeed * (MOTO_POLE_KNOCK_SPEED_RATIO - 0.18),
    'player'
  );
  player.vehicleId = moto.id;

  let knocked = false;
  stepVehicleTrafficPoleCollisions([moto], poles, player, peds, {
    onPoleKnocked: () => {
      knocked = true;
    },
  });

  assert.equal(knocked, false);
  assert.equal(pole.state, 'intact');
  assert.ok(moto.speed < 10, `motorcycle should be stopped/deflected by standing pole, got speed=${moto.speed}`);
});

test('motorcycle at max speed knocks down pole AND launches BOTH motorcycle and player flying together', () => {
  const poles = createInitialTrafficSignalPoles();
  const pole = poles[4];
  const player = createInitialPlayer();
  const peds: Pedestrian[] = [];

  const topSpeed = VEHICLE_SPECS.moto.maxSpeed * 0.96;
  const moto = makeVehicle(
    'moto-max',
    'moto',
    pole.baseX - VEHICLE_SPECS.moto.lengthM * 0.45,
    pole.baseZ,
    0,
    topSpeed,
    'player'
  );
  player.vehicleId = moto.id;
  player.lat = moto.lat;
  player.lng = moto.lng;

  let knocked = false;
  let ejectedPlayer = false;
  stepVehicleTrafficPoleCollisions([moto], poles, player, peds, {
    onPoleKnocked: () => {
      knocked = true;
    },
    onMotoEject: (_m, isPlayer) => {
      if (isPlayer) ejectedPlayer = true;
    },
  });

  assert.equal(knocked, true, 'max-speed motorcycle should knock down the pole');
  assert.equal(pole.state, 'dynamic', 'pole should enter dynamic physics flight');
  assert.equal(ejectedPlayer, true, 'player should be ejected from motorcycle');
  assert.equal(player.vehicleId, null, 'player is no longer seated on moto');
  assert.equal(moto.fallen, true, 'motorcycle enters fallen/tumbling state');
  assert.equal(moto.groundedWheelCount, 0, 'motorcycle is launched airborne');
  assert.ok((moto.verticalVel ?? 0) >= 7.0, `motorcycle should launch upward, got vy=${moto.verticalVel}`);
  assert.ok(moto.speed >= 20.0, `motorcycle should fly forward together with rider, got speed=${moto.speed}`);

  assert.ok(player.ragdoll && player.ragdoll.phase === 'ragdoll', 'player ragdoll should be active in flight');
  assert.ok((player.verticalVel ?? 0) >= 7.5, `player should launch upward alongside bike, got vy=${player.verticalVel}`);
  assert.ok((player.knockVx ?? 0) >= 20.0, `player should fly forward alongside bike, got vx=${player.knockVx}`);
  assert.ok((player.ragdoll.pos[1] - player.ragdoll.prev[1]) > 0.08, 'ragdoll pelvis Verlet velocity should launch upward');

  // Verify player and bike launched near the same world XZ & altitude
  const px = lngToX(player.lng);
  const pz = latToZ(player.lat);
  const mx = lngToX(moto.lng);
  const mz = latToZ(moto.lat);
  assert.ok(Math.hypot(px - mx, pz - mz) < 3.0, 'player and motorcycle start airborne together');
});
