import {
  CALDAS_ROAD_SEGMENTS,
  findBestSidewalkPointForSegmentXZ,
  getRightLaneOffsetForSegment,
  getRoadNodeById,
  isInsideUrbanBoundsXZ,
  isOnAsphaltRoadXZ,
  isPointInsideStaticColliderXZ,
  latToZ,
  lngToX,
  metersXZToLatLng,
  pickVehicleKindForRoadClass,
  surfaceHeightAtXZ,
} from './geo';
import { pushPointOutOfWorld } from './physics';
import { resolvePedWalkSpeed, type Pedestrian, type PlayerState, type RoadSegment, type Vehicle, type VehicleKind } from './types';
import { VEHICLE_SPECS } from './worldInit';
import { resetVehiclePanelDamage } from './vehiclePanelDamage';

export interface PopulationStreamConfig {
  targetNpcVehicles: number;
  targetPeds: number;
  vehicleDespawnDistM: number;
  vehicleSpawnMinM: number;
  vehicleSpawnMaxM: number;
  pedDespawnDistM: number;
  pedSpawnMinM: number;
  pedSpawnMaxM: number;
}

export interface PopulationStreamResult {
  recycledVehicles: number;
  recycledPeds: number;
}

const STREAM_SHIRT_COLORS = [
  '#0284c7',
  '#e11d48',
  '#d97706',
  '#059669',
  '#7c3aed',
  '#475569',
  '#f59e0b',
];
const STREAM_HAIR_COLORS = ['#111827', '#3f2e21', '#27272a', '#78350f'];
const STREAM_CITIZEN_QUOTES = [
  '¡Qué chimba de clima hoy en Caldas!',
  '¿Va pa’ La Inmaculada o pa’l Estadio?',
  'Cuidado bajando por la Carrera 50.',
  'Un tintico en el Parque Principal cae perfecto.',
  'Ojo pues que la patrulla está rondando.',
  'Por la Calle 129 Sur hay buen comercio.',
];
const STREAM_VENDOR_QUOTES = [
  '¡Empanaditas calientes y tinto!',
  '¡Arepas de chócolo recién hechas!',
  '¡Frutica fresca del sur del valle!',
];
const STREAM_POLICE_QUOTES = [
  'Circular con precaución por el centro.',
  'Patrullaje preventivo en Parque Santander.',
];

interface DrivableSegEntry {
  seg: RoadSegment;
  midX: number;
  midZ: number;
  dirX: number;
  dirZ: number;
  len: number;
}

const DRIVABLE_SEGMENTS: DrivableSegEntry[] = (() => {
  const list: DrivableSegEntry[] = [];
  for (let i = 0; i < CALDAS_ROAD_SEGMENTS.length; i++) {
    const seg = CALDAS_ROAD_SEGMENTS[i];
    if (seg.roadClass >= 5) continue;
    if (!getRoadNodeById(seg.aId) || !getRoadNodeById(seg.bId)) continue;
    const dx = seg.bx - seg.ax;
    const dz = seg.bz - seg.az;
    const len = Math.hypot(dx, dz);
    if (len < 1.2) continue;
    list.push({
      seg,
      midX: (seg.ax + seg.bx) * 0.5,
      midZ: (seg.az + seg.bz) * 0.5,
      dirX: dx / len,
      dirZ: dz / len,
      len,
    });
  }
  return list;
})();

// Pre-allocated typed-array scratch buffers & entity pools (zero steady-state GC)
let _avoidVehX = new Float64Array(256);
let _avoidVehZ = new Float64Array(256);
let _avoidVehCount = 0;

let _avoidPedX = new Float64Array(384);
let _avoidPedZ = new Float64Array(384);
let _avoidPedCount = 0;

let _pruneIdx = new Int32Array(256);
let _pruneDist2 = new Float64Array(256);
let _dropFlags = new Uint8Array(384);

const _recycledVehiclePool: Vehicle[] = [];
const _recycledPedPool: Pedestrian[] = [];
const MAX_ENTITY_POOL_SIZE = 64;

function pushAvoidVeh(x: number, z: number): void {
  if (_avoidVehCount >= _avoidVehX.length) {
    const nextCap = _avoidVehX.length * 2;
    const nx = new Float64Array(nextCap);
    const nz = new Float64Array(nextCap);
    nx.set(_avoidVehX);
    nz.set(_avoidVehZ);
    _avoidVehX = nx;
    _avoidVehZ = nz;
  }
  _avoidVehX[_avoidVehCount] = x;
  _avoidVehZ[_avoidVehCount] = z;
  _avoidVehCount++;
}

function pushAvoidPed(x: number, z: number): void {
  if (_avoidPedCount >= _avoidPedX.length) {
    const nextCap = _avoidPedX.length * 2;
    const nx = new Float64Array(nextCap);
    const nz = new Float64Array(nextCap);
    nx.set(_avoidPedX);
    nz.set(_avoidPedZ);
    _avoidPedX = nx;
    _avoidPedZ = nz;
  }
  _avoidPedX[_avoidPedCount] = x;
  _avoidPedZ[_avoidPedCount] = z;
  _avoidPedCount++;
}

function ensurePruneCap(needed: number): void {
  if (needed > _pruneIdx.length) {
    const cap = Math.max(needed, _pruneIdx.length * 2);
    _pruneIdx = new Int32Array(cap);
    _pruneDist2 = new Float64Array(cap);
  }
  if (needed > _dropFlags.length) {
    _dropFlags = new Uint8Array(Math.max(needed, _dropFlags.length * 2));
  }
}

function isClearOfBuf(
  x: number,
  z: number,
  bufX: Float64Array,
  bufZ: Float64Array,
  count: number,
  minClearanceM: number
): boolean {
  const clear2 = minClearanceM * minClearanceM;
  for (let a = 0; a < count; a++) {
    const adx = x - bufX[a];
    const adz = z - bufZ[a];
    if (adx * adx + adz * adz < clear2) return false;
  }
  return true;
}

interface SegmentSpawnCandidate {
  segEntry: DrivableSegEntry;
  baseX: number;
  baseZ: number;
  forwardDir: boolean;
}

const _reusableCand: SegmentSpawnCandidate = {
  segEntry: DRIVABLE_SEGMENTS[0],
  baseX: 0,
  baseZ: 0,
  forwardDir: true,
};

const _passMin = [0, 0];
const _passMax = [0, 0];
const _tThree = [0.22, 0.5, 0.78];
const _tOne = [0.5];

function pickBubbleSegmentCandidate(
  px: number,
  pz: number,
  heading: number,
  speed: number,
  minR: number,
  maxR: number,
  avoidX: Float64Array,
  avoidZ: Float64Array,
  avoidCount: number,
  minClearanceM: number,
  rng: () => number,
  preferSidewalks = false
): SegmentSpawnCandidate | null {
  const total = DRIVABLE_SEGMENTS.length;
  if (total === 0) return null;

  const fwdX = Math.cos(heading);
  const fwdZ = Math.sin(heading);
  const preferAhead = speed > 4.0;

  _passMin[0] = minR;
  _passMax[0] = maxR;
  _passMin[1] = Math.max(24, minR * 0.55);
  _passMax[1] = maxR * 1.45;

  for (let passIdx = 0; passIdx < 2; passIdx++) {
    const rMin = _passMin[passIdx];
    const rMax = _passMax[passIdx];
    const rMin2 = rMin * rMin;
    const rMax2 = rMax * rMax;

    let hasBest = false;
    let bestScore = -Infinity;
    let bestEntry = DRIVABLE_SEGMENTS[0];
    let bestX = 0;
    let bestZ = 0;
    let bestFwd = true;
    const start = Math.floor(rng() * total);

    for (let k = 0; k < total; k++) {
      const entry = DRIVABLE_SEGMENTS[(start + k) % total];
      const seg = entry.seg;
      const mdx = entry.midX - px;
      const mdz = entry.midZ - pz;
      const maxReach = rMax + entry.len * 0.55;
      if (mdx * mdx + mdz * mdz > maxReach * maxReach) continue;

      const tOffsets = entry.len > 36 ? _tThree : _tOne;
      for (let ti = 0; ti < tOffsets.length; ti++) {
        const t = tOffsets[ti];
        const bx = seg.ax + (seg.bx - seg.ax) * t;
        const bz = seg.az + (seg.bz - seg.az) * t;
        const dx = bx - px;
        const dz = bz - pz;
        const d2 = dx * dx + dz * dz;
        if (d2 < rMin2 || d2 > rMax2) continue;
        if (!isClearOfBuf(bx, bz, avoidX, avoidZ, avoidCount, minClearanceM)) continue;

        const invD = 1 / Math.sqrt(d2);
        const forwardDot = (dx * fwdX + dz * fwdZ) * invD;
        const classBonus =
          preferSidewalks
            ? seg.roadClass === 0
              ? -0.25
              : seg.roadClass <= 3
              ? 0.25
              : 0.1
            : seg.roadClass <= 1
            ? 0.35
            : seg.roadClass <= 3
            ? 0.2
            : 0.0;
        const score = (preferAhead ? forwardDot * 1.1 : 0) + classBonus + rng() * 0.42;
        if (score > bestScore) {
          bestScore = score;
          hasBest = true;
          bestEntry = entry;
          bestX = bx;
          bestZ = bz;
          bestFwd = rng() < 0.5;
          if (bestScore > 1.45) {
            _reusableCand.segEntry = bestEntry;
            _reusableCand.baseX = bestX;
            _reusableCand.baseZ = bestZ;
            _reusableCand.forwardDir = bestFwd;
            return _reusableCand;
          }
        }
      }
    }

    if (hasBest) {
      _reusableCand.segEntry = bestEntry;
      _reusableCand.baseX = bestX;
      _reusableCand.baseZ = bestZ;
      _reusableCand.forwardDir = bestFwd;
      return _reusableCand;
    }
  }

  return null;
}

function applyVehicleSpecToExisting(v: Vehicle, kind: VehicleKind, colorSeed: number): void {
  const spec = VEHICLE_SPECS[kind];
  v.kind = kind;
  v.name = spec.name;
  v.maxSpeed = spec.maxSpeed;
  v.accel = spec.accel;
  v.turnRate = spec.turnRate;
  v.lengthM = spec.lengthM;
  v.widthM = spec.widthM;
  v.mass = spec.mass;
  v.maxHp = spec.hp;
  v.hp = spec.hp;
  v.color = spec.colors[colorSeed % spec.colors.length];
  v.accentColor = spec.accentColor;
}

function resetRecycledVehicle(
  v: Vehicle,
  lat: number,
  lng: number,
  heading: number,
  targetNodeId: string,
  prevNodeId: string
): void {
  const rx = lngToX(lng);
  const rz = latToZ(lat);
  const surfY = surfaceHeightAtXZ(rx, rz);

  v.lat = lat;
  v.lng = lng;
  v.heading = heading;
  v.speed = v.maxSpeed * 0.34;
  v.lateralSpeed = 0;
  v.steerAngle = 0;
  v.pitchImpulse = 0;
  v.rollAngle = 0;
  v.suspOffset = 0;
  v.suspVel = 0;
  v.yawVel = 0;
  v.bodyY = surfY;
  v.verticalY = 0;
  v.verticalVel = 0;
  v.bodyPitch = 0;
  v.pitchVel = 0;
  v.bodyRoll = 0;
  v.rollVel = 0;
  v.wheelDroop = [0, 0, 0, 0];
  v.groundedWheelCount = v.kind === 'moto' ? 2 : 4;
  v.tractionLossTimer = 0;
  v.impactShudder = 0;
  v.impactStunTimer = 0;
  v.fallen = false;
  v.fallAngle = 0;
  v.fallAngularVel = 0;
  v.fallSide = undefined;
  v.coastingDriverless = false;
  v.motoUnbalanced = false;
  v.driverDead = false;
  v.inWater = false;
  v.waterDamaged = false;
  v.waterSubmergeTime = 0;
  v.braking = false;
  v.reversing = false;
  v.handbraking = false;
  v.gear = 1;
  v.rpmNorm = 0.18;
  v.hp = v.maxHp;
  v.onFire = false;
  v.fireTimer = 0;
  v.exploded = false;
  resetVehiclePanelDamage(v);
  v.smokeTimer = 0;
  v.occupiedBy = 'npc';
  v.driverHp = v.kind === 'police' ? 110 : 80;
  v.sirenOn = false;
  v.hitFlash = 0;
  v.doorOpenAngle = 0;
  v.brokenWindows = undefined;
  v.aiTargetNodeId = targetNodeId;
  v.aiPrevNodeId = prevNodeId;
  v.aiWaitTimer = 0;
  v.aiPursuitRole = undefined;
  v.aiPursuitRouteIds = undefined;
  v.aiPursuitRouteTimer = 0;
  v.aiStuckTimer = 0;
  v.aiReverseTimer = 0;
  v.aiPoliceBoostTimer = 0;
  v.aiPoliceDisembarked = false;
}

function computeRightLaneSpawn(
  cand: SegmentSpawnCandidate,
  vehWidthM: number,
  out: { x: number; z: number; heading: number; prevNodeId: string; targetNodeId: string }
): void {
  const { seg, dirX, dirZ } = cand.segEntry;
  const travelSign = cand.forwardDir ? 1 : -1;
  const travelDirX = dirX * travelSign;
  const travelDirZ = dirZ * travelSign;
  const rightX = -travelDirZ;
  const rightZ = travelDirX;
  const laneOffset = getRightLaneOffsetForSegment(seg);
  const laneX = cand.baseX + rightX * laneOffset;
  const laneZ = cand.baseZ + rightZ * laneOffset;
  const safe = pushPointOutOfWorld(laneX, laneZ, vehWidthM * 0.55);
  out.x = safe.x;
  out.z = safe.z;
  out.heading = Math.atan2(travelDirZ, travelDirX);
  out.prevNodeId = cand.forwardDir ? seg.aId : seg.bId;
  out.targetNodeId = cand.forwardDir ? seg.bId : seg.aId;
}

const _spawnOut = { x: 0, z: 0, heading: 0, prevNodeId: '', targetNodeId: '' };

/**
 * Dynamically maintains an active population bubble of NPC vehicles and pedestrians
 * centered around the player's current location in Caldas using pooled simulation objects
 * and pre-allocated typed arrays (zero per-tick heap churn).
 */
export function syncWorldPopulationBubble(
  player: PlayerState,
  vehicles: Vehicle[],
  peds: Pedestrian[],
  config: PopulationStreamConfig,
  nextIdCounter: { vehicle: number; ped: number },
  rng: () => number = Math.random
): PopulationStreamResult {
  const px = lngToX(player.lng);
  const pz = latToZ(player.lat);
  const vehDespawn2 = config.vehicleDespawnDistM * config.vehicleDespawnDistM;
  const pedDespawn2 = config.pedDespawnDistM * config.pedDespawnDistM;

  let recycledVehicles = 0;
  let recycledPeds = 0;

  ensurePruneCap(Math.max(vehicles.length, peds.length) + 8);
  _avoidVehCount = 0;
  pushAvoidVeh(px, pz);

  let ambientCount = 0;
  for (let i = 0; i < vehicles.length; i++) {
    const v = vehicles[i];
    const vx = lngToX(v.lng);
    const vz = latToZ(v.lat);
    pushAvoidVeh(vx, vz);

    if (v.occupiedBy === 'player' || v.id.startsWith('veh-hero-') || v.onFire) continue;
    if (v.kind === 'police' && player.wantedLevel > 0 && v.hp > 0) continue;

    const dx = vx - px;
    const dz = vz - pz;
    const dist2 = dx * dx + dz * dz;
    const isWreckedFar = v.hp <= 0 && dist2 > 65 * 65;
    const isTooFar = dist2 > vehDespawn2;
    if (v.occupiedBy === 'npc' || isWreckedFar || isTooFar) {
      _pruneIdx[ambientCount] = i;
      _pruneDist2[ambientCount] = dist2;
      ambientCount++;
    }
  }

  // Prune excess ambient NPC vehicles into pooled storage if density setting was lowered
  if (ambientCount > config.targetNpcVehicles) {
    // Selection sort top `toRemove` farthest items (avoids creating objects/arrays)
    const toRemove = ambientCount - config.targetNpcVehicles;
    _dropFlags.fill(0, 0, vehicles.length);
    let droppedAny = false;

    for (let r = 0; r < toRemove; r++) {
      let maxPos = r;
      let maxD2 = _pruneDist2[r];
      for (let j = r + 1; j < ambientCount; j++) {
        if (_pruneDist2[j] > maxD2) {
          maxD2 = _pruneDist2[j];
          maxPos = j;
        }
      }
      if (maxPos !== r) {
        const ti = _pruneIdx[r];
        _pruneIdx[r] = _pruneIdx[maxPos];
        _pruneIdx[maxPos] = ti;
        const td = _pruneDist2[r];
        _pruneDist2[r] = _pruneDist2[maxPos];
        _pruneDist2[maxPos] = td;
      }
      const origIdx = _pruneIdx[r];
      if (
        !vehicles[origIdx].onFire &&
        (_pruneDist2[r] > 85 * 85 || (vehicles[origIdx].hp <= 0 && _pruneDist2[r] > 65 * 65))
      ) {
        _dropFlags[origIdx] = 1;
        droppedAny = true;
      }
    }

    if (droppedAny) {
      let write = 0;
      for (let i = 0; i < vehicles.length; i++) {
        if (_dropFlags[i]) {
          if (_recycledVehiclePool.length < MAX_ENTITY_POOL_SIZE) {
            _recycledVehiclePool.push(vehicles[i]);
          }
        } else {
          vehicles[write++] = vehicles[i];
        }
      }
      vehicles.length = write;
    }
  }

  // Recycle out-of-bubble or far wrecked ambient vehicles in-place
  let currentAmbientCount = 0;
  for (let i = 0; i < vehicles.length; i++) {
    const v = vehicles[i];
    if (v.occupiedBy === 'player' || v.id.startsWith('veh-hero-') || v.onFire) continue;
    if (v.kind === 'police' && player.wantedLevel > 0 && v.hp > 0) continue;
    currentAmbientCount++;

    const vx = lngToX(v.lng);
    const vz = latToZ(v.lat);
    const dx = vx - px;
    const dz = vz - pz;
    const dist2 = dx * dx + dz * dz;
    const needsRecycle = !v.onFire && (dist2 > vehDespawn2 || (v.hp <= 0 && dist2 > 65 * 65));
    if (!needsRecycle) continue;

    const cand = pickBubbleSegmentCandidate(
      px,
      pz,
      player.heading,
      player.speed,
      config.vehicleSpawnMinM,
      config.vehicleSpawnMaxM,
      _avoidVehX,
      _avoidVehZ,
      _avoidVehCount,
      14,
      rng,
      false
    );
    if (!cand) continue;

    const nextKind = pickVehicleKindForRoadClass(cand.segEntry.seg.roadClass, rng());
    applyVehicleSpecToExisting(v, nextKind, nextIdCounter.vehicle++);
    computeRightLaneSpawn(cand, v.widthM, _spawnOut);
    if (!isClearOfBuf(_spawnOut.x, _spawnOut.z, _avoidVehX, _avoidVehZ, _avoidVehCount, 12.5)) {
      continue;
    }

    const ll = metersXZToLatLng(_spawnOut.x, _spawnOut.z);
    resetRecycledVehicle(
      v,
      ll.lat,
      ll.lng,
      _spawnOut.heading,
      _spawnOut.targetNodeId,
      _spawnOut.prevNodeId
    );
    pushAvoidVeh(_spawnOut.x, _spawnOut.z);
    recycledVehicles++;
  }

  // Spawn additional NPC vehicles when target density exceeds current ambient pool (pulling from pool first)
  let vehSpawnFailures = 0;
  while (currentAmbientCount < config.targetNpcVehicles && vehSpawnFailures < 10) {
    const cand = pickBubbleSegmentCandidate(
      px,
      pz,
      player.heading,
      player.speed,
      config.vehicleSpawnMinM,
      config.vehicleSpawnMaxM,
      _avoidVehX,
      _avoidVehZ,
      _avoidVehCount,
      14,
      rng,
      false
    );
    if (!cand) break;

    const idx = nextIdCounter.vehicle++;
    const kind = pickVehicleKindForRoadClass(cand.segEntry.seg.roadClass, rng());
    const spec = VEHICLE_SPECS[kind];
    computeRightLaneSpawn(cand, spec.widthM, _spawnOut);
    if (!isClearOfBuf(_spawnOut.x, _spawnOut.z, _avoidVehX, _avoidVehZ, _avoidVehCount, 12.5)) {
      vehSpawnFailures++;
      continue;
    }

    const ll = metersXZToLatLng(_spawnOut.x, _spawnOut.z);
    const pooled = _recycledVehiclePool.pop();
    if (pooled) {
      pooled.id = `veh-ai-stream-${idx}`;
      applyVehicleSpecToExisting(pooled, kind, idx);
      resetRecycledVehicle(
        pooled,
        ll.lat,
        ll.lng,
        _spawnOut.heading,
        _spawnOut.targetNodeId,
        _spawnOut.prevNodeId
      );
      vehicles.push(pooled);
    } else {
      vehicles.push({
        id: `veh-ai-stream-${idx}`,
        kind,
        name: spec.name,
        lat: ll.lat,
        lng: ll.lng,
        heading: _spawnOut.heading,
        speed: spec.maxSpeed * 0.34,
        lateralSpeed: 0,
        steerAngle: 0,
        pitchImpulse: 0,
        rollAngle: 0,
        suspOffset: 0,
        suspVel: 0,
        yawVel: 0,
        bodyY: surfaceHeightAtXZ(_spawnOut.x, _spawnOut.z),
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
        rpmNorm: 0.18,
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
        color: spec.colors[idx % spec.colors.length],
        accentColor: spec.accentColor,
        occupiedBy: 'npc',
        driverHp: kind === 'police' ? 110 : 80,
        sirenOn: false,
        hitFlash: 0,
        aiTargetNodeId: _spawnOut.targetNodeId,
        aiPrevNodeId: _spawnOut.prevNodeId,
        aiWaitTimer: 0,
      });
    }
    pushAvoidVeh(_spawnOut.x, _spawnOut.z);
    currentAmbientCount++;
    recycledVehicles++;
  }

  // --- PEDESTRIAN BUBBLE STREAMING ---
  ensurePruneCap(peds.length + vehicles.length + 8);
  if (peds.length > config.targetPeds) {
    const pCount = peds.length;
    for (let i = 0; i < pCount; i++) {
      const dx = lngToX(peds[i].lng) - px;
      const dz = latToZ(peds[i].lat) - pz;
      _pruneIdx[i] = i;
      _pruneDist2[i] = dx * dx + dz * dz;
    }
    const removeCount = pCount - config.targetPeds;
    _dropFlags.fill(0, 0, pCount);
    for (let r = 0; r < removeCount; r++) {
      let maxPos = r;
      let maxD2 = _pruneDist2[r];
      for (let j = r + 1; j < pCount; j++) {
        if (_pruneDist2[j] > maxD2) {
          maxD2 = _pruneDist2[j];
          maxPos = j;
        }
      }
      if (maxPos !== r) {
        const ti = _pruneIdx[r];
        _pruneIdx[r] = _pruneIdx[maxPos];
        _pruneIdx[maxPos] = ti;
        const td = _pruneDist2[r];
        _pruneDist2[r] = _pruneDist2[maxPos];
        _pruneDist2[maxPos] = td;
      }
      _dropFlags[_pruneIdx[r]] = 1;
    }
    let write = 0;
    for (let i = 0; i < pCount; i++) {
      if (_dropFlags[i]) {
        if (_recycledPedPool.length < MAX_ENTITY_POOL_SIZE) {
          _recycledPedPool.push(peds[i]);
        }
      } else {
        peds[write++] = peds[i];
      }
    }
    peds.length = write;
  }

  _avoidPedCount = 0;
  pushAvoidPed(px, pz);
  for (let i = 0; i < vehicles.length; i++) {
    pushAvoidPed(lngToX(vehicles[i].lng), latToZ(vehicles[i].lat));
  }

  for (let i = 0; i < peds.length; i++) {
    const ped = peds[i];
    const pdx = lngToX(ped.lng);
    const pdz = latToZ(ped.lat);
    const dx = pdx - px;
    const dz = pdz - pz;
    const dist2 = dx * dx + dz * dz;
    const activeCombatCop = ped.role === 'police' && ped.state === 'combat' && dist2 <= 135 * 135;
    const needsRecycle = !activeCombatCop && (dist2 > pedDespawn2 || (ped.state === 'ko' && dist2 > 55 * 55));

    if (!needsRecycle) {
      pushAvoidPed(pdx, pdz);
      continue;
    }

    let chosenX = 0;
    let chosenZ = 0;
    let chosenHeading = 0;
    let chosenSide: 1 | -1 = 1;
    let chosenPrevId = '';
    let chosenTargetId = '';
    let found = false;

    for (let attempt = 0; attempt < 8; attempt++) {
      const cand = pickBubbleSegmentCandidate(
        px,
        pz,
        player.heading,
        player.speed,
        config.pedSpawnMinM,
        config.pedSpawnMaxM,
        _avoidPedX,
        _avoidPedZ,
        _avoidPedCount,
        4.2,
        rng,
        true
      );
      if (!cand) break;
      const seg = cand.segEntry.seg;
      const sw = findBestSidewalkPointForSegmentXZ(seg, cand.baseX, cand.baseZ, rng() < 0.5 ? 1 : -1);
      if (!sw.onSidewalk || !isInsideUrbanBoundsXZ(sw.x, sw.z, 10)) continue;
      const safe = pushPointOutOfWorld(sw.x, sw.z, 0.52);
      if (Math.hypot(safe.x - sw.x, safe.z - sw.z) > 0.35) continue;
      if (
        !isInsideUrbanBoundsXZ(safe.x, safe.z, 10) ||
        isOnAsphaltRoadXZ(safe.x, safe.z, 0.35) ||
        isPointInsideStaticColliderXZ(safe.x, safe.z, 0.55)
      ) {
        continue;
      }
      if (!isClearOfBuf(safe.x, safe.z, _avoidPedX, _avoidPedZ, _avoidPedCount, 4.5)) continue;
      chosenX = safe.x;
      chosenZ = safe.z;
      chosenHeading = cand.forwardDir ? sw.heading : sw.heading + Math.PI;
      chosenSide = sw.side;
      chosenPrevId = cand.forwardDir ? seg.aId : seg.bId;
      chosenTargetId = cand.forwardDir ? seg.bId : seg.aId;
      found = true;
      break;
    }
    if (!found) {
      // Keep unrecycled ped registered in avoidance buffer so new spawns cannot overlap it
      pushAvoidPed(pdx, pdz);
      continue;
    }

    const ll = metersXZToLatLng(chosenX, chosenZ);
    const maxHp = ped.role === 'police' ? 130 : 100;
    const walkSpeed = resolvePedWalkSpeed(ped);
    ped.lat = ll.lat;
    ped.lng = ll.lng;
    ped.heading = chosenHeading;
    ped.walkSpeed = walkSpeed;
    ped.speed = walkSpeed;
    ped.state = 'walk';
    ped.koTimer = 0;
    ped.hp = maxHp;
    ped.maxHp = maxHp;
    ped.panicTimer = 0;
    ped.panicOriginX = undefined;
    ped.panicOriginZ = undefined;
    ped.hitFlash = 0;
    ped.verticalY = 0;
    ped.verticalVel = 0;
    ped.knockVx = 0;
    ped.knockVz = 0;
    ped.ragdoll = undefined;
    ped.euphoria = undefined;
    ped.equippedWeapon = 'unarmed';
    ped.fireCooldown = 0;
    ped.recoilTimer = 0;
    ped.muzzleFlashTimer = 0;
    ped.combatAggroTimer = 0;
    ped.combatReactionTimer = 0;
    ped.combatApproachSeen = false;
    ped.combatMoveSpeed = 0;
    ped.sourceVehicleId = undefined;
    ped.prevNodeId = chosenPrevId;
    ped.targetNodeId = chosenTargetId;
    ped.sidewalkSide = chosenSide;
    ped.isCrossing = false;
    ped.crossingCooldown = 2 + rng() * 4;
    ped.waitAtSignal = false;
    ped.crossTimer = 0;
    ped.waitSignalTimer = 0;
    ped.stallTimer = 0;
    ped.stallCheckX = undefined;
    ped.stallCheckZ = undefined;
    ped.steerPrefSign = undefined;
    ped.dialogueText = null;
    ped.dialogueKind = 'calm';
    ped.dialogueTimer = 0;
    ped.dialogueCooldown = 0;
    ped.gazeDwellSec = 0;
    ped.aimPanicCooldown = 0;
    pushAvoidPed(chosenX, chosenZ);
    recycledPeds++;
  }

  let spawnFailures = 0;
  while (peds.length < config.targetPeds && spawnFailures < 16) {
    const cand = pickBubbleSegmentCandidate(
      px,
      pz,
      player.heading,
      player.speed,
      config.pedSpawnMinM,
      config.pedSpawnMaxM,
      _avoidPedX,
      _avoidPedZ,
      _avoidPedCount,
      4.2,
      rng,
      true
    );
    if (!cand) break;

    const idx = nextIdCounter.ped++;
    const seg = cand.segEntry.seg;
    const sw = findBestSidewalkPointForSegmentXZ(seg, cand.baseX, cand.baseZ, idx % 2 === 0 ? 1 : -1);
    const safe = pushPointOutOfWorld(sw.x, sw.z, 0.52);
    if (
      !sw.onSidewalk ||
      !isInsideUrbanBoundsXZ(safe.x, safe.z, 10) ||
      Math.hypot(safe.x - sw.x, safe.z - sw.z) > 0.35 ||
      isOnAsphaltRoadXZ(safe.x, safe.z, 0.35) ||
      isPointInsideStaticColliderXZ(safe.x, safe.z, 0.55) ||
      !isClearOfBuf(safe.x, safe.z, _avoidPedX, _avoidPedZ, _avoidPedCount, 4.5)
    ) {
      spawnFailures++;
      continue;
    }
    const ll = metersXZToLatLng(safe.x, safe.z);
    const role: Pedestrian['role'] =
      idx % 9 === 0 ? 'police' : idx % 4 === 0 ? 'vendor' : 'citizen';
    const quotes =
      role === 'police'
        ? STREAM_POLICE_QUOTES
        : role === 'vendor'
        ? STREAM_VENDOR_QUOTES
        : STREAM_CITIZEN_QUOTES;
    const shirtColor = role === 'police' ? '#15803d' : STREAM_SHIRT_COLORS[idx % STREAM_SHIRT_COLORS.length];
    const hairColor = STREAM_HAIR_COLORS[idx % STREAM_HAIR_COLORS.length];
    const targetNodeId = cand.forwardDir ? seg.bId : seg.aId;
    const prevNodeId = cand.forwardDir ? seg.aId : seg.bId;
    const spawnHeading = cand.forwardDir ? sw.heading : sw.heading + Math.PI;
    const calmQuote = quotes[idx % quotes.length];
    const maxHp = role === 'police' ? 130 : 100;
    const speed = role === 'vendor' ? 0.55 : 1.45 + (idx % 3) * 0.25;

    const pooledPed = _recycledPedPool.pop();
    if (pooledPed) {
      pooledPed.id = `ped-stream-${idx}`;
      pooledPed.lat = ll.lat;
      pooledPed.lng = ll.lng;
      pooledPed.heading = spawnHeading;
      pooledPed.speed = speed;
      pooledPed.walkSpeed = speed;
      pooledPed.shirtColor = shirtColor;
      pooledPed.hairColor = hairColor;
      pooledPed.role = role;
      pooledPed.state = 'walk';
      pooledPed.koTimer = 0;
      pooledPed.hp = maxHp;
      pooledPed.maxHp = maxHp;
      pooledPed.panicTimer = 0;
      pooledPed.panicOriginX = undefined;
      pooledPed.panicOriginZ = undefined;
      pooledPed.walkPhase = rng() * Math.PI * 2;
      pooledPed.hitFlash = 0;
      pooledPed.verticalY = 0;
      pooledPed.verticalVel = 0;
      pooledPed.knockVx = 0;
      pooledPed.knockVz = 0;
      pooledPed.ragdoll = undefined;
      pooledPed.euphoria = undefined;
      pooledPed.equippedWeapon = 'unarmed';
      pooledPed.fireCooldown = 0;
      pooledPed.recoilTimer = 0;
      pooledPed.muzzleFlashTimer = 0;
      pooledPed.combatAggroTimer = 0;
      pooledPed.combatReactionTimer = 0;
      pooledPed.combatApproachSeen = false;
      pooledPed.combatMoveSpeed = 0;
      pooledPed.sourceVehicleId = undefined;
      pooledPed.targetNodeId = targetNodeId;
      pooledPed.prevNodeId = prevNodeId;
      pooledPed.sidewalkSide = sw.side;
      pooledPed.isCrossing = false;
      pooledPed.crossingCooldown = 2 + rng() * 5;
      pooledPed.waitAtSignal = false;
      pooledPed.crossTimer = 0;
      pooledPed.waitSignalTimer = 0;
      pooledPed.stallTimer = 0;
      pooledPed.stallCheckX = undefined;
      pooledPed.stallCheckZ = undefined;
      pooledPed.steerPrefSign = undefined;
      pooledPed.dialogueText = null;
      pooledPed.calmQuote = calmQuote;
      pooledPed.dialogueKind = 'calm';
      pooledPed.dialogueTimer = 0;
      pooledPed.dialogueCooldown = 0;
      pooledPed.gazeDwellSec = 0;
      pooledPed.aimPanicCooldown = 0;
      peds.push(pooledPed);
    } else {
      peds.push({
        id: `ped-stream-${idx}`,
        lat: ll.lat,
        lng: ll.lng,
        heading: spawnHeading,
        speed,
        walkSpeed: speed,
        shirtColor,
        hairColor,
        role,
        state: 'walk',
        koTimer: 0,
        hp: maxHp,
        maxHp,
        panicTimer: 0,
        walkPhase: rng() * Math.PI * 2,
        hitFlash: 0,
        targetNodeId,
        prevNodeId,
        sidewalkSide: sw.side,
        isCrossing: false,
        crossingCooldown: 2 + rng() * 5,
        waitAtSignal: false,
        dialogueText: null,
        calmQuote,
        dialogueKind: 'calm',
        dialogueTimer: 0,
        dialogueCooldown: 0,
        gazeDwellSec: 0,
        aimPanicCooldown: 0,
      });
    }
    pushAvoidPed(safe.x, safe.z);
    recycledPeds++;
  }

  return { recycledVehicles, recycledPeds };
}
