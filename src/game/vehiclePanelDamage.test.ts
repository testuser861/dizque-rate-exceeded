import test from 'node:test';
import assert from 'node:assert/strict';

import { metersXZToLatLng } from './geo';
import { resolveCollisions } from './physics';
import type { Vehicle } from './types';
import {
  HEAVY_INSTANT_PANEL_IMPACT_MPS,
  HOOD_OPEN_MAX_RAD,
  HOOD_REST_MIN_RAD,
  MIN_ZONE_ACCUM_IMPACT_MPS,
  PANEL_ACCUM_TRIGGER,
  TRUNK_REST_MIN_RAD,
  applyVehiclePanelImpact,
  classifyVehicleContactZone,
  computeForcePanelGain,
  resetVehiclePanelDamage,
  stepVehicleHoodTrunkPhysics,
} from './vehiclePanelDamage';
import { createInitialPedestrians, createInitialPlayer, createInitialVehicles } from './worldInit';

function makeTestVehicle(
  baseList: Vehicle[],
  kind: Vehicle['kind'],
  id: string,
  x: number,
  z: number,
  heading = 0,
  speed = 0
): Vehicle {
  const template = baseList.find((v) => v.kind === kind)!;
  const ll = metersXZToLatLng(x, z);
  const v: Vehicle = {
    ...template,
    id,
    lat: ll.lat,
    lng: ll.lng,
    heading,
    speed,
    lateralSpeed: 0,
    steerAngle: 0,
    pitchImpulse: 0,
    rollAngle: 0,
    yawVel: 0,
    occupiedBy: 'none',
    hp: template.maxHp,
    frontDamage: 0,
    rearDamage: 0,
    sideDamage: 0,
    leftSideDamage: 0,
    rightSideDamage: 0,
    hoodDamaged: false,
    trunkDamaged: false,
    leftDoorDamaged: false,
    rightDoorDamaged: false,
    hoodAngle: 0,
    hoodVel: 0,
    trunkAngle: 0,
    trunkVel: 0,
  };
  return v;
}

test('car/bus panel and HP damage only occur after accumulated damage to that specific zone', () => {
  const baseVehs = createInitialVehicles();

  // 1. Light bump below MIN_ZONE_ACCUM_IMPACT_MPS causes zero accumulation and keeps vehicle intact
  const lightCar = makeTestVehicle(baseVehs, 'sedan', 'veh-light', 0, 0);
  const lightFactor = applyVehiclePanelImpact(lightCar, 'front', 1, MIN_ZONE_ACCUM_IMPACT_MPS - 0.8);
  assert.equal(lightFactor, 0);
  assert.equal(lightCar.frontDamage, 0);
  assert.equal(Boolean(lightCar.hoodDamaged), false, 'light front bump must not pop the hood');
  assert.equal(Boolean(lightCar.trunkDamaged), false);
  assert.equal(Boolean(lightCar.leftDoorDamaged), false);
  assert.equal(Boolean(lightCar.rightDoorDamaged), false);

  // 2. Single moderate/strong crash on a pristine zone accumulates damage without immediately breaking it
  const frontCar = makeTestVehicle(baseVehs, 'sedan', 'veh-front', 0, 0);
  const firstHitFactor = applyVehiclePanelImpact(frontCar, 'front', 1, 14);
  assert.equal(firstHitFactor, 0, 'first hit below threshold must not deal structural HP factor');
  assert.ok(frontCar.frontDamage > 0 && frontCar.frontDamage < PANEL_ACCUM_TRIGGER);
  assert.equal(Boolean(frontCar.hoodDamaged), false, 'single hit must not break pristine hood');

  // Hitting different zones once each keeps all zones intact (accumulation is per-zone)
  applyVehiclePanelImpact(frontCar, 'rear', -1, 14);
  applyVehiclePanelImpact(frontCar, 'side', -1, 14);
  applyVehiclePanelImpact(frontCar, 'side', 1, 14);
  assert.equal(Boolean(frontCar.hoodDamaged), false);
  assert.equal(Boolean(frontCar.trunkDamaged), false);
  assert.equal(Boolean(frontCar.leftDoorDamaged), false);
  assert.equal(Boolean(frontCar.rightDoorDamaged), false);

  // Repeated hits to ONLY the front zone cross PANEL_ACCUM_TRIGGER and pop ONLY hoodDamaged
  applyVehiclePanelImpact(frontCar, 'front', 1, 14);
  applyVehiclePanelImpact(frontCar, 'front', 1, 14);
  assert.ok(frontCar.frontDamage >= PANEL_ACCUM_TRIGGER);
  assert.equal(Boolean(frontCar.hoodDamaged), true, 'accumulated front hits must pop hood');
  assert.ok((frontCar.hoodAngle ?? 0) > 0.1);
  assert.equal(Boolean(frontCar.trunkDamaged), false);
  assert.equal(Boolean(frontCar.leftDoorDamaged), false);
  assert.equal(Boolean(frontCar.rightDoorDamaged), false);

  // Subsequent hit on already-broken front zone deals full HP factor = 1
  const followUpFactor = applyVehiclePanelImpact(frontCar, 'front', 1, 14);
  assert.equal(followUpFactor, 1);

  // 3. Accumulated rear hits on SUV/bus activate ONLY trunkDamaged
  const rearBus = makeTestVehicle(baseVehs, 'chiva', 'veh-rear-bus', 0, 0);
  for (let i = 0; i < 4; i++) {
    applyVehiclePanelImpact(rearBus, 'rear', -1, 14);
  }
  assert.equal(Boolean(rearBus.trunkDamaged), true);
  assert.ok((rearBus.trunkAngle ?? 0) > 0.1);
  assert.equal(Boolean(rearBus.hoodDamaged), false);
  assert.equal(Boolean(rearBus.leftDoorDamaged), false);
  assert.equal(Boolean(rearBus.rightDoorDamaged), false);

  // 4. Accumulated left-side (-Z) hits activate ONLY leftDoorDamaged
  const leftCar = makeTestVehicle(baseVehs, 'taxi', 'veh-left', 0, 0);
  for (let i = 0; i < 4; i++) {
    applyVehiclePanelImpact(leftCar, 'side', -1, 14);
  }
  assert.equal(Boolean(leftCar.leftDoorDamaged), true);
  assert.equal(Boolean(leftCar.rightDoorDamaged), false);
  assert.equal(Boolean(leftCar.hoodDamaged), false);
  assert.equal(Boolean(leftCar.trunkDamaged), false);

  // 5. Accumulated right-side (+Z) hits activate ONLY rightDoorDamaged
  const rightCar = makeTestVehicle(baseVehs, 'police', 'veh-right', 0, 0);
  for (let i = 0; i < 4; i++) {
    applyVehiclePanelImpact(rightCar, 'side', 1, 14);
  }
  assert.equal(Boolean(rightCar.rightDoorDamaged), true);
  assert.equal(Boolean(rightCar.leftDoorDamaged), false);
  assert.equal(Boolean(rightCar.hoodDamaged), false);
  assert.equal(Boolean(rightCar.trunkDamaged), false);

  // 6. Motorcycles bypass the zone-accumulation system completely
  const moto = makeTestVehicle(baseVehs, 'moto', 'veh-moto', 0, 0);
  const motoFactor = applyVehiclePanelImpact(moto, 'front', 1, 24);
  applyVehiclePanelImpact(moto, 'side', -1, 24);
  assert.equal(motoFactor, 1, 'motorcycles do not use zone-accumulation armor');
  assert.equal(moto.frontDamage, 0);
  assert.equal(Boolean(moto.hoodDamaged), false);
  assert.equal(Boolean(moto.leftDoorDamaged), false);

  // 7. Reset clears all panel states cleanly
  resetVehiclePanelDamage(frontCar);
  assert.equal(Boolean(frontCar.hoodDamaged), false);
  assert.equal(frontCar.hoodAngle, 0);
  assert.equal(frontCar.frontDamage, 0);
});

test('classifyVehicleContactZone distinguishes front, rear, left (-Z), and right (+Z) accurately', () => {
  // Heading = 0 (+X forward, +Z right, -Z left), outwardHitDir points from car center toward obstacle
  const f = classifyVehicleContactZone(1.9, 0.1, 1, 0, 0, 4.2, 1.85);
  assert.equal(f.zone, 'front');

  const r = classifyVehicleContactZone(-1.9, -0.1, -1, 0, 0, 4.2, 1.85);
  assert.equal(r.zone, 'rear');

  const l = classifyVehicleContactZone(0.1, -0.9, 0, -1, 0, 4.2, 1.85);
  assert.equal(l.zone, 'side');
  assert.equal(l.sideSign, -1);

  const rt = classifyVehicleContactZone(0.1, 0.9, 0, 1, 0, 4.2, 1.85);
  assert.equal(rt.zone, 'side');
  assert.equal(rt.sideSign, 1);
});

test('damaged hood simulates aerodynamic wind lift at high speed and settles under gravity when stopped', () => {
  const baseVehs = createInitialVehicles();
  const car = makeTestVehicle(baseVehs, 'sedan', 'veh-aero-hood', 0, 0, 0, 29);
  for (let i = 0; i < 3; i++) {
    applyVehiclePanelImpact(car, 'front', 1, 14);
  }
  assert.equal(Boolean(car.hoodDamaged), true);

  // Drive fast forward: aerodynamic resistance lifts the unlatched hood upward
  let maxAngleAtSpeed = 0;
  for (let i = 0; i < 90; i++) {
    stepVehicleHoodTrunkPhysics(car, 1 / 60, i / 60);
    if ((car.hoodAngle ?? 0) > maxAngleAtSpeed) {
      maxAngleAtSpeed = car.hoodAngle ?? 0;
    }
  }
  assert.ok(
    maxAngleAtSpeed > 0.52 && maxAngleAtSpeed <= HOOD_OPEN_MAX_RAD + 1e-6,
    `expected fast airflow to lift hood substantially, got ${maxAngleAtSpeed.toFixed(3)}`
  );

  // Come to a stop: gravity pulls the hood back toward its slightly ajar deformed rest stop
  car.speed = 0;
  car.longAccel = 0;
  for (let i = 0; i < 160; i++) {
    stepVehicleHoodTrunkPhysics(car, 1 / 60, 2 + i / 60);
  }
  assert.ok(
    (car.hoodAngle ?? 1) <= HOOD_REST_MIN_RAD + 0.08,
    `expected stopped hood to settle near rest angle, got ${car.hoodAngle}`
  );
});

test('damaged rear trunk does NOT open with the wind at high speed and stays settled near rest stop', () => {
  const baseVehs = createInitialVehicles();
  const car = makeTestVehicle(baseVehs, 'sedan', 'veh-trunk-phys', 0, 0, 0, 29);
  for (let i = 0; i < 3; i++) {
    applyVehiclePanelImpact(car, 'rear', 1, 14);
  }
  assert.equal(Boolean(car.trunkDamaged), true);

  // Even driving at high forward speed with acceleration, wind never lifts the rear trunk open
  car.longAccel = 8.0;
  car.trunkAngle = 0.35;
  car.trunkVel = 0;
  for (let i = 0; i < 120; i++) {
    stepVehicleHoodTrunkPhysics(car, 1 / 60, i / 60);
  }
  assert.ok(
    (car.trunkAngle ?? 1) <= TRUNK_REST_MIN_RAD + 0.06,
    `expected rear trunk to stay settled without wind lift, got ${car.trunkAngle}`
  );

  // Also never opens from wind when reversing
  car.speed = -16;
  car.longAccel = 0;
  for (let i = 0; i < 90; i++) {
    stepVehicleHoodTrunkPhysics(car, 1 / 60, 2 + i / 60);
  }
  assert.ok(
    (car.trunkAngle ?? 1) <= TRUNK_REST_MIN_RAD + 0.05,
    `expected reversing trunk not to blow open with wind, got ${car.trunkAngle}`
  );
});

test('vehicle-vs-vehicle collisions: first crash absorbs into zone damage without breaking HP/panels, repeated hits break struck zone, motos take immediate HP damage', () => {
  const baseVehs = createInitialVehicles();
  const player = createInitialPlayer();
  const peds = createInitialPedestrians().slice(0, 2);

  // First T-bone collision at 16 m/s: cars accumulate zone damage without immediately breaking or losing HP
  const rammer = makeTestVehicle(baseVehs, 'suv', 'veh-rammer', 20 - 2.35, -36, 0, 16);
  rammer.occupiedBy = 'player';
  const victim = makeTestVehicle(baseVehs, 'sedan', 'veh-victim', 20, -36, -Math.PI / 2, 0);

  resolveCollisions([rammer, victim], player, peds, 1 / 60);

  assert.ok(rammer.frontDamage > 0 && rammer.frontDamage < PANEL_ACCUM_TRIGGER);
  assert.equal(Boolean(rammer.hoodDamaged), false, 'first single impact should not immediately break hood');
  assert.equal(rammer.hp, rammer.maxHp, 'car HP stays intact before zone damage accumulates to threshold');
  assert.ok((victim.leftSideDamage ?? 0) > 0 && (victim.leftSideDamage ?? 0) < PANEL_ACCUM_TRIGGER);
  assert.equal(Boolean(victim.leftDoorDamaged), false, 'first single side hit should not immediately bend door');
  assert.equal(victim.hp, victim.maxHp, 'victim HP stays intact before left zone reaches threshold');

  // Repeated T-bone impacts to the SAME zones cross threshold and break ONLY rammer hood & victim left door
  for (let hit = 0; hit < 3; hit++) {
    const rLL = metersXZToLatLng(20 - 2.35, -36);
    rammer.lat = rLL.lat;
    rammer.lng = rLL.lng;
    rammer.heading = 0;
    rammer.speed = 24;
    rammer.lateralSpeed = 0;
    const vLL = metersXZToLatLng(20, -36);
    victim.lat = vLL.lat;
    victim.lng = vLL.lng;
    victim.heading = -Math.PI / 2;
    victim.speed = 0;
    victim.lateralSpeed = 0;
    resolveCollisions([rammer, victim], player, peds, 1 / 60);
  }

  assert.equal(Boolean(rammer.hoodDamaged), true, 'repeated front impacts must pop rammer hood');
  assert.equal(Boolean(rammer.trunkDamaged), false);
  assert.ok(rammer.hp < rammer.maxHp, 'rammer HP decreases once front zone threshold is exceeded');
  assert.equal(Boolean(victim.leftDoorDamaged), true, 'repeated left flank impacts must bend left door');
  assert.equal(Boolean(victim.rightDoorDamaged), false, 'untouched right door must stay pristine');
  assert.equal(Boolean(victim.hoodDamaged), false, 'victim hood must stay closed on side T-bone');
  assert.equal(Boolean(victim.trunkDamaged), false, 'victim trunk must stay closed on side T-bone');
  assert.ok(victim.hp < victim.maxHp, 'victim HP decreases once left zone threshold is exceeded');

  // Motorcycle struck by SUV bypasses zone-accumulation protection and immediately loses HP
  const suv = makeTestVehicle(baseVehs, 'suv', 'veh-suv-hit-moto', 20 - 1.75, -36, 0, 18);
  const moto = makeTestVehicle(baseVehs, 'moto', 'veh-moto-victim', 20, -36, 0, 0);
  resolveCollisions([suv, moto], player, peds, 1 / 60);
  assert.ok(moto.hp < moto.maxHp, 'motorcycles must take immediate crash HP damage without zone armor');
});

test('very strong single impact immediately breaks pristine panels without prior accumulation', () => {
  const baseVehs = createInitialVehicles();
  const player = createInitialPlayer();
  const peds = createInitialPedestrians().slice(0, 2);

  assert.ok(computeForcePanelGain(14) < PANEL_ACCUM_TRIGGER);
  assert.ok(computeForcePanelGain(HEAVY_INSTANT_PANEL_IMPACT_MPS) >= PANEL_ACCUM_TRIGGER);

  // Pristine car receiving one very strong front crash (>= 20 m/s) immediately pops hood & takes HP loss
  const heavyFront = makeTestVehicle(baseVehs, 'sedan', 'veh-heavy-front', 0, 0);
  const frontFactor = applyVehiclePanelImpact(heavyFront, 'front', 1, 23);
  assert.ok(frontFactor >= 0.45, `expected strong single hit HP factor >= 0.45, got ${frontFactor}`);
  assert.equal(Boolean(heavyFront.hoodDamaged), true, 'very strong front hit must immediately deform hood');
  assert.ok((heavyFront.hoodAngle ?? 0) >= 0.2);
  assert.equal(Boolean(heavyFront.trunkDamaged), false);

  // Pristine car receiving one very strong side crash immediately bends only the struck door
  const heavySide = makeTestVehicle(baseVehs, 'taxi', 'veh-heavy-side', 0, 0);
  const sideFactor = applyVehiclePanelImpact(heavySide, 'side', 1, 24);
  assert.ok(sideFactor >= 0.45);
  assert.equal(Boolean(heavySide.rightDoorDamaged), true);
  assert.equal(Boolean(heavySide.leftDoorDamaged), false);

  // Full-speed vehicle-vs-vehicle crash immediately deforms panels on first impact
  const fastRammer = makeTestVehicle(baseVehs, 'suv', 'veh-fast-rammer', 20 - 2.35, -36, 0, 26);
  fastRammer.occupiedBy = 'player';
  const fastVictim = makeTestVehicle(baseVehs, 'sedan', 'veh-fast-victim', 20, -36, -Math.PI / 2, 0);
  resolveCollisions([fastRammer, fastVictim], player, peds, 1 / 60);

  assert.equal(Boolean(fastRammer.hoodDamaged), true, '26 m/s crash must pop rammer hood immediately');
  assert.ok(fastRammer.hp < fastRammer.maxHp);
  assert.equal(Boolean(fastVictim.leftDoorDamaged), true, '26 m/s T-bone must bend victim left door immediately');
  assert.ok(fastVictim.hp < fastVictim.maxHp);

  // Lightweight motorcycle colliding with heavy chiva bus must NOT wreck the chiva's pristine front
  const motoFast = makeTestVehicle(baseVehs, 'moto', 'veh-moto-vs-bus', 20 - 4.1, -36, 0, 24);
  const heavyBus = makeTestVehicle(baseVehs, 'chiva', 'veh-heavy-bus', 20, -36, Math.PI, 0);
  resolveCollisions([motoFast, heavyBus], player, peds, 1 / 60);
  assert.equal(Boolean(heavyBus.hoodDamaged), false, 'motorcycle impact must not wreck heavy chiva hood');
});
