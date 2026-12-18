import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CALDAS_CENTER,
  CALDAS_ROAD_NODES,
  findNearestRoadNodeXZ,
  findPursuitRoadNodeChain,
  findShortestRoadPath,
  getTerrainSlopeXZ,
  getTerrainSlopeXZInPlace,
  latToZ,
  lngToX,
  surfaceHeightAtXZ,
} from './geo';
import {
  computeCombinedHeadlightPose,
  computeCombinedHeadlightPoseInPlace,
  computeIndependentWheelAndChassisPose,
  computeIndependentWheelAndChassisPoseInPlace,
  computeTaillightEmitterPoses,
  computeTaillightEmitterPosesInPlace,
  createCombinedHeadlightPoseScratch,
  createIndependentVehiclePoseScratch,
  createTaillightEmitterSetScratch,
  getVehicleChassisSpec,
} from './vehicleSuspension';
import {
  resolveObbVsObb,
  resolveObbVsStaticCollider,
} from './vehicleCollision';
import type { StaticCollider, VehicleKind } from './types';

test('2-part vehicle rig keeps every wheel strictly flush on terrain regardless of chassis pitch/roll/heave', () => {
  const slopedGround = (x: number, z: number) => 2.0 + x * 0.12 - z * 0.08 + Math.sin(x * 0.4) * 0.15;
  const kinds: VehicleKind[] = ['taxi', 'sedan', 'police', 'suv', 'chiva', 'moto'];

  for (const kind of kinds) {
    const spec = getVehicleChassisSpec(kind);
    const pose = computeIndependentWheelAndChassisPose(
      kind,
      14.5,
      -22.3,
      0.65,
      0.32,
      -0.24, // hard nose-dive pitch
      0.21,  // hard cornering roll
      -0.14, // deep suspension compression
      slopedGround
    );

    assert.equal(pose.wheelCount, spec.wheels.length);
    for (let i = 0; i < pose.wheelCount; i++) {
      const w = pose.wheels[i];
      const expectedG = slopedGround(w.worldX, w.worldZ);
      assert.ok(
        Math.abs(w.tireBottomY - expectedG) < 1e-9,
        `${kind} wheel ${i} tireBottomY must equal groundY exactly`
      );
      assert.ok(
        Math.abs(w.worldY - (expectedG + spec.wheels[i].radius)) < 1e-9,
        `${kind} wheel ${i} hub must sit at groundY + radius`
      );
      assert.ok(
        Math.abs(pose.baseY + w.localY - w.worldY) < 1e-9,
        `${kind} wheel ${i} localY + baseY must reconstruct worldY`
      );
    }

    // Chassis must respect independent pitch & roll and never collapse below safe clearance
    assert.ok(Number.isFinite(pose.chassisY));
    assert.ok(pose.chassisY >= -spec.maxCompression - 1e-6);
  }
});

test('zero-GC InPlace pose & lighting helpers match functional wrappers identically', () => {
  const ground = (x: number, z: number) => surfaceHeightAtXZ(x, z);
  const vehScratch = createIndependentVehiclePoseScratch();
  const poseA = computeIndependentWheelAndChassisPose(
    'police',
    12,
    -8,
    1.1,
    -0.25,
    0.09,
    -0.11,
    0.04,
    ground
  );
  computeIndependentWheelAndChassisPoseInPlace(
    'police',
    12,
    -8,
    1.1,
    -0.25,
    0.09,
    -0.11,
    0.04,
    ground,
    vehScratch
  );

  assert.equal(vehScratch.baseY, poseA.baseY);
  assert.equal(vehScratch.chassisY, poseA.chassisY);
  assert.equal(vehScratch.chassisPitch, poseA.chassisPitch);
  assert.equal(vehScratch.chassisRoll, poseA.chassisRoll);
  for (let i = 0; i < poseA.wheelCount; i++) {
    assert.equal(vehScratch.wheels[i].localY, poseA.wheels[i].localY);
    assert.equal(vehScratch.wheels[i].steerYaw, poseA.wheels[i].steerYaw);
  }

  const hlScratch = createCombinedHeadlightPoseScratch();
  const hlA = computeCombinedHeadlightPose(
    'police',
    12,
    -8,
    poseA.baseY,
    poseA.chassisY,
    1.1,
    poseA.chassisPitch,
    ground
  );
  computeCombinedHeadlightPoseInPlace(
    'police',
    12,
    -8,
    poseA.baseY,
    poseA.chassisY,
    1.1,
    poseA.chassisPitch,
    ground,
    hlScratch
  );
  assert.deepEqual(hlScratch, hlA);

  const tlScratch = createTaillightEmitterSetScratch();
  const tlA = computeTaillightEmitterPoses(
    'police',
    12,
    -8,
    poseA.baseY,
    poseA.chassisY,
    1.1,
    poseA.chassisPitch,
    poseA.chassisRoll,
    ground
  );
  computeTaillightEmitterPosesInPlace(
    'police',
    12,
    -8,
    poseA.baseY,
    poseA.chassisY,
    1.1,
    poseA.chassisPitch,
    poseA.chassisRoll,
    ground,
    tlScratch
  );
  assert.equal(tlScratch.count, tlA.length);
  assert.deepEqual(tlScratch.emitters[0], tlA[0]);
  assert.deepEqual(tlScratch.emitters[1], tlA[1]);

  const slopeOut = { pitch: 0, roll: 0 };
  const slopeRef = getTerrainSlopeXZ(12, -8, 1.1);
  getTerrainSlopeXZInPlace(12, -8, 1.1, slopeOut);
  assert.equal(slopeOut.pitch, slopeRef.pitch);
  assert.equal(slopeOut.roll, slopeRef.roll);
});

test('unified headlights are coaxial on vehicle centerline and dynamically track pitch & terrain', () => {
  const flatGround = () => 1.0;
  const heading = 0.4;
  const cosH = Math.cos(heading);
  const sinH = Math.sin(heading);
  const rightX = -sinH;
  const rightZ = cosH;

  const level = computeCombinedHeadlightPose('sedan', 10, 20, 1.0, 0, heading, 0, flatGround);
  const dipped = computeCombinedHeadlightPose('sedan', 10, 20, 1.0, 0, heading, -0.12, flatGround);
  const lifted = computeCombinedHeadlightPose('sedan', 10, 20, 1.0, 0, heading, 0.12, flatGround);

  // Coaxial centerline check: lateral offset from vehicle centerline === 0
  const latSource = (level.sourceX - 10) * rightX + (level.sourceZ - 20) * rightZ;
  const latMain = (level.mainTargetX - 10) * rightX + (level.mainTargetZ - 20) * rightZ;
  const latFill = (level.fillTargetX - 10) * rightX + (level.fillTargetZ - 20) * rightZ;
  assert.ok(Math.abs(latSource) < 1e-9);
  assert.ok(Math.abs(latMain) < 1e-9);
  assert.ok(Math.abs(latFill) < 1e-9);

  // Pitch tracking: braking dive lowers aim target, acceleration squat raises aim target
  assert.ok(dipped.mainTargetY < level.mainTargetY);
  assert.ok(lifted.mainTargetY > level.mainTargetY);
  assert.ok(dipped.fillTargetY < level.fillTargetY);
  assert.ok(lifted.fillTargetY > level.fillTargetY);

  // Compact beam reach check
  const carBeamLen = Math.hypot(level.mainTargetX - 10, level.mainTargetZ - 20);
  assert.ok(carBeamLen <= 24, `expected compact car beam reach <= 24m, got ${carBeamLen}`);

  // Motorcycle headlight beam steers coherently with handlebar steerAngle
  const motoStraight = computeCombinedHeadlightPose('moto', 0, 0, 0, 0, 0, 0, () => 0, 0);
  const motoTurnRight = computeCombinedHeadlightPose('moto', 0, 0, 0, 0, 0, 0, () => 0, 0.45);
  const motoTurnLeft = computeCombinedHeadlightPose('moto', 0, 0, 0, 0, 0, 0, () => 0, -0.45);
  assert.ok(Math.abs(motoStraight.mainTargetZ) < 1e-9);
  assert.ok(motoTurnRight.sourceZ > 0.05 && motoTurnRight.mainTargetZ > 5.0);
  assert.ok(motoTurnLeft.sourceZ < -0.05 && motoTurnLeft.mainTargetZ < -5.0);
  assert.ok(motoTurnRight.fillTargetZ > 1.5 && motoTurnLeft.fillTargetZ < -1.5);
});

test('rear taillights emit symmetrically from BOTH left and right housings on cars, and 1 centered on motos', () => {
  const ground = () => 0.5;
  const heading = 0; // facing +X, right is +Z

  const carEmitters = computeTaillightEmitterPoses('taxi', 0, 0, 0.5, 0, heading, 0, 0, ground);
  assert.equal(carEmitters.length, 2);
  assert.equal(carEmitters[0].side, -1);
  assert.equal(carEmitters[1].side, 1);
  assert.ok(carEmitters[0].lightZ < -0.4, 'left taillight must emit on -Z side');
  assert.ok(carEmitters[1].lightZ > 0.4, 'right taillight must emit on +Z side');
  assert.ok(Math.abs(carEmitters[0].lightZ + carEmitters[1].lightZ) < 1e-9, 'taillights must be symmetric');
  assert.ok(Math.abs(carEmitters[0].groundZ + carEmitters[1].groundZ) < 1e-9);
  assert.ok(carEmitters[0].groundY > 0.5 && carEmitters[0].groundY < 0.6, 'ground glow sits just above asphalt');

  const motoEmitters = computeTaillightEmitterPoses('moto', 0, 0, 0.5, 0, heading, 0, 0, ground);
  assert.equal(motoEmitters.length, 1);
  assert.equal(motoEmitters[0].side, 0);
  assert.ok(Math.abs(motoEmitters[0].lightZ) < 1e-9);
});

test('exact OBB-vs-OBB SAT resolves rotated collisions and recovers deep rear-end impact normals', () => {
  // Side-by-side non-overlapping cars with long length shouldn't collide (unlike bounding circles!)
  const parallelMiss = resolveObbVsObb(0, 0, 0, 2.25, 0.95, 0, 2.3, 0, 2.25, 0.95);
  assert.equal(parallelMiss.hit, false);

  // Rear-end nose overlap separates cleanly along forward +X axis
  const rearEnd = resolveObbVsObb(0, 0, 0, 2.25, 0.95, 4.1, 0, 0, 2.25, 0.95, 18, 0);
  assert.equal(rearEnd.hit, true);
  assert.ok(Math.abs(rearEnd.nx) > 0.95, 'normal must align with longitudinal impact axis');
  assert.ok(rearEnd.overlap > 0.35 && rearEnd.overlap < 0.45);

  // Deep high-speed Chiva-vs-Moto overlap still recovers longitudinal approach normal via TOI
  const deepImpact = resolveObbVsObb(0, 0, 0, 3.4, 1.2, 3.2, 0.1, 0, 1.075, 0.4, 24, 0);
  assert.equal(deepImpact.hit, true);
  assert.ok(Math.abs(deepImpact.nx) > 0.9, 'deep fast overlap must recover approach axis');
});

test('exact OBB-vs-static collider handles circle, box, and polygon obstacles accurately', () => {
  const circleObs: StaticCollider = { id: 'tree_1', kind: 'circle', x: 3.0, z: 0, radius: 1.0 };
  const hitCircle = resolveObbVsStaticCollider(0, 0, 0, 2.25, 0.95, circleObs);
  assert.equal(hitCircle.hit, true);
  assert.ok(hitCircle.nx * hitCircle.overlap < -0.2);

  const boxObs: StaticCollider = { id: 'wall_1', kind: 'box', x: 4.0, z: 0, halfW: 2.0, halfD: 3.0 };
  const hitBox = resolveObbVsStaticCollider(0, 0, 0, 2.25, 0.95, boxObs);
  assert.equal(hitBox.hit, true);
  assert.ok(hitBox.nx * hitBox.overlap < -0.2);

  const polyObs: StaticCollider = {
    id: 'bldg_1',
    kind: 'poly',
    x: 4.0,
    z: 0,
    radius: 3.0,
    pts: [
      [2.0, -2.0],
      [6.0, -2.0],
      [6.0, 2.0],
      [2.0, 2.0],
    ],
  };
  const hitPoly = resolveObbVsStaticCollider(0, 0, 0, 2.25, 0.95, polyObs);
  assert.equal(hitPoly.hit, true);
  assert.ok(hitPoly.nx * hitPoly.overlap < -0.2);
});

test('spatial hash findNearestRoadNodeXZ matches brute-force 100% and A* returns connected routes', () => {
  // Verify spatial hash vs brute force across 60 deterministic coordinates spanning the urban map
  for (let i = 0; i < 60; i++) {
    const x = -520 + ((i * 197) % 1040);
    const z = -520 + ((i * 313) % 1040);
    const fast = findNearestRoadNodeXZ(x, z);

    let bruteBest = CALDAS_ROAD_NODES[0];
    let bruteDistSq = Infinity;
    for (const n of CALDAS_ROAD_NODES) {
      const dx = lngToX(n.lng) - x;
      const dz = latToZ(n.lat) - z;
      const dSq = dx * dx + dz * dz;
      if (dSq < bruteDistSq) {
        bruteDistSq = dSq;
        bruteBest = n;
      }
    }
    const fastDx = lngToX(fast.lng) - x;
    const fastDz = latToZ(fast.lat) - z;
    const fastDistSq = fastDx * fastDx + fastDz * fastDz;
    assert.ok(
      Math.abs(fastDistSq - bruteDistSq) < 1e-6,
      `spatial hash mismatch at (${x}, ${z}): fast=${fast.id} vs brute=${bruteBest.id}`
    );
  }

  // Verify binary-heap A* produces a valid multi-hop route & pursuit chain
  const dest = { lat: CALDAS_CENTER.lat + 0.0045, lng: CALDAS_CENTER.lng - 0.0035 };
  const route = findShortestRoadPath(CALDAS_CENTER, dest);
  assert.ok(route.length >= 4, 'expected multi-waypoint road route');
  assert.equal(route[0].lat, CALDAS_CENTER.lat);
  assert.equal(route[route.length - 1].lat, dest.lat);

  const chain = findPursuitRoadNodeChain(CALDAS_CENTER, dest);
  assert.ok(chain.length >= 2, 'expected pursuit node chain');
});

test('rear taillights are strictly exterior & rearward-aimed so zero light enters car cabin', () => {
  const ground = () => 0.5;
  const heading = 0; // car faces +X, rear bumper is at -halfL
  const kinds: VehicleKind[] = ['taxi', 'sedan', 'police', 'suv', 'chiva', 'moto'];

  for (const kind of kinds) {
    const spec = getVehicleChassisSpec(kind);
    const emitters = computeTaillightEmitterPoses(kind, 0, 0, 0.5, 0, heading, 0, 0, ground);
    for (const em of emitters) {
      // Source sits strictly behind rear hull face (never inside trunk/cabin)
      assert.ok(
        em.lightX <= spec.taillightX - 0.02,
        `${kind} taillight emitter must sit strictly outside rear hull`
      );
      // Aim target points strictly rearward away from car interior
      assert.ok(
        em.targetX < em.lightX - 2.5,
        `${kind} taillight spotlight target must aim strictly rearward`
      );
      // Ground reflection center sits well behind rear bumper so front edge never enters underbody
      const glowHalfLen = spec.taillightCount === 1 ? 0.725 : 0.82;
      const glowFrontEdgeX = em.groundX + glowHalfLen;
      assert.ok(
        glowFrontEdgeX <= spec.taillightX - 0.01,
        `${kind} ground glow front edge (${glowFrontEdgeX}) must stay behind rear hull (${spec.taillightX})`
      );
    }
  }
});

test('rigid-body vehicle impact pushes parked car with spin & airborne hop, and passive physics steps it cleanly', async () => {
  const { CALDAS_URBAN_BOUNDS, metersXZToLatLng } = await import('./geo');
  const { createInitialPlayer } = await import('./worldInit');
  const { resolveCollisions, stepTrafficAI } = await import('./physics');
  const { stepVehicleVerticalAndFallPhysics } = await import('./vehicleImpactPhysics');

  const player = createInitialPlayer();
  const originA = metersXZToLatLng(0, 0);
  const originB = metersXZToLatLng(4.1, 0.45); // off-center rear-corner hit -> strong lever-arm torque!

  const attacker: import('./types').Vehicle = {
    id: 'veh-attacker',
    kind: 'suv',
    name: 'SUV',
    lat: originA.lat,
    lng: originA.lng,
    heading: 0,
    speed: 22,
    lateralSpeed: 0,
    steerAngle: 0,
    pitchImpulse: 0,
    maxSpeed: 32,
    accel: 12,
    turnRate: 2.3,
    mass: 1950,
    lengthM: 4.8,
    widthM: 2.08,
    color: '#1e293b',
    accentColor: '#94a3b8',
    hp: 100,
    maxHp: 100,
    occupiedBy: 'player',
    sirenOn: false,
    aiTargetNodeId: 'n1',
    aiPrevNodeId: 'n0',
    aiWaitTimer: 0,
    hitFlash: 0,
    frontDamage: 0,
    rearDamage: 0,
    sideDamage: 0,
    smokeTimer: 0,
  };
  const parked: import('./types').Vehicle = {
    ...attacker,
    id: 'veh-parked',
    kind: 'sedan',
    name: 'Sedán',
    lat: originB.lat,
    lng: originB.lng,
    speed: 0,
    mass: 1150,
    lengthM: 4.5,
    widthM: 1.9,
    occupiedBy: 'none',
  };
  player.vehicleId = attacker.id;

  const vehicles = [attacker, parked];
  const peds: import('./types').Pedestrian[] = [];

  resolveCollisions(vehicles, player, peds, 1 / 60);

  // Authentic momentum transfer: parked car is violently pushed forward & given spin + vertical pop!
  assert.ok(parked.speed > 10, `expected parked car to be pushed hard, got speed=${parked.speed}`);
  assert.ok(Math.abs(parked.yawVel ?? 0) > 0.3, `expected off-center impact spin yawVel, got ${parked.yawVel}`);
  assert.ok((parked.verticalVel ?? 0) > 1.0, `expected hard impact vertical hop, got ${parked.verticalVel}`);
  assert.ok(attacker.speed < 18, `expected attacker to lose momentum on impact, got ${attacker.speed}`);

  // Step passive physics via stepTrafficAI -> parked car MUST actually move, spin, rise & fall under gravity!
  const parkedStartLng = parked.lng;
  const parkedStartHeading = parked.heading;
  let peakVertY = 0;
  for (let i = 0; i < 90; i++) {
    stepTrafficAI(vehicles, player, 1.0, 1 / 60, i / 60);
    if ((parked.verticalY ?? 0) > peakVertY) peakVertY = parked.verticalY ?? 0;
  }

  assert.ok(parked.lng > parkedStartLng + 0.00004, 'parked car must physically slide forward after impact');
  assert.ok(Math.abs(parked.heading - parkedStartHeading) > 0.05, 'parked car must spin out after off-center hit');
  assert.ok(peakVertY > 0.05, `expected parked car to hop into the air briefly, peakY=${peakVertY}`);
  assert.ok((parked.verticalY ?? 0) < 0.05, 'gravity must bring hopped car back onto the road');

  // Verify 4-wheel suspension arrests a hard landing and produces a smooth damped upward rebound
  parked.verticalY = 0.2;
  parked.verticalVel = -6.0;
  let peakReboundVel = -99;
  for (let i = 0; i < 18; i++) {
    stepVehicleVerticalAndFallPhysics(parked, 0, 0, 1 / 60);
    if ((parked.verticalVel ?? 0) > peakReboundVel) {
      peakReboundVel = parked.verticalVel ?? 0;
    }
  }
  assert.ok((parked.verticalY ?? 0) < 0.08, '4-wheel springs must catch and settle hard landing');
  assert.ok(peakReboundVel > 0.08, `hard landing should produce a damped spring rebound, got ${peakReboundVel}`);
  assert.ok(CALDAS_URBAN_BOUNDS.north > CALDAS_URBAN_BOUNDS.south);
});

test('motorcycle crash ejects BOTH player and NPC riders and physically topples the bike onto its side', async () => {
  const { CALDAS_URBAN_BOUNDS, metersXZToLatLng } = await import('./geo');
  const { createInitialPlayer } = await import('./worldInit');
  const { resolveCollisions, stepPlayerOnFoot, stepTrafficAI } = await import('./physics');
  const { MOTO_FALL_REST_RAD } = await import('./vehicleImpactPhysics');
  const { startHijackSequence, stepHijackSequence } = await import('./hijack');

  // 1) High-speed player on motorcycle slams into oncoming heavy SUV that halts forward momentum
  const player = createInitialPlayer();
  const pMotoPos = metersXZToLatLng(0, 0);
  const suvPos = metersXZToLatLng(3.1, 0);

  const playerMoto: import('./types').Vehicle = {
    id: 'veh-player-moto',
    kind: 'moto',
    name: 'Moto',
    lat: pMotoPos.lat,
    lng: pMotoPos.lng,
    heading: 0,
    speed: 24,
    lateralSpeed: 0,
    steerAngle: 0,
    pitchImpulse: 0,
    maxSpeed: 36,
    accel: 15,
    turnRate: 3.1,
    mass: 240,
    lengthM: 2.15,
    widthM: 0.8,
    color: '#ef4444',
    accentColor: '#111827',
    hp: 100,
    maxHp: 100,
    occupiedBy: 'player',
    sirenOn: false,
    aiTargetNodeId: 'n1',
    aiPrevNodeId: 'n0',
    aiWaitTimer: 0,
    hitFlash: 0,
    frontDamage: 0,
    rearDamage: 0,
    sideDamage: 0,
    smokeTimer: 0,
  };
  const fastSuv: import('./types').Vehicle = {
    ...playerMoto,
    id: 'veh-suv',
    kind: 'suv',
    name: 'SUV',
    lat: suvPos.lat,
    lng: suvPos.lng,
    heading: Math.PI,
    speed: 14,
    mass: 1950,
    lengthM: 4.8,
    widthM: 2.08,
    occupiedBy: 'npc',
  };
  player.vehicleId = playerMoto.id;
  player.lat = playerMoto.lat;
  player.lng = playerMoto.lng;

  let ejectNotifiedPlayer = false;
  const peds: import('./types').Pedestrian[] = [];
  resolveCollisions([fastSuv, playerMoto], player, peds, 1 / 60, {
    onMotoEject: (_m, isPlayer) => {
      if (isPlayer) ejectNotifiedPlayer = true;
    },
  });

  assert.equal(ejectNotifiedPlayer, true, 'player must be ejected on high-speed momentum-stopping crash');
  assert.equal(player.vehicleId, null, 'player must be dismounted from moto');
  assert.equal(playerMoto.occupiedBy, 'none', 'moto must be vacant after rider ejection');
  assert.equal(playerMoto.fallen, true, 'moto must enter fallen physics state');
  assert.equal(player.ragdoll?.phase, 'ragdoll', 'player ejected from moto must enter 12-node 3D ragdoll');
  assert.ok((player.knockTimer ?? 0) > 0.5, 'player must enter ballistic knockdown');
  assert.ok((player.verticalVel ?? 0) > 2.0, 'player must be launched upward into a ballistic arc');

  // Step physics for 1.5s: moto topples onto asphalt, player flies & lands & recovers
  const emptyInput: import('./types').InputSnapshot = {
    up: false,
    down: false,
    left: false,
    right: false,
    sprintOrBrake: false,
    handbrake: false,
    interactJustPressed: false,
    missionJustPressed: false,
    honkJustPressed: false,
  };
  for (let i = 0; i < 160; i++) {
    stepPlayerOnFoot(player, emptyInput, 1 / 60, CALDAS_URBAN_BOUNDS, 0);
    stepTrafficAI([fastSuv, playerMoto], player, 1.0, 1 / 60, i / 60);
  }
  assert.ok(
    Math.abs(Math.abs(playerMoto.fallAngle ?? 0) - MOTO_FALL_REST_RAD) < 0.08,
    `fallen moto must settle onto its side (~${MOTO_FALL_REST_RAD} rad), got ${playerMoto.fallAngle}`
  );
  assert.equal(player.knockTimer, 0, 'player must recover after knockdown timer finishes');
  assert.equal(player.ragdoll?.phase, 'none', 'player ragdoll must transition cleanly back to none after getup');

  // Player mounting fallen moto must upright it cleanly
  const seq = startHijackSequence(player, playerMoto);
  assert.ok(seq, 'player must be able to mount a fallen motorcycle');
  let done = false;
  for (let i = 0; i < 120 && !done; i++) {
    done = stepHijackSequence(seq!, player, playerMoto, peds, 1 / 60).done;
  }
  assert.equal(done, true);
  assert.equal(playerMoto.fallen, false, 'mounting a fallen moto must upright it');
  assert.equal(playerMoto.fallAngle, 0);

  // 2) Gentle low-speed tap on NPC moto must NOT eject the rider
  const npcMotoPos = metersXZToLatLng(20, 0);
  const gentleCarPos = metersXZToLatLng(17.4, 0);
  const npcMoto: import('./types').Vehicle = {
    ...playerMoto,
    id: 'veh-npc-moto',
    lat: npcMotoPos.lat,
    lng: npcMotoPos.lng,
    heading: Math.PI / 2,
    speed: 0,
    occupiedBy: 'npc',
    fallen: false,
    fallAngle: 0,
    fallAngularVel: 0,
    fallSide: undefined,
  };
  const playerCar: import('./types').Vehicle = {
    ...fastSuv,
    id: 'veh-player-car',
    lat: gentleCarPos.lat,
    lng: gentleCarPos.lng,
    heading: 0,
    speed: 2.2,
    occupiedBy: 'player',
  };
  player.vehicleId = playerCar.id;
  resolveCollisions([playerCar, npcMoto], player, peds, 1 / 60);
  assert.equal(npcMoto.fallen, false, 'gentle low-speed tap must NOT topple the motorcycle');
  assert.equal(npcMoto.occupiedBy, 'npc', 'gentle low-speed tap must NOT eject NPC rider');

  // 3) Hard collision on NPC motorcycle -> NPC is thrown off as KO ped & moto falls!
  npcMoto.lat = npcMotoPos.lat;
  npcMoto.lng = npcMotoPos.lng;
  npcMoto.speed = 4;
  npcMoto.lateralSpeed = 0;
  playerCar.lat = gentleCarPos.lat;
  playerCar.lng = gentleCarPos.lng;
  playerCar.speed = 20;
  playerCar.lateralSpeed = 0;

  const pedsBefore = peds.length;
  let ejectNotifiedNpc = false;

  resolveCollisions([playerCar, npcMoto], player, peds, 1 / 60, {
    onMotoEject: (_m, isPlayer) => {
      if (!isPlayer) ejectNotifiedNpc = true;
    },
  });

  assert.equal(ejectNotifiedNpc, true, 'NPC moto rider must be ejected on hard hit');
  assert.equal(npcMoto.occupiedBy, 'none');
  assert.equal(npcMoto.fallen, true);
  assert.equal(peds.length, pedsBefore + 1, 'ejected NPC rider must spawn as physical KO pedestrian');
  const ejectedPed = peds[peds.length - 1];
  assert.equal(ejectedPed.state, 'ko');
  assert.equal(ejectedPed.ragdoll?.phase, 'ragdoll', 'ejected NPC moto rider must enter 12-node 3D ragdoll');
  assert.ok((ejectedPed.verticalVel ?? 0) > 2.0, 'ejected NPC rider must fly ballistically');
});

test('wheel-driven bump & ramp physics: crossing a 6cm curb lifts axles smoothly without center-point jump, and steep crests launch organically', async () => {
  const { stepWheelDrivenVehiclePhysics } = await import('./vehicleImpactPhysics');
  const { metersXZToLatLng } = await import('./geo');

  const pos = metersXZToLatLng(0, 0);
  const car: import('./types').Vehicle = {
    id: 'veh-curb-test',
    kind: 'sedan',
    name: 'Sedan',
    lat: pos.lat,
    lng: pos.lng,
    heading: 0, // driving +X
    speed: 10,
    lateralSpeed: 0,
    steerAngle: 0,
    pitchImpulse: 0,
    maxSpeed: 32,
    accel: 12,
    turnRate: 2.5,
    mass: 1250,
    lengthM: 4.5,
    widthM: 1.9,
    color: '#2563eb',
    accentColor: '#1e293b',
    hp: 100,
    maxHp: 100,
    occupiedBy: 'player',
    sirenOn: false,
    aiTargetNodeId: 'n1',
    aiPrevNodeId: 'n0',
    aiWaitTimer: 0,
    hitFlash: 0,
    frontDamage: 0,
    rearDamage: 0,
    sideDamage: 0,
    smokeTimer: 0,
  };

  // Synthetic 6cm sidewalk curb starting at x >= 5m (smoothly beveled over 0.15m)
  const curbHeight = (x: number) => (x < 5.0 ? 0 : x > 5.15 ? 0.06 : ((x - 5.0) / 0.15) * 0.06);

  // Settle flat on approach x = 0
  let x = 0;
  for (let i = 0; i < 30; i++) {
    stepWheelDrivenVehiclePhysics(car, x, 0, 1 / 60, curbHeight);
  }
  assert.ok(Math.abs(car.bodyY ?? 0) < 0.005, 'car must settle flat at y=0');
  assert.ok(Math.abs(car.bodyPitch ?? 0) < 0.005, 'car must have zero steady-state pitch on flat road');

  // Drive steadily over the 6cm curb at 10 m/s
  let sawFrontNoseLift = false;
  let peakVertY = 0;
  for (let i = 0; i < 90; i++) {
    x += 10 * (1 / 60);
    stepWheelDrivenVehiclePhysics(car, x, 0, 1 / 60, curbHeight);
    // When front axle (x + ~1.37) is on curb (> 5.15) and rear axle (x - ~1.33) is still on road (< 5.0)
    if (x > 4.0 && x < 6.0 && (car.bodyPitch ?? 0) > 0.01) {
      sawFrontNoseLift = true;
    }
    if ((car.verticalY ?? 0) > peakVertY) peakVertY = car.verticalY ?? 0;
  }

  assert.equal(sawFrontNoseLift, true, 'front wheels hitting curb first must lift the nose smoothly');
  assert.ok(
    peakVertY < 0.06,
    `crossing a 6cm curb must NOT cause an artificial center-point jump, got peakVertY=${peakVertY}`
  );
  assert.ok(
    Math.abs((car.bodyY ?? 0) - 0.06) < 0.012,
    `car bodyY must converge smoothly to 0.06m sidewalk height, got ${car.bodyY}`
  );

  // Now drive fast (28 m/s) up a steep ramp crest (rises 1.2m over 6m then drops flat) -> organic wheel launch!
  const rampHeight = (rx: number) => {
    if (rx < 25) return 0;
    if (rx < 31) return ((rx - 25) / 6) * 1.2;
    return 0;
  };
  let rx = 20;
  car.bodyY = 0;
  car.verticalY = 0;
  car.verticalVel = 0;
  car.bodyPitch = 0;
  car.pitchVel = 0;
  let peakRampAir = 0;
  let maxDroop = 0;
  for (let i = 0; i < 120; i++) {
    rx += 28 * (1 / 60);
    stepWheelDrivenVehiclePhysics(car, rx, 0, 1 / 60, rampHeight);
    if ((car.verticalY ?? 0) > peakRampAir) peakRampAir = car.verticalY ?? 0;
    if (car.wheelDroop) {
      for (const d of car.wheelDroop) if (d > maxDroop) maxDroop = d;
    }
  }
  assert.ok(peakRampAir > 0.45, `fast ramp launch should send car genuinely airborne, got peak=${peakRampAir}`);
  assert.ok(maxDroop > 0.08, `airborne wheels must droop downward naturally, got maxDroop=${maxDroop}`);
  assert.ok((car.verticalY ?? 0) < 0.04, 'gravity & 4-wheel springs must land the car back cleanly');
});

test('dynamic vehicle collision momentum scales 3D pitch/roll/shudder/traction-loss by force and vehicle CG height', async () => {
  const { applyRigidBodyVehicleCollisionInPlace } = await import('./vehicleImpactPhysics');
  const { metersXZToLatLng } = await import('./geo');

  const makeCar = (id: string, kind: 'sedan' | 'suv', x: number, z: number, heading: number, speed: number): import('./types').Vehicle => {
    const ll = metersXZToLatLng(x, z);
    return {
      id,
      kind,
      name: kind,
      lat: ll.lat,
      lng: ll.lng,
      heading,
      speed,
      lateralSpeed: 0,
      steerAngle: 0,
      pitchImpulse: 0,
      maxSpeed: 34,
      accel: 12,
      turnRate: 2.5,
      mass: kind === 'suv' ? 1850 : 1200,
      lengthM: kind === 'suv' ? 4.8 : 4.5,
      widthM: kind === 'suv' ? 2.08 : 1.9,
      color: '#ef4444',
      accentColor: '#111827',
      hp: 100,
      maxHp: 100,
      occupiedBy: 'npc',
      sirenOn: false,
      aiTargetNodeId: 'n1',
      aiPrevNodeId: 'n0',
      aiWaitTimer: 0,
      hitFlash: 0,
      frontDamage: 0,
      rearDamage: 0,
      sideDamage: 0,
      smokeTimer: 0,
    };
  };

  // Heavy T-bone into stationary sedan vs light tap
  const rammerHeavy = makeCar('ram-h', 'suv', -2.8, 0, 0, 22);
  const victimHeavy = makeCar('vic-h', 'sedan', 0, 0, Math.PI / 2, 0);
  const outHeavy = { closingSpeed: 0, jNormal: 0, deltaVa: 0, deltaVb: 0 };
  applyRigidBodyVehicleCollisionInPlace(rammerHeavy, victimHeavy, -2.8, 0, 0, 0, 1, 0, -0.95, 0.4, outHeavy);

  const rammerLight = makeCar('ram-l', 'suv', -2.8, 0, 0, 3.0);
  const victimLight = makeCar('vic-l', 'sedan', 0, 0, Math.PI / 2, 0);
  const outLight = { closingSpeed: 0, jNormal: 0, deltaVa: 0, deltaVb: 0 };
  applyRigidBodyVehicleCollisionInPlace(rammerLight, victimLight, -2.8, 0, 0, 0, 1, 0, -0.95, 0.4, outLight);

  assert.ok(outHeavy.deltaVb > outLight.deltaVb * 5, 'heavy T-bone must impart dramatically higher delta-V');
  assert.ok(Math.abs(victimHeavy.rollVel ?? 0) > Math.abs(victimLight.rollVel ?? 0) * 4, 'side T-bone must impart strong 3D roll velocity');
  assert.ok((victimHeavy.impactShudder ?? 0) > 0.7, 'heavy impact must excite chassis shudder recoil');
  assert.ok((victimHeavy.tractionLossTimer ?? 0) > 0.3, 'heavy impact must trigger transient tire traction loss');
  assert.equal(victimLight.tractionLossTimer ?? 0, 0, 'gentle low-speed tap must NOT cause traction loss');
});

test('Euphoria active-balance stumble, secondary collapse, airborne bracing, and smooth crouch-to-stand get-up', async () => {
  const { triggerEuphoriaStumble, triggerEuphoriaLaunch, stepEuphoriaBody } = await import('./euphoriaPhysics');
  const { createInitialPlayer } = await import('./worldInit');
  const { CALDAS_URBAN_BOUNDS } = await import('./geo');

  const noWalls = (x: number, z: number) => ({ x, z, hit: false });
  const player = createInitialPlayer();

  // 1) Moderate nudge triggers active-balance STUMBLE with limb/head recoil & recovers cleanly without falling
  const st = triggerEuphoriaStumble(player, 2.8, 0.9, 0.45);
  assert.equal(st.phase, 'stumble');
  assert.ok(Math.abs(st.torsoPitchVel) > 1.0 && Math.abs(st.headPitchVel) > 2.0, 'stumble must trigger torso & neck whiplash');
  let stillActive = true;
  for (let i = 0; i < 120 && stillActive; i++) {
    stillActive = stepEuphoriaBody(player, 1 / 60, CALDAS_URBAN_BOUNDS, noWalls, true);
  }
  assert.equal(stillActive, false, 'moderate stumble must recover balance smoothly back to normal locomotion');
  assert.equal(player.euphoria?.phase, 'none');

  // 2) Second hit during stumble collapses active balance into full tumble
  triggerEuphoriaStumble(player, 2.5, 0.5, 0.5);
  stepEuphoriaBody(player, 1 / 60, CALDAS_URBAN_BOUNDS, noWalls, true);
  const collapsed = triggerEuphoriaStumble(player, 4.5, 1.0, 0.8);
  assert.ok(
    collapsed.phase === 'airborne' || collapsed.phase === 'tumble',
    `second impact while stumbling must break balance into tumble/airborne, got ${collapsed.phase}`
  );

  // 3) Hard launch: airborne -> tumble -> settled -> smooth getupProgress (0..1) -> none
  const p2 = createInitialPlayer();
  const launched = triggerEuphoriaLaunch(p2, 6.5, 2.2, 0.4, 3.6, 4.2, 0.55);
  assert.equal(launched.phase, 'airborne');
  const seenPhases = new Set<string>(['airborne']);
  let sawMidGetup = false;
  let active = true;
  for (let i = 0; i < 240 && active; i++) {
    active = stepEuphoriaBody(p2, 1 / 60, CALDAS_URBAN_BOUNDS, noWalls, true);
    const curPhase = String(launched.phase);
    seenPhases.add(curPhase);
    if (curPhase === 'getup' && launched.getupProgress > 0.2 && launched.getupProgress < 0.8) {
      sawMidGetup = true;
    }
  }
  assert.ok(seenPhases.has('tumble'), 'Euphoria launch must transition through ground tumble');
  assert.ok(seenPhases.has('getup'), 'Euphoria recovery must transition through smooth get-up');
  assert.equal(sawMidGetup, true, 'get-up must smoothly interpolate getupProgress instead of snapping');
  assert.equal(active, false, 'Euphoria must cleanly hand control back to normal locomotion');
  assert.equal(p2.euphoria?.phase, 'none');
});

test('12-node 3D Verlet ragdoll: holds bone lengths, bends elbows & knees, drapes over curbs without clipping, sleeps, and wakes on live vehicle impact', async () => {
  const {
    RAGDOLL_BONES,
    RAGDOLL_NODE_COUNT,
    RAGDOLL_NODE_RADIUS,
    RN_ELBOW_L,
    RN_ELBOW_R,
    RN_FOOT_L,
    RN_FOOT_R,
    RN_HAND_L,
    RN_HAND_R,
    RN_HEAD,
    RN_KNEE_L,
    RN_KNEE_R,
    RN_PELVIS,
    RN_SHOULDER_L,
    RN_SHOULDER_R,
    applyRagdollImpulse,
    stepRagdoll,
    triggerRagdoll,
  } = await import('./ragdollPhysics');
  const { CALDAS_URBAN_BOUNDS, metersXZToLatLng } = await import('./geo');
  const { applyWeaponShotImpact, applyUnarmedMeleeAttack } = await import('./weapons');
  const { createInitialPlayer } = await import('./worldInit');

  const noWalls = (x: number, z: number) => ({ x, z, hit: false });
  // Synthetic 14cm sidewalk curb at x >= 2.2m to verify genuine per-node terrain draping
  const curbTerrain = (x: number) => (x < 2.1 ? 0 : x > 2.25 ? 0.14 : ((x - 2.1) / 0.15) * 0.14);

  const originLL = metersXZToLatLng(0, 0);
  const ped: import('./types').Pedestrian = {
    id: 'ped-ragdoll-1',
    lat: originLL.lat,
    lng: originLL.lng,
    heading: 0,
    speed: 0,
    shirtColor: '#e11d48',
    hairColor: '#111827',
    role: 'citizen',
    state: 'ko',
    koTimer: 999,
    walkPhase: 0,
    hitFlash: 0,
    targetNodeId: 'n1',
    prevNodeId: 'n0',
    sidewalkSide: 1,
    hp: 0,
    maxHp: 100,
    dialogueText: null,
    dialogueTimer: 0,
  };

  const r = triggerRagdoll(ped, {
    vx: 9.5,
    vy: 3.4,
    vz: 1.2,
    spinRate: 4.5,
    impactZone: 'bumper_legs',
    impactDirX: 1,
    impactDirY: 0.25,
    impactDirZ: 0.1,
    impactStrength: 10,
    holdDurationSec: 999,
    alive: false,
  });

  assert.equal(r.phase, 'ragdoll');

  const jointAngleDeg = (pos: Float32Array, a: number, mid: number, b: number): number => {
    const ux = pos[a * 3] - pos[mid * 3];
    const uy = pos[a * 3 + 1] - pos[mid * 3 + 1];
    const uz = pos[a * 3 + 2] - pos[mid * 3 + 2];
    const vx = pos[b * 3] - pos[mid * 3];
    const vy = pos[b * 3 + 1] - pos[mid * 3 + 1];
    const vz = pos[b * 3 + 2] - pos[mid * 3 + 2];
    const lu = Math.hypot(ux, uy, uz) || 1;
    const lv = Math.hypot(vx, vy, vz) || 1;
    const cos = Math.max(-1, Math.min(1, (ux * vx + uy * vy + uz * vz) / (lu * lv)));
    return (Math.acos(cos) * 180) / Math.PI;
  };

  let maxBoneRelErr = 0;
  let worstGroundPen = 0;
  let minLimbAngleDeg = 180;
  let slept = false;

  for (let frame = 0; frame < 260; frame++) {
    stepRagdoll(ped, 1 / 60, CALDAS_URBAN_BOUNDS, noWalls, false, curbTerrain);

    for (const [a, b, rest] of RAGDOLL_BONES) {
      const dist = Math.hypot(
        r.pos[b * 3] - r.pos[a * 3],
        r.pos[b * 3 + 1] - r.pos[a * 3 + 1],
        r.pos[b * 3 + 2] - r.pos[a * 3 + 2]
      );
      const relErr = Math.abs(dist - rest) / rest;
      if (relErr > maxBoneRelErr) maxBoneRelErr = relErr;
    }

    for (let i = 0; i < RAGDOLL_NODE_COUNT; i++) {
      const gy = curbTerrain(r.pos[i * 3]);
      const pen = gy + RAGDOLL_NODE_RADIUS[i] - r.pos[i * 3 + 1];
      if (pen > worstGroundPen) worstGroundPen = pen;
    }

    const angles = [
      jointAngleDeg(r.pos, RN_SHOULDER_L, RN_ELBOW_L, RN_HAND_L),
      jointAngleDeg(r.pos, RN_SHOULDER_R, RN_ELBOW_R, RN_HAND_R),
      jointAngleDeg(r.pos, RN_PELVIS, RN_KNEE_L, RN_FOOT_L),
      jointAngleDeg(r.pos, RN_PELVIS, RN_KNEE_R, RN_FOOT_R),
    ];
    for (const ang of angles) {
      if (ang < minLimbAngleDeg) minLimbAngleDeg = ang;
    }

    if (r.sleeping) {
      slept = true;
      break;
    }
  }

  assert.ok(maxBoneRelErr < 0.04, `ragdoll bone lengths must stay rigid within 4%, got ${(maxBoneRelErr * 100).toFixed(2)}%`);
  assert.ok(worstGroundPen < 0.005, `no ragdoll node may clip underground, got pen=${worstGroundPen.toFixed(4)}m`);
  assert.ok(minLimbAngleDeg < 155, `ragdoll elbows/knees must genuinely articulate/bend, got minAngle=${minLimbAngleDeg.toFixed(1)}deg`);
  assert.equal(slept, true, 'dead ragdoll must settle cleanly into sleeping optimization');

  // Waking a sleeping fallen ragdoll via live vehicle impact
  const pelXBefore = r.pos[RN_PELVIS * 3];
  applyRagdollImpulse(r, 8.5, 2.2, 1.5, pelXBefore, r.pos[RN_PELVIS * 3 + 2], 1.8);
  assert.equal(r.sleeping, false, 'live impact must wake a sleeping ragdoll');
  for (let f = 0; f < 15; f++) {
    stepRagdoll(ped, 1 / 60, CALDAS_URBAN_BOUNDS, noWalls, false, curbTerrain);
  }
  assert.ok(r.pos[RN_PELVIS * 3] > pelXBefore + 0.5, 'woken ragdoll must displace physically from vehicle impulse');

  // Fatal headshot & melee KO must both create active 12-node dead ragdolls
  const player = createInitialPlayer();
  player.lat = originLL.lat;
  player.lng = originLL.lng;
  player.heading = 0;

  const shotLL = metersXZToLatLng(5, 0);
  const shotPed: import('./types').Pedestrian = {
    ...ped,
    id: 'ped-headshot',
    lat: shotLL.lat,
    lng: shotLL.lng,
    state: 'walk',
    hp: 60,
    ragdoll: undefined,
  };
  applyWeaponShotImpact(
    {
      kind: 'ped',
      distance: 5,
      x: 5,
      y: 1.5,
      z: 0,
      nx: -1,
      ny: 0,
      nz: 0,
      targetId: shotPed.id,
      isHeadshot: true,
    },
    0,
    0,
    player,
    [],
    [shotPed]
  );
  assert.equal(shotPed.state, 'ko');
  assert.equal(shotPed.ragdoll?.phase, 'ragdoll', 'fatal headshot must trigger 12-node ragdoll');
  assert.equal(shotPed.ragdoll?.alive, false);
  const headVx = (shotPed.ragdoll!.pos[RN_HEAD * 3] - shotPed.ragdoll!.prev[RN_HEAD * 3]) * 60;
  assert.ok(headVx > 3.5, `headshot must kick HEAD backward along shot direction, got headVx=${headVx.toFixed(2)}`);

  const punchLL = metersXZToLatLng(1.1, 0);
  const punchPed: import('./types').Pedestrian = {
    ...ped,
    id: 'ped-melee-ko',
    lat: punchLL.lat,
    lng: punchLL.lng,
    state: 'walk',
    hp: 20,
    ragdoll: undefined,
  };
  const meleeRes = applyUnarmedMeleeAttack(player, [punchPed]);
  assert.equal(meleeRes.hitPed?.id, punchPed.id);
  assert.equal(meleeRes.pedKilled, true);
  assert.equal(punchPed.ragdoll?.phase, 'ragdoll', 'fatal melee punch must trigger 12-node ragdoll');
});

test('steering never locks over bumps and curbs while driving', async () => {
  const { CALDAS_URBAN_BOUNDS, metersXZToLatLng } = await import('./geo');
  const { stepVehiclePhysics } = await import('./physics');
  const { stepWheelDrivenVehiclePhysics } = await import('./vehicleImpactPhysics');

  const startLL = metersXZToLatLng(0, 0);
  const car: import('./types').Vehicle = {
    id: 'veh-bump-steer',
    kind: 'sedan',
    name: 'Sedán',
    lat: startLL.lat,
    lng: startLL.lng,
    heading: 0,
    speed: 14,
    lateralSpeed: 0,
    steerAngle: 0.4,
    pitchImpulse: 0,
    bodyY: 0,
    verticalY: 0,
    verticalVel: 0,
    groundedWheelCount: 4,
    maxSpeed: 36,
    accel: 17,
    turnRate: 2.6,
    mass: 1400,
    lengthM: 4.45,
    widthM: 1.84,
    color: '#2563eb',
    accentColor: '#94a3b8',
    hp: 110,
    maxHp: 110,
    occupiedBy: 'player',
    sirenOn: false,
    aiTargetNodeId: 'n1',
    aiPrevNodeId: 'n0',
    aiWaitTimer: 0,
    hitFlash: 0,
    frontDamage: 0,
    rearDamage: 0,
    sideDamage: 0,
    smokeTimer: 0,
  };

  // Drive over repeated 7cm asphalt bumps/potholes while holding right steering (steer = 1)
  const bumpyGround = (x: number, z: number) =>
    Math.sin(x * 1.4 + z * 0.6) > 0.2 ? 0.07 : 0;

  let x = 0;
  let z = 0;
  let minHeadingStep = Infinity;
  for (let i = 0; i < 60; i++) {
    const prevHeading = car.heading;
    stepVehiclePhysics(car, 1, 1, false, 1.0, 1 / 60, CALDAS_URBAN_BOUNDS);
    x += Math.cos(car.heading) * car.speed * (1 / 60);
    z += Math.sin(car.heading) * car.speed * (1 / 60);
    stepWheelDrivenVehiclePhysics(car, x, z, 1 / 60, bumpyGround);
    const dH = Math.abs(car.heading - prevHeading);
    if (dH < minHeadingStep) minHeadingStep = dH;
  }

  assert.ok(
    minHeadingStep > 0.005,
    `steering must NEVER lock up over bumps/potholes, got minHeadingStep=${minHeadingStep}`
  );
  assert.ok(car.heading > 0.6, `vehicle must turn smoothly over bumpy terrain, got heading=${car.heading}`);
});

test('high-speed head-on motorcycle crashes launch rider FORWARD preserving motorcycle momentum', async () => {
  const { CALDAS_URBAN_BOUNDS, latToZ, lngToX, metersXZToLatLng } = await import('./geo');
  const { resolveCollisions, stepVehiclePhysics } = await import('./physics');
  const { createInitialPlayer } = await import('./worldInit');

  // 1) Head-on crash into a static wall at high speed (near Parque wall)
  const player1 = createInitialPlayer();
  const wallStart = metersXZToLatLng(-18, -10);
  const motoWall: import('./types').Vehicle = {
    id: 'veh-moto-wall',
    kind: 'moto',
    name: 'Moto',
    lat: wallStart.lat,
    lng: wallStart.lng,
    heading: 0, // +X
    speed: 38,
    lateralSpeed: 0,
    steerAngle: 0,
    pitchImpulse: 0,
    maxSpeed: 41,
    accel: 22.5,
    turnRate: 3.35,
    mass: 240,
    lengthM: 2.15,
    widthM: 0.85,
    color: '#ef4444',
    accentColor: '#f4f1ea',
    hp: 75,
    maxHp: 75,
    occupiedBy: 'player',
    sirenOn: false,
    aiTargetNodeId: 'n1',
    aiPrevNodeId: 'n0',
    aiWaitTimer: 0,
    hitFlash: 0,
    frontDamage: 0,
    rearDamage: 0,
    sideDamage: 0,
    smokeTimer: 0,
  };
  player1.vehicleId = motoWall.id;
  player1.lat = motoWall.lat;
  player1.lng = motoWall.lng;

  // Test direct triggerMotoCrashEjection with pre-impact forward velocity vs opposing wall normal
  const { triggerMotoCrashEjection } = await import('./vehicleImpactPhysics');
  const peds1: import('./types').Pedestrian[] = [];
  // Simulate post-rebound moto state (moto bounced backward to -11.4 m/s while preVx was +38 m/s!)
  motoWall.speed = -11.4;
  const ejectedWall = triggerMotoCrashEjection(motoWall, -1, 0, 38, player1, peds1, {
    preVx: 38,
    preVz: 0,
  });
  assert.equal(ejectedWall, true);
  assert.ok(
    (player1.knockVx ?? 0) > 25,
    `head-on wall crash must launch rider FORWARD (+X) preserving speed, got knockVx=${player1.knockVx}`
  );

  // 2) Live vehicle-vs-vehicle head-on crash: fast moto (+36 m/s in +X) hits oncoming/parked SUV
  const player2 = createInitialPlayer();
  const motoCarStart = metersXZToLatLng(0, 0);
  const suvStart = metersXZToLatLng(2.9, 0);
  const motoHeadOn: import('./types').Vehicle = {
    ...motoWall,
    id: 'veh-moto-headon',
    lat: motoCarStart.lat,
    lng: motoCarStart.lng,
    heading: 0,
    speed: 36,
    occupiedBy: 'player',
    fallen: false,
    fallAngle: 0,
    fallSide: undefined,
  };
  const blockingSuv: import('./types').Vehicle = {
    ...motoWall,
    id: 'veh-blocking-suv',
    kind: 'suv',
    name: 'Campero',
    lat: suvStart.lat,
    lng: suvStart.lng,
    heading: Math.PI, // facing oncoming (-X)
    speed: 8, // moving toward the moto!
    mass: 1950,
    lengthM: 4.75,
    widthM: 2.02,
    occupiedBy: 'npc',
  };
  player2.vehicleId = motoHeadOn.id;
  player2.lat = motoHeadOn.lat;
  player2.lng = motoHeadOn.lng;
  const peds2: import('./types').Pedestrian[] = [];

  resolveCollisions([motoHeadOn, blockingSuv], player2, peds2, 1 / 60);
  assert.equal(player2.vehicleId, null, 'player must be ejected on head-on moto vs SUV impact');
  assert.ok(
    (player2.knockVx ?? 0) > 20,
    `head-on moto-vs-SUV impact must throw rider FORWARD (+X) over bars, got knockVx=${player2.knockVx}`
  );
  // Ensure stepVehiclePhysics compiles cleanly with bounds
  stepVehiclePhysics(blockingSuv, 0, 0, false, 1, 1 / 60, CALDAS_URBAN_BOUNDS);
  assert.ok(Number.isFinite(lngToX(player2.lng)) && Number.isFinite(latToZ(player2.lat)));
});

test('streamed/recycled vehicles and downhill AI traffic always ground bodyY onto surfaceHeightAtXZ (never float)', async () => {
  const { groundHeightAtXZ, latToZ, lngToX, metersXZToLatLng, surfaceHeightAtXZ } = await import('./geo');
  const { syncWorldPopulationBubble } = await import('./populationStreaming');
  const { stepTrafficAI } = await import('./physics');
  const { createInitialPlayer, createInitialVehicles } = await import('./worldInit');

  const vehicles = createInitialVehicles();
  for (const v of vehicles) {
    const sx = lngToX(v.lng);
    const sz = latToZ(v.lat);
    assert.ok(
      Math.abs((v.bodyY ?? 0) - surfaceHeightAtXZ(sx, sz)) < 0.01,
      `initial vehicle ${v.id} must spawn flush on terrain, bodyY=${v.bodyY}, surf=${surfaceHeightAtXZ(sx, sz)}`
    );
  }

  // Place player on high Cristo Rey hillside (-460, 0) where terrain > 3m, let vehicles settle with high bodyY,
  // then teleport back to Parque (0, 0) so recycled vehicles move to flat terrain and MUST reset bodyY!
  const player = createInitialPlayer();
  const hillLL = metersXZToLatLng(-460, 0);
  player.lat = hillLL.lat;
  player.lng = hillLL.lng;
  assert.ok(groundHeightAtXZ(-460, 0) > 2.5);

  const peds: import('./types').Pedestrian[] = [];
  const cfg = {
    targetNpcVehicles: 14,
    targetPeds: 10,
    vehicleDespawnDistM: 120,
    vehicleSpawnMinM: 45,
    vehicleSpawnMaxM: 105,
    pedDespawnDistM: 90,
    pedSpawnMinM: 25,
    pedSpawnMaxM: 75,
  };
  const counters = { vehicle: 100, ped: 100 };

  let rngSeed = 42;
  const rng = () => {
    rngSeed = (rngSeed * 1664525 + 1013904223) >>> 0;
    return rngSeed / 4294967296;
  };

  syncWorldPopulationBubble(player, vehicles, peds, cfg, counters, rng);
  // Simulate elevated hillside bodyY on all hillside vehicles
  for (const v of vehicles) {
    if (v.occupiedBy === 'npc') {
      v.bodyY = surfaceHeightAtXZ(lngToX(v.lng), latToZ(v.lat));
      v.verticalY = 0.6;
    }
  }

  // Teleport player back to central plaza (0, 0) and recycle out-of-bubble vehicles
  const centerLL = metersXZToLatLng(0, 0);
  player.lat = centerLL.lat;
  player.lng = centerLL.lng;
  syncWorldPopulationBubble(player, vehicles, peds, cfg, counters, rng);
  stepTrafficAI(vehicles, player, 1.0, 1 / 60, 1.0);

  for (const v of vehicles) {
    if (v.occupiedBy !== 'npc') continue;
    const vx = lngToX(v.lng);
    const vz = latToZ(v.lat);
    const expectedY = surfaceHeightAtXZ(vx, vz);
    assert.ok(
      Math.abs((v.bodyY ?? expectedY) - expectedY) < 0.08,
      `recycled/AI vehicle ${v.id} must stay grounded on surface (${expectedY.toFixed(2)}), got bodyY=${v.bodyY}`
    );
    assert.ok((v.verticalY ?? 0) < 0.05, `AI/recycled vehicle must not hover, got verticalY=${v.verticalY}`);
  }
});

test('pedestrian car hit uses tight hull OBB (reduced side radius) and heavier low-flight ragdoll impulse', async () => {
  const { metersXZToLatLng } = await import('./geo');
  const { resolveCollisions } = await import('./physics');
  const { createInitialPlayer } = await import('./worldInit');

  const player = createInitialPlayer();
  const chivaLL = metersXZToLatLng(0, 0);
  const chiva: import('./types').Vehicle = {
    id: 'veh-chiva-hit',
    kind: 'chiva',
    name: 'Chiva',
    lat: chivaLL.lat,
    lng: chivaLL.lng,
    heading: 0, // +X
    speed: 18,
    lateralSpeed: 0,
    steerAngle: 0,
    pitchImpulse: 0,
    maxSpeed: 26,
    accel: 11,
    turnRate: 1.75,
    lengthM: 7.1,
    widthM: 2.38,
    mass: 4200,
    hp: 250,
    maxHp: 250,
    color: '#0284c7',
    accentColor: '#f59e0b',
    occupiedBy: 'player',
    sirenOn: false,
    aiTargetNodeId: 'n1',
    aiPrevNodeId: 'n0',
    aiWaitTimer: 0,
    hitFlash: 0,
    frontDamage: 0,
    rearDamage: 0,
    sideDamage: 0,
    smokeTimer: 0,
  };
  player.vehicleId = chiva.id;

  // Ped A: directly in front bumper path (x=3.2, z=0) -> MUST be hit
  // Ped B: beside the bus (x=0.2, z=2.1) — outside 2.38/2 + 0.24 = 1.43m, yet inside old 3.7m circle! -> MUST NOT be hit
  const pedALL = metersXZToLatLng(3.2, 0);
  const pedBLL = metersXZToLatLng(0.2, 2.1);
  const pedA: import('./types').Pedestrian = {
    id: 'ped-front-hit',
    lat: pedALL.lat,
    lng: pedALL.lng,
    heading: 0,
    speed: 1.4,
    shirtColor: '#e11d48',
    hairColor: '#111827',
    role: 'citizen',
    state: 'walk',
    koTimer: 0,
    walkPhase: 0,
    hitFlash: 0,
    targetNodeId: 'n1',
    hp: 100,
    maxHp: 100,
    dialogueText: null,
    dialogueTimer: 0,
  };
  const pedB: import('./types').Pedestrian = {
    ...pedA,
    id: 'ped-side-safe',
    lat: pedBLL.lat,
    lng: pedBLL.lng,
  };

  resolveCollisions([chiva], player, [pedA, pedB], 1 / 60);

  assert.equal(pedB.state, 'walk', 'pedestrian standing outside chiva side width must NOT be swept by circular radius');
  assert.equal(pedA.state, 'ko', 'pedestrian directly in bumper path must be struck');
  assert.ok(
    (pedA.verticalVel ?? 0) <= 3.6 && (pedA.speed ?? 0) <= 10.0,
    `struck ped must have heavier, bounded launch (vy=${pedA.verticalVel}, speed=${pedA.speed})`
  );
});

test('surfaceHeightAtXZ matches asphalt and raised sidewalk heights 1:1 with zero tire sink', async () => {
  const {
    CALDAS_ROAD_SEGMENTS,
    SURFACE_SIDEWALK_HEIGHT,
    asphaltYOffsetForRoadClass,
    groundHeightAtXZ,
    surfaceHeightAtXZ,
  } = await import('./geo');

  let checkedRoads = 0;
  for (const seg of CALDAS_ROAD_SEGMENTS) {
    if (seg.roadClass > 4) continue;
    const len = Math.hypot(seg.bx - seg.ax, seg.bz - seg.az);
    if (len < 18) continue;
    const mx = (seg.ax + seg.bx) * 0.5;
    const mz = (seg.az + seg.bz) * 0.5;
    const baseY = groundHeightAtXZ(mx, mz);
    const surfY = surfaceHeightAtXZ(mx, mz);
    const expectedAsphalt = baseY + asphaltYOffsetForRoadClass(seg.roadClass);
    assert.ok(
      surfY >= expectedAsphalt - 0.001 && surfY <= baseY + 0.115,
      `road class ${seg.roadClass} asphalt height must match visual (${expectedAsphalt.toFixed(3)}), got ${surfY.toFixed(3)}`
    );

    // Offset sideways outside asphalt onto sidewalk (halfW + 1.2m)
    const nx = -(seg.bz - seg.az) / len;
    const nz = (seg.bx - seg.ax) / len;
    const sx = mx + nx * (seg.widthM * 0.5 + 1.2);
    const sz = mz + nz * (seg.widthM * 0.5 + 1.2);
    const sBase = groundHeightAtXZ(sx, sz);
    const sSurf = surfaceHeightAtXZ(sx, sz);
    assert.ok(
      sSurf >= sBase + 0.106 && sSurf <= sBase + SURFACE_SIDEWALK_HEIGHT + 0.001,
      `sidewalk/border surface must never sink below asphalt, got offset=${(sSurf - sBase).toFixed(3)}`
    );
    checkedRoads++;
    if (checkedRoads >= 15) break;
  }
  assert.ok(checkedRoads >= 10, 'expected to verify at least 10 real Caldas road segments');
});

test('WHEEL_MAX_DROOP keeps wheels tightly tethered to vehicle wheel arches', async () => {
  const { WHEEL_MAX_DROOP } = await import('./vehicleImpactPhysics');
  assert.ok(
    WHEEL_MAX_DROOP > 0.08 && WHEEL_MAX_DROOP <= 0.12,
    `WHEEL_MAX_DROOP must remain tightly tethered to chassis (got ${WHEEL_MAX_DROOP})`
  );
});

test('car hitting standing pedestrian ragdoll bounces body onto hood and over roof instead of rocketing ahead', async () => {
  const { CALDAS_URBAN_BOUNDS, latToZ, lngToX, metersXZToLatLng } = await import('./geo');
  const { resolveCollisions } = await import('./physics');
  const { RN_PELVIS, stepRagdoll } = await import('./ragdollPhysics');
  const { createInitialPlayer } = await import('./worldInit');

  const player = createInitialPlayer();
  let carX = 0;
  const carLL = metersXZToLatLng(carX, 0);
  const sedan: import('./types').Vehicle = {
    id: 'veh-sedan-hood',
    kind: 'sedan',
    name: 'Sedan',
    lat: carLL.lat,
    lng: carLL.lng,
    heading: 0, // +X at 20 m/s
    speed: 20,
    lateralSpeed: 0,
    steerAngle: 0,
    pitchImpulse: 0,
    maxSpeed: 36,
    accel: 12,
    turnRate: 2.5,
    lengthM: 4.5,
    widthM: 1.9,
    mass: 1250,
    hp: 100,
    maxHp: 100,
    color: '#3b82f6',
    accentColor: '#111827',
    occupiedBy: 'player',
    sirenOn: false,
    aiTargetNodeId: 'n1',
    aiPrevNodeId: 'n0',
    aiWaitTimer: 0,
    hitFlash: 0,
    frontDamage: 0,
    rearDamage: 0,
    sideDamage: 0,
    smokeTimer: 0,
  };
  player.vehicleId = sedan.id;

  const pedLL = metersXZToLatLng(2.35, 0.1);
  const ped: import('./types').Pedestrian = {
    id: 'ped-hood-test',
    lat: pedLL.lat,
    lng: pedLL.lng,
    heading: Math.PI / 2,
    speed: 1.2,
    shirtColor: '#f59e0b',
    hairColor: '#111827',
    role: 'citizen',
    state: 'walk',
    koTimer: 0,
    walkPhase: 0,
    hitFlash: 0,
    targetNodeId: 'n1',
    hp: 100,
    maxHp: 100,
    dialogueText: null,
    dialogueTimer: 0,
  };

  const noWalls = (x: number, z: number) => ({ x, z, hit: false });
  let peakPelvisY = 0;
  let maxLeadAheadOfCar = 0;

  // Simulate 0.6s of car driving under the struck ragdoll
  const dt = 1 / 60;
  for (let frame = 0; frame < 36; frame++) {
    carX += sedan.speed * dt;
    const nextLL = metersXZToLatLng(carX, 0);
    sedan.lat = nextLL.lat;
    sedan.lng = nextLL.lng;
    resolveCollisions([sedan], player, [ped], dt);
    stepRagdoll(ped, dt, CALDAS_URBAN_BOUNDS, noWalls, false, undefined, [sedan]);

    const px = lngToX(ped.lng);
    const lead = px - carX;
    if (lead > maxLeadAheadOfCar) maxLeadAheadOfCar = lead;
    if (ped.ragdoll) {
      const py = ped.ragdoll.pos[RN_PELVIS * 3 + 1] - ped.ragdoll.pelvisGroundY;
      if (py > peakPelvisY) peakPelvisY = py;
    }
  }

  const finalPedX = lngToX(ped.lng);
  assert.ok(
    peakPelvisY >= 1.05,
    `ragdoll must bounce/ride up onto hood & windshield/roof (peakPelvisY=${peakPelvisY.toFixed(2)})`
  );
  assert.ok(
    maxLeadAheadOfCar < 4.5,
    `ragdoll must NOT rocket far ahead of car bumper (maxLead=${maxLeadAheadOfCar.toFixed(2)}m)`
  );
  assert.ok(
    finalPedX < carX,
    `after 0.6s the moving car should pass underneath and leave the ragdoll behind/over the roof (pedX=${finalPedX.toFixed(2)}, carX=${carX.toFixed(2)})`
  );
});

test('GameAudio.silenceLoops safely zeroes loop gains without throwing in headless context', async () => {
  const { GameAudio } = await import('./audio');
  const audio = new GameAudio();
  audio.silenceLoops();
  audio.updateDrivingLoops(
    false,
    0,
    { active: false, closestDistM: 999, gain: 0, pan: 0, pitchFactor: 1 },
    1 / 60,
    0.2,
    0
  );
  audio.silenceLoops();
  assert.equal(audio.isMuted(), false);
});

test('computeWheelVisualHubY keeps grounded driving wheels planted on asphalt and tethers airborne/crash wheels', async () => {
  const { computeWheelVisualHubY } = await import('./vehicleSuspension');

  // Cornering hard on flat road: inside wheel arch rises ~7cm due to body roll, wheel stays strictly on ground
  const insideCornerY = computeWheelVisualHubY({
    wheelRadius: 0.36,
    wheelX: 1.38,
    wheelZ: -0.92,
    exactLocalY: 0.36,
    droop: 0,
    chassisY: 0.02,
    chassisPitch: 0.04,
    chassisRoll: 0.075,
    isMoto: false,
    isCrashingOrAirborne: false,
  });
  assert.ok(
    Math.abs(insideCornerY - 0.36) < 0.001,
    `grounded driving wheel must stay flush on road (0.36), got ${insideCornerY.toFixed(4)}`
  );

  // Heavy crash where chassis bounces +0.25m upward: wheel stays tethered to chassis arch instead of floating far below
  const crashTetherY = computeWheelVisualHubY({
    wheelRadius: 0.36,
    wheelX: 1.38,
    wheelZ: -0.92,
    exactLocalY: 0.36,
    droop: 0,
    chassisY: 0.25,
    chassisPitch: 0.12,
    chassisRoll: 0.05,
    isMoto: false,
    isCrashingOrAirborne: true,
  });
  assert.ok(
    crashTetherY > 0.55,
    `crash/airborne wheel must stay tethered within suspension travel of lifted chassis, got ${crashTetherY.toFixed(4)}`
  );
});

test('OBB corner/PIT collision preserves true contact location, speed dominance, mass asymmetry, and zone-specific 3D feedback', async () => {
  const { applyRigidBodyVehicleCollisionInPlace, createRigidBodyCollisionOutput } = await import('./vehicleImpactPhysics');
  const { stepVehiclePhysics } = await import('./physics');
  const { CALDAS_URBAN_BOUNDS, metersXZToLatLng } = await import('./geo');

  const makeVehicle = (
    id: string,
    kind: import('./types').VehicleKind,
    x: number,
    z: number,
    heading: number,
    speed: number,
    occupiedBy: 'player' | 'npc' = 'npc'
  ): import('./types').Vehicle => {
    const ll = metersXZToLatLng(x, z);
    const massMap: Record<import('./types').VehicleKind, number> = {
      moto: 240,
      taxi: 1350,
      sedan: 1400,
      police: 1600,
      suv: 1950,
      chiva: 4200,
    };
    const lenMap: Record<import('./types').VehicleKind, number> = {
      moto: 2.15,
      taxi: 4.35,
      sedan: 4.45,
      police: 4.6,
      suv: 4.75,
      chiva: 7.1,
    };
    const widMap: Record<import('./types').VehicleKind, number> = {
      moto: 0.74,
      taxi: 1.9,
      sedan: 1.92,
      police: 1.96,
      suv: 2.08,
      chiva: 2.45,
    };
    return {
      id,
      kind,
      name: kind,
      lat: ll.lat,
      lng: ll.lng,
      heading,
      speed,
      lateralSpeed: 0,
      steerAngle: 0,
      pitchImpulse: 0,
      maxSpeed: 36,
      accel: 12,
      turnRate: 2.5,
      mass: massMap[kind],
      lengthM: lenMap[kind],
      widthM: widMap[kind],
      color: '#facc15',
      accentColor: '#111827',
      hp: 100,
      maxHp: 100,
      occupiedBy,
      sirenOn: false,
      aiTargetNodeId: 'n1',
      aiPrevNodeId: 'n0',
      aiWaitTimer: 0,
      hitFlash: 0,
      frontDamage: 0,
      rearDamage: 0,
      sideDamage: 0,
      smokeTimer: 0,
    };
  };

  // 1) Exact OBB contact point on rear-quarter PIT clip stays near victim's rear bumper, not centered
  const pitHit = resolveObbVsObb(-2.1, -1.65, 0.35, 2.225, 0.96, 1.4, -0.5, 0, 2.175, 0.95, 18, 4);
  assert.equal(pitHit.hit, true);
  assert.ok(
    pitHit.contactX < 0.25,
    `rear-quarter PIT contactX must sit near rear fender (<0.25), got ${pitHit.contactX.toFixed(3)}`
  );

  // 2) Speed differential: fast striker vs slow/stationary car imparts higher traction shock & AI stun to struck car
  const fastStriker = makeVehicle('striker', 'sedan', 0, 0.35, 0, 22, 'player');
  const slowTarget = makeVehicle('target', 'sedan', 3.9, -0.35, 0, 2, 'npc');
  const outRear = createRigidBodyCollisionOutput();
  applyRigidBodyVehicleCollisionInPlace(
    fastStriker,
    slowTarget,
    0,
    0.35,
    3.9,
    -0.35,
    1,
    0,
    2.1,
    0.45,
    outRear
  );
  assert.ok((outRear.strikerShareA ?? 0) > 0.78, 'faster ramming car must be identified as striker');
  assert.equal(outRear.hitZoneA, 'front');
  assert.equal(outRear.hitZoneB, 'rear');
  assert.ok(
    (slowTarget.tractionLossTimer ?? 0) > (fastStriker.tractionLossTimer ?? 0),
    'slower rear-ended car must lose tire traction longer than striker'
  );
  assert.ok((slowTarget.impactStunTimer ?? 0) > 0.5, 'struck NPC car must enter impact stun to skid/spin');
  assert.ok(
    Math.abs(slowTarget.yawVel ?? 0) > Math.abs(fastStriker.yawVel ?? 0),
    'off-center rear-quarter hit must spin victim faster than straight-on striker'
  );

  // 3) Mass & size asymmetry: 4200 kg Chiva plowing 1350 kg Taxi barely loses speed while Taxi blasts forward
  const chiva = makeVehicle('chiva-1', 'chiva', 0, 0, 0, 18, 'player');
  const taxi = makeVehicle('taxi-1', 'taxi', 5.6, 0, Math.PI / 2, 0, 'npc');
  const outMass = createRigidBodyCollisionOutput();
  applyRigidBodyVehicleCollisionInPlace(chiva, taxi, 0, 0, 5.6, 0, 1, 0, 3.55, 0, outMass);
  assert.ok(
    outMass.deltaVb > outMass.deltaVa * 2.5,
    `taxi deltaV (${outMass.deltaVb.toFixed(2)}) must dwarf Chiva deltaV (${outMass.deltaVa.toFixed(2)})`
  );
  assert.ok(chiva.speed > 11.5, `Chiva must plow through retaining strong momentum, got ${chiva.speed.toFixed(2)}`);
  assert.equal(outMass.hitZoneA, 'front');
  assert.equal(outMass.hitZoneB, 'side');
  assert.ok(
    Math.abs(taxi.rollVel ?? 0) > Math.abs(taxi.pitchVel ?? 0) * 1.4,
    'side T-bone must excite stronger rollVel than pitchVel on struck taxi'
  );

  // 4) stepVehiclePhysics preserves yaw spin during active tractionLossTimer instead of killing rotation immediately
  const spunCar = makeVehicle('spun', 'sedan', 0, 0, 0, 14, 'player');
  spunCar.yawVel = 4.2;
  spunCar.tractionLossTimer = 0.65;
  const headingStart = spunCar.heading;
  for (let i = 0; i < 15; i++) {
    stepVehiclePhysics(spunCar, 0, 0, false, 1.0, 1 / 60, CALDAS_URBAN_BOUNDS);
  }
  assert.ok(
    spunCar.heading - headingStart > 0.55,
    `car with active traction loss must carry realistic yaw spin (>0.55 rad over 0.25s), got ${(spunCar.heading - headingStart).toFixed(3)}`
  );
});

test('motorcycle player ejection requires BOTH high speed and stopped momentum', async () => {
  const { CALDAS_BUILDINGS, CALDAS_URBAN_BOUNDS, metersXZToLatLng } = await import('./geo');
  const { createInitialPlayer } = await import('./worldInit');
  const { resolveCollisions, stepVehiclePhysics } = await import('./physics');
  const { MOTO_PLAYER_EJECT_MIN_SPEED, shouldEjectMotoRider } = await import('./vehicleImpactPhysics');

  const makePlayerMoto = (x: number, z: number, heading: number, speed: number): import('./types').Vehicle => {
    const ll = metersXZToLatLng(x, z);
    return {
      id: 'veh-player-moto-rule',
      kind: 'moto',
      name: 'Moto',
      lat: ll.lat,
      lng: ll.lng,
      heading,
      speed,
      lateralSpeed: 0,
      steerAngle: 0,
      pitchImpulse: 0,
      maxSpeed: 36,
      accel: 15,
      turnRate: 3.1,
      mass: 240,
      lengthM: 2.15,
      widthM: 0.8,
      color: '#ef4444',
      accentColor: '#111827',
      hp: 100,
      maxHp: 100,
      occupiedBy: 'player',
      sirenOn: false,
      aiTargetNodeId: 'n1',
      aiPrevNodeId: 'n0',
      aiWaitTimer: 0,
      hitFlash: 0,
      frontDamage: 0,
      rearDamage: 0,
      sideDamage: 0,
      smokeTimer: 0,
    };
  };

  // A) Low-speed moto collision must NOT eject player even if stopped
  const lowMoto = makePlayerMoto(0, 0, 0, 8);
  lowMoto.speed = 0;
  assert.equal(
    shouldEjectMotoRider(lowMoto, 8, 0, 12),
    false,
    `speed < ${MOTO_PLAYER_EJECT_MIN_SPEED} m/s must not eject player`
  );

  // B) High-speed moto where momentum continues forward (e.g. glancing scrape retaining 14 m/s) must NOT eject
  const glanceMoto = makePlayerMoto(0, 0, 0, 24);
  glanceMoto.speed = 14;
  assert.equal(
    shouldEjectMotoRider(glanceMoto, 24, 0, 10),
    false,
    'glancing impact that preserves forward momentum must not eject player'
  );

  // C) High-speed moto whose forward momentum is stopped (24 m/s -> 1 m/s) MUST eject player
  const stoppedMoto = makePlayerMoto(0, 0, 0, 24);
  stoppedMoto.speed = 1;
  assert.equal(
    shouldEjectMotoRider(stoppedMoto, 24, 0, 23),
    true,
    'high-speed impact that stops moto momentum must eject player'
  );

  // D) High-speed shallow scrape along a building wall keeps player mounted; head-on into building ejects player
  const player = createInitialPlayer();
  const bldg = CALDAS_BUILDINGS.find((b) => b.id === 'bldg-catedral') ?? CALDAS_BUILDINGS[0];
  assert.ok(bldg);
  const scrapeMoto = makePlayerMoto(
    bldg.x - bldg.width * 0.5 - 0.35,
    bldg.z - bldg.depth * 0.25,
    Math.PI / 2, // running nearly parallel along west wall (+Z)
    24
  );
  player.vehicleId = scrapeMoto.id;
  let wallEjectCount = 0;
  stepVehiclePhysics(scrapeMoto, 1, 0, false, 1, 1 / 60, CALDAS_URBAN_BOUNDS, undefined, undefined, {
    player,
    peds: [],
    onMotoEject: () => {
      wallEjectCount++;
    },
  });
  assert.equal(wallEjectCount, 0, 'shallow scrape along building wall must keep player on moto');

  const headOnMoto = makePlayerMoto(
    bldg.x - bldg.width * 0.5 - 1.15,
    bldg.z,
    0, // driving straight east (+X) into west face of Catedral
    25
  );
  player.vehicleId = headOnMoto.id;
  let headOnHit = false;
  for (let i = 0; i < 4; i++) {
    stepVehiclePhysics(headOnMoto, 1, 0, false, 1, 1 / 60, CALDAS_URBAN_BOUNDS, undefined, undefined, {
      player,
      peds: [],
      onMotoEject: () => {
        headOnHit = true;
      },
    });
  }
  assert.equal(headOnHit, true, 'head-on high-speed wall crash stopping momentum must eject player');

  // E) Low-speed T-bone against stationary moto does NOT eject player
  const parkedMoto = makePlayerMoto(0, 0, Math.PI / 2, 0);
  player.vehicleId = parkedMoto.id;
  const suvPos = metersXZToLatLng(-2.8, 0.1);
  const suv: import('./types').Vehicle = {
    ...parkedMoto,
    id: 'veh-suv-low',
    kind: 'suv',
    lat: suvPos.lat,
    lng: suvPos.lng,
    heading: 0,
    speed: 18,
    mass: 1950,
    lengthM: 4.8,
    widthM: 2.08,
    occupiedBy: 'npc',
  };
  let parkedEjected = false;
  resolveCollisions([suv, parkedMoto], player, [], 1 / 60, {
    onMotoEject: (_m, isPlayer) => {
      if (isPlayer) parkedEjected = true;
    },
  });
  assert.equal(parkedEjected, false, 'stationary/low-speed player moto must not eject player');
  assert.equal(player.vehicleId, parkedMoto.id);
});

test('GTA front-wheel steering tracks cleanly with high asphalt grip and realistic reverse steering', async () => {
  const { CALDAS_URBAN_BOUNDS, metersXZToLatLng } = await import('./geo');
  const { stepVehiclePhysics } = await import('./physics');

  const makeCar = (kind: VehicleKind, speed: number): import('./types').Vehicle => {
    const ll = metersXZToLatLng(0, -36);
    return {
      id: `veh-${kind}-grip`,
      kind,
      name: kind,
      lat: ll.lat,
      lng: ll.lng,
      heading: 0,
      speed,
      lateralSpeed: 0,
      steerAngle: 0,
      pitchImpulse: 0,
      yawVel: 0,
      maxSpeed: kind === 'police' ? 47 : kind === 'chiva' ? 26 : 36,
      accel: kind === 'police' ? 26.5 : kind === 'chiva' ? 11 : 17.2,
      turnRate: kind === 'police' ? 3.1 : kind === 'chiva' ? 1.75 : 2.6,
      mass: kind === 'chiva' ? 4200 : 1400,
      lengthM: kind === 'chiva' ? 7.1 : 4.45,
      widthM: kind === 'chiva' ? 2.38 : 1.84,
      color: '#2563eb',
      accentColor: '#94a3b8',
      hp: 110,
      maxHp: 110,
      occupiedBy: 'player',
      sirenOn: false,
      aiTargetNodeId: 'n1',
      aiPrevNodeId: 'n0',
      aiWaitTimer: 0,
      hitFlash: 0,
      frontDamage: 0,
      rearDamage: 0,
      sideDamage: 0,
      smokeTimer: 0,
    };
  };

  // 1) Normal city turn at 18 m/s (65 km/h): front tires steer car cleanly with tight slip angle
  const sedan = makeCar('sedan', 18);
  let maxLatSlip = 0;
  for (let i = 0; i < 36; i++) {
    stepVehiclePhysics(sedan, 0.4, 0.7, false, 1.0, 1 / 60, CALDAS_URBAN_BOUNDS);
    maxLatSlip = Math.max(maxLatSlip, Math.abs(sedan.lateralSpeed));
  }
  assert.ok(sedan.steerAngle > 0.2, `front wheels must steer into corner, got ${sedan.steerAngle}`);
  assert.ok(sedan.heading > 0.32, `front tires must turn sedan smoothly, got ${sedan.heading}`);
  assert.ok(
    maxLatSlip < 1.45,
    `planted asphalt tires must avoid sideways skating during normal turn, maxLatSlip=${maxLatSlip.toFixed(3)}`
  );

  // Releasing steering re-centers wheels and stabilizes lateral slip & yawVel rapidly
  for (let i = 0; i < 18; i++) {
    stepVehiclePhysics(sedan, 0.3, 0, false, 1.0, 1 / 60, CALDAS_URBAN_BOUNDS);
  }
  assert.ok(Math.abs(sedan.lateralSpeed) < 0.25, `car must settle straight on rails, lat=${sedan.lateralSpeed}`);
  assert.ok(Math.abs(sedan.yawVel ?? 0) < 0.12, `yawVel must settle cleanly, got ${sedan.yawVel}`);

  // 2) Reverse steering: front wheels turned right while backing up swings nose left (negative heading)
  const revCar = makeCar('sedan', -5);
  for (let i = 0; i < 30; i++) {
    stepVehiclePhysics(revCar, -0.5, 1, false, 1.0, 1 / 60, CALDAS_URBAN_BOUNDS);
  }
  assert.ok(revCar.heading < -0.25, `reversing with right wheel lock must pivot negative heading, got ${revCar.heading}`);

  // 3) Vehicle class differentiation: Police interceptor corners tighter than heavy Chiva
  const police = makeCar('police', 20);
  const chiva = makeCar('chiva', 20);
  for (let i = 0; i < 36; i++) {
    stepVehiclePhysics(police, 0.4, 1, false, 1.0, 1 / 60, CALDAS_URBAN_BOUNDS);
    stepVehiclePhysics(chiva, 0.4, 1, false, 1.0, 1 / 60, CALDAS_URBAN_BOUNDS);
  }
  assert.ok(
    police.heading > chiva.heading * 1.2,
    `police (${police.heading.toFixed(2)}) must out-corner heavy chiva (${chiva.heading.toFixed(2)})`
  );
});

test('handbrake straight brake stops straight while steering/throttle sustains controllable drift indefinitely', async () => {
  const { CALDAS_URBAN_BOUNDS, metersXZToLatLng } = await import('./geo');
  const { stepVehiclePhysics } = await import('./physics');

  const ll = metersXZToLatLng(0, -36);
  const makeTestSedan = (speed: number): import('./types').Vehicle => ({
    id: 'veh-hb-test',
    kind: 'sedan',
    name: 'Sedán',
    lat: ll.lat,
    lng: ll.lng,
    heading: 0,
    speed,
    lateralSpeed: 0,
    steerAngle: 0,
    pitchImpulse: 0,
    yawVel: 0,
    maxSpeed: 36,
    accel: 17.2,
    turnRate: 2.6,
    mass: 1400,
    lengthM: 4.45,
    widthM: 1.84,
    color: '#2563eb',
    accentColor: '#94a3b8',
    hp: 110,
    maxHp: 110,
    occupiedBy: 'player',
    sirenOn: false,
    aiTargetNodeId: 'n1',
    aiPrevNodeId: 'n0',
    aiWaitTimer: 0,
    hitFlash: 0,
    frontDamage: 0,
    rearDamage: 0,
    sideDamage: 0,
    smokeTimer: 0,
  });

  // 1) Straight-line handbrake slows car without phantom rotation or lateral slide
  const straight = makeTestSedan(22);
  for (let i = 0; i < 48; i++) {
    stepVehiclePhysics(straight, 0, 0, true, 1.0, 1 / 60, CALDAS_URBAN_BOUNDS);
  }
  assert.ok(Math.abs(straight.heading) < 0.01, `straight handbrake must not spin, heading=${straight.heading}`);
  assert.ok(Math.abs(straight.lateralSpeed) < 0.05, `straight handbrake must not skate, lat=${straight.lateralSpeed}`);
  assert.ok(straight.speed < 10.0, `handbrake must decelerate car firmly, speed=${straight.speed}`);

  // 2) Holding handbrake + throttle + steering/counter-steering sustains drift continuously (3+ seconds) without stalling
  const heldSlide = makeTestSedan(22);
  let minSpeedAfterFirstSec = Infinity;
  let latAtEnd = 0;
  for (let i = 0; i < 210; i++) {
    // Alternate slight steer modulation / counter-steer feel while drifting continuously
    const steerIn = Math.abs(heldSlide.lateralSpeed) > 6.5 ? 0.35 : 0.9;
    stepVehiclePhysics(heldSlide, 1, steerIn, true, 1.0, 1 / 60, CALDAS_URBAN_BOUNDS);
    if (i >= 60) {
      minSpeedAfterFirstSec = Math.min(minSpeedAfterFirstSec, heldSlide.speed);
    }
    latAtEnd = Math.abs(heldSlide.lateralSpeed);
  }
  assert.ok(
    minSpeedAfterFirstSec >= 11.0,
    `sustained handbrake drift must maintain forward momentum for 3.5s, minSpeed=${minSpeedAfterFirstSec.toFixed(2)}`
  );
  assert.ok(
    latAtEnd >= 2.0,
    `sustained handbrake drift must stay drifting laterally at 3.5s, lat=${latAtEnd.toFixed(2)}`
  );
});

test('tires anchor car to ground: no on-axis spinning when stationary or coasting down, while launch steering is agile', async () => {
  const { CALDAS_URBAN_BOUNDS, metersXZToLatLng } = await import('./geo');
  const { stepVehiclePhysics } = await import('./physics');

  const ll = metersXZToLatLng(0, -36);
  const makeTestCar = (): import('./types').Vehicle => ({
    id: 'veh-ground-contact',
    kind: 'sedan',
    name: 'Sedán',
    lat: ll.lat,
    lng: ll.lng,
    heading: 0,
    speed: 0,
    lateralSpeed: 0,
    steerAngle: 0,
    pitchImpulse: 0,
    yawVel: 0,
    maxSpeed: 36,
    accel: 17.2,
    turnRate: 2.6,
    mass: 1400,
    lengthM: 4.45,
    widthM: 1.84,
    color: '#2563eb',
    accentColor: '#94a3b8',
    hp: 110,
    maxHp: 110,
    occupiedBy: 'player',
    sirenOn: false,
    aiTargetNodeId: 'n1',
    aiPrevNodeId: 'n0',
    aiWaitTimer: 0,
    hitFlash: 0,
    frontDamage: 0,
    rearDamage: 0,
    sideDamage: 0,
    smokeTimer: 0,
  });

  // 1) Stationary car + full steer turns front wheels visually without rotating chassis on its own axis
  const parked = makeTestCar();
  for (let i = 0; i < 36; i++) {
    stepVehiclePhysics(parked, 0, 1, false, 1.0, 1 / 60, CALDAS_URBAN_BOUNDS);
  }
  assert.ok(parked.steerAngle > 0.55, `parked front wheels must still turn, got ${parked.steerAngle}`);
  assert.ok(Math.abs(parked.heading) < 0.001, `parked car must NEVER spin on own axis, heading=${parked.heading}`);
  assert.equal(parked.yawVel ?? 0, 0);

  // 2) Tap throttle briefly then release immediately while holding full steer:
  // tires roll through an arc proportional to speed and anchor cleanly to zero yaw once stopped
  const tapCoast = makeTestCar();
  for (let i = 0; i < 15; i++) {
    stepVehiclePhysics(tapCoast, 0.85, 1, false, 1.0, 1 / 60, CALDAS_URBAN_BOUNDS);
  }
  for (let i = 0; i < 150; i++) {
    stepVehiclePhysics(tapCoast, 0, 1, false, 1.0, 1 / 60, CALDAS_URBAN_BOUNDS);
  }
  assert.ok(Math.abs(tapCoast.speed) < 0.15, `tap-coasting car must come to rest, speed=${tapCoast.speed}`);
  const stoppedHeading = tapCoast.heading;
  for (let i = 0; i < 30; i++) {
    stepVehiclePhysics(tapCoast, 0, 1, false, 1.0, 1 / 60, CALDAS_URBAN_BOUNDS);
  }
  assert.ok(
    Math.abs(tapCoast.heading - stoppedHeading) < 0.001,
    `stopped car after coast-down must not creep-spin under steer input, dH=${Math.abs(tapCoast.heading - stoppedHeading)}`
  );

  // 3) Launching from standstill with steer turns crisply and effortlessly
  const launchCar = makeTestCar();
  for (let i = 0; i < 54; i++) {
    stepVehiclePhysics(launchCar, 0.85, 1, false, 1.0, 1 / 60, CALDAS_URBAN_BOUNDS);
  }
  assert.ok(
    launchCar.heading > 0.65,
    `launching from standstill with full steer should turn effortlessly (>0.65 rad in 0.9s), got ${launchCar.heading.toFixed(3)}`
  );
});

test('gradual acceleration and speed-dependent tire-friction braking with real grip scaling', async () => {
  const { CALDAS_URBAN_BOUNDS, metersXZToLatLng } = await import('./geo');
  const { stepVehiclePhysics } = await import('./physics');
  const { VEHICLE_SPECS } = await import('./worldInit');

  const ll = metersXZToLatLng(265, 125.5);
  const spec = VEHICLE_SPECS.sedan;
  const makeSedan = (speed = 0): import('./types').Vehicle => ({
    id: 'veh-accel-brake',
    kind: 'sedan',
    name: spec.name,
    lat: ll.lat,
    lng: ll.lng,
    heading: 0.005,
    speed,
    lateralSpeed: 0,
    steerAngle: 0,
    pitchImpulse: 0,
    yawVel: 0,
    maxSpeed: spec.maxSpeed,
    accel: spec.accel,
    turnRate: spec.turnRate,
    mass: spec.mass,
    lengthM: spec.lengthM,
    widthM: spec.widthM,
    color: '#2563eb',
    accentColor: '#94a3b8',
    hp: 110,
    maxHp: 110,
    occupiedBy: 'player',
    sirenOn: false,
    aiTargetNodeId: 'n1',
    aiPrevNodeId: 'n0',
    aiWaitTimer: 0,
    hitFlash: 0,
    frontDamage: 0,
    rearDamage: 0,
    sideDamage: 0,
    smokeTimer: 0,
  });

  // 1) Gradual acceleration from 0: 0.5s shouldn't rocket to highway speed; builds smoothly over 1.5s & 3.0s
  const accelCar = makeSedan(0);
  for (let i = 0; i < 30; i++) stepVehiclePhysics(accelCar, 1, 0, false, 1.0, 1 / 60, CALDAS_URBAN_BOUNDS);
  const speed05s = accelCar.speed;
  for (let i = 0; i < 60; i++) stepVehiclePhysics(accelCar, 1, 0, false, 1.0, 1 / 60, CALDAS_URBAN_BOUNDS);
  const speed15s = accelCar.speed;
  for (let i = 0; i < 90; i++) stepVehiclePhysics(accelCar, 1, 0, false, 1.0, 1 / 60, CALDAS_URBAN_BOUNDS);
  const speed30s = accelCar.speed;
  assert.ok(speed05s > 2.5 && speed05s < 5.5, `0.5s launch speed should be gradual (2.5..5.5 m/s), got ${speed05s.toFixed(2)}`);
  assert.ok(speed15s > 9.0 && speed15s < 16.5, `1.5s speed should build progressively, got ${speed15s.toFixed(2)}`);
  assert.ok(speed30s > 20.0 && speed30s < 30.0, `3.0s speed should climb strongly yet realistically, got ${speed30s.toFixed(2)}`);

  // 2) Speed-dependent braking: stopping from high speed (34 m/s) has lower initial tire decel & builds brakeHeat vs slow (12 m/s)
  const slowBrake = makeSedan(12);
  const fastBrake = makeSedan(34);
  stepVehiclePhysics(slowBrake, -1, 0, false, 1.0, 1 / 60, CALDAS_URBAN_BOUNDS);
  stepVehiclePhysics(fastBrake, -1, 0, false, 1.0, 1 / 60, CALDAS_URBAN_BOUNDS);
  const slowDrop = 12 - slowBrake.speed;
  const fastDrop = 34 - fastBrake.speed;
  assert.ok(
    slowDrop > fastDrop * 1.25,
    `high-speed braking decel (${(fastDrop * 60).toFixed(1)} m/s^2) must be more constrained by speed/momentum than slow stop (${(slowDrop * 60).toFixed(1)} m/s^2)`
  );

  // Measure frames to stop from 12 m/s vs 34 m/s (and skid emission during high-speed threshold brake)
  let fastSkids = 0;
  let fastFrames = 1;
  while (fastBrake.speed > 0.1 && fastFrames < 360) {
    stepVehiclePhysics(fastBrake, -1, 0, false, 1.0, 1 / 60, CALDAS_URBAN_BOUNDS, () => {
      fastSkids++;
    });
    fastFrames++;
  }
  let slowFrames = 1;
  while (slowBrake.speed > 0.1 && slowFrames < 180) {
    stepVehiclePhysics(slowBrake, -1, 0, false, 1.0, 1 / 60, CALDAS_URBAN_BOUNDS);
    slowFrames++;
  }
  assert.ok(fastFrames > slowFrames * 2.5, `34 m/s stop (${fastFrames} frames) must take much longer than 12 m/s (${slowFrames} frames)`);
  assert.ok(fastSkids > 0, 'hard high-speed threshold braking must emit tire friction skids');

  // 3) Tire friction scales braking distance: wet/low grip takes noticeably longer to stop than dry asphalt
  const dryStop = makeSedan(28);
  const wetStop = makeSedan(28);
  for (let i = 0; i < 90; i++) {
    stepVehiclePhysics(dryStop, -1, 0, false, 1.0, 1 / 60, CALDAS_URBAN_BOUNDS);
    stepVehiclePhysics(wetStop, -1, 0, false, 0.65, 1 / 60, CALDAS_URBAN_BOUNDS);
  }
  assert.ok(
    wetStop.speed > dryStop.speed + 5.0,
    `low tire grip (${wetStop.speed.toFixed(2)}) must stop significantly slower than dry asphalt (${dryStop.speed.toFixed(2)})`
  );
});

test('modern GTA handbrake flick initiates rotation cleanly and releases smoothly with counter-steer', async () => {
  const { CALDAS_URBAN_BOUNDS, metersXZToLatLng } = await import('./geo');
  const { stepVehiclePhysics } = await import('./physics');
  const { VEHICLE_SPECS } = await import('./worldInit');

  const ll = metersXZToLatLng(265, 125.5);
  const spec = VEHICLE_SPECS.sedan;
  const makeSedan = (speed: number): import('./types').Vehicle => ({
    id: 'veh-flick-test',
    kind: 'sedan',
    name: spec.name,
    lat: ll.lat,
    lng: ll.lng,
    heading: 0.005,
    speed,
    lateralSpeed: 0,
    steerAngle: 0,
    pitchImpulse: 0,
    yawVel: 0,
    maxSpeed: spec.maxSpeed,
    accel: spec.accel,
    turnRate: spec.turnRate,
    mass: spec.mass,
    lengthM: spec.lengthM,
    widthM: spec.widthM,
    color: '#2563eb',
    accentColor: '#94a3b8',
    hp: 110,
    maxHp: 110,
    occupiedBy: 'player',
    sirenOn: false,
    aiTargetNodeId: 'n1',
    aiPrevNodeId: 'n0',
    aiWaitTimer: 0,
    hitFlash: 0,
    frontDamage: 0,
    rearDamage: 0,
    sideDamage: 0,
    smokeTimer: 0,
  });

  // Quick 0.25s handbrake flick while turning at 22 m/s retains solid entry speed while kicking tail out
  const flickCar = makeSedan(22);
  for (let i = 0; i < 15; i++) {
    stepVehiclePhysics(flickCar, 1, 1, true, 1.0, 1 / 60, CALDAS_URBAN_BOUNDS);
  }
  assert.ok(flickCar.speed > 17.5, `brief handbrake flick must preserve entry momentum (>17.5 m/s), got ${flickCar.speed.toFixed(2)}`);
  assert.ok(Math.abs(flickCar.lateralSpeed) > 1.8, `brief flick must initiate drift slip, got ${flickCar.lateralSpeed.toFixed(2)}`);
  assert.ok((flickCar.driftSlideBlend ?? 0) > 0.85, 'driftSlideBlend should engage during handbrake flick');

  // Releasing handbrake and straightening throttle recovers rear grip smoothly without snapping
  for (let i = 0; i < 36; i++) {
    stepVehiclePhysics(flickCar, 0.8, 0, false, 1.0, 1 / 60, CALDAS_URBAN_BOUNDS);
  }
  assert.ok((flickCar.driftSlideBlend ?? 0) < 0.2, `driftSlideBlend should recover smoothly on exit, got ${flickCar.driftSlideBlend}`);
  assert.ok(Math.abs(flickCar.lateralSpeed) < 0.8, `exit grip should stabilize lateral slip, got ${flickCar.lateralSpeed.toFixed(2)}`);
  assert.ok(flickCar.speed > 17.0, `power-out exit must carry speed cleanly, got ${flickCar.speed.toFixed(2)}`);
});

test('vehicle sideswipe & PIT impacts keep front striker stable while grazing shallowly', async () => {
  const { applyRigidBodyVehicleCollisionInPlace } = await import('./vehicleImpactPhysics');
  const { VEHICLE_SPECS } = await import('./worldInit');

  const makeUnitCar = (id: string, kind: 'police' | 'sedan', speed: number, heading: number): import('./types').Vehicle => {
    const s = VEHICLE_SPECS[kind];
    return {
      id,
      kind,
      name: s.name,
      lat: 0,
      lng: 0,
      heading,
      speed,
      lateralSpeed: 0,
      steerAngle: 0,
      pitchImpulse: 0,
      yawVel: 0,
      maxSpeed: s.maxSpeed,
      accel: s.accel,
      turnRate: s.turnRate,
      mass: s.mass,
      lengthM: s.lengthM,
      widthM: s.widthM,
      color: s.colors[0],
      accentColor: s.accentColor,
      hp: s.hp,
      maxHp: s.hp,
      occupiedBy: kind === 'police' ? 'player' : 'npc',
      sirenOn: false,
      aiTargetNodeId: 'n1',
      aiPrevNodeId: 'n0',
      aiWaitTimer: 0,
      hitFlash: 0,
      frontDamage: 0,
      rearDamage: 0,
      sideDamage: 0,
      smokeTimer: 0,
    };
  };

  // Shallow sideswipe: fast police interceptor grazes side-by-side sedan at slight angle
  const striker = makeUnitCar('cop-pit', 'police', 24, 0.12);
  const victim = makeUnitCar('npc-pit', 'sedan', 14, 0);
  const out = {
    closingSpeed: 0,
    jNormal: 0,
    deltaVa: 0,
    deltaVb: 0,
    strikerShareA: 0,
    hitZoneA: 'front' as const,
    hitZoneB: 'rear' as const,
  };
  // Police front corner taps sedan rear-left quarter (true rear-quarter PIT contact geometry)
  applyRigidBodyVehicleCollisionInPlace(striker, victim, 0, 0, 3.8, 1.45, 0.25, 0.97, 2.0, 0.65, out);

  assert.ok(striker.speed > 20, `shallow sideswipe/PIT must not hook or stall striker, speed=${striker.speed.toFixed(2)}`);
  assert.ok(
    Math.abs(victim.yawVel ?? 0) > Math.abs(striker.yawVel ?? 0) * 1.25,
    `rear-quarter PIT hit should spin victim (${(victim.yawVel ?? 0).toFixed(2)}) far more than front striker (${(striker.yawVel ?? 0).toFixed(2)})`
  );
  assert.ok(
    (victim.tractionLossTimer ?? 0) >= (striker.tractionLossTimer ?? 0),
    'struck victim should lose rear traction at least as much as front striker'
  );
});

test('chase camera dynamically adjusts FOV, pullback distance, look-ahead, and drift framing with speed', async () => {
  const { createChaseCameraState, stepChaseCamera } = await import('./camera');
  const flatGround = () => 0;

  const stepAt = (
    speed: number,
    options?: { longAccel?: number; lateralSpeed?: number; signedSpeed?: number; handbraking?: boolean }
  ) => {
    const state = createChaseCameraState(0);
    let out = stepChaseCamera(state, {
      targetX: 0,
      targetY: 0,
      targetZ: 0,
      heading: 0,
      speed: Math.abs(speed),
      signedSpeed: options?.signedSpeed ?? speed,
      lateralSpeed: options?.lateralSpeed ?? 0,
      longAccel: options?.longAccel ?? 0,
      handbraking: options?.handbraking ?? false,
      inVehicle: true,
      isMoto: false,
      preset: 'chase',
      userOrbitOffset: 0,
      cameraPitch: 0.22,
      draggingLook: false,
      trauma: 0,
      timeSec: 1.0,
      dt: 1 / 60,
      groundHeightFn: flatGround,
      disableWallCollision: true,
    });
    for (let i = 0; i < 90; i++) {
      out = stepChaseCamera(state, {
        targetX: 0,
        targetY: 0,
        targetZ: 0,
        heading: 0,
        speed: Math.abs(speed),
        signedSpeed: options?.signedSpeed ?? speed,
        lateralSpeed: options?.lateralSpeed ?? 0,
        longAccel: options?.longAccel ?? 0,
        handbraking: options?.handbraking ?? false,
        inVehicle: true,
        isMoto: false,
        preset: 'chase',
        userOrbitOffset: 0,
        cameraPitch: 0.22,
        draggingLook: false,
        trauma: 0,
        timeSec: 1.0 + i / 60,
        dt: 1 / 60,
        groundHeightFn: flatGround,
        disableWallCollision: true,
      });
    }
    return { state, out };
  };

  const idle = stepAt(0);
  const fast = stepAt(36, { longAccel: 6 });
  const reverse = stepAt(6, { signedSpeed: -6 });
  const drift = stepAt(22, { lateralSpeed: 6.5, handbraking: true });

  const idleDist = Math.hypot(idle.out.camX, idle.out.camZ);
  const fastDist = Math.hypot(fast.out.camX, fast.out.camZ);
  assert.ok(fast.out.fov > idle.out.fov + 10, `high-speed FOV (${fast.out.fov.toFixed(1)}) must open noticeably vs idle (${idle.out.fov.toFixed(1)})`);
  assert.ok(fastDist > idleDist + 1.8, `high-speed chase distance (${fastDist.toFixed(2)}m) must pull back vs idle (${idleDist.toFixed(2)}m)`);
  assert.ok(fast.state.lookAhead > idle.state.lookAhead + 3.0, 'lookAhead should expand cleanly at highway speed');
  assert.ok(reverse.state.height > idle.state.height + 0.18, 'sustained reverse should lift camera height for visibility');
  assert.ok(drift.out.effectiveYaw > 0.12, `drifting right/sideways should lead camera yaw cleanly, got ${drift.out.effectiveYaw.toFixed(3)}`);
});

test('Río Medellín has South-to-North current, bridges remain dry, player swims with buoyancy, and submerged engines flood', async () => {
  const {
    CALDAS_URBAN_BOUNDS,
    getWaterStateAtXZ,
    latToZ,
    lngToX,
    metersXZToLatLng,
    riverCenterXAtZ,
    surfaceHeightAtXZ,
  } = await import('./geo');
  const { findNearestStealableVehicle, stepPlayerOnFoot, stepVehiclePhysics } = await import('./physics');
  const { createInitialPlayer, VEHICLE_SPECS } = await import('./worldInit');

  // 1) River water flows South (+Z) to North (-Z); bridges remain dry ground
  const riverX = riverCenterXAtZ(52);
  const wRiver = getWaterStateAtXZ(riverX, 52);
  assert.equal(wRiver.inWater, true, 'Río Medellín center must register as navigable water');
  assert.ok(wRiver.depth > 0.85, `Expected deep river channel (>0.85m), got ${wRiver.depth.toFixed(2)}`);
  assert.ok(wRiver.flowZ < -0.5, `River current must flow South -> North (flowZ < 0), got ${wRiver.flowZ.toFixed(3)}`);

  const wBridge = getWaterStateAtXZ(155.9, 40);
  assert.equal(wBridge.inWater, false, 'Bridge deck crossing Río Medellín must stay dry and drivable');

  // 2) Player entering Río Medellín swims with surface buoyancy and drifts North with the current
  const swimmer = createInitialPlayer();
  const riverStartLL = metersXZToLatLng(riverX, 52);
  swimmer.lat = riverStartLL.lat;
  swimmer.lng = riverStartLL.lng;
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
  const startZ = latToZ(swimmer.lat);
  for (let i = 0; i < 60; i++) {
    stepPlayerOnFoot(swimmer, idleInput, 1 / 60, CALDAS_URBAN_BOUNDS, 0);
  }
  const driftedZ = latToZ(swimmer.lat);
  assert.equal(swimmer.inWater, true);
  assert.equal(swimmer.swimming, true, 'Player in deep river must switch to swimming mode');
  assert.ok(
    Math.abs((surfaceHeightAtXZ(lngToX(swimmer.lng), driftedZ) + (swimmer.verticalY ?? 0)) - (wRiver.waterSurfaceY - 1.08)) < 0.25,
    'Swimmer buoyancy should hold upper chest & head near water surface'
  );
  assert.ok(driftedZ < startZ - 1.2, `Swimmer must drift North with current, dz=${(driftedZ - startZ).toFixed(2)}`);

  // 3) Vehicle submerged in Río Medellín floods its engine after ~2.4s and becomes non-drivable & non-stealable
  const spec = VEHICLE_SPECS.sedan;
  const submergedCar: import('./types').Vehicle = {
    id: 'veh-flood-test',
    kind: 'sedan',
    name: spec.name,
    lat: riverStartLL.lat,
    lng: riverStartLL.lng,
    heading: 0,
    speed: 6,
    lateralSpeed: 0,
    steerAngle: 0,
    pitchImpulse: 0,
    yawVel: 0,
    maxSpeed: spec.maxSpeed,
    accel: spec.accel,
    turnRate: spec.turnRate,
    mass: spec.mass,
    lengthM: spec.lengthM,
    widthM: spec.widthM,
    color: '#2563eb',
    accentColor: '#94a3b8',
    hp: 110,
    maxHp: 110,
    occupiedBy: 'player',
    sirenOn: false,
    aiTargetNodeId: 'n1',
    aiPrevNodeId: 'n0',
    aiWaitTimer: 0,
    hitFlash: 0,
    frontDamage: 0,
    rearDamage: 0,
    sideDamage: 0,
    smokeTimer: 0,
  };
  for (let i = 0; i < 165; i++) {
    stepVehiclePhysics(submergedCar, 1, 0, false, 1.0, 1 / 60, CALDAS_URBAN_BOUNDS);
  }
  assert.equal(submergedCar.inWater, true);
  assert.equal(submergedCar.waterDamaged, true, 'Engine must flood after ~2.4s submerged in river');
  assert.equal(submergedCar.rpmNorm, 0, 'Flooded engine RPM must drop to 0');
  assert.ok(submergedCar.speed < 2.2, `Flooded car should coast down in water, got speed=${submergedCar.speed.toFixed(2)}`);

  const nearVeh = findNearestStealableVehicle(submergedCar.lat, submergedCar.lng, [submergedCar]);
  assert.equal(nearVeh, null, 'Flooded vehicle must not be stealable');
});

test('ragdoll landing on top of motorcycle or any vehicle settles without endless bouncing and cleanly recovers', async () => {
  const { CALDAS_URBAN_BOUNDS, latToZ, lngToX, metersXZToLatLng, surfaceHeightAtXZ } = await import('./geo');
  const { stepPlayerOnFoot, resolveCollisions } = await import('./physics');
  const { triggerRagdoll } = await import('./ragdollPhysics');
  const { VEHICLE_SPECS, createInitialPlayer } = await import('./worldInit');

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

  const kinds: Array<{ kind: import('./types').VehicleKind; fallen?: boolean }> = [
    { kind: 'moto', fallen: false },
    { kind: 'moto', fallen: true },
    { kind: 'sedan' },
    { kind: 'taxi' },
    { kind: 'suv' },
    { kind: 'police' },
    { kind: 'chiva' },
  ];

  const baseLL = metersXZToLatLng(0, -34);

  for (const cfg of kinds) {
    const spec = VEHICLE_SPECS[cfg.kind];
    const veh: import('./types').Vehicle = {
      id: `veh-rag-${cfg.kind}-${cfg.fallen ? 'fallen' : 'upright'}`,
      kind: cfg.kind,
      name: spec.name,
      lat: baseLL.lat,
      lng: baseLL.lng,
      heading: 0,
      speed: 0,
      lateralSpeed: 0,
      steerAngle: 0,
      pitchImpulse: 0,
      yawVel: 0,
      maxSpeed: spec.maxSpeed,
      accel: spec.accel,
      turnRate: spec.turnRate,
      mass: spec.mass,
      lengthM: spec.lengthM,
      widthM: spec.widthM,
      color: '#2563eb',
      accentColor: '#94a3b8',
      hp: 120,
      maxHp: 120,
      occupiedBy: 'none',
      sirenOn: false,
      fallen: cfg.fallen,
      aiTargetNodeId: 'n1',
      aiPrevNodeId: 'n0',
      aiWaitTimer: 0,
      hitFlash: 0,
      frontDamage: 0,
      rearDamage: 0,
      sideDamage: 0,
      smokeTimer: 0,
    };

    const player = createInitialPlayer();
    player.vehicleId = null;
    player.lat = baseLL.lat;
    player.lng = baseLL.lng;
    player.hp = 100;

    // Drop ragdoll directly onto the vehicle from above
    triggerRagdoll(player, {
      vx: 0,
      vy: -2.2,
      vz: 0,
      startVertY: cfg.kind === 'chiva' ? 2.7 : 1.9,
      holdDurationSec: 0.75,
      alive: true,
      rng: () => 0.5,
    });

    let maxBounceVyAfterSettle = 0;
    for (let f = 0; f < 260; f++) {
      stepPlayerOnFoot(player, idleInput, 1 / 60, CALDAS_URBAN_BOUNDS, 0, undefined, [veh]);
      resolveCollisions([veh], player, [], 1 / 60);
      if (f >= 45 && f <= 75 && player.ragdoll?.phase === 'ragdoll') {
        maxBounceVyAfterSettle = Math.max(maxBounceVyAfterSettle, Math.abs(player.verticalVel ?? 0));
      }
    }

    assert.ok(
      maxBounceVyAfterSettle < 1.25,
      `${veh.id}: ragdoll must settle smoothly on vehicle instead of perpetually bouncing (maxVy=${maxBounceVyAfterSettle.toFixed(2)})`
    );
    assert.equal(
      player.ragdoll?.phase,
      'none',
      `${veh.id}: ragdoll landing on vehicle must recover cleanly to standing instead of staying stuck`
    );

    // Ensure recovered character stands outside the vehicle hull on real ground (no clipping inside vehicle)
    const px = lngToX(player.lng);
    const pz = latToZ(player.lat);
    const surf = surfaceHeightAtXZ(px, pz);
    assert.ok((player.verticalY ?? 0) < 0.05, `${veh.id}: recovered player verticalY must be on ground`);
    assert.ok(Number.isFinite(surf));
    const dx = px - lngToX(veh.lng);
    const dz = pz - latToZ(veh.lat);
    const overlapX = Math.abs(dx) < veh.lengthM * 0.5 + 0.2;
    const overlapZ = Math.abs(dz) < veh.widthM * 0.5 + 0.2;
    assert.ok(!(overlapX && overlapZ), `${veh.id}: recovered player must stand beside vehicle, not clipped inside`);
  }
});

test('player-driven police car matches normal sedan top speed and acceleration', async () => {
  const { CALDAS_URBAN_BOUNDS, metersXZToLatLng } = await import('./geo');
  const { exitVehicle, hijackVehicle, stepVehiclePhysics } = await import('./physics');
  const { createInitialPlayer, VEHICLE_SPECS } = await import('./worldInit');

  const makeCar = (kind: 'police' | 'sedan', zOff: number): import('./types').Vehicle => {
    const spec = VEHICLE_SPECS[kind];
    const ll = metersXZToLatLng(-180, zOff);
    return {
      id: `veh-speed-cmp-${kind}`,
      kind,
      name: spec.name,
      lat: ll.lat,
      lng: ll.lng,
      heading: 0,
      speed: 0,
      lateralSpeed: 0,
      steerAngle: 0,
      pitchImpulse: 0,
      yawVel: 0,
      maxSpeed: spec.maxSpeed,
      accel: spec.accel,
      turnRate: spec.turnRate,
      mass: spec.mass,
      lengthM: spec.lengthM,
      widthM: spec.widthM,
      color: spec.colors[0],
      accentColor: spec.accentColor,
      hp: spec.hp,
      maxHp: spec.hp,
      occupiedBy: 'none',
      sirenOn: false,
      aiTargetNodeId: 'n1',
      aiPrevNodeId: 'n0',
      aiWaitTimer: 0,
      hitFlash: 0,
      frontDamage: 0,
      rearDamage: 0,
      sideDamage: 0,
      smokeTimer: 0,
    };
  };

  const copCar = makeCar('police', -36);
  const sedan = makeCar('sedan', -36);
  sedan.occupiedBy = 'player';

  const player = createInitialPlayer();
  hijackVehicle(player, copCar, []);
  assert.equal(copCar.maxSpeed, VEHICLE_SPECS.sedan.maxSpeed);
  assert.equal(copCar.accel, VEHICLE_SPECS.sedan.accel);

  // Even if a police car enters player control directly with raw NPC specs, stepVehiclePhysics caps it to sedan specs
  const rawPlayerCop = makeCar('police', -36);
  rawPlayerCop.occupiedBy = 'player';

  for (let i = 0; i < 420; i++) {
    stepVehiclePhysics(copCar, 1, 0, false, 1.0, 1 / 60, CALDAS_URBAN_BOUNDS);
    stepVehiclePhysics(rawPlayerCop, 1, 0, false, 1.0, 1 / 60, CALDAS_URBAN_BOUNDS);
    stepVehiclePhysics(sedan, 1, 0, false, 1.0, 1 / 60, CALDAS_URBAN_BOUNDS);
  }

  assert.ok(
    Math.abs(copCar.speed - sedan.speed) <= 0.35,
    `Player-driven police car speed (${copCar.speed.toFixed(2)}) must match sedan (${sedan.speed.toFixed(2)})`
  );
  assert.ok(
    rawPlayerCop.speed <= VEHICLE_SPECS.sedan.maxSpeed + 0.1,
    `Player police physics cap must hold even with unadjusted Vehicle.maxSpeed, got ${rawPlayerCop.speed.toFixed(2)}`
  );

  // Exiting restores NPC pursuit specs
  exitVehicle(player, [copCar]);
  assert.equal(copCar.maxSpeed, VEHICLE_SPECS.police.maxSpeed);
});

test('all quebradas across the map share full river water properties (swimming, current, flooding, dry road crossings)', async () => {
  const { REAL_WATERWAYS, REAL_CALDAS_BOUNDS_XZ } = await import('./caldasRealMapData');
  const {
    CALDAS_URBAN_BOUNDS,
    getWaterStateAtXZ,
    groundHeightAtXZ,
    isOnAsphaltRoadXZ,
    latToZ,
    lngToX,
    metersXZToLatLng,
    surfaceHeightAtXZ,
    terrainVisualHeightAtXZ,
  } = await import('./geo');
  const { stepPlayerOnFoot, stepVehiclePhysics } = await import('./physics');
  const { createInitialPlayer, VEHICLE_SPECS } = await import('./worldInit');

  const testedNames = new Set<string>();
  let sampleOpenSpot: { name: string; x: number; z: number } | null = null;
  let sampleRoadCrossing: { name: string; x: number; z: number } | null = null;

  for (let i = 1; i < REAL_WATERWAYS.length; i++) {
    const [, name, pts] = REAL_WATERWAYS[i];
    for (let j = 0; j < pts.length - 2; j += 2) {
      const mx = (pts[j] + pts[j + 2]) * 0.5;
      const mz = (pts[j + 1] + pts[j + 3]) * 0.5;
      if (
        mx < REAL_CALDAS_BOUNDS_XZ.minX + 30 ||
        mx > REAL_CALDAS_BOUNDS_XZ.maxX - 30 ||
        mz < REAL_CALDAS_BOUNDS_XZ.minZ + 30 ||
        mz > REAL_CALDAS_BOUNDS_XZ.maxZ - 30
      ) {
        continue;
      }
      if (isOnAsphaltRoadXZ(mx, mz, 0.25)) {
        const wBridge = getWaterStateAtXZ(mx, mz);
        if (!sampleRoadCrossing && wBridge.inChannel && !wBridge.inWater) {
          sampleRoadCrossing = { name, x: mx, z: mz };
        }
        continue;
      }
      const w = getWaterStateAtXZ(mx, mz);
      if (w.inWater && w.depth > 0.7) {
        testedNames.add(name);
        if (!sampleOpenSpot && Math.abs(mx) < 550 && Math.abs(mz) < 550) {
          sampleOpenSpot = { name, x: mx, z: mz };
        }
        assert.ok(
          terrainVisualHeightAtXZ(mx, mz) < groundHeightAtXZ(mx, mz) - 0.85,
          `${name}: terrain channel must be carved below ground level`
        );
        assert.ok(Math.hypot(w.flowX, w.flowZ) > 0.99, `${name}: must have unit downstream flow vector`);
        break;
      }
    }
  }

  assert.ok(testedNames.has('Quebrada La Valeria'), 'Quebrada La Valeria must have active river water');
  assert.ok(testedNames.has('Quebrada La Corralita'), 'Quebrada La Corralita must have active river water');
  assert.ok(testedNames.has('Quebrada La Soldada'), 'Quebrada La Soldada must have active river water');
  assert.ok(testedNames.has('Quebrada La Chuscala'), 'Quebrada La Chuscala must have active river water');
  assert.ok(testedNames.has('Quebrada La Miel'), 'Quebrada La Miel must have active river water');
  assert.ok(sampleRoadCrossing, 'Road crossings over quebradas must stay dry');
  assert.ok(sampleOpenSpot, 'Expected an open quebrada water spot for physics testing');

  // Verify swimming & downstream current drift in quebrada
  const swimmer = createInitialPlayer();
  const qLL = metersXZToLatLng(sampleOpenSpot.x, sampleOpenSpot.z);
  swimmer.lat = qLL.lat;
  swimmer.lng = qLL.lng;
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
  for (let i = 0; i < 45; i++) {
    stepPlayerOnFoot(swimmer, idleInput, 1 / 60, CALDAS_URBAN_BOUNDS, 0);
  }
  assert.equal(swimmer.inWater, true, `${sampleOpenSpot.name}: player must register inWater`);
  assert.equal(swimmer.swimming, true, `${sampleOpenSpot.name}: deep quebrada must engage swimming`);
  const driftedDist = Math.hypot(lngToX(swimmer.lng) - sampleOpenSpot.x, latToZ(swimmer.lat) - sampleOpenSpot.z);
  assert.ok(driftedDist > 0.6, `${sampleOpenSpot.name}: swimmer must drift with current (moved ${driftedDist.toFixed(2)}m)`);

  // Verify vehicle floods in quebrada just like Río Medellín
  const spec = VEHICLE_SPECS.sedan;
  const car: import('./types').Vehicle = {
    id: 'veh-quebrada-flood',
    kind: 'sedan',
    name: spec.name,
    lat: qLL.lat,
    lng: qLL.lng,
    heading: 0,
    speed: 4,
    lateralSpeed: 0,
    steerAngle: 0,
    pitchImpulse: 0,
    yawVel: 0,
    maxSpeed: spec.maxSpeed,
    accel: spec.accel,
    turnRate: spec.turnRate,
    mass: spec.mass,
    lengthM: spec.lengthM,
    widthM: spec.widthM,
    color: '#dc2626',
    accentColor: '#94a3b8',
    hp: spec.hp,
    maxHp: spec.hp,
    occupiedBy: 'player',
    sirenOn: false,
    aiTargetNodeId: 'n1',
    aiPrevNodeId: 'n0',
    aiWaitTimer: 0,
    hitFlash: 0,
    frontDamage: 0,
    rearDamage: 0,
    sideDamage: 0,
    smokeTimer: 0,
  };
  for (let i = 0; i < 165; i++) {
    stepVehiclePhysics(car, 1, 0, false, 1.0, 1 / 60, CALDAS_URBAN_BOUNDS);
  }
  assert.equal(car.inWater, true);
  assert.equal(car.waterDamaged, true, `${sampleOpenSpot.name}: submerged car must flood its engine`);
  assert.ok(surfaceHeightAtXZ(sampleRoadCrossing.x, sampleRoadCrossing.z) > getWaterStateAtXZ(sampleRoadCrossing.x, sampleRoadCrossing.z).waterSurfaceY);
});

test('dual vehicle headlights originate at the 2 physical farolas and merge dynamically in the center ahead', async () => {
  const {
    computeDualHeadlightPosesInPlace,
    createDualHeadlightEmitterSetScratch,
    getVehicleChassisSpec,
  } = await import('./vehicleSuspension');
  const flat = () => 0;
  const scratch = createDualHeadlightEmitterSetScratch();
  const sedanSpec = getVehicleChassisSpec('sedan');

  computeDualHeadlightPosesInPlace('sedan', 0, 0, 0, 0.34, 0, 0, 0, flat, scratch, 0, 0);
  assert.equal(scratch.count, 2);
  const left = scratch.emitters[0];
  const right = scratch.emitters[1];

  // Origins must sit strictly at left (-headlightZ) and right (+headlightZ) farolas
  assert.ok(
    Math.abs(left.sourceZ + sedanSpec.headlightZ) < 0.02,
    `Left farola must originate at -${sedanSpec.headlightZ}, got ${left.sourceZ}`
  );
  assert.ok(
    Math.abs(right.sourceZ - sedanSpec.headlightZ) < 0.02,
    `Right farola must originate at +${sedanSpec.headlightZ}, got ${right.sourceZ}`
  );
  assert.ok(left.sourceX > 2.2 && right.sourceX > 2.2);

  // Twin beams originate separately at the 2 farolas and fan smoothly outward/forward as a wide oval
  const sourceSeparation = Math.abs(right.sourceZ - left.sourceZ);
  const targetSeparationSlow = Math.abs(right.targetZ - left.targetZ);
  assert.ok(
    targetSeparationSlow >= sourceSeparation * 0.9 && targetSeparationSlow <= sourceSeparation * 1.25,
    `Beams must keep wide lateral oval footprint (srcSep=${sourceSeparation.toFixed(2)}, tgtSep=${targetSeparationSlow.toFixed(2)})`
  );

  const targetXSlow = left.targetX;
  assert.ok(targetXSlow >= 6.5 && targetXSlow <= 9.0, `Ground focus must stay close ahead (${targetXSlow})`);

  // At higher speed, reach extends modestly while keeping compact soft cone
  computeDualHeadlightPosesInPlace('sedan', 0, 0, 0, 0.34, 0, 0, 0, flat, scratch, 0, 26);
  const targetSeparationFast = Math.abs(scratch.emitters[1].targetZ - scratch.emitters[0].targetZ);
  assert.ok(scratch.emitters[0].targetX > targetXSlow + 2.0);
  assert.ok(scratch.emitters[0].targetX <= 14.0);
  assert.ok(targetSeparationFast < targetSeparationSlow);

  // Car headlights remain fixed to chassis heading and NEVER sweep with front-wheel steerAngle
  const baseLeftX = scratch.emitters[0].targetX;
  const baseLeftZ = scratch.emitters[0].targetZ;
  const baseRightZ = scratch.emitters[1].targetZ;
  computeDualHeadlightPosesInPlace('sedan', 0, 0, 0, 0.34, 0, 0, 0, flat, scratch, 0.48, 26);
  assert.equal(scratch.emitters[0].targetX, baseLeftX);
  assert.equal(scratch.emitters[0].targetZ, baseLeftZ);
  assert.equal(scratch.emitters[1].targetZ, baseRightZ);

  // Motorcycle uses single handlebar-steered beam
  computeDualHeadlightPosesInPlace('moto', 0, 0, 0, 0.34, 0, 0, 0, flat, scratch, 0.45, 5);
  assert.equal(scratch.count, 1);
  assert.ok(scratch.emitters[0].targetZ > 3.0);
});

test('ground-landing physics: straight ramp landings keep rolling smoothly while crooked sideways & steep nose-down touchdowns trip/roll realistically', async () => {
  const { stepWheelDrivenVehiclePhysics } = await import('./vehicleImpactPhysics');
  const { createInitialVehicles } = await import('./worldInit');
  const { metersXZToLatLng } = await import('./geo');

  const flat = () => 0;
  const makeAirCar = (
    kind: import('./types').VehicleKind,
    spd: number,
    latSpd: number,
    vertY: number,
    vertVel: number,
    pitch: number,
    roll: number,
    pitchVel = 0,
    rollVel = 0
  ): import('./types').Vehicle => {
    const ll = metersXZToLatLng(0, 0);
    return {
      ...createInitialVehicles()[0],
      id: `land-${kind}`,
      kind,
      lat: ll.lat,
      lng: ll.lng,
      heading: 0,
      speed: spd,
      lateralSpeed: latSpd,
      lateralSpeedInit: undefined,
      verticalY: vertY,
      bodyY: vertY,
      verticalVel: vertVel,
      bodyPitch: pitch,
      bodyRoll: roll,
      pitchVel,
      rollVel,
      groundedWheelCount: 0,
      wasAirborne: true,
      hp: 240,
      maxHp: 240,
      occupiedBy: 'player',
      onFire: false,
      exploded: false,
      waterDamaged: false,
    } as import('./types').Vehicle;
  };

  // 1) Straight ramp landing preserves forward rolling momentum, absorbs impact via suspension, and emits land FX
  const straightCar = makeAirCar('sedan', 28, 0, 0.4, -6.5, 0.08, 0);
  for (let i = 0; i < 60; i++) {
    stepWheelDrivenVehiclePhysics(straightCar, i * 0.45, 0, 1 / 60, flat);
  }
  assert.ok((straightCar.verticalY ?? 1) < 0.04, 'straight ramp landing must settle cleanly on suspension');
  assert.ok(straightCar.speed >= 26.5, `straight ramp landing must keep rolling forward smoothly, got ${straightCar.speed}`);
  assert.ok(!straightCar.fallen, 'straight ramp landing must NOT flip car over');
  assert.ok((straightCar.pendingLandImpact ?? 0) > 0.15, 'heavy ramp touchdown must emit ground landing FX');

  // 2) Mild sideways touchdown rocks suspension and recovers upright cleanly without flipping
  const mildLatCar = makeAirCar('sedan', 16, 4.5, 0.3, -4.0, 0, 0.05);
  for (let i = 0; i < 90; i++) {
    stepWheelDrivenVehiclePhysics(mildLatCar, i * 0.25, 0, 1 / 60, flat);
  }
  assert.ok(!mildLatCar.fallen, 'mild sideways landing must recover upright instead of flipping over');
  assert.ok(Math.abs(mildLatCar.bodyRoll ?? 0) < 0.12, 'mild sideways landing must settle back level');

  // 3) High-speed crooked sideways touchdown trips tires into a real dynamic rollover
  const tripCar = makeAirCar('sedan', 18, 11.5, 0.25, -6.2, 0, 0.25);
  let peakRoll = 0;
  for (let i = 0; i < 180; i++) {
    stepWheelDrivenVehiclePhysics(tripCar, i * 0.2, 0, 1 / 60, flat);
    peakRoll = Math.max(peakRoll, Math.abs(tripCar.bodyRoll ?? 0));
  }
  assert.ok(peakRoll > 1.2, `high-speed crooked sideways touchdown must trip into rollover (peakRoll=${peakRoll.toFixed(2)})`);
  assert.equal(tripCar.fallen, true, 'side-tripped car must settle overturned');

  // 4) Steep high-speed nose-down touchdown digs front bumper into asphalt and vaults end-over-end
  const noseCar = makeAirCar('sedan', 22, 0, 0.5, -6.5, -0.45, 0);
  let peakPitch = 0;
  for (let i = 0; i < 180; i++) {
    stepWheelDrivenVehiclePhysics(noseCar, i * 0.2, 0, 1 / 60, flat);
    peakPitch = Math.max(peakPitch, Math.abs(noseCar.bodyPitch ?? 0));
  }
  assert.ok(peakPitch > 2.0, `steep high-speed nose dive must vault end-over-end (peakPitch=${peakPitch.toFixed(2)})`);
  assert.equal(noseCar.fallen, true, 'nose-vaulted car must finish overturned');
});

test('explosion-launched vehicle converts horizontal momentum + corner ground friction into sustained rolling & landing FX', async () => {
  const { stepPassiveVehiclePhysics, stepWheelDrivenVehiclePhysics } = await import('./vehicleImpactPhysics');
  const { CALDAS_URBAN_BOUNDS, latToZ, lngToX, metersXZToLatLng } = await import('./geo');
  const { applyExplosionBlastToVehicles } = await import('./vehicleFireExplosion');
  const { createInitialPlayer, createInitialVehicles } = await import('./worldInit');

  const player = createInitialPlayer();
  const ox = 15;
  const oz = -15;
  const carLL = metersXZToLatLng(ox, oz);
  const car: import('./types').Vehicle = {
    ...createInitialVehicles()[0],
    id: 'veh-exp-roll',
    kind: 'sedan',
    lat: carLL.lat,
    lng: carLL.lng,
    heading: 0,
    speed: 14, // already moving forward when blast strikes left flank!
    lateralSpeed: 0,
    hp: 360,
    maxHp: 360,
    occupiedBy: 'none',
    onFire: false,
    exploded: false,
    waterDamaged: false,
  };
  player.lat = metersXZToLatLng(ox + 40, oz).lat;
  player.lng = metersXZToLatLng(ox + 40, oz).lng;

  applyExplosionBlastToVehicles({
    x: ox - 0.6,
    y: 0.1,
    z: oz - 1.0,
    vehicles: [car],
    player,
    peds: [],
    maxRadiusM: 12,
    lethalRadiusM: 3.5,
    maxDamage: 220,
  });

  const noWall = (x: number, z: number) => ({ x, z, hit: false, normalX: 0, normalZ: 1 });
  let touchedGroundRolling = false;
  let rollDeltaAfterTouchdown = 0;
  let prevRollOnTouch = 0;
  let sawGroundLandFx = false;
  let sawTouchdown = false;

  for (let i = 0; i < 180; i++) {
    stepPassiveVehiclePhysics(car, 1.0, 1 / 60, CALDAS_URBAN_BOUNDS, noWall);
    if ((car.pendingLandImpact ?? 0) > 0.12) {
      sawGroundLandFx = true;
    }
    if (i > 10 && (car.verticalY ?? 1) < 0.65 && Math.abs(car.rollVel ?? 0) > 1.5) {
      if (!sawTouchdown) {
        sawTouchdown = true;
        prevRollOnTouch = car.bodyRoll ?? 0;
      } else {
        let d = (car.bodyRoll ?? 0) - prevRollOnTouch;
        if (d > Math.PI) d -= Math.PI * 2;
        if (d < -Math.PI) d += Math.PI * 2;
        rollDeltaAfterTouchdown += Math.abs(d);
        prevRollOnTouch = car.bodyRoll ?? 0;
      }
      touchedGroundRolling = true;
    }
  }

  assert.equal(sawGroundLandFx, true, 'explosion-launched car hitting asphalt must trigger ground-slam FX');
  assert.equal(touchedGroundRolling, true, 'car must sustain active rolling spin on touchdown instead of dead-stopping');
  assert.ok(
    rollDeltaAfterTouchdown > 1.4,
    `car with horizontal momentum must keep rolling across ground after touchdown (delta=${rollDeltaAfterTouchdown.toFixed(2)} rad)`
  );
  // Also verify zero-velocity airborne drop settles without NaN or sinking
  const dropLL = metersXZToLatLng(0, 0);
  const dropCar: import('./types').Vehicle = {
    ...car,
    id: 'veh-drop-clean',
    lat: dropLL.lat,
    lng: dropLL.lng,
    speed: 0,
    lateralSpeed: 0,
    bodyRoll: Math.PI * 0.95,
    rollVel: 0,
    verticalY: 1.5,
    bodyY: 1.5,
    verticalVel: -4.0,
    fallen: true,
  };
  for (let i = 0; i < 90; i++) {
    stepWheelDrivenVehiclePhysics(dropCar, lngToX(dropCar.lng), latToZ(dropCar.lat), 1 / 60, () => 0);
  }
  assert.ok(Number.isFinite(dropCar.bodyY) && (dropCar.bodyY ?? -1) >= -0.05, 'inverted vehicle must settle cleanly without sinking');
});

test('gravity rollover settlement: passenger cars never rest balanced on their sides or bumpers after explosions or crooked landings', async () => {
  const { stepPassiveVehiclePhysics, stepWheelDrivenVehiclePhysics } = await import('./vehicleImpactPhysics');
  const { applyExplosionBlastToVehicles } = await import('./vehicleFireExplosion');
  const { CALDAS_URBAN_BOUNDS, latToZ, lngToX, metersXZToLatLng } = await import('./geo');
  const { createInitialPlayer, createInitialVehicles } = await import('./worldInit');

  const baseVeh = createInitialVehicles()[0];
  const noWall = (x: number, z: number) => ({ x, z, hit: false, normalX: 0, normalZ: 1 });
  const player = createInitialPlayer();
  const pll = metersXZToLatLng(80, 0);
  player.lat = pll.lat;
  player.lng = pll.lng;

  let sideStalls = 0;
  let totalChecked = 0;

  // 1) Multi-angle & multi-distance explosions across sedan, taxi, police, suv
  for (const kind of ['sedan', 'taxi', 'police', 'suv'] as const) {
    for (const dist of [1.8, 3.2, 5.0]) {
      for (const deg of [0, 35, 90, 145, 180, 260]) {
        totalChecked++;
        const rad = (deg * Math.PI) / 180;
        const ox = 15;
        const oz = -15;
        const ll = metersXZToLatLng(ox, oz);
        const car: import('./types').Vehicle = {
          ...baseVeh,
          id: `exp-settle-${kind}-${dist}-${deg}`,
          kind,
          lat: ll.lat,
          lng: ll.lng,
          heading: 0,
          speed: 0,
          lateralSpeed: 0,
          hp: 400,
          maxHp: 400,
          occupiedBy: 'none',
          onFire: false,
          exploded: false,
          waterDamaged: false,
        };
        applyExplosionBlastToVehicles({
          x: ox + Math.cos(rad) * dist,
          y: 0.1,
          z: oz + Math.sin(rad) * dist,
          vehicles: [car],
          player,
          peds: [],
          maxRadiusM: 12,
          lethalRadiusM: 3.5,
          maxDamage: 220,
        });
        for (let f = 0; f < 420; f++) {
          stepPassiveVehiclePhysics(car, 1.0, 1 / 60, CALDAS_URBAN_BOUNDS, noWall);
        }
        const upY = Math.cos(car.bodyPitch ?? 0) * Math.cos(car.bodyRoll ?? 0);
        if (Math.abs(upY) < 0.72) sideStalls++;
      }
    }
  }

  // 2) Crooked 90-degree sideways landings & tilted drops across passenger classes
  for (const kind of ['sedan', 'taxi', 'police', 'suv'] as const) {
    for (const roll0 of [0.7, 1.57, 2.2]) {
      for (const pitch0 of [-0.9, 0.25, 0.9]) {
        totalChecked++;
        const ll = metersXZToLatLng(0, 0);
        const car: import('./types').Vehicle = {
          ...baseVeh,
          id: `ramp-settle-${kind}-${roll0}-${pitch0}`,
          kind,
          lat: ll.lat,
          lng: ll.lng,
          heading: 0,
          speed: 18,
          lateralSpeed: 10,
          verticalY: 3.0,
          bodyY: 3.0,
          verticalVel: -3.5,
          bodyRoll: roll0,
          bodyPitch: pitch0,
          rollVel: 2.0,
          pitchVel: -1.5,
          yawVel: 0.8,
          groundedWheelCount: 0,
          hp: 400,
          maxHp: 400,
          occupiedBy: 'none',
          onFire: false,
          exploded: false,
          waterDamaged: false,
        };
        for (let f = 0; f < 420; f++) {
          stepWheelDrivenVehiclePhysics(car, lngToX(car.lng), latToZ(car.lat), 1 / 60, () => 0);
        }
        const upY = Math.cos(car.bodyPitch ?? 0) * Math.cos(car.bodyRoll ?? 0);
        if (Math.abs(upY) < 0.72) sideStalls++;
      }
    }
  }

  assert.equal(
    sideStalls,
    0,
    `Passenger vehicles must settle onto wheels (upY > 0.72) or roof (upY < -0.72), not sideways (${sideStalls}/${totalChecked} stalled sideways)`
  );

  // 3) Tilted below critical tipping angle rocks back onto 4 wheels; past critical angle rolls onto roof
  const llRecover = metersXZToLatLng(0, 0);
  const recoverCar: import('./types').Vehicle = {
    ...baseVeh,
    id: 'tip-recover-wheels',
    kind: 'sedan',
    lat: llRecover.lat,
    lng: llRecover.lng,
    heading: 0,
    speed: 0,
    lateralSpeed: 0,
    verticalY: 0.4,
    bodyY: 0.4,
    verticalVel: -1.0,
    bodyRoll: (55 * Math.PI) / 180,
    bodyPitch: 0,
    rollVel: 0,
    pitchVel: 0,
    hp: 300,
    maxHp: 300,
    occupiedBy: 'none',
    onFire: false,
    exploded: false,
    waterDamaged: false,
  };
  for (let f = 0; f < 300; f++) {
    stepPassiveVehiclePhysics(recoverCar, 1.0, 1 / 60, CALDAS_URBAN_BOUNDS, noWall);
  }
  assert.ok(
    Math.cos(recoverCar.bodyPitch ?? 0) * Math.cos(recoverCar.bodyRoll ?? 0) > 0.92 && !recoverCar.fallen,
    'car tilted ~55 deg with no spin must rock back upright onto wheels'
  );
});

test('driving stability: drifting never flips cars and wall/traffic crashes while driving stay planted instead of rolling easily', async () => {
  const { stepVehiclePhysics } = await import('./physics');
  const { applyRigidBodyVehicleCollisionInPlace, createRigidBodyCollisionOutput } = await import('./vehicleImpactPhysics');
  const { CALDAS_URBAN_BOUNDS, metersXZToLatLng } = await import('./geo');
  const { createInitialVehicles } = await import('./worldInit');

  const baseVeh = createInitialVehicles()[0];

  // 1) Aggressive sustained drifting across flat streets & sidewalk curbs (sedan, suv, chiva) NEVER flips
  for (const kind of ['sedan', 'suv', 'chiva'] as const) {
    const ll = metersXZToLatLng(-10, -25);
    const car: import('./types').Vehicle = {
      ...baseVeh,
      id: `drift-stable-${kind}`,
      kind,
      lat: ll.lat,
      lng: ll.lng,
      heading: 0,
      speed: kind === 'chiva' ? 22 : 30,
      lateralSpeed: 0,
      hp: 400,
      maxHp: 400,
      occupiedBy: 'player',
      fallen: false,
      onFire: false,
      exploded: false,
      waterDamaged: false,
    };
    let peakRoll = 0;
    for (let f = 0; f < 300; f++) {
      const steer = f < 40 ? 1 : f % 80 < 40 ? 1 : -1;
      stepVehiclePhysics(car, 1, steer, true, 1.0, 1 / 60, CALDAS_URBAN_BOUNDS);
      peakRoll = Math.max(peakRoll, Math.abs(car.bodyRoll ?? 0));
      assert.equal(Boolean(car.fallen), false, `drifting ${kind} must NEVER flip over (f=${f})`);
    }
    assert.ok(peakRoll < 0.45, `drifting ${kind} bodyRoll must stay bounded (got ${peakRoll.toFixed(2)})`);
  }

  // 2) Head-on and angled building/wall crashes while driving compress suspension without flipping
  for (const hdg of [0, 0.7]) {
    const ll = metersXZToLatLng(-18, -10);
    const car: import('./types').Vehicle = {
      ...baseVeh,
      id: `wall-stable-${hdg}`,
      kind: 'sedan',
      lat: ll.lat,
      lng: ll.lng,
      heading: hdg,
      speed: 24,
      lateralSpeed: 3,
      hp: 400,
      maxHp: 400,
      occupiedBy: 'player',
      fallen: false,
      onFire: false,
      exploded: false,
      waterDamaged: false,
    };
    for (let f = 0; f < 150; f++) {
      stepVehiclePhysics(car, 1, 0, false, 1.0, 1 / 60, CALDAS_URBAN_BOUNDS);
      assert.equal(Boolean(car.fallen), false, `wall crash while driving must not flip car (hdg=${hdg}, f=${f})`);
    }
  }

  // 3) Ramming or being T-boned in normal traffic collisions while driving stays upright
  for (const playerStruck of [false, true]) {
    const llA = metersXZToLatLng(0, 0);
    const llB = metersXZToLatLng(3.5, 0);
    const pCar: import('./types').Vehicle = {
      ...baseVeh,
      id: `crash-p-${playerStruck}`,
      kind: 'sedan',
      lat: llA.lat,
      lng: llA.lng,
      heading: playerStruck ? Math.PI / 2 : 0,
      speed: playerStruck ? 12 : 22,
      lateralSpeed: 0,
      hp: 400,
      maxHp: 400,
      occupiedBy: 'player',
      fallen: false,
    };
    const npcCar: import('./types').Vehicle = {
      ...baseVeh,
      id: `crash-n-${playerStruck}`,
      kind: 'suv',
      lat: llB.lat,
      lng: llB.lng,
      heading: playerStruck ? 0 : Math.PI / 2,
      speed: playerStruck ? 20 : 6,
      lateralSpeed: 0,
      hp: 400,
      maxHp: 400,
      occupiedBy: 'npc',
      fallen: false,
    };
    const out = createRigidBodyCollisionOutput();
    if (playerStruck) {
      applyRigidBodyVehicleCollisionInPlace(npcCar, pCar, -2.5, 0, 0, 0, 1, 0, -0.9, 0.2, out);
    } else {
      applyRigidBodyVehicleCollisionInPlace(pCar, npcCar, 0, 0, 2.5, 0, 1, 0, 1.5, 0.2, out);
    }
    for (let f = 0; f < 150; f++) {
      stepVehiclePhysics(pCar, 1, 0, false, 1.0, 1 / 60, CALDAS_URBAN_BOUNDS);
    }
    assert.equal(Boolean(pCar.fallen), false, `traffic collision while driving must stay upright (struck=${playerStruck})`);
  }
});




