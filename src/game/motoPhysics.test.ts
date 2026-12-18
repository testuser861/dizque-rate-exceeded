import test from 'node:test';
import assert from 'node:assert/strict';
import { CALDAS_URBAN_BOUNDS, metersXZToLatLng } from './geo';
import { resolveCollisions, stepVehiclePhysics } from './physics';
import { stepChaseCamera, createChaseCameraState } from './camera';
import { computeIndependentWheelAndChassisPose } from './vehicleSuspension';
import { createInitialPlayer, VEHICLE_SPECS } from './worldInit';
import { computeGamepadMotoPitchInput } from './motoPhysics';
import type { Pedestrian, Vehicle } from './types';

function makeMoto(x = 0, z = -30, heading = 0, speed = 0): Vehicle {
  const ll = metersXZToLatLng(x, z);
  const spec = VEHICLE_SPECS.moto;
  return {
    id: 'test-moto',
    kind: 'moto',
    name: spec.name,
    lat: ll.lat,
    lng: ll.lng,
    heading,
    speed,
    lateralSpeed: 0,
    steerAngle: 0,
    pitchImpulse: 0,
    rollAngle: 0,
    maxSpeed: spec.maxSpeed,
    accel: spec.accel,
    turnRate: spec.turnRate,
    lengthM: spec.lengthM,
    widthM: spec.widthM,
    mass: spec.mass,
    hp: spec.hp,
    maxHp: spec.hp,
    frontDamage: 0,
    rearDamage: 0,
    sideDamage: 0,
    smokeTimer: 0,
    color: spec.colors[0],
    accentColor: spec.accentColor,
    occupiedBy: 'player',
    sirenOn: false,
    hitFlash: 0,
    aiTargetNodeId: '',
    aiPrevNodeId: '',
    aiWaitTimer: 0,
  };
}

function makeSedan(x = 0, z = -30, heading = 0, speed = 0): Vehicle {
  const ll = metersXZToLatLng(x, z);
  const spec = VEHICLE_SPECS.sedan;
  return {
    id: 'test-sedan',
    kind: 'sedan',
    name: spec.name,
    lat: ll.lat,
    lng: ll.lng,
    heading,
    speed,
    lateralSpeed: 0,
    steerAngle: 0,
    pitchImpulse: 0,
    rollAngle: 0,
    maxSpeed: spec.maxSpeed,
    accel: spec.accel,
    turnRate: spec.turnRate,
    lengthM: spec.lengthM,
    widthM: spec.widthM,
    mass: spec.mass,
    hp: spec.hp,
    maxHp: spec.hp,
    frontDamage: 0,
    rearDamage: 0,
    sideDamage: 0,
    smokeTimer: 0,
    color: spec.colors[0],
    accentColor: spec.accentColor,
    occupiedBy: 'player',
    sirenOn: false,
    hitFlash: 0,
    aiTargetNodeId: '',
    aiPrevNodeId: '',
    aiWaitTimer: 0,
  };
}

test('moto leans progressively according to speed without abrupt snapping or over-leaning', () => {
  const slowMoto = makeMoto(0, -30, 0, 7.0);
  const fastMoto = makeMoto(0, -30, 0, 26.0);

  // Frame 1 (16ms): gradual initiation, never an instant jerk
  stepVehiclePhysics(fastMoto, 0.8, 1, false, 1, 1 / 60, CALDAS_URBAN_BOUNDS);
  const earlyLean = fastMoto.rollAngle ?? 0;
  assert.ok(earlyLean > 0 && earlyLean < 0.05, `lean must initiate smoothly, got ${earlyLean}`);

  // Hold full right turn for ~0.55s on both slow (25 km/h) and fast (94 km/h) motos
  for (let i = 0; i < 32; i++) {
    stepVehiclePhysics(slowMoto, 0.15, 1, false, 1, 1 / 60, CALDAS_URBAN_BOUNDS);
    stepVehiclePhysics(fastMoto, 0.8, 1, false, 1, 1 / 60, CALDAS_URBAN_BOUNDS);
  }
  const slowLean = slowMoto.rollAngle ?? 0;
  const fastLean = fastMoto.rollAngle ?? 0;
  assert.ok(
    slowLean > 0.03 && slowLean < 0.22 && fastLean > slowLean * 2.2,
    `lean must scale progressively with speed (slow=${slowLean.toFixed(3)}, fast=${fastLean.toFixed(3)})`
  );
  assert.ok(
    fastLean > 0.36 && fastLean <= 0.54,
    `high-speed lean should feel sporty yet natural (~0.40-0.50 rad), got ${fastLean}`
  );
  assert.ok(fastMoto.heading > 0.5, `bike must carve right decisively once leaned, heading=${fastMoto.heading}`);
  assert.ok(
    Math.abs(fastMoto.lateralSpeed) < 1.3,
    `carving moto should grip cleanly without car-like lateral mush, lat=${fastMoto.lateralSpeed}`
  );

  // S-curve flick: reverse steering to left -> smooth responsive counter-lean transition within ~0.48s
  for (let i = 0; i < 29; i++) {
    stepVehiclePhysics(fastMoto, 0.8, -1, false, 1, 1 / 60, CALDAS_URBAN_BOUNDS);
  }
  assert.ok((fastMoto.rollAngle ?? 0) < -0.22, `counter-lean transition must reach negative lean smoothly, got ${fastMoto.rollAngle}`);
});

test('moto turns tighter at low speed than sedan and caps reverse to slow foot-paddling', () => {
  const moto = makeMoto(0, -30, 0, 3.0);
  const sedan = makeSedan(0, -30, 0, 3.0);

  for (let i = 0; i < 45; i++) {
    stepVehiclePhysics(moto, 0.15, 1, false, 1, 1 / 60, CALDAS_URBAN_BOUNDS);
    stepVehiclePhysics(sedan, 0.15, 1, false, 1, 1 / 60, CALDAS_URBAN_BOUNDS);
  }
  assert.ok(
    moto.heading > sedan.heading * 1.15,
    `low-speed bike turn (${moto.heading.toFixed(2)}) should be more agile than sedan (${sedan.heading.toFixed(2)})`
  );

  // Reverse test: holding brake/reverse from standstill caps at ~-4.4 m/s (vs sedan -13 m/s)
  const revMoto = makeMoto(0, -30, 0, 0);
  const revSedan = makeSedan(0, -30, 0, 0);
  for (let i = 0; i < 180; i++) {
    stepVehiclePhysics(revMoto, -1, 0, false, 1, 1 / 60, CALDAS_URBAN_BOUNDS);
    stepVehiclePhysics(revSedan, -1, 0, false, 1, 1 / 60, CALDAS_URBAN_BOUNDS);
  }
  assert.equal(revMoto.reversing, true);
  assert.ok(revMoto.speed >= -4.45 && revMoto.speed < -3.5, `moto reverse should paddle around -4.4 m/s, got ${revMoto.speed}`);
  assert.ok((revMoto.motoReversePaddlePhase ?? 0) >= 0);
  assert.ok(revSedan.speed < -10, `sedan reverse speed should remain unaffected (${revSedan.speed})`);
});

test('aero tuck (pitchInput +1 + throttle) increases top speed above nominal maxSpeed', () => {
  const uprightMoto = makeMoto(250, 125.5, 0.005, 38);
  const tuckedMoto = makeMoto(250, 125.5, 0.005, 38);

  for (let i = 0; i < 240; i++) {
    stepVehiclePhysics(uprightMoto, 1, 0, false, 1, 1 / 60, CALDAS_URBAN_BOUNDS, undefined, undefined, undefined, 0);
    stepVehiclePhysics(tuckedMoto, 1, 0, false, 1, 1 / 60, CALDAS_URBAN_BOUNDS, undefined, undefined, undefined, 1);
  }

  assert.ok((tuckedMoto.motoTuck ?? 0) > 0.9, `expected aero tuck engaged, got ${tuckedMoto.motoTuck}`);
  assert.ok(uprightMoto.speed <= uprightMoto.maxSpeed + 0.1);
  assert.ok(
    tuckedMoto.speed > uprightMoto.maxSpeed * 1.09,
    `tucked top speed (${tuckedMoto.speed.toFixed(2)}) must exceed nominal maxSpeed (${uprightMoto.maxSpeed})`
  );
});

test('wheelie (pitchInput -1 + throttle) lifts nose, reduces front steer authority, and propagates to suspension pose', () => {
  const normalMoto = makeMoto(0, -30, 0, 14);
  const wheelieMoto = makeMoto(0, -30, 0, 14);

  for (let i = 0; i < 45; i++) {
    stepVehiclePhysics(normalMoto, 1, 0.8, false, 1, 1 / 60, CALDAS_URBAN_BOUNDS, undefined, undefined, undefined, 0);
    stepVehiclePhysics(wheelieMoto, 1, 0.8, false, 1, 1 / 60, CALDAS_URBAN_BOUNDS, undefined, undefined, undefined, -1);
  }

  assert.ok(
    (wheelieMoto.motoPitchAngle ?? 0) > 0.35,
    `wheelie must pitch nose up > 0.35 rad, got ${wheelieMoto.motoPitchAngle}`
  );
  assert.ok((wheelieMoto.motoWheelie ?? 0) > 0.55, `motoWheelie intensity should be > 0.55, got ${wheelieMoto.motoWheelie}`);
  assert.ok(
    wheelieMoto.heading < normalMoto.heading * 0.65,
    `wheelie must limit steering authority (${wheelieMoto.heading.toFixed(2)} vs ${normalMoto.heading.toFixed(2)})`
  );

  // Suspension pose helper must pass through full wheelie pitch and deep lean for moto
  const pose = computeIndependentWheelAndChassisPose(
    'moto',
    0,
    -30,
    0,
    0.1,
    wheelieMoto.pitchImpulse,
    0.66,
    0,
    () => 0
  );
  assert.ok(pose.chassisPitch > 0.35, `suspension pose must preserve wheelie pitch, got ${pose.chassisPitch}`);
  assert.ok(pose.chassisRoll > 0.6, `suspension pose must preserve deep lean roll, got ${pose.chassisRoll}`);
});

test('stoppie (pitchInput +1 + brake) pitches nose down cleanly and settles when stopped', () => {
  const moto = makeMoto(0, -30, 0, 24);
  let peakStoppie = 0;
  let minPitch = 0;
  for (let i = 0; i < 45; i++) {
    stepVehiclePhysics(moto, -1, 0, false, 1, 1 / 60, CALDAS_URBAN_BOUNDS, undefined, undefined, undefined, 1);
    peakStoppie = Math.max(peakStoppie, moto.motoStoppie ?? 0);
    minPitch = Math.min(minPitch, moto.motoPitchAngle ?? 0);
  }
  assert.ok(minPitch < -0.22, `stoppie must pitch nose down < -0.22 rad, got ${minPitch}`);
  assert.ok(peakStoppie > 0.35, `stoppie intensity must exceed 0.35, got ${peakStoppie}`);

  // Continuing to hold brake until stopped settles bike back level
  for (let i = 0; i < 120; i++) {
    stepVehiclePhysics(moto, -1, 0, false, 1, 1 / 60, CALDAS_URBAN_BOUNDS, undefined, undefined, undefined, 1);
  }
  assert.ok((moto.motoStoppie ?? 0) < 0.08, `stoppie should settle once bike stops, got ${moto.motoStoppie}`);
});

test('handbrake + turn kicks controlled rear-wheel slide and emits skid events', () => {
  const moto = makeMoto(0, -30, 0, 22);
  let skids = 0;
  for (let i = 0; i < 30; i++) {
    stepVehiclePhysics(
      moto,
      0,
      1,
      true,
      1,
      1 / 60,
      CALDAS_URBAN_BOUNDS,
      () => {
        skids++;
      },
      undefined,
      undefined,
      0
    );
  }
  assert.ok(Math.abs(moto.lateralSpeed) > 2.2, `handbrake corner must break rear traction, lat=${moto.lateralSpeed}`);
  assert.ok(skids > 0, 'handbrake moto slide must emit centered rear tire skid trails');
  assert.ok(moto.heading > 0.65, `handbrake slide should rotate bike sharply into corner, heading=${moto.heading}`);
});

test('chase camera applies subtle banking roll, tuck FOV kick, and wheelie lookY lift for motos', () => {
  const state = createChaseCameraState(0);
  const out = stepChaseCamera(state, {
    targetX: 0,
    targetY: 0,
    targetZ: -30,
    heading: 0,
    speed: 32,
    signedSpeed: 32,
    lateralSpeed: 0,
    inVehicle: true,
    isMoto: true,
    preset: 'chase',
    userOrbitOffset: 0,
    cameraPitch: 0.18,
    draggingLook: false,
    trauma: 0,
    timeSec: 1,
    dt: 0.25,
    groundHeightFn: () => 0,
    motoLeanRad: 0.65,
    motoWheelie01: 0.9,
    motoTuck01: 1.0,
  });

  assert.ok(out.rollRad < -0.02 && out.rollRad > -0.06, `expected subtle camera lean bank, got ${out.rollRad}`);
  assert.ok(state.lookY > 1.32, `expected wheelie camera lookY lift, got ${state.lookY}`);
  assert.ok(out.fov > 60, `expected tuck speed FOV boost, got ${out.fov}`);
});

function makePed(id: string, x: number, z: number): Pedestrian {
  const ll = metersXZToLatLng(x, z);
  return {
    id,
    lat: ll.lat,
    lng: ll.lng,
    heading: Math.PI,
    speed: 0.8,
    shirtColor: '#f59e0b',
    hairColor: '#1f2937',
    role: 'citizen',
    state: 'walk',
    koTimer: 0,
    walkPhase: 0,
    hitFlash: 0,
    targetNodeId: 'n1',
    prevNodeId: 'n0',
    sidewalkSide: 1,
    hp: 100,
    maxHp: 100,
    dialogueText: null,
    dialogueTimer: 0,
  };
}

test('moto-vs-NPC impact transfers realistic weight, speed loss, and handlebar instability compared to cars', () => {
  const playerA = createInitialPlayer();
  const moto = makeMoto(260, 125.5, 0, 9.5);
  playerA.vehicleId = moto.id;
  const pedMoto = makePed('ped-weight-moto', 260.9, 125.85); // slightly off-center handlebar clip

  resolveCollisions([moto], playerA, [pedMoto], 1 / 60);

  assert.equal(pedMoto.state, 'ko', 'NPC struck at 9.5 m/s must enter KO ragdoll');
  assert.ok(moto.speed < 7.6, `lightweight moto must lose real momentum hitting 75kg NPC, speed=${moto.speed.toFixed(2)}`);
  assert.ok(Math.abs(moto.yawVel ?? 0) > 1.2, `off-center NPC hit must yank handlebars, yawVel=${moto.yawVel}`);
  assert.ok((moto.tractionLossTimer ?? 0) > 0.14, 'moto must lose brief traction after hitting NPC');
  assert.ok((moto.impactShudder ?? 0) > 0.2, 'moto must shudder from physical NPC impact');
  assert.equal(Boolean(moto.fallen), false, 'moderate upright 9.5 m/s hit should rattle rider without auto-falling');

  // Heavy 4-wheel sedan plows through the same NPC with negligible slowdown or yaw kick
  const playerB = createInitialPlayer();
  const sedan = makeSedan(260, 125.5, 0, 9.5);
  playerB.vehicleId = sedan.id;
  const pedCar = makePed('ped-weight-car', 260.9, 125.85);
  resolveCollisions([sedan], playerB, [pedCar], 1 / 60);
  assert.equal(sedan.speed, 9.5, 'heavy 4-wheel sedan should plow through unaffected');
});

test('high-speed or mid-lean moto-vs-NPC impact triggers combined bike fall and rider ejection', () => {
  // Case A: High-speed direct NPC collision (~19 m/s) dumps moto & vaults rider forward
  const playerFast = createInitialPlayer();
  const fastMoto = makeMoto(260, 125.5, 0, 19.0);
  playerFast.vehicleId = fastMoto.id;
  const pedFast = makePed('ped-fast-crash', 260.95, 125.55);

  let fastEjects = 0;
  resolveCollisions([fastMoto], playerFast, [pedFast], 1 / 60, {
    onMotoEject: () => {
      fastEjects++;
    },
  });
  assert.equal(fastEjects, 1, 'high-speed direct NPC hit must eject player rider');
  assert.equal(fastMoto.fallen, true, 'moto must topple into fallen state');
  assert.equal(playerFast.vehicleId, null, 'player must be ejected off motorcycle');
  assert.equal(playerFast.ragdoll?.phase, 'ragdoll', 'ejected rider must enter Verlet ragdoll physics');
  const ejectedVx = playerFast.ragdoll ? (playerFast.ragdoll.pos[0] - playerFast.ragdoll.prev[0]) * 60 : 0;
  assert.ok(playerFast.speed > 10 && ejectedVx > 10, `ejected rider must carry pre-impact forward inertia, vx=${ejectedVx.toFixed(2)}`);
  assert.equal(pedFast.state, 'ko', 'struck NPC must enter KO ragdoll');

  // Case B: Mid-speed hit (~12 m/s) while deeply leaned (0.48 rad) also dumps bike due to instability
  const playerLean = createInitialPlayer();
  const leanedMoto = makeMoto(260, 125.5, 0, 12.0);
  leanedMoto.rollAngle = 0.48;
  playerLean.vehicleId = leanedMoto.id;
  const pedLean = makePed('ped-lean-crash', 260.9, 125.6);

  let leanEjects = 0;
  resolveCollisions([leanedMoto], playerLean, [pedLean], 1 / 60, {
    onMotoEject: () => {
      leanEjects++;
    },
  });
  assert.equal(leanEjects, 1, 'deeply leaned moto hitting an NPC at 12 m/s must lose balance and eject rider');
  assert.equal(leanedMoto.fallen, true, 'deeply leaned moto must topple on NPC collision');
});

test('moto asphalt carving stays planted and prolonged handbrake kills speed instead of infinite drift', () => {
  const carvingMoto = makeMoto(0, -30, 0, 24);
  let maxCarveLat = 0;
  for (let i = 0; i < 45; i++) {
    stepVehiclePhysics(carvingMoto, 0.7, 0.85, false, 1, 1 / 60, CALDAS_URBAN_BOUNDS);
    maxCarveLat = Math.max(maxCarveLat, Math.abs(carvingMoto.lateralSpeed));
  }
  assert.ok(
    maxCarveLat < 0.9,
    `normal moto carving on asphalt should stay tightly planted without skating, maxLat=${maxCarveLat.toFixed(3)}`
  );

  // Straight handbrake stops cleanly with zero lateral slide
  const straightHb = makeMoto(0, -30, 0, 20);
  for (let i = 0; i < 60; i++) {
    stepVehiclePhysics(straightHb, 0, 0, true, 1, 1 / 60, CALDAS_URBAN_BOUNDS);
  }
  assert.ok(Math.abs(straightHb.heading) < 0.01);
  assert.ok(Math.abs(straightHb.lateralSpeed) < 0.05);
  assert.ok(straightHb.speed < 5.0, `straight handbrake must stop moto firmly, got ${straightHb.speed}`);

  // Holding handbrake + throttle + steering sustains controllable flat-track drift for 3+ seconds
  const heldHb = makeMoto(0, -30, 0, 22);
  let minDriftSpeed = Infinity;
  for (let i = 0; i < 190; i++) {
    const steerIn = Math.abs(heldHb.lateralSpeed) > 6.0 ? 0.35 : 0.88;
    stepVehiclePhysics(heldHb, 1, steerIn, true, 1, 1 / 60, CALDAS_URBAN_BOUNDS);
    if (i >= 45) minDriftSpeed = Math.min(minDriftSpeed, heldHb.speed);
  }
  assert.ok(
    minDriftSpeed >= 10.0,
    `holding handbrake with throttle & steer control must sustain moto drift, minSpeed=${minDriftSpeed.toFixed(2)}`
  );
  assert.ok(
    Math.abs(heldHb.lateralSpeed) >= 1.8,
    `moto must stay in controlled lateral slide during drift, lat=${heldHb.lateralSpeed.toFixed(2)}`
  );
});

test('moto tires anchor parked bike against on-axis spin while keeping launch steering nimble', () => {
  // 1) Parked moto + full steer turns handlebars visibly with zero chassis rotation
  const parkedMoto = makeMoto(0, -30, 0, 0);
  for (let i = 0; i < 36; i++) {
    stepVehiclePhysics(parkedMoto, 0, 1, false, 1, 1 / 60, CALDAS_URBAN_BOUNDS);
  }
  assert.ok(parkedMoto.steerAngle > 0.50, `parked handlebars must steer visually, got ${parkedMoto.steerAngle}`);
  assert.ok(Math.abs(parkedMoto.heading) < 0.001, `parked moto must not spin in place, heading=${parkedMoto.heading}`);

  // 2) Tap throttle + steer then release throttle: bike coasts along tire rolling arc and stops yawing at rest
  const tapMoto = makeMoto(0, -30, 0, 0);
  for (let i = 0; i < 14; i++) {
    stepVehiclePhysics(tapMoto, 0.8, 1, false, 1, 1 / 60, CALDAS_URBAN_BOUNDS);
  }
  for (let i = 0; i < 150; i++) {
    stepVehiclePhysics(tapMoto, 0, 1, false, 1, 1 / 60, CALDAS_URBAN_BOUNDS);
  }
  assert.ok(Math.abs(tapMoto.speed) < 0.15, `tap-coast moto must stop, speed=${tapMoto.speed}`);
  const stoppedHeading = tapMoto.heading;
  for (let i = 0; i < 30; i++) {
    stepVehiclePhysics(tapMoto, 0, 1, false, 1, 1 / 60, CALDAS_URBAN_BOUNDS);
  }
  assert.ok(
    Math.abs(tapMoto.heading - stoppedHeading) < 0.001,
    `stopped moto must not spin in place under steer input, dH=${Math.abs(tapMoto.heading - stoppedHeading)}`
  );

  // 3) Launch from standstill with steer turns crisply
  const launchMoto = makeMoto(0, -30, 0, 0);
  for (let i = 0; i < 51; i++) {
    stepVehiclePhysics(launchMoto, 0.8, 1, false, 1, 1 / 60, CALDAS_URBAN_BOUNDS);
  }
  assert.ok(
    launchMoto.heading > 0.75,
    `launching moto from standstill should turn crisply (>0.75 rad in 0.85s), got ${launchMoto.heading.toFixed(3)}`
  );
});

test('moto acceleration is gradual and braking scales cleanly with speed and tire grip', () => {
  const moto = makeMoto(0, -30, 0, 0);
  for (let i = 0; i < 30; i++) stepVehiclePhysics(moto, 1, 0, false, 1, 1 / 60, CALDAS_URBAN_BOUNDS);
  const s05 = moto.speed;
  for (let i = 0; i < 90; i++) stepVehiclePhysics(moto, 1, 0, false, 1, 1 / 60, CALDAS_URBAN_BOUNDS);
  const s20 = moto.speed;
  assert.ok(s05 > 3.5 && s05 < 7.5, `0.5s moto launch should be smooth (3.5..7.5 m/s), got ${s05.toFixed(2)}`);
  assert.ok(s20 > 18 && s20 < 28, `2.0s moto speed should climb smoothly, got ${s20.toFixed(2)}`);

  const slowMoto = makeMoto(0, -30, 0, 12);
  const fastMoto = makeMoto(0, -30, 0, 38);
  stepVehiclePhysics(slowMoto, -1, 0, false, 1, 1 / 60, CALDAS_URBAN_BOUNDS);
  stepVehiclePhysics(fastMoto, -1, 0, false, 1, 1 / 60, CALDAS_URBAN_BOUNDS);
  assert.ok(12 - slowMoto.speed > (38 - fastMoto.speed) * 1.25, 'high-speed bike braking must carry speed momentum');

  const wetMoto = makeMoto(265, 125.5, 0.005, 28);
  const dryMoto = makeMoto(265, 125.5, 0.005, 28);
  for (let i = 0; i < 90; i++) {
    stepVehiclePhysics(dryMoto, -1, 0, false, 1, 1 / 60, CALDAS_URBAN_BOUNDS);
    stepVehiclePhysics(wetMoto, -1, 0, false, 0.65, 1 / 60, CALDAS_URBAN_BOUNDS);
  }
  assert.ok(
    wetMoto.speed > dryMoto.speed + 4.5,
    `wet grip moto (${wetMoto.speed.toFixed(2)}) must stop slower than dry grip (${dryMoto.speed.toFixed(2)})`
  );
});

test('high-speed head-on moto crash into building wall ejects cleanly with zero NaN or loop stall', async () => {
  const { queryStaticCollidersNear, xToLng, zToLat } = await import('./geo');
  const { stepPlayerOnFoot, resolveCollisions } = await import('./physics');

  // Locate a real building/box collider in the world and aim the motorcycle straight at its face
  const boxCol = queryStaticCollidersNear(0, 0, 220).find((c) => c.kind === 'box');
  assert.ok(boxCol && boxCol.kind === 'box', 'Expected at least one box collider near origin');

  const startX = boxCol.x - boxCol.halfW - 6.0;
  const startZ = boxCol.z;
  const moto = makeMoto(startX, startZ, 0, 32);
  const player = createInitialPlayer();
  player.vehicleId = moto.id;
  player.lat = moto.lat;
  player.lng = moto.lng;

  let ejectCallbacks = 0;
  const idleInput = {
    up: false,
    down: false,
    left: false,
    right: false,
    sprintOrBrake: false,
    sprint: false,
    handbrake: false,
    action: false,
    jumpJustPressed: false,
    interactJustPressed: false,
    honkJustPressed: false,
    missionJustPressed: false,
  };

  for (let f = 0; f < 240; f++) {
    if (player.vehicleId === moto.id) {
      stepVehiclePhysics(
        moto,
        1,
        0,
        false,
        1,
        1 / 60,
        CALDAS_URBAN_BOUNDS,
        undefined,
        undefined,
        {
          player,
          peds: [],
          onMotoEject: (_m, isPlayer) => {
            if (isPlayer) ejectCallbacks++;
          },
        }
      );
    } else {
      stepPlayerOnFoot(player, idleInput, 1 / 60, CALDAS_URBAN_BOUNDS, 0, undefined, [moto]);
    }
    resolveCollisions([moto], player, [], 1 / 60);
    assert.ok(Number.isFinite(player.lat) && Number.isFinite(player.lng), 'player coords must stay finite');
    assert.ok(Number.isFinite(moto.speed) && Number.isFinite(moto.heading), 'moto state must stay finite');
  }

  assert.equal(ejectCallbacks, 1, 'head-on wall crash at 32 m/s must trigger player ejection once');
  assert.equal(player.vehicleId, null, 'player must be ejected off moto');
  assert.equal(player.ragdoll?.phase, 'none', 'ejected player must recover cleanly from wall crash');
  // Smoke check lat/lng helpers stay bounded
  assert.ok(Number.isFinite(xToLng(0)) && Number.isFinite(zToLat(0)));
});

test('computeGamepadMotoPitchInput keeps wheelie strictly in a narrow deep bottom joystick cone', () => {
  // Normal left/right turns and moderate diagonal drift must NEVER trigger wheelie
  assert.equal(computeGamepadMotoPitchInput(1.0, 0.0), 0);
  assert.equal(computeGamepadMotoPitchInput(-0.9, 0.4), 0);
  assert.equal(computeGamepadMotoPitchInput(0.75, 0.65), 0);
  assert.equal(computeGamepadMotoPitchInput(0.5, 0.8), 0);
  assert.equal(computeGamepadMotoPitchInput(0.0, 0.55), 0);

  // Pulling straight down past threshold triggers progressive wheelie
  const mild = computeGamepadMotoPitchInput(0.0, 0.75);
  assert.ok(mild < -0.25 && mild > -0.5, `expected mild wheelie pitch input, got ${mild}`);

  const narrowAngle = computeGamepadMotoPitchInput(0.25, 0.92);
  assert.ok(narrowAngle < -0.6, `expected intentional narrow-cone wheelie input, got ${narrowAngle}`);

  assert.equal(computeGamepadMotoPitchInput(0.0, 1.0), -1);

  // Pushing forward triggers aero tuck/stoppie only outside horizontal steering drift
  assert.equal(computeGamepadMotoPitchInput(0.9, -0.25), 0);
  assert.ok(computeGamepadMotoPitchInput(0.0, -0.8) > 0.7);
});


