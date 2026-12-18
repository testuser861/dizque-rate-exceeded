import assert from 'node:assert/strict';
import test from 'node:test';
import { latToZ, lngToX, metersXZToLatLng } from './geo';
import { syncWorldPopulationBubble } from './populationStreaming';
import {
  computeExplosionBlastForDistance,
  detonateVehicleExplosion,
  EXPLOSION_LETHAL_RADIUS_M,
  EXPLOSION_MAX_RADIUS_M,
  igniteVehicle,
  PLAYER_EXPLOSION_LETHAL_RADIUS_M,
  PLAYER_EXPLOSION_MAX_DAMAGE,
  stepBurningVehicles,
  VEHICLE_FIRE_DURATION_SEC,
} from './vehicleFireExplosion';
import {
  createInitialPedestrians,
  createInitialPlayer,
  createInitialVehicles,
  PLAYER_MAX_HP,
  VEHICLE_SPECS,
} from './worldInit';

test('Vehicle durability specs are substantially higher than baseline', () => {
  assert.ok(VEHICLE_SPECS.sedan.hp >= 260);
  assert.ok(VEHICLE_SPECS.taxi.hp >= 260);
  assert.ok(VEHICLE_SPECS.police.hp >= 350);
  assert.ok(VEHICLE_SPECS.suv.hp >= 380);
  assert.ok(VEHICLE_SPECS.chiva.hp >= 550);
  assert.ok(VEHICLE_SPECS.moto.hp >= 150);
});

test('computeExplosionBlastForDistance kills NPCs and point-blank players, wounds full-HP mid-range, and kills low-HP players', () => {
  assert.ok(EXPLOSION_MAX_RADIUS_M <= 10.5, 'Explosion outer radius should be tightened for fairer blasts');
  assert.ok(EXPLOSION_LETHAL_RADIUS_M <= 2.2);

  // NPC inside lethal core gets full maxHp instant death
  const npcLethal = computeExplosionBlastForDistance(1.2, 100, { isPlayer: false });
  assert.equal(npcLethal.hit, true);
  assert.equal(npcLethal.damage, 100);
  assert.ok(npcLethal.knockSpeed >= 8.5);

  // Player inside tight point-blank lethal core suffers instant death even at full 200 HP
  const playerPointBlank = computeExplosionBlastForDistance(PLAYER_EXPLOSION_LETHAL_RADIUS_M - 0.3, PLAYER_MAX_HP, {
    isPlayer: true,
  });
  assert.equal(playerPointBlank.hit, true);
  assert.equal(playerPointBlank.damage, PLAYER_MAX_HP);

  // Outside point-blank core, full-200-HP player survives with heavy damage (<= PLAYER_EXPLOSION_MAX_DAMAGE)
  const playerCloseOutside = computeExplosionBlastForDistance(PLAYER_EXPLOSION_LETHAL_RADIUS_M + 0.6, PLAYER_MAX_HP, {
    isPlayer: true,
  });
  assert.equal(playerCloseOutside.hit, true);
  assert.ok(playerCloseOutside.damage <= PLAYER_EXPLOSION_MAX_DAMAGE);
  assert.ok(playerCloseOutside.damage > 75 && playerCloseOutside.damage < PLAYER_MAX_HP);

  const mid = computeExplosionBlastForDistance(EXPLOSION_MAX_RADIUS_M * 0.55, 100, { isPlayer: false });
  assert.equal(mid.hit, true);
  assert.ok(mid.damage > 1 && mid.damage < 100);
  assert.ok(mid.knockSpeed > 2 && mid.knockSpeed < npcLethal.knockSpeed);

  const edge = computeExplosionBlastForDistance(EXPLOSION_MAX_RADIUS_M, 100, { isPlayer: false });
  assert.equal(edge.hit, true);
  assert.equal(edge.damage, 1);
  assert.ok(edge.knockSpeed > 0.5 && edge.knockSpeed < 2.2);

  const out = computeExplosionBlastForDistance(EXPLOSION_MAX_RADIUS_M + 0.5, 100);
  assert.equal(out.hit, false);
  assert.equal(out.damage, 0);
  assert.equal(out.knockSpeed, 0);
});

test('Vehicle at 0 HP catches fire for 5 seconds and kills occupant inside upon detonation', () => {
  const player = createInitialPlayer();
  const vehicles = createInitialVehicles();
  const peds = createInitialPedestrians();
  const car = vehicles.find((v) => v.kind === 'sedan')!;
  car.occupiedBy = 'player';
  player.vehicleId = car.id;
  player.lat = car.lat;
  player.lng = car.lng;
  car.hp = 0;

  let ignited = 0;
  let exploded = 0;
  // First step ignites the car and starts 5s countdown
  stepBurningVehicles(vehicles, player, peds, 0.05, {
    onIgnite: (v) => {
      if (v.id === car.id) ignited++;
    },
  });
  assert.equal(ignited, 1);
  assert.equal(car.onFire, true);
  assert.equal(car.exploded ?? false, false);
  assert.equal(car.fireTimer, VEHICLE_FIRE_DURATION_SEC);

  // Burn for 4.9 seconds -> still burning, player still alive
  for (let i = 0; i < 49; i++) {
    stepBurningVehicles(vehicles, player, peds, 0.1, {
      onExplosion: () => exploded++,
    });
  }
  assert.equal(car.onFire, true);
  assert.equal(exploded, 0);
  assert.ok(player.hp > 0);
  assert.equal(player.vehicleId, car.id);

  // Crossing 5.0 seconds triggers explosion and kills occupant inside
  stepBurningVehicles(vehicles, player, peds, 0.25, {
    onExplosion: () => exploded++,
  });
  assert.equal(exploded, 1);
  assert.equal(car.onFire, false);
  assert.equal(car.exploded, true);
  assert.equal(player.hp, 0);
  assert.equal(player.vehicleId, null);
  assert.ok(player.ragdoll && player.ragdoll.phase !== 'none');
});

test('Explosion near player outside vehicle kills point-blank/low-HP players while full-HP mid-close survives', () => {
  const vehicles = createInitialVehicles();
  const car = vehicles.find((v) => v.kind === 'taxi')!;
  car.hp = 0;
  igniteVehicle(car);

  const cx = lngToX(car.lng);
  const cz = latToZ(car.lat);

  // Case A: close outside point-blank core -> full 200 HP player survives with heavy damage, close NPC dies
  const closePlayer = createInitialPlayer();
  closePlayer.vehicleId = null;
  const startCloseHp = closePlayer.hp;
  const closeLL = metersXZToLatLng(cx + (PLAYER_EXPLOSION_LETHAL_RADIUS_M + 0.8), cz);
  closePlayer.lat = closeLL.lat;
  closePlayer.lng = closeLL.lng;
  const peds = createInitialPedestrians();
  const closePed = peds[0];
  const pedCloseLL = metersXZToLatLng(cx + (EXPLOSION_LETHAL_RADIUS_M - 0.5), cz + 0.2);
  closePed.lat = pedCloseLL.lat;
  closePed.lng = pedCloseLL.lng;
  closePed.state = 'walk';
  closePed.hp = 100;

  const evClose = detonateVehicleExplosion(car, vehicles, closePlayer, peds);
  assert.ok(evClose);
  assert.equal(evClose!.playerBlastHit, true);
  assert.ok(evClose!.playerBlastDamage > 60 && evClose!.playerBlastDamage <= PLAYER_EXPLOSION_MAX_DAMAGE);
  assert.equal(closePlayer.hp, startCloseHp - evClose!.playerBlastDamage);
  assert.ok(closePlayer.hp > 0, 'Full-HP player outside point-blank core must survive');
  assert.equal(closePed.hp, 0, 'Close NPC inside lethal radius must still suffer instant death');
  assert.equal(closePed.state, 'ko');
  assert.ok(closePlayer.ragdoll && closePlayer.ragdoll.phase !== 'none');
  const closePushX = closePlayer.ragdoll!.pos[0] - closePlayer.ragdoll!.prev[0];
  assert.ok(closePushX > 0.05, 'Ragdoll should be pushed outward (+X) away from blast');

  // Case B: point-blank inside lethal core kills even full-HP player
  const carPB = vehicles.find((v) => v.kind === 'police')!;
  carPB.hp = 0;
  igniteVehicle(carPB);
  const pbPlayer = createInitialPlayer();
  pbPlayer.vehicleId = null;
  const pbLL = metersXZToLatLng(lngToX(carPB.lng) + (PLAYER_EXPLOSION_LETHAL_RADIUS_M - 0.4), latToZ(carPB.lat));
  pbPlayer.lat = pbLL.lat;
  pbPlayer.lng = pbLL.lng;
  const evPB = detonateVehicleExplosion(carPB, vehicles, pbPlayer, peds);
  assert.ok(evPB);
  assert.equal(pbPlayer.hp, 0, 'Point-blank player inside lethal core must die');

  // Case C: at outer edge -> loses exactly 1 HP and gets minimal ragdoll nudge
  const car2 = vehicles.find((v) => v.kind === 'suv')!;
  car2.hp = 0;
  igniteVehicle(car2);
  const c2x = lngToX(car2.lng);
  const c2z = latToZ(car2.lat);

  const farPlayer = createInitialPlayer();
  farPlayer.vehicleId = null;
  const startHp = farPlayer.hp;
  const farLL = metersXZToLatLng(c2x + EXPLOSION_MAX_RADIUS_M - 0.05, c2z);
  farPlayer.lat = farLL.lat;
  farPlayer.lng = farLL.lng;

  const evFar = detonateVehicleExplosion(car2, vehicles, farPlayer, peds);
  assert.ok(evFar);
  assert.equal(evFar!.playerBlastHit, true);
  assert.equal(evFar!.playerBlastDamage, 1);
  assert.equal(farPlayer.hp, startHp - 1);
  assert.ok(farPlayer.ragdoll && farPlayer.ragdoll.phase !== 'none');
  const farPushX = farPlayer.ragdoll!.pos[0] - farPlayer.ragdoll!.prev[0];
  assert.ok(farPushX > 0);
  assert.ok(farPushX < closePushX, 'Outer-edge push must be smaller than close-range blast');
});

test('Burning vehicles never disappear during population bubble streaming or density pruning', () => {
  const player = createInitialPlayer();
  const vehicles = createInitialVehicles();
  const peds = createInitialPedestrians();
  const px = lngToX(player.lng);
  const pz = latToZ(player.lat);

  // Pick a regular taxi and a police car, place them 75m away (> 65m wreck cleanup radius), and set both on fire
  const taxi = vehicles.find((v) => v.kind === 'taxi')!;
  const police = vehicles.find((v) => v.kind === 'police')!;
  const farBurningLL = metersXZToLatLng(px + 78, pz);
  taxi.lat = farBurningLL.lat;
  taxi.lng = farBurningLL.lng;
  taxi.hp = 0;
  igniteVehicle(taxi);

  const polBurningLL = metersXZToLatLng(px - 75, pz);
  police.lat = polBurningLL.lat;
  police.lng = polBurningLL.lng;
  police.hp = 0;
  igniteVehicle(police);
  player.wantedLevel = 2;

  const startTaxiLat = taxi.lat;
  const startPoliceLat = police.lat;

  // Aggressive pruning config (targetNpcVehicles = 2) must STILL preserve both burning vehicles
  syncWorldPopulationBubble(
    player,
    vehicles,
    peds,
    {
      targetNpcVehicles: 2,
      targetPeds: 4,
      vehicleDespawnDistM: 120,
      vehicleSpawnMinM: 40,
      vehicleSpawnMaxM: 80,
      pedDespawnDistM: 80,
      pedSpawnMinM: 20,
      pedSpawnMaxM: 50,
    },
    { vehicle: 100, ped: 100 }
  );

  const taxiAfter = vehicles.find((v) => v.id === taxi.id);
  const policeAfter = vehicles.find((v) => v.id === police.id);
  assert.ok(taxiAfter, 'Burning taxi must remain in world vehicle list');
  assert.equal(taxiAfter!.onFire, true);
  assert.equal(taxiAfter!.lat, startTaxiLat, 'Burning taxi must not be teleported away');
  assert.ok(policeAfter, 'Burning police car must remain in world vehicle list');
  assert.equal(policeAfter!.onFire, true);
  assert.equal(policeAfter!.lat, startPoliceLat, 'Burning police car must not be teleported away');
});

test('Vehicle explosion blasts neighboring cars & motorcycles like grenades (stun, spin, panel damage, and dynamic rollover)', async () => {
  const { stepTrafficAI } = await import('./physics');

  const player = createInitialPlayer();
  const originX = 14;
  const originZ = -18;
  const farLL = metersXZToLatLng(originX + 35, originZ);
  player.lat = farLL.lat;
  player.lng = farLL.lng;
  player.vehicleId = null;

  const bombCar: import('./types').Vehicle = {
    ...createInitialVehicles().find((v) => v.kind === 'sedan')!,
    id: 'veh-bomb-src',
    lat: metersXZToLatLng(originX, originZ).lat,
    lng: metersXZToLatLng(originX, originZ).lng,
    heading: 0,
    speed: 0,
    lateralSpeed: 0,
    hp: 0,
    maxHp: 320,
    occupiedBy: 'none',
  };
  igniteVehicle(bombCar);

  const neighborCar: import('./types').Vehicle = {
    ...bombCar,
    id: 'veh-neighbor-car',
    lat: metersXZToLatLng(originX, originZ + 2.6).lat,
    lng: metersXZToLatLng(originX, originZ + 2.6).lng,
    heading: 0,
    hp: 340,
    maxHp: 340,
    onFire: false,
    fireTimer: 0,
    exploded: false,
    occupiedBy: 'npc',
  };

  const neighborMoto: import('./types').Vehicle = {
    ...createInitialVehicles().find((v) => v.kind === 'moto')!,
    id: 'veh-neighbor-moto',
    lat: metersXZToLatLng(originX - 2.9, originZ).lat,
    lng: metersXZToLatLng(originX - 2.9, originZ).lng,
    heading: Math.PI * 0.5,
    speed: 0,
    lateralSpeed: 0,
    hp: 200,
    maxHp: 200,
    occupiedBy: 'npc',
  };

  const peds: import('./types').Pedestrian[] = [];
  const startNeighborZ = latToZ(neighborCar.lat);

  const ev = detonateVehicleExplosion(bombCar, [bombCar, neighborCar, neighborMoto], player, peds);
  assert.ok(ev);

  // Exploding car itself pops upward and spins dynamically
  assert.ok((bombCar.verticalVel ?? 0) > 4.0, 'Exploding vehicle itself must launch upward');
  assert.ok(
    Math.abs(bombCar.rollVel ?? 0) > 2.5 || Math.abs(bombCar.pitchVel ?? 0) > 2.5,
    'Exploding vehicle itself must roll/pitch dynamically'
  );

  // Neighboring car receives grenade-grade blast physics: push, vertical lift, roll/pitch torque, stun, panel denting, glass shatter
  assert.ok(Math.hypot(neighborCar.speed, neighborCar.lateralSpeed) > 4.0, 'Neighbor car must be shoved hard away');
  assert.ok((neighborCar.verticalVel ?? 0) > 2.5, 'Neighbor car must be lifted vertically by explosion');
  assert.ok(Math.abs(neighborCar.rollVel ?? 0) > 3.0, 'Sideways blast must torque neighbor car rollVel strongly');
  assert.ok((neighborCar.impactStunTimer ?? 0) > 0.6, 'NPC inside blasted neighbor car must be stunned');
  assert.ok((neighborCar.tractionLossTimer ?? 0) > 0.5);
  assert.ok(neighborCar.leftSideDamage! > 0.1 || neighborCar.sideDamage > 0.1, 'Blasted car side panel must show denting');
  assert.equal(neighborCar.brokenWindows?.left, true, 'Side facing explosion must shatter windows');

  // Neighboring motorcycle is knocked over and rider ejected
  assert.equal(neighborMoto.fallen, true, 'Neighbor moto must be knocked over by vehicle explosion');
  assert.equal(neighborMoto.occupiedBy, 'none');

  // Stepping physics moves neighbor car physically away & tilts/rolls it dynamically
  let maxNeighborRoll = 0;
  for (let i = 0; i < 60; i++) {
    stepTrafficAI([bombCar, neighborCar, neighborMoto], player, 1.0, 1 / 60, i / 60);
    maxNeighborRoll = Math.max(maxNeighborRoll, Math.abs(neighborCar.bodyRoll ?? 0));
  }
  assert.ok(latToZ(neighborCar.lat) > startNeighborZ + 1.5, 'Neighbor car must travel outward (+Z) from exploding car');
  assert.ok(maxNeighborRoll > 0.45, `Neighbor car must visibly roll/tilt from vehicle blast, got ${maxNeighborRoll}`);
});

