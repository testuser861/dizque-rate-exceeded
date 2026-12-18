import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CALDAS_ROAD_NODES,
  CALDAS_URBAN_BOUNDS,
  latToZ,
  lngToX,
  metersXZToLatLng,
} from './geo';
import { stepEuphoriaBody, triggerEuphoriaStumble } from './euphoriaPhysics';
import {
  pushPointOutOfWorld,
  stepPedestrians,
} from './physics';
import { syncWorldPopulationBubble } from './populationStreaming';
import {
  stepRagdoll,
  triggerRagdoll,
} from './ragdollPhysics';
import { resolvePedWalkSpeed, type Pedestrian } from './types';
import { computeGameplayTimeScale } from './weapons';
import { createInitialPedestrians, createInitialPlayer } from './worldInit';

function makeTestPed(id: string, x: number, z: number, role: Pedestrian['role'] = 'citizen', walkSpeed = 1.7): Pedestrian {
  const ll = metersXZToLatLng(x, z);
  return {
    id,
    lat: ll.lat,
    lng: ll.lng,
    heading: 0,
    speed: walkSpeed,
    walkSpeed,
    shirtColor: '#e2e8f0',
    hairColor: '#1e293b',
    role,
    state: 'walk',
    koTimer: 0,
    walkPhase: 0,
    hitFlash: 0,
    targetNodeId: CALDAS_ROAD_NODES[0]?.id ?? 'n0',
    prevNodeId: CALDAS_ROAD_NODES[1]?.id ?? 'n1',
    sidewalkSide: 1,
    hp: role === 'police' ? 130 : 100,
    maxHp: role === 'police' ? 130 : 100,
    dialogueText: null,
    dialogueTimer: 0,
  };
}

test('all initially spawned NPCs store valid walkSpeed matching their role', () => {
  const peds = createInitialPedestrians();
  assert.ok(peds.length > 0, 'expected initial pedestrians');
  for (const ped of peds) {
    assert.ok(
      ped.walkSpeed !== undefined && Math.abs(ped.walkSpeed - ped.speed) < 1e-6,
      `ped ${ped.id} should initialize walkSpeed === speed`
    );
    if (ped.role === 'vendor') {
      assert.ok(Math.abs(ped.walkSpeed - 0.55) < 1e-6);
    } else {
      assert.ok(ped.walkSpeed >= 1.45 && ped.walkSpeed <= 1.95);
    }
  }
});

test('slow-mo enter/exit does not corrupt NPC walking speeds or freeze recovered NPCs', () => {
  const player = createInitialPlayer();
  player.lat = CALDAS_URBAN_BOUNDS.south + 0.0002;
  player.lng = CALDAS_URBAN_BOUNDS.west + 0.0002;

  const peds = createInitialPedestrians();
  const baseSpeeds = peds.map((p) => resolvePedWalkSpeed(p));
  let simTime = 0;

  // 1) Normal speed baseline (1.0x)
  const normalScale = computeGameplayTimeScale({ radioWheelOpen: false, weaponWheelOpen: false });
  assert.equal(normalScale, 1);
  for (let f = 0; f < 30; f++) {
    const dt = (1 / 60) * normalScale;
    simTime += dt;
    stepPedestrians(peds, player, [], dt, simTime, undefined, () => 0.5);
  }

  // 2) Enter weapon wheel slow motion (0.16x) for 90 frames
  const slowScale = computeGameplayTimeScale({ radioWheelOpen: false, weaponWheelOpen: true });
  assert.ok(slowScale < 0.25 && slowScale > 0);
  for (let f = 0; f < 90; f++) {
    const dt = (1 / 60) * slowScale;
    simTime += dt;
    stepPedestrians(peds, player, [], dt, simTime, undefined, () => 0.5);
  }

  // 3) Exit slow motion (back to 1.0x) and verify every walking ped still moves at its baseline walkSpeed
  for (let f = 0; f < 60; f++) {
    const dt = (1 / 60) * normalScale;
    simTime += dt;
    stepPedestrians(peds, player, [], dt, simTime, undefined, () => 0.5);
  }

  for (let i = 0; i < peds.length; i++) {
    const ped = peds[i];
    if (ped.state === 'walk') {
      assert.ok(
        Math.abs(ped.speed - baseSpeeds[i]) < 1e-6,
        `ped ${ped.id} speed ${ped.speed} drifted from ${baseSpeeds[i]} after slow-mo exit`
      );
      assert.ok(
        ped.walkPhase >= 0 && ped.walkPhase < Math.PI * 2,
        `ped ${ped.id} walkPhase stayed wrapped (${ped.walkPhase})`
      );
    }
  }
});

test('Euphoria stumble recovery restores exact NPC walkSpeed instead of leaving speed at 0', () => {
  const ped = makeTestPed('stumble-npc', 8, 8, 'citizen', 1.75);
  triggerEuphoriaStumble(ped, 2.1, 0.4, 0.42);

  let recovered = false;
  for (let f = 0; f < 240; f++) {
    // Alternate normal -> slow-mo -> normal while recovering
    const scale = f >= 30 && f <= 90 ? 0.16 : 1.0;
    const stillActive = stepEuphoriaBody(
      ped,
      (1 / 60) * scale,
      CALDAS_URBAN_BOUNDS,
      pushPointOutOfWorld,
      true
    );
    if (!stillActive) {
      recovered = true;
      break;
    }
  }

  assert.ok(recovered, 'NPC should recover from minor stumble');
  assert.ok(
    Math.abs(ped.speed - 1.75) < 1e-6,
    `expected restored speed 1.75 after stumble recovery, got ${ped.speed}`
  );
});

test('12-node Verlet ragdoll velocity stays time-scale invariant across slow-mo and restores NPC walkSpeed on getup', () => {
  const ped = makeTestPed('ragdoll-npc', 12, 12, 'vendor', 0.55);
  ped.state = 'ko';
  ped.koTimer = 1.0;

  triggerRagdoll(ped, {
    vx: 6.0,
    vy: 2.2,
    vz: 0,
    spinRate: 2.0,
    impactZone: 'bumper_legs',
    startVertY: 0.2,
    holdDurationSec: 0.7,
    alive: true,
    rng: () => 0.5,
  });

  // Step 5 frames at 60Hz normal speed
  for (let f = 0; f < 5; f++) {
    stepRagdoll(ped, 1 / 60, CALDAS_URBAN_BOUNDS, pushPointOutOfWorld, false);
  }
  const speedBeforeSlowMo = ped.speed;

  // Transition sharply into 0.16x slow motion (Radio / Weapon wheel open)
  // Without time-corrected Verlet dt ratio, speed would spike ~6.25x (> 30 m/s)!
  stepRagdoll(ped, (1 / 60) * 0.16, CALDAS_URBAN_BOUNDS, pushPointOutOfWorld, false);
  const speedFirstSlowMoFrame = ped.speed;
  assert.ok(
    speedFirstSlowMoFrame <= speedBeforeSlowMo * 1.15,
    `entering slow-mo must not spike ragdoll speed (${speedBeforeSlowMo.toFixed(2)} -> ${speedFirstSlowMoFrame.toFixed(2)})`
  );

  // Step 20 slow-mo frames, then exit sharply back to 1.0x
  for (let f = 0; f < 20; f++) {
    stepRagdoll(ped, (1 / 60) * 0.16, CALDAS_URBAN_BOUNDS, pushPointOutOfWorld, false);
  }
  const speedEndSlowMo = ped.speed;
  stepRagdoll(ped, 1 / 60, CALDAS_URBAN_BOUNDS, pushPointOutOfWorld, false);
  const speedBackToNormal = ped.speed;
  assert.ok(
    speedEndSlowMo < 0.3 || speedBackToNormal >= speedEndSlowMo * 0.75,
    `exiting slow-mo must not drop ragdoll velocity by 6.25x (${speedEndSlowMo.toFixed(2)} -> ${speedBackToNormal.toFixed(2)})`
  );

  // Allow ragdoll to settle and complete get-up
  let stoodUp = false;
  for (let f = 0; f < 400; f++) {
    const active = stepRagdoll(ped, 1 / 60, CALDAS_URBAN_BOUNDS, pushPointOutOfWorld, true);
    if (!active) {
      stoodUp = true;
      break;
    }
  }
  assert.ok(stoodUp, 'living ragdoll NPC should complete get-up');
  assert.ok(
    Math.abs(ped.speed - 0.55) < 1e-6,
    `expected vendor walkSpeed 0.55 restored after ragdoll get-up, got ${ped.speed}`
  );
});

test('stepPedestrians recovers normal walkSpeed after KO/flee and population recycle resets stale speeds', () => {
  const player = createInitialPlayer();
  const farLl = metersXZToLatLng(900, 900);
  const zombieSpeedPed: Pedestrian = {
    ...makeTestPed('recycled-fast', lngToX(farLl.lng), latToZ(farLl.lat), 'citizen', 1.65),
    lat: farLl.lat,
    lng: farLl.lng,
    state: 'ko',
    speed: 24.5, // leftover launch velocity from moto eject
  };

  syncWorldPopulationBubble(
    player,
    [],
    [zombieSpeedPed],
    {
      targetNpcVehicles: 0,
      targetPeds: 1,
      vehicleDespawnDistM: 200,
      vehicleSpawnMinM: 40,
      vehicleSpawnMaxM: 120,
      pedDespawnDistM: 150,
      pedSpawnMinM: 35,
      pedSpawnMaxM: 90,
    },
    { vehicle: 1, ped: 1 },
    () => 0.4
  );

  assert.equal(zombieSpeedPed.state, 'walk');
  assert.ok(
    Math.abs(zombieSpeedPed.speed - 1.65) < 1e-6,
    `recycled ped should reset stale speed to 1.65, got ${zombieSpeedPed.speed}`
  );

  // Simulate an unrecovered ped whose state dropped back to 'walk' with speed=0
  const stalledPed = makeTestPed('stalled-walk', 10, 10, 'police', 1.85);
  stalledPed.speed = 0;
  stepPedestrians([stalledPed], player, [], 1 / 60, 10, undefined, () => 0.5);
  assert.ok(
    Math.abs(stalledPed.speed - 1.85) < 1e-6,
    `stalled walk ped should be restored to walkSpeed 1.85, got ${stalledPed.speed}`
  );
});
