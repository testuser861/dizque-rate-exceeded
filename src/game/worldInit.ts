import {
  CALDAS_ROAD_NODES,
  findBestSidewalkPointForSegmentXZ,
  findNearestRoadNodeXZ,
  getRightLaneOffsetForSegment,
  getRoadNodeById,
  getRoadSegmentBetween,
  isInsideUrbanBoundsXZ,
  isOnAsphaltRoadXZ,
  isPointInsideStaticColliderXZ,
  latToZ,
  lngToX,
  metersXZToLatLng,
  pickVehicleKindForRoadClass,
  projectToSidewalkXZ,
  surfaceHeightAtXZ,
} from './geo';
import {
  GRENADE_INITIAL_AMMO,
  GRENADE_MAX_AMMO,
  MOLOTOV_INITIAL_AMMO,
  MOLOTOV_MAX_AMMO,
} from './molotov';
import { pushPointOutOfWorld } from './physics';
import type { Pedestrian, PlayerState, Vehicle, VehicleKind } from './types';

export interface VehicleSpec {
  name: string;
  maxSpeed: number;
  accel: number;
  turnRate: number;
  lengthM: number;
  widthM: number;
  mass: number;
  hp: number;
  colors: string[];
  accentColor: string;
}

export const VEHICLE_SPECS: Record<VehicleKind, VehicleSpec> = {
  taxi: {
    name: 'Taxi Caldeño',
    maxSpeed: 34, // ~122 km/h
    accel: 9.8,
    turnRate: 2.55,
    lengthM: 4.35,
    widthM: 1.82,
    mass: 1350,
    hp: 290,
    colors: ['#f5b800', '#eab308'],
    accentColor: '#111827',
  },
  sedan: {
    name: 'Sedán Aburrá',
    maxSpeed: 36,
    accel: 10.4,
    turnRate: 2.6,
    lengthM: 4.45,
    widthM: 1.84,
    mass: 1400,
    hp: 280,
    colors: ['#dc2626', '#2563eb', '#e2e8f0', '#059669', '#334155'],
    accentColor: '#94a3b8',
  },
  suv: {
    name: 'Campero 4x4 Montaña',
    maxSpeed: 33,
    accel: 9.0,
    turnRate: 2.2,
    lengthM: 4.75,
    widthM: 2.02,
    mass: 1950,
    hp: 420,
    colors: ['#166534', '#7c2d12', '#1e293b', '#b45309'],
    accentColor: '#e2e8f0',
  },
  police: {
    name: 'Patrulla Policía Caldas',
    maxSpeed: 47, // ~169 km/h aggressive interceptor
    accel: 16.5,
    turnRate: 3.1,
    lengthM: 4.6,
    widthM: 1.88,
    mass: 1600,
    hp: 380,
    colors: ['#f8fafc'],
    accentColor: '#15803d',
  },
  chiva: {
    name: 'Chiva / Buseta Sur',
    maxSpeed: 26,
    accel: 6.4,
    turnRate: 1.75,
    lengthM: 7.1,
    widthM: 2.38,
    mass: 4200,
    hp: 620,
    colors: ['#0284c7', '#be123c', '#0f766e'],
    accentColor: '#f59e0b',
  },
  moto: {
    name: 'Moto Urbana 200',
    maxSpeed: 41, // ~148 km/h
    accel: 14.0,
    turnRate: 3.35,
    lengthM: 2.15,
    widthM: 0.85,
    mass: 240,
    hp: 165,
    colors: ['#ef4444', '#111827', '#0ea5e9', '#f97316'],
    accentColor: '#f4f1ea',
  },
};

export const PLAYER_MAX_HP = 200;

export function createInitialPlayer(): PlayerState {
  // Spawn right along the open northern edge of real Parque Principal Santander facing Calle 129 Sur (-PI/2)
  const safe = pushPointOutOfWorld(2.5, -24.5, 1.0);
  const spawnLL = metersXZToLatLng(safe.x, safe.z);
  return {
    lat: spawnLL.lat,
    lng: spawnLL.lng,
    heading: -Math.PI / 2,
    speed: 0,
    hp: PLAYER_MAX_HP,
    maxHp: PLAYER_MAX_HP,
    stamina: 100,
    cash: 250,
    wantedLevel: 0,
    wantedState: 'none',
    wantedTimer: 0,
    wantedEscaping: false,
    wantedEvadeProgress: 0,
    wantedCooldownLeft: 0,
    wantedSightLostTimer: 0,
    wantedDispatchLeft: 0,
    policeCatchupLeft: 0,
    crimeLat: null,
    crimeLng: null,
    crimeRadiusM: 0,
    bustedProgress: 0,
    bustedDone: false,
    vehicleId: null,
    walkPhase: 0,
    hitFlash: 0,
    verticalY: 0,
    verticalVel: 0,
    equippedWeapon: 'unarmed',
    pistolAmmo: 12,
    pistolMagSize: 12,
    molotovAmmo: MOLOTOV_INITIAL_AMMO,
    molotovMaxAmmo: MOLOTOV_MAX_AMMO,
    grenadeAmmo: GRENADE_INITIAL_AMMO,
    grenadeMaxAmmo: GRENADE_MAX_AMMO,
    policeLethalAuthorized: false,
  };
}

function makeVehicleAtXZ(
  id: string,
  kind: VehicleKind,
  rawX: number,
  rawZ: number,
  heading: number,
  occupiedBy: 'none' | 'npc',
  targetNodeId: string,
  prevNodeId: string,
  colorIndex = 0
): Vehicle {
  const spec = VEHICLE_SPECS[kind];
  const safe = pushPointOutOfWorld(rawX, rawZ, spec.widthM * 0.55);
  const ll = metersXZToLatLng(safe.x, safe.z);
  return {
    id,
    kind,
    name: spec.name,
    lat: ll.lat,
    lng: ll.lng,
    heading,
    speed: occupiedBy === 'npc' ? spec.maxSpeed * 0.34 : 0,
    lateralSpeed: 0,
    steerAngle: 0,
    pitchImpulse: 0,
    rollAngle: 0,
    suspOffset: 0,
    suspVel: 0,
    yawVel: 0,
    bodyY: surfaceHeightAtXZ(safe.x, safe.z),
    verticalY: 0,
    verticalVel: 0,
    bodyPitch: 0,
    pitchVel: 0,
    bodyRoll: 0,
    rollVel: 0,
    wheelDroop: [0, 0, 0, 0],
    groundedWheelCount: kind === 'moto' ? 2 : 4,
    braking: false,
    reversing: false,
    handbraking: false,
    gear: 1,
    rpmNorm: 0.16,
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
    color: spec.colors[colorIndex % spec.colors.length],
    accentColor: spec.accentColor,
    occupiedBy,
    driverHp: kind === 'police' ? 110 : 80,
    sirenOn: false,
    hitFlash: 0,
    doorOpenAngle: 0,
    aiTargetNodeId: targetNodeId,
    aiPrevNodeId: prevNodeId,
    aiWaitTimer: 0,
  };
}

export function createInitialVehicles(): Vehicle[] {
  const nNorth = findNearestRoadNodeXZ(8, -35, 1);
  const nWest = findNearestRoadNodeXZ(-31, 6, 1);
  const nEast = findNearestRoadNodeXZ(36, 10, 1);
  const nSouth = findNearestRoadNodeXZ(12, 36, 1);

  const list: Vehicle[] = [
    // Hero parked vehicles along real Calle 129 Sur & Parque Principal perimeter
    makeVehicleAtXZ('veh-hero-taxi', 'taxi', 7.5, -34.2, -0.06, 'none', nNorth.neighbors[0] ?? nNorth.id, nNorth.id, 0),
    makeVehicleAtXZ('veh-hero-moto', 'moto', -4.5, -33.2, Math.PI - 0.06, 'none', nNorth.neighbors[0] ?? nNorth.id, nNorth.id, 0),
    makeVehicleAtXZ('veh-hero-suv', 'suv', -31.5, 6.0, -Math.PI / 2, 'none', nWest.neighbors[0] ?? nWest.id, nWest.id, 0),
    makeVehicleAtXZ('veh-hero-chiva', 'chiva', 35.5, 10.0, Math.PI / 2, 'none', nEast.neighbors[0] ?? nEast.id, nEast.id, 0),
    makeVehicleAtXZ('veh-hero-sedan', 'sedan', 14.0, 36.2, Math.PI, 'none', nSouth.neighbors[0] ?? nSouth.id, nSouth.id, 1),
  ];

  // Spread 18 NPC vehicles evenly across real Caldas drivable streets in their right lane
  const targetCount = 18;
  const totalNodes = CALDAS_ROAD_NODES.length;
  const stride = Math.max(1, Math.floor(totalNodes / (targetCount + 4)));
  const placedVehXZ: Array<{ x: number; z: number }> = list.map((v) => ({
    x: lngToX(v.lng),
    z: latToZ(v.lat),
  }));
  let idx = 0;

  for (let nIdx = 0; nIdx < totalNodes && idx < targetCount; nIdx += stride) {
    const node = CALDAS_ROAD_NODES[nIdx];
    const nx = lngToX(node.lng);
    const nz = latToZ(node.lat);
    // Keep immediate spawn plaza clear so NPC cars don't spawn on top of hero cars
    if (Math.hypot(nx - 2, nz + 30) < 42) continue;

    const neighborId = node.neighbors[0];
    const nb = neighborId ? getRoadNodeById(neighborId) : undefined;
    if (!nb) continue;

    const seg = getRoadSegmentBetween(node.id, nb.id);
    if (seg && seg.roadClass === 5) continue;

    const bx = lngToX(nb.lng);
    const bz = latToZ(nb.lat);
    const dx = bx - nx;
    const dz = bz - nz;
    const segLen = Math.hypot(dx, dz) || 1;
    const dirX = dx / segLen;
    const dirZ = dz / segLen;
    const rightX = -dirZ;
    const rightZ = dirX;
    const laneOff = getRightLaneOffsetForSegment(seg);
    const spawnX = nx + dirX * Math.min(4.0, segLen * 0.25) + rightX * laneOff;
    const spawnZ = nz + dirZ * Math.min(4.0, segLen * 0.25) + rightZ * laneOff;

    let tooClose = false;
    for (let p = 0; p < placedVehXZ.length; p++) {
      const pdx = spawnX - placedVehXZ[p].x;
      const pdz = spawnZ - placedVehXZ[p].z;
      if (pdx * pdx + pdz * pdz < 14 * 14) {
        tooClose = true;
        break;
      }
    }
    if (tooClose) continue;

    const heading = Math.atan2(dirZ, dirX);
    const kind = pickVehicleKindForRoadClass(seg?.roadClass ?? 2, ((idx * 0.37 + 0.13) % 1));
    const veh = makeVehicleAtXZ(`veh-ai-${idx}`, kind, spawnX, spawnZ, heading, 'npc', nb.id, node.id, idx);
    list.push(veh);
    placedVehXZ.push({ x: lngToX(veh.lng), z: latToZ(veh.lat) });
    idx++;
  }

  return list;
}

const SHIRT_COLORS = ['#0284c7', '#e11d48', '#d97706', '#059669', '#7c3aed', '#475569', '#f59e0b'];
const HAIR_COLORS = ['#111827', '#3f2e21', '#27272a', '#78350f'];

const CITIZEN_QUOTES = [
  '¡Qué chimba de clima hoy en Caldas!',
  '¿Va pa’ La Inmaculada o pa’l Estadio?',
  'Cuidado bajando por la Carrera 50.',
  'Un tintico en el Parque Principal cae perfecto.',
  'Ojo pues que la patrulla está rondando.',
  'Por la Calle 129 Sur hay buen comercio.',
];

const VENDOR_QUOTES = [
  '¡Empanaditas calientes y tinto!',
  '¡Arepas de chócolo recién hechas!',
  '¡Frutica fresca del sur del valle!',
];

const POLICE_QUOTES = [
  'Circular con precaución por el centro.',
  'Patrullaje preventivo en Parque Santander.',
];

export function createInitialPedestrians(): Pedestrian[] {
  const list: Pedestrian[] = [];
  const total = 28;
  const stride = Math.max(1, Math.floor(CALDAS_ROAD_NODES.length / total));
  const placedPedXZ: Array<{ x: number; z: number }> = [];

  const isSpotClear = (cx: number, cz: number, minDist = 3.8): boolean => {
    const minD2 = minDist * minDist;
    for (let k = 0; k < placedPedXZ.length; k++) {
      const dx = cx - placedPedXZ[k].x;
      const dz = cz - placedPedXZ[k].z;
      if (dx * dx + dz * dz < minD2) return false;
    }
    return true;
  };

  for (let i = 0; i < total; i++) {
    let x = 0;
    let z = 0;
    let heading = 0;
    let targetNodeId = 'plaza';
    let prevNodeId = 'plaza';
    let sidewalkSide: 1 | -1 = i % 2 === 0 ? 1 : -1;
    let found = false;

    if (i < 6) {
      // Stroll inside cobblestone Parque Principal Santander plaza (strictly off perimeter streets & colliders)
      for (let pTry = 0; pTry < 12 && !found; pTry++) {
        const ang = ((i + pTry * 0.25) / 6) * Math.PI * 2;
        const rad = 11.5 + ((i + pTry) % 3) * 3.2;
        const rawX = Math.cos(ang) * rad;
        const rawZ = Math.sin(ang) * rad;
        const cand = pushPointOutOfWorld(rawX, rawZ, 0.52);
        if (
          !isOnAsphaltRoadXZ(cand.x, cand.z, 0.35) &&
          !isPointInsideStaticColliderXZ(cand.x, cand.z, 0.55) &&
          isSpotClear(cand.x, cand.z, 4.0)
        ) {
          x = cand.x;
          z = cand.z;
          heading = ang + Math.PI / 2;
          prevNodeId = 'plaza';
          targetNodeId = 'plaza';
          found = true;
        }
      }
    }

    if (!found) {
      for (let attempt = 0; attempt < 28 && !found; attempt++) {
        const node = CALDAS_ROAD_NODES[((i + attempt * 7) * stride) % CALDAS_ROAD_NODES.length];
        if (!node.neighbors || node.neighbors.length === 0) continue;
        const nextId = node.neighbors[(i + attempt) % node.neighbors.length];
        const nb = getRoadNodeById(nextId);
        if (!nb) continue;
        const seg = getRoadSegmentBetween(node.id, nb.id);
        if (!seg || seg.roadClass === 5) continue;

        const t = 0.25 + ((attempt % 3) * 0.25);
        const midX = lngToX(node.lng) * (1 - t) + lngToX(nb.lng) * t;
        const midZ = latToZ(node.lat) * (1 - t) + latToZ(nb.lat) * t;
        const sw = findBestSidewalkPointForSegmentXZ(seg, midX, midZ, sidewalkSide);
        if (!sw.onSidewalk) continue;
        if (!isInsideUrbanBoundsXZ(sw.x, sw.z, 12)) continue;
        const safeSw = pushPointOutOfWorld(sw.x, sw.z, 0.52);
        if (Math.hypot(safeSw.x - sw.x, safeSw.z - sw.z) > 0.35) continue;
        if (
          !isInsideUrbanBoundsXZ(safeSw.x, safeSw.z, 12) ||
          isOnAsphaltRoadXZ(safeSw.x, safeSw.z, 0.35) ||
          isPointInsideStaticColliderXZ(safeSw.x, safeSw.z, 0.55)
        ) {
          continue;
        }
        if (!isSpotClear(safeSw.x, safeSw.z, 4.0)) continue;

        x = safeSw.x;
        z = safeSw.z;
        const segForwardMatches = seg.aId === node.id && seg.bId === nb.id;
        heading = segForwardMatches ? sw.heading : sw.heading + Math.PI;
        sidewalkSide = sw.side;
        prevNodeId = node.id;
        targetNodeId = nb.id;
        found = true;
      }
    }

    if (!found) {
      // Safe spiral inside Parque plaza with strict asphalt, collider, and ped spacing checks
      for (let rTry = 0; rTry < 48 && !found; rTry++) {
        const ang = ((i * 2.39996 + rTry * 0.65) % (Math.PI * 2));
        const rad = 10.2 + (rTry % 5) * 2.1;
        const cand = pushPointOutOfWorld(Math.cos(ang) * rad, Math.sin(ang) * rad, 0.52);
        if (
          !isOnAsphaltRoadXZ(cand.x, cand.z, 0.35) &&
          !isPointInsideStaticColliderXZ(cand.x, cand.z, 0.55) &&
          isSpotClear(cand.x, cand.z, 2.6)
        ) {
          x = cand.x;
          z = cand.z;
          heading = ang + Math.PI / 2;
          prevNodeId = 'plaza';
          targetNodeId = 'plaza';
          found = true;
        }
      }
    }

    if (!found) continue;

    const safe = pushPointOutOfWorld(x, z, 0.5);
    if (
      isOnAsphaltRoadXZ(safe.x, safe.z, 0.3) ||
      isPointInsideStaticColliderXZ(safe.x, safe.z, 0.5) ||
      !isSpotClear(safe.x, safe.z, 2.4)
    ) {
      continue;
    }

    placedPedXZ.push({ x: safe.x, z: safe.z });
    const ll = metersXZToLatLng(safe.x, safe.z);
    const role: Pedestrian['role'] =
      i % 9 === 0 ? 'police' : i % 4 === 0 ? 'vendor' : 'citizen';
    const quotes =
      role === 'police' ? POLICE_QUOTES : role === 'vendor' ? VENDOR_QUOTES : CITIZEN_QUOTES;
    const walkSpeed = role === 'vendor' ? 0.55 : 1.45 + (i % 3) * 0.25;

    list.push({
      id: `ped-${i}`,
      lat: ll.lat,
      lng: ll.lng,
      heading,
      speed: walkSpeed,
      walkSpeed,
      shirtColor: role === 'police' ? '#15803d' : SHIRT_COLORS[i % SHIRT_COLORS.length],
      hairColor: HAIR_COLORS[i % HAIR_COLORS.length],
      role,
      state: 'walk',
      koTimer: 0,
      walkPhase: i * 0.7,
      hitFlash: 0,
      targetNodeId,
      prevNodeId,
      sidewalkSide,
      isCrossing: false,
      crossingCooldown: (i % 5) * 1.4,
      waitAtSignal: false,
      hp: role === 'police' ? 130 : 100,
      maxHp: role === 'police' ? 130 : 100,
      panicTimer: 0,
      dialogueText: null,
      calmQuote: quotes[i % quotes.length],
      dialogueKind: 'calm',
      dialogueTimer: 0,
      dialogueCooldown: 0,
      gazeDwellSec: 0,
      aimPanicCooldown: 0,
    });
  }

  return list;
}
