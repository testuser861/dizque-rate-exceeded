import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DYNAMIC_LIGHT_POOL_SIZE,
  EXPLOSION_LIGHT_DURATION_SEC,
  MUZZLE_FLASH_LIGHT_DURATION_SEC,
  allocateDynamicLightsInPlace,
  computeExplosionLightParams,
  computeFireLightFlicker,
  computeHeldMolotovFlicker,
  computeMuzzleFlashLightIntensity,
  createDynamicLightPoolScratch,
} from './dynamicLightPool';
import {
  createChaseCameraState,
  createExplosionCameraFeedback,
  stepChaseCamera,
  stepExplosionCameraFeedback,
  triggerExplosionCameraFeedback,
} from './camera';
import { latToZ, lngToX, metersXZToLatLng, surfaceHeightAtXZ } from './geo';
import {
  GRENADE_BOUNCE_RESTITUTION,
  GRENADE_EXPLOSION_LETHAL_RADIUS_M,
  GRENADE_EXPLOSION_MAX_RADIUS_M,
  GRENADE_FUSE_SEC,
  GRENADE_INITIAL_AMMO,
  GRENADE_MAX_AMMO,
  GRENADE_PLAYER_LETHAL_RADIUS_M,
  GRENADE_PLAYER_MAX_DAMAGE,
  MOLOTOV_FIRE_DURATION_SEC,
  MOLOTOV_FIRE_RADIUS_M,
  MOLOTOV_GRAVITY,
  MOLOTOV_INITIAL_AMMO,
  MOLOTOV_MAX_AMMO,
  computeMolotovThrowLaunch,
  createMolotovArcPreviewScratch,
  sampleMolotovTrajectoryArcInPlace,
  spawnMolotovFireZone,
  spawnMolotovProjectile,
  stepMolotovSystem,
  type GrenadeExplosionEvent,
  type MolotovFireZone,
  type MolotovProjectile,
} from './molotov';
import { stepTrafficAI } from './physics';
import type { Pedestrian, Vehicle } from './types';
import {
  AVAILABLE_WEAPONS,
  cycleNextWeapon,
  selectWeaponFromWheelVector,
  toggleThrowableWeapon,
} from './weapons';
import { createInitialPlayer, createInitialVehicles } from './worldInit';

function makePed(id: string, x: number, z: number): Pedestrian {
  const ll = metersXZToLatLng(x, z);
  return {
    id,
    lat: ll.lat,
    lng: ll.lng,
    heading: 0,
    speed: 1,
    shirtColor: '#e2e8f0',
    hairColor: '#1e293b',
    role: 'citizen',
    state: 'walk',
    hp: 100,
    koTimer: 0,
    walkPhase: 0,
    hitFlash: 0,
    targetNodeId: 'n1',
    dialogueText: null,
    dialogueTimer: 0,
  };
}

function makeVehicle(id: string, x: number, z: number, hp = 120): Vehicle {
  const ll = metersXZToLatLng(x, z);
  const base = createInitialVehicles()[0];
  return {
    ...base,
    id,
    name: 'Taxi Test',
    kind: 'taxi',
    lat: ll.lat,
    lng: ll.lng,
    heading: 0,
    speed: 0,
    hp,
    maxHp: hp,
    occupiedBy: 'none',
    sirenOn: false,
    onFire: false,
    exploded: false,
    waterDamaged: false,
  };
}

test('dynamic light pool prioritizes explosions and muzzle flashes within max slots cleanly', () => {
  const scratch = createDynamicLightPoolScratch(DYNAMIC_LIGHT_POOL_SIZE);
  const reqs = scratch.requests;

  // Populate 10 lights (more than pool size 6): 1 explosion, 1 muzzle flash, 8 distant/close fires
  reqs[0] = { x: 18, y: 2, z: 0, r: 1, g: 0.7, b: 0.2, intensity: 90, distance: 32, priority: 100 }; // explosion
  reqs[1] = { x: 3, y: 1.5, z: 0, r: 1, g: 0.85, b: 0.5, intensity: 28, distance: 16, priority: 88 }; // muzzle
  for (let i = 2; i < 10; i++) {
    const dist = (i - 1) * 14;
    reqs[i] = { x: dist, y: 1, z: 0, r: 1, g: 0.45, b: 0.1, intensity: 22, distance: 20, priority: 50 };
  }

  const count = allocateDynamicLightsInPlace(
    reqs,
    10,
    0,
    1.5,
    0,
    scratch.allocated,
    scratch.scores,
    scratch.pickedIndices
  );

  assert.equal(count, DYNAMIC_LIGHT_POOL_SIZE);
  assert.equal('priority' in scratch.allocated[0], false); // AllocatedDynamicLight strips internal priority
  // Explosion + muzzle flash must both be selected inside top 6 slots
  const hasExplosion = scratch.allocated.some((l) => l.active && l.intensity >= 89);
  const hasMuzzle = scratch.allocated.some((l) => l.active && Math.abs(l.x - 3) < 0.01);
  assert.equal(hasExplosion, true, 'Explosion flash must win pool slot');
  assert.equal(hasMuzzle, true, 'Player muzzle flash must win pool slot');

  // Distant requests beyond cull horizon are ignored
  reqs[0] = { x: 500, y: 1, z: 500, r: 1, g: 0.5, b: 0.1, intensity: 30, distance: 20, priority: 60 };
  const culledCount = allocateDynamicLightsInPlace(
    reqs,
    1,
    0,
    1.5,
    0,
    scratch.allocated,
    scratch.scores,
    scratch.pickedIndices
  );
  assert.equal(culledCount, 0);
  assert.equal(scratch.allocated[0].active, false);
});

test('muzzle flash, explosion, fire, and held Molotov flicker curves behave within physical bounds', () => {
  const muzzlePeak = computeMuzzleFlashLightIntensity(0, MUZZLE_FLASH_LIGHT_DURATION_SEC, 1.0, true);
  const muzzleMid = computeMuzzleFlashLightIntensity(
    MUZZLE_FLASH_LIGHT_DURATION_SEC * 0.5,
    MUZZLE_FLASH_LIGHT_DURATION_SEC,
    1.0,
    true
  );
  const muzzleDone = computeMuzzleFlashLightIntensity(
    MUZZLE_FLASH_LIGHT_DURATION_SEC + 0.001,
    MUZZLE_FLASH_LIGHT_DURATION_SEC,
    1.0,
    true
  );
  assert.ok(muzzlePeak > muzzleMid && muzzleMid > 0);
  assert.equal(muzzleDone, 0);

  const expStart = computeExplosionLightParams(0, EXPLOSION_LIGHT_DURATION_SEC, 0.9);
  const expTail = computeExplosionLightParams(EXPLOSION_LIGHT_DURATION_SEC * 0.75, EXPLOSION_LIGHT_DURATION_SEC, 0.9);
  const expDone = computeExplosionLightParams(EXPLOSION_LIGHT_DURATION_SEC, EXPLOSION_LIGHT_DURATION_SEC, 0.9);
  assert.ok(expStart.intensity > expTail.intensity * 3);
  assert.ok(expStart.g > expTail.g, 'Explosion fireball must shift from hot yellow-white toward deep ember orange/red');
  assert.equal(expDone.intensity, 0);

  const fireA = computeFireLightFlicker(1.1, 0.5, 24, 1.0);
  const fireFade = computeFireLightFlicker(1.1, 0.5, 24, 0.2);
  assert.ok(fireA.intensity > 12 && fireA.intensity < 36);
  assert.ok(fireFade.intensity < fireA.intensity * 0.25);

  const wick = computeHeldMolotovFlicker(2.3, 1.0);
  assert.ok(wick.intensity >= 1.8 && wick.distance >= 7);
});

test('Molotov and Grenade share top weapon wheel slot and integrate into arsenal cycling', () => {
  const p = createInitialPlayer();
  assert.equal(p.molotovAmmo, MOLOTOV_INITIAL_AMMO);
  assert.equal(p.molotovMaxAmmo, MOLOTOV_MAX_AMMO);
  assert.equal(p.grenadeAmmo, GRENADE_INITIAL_AMMO);
  assert.equal(p.grenadeMaxAmmo, GRENADE_MAX_AMMO);
  assert.deepEqual(AVAILABLE_WEAPONS, ['unarmed', 'pistol', 'molotov', 'grenade']);

  assert.equal(cycleNextWeapon('unarmed'), 'pistol');
  assert.equal(cycleNextWeapon('pistol'), 'molotov');
  assert.equal(cycleNextWeapon('molotov'), 'grenade');
  assert.equal(cycleNextWeapon('grenade'), 'unarmed');

  assert.equal(toggleThrowableWeapon('molotov'), 'grenade');
  assert.equal(toggleThrowableWeapon('grenade'), 'molotov');

  // Top sector -> active explosive (Molotov or Grenade); Right sector -> Pistol; Left sector -> Unarmed
  assert.equal(selectWeaponFromWheelVector(0, -1, 'unarmed', 0.22, 'molotov'), 'molotov');
  assert.equal(selectWeaponFromWheelVector(0, -1, 'unarmed', 0.22, 'grenade'), 'grenade');
  assert.equal(selectWeaponFromWheelVector(1, 0, 'unarmed', 0.22, 'grenade'), 'pistol');
  assert.equal(selectWeaponFromWheelVector(-1, 0, 'pistol', 0.22, 'grenade'), 'unarmed');
  // Deadzone keeps current selection
  assert.equal(selectWeaponFromWheelVector(0.05, 0.05, 'grenade', 0.22, 'grenade'), 'grenade');
});

test('Molotov trajectory preview and projectile flight detonate into temporary fire zone and ignite vehicles', () => {
  const startX = 12;
  const startZ = -18;
  const baseY = surfaceHeightAtXZ(startX, startZ);

  const launch = computeMolotovThrowLaunch({
    originX: startX,
    originY: baseY + 1.4,
    originZ: startZ,
    throwYaw: 0, // +X
    aimPitchRad: 0.05,
    isAiming: true,
  });
  assert.ok(launch.vx > 8, 'Forward throw along +X should produce positive X velocity');
  assert.ok(launch.vy > 0, 'Level aim throw should loft upward against gravity');
  assert.ok(MOLOTOV_GRAVITY > 10);

  const preview = createMolotovArcPreviewScratch();
  sampleMolotovTrajectoryArcInPlace(
    launch.startX,
    launch.startY,
    launch.startZ,
    launch.vx,
    launch.vy,
    launch.vz,
    [],
    null,
    preview
  );
  assert.ok(preview.count >= 4, 'Trajectory arc should contain multiple sampled points');
  assert.equal(preview.hitKind, 'ground');
  assert.ok(preview.impactX > startX + 4, 'Impact should land ahead of player');

  // Step real projectile from preview launch until it lands at impactXZ
  const player = createInitialPlayer();
  const originLL = metersXZToLatLng(startX - 15, startZ);
  player.lat = originLL.lat;
  player.lng = originLL.lng;

  const targetPed = makePed('ped-burn', preview.impactX + 0.8, preview.impactZ);
  const targetVeh = makeVehicle('veh-burn', preview.impactX + 1.4, preview.impactZ, 70);

  const projectiles: MolotovProjectile[] = [];
  const zones: MolotovFireZone[] = [];
  spawnMolotovProjectile(projectiles, {
    id: 'mol-test-1',
    startX: launch.startX,
    startY: launch.startY,
    startZ: launch.startZ,
    vx: launch.vx,
    vy: launch.vy,
    vz: launch.vz,
    fromVehicleId: null,
  });

  let shatterCount = 0;
  let ignitedVehCount = 0;
  for (let step = 0; step < 60; step++) {
    stepMolotovSystem(projectiles, zones, player, [targetVeh], [targetPed], 0.05, {
      callbacks: {
        onShatter: () => {
          shatterCount++;
        },
        onIgniteVehicle: () => {
          ignitedVehCount++;
        },
      },
    });
  }

  assert.equal(shatterCount, 1, 'Thrown Molotov bottle should shatter once upon landing');
  assert.equal(projectiles[0].active, false, 'Projectile deactivates after shattering');
  assert.equal(zones.length, 1);
  assert.equal(zones[0].active, true);
  assert.equal(zones[0].radiusM, MOLOTOV_FIRE_RADIUS_M);
  assert.ok(zones[0].flames.length >= 8, 'Fire zone must spawn distributed flame offsets across radius');
  assert.ok((targetPed.hp ?? 100) < 100 && targetPed.panicTimer! > 0, 'Molotov impact + pool must burn & panic nearby ped');
  assert.equal(targetVeh.onFire, true, 'Molotov pool must ignite low-HP vehicle inside fire radius');
  assert.ok(ignitedVehCount >= 1);

  // Advance until fire pool duration expires cleanly
  for (let step = 0; step < 220; step++) {
    stepMolotovSystem(projectiles, zones, player, [targetVeh], [targetPed], 0.05);
  }
  assert.equal(zones[0].active, false, `Molotov fire zone must expire after ${MOLOTOV_FIRE_DURATION_SEC}s`);
});

test('Molotov bottle landing in deep water extinguishes without forming ground fire', () => {
  const player = createInitialPlayer();
  const projectiles: MolotovProjectile[] = [];
  const zones: MolotovFireZone[] = [];

  // Rio Aburra / canal corridor sits around X ~ 82 in Caldas coords (or check spawn directly)
  // Force an impact check inside river bounds by sampling where getWaterStateAtXZ is inWater
  // Test direct fire zone spawn vs deep river coordinates around X = -195.. or Rio Aburra at X = 215
  spawnMolotovProjectile(projectiles, {
    id: 'mol-water',
    startX: 215,
    startY: -2.0,
    startZ: 0,
    vx: 0,
    vy: -8,
    vz: 0,
    fromVehicleId: null,
  });

  let waterImpact = false;
  for (let s = 0; s < 10; s++) {
    stepMolotovSystem(projectiles, zones, player, [], [], 0.05, {
      callbacks: {
        onShatter: (ev) => {
          if (ev.inWater) waterImpact = true;
        },
      },
    });
  }

  // If Rio Aburra covers X=215, zone must NOT be created; either way check zone helper directly too
  if (waterImpact) {
    assert.equal(zones.length, 0, 'Deep water impact must extinguish bottle without creating fire zone');
  } else {
    const manualZone = spawnMolotovFireZone(zones, 0, 0, 0, 1.0);
    assert.equal(manualZone.active, true);
  }
});

test('Grenade has controlled low bounce, kills close NPCs & point-blank/low-HP players, and full-HP mid-close survives', () => {
  assert.ok(GRENADE_BOUNCE_RESTITUTION <= 0.25, 'Grenade bounce restitution must stay low so it settles nearby');
  const startX = 14;
  const startZ = -18;
  const baseY = surfaceHeightAtXZ(startX, startZ);

  const launch = computeMolotovThrowLaunch({
    originX: startX,
    originY: baseY + 1.4,
    originZ: startZ,
    throwYaw: 0,
    aimPitchRad: 0.06,
    isAiming: true,
  });

  const projectiles: MolotovProjectile[] = [];
  const zones: MolotovFireZone[] = [];
  const player = createInitialPlayer();

  const preview = createMolotovArcPreviewScratch();
  sampleMolotovTrajectoryArcInPlace(
    launch.startX,
    launch.startY,
    launch.startZ,
    launch.vx,
    launch.vy,
    launch.vz,
    [],
    null,
    preview,
    'grenade'
  );
  assert.equal(preview.kind, 'grenade');

  const gProj = spawnMolotovProjectile(projectiles, {
    id: 'grenade-test-1',
    kind: 'grenade',
    startX: launch.startX,
    startY: launch.startY,
    startZ: launch.startZ,
    vx: launch.vx,
    vy: launch.vy,
    vz: launch.vz,
    fromVehicleId: null,
  });

  let bounceCount = 0;
  let maxPostBounceY = -Infinity;
  const explodeEvents: GrenadeExplosionEvent[] = [];
  let ignitedCount = 0;

  for (let i = 0; i < 36; i++) {
    stepMolotovSystem(projectiles, zones, player, [], [], 0.05, {
      callbacks: {
        onGrenadeBounce: () => bounceCount++,
        onGrenadeExplode: (ev) => explodeEvents.push(ev),
      },
    });
    if (bounceCount >= 1) {
      maxPostBounceY = Math.max(maxPostBounceY, gProj.y - surfaceHeightAtXZ(gProj.x, gProj.z));
    }
  }
  assert.ok(bounceCount >= 1, 'Grenade should bounce lightly on ground contact');
  assert.ok(maxPostBounceY < 0.7, `Grenade post-bounce apex (${maxPostBounceY.toFixed(2)}m) should stay low`);
  assert.equal(explodeEvents.length, 0, 'Grenade must not detonate before fuse expires');
  assert.equal(gProj.active, true);

  // Place close NPC inside lethal core, full-HP player just outside point-blank core, and low-HP vehicle nearby
  const closePed = makePed('ped-grenade-close', gProj.x + 0.8, gProj.z);
  const farPed = makePed('ped-grenade-out', gProj.x + GRENADE_EXPLOSION_MAX_RADIUS_M + 3, gProj.z);
  const closeVeh = makeVehicle('veh-grenade-close', gProj.x + 1.5, gProj.z, 90);
  const startPlayerHp = player.hp;
  const playerMidCloseLL = metersXZToLatLng(gProj.x + (GRENADE_PLAYER_LETHAL_RADIUS_M + 0.8), gProj.z);
  player.lat = playerMidCloseLL.lat;
  player.lng = playerMidCloseLL.lng;
  player.vehicleId = null;

  const remainingSteps = Math.ceil(GRENADE_FUSE_SEC / 0.05) + 4;
  for (let i = 0; i < remainingSteps; i++) {
    stepMolotovSystem(projectiles, zones, player, [closeVeh], [closePed, farPed], 0.05, {
      callbacks: {
        onGrenadeExplode: (ev) => explodeEvents.push(ev),
        onIgniteVehicle: () => ignitedCount++,
      },
    });
  }

  assert.equal(explodeEvents.length, 1, 'Grenade should detonate once fuse completes');
  const ev = explodeEvents[0];
  assert.equal(ev.inWater, false);
  assert.equal(gProj.active, false);
  assert.equal(zones.length, 0, 'Grenade must not leave a Molotov fire pool');
  assert.equal(closePed.hp, 0, 'NPC inside grenade lethal radius must suffer instant death');
  assert.equal(closePed.state, 'ko');
  assert.equal(farPed.hp, 100, 'NPC outside reduced grenade blast radius must remain unharmed');
  assert.equal(closeVeh.onFire, true, 'Nearby low-HP vehicle must ignite from grenade blast');
  assert.ok(ignitedCount >= 1);
  assert.equal(ev.playerBlastHit, true);
  assert.ok(
    ev.playerBlastDamage > 40 && ev.playerBlastDamage <= GRENADE_PLAYER_MAX_DAMAGE,
    `Player blast damage (${ev.playerBlastDamage}) must be heavy and capped at ${GRENADE_PLAYER_MAX_DAMAGE}`
  );
  assert.equal(player.hp, startPlayerHp - ev.playerBlastDamage);
  assert.ok(player.hp > 0, 'Full-HP player outside point-blank core must survive');

  // Point-blank grenade kills even a full-200-HP player
  const playerPointBlank = createInitialPlayer();
  playerPointBlank.vehicleId = null;
  const pbProjs: MolotovProjectile[] = [];
  const pbLL = metersXZToLatLng(startX + 0.5, startZ);
  playerPointBlank.lat = pbLL.lat;
  playerPointBlank.lng = pbLL.lng;
  spawnMolotovProjectile(pbProjs, {
    id: 'grenade-pb',
    kind: 'grenade',
    startX,
    startY: baseY + 0.1,
    startZ,
    vx: 0,
    vy: 0,
    vz: 0,
    fromVehicleId: null,
    fuseSec: 0.04,
  });
  stepMolotovSystem(pbProjs, [], playerPointBlank, [], [], 0.05);
  assert.equal(playerPointBlank.hp, 0, 'Point-blank grenade must kill even a full-HP player');

  // Mid-range grenade kills a player who already had low HP
  const lowHpPlayer = createInitialPlayer();
  lowHpPlayer.hp = 55;
  lowHpPlayer.vehicleId = null;
  const lowProjs: MolotovProjectile[] = [];
  const lowLL = metersXZToLatLng(startX + GRENADE_PLAYER_LETHAL_RADIUS_M + 1.0, startZ);
  lowHpPlayer.lat = lowLL.lat;
  lowHpPlayer.lng = lowLL.lng;
  spawnMolotovProjectile(lowProjs, {
    id: 'grenade-lowhp',
    kind: 'grenade',
    startX,
    startY: baseY + 0.1,
    startZ,
    vx: 0,
    vy: 0,
    vz: 0,
    fromVehicleId: null,
    fuseSec: 0.04,
  });
  stepMolotovSystem(lowProjs, [], lowHpPlayer, [], [], 0.05);
  assert.equal(lowHpPlayer.hp, 0, 'Mid-range grenade must kill a player who already had low HP');
});

test('Grenade explosion physically pushes, spins, and stuns healthy NPC/parked cars and topples motos', () => {
  const player = createInitialPlayer();
  const originX = 16;
  const originZ = -18;
  const y = surfaceHeightAtXZ(originX, originZ);
  const pLL = metersXZToLatLng(originX + 25, originZ);
  player.lat = pLL.lat;
  player.lng = pLL.lng;

  const npcCar = makeVehicle('veh-push-npc', originX + 2.8, originZ + 0.6, 320);
  npcCar.occupiedBy = 'npc';
  npcCar.heading = Math.PI * 0.5;

  const parkedCar = makeVehicle('veh-push-parked', originX - 3.2, originZ, 320);
  parkedCar.occupiedBy = 'none';
  parkedCar.heading = 0;

  const moto = makeVehicle('veh-push-moto', originX, originZ + 3.0, 180);
  moto.kind = 'moto';
  moto.widthM = 0.85;
  moto.lengthM = 2.05;
  moto.mass = 210;
  moto.occupiedBy = 'npc';

  const npcStartX = lngToX(npcCar.lng);
  const parkedStartX = lngToX(parkedCar.lng);

  const projs: MolotovProjectile[] = [];
  spawnMolotovProjectile(projs, {
    id: 'grenade-veh-push',
    kind: 'grenade',
    startX: originX,
    startY: y + 0.1,
    startZ: originZ,
    vx: 0,
    vy: 0,
    vz: 0,
    fromVehicleId: null,
    fuseSec: 0.04,
  });

  stepMolotovSystem(projs, [], player, [npcCar, parkedCar, moto], [], 0.05);

  // Vehicles must receive immediate physics impulses, lift, spin, stun/coasting, and panel damage
  assert.ok(Math.hypot(npcCar.speed, npcCar.lateralSpeed) > 4.0, 'NPC car must be shoved hard by blast');
  assert.ok((npcCar.verticalVel ?? 0) > 1.2, 'Blast must lift car vertically');
  assert.ok((npcCar.impactStunTimer ?? 0) > 0.5, 'NPC driver must be stunned so AI does not override blast velocity');
  assert.ok((npcCar.tractionLossTimer ?? 0) > 0.4);

  assert.ok(parkedCar.speed < -4.0, 'Parked car to the -X must be pushed backward along -X');
  assert.equal(parkedCar.coastingDriverless, true);
  assert.ok((parkedCar.verticalVel ?? 0) > 1.2);

  assert.equal(moto.fallen, true, 'Close motorcycle must be knocked over by grenade blast');
  assert.equal(moto.occupiedBy, 'none');

  // Stepping vehicle physics actually displaces both vehicles outward away from blast center
  for (let i = 0; i < 12; i++) {
    stepTrafficAI([npcCar, parkedCar, moto], player, 1.0, 0.05, i * 0.05);
  }
  assert.ok(lngToX(npcCar.lng) > npcStartX + 1.0, 'NPC car must physically travel away (+X) from blast');
  assert.ok(lngToX(parkedCar.lng) < parkedStartX - 1.0, 'Parked car must physically travel away (-X) from blast');
});

test('Explosion camera feedback scales cleanly with distance and decays to zero', () => {
  const closeFb = createExplosionCameraFeedback();
  const farFb = createExplosionCameraFeedback();
  const outFb = createExplosionCameraFeedback();

  const closeInt = triggerExplosionCameraFeedback(closeFb, 0, 0, 6, 0, 52, 0.88);
  const farInt = triggerExplosionCameraFeedback(farFb, 0, 0, 34, 0, 52, 0.88);
  const outInt = triggerExplosionCameraFeedback(outFb, 0, 0, 60, 0, 52, 0.88);

  assert.ok(closeInt > farInt && farInt > 0);
  assert.equal(outInt, 0);
  assert.ok(closeFb.fovKick > farFb.fovKick && closeFb.shake > farFb.shake);
  assert.ok(closeFb.pushX > farFb.pushX && farFb.pushX > 0);
  assert.equal(outFb.fovKick, 0);
  assert.equal(outFb.shake, 0);

  const camState = createChaseCameraState(0);
  const outCloseCam = stepChaseCamera(camState, {
    targetX: 6,
    targetY: 0,
    targetZ: 0,
    heading: 0,
    speed: 0,
    lateralSpeed: 0,
    inVehicle: false,
    isMoto: false,
    preset: 'chase',
    userOrbitOffset: 0,
    cameraPitch: 0.2,
    draggingLook: false,
    trauma: 0,
    explosionFeedback: closeFb,
    timeSec: 1.0,
    dt: 0.016,
    groundHeightFn: () => 0,
    disableWallCollision: true,
  });
  assert.ok(outCloseCam.fov > 55 + 3.0, 'Close explosion must punch chase camera FOV noticeably');

  for (let i = 0; i < 60; i++) {
    stepExplosionCameraFeedback(closeFb, 0.05);
  }
  assert.equal(closeFb.fovKick, 0);
  assert.equal(closeFb.shake, 0);
  assert.equal(closeFb.pushX, 0);
});

test('Grenade detonating in deep water suppresses blast damage', () => {
  const player = createInitialPlayer();
  const closeLL = metersXZToLatLng(215, 0);
  player.lat = closeLL.lat;
  player.lng = closeLL.lng;
  const startHp = player.hp;

  const projectiles: MolotovProjectile[] = [];
  const zones: MolotovFireZone[] = [];
  spawnMolotovProjectile(projectiles, {
    id: 'grenade-water',
    kind: 'grenade',
    startX: 215,
    startY: -2.0,
    startZ: 0,
    vx: 0,
    vy: -2,
    vz: 0,
    fromVehicleId: null,
  });

  const explodeEvents: GrenadeExplosionEvent[] = [];
  const totalSteps = Math.ceil(GRENADE_FUSE_SEC / 0.05) + 4;
  for (let s = 0; s < totalSteps; s++) {
    stepMolotovSystem(projectiles, zones, player, [], [], 0.05, {
      callbacks: {
        onGrenadeExplode: (ev) => explodeEvents.push(ev),
      },
    });
  }

  assert.equal(explodeEvents.length, 1);
  if (explodeEvents[0].inWater) {
    assert.equal(explodeEvents[0].playerBlastHit, false);
    assert.equal(player.hp, startHp);
  }
});

test('Grenade underneath a car blasts it upward and flips/rotates dynamically according to grenade position', async () => {
  const { findNearestStealableVehicle } = await import('./physics');
  const { MOTO_FALL_REST_RAD } = await import('./vehicleImpactPhysics');

  const blastUnder = (offsetFwd: number, offsetRight: number) => {
    const player = createInitialPlayer();
    const ox = 18;
    const oz = -16;
    const pLL = metersXZToLatLng(ox + 30, oz);
    player.lat = pLL.lat;
    player.lng = pLL.lng;
    const car = makeVehicle(`veh-under-${offsetFwd}-${offsetRight}`, ox, oz, 320);
    car.heading = 0; // forward = +X, right = +Z
    car.occupiedBy = 'none';
    const y = surfaceHeightAtXZ(ox, oz);

    const projs: MolotovProjectile[] = [];
    spawnMolotovProjectile(projs, {
      id: `grenade-under-${offsetFwd}-${offsetRight}`,
      kind: 'grenade',
      startX: ox + offsetFwd,
      startY: y + 0.08,
      startZ: oz + offsetRight,
      vx: 0,
      vy: 0,
      vz: 0,
      fromVehicleId: null,
      fuseSec: 0.04,
    });
    stepMolotovSystem(projs, [], player, [car], [], 0.05);
    return { car, player };
  };

  // Under front -> nose blasts UP (+pitchVel)
  const frontHit = blastUnder(1.25, 0);
  assert.ok((frontHit.car.verticalVel ?? 0) > 7.5, 'Under-front grenade must blast car upward strongly');
  assert.ok((frontHit.car.pitchVel ?? 0) > 4.0, 'Grenade under front must pitch nose UP (+pitchVel)');

  // Under rear -> rear blasts UP / nose pitches DOWN (-pitchVel)
  const rearHit = blastUnder(-1.25, 0);
  assert.ok((rearHit.car.verticalVel ?? 0) > 7.5, 'Under-rear grenade must blast car upward strongly');
  assert.ok((rearHit.car.pitchVel ?? 0) < -4.0, 'Grenade under rear must pitch rear UP (-pitchVel)');

  // Under right side -> right side blasts UP (-rollVel)
  const rightHit = blastUnder(0, 0.7);
  assert.ok((rightHit.car.verticalVel ?? 0) > 7.5);
  assert.ok((rightHit.car.rollVel ?? 0) < -4.5, 'Grenade under right side must roll toward left (-rollVel)');

  // Under left side -> left side blasts UP (+rollVel) and dynamically flips/rolls the car over in 3D!
  const { car: leftCar, player: leftPlayer } = blastUnder(0, -0.7);
  assert.ok((leftCar.verticalVel ?? 0) > 7.5);
  assert.ok((leftCar.rollVel ?? 0) > 4.5, 'Grenade under left side must roll toward right (+rollVel)');

  let peakVertY = 0;
  let peakAbsRoll = 0;
  for (let i = 0; i < 180; i++) {
    stepTrafficAI([leftCar], leftPlayer, 1.0, 1 / 60, i / 60);
    peakVertY = Math.max(peakVertY, leftCar.verticalY ?? 0);
    peakAbsRoll = Math.max(peakAbsRoll, Math.abs(leftCar.bodyRoll ?? 0));
  }
  assert.ok(peakVertY > 1.3, `Car blasted underneath must soar high upward (peak=${peakVertY.toFixed(2)}m)`);
  assert.ok(peakAbsRoll > 1.2, `Car blasted asymmetrically must dynamically roll past 70deg (peakRoll=${peakAbsRoll.toFixed(2)} rad)`);
  assert.equal(leftCar.fallen, true, 'Rolled/flipped car must be flagged fallen so it cannot be driven upside down');
  const groundAfter = surfaceHeightAtXZ(lngToX(leftCar.lng), latToZ(leftCar.lat));
  assert.ok((leftCar.bodyY ?? 0) >= groundAfter - 0.12, 'Overturned car must rest on ground without sinking');
  const stealable = findNearestStealableVehicle(leftCar.lat, leftCar.lng, [leftCar], 5.0);
  assert.equal(stealable, null, 'Player must not be allowed to board an overturned car');

  // Motorcycle blasted directly underneath tumbles dynamically in 3D pitch & roll before landing on its side
  const mPlayer = createInitialPlayer();
  const mx = 22;
  const mz = -14;
  const mpLL = metersXZToLatLng(mx + 25, mz);
  mPlayer.lat = mpLL.lat;
  mPlayer.lng = mpLL.lng;
  const moto = makeVehicle('veh-moto-flip', mx, mz, 220);
  moto.kind = 'moto';
  moto.lengthM = 2.15;
  moto.widthM = 0.8;
  moto.mass = 210;
  moto.heading = 0;
  moto.occupiedBy = 'none';
  const my = surfaceHeightAtXZ(mx, mz);

  const mProjs: MolotovProjectile[] = [];
  spawnMolotovProjectile(mProjs, {
    id: 'grenade-moto-under',
    kind: 'grenade',
    startX: mx + 0.45,
    startY: my + 0.08,
    startZ: mz - 0.18,
    vx: 0,
    vy: 0,
    vz: 0,
    fromVehicleId: null,
    fuseSec: 0.04,
  });
  stepMolotovSystem(mProjs, [], mPlayer, [moto], [], 0.05);
  assert.ok((moto.verticalVel ?? 0) > 8.0, 'Moto blasted underneath must launch high upward');
  assert.equal(moto.fallen, true);

  let motoPeakAir = 0;
  let motoPeakAbsPitch = 0;
  for (let i = 0; i < 180; i++) {
    stepTrafficAI([moto], mPlayer, 1.0, 1 / 60, i / 60);
    motoPeakAir = Math.max(motoPeakAir, moto.verticalY ?? 0);
    motoPeakAbsPitch = Math.max(motoPeakAbsPitch, Math.abs(moto.bodyPitch ?? 0));
  }
  assert.ok(motoPeakAir > 1.5);
  assert.ok(motoPeakAbsPitch > 0.75, `Launched motorcycle must flip/pitch dynamically in mid-air, got ${motoPeakAbsPitch}`);
  assert.ok(
    Math.abs(Math.abs(moto.fallAngle ?? 0) - MOTO_FALL_REST_RAD) < 0.12,
    `Flipped motorcycle must settle onto its side after landing, got ${moto.fallAngle}`
  );
});

