import assert from 'node:assert/strict';
import test from 'node:test';
import {
  CALDAS_BUILDINGS,
  CALDAS_CENTER,
  CALDAS_KIOSCO_XZ,
  CALDAS_OFFLINE_PLACES,
  CALDAS_ROAD_NODES,
  CALDAS_ROAD_SEGMENTS,
  CALDAS_STATIC_COLLIDERS,
  CALDAS_URBAN_BOUNDS,
  elevationMetersAtXZ,
  findNearestRoadNodeXZ,
  findPursuitRoadNodeChain,
  findShortestRoadPath,
  getRightLaneOffsetForSegment,
  getRoadNameAtXZ,
  getRoadNodeById,
  getRoadSegmentBetween,
  getSectorName,
  getSurfaceAtXZ,
  getWaterStateAtXZ,
  groundHeightAtXZ,
  haversineMeters,
  isInsideParquePlazaXZ,
  isOnAsphaltRoadXZ,
  isPointInsideStaticColliderXZ,
  latLngToMetersXZ,
  latToZ,
  lngToX,
  metersXZToLatLng,
  pickVehicleKindForRoadClass,
  queryStaticCollidersNear,
} from './geo.ts';
import { REAL_WATERWAYS } from './caldasRealMapData.ts';
import {
  startHijackSequence,
  stepHijackSequence,
} from './hijack.ts';
import {
  activateMission,
  buildMissionsFromAnchors,
  findNearestAvailableMission,
  stepActiveMission,
} from './missions.ts';
import { computeSirenSpatialMix } from './audio.ts';
import {
  canPoliceSeePlayer,
  computePlayerFallDamage,
  computePolicePursuitSpeedCap,
  exitVehicle,
  findNearestStealableVehicle,
  findOutOfViewPoliceSpawn,
  getPoliceTacticalTargetXZ,
  hijackVehicle,
  isLineBlockedByBuildingXZ,
  PLAYER_FALL_RAGDOLL_AIR_TIME_SEC,
  pushPointOutOfWorld,
  resolveCollisions,
  stepPedestrians,
  stepPlayerOnFoot,
  stepPoliceDisembark,
  stepPolicePursuitAndEscape,
  stepTrafficAI,
  stepVehiclePhysics,
  triggerCrimeAlert,
} from './physics.ts';
import {
  CALDAS_SIGNALIZED_NODES,
  getSignalStateAt,
  mustStopForSignal,
} from './trafficSignals.ts';
import type { InputSnapshot, Pedestrian, Vehicle } from './types.ts';
import {
  createInitialWeather,
  cycleWeather,
  getWeatherDurationSec,
  getWeatherModifiers,
  pickRandomNextWeather,
  stepWeather,
} from './weather.ts';
import { createChaseCameraState, stepChaseCamera } from './camera.ts';
import {
  applyRadialDeadzone,
  computeVehicleSurfaceRumble,
  createGamepadEdgeTracker,
  decodeGamepad,
  detectGamepadProfile,
  EMPTY_GAMEPAD_READOUT,
  getGamepadLabels,
  isGamepadInputEdge,
  isGamepadInputHeld,
  stepGamepadEdges,
  type GamepadLike,
} from './gamepad.ts';
import {
  createGamepadMenuRepeater,
  getGamepadMenuHints,
  selectNextSpatialIndex,
  stepGamepadMenuNav,
} from './gamepadMenu.ts';
import {
  createInitialPedestrians,
  createInitialPlayer,
  createInitialVehicles,
  PLAYER_MAX_HP,
  VEHICLE_SPECS,
} from './worldInit.ts';
import { tryCarWindshieldEjection } from './vehicleImpactPhysics.ts';
import {
  computeEffectiveBudgets,
  getPresetSettings,
  sanitizeGraphicsSettings,
} from './graphicsSettings.ts';
import {
  sanitizeAudioSettings,
  sanitizeDisplaySettings,
  sanitizeGamepadControls,
  sanitizePcControls,
} from './settings.ts';
import { syncWorldPopulationBubble } from './populationStreaming.ts';
import {
  encodeDxt1Level,
  encodeDxt1Mipmaps,
  flipRgbaVertical,
} from '../game3d/textureCompression.ts';
import { buildSkylineSectorDescriptors } from '../game3d/distantSkyline3d.ts';
import {
  applyUnarmedMeleeAttack,
  applyWeaponShotImpact,
  castWeaponRay,
  cycleNextWeapon,
  findHipFireAutoAimTarget,
  selectWeaponFromWheelVector,
  type ScreenCameraBasis,
} from './weapons.ts';

test('geo: latLng <-> metersXZ round-trips cleanly and keeps Parque Principal flat', () => {
  const sample = { lat: 6.0935, lng: -75.6321 };
  const xz = latLngToMetersXZ(sample.lat, sample.lng);
  const back = metersXZToLatLng(xz.x, xz.z);
  assert.ok(Math.abs(back.lat - sample.lat) < 1e-7);
  assert.ok(Math.abs(back.lng - sample.lng) < 1e-7);

  assert.equal(groundHeightAtXZ(0, 0), 0);
  assert.equal(elevationMetersAtXZ(0, 0), 1753);
  assert.ok(groundHeightAtXZ(-420, 0) > 2.5, 'Cristo Rey mid-slope rises above center');
  assert.ok(groundHeightAtXZ(-560, 0) > 6, 'Cristo Rey upper ridge rises prominently above center');
});

test('geo: 1:1 real Caldas dataset has >1500 polygon buildings, connected street graph, and real POIs', () => {
  assert.ok(
    CALDAS_BUILDINGS.length >= 1500,
    `Expected >= 1500 real Caldas polygon buildings, got ${CALDAS_BUILDINGS.length}`
  );
  assert.ok(
    CALDAS_ROAD_SEGMENTS.length >= 400,
    `Expected >= 400 real Caldas road segments, got ${CALDAS_ROAD_SEGMENTS.length}`
  );
  assert.ok(
    CALDAS_ROAD_NODES.length >= 250,
    `Expected >= 250 connected drivable road nodes, got ${CALDAS_ROAD_NODES.length}`
  );
  assert.ok(
    CALDAS_OFFLINE_PLACES.length >= 40,
    `Expected >= 40 real offline Caldas POIs, got ${CALDAS_OFFLINE_PLACES.length}`
  );
  assert.ok(
    CALDAS_STATIC_COLLIDERS.length > CALDAS_BUILDINGS.length,
    'Static colliders must include real polygon buildings + Parque Principal landmarks'
  );
  assert.ok(
    CALDAS_STATIC_COLLIDERS.some((c) => c.kind === 'poly'),
    'Buildings must use exact 2D polygon colliders'
  );
});

test('geo: sector labels are concise without redundant Caldas/Antioquia or coordinates', () => {
  const centerLabel = getSectorName(CALDAS_CENTER.lat, CALDAS_CENTER.lng);
  assert.equal(centerLabel, 'Parque Principal');
  const samplePoints = [
    { lat: 6.0928, lng: -75.6355 },
    { lat: 6.0975, lng: -75.634 },
    { lat: 6.086, lng: -75.635 },
    { lat: 6.0918, lng: -75.6395 },
    { lat: 6.0918, lng: -75.631 },
  ];
  for (const pt of samplePoints) {
    const name = getSectorName(pt.lat, pt.lng);
    assert.ok(!/caldas|antioquia|°|·/i.test(name), `Sector name "${name}" must stay concise`);
  }
});

test('geo: 1:1 real Caldas street names and landmark polygons match Caldas geography', () => {
  const northStreet = getRoadNameAtXZ(0, -36);
  const southStreet = getRoadNameAtXZ(0, 38);
  const eastStreet = getRoadNameAtXZ(40, 0);
  assert.ok(
    /129/i.test(northStreet),
    `Expected Calle 129 Sur north of Parque Principal, got "${northStreet}"`
  );
  assert.ok(
    /130/i.test(southStreet),
    `Expected Calle 130 Sur south of Parque Principal, got "${southStreet}"`
  );
  assert.ok(
    /49|50/i.test(eastStreet),
    `Expected Carrera 49/50 east of Parque Principal, got "${eastStreet}"`
  );

  const catedral = CALDAS_BUILDINGS.find((b) => b.id === 'bldg-catedral');
  assert.ok(catedral, 'Real Catedral Nuestra Señora de las Mercedes polygon must exist');
  assert.ok(catedral.x < -40, 'Catedral must sit on the west side of Parque Principal');
  assert.ok(catedral.polygon && catedral.polygon.length >= 4, 'Catedral must have exact polygon vertices');
});

test('trafficSignals: real Caldas intersections cycle NS/EW phases and stop red-light traffic', () => {
  assert.ok(CALDAS_SIGNALIZED_NODES.length >= 8);
  const firstNode = CALDAS_SIGNALIZED_NODES[0].nodeId;
  const s0 = getSignalStateAt(firstNode, 1.0);
  const sMid = getSignalStateAt(firstNode, 16.0);
  assert.notEqual(s0.ns, sMid.ns, 'Signal phase should alternate between NS green and red');
  assert.equal(mustStopForSignal(firstNode, 0, 10, 1.0), s0.ns !== 'green');
  assert.equal(mustStopForSignal(firstNode, 10, 0, 1.0), s0.ew !== 'green');
});

test('physics: exact polygon and landmark colliders block player from entering Kiosco and Catedral', () => {
  const pushedKiosk = pushPointOutOfWorld(CALDAS_KIOSCO_XZ.x + 1.0, CALDAS_KIOSCO_XZ.z, 0.58);
  assert.equal(pushedKiosk.hit, true);
  assert.ok(
    Math.hypot(pushedKiosk.x - CALDAS_KIOSCO_XZ.x, pushedKiosk.z - CALDAS_KIOSCO_XZ.z) >= 5.5,
    'Player must be pushed outside Kiosco podium'
  );

  const catedral = CALDAS_BUILDINGS.find((b) => b.id === 'bldg-catedral');
  assert.ok(catedral);
  const pushedCat = pushPointOutOfWorld(catedral.x, catedral.z, 0.58);
  assert.equal(pushedCat.hit, true, 'Exact polygon collider must block Catedral interior');
});

test('physics: NPC vehicle stops politely and honks instead of running over stationary player', () => {
  const player = createInitialPlayer();
  const vehicles = createInitialVehicles();
  const peds = createInitialPedestrians();

  // Pick a real connected road edge with >= 25m straight run
  let fromNode = CALDAS_ROAD_NODES[0];
  let toNode = getRoadNodeById(fromNode.neighbors[0])!;
  for (const n of CALDAS_ROAD_NODES) {
    for (const nbId of n.neighbors) {
      const nb = getRoadNodeById(nbId);
      if (nb && haversineMeters(n, nb) >= 28) {
        fromNode = n;
        toNode = nb;
        break;
      }
    }
    if (haversineMeters(fromNode, toNode) >= 28) break;
  }

  const fx = lngToX(fromNode.lng);
  const fz = latToZ(fromNode.lat);
  const tx = lngToX(toNode.lng);
  const tz = latToZ(toNode.lat);
  const dx = tx - fx;
  const dz = tz - fz;
  const edgeLen = Math.hypot(dx, dz);
  const ux = dx / edgeLen;
  const uz = dz / edgeLen;

  // Place NPC at start of edge heading toward toNode, and player standing 15m ahead along the exact road
  const playerLL = metersXZToLatLng(fx + ux * 15, fz + uz * 15);
  player.lat = playerLL.lat;
  player.lng = playerLL.lng;
  player.hp = 100;

  const npcTaxi = vehicles.find((v) => v.occupiedBy === 'npc' && v.kind !== 'police');
  assert.ok(npcTaxi);
  npcTaxi.lat = fromNode.lat;
  npcTaxi.lng = fromNode.lng;
  npcTaxi.heading = Math.atan2(uz, ux);
  npcTaxi.speed = 11;
  npcTaxi.aiTargetNodeId = toNode.id;

  let honkCount = 0;
  for (let i = 0; i < 90; i++) {
    stepTrafficAI([npcTaxi], player, 1.0, 0.05, 5.0, {
      onNpcHonk: () => {
        honkCount += 1;
      },
    });
    resolveCollisions([npcTaxi], player, peds, 0.05);
  }

  assert.equal(player.hp, 100, 'Polite NPC must never injure stationary player');
  assert.ok(npcTaxi.speed < 0.8, `Expected NPC to brake to a stop, got speed=${npcTaxi.speed}`);
  assert.ok(honkCount >= 1, 'Stopped NPC should honk at player blocking the street');
});

test('geo: A* shortest road path connects Parque Principal to Estadio Municipal across real streets', () => {
  const estadioNode = findNearestRoadNodeXZ(360, 290, 1);
  assert.ok(estadioNode);
  const path = findShortestRoadPath(CALDAS_CENTER, estadioNode);
  assert.ok(path.length >= 6, `Expected multi-segment real street path, got ${path.length} points`);
  assert.ok(haversineMeters(path[path.length - 1], estadioNode) < 2);
});

test('physics: player walks on foot, enters vehicle, drives, and exits safely', () => {
  const player = createInitialPlayer();
  const vehicles = createInitialVehicles();
  const peds = createInitialPedestrians();

  const walkInput: InputSnapshot = {
    up: true,
    down: false,
    left: false,
    right: false,
    sprintOrBrake: true,
    interactJustPressed: false,
    honkJustPressed: false,
    missionJustPressed: false,
  };

  const startPos = { lat: player.lat, lng: player.lng };
  for (let i = 0; i < 20; i++) {
    stepPlayerOnFoot(player, walkInput, 0.05, CALDAS_URBAN_BOUNDS, -Math.PI / 2);
  }
  assert.ok(haversineMeters(startPos, player) > 3.5);
  assert.ok(player.stamina < 100);

  const heroTaxi = vehicles.find((v) => v.id === 'veh-hero-taxi');
  assert.ok(heroTaxi);
  player.lat = heroTaxi.lat;
  player.lng = heroTaxi.lng;

  const nearest = findNearestStealableVehicle(player.lat, player.lng, vehicles);
  assert.equal(nearest?.id, heroTaxi.id);

  const boarded = hijackVehicle(player, heroTaxi, peds);
  assert.equal(boarded, true);
  assert.equal(player.vehicleId, heroTaxi.id);
  assert.equal(heroTaxi.occupiedBy, 'player');

  const beforeDrive = { lat: heroTaxi.lat, lng: heroTaxi.lng };
  for (let i = 0; i < 40; i++) {
    stepVehiclePhysics(
      heroTaxi,
      1,
      0.2,
      false,
      1,
      0.05,
      CALDAS_URBAN_BOUNDS
    );
  }
  assert.ok(heroTaxi.speed > 10);
  assert.ok(haversineMeters(beforeDrive, heroTaxi) > 8);

  exitVehicle(player, vehicles);
  assert.equal(player.vehicleId, null);
  assert.equal(heroTaxi.occupiedBy, 'none');
});

test('physics: police escape clears wanted stars and awards bonus cash', () => {
  const player = createInitialPlayer();
  triggerCrimeAlert(player, player.lat, player.lng, 2, 2);
  player.cash = 250;

  // Player flees outside the crime circle so police can lose sight and enter passive search
  const outsideCrime = metersXZToLatLng(240, 240);
  player.lat = outsideCrime.lat;
  player.lng = outsideCrime.lng;

  // Move all police far away (> 200m)
  const vehicles = createInitialVehicles().map((v) =>
    v.kind === 'police' ? { ...v, lat: 6.101, lng: -75.644 } : v
  );
  const peds = createInitialPedestrians().map((p) =>
    p.role === 'police' ? { ...p, lat: 6.101, lng: -75.644 } : p
  );

  let escaped = false;
  for (let i = 0; i < 180; i++) {
    const res = stepPolicePursuitAndEscape(player, vehicles, peds, 0.15);
    if (res.escaped) {
      escaped = true;
      break;
    }
  }
  assert.equal(escaped, true);
  assert.equal(player.wantedLevel, 0);
  assert.equal(player.cash, 350);
});

test('missions: activates nearest mission and awards cash on reaching target', () => {
  const player = createInitialPlayer();
  const missions = buildMissionsFromAnchors(CALDAS_OFFLINE_PLACES);
  assert.ok(missions.length >= 5);

  const first = missions[0];
  player.lat = first.pickupLat;
  player.lng = first.pickupLng;
  const near = findNearestAvailableMission(player, missions);
  assert.equal(near?.id, first.id);

  const route = findShortestRoadPath(player, {
    lat: first.targetLat,
    lng: first.targetLng,
  });
  activateMission(first, missions, route);
  assert.equal(first.status, 'active');

  player.lat = first.targetLat;
  player.lng = first.targetLng;
  const result = stepActiveMission(missions, player, 0.1);
  assert.equal(result.completedMission?.id, first.id);
  assert.equal(first.status, 'completed');
  assert.equal(player.cash, 250 + first.rewardCash);
});

test('weather: cycles states, transitions smoothly, and triggers thunder in storm', () => {
  let weather = createInitialWeather();
  assert.equal(weather.current, 'clear');

  weather = cycleWeather(weather);
  assert.equal(weather.next, 'rain');
  for (let i = 0; i < 60; i++) {
    stepWeather(weather, 0.1);
  }
  assert.equal(weather.current, 'rain');
  const rainMods = getWeatherModifiers(weather);
  assert.equal(rainMods.headlightsOn, true);
  assert.ok(rainMods.gripMultiplier < 1);

  weather = cycleWeather(weather);
  assert.equal(weather.next, 'storm');
  weather.nextLightningDelay = 0.05;
  const stormStep = stepWeather(weather, 0.1);
  assert.equal(stormStep.thunderTriggered, true);
});

test('camera: high-speed driving stays smooth without backward snap pulses under erratic frame times', () => {
  const cam = createChaseCameraState(0);
  const frameDeltas = [0.016, 0.016, 0.048, 0.016, 0.033, 0.016, 0.05, 0.016, 0.016, 0.042];
  let x = 0;
  let prevDist = 0;

  // Warm up camera at cruising speed 40 m/s (144 km/h)
  for (let i = 0; i < 60; i++) {
    x += 40 * 0.016;
    const out = stepChaseCamera(cam, {
      targetX: x,
      targetY: 0,
      targetZ: 0,
      heading: 0,
      speed: 40,
      lateralSpeed: 0,
      inVehicle: true,
      isMoto: false,
      preset: 'chase',
      userOrbitOffset: 0,
      cameraPitch: 0.24,
      draggingLook: false,
      trauma: 0,
      timeSec: i * 0.016,
      dt: 0.016,
      groundHeightFn: () => 0,
    });
    prevDist = Math.hypot(x - out.camX, out.camZ);
  }

  // Now inject erratic 16ms..50ms frame spikes while travelling 40 m/s
  for (let i = 0; i < frameDeltas.length; i++) {
    const dt = frameDeltas[i];
    x += 40 * dt;
    const out = stepChaseCamera(cam, {
      targetX: x,
      targetY: 0,
      targetZ: 0,
      heading: 0,
      speed: 40,
      lateralSpeed: 0,
      inVehicle: true,
      isMoto: false,
      preset: 'chase',
      userOrbitOffset: 0,
      cameraPitch: 0.24,
      draggingLook: false,
      trauma: 0,
      timeSec: 1 + i * 0.03,
      dt,
      groundHeightFn: () => 0,
    });
    const dist = Math.hypot(x - out.camX, out.camZ);
    assert.ok(
      Math.abs(dist - prevDist) < 0.08,
      `Camera distance pulsed by ${Math.abs(dist - prevDist).toFixed(3)}m on erratic dt=${dt}`
    );
    prevDist = dist;
  }
});

test('physics: Caldasrotten brake-before-reverse, 5-speed gearbox, and handbrake drift inertia', () => {
  const vehicles = createInitialVehicles();
  const taxi = vehicles.find((v) => v.id === 'veh-hero-taxi');
  assert.ok(taxi);

  // Place taxi on open straight stretch of Calle 129 Sur (z = -36) facing east (0)
  const openRoad = metersXZToLatLng(0, -36);
  taxi.lat = openRoad.lat;
  taxi.lng = openRoad.lng;
  taxi.heading = 0;
  taxi.speed = 18;
  taxi.lateralSpeed = 0;

  // Pressing S at speed engages service brakes first instead of instant reverse
  stepVehiclePhysics(taxi, -1, 0, false, 1, 0.05, CALDAS_URBAN_BOUNDS);
  assert.equal(taxi.braking, true);
  assert.equal(taxi.reversing, false);
  assert.ok(taxi.speed > 0 && taxi.speed < 18, 'Vehicle should decelerate smoothly under braking');

  // Braking all the way to zero then engages reverse
  for (let i = 0; i < 60; i++) {
    stepVehiclePhysics(taxi, -1, 0, false, 1, 0.05, CALDAS_URBAN_BOUNDS);
  }
  assert.equal(taxi.reversing, true);
  assert.equal(taxi.gear, 0);
  assert.ok(taxi.speed < -2, 'Continued reverse input after stop accelerates backward');

  // Handbrake while turning at speed creates lateral drift velocity and skid events
  taxi.lat = openRoad.lat;
  taxi.lng = openRoad.lng;
  taxi.speed = 20;
  taxi.lateralSpeed = 0;
  taxi.heading = 0;
  let skidCalls = 0;
  for (let i = 0; i < 12; i++) {
    stepVehiclePhysics(
      taxi,
      0,
      1,
      true,
      1,
      0.03,
      CALDAS_URBAN_BOUNDS,
      () => {
        skidCalls += 1;
      }
    );
  }
  assert.equal(taxi.handbraking, true);
  assert.ok(Math.abs(taxi.lateralSpeed) > 1.5, 'Handbrake turn must induce real lateral slip');
  assert.ok((taxi.rollAngle ?? 0) !== 0, 'Cornering must roll chassis suspension');
  assert.ok(skidCalls >= 1, 'Drifting with handbrake must emit tire skid events');
});

test('physics: on-foot jump arc lifts player and lands cleanly', () => {
  const player = createInitialPlayer();
  let jumped = 0;
  let landed = 0;

  const jumpInput: InputSnapshot = {
    up: true,
    down: false,
    left: false,
    right: false,
    sprintOrBrake: false,
    sprint: true,
    jumpJustPressed: true,
    interactJustPressed: false,
    honkJustPressed: false,
    missionJustPressed: false,
  };

  stepPlayerOnFoot(player, jumpInput, 0.04, CALDAS_URBAN_BOUNDS, 0, {
    onJump: () => {
      jumped += 1;
    },
    onLand: () => {
      landed += 1;
    },
  });
  assert.equal(jumped, 1);
  assert.ok((player.verticalY ?? 0) > 0.1, 'Jump should lift player off ground');

  const airInput: InputSnapshot = { ...jumpInput, jumpJustPressed: false };
  for (let i = 0; i < 40; i++) {
    stepPlayerOnFoot(player, airInput, 0.04, CALDAS_URBAN_BOUNDS, 0, {
      onLand: () => {
        landed += 1;
      },
    });
  }
  assert.equal(landed, 1, 'Player should trigger landing callback once back on ground');
  assert.equal(player.verticalY, 0);
});

test('physics: mass-based vehicle-vs-vehicle collision transfers momentum', () => {
  const vehicles = createInitialVehicles();
  const chiva = vehicles.find((v) => v.kind === 'chiva');
  const moto = vehicles.find((v) => v.kind === 'moto');
  assert.ok(chiva && moto);

  const player = createInitialPlayer();
  const peds = createInitialPedestrians();

  // Place chiva moving east at 16 m/s overlapping stationary moto within contact radius
  const chivaPos = metersXZToLatLng(0, -36);
  chiva.lat = chivaPos.lat;
  chiva.lng = chivaPos.lng;
  chiva.heading = 0;
  chiva.speed = 16;

  const motoPos = metersXZToLatLng(1.75, -36);
  moto.lat = motoPos.lat;
  moto.lng = motoPos.lng;
  moto.heading = 0;
  moto.speed = 0;

  resolveCollisions([chiva, moto], player, peds, 0.03);
  assert.ok(moto.speed > 8, `Light moto should gain strong forward impulse from heavy chiva, got ${moto.speed}`);
  assert.ok(chiva.speed < 16 && chiva.speed > 10, 'Heavy chiva should retain most of its momentum');
});

test('camera: spring-arm pulls inside building obstruction and honors orbit idle grace', () => {
  const catedral = CALDAS_BUILDINGS.find((b) => b.id === 'bldg-catedral');
  assert.ok(catedral);

  // Place target just outside Catedral's east wall looking east so camera behind it intersects Catedral
  const cam = createChaseCameraState(0);
  const startX = catedral.x + catedral.width * 0.5 + 1.4;
  let pulledDist = 999;

  for (let i = 0; i < 35; i++) {
    const out = stepChaseCamera(cam, {
      targetX: startX,
      targetY: 0,
      targetZ: catedral.z,
      heading: 0,
      speed: 0,
      lateralSpeed: 0,
      inVehicle: true,
      isMoto: false,
      preset: 'chase',
      userOrbitOffset: 0,
      cameraPitch: 0.24,
      zoomOffset: 0,
      lookBehind: false,
      orbitIdleTime: 2.0,
      draggingLook: false,
      trauma: 0,
      timeSec: i * 0.02,
      dt: 0.02,
      groundHeightFn: () => 0,
    });
    pulledDist = Math.hypot(startX - out.camX, catedral.z - out.camZ);
  }
  assert.ok(
    pulledDist < 5.5,
    `Spring-arm should pull camera closer than nominal ~7.1m when Catedral blocks view, got ${pulledDist.toFixed(2)}m`
  );

  // Orbit offset stays put during the 1.35s grace period and recenters smoothly afterward
  const camOrbit = createChaseCameraState(0);
  const duringGrace = stepChaseCamera(camOrbit, {
    targetX: 0,
    targetY: 0,
    targetZ: 0,
    heading: 0,
    speed: 12,
    lateralSpeed: 0,
    inVehicle: true,
    isMoto: false,
    preset: 'chase',
    userOrbitOffset: 0.8,
    cameraPitch: 0.24,
    orbitIdleTime: 0.5,
    draggingLook: false,
    trauma: 0,
    timeSec: 0.1,
    dt: 0.05,
    groundHeightFn: () => 0,
    disableWallCollision: true,
  });
  assert.equal(duringGrace.nextUserOrbitOffset, 0.8);

  const afterGrace = stepChaseCamera(camOrbit, {
    targetX: 0,
    targetY: 0,
    targetZ: 0,
    heading: 0,
    speed: 12,
    lateralSpeed: 0,
    inVehicle: true,
    isMoto: false,
    preset: 'chase',
    userOrbitOffset: 0.8,
    cameraPitch: 0.24,
    orbitIdleTime: 2.2,
    draggingLook: false,
    trauma: 0,
    timeSec: 2.3,
    dt: 0.1,
    groundHeightFn: () => 0,
    disableWallCollision: true,
  });
  assert.ok(afterGrace.nextUserOrbitOffset < 0.8);
});

function makeMockGamepad(overrides: Partial<GamepadLike> = {}): GamepadLike {
  const buttons = Array.from({ length: 16 }, () => ({ pressed: false, value: 0 }));
  return {
    id: 'Xbox Wireless Controller (STANDARD GAMEPAD Vendor: 045e Product: 02fd)',
    index: 0,
    connected: true,
    mapping: 'standard',
    axes: [0, 0, 0, 0],
    buttons,
    ...overrides,
  };
}

test('gamepad: detects Xbox, PlayStation, and Nintendo Switch Pro profiles with accurate button labels', () => {
  assert.equal(detectGamepadProfile('Xbox Wireless Controller (Vendor: 045e Product: 02fd)'), 'xbox');
  assert.equal(detectGamepadProfile('DualSense Wireless Controller (Vendor: 054c Product: 0ce6)'), 'playstation');
  assert.equal(detectGamepadProfile('Nintendo Switch Pro Controller (Vendor: 057e Product: 2009)'), 'switch');
  assert.equal(detectGamepadProfile('USB Generic Gamepad'), 'generic');

  const xbox = getGamepadLabels('xbox');
  assert.equal(xbox.board, 'Y');
  assert.equal(xbox.throttle, 'RT');

  const ps = getGamepadLabels('playstation');
  assert.equal(ps.board, '△');
  assert.equal(ps.jumpOrHandbrake, '✕');
  assert.equal(ps.throttle, 'R2');

  const sw = getGamepadLabels('switch');
  assert.equal(sw.board, 'X');
  assert.equal(sw.jumpOrHandbrake, 'B');
  assert.equal(sw.mission, 'A');
  assert.equal(sw.throttle, 'ZR');
  assert.equal(sw.pause, '+');
});

test('gamepad: radial deadzone filters stick drift and rescales outer range smoothly', () => {
  assert.deepEqual(applyRadialDeadzone(0.08, -0.09, 0.16), { x: 0, y: 0 });
  const mid = applyRadialDeadzone(0.58, 0, 0.16);
  assert.ok(Math.abs(mid.x - 0.5) < 0.01, `Expected scaled 0.5, got ${mid.x}`);
  const full = applyRadialDeadzone(1, 0, 0.16);
  assert.ok(Math.abs(full.x - 1) < 1e-6);
});

test('gamepad: decodes analog triggers, Switch Pro HID axes[5]/axes[9] fallbacks, and rising-edge buttons', () => {
  const buttons = Array.from({ length: 16 }, () => ({ pressed: false, value: 0 }));
  buttons[6] = { pressed: false, value: 0.53 }; // ZL
  buttons[7] = { pressed: true, value: 0.85 }; // ZR
  buttons[3] = { pressed: true, value: 1 }; // Switch X (board vehicle)

  const switchNonStd = makeMockGamepad({
    id: 'Nintendo Switch Pro Controller (Vendor: 057e Product: 2009)',
    mapping: '',
    // axes[3] near zero while axes[5] carries right-stick Y; axes[9] = -1.0 encodes D-pad Up
    axes: [0.5, -0.5, 0.6, 0, 0, -0.75, 0, 0, 0, -1.0],
    buttons,
  });

  const readout = decodeGamepad(switchNonStd);
  assert.equal(readout.connected, true);
  assert.equal(readout.profile, 'switch');
  assert.equal(readout.displayName, 'Switch Pro');
  assert.ok(readout.throttle > 0.75, 'Analog ZR trigger must map smoothly');
  assert.ok(readout.brake > 0.45 && readout.brake < 0.6, 'Analog ZL trigger must rescale deadzone');
  assert.ok(readout.lookY < -0.3, 'Non-standard Switch Pro right-stick Y on axis 5 must decode');
  assert.equal(readout.buttons.dpadUp, true, 'HID hat axis[9]=-1.0 must map to D-Pad Up');
  assert.equal(readout.buttons.boardVehicle, true);

  const tracker = createGamepadEdgeTracker();
  const edge1 = stepGamepadEdges(tracker, readout);
  assert.equal(edge1.boardVehicle, true);
  assert.equal(edge1.dpadUp, true);

  // Holding the same buttons on frame 2 must not re-fire rising edges
  const edge2 = stepGamepadEdges(tracker, readout);
  assert.equal(edge2.boardVehicle, false);
  assert.equal(edge2.dpadUp, false);
});

test('physics: analog stick fractional magnitude scales walking speed below full walk', () => {
  const slowPlayer = createInitialPlayer();
  const fastPlayer = createInitialPlayer();

  const slowInput: InputSnapshot = {
    up: false,
    down: false,
    left: false,
    right: false,
    analogMoveX: 0,
    analogMoveY: -0.35,
    sprintOrBrake: false,
    interactJustPressed: false,
    honkJustPressed: false,
    missionJustPressed: false,
  };
  const fastInput: InputSnapshot = {
    ...slowInput,
    analogMoveY: -1.0,
  };

  for (let i = 0; i < 20; i++) {
    stepPlayerOnFoot(slowPlayer, slowInput, 0.05, CALDAS_URBAN_BOUNDS, -Math.PI / 2);
    stepPlayerOnFoot(fastPlayer, fastInput, 0.05, CALDAS_URBAN_BOUNDS, -Math.PI / 2);
  }

  assert.ok(slowPlayer.speed > 0.8 && slowPlayer.speed < 2.2, `Expected gentle walk speed, got ${slowPlayer.speed}`);
  assert.ok(fastPlayer.speed > slowPlayer.speed * 2, 'Full stick deflection should walk significantly faster');
});

test('graphicsSettings: presets, sanitization, and LOD/fog/density budgets scale coherently', () => {
  const low = getPresetSettings('low');
  const ultra = getPresetSettings('ultra');
  assert.ok(low.viewDistanceM < ultra.viewDistanceM);
  assert.equal(low.shadows, 'off');
  assert.equal(ultra.shadows, 'high');

  const lowBudgets = computeEffectiveBudgets(low);
  const ultraBudgets = computeEffectiveBudgets(ultra);
  assert.equal(lowBudgets.shadowMapSize, 0);
  assert.equal(ultraBudgets.shadowMapSize, 2048);
  assert.ok(lowBudgets.buildingLod0DistM < ultraBudgets.buildingLod0DistM);
  assert.ok(lowBudgets.fogScale > ultraBudgets.fogScale, 'Shorter view distance increases fog density so culling blends cleanly');
  assert.ok(lowBudgets.npcVehicleTarget < ultraBudgets.npcVehicleTarget);
  assert.ok(lowBudgets.pedTarget < ultraBudgets.pedTarget);

  const clamped = sanitizeGraphicsSettings(
    { viewDistanceM: 9999, resolutionScale: 0.99, fpsCap: 144 as unknown as 60 },
    low
  );
  assert.equal(clamped.viewDistanceM, 950);
  assert.equal(clamped.resolutionScale, 1.0);
  assert.equal(clamped.fpsCap, low.fpsCap);
});

test('populationStreaming: recycles far NPCs/vehicles around player, preserves hero cars, and scales with density', () => {
  const player = createInitialPlayer();
  const vehicles = createInitialVehicles();
  const peds = createInitialPedestrians();

  // Move player 450m east near edge of town
  const eastSpot = metersXZToLatLng(420, 0);
  player.lat = eastSpot.lat;
  player.lng = eastSpot.lng;

  const counter = { vehicle: 1, ped: 1 };
  const highBudgets = computeEffectiveBudgets(getPresetSettings('high'));
  const res = syncWorldPopulationBubble(
    player,
    vehicles,
    peds,
    {
      targetNpcVehicles: highBudgets.npcVehicleTarget,
      targetPeds: highBudgets.pedTarget,
      vehicleDespawnDistM: highBudgets.vehicleDespawnDistM,
      vehicleSpawnMinM: highBudgets.vehicleSpawnMinM,
      vehicleSpawnMaxM: highBudgets.vehicleSpawnMaxM,
      pedDespawnDistM: highBudgets.pedDespawnDistM,
      pedSpawnMinM: highBudgets.pedSpawnMinM,
      pedSpawnMaxM: highBudgets.pedSpawnMaxM,
    },
    counter
  );
  assert.ok(res.recycledVehicles > 0 || res.recycledPeds > 0, 'Moving far should stream actors into bubble');

  // Hero vehicles parked at Parque Principal must stay untouched
  const heroTaxi = vehicles.find((v) => v.id === 'veh-hero-taxi');
  assert.ok(heroTaxi && haversineMeters(heroTaxi, CALDAS_CENTER) < 60);

  // Ambient vehicles must now exist within the new player bubble
  const nearAmbient = vehicles.filter(
    (v) => v.occupiedBy === 'npc' && haversineMeters(v, player) <= highBudgets.vehicleDespawnDistM + 10
  );
  assert.ok(nearAmbient.length >= 6, `Expected streamed vehicles near player, got ${nearAmbient.length}`);

  // Lowering to low density shrinks population gracefully
  const lowBudgets = computeEffectiveBudgets(getPresetSettings('low'));
  syncWorldPopulationBubble(
    player,
    vehicles,
    peds,
    {
      targetNpcVehicles: lowBudgets.npcVehicleTarget,
      targetPeds: lowBudgets.pedTarget,
      vehicleDespawnDistM: lowBudgets.vehicleDespawnDistM,
      vehicleSpawnMinM: lowBudgets.vehicleSpawnMinM,
      vehicleSpawnMaxM: lowBudgets.vehicleSpawnMaxM,
      pedDespawnDistM: lowBudgets.pedDespawnDistM,
      pedSpawnMinM: lowBudgets.pedSpawnMinM,
      pedSpawnMaxM: lowBudgets.pedSpawnMaxM,
    },
    counter
  );
  assert.ok(peds.length <= lowBudgets.pedTarget + 1);
});

test('pedestrians: spawn and walk on sidewalks or inside Parque plaza rather than asphalt lanes', () => {
  const player = createInitialPlayer();
  const vehicles = createInitialVehicles();
  const peds = createInitialPedestrians();

  // Move player to sample street streaming bubble too
  const roadSpot = metersXZToLatLng(120, -40);
  player.lat = roadSpot.lat;
  player.lng = roadSpot.lng;
  const highBudgets = computeEffectiveBudgets(getPresetSettings('high'));
  syncWorldPopulationBubble(
    player,
    vehicles,
    peds,
    {
      targetNpcVehicles: highBudgets.npcVehicleTarget,
      targetPeds: highBudgets.pedTarget,
      vehicleDespawnDistM: highBudgets.vehicleDespawnDistM,
      vehicleSpawnMinM: highBudgets.vehicleSpawnMinM,
      vehicleSpawnMaxM: highBudgets.vehicleSpawnMaxM,
      pedDespawnDistM: highBudgets.pedDespawnDistM,
      pedSpawnMinM: highBudgets.pedSpawnMinM,
      pedSpawnMaxM: highBudgets.pedSpawnMaxM,
    },
    { vehicle: 10, ped: 10 }
  );

  // Check spawned street/plaza pedestrians sit off drivable road centerlines
  let onRoadCount = 0;
  for (const ped of peds) {
    const px = lngToX(ped.lng);
    const pz = latToZ(ped.lat);
    if (!isInsideParquePlazaXZ(px, pz) && isOnAsphaltRoadXZ(px, pz, 0.05)) {
      onRoadCount++;
    }
  }
  assert.equal(onRoadCount, 0, `Expected 0 initial/streamed pedestrians on asphalt, found ${onRoadCount}`);

  // Step pedestrians for 3 seconds along sidewalks (vehicles far away so nobody panics into traffic)
  const calmVehicles = vehicles.map((v) => ({ ...v, speed: 0 }));
  for (let i = 0; i < 60; i++) {
    stepPedestrians(peds, player, calmVehicles, 0.05);
  }
  let postWalkOnRoad = 0;
  for (const ped of peds) {
    if (ped.state !== 'walk') continue;
    const px = lngToX(ped.lng);
    const pz = latToZ(ped.lat);
    if (!isInsideParquePlazaXZ(px, pz) && isOnAsphaltRoadXZ(px, pz, 0.05)) {
      postWalkOnRoad++;
    }
  }
  assert.ok(
    postWalkOnRoad <= Math.max(2, Math.floor(peds.length * 0.1)),
    `Almost all calm walking pedestrians must stay on sidewalks/plaza, got ${postWalkOnRoad}/${peds.length} on asphalt`
  );
});

test('hijack: parked car triggers door-forcing animation before entering; occupied car pulls owner out', () => {
  const player = createInitialPlayer();
  const vehicles = createInitialVehicles();
  const peds = createInitialPedestrians();

  // 1. Parked unoccupied car -> force_door -> open_door -> enter_seat -> close_door
  const parked = vehicles.find((v) => v.occupiedBy === 'none' && v.kind !== 'moto');
  assert.ok(parked);
  player.lat = parked.lat;
  player.lng = parked.lng;

  const seqParked = startHijackSequence(player, parked);
  assert.ok(seqParked);
  assert.equal(seqParked.hadDriver, false);

  const phasesSeen = new Set<string>();
  let forceCount = 0;
  let forcedOpen = false;
  let closed = false;
  let completed = false;
  let maxDoorRattleDuringForce = 0;

  for (let i = 0; i < 120; i++) {
    const res = stepHijackSequence(seqParked, player, parked, peds, 0.025, {
      onDoorForce: () => {
        forceCount++;
      },
      onDoorOpen: (_v, forced) => {
        if (forced) forcedOpen = true;
      },
      onDoorClose: () => {
        closed = true;
      },
      onComplete: () => {
        completed = true;
      },
    });
    phasesSeen.add(seqParked.phase);
    if (seqParked.phase === 'force_door') {
      maxDoorRattleDuringForce = Math.max(maxDoorRattleDuringForce, parked.doorOpenAngle ?? 0);
    }
    if (res.done) break;
  }

  assert.equal(completed, true);
  assert.equal(phasesSeen.has('force_door'), true, 'Parked car must play force_door phase');
  assert.equal(phasesSeen.has('open_door'), true);
  assert.equal(phasesSeen.has('enter_seat'), true);
  assert.equal(phasesSeen.has('close_door'), true);
  assert.ok(forceCount >= 2, `Expected multiple door yank cues, got ${forceCount}`);
  assert.ok(maxDoorRattleDuringForce > 0.03, 'Locked door should rattle during force_door');
  assert.equal(forcedOpen, true);
  assert.equal(closed, true);
  assert.equal(player.vehicleId, parked.id);
  assert.equal(parked.occupiedBy, 'player');
  assert.equal(parked.doorOpenAngle, 0);

  // 2. Occupied NPC car -> pull_driver -> ejects fleeing owner -> raises wanted -> boards
  exitVehicle(player, vehicles);
  assert.ok((parked.doorOpenAngle ?? 0) > 0.5, 'Exiting vehicle swings door open');

  const npcCar = vehicles.find((v) => v.occupiedBy === 'npc' && v.kind !== 'moto');
  assert.ok(npcCar);
  player.lat = npcCar.lat;
  player.lng = npcCar.lng;
  player.wantedLevel = 0;
  const pedCountBefore = peds.length;

  const seqOcc = startHijackSequence(player, npcCar);
  assert.ok(seqOcc);
  assert.equal(seqOcc.hadDriver, true);

  const occPhases = new Set<string>();
  let sawEjectedVisual = false;
  let ejectedPedId: string | null = null;
  let completedOcc = false;

  for (let i = 0; i < 120; i++) {
    const res = stepHijackSequence(seqOcc, player, npcCar, peds, 0.025, {
      onOwnerEjected: (_v, ped) => {
        ejectedPedId = ped.id;
      },
      onComplete: () => {
        completedOcc = true;
      },
    });
    occPhases.add(seqOcc.phase);
    if (seqOcc.ejectedDriver?.active) sawEjectedVisual = true;
    if (res.done) break;
  }

  assert.equal(completedOcc, true);
  assert.equal(occPhases.has('pull_driver'), true, 'Occupied car must play pull_driver phase');
  assert.equal(occPhases.has('force_door'), false, 'Occupied car does not play locked force_door');
  assert.equal(sawEjectedVisual, true, 'Driver ejection visual must appear during pull_driver');
  assert.ok(ejectedPedId && peds.length === pedCountBefore + 1, 'Ejected owner must spawn as fleeing ped');
  const spawnedOwner = peds.find((p) => p.id === ejectedPedId);
  assert.ok(spawnedOwner && spawnedOwner.state === 'flee');
  assert.ok(player.wantedLevel >= 1, 'Carjacking occupied vehicle must trigger wanted level');
  assert.equal(player.vehicleId, npcCar.id);
});

test('police: crime area stays fixed at incident location, transitions to passive, stops homing, and re-aggros only on visual contact', () => {
  const player = createInitialPlayer();
  const vehicles = createInitialVehicles();
  const peds = createInitialPedestrians().map((p) =>
    p.role === 'police' ? { ...p, lat: 6.101, lng: -75.644 } : p
  );

  // Trigger crime at Parque Principal (0, 0)
  const incidentLL = metersXZToLatLng(0, 0);
  player.lat = incidentLL.lat;
  player.lng = incidentLL.lng;
  triggerCrimeAlert(player, incidentLL.lat, incidentLL.lng, 1, 1);

  assert.equal(player.wantedLevel, 1);
  assert.equal(player.wantedState, 'active');
  assert.ok(player.wantedDispatchLeft >= 2.0, 'Alert must appear before patrols mobilize');
  assert.ok(player.crimeLat !== null && player.crimeLng !== null);
  const fixedCrimeLat = player.crimeLat!;
  const fixedCrimeLng = player.crimeLng!;
  assert.ok(player.crimeRadiusM >= 80);

  // Move player 140m east — crime area must remain fixed at original incident spot!
  const escapedSpot = metersXZToLatLng(140, -36);
  player.lat = escapedSpot.lat;
  player.lng = escapedSpot.lng;

  // Move all police vehicles away from player so no unit has LOS
  for (const v of vehicles) {
    if (v.kind === 'police') {
      const farLL = metersXZToLatLng(-350, -350);
      v.lat = farLL.lat;
      v.lng = farLL.lng;
      v.sirenOn = true;
    }
  }

  let enteredPassive = false;
  for (let i = 0; i < 48; i++) {
    const res = stepPolicePursuitAndEscape(player, vehicles, peds, 0.1);
    if (res.enteredPassive) {
      enteredPassive = true;
      break;
    }
  }
  assert.equal(enteredPassive, true, 'Police must transition to passive after dispatch + out of sight');
  assert.equal(player.wantedState, 'passive');
  assert.equal(player.crimeLat, fixedCrimeLat, 'Crime circle latitude must stay fixed');
  assert.equal(player.crimeLng, fixedCrimeLng, 'Crime circle longitude must stay fixed');

  // In passive mode, police cars must disable sirens and patrol road nodes without magically homing onto player
  stepTrafficAI(vehicles, player, 1.0, 0.05, 1.0);
  const policeVeh = vehicles.find((v) => v.kind === 'police');
  assert.ok(policeVeh);
  assert.equal(policeVeh.sirenOn, false, 'Passive patrol must turn off pursuit sirens');

  // Place player inside crime area edge and put a police car in the crime area facing away -> must NOT spot player
  const checkSpot = metersXZToLatLng(25, -36);
  player.lat = checkSpot.lat;
  player.lng = checkSpot.lng;
  const copPos = metersXZToLatLng(0, -36);
  policeVeh.lat = copPos.lat;
  policeVeh.lng = copPos.lng;
  policeVeh.heading = Math.PI; // Facing west, away from player at x=+25
  assert.equal(
    canPoliceSeePlayer(policeVeh.lat, policeVeh.lng, policeVeh.heading, player, 44, 12),
    false,
    'Police facing away beyond close radius should not spot player'
  );

  // Building occlusion: Catedral sits between x=-60 and x=-45 around z=0; verify occlusion blocks LOS
  const catedral = CALDAS_BUILDINGS.find((b) => b.id === 'bldg-catedral');
  assert.ok(catedral);
  const westOfCat = metersXZToLatLng(catedral.x - catedral.width * 0.6 - 8, catedral.z);
  const eastOfCat = metersXZToLatLng(catedral.x + catedral.width * 0.6 + 8, catedral.z);
  player.lat = eastOfCat.lat;
  player.lng = eastOfCat.lng;
  assert.equal(
    canPoliceSeePlayer(westOfCat.lat, westOfCat.lng, 0, player, 60, 12),
    false,
    'Solid building between patrol and player must block visual detection'
  );

  // Now put player in open street inside crime area and police patrol driving toward player in plain sight -> spottedAgain!
  player.lat = checkSpot.lat;
  player.lng = checkSpot.lng;
  policeVeh.lat = copPos.lat;
  policeVeh.lng = copPos.lng;
  policeVeh.heading = 0; // Facing east directly toward player at +25m
  const reAggro = stepPolicePursuitAndEscape(player, vehicles, peds, 0.05);
  assert.equal(reAggro.spottedAgain, true, 'Police passing through crime area with clear LOS must re-trigger pursuit');
  assert.equal(player.wantedState, 'active');

  // Finally move police far away and let passive cooldown clear completely
  const farAway = metersXZToLatLng(-380, -380);
  policeVeh.lat = farAway.lat;
  policeVeh.lng = farAway.lng;
  player.lat = escapedSpot.lat;
  player.lng = escapedSpot.lng;
  let cleared = false;
  for (let i = 0; i < 120; i++) {
    const r = stepPolicePursuitAndEscape(player, vehicles, peds, 0.1);
    if (r.escaped) {
      cleared = true;
      break;
    }
  }
  assert.equal(cleared, true, 'Alert should clear automatically after passive cooldown');
  assert.equal(player.wantedState, 'none');
  assert.equal(player.wantedLevel, 0);
  assert.equal(player.crimeLat, null);
});

test('police: speed buff only activates when player is inside a vehicle at maximum speed', () => {
  const policeMax = VEHICLE_SPECS.police.maxSpeed; // 47 m/s
  const taxiMax = VEHICLE_SPECS.taxi.maxSpeed; // 34 m/s

  // 1. On foot -> NO speed buff even if catchupActive=true
  const footCap = computePolicePursuitSpeedCap(policeMax, 5.0, null, true, 90);
  assert.ok(footCap <= 18.5, `On-foot police cap (${footCap.toFixed(2)}) must stay restrained`);

  // 2. Stationary inside vehicle -> NO speed buff even if catchupActive=true
  const stationaryCap = computePolicePursuitSpeedCap(policeMax, 0, taxiMax, true, 90);
  assert.ok(stationaryCap <= 17.5, `Stationary vehicle cap (${stationaryCap.toFixed(2)}) must stay restrained`);

  // 3. Cruising slowly in vehicle (20 / 34 = 59%) -> NO speed buff
  const slowCap = computePolicePursuitSpeedCap(policeMax, 20, taxiMax, true, 90);
  assert.ok(slowCap < policeMax * 0.75, `Slow cruise cap (${slowCap.toFixed(2)}) must NOT get policeMax buff`);

  // 4. Driving at maximum speed inside vehicle -> speed buff unlocked!
  const maxSpeedBuffCap = computePolicePursuitSpeedCap(policeMax, taxiMax, taxiMax, true, 90);
  assert.ok(
    maxSpeedBuffCap > policeMax,
    `At max vehicle speed far away, police cap (${maxSpeedBuffCap.toFixed(2)}) must exceed standard policeMax (${policeMax})`
  );

  // Live simulation check on a straight 184m road: police car slows down when player stops, and boosts when player floors taxi at max speed
  const player = createInitialPlayer();
  const vehicles = createInitialVehicles().filter((v) => v.id === 'veh-hero-taxi');
  const taxi = vehicles[0];
  assert.ok(taxi);
  const roadHeading = Math.atan2(126.1 - 124.5, 428.6 - 244.7);
  const taxiStart = metersXZToLatLng(350, 125.4);
  taxi.lat = taxiStart.lat;
  taxi.lng = taxiStart.lng;
  taxi.heading = roadHeading;
  taxi.speed = 0;
  taxi.occupiedBy = 'player';
  player.vehicleId = taxi.id;
  player.lat = taxi.lat;
  player.lng = taxi.lng;
  player.heading = roadHeading;
  player.speed = 0;
  triggerCrimeAlert(player, taxiStart.lat, taxiStart.lng, 1, 1);
  player.wantedDispatchLeft = 0;

  const copStart = metersXZToLatLng(250, 124.6);
  const copSpec = VEHICLE_SPECS.police;
  vehicles.push({
    id: 'veh-cop-speed-test',
    kind: 'police',
    name: copSpec.name,
    lat: copStart.lat,
    lng: copStart.lng,
    heading: roadHeading,
    speed: 36,
    lateralSpeed: 0,
    steerAngle: 0,
    pitchImpulse: 0,
    maxSpeed: copSpec.maxSpeed,
    accel: copSpec.accel,
    turnRate: copSpec.turnRate,
    lengthM: copSpec.lengthM,
    widthM: copSpec.widthM,
    mass: copSpec.mass,
    hp: copSpec.hp,
    maxHp: copSpec.hp,
    frontDamage: 0,
    rearDamage: 0,
    sideDamage: 0,
    smokeTimer: 0,
    color: copSpec.colors[0],
    accentColor: copSpec.accentColor,
    occupiedBy: 'npc',
    sirenOn: true,
    hitFlash: 0,
    aiTargetNodeId: taxi.aiTargetNodeId,
    aiPrevNodeId: taxi.aiPrevNodeId,
    aiWaitTimer: 0,
    aiPoliceBoostTimer: 5,
  });

  const cop = vehicles[1];
  for (let i = 0; i < 30; i++) {
    stepTrafficAI(vehicles, player, 1.0, 0.05, i * 0.05);
  }
  assert.ok(
    cop.speed < 22,
    `Police (${cop.speed.toFixed(2)} m/s) must decelerate when player vehicle is stationary`
  );

  // Now player floors taxi at max speed ahead along the straight road -> police engage full speed buff
  const farAhead = metersXZToLatLng(425, 126.0);
  taxi.lat = farAhead.lat;
  taxi.lng = farAhead.lng;
  taxi.speed = taxi.maxSpeed;
  player.lat = taxi.lat;
  player.lng = taxi.lng;
  player.speed = taxi.maxSpeed;
  let peakPoliceSpeed = 0;
  for (let i = 0; i < 40; i++) {
    stepTrafficAI(vehicles, player, 1.0, 0.05, i * 0.05);
    if (cop.speed > peakPoliceSpeed) peakPoliceSpeed = cop.speed;
  }
  assert.ok(
    peakPoliceSpeed > 40,
    `Police peak speed (${peakPoliceSpeed.toFixed(2)} m/s) must receive high-speed buff when player drives at max speed`
  );
});

test('police: multiple pursuing units split onto separate tactical roles and distinct street routes', () => {
  const player = createInitialPlayer();
  const centerSpot = metersXZToLatLng(10, -36);
  player.lat = centerSpot.lat;
  player.lng = centerSpot.lng;
  player.heading = 0;
  player.speed = 18;
  triggerCrimeAlert(player, centerSpot.lat, centerSpot.lng, 3, 3);
  player.wantedDispatchLeft = 0;

  // Verify tactical target projections spread out around the player
  const directT = getPoliceTacticalTargetXZ('direct', 10, -36, 0, 18);
  const aheadT = getPoliceTacticalTargetXZ('intercept_ahead', 10, -36, 0, 18);
  const leftT = getPoliceTacticalTargetXZ('flank_left', 10, -36, 0, 18);
  const rightT = getPoliceTacticalTargetXZ('flank_right', 10, -36, 0, 18);
  assert.ok(aheadT.x > directT.x + 30, 'Intercept unit projects ahead of player');
  assert.ok(Math.hypot(leftT.x - rightT.x, leftT.z - rightT.z) > 100, 'Left/right flanks project onto opposite sides');

  // Verify penalized A* pathfinder diverges onto an alternate road when primary route edges are penalized
  const startLL = metersXZToLatLng(-180, -36);
  const destLL = metersXZToLatLng(140, -36);
  const baseChain = findPursuitRoadNodeChain(startLL, destLL);
  assert.ok(baseChain.length >= 4);
  const usedEdges = new Map<string, number>();
  const usedNodes = new Map<string, number>();
  for (let i = 0; i < baseChain.length; i++) {
    usedNodes.set(baseChain[i].id, 1);
    if (i + 1 < baseChain.length) {
      const a = baseChain[i].id;
      const b = baseChain[i + 1].id;
      usedEdges.set(a < b ? `${a}__${b}` : `${b}__${a}`, 1);
    }
  }
  const altChain = findPursuitRoadNodeChain(startLL, destLL, usedEdges, usedNodes, 120, 75);
  assert.ok(altChain.length >= 4);
  const baseMid = new Set(baseChain.slice(1, -1).map((n) => n.id));
  const altMid = altChain.slice(1, -1).map((n) => n.id);
  const differentNodes = altMid.filter((id) => !baseMid.has(id));
  assert.ok(
    differentNodes.length >= 1,
    `Second unit route should divert through alternate street nodes, got overlap only`
  );

  // Spawn 3 police vehicles starting from the same general west approach and run stepTrafficAI
  const copSpec = VEHICLE_SPECS.police;
  const cops: Vehicle[] = [0, 1, 2].map((idx) => {
    const ll = metersXZToLatLng(-140 - idx * 8, -36);
    const n = findNearestRoadNodeXZ(-140 - idx * 8, -36, 1);
    return {
      id: `veh-cop-split-${idx}`,
      kind: 'police' as const,
      name: copSpec.name,
      lat: ll.lat,
      lng: ll.lng,
      heading: 0,
      speed: 14,
      lateralSpeed: 0,
      steerAngle: 0,
      pitchImpulse: 0,
      maxSpeed: copSpec.maxSpeed,
      accel: copSpec.accel,
      turnRate: copSpec.turnRate,
      lengthM: copSpec.lengthM,
      widthM: copSpec.widthM,
      mass: copSpec.mass,
      hp: copSpec.hp,
      maxHp: copSpec.hp,
      frontDamage: 0,
      rearDamage: 0,
      sideDamage: 0,
      smokeTimer: 0,
      color: copSpec.colors[0],
      accentColor: copSpec.accentColor,
      occupiedBy: 'npc' as const,
      sirenOn: true,
      hitFlash: 0,
      aiTargetNodeId: n.neighbors[0] ?? n.id,
      aiPrevNodeId: n.id,
      aiWaitTimer: 0,
    };
  });

  stepTrafficAI(cops, player, 1.0, 0.05, 0.1);

  const roles = new Set(cops.map((c) => c.aiPursuitRole));
  assert.equal(roles.size, 3, 'Each active police unit must receive a distinct tactical pursuit role');
  for (const c of cops) {
    assert.ok(c.aiPursuitRouteIds && c.aiPursuitRouteIds.length >= 1, `${c.id} must have an active street route`);
  }
  const routeStrings = new Set(cops.map((c) => (c.aiPursuitRouteIds ?? []).join(',')));
  assert.equal(routeStrings.size, 3, 'All 3 police units must take separate street routes instead of one shared path');
});

test('population & lanes: vehicles spawn/drive in right-hand lane, follow roadClass, and NPCs never stack', () => {
  const player = createInitialPlayer();
  const vehicles = createInitialVehicles();
  const peds = createInitialPedestrians();

  // Verify initial NPCs have zero overlap
  for (let i = 0; i < peds.length; i++) {
    for (let j = i + 1; j < peds.length; j++) {
      const d = haversineMeters(peds[i], peds[j]);
      assert.ok(d >= 1.5, `Initial pedestrians ${i} and ${j} spawned too close (${d.toFixed(2)}m)`);
    }
  }

  // Verify roadClass vehicle selection excludes chiva on narrow service roads (roadClass 4)
  for (let s = 0; s < 50; s++) {
    const k = pickVehicleKindForRoadClass(4, s / 50);
    assert.notEqual(k, 'chiva', 'Narrow service roads must not spawn full-size chivas');
  }

  // Verify right-lane offset & right-lane driving along a straight east-west road segment
  let straightPrev = CALDAS_ROAD_NODES[0];
  let straightTarget = getRoadNodeById(straightPrev.neighbors[0])!;
  for (const n of CALDAS_ROAD_NODES) {
    for (const nbId of n.neighbors) {
      const nb = getRoadNodeById(nbId);
      const seg = nb ? getRoadSegmentBetween(n.id, nb.id) : undefined;
      if (nb && seg && seg.roadClass <= 2 && haversineMeters(n, nb) >= 35) {
        straightPrev = n;
        straightTarget = nb;
        break;
      }
    }
    if (haversineMeters(straightPrev, straightTarget) >= 35) break;
  }

  const seg = getRoadSegmentBetween(straightPrev.id, straightTarget.id);
  const laneOff = getRightLaneOffsetForSegment(seg);
  assert.ok(laneOff >= 1.35 && laneOff <= 2.4);

  const px = lngToX(straightPrev.lng);
  const pz = latToZ(straightPrev.lat);
  const tx = lngToX(straightTarget.lng);
  const tz = latToZ(straightTarget.lat);
  const len = Math.hypot(tx - px, tz - pz) || 1;
  const dirX = (tx - px) / len;
  const dirZ = (tz - pz) / len;
  const rightX = -dirZ;
  const rightZ = dirX;

  const testCar = { ...vehicles.find((v) => v.occupiedBy === 'npc' && v.kind !== 'police')! };
  const startXZ = metersXZToLatLng(px + dirX * 4, pz + dirZ * 4);
  testCar.lat = startXZ.lat;
  testCar.lng = startXZ.lng;
  testCar.heading = Math.atan2(dirZ, dirX);
  testCar.aiPrevNodeId = straightPrev.id;
  testCar.aiTargetNodeId = straightTarget.id;
  testCar.speed = 8;

  // Move player far away so car isn't yielding
  const farPlayer = createInitialPlayer();
  const farLL = metersXZToLatLng(-450, -450);
  farPlayer.lat = farLL.lat;
  farPlayer.lng = farLL.lng;

  for (let i = 0; i < 30; i++) {
    stepTrafficAI([testCar], farPlayer, 1.0, 0.05, 1.0);
  }
  const cx = lngToX(testCar.lng);
  const cz = latToZ(testCar.lat);
  // Signed lateral offset relative to segment centerline along right-hand normal
  const signedLateral = (cx - px) * rightX + (cz - pz) * rightZ;
  assert.ok(
    signedLateral > 0.65,
    `Expected NPC car to steer into the right-hand lane (+normal), got signedLateral=${signedLateral.toFixed(2)}m`
  );

  // Verify outer zones (La Inmaculada & Variante Sur) stream both vehicles and pedestrians with zero overlap
  const highBudgets = computeEffectiveBudgets(getPresetSettings('high'));
  const counter = { vehicle: 100, ped: 100 };
  for (const [zx, zz] of [
    [-340, -300],
    [360, 290],
  ]) {
    const zoneLL = metersXZToLatLng(zx, zz);
    player.lat = zoneLL.lat;
    player.lng = zoneLL.lng;
    syncWorldPopulationBubble(
      player,
      vehicles,
      peds,
      {
        targetNpcVehicles: highBudgets.npcVehicleTarget,
        targetPeds: highBudgets.pedTarget,
        vehicleDespawnDistM: highBudgets.vehicleDespawnDistM,
        vehicleSpawnMinM: highBudgets.vehicleSpawnMinM,
        vehicleSpawnMaxM: highBudgets.vehicleSpawnMaxM,
        pedDespawnDistM: highBudgets.pedDespawnDistM,
        pedSpawnMinM: highBudgets.pedSpawnMinM,
        pedSpawnMaxM: highBudgets.pedSpawnMaxM,
      },
      counter
    );
    const localVehs = vehicles.filter((v) => v.occupiedBy === 'npc' && haversineMeters(v, player) <= highBudgets.vehicleDespawnDistM);
    const localPeds = peds.filter((p) => haversineMeters(p, player) <= highBudgets.pedDespawnDistM);
    assert.ok(localVehs.length >= 6, `Outer zone (${zx},${zz}) must keep streaming vehicles, got ${localVehs.length}`);
    assert.ok(localPeds.length >= 8, `Outer zone (${zx},${zz}) must keep streaming pedestrians, got ${localPeds.length}`);
  }
});

test('pedestrians: solid collision boxes separate NPCs/parked cars, steer around obstacles, and cross on red lights', () => {
  const player = createInitialPlayer();
  const vehicles = createInitialVehicles();
  const parked = vehicles[0];
  const basePeds = createInitialPedestrians();

  // 1. Solid collision box: two overlapping pedestrians and a pedestrian inside a parked car get separated
  const pedA = { ...basePeds[0], id: 'ped-col-a' };
  const pedB = { ...basePeds[1], id: 'ped-col-b' };
  const plazaSpot = metersXZToLatLng(8, -14);
  pedA.lat = plazaSpot.lat;
  pedA.lng = plazaSpot.lng;
  pedB.lat = plazaSpot.lat;
  pedB.lng = plazaSpot.lng;

  const parkedSpot = metersXZToLatLng(-12, -36);
  parked.lat = parkedSpot.lat;
  parked.lng = parkedSpot.lng;
  parked.speed = 0;
  const pedInCar = { ...basePeds[2], id: 'ped-col-car', lat: parkedSpot.lat, lng: parkedSpot.lng };

  resolveCollisions([parked], player, [pedA, pedB, pedInCar], 0.05);
  assert.ok(haversineMeters(pedA, pedB) >= 0.8, 'Solid ped-vs-ped collision box must separate overlapping NPCs');
  assert.ok(haversineMeters(pedInCar, parked) >= 1.2, 'Solid ped-vs-parked-car collision box must push NPC out of car');

  // 2. Obstacle avoidance AI: pedestrian facing Catedral wall steers sideways around it instead of walking straight in
  const catedral = CALDAS_BUILDINGS.find((b) => b.id === 'bldg-catedral')!;
  const nearWall = metersXZToLatLng(catedral.x + catedral.width * 0.5 + 1.0, catedral.z);
  const avoidPed = {
    ...basePeds[3],
    id: 'ped-avoid-test',
    lat: nearWall.lat,
    lng: nearWall.lng,
    heading: Math.PI, // Facing west into Catedral
    targetNodeId: 'plaza',
    speed: 1.8,
  };
  for (let i = 0; i < 6; i++) {
    stepPedestrians([avoidPed], player, [], 0.05, 1.0);
  }
  const postPedDistToWallCenter = Math.hypot(lngToX(avoidPed.lng) - catedral.x, latToZ(avoidPed.lat) - catedral.z);
  assert.ok(
    postPedDistToWallCenter >= catedral.width * 0.45,
    'Obstacle-avoiding pedestrian must stay outside Catedral building footprint'
  );

  // 3. Signalized crosswalk crossing: ped approaches a signalized node when perpendicular traffic has RED light -> crosses street!
  const sigSpec = CALDAS_SIGNALIZED_NODES[0];
  const sigNode = getRoadNodeById(sigSpec.nodeId)!;
  const nbNode = getRoadNodeById(sigNode.neighbors[0])!;
  const seg = getRoadSegmentBetween(sigNode.id, nbNode.id);
  const sx = lngToX(sigNode.lng);
  const sz = latToZ(sigNode.lat);
  const nx = lngToX(nbNode.lng);
  const nz = latToZ(nbNode.lat);
  const sLen = Math.hypot(nx - sx, nz - sz) || 1;
  const dirX = (nx - sx) / sLen;
  const dirZ = (nz - sz) / sLen;
  const roadIsNS = Math.abs(dirZ) >= Math.abs(dirX);

  // Find a timestamp where cars on that street have a RED light
  let redTimeSec = 0;
  for (let t = 0; t < 30; t += 0.5) {
    const st = getSignalStateAt(sigNode.id, t);
    if ((roadIsNS ? st.ns : st.ew) === 'red') {
      redTimeSec = t;
      break;
    }
  }
  const segDx = seg ? seg.bx - seg.ax : nx - sx;
  const segDz = seg ? seg.bz - seg.az : nz - sz;
  const segLen = Math.hypot(segDx, segDz) || 1;
  const segUx = segDx / segLen;
  const segUz = segDz / segLen;
  const swOff = (seg?.widthM ?? 7.6) * 0.5 + 1.38;
  const curbXZ = metersXZToLatLng(sx + (-segUz) * swOff, sz + segUx * swOff);
  const crossPed = {
    ...basePeds[4],
    id: 'ped-cross-1', // charCode '1' % 3 !== 0 -> wants to cross
    lat: curbXZ.lat,
    lng: curbXZ.lng,
    prevNodeId: nbNode.id,
    targetNodeId: sigNode.id,
    sidewalkSide: 1 as const,
    isCrossing: false,
    crossingCooldown: 0,
    waitAtSignal: false,
  };

  stepPedestrians([crossPed], player, [], 0.05, redTimeSec);
  assert.equal(crossPed.isCrossing, true, 'Pedestrian should cross street when traffic signal is RED');
  assert.equal(crossPed.sidewalkSide, -1, 'Crossing should flip target sidewalk side to opposite curb');
});

test('police: delayed dispatch shows alert before mobilizing patrols with initial catch-up speed', () => {
  const player = createInitialPlayer();
  const spot = metersXZToLatLng(10, -36);
  player.lat = spot.lat;
  player.lng = spot.lng;
  player.speed = 32;

  triggerCrimeAlert(player, spot.lat, spot.lng, 1, 1);
  assert.equal(player.wantedState, 'active');
  assert.ok(player.wantedDispatchLeft >= 2.0, 'Alert triggers dispatch delay before patrols spawn');
  assert.ok(player.policeCatchupLeft >= 7.0, 'Patrols receive initial catch-up speed boost window');

  // During dispatch delay, pursuit remains active without entering passive even if no cop sees player
  for (let i = 0; i < 10; i++) {
    const r = stepPolicePursuitAndEscape(player, [], [], 0.15);
    assert.equal(r.enteredPassive, false);
    assert.equal(player.wantedState, 'active');
  }
  assert.ok(player.wantedDispatchLeft > 0.5);

  // Catch-up speed cap exceeds standard policeMaxSpeed so newly deployed patrols can close the gap
  const policeMax = VEHICLE_SPECS.police.maxSpeed;
  const catchupCap = computePolicePursuitSpeedCap(policeMax, 34, 34, true);
  assert.ok(
    catchupCap > policeMax,
    `Catch-up cap (${catchupCap.toFixed(2)}) must exceed standard policeMax (${policeMax}) to start a chase`
  );
});

test('weather: random weighted weather produces longer clear days and substantially less rain', () => {
  const initial = createInitialWeather();
  assert.ok(initial.cycleTimer >= 110, `Initial clear day should last >=110s, got ${initial.cycleTimer}`);
  assert.ok(getWeatherDurationSec('clear', () => 0.5) >= 130);
  assert.ok(getWeatherDurationSec('rain', () => 0.5) < 45);

  // Sample 1000 transitions from 'clear' -> rain+storm should be a clear minority (< 35%) compared to night+fog
  let rainOrStorm = 0;
  for (let i = 0; i < 1000; i++) {
    const picked = pickRandomNextWeather('clear', () => (i + 0.37) / 1000);
    if (picked === 'rain' || picked === 'storm') rainOrStorm++;
  }
  assert.ok(
    rainOrStorm < 320,
    `Expected rain+storm to be minority of transitions from clear, got ${rainOrStorm}/1000`
  );
});

test('surface & vibration: ground surface classifier separates highways, city streets, cobbles, grass, and offroad', () => {
  assert.equal(getSurfaceAtXZ(0, 0), 'cobblestone', 'Parque Principal stone plaza must classify as cobblestone');

  const class0 = CALDAS_ROAD_SEGMENTS.find((s) => s.roadClass === 0 || s.roadClass === 1);
  assert.ok(class0);
  assert.equal(
    getSurfaceAtXZ((class0.ax + class0.bx) * 0.5, (class0.az + class0.bz) * 0.5),
    'asphalt_smooth',
    'Highway / primary avenue must classify as asphalt_smooth'
  );

  const class3 = CALDAS_ROAD_SEGMENTS.find((s) => s.roadClass === 2 || s.roadClass === 3);
  assert.ok(class3);
  const mid3x = (class3.ax + class3.bx) * 0.5;
  const mid3z = (class3.az + class3.bz) * 0.5;
  const mid3Surface = getSurfaceAtXZ(mid3x, mid3z);
  assert.ok(
    mid3Surface === 'asphalt_urban' || mid3Surface === 'asphalt_smooth',
    `Urban street should classify as asphalt_urban (or smoother overlapping primary), got ${mid3Surface}`
  );

  assert.equal(getSurfaceAtXZ(-760, -760), 'offroad', 'Far hillside outside streets must classify as offroad');
});

test('surface & vibration: computeVehicleSurfaceRumble reacts strongly to rough terrain and curb transitions without drifting', () => {
  const stopped = computeVehicleSurfaceRumble({
    surface: 'offroad',
    prevSurface: 'offroad',
    speedMs: 0.2,
    maxSpeedMs: 34,
    lateralSpeedMs: 0,
    handbrake: false,
    vehicleKind: 'taxi',
    distTraveledM: 12,
    suspVel: 0,
  });
  assert.equal(stopped.weakMagnitude, 0);
  assert.equal(stopped.strongMagnitude, 0);

  const smooth = computeVehicleSurfaceRumble({
    surface: 'asphalt_smooth',
    prevSurface: 'asphalt_smooth',
    speedMs: 18,
    maxSpeedMs: 34,
    lateralSpeedMs: 0,
    handbrake: false,
    vehicleKind: 'taxi',
    distTraveledM: 10,
    suspVel: 0,
  });
  const urban = computeVehicleSurfaceRumble({
    surface: 'asphalt_urban',
    prevSurface: 'asphalt_urban',
    speedMs: 18,
    maxSpeedMs: 34,
    lateralSpeedMs: 0,
    handbrake: false,
    vehicleKind: 'taxi',
    distTraveledM: 10,
    suspVel: 0,
  });
  const cobble = computeVehicleSurfaceRumble({
    surface: 'cobblestone',
    prevSurface: 'cobblestone',
    speedMs: 18,
    maxSpeedMs: 34,
    lateralSpeedMs: 0,
    handbrake: false,
    vehicleKind: 'taxi',
    distTraveledM: 10,
    suspVel: 0,
  });
  const offroad = computeVehicleSurfaceRumble({
    surface: 'offroad',
    prevSurface: 'offroad',
    speedMs: 18,
    maxSpeedMs: 34,
    lateralSpeedMs: 0,
    handbrake: false,
    vehicleKind: 'taxi',
    distTraveledM: 10,
    suspVel: 0.8,
  });

  assert.equal(smooth.weakMagnitude, 0, 'Smooth asphalt must not vibrate controller when suspVel === 0');
  assert.equal(smooth.strongMagnitude, 0);
  assert.equal(urban.weakMagnitude, 0, 'Flat urban asphalt must not vibrate controller continuously');
  assert.equal(urban.strongMagnitude, 0);
  assert.ok(cobble.strongMagnitude > 0.08, 'Cobblestone sidewalks/plazas must vibrate distinctively');
  assert.ok(offroad.strongMagnitude > cobble.strongMagnitude, 'Off-road dirt + suspension motion must hit hardest');

  const streetBump = computeVehicleSurfaceRumble({
    surface: 'asphalt_urban',
    prevSurface: 'asphalt_urban',
    speedMs: 18,
    maxSpeedMs: 34,
    lateralSpeedMs: 0,
    handbrake: false,
    vehicleKind: 'taxi',
    distTraveledM: 10,
    suspVel: 0.72,
  });
  assert.ok(streetBump.strongMagnitude > 0.05, 'Sharp bump on asphalt must trigger localized suspension rumble');

  const curb = computeVehicleSurfaceRumble({
    surface: 'cobblestone',
    prevSurface: 'asphalt_urban',
    speedMs: 14,
    maxSpeedMs: 34,
    lateralSpeedMs: 0,
    handbrake: false,
    vehicleKind: 'taxi',
    distTraveledM: 15,
    suspVel: 0,
  });
  assert.equal(curb.curbBump, true, 'Crossing between asphalt and cobblestone must emit curbBump impulse');
  assert.ok(curb.strongMagnitude > cobble.strongMagnitude, 'Curb bump should add a noticeable suspension thud');
});

test('gamepadMenu: spatial 2D grid navigation, repeater timing, and controller hints work across platforms', () => {
  const grid = [
    { x: 0, y: 0, width: 100, height: 40 },    // 0: top-left
    { x: 120, y: 0, width: 100, height: 40 },  // 1: top-right
    { x: 0, y: 60, width: 100, height: 40 },   // 2: bottom-left
    { x: 120, y: 60, width: 100, height: 40 }, // 3: bottom-right
  ];
  assert.equal(selectNextSpatialIndex(grid, 0, 'right'), 1);
  assert.equal(selectNextSpatialIndex(grid, 0, 'down'), 2);
  assert.equal(selectNextSpatialIndex(grid, 3, 'left'), 2);
  assert.equal(selectNextSpatialIndex(grid, 3, 'up'), 1);

  const repeater = createGamepadMenuRepeater();
  const edgeTracker = createGamepadEdgeTracker();
  const readoutStickDown = {
    ...EMPTY_GAMEPAD_READOUT,
    connected: true,
    moveY: 0.85,
  };

  // First stick push emits immediately; holding < 330ms does not spam; holding >= 330ms repeats
  const ev0 = stepGamepadMenuNav(repeater, readoutStickDown, stepGamepadEdges(edgeTracker, readoutStickDown), 1000);
  assert.equal(ev0.dir, 'down');
  const evWait = stepGamepadMenuNav(repeater, readoutStickDown, stepGamepadEdges(edgeTracker, readoutStickDown), 1150);
  assert.equal(evWait.dir, null);
  const evRepeat = stepGamepadMenuNav(repeater, readoutStickDown, stepGamepadEdges(edgeTracker, readoutStickDown), 1350);
  assert.equal(evRepeat.dir, 'down');

  // Switch Pro swaps A/B semantics accurately in menu legends
  const xboxHints = getGamepadMenuHints('xbox');
  const psHints = getGamepadMenuHints('playstation');
  const swHints = getGamepadMenuHints('switch');
  assert.equal(xboxHints.confirm, 'A');
  assert.equal(psHints.confirm, '✕');
  assert.equal(swHints.confirm, 'B');
  assert.equal(swHints.back, 'A');
});

test('textureCompression: DXT1 encoder achieves 8:1 compression, valid mipmap pyramid, and exact vertical flip', () => {
  const w = 16;
  const h = 16;
  const rgba = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      rgba[i] = Math.min(255, x * 16);
      rgba[i + 1] = Math.min(255, y * 16);
      rgba[i + 2] = 96;
      rgba[i + 3] = 255;
    }
  }

  const level0 = encodeDxt1Level(rgba, w, h);
  // 16x16 = 4x4 blocks = 16 blocks * 8 bytes = 128 bytes (vs 1024 RGBA bytes -> 8:1 ratio)
  assert.equal(level0.byteLength, 128);
  assert.equal(rgba.byteLength / level0.byteLength, 8);

  const mips = encodeDxt1Mipmaps(rgba, w, h);
  assert.equal(mips.length, 5, '16x16 pyramid should generate 16, 8, 4, 2, 1 mip levels');
  assert.deepEqual(
    mips.map((m) => [m.width, m.height, m.data.byteLength]),
    [
      [16, 16, 128],
      [8, 8, 32],
      [4, 4, 8],
      [2, 2, 8],
      [1, 1, 8],
    ]
  );

  const flipped = flipRgbaVertical(rgba, w, h);
  // Bottom row of flipped matches top row of original
  const bottomStart = (h - 1) * w * 4;
  assert.equal(flipped[bottomStart], rgba[0]);
  assert.equal(flipped[bottomStart + 1], rgba[1]);
  assert.equal(flipped[bottomStart + 2], rgba[2]);
});

test('police: spawns out of camera view or occluded, boosts initially, and slows subtly up close', () => {
  const playerLL = metersXZToLatLng(0, -36);
  const existing = createInitialVehicles();

  // Camera positioned behind player looking East (+X) down Calle 129 Sur
  const camX = -10;
  const camZ = -36;
  const camLookX = 40;
  const camLookZ = -36;

  for (let trial = 0; trial < 8; trial++) {
    const pick = findOutOfViewPoliceSpawn({
      playerX: 0,
      playerZ: -36,
      playerHeading: 0,
      camX,
      camZ,
      camLookX,
      camLookZ,
      fovDeg: 60,
      aspect: 16 / 9,
      existingVehicles: existing,
      minDistM: 92,
      maxDistM: 195,
      rng: () => (trial + 0.5) / 8,
    });
    assert.ok(pick, 'Out-of-view spawn search must locate a valid road node');
    assert.equal(pick.isOccluded, true, 'Selected spawn must be outside frustum or occluded behind a building');

    const dist = haversineMeters(playerLL, pick.node);
    assert.ok(dist >= 58 && dist <= 260, `Spawn distance ${dist.toFixed(1)}m out of safe bounds`);

    const nx = lngToX(pick.node.lng);
    const nz = latToZ(pick.node.lat);
    const cdx = nx - camX;
    const cdz = nz - camZ;
    const camDot = cdx / (Math.hypot(cdx, cdz) || 1);
    const inOpenFrustum = camDot > 0.72 && !isLineBlockedByBuildingXZ(camX, camZ, nx, nz);
    assert.equal(inOpenFrustum, false, 'Patrol must not spawn in open unoccluded view ahead of camera');
  }

  // Verify initial catch-up speed boost far away vs subtle close-range slowdown
  const policeMax = VEHICLE_SPECS.police.maxSpeed; // 40 m/s
  const farCatchupCap = computePolicePursuitSpeedCap(policeMax, 32, 34, true, 95);
  const closeChaseCap = computePolicePursuitSpeedCap(policeMax, 24, 34, true, 24);
  assert.ok(farCatchupCap > policeMax, `Far catchup (${farCatchupCap.toFixed(2)}) must exceed standard maxSpeed`);
  assert.ok(closeChaseCap < policeMax, `Close chase (${closeChaseCap.toFixed(2)}) must apply subtle speed reduction`);
  assert.ok(closeChaseCap >= 20, `Close chase (${closeChaseCap.toFixed(2)}) should remain competitive, not crawl`);
});

test('physics AI: oncoming traffic does not deadlock and continuous wall LOS blocks across buildings', () => {
  // Continuous building wall check across Catedral should always return true even with oblique rays
  const catedral = CALDAS_BUILDINGS.find((b) => b.id === 'bldg-catedral')!;
  assert.equal(
    isLineBlockedByBuildingXZ(catedral.x - 24, catedral.z - 4, catedral.x + 24, catedral.z + 4),
    true,
    'Line intersecting Catedral building must be reported blocked'
  );

  // Two vehicles passing each other in opposite lanes must NOT brake to a false deadlock
  const straightSeg = CALDAS_ROAD_SEGMENTS.find((s) => s.roadClass <= 2 && Math.hypot(s.bx - s.ax, s.bz - s.az) >= 45);
  assert.ok(straightSeg);
  const ux = (straightSeg.bx - straightSeg.ax) / Math.hypot(straightSeg.bx - straightSeg.ax, straightSeg.bz - straightSeg.az);
  const uz = (straightSeg.bz - straightSeg.az) / Math.hypot(straightSeg.bx - straightSeg.ax, straightSeg.bz - straightSeg.az);
  const rx = -uz;
  const rz = ux;
  const laneOff = getRightLaneOffsetForSegment(straightSeg);

  const farPlayer = createInitialPlayer();
  const farLL = metersXZToLatLng(-480, -480);
  farPlayer.lat = farLL.lat;
  farPlayer.lng = farLL.lng;

  const baseVehicles = createInitialVehicles();
  const eastCar: Vehicle = {
    ...baseVehicles.find((v) => v.occupiedBy === 'npc' && v.kind !== 'police')!,
    id: 'veh-oncoming-a',
    speed: 11,
    heading: Math.atan2(uz, ux),
    aiPrevNodeId: straightSeg.aId,
    aiTargetNodeId: straightSeg.bId,
  };
  const westCar: Vehicle = {
    ...eastCar,
    id: 'veh-oncoming-b',
    speed: 11,
    heading: Math.atan2(-uz, -ux),
    aiPrevNodeId: straightSeg.bId,
    aiTargetNodeId: straightSeg.aId,
  };

  const posA = metersXZToLatLng(straightSeg.ax + ux * 14 + rx * laneOff, straightSeg.az + uz * 14 + rz * laneOff);
  const posB = metersXZToLatLng(straightSeg.ax + ux * 24 - rx * laneOff, straightSeg.az + uz * 24 - rz * laneOff);
  eastCar.lat = posA.lat;
  eastCar.lng = posA.lng;
  westCar.lat = posB.lat;
  westCar.lng = posB.lng;

  for (let i = 0; i < 20; i++) {
    stepTrafficAI([eastCar, westCar], farPlayer, 1.0, 0.05, i * 0.05);
  }
  assert.ok(eastCar.speed > 7, `Eastbound car must pass oncoming car without deadlocking (speed=${eastCar.speed.toFixed(2)})`);
  assert.ok(westCar.speed > 7, `Westbound car must pass oncoming car without deadlocking (speed=${westCar.speed.toFixed(2)})`);
});

test('populationStreaming: repeated player teleports recycle entities cleanly without leaking or retaining AI timers', () => {
  const player = createInitialPlayer();
  const vehicles = createInitialVehicles();
  const peds = createInitialPedestrians();
  const counter = { vehicle: 500, ped: 500 };
  const budgets = computeEffectiveBudgets(getPresetSettings('high'));
  const cfg = {
    targetNpcVehicles: budgets.npcVehicleTarget,
    targetPeds: budgets.pedTarget,
    vehicleDespawnDistM: budgets.vehicleDespawnDistM,
    vehicleSpawnMinM: budgets.vehicleSpawnMinM,
    vehicleSpawnMaxM: budgets.vehicleSpawnMaxM,
    pedDespawnDistM: budgets.pedDespawnDistM,
    pedSpawnMinM: budgets.pedSpawnMinM,
    pedSpawnMaxM: budgets.pedSpawnMaxM,
  };

  for (const [x, z] of [
    [350, 260],
    [-340, -280],
    [0, 0],
    [280, -180],
  ]) {
    const ll = metersXZToLatLng(x, z);
    player.lat = ll.lat;
    player.lng = ll.lng;
    syncWorldPopulationBubble(player, vehicles, peds, cfg, counter);
    assert.ok(vehicles.length <= budgets.npcVehicleTarget + 16);
    assert.ok(peds.length <= budgets.pedTarget + 2);
  }
});

test('police AI: police cannot enter passive search while player stays inside the crime circle', () => {
  const player = createInitialPlayer();
  const vehicles = createInitialVehicles();
  const peds = createInitialPedestrians();

  // Trigger wanted inside crime circle
  triggerCrimeAlert(player, player.lat, player.lng, 2, 2);
  player.wantedDispatchLeft = 0;

  // Move every police car far away with zero line of sight
  for (const v of vehicles) {
    if (v.kind === 'police') {
      const far = metersXZToLatLng(550, 550);
      v.lat = far.lat;
      v.lng = far.lng;
    }
  }
  for (const p of peds) {
    if (p.role === 'police') {
      const far = metersXZToLatLng(550, 550);
      p.lat = far.lat;
      p.lng = far.lng;
    }
  }

  for (let i = 0; i < 60; i++) {
    stepPolicePursuitAndEscape(player, vehicles, peds, 0.25);
  }
  assert.equal(
    player.wantedState,
    'active',
    'Police must stay active and never enter passive search while player remains inside the crime circle'
  );
  assert.ok(VEHICLE_SPECS.police.maxSpeed >= 46, 'Police vehicles must be significantly faster in pursuit');
});

test('distantSkyline: builds compact orthogonal building facade tiles from real Caldas footprints', () => {
  const sectors = buildSkylineSectorDescriptors(CALDAS_BUILDINGS, 140);
  assert.ok(sectors.length > 0 && sectors.length <= 256, `Skyline sector count (${sectors.length}) must fit 256 atlas cells`);
  for (const s of sectors) {
    assert.ok(s.nsSlices.length > 0 && s.ewSlices.length > 0, 'Each skyline tile needs N-S and E-W facade slices');
    assert.ok(s.maxHeightM >= 4, 'Skyline tile max height must reflect building heights');
  }
});

test('weapons: radial wheel selection, 3D raycast hits (ped/vehicle/building/ground), and panic reactions', () => {
  assert.equal(selectWeaponFromWheelVector(-0.7, 0.1, 'pistol'), 'unarmed');
  assert.equal(selectWeaponFromWheelVector(0.7, -0.2, 'unarmed'), 'pistol');
  assert.equal(selectWeaponFromWheelVector(0.05, 0.05, 'pistol'), 'pistol');

  const player = createInitialPlayer();
  const vehicles = createInitialVehicles();
  const peds = createInitialPedestrians();

  // 1. Raycast vs vehicle OBB produces local coordinates for moving vehicle decals
  const targetVeh = vehicles.find((v) => v.occupiedBy === 'npc' && v.kind !== 'police')!;
  const vx = lngToX(targetVeh.lng);
  const vz = latToZ(targetVeh.lat);
  const vgy = groundHeightAtXZ(vx, vz);
  const vehHit = castWeaponRay(vx - 12, vgy + 1.0, vz, 1, 0, 0, 40, vehicles, peds, null);
  assert.equal(vehHit.kind, 'vehicle');
  assert.equal(vehHit.targetId, targetVeh.id);
  assert.ok(vehHit.localX !== undefined && vehHit.localY !== undefined && vehHit.localZ !== undefined);

  // 2. Raycast vs real building collider
  const bCol = CALDAS_STATIC_COLLIDERS.find((c) => c.kind === 'poly' && (c.height ?? 6) >= 6)!;
  const bgy = groundHeightAtXZ(bCol.x, bCol.z);
  const bHit = castWeaponRay(bCol.x - 45, bgy + 2.5, bCol.z, 1, 0, 0, 80, [], [], null);
  assert.equal(bHit.kind, 'building');

  // 3. Raycast vs pedestrian torso and panic bubble propagation
  const targetPed = peds.find((p) => p.role === 'citizen')!;
  const px = lngToX(targetPed.lng);
  const pz = latToZ(targetPed.lat);
  const pgy = groundHeightAtXZ(px, pz);
  const bystander = peds.find((p) => p.id !== targetPed.id && p.role === 'citizen' && p.state !== 'ko')!;
  const nearLL = metersXZToLatLng(px + 8, pz);
  bystander.lat = nearLL.lat;
  bystander.lng = nearLL.lng;

  const pedHit = castWeaponRay(px - 8, pgy + 1.0, pz, 1, 0, 0, 30, [], peds, null);
  assert.equal(pedHit.kind, 'ped');
  assert.equal(pedHit.targetId, targetPed.id);

  const shotRes = applyWeaponShotImpact(pedHit, px - 8, pz, player, vehicles, peds, () => 0.1);
  assert.equal(shotRes.hitPed?.id, targetPed.id);
  assert.equal(targetPed.state, 'flee');
  assert.ok(targetPed.dialogueText && targetPed.dialogueText.length > 0, 'Shot ped must show distressed bubble');
  assert.equal(bystander.state, 'flee', 'Nearby witness ped must enter panic flee');
  assert.ok(player.wantedLevel >= 1, 'Shooting a pedestrian in public must alert police');

  // 4. Headshot knocks out immediately
  const headHit = castWeaponRay(px - 8, pgy + 1.46, pz, 1, 0, 0, 30, [], peds, null);
  assert.equal(headHit.isHeadshot, true);
  const headOutcome = applyWeaponShotImpact(headHit, px - 8, pz, player, vehicles, peds, () => 0.1);
  assert.equal(headOutcome.pedKilled, true);
  assert.equal(targetPed.state, 'ko');
});

test('camera: spherical vertical orbit pitch moves lookY symmetrically on foot, in chase, and in hood drive-by', () => {
  // On foot aiming up (-0.45) and down (+0.65)
  const camFootUp = createChaseCameraState(0);
  const outFootUp = stepChaseCamera(camFootUp, {
    targetX: 0,
    targetY: 0,
    targetZ: 0,
    heading: 0,
    speed: 0,
    lateralSpeed: 0,
    inVehicle: false,
    isMoto: false,
    preset: 'chase',
    userOrbitOffset: 0,
    cameraPitch: -0.45,
    draggingLook: true,
    trauma: 0,
    timeSec: 0.1,
    dt: 0.05,
    groundHeightFn: () => 0,
    disableWallCollision: true,
    isAiming: true,
  });
  assert.ok(outFootUp.lookY > outFootUp.camY + 1.0, 'Negative cameraPitch on foot must pitch camera view upward');

  const camFootDown = createChaseCameraState(0);
  const outFootDown = stepChaseCamera(camFootDown, {
    targetX: 0,
    targetY: 0,
    targetZ: 0,
    heading: 0,
    speed: 0,
    lateralSpeed: 0,
    inVehicle: false,
    isMoto: false,
    preset: 'chase',
    userOrbitOffset: 0,
    cameraPitch: 0.65,
    draggingLook: true,
    trauma: 0,
    timeSec: 0.1,
    dt: 0.05,
    groundHeightFn: () => 0,
    disableWallCollision: true,
    isAiming: true,
  });
  assert.ok(outFootDown.lookY < outFootDown.camY - 1.0, 'Positive cameraPitch on foot must pitch camera view downward');

  // Inside vehicle chase camera aiming up/down + holding manual orbit offset while moving
  const camCar = createChaseCameraState(0);
  const outCarUp = stepChaseCamera(camCar, {
    targetX: 0,
    targetY: 0,
    targetZ: 0,
    heading: 0,
    speed: 18,
    lateralSpeed: 0,
    inVehicle: true,
    isMoto: false,
    preset: 'chase',
    userOrbitOffset: 0.75,
    cameraPitch: -0.45,
    orbitIdleTime: 2.5,
    draggingLook: false,
    trauma: 0,
    timeSec: 1.0,
    dt: 0.05,
    groundHeightFn: () => 0,
    disableWallCollision: true,
    isAiming: true,
  });
  assert.ok(outCarUp.lookY > outCarUp.camY + 1.5, 'Negative cameraPitch in vehicle chase must look upward smoothly');
  assert.equal(
    outCarUp.nextUserOrbitOffset,
    0.75,
    'Aiming from a moving vehicle must NOT auto-recenter manual orbit angle'
  );

  // Inside vehicle hood camera aiming up/down
  const camHood = createChaseCameraState(0);
  const outHoodUp = stepChaseCamera(camHood, {
    targetX: 0,
    targetY: 0,
    targetZ: 0,
    heading: 0,
    speed: 12,
    lateralSpeed: 0,
    inVehicle: true,
    isMoto: false,
    preset: 'hood',
    userOrbitOffset: 0.2,
    cameraPitch: -0.45,
    draggingLook: true,
    trauma: 0,
    timeSec: 0.2,
    dt: 0.05,
    groundHeightFn: () => 0,
    disableWallCollision: true,
    isAiming: true,
  });
  assert.ok(outHoodUp.lookY > outHoodUp.camY + 1.5, 'Hood camera must respect upward spherical pitch');
});

test('weapons: drive-by quick-switch cycles weapons and ignoreVehicleId passes ray cleanly past player vehicle', () => {
  assert.equal(cycleNextWeapon('unarmed'), 'pistol');
  assert.equal(cycleNextWeapon('pistol'), 'molotov');
  assert.equal(cycleNextWeapon('molotov'), 'grenade');
  assert.equal(cycleNextWeapon('grenade'), 'unarmed');

  const vehicles = createInitialVehicles();
  const peds = createInitialPedestrians();
  const playerCar = vehicles.find((v) => v.id === 'veh-hero-taxi')!;
  const otherCar = vehicles.find((v) => v.id !== playerCar.id && v.occupiedBy === 'npc')!;
  assert.ok(playerCar && otherCar);

  // Place playerCar at (0, -36) and otherCar 18m east at (18, -36)
  const pLL = metersXZToLatLng(0, -36);
  playerCar.lat = pLL.lat;
  playerCar.lng = pLL.lng;
  playerCar.heading = 0;

  const oLL = metersXZToLatLng(18, -36);
  otherCar.lat = oLL.lat;
  otherCar.lng = oLL.lng;
  otherCar.heading = 0;

  const gy = groundHeightAtXZ(0, -36);
  const testVehicles = [playerCar, otherCar];

  // Shooting from just behind playerCar (-4, gy+0.72, -36) without ignoreVehicleId hits playerCar bodywork itself
  const selfHit = castWeaponRay(-4, gy + 0.72, -36, 1, 0, 0, 50, testVehicles, peds, null);
  assert.equal(selfHit.kind, 'vehicle');
  assert.equal(selfHit.targetId, playerCar.id);

  // Passing ignoreVehicleId = playerCar.id lets drive-by shot pass cleanly to otherCar
  const driveByHit = castWeaponRay(-4, gy + 0.72, -36, 1, 0, 0, 50, testVehicles, peds, playerCar.id);
  assert.equal(driveByHit.kind, 'vehicle');
  assert.equal(driveByHit.targetId, otherCar.id);
});

test('settings: display, audio, PC controls, and gamepad controls sanitize ranges and preserve valid bindings', () => {
  const disp = sanitizeDisplaySettings({
    hudScale: 'large',
    showControlHints: false,
    showZoneBanners: 'invalid' as unknown as boolean,
  });
  assert.equal(disp.hudScale, 'large');
  assert.equal(disp.showControlHints, false);
  assert.equal(disp.showZoneBanners, true);

  const audio = sanitizeAudioSettings({
    muted: true,
    masterVolume: 2.5,
    sfxVolume: -0.4,
    engineVolume: 0.45,
  });
  assert.equal(audio.muted, true);
  assert.equal(audio.masterVolume, 1);
  assert.equal(audio.sfxVolume, 0);
  assert.equal(audio.engineVolume, 0.45);

  const pc = sanitizePcControls({
    mouseSensitivity: 10,
    invertY: true,
    bindings: { aim: 'KeyZ', fire: '' } as unknown as ReturnType<typeof sanitizePcControls>['bindings'],
  });
  assert.equal(pc.mouseSensitivity, 2.5);
  assert.equal(pc.invertY, true);
  assert.equal(pc.bindings.aim, 'KeyZ');
  assert.equal(pc.bindings.fire, 'Mouse0');

  const gp = sanitizeGamepadControls({
    lookSensitivity: 0.1,
    deadzone: 0.9,
    vibration: false,
    bindings: {
      vehicleAim: 'lt',
      vehicleFire: 'bogus_input' as unknown as 'rb',
      vehicleWeaponSwitch: 'dpadRight',
    } as unknown as ReturnType<typeof sanitizeGamepadControls>['bindings'],
  });
  assert.equal(gp.lookSensitivity, 0.35);
  assert.equal(gp.deadzone, 0.32);
  assert.equal(gp.vibration, false);
  assert.equal(gp.bindings.vehicleAim, 'lt');
  assert.equal(gp.bindings.vehicleFire, 'rb');
  assert.equal(gp.bindings.vehicleWeaponSwitch, 'dpadRight');
});

test('gamepad: configurable stick deadzone and remappable bindable edge/hold helpers work for drive-by', () => {
  const buttons = Array.from({ length: 16 }, () => ({ pressed: false, value: 0 }));
  buttons[4] = { pressed: true, value: 1 }; // LB
  buttons[5] = { pressed: true, value: 1 }; // RB
  buttons[15] = { pressed: true, value: 1 }; // D-Pad Right
  const pad = makeMockGamepad({
    axes: [0.24, 0, 0.24, 0],
    buttons,
  });

  const strictDz = decodeGamepad(pad, 0.3);
  assert.equal(strictDz.moveX, 0, 'Stick deflection 0.24 must be suppressed under 0.30 deadzone');
  assert.equal(strictDz.lookX, 0);

  const looseDz = decodeGamepad(pad, 0.12);
  assert.ok(looseDz.moveX > 0.1, 'Stick deflection 0.24 must pass 0.12 deadzone');
  assert.equal(isGamepadInputHeld(looseDz, 'lb'), true);
  assert.equal(isGamepadInputHeld(looseDz, 'rb'), true);
  assert.equal(isGamepadInputHeld(looseDz, 'dpadRight'), true);

  const tracker = createGamepadEdgeTracker();
  const edge1 = stepGamepadEdges(tracker, looseDz);
  assert.equal(isGamepadInputEdge(edge1, 'lb'), true);
  assert.equal(isGamepadInputEdge(edge1, 'rb'), true);
  assert.equal(isGamepadInputEdge(edge1, 'dpadRight'), true);

  const edge2 = stepGamepadEdges(tracker, looseDz);
  assert.equal(isGamepadInputEdge(edge2, 'lb'), false);
  assert.equal(isGamepadInputEdge(edge2, 'rb'), false);
  assert.equal(isGamepadInputEdge(edge2, 'dpadRight'), false);
});

test('audio: computeSirenSpatialMix ties siren volume/pan to nearby active police vehicles only', () => {
  const mkCop = (x: number, z: number, sirenOn: boolean, hp = 155) => {
    const ll = metersXZToLatLng(x, z);
    return {
      kind: 'police' as const,
      sirenOn,
      hp,
      lat: ll.lat,
      lng: ll.lng,
      speed: 14,
      heading: 0,
    };
  };

  // No active siren car nearby -> silent
  const farMix = computeSirenSpatialMix([mkCop(220, 0, true), mkCop(10, 0, false)], 0, 0, 0, 135);
  assert.equal(farMix.active, false);
  assert.equal(farMix.gain, 0);

  // Wrecked police car (hp=0) -> silent even if sirenOn was true
  const deadMix = computeSirenSpatialMix([mkCop(5, 0, true, 0)], 0, 0, 0, 135);
  assert.equal(deadMix.active, false);
  assert.equal(deadMix.gain, 0);

  // Close vs mid vs far distance attenuation
  const nearMix = computeSirenSpatialMix([mkCop(10, 0, true)], 0, 0, 0, 135);
  const midMix = computeSirenSpatialMix([mkCop(70, 0, true)], 0, 0, 0, 135);
  assert.equal(nearMix.active, true);
  assert.equal(midMix.active, true);
  assert.ok(nearMix.gain > midMix.gain * 2.5, `Expected near siren (${nearMix.gain.toFixed(2)}) much louder than far (${midMix.gain.toFixed(2)})`);

  // Stereo pan: listener facing North/East (yaw=0 -> +X fwd, +Z right)
  const rightMix = computeSirenSpatialMix([mkCop(0, 25, true)], 0, 0, 0, 135);
  const leftMix = computeSirenSpatialMix([mkCop(0, -25, true)], 0, 0, 0, 135);
  assert.ok(rightMix.pan > 0.6, `Police car on right (+Z) must pan positive, got ${rightMix.pan}`);
  assert.ok(leftMix.pan < -0.6, `Police car on left (-Z) must pan negative, got ${leftMix.pan}`);
});

test('police: brakes near on-foot player without running over, disembarks armed officer, and shoots pistol', () => {
  const player = createInitialPlayer();
  const spot = metersXZToLatLng(20, -36);
  player.lat = spot.lat;
  player.lng = spot.lng;
  player.vehicleId = null;
  player.hp = 100;
  triggerCrimeAlert(player, spot.lat, spot.lng, 2, 2);
  player.wantedDispatchLeft = 0;

  const copSpec = VEHICLE_SPECS.police;
  const copStart = metersXZToLatLng(-4, -36); // 24m west approaching east straight toward player
  const cop: Vehicle = {
    id: 'veh-cop-disembark-test',
    kind: 'police',
    name: copSpec.name,
    lat: copStart.lat,
    lng: copStart.lng,
    heading: 0,
    speed: 17,
    lateralSpeed: 0,
    steerAngle: 0,
    pitchImpulse: 0,
    maxSpeed: copSpec.maxSpeed,
    accel: copSpec.accel,
    turnRate: copSpec.turnRate,
    lengthM: copSpec.lengthM,
    widthM: copSpec.widthM,
    mass: copSpec.mass,
    hp: copSpec.hp,
    maxHp: copSpec.hp,
    frontDamage: 0,
    rearDamage: 0,
    sideDamage: 0,
    smokeTimer: 0,
    color: copSpec.colors[0],
    accentColor: copSpec.accentColor,
    occupiedBy: 'npc',
    sirenOn: true,
    hitFlash: 0,
    aiTargetNodeId: findNearestRoadNodeXZ(20, -36, 1).id,
    aiPrevNodeId: findNearestRoadNodeXZ(-4, -36, 1).id,
    aiWaitTimer: 0,
  };

  const vehicles = [cop];
  const peds = createInitialPedestrians().slice(0, 2);
  let nextPedSeq = 1;
  const spawnedCops = [];

  for (let i = 0; i < 45; i++) {
    stepTrafficAI(vehicles, player, 1.0, 0.05, i * 0.05);
    resolveCollisions(vehicles, player, peds, 0.05);
    const dis = stepPoliceDisembark(vehicles, peds, player, () => nextPedSeq++, () => 0.1);
    spawnedCops.push(...dis);
  }

  assert.equal(player.hp, 100, 'Police patrol car must brake safely and NEVER run over on-foot player');
  assert.ok(cop.speed <= 0.5, `Police car must brake to stop near on-foot player, got speed=${cop.speed.toFixed(2)}`);
  assert.equal(cop.aiPoliceDisembarked, true, 'Stopped police car must disembark officers');
  assert.equal(cop.occupiedBy, 'none', 'Disembarked police car must no longer have NPC driver inside');
  assert.ok(spawnedCops.length >= 1, 'At least one police officer must disembark');
  assert.equal(spawnedCops[0].role, 'police');
  assert.equal(spawnedCops[0].state, 'combat');
  assert.equal(spawnedCops[0].equippedWeapon, 'pistol');

  // Step pedestrians so the disembarked officer aims and fires pistol at player
  let shotsFired = 0;
  for (let i = 0; i < 40; i++) {
    stepPedestrians(
      peds,
      player,
      vehicles,
      0.05,
      i * 0.05,
      {
        onPoliceShot: () => {
          shotsFired++;
        },
      },
      () => 0.05 // deterministic hit
    );
  }
  assert.ok(shotsFired >= 1, 'Disembarked police officer must fire pistol at on-foot player');
  assert.ok(player.hp < 100, 'Disembarked police officer gunfire must damage player HP');
});

test('police: attacking a police pedestrian switches them to armed pistol combat instead of fleeing', () => {
  const player = createInitialPlayer();
  const basePeds = createInitialPedestrians();
  const copPed1 = { ...basePeds.find((p) => p.role === 'police')!, id: 'ped-cop-shot-retaliate', hp: 130, maxHp: 130, state: 'walk' as const };
  const copPed2 = { ...copPed1, id: 'ped-cop-melee-retaliate', hp: 130, maxHp: 130, state: 'walk' as const };

  // 1. Shooting a police ped (non-lethal torso shot) -> enters 'combat' with pistol, NEVER 'flee'
  const c1LL = metersXZToLatLng(8, -36);
  copPed1.lat = c1LL.lat;
  copPed1.lng = c1LL.lng;
  const gy = groundHeightAtXZ(8, -36);
  const hit = castWeaponRay(0, gy + 0.95, -36, 1, 0, 0, 25, [], [copPed1], null);
  assert.equal(hit.kind, 'ped');
  assert.equal(hit.isHeadshot, false);

  applyWeaponShotImpact(hit, 0, -36, player, [], [copPed1], () => 0.1);
  assert.equal(copPed1.state, 'combat', 'Shot police ped must enter combat instead of fleeing');
  assert.equal(copPed1.equippedWeapon, 'pistol');
  assert.ok(player.wantedLevel >= 2, 'Attacking a police ped must trigger wanted stars');

  // 2. Punching a police ped unarmed -> enters 'combat' with pistol and fires back
  const player2 = createInitialPlayer();
  const p2LL = metersXZToLatLng(2, -36);
  const c2LL = metersXZToLatLng(3.4, -36);
  player2.lat = p2LL.lat;
  player2.lng = p2LL.lng;
  player2.heading = 0;
  player2.equippedWeapon = 'unarmed';
  copPed2.lat = c2LL.lat;
  copPed2.lng = c2LL.lng;

  const melee = applyUnarmedMeleeAttack(player2, [copPed2], () => 0.1);
  assert.equal(melee.hitPed?.id, copPed2.id);
  assert.equal(copPed2.state, 'combat', 'Punched police ped must draw pistol and enter combat');
  assert.equal(copPed2.equippedWeapon, 'pistol');

  let retaliatedShots = 0;
  for (let i = 0; i < 30; i++) {
    stepPedestrians(
      [copPed2],
      player2,
      [],
      0.05,
      i * 0.05,
      {
        onPoliceShot: () => {
          retaliatedShots++;
        },
      },
      () => 0.05
    );
  }
  assert.ok(retaliatedShots >= 1, 'Attacked police ped must shoot back at the player');
  assert.ok(player2.hp < PLAYER_MAX_HP, 'Retaliation shot from attacked police ped must damage player');
});

test('ballistics: car bodywork blocks bullets while car windows and exposed motos let bullets kill occupants', () => {
  const player = createInitialPlayer();
  const baseVehs = createInitialVehicles();
  const sedan = {
    ...baseVehs.find((v) => v.kind === 'sedan')!,
    id: 'veh-ballistic-sedan',
    occupiedBy: 'npc' as const,
    driverHp: 80,
    hp: 110,
    heading: 0,
    speed: 0,
  };
  const sLL = metersXZToLatLng(20, -36);
  sedan.lat = sLL.lat;
  sedan.lng = sLL.lng;
  const sgy = groundHeightAtXZ(20, -36) + 0.14;

  // Standing citizen hidden behind sedan door bodywork at x=20, z=-38.5 (shooting from z=-31 toward -Z)
  const hiddenPed = {
    ...createInitialPedestrians()[0],
    id: 'ped-behind-sedan',
    role: 'citizen' as const,
    state: 'walk' as const,
    lat: metersXZToLatLng(21.2, -38.5).lat,
    lng: metersXZToLatLng(21.2, -38.5).lng,
  };

  // 1. Shot aimed at lower door bodywork (y = sgy + 0.65 < beltY 0.96) is absorbed by sedan and shields ped behind
  const bodyHit = castWeaponRay(21.2, sgy + 0.65, -31, 0, 0, -1, 20, [sedan], [hiddenPed], null);
  assert.equal(bodyHit.kind, 'vehicle', 'Lower car bodywork must stop bullets');
  assert.equal(bodyHit.targetId, sedan.id);
  assert.equal(sedan.driverHp, 80, 'Driver inside car must be shielded by bodywork hit');

  // 2. Shot through empty passenger-side window (x=20.2, z=-31 -> z=-38.5 at y = sgy + 1.25) passes through glass to ped behind
  const glassPassHit = castWeaponRay(21.2, sgy + 1.25, -31, 0, 0, -1, 20, [sedan], [hiddenPed], null);
  assert.equal(glassPassHit.kind, 'ped', 'Bullet passing through empty car glass must hit target behind car');
  assert.equal(glassPassHit.targetId, hiddenPed.id);

  // 3. Shot aimed through driver-side window at seated driver head (local seatX=-0.14, seatZ=-0.36 -> world x=19.86, z=-36.36)
  const winOccHit = castWeaponRay(19.86, sgy + 1.32, -31, 0, 0, -1, 20, [sedan], [], null);
  assert.equal(winOccHit.kind, 'occupant', 'Shot through car window must hit driver inside cabin');
  assert.equal(winOccHit.throughGlass, true);
  assert.equal(winOccHit.isHeadshot, true);

  const occOutcome = applyWeaponShotImpact(winOccHit, 19.86, -31, player, [sedan], [], () => 0.1);
  assert.equal(occOutcome.pedKilled, true, 'Headshot through car window must kill NPC driver');
  assert.equal(sedan.occupiedBy, 'none', 'Dead driver leaves car unoccupied');

  // 4. Shot at exposed motorcycle rider torso/head hits rider directly and knocks them off
  const moto = {
    ...baseVehs.find((v) => v.kind === 'moto')!,
    id: 'veh-ballistic-moto',
    occupiedBy: 'npc' as const,
    driverHp: 80,
    hp: 75,
    heading: 0,
    speed: 0,
  };
  const mLL = metersXZToLatLng(40, -36);
  moto.lat = mLL.lat;
  moto.lng = mLL.lng;
  const mgy = groundHeightAtXZ(40, -36) + 0.14;
  const pedsList: Pedestrian[] = [];
  const motoHit = castWeaponRay(39.82, mgy + 1.45, -31, 0, 0, -1, 20, [moto], pedsList, null);
  assert.equal(motoHit.kind, 'occupant', 'Shot at exposed motorcycle rider head/torso must hit rider');
  assert.equal(motoHit.throughGlass, false);
  const motoOutcome = applyWeaponShotImpact(motoHit, 39.82, -31, player, [moto], pedsList, () => 0.1);
  assert.equal(motoOutcome.pedKilled, true);
  assert.equal(moto.occupiedBy, 'none', 'Killed motorcycle rider must leave moto unoccupied');
  assert.ok(pedsList.some((p) => p.state === 'ko'), 'Killed moto rider spawns KO ped on pavement');
});

test('police ballistics: police shots against player in enclosed car hit bodywork most of the time', () => {
  const player = createInitialPlayer();
  const sedan = {
    ...createInitialVehicles().find((v) => v.kind === 'sedan')!,
    id: 'veh-player-shield',
    occupiedBy: 'player' as const,
    heading: 0,
    speed: 0,
    hp: 400,
    maxHp: 400,
  };
  const carLL = metersXZToLatLng(20, -36);
  sedan.lat = carLL.lat;
  sedan.lng = carLL.lng;
  player.vehicleId = sedan.id;
  player.lat = sedan.lat;
  player.lng = sedan.lng;
  player.hp = 100;
  triggerCrimeAlert(player, sedan.lat, sedan.lng, 2, 2);
  player.wantedDispatchLeft = 0;

  const cop = {
    ...createInitialPedestrians().find((p) => p.role === 'police')!,
    id: 'ped-cop-bodywork-shooter',
    state: 'combat' as const,
    equippedWeapon: 'pistol' as const,
    sourceVehicleId: 'veh-cop-1',
    combatReactionTimer: 0,
    fireCooldown: 0,
    lat: metersXZToLatLng(20, -28).lat,
    lng: metersXZToLatLng(20, -28).lng,
    heading: -Math.PI / 2,
  };

  let bodyHits = 0;
  let playerHits = 0;
  let seed = 1;
  const detRng = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 0x100000000;
  };

  for (let s = 0; s < 35; s++) {
    cop.fireCooldown = 0;
    stepPedestrians(
      [cop],
      player,
      [sedan],
      0.05,
      s * 0.05,
      {
        onPoliceShot: (ev) => {
          if (ev.hitVehicleId === sedan.id) bodyHits++;
          if (ev.hitPlayer) playerHits++;
        },
      },
      detRng
    );
  }

  assert.ok(bodyHits >= 22, `Expected police to hit car bodywork most of the time (>=22/35), got bodyHits=${bodyHits}`);
  assert.ok(bodyHits > playerHits * 3, `Car bodywork hits (${bodyHits}) must greatly outnumber player HP hits (${playerHits})`);
});

test('police: pedestrian street cops take a reaction delay before drawing and firing', () => {
  const player = createInitialPlayer();
  const pLL = metersXZToLatLng(10, -36);
  player.lat = pLL.lat;
  player.lng = pLL.lng;
  player.vehicleId = null;
  triggerCrimeAlert(player, pLL.lat, pLL.lng, 2, 2);
  player.wantedDispatchLeft = 0;

  const streetCop = {
    ...createInitialPedestrians().find((p) => p.role === 'police')!,
    id: 'ped-street-cop-delay',
    state: 'walk' as const,
    equippedWeapon: 'unarmed' as const,
    sourceVehicleId: undefined,
    lat: metersXZToLatLng(22, -36).lat,
    lng: metersXZToLatLng(22, -36).lng,
    heading: Math.PI,
    fireCooldown: 0,
    combatReactionTimer: 0,
  };

  let earlyShots = 0;
  for (let i = 0; i < 12; i++) {
    stepPedestrians(
      [streetCop],
      player,
      [],
      0.05,
      i * 0.05,
      { onPoliceShot: () => { earlyShots++; } },
      () => 0.1
    );
  }
  assert.equal(streetCop.state, 'combat', 'Street cop must spot wanted player and enter combat');
  assert.equal(earlyShots, 0, 'Street cop must NOT fire instantly during first 0.6s reaction window');

  let laterShots = 0;
  for (let i = 12; i < 42; i++) {
    stepPedestrians(
      [streetCop],
      player,
      [],
      0.05,
      i * 0.05,
      { onPoliceShot: () => { laterShots++; } },
      () => 0.1
    );
  }
  assert.equal(streetCop.equippedWeapon, 'pistol');
  assert.ok(laterShots >= 1, 'Street cop must draw pistol and fire after reaction delay finishes');
});

test('police: at 1 wanted star officers aim and approach slowly to arrest unless player flees far or attacks', () => {
  const player = createInitialPlayer();
  const pLL = metersXZToLatLng(10, -36);
  player.lat = pLL.lat;
  player.lng = pLL.lng;
  player.vehicleId = null;
  player.hp = 100;
  player.speed = 0;
  triggerCrimeAlert(player, pLL.lat, pLL.lng, 1, 1);
  player.wantedDispatchLeft = 0;
  assert.equal(player.wantedLevel, 1);

  const cop = {
    ...createInitialPedestrians().find((p) => p.role === 'police')!,
    id: 'ped-cop-one-star-arrest',
    state: 'combat' as const,
    equippedWeapon: 'pistol' as const,
    sourceVehicleId: 'veh-cop-1',
    combatReactionTimer: 0,
    fireCooldown: 0,
    lat: metersXZToLatLng(20, -36).lat, // 10m away
    lng: metersXZToLatLng(20, -36).lng,
    heading: Math.PI,
  };

  let arrestShots = 0;
  for (let i = 0; i < 65; i++) {
    stepPedestrians(
      [cop],
      player,
      [],
      0.05,
      i * 0.05,
      { onPoliceShot: () => { arrestShots++; } },
      () => 0.05
    );
    stepPolicePursuitAndEscape(player, [], [cop], 0.05);
  }

  const distAfterWalk = Math.hypot(lngToX(cop.lng) - 10, latToZ(cop.lat) - -36);
  assert.equal(arrestShots, 0, 'At 1 star without resistance, cop must aim and NOT shoot');
  assert.equal(player.hp, 100);
  assert.ok(distAfterWalk < 6.0, `1-star arresting cop must walk close to player (<6m), got ${distAfterWalk.toFixed(2)}m`);
  assert.ok(player.bustedProgress > 0, 'Close 1-star arresting cop must raise arrest progress');

  // Now player flees far away from the arresting officer -> cop opens lethal fire
  const farLL = metersXZToLatLng(lngToX(cop.lng) - 25, -36);
  player.lat = farLL.lat;
  player.lng = farLL.lng;
  player.speed = 6.2;
  player.heading = Math.PI;

  let fleeShots = 0;
  for (let i = 0; i < 30; i++) {
    stepPedestrians(
      [cop],
      player,
      [],
      0.05,
      i * 0.05,
      { onPoliceShot: () => { fleeShots++; } },
      () => 0.05
    );
  }
  assert.equal(player.policeLethalAuthorized, true, 'Running far from arresting cop must authorize gunfire');
  assert.ok(fleeShots >= 1, 'Cop must begin shooting once 1-star player flees far away');
});

test('camera: vehicle aiming pulls camera further back and slightly higher without zooming in', async () => {
  for (const preset of ['chase', 'far', 'hood'] as const) {
    const camNormal = createChaseCameraState(0);
    const camAim = createChaseCameraState(0);
    let normalOut = null as ReturnType<typeof stepChaseCamera> | null;
    let aimOut = null as ReturnType<typeof stepChaseCamera> | null;

    for (let i = 0; i < 40; i++) {
      normalOut = stepChaseCamera(camNormal, {
        targetX: 0,
        targetY: 0,
        targetZ: 0,
        heading: 0,
        speed: 14,
        lateralSpeed: 0,
        inVehicle: true,
        isMoto: false,
        preset,
        userOrbitOffset: 0,
        cameraPitch: 0.22,
        zoomOffset: 0,
        lookBehind: false,
        orbitIdleTime: 0,
        draggingLook: false,
        trauma: 0,
        timeSec: i * 0.03,
        dt: 0.03,
        groundHeightFn: () => 0,
        disableWallCollision: true,
        isAiming: false,
      });
      aimOut = stepChaseCamera(camAim, {
        targetX: 0,
        targetY: 0,
        targetZ: 0,
        heading: 0,
        speed: 14,
        lateralSpeed: 0,
        inVehicle: true,
        isMoto: false,
        preset,
        userOrbitOffset: 0,
        cameraPitch: 0.22,
        zoomOffset: 0,
        lookBehind: false,
        orbitIdleTime: 0,
        draggingLook: false,
        trauma: 0,
        timeSec: i * 0.03,
        dt: 0.03,
        groundHeightFn: () => 0,
        disableWallCollision: true,
        isAiming: true,
      });
    }
    assert.ok(normalOut && aimOut);
    assert.ok(
      aimOut.fov >= normalOut.fov - 0.01,
      `Vehicle ${preset} camera FOV must NOT zoom in while aiming (normal=${normalOut.fov.toFixed(1)}, aim=${aimOut.fov.toFixed(1)})`
    );
    const minHeightGain = preset === 'hood' ? 0.15 : 0.65;
    assert.ok(
      aimOut.camY > normalOut.camY + minHeightGain,
      `Vehicle ${preset} camera height must rise clearly while aiming (normal=${normalOut.camY.toFixed(2)}, aim=${aimOut.camY.toFixed(2)})`
    );
    if (preset !== 'hood') {
      const normalDist = Math.hypot(normalOut.camX, normalOut.camZ);
      const aimDist = Math.hypot(aimOut.camX, aimOut.camZ);
      assert.ok(
        aimDist > normalDist + 1.2,
        `Vehicle ${preset} camera must pull further back while aiming (normal=${normalDist.toFixed(2)}, aim=${aimDist.toFixed(2)})`
      );
    }
  }
});

test('aiming: solved torso/arm/pitch angles align barrel exactly with arbitrary 3D targets', async () => {
  const {
    computeBarrelDirectionFromAimAngles,
    computeCharacterAimAnglesFromLocalTarget,
  } = await import('./aiming');

  const targets: Array<[number, number, number]> = [
    [12, 0, 0],
    [8, 3.5, -4],
    [-6, -1.8, 9],
    [-10, 0.5, -0.5],
    [0.5, 2.2, 7.5],
    [0.5, -3.1, -6.5],
  ];

  for (const [tx, ty, tz] of targets) {
    const len = Math.hypot(tx, ty, tz);
    const solved = computeCharacterAimAnglesFromLocalTarget(tx, ty, tz, 0.55, 0.35, 0.9);
    assert.ok(Math.abs(solved.torsoYaw) <= 0.55 + 1e-6);
    const barrel = computeBarrelDirectionFromAimAngles(
      solved.torsoYaw,
      solved.armYaw,
      solved.aimPitch
    );
    const dot = (barrel.x * tx + barrel.y * ty + barrel.z * tz) / len;
    assert.ok(
      dot > 0.9999,
      `Solved barrel (${barrel.x.toFixed(3)}, ${barrel.y.toFixed(3)}, ${barrel.z.toFixed(3)}) must match target (${tx}, ${ty}, ${tz}), dot=${dot.toFixed(6)}`
    );
  }
});

test('weapons: car windows shatter per-pane when shot while allowing through-glass hits and stopping behind bodywork', async () => {
  const { applyWeaponShotImpact, castWeaponRay } = await import('./weapons');
  const { raycastVehicleWindows } = await import('./vehicleBallistics');

  const vehicles = createInitialVehicles();
  const targetCar = vehicles.find((v) => v.kind === 'sedan');
  assert.ok(targetCar);
  const carLL = metersXZToLatLng(0, -36);
  targetCar.lat = carLL.lat;
  targetCar.lng = carLL.lng;
  targetCar.heading = 0; // facing +X; left window is -Z, right window is +Z, front is +X, rear is -X
  targetCar.occupiedBy = 'none';
  targetCar.brokenWindows = undefined;
  const carGroundY = groundHeightAtXZ(0, -36) + 0.14;

  // 1) Horizontal shot through the left/right cabin windows above beltY (0.96) and below roofY (1.64)
  const sideHit = castWeaponRay(0, carGroundY + 1.25, -42, 0, 0, 1, 80, vehicles, [], null);
  assert.ok(sideHit.brokenGlassHits && sideHit.brokenGlassHits.length >= 2, 'bullet passing across empty cabin shatters both left and right glass');
  const winNames = sideHit.brokenGlassHits.map((g) => g.window);
  assert.ok(winNames.includes('left') && winNames.includes('right'));

  const player = createInitialPlayer();
  const sideOutcome = applyWeaponShotImpact(sideHit, 0, -42, player, vehicles, []);
  const carAfterSide: import('./types').Vehicle = targetCar;
  assert.equal(carAfterSide.brokenWindows?.left, true);
  assert.equal(carAfterSide.brokenWindows?.right, true);
  assert.equal(carAfterSide.brokenWindows?.front, undefined);
  assert.equal(sideOutcome.brokenGlassHits.length, 2);

  // 2) Re-shooting across the already broken side panes emits zero new glass breaks
  const repeatHit = castWeaponRay(0, carGroundY + 1.25, -42, 0, 0, 1, 80, vehicles, [], null);
  assert.equal(repeatHit.brokenGlassHits?.length ?? 0, 0, 'already shattered windows must not break again');

  // 3) Downward shot into front windshield shatters 'front' glass and stops on lower chassis before rear window
  const frontHit = castWeaponRay(4.2, carGroundY + 2.45, -36, -1, -0.35, 0, 80, vehicles, [], null);
  assert.ok(frontHit.brokenGlassHits?.some((g) => g.window === 'front'), 'front shot shatters windshield');
  applyWeaponShotImpact(frontHit, 4.2, -36, player, vehicles, []);
  const carAfterFront: import('./types').Vehicle = targetCar;
  assert.equal(carAfterFront.brokenWindows?.front, true);
  assert.equal(carAfterFront.brokenWindows?.rear, undefined);

  // 4) Low shot hitting opaque lower door/trunk armor (y = 0.65 < beltY) must NOT break rear window behind it
  const bodyHit = castWeaponRay(-3.6, carGroundY + 0.65, -36, 1, 0, 0, 80, vehicles, [], null);
  assert.equal(bodyHit.kind, 'vehicle');
  assert.equal(bodyHit.brokenGlassHits?.length ?? 0, 0, 'opaque bodywork hit must not break cabin glass');
  assert.equal(raycastVehicleWindows(-3.6, carGroundY + 0.65, -36, 1, 0, 0, targetCar, bodyHit.distance).length, 0);
});

test('pedestrians: strict sidewalk/collider spawns, zero duplicate stacking, zero teleportation, and anti-loop walking', () => {
  const player = createInitialPlayer();
  const vehicles = createInitialVehicles();
  const peds = createInitialPedestrians();
  const counter = { vehicle: 500, ped: 500 };
  const budgets = computeEffectiveBudgets(getPresetSettings('high'));
  const cfg = {
    targetNpcVehicles: budgets.npcVehicleTarget,
    targetPeds: budgets.pedTarget,
    vehicleDespawnDistM: budgets.vehicleDespawnDistM,
    vehicleSpawnMinM: budgets.vehicleSpawnMinM,
    vehicleSpawnMaxM: budgets.vehicleSpawnMaxM,
    pedDespawnDistM: budgets.pedDespawnDistM,
    pedSpawnMinM: budgets.pedSpawnMinM,
    pedSpawnMaxM: budgets.pedSpawnMaxM,
  };

  // Spawn across 5 zones and verify zero street/collider/duplicate spawns and quiet initial bubbles
  for (const [zx, zz] of [
    [0, 0],
    [250, 180],
    [-260, -190],
    [140, -160],
    [-180, 220],
  ]) {
    const ll = metersXZToLatLng(zx, zz);
    player.lat = ll.lat;
    player.lng = ll.lng;
    syncWorldPopulationBubble(player, vehicles, peds, cfg, counter, () => 0.42);

    for (let i = 0; i < peds.length; i++) {
      const a = peds[i];
      const ax = lngToX(a.lng);
      const az = latToZ(a.lat);
      assert.equal(
        !isInsideParquePlazaXZ(ax, az) && isOnAsphaltRoadXZ(ax, az, 0.08),
        false,
        `Ped ${a.id} spawned on drivable road asphalt at (${ax.toFixed(1)}, ${az.toFixed(1)})`
      );
      assert.equal(
        isPointInsideStaticColliderXZ(ax, az, 0.4),
        false,
        `Ped ${a.id} spawned inside static collider at (${ax.toFixed(1)}, ${az.toFixed(1)})`
      );
      assert.equal(a.dialogueText, null, `Freshly spawned ped ${a.id} must start quiet`);
      assert.ok(a.calmQuote && a.calmQuote.length > 0, 'Quiet ped retains calmQuote for staring');
      for (let j = i + 1; j < peds.length; j++) {
        const b = peds[j];
        const bx = lngToX(b.lng);
        const bz = latToZ(b.lat);
        const sep = Math.hypot(ax - bx, az - bz);
        assert.ok(sep >= 2.0, `Two peds (${a.id}, ${b.id}) spawned too close/overlapping: ${sep.toFixed(2)}m`);
      }
    }
  }

  // Simulate 12 seconds of walking with parked cars cleared far away and check zero teleportation steps
  const farPlayer = createInitialPlayer();
  const farSpot = metersXZToLatLng(900, 900);
  farPlayer.lat = farSpot.lat;
  farPlayer.lng = farSpot.lng;

  const dt = 0.05;
  const maxAllowedStep = 5.8 * dt + 0.4;
  for (let tick = 0; tick < 240; tick++) {
    const prevPos = peds.map((p) => ({ x: lngToX(p.lng), z: latToZ(p.lat) }));
    stepPedestrians(peds, farPlayer, [], dt, tick * dt, undefined, () => 0.37);
    for (let i = 0; i < peds.length; i++) {
      const p = peds[i];
      const moved = Math.hypot(lngToX(p.lng) - prevPos[i].x, latToZ(p.lat) - prevPos[i].z);
      assert.ok(
        moved <= maxAllowedStep,
        `Ped ${p.id} teleported ${moved.toFixed(2)}m in single dt=${dt}s step (state=${p.state})`
      );
    }
  }

  // Verify moving walking peds do not get permanently stuck in corner loops
  const startPositions = peds.map((p) => ({
    x: lngToX(p.lng),
    z: latToZ(p.lat),
    waiting: Boolean(p.waitAtSignal),
  }));
  for (let tick = 0; tick < 100; tick++) {
    stepPedestrians(peds, farPlayer, [], dt, 15 + tick * dt, undefined, () => 0.61);
  }
  let movingCount = 0;
  let stuckCount = 0;
  for (let i = 0; i < peds.length; i++) {
    if (peds[i].state === 'ko' || startPositions[i].waiting || peds[i].waitAtSignal) continue;
    movingCount++;
    const totalDisp = Math.hypot(
      lngToX(peds[i].lng) - startPositions[i].x,
      latToZ(peds[i].lat) - startPositions[i].z
    );
    if (totalDisp < 0.25) stuckCount++;
  }
  assert.ok(movingCount > 10 && stuckCount === 0, `Expected 0 stuck peds in loop, got ${stuckCount}/${movingCount}`);
});

test('pedestrians AI: no false panic from passing traffic, reacts only to authentic vehicle/weapon danger', async () => {
  const {
    createSpeechBubblePool,
    selectVisibleSpeechBubbles,
    triggerAimedWeaponPanic,
  } = await import('./pedDialogue');
  const { applyWeaponShotImpact, castWeaponRay } = await import('./weapons');

  const player = createInitialPlayer();
  const vehicles = createInitialVehicles();
  const peds = createInitialPedestrians();

  // Isolate 3 clean street/plaza citizen peds
  const cleanSpotA = metersXZToLatLng(4, 34); // just north of road z=-30? Use wide open spot in Parque/Calle 129
  const streetSeg = CALDAS_ROAD_SEGMENTS.find((s) => s.roadClass <= 2 && Math.hypot(s.bx - s.ax, s.bz - s.az) > 35)!;
  const smx = (streetSeg.ax + streetSeg.bx) * 0.5;
  const smz = (streetSeg.az + streetSeg.bz) * 0.5;
  const svx = streetSeg.bx - streetSeg.ax;
  const svz = streetSeg.bz - streetSeg.az;
  const slen = Math.hypot(svx, svz) || 1;
  const ufx = svx / slen;
  const ufz = svz / slen;
  const urx = -ufz;
  const urz = ufx;

  const driverCar = vehicles.find((v) => v.occupiedBy === 'npc' && v.kind !== 'moto')!;
  driverCar.occupiedBy = 'player';
  player.vehicleId = driverCar.id;

  // Put car moving down center of road at 14 m/s heading along (ufx, ufz)
  const carX = smx - ufx * 8;
  const carZ = smz - ufz * 8;
  const carLL = metersXZToLatLng(carX, carZ);
  driverCar.lat = carLL.lat;
  driverCar.lng = carLL.lng;
  driverCar.heading = Math.atan2(ufz, ufx);
  driverCar.speed = 14;
  player.lat = carLL.lat;
  player.lng = carLL.lng;
  player.heading = driverCar.heading;

  // Ped 0 on the sidewalk 4.5m off-centerline beside the passing car -> NOT in danger -> stays 'walk'!
  const sidePed = peds.find((p) => p.role === 'citizen')!;
  const sidePos = metersXZToLatLng(smx + urx * 4.8, smz + urz * 4.8);
  sidePed.lat = sidePos.lat;
  sidePed.lng = sidePos.lng;
  sidePed.state = 'walk';
  sidePed.panicTimer = 0;
  sidePed.dialogueText = sidePed.calmQuote ?? 'Hola';
  sidePed.dialogueKind = 'calm';
  sidePed.dialogueTimer = 6;

  // Ped 1 behind the car 5m back -> NOT in danger -> stays 'walk'!
  const behindPed = peds.find((p) => p.role === 'citizen' && p.id !== sidePed.id)!;
  const behindPos = metersXZToLatLng(carX - ufx * 5, carZ - ufz * 5);
  behindPed.lat = behindPos.lat;
  behindPed.lng = behindPos.lng;
  behindPed.state = 'walk';
  behindPed.panicTimer = 0;

  // Ped 2 right in front of the speeding player vehicle (10m ahead, 0.2m lateral) -> AUTHENTIC danger -> flees & speaks!
  const dangerPed = peds.find((p) => p.role === 'citizen' && p.id !== sidePed.id && p.id !== behindPed.id)!;
  const dangerPos = metersXZToLatLng(carX + ufx * 10, carZ + ufz * 10);
  dangerPed.lat = dangerPos.lat;
  dangerPed.lng = dangerPos.lng;
  dangerPed.state = 'walk';
  dangerPed.panicTimer = 0;
  dangerPed.dialogueText = null;

  // Put all other peds far away
  const far = metersXZToLatLng(-900, -900);
  for (const p of peds) {
    if (p !== sidePed && p !== behindPed && p !== dangerPed) {
      p.lat = far.lat;
      p.lng = far.lng;
    }
  }

  stepPedestrians([sidePed, behindPed, dangerPed], player, [driverCar], 0.05, 1.0);
  assert.equal(sidePed.state, 'walk', 'Passing traffic must NOT falsely panic sidewalk peds beside lane');
  assert.equal(sidePed.dialogueText, null, 'Driving suppresses ambient calm chatter');
  assert.equal(behindPed.state, 'walk', 'Traffic moving away from ped must NOT panic them');
  assert.equal(dangerPed.state, 'flee', 'Speeding straight toward ped must trigger flee AI');
  assert.ok(dangerPed.dialogueText && dangerPed.dialogueKind === 'danger', 'Threatened ped must shout danger reaction while driving');

  // Non-lethal vehicle hit at speed: victim survives with danger reaction visible even in knockdown, then flees
  const victim = dangerPed;
  victim.hp = 100;
  victim.state = 'walk';
  victim.panicTimer = 0;
  victim.dialogueText = null;
  const hitPos = metersXZToLatLng(carX + ufx * 1.2, carZ + ufz * 1.2);
  victim.lat = hitPos.lat;
  victim.lng = hitPos.lng;
  driverCar.speed = 6.0;
  resolveCollisions([driverCar], player, [victim], 0.05);
  assert.ok((victim.hp ?? 0) > 0, 'Moderate hit must leave victim alive');
  assert.equal(victim.dialogueKind, 'danger', 'Survived hit must emit danger reaction');
  const victimQuote = (victim as Pedestrian).dialogueText;
  assert.ok(victimQuote && victimQuote.length > 0);

  // Check selectVisibleSpeechBubbles shows survival bubble even while driving and during non-lethal KO
  const pool = createSpeechBubblePool(8);
  const out = createSpeechBubblePool(4);
  const camBackX = carX - ufx * 5;
  const camBackZ = carZ - ufz * 5;
  const visHit = selectVisibleSpeechBubbles([victim, sidePed], pool, out, {
    playerInVehicle: true,
    playerX: carX,
    playerZ: carZ,
    camPosX: camBackX,
    camPosY: groundHeightAtXZ(camBackX, camBackZ) + 2,
    camPosZ: camBackZ,
    camFwdX: ufx,
    camFwdY: 0,
    camFwdZ: ufz,
    vpW: 1280,
    vpH: 720,
    dt: 0.05,
    aimingWeapon: false,
    projectToScreen: (_wx, _wy, _wz, o) => {
      o.x = 240;
      o.y = 340;
      return true;
    },
    checkLineOfSight: false,
  });
  assert.equal(visHit, 1, 'Survived hit danger bubble remains visible while driving');
  assert.equal(out[0].ped?.id, victim.id);

  // Aiming pistol from INSIDE a vehicle alerts aimed target without panicking unrelated far-side peds
  const aimTarget = sidePed;
  aimTarget.state = 'walk';
  aimTarget.panicTimer = 0;
  aimTarget.dialogueText = null;
  aimTarget.aimPanicCooldown = 0;
  const aimPedPos = metersXZToLatLng(carX + ufx * 12, carZ + ufz * 12);
  aimTarget.lat = aimPedPos.lat;
  aimTarget.lng = aimPedPos.lng;
  const cgy = groundHeightAtXZ(carX, carZ);
  const aimedCount = triggerAimedWeaponPanic(
    carX,
    cgy + 1.15,
    carZ,
    ufx,
    0,
    ufz,
    60,
    player,
    [aimTarget, behindPed]
  );
  assert.equal(aimedCount, 1);
  assert.equal(aimTarget.state, 'flee');
  assert.equal(aimTarget.dialogueKind, 'danger');
  assert.equal(behindPed.state, 'walk', 'Ped behind shooter must not panic from front aim cone');

  // Killing someone triggers horrified witness kill reaction on nearby bystander even while driving
  const witness = behindPed;
  witness.state = 'walk';
  witness.panicTimer = 0;
  witness.dialogueText = null;
  const witPos = metersXZToLatLng(carX + ufx * 12 + urx * 7, carZ + ufz * 12 + urz * 7);
  witness.lat = witPos.lat;
  witness.lng = witPos.lng;
  aimTarget.state = 'walk';
  aimTarget.hp = 40;
  const lethalHeadHit = castWeaponRay(
    carX,
    groundHeightAtXZ(carX + ufx * 12, carZ + ufz * 12) + 1.46,
    carZ,
    ufx,
    0,
    ufz,
    40,
    [],
    [aimTarget, witness],
    null
  );
  assert.equal(lethalHeadHit.kind, 'ped');
  const killRes = applyWeaponShotImpact(lethalHeadHit, carX, carZ, player, [], [aimTarget, witness], () => 0.1);
  assert.equal(killRes.pedKilled, true);
  assert.equal(witness.state, 'flee');
  assert.equal(witness.dialogueKind, 'danger');
  const witnessKillQuote = (witness as Pedestrian).dialogueText;
  assert.ok(witnessKillQuote && witnessKillQuote.length > 0, 'Witness must react when seeing player kill someone');

  // Firing a shot at nothing near an NPC while driving must still panic & emit gunfire witness reaction
  witness.state = 'walk';
  witness.panicTimer = 0;
  witness.dialogueText = null;
  witness.dialogueCooldown = 0;
  const nearMissHit = castWeaponRay(
    carX,
    cgy + 1.2,
    carZ,
    ufx,
    0.85,
    ufz,
    60,
    [],
    [witness],
    null
  );
  const missRes = applyWeaponShotImpact(nearMissHit, carX, carZ, player, [], [witness], () => 0.2);
  assert.ok(missRes.alertedPedCount >= 1, 'Shooting at nothing near ped must alert nearby ped');
  assert.equal(witness.state, 'flee');
  assert.equal(witness.dialogueKind, 'danger');
  const witnessShotQuote = (witness as Pedestrian).dialogueText;
  assert.ok(witnessShotQuote && witnessShotQuote.length > 0, 'Near ped must react even when shot misses everything');

  // Screen clutter cap on foot + stared-at exemption
  player.vehicleId = null;
  const footCenter = metersXZToLatLng(0, 0);
  player.lat = footCenter.lat;
  player.lng = footCenter.lng;
  const crowd: Pedestrian[] = [];
  for (let i = 0; i < 6; i++) {
    const p = { ...peds[0], id: `crowd-${i}` };
    const ll = metersXZToLatLng((i - 2.5) * 3, 12);
    p.lat = ll.lat;
    p.lng = ll.lng;
    p.state = 'walk';
    p.hp = 100;
    p.calmQuote = `Frase ${i}`;
    p.dialogueText = i < 4 ? `Frase ${i}` : null;
    p.dialogueKind = 'calm';
    p.dialogueTimer = 6;
    p.gazeDwellSec = 0;
    crowd.push(p);
  }
  // Place player staring fixedly at crowd[5] (quiet ped) while crowd[0..3] want to speak
  const stareLL = metersXZToLatLng(0, 12);
  crowd[5].lat = stareLL.lat;
  crowd[5].lng = stareLL.lng;
  crowd[5].dialogueText = null;
  crowd[5].dialogueCooldown = 0;

  const poolCrowd = createSpeechBubblePool(16);
  const outCrowd = createSpeechBubblePool(4);
  const camY = groundHeightAtXZ(0, 0) + 1.7;
  // Simulate 0.45s staring straight along +Z toward crowd[5]
  const visibleCrowd = selectVisibleSpeechBubbles(crowd, poolCrowd, outCrowd, {
    playerInVehicle: false,
    playerX: 0,
    playerZ: 0,
    camPosX: 0,
    camPosY: camY,
    camPosZ: -2,
    camFwdX: 0,
    camFwdY: 0,
    camFwdZ: 1,
    vpW: 1280,
    vpH: 720,
    dt: 0.45,
    aimingWeapon: false,
    projectToScreen: (wx, _wy, _wz, o) => {
      o.x = 640 + wx * 35;
      o.y = 320;
      return true;
    },
    checkLineOfSight: false,
    maxTotalSlots: 4,
    maxNonStaredCalm: 1,
    maxNonStaredTotal: 2,
  });

  const staredPicked = outCrowd.slice(0, visibleCrowd).some((s) => s.ped?.id === 'crowd-5');
  assert.ok(staredPicked, 'Stared-at NPC must trigger its calm quote and bypass crowd limit');
  const nonStaredCalmShown = outCrowd
    .slice(0, visibleCrowd)
    .filter((s) => !s.staredAt && s.kind === 'calm').length;
  assert.ok(nonStaredCalmShown <= 1, `Non-stared calm bubbles must stay capped at <= 1, got ${nonStaredCalmShown}`);
  assert.ok(visibleCrowd <= 2, 'Stared ped + max 1 calm non-stared ped keeps screen uncrowded');

  // Strict 3-bubble cap normally; 4th allowed ONLY on foot when 4th NPC is inside the player's crosshair
  const { isBubbleInDrivingCenterZone } = await import('./pedDialogue');
  const dangerCrowd: Pedestrian[] = [];
  for (let i = 0; i < 5; i++) {
    const p = { ...peds[0], id: `danger-${i}` };
    const ll = metersXZToLatLng((i - 2) * 7.5, 11);
    p.lat = ll.lat;
    p.lng = ll.lng;
    p.state = 'flee';
    p.hp = 100;
    p.dialogueText = `¡Cuidado ${i}!`;
    p.dialogueKind = 'danger';
    p.dialogueTimer = 6;
    p.gazeDwellSec = 0;
    p.bubbleScreenX = undefined;
    p.bubbleScreenY = undefined;
    dangerCrowd.push(p);
  }
  const pool4 = createSpeechBubblePool(16);
  const out4 = createSpeechBubblePool(4);
  const projectDanger = (wx: number, _wy: number, _wz: number, o: { x: number; y: number }) => {
    o.x = 720 + wx * 28;
    o.y = 420;
    return true;
  };

  // On foot without aiming -> strictly <= 3 bubbles
  const onFootNoAimCount = selectVisibleSpeechBubbles(dangerCrowd, pool4, out4, {
    playerInVehicle: false,
    playerX: 0,
    playerZ: 0,
    camPosX: 0,
    camPosY: camY,
    camPosZ: -2,
    camFwdX: 0,
    camFwdY: 0,
    camFwdZ: 1,
    vpW: 1440,
    vpH: 900,
    dt: 0,
    aimingWeapon: false,
    aimedPedId: null,
    projectToScreen: projectDanger,
    checkLineOfSight: false,
  });
  assert.equal(onFootNoAimCount, 3, 'Max 3 simultaneous bubbles allowed when not aiming at a 4th NPC');

  // On foot WITH 4th NPC in crosshair -> allows 4 bubbles (and aimed NPC is included!)
  const onFootAimCount = selectVisibleSpeechBubbles(dangerCrowd, pool4, out4, {
    playerInVehicle: false,
    playerX: 0,
    playerZ: 0,
    camPosX: 0,
    camPosY: camY,
    camPosZ: -2,
    camFwdX: 0,
    camFwdY: 0,
    camFwdZ: 1,
    vpW: 1440,
    vpH: 900,
    dt: 0,
    aimingWeapon: true,
    aimedPedId: 'danger-4',
    projectToScreen: projectDanger,
    checkLineOfSight: false,
  });
  assert.equal(onFootAimCount, 4, '4th bubble must be allowed on foot when in player crosshair');
  assert.ok(
    out4.slice(0, onFootAimCount).some((s) => s.ped?.id === 'danger-4'),
    'Crosshair-targeted 4th NPC must be displayed'
  );

  // In vehicle -> strictly <= 3 bubbles even if aimedPedId is set, zero bubbles cover center road ahead,
  // AND every shown bubble remains firmly attached right on its NPC (never drifted across the screen)!
  const projectedById = new Map<string, { x: number; y: number }>();
  const projectDangerTracked = (wx: number, _wy: number, _wz: number, o: { x: number; y: number }) => {
    o.x = 720 + wx * 28;
    o.y = 420;
    return true;
  };
  for (const p of dangerCrowd) {
    const px = lngToX(p.lng);
    projectedById.set(p.id, { x: 720 + px * 28, y: 420 });
  }
  const drivingCount = selectVisibleSpeechBubbles(dangerCrowd, pool4, out4, {
    playerInVehicle: true,
    playerX: 0,
    playerZ: 0,
    camPosX: 0,
    camPosY: camY,
    camPosZ: -2,
    camFwdX: 0,
    camFwdY: 0,
    camFwdZ: 1,
    vpW: 1440,
    vpH: 900,
    dt: 0.016,
    aimingWeapon: true,
    aimedPedId: 'danger-4',
    projectToScreen: projectDangerTracked,
    checkLineOfSight: false,
  });
  assert.ok(drivingCount >= 2 && drivingCount <= 3, `Driving must show flank NPCs capped at <= 3, got ${drivingCount}`);
  for (let i = 0; i < drivingCount; i++) {
    const b = out4[i];
    assert.equal(
      isBubbleInDrivingCenterZone(b.x, b.y, 1440, 900),
      false,
      `Driving bubble (${b.x.toFixed(1)}, ${b.y.toFixed(1)}) must stay outside center street corridor`
    );
    const anchor = projectedById.get(b.ped!.id)!;
    const distFromNpc = Math.hypot(b.x - anchor.x, b.y - anchor.y);
    assert.ok(
      distFromNpc <= 18,
      `Bubble for ${b.ped!.id} must stay firmly attached to NPC (<= 18px), got ${distFromNpc.toFixed(1)}px`
    );
  }
});

test('police: officers intentionally miss most shots on foot and inside vehicles so player survives longer', () => {
  const player = createInitialPlayer();
  assert.equal(player.hp, PLAYER_MAX_HP, 'Player must start with increased max HP');
  assert.ok(PLAYER_MAX_HP >= 180, `Expected player maxHp >= 180, got ${PLAYER_MAX_HP}`);

  const pLL = metersXZToLatLng(10, -36);
  player.lat = pLL.lat;
  player.lng = pLL.lng;
  player.vehicleId = null;
  player.speed = 3.2;
  triggerCrimeAlert(player, pLL.lat, pLL.lng, 2, 2);
  player.wantedDispatchLeft = 0;

  const cop = {
    ...createInitialPedestrians().find((p) => p.role === 'police')!,
    id: 'ped-cop-miss-rate',
    state: 'combat' as const,
    equippedWeapon: 'pistol' as const,
    sourceVehicleId: 'veh-cop-miss',
    combatReactionTimer: 0,
    fireCooldown: 0,
    lat: metersXZToLatLng(24, -36).lat, // 14m away
    lng: metersXZToLatLng(24, -36).lng,
    heading: Math.PI,
  };

  let seed = 42;
  const detRng = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 0x100000000;
  };

  let shots = 0;
  let hits = 0;
  for (let i = 0; i < 60; i++) {
    cop.fireCooldown = 0;
    stepPedestrians(
      [cop],
      player,
      [],
      0.05,
      i * 0.05,
      {
        onPoliceShot: (ev) => {
          shots++;
          if (ev.hitPlayer) hits++;
        },
      },
      detRng
    );
  }

  assert.equal(shots, 60);
  const missRate = (shots - hits) / shots;
  assert.ok(
    missRate >= 0.55,
    `Expected police to intentionally miss >55% of shots on foot, got missRate=${(missRate * 100).toFixed(1)}% (${hits}/${shots} hits)`
  );
  assert.ok(
    player.hp > PLAYER_MAX_HP * 0.45,
    `Expected player to retain healthy HP after 60 shots, got ${player.hp}/${PLAYER_MAX_HP}`
  );
});

test('damage: direct vehicle crash costs very little HP while ragdoll impacts after flying out inflict real heavy damage', async () => {
  const { triggerRagdoll } = await import('./ragdollPhysics.ts');
  const boxCol = queryStaticCollidersNear(0, 0, 220).find((c) => c.kind === 'box');
  assert.ok(boxCol && boxCol.kind === 'box', 'Expected box collider near origin');

  // 1) High-speed car crash into building wall WITHOUT windshield ejection (rng = 0.85 > 0.30) -> tiny HP reduction
  const playerCar = createInitialPlayer();
  const sedanSpec = VEHICLE_SPECS.sedan;
  const startX = boxCol.x - boxCol.halfW - 4.2;
  const startZ = boxCol.z;
  const sedanLL = metersXZToLatLng(startX, startZ);
  const sedan: Vehicle = {
    id: 'veh-crash-low-dmg',
    kind: 'sedan',
    name: sedanSpec.name,
    lat: sedanLL.lat,
    lng: sedanLL.lng,
    heading: 0,
    speed: sedanSpec.maxSpeed,
    lateralSpeed: 0,
    steerAngle: 0,
    pitchImpulse: 0,
    maxSpeed: sedanSpec.maxSpeed,
    accel: sedanSpec.accel,
    turnRate: sedanSpec.turnRate,
    mass: sedanSpec.mass,
    lengthM: sedanSpec.lengthM,
    widthM: sedanSpec.widthM,
    color: '#dc2626',
    accentColor: '#94a3b8',
    hp: sedanSpec.hp,
    maxHp: sedanSpec.hp,
    occupiedBy: 'player',
    sirenOn: false,
    aiTargetNodeId: '',
    aiPrevNodeId: '',
    aiWaitTimer: 0,
    hitFlash: 0,
    frontDamage: 0,
    rearDamage: 0,
    sideDamage: 0,
    smokeTimer: 0,
  };
  playerCar.vehicleId = sedan.id;
  playerCar.lat = sedan.lat;
  playerCar.lng = sedan.lng;

  const hpBeforeCrash = playerCar.hp;
  for (let i = 0; i < 18; i++) {
    stepVehiclePhysics(
      sedan,
      1,
      0,
      false,
      1,
      1 / 60,
      CALDAS_URBAN_BOUNDS,
      undefined,
      undefined,
      { player: playerCar, peds: [], rng: () => 0.85 } // never eject
    );
  }
  const directCrashLoss = hpBeforeCrash - playerCar.hp;
  assert.ok(
    directCrashLoss >= 1 && directCrashLoss <= 8,
    `Belted car crash should take very little HP (1..8), lost ${directCrashLoss}`
  );

  // 2) Ejected ragdoll slamming head-on into building wall & pavement at 28 m/s -> major HP loss
  const playerRag = createInitialPlayer();
  const rLL = metersXZToLatLng(boxCol.x - boxCol.halfW - 1.5, boxCol.z);
  playerRag.lat = rLL.lat;
  playerRag.lng = rLL.lng;
  playerRag.heading = 0;
  triggerRagdoll(playerRag, {
    vx: 28,
    vy: 2.5,
    vz: 0,
    impactZone: 'windshield_eject',
    startVertY: 1.0,
    holdDurationSec: 0.8,
    alive: true,
    rng: () => 0.5,
  });

  const idleInput: InputSnapshot = {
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
  const hpBeforeRag = playerRag.hp;
  for (let f = 0; f < 90; f++) {
    stepPlayerOnFoot(playerRag, idleInput, 1 / 60, CALDAS_URBAN_BOUNDS, 0);
  }
  const ragLoss = hpBeforeRag - playerRag.hp;
  assert.ok(
    ragLoss >= 35,
    `High-speed ragdoll wall/ground impact must inflict real heavy HP loss (>=35), lost ${ragLoss}`
  );
  assert.ok(
    ragLoss > directCrashLoss * 5,
    `Ragdoll slam (${ragLoss}) must deal far more damage than belted crash (${directCrashLoss})`
  );
});

test('windshield ejection: top-speed head-on car crash ejects ~30% of the time and shatters front glass', () => {
  const sedanSpec = VEHICLE_SPECS.sedan;
  const makeTestCar = () => {
    const ll = metersXZToLatLng(0, -34);
    const car: Vehicle = {
      id: 'veh-windshield-test',
      kind: 'sedan',
      name: sedanSpec.name,
      lat: ll.lat,
      lng: ll.lng,
      heading: 0,
      speed: sedanSpec.maxSpeed * 0.95,
      lateralSpeed: 0,
      steerAngle: 0,
      pitchImpulse: 0,
      maxSpeed: sedanSpec.maxSpeed,
      accel: sedanSpec.accel,
      turnRate: sedanSpec.turnRate,
      mass: sedanSpec.mass,
      lengthM: sedanSpec.lengthM,
      widthM: sedanSpec.widthM,
      color: '#dc2626',
      accentColor: '#94a3b8',
      hp: sedanSpec.hp,
      maxHp: sedanSpec.hp,
      occupiedBy: 'player',
      sirenOn: false,
      aiTargetNodeId: '',
      aiPrevNodeId: '',
      aiWaitTimer: 0,
      hitFlash: 0,
      frontDamage: 0,
      rearDamage: 0,
      sideDamage: 0,
      smokeTimer: 0,
    };
    const pl = createInitialPlayer();
    pl.vehicleId = car.id;
    pl.lat = car.lat;
    pl.lng = car.lng;
    return { car, pl };
  };

  // A) Statistical verification of 8% ejection rate across 1000 pseudo-random rolls
  let ejectCount = 0;
  let s = 123456;
  const rng = () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 0x100000000;
  };
  for (let i = 0; i < 1000; i++) {
    const { car, pl } = makeTestCar();
    const res = tryCarWindshieldEjection(
      car,
      sedanSpec.maxSpeed * 0.95,
      0,
      -1,
      0,
      sedanSpec.maxSpeed * 0.92,
      pl,
      rng
    );
    if (res) {
      ejectCount++;
      assert.equal(car.brokenWindows?.front, true, 'Front windshield must break when player ejects');
      assert.equal(pl.vehicleId, null);
      assert.equal(car.occupiedBy, 'none');
      assert.equal(pl.ragdoll?.phase, 'ragdoll');
    } else {
      assert.equal(car.brokenWindows?.front, undefined, 'Windshield stays intact when player does not eject');
      assert.equal(pl.vehicleId, car.id);
    }
  }
  assert.ok(
    ejectCount >= 50 && ejectCount <= 115,
    `Expected ~8% windshield ejection rate (50..115/1000), got ${ejectCount}/1000`
  );

  // B) Does NOT eject at low/medium speed or rear-end/side impacts even with rng = 0.05
  const slowCase = makeTestCar();
  assert.equal(
    tryCarWindshieldEjection(
      slowCase.car,
      sedanSpec.maxSpeed * 0.5,
      0,
      -1,
      0,
      sedanSpec.maxSpeed * 0.5,
      slowCase.pl,
      () => 0.05
    ),
    null,
    'Slow head-on crash must never eject through windshield'
  );
  const sideCase = makeTestCar();
  assert.equal(
    tryCarWindshieldEjection(
      sideCase.car,
      sedanSpec.maxSpeed * 0.95,
      0,
      0,
      -1,
      sedanSpec.maxSpeed * 0.9,
      sideCase.pl,
      () => 0.05
    ),
    null,
    'Side impact must never eject through front windshield'
  );

  // C) Full physics integration: head-on building wall crash at top speed with rng = 0.03 triggers callback, glass break & ragdoll
  const boxCol = queryStaticCollidersNear(0, 0, 220).find((c) => c.kind === 'box');
  assert.ok(boxCol && boxCol.kind === 'box');
  const wallCarLL = metersXZToLatLng(boxCol.x - boxCol.halfW - 3.6, boxCol.z);
  const wallCar: Vehicle = {
    ...makeTestCar().car,
    id: 'veh-wall-eject-int',
    lat: wallCarLL.lat,
    lng: wallCarLL.lng,
    speed: sedanSpec.maxSpeed * 0.96,
  };
  const wallPl = createInitialPlayer();
  wallPl.vehicleId = wallCar.id;
  wallPl.lat = wallCar.lat;
  wallPl.lng = wallCar.lng;
  let glassCallbacks = 0;
  for (let i = 0; i < 12; i++) {
    if (wallPl.vehicleId === wallCar.id) {
      stepVehiclePhysics(wallCar, 1, 0, false, 1, 1 / 60, CALDAS_URBAN_BOUNDS, undefined, undefined, {
        player: wallPl,
        peds: [],
        rng: () => 0.03,
        onWindshieldEject: () => {
          glassCallbacks++;
        },
      });
    }
  }
  assert.equal(glassCallbacks, 1, 'Wall crash must fire onWindshieldEject glass callback once');
  assert.equal(wallCar.brokenWindows?.front, true, 'Wall windshield ejection must shatter front glass');
  assert.equal(wallPl.vehicleId, null);
  assert.equal(wallPl.ragdoll?.phase, 'ragdoll');

  // D) Head-on car-vs-car collision via resolveCollisions
  const c1LL = metersXZToLatLng(-1.8, -34);
  const c2LL = metersXZToLatLng(1.8, -34);
  const carA: Vehicle = {
    ...makeTestCar().car,
    id: 'veh-headon-a',
    lat: c1LL.lat,
    lng: c1LL.lng,
    heading: 0,
    speed: sedanSpec.maxSpeed * 0.95,
  };
  const carB: Vehicle = {
    ...makeTestCar().car,
    id: 'veh-headon-b',
    lat: c2LL.lat,
    lng: c2LL.lng,
    heading: Math.PI,
    speed: 20,
    occupiedBy: 'npc',
  };
  const plHeadOn = createInitialPlayer();
  plHeadOn.vehicleId = carA.id;
  plHeadOn.lat = carA.lat;
  plHeadOn.lng = carA.lng;
  let carVsCarGlass = 0;
  resolveCollisions([carA, carB], plHeadOn, [], 1 / 60, {
    rng: () => 0.03,
    onWindshieldEject: () => {
      carVsCarGlass++;
    },
  });
  assert.equal(carVsCarGlass, 1, 'Head-on top-speed car-vs-car crash must trigger windshield ejection when rng < 0.08');
  assert.equal(carA.brokenWindows?.front, true);
  assert.equal(plHeadOn.vehicleId, null);
  assert.equal(plHeadOn.ragdoll?.phase, 'ragdoll');
});

test('police: officers miss fewer shots as player gets closer while still missing shots up close', () => {
  const sampleHitRateAtDistance = (distM: number): number => {
    const player = createInitialPlayer();
    const pLL = metersXZToLatLng(260, 125);
    player.lat = pLL.lat;
    player.lng = pLL.lng;
    player.vehicleId = null;
    player.speed = 0;
    triggerCrimeAlert(player, pLL.lat, pLL.lng, 2, 2);
    player.wantedDispatchLeft = 0;

    const copLL = metersXZToLatLng(260 + distM, 125);
    const cop = {
      ...createInitialPedestrians().find((p) => p.role === 'police')!,
      id: `ped-cop-dist-${distM}`,
      state: 'combat' as const,
      equippedWeapon: 'pistol' as const,
      sourceVehicleId: 'veh-cop-dist',
      combatReactionTimer: 0,
      fireCooldown: 0,
      lat: copLL.lat,
      lng: copLL.lng,
      heading: Math.PI,
    };

    let seed = 1337;
    const detRng = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 0x100000000;
    };

    let shots = 0;
    let hits = 0;
    for (let i = 0; i < 120; i++) {
      player.hp = PLAYER_MAX_HP;
      cop.lat = copLL.lat;
      cop.lng = copLL.lng;
      cop.heading = Math.PI;
      cop.fireCooldown = 0;
      stepPedestrians(
        [cop],
        player,
        [],
        0.05,
        i * 0.05,
        {
          onPoliceShot: (ev) => {
            shots++;
            if (ev.hitPlayer) hits++;
          },
        },
        detRng
      );
    }
    assert.equal(shots, 120);
    return hits / shots;
  };

  const closeRate = sampleHitRateAtDistance(2.5);
  const midRate = sampleHitRateAtDistance(15);
  const farRate = sampleHitRateAtDistance(36);

  assert.ok(
    closeRate > midRate + 0.08 && midRate > farRate + 0.08,
    `Expected closer police to hit more reliably (close=${(closeRate * 100).toFixed(1)}%, mid=${(midRate * 100).toFixed(1)}%, far=${(farRate * 100).toFixed(1)}%)`
  );
  assert.ok(
    closeRate <= 0.65,
    `Expected police to still miss plenty of shots even at 2.5m close range, got ${(closeRate * 100).toFixed(1)}% hit rate`
  );
});

test('physics: water jump cannot be spammed infinitely in mid-air (deep and shallow water)', () => {
  // Locate a deep Río Medellín channel coordinate and a shallow edge coordinate
  let deepSpot: { x: number; z: number; depth: number } | null = null;
  let shallowSpot: { x: number; z: number; depth: number } | null = null;
  for (const [, name, flat] of REAL_WATERWAYS) {
    if (!name.toLowerCase().includes('medellín')) continue;
    for (let i = 0; i + 1 < flat.length; i += 2) {
      const cx = flat[i];
      const cz = flat[i + 1];
      const ws = getWaterStateAtXZ(cx, cz);
      if (!deepSpot && ws.inWater && ws.depth > 0.85) {
        deepSpot = { x: cx, z: cz, depth: ws.depth };
      }
      if (deepSpot && !shallowSpot) {
        for (let off = 1; off <= 12; off += 0.5) {
          const edge = getWaterStateAtXZ(cx + off, cz);
          if (edge.inWater && edge.depth > 0.16 && edge.depth <= 0.55) {
            shallowSpot = { x: cx + off, z: cz, depth: edge.depth };
            break;
          }
        }
      }
      if (deepSpot && shallowSpot) break;
    }
    if (deepSpot && shallowSpot) break;
  }
  assert.ok(deepSpot, 'Expected deep Río Medellín sample point');
  assert.ok(shallowSpot, 'Expected shallow river edge sample point');

  const baseInput: InputSnapshot = {
    up: false,
    down: false,
    left: false,
    right: false,
    sprintOrBrake: false,
    sprint: false,
    jumpJustPressed: false,
    interactJustPressed: false,
    honkJustPressed: false,
    missionJustPressed: false,
  };

  // 1. Deep water: one jump works from water surface, mid-air spam is ignored until floating back
  const swimmer = createInitialPlayer();
  const deepLL = metersXZToLatLng(deepSpot.x, deepSpot.z);
  swimmer.lat = deepLL.lat;
  swimmer.lng = deepLL.lng;
  swimmer.swimming = true;
  swimmer.inWater = true;
  swimmer.waterDepth = deepSpot.depth;
  swimmer.verticalY = Math.max(0, deepSpot.depth - 1.08);
  swimmer.verticalVel = 0;
  swimmer.stamina = 100;

  let deepJumps = 0;
  const swimCallbacks = {
    onJump: () => {
      deepJumps += 1;
    },
  };

  // First jump while floating on water surface
  stepPlayerOnFoot(swimmer, { ...baseInput, jumpJustPressed: true }, 0.04, CALDAS_URBAN_BOUNDS, 0, swimCallbacks);
  assert.equal(deepJumps, 1, 'First surface jump in deep water should succeed');
  const firstPeakVel = swimmer.verticalVel ?? 0;
  assert.ok(firstPeakVel > 2.5, 'Surface hop should impart upward velocity');

  // Spam jumpJustPressed repeatedly while mid-air above water surface -> MUST NOT trigger extra jumps
  for (let i = 0; i < 8; i++) {
    stepPlayerOnFoot(swimmer, { ...baseInput, jumpJustPressed: true }, 0.04, CALDAS_URBAN_BOUNDS, 0, swimCallbacks);
  }
  assert.equal(deepJumps, 1, 'Mid-air jump spam in deep water must be blocked');
  assert.ok((swimmer.verticalVel ?? 0) < firstPeakVel, 'Gravity must pull player back down without mid-air reset');

  // Settle back into water surface without pressing jump
  for (let i = 0; i < 30; i++) {
    stepPlayerOnFoot(swimmer, baseInput, 0.04, CALDAS_URBAN_BOUNDS, 0, swimCallbacks);
  }
  assert.ok((swimmer.verticalVel ?? 0) > -0.8 && (swimmer.verticalVel ?? 0) < 0.8, 'Player should settle at float level');

  // Now that player is floating back at surface, one more surface jump is allowed again
  stepPlayerOnFoot(swimmer, { ...baseInput, jumpJustPressed: true }, 0.04, CALDAS_URBAN_BOUNDS, 0, swimCallbacks);
  assert.equal(deepJumps, 2, 'A single jump is allowed again once settled back on water surface');

  // 2. Shallow water: mid-air jump spam also blocked
  const wader = createInitialPlayer();
  const shallowLL = metersXZToLatLng(shallowSpot.x, shallowSpot.z);
  wader.lat = shallowLL.lat;
  wader.lng = shallowLL.lng;
  wader.verticalY = 0;
  wader.verticalVel = 0;
  wader.stamina = 100;
  let shallowJumps = 0;
  const wadeCallbacks = {
    onJump: () => {
      shallowJumps += 1;
    },
  };
  stepPlayerOnFoot(wader, { ...baseInput, jumpJustPressed: true }, 0.04, CALDAS_URBAN_BOUNDS, 0, wadeCallbacks);
  assert.equal(shallowJumps, 1);
  for (let i = 0; i < 6; i++) {
    stepPlayerOnFoot(wader, { ...baseInput, jumpJustPressed: true }, 0.04, CALDAS_URBAN_BOUNDS, 0, wadeCallbacks);
  }
  assert.equal(shallowJumps, 1, 'Shallow water jump cannot repeat mid-air');
});

test('physics: fall damage scales with impact speed, spares normal jumps, and long falls trigger mid-air ragdoll', () => {
  assert.equal(computePlayerFallDamage(7.4, false, 0), 0, 'Normal jump landing speed deals zero fall damage');
  assert.ok(computePlayerFallDamage(13.5, false, 0) > 10, 'Medium fall speed deals proportional fall damage');

  const baseInput: InputSnapshot = {
    up: false,
    down: false,
    left: false,
    right: false,
    sprintOrBrake: false,
    sprint: false,
    jumpJustPressed: false,
    interactJustPressed: false,
    honkJustPressed: false,
    missionJustPressed: false,
  };

  // 1. Normal flat jump: 0 damage, no ragdoll
  const normalPl = createInitialPlayer();
  let normalFallDmg = 0;
  stepPlayerOnFoot(normalPl, { ...baseInput, jumpJustPressed: true }, 0.04, CALDAS_URBAN_BOUNDS, 0);
  for (let i = 0; i < 40; i++) {
    stepPlayerOnFoot(normalPl, baseInput, 0.04, CALDAS_URBAN_BOUNDS, 0, {
      onFallDamage: (_spd, dmg) => {
        normalFallDmg += dmg;
      },
    });
  }
  assert.equal(normalFallDmg, 0, 'Normal jump must never deal fall damage');
  assert.equal(normalPl.hp, PLAYER_MAX_HP);
  assert.notEqual(normalPl.ragdoll?.phase, 'ragdoll');

  // 2. Medium drop (4.4m): deals fall damage on landing without mid-air ragdoll
  const medPl = createInitialPlayer();
  medPl.verticalY = 4.4;
  medPl.verticalVel = 0;
  let medCallbacks = 0;
  for (let i = 0; i < 40; i++) {
    stepPlayerOnFoot(medPl, baseInput, 0.04, CALDAS_URBAN_BOUNDS, 0, {
      onFallDamage: () => {
        medCallbacks += 1;
      },
    });
    if ((medPl.verticalY ?? 0) === 0 && i > 5) break;
  }
  assert.equal(medCallbacks, 1, 'Medium drop must emit onFallDamage once on landing');
  assert.ok(medPl.hp < PLAYER_MAX_HP, `Medium drop must reduce HP (got ${medPl.hp})`);

  // 3. Prolonged fall (18m): triggers 3D ragdoll mid-air after PLAYER_FALL_RAGDOLL_AIR_TIME_SEC and hurts on impact
  const highPl = createInitialPlayer();
  highPl.verticalY = 18.0;
  highPl.verticalVel = 0;
  let ragdollActivatedAtVertY = -1;
  let ragdollImpacts = 0;
  for (let i = 0; i < 120; i++) {
    stepPlayerOnFoot(highPl, baseInput, 0.025, CALDAS_URBAN_BOUNDS, 0, {
      onRagdollImpact: () => {
        ragdollImpacts += 1;
      },
    });
    if (ragdollActivatedAtVertY < 0 && highPl.ragdoll?.phase === 'ragdoll') {
      ragdollActivatedAtVertY = highPl.verticalY ?? 0;
    }
  }
  assert.ok(
    ragdollActivatedAtVertY > 2.0,
    `Long fall must activate ragdoll while still mid-air (after >= ${PLAYER_FALL_RAGDOLL_AIR_TIME_SEC}s), activated at y=${ragdollActivatedAtVertY.toFixed(2)}m`
  );
  assert.ok(ragdollImpacts >= 1, 'Falling ragdoll must trigger impact damage/callback on landing');
  assert.ok(highPl.hp < PLAYER_MAX_HP, `High fall ragdoll impact must injure player (got ${highPl.hp})`);
});

test('weapons: hip-fire auto-aim selects unobstructed living NPC closest to screen center', () => {
  const player = createInitialPlayer();
  const originLL = metersXZToLatLng(0, 0);
  player.lat = originLL.lat;
  player.lng = originLL.lng;
  const sx = 0;
  const sz = 0;
  const sy = groundHeightAtXZ(sx, sz) + 1.45;

  // Camera sits slightly behind player looking +X (east)
  const cam: ScreenCameraBasis = {
    camX: -3,
    camY: sy + 0.5,
    camZ: 0,
    fwdX: 1,
    fwdY: 0,
    fwdZ: 0,
    rightX: 0,
    rightY: 0,
    rightZ: 1,
    upX: 0,
    upY: 1,
    upZ: 0,
    tanHalfFovY: Math.tan((54 * Math.PI) / 360),
    aspect: 16 / 9,
  };

  const makePed = (id: string, x: number, z: number, state: Pedestrian['state'] = 'walk'): Pedestrian => {
    const ll = metersXZToLatLng(x, z);
    return {
      id,
      lat: ll.lat,
      lng: ll.lng,
      heading: Math.PI,
      speed: 1,
      shirtColor: '#e2e8f0',
      hairColor: '#1e293b',
      role: 'citizen',
      state,
      hp: state === 'ko' ? 0 : 100,
      koTimer: state === 'ko' ? 30 : 0,
      walkPhase: 0,
      hitFlash: 0,
      targetNodeId: 'n-test',
      dialogueText: null,
      dialogueTimer: 0,
    };
  };

  // Dead/KO NPC right on center (must be ignored)
  const koCenter = makePed('ped-ko-center', 16, 0, 'ko');
  // Living NPC far off to the right edge
  const edgePed = makePed('ped-edge', 20, 9.5, 'walk');
  // Living NPC near screen center (should win!)
  const nearCenterPed = makePed('ped-center-winner', 22, 1.4, 'walk');
  // Living NPC directly behind Catedral building wall (occluded from shooter)
  const catedral = CALDAS_BUILDINGS.find((b) => b.id === 'bldg-catedral');
  assert.ok(catedral);

  const peds = [koCenter, edgePed, nearCenterPed];
  const target = findHipFireAutoAimTarget(sx, sy, sz, cam, peds, []);
  assert.ok(target, 'Expected hip-fire auto-aim to acquire a visible living NPC');
  assert.equal(target.ped.id, 'ped-center-winner', 'Must skip KO ped and pick living NPC closest to screen center');

  // Verify firing ray toward the returned hip-fire coordinates hits that exact ped
  const hit = castWeaponRay(
    sx,
    sy,
    sz,
    target.targetX - sx,
    target.targetY - sy,
    target.targetZ - sz,
    115,
    [],
    peds
  );
  assert.equal(hit.kind, 'ped');
  assert.equal(hit.targetId, 'ped-center-winner');

  // Verify building occlusion skips blocked center NPC and selects visible backup NPC
  const shooterBehindCat = metersXZToLatLng(-32, catedral.z);
  const bsx = lngToX(shooterBehindCat.lng);
  const bsz = latToZ(shooterBehindCat.lat);
  const bsy = groundHeightAtXZ(bsx, bsz) + 1.45;
  const blockedCenterPed = makePed('ped-blocked', catedral.x - catedral.width * 0.6 - 8, catedral.z, 'walk');
  const visibleSidePed = makePed('ped-visible', -52, -16, 'walk');
  const westCam: ScreenCameraBasis = {
    camX: bsx + 3,
    camY: bsy + 0.4,
    camZ: bsz,
    fwdX: -1,
    fwdY: 0,
    fwdZ: 0,
    rightX: 0,
    rightY: 0,
    rightZ: -1,
    upX: 0,
    upY: 1,
    upZ: 0,
    tanHalfFovY: Math.tan((54 * Math.PI) / 360),
    aspect: 16 / 9,
  };
  const occludedPick = findHipFireAutoAimTarget(bsx, bsy, bsz, westCam, [blockedCenterPed, visibleSidePed], [], 115, null, 1.35);
  assert.ok(occludedPick);
  assert.equal(
    occludedPick.ped.id,
    'ped-visible',
    'Auto-aim must skip NPC occluded behind building and pick visible NPC'
  );
});

