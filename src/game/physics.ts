import {
  CALDAS_ROAD_NODES,
  CALDAS_URBAN_BOUNDS,
  clampToBounds,
  createWaterSample,
  findNearestRoadNodeXZ,
  findPursuitRoadNodeChain,
  getRightLaneOffsetForSegment,
  getRoadNodeById,
  getRoadSegmentBetween,
  getSurfaceAtXZ,
  getTerrainSlopeXZInPlace,
  getWaterStateAtXZInPlace,
  groundHeightAtXZ,
  haversineMeters,
  isInsideParquePlazaXZ,
  isLineBlockedByBuildingXZ,
  isNearAnyRoadXZ,
  isOnAsphaltRoadXZ,
  isPointInsideStaticColliderXZ,
  latLngToMetersXZ,
  latToZ,
  lngToX,
  metersXZToLatLng,
  projectToSidewalkXZ,
  queryStaticCollidersNear,
  surfaceHeightAtXZ,
  xToLng,
  zToLat,
} from './geo';
export { isLineBlockedByBuildingXZ } from './geo';
import {
  getPedDialogueKind,
  HIT_SURVIVED_QUOTES,
  pickReactionQuote,
  setPedReactionDialogue,
  SPEED_THREAT_QUOTES,
  triggerWitnessKillPanic,
} from './pedDialogue';
import { getSignalStateAt, isSignalizedNode, mustStopForSignal } from './trafficSignals';
import {
  resolvePedWalkSpeed,
  type InputSnapshot,
  type Pedestrian,
  type PlayerState,
  type RoadNode,
  type StaticCollider,
  type UrbanBounds,
  type Vehicle,
} from './types';
import {
  getVehicleCabinBallisticSpec,
  raycastVehicleBallistics,
  raycastVehicleWindows,
  type VehicleWindowZone,
} from './vehicleBallistics';
import {
  createObbCollisionResult,
  resolveObbVsObbInPlace,
  resolveObbVsStaticColliderInPlace,
} from './vehicleCollision';
import {
  stepEuphoriaBody,
  triggerEuphoriaStumble,
} from './euphoriaPhysics';
import { triggerRagdoll } from './ragdollPhysics';
import { getExitVehicleAnchors } from './vehicleExit';
import {
  applyRigidBodyVehicleCollisionInPlace,
  createMotoPedImpactOutput,
  createRigidBodyCollisionOutput,
  MOTO_EJECT_DV_THRESHOLD,
  resolveMotoPedestrianImpactInPlace,
  shouldEjectMotoRider,
  stepPassiveVehiclePhysics,
  stepPedestrianBallistics,
  stepPlayerKnockdown,
  stepWheelDrivenVehiclePhysics,
  triggerMotoCrashEjection,
  tryCarWindshieldEjection,
} from './vehicleImpactPhysics';
import { stepMotoPhysics } from './motoPhysics';
import { startVehicleExit } from './vehicleExit';
import {
  applyVehiclePanelImpact,
  classifyVehicleContactZone,
  stepVehicleHoodTrunkPhysics,
} from './vehiclePanelDamage';
import { getVehicleChassisSpec } from './vehicleSuspension';

const _rbColOut = createRigidBodyCollisionOutput();
const _motoPedOut = createMotoPedImpactOutput();
const _playerWaterScratch = createWaterSample();
const _vehWaterScratch = createWaterSample();

export type PolicePursuitRole =
  | 'direct'
  | 'intercept_ahead'
  | 'flank_left'
  | 'flank_right'
  | 'rear_left'
  | 'rear_right';

const POLICE_PURSUIT_ROLES: PolicePursuitRole[] = [
  'direct',
  'intercept_ahead',
  'flank_left',
  'flank_right',
  'rear_left',
  'rear_right',
];

/**
 * Police vehicles only unlock their pursuit speed buff when the player is driving
 * a vehicle at or near maximum speed. When the player is on foot, stationary,
 * or driving slowly, police obey restrained urban response speeds.
 */
export function computePolicePursuitSpeedCap(
  policeMaxSpeed: number,
  playerSpeed: number,
  playerVehicleMaxSpeed: number | null,
  catchupActive = false,
  distToPlayerM = Infinity
): number {
  const absPlayerSpeed = Math.abs(playerSpeed);
  const playerInVehicle = playerVehicleMaxSpeed !== null && playerVehicleMaxSpeed > 1;
  const speedRatio = playerInVehicle ? absPlayerSpeed / playerVehicleMaxSpeed! : 0;

  // Player on foot: police cruise at calm urban approach speed (and brake cleanly near player)
  if (!playerInVehicle) {
    let footCap = 17.5;
    if (Number.isFinite(distToPlayerM) && distToPlayerM <= 26) {
      const nearT = Math.max(0, Math.min(1, (distToPlayerM - 10) / 16));
      footCap = 9.0 + 8.5 * nearT;
    }
    return Math.min(policeMaxSpeed, footCap);
  }

  // Player inside vehicle, but stationary or driving below max-speed threshold -> NO speed buff
  if (speedRatio < 0.85) {
    let cap = absPlayerSpeed < 2.0 ? 16.0 : Math.min(policeMaxSpeed * 0.72, Math.max(16.0, absPlayerSpeed + 4.5));
    if (Number.isFinite(distToPlayerM) && distToPlayerM <= 34) {
      const closeU = Math.min(1, Math.max(0, (34 - distToPlayerM) / 24));
      const closeT = closeU * closeU * (3 - 2 * closeU);
      const closeCap = Math.max(15.0, Math.min(policeMaxSpeed * 0.68, absPlayerSpeed * 1.06 + 2.5 - 3.5 * closeT));
      cap = Math.min(cap, closeCap);
    }
    return cap;
  }

  // Player IS in a vehicle at high / maximum speed -> speed buff active!
  if (catchupActive && distToPlayerM > 34) {
    return Math.min(policeMaxSpeed * 1.22, Math.max(policeMaxSpeed * 1.12, absPlayerSpeed + 8.5));
  }

  let cap = Math.min(policeMaxSpeed, Math.max(absPlayerSpeed + 4.0, policeMaxSpeed * 0.94));
  if (Number.isFinite(distToPlayerM) && distToPlayerM <= 34) {
    const closeU = Math.min(1, Math.max(0, (34 - distToPlayerM) / 24));
    const closeT = closeU * closeU * (3 - 2 * closeU);
    const closeCap = Math.min(policeMaxSpeed * (1 - 0.08 * closeT), Math.max(20, absPlayerSpeed * (1.06 - 0.06 * closeT)));
    cap = Math.min(cap, closeCap);
  }
  return cap;
}

/**
 * Projects a distinct tactical interception or flanking point in world (x, z)
 * so police squads split across parallel streets instead of following one trail.
 */
export function getPoliceTacticalTargetXZ(
  role: PolicePursuitRole,
  playerX: number,
  playerZ: number,
  playerHeading: number,
  playerSpeed: number
): { x: number; z: number } {
  if (role === 'direct') {
    return { x: playerX, z: playerZ };
  }
  const fwdX = Math.cos(playerHeading);
  const fwdZ = Math.sin(playerHeading);
  const rightX = -fwdZ;
  const rightZ = fwdX;
  const aheadDist = Math.min(95, Math.max(38, 36 + Math.abs(playerSpeed) * 1.6));

  switch (role) {
    case 'intercept_ahead':
      return {
        x: playerX + fwdX * aheadDist,
        z: playerZ + fwdZ * aheadDist,
      };
    case 'flank_left':
      return {
        x: playerX + fwdX * (aheadDist * 0.35) - rightX * 68,
        z: playerZ + fwdZ * (aheadDist * 0.35) - rightZ * 68,
      };
    case 'flank_right':
      return {
        x: playerX + fwdX * (aheadDist * 0.35) + rightX * 68,
        z: playerZ + fwdZ * (aheadDist * 0.35) + rightZ * 68,
      };
    case 'rear_left':
      return {
        x: playerX - fwdX * 48 - rightX * 64,
        z: playerZ - fwdZ * 48 - rightZ * 64,
      };
    case 'rear_right':
      return {
        x: playerX - fwdX * 48 + rightX * 64,
        z: playerZ - fwdZ * 48 + rightZ * 64,
      };
  }
}

// Pre-allocated scratch buffers & zero-GC spatial hash grids for hot simulation loops
const _colRes = { dx: 0, dz: 0, hit: false };
const _pushPtRes = { x: 0, z: 0, hit: false };
const _pushVehRes = {
  x: 0,
  z: 0,
  hit: false,
  normalX: 0,
  normalZ: 0,
  contactX: 0,
  contactZ: 0,
};
const _obbRes = createObbCollisionResult();
const _slopeScratch = { pitch: 0, roll: 0 };
const _activePoliceIndices: number[] = [];
const _usedEdgesPool = new Map<string, number>();
const _usedNodesPool = new Map<string, number>();
const _crimeCenterScratch = { lat: 0, lng: 0 };
const _pursuitIdleResult = Object.freeze({
  escaped: false,
  enteredPassive: false,
  spottedAgain: false,
});

const GRID_HASH_SIZE = 256;
const GRID_HASH_MASK = GRID_HASH_SIZE - 1;
const VEH_CELL_SIZE = 22;
const PED_CELL_SIZE = 10;

let _vehXBuf = new Float64Array(64);
let _vehZBuf = new Float64Array(64);
let _vehCellX = new Int32Array(64);
let _vehCellZ = new Int32Array(64);
let _vehGridNext = new Int32Array(64);
const _vehGridHead = new Int32Array(GRID_HASH_SIZE);

let _pedXBuf = new Float64Array(96);
let _pedZBuf = new Float64Array(96);
let _pedCellX = new Int32Array(96);
let _pedCellZ = new Int32Array(96);
let _pedGridNext = new Int32Array(96);
const _pedGridHead = new Int32Array(GRID_HASH_SIZE);

function hashGridCell(cx: number, cz: number): number {
  return ((Math.imul(cx, 73856093) ^ Math.imul(cz, 19349663)) & GRID_HASH_MASK);
}

function ensureVehBuffers(n: number): void {
  if (_vehXBuf.length < n) {
    const cap = n * 2;
    _vehXBuf = new Float64Array(cap);
    _vehZBuf = new Float64Array(cap);
    _vehCellX = new Int32Array(cap);
    _vehCellZ = new Int32Array(cap);
    _vehGridNext = new Int32Array(cap);
  }
}

function ensurePedBuffers(n: number): void {
  if (_pedXBuf.length < n) {
    const cap = n * 2;
    _pedXBuf = new Float64Array(cap);
    _pedZBuf = new Float64Array(cap);
    _pedCellX = new Int32Array(cap);
    _pedCellZ = new Int32Array(cap);
    _pedGridNext = new Int32Array(cap);
  }
}

function rebuildVehGrid(vCount: number): void {
  _vehGridHead.fill(-1);
  for (let i = 0; i < vCount; i++) {
    const cx = Math.floor(_vehXBuf[i] / VEH_CELL_SIZE);
    const cz = Math.floor(_vehZBuf[i] / VEH_CELL_SIZE);
    _vehCellX[i] = cx;
    _vehCellZ[i] = cz;
    const h = hashGridCell(cx, cz);
    _vehGridNext[i] = _vehGridHead[h];
    _vehGridHead[h] = i;
  }
}

function rebuildPedGrid(pCount: number): void {
  _pedGridHead.fill(-1);
  for (let i = 0; i < pCount; i++) {
    const cx = Math.floor(_pedXBuf[i] / PED_CELL_SIZE);
    const cz = Math.floor(_pedZBuf[i] / PED_CELL_SIZE);
    _pedCellX[i] = cx;
    _pedCellZ[i] = cz;
    const h = hashGridCell(cx, cz);
    _pedGridNext[i] = _pedGridHead[h];
    _pedGridHead[h] = i;
  }
}

export function normalizeAngle(angle: number): number {
  if (!Number.isFinite(angle)) return 0;
  if (angle > -Math.PI && angle <= Math.PI) return angle;
  const twoPi = Math.PI * 2;
  let a = ((angle + Math.PI) % twoPi + twoPi) % twoPi - Math.PI;
  if (a <= -Math.PI) a += twoPi;
  return a;
}

export function resolveCircleAgainstColliderInPlace(
  x: number,
  z: number,
  radius: number,
  col: StaticCollider
): boolean {
  if (col.kind === 'circle') {
    const vx = x - col.x;
    const vz = z - col.z;
    const minDist = col.radius + radius;
    const distSq = vx * vx + vz * vz;
    if (distSq < minDist * minDist) {
      if (distSq < 1e-8) {
        _colRes.dx = minDist;
        _colRes.dz = 0;
        _colRes.hit = true;
        return true;
      }
      const dist = Math.sqrt(distSq);
      const push = minDist - dist;
      _colRes.dx = (vx / dist) * push;
      _colRes.dz = (vz / dist) * push;
      _colRes.hit = true;
      return true;
    }
    return false;
  }

  if (col.kind === 'poly') {
    // Fast bounding circle reject
    const bdx = x - col.x;
    const bdz = z - col.z;
    const maxR = col.radius + radius;
    if (bdx * bdx + bdz * bdz >= maxR * maxR) return false;

    const pts = col.pts;
    const n = pts.length;
    let minDistSq = Infinity;
    let bestCx = x;
    let bestCz = z;
    let inside = false;

    for (let i = 0, j = n - 1; i < n; j = i++) {
      const ax = pts[j][0];
      const az = pts[j][1];
      const bx = pts[i][0];
      const bz = pts[i][1];

      // Ray-cast point-in-polygon parity test
      if ((az > z) !== (bz > z) && x < ((bx - ax) * (z - az)) / (bz - az) + ax) {
        inside = !inside;
      }

      // Closest point on edge a -> b
      const ex = bx - ax;
      const ez = bz - az;
      const lenSq = ex * ex + ez * ez;
      let t = 0;
      if (lenSq > 1e-6) {
        t = ((x - ax) * ex + (z - az) * ez) / lenSq;
        if (t < 0) t = 0;
        else if (t > 1) t = 1;
      }
      const cx = ax + t * ex;
      const cz = az + t * ez;
      const dx = x - cx;
      const dz = z - cz;
      const dSq = dx * dx + dz * dz;
      if (dSq < minDistSq) {
        minDistSq = dSq;
        bestCx = cx;
        bestCz = cz;
      }
    }

    if (!inside && minDistSq >= radius * radius) {
      return false;
    }

    const dist = Math.sqrt(minDistSq);
    if (inside) {
      // Push outward past nearest edge
      if (dist > 1e-5) {
        const push = dist + radius;
        _colRes.dx = ((bestCx - x) / dist) * push;
        _colRes.dz = ((bestCz - z) / dist) * push;
      } else {
        const ox = x - col.x;
        const oz = z - col.z;
        const oLen = Math.hypot(ox, oz) || 1;
        _colRes.dx = (ox / oLen) * radius;
        _colRes.dz = (oz / oLen) * radius;
      }
      _colRes.hit = true;
      return true;
    }

    if (dist > 1e-5) {
      const push = radius - dist;
      _colRes.dx = ((x - bestCx) / dist) * push;
      _colRes.dz = ((z - bestCz) / dist) * push;
    } else {
      const ox = x - col.x;
      const oz = z - col.z;
      const oLen = Math.hypot(ox, oz) || 1;
      _colRes.dx = (ox / oLen) * radius;
      _colRes.dz = (oz / oLen) * radius;
    }
    _colRes.hit = true;
    return true;
  }

  // Exact circle-vs-AABB resolution (smooth corner sliding, zero snagging!)
  const minX = col.x - col.halfW;
  const maxX = col.x + col.halfW;
  const minZ = col.z - col.halfD;
  const maxZ = col.z + col.halfD;
  const closestX = x < minX ? minX : x > maxX ? maxX : x;
  const closestZ = z < minZ ? minZ : z > maxZ ? maxZ : z;
  const vx = x - closestX;
  const vz = z - closestZ;
  const distSq = vx * vx + vz * vz;

  if (distSq >= radius * radius) {
    return false;
  }

  if (distSq > 0.00001) {
    const dist = Math.sqrt(distSq);
    const push = radius - dist;
    _colRes.dx = (vx / dist) * push;
    _colRes.dz = (vz / dist) * push;
    _colRes.hit = true;
    return true;
  }

  // Center is inside box: push out along shallowest axis
  const penLeft = x - minX + radius;
  const penRight = maxX - x + radius;
  const penTop = z - minZ + radius;
  const penBottom = maxZ - z + radius;
  const minPen = Math.min(penLeft, penRight, penTop, penBottom);
  if (minPen === penLeft) {
    _colRes.dx = -penLeft;
    _colRes.dz = 0;
  } else if (minPen === penRight) {
    _colRes.dx = penRight;
    _colRes.dz = 0;
  } else if (minPen === penTop) {
    _colRes.dx = 0;
    _colRes.dz = -penTop;
  } else {
    _colRes.dx = 0;
    _colRes.dz = penBottom;
  }
  _colRes.hit = true;
  return true;
}

function pushPointOutOfWorldInPlace(x: number, z: number, radius: number): void {
  let outX = x;
  let outZ = z;
  let hit = false;

  const nearby = queryStaticCollidersNear(outX, outZ, radius + 2.5);
  const len = nearby.length;
  if (len > 0) {
    for (let pass = 0; pass < 2; pass++) {
      let any = false;
      for (let i = 0; i < len; i++) {
        if (resolveCircleAgainstColliderInPlace(outX, outZ, radius, nearby[i])) {
          outX += _colRes.dx;
          outZ += _colRes.dz;
          hit = true;
          any = true;
        }
      }
      if (!any) break;
    }
  }

  _pushPtRes.x = outX;
  _pushPtRes.z = outZ;
  _pushPtRes.hit = hit;
}

export function pushPointOutOfWorld(
  x: number,
  z: number,
  radius: number
): { x: number; z: number; hit: boolean } {
  pushPointOutOfWorldInPlace(x, z, radius);
  return { x: _pushPtRes.x, z: _pushPtRes.z, hit: _pushPtRes.hit };
}

/**
 * Exact 2D Oriented Bounding Box (OBB) vehicle hull collision against static world colliders
 * (polygons, boxes, circles) so bumpers, fenders, and side doors never clip into buildings or props.
 */
function pushVehicleOutOfWorldInPlace(
  x: number,
  z: number,
  heading: number,
  lengthM: number,
  widthM: number
): void {
  let outX = x;
  let outZ = z;
  let hit = false;
  let totalNx = 0;
  let totalNz = 0;
  let contactSumX = 0;
  let contactSumZ = 0;
  let contactCount = 0;

  const halfL = lengthM * 0.5;
  const halfW = widthM * 0.5;
  const boundR = Math.hypot(halfL, halfW);

  const nearby = queryStaticCollidersNear(outX, outZ, boundR + 1.8);
  const len = nearby.length;
  if (len > 0) {
    for (let pass = 0; pass < 3; pass++) {
      let any = false;
      for (let i = 0; i < len; i++) {
        if (resolveObbVsStaticColliderInPlace(outX, outZ, heading, halfL, halfW, nearby[i], _obbRes)) {
          const pushX = _obbRes.nx * _obbRes.overlap;
          const pushZ = _obbRes.nz * _obbRes.overlap;
          outX += pushX;
          outZ += pushZ;
          totalNx += pushX;
          totalNz += pushZ;
          contactSumX += _obbRes.contactX;
          contactSumZ += _obbRes.contactZ;
          contactCount++;
          hit = true;
          any = true;
        }
      }
      if (!any) break;
    }
  }

  const nLen = Math.hypot(totalNx, totalNz);
  _pushVehRes.x = outX;
  _pushVehRes.z = outZ;
  _pushVehRes.hit = hit;
  _pushVehRes.normalX = nLen > 0.0001 ? totalNx / nLen : 0;
  _pushVehRes.normalZ = nLen > 0.0001 ? totalNz / nLen : 0;
  _pushVehRes.contactX = contactCount > 0 ? contactSumX / contactCount : outX;
  _pushVehRes.contactZ = contactCount > 0 ? contactSumZ / contactCount : outZ;
}

function pushPointOutOfWorldForKnock(
  x: number,
  z: number,
  radius: number
): { x: number; z: number; hit: boolean } {
  pushPointOutOfWorldInPlace(x, z, radius);
  return _pushPtRes;
}

function pushVehicleOutOfWorldForPassive(
  x: number,
  z: number,
  heading: number,
  lengthM: number,
  widthM: number
): { x: number; z: number; hit: boolean; normalX: number; normalZ: number; contactX: number; contactZ: number } {
  pushVehicleOutOfWorldInPlace(x, z, heading, lengthM, widthM);
  return _pushVehRes;
}

export const PLAYER_FALL_DAMAGE_MIN_SPEED_MPS = 11.0;
export const PLAYER_FALL_RAGDOLL_AIR_TIME_SEC = 0.68;
export const PLAYER_FALL_RAGDOLL_LAND_SPEED_MPS = 14.5;

export function computePlayerFallDamage(
  impactSpeedMps: number,
  inWater: boolean,
  waterDepth = 0
): number {
  if (!Number.isFinite(impactSpeedMps) || impactSpeedMps <= 0) return 0;
  if (inWater && waterDepth > 0.66) {
    if (impactSpeedMps < 18.0) return 0;
    return Math.min(35, Math.max(2, Math.round((impactSpeedMps - 18.0) * 1.4)));
  }
  const minSpd = inWater ? PLAYER_FALL_DAMAGE_MIN_SPEED_MPS + 1.2 : PLAYER_FALL_DAMAGE_MIN_SPEED_MPS;
  if (impactSpeedMps < minSpd) return 0;
  return Math.min(200, Math.max(4, Math.round((impactSpeedMps - (minSpd - 1.5)) * 4.2)));
}

export function stepPlayerOnFoot(
  player: PlayerState,
  input: InputSnapshot,
  dt: number,
  bounds: UrbanBounds,
  camYaw: number,
  callbacks?: {
    onJump?: () => void;
    onLand?: () => void;
    onFallDamage?: (impactSpeedMps: number, damage: number) => void;
    onWaterSplash?: (lat: number, lng: number, intensity: number) => void;
    onRagdollImpact?: (impactSpeedMps: number, damage: number) => void;
  },
  vehicles?: ReadonlyArray<Vehicle>
): void {
  if (player.hitFlash > 0) {
    player.hitFlash = Math.max(0, player.hitFlash - dt * 3.5);
  }
  if ((player.exitGraceTimer ?? 0) > 0) {
    player.exitGraceTimer = Math.max(0, (player.exitGraceTimer ?? 0) - dt);
    if ((player.exitGraceTimer ?? 0) <= 0) {
      player.exitGraceVehicleId = null;
    }
  }

  // 12-node 3D ragdoll OR Euphoria active-balance stumble & smooth get-up
  if (
    (player.ragdoll && player.ragdoll.phase !== 'none') ||
    (player.euphoria && player.euphoria.phase !== 'none') ||
    (player.knockTimer ?? 0) > 0
  ) {
    const stillActive = stepPlayerKnockdown(
      player,
      dt,
      bounds,
      pushPointOutOfWorldForKnock,
      vehicles,
      callbacks?.onRagdollImpact
    );
    if (stillActive) {
      return;
    }
  }

  const curX = lngToX(player.lng);
  const curZ = latToZ(player.lat);
  const prevSurfY = surfaceHeightAtXZ(curX, curZ);
  getWaterStateAtXZInPlace(curX, curZ, _playerWaterScratch);
  const wasInWater = Boolean(player.inWater);
  const waterDepth = _playerWaterScratch.inWater ? _playerWaterScratch.depth : 0;
  const inWaterNow = _playerWaterScratch.inWater && waterDepth > 0.08;
  const swimmingNow = inWaterNow && waterDepth > 0.66;
  const floatVertY = swimmingNow ? Math.max(0, waterDepth - 1.08) : 0;

  let vertY = player.verticalY ?? 0;
  let vertVel = player.verticalVel ?? 0;

  if (!wasInWater && inWaterNow && vertY <= 0.25) {
    callbacks?.onWaterSplash?.(player.lat, player.lng, 0.72);
  }

  const grounded = swimmingNow ? vertY <= floatVertY + 0.12 : vertY <= 0.02;

  if (swimmingNow) {
    if (
      input.jumpJustPressed &&
      grounded &&
      vertVel > -3.0 &&
      vertVel <= 1.2 &&
      player.stamina >= 4
    ) {
      vertVel = 5.4;
      vertY = Math.max(vertY, floatVertY + 0.18);
      player.fallTime = 0;
      player.stamina = Math.max(0, player.stamina - 5);
      callbacks?.onJump?.();
      callbacks?.onWaterSplash?.(player.lat, player.lng, 0.68);
    } else if (vertY > floatVertY + 0.12 || vertVel > 0.5) {
      vertVel -= 22.0 * dt;
      vertY += vertVel * dt;
      if (vertVel < -1.5 && vertY > floatVertY + 0.25) {
        player.fallTime = (player.fallTime ?? 0) + dt;
      } else if (vertVel >= 0) {
        player.fallTime = 0;
      }
      if (vertY <= floatVertY) {
        const impactSpeed = Math.max(0, -vertVel);
        player.fallTime = 0;
        if (impactSpeed > 3.2) {
          callbacks?.onWaterSplash?.(player.lat, player.lng, Math.min(1.4, impactSpeed / 6.5));
        }
        const waterDmg = computePlayerFallDamage(impactSpeed, true, waterDepth);
        if (waterDmg > 0) {
          player.hp = Math.max(0, player.hp - waterDmg);
          player.hitFlash = 1;
          callbacks?.onFallDamage?.(impactSpeed, waterDmg);
        }
        vertY = floatVertY;
        vertVel *= -0.15;
      }
    } else {
      player.fallTime = 0;
      const buoyAccel = (floatVertY - vertY) * 28.0 - vertVel * 6.5;
      vertVel += buoyAccel * dt;
      vertY = Math.max(0, vertY + vertVel * dt);
    }
  } else {
    if (input.jumpJustPressed && grounded) {
      vertVel = inWaterNow ? 5.6 : 7.4;
      vertY = 0.03;
      player.fallTime = 0;
      player.stamina = Math.max(0, player.stamina - 6);
      callbacks?.onJump?.();
      if (inWaterNow) {
        callbacks?.onWaterSplash?.(player.lat, player.lng, 0.55);
      }
    }

    if (vertY > 0 || vertVel > 0) {
      vertVel -= 22.0 * dt;
      vertY += vertVel * dt;
      if (vertY <= 0) {
        const impactSpeed = Math.max(0, -vertVel);
        player.fallTime = 0;
        const fallDmg = computePlayerFallDamage(impactSpeed, inWaterNow, waterDepth);
        if (fallDmg > 0) {
          player.hp = Math.max(0, player.hp - fallDmg);
          player.hitFlash = 1;
          callbacks?.onFallDamage?.(impactSpeed, fallDmg);
          if (impactSpeed >= PLAYER_FALL_RAGDOLL_LAND_SPEED_MPS || player.hp <= 0) {
            vertY = 0;
            vertVel = 0;
            player.verticalY = 0;
            player.verticalVel = 0;
            player.inWater = inWaterNow;
            player.swimming = false;
            player.waterDepth = waterDepth;
            triggerRagdoll(player, {
              vx: Math.cos(player.heading) * player.speed * 0.45,
              vy: 0.35,
              vz: Math.sin(player.heading) * player.speed * 0.45,
              spinRate: 1.8,
              impactZone: 'general',
              startVertY: 0.04,
              holdDurationSec: 1.05,
              alive: player.hp > 0,
            });
            return;
          }
        } else if (impactSpeed > 3.8) {
          if (inWaterNow) {
            callbacks?.onWaterSplash?.(player.lat, player.lng, Math.min(1.3, impactSpeed / 6.5));
          } else {
            callbacks?.onLand?.();
          }
        }
        vertY = 0;
        vertVel = 0;
      } else if (vertY > 0.15 && vertVel < -1.5) {
        player.fallTime = (player.fallTime ?? 0) + dt;
      } else if (vertVel >= 0) {
        player.fallTime = 0;
      }
    } else {
      player.fallTime = 0;
    }
  }

  const digitalFwd = (input.up ? 1 : 0) - (input.down ? 1 : 0);
  const digitalStrafe = (input.right ? 1 : 0) - (input.left ? 1 : 0);
  const analogFwd = -(input.analogMoveY ?? 0);
  const analogStrafe = input.analogMoveX ?? 0;

  const fwdInput = digitalFwd !== 0 ? digitalFwd : analogFwd;
  const strafeInput = digitalStrafe !== 0 ? digitalStrafe : analogStrafe;
  const moveMag = Math.min(1, Math.hypot(fwdInput, strafeInput));

  const hasMove = moveMag > 0.05;
  const sprintWanted = input.sprint ?? input.sprintOrBrake;
  const sprinting = hasMove && moveMag > 0.45 && sprintWanted && player.stamina > 4;

  if (sprinting && (grounded || swimmingNow)) {
    player.stamina = Math.max(0, player.stamina - dt * (swimmingNow ? 14 : 22));
  } else if (!sprinting) {
    player.stamina = Math.min(100, player.stamina + dt * 18);
  }

  const wadingScale = inWaterNow && !swimmingNow ? Math.max(0.54, 1 - waterDepth * 0.58) : 1.0;
  const targetSpeed = !hasMove
    ? 0
    : swimmingNow
    ? (sprinting ? 5.4 : 3.4) * moveMag
    : (sprinting ? 7.8 : 4.5) * moveMag * wadingScale;
  const speedRate = swimmingNow
    ? hasMove
      ? 5.5
      : 4.0
    : grounded
    ? hasMove
      ? 13.5
      : 17.0
    : 5.5;
  player.speed += (targetSpeed - player.speed) * Math.min(1, dt * speedRate);

  let moveX = 0;
  let moveZ = 0;
  if (hasMove) {
    const fwdX = Math.cos(camYaw);
    const fwdZ = Math.sin(camYaw);
    const rightX = -fwdZ;
    const rightZ = fwdX;

    moveX = fwdX * fwdInput + rightX * strafeInput;
    moveZ = fwdZ * fwdInput + rightZ * strafeInput;
    const len = Math.hypot(moveX, moveZ) || 1;
    moveX /= len;
    moveZ /= len;

    const desiredHeading = Math.atan2(moveZ, moveX);
    const diff = normalizeAngle(desiredHeading - player.heading);
    const turnRate = swimmingNow ? 6.8 : grounded ? 15 : 8;
    player.heading = normalizeAngle(player.heading + diff * Math.min(1, dt * turnRate));
  }

  const flowSpeed = swimmingNow ? 1.95 : inWaterNow ? 0.65 * Math.min(1, waterDepth / 0.5) : 0;
  const stepX = moveX * (hasMove ? player.speed : 0) + _playerWaterScratch.flowX * flowSpeed;
  const stepZ = moveZ * (hasMove ? player.speed : 0) + _playerWaterScratch.flowZ * flowSpeed;

  if (Math.abs(stepX) > 1e-4 || Math.abs(stepZ) > 1e-4) {
    const nextX = curX + stepX * dt;
    const nextZ = curZ + stepZ * dt;
    pushPointOutOfWorldInPlace(nextX, nextZ, 0.58);
    const nextSurfY = surfaceHeightAtXZ(_pushPtRes.x, _pushPtRes.z);
    if (nextSurfY < prevSurfY - 0.35) {
      vertY += prevSurfY - nextSurfY;
    } else if (nextSurfY > prevSurfY + 0.12 && vertY > 0.02) {
      vertY = Math.max(0, vertY - (nextSurfY - prevSurfY));
    }
    const nLat = zToLat(_pushPtRes.z);
    const nLng = xToLng(_pushPtRes.x);
    player.lat = nLat < bounds.south ? bounds.south : nLat > bounds.north ? bounds.north : nLat;
    player.lng = nLng < bounds.west ? bounds.west : nLng > bounds.east ? bounds.east : nLng;
  }

  player.verticalY = vertY;
  player.verticalVel = vertVel;
  player.inWater = inWaterNow;
  player.swimming = swimmingNow;
  player.waterDepth = waterDepth;

  // Prolonged mid-air fall automatically triggers 3D ragdoll mode
  const minRagdollAlt = swimmingNow ? floatVertY + 0.5 : 0.35;
  if ((player.fallTime ?? 0) >= PLAYER_FALL_RAGDOLL_AIR_TIME_SEC && vertY > minRagdollAlt) {
    player.fallTime = 0;
    triggerRagdoll(player, {
      vx: stepX,
      vy: vertVel,
      vz: stepZ,
      spinRate: (Math.random() - 0.5) * 3.8,
      impactZone: 'general',
      startVertY: vertY,
      holdDurationSec: 1.05,
      alive: player.hp > 0,
    });
    return;
  }

  if (swimmingNow) {
    player.walkPhase *= Math.exp(-9 * dt);
    const strokeSpeed = hasMove ? (sprinting ? 10.5 : 7.0) : 3.2;
    player.swimPhase = ((player.swimPhase ?? 0) + dt * strokeSpeed) % (Math.PI * 200);
    if (hasMove && Math.random() < dt * (sprinting ? 4.5 : 2.5)) {
      callbacks?.onWaterSplash?.(player.lat, player.lng, sprinting ? 0.36 : 0.22);
    }
  } else {
    player.swimPhase = 0;
    if (hasMove && grounded) {
      player.walkPhase += dt * (sprinting ? 14.5 : 9.2 * Math.max(0.45, moveMag)) * wadingScale;
    } else {
      player.walkPhase *= Math.exp(-9 * dt);
    }
  }
}

interface CarHandlingProfile {
  /** Peak lateral tire friction coefficient (in g's) on clean asphalt */
  peakMu: number;
  /** Tire cornering stiffness (m/s^2 per rad of slip angle) */
  cornerStiff: number;
  /** Front axle grip/stiffness balance (>1 = sharper turn-in, <1 = mild safe understeer) */
  frontBias: number;
  /** Rear axle cornering stiffness multiplier (higher = planted tail) */
  rearStiffBias: number;
  /** Maximum front wheel steering lock at low speed (rad) */
  maxSteer: number;
  /** Minimum high-speed steering lock cap (rad) */
  highSpeedSteerMin: number;
  /** Center-of-gravity height-to-wheelbase ratio for longitudinal weight transfer */
  cgRatio: number;
  /** Normalized yaw inertia scale k_z^2 / (L_f * L_r) */
  yawInertiaScale: number;
  /** Grip multipliers on loose surfaces */
  grassGrip: number;
  offroadGrip: number;
}

const CAR_HANDLING_PROFILES: Record<Exclude<Vehicle['kind'], 'moto'>, CarHandlingProfile> = {
  police: {
    peakMu: 1.64,
    cornerStiff: 152,
    frontBias: 1.05,
    rearStiffBias: 1.05,
    maxSteer: 0.67,
    highSpeedSteerMin: 0.25,
    cgRatio: 0.22,
    yawInertiaScale: 0.92,
    grassGrip: 0.80,
    offroadGrip: 0.78,
  },
  sedan: {
    peakMu: 1.52,
    cornerStiff: 146,
    frontBias: 1.01,
    rearStiffBias: 1.10,
    maxSteer: 0.66,
    highSpeedSteerMin: 0.23,
    cgRatio: 0.24,
    yawInertiaScale: 0.94,
    grassGrip: 0.72,
    offroadGrip: 0.67,
  },
  taxi: {
    peakMu: 1.50,
    cornerStiff: 140,
    frontBias: 1.02,
    rearStiffBias: 1.08,
    maxSteer: 0.68,
    highSpeedSteerMin: 0.24,
    cgRatio: 0.25,
    yawInertiaScale: 0.94,
    grassGrip: 0.72,
    offroadGrip: 0.67,
  },
  suv: {
    peakMu: 1.34,
    cornerStiff: 108,
    frontBias: 0.96,
    rearStiffBias: 1.12,
    maxSteer: 0.61,
    highSpeedSteerMin: 0.21,
    cgRatio: 0.31,
    yawInertiaScale: 1.04,
    grassGrip: 0.88,
    offroadGrip: 0.86,
  },
  chiva: {
    peakMu: 1.14,
    cornerStiff: 84,
    frontBias: 0.93,
    rearStiffBias: 1.10,
    maxSteer: 0.55,
    highSpeedSteerMin: 0.20,
    cgRatio: 0.36,
    yawInertiaScale: 1.14,
    grassGrip: 0.76,
    offroadGrip: 0.74,
  },
};

export function stepVehiclePhysics(
  v: Vehicle,
  throttle: number,
  steer: number,
  handbrake: boolean,
  gripMultiplier: number,
  dt: number,
  bounds: UrbanBounds,
  onSkid?: (lat: number, lng: number) => void,
  onCrash?: (lat: number, lng: number, severity: number) => void,
  motoCrashCtx?: {
    player: PlayerState;
    peds: Pedestrian[];
    onMotoEject?: (moto: Vehicle, isPlayer: boolean, impactDv: number) => void;
    onWindshieldEject?: (
      veh: Vehicle,
      impactSpeed: number,
      glassX: number,
      glassY: number,
      glassZ: number,
      fwdX: number,
      fwdZ: number
    ) => void;
    rng?: () => number;
  },
  motoPitchInput = 0,
  timeSec = 0
): void {
  if (v.fallen) {
    stepPassiveVehiclePhysics(v, gripMultiplier, dt, bounds, pushVehicleOutOfWorldForPassive, onCrash);
    return;
  }
  if (v.kind === 'moto') {
    stepMotoPhysics(
      v,
      throttle,
      steer,
      handbrake,
      motoPitchInput,
      gripMultiplier,
      dt,
      bounds,
      onSkid,
      onCrash,
      motoCrashCtx
    );
    return;
  }
  if (v.hitFlash > 0) v.hitFlash = Math.max(0, v.hitFlash - dt * 4);
  if ((v.impactStunTimer ?? 0) > 0) {
    v.impactStunTimer = Math.max(0, (v.impactStunTimer ?? 0) - dt);
  }

  const isPlayerPolice = v.kind === 'police' && v.occupiedBy === 'player';
  const prof = CAR_HANDLING_PROFILES[isPlayerPolice ? 'sedan' : v.kind] ?? CAR_HANDLING_PROFILES.sedan;
  const effMaxSpeed = isPlayerPolice ? Math.min(v.maxSpeed, 36) : v.maxSpeed;
  const effAccel = isPlayerPolice ? Math.min(v.accel, 10.4) : v.accel;
  const effTurnRate = isPlayerPolice ? Math.min(v.turnRate, 2.6) : v.turnRate;
  const spec = getVehicleChassisSpec(v.kind);
  const Lf = Math.max(0.9, spec.wheels[0].x);
  const Lr = Math.max(0.9, Math.abs(spec.wheels[spec.wheels.length - 1].x));
  const wheelbase = Lf + Lr;

  const curX = lngToX(v.lng);
  const curZ = latToZ(v.lat);
  getWaterStateAtXZInPlace(curX, curZ, _vehWaterScratch);
  const subRefY = v.bodyY ?? surfaceHeightAtXZ(curX, curZ);
  const waterDepth = _vehWaterScratch.inWater
    ? Math.max(0, _vehWaterScratch.waterSurfaceY - subRefY)
    : 0;
  const inWaterNow = _vehWaterScratch.inWater && waterDepth > 0.28;
  v.inWater = inWaterNow;
  if (inWaterNow && waterDepth > 0.42) {
    if (v.onFire) {
      v.onFire = false;
      v.fireTimer = 0;
    }
    v.waterSubmergeTime = (v.waterSubmergeTime ?? 0) + dt * Math.min(1.6, 0.75 + waterDepth * 0.75);
    if ((v.waterSubmergeTime ?? 0) >= 2.35) {
      v.waterDamaged = true;
      v.sirenOn = false;
    }
  }
  const effThrottle = v.waterDamaged || v.onFire || v.exploded ? 0 : throttle;

  const vertY = v.verticalY ?? 0;
  const totalWheels = 4;
  const groundedWheels = v.groundedWheelCount;
  const tippedOver =
    Math.abs(normalizeAngle(v.bodyRoll ?? 0)) > 0.46 ||
    Math.abs(normalizeAngle(v.bodyPitch ?? 0)) > 0.48;
  // Never lock steering over small bumps/curbs: only genuinely airborne or tipped vehicles lose tire contact
  const airborne =
    (groundedWheels !== undefined ? groundedWheels === 0 && vertY > 0.12 : vertY > 0.14) ||
    tippedOver;
  const tireContactScale = tippedOver
    ? 0
    : groundedWheels !== undefined
    ? groundedWheels <= 0
      ? vertY > 0.12
        ? 0
        : 0.45
      : Math.max(0.62, groundedWheels / totalWheels)
    : vertY > 0.14
    ? 0
    : 1;
  const surface = getSurfaceAtXZ(curX, curZ);
  const surfaceGrip =
    surface === 'asphalt_smooth'
      ? 1.04
      : surface === 'asphalt_urban'
      ? 1.0
      : surface === 'asphalt_rough'
      ? 0.95
      : surface === 'cobblestone'
      ? 0.86
      : surface === 'grass'
      ? prof.grassGrip
      : prof.offroadGrip;
  const waterGripScale = inWaterNow ? Math.max(0.28, 1 - waterDepth * 0.62) : 1.0;
  const effGrip = gripMultiplier * surfaceGrip * waterGripScale;

  const prevSpeed = v.speed;
  const absSpeed = Math.abs(v.speed);
  const speedNorm = Math.min(1, absSpeed / Math.max(12, effMaxSpeed));

  // Speed-sensitive Ackermann front-wheel steering geometry: agile at low/launch speeds, planted at top speed
  const maxSteerAngle =
    prof.maxSteer - (prof.maxSteer - prof.highSpeedSteerMin) * Math.pow(speedNorm, 0.82);
  const clampedSteer = Math.max(-1, Math.min(1, steer));
  const targetSteer = clampedSteer * maxSteerAngle;
  const isCentering = Math.abs(clampedSteer) < 0.05;
  const isCounterSteer = clampedSteer * v.steerAngle < -0.02 || clampedSteer * v.lateralSpeed < -0.6;
  const steerLerpRate = isCentering ? 25.0 : isCounterSteer ? 24.0 : 16.8 - 5.4 * speedNorm;
  v.steerAngle += (targetSteer - v.steerAngle) * Math.min(1, dt * steerLerpRate);

  // Longitudinal engine torque, aero drag, slope gravity, and brake-before-reverse
  getTerrainSlopeXZInPlace(curX, curZ, v.heading, _slopeScratch);
  const slopeAccel = -Math.sin(_slopeScratch.pitch) * 6.5;

  v.braking = false;
  v.reversing = false;
  v.handbraking = handbrake;

  const fwdNorm = Math.max(0, v.speed / Math.max(1, effMaxSpeed));
  const launchRamp = 0.83 + 0.17 * Math.min(1, fwdNorm / 0.12);
  const torqueCurve = (1.12 - 0.34 * fwdNorm * fwdNorm) * launchRamp;
  const aeroDrag = 0.00046 * v.speed * absSpeed;
  const driveTraction = airborne ? 0 : (0.35 + 0.65 * tireContactScale) * Math.min(1.04, effGrip);
  const maxTireLongAccel =
    v.occupiedBy === 'player'
      ? prof.peakMu * 9.81 * 1.28 * Math.max(0.18, effGrip) * (airborne ? 0 : tireContactScale)
      : 40;

  let brakeHeat = v.brakeHeat ?? 0;
  const speedBrakeFactor = 1.0 - 0.42 * Math.pow(speedNorm, 0.95);
  const thermalFade = 1 - 0.16 * brakeHeat;

  let hbHold = v.handbrakeHoldTime ?? 0;
  if (handbrake && absSpeed > 1.2) {
    hbHold = Math.min(2.0, hbHold + dt);
  } else {
    hbHold = Math.max(0, hbHold - dt * 4.5);
  }
  v.handbrakeHoldTime = hbHold;

  const planarSpeed = Math.hypot(v.speed, v.lateralSpeed);
  const activeControlledDrift =
    handbrake && planarSpeed > 4.2 && (Math.abs(clampedSteer) > 0.08 || Math.abs(v.lateralSpeed) > 1.35);

  let driftLongAccel = 0;
  if (handbrake) {
    // Handbrake locks REAR wheels: straight-line stops firmly; steering/sliding into a drift sustains controllable momentum
    v.braking = true;
    const hbSpeedFactor = 1.0 - 0.34 * Math.pow(speedNorm, 0.95);
    const rearLockBase = Math.max(
      4.5,
      prof.peakMu * 9.81 * 1.24 * hbSpeedFactor * thermalFade * effGrip * tireContactScale
    );
    if (activeControlledDrift && effThrottle > 0.05 && !airborne) {
      // Sustained controllable drift: brief entry speed scrub loads front tires for crisp flick, then throttle sustains drift cruise
      const entryFlickDrag = Math.abs(v.lateralSpeed) < 2.2 ? 3.4 : 0;
      const targetDriftSpeed = effMaxSpeed * (0.54 + 0.16 * effThrottle);
      const rawDrive = effAccel * torqueCurve * effThrottle * driveTraction * (Math.abs(v.lateralSpeed) < 2.2 ? 0.78 : 0.96);
      const driftDrag =
        0.78 +
        entryFlickDrag +
        0.025 * absSpeed +
        (v.speed > targetDriftSpeed ? (v.speed - targetDriftSpeed) * 0.65 : 0);
      driftLongAccel = rawDrive - driftDrag - aeroDrag + slopeAccel;
      v.speed += driftLongAccel * dt;
    } else if (activeControlledDrift && !airborne) {
      // Coasting handbrake drift without throttle slows smoothly while keeping slide alive
      const coastDriftDecel = Math.max(2.6, 3.8 + absSpeed * 0.06);
      if (absSpeed <= coastDriftDecel * dt) {
        v.speed = 0;
      } else {
        v.speed -= Math.sign(v.speed) * coastDriftDecel * dt;
      }
    } else {
      const throttleFight =
        effThrottle > 0 ? Math.min(rearLockBase * 0.36, effAccel * 0.30 * effThrottle * driveTraction) : 0;
      const netHbDecel = Math.max(3.4, rearLockBase - throttleFight);
      if (absSpeed > 12) {
        brakeHeat = Math.min(1, brakeHeat + speedNorm * 0.48 * dt);
      }
      if (absSpeed <= netHbDecel * dt) {
        v.speed = 0;
      } else {
        v.speed -= Math.sign(v.speed) * netHbDecel * dt;
      }
    }
  } else if (effThrottle > 0) {
    brakeHeat *= Math.exp(-0.95 * dt);
    if (v.speed < -0.5) {
      // Service brakes stop reversing momentum via tire friction first
      v.braking = true;
      const revBrakeDecel = Math.max(4.0, maxTireLongAccel * 0.95 * effThrottle);
      v.speed += revBrakeDecel * dt;
    } else {
      const rawDrive = effAccel * torqueCurve * effThrottle * driveTraction;
      const limitedDrive = Math.min(rawDrive, maxTireLongAccel);
      v.speed += (limitedDrive - aeroDrag + slopeAccel) * dt;
    }
  } else if (effThrottle < 0) {
    if (v.speed > 0.75) {
      // Tire-friction & speed-dependent service braking (faster speeds carry real momentum & require longer braking)
      v.braking = true;
      if (absSpeed > 12) {
        brakeHeat = Math.min(1, brakeHeat + speedNorm * Math.abs(effThrottle) * 0.58 * dt);
      }
      const serviceBrakeDecel =
        prof.peakMu * 9.81 * 1.06 * speedBrakeFactor * thermalFade * effGrip * (airborne ? 0 : tireContactScale);
      v.speed += (serviceBrakeDecel * effThrottle - aeroDrag + slopeAccel) * dt;
      if (v.speed < 0) v.speed = 0;
    } else {
      brakeHeat *= Math.exp(-0.95 * dt);
      v.reversing = true;
      const revDrive = effAccel * 0.58 * effThrottle * driveTraction;
      v.speed += (revDrive - aeroDrag + slopeAccel) * dt;
    }
  } else if (airborne) {
    brakeHeat *= Math.exp(-0.95 * dt);
    // Airborne ballistic preservation: no tire rolling resistance or ground slope drag in mid-air
    v.speed += -aeroDrag * dt;
    v.speed *= Math.exp(-0.16 * dt);
  } else {
    brakeHeat *= Math.exp(-0.95 * dt);
    // Natural coasting: higher rolling resistance off asphalt/in water + aerodynamic drag + slope gravity
    const rollResist = inWaterNow
      ? 2.2 + waterDepth * 1.4
      : surface === 'offroad'
      ? 2.4
      : surface === 'grass'
      ? 2.15
      : 1.38;
    v.speed += (slopeAccel - aeroDrag) * dt;
    v.speed *= Math.exp(-rollResist * dt);
    if (Math.abs(v.speed) < 0.08 && Math.abs(v.lateralSpeed) < 0.08 && Math.abs(slopeAccel) < 0.25) {
      v.speed = 0;
    }
  }
  v.brakeHeat = brakeHeat < 0.005 ? 0 : brakeHeat;

  if (inWaterNow) {
    const waterLongDrag = 1.15 + waterDepth * 1.25;
    v.speed *= Math.exp(-waterLongDrag * dt);
    v.lateralSpeed *= Math.exp(-(waterLongDrag + 0.45) * dt);
  }

  if (!airborne) {
    v.speed = Math.max(-effMaxSpeed * 0.36, Math.min(effMaxSpeed, v.speed));
  }

  // Simulated 5-speed gearbox & engine RPM for audio/HUD feedback
  if (v.waterDamaged) {
    v.gear = 1;
    v.rpmNorm = 0;
  } else if (v.speed < -0.25) {
    v.gear = 0;
    v.rpmNorm = Math.min(1, 0.22 + (Math.abs(v.speed) / (effMaxSpeed * 0.36)) * 0.65);
  } else {
    const ratio = Math.max(0, Math.min(0.999, v.speed / Math.max(1, effMaxSpeed)));
    const gear = Math.min(5, Math.floor(ratio * 4.99) + 1);
    const gearLow = (gear - 1) / 5;
    const gearSpan = 1 / 5;
    const inGearRatio = Math.max(0, Math.min(1, (ratio - gearLow) / gearSpan));
    v.gear = gear;
    v.rpmNorm = Math.min(1, 0.2 + inGearRatio * 0.76 + (effThrottle > 0 ? 0.08 : 0));
  }

  // ---------------------------------------------------------------------------
  // Modern GTA-style Dynamic Bicycle Front+Rear Axle Tire Model
  // - Front tires steer along v.steerAngle with longitudinal weight transfer bite
  // - Rear axle balances crisp cornering grip with progressive handbrake/power-over slides
  // - Smooth drift exit recovery prevents snap-back when releasing handbrake mid-drift
  // - Counter-steering stabilizes high-slip slides intuitively
  // ---------------------------------------------------------------------------
  const longAccel = (v.speed - prevSpeed) / Math.max(0.005, dt);
  v.longAccel = (v.longAccel ?? 0) + (longAccel - (v.longAccel ?? 0)) * Math.min(1, dt * 12.0);
  const lossT = Math.min(1, (v.tractionLossTimer ?? 0) / 0.55);
  const wF0 = Lr / wheelbase;
  // Longitudinal weight transfer: braking & handbrake entry load front axle for natural turn-in;
  // hard acceleration loads rear axle while preserving agile steering authority (>= 0.41)
  const rearLocked = handbrake && planarSpeed > 1.4;
  const loadTransfer = Math.max(-0.11, Math.min(0.11, (longAccel / 9.81) * prof.cgRatio * 0.62));
  const effLoadTransfer = rearLocked ? Math.min(0.01, loadTransfer) : loadTransfer;
  const hbLoadBias = rearLocked ? 0.075 : 0;
  const wF = Math.max(0.41, Math.min(0.65, wF0 - effLoadTransfer + hbLoadBias));
  const wR = 1 - wF;

  // Seed steady kinematic yaw only if a caller spawns a vehicle already mid-turn with undefined yawVel
  let yawRate = v.yawVel;
  if (yawRate === undefined) {
    yawRate =
      !airborne && Math.abs(v.steerAngle) > 0.05 && absSpeed > 1.0
        ? Math.max(-effTurnRate, Math.min(effTurnRate, (v.speed * Math.tan(v.steerAngle)) / wheelbase * 0.7))
        : 0;
  }

  const delta = v.steerAngle;
  const sinDelta = Math.sin(delta);
  const cosDelta = Math.cos(delta);
  const tanAbsDelta = Math.abs(Math.tan(delta));
  const kz2 = Lf * Lr * prof.yawInertiaScale;

  const impactGripFactor = lossT > 0 ? 1 - 0.65 * lossT : 1.0;
  const baseGrip = effGrip * impactGripFactor * tireContactScale;

  // Front tires retain strong bite (and gain counter-steer catch stability during drifts)
  let driftSlideBlend = v.driftSlideBlend ?? 0;
  if (rearLocked && (Math.abs(clampedSteer) > 0.1 || Math.abs(v.lateralSpeed) > 1.0)) {
    driftSlideBlend = 1.0;
  } else if (driftSlideBlend > 0) {
    const sustainingDrift =
      !handbrake &&
      effThrottle > 0.15 &&
      Math.abs(clampedSteer) > 0.14 &&
      Math.abs(v.lateralSpeed) > 1.35 &&
      absSpeed > 5.5;
    const recoverRate = sustainingDrift ? 3.4 : 11.5;
    driftSlideBlend *= Math.exp(-recoverRate * dt);
    if (driftSlideBlend < 0.01) driftSlideBlend = 0;
  }
  v.driftSlideBlend = driftSlideBlend;

  const frontBrakeShare = v.braking && !handbrake && absSpeed > 2.0 ? 0.88 : 1.0;
  const driftFrontCatch = driftSlideBlend > 0.05 && clampedSteer * v.lateralSpeed > 0.4 ? 1.24 : 1.0;
  const frontPeakAy = 2 * wF * prof.peakMu * prof.frontBias * frontBrakeShare * driftFrontCatch * 9.81 * baseGrip;
  const frontStiff = 2 * wF * prof.cornerStiff * prof.frontBias * frontBrakeShare * driftFrontCatch * baseGrip;

  // Authentic weighty rear slip blend: balanced rear traction drop on handbrake lock without fake spin kicks,
  // progressive grip recovery on exit, plus subtle power-over rotation on agile RWD-feel cars
  const powerOverActive =
    !rearLocked &&
    v.occupiedBy === 'player' &&
    (v.kind === 'sedan' || v.kind === 'taxi' || v.kind === 'police') &&
    effThrottle > 0.72 &&
    Math.abs(clampedSteer) > 0.68 &&
    speedNorm > 0.48;
  const powerOverTrim = powerOverActive ? 0.14 * ((speedNorm - 0.48) / 0.52) : 0;
  const slideEffective = rearLocked ? 1.0 : driftSlideBlend * 0.72;
  const rearSlipFactor = (1.0 - 0.62 * slideEffective) * (1 - powerOverTrim);
  const rearPeakMu = prof.peakMu * (1.05 - 0.55 * slideEffective) * (1 - powerOverTrim * 0.5);
  const rearPeakAy = 2 * wR * rearPeakMu * 9.81 * baseGrip;
  const rearStiff = 2 * wR * prof.cornerStiff * prof.rearStiffBias * rearSlipFactor * baseGrip;

  const tireSteps = dt > 0.014 ? 6 : 3;
  const sdt = dt / tireSteps;

  let u = v.speed;
  let vLat = v.lateralSpeed;
  let r = yawRate;
  let heading = v.heading;
  let meanYawRate = 0;

  for (let ts = 0; ts < tireSteps; ts++) {
    const oldFwdX = Math.cos(heading);
    const oldFwdZ = Math.sin(heading);
    const oldRightX = -oldFwdZ;
    const oldRightZ = oldFwdX;

    if (!airborne && baseGrip > 0.01) {
      const speedPlanar = Math.hypot(u, vLat);
      if (speedPlanar < 0.28 && !rearLocked && lossT === 0) {
        // Static rubber-asphalt friction locks parked/creeping tires: wheels can turn visually without spinning chassis
        u *= Math.exp(-9 * sdt);
        vLat = 0;
        r = 0;
      } else {
        // Use each tire's true rolling speed so creeping/coasting wheels bite firmly into the asphalt
        const vFrontRoll = Math.max(0.42, Math.abs(u * cosDelta + (vLat + r * Lf) * sinDelta));
        const vRearRoll = Math.max(0.42, Math.abs(u));

        // 1. Front steered wheel contact velocity perpendicular to rolling plane
        const vFrontPerp = -u * sinDelta + (vLat + r * Lf) * cosDelta;
        const slipF = vFrontPerp / vFrontRoll;
        const linF = frontStiff * Math.abs(slipF);
        const satF = frontPeakAy > 0.001 ? linF / Math.sqrt(1 + (linF / frontPeakAy) ** 2) : 0;
        // Numerical stability cap prevents single-step contact-patch velocity reversal at very low speeds
        const maxStableF = (Math.abs(vFrontPerp) * 0.82) / (sdt * (1 + (Lf * Lf) / kz2));
        const magF = Math.min(satF, maxStableF);
        const fyFrontPerp = vFrontPerp >= 0 ? -magF : magF;

        const axFrontScale = activeControlledDrift && effThrottle > 0.05 ? 0.35 : 1.0;
        const axFront = -fyFrontPerp * sinDelta * axFrontScale;
        const ayFront = fyFrontPerp * cosDelta;

        // 2. Rear axle contact velocity perpendicular to chassis
        const vRearPerp = vLat - r * Lr;
        const slipR = vRearPerp / vRearRoll;
        const linR = rearStiff * Math.abs(slipR);
        // Locked rear tires transition progressively into smooth slip rather than snapping or spinning out
        const lockedSlideFade = rearLocked ? 1 / (1 + 0.18 * Math.abs(slipR)) : 1.0;
        const satR =
          rearPeakAy > 0.001 ? (linR / Math.sqrt(1 + (linR / rearPeakAy) ** 2)) * lockedSlideFade : 0;
        const maxStableR = (Math.abs(vRearPerp) * 0.82) / (sdt * (1 + (Lr * Lr) / kz2));
        const magR = Math.min(satR, maxStableR);
        const ayRear = vRearPerp >= 0 ? -magR : magR;

        // 3. Apply tire forces + genuine axle-torque yaw + induced cornering & slide drag (no synthetic spin kick)
        const yawAccel = (ayFront * Lf - ayRear * Lr) / kz2;

        const poweredDrift = activeControlledDrift && effThrottle > 0.05;
        const slideDragCoeff = rearLocked ? (poweredDrift ? 0.012 : activeControlledDrift ? 0.028 : 0.085) : 0.024;
        const slideDragCap = rearLocked ? (poweredDrift ? 0.28 : activeControlledDrift ? 0.72 : 1.8) : 0.65;
        const slipScrub =
          Math.abs(vLat) > 0.6 ? Math.min(slideDragCap, Math.abs(vLat) * slideDragCoeff) : 0;

        u += axFront * sdt;
        u *= Math.exp(-slipScrub * sdt);
        vLat += (ayFront + ayRear) * sdt;
        r += yawAccel * sdt;
        if (rearLocked || driftSlideBlend > 0.15) {
          // Velocity-vector turn rate & slip-angle governor: lets player initiate a crisp slide, then tracks
          // the drift arc continuously at a steer-modulated angle without spinning 90°+ into a stall.
          const speedSq = Math.max(16.0, u * u + vLat * vLat);
          const ayTotal = ayFront + ayRear;
          const axEff = axFront + (activeControlledDrift ? Math.max(0, driftLongAccel) : 0);
          const velTurnRate = (u * ayTotal - vLat * axEff) / speedSq;
          const absVelTurn = Math.abs(velTurnRate);
          const maxDriftYaw = activeControlledDrift ? Math.max(0.85, Math.min(1.65, absVelTurn + 0.55)) : 2.35;
          if (Math.abs(r) > maxDriftYaw) {
            r += (Math.sign(r) * maxDriftYaw - r) * Math.min(1, 14.0 * sdt);
          }
          if (activeControlledDrift && Math.abs(vLat) > 1.2 && u > 0.5) {
            const turnSign = vLat < 0 ? 1 : -1;
            const curBeta = Math.atan2(-vLat, Math.max(1.0, u)) * turnSign;
            const counterSteer = clampedSteer * vLat > 0.12;
            const baseTargetBeta = 0.25 + 0.25 * Math.abs(clampedSteer);
            const targetBeta = counterSteer
              ? Math.max(0.05, baseTargetBeta * (1 - 1.15 * Math.abs(clampedSteer)))
              : baseTargetBeta;
            const betaErr = curBeta - targetBeta;
            if (betaErr > -0.025 && r * turnSign > 0) {
              const restoreYaw = Math.min(0.85, Math.max(0, betaErr) * 3.8);
              const desiredYaw = Math.max(0.18 * absVelTurn, velTurnRate * turnSign - restoreYaw) * turnSign;
              const govBlend = Math.min(1, (18.0 + Math.max(0, betaErr) * 32.0) * sdt);
              r += (desiredYaw - r) * govBlend;
            }
          }
          if (Math.abs(clampedSteer) < 0.12 && lossT === 0) {
            r *= Math.exp(-2.8 * sdt);
          }
        }
        if (!rearLocked && Math.abs(clampedSteer) < 0.1 && driftSlideBlend > 0.02 && lossT === 0) {
          // Self-aligning front caster stability when player straightens wheel on drift exit
          r *= Math.exp(-5.5 * sdt);
        }

        // Physical rolling-tire yaw envelope at low speeds (< 8.5 m/s) when not handbraking or spinning from impact:
        // ensures releasing throttle slows rotation smoothly in step with tire roll instead of spinning on own axis
        if (!rearLocked && driftSlideBlend < 0.25 && lossT === 0 && Math.abs(u) < 8.5) {
          const absU = Math.abs(u);
          const lowBlend = Math.max(0, Math.min(1, (8.5 - absU) / 5.0));
          const ackermannR = (u * Math.tan(delta)) / wheelbase;
          const kinMaxMag = (absU * tanAbsDelta) / wheelbase * 1.12 + 0.04 * Math.min(1, absU / 2.5);
          if (Math.abs(r) > kinMaxMag) {
            const targetR = Math.sign(r) * kinMaxMag;
            r += (targetR - r) * Math.min(1, (14 + 14 * lowBlend) * sdt);
          }
          // When front wheels are centered while creeping/coasting slowly, rubber tracks eliminate residual spin
          if (Math.abs(delta) < 0.06 && absU < 4.0) {
            r *= Math.exp(-10 * lowBlend * sdt);
          } else if (absU < 3.5 && r * ackermannR < -0.02) {
            r *= Math.exp(-12 * lowBlend * sdt);
          }
        }

        if (lossT > 0) {
          // Preserve residual collision spin-out briefly during tractionLossTimer
          r *= Math.exp(-1.1 * (1 - lossT) * sdt);
        }
      }
    } else if (r !== 0) {
      r *= Math.exp(-0.65 * sdt);
    }

    meanYawRate += r;

    // Transform velocity across rotated heading frame
    const worldVx = oldFwdX * u + oldRightX * vLat;
    const worldVz = oldFwdZ * u + oldRightZ * vLat;
    heading = normalizeAngle(heading + r * sdt);
    const newFwdX = Math.cos(heading);
    const newFwdZ = Math.sin(heading);
    const newRightX = -newFwdZ;
    const newRightZ = newFwdX;
    u = worldVx * newFwdX + worldVz * newFwdZ;
    vLat = worldVx * newRightX + worldVz * newRightZ;
  }

  v.heading = heading;
  v.speed = airborne ? u : Math.max(-effMaxSpeed * 0.36, Math.min(effMaxSpeed, u));
  v.lateralSpeed = vLat;
  v.yawVel = Math.abs(r) < 0.008 && Math.abs(clampedSteer) < 0.02 ? 0 : r;

  const avgYawRate = meanYawRate / tireSteps;
  const fwdX = Math.cos(v.heading);
  const fwdZ = Math.sin(v.heading);
  const rightX = -fwdZ;
  const rightZ = fwdX;

  // 2nd-order independent body suspension: dive on braking, squat on acceleration, outward roll in turns, curb impulse
  const targetPitch = Math.max(-0.075, Math.min(0.075, longAccel * 0.0036));
  v.pitchImpulse += (targetPitch - v.pitchImpulse) * Math.min(1, dt * 10.5);

  const latG = avgYawRate * v.speed;
  const rollGain = 0.0034 + (prof.cgRatio - 0.24) * 0.013;
  const targetRoll = Math.max(-0.095, Math.min(0.095, -(latG * rollGain + v.lateralSpeed * 0.0068)));
  v.rollAngle = (v.rollAngle ?? 0) + (targetRoll - (v.rollAngle ?? 0)) * Math.min(1, dt * 10.5);

  // High-speed sideways curb rattle: drifting on flat asphalt or sliding over a sidewalk curb NEVER flips a car;
  // only adds a gentle suspension bounce/wobble outside active drifts.
  const absLatSpd = Math.abs(v.lateralSpeed);
  const isDriftingNow = handbrake || activeControlledDrift || (v.driftSlideBlend ?? 0) > 0.05;
  if (!airborne && !isDriftingNow && absLatSpd > 7.5) {
    const leftEdgeY = surfaceHeightAtXZ(curX - rightX * (v.widthM * 0.48), curZ - rightZ * (v.widthM * 0.48));
    const rightEdgeY = surfaceHeightAtXZ(curX + rightX * (v.widthM * 0.48), curZ + rightZ * (v.widthM * 0.48));
    const stepDiff = Math.abs(rightEdgeY - leftEdgeY);
    const curbTripHit = stepDiff >= 0.05 && stepDiff < 0.25 && (rightEdgeY - leftEdgeY) * v.lateralSpeed > 0;
    if (curbTripHit) {
      const wobbleStrength = Math.min(0.75, (absLatSpd - 7.5) * 0.065 * (0.65 + prof.cgRatio));
      v.rollVel = Math.max(-1.15, Math.min(1.15, (v.rollVel ?? 0) + Math.sign(v.lateralSpeed) * wobbleStrength * dt * 8.0));
      v.suspVel = (v.suspVel ?? 0) - Math.min(1.1, (absLatSpd - 7.5) * 0.09);
    }
  }

  let suspOffset = v.suspOffset ?? 0;
  let suspVel = v.suspVel ?? 0;
  if (absSpeed > 3.2) {
    if (surface === 'offroad') {
      suspVel += Math.sin(curX * 1.9 + curZ * 2.3) * 0.42 * dt * 13;
    } else if (surface === 'grass') {
      suspVel += Math.sin(curX * 1.5 + curZ * 1.8) * 0.28 * dt * 11;
    } else if (surface === 'cobblestone') {
      suspVel += Math.sin(curX * 3.4 + curZ * 3.4) * 0.12 * dt * 12;
    }
  }
  const springForce = -135 * suspOffset - 15 * suspVel;
  suspVel += springForce * dt;
  suspOffset = Math.max(-0.15, Math.min(0.15, suspOffset + suspVel * dt));
  v.suspOffset = suspOffset;
  v.suspVel = suspVel;

  // Dual rear tire skid marks during handbrake lock, genuine lateral slip, or hard high-speed threshold braking
  const hardSpeedBraking =
    v.braking && !v.reversing && absSpeed > 13.5 && (speedNorm > 0.42 || effGrip < 0.88);
  if (
    onSkid &&
    !inWaterNow &&
    absSpeed > 5.5 &&
    (handbrake || driftSlideBlend > 0.35 || Math.abs(v.lateralSpeed) > 2.1 || hardSpeedBraking)
  ) {
    if (Math.random() < (hardSpeedBraking && !handbrake ? 0.45 : 0.76)) {
      const rearOffset = -v.lengthM * 0.34;
      const trackSide = (Math.random() < 0.5 ? -1 : 1) * (v.widthM * 0.36);
      const skX = curX + fwdX * rearOffset + rightX * trackSide;
      const skZ = curZ + fwdZ * rearOffset + rightZ * trackSide;
      onSkid(zToLat(skZ), xToLng(skX));
    }
  }

  const riverCurrent = inWaterNow ? Math.min(1.4, 0.4 + waterDepth * 0.85) * 1.5 : 0;
  const rawX = curX + (fwdX * v.speed + rightX * v.lateralSpeed + _vehWaterScratch.flowX * riverCurrent) * dt;
  const rawZ = curZ + (fwdZ * v.speed + rightZ * v.lateralSpeed + _vehWaterScratch.flowZ * riverCurrent) * dt;

  pushVehicleOutOfWorldInPlace(rawX, rawZ, v.heading, v.lengthM, v.widthM);

  let heavyWallPreVx = 0;
  let heavyWallPreVz = 0;
  let heavyWallNx = 0;
  let heavyWallNz = 0;
  let heavyWallIntoSpeed = 0;

  if (_pushVehRes.hit) {
    const velX = fwdX * v.speed + rightX * v.lateralSpeed;
    const velZ = fwdZ * v.speed + rightZ * v.lateralSpeed;
    const nx = _pushVehRes.normalX;
    const nz = _pushVehRes.normalZ;
    const intoWallSpeed = Math.max(0, -(velX * nx + velZ * nz));
    const totalWallSpeed = Math.hypot(velX, velZ);
    const impactRatio = totalWallSpeed > 0.5 ? Math.min(1, intoWallSpeed / totalWallSpeed) : 1;

    // Lever arm from vehicle center to wall contact point for authentic corner deflection torque
    const leverX = _pushVehRes.contactX - _pushVehRes.x;
    const leverZ = _pushVehRes.contactZ - _pushVehRes.z;
    const vehInertia = Math.max(90, (v.mass * (v.lengthM * v.lengthM + v.widthM * v.widthM)) / 12);

    if (intoWallSpeed > 6.5) {
      heavyWallPreVx = velX;
      heavyWallPreVz = velZ;
      heavyWallNx = nx;
      heavyWallNz = nz;
      heavyWallIntoSpeed = intoWallSpeed;

      const sev = Math.min(1, intoWallSpeed / effMaxSpeed);
      const { zone, sideSign } = classifyVehicleContactZone(
        leverX,
        leverZ,
        -nx,
        -nz,
        v.heading,
        v.lengthM,
        v.widthM
      );
      const hpFactor = applyVehiclePanelImpact(v, zone, sideSign, intoWallSpeed, sev * 0.35);
      if (hpFactor > 0) {
        v.hp = Math.max(0, v.hp - sev * 10 * hpFactor);
      }
      v.hitFlash = 1;
      v.suspVel = (v.suspVel ?? 0) + 1.05 * sev;
      const tangVx = velX + intoWallSpeed * nx;
      const tangVz = velZ + intoWallSpeed * nz;
      // Angle-dependent wall friction: shallow scrapes keep up to ~90% tangential speed,
      // while direct head-on hits absorb energy into crumple with low realistic bounce
      const tangRetain = Math.max(0.56, 0.91 - 0.35 * impactRatio);
      const bounce = intoWallSpeed > 16 ? 0.16 : 0.12;
      const postVx = tangVx * tangRetain + nx * intoWallSpeed * bounce;
      const postVz = tangVz * tangRetain + nz * intoWallSpeed * bounce;
      const dvWallX = postVx - velX;
      const dvWallZ = postVz - velZ;
      v.speed = postVx * fwdX + postVz * fwdZ;
      v.lateralSpeed = postVx * rightX + postVz * rightZ;

      const leverTorque = (leverX * dvWallZ - leverZ * dvWallX) * (v.mass / vehInertia) * 0.38;
      const tangDot = tangVx * -nz + tangVz * nx;
      const scrapeAlignTorque = Math.sign(tangDot) * Math.min(2.4, intoWallSpeed * 0.13) * (1 - 0.35 * impactRatio);
      v.yawVel = Math.max(-7.5, Math.min(7.5, (v.yawVel ?? 0) + leverTorque + scrapeAlignTorque));
      const wallPitchKick = (dvWallX * fwdX + dvWallZ * fwdZ) * 0.075;
      const wallRollKick = -(dvWallX * rightX + dvWallZ * rightZ) * 0.080;
      const maxWallAngVel = v.occupiedBy === 'player' ? 2.2 : 2.8;
      v.pitchVel = Math.max(-maxWallAngVel, Math.min(maxWallAngVel, (v.pitchVel ?? 0) + wallPitchKick));
      v.rollVel = Math.max(-maxWallAngVel, Math.min(maxWallAngVel, (v.rollVel ?? 0) + wallRollKick));
      v.pitchImpulse = Math.max(-0.18, Math.min(0.18, v.pitchImpulse + (dvWallX * fwdX + dvWallZ * fwdZ) * 0.012));
      v.impactShudder = Math.max(v.impactShudder ?? 0, Math.min(1.0, intoWallSpeed / 11.5));
      v.tractionLossTimer = Math.max(v.tractionLossTimer ?? 0, Math.min(0.65, intoWallSpeed * 0.036 * (0.65 + 0.35 * impactRatio)));
      if (intoWallSpeed > 26.5) {
        const wallHop = Math.min(0.32, (intoWallSpeed - 26.5) * 0.035);
        v.verticalVel = Math.max(v.verticalVel ?? 0, wallHop);
      }
      onCrash?.(v.lat, v.lng, sev);
    } else {
      // Smooth wall slide: shed inward normal velocity cleanly while deflecting corners naturally
      const tangVx = velX + intoWallSpeed * nx;
      const tangVz = velZ + intoWallSpeed * nz;
      const tangRetain = Math.max(0.84, 0.96 - 0.12 * impactRatio);
      const postVx = tangVx * tangRetain + nx * Math.min(0.55, intoWallSpeed * 0.08);
      const postVz = tangVz * tangRetain + nz * Math.min(0.55, intoWallSpeed * 0.08);
      const dvWallX = postVx - velX;
      const dvWallZ = postVz - velZ;
      v.speed = postVx * fwdX + postVz * fwdZ;
      v.lateralSpeed = (postVx * rightX + postVz * rightZ) * 0.62;
      if (intoWallSpeed > 1.2) {
        const leverTorque = (leverX * dvWallZ - leverZ * dvWallX) * (v.mass / vehInertia) * 0.32;
        v.yawVel = Math.max(-4.5, Math.min(4.5, (v.yawVel ?? 0) + leverTorque));
      }
      if (intoWallSpeed > 2.2) {
        v.impactShudder = Math.max(v.impactShudder ?? 0, Math.min(0.42, intoWallSpeed * 0.065));
      }
    }
  }

  // True 4-wheel (2-wheel moto) spring-damper vertical/pitch/roll/ramp physics (zero center-point jump!)
  stepWheelDrivenVehiclePhysics(v, _pushVehRes.x, _pushVehRes.z, dt, surfaceHeightAtXZ);
  stepVehicleHoodTrunkPhysics(v, dt, timeSec);

  const rawLat = zToLat(_pushVehRes.z);
  const rawLng = xToLng(_pushVehRes.x);
  const clampedLat = rawLat < bounds.south ? bounds.south : rawLat > bounds.north ? bounds.north : rawLat;
  const clampedLng = rawLng < bounds.west ? bounds.west : rawLng > bounds.east ? bounds.east : rawLng;
  if (
    clampedLat === bounds.north ||
    clampedLat === bounds.south ||
    clampedLng === bounds.west ||
    clampedLng === bounds.east
  ) {
    v.speed *= 0.5;
  }
  v.lat = clampedLat;
  v.lng = clampedLng;

  if (heavyWallIntoSpeed > 6.5 && motoCrashCtx) {
    const ejectedWindshield = tryCarWindshieldEjection(
      v,
      heavyWallPreVx,
      heavyWallPreVz,
      heavyWallNx,
      heavyWallNz,
      heavyWallIntoSpeed,
      motoCrashCtx.player,
      motoCrashCtx.rng,
      motoCrashCtx.onWindshieldEject,
      pushPointOutOfWorldForKnock
    );
    if (
      !ejectedWindshield &&
      v.occupiedBy === 'player' &&
      motoCrashCtx.player.vehicleId === v.id &&
      heavyWallIntoSpeed > 11.0
    ) {
      const bumpDmg = Math.min(4, Math.max(1, Math.round((heavyWallIntoSpeed - 10) * 0.16)));
      motoCrashCtx.player.hp = Math.max(0, motoCrashCtx.player.hp - bumpDmg);
    }
  }
}

const _policeWhiskerAngles = [0.42, -0.42, 0.88, -0.88];

function isPolicePointBlocked(x: number, z: number, radius: number): boolean {
  const nearby = queryStaticCollidersNear(x, z, radius + 1.5);
  for (let i = 0; i < nearby.length; i++) {
    if (resolveCircleAgainstColliderInPlace(x, z, radius, nearby[i])) {
      return true;
    }
  }
  return false;
}

export function stepTrafficAI(
  vehicles: Vehicle[],
  player: PlayerState,
  gripMultiplier: number,
  dt: number,
  timeSec = 0,
  callbacks?: {
    onNpcHonk?: (v: Vehicle, distToPlayerM: number) => void;
  },
  hijackingVehicleId?: string | null
): void {
  const playerOnFoot = player.vehicleId === null;
  const playerX = lngToX(player.lng);
  const playerZ = latToZ(player.lat);
  const vCount = vehicles.length;
  ensureVehBuffers(vCount);
  for (let i = 0; i < vCount; i++) {
    _vehXBuf[i] = lngToX(vehicles[i].lng);
    _vehZBuf[i] = latToZ(vehicles[i].lat);
  }
  rebuildVehGrid(vCount);

  let playerVeh: Vehicle | null = null;
  if (player.vehicleId) {
    for (let i = 0; i < vCount; i++) {
      if (vehicles[i].id === player.vehicleId) {
        playerVeh = vehicles[i];
        break;
      }
    }
  }
  const activePursuit =
    player.wantedLevel >= 1 &&
    player.wantedState === 'active' &&
    (player.wantedDispatchLeft ?? 0) <= 0;

  // Coordinate separate street routes across active police units with staggered replanning
  if (activePursuit) {
    _activePoliceIndices.length = 0;
    let needsAnyReplan = false;
    for (let i = 0; i < vCount; i++) {
      const v = vehicles[i];
      if (
        v.kind === 'police' &&
        v.occupiedBy === 'npc' &&
        v.hp > 0 &&
        !v.fallen &&
        (v.impactStunTimer ?? 0) <= 0 &&
        (!hijackingVehicleId || v.id !== hijackingVehicleId)
      ) {
        _activePoliceIndices.push(i);
        v.aiPursuitRouteTimer = (v.aiPursuitRouteTimer ?? 0) - dt;
        if (!v.aiPursuitRouteIds || v.aiPursuitRouteIds.length === 0 || v.aiPursuitRouteTimer <= 0) {
          needsAnyReplan = true;
        }
      }
    }

    if (_activePoliceIndices.length > 0 && needsAnyReplan) {
      _activePoliceIndices.sort((aIdx, bIdx) => {
        const da = Math.hypot(_vehXBuf[aIdx] - playerX, _vehZBuf[aIdx] - playerZ);
        const db = Math.hypot(_vehXBuf[bIdx] - playerX, _vehZBuf[bIdx] - playerZ);
        return da - db;
      });

      _usedEdgesPool.clear();
      _usedNodesPool.clear();
      const usedEdges = _usedEdgesPool;
      const usedNodes = _usedNodesPool;
      const activePoliceIndices = _activePoliceIndices;
      const pSpeed = playerVeh ? Math.abs(playerVeh.speed) : player.speed;

      // Preserve edges of active patrols that do not need replanning this frame
      for (let rank = 0; rank < activePoliceIndices.length; rank++) {
        const cop = vehicles[activePoliceIndices[rank]];
        const mustReplan =
          !cop.aiPursuitRouteIds ||
          cop.aiPursuitRouteIds.length === 0 ||
          (cop.aiPursuitRouteTimer ?? 0) <= 0;
        if (mustReplan || !cop.aiPursuitRouteIds) continue;
        const ids = cop.aiPursuitRouteIds;
        for (let k = 0; k < ids.length; k++) {
          const n = getRoadNodeById(ids[k]);
          if (!n) continue;
          const nx = lngToX(n.lng);
          const nz = latToZ(n.lat);
          if (Math.hypot(nx - playerX, nz - playerZ) > 24) {
            usedNodes.set(n.id, (usedNodes.get(n.id) ?? 0) + 1);
            if (k + 1 < ids.length) {
              const nextId = ids[k + 1];
              const edgeKey = n.id < nextId ? `${n.id}__${nextId}` : `${nextId}__${n.id}`;
              usedEdges.set(edgeKey, (usedEdges.get(edgeKey) ?? 0) + 1);
            }
          }
        }
      }

      for (let rank = 0; rank < activePoliceIndices.length; rank++) {
        const cop = vehicles[activePoliceIndices[rank]];
        const copIdx = activePoliceIndices[rank];
        const mustReplan =
          !cop.aiPursuitRouteIds ||
          cop.aiPursuitRouteIds.length === 0 ||
          (cop.aiPursuitRouteTimer ?? 0) <= 0;
        if (!mustReplan) continue;

        const role = POLICE_PURSUIT_ROLES[rank % POLICE_PURSUIT_ROLES.length];
        cop.aiPursuitRole = role;
        cop.aiPursuitRouteTimer = 0.45 + (rank % 3) * 0.12;

        const targetXZ = getPoliceTacticalTargetXZ(role, playerX, playerZ, player.heading, pSpeed);
        const destLL = clampToBounds(metersXZToLatLng(targetXZ.x, targetXZ.z));
        const chain = findPursuitRoadNodeChain(cop, destLL, usedEdges, usedNodes, 120, 75);

        for (let k = 0; k < chain.length; k++) {
          const n = chain[k];
          const nx = lngToX(n.lng);
          const nz = latToZ(n.lat);
          if (Math.hypot(nx - playerX, nz - playerZ) > 24) {
            usedNodes.set(n.id, (usedNodes.get(n.id) ?? 0) + 1);
            if (k + 1 < chain.length) {
              const nextId = chain[k + 1].id;
              const edgeKey = n.id < nextId ? `${n.id}__${nextId}` : `${nextId}__${n.id}`;
              usedEdges.set(edgeKey, (usedEdges.get(edgeKey) ?? 0) + 1);
            }
          }
        }

        const routeIds = chain.map((n) => n.id);
        const copX = _vehXBuf[copIdx];
        const copZ = _vehZBuf[copIdx];
        if (routeIds.length > 1) {
          const firstN = getRoadNodeById(routeIds[0]);
          const secondN = getRoadNodeById(routeIds[1]);
          if (firstN) {
            const fdx = lngToX(firstN.lng) - copX;
            const fdz = latToZ(firstN.lat) - copZ;
            const fDist = Math.hypot(fdx, fdz);
            const copFwdX = Math.cos(cop.heading);
            const copFwdZ = Math.sin(cop.heading);
            const behindMoving =
              secondN &&
              cop.speed > 4 &&
              fdx * copFwdX + fdz * copFwdZ < -3.0 &&
              (lngToX(secondN.lng) - copX) * copFwdX + (latToZ(secondN.lat) - copZ) * copFwdZ > 1.0;
            if (fDist < 11 || behindMoving) {
              routeIds.shift();
            }
          }
        }
        cop.aiPursuitRouteIds = routeIds;
        if (routeIds.length > 0) {
          cop.aiTargetNodeId = routeIds[0];
        }
      }
    }
  }

  for (let i = 0; i < vCount; i++) {
    const v = vehicles[i];
    if (v.hitFlash > 0) v.hitFlash = Math.max(0, v.hitFlash - dt * 4);
    if ((v.aiPoliceBoostTimer ?? 0) > 0) {
      v.aiPoliceBoostTimer = Math.max(0, (v.aiPoliceBoostTimer ?? 0) - dt);
    }
    if (hijackingVehicleId && v.id === hijackingVehicleId) continue;
    if (v.occupiedBy === 'player') continue;
    if (
      v.occupiedBy !== 'npc' ||
      v.hp <= 0 ||
      v.fallen ||
      v.waterDamaged ||
      (v.inWater && (v.waterSubmergeTime ?? 0) > 1.0) ||
      (v.impactStunTimer ?? 0) > 0
    ) {
      stepPassiveVehiclePhysics(v, gripMultiplier, dt, CALDAS_URBAN_BOUNDS, pushVehicleOutOfWorldForPassive);
      continue;
    }

    const vx = _vehXBuf[i];
    const vz = _vehZBuf[i];
    const vCellX = _vehCellX[i];
    const vCellZ = _vehCellZ[i];

    // Police pursuit mode: building whiskers, stuck reverse recovery, out-of-view boost & close slowdown
    if (v.kind === 'police' && activePursuit) {
      v.sirenOn = true;
      const distToPlayer = Math.hypot(playerX - vx, playerZ - vz);

      const route = v.aiPursuitRouteIds;
      while (route && route.length > 1) {
        const wp = getRoadNodeById(route[0]);
        if (!wp) {
          route.shift();
          continue;
        }
        if (Math.hypot(lngToX(wp.lng) - vx, latToZ(wp.lat) - vz) < 11.5) {
          route.shift();
        } else {
          break;
        }
      }

      const hasDirectLos =
        distToPlayer < 26 && !isLineBlockedByBuildingXZ(vx, vz, playerX, playerZ);
      let goalX = playerX;
      let goalZ = playerZ;
      const role = v.aiPursuitRole ?? 'direct';
      if (playerOnFoot) {
        // On foot: patrol cars stop in a tactical perimeter (11-15m away) and NEVER aim straight over the player
        const perimeterRadius =
          role === 'direct' ? 11.5 : role === 'intercept_ahead' ? 12.5 : 14.0;
        const approachAngle = Math.atan2(vz - playerZ, vx - playerX);
        const roleAngleOffset =
          role === 'flank_left' || role === 'rear_left'
            ? -0.45
            : role === 'flank_right' || role === 'rear_right'
            ? 0.45
            : role === 'intercept_ahead'
            ? 0.22
            : 0;
        if (hasDirectLos || distToPlayer < 26) {
          const ringAng = approachAngle + roleAngleOffset;
          goalX = playerX + Math.cos(ringAng) * perimeterRadius;
          goalZ = playerZ + Math.sin(ringAng) * perimeterRadius;
        } else if (route && route.length > 0) {
          const wp = getRoadNodeById(route[0]);
          if (wp) {
            goalX = lngToX(wp.lng);
            goalZ = latToZ(wp.lat);
            v.aiTargetNodeId = wp.id;
          }
        }
      } else if (hasDirectLos) {
        const pFwdX = Math.cos(player.heading);
        const pFwdZ = Math.sin(player.heading);
        const pRightX = -pFwdZ;
        const pRightZ = pFwdX;
        if (role === 'intercept_ahead' && distToPlayer > 7) {
          goalX = playerX + pFwdX * 8;
          goalZ = playerZ + pFwdZ * 8;
        } else if (role === 'flank_left' || role === 'rear_left') {
          goalX = playerX - pRightX * 4.5;
          goalZ = playerZ - pRightZ * 4.5;
        } else if (role === 'flank_right' || role === 'rear_right') {
          goalX = playerX + pRightX * 4.5;
          goalZ = playerZ + pRightZ * 4.5;
        }
      } else if (route && route.length > 0) {
        const wp = getRoadNodeById(route[0]);
        if (wp) {
          goalX = lngToX(wp.lng);
          goalZ = latToZ(wp.lat);
          v.aiTargetNodeId = wp.id;
        }
      }

      let targetAngle = Math.atan2(goalZ - vz, goalX - vx);

      // Gentle lateral repulsion from nearby sibling police cars via spatial grid
      const fwdX = Math.cos(v.heading);
      const fwdZ = Math.sin(v.heading);
      const rightX = -fwdZ;
      const rightZ = fwdX;
      for (let cx = vCellX - 1; cx <= vCellX + 1; cx++) {
        for (let cz = vCellZ - 1; cz <= vCellZ + 1; cz++) {
          let j = _vehGridHead[hashGridCell(cx, cz)];
          while (j !== -1) {
            if (j !== i && _vehCellX[j] === cx && _vehCellZ[j] === cz) {
              if (vehicles[j].kind === 'police' && vehicles[j].hp > 0) {
                const rx = _vehXBuf[j] - vx;
                const rz = _vehZBuf[j] - vz;
                const dSq = rx * rx + rz * rz;
                if (dSq > 0.1 && dSq < 100) {
                  const d = Math.sqrt(dSq);
                  const aheadDot = (rx * fwdX + rz * fwdZ) / d;
                  if (aheadDot > 0.15) {
                    const sideSign = rx * rightX + rz * rightZ >= 0 ? -1 : 1;
                    targetAngle = normalizeAngle(targetAngle + sideSign * 0.42 * (1 - d / 10));
                  }
                }
              }
            }
            j = _vehGridNext[j];
          }
        }
      }

      // Building corner avoidance whiskers when moving forward
      if (distToPlayer > 7.5) {
        const probeDist = Math.max(4.8, Math.min(10.5, Math.abs(v.speed) * 0.42 + 3.2));
        const probeR = v.widthM * 0.52;
        const frontBlocked = isPolicePointBlocked(
          vx + fwdX * probeDist,
          vz + fwdZ * probeDist,
          probeR
        );
        if (frontBlocked) {
          for (let wi = 0; wi < _policeWhiskerAngles.length; wi++) {
            const wAng = v.heading + _policeWhiskerAngles[wi];
            if (
              !isPolicePointBlocked(
                vx + Math.cos(wAng) * probeDist,
                vz + Math.sin(wAng) * probeDist,
                probeR
              )
            ) {
              targetAngle = normalizeAngle(wAng);
              break;
            }
          }
        }
      }

      const diff = normalizeAngle(targetAngle - v.heading);
      let steer = Math.max(-1, Math.min(1, diff * 2.45));
      let policeHandbrake = false;
      let throttle =
        distToPlayer < 4.4
          ? 0.55
          : distToPlayer < 9
          ? 0.82
          : Math.abs(diff) > 0.95
          ? 0.65
          : Math.abs(diff) > 0.45
          ? 0.88
          : 1.0;

      const playerVehStopped =
        !playerOnFoot &&
        playerVeh !== null &&
        Math.hypot(playerVeh.speed, playerVeh.lateralSpeed) < 1.35;
      const shouldStopPerimeter = playerOnFoot || playerVehStopped;

      // Anti-ramming / arrest perimeter braking: when player is on foot OR stopped inside a vehicle,
      // patrol cars brake cleanly near the perimeter so officers disembark to approach & arrest
      if (shouldStopPerimeter) {
        const relPX = playerX - vx;
        const relPZ = playerZ - vz;
        const fwdToPlayer = relPX * fwdX + relPZ * fwdZ;
        const latToPlayer = Math.abs(relPX * rightX + relPZ * rightZ);
        const stopRing = playerOnFoot
          ? role === 'direct'
            ? 11.2
            : 13.0
          : role === 'direct'
          ? 9.2
          : 11.2;
        const inFrontPath = fwdToPlayer > 0 && fwdToPlayer < 14.5 && latToPlayer < v.widthM * 0.5 + 2.5;
        if (distToPlayer <= stopRing + 1.4 || inFrontPath) {
          policeHandbrake = true;
          throttle = 0;
          steer = 0;
        } else if (distToPlayer < 24) {
          const approachScale = Math.max(0.15, Math.min(1, (distToPlayer - stopRing) / 11.5));
          throttle = Math.min(throttle, approachScale * 0.78);
        }
      }

      // Stuck/reverse recovery when pinned against a building corner or curb (disabled once inside stop perimeter on foot)
      if ((v.aiReverseTimer ?? 0) > 0) {
        v.aiReverseTimer = Math.max(0, (v.aiReverseTimer ?? 0) - dt);
        throttle = -0.9;
        steer = Math.abs(diff) > 0.1 ? -Math.sign(diff) : 1;
        if (v.aiReverseTimer <= 0) {
          v.aiPursuitRouteTimer = 0;
        }
      } else {
        if (!policeHandbrake && throttle > 0.35 && Math.abs(v.speed) < 1.3 && distToPlayer > (playerOnFoot ? 15 : 8)) {
          v.aiStuckTimer = (v.aiStuckTimer ?? 0) + dt;
          if (v.aiStuckTimer > 0.75) {
            v.aiReverseTimer = 0.55;
            v.aiStuckTimer = 0;
          }
        } else {
          v.aiStuckTimer = Math.max(0, (v.aiStuckTimer ?? 0) - dt * 2.2);
        }

        const boostActive = (v.aiPoliceBoostTimer ?? 0) > 0 || (player.policeCatchupLeft ?? 0) > 0;
        const catchupActive =
          !playerOnFoot &&
          playerVeh !== null &&
          Math.abs(playerVeh.speed) >= playerVeh.maxSpeed * 0.85 &&
          boostActive &&
          distToPlayer > 34;
        let policeCap = computePolicePursuitSpeedCap(
          v.maxSpeed,
          playerVeh ? playerVeh.speed : player.speed,
          playerVeh ? playerVeh.maxSpeed : null,
          catchupActive,
          distToPlayer
        );
        if (shouldStopPerimeter && distToPlayer <= 24) {
          const stopRing = playerOnFoot
            ? role === 'direct'
              ? 11.2
              : 13.0
            : role === 'direct'
            ? 9.2
            : 11.2;
          policeCap = Math.min(policeCap, Math.max(0, (distToPlayer - stopRing) * 1.15));
        }
        if (!policeHandbrake && catchupActive && Math.abs(diff) < 0.75) {
          throttle = 1.0;
        }
        if (policeHandbrake) {
          throttle = 0;
        } else if (v.speed > policeCap + 0.3) {
          throttle = Math.min(throttle, 0);
        } else if (v.speed > policeCap - 3.2) {
          throttle = Math.min(throttle, Math.max(0, (policeCap - v.speed) / 3.2));
        }

        const prevMaxSpeed = v.maxSpeed;
        const prevAccel = v.accel;
        if (policeCap > v.maxSpeed) {
          v.maxSpeed = policeCap;
          v.accel = Math.max(v.accel, 26.5);
        }
        stepVehiclePhysics(v, throttle, steer, policeHandbrake, gripMultiplier, dt, CALDAS_URBAN_BOUNDS);
        v.maxSpeed = prevMaxSpeed;
        v.accel = prevAccel;
        if (policeCap < v.maxSpeed && v.speed > policeCap) {
          v.speed = policeCap + (v.speed - policeCap) * Math.exp(-3.4 * dt);
        }
        if (policeHandbrake && Math.abs(v.speed) < 0.25) {
          v.speed = 0;
        }
        _vehXBuf[i] = lngToX(v.lng);
        _vehZBuf[i] = latToZ(v.lat);
        continue;
      }

      stepVehiclePhysics(
        v,
        throttle,
        steer,
        policeHandbrake,
        gripMultiplier,
        dt,
        CALDAS_URBAN_BOUNDS,
        undefined,
        undefined,
        undefined,
        0,
        timeSec
      );
      _vehXBuf[i] = lngToX(v.lng);
      _vehZBuf[i] = latToZ(v.lat);
      continue;
    }

    if (v.kind === 'police' && (player.wantedLevel === 0 || player.wantedState === 'passive')) {
      v.sirenOn = false;
      v.aiPursuitRouteIds = undefined;
      v.aiPursuitRole = undefined;
      v.aiReverseTimer = 0;
      v.aiPoliceDisembarked = false;
    }

    const targetNode = getRoadNodeById(v.aiTargetNodeId) ?? CALDAS_ROAD_NODES[0];
    const tx = lngToX(targetNode.lng);
    const tz = latToZ(targetNode.lat);
    const prevNode = v.aiPrevNodeId ? getRoadNodeById(v.aiPrevNodeId) : undefined;
    const seg = prevNode ? getRoadSegmentBetween(prevNode.id, targetNode.id) : undefined;
    const laneOff = getRightLaneOffsetForSegment(seg);

    let segAx = vx;
    let segAz = vz;
    let segDx = tx - vx;
    let segDz = tz - vz;
    if (prevNode && prevNode.id !== targetNode.id) {
      const pax = lngToX(prevNode.lng);
      const paz = latToZ(prevNode.lat);
      const pdx = tx - pax;
      const pdz = tz - paz;
      if (pdx * pdx + pdz * pdz > 1) {
        segAx = pax;
        segAz = paz;
        segDx = pdx;
        segDz = pdz;
      }
    }
    const segLen = Math.hypot(segDx, segDz) || 1;
    const uX = segDx / segLen;
    const uZ = segDz / segLen;
    const rightLaneX = -uZ * laneOff;
    const rightLaneZ = uX * laneOff;

    const projDist = Math.max(0, Math.min(segLen, (vx - segAx) * uX + (vz - segAz) * uZ));
    const lookAhead = Math.min(segLen, projDist + 14.0);
    const goalX = segAx + uX * lookAhead + rightLaneX;
    const goalZ = segAz + uZ * lookAhead + rightLaneZ;
    const dx = goalX - vx;
    const dz = goalZ - vz;
    const nodeDist = Math.hypot(tx - vx, tz - vz);
    const laneEndDist = Math.hypot(tx + rightLaneX - vx, tz + rightLaneZ - vz);

    if (laneEndDist < 7.5 || nodeDist < 8.5) {
      const neighbors = targetNode.neighbors;
      const nLen = neighbors.length;
      let validCount = 0;
      for (let k = 0; k < nLen; k++) {
        if (neighbors[k] !== v.aiPrevNodeId) validCount++;
      }
      let nextId = targetNode.id;
      const passivePatrolCrime =
        v.kind === 'police' &&
        player.wantedLevel >= 1 &&
        player.wantedState === 'passive' &&
        player.crimeLat !== null &&
        player.crimeLng !== null;

      if (passivePatrolCrime && validCount > 0 && Math.random() < 0.72) {
        const cX = lngToX(player.crimeLng!);
        const cZ = latToZ(player.crimeLat!);
        const curCrimeDist = Math.hypot(vx - cX, vz - cZ);
        if (curCrimeDist > 30 && curCrimeDist < 260) {
          let bestDist = Infinity;
          for (let k = 0; k < nLen; k++) {
            if (neighbors[k] === v.aiPrevNodeId) continue;
            const nb = getRoadNodeById(neighbors[k]);
            if (!nb) continue;
            const dCrime = Math.hypot(lngToX(nb.lng) - cX, latToZ(nb.lat) - cZ);
            if (dCrime < bestDist) {
              bestDist = dCrime;
              nextId = neighbors[k];
            }
          }
        }
      }

      if (nextId === targetNode.id) {
        if (validCount > 0) {
          let pick = Math.floor(Math.random() * validCount);
          for (let k = 0; k < nLen; k++) {
            if (neighbors[k] !== v.aiPrevNodeId) {
              if (pick === 0) {
                nextId = neighbors[k];
                break;
              }
              pick--;
            }
          }
        } else if (nLen > 0) {
          nextId = neighbors[Math.floor(Math.random() * nLen)];
        }
      }
      v.aiPrevNodeId = targetNode.id;
      v.aiTargetNodeId = nextId;
    }

    const desiredAngle = Math.atan2(dz, dx);
    const diff = normalizeAngle(desiredAngle - v.heading);
    v.heading = normalizeAngle(v.heading + diff * Math.min(1, dt * 4.5));
    v.steerAngle = Math.max(-0.35, Math.min(0.35, diff * 0.5));
    if (v.kind === 'moto') {
      const npcTargetRoll = Math.max(-0.48, Math.min(0.48, diff * 1.15 * Math.min(1, Math.abs(v.speed) / 9)));
      v.rollAngle = (v.rollAngle ?? 0) + (npcTargetRoll - (v.rollAngle ?? 0)) * Math.min(1, dt * 8.5);
    }

    const fwdX = Math.cos(v.heading);
    const fwdZ = Math.sin(v.heading);
    const rightX = -fwdZ;
    const rightZ = fwdX;

    let desiredSpeed = Math.min(v.maxSpeed * 0.42, 13.0) * gripMultiplier;
    let yieldingForPlayer = false;
    let distToPlayer = Infinity;
    let stoppedForRedLight = false;

    // 1. Obey functional Caldas traffic lights at real intersections
    if (nodeDist > 9.5 && nodeDist < 21.5 && mustStopForSignal(targetNode.id, tx - vx, tz - vz, timeSec)) {
      if (nodeDist <= 13.5) {
        desiredSpeed = 0;
        stoppedForRedLight = true;
      } else {
        desiredSpeed = Math.min(desiredSpeed, (nodeDist - 11.5) * 1.4);
      }
    }

    // 2. Polite yielding for on-foot player
    if (playerOnFoot) {
      const relX = playerX - vx;
      const relZ = playerZ - vz;
      if (Math.abs(relX) < 19 && Math.abs(relZ) < 19) {
        const fwdDist = relX * fwdX + relZ * fwdZ;
        const latDist = Math.abs(relX * rightX + relZ * rightZ);
        const stopClearance = v.lengthM * 0.5 + 3.4;

        if (fwdDist > 0.5 && fwdDist < 17.5 && latDist < v.widthM * 0.5 + 1.55) {
          yieldingForPlayer = true;
          distToPlayer = Math.hypot(relX, relZ);
          if (fwdDist <= stopClearance + 1.4) {
            desiredSpeed = 0;
          } else {
            desiredSpeed = Math.min(desiredSpeed, Math.max(0, (fwdDist - stopClearance) * 1.35));
          }
        }
      }
    }

    // 3. Respect vehicles ahead in SAME direction via spatial grid (ignore oncoming left-lane traffic)
    const deadlockBypass = (v.aiStuckTimer ?? 0) > 4.2;
    for (let cx = vCellX - 1; cx <= vCellX + 1; cx++) {
      for (let cz = vCellZ - 1; cz <= vCellZ + 1; cz++) {
        let j = _vehGridHead[hashGridCell(cx, cz)];
        while (j !== -1) {
          if (j !== i && _vehCellX[j] === cx && _vehCellZ[j] === cz) {
            const relX = _vehXBuf[j] - vx;
            const relZ = _vehZBuf[j] - vz;
            if (relX <= 20 && relX >= -20 && relZ <= 20 && relZ >= -20) {
              const fwdDist = relX * fwdX + relZ * fwdZ;
              const other = vehicles[j];
              const minGap = (v.lengthM + other.lengthM) * 0.5 + (deadlockBypass ? 1.4 : 3.2);
              if (fwdDist > 0 && fwdDist < minGap + 8.5) {
                const signedLat = relX * rightX + relZ * rightZ;
                const latDist = Math.abs(signedLat);
                const otherFwdX = Math.cos(other.heading);
                const otherFwdZ = Math.sin(other.heading);
                const alignDot = otherFwdX * fwdX + otherFwdZ * fwdZ;
                const isOncomingOppositeLane =
                  alignDot <= -0.45 &&
                  Math.abs(other.speed) >= 1.5 &&
                  (signedLat < -0.5 || latDist >= (v.widthM + other.widthM) * 0.28);

                if (!isOncomingOppositeLane && latDist < (v.widthM + other.widthM) * 0.48 + 0.5) {
                  if (fwdDist <= minGap) {
                    desiredSpeed = 0;
                  } else {
                    desiredSpeed = Math.min(desiredSpeed, Math.max(0, (fwdDist - minGap) * 1.4));
                  }
                }
              }
            }
          }
          j = _vehGridNext[j];
        }
      }
    }

    if (!stoppedForRedLight && !yieldingForPlayer && desiredSpeed < 0.6 && Math.abs(v.speed) < 0.7) {
      v.aiStuckTimer = (v.aiStuckTimer ?? 0) + dt;
    } else {
      v.aiStuckTimer = Math.max(0, (v.aiStuckTimer ?? 0) - dt * 2);
    }

    if (yieldingForPlayer) {
      v.aiWaitTimer -= dt;
      if (v.aiWaitTimer <= 0 && v.speed < 3.5) {
        v.aiWaitTimer = 1.45 + Math.random() * 0.75;
        callbacks?.onNpcHonk?.(v, distToPlayer);
      }
    } else {
      v.aiWaitTimer = Math.min(v.aiWaitTimer, 0.35);
    }

    const brakeRate = desiredSpeed < v.speed ? 9.5 : 3.5;
    v.speed += (desiredSpeed - v.speed) * Math.min(1, dt * brakeRate);
    if (desiredSpeed === 0 && Math.abs(v.speed) < 0.15) {
      v.speed = 0;
    }

    if (v.speed !== 0) {
      const rawX = vx + fwdX * v.speed * dt;
      const rawZ = vz + fwdZ * v.speed * dt;
      pushVehicleOutOfWorldInPlace(rawX, rawZ, v.heading, v.lengthM, v.widthM);
      v.lat = zToLat(_pushVehRes.z);
      v.lng = xToLng(_pushVehRes.x);
      _vehXBuf[i] = _pushVehRes.x;
      _vehZBuf[i] = _pushVehRes.z;
    }

    // Keep normal AI traffic synced to real hill/road surface elevation so cars never float across hills
    v.bodyY = surfaceHeightAtXZ(_vehXBuf[i], _vehZBuf[i]);
    v.verticalY = 0;
    v.verticalVel = 0;
    v.groundedWheelCount = v.kind === 'moto' ? 2 : 4;
    if (v.hoodDamaged || v.trunkDamaged) {
      stepVehicleHoodTrunkPhysics(v, dt, timeSec);
    }
  }
}

function isPedProbeBlocked(
  qx: number,
  qz: number,
  selfIdx: number,
  peds: Pedestrian[],
  vehicles: Vehicle[],
  playerOnFoot: boolean,
  playerX: number,
  playerZ: number
): boolean {
  const nearby = queryStaticCollidersNear(qx, qz, 1.35);
  for (let i = 0; i < nearby.length; i++) {
    if (resolveCircleAgainstColliderInPlace(qx, qz, 0.5, nearby[i])) {
      return true;
    }
  }
  if (playerOnFoot) {
    const pdx = qx - playerX;
    const pdz = qz - playerZ;
    if (pdx * pdx + pdz * pdz < 0.85 * 0.85) return true;
  }

  const pCellX = Math.floor(qx / PED_CELL_SIZE);
  const pCellZ = Math.floor(qz / PED_CELL_SIZE);
  for (let cx = pCellX - 1; cx <= pCellX + 1; cx++) {
    for (let cz = pCellZ - 1; cz <= pCellZ + 1; cz++) {
      let j = _pedGridHead[hashGridCell(cx, cz)];
      while (j !== -1) {
        if (j !== selfIdx && _pedCellX[j] === cx && _pedCellZ[j] === cz && peds[j].state !== 'ko') {
          const dx = qx - _pedXBuf[j];
          const dz = qz - _pedZBuf[j];
          if (dx <= 1.1 && dx >= -1.1 && dz <= 1.1 && dz >= -1.1 && dx * dx + dz * dz < 0.82 * 0.82) {
            return true;
          }
        }
        j = _pedGridNext[j];
      }
    }
  }

  const vCellX = Math.floor(qx / VEH_CELL_SIZE);
  const vCellZ = Math.floor(qz / VEH_CELL_SIZE);
  for (let cx = vCellX - 1; cx <= vCellX + 1; cx++) {
    for (let cz = vCellZ - 1; cz <= vCellZ + 1; cz++) {
      let i = _vehGridHead[hashGridCell(cx, cz)];
      while (i !== -1) {
        if (_vehCellX[i] === cx && _vehCellZ[i] === cz) {
          const v = vehicles[i];
          if (Math.abs(v.speed) <= 6.0) {
            const dx = qx - _vehXBuf[i];
            const dz = qz - _vehZBuf[i];
            if (dx <= 5.5 && dx >= -5.5 && dz <= 5.5 && dz >= -5.5) {
              const fx = Math.cos(v.heading);
              const fz = Math.sin(v.heading);
              const localF = dx * fx + dz * fz;
              const localR = dx * -fz + dz * fx;
              if (Math.abs(localF) < v.lengthM * 0.5 + 0.5 && Math.abs(localR) < v.widthM * 0.5 + 0.5) {
                return true;
              }
            }
          }
        }
        i = _vehGridNext[i];
      }
    }
  }
  return false;
}

const AVOID_OFFSETS_POS = [0, 0.45, -0.45, 0.9, -0.9, 1.35, -1.35, 1.85, -1.85, 2.45, -2.45, Math.PI];
const AVOID_OFFSETS_NEG = [0, -0.45, 0.45, -0.9, 0.9, -1.35, 1.35, -1.85, 1.85, -2.45, 2.45, Math.PI];
const AVOID_OFFSETS_DISTANT_POS = [0, 0.78, -0.78];
const AVOID_OFFSETS_DISTANT_NEG = [0, -0.78, 0.78];

function steerPedAroundObstacles(
  px: number,
  pz: number,
  desiredAngle: number,
  selfIdx: number,
  peds: Pedestrian[],
  vehicles: Vehicle[],
  playerOnFoot: boolean,
  playerX: number,
  playerZ: number,
  farLod = false,
  prefSign: 1 | -1 = 1
): number {
  const offsets = farLod
    ? prefSign >= 0
      ? AVOID_OFFSETS_DISTANT_POS
      : AVOID_OFFSETS_DISTANT_NEG
    : prefSign >= 0
    ? AVOID_OFFSETS_POS
    : AVOID_OFFSETS_NEG;
  for (let a = 0; a < offsets.length; a++) {
    const off = offsets[a];
    const ang = desiredAngle + off;
    const cx = Math.cos(ang);
    const cz = Math.sin(ang);
    const blockedNear = isPedProbeBlocked(
      px + cx * 1.15,
      pz + cz * 1.15,
      selfIdx,
      peds,
      vehicles,
      playerOnFoot,
      playerX,
      playerZ
    );
    if (blockedNear) continue;
    if (farLod) {
      if (Math.abs(off) > 0.1) peds[selfIdx].steerPrefSign = off >= 0 ? 1 : -1;
      return normalizeAngle(ang);
    }
    const blockedFar = isPedProbeBlocked(
      px + cx * 2.15,
      pz + cz * 2.15,
      selfIdx,
      peds,
      vehicles,
      playerOnFoot,
      playerX,
      playerZ
    );
    if (!blockedFar) {
      if (Math.abs(off) > 0.1) peds[selfIdx].steerPrefSign = off >= 0 ? 1 : -1;
      return normalizeAngle(ang);
    }
  }
  return normalizeAngle(desiredAngle + prefSign * Math.PI * 0.75);
}

export interface PoliceShotEvent {
  ped: Pedestrian;
  startX: number;
  startY: number;
  startZ: number;
  endX: number;
  endY: number;
  endZ: number;
  hitPlayer: boolean;
  hitVehicleId?: string;
  hitLocalX?: number;
  hitLocalY?: number;
  hitLocalZ?: number;
  hitLocalNx?: number;
  hitLocalNy?: number;
  hitLocalNz?: number;
  damage: number;
  distToPlayer: number;
  brokenGlassHits?: Array<{
    vehicleId: string;
    window: VehicleWindowZone;
    x: number;
    y: number;
    z: number;
    nx: number;
    ny: number;
    nz: number;
  }>;
}

const POLICE_COMBAT_QUOTES = [
  '¡ALTO AHÍ! ¡SUELTA EL ARMA!',
  '¡POLICÍA DE CALDAS! ¡NO SE MUEVA!',
  '¡ABRAN FUEGO! ¡NEUTRALICEN AL SOSPECHOSO!',
  '¡QUIETO O DISPARO!',
];

const POLICE_ARREST_QUOTES = [
  '¡MANOS ARRIBA! ¡QUEDA ARRESTADO!',
  '¡NO SE MUEVA! ¡POLICÍA DE CALDAS!',
  '¡QUÉDESE QUIETO, ESTÁ RODEADO!',
];

/**
 * When the wanted player is on foot, police patrol cars that brake to a stop
 * within tactical perimeter (<= 22m) disembark armed police officers with pistols.
 */
export function stepPoliceDisembark(
  vehicles: Vehicle[],
  peds: Pedestrian[],
  player: PlayerState,
  nextPedId: () => number,
  rng: () => number = Math.random
): Pedestrian[] {
  const spawned: Pedestrian[] = [];
  if (
    player.wantedLevel <= 0 ||
    player.wantedState !== 'active' ||
    (player.wantedDispatchLeft ?? 0) > 0
  ) {
    return spawned;
  }

  const px = lngToX(player.lng);
  const pz = latToZ(player.lat);
  let playerVehSpeed = Math.abs(player.speed);
  if (player.vehicleId !== null) {
    for (let i = 0; i < vehicles.length; i++) {
      if (vehicles[i].id === player.vehicleId) {
        playerVehSpeed = Math.hypot(vehicles[i].speed, vehicles[i].lateralSpeed);
        break;
      }
    }
    if (playerVehSpeed >= 1.35) {
      return spawned;
    }
  }

  let activeCombatOfficers = 0;
  for (let i = 0; i < peds.length; i++) {
    if (peds[i].role === 'police' && peds[i].state === 'combat') {
      activeCombatOfficers++;
    }
  }
  const maxCombatOfficers = Math.min(8, 2 + player.wantedLevel);
  if (activeCombatOfficers >= maxCombatOfficers) return spawned;

  const playerStoppedForDisembark =
    player.vehicleId === null ? Math.abs(player.speed) < 1.1 : playerVehSpeed < 1.35;

  for (let i = 0; i < vehicles.length; i++) {
    if (activeCombatOfficers >= maxCombatOfficers) break;
    const v = vehicles[i];
    if (v.kind !== 'police' || v.occupiedBy !== 'npc' || v.hp <= 0 || v.aiPoliceDisembarked) {
      continue;
    }
    const vx = lngToX(v.lng);
    const vz = latToZ(v.lat);
    const dist = Math.hypot(px - vx, pz - vz);
    const maxCopRollSpeed = playerStoppedForDisembark ? 4.8 : 3.6;
    if (dist > 22 || Math.abs(v.speed) > maxCopRollSpeed) continue;

    v.aiPoliceDisembarked = true;
    v.occupiedBy = 'none';
    v.speed = 0;
    v.braking = false;
    v.handbraking = true;
    v.doorOpenAngle = 1.02;

    const crewCount = player.wantedLevel >= 3 && activeCombatOfficers + 1 < maxCombatOfficers ? 2 : 1;
    const rightX = -Math.sin(v.heading);
    const rightZ = Math.cos(v.heading);
    const fwdX = Math.cos(v.heading);
    const fwdZ = Math.sin(v.heading);

    for (let c = 0; c < crewCount; c++) {
      const sideSign = c === 0 ? -1 : 1;
      const rawX = vx + rightX * sideSign * (v.widthM * 0.5 + 0.95) - fwdX * 0.2;
      const rawZ = vz + rightZ * sideSign * (v.widthM * 0.5 + 0.95) - fwdZ * 0.2;
      const safe = pushPointOutOfWorld(rawX, rawZ, 0.5);
      const ll = clampToBounds(metersXZToLatLng(safe.x, safe.z));
      const nearestN = findNearestRoadNodeXZ(safe.x, safe.z, 1);

      const arrestMode = player.wantedLevel === 1 && !player.policeLethalAuthorized;
      const quoteList = arrestMode ? POLICE_ARREST_QUOTES : POLICE_COMBAT_QUOTES;
      const officer: Pedestrian = {
        id: `ped-cop-unit-${nextPedId()}`,
        lat: ll.lat,
        lng: ll.lng,
        heading: Math.atan2(pz - safe.z, px - safe.x),
        speed: 1.85,
        walkSpeed: 1.85,
        shirtColor: '#15803d',
        hairColor: '#111827',
        role: 'police',
        state: 'combat',
        koTimer: 0,
        walkPhase: rng() * Math.PI * 2,
        hitFlash: 0,
        targetNodeId: nearestN.neighbors[0] ?? nearestN.id,
        prevNodeId: nearestN.id,
        sidewalkSide: 1,
        hp: 130,
        maxHp: 130,
        equippedWeapon: 'pistol',
        fireCooldown: 0.42 + rng() * 0.32 + c * 0.2,
        recoilTimer: 0,
        muzzleFlashTimer: 0,
        sourceVehicleId: v.id,
        combatAggroTimer: 32,
        combatReactionTimer: 0,
        combatApproachSeen: false,
        combatMoveSpeed: 0,
        dialogueText: quoteList[Math.floor(rng() * quoteList.length) % quoteList.length],
        calmQuote: 'Sector bajo control.',
        dialogueTimer: 6.5,
      };
      peds.push(officer);
      spawned.push(officer);
      activeCombatOfficers++;
    }
  }

  return spawned;
}

export function stepPedestrians(
  peds: Pedestrian[],
  player: PlayerState,
  vehicles: Vehicle[],
  dt: number,
  timeSec = 0,
  callbacks?: {
    onPoliceShot?: (shot: PoliceShotEvent) => void;
  },
  rng: () => number = Math.random
): void {
  const vCount = vehicles.length;
  const pCount = peds.length;
  ensureVehBuffers(vCount);
  ensurePedBuffers(pCount);

  let fastCount = 0;
  for (let i = 0; i < vCount; i++) {
    const v = vehicles[i];
    _vehXBuf[i] = lngToX(v.lng);
    _vehZBuf[i] = latToZ(v.lat);
    if (Math.abs(v.speed) >= 7.5) {
      fastCount++;
    }
  }
  for (let p = 0; p < pCount; p++) {
    _pedXBuf[p] = lngToX(peds[p].lng);
    _pedZBuf[p] = latToZ(peds[p].lat);
  }
  rebuildVehGrid(vCount);
  rebuildPedGrid(pCount);

  const playerOnFoot = player.vehicleId === null;
  let playerVeh: Vehicle | null = null;
  if (player.vehicleId !== null) {
    for (let i = 0; i < vCount; i++) {
      if (vehicles[i].id === player.vehicleId) {
        playerVeh = vehicles[i];
        break;
      }
    }
  }
  const playerX = lngToX(player.lng);
  const playerZ = latToZ(player.lat);
  const playerGy = groundHeightAtXZ(playerX, playerZ);
  const playerFwdX = Math.cos(player.heading);
  const playerFwdZ = Math.sin(player.heading);
  const activeWanted =
    player.wantedLevel >= 1 &&
    player.wantedState === 'active' &&
    (player.wantedDispatchLeft ?? 0) <= 0;

  const bSouth = CALDAS_URBAN_BOUNDS.south;
  const bNorth = CALDAS_URBAN_BOUNDS.north;
  const bWest = CALDAS_URBAN_BOUNDS.west;
  const bEast = CALDAS_URBAN_BOUNDS.east;

  for (let p = 0; p < pCount; p++) {
    const ped = peds[p];
    if (ped.hitFlash > 0) ped.hitFlash = Math.max(0, ped.hitFlash - dt * 3.5);
    if ((ped.crossingCooldown ?? 0) > 0) {
      ped.crossingCooldown = Math.max(0, (ped.crossingCooldown ?? 0) - dt);
    }
    if ((ped.recoilTimer ?? 0) > 0) {
      ped.recoilTimer = Math.max(0, (ped.recoilTimer ?? 0) - dt);
    }
    if ((ped.muzzleFlashTimer ?? 0) > 0) {
      ped.muzzleFlashTimer = Math.max(0, (ped.muzzleFlashTimer ?? 0) - dt);
    }
    if ((ped.fireCooldown ?? 0) > 0) {
      ped.fireCooldown = Math.max(0, (ped.fireCooldown ?? 0) - dt);
    }
    if ((ped.combatAggroTimer ?? 0) > 0) {
      ped.combatAggroTimer = Math.max(0, (ped.combatAggroTimer ?? 0) - dt);
    }
    if ((ped.combatReactionTimer ?? 0) > 0) {
      ped.combatReactionTimer = Math.max(0, (ped.combatReactionTimer ?? 0) - dt);
    }

    if ((ped.dialogueCooldown ?? 0) > 0) {
      ped.dialogueCooldown = Math.max(0, (ped.dialogueCooldown ?? 0) - dt);
    }
    if ((ped.aimPanicCooldown ?? 0) > 0) {
      ped.aimPanicCooldown = Math.max(0, (ped.aimPanicCooldown ?? 0) - dt);
    }
    if (ped.dialogueText) {
      if (!playerOnFoot && getPedDialogueKind(ped) === 'calm') {
        ped.dialogueText = null;
        ped.dialogueTimer = 0;
      } else if (ped.dialogueTimer > 0) {
        ped.dialogueTimer = Math.max(0, ped.dialogueTimer - dt);
        if (ped.dialogueTimer <= 0) {
          ped.dialogueText = null;
        }
      } else {
        ped.dialogueText = null;
      }
    }

    if ((ped.panicTimer ?? 0) > 0) {
      ped.panicTimer = Math.max(0, (ped.panicTimer ?? 0) - dt);
    }

    if (ped.state === 'ko') {
      ped.koTimer -= dt;
      const canGetup = (ped.hp ?? 100) > 0 && ped.koTimer <= 0;
      const stillDown = stepPedestrianBallistics(
        ped,
        dt,
        CALDAS_URBAN_BOUNDS,
        pushPointOutOfWorldForKnock,
        canGetup,
        vehicles
      );
      if (canGetup && !stillDown && (ped.verticalY ?? 0) <= 0.02) {
        if (ped.role === 'police' && player.wantedLevel > 0) {
          ped.state = 'combat';
          ped.speed = resolvePedWalkSpeed(ped);
          ped.equippedWeapon = 'pistol';
          ped.combatAggroTimer = 26;
          ped.combatReactionTimer = !ped.sourceVehicleId ? 1.1 : 0.4;
          ped.fireCooldown = 0.6;
        } else {
          ped.state = 'walk';
          ped.speed = resolvePedWalkSpeed(ped);
          ped.equippedWeapon = 'unarmed';
        }
      }
      continue;
    }

    // Active-balance Euphoria stumble recovery for bumped NPCs (collapses seamlessly into 12-node 3D ragdoll!)
    if (ped.euphoria && ped.euphoria.phase !== 'none') {
      const stillStumbling = stepEuphoriaBody(
        ped,
        dt,
        CALDAS_URBAN_BOUNDS,
        pushPointOutOfWorldForKnock,
        (ped.hp ?? 100) > 0
      );
      _pedXBuf[p] = lngToX(ped.lng);
      _pedZBuf[p] = latToZ(ped.lat);
      if (ped.euphoria.phase === 'tumble' || ped.euphoria.phase === 'airborne') {
        const e = ped.euphoria;
        ped.state = 'ko';
        ped.koTimer = Math.max(ped.koTimer, 3.6);
        triggerRagdoll(ped, {
          vx: e.vx,
          vy: Math.max(1.1, e.vertVel),
          vz: e.vz,
          spinRate: e.impactSide * 3.8,
          impactZone: 'general',
          startVertY: e.vertY,
          holdDurationSec: 1.8,
          alive: (ped.hp ?? 100) > 0,
        });
      }
      if (stillStumbling) {
        continue;
      }
    }

    const px = _pedXBuf[p];
    const pz = _pedZBuf[p];
    const distToPlayer = Math.hypot(playerX - px, playerZ - pz);

    // Street police officers automatically react & engage if player is actively wanted nearby
    if (
      ped.role === 'police' &&
      ped.state !== 'combat' &&
      activeWanted &&
      distToPlayer < 26 &&
      !isLineBlockedByBuildingXZ(px, pz, playerX, playerZ)
    ) {
      ped.state = 'combat';
      ped.panicTimer = 0;
      ped.combatAggroTimer = 28;
      ped.combatApproachSeen = false;
      ped.combatReactionTimer = 1.2 + rng() * 0.4;
      ped.equippedWeapon = 'unarmed';
      ped.fireCooldown = Math.min(ped.fireCooldown ?? 0.55, 0.55);
      ped.dialogueText =
        player.wantedLevel === 1 && !player.policeLethalAuthorized
          ? '¡OIGA, ALTO AHÍ! ¡POLICÍA!'
          : '¡ALTO! ¡SUELTE TODO!';
      ped.dialogueTimer = 4.5;
    }

    if (ped.state === 'combat' && ped.role === 'police') {
      if (player.wantedLevel <= 0 && (ped.combatAggroTimer ?? 0) <= 0) {
        ped.state = 'walk';
        ped.speed = resolvePedWalkSpeed(ped);
        ped.equippedWeapon = 'unarmed';
        ped.combatReactionTimer = 0;
        ped.combatApproachSeen = false;
        ped.combatMoveSpeed = 0;
      } else {
        ped.panicTimer = 0;
        ped.isCrossing = false;
        ped.waitAtSignal = false;

        const reactionLeft = ped.combatReactionTimer ?? 0;
        if (reactionLeft <= 0.65) {
          ped.equippedWeapon = 'pistol';
        } else if (ped.equippedWeapon !== 'pistol') {
          ped.equippedWeapon = 'unarmed';
        }

        const toPlayerAngle = Math.atan2(playerZ - pz, playerX - px);
        const turnDiff = normalizeAngle(toPlayerAngle - ped.heading);
        ped.heading = normalizeAngle(ped.heading + turnDiff * Math.min(1, dt * 11));

        const blocked = isLineBlockedByBuildingXZ(px, pz, playerX, playerZ);

        // At 1 wanted star (without lethal authorization), officers aim and slowly approach to arrest;
        // if the player attacks them or runs far away, lethal gunfire begins.
        if (player.wantedLevel >= 2) {
          player.policeLethalAuthorized = true;
        } else if (player.wantedLevel === 1 && !player.policeLethalAuthorized) {
          if (!blocked && distToPlayer <= 21) {
            ped.combatApproachSeen = true;
          }
          const invD = distToPlayer > 0.01 ? 1 / distToPlayer : 1;
          const awayDot =
            ((playerX - px) * invD) * playerFwdX + ((playerZ - pz) * invD) * playerFwdZ;
          const playerFleeingFar =
            (ped.combatApproachSeen && distToPlayer > 22.5) ||
            (!playerOnFoot && Math.abs(player.speed) > 6.5 && distToPlayer > 14) ||
            (playerOnFoot && player.speed >= 5.3 && distToPlayer > 16.5 && awayDot > 0.25);

          if (playerFleeingFar) {
            player.policeLethalAuthorized = true;
            ped.dialogueText = '¡SE DA A LA FUGA! ¡ABRAN FUEGO!';
            ped.dialogueTimer = 6.5;
            ped.fireCooldown = Math.min(ped.fireCooldown ?? 0.35, 0.35);
          }
        }

        const lethalAuthorized = player.wantedLevel >= 2 || Boolean(player.policeLethalAuthorized);
        const arrestApproach = !lethalAuthorized && player.wantedLevel === 1;
        const playerVehStopped =
          !playerOnFoot &&
          playerVeh !== null &&
          Math.hypot(playerVeh.speed, playerVeh.lateralSpeed) < 1.35;
        const playerStationary =
          (playerOnFoot && Math.abs(player.speed) < 0.85 && !player.swimming) || playerVehStopped;

        let goalX = playerX;
        let goalZ = playerZ;
        if (playerVeh) {
          const anchors = getExitVehicleAnchors(playerVeh);
          goalX = anchors.standX;
          goalZ = anchors.standZ;
        }
        const toGoalAngle = Math.atan2(goalZ - pz, goalX - px);
        const distToGoal = Math.hypot(goalX - px, goalZ - pz);

        let moveSpeed = 0;
        let moveAngle = toGoalAngle;
        if (reactionLeft > 0.85) {
          // Brief startle / turn-and-draw beat for pedestrian officers
          moveSpeed = 0;
        } else if (arrestApproach) {
          if (distToGoal > 1.55 || blocked) {
            moveSpeed = blocked ? 2.65 : 2.25;
            moveAngle = steerPedAroundObstacles(
              px,
              pz,
              toGoalAngle,
              p,
              peds,
              vehicles,
              playerOnFoot,
              playerX,
              playerZ,
              false
            );
          }
          if (!ped.dialogueText || ped.dialogueTimer <= 0.2) {
            ped.dialogueText =
              POLICE_ARREST_QUOTES[(p + Math.floor(timeSec)) % POLICE_ARREST_QUOTES.length];
            ped.dialogueTimer = 4.5;
          }
        } else if (
          (playerVehStopped || (playerStationary && (ped.fireCooldown ?? 0) > 0.1)) &&
          (distToGoal > 1.65 || blocked)
        ) {
          // Even at higher heat, if player stops moving completely, nearby officers close in to arrest/pull out
          moveSpeed = 3.85;
          moveAngle = steerPedAroundObstacles(
            px,
            pz,
            toGoalAngle,
            p,
            peds,
            vehicles,
            playerOnFoot,
            playerX,
            playerZ,
            false
          );
        } else if (distToPlayer > 17.5 || blocked) {
          moveSpeed = 4.2;
          moveAngle = steerPedAroundObstacles(
            px,
            pz,
            toPlayerAngle,
            p,
            peds,
            vehicles,
            playerOnFoot,
            playerX,
            playerZ,
            false
          );
        } else if (distToPlayer < 5.5 && !playerVehStopped) {
          moveSpeed = 2.1;
          moveAngle = normalizeAngle(toPlayerAngle + Math.PI);
        }

        ped.combatMoveSpeed = moveSpeed;

        if (moveSpeed > 0.05) {
          const nx = px + Math.cos(moveAngle) * moveSpeed * dt;
          const nz = pz + Math.sin(moveAngle) * moveSpeed * dt;
          pushPointOutOfWorldInPlace(nx, nz, 0.48);
          const nLat = zToLat(_pushPtRes.z);
          const nLng = xToLng(_pushPtRes.x);
          ped.lat = nLat < bSouth ? bSouth : nLat > bNorth ? bNorth : nLat;
          ped.lng = nLng < bWest ? bWest : nLng > bEast ? bEast : nLng;
          _pedXBuf[p] = _pushPtRes.x;
          _pedZBuf[p] = _pushPtRes.z;
          ped.walkPhase = (ped.walkPhase + dt * (moveSpeed * 3.1)) % (Math.PI * 2);
        }

        if (
          lethalAuthorized &&
          reactionLeft <= 0 &&
          ped.equippedWeapon === 'pistol' &&
          (ped.fireCooldown ?? 0) <= 0 &&
          !blocked &&
          !(playerVehStopped && distToGoal < 3.6) &&
          distToPlayer <= 44 &&
          distToPlayer >= 1.2 &&
          player.hp > 0 &&
          Math.abs(turnDiff) < 0.55
        ) {
          ped.fireCooldown = 1.05 + rng() * 0.65;
          ped.recoilTimer = 0.18;
          ped.muzzleFlashTimer = 0.065;

          const pgy = groundHeightAtXZ(_pedXBuf[p], _pedZBuf[p]);
          const fwdX = Math.cos(ped.heading);
          const fwdZ = Math.sin(ped.heading);
          const rightX = -fwdZ;
          const rightZ = fwdX;
          const startX = _pedXBuf[p] + fwdX * 0.52 + rightX * 0.25;
          const startY = pgy + 1.48;
          const startZ = _pedZBuf[p] + fwdZ * 0.52 + rightZ * 0.25;

          let endX = playerX;
          let endY = playerGy + 1.25;
          let endZ = playerZ;
          let hitPlayer = false;
          let damage = 0;
          let hitVehicleId: string | undefined;
          let hitLocalX: number | undefined;
          let hitLocalY: number | undefined;
          let hitLocalZ: number | undefined;
          let hitLocalNx: number | undefined;
          let hitLocalNy: number | undefined;
          let hitLocalNz: number | undefined;

          if (playerVeh && playerVeh.kind !== 'moto') {
            // Player is inside an enclosed vehicle: police intentionally shoot car bodywork/miss (~94%)
            const spec = getVehicleCabinBallisticSpec(playerVeh.kind);
            const vehX = lngToX(playerVeh.lng);
            const vehZ = latToZ(playerVeh.lat);
            const vehGy = groundHeightAtXZ(vehX, vehZ) + 0.14;
            const cosV = Math.cos(playerVeh.heading);
            const sinV = Math.sin(playerVeh.heading);
            const closeWindowFactor = Math.max(0, Math.min(1, (20 - distToPlayer) / 16));
            const shootBodywork = rng() < 0.95 - closeWindowFactor * 0.14;

            let targetLocalX: number;
            let targetLocalY: number;
            let targetLocalZ: number;
            if (shootBodywork) {
              // Aim at doors, hood, fenders, or lower chassis below the glass beltline
              targetLocalX = (rng() - 0.5) * (playerVeh.lengthM * 0.72);
              targetLocalY = 0.42 + rng() * Math.max(0.25, spec.beltY - 0.48);
              const relSide = (-(_pedXBuf[p] - vehX) * sinV + (_pedZBuf[p] - vehZ) * cosV) >= 0 ? -1 : 1;
              targetLocalZ = relSide * (playerVeh.widthM * 0.35) + (rng() - 0.5) * 0.3;
            } else {
              // Window-height shot becomes somewhat more accurate up close while keeping scatter
              const speedSpread = Math.min(0.65, Math.abs(playerVeh.speed) * 0.024);
              targetLocalX = spec.seatX + (rng() - 0.5) * (0.48 + speedSpread);
              targetLocalY = spec.riderMinY + 0.08 + rng() * 0.44;
              targetLocalZ = spec.seatZ + (rng() - 0.5) * (0.48 + speedSpread);
            }

            const tx = vehX + targetLocalX * cosV - targetLocalZ * sinV;
            const ty = vehGy + targetLocalY;
            const tz = vehZ + targetLocalX * sinV + targetLocalZ * cosV;
            const rDx0 = tx - startX;
            const rDy0 = ty - startY;
            const rDz0 = tz - startZ;
            const rLen = Math.hypot(rDx0, rDy0, rDz0) || 1;
            const rDx = rDx0 / rLen;
            const rDy = rDy0 / rLen;
            const rDz = rDz0 / rLen;

            const vHit = raycastVehicleBallistics(
              startX,
              startY,
              startZ,
              rDx,
              rDy,
              rDz,
              playerVeh,
              distToPlayer + 6,
              true
            );

            if (vHit && vHit.hitKind === 'body') {
              // Car bodywork shields the player completely!
              endX = vHit.x;
              endY = vHit.y;
              endZ = vHit.z;
              playerVeh.hp = Math.max(0, playerVeh.hp - 4);
              playerVeh.hitFlash = 0.6;
              if (vHit.localX > playerVeh.lengthM * 0.18) {
                playerVeh.frontDamage = Math.min(1, playerVeh.frontDamage + 0.035);
              } else if (vHit.localX < -playerVeh.lengthM * 0.18) {
                playerVeh.rearDamage = Math.min(1, playerVeh.rearDamage + 0.035);
              } else {
                playerVeh.sideDamage = Math.min(1, playerVeh.sideDamage + 0.035);
              }
              hitVehicleId = playerVeh.id;
              hitLocalX = vHit.localX;
              hitLocalY = vHit.localY;
              hitLocalZ = vHit.localZ;
              hitLocalNx = vHit.localNx;
              hitLocalNy = vHit.localNy;
              hitLocalNz = vHit.localNz;
            } else if (vHit && vHit.hitKind === 'occupant') {
              const speedPassChance = Math.max(
                0.16,
                Math.min(0.72, 0.38 + closeWindowFactor * 0.3 - Math.abs(playerVeh.speed) * 0.022)
              );
              if (rng() < speedPassChance) {
                hitPlayer = true;
                damage = 5;
                endX = vHit.x;
                endY = vHit.y;
                endZ = vHit.z;
                player.hp = Math.max(0, player.hp - damage);
                player.hitFlash = 1;
              } else {
                endX = startX + rDx * (distToPlayer + 4);
                endY = startY + rDy * (distToPlayer + 4);
                endZ = startZ + rDz * (distToPlayer + 4);
              }
            } else {
              endX = startX + rDx * (distToPlayer + 4);
              endY = startY + rDy * (distToPlayer + 4);
              endZ = startZ + rDz * (distToPlayer + 4);
            }
          } else {
            // Player is on foot OR exposed on a motorcycle:
            // Close-range cops hit reliably (~69-78% within 1-3m) while still missing ~22-31% of shots,
            // tapering smoothly with distance down to ~13% beyond 35m.
            const clampedDist = Math.max(1.2, Math.min(44, distToPlayer));
            const baseDistChance = 0.12 + 0.60 * Math.exp(-(clampedDist - 1.2) / 9.2);
            const speedPenalty = Math.min(0.16, Math.abs(player.speed) * 0.014);
            const hitChance = Math.max(0.11, Math.min(0.72, baseDistChance - speedPenalty));
            const intendedHit = rng() < hitChance;

            const missSide = intendedHit ? 0 : (rng() < 0.5 ? -1 : 1) * (1.1 + rng() * 1.35);
            const missUp = intendedHit ? 0 : (rng() - 0.35) * 0.85;
            let aimX = playerX;
            let aimY = playerGy + (playerOnFoot ? 1.25 : 1.18);
            let aimZ = playerZ;
            if (playerVeh && playerVeh.kind === 'moto') {
              const spec = getVehicleCabinBallisticSpec('moto');
              const cosM = Math.cos(playerVeh.heading);
              const sinM = Math.sin(playerVeh.heading);
              aimX = lngToX(playerVeh.lng) + spec.seatX * cosM;
              aimZ = latToZ(playerVeh.lat) + spec.seatX * sinM;
              aimY = groundHeightAtXZ(aimX, aimZ) + 0.14 + (intendedHit ? 1.22 : 0.65 + rng() * 0.85);
            }
            endX = aimX + (-Math.sin(toPlayerAngle)) * missSide;
            endY = aimY + missUp;
            endZ = aimZ + Math.cos(toPlayerAngle) * missSide;

            const sDx0 = endX - startX;
            const sDy0 = endY - startY;
            const sDz0 = endZ - startZ;
            const sLen = Math.hypot(sDx0, sDy0, sDz0) || 1;
            const sDx = sDx0 / sLen;
            const sDy = sDy0 / sLen;
            const sDz = sDz0 / sLen;

            // Check if any parked/traffic vehicle (or moto lower frame) blocks the shot
            let blockerDist = sLen + 0.3;
            let blockerHit: ReturnType<typeof raycastVehicleBallistics> = null;
            let blockerVeh: Vehicle | null = null;
            for (let vi = 0; vi < vCount; vi++) {
              const cv = vehicles[vi];
              const vx = _vehXBuf[vi];
              const vz = _vehZBuf[vi];
              if (Math.hypot(vx - startX, vz - startZ) > blockerDist + cv.lengthM) continue;
              const checkOcc = playerVeh !== null && cv.id === playerVeh.id;
              const res = raycastVehicleBallistics(
                startX,
                startY,
                startZ,
                sDx,
                sDy,
                sDz,
                cv,
                blockerDist,
                checkOcc
              );
              if (res && res.t < blockerDist) {
                blockerDist = res.t;
                blockerHit = res;
                blockerVeh = cv;
              }
            }

            const finalRayDist =
              blockerHit && (blockerHit.hitKind === 'body' || blockerHit.hitKind === 'occupant')
                ? blockerHit.t + 0.02
                : sLen + 0.3;
            let policeBrokenGlass: PoliceShotEvent['brokenGlassHits'];
            for (let vi = 0; vi < vCount; vi++) {
              const cv = vehicles[vi];
              if (cv.kind === 'moto') continue;
              const vx = _vehXBuf[vi];
              const vz = _vehZBuf[vi];
              if (Math.hypot(vx - startX, vz - startZ) > finalRayDist + cv.lengthM) continue;
              const wHits = raycastVehicleWindows(
                startX,
                startY,
                startZ,
                sDx,
                sDy,
                sDz,
                cv,
                finalRayDist
              );
              for (let wi = 0; wi < wHits.length; wi++) {
                const wh = wHits[wi];
                if (cv.brokenWindows?.[wh.window]) continue;
                if (!cv.brokenWindows) cv.brokenWindows = {};
                cv.brokenWindows[wh.window] = true;
                if (!policeBrokenGlass) policeBrokenGlass = [];
                policeBrokenGlass.push({
                  vehicleId: cv.id,
                  window: wh.window,
                  x: wh.x,
                  y: wh.y,
                  z: wh.z,
                  nx: wh.nx,
                  ny: wh.ny,
                  nz: wh.nz,
                });
              }
            }

            if (blockerHit && blockerVeh && blockerHit.hitKind === 'body') {
              endX = blockerHit.x;
              endY = blockerHit.y;
              endZ = blockerHit.z;
              blockerVeh.hp = Math.max(0, blockerVeh.hp - 4);
              blockerVeh.hitFlash = 0.6;
              hitVehicleId = blockerVeh.id;
              hitLocalX = blockerHit.localX;
              hitLocalY = blockerHit.localY;
              hitLocalZ = blockerHit.localZ;
              hitLocalNx = blockerHit.localNx;
              hitLocalNy = blockerHit.localNy;
              hitLocalNz = blockerHit.localNz;
              hitPlayer = false;
              damage = 0;
            } else if (blockerHit && blockerHit.hitKind === 'occupant') {
              hitPlayer = true;
              damage = playerOnFoot ? 6 : 5;
              endX = blockerHit.x;
              endY = blockerHit.y;
              endZ = blockerHit.z;
              player.hp = Math.max(0, player.hp - damage);
              player.hitFlash = 1;
            } else if (intendedHit) {
              hitPlayer = true;
              damage = playerOnFoot ? 6 : 5;
              player.hp = Math.max(0, player.hp - damage);
              player.hitFlash = 1;
            }

            callbacks?.onPoliceShot?.({
              ped,
              startX,
              startY,
              startZ,
              endX,
              endY,
              endZ,
              hitPlayer,
              hitVehicleId,
              hitLocalX,
              hitLocalY,
              hitLocalZ,
              hitLocalNx,
              hitLocalNy,
              hitLocalNz,
              damage,
              distToPlayer,
              brokenGlassHits: policeBrokenGlass,
            });
            continue;
          }

          callbacks?.onPoliceShot?.({
            ped,
            startX,
            startY,
            startZ,
            endX,
            endY,
            endZ,
            hitPlayer,
            hitVehicleId,
            hitLocalX,
            hitLocalY,
            hitLocalZ,
            hitLocalNx,
            hitLocalNy,
            hitLocalNz,
            damage,
            distToPlayer,
          });
        }
        continue;
      }
    }

    const farSimLod = (px - playerX) * (px - playerX) + (pz - playerZ) * (pz - playerZ) > 75 * 75;
    let threatVecX = 0;
    let threatVecZ = 0;

    // Anti-stall displacement tracker prevents infinite corner/obstacle loops
    if (ped.waitAtSignal || ped.state === 'combat') {
      ped.stallTimer = 0;
      ped.stallCheckX = px;
      ped.stallCheckZ = pz;
    } else if (ped.stallCheckX === undefined || ped.stallCheckZ === undefined) {
      ped.stallCheckX = px;
      ped.stallCheckZ = pz;
      ped.stallTimer = 0;
    } else {
      const movedD2 = (px - ped.stallCheckX) * (px - ped.stallCheckX) + (pz - ped.stallCheckZ) * (pz - ped.stallCheckZ);
      if (movedD2 >= 0.45 * 0.45) {
        ped.stallCheckX = px;
        ped.stallCheckZ = pz;
        ped.stallTimer = 0;
      } else {
        ped.stallTimer = (ped.stallTimer ?? 0) + dt;
      }
    }

    // Authentic threat corridor detection: NPCs only panic when a vehicle is actually
    // bearing down on their corridor (or encroaching on sidewalk/plaza), not simply driving past.
    if (ped.role !== 'police') {
      if ((ped.panicTimer ?? 0) > 0) {
        const ox = ped.panicOriginX ?? playerX;
        const oz = ped.panicOriginZ ?? playerZ;
        const dx = px - ox;
        const dz = pz - oz;
        const d = Math.hypot(dx, dz) || 1;
        threatVecX += dx / d;
        threatVecZ += dz / d;
      }

      if (fastCount > 0) {
        const pedOnRoad = !isInsideParquePlazaXZ(px, pz) && isOnAsphaltRoadXZ(px, pz, 0.08);
        const vcx = Math.floor(px / VEH_CELL_SIZE);
        const vcz = Math.floor(pz / VEH_CELL_SIZE);
        for (let cx = vcx - 1; cx <= vcx + 1; cx++) {
          for (let cz = vcz - 1; cz <= vcz + 1; cz++) {
            let i = _vehGridHead[hashGridCell(cx, cz)];
            while (i !== -1) {
              if (_vehCellX[i] === cx && _vehCellZ[i] === cz) {
                const v = vehicles[i];
                const spd = Math.abs(v.speed);
                if (spd >= 7.5) {
                  const vx = _vehXBuf[i];
                  const vz = _vehZBuf[i];
                  const dx = px - vx;
                  const dz = pz - vz;
                  const maxLookahead = Math.min(26, spd * 1.35 + 2.2);
                  if (dx <= maxLookahead && dx >= -maxLookahead && dz <= maxLookahead && dz >= -maxLookahead) {
                    const moveSign = v.speed >= 0 ? 1 : -1;
                    const vfx = Math.cos(v.heading) * moveSign;
                    const vfz = Math.sin(v.heading) * moveSign;
                    const vrx = -vfz;
                    const vrz = vfx;
                    const fwdProj = dx * vfx + dz * vfz;
                    if (fwdProj > 0.35 && fwdProj <= maxLookahead) {
                      const latSigned = dx * vrx + dz * vrz;
                      const latAbs = Math.abs(latSigned);
                      const vehOffRoad =
                        !isInsideParquePlazaXZ(vx, vz)
                          ? !isOnAsphaltRoadXZ(vx, vz, -0.1)
                          : true;
                      const corridorHalfW =
                        v.widthM * 0.5 + (vehOffRoad ? 2.2 : pedOnRoad ? 1.85 : 1.05);
                      const minReqSpeed = vehOffRoad || pedOnRoad ? 7.5 : 10.5;
                      if (spd >= minReqSpeed && latAbs <= corridorHalfW) {
                        const dodgeSide = latSigned >= 0 ? 1 : -1;
                        threatVecX += vrx * dodgeSide * 0.88 + vfx * 0.48;
                        threatVecZ += vrz * dodgeSide * 0.88 + vfz * 0.48;
                        if (v.occupiedBy === 'player' && (spd >= 10.5 || vehOffRoad)) {
                          ped.panicTimer = Math.max(ped.panicTimer ?? 0, 4.5);
                          ped.panicOriginX = vx;
                          ped.panicOriginZ = vz;
                          if ((ped.dialogueCooldown ?? 0) <= 0 || getPedDialogueKind(ped) === 'calm') {
                            setPedReactionDialogue(
                              ped,
                              pickReactionQuote(SPEED_THREAT_QUOTES, p, rng),
                              'danger',
                              4.5,
                              3.0
                            );
                          }
                        }
                      }
                    }
                  }
                }
              }
              i = _vehGridNext[i];
            }
          }
        }
      }
    }

    if (threatVecX !== 0 || threatVecZ !== 0) {
      ped.state = 'flee';
      ped.isCrossing = false;
      ped.waitAtSignal = false;
      ped.crossTimer = 0;
      ped.waitSignalTimer = 0;

      if ((ped.stallTimer ?? 0) > 1.35) {
        ped.steerPrefSign = (ped.steerPrefSign ?? 1) === 1 ? -1 : 1;
        ped.stallTimer = 0;
        ped.stallCheckX = px;
        ped.stallCheckZ = pz;
      }

      const prefSign = ped.steerPrefSign ?? (p % 2 === 0 ? 1 : -1);
      const fleeAngle = steerPedAroundObstacles(
        px,
        pz,
        Math.atan2(threatVecZ, threatVecX),
        p,
        peds,
        vehicles,
        playerOnFoot,
        playerX,
        playerZ,
        false,
        prefSign
      );
      const fleeTurnDiff = normalizeAngle(fleeAngle - ped.heading);
      ped.heading = normalizeAngle(ped.heading + fleeTurnDiff * Math.min(1, dt * 12));
      const fleeSpeed = (ped.panicTimer ?? 0) > 0 ? 5.3 : 4.6;
      const nx = px + Math.cos(ped.heading) * fleeSpeed * dt;
      const nz = pz + Math.sin(ped.heading) * fleeSpeed * dt;
      pushPointOutOfWorldInPlace(nx, nz, 0.48);
      const nLat = zToLat(_pushPtRes.z);
      const nLng = xToLng(_pushPtRes.x);
      ped.lat = nLat < bSouth ? bSouth : nLat > bNorth ? bNorth : nLat;
      ped.lng = nLng < bWest ? bWest : nLng > bEast ? bEast : nLng;
      _pedXBuf[p] = _pushPtRes.x;
      _pedZBuf[p] = _pushPtRes.z;
      ped.walkPhase = (ped.walkPhase + dt * 13) % (Math.PI * 2);
      continue;
    }

    ped.state = 'walk';
    ped.speed = resolvePedWalkSpeed(ped);
    if (ped.role === 'police') {
      ped.equippedWeapon = 'unarmed';
    }

    let nx = px;
    let nz = pz;
    let movedStep = false;

    if (ped.targetNodeId === 'plaza') {
      const rad = Math.hypot(px, pz) || 1;
      const tangX = -pz / rad;
      const tangZ = px / rad;
      const radialCorrection = (14.5 - rad) * 0.25;
      const dirX = tangX + (px / rad) * radialCorrection;
      const dirZ = tangZ + (pz / rad) * radialCorrection;
      if ((ped.stallTimer ?? 0) > 2.2) {
        ped.steerPrefSign = (ped.steerPrefSign ?? 1) === 1 ? -1 : 1;
        ped.stallTimer = 0;
        ped.stallCheckX = px;
        ped.stallCheckZ = pz;
      }
      const prefSign = ped.steerPrefSign ?? (p % 2 === 0 ? 1 : -1);
      const targetAngle = steerPedAroundObstacles(
        px,
        pz,
        Math.atan2(dirZ, dirX),
        p,
        peds,
        vehicles,
        playerOnFoot,
        playerX,
        playerZ,
        farSimLod,
        prefSign
      );
      const diff = normalizeAngle(targetAngle - ped.heading);
      ped.heading = normalizeAngle(ped.heading + diff * Math.min(1, dt * 5.5));
      nx = px + Math.cos(ped.heading) * ped.speed * dt;
      nz = pz + Math.sin(ped.heading) * ped.speed * dt;
      if (nx > 19.5) nx = 19.5;
      if (nx < -19.5) nx = -19.5;
      if (nz > 20.5) nz = 20.5;
      if (nz < -20.5) nz = -20.5;
      movedStep = true;
    } else {
      const targetNode = getRoadNodeById(ped.targetNodeId) ?? CALDAS_ROAD_NODES[0];
      const tx = lngToX(targetNode.lng);
      const tz = latToZ(targetNode.lat);
      const prevNode = ped.prevNodeId ? getRoadNodeById(ped.prevNodeId) : undefined;
      const seg = prevNode ? getRoadSegmentBetween(prevNode.id, targetNode.id) : undefined;

      let side: 1 | -1 = ped.sidewalkSide ?? 1;
      let offX = 0;
      let offZ = 0;
      let segDirX = 1;
      let segDirZ = 0;
      if (seg && seg.roadClass !== 5) {
        const svx = seg.bx - seg.ax;
        const svz = seg.bz - seg.az;
        const sLen = Math.hypot(svx, svz) || 1;
        segDirX = svx / sLen;
        segDirZ = svz / sLen;
        const nX = -segDirZ;
        const nZ = segDirX;
        const swOffset = seg.widthM * 0.5 + 1.38;
        offX = nX * swOffset * side;
        offZ = nZ * swOffset * side;
      } else {
        const vx = tx - px;
        const vz = tz - pz;
        const vLen = Math.hypot(vx, vz) || 1;
        segDirX = vx / vLen;
        segDirZ = vz / vLen;
        offX = (-segDirZ) * 4.9 * side;
        offZ = segDirX * 4.9 * side;
      }

      // Signalized intersection crosswalk logic: cross to opposite sidewalk when street light is RED for cars
      const nodeCenterDistSq = (tx - px) * (tx - px) + (tz - pz) * (tz - pz);
      if (
        !ped.isCrossing &&
        isSignalizedNode(targetNode.id) &&
        nodeCenterDistSq < 64 &&
        (ped.crossingCooldown ?? 0) <= 0
      ) {
        const sig = getSignalStateAt(targetNode.id, timeSec);
        const roadIsNS = Math.abs(segDirZ) >= Math.abs(segDirX);
        const streetVehiclesStopped = roadIsNS ? sig.ns === 'red' : sig.ew === 'red';
        const wantsCross = ped.waitAtSignal || (ped.id.charCodeAt(ped.id.length - 1) % 3 !== 0);
        if (wantsCross) {
          if (streetVehiclesStopped) {
            const curNormalX = -segDirZ;
            const curNormalZ = segDirX;
            const swOffMag = seg && seg.roadClass !== 5 ? seg.widthM * 0.5 + 1.38 : 4.9;
            const actualSide: 1 | -1 =
              (px - tx) * curNormalX + (pz - tz) * curNormalZ >= 0 ? 1 : -1;
            side = actualSide === 1 ? -1 : 1;
            ped.sidewalkSide = side;
            ped.isCrossing = true;
            ped.crossTimer = 0;
            ped.waitAtSignal = false;
            ped.waitSignalTimer = 0;
            ped.crossingCooldown = 14;
            offX = curNormalX * swOffMag * side;
            offZ = curNormalZ * swOffMag * side;
          } else if (nodeCenterDistSq < 46) {
            ped.waitAtSignal = true;
          }
        }
      }

      const goalX = tx + offX;
      const goalZ = tz + offZ;
      const dx = goalX - px;
      const dz = goalZ - pz;
      const distSq = dx * dx + dz * dz;

      if (ped.isCrossing) {
        ped.crossTimer = (ped.crossTimer ?? 0) + dt;
        const timedOut = ped.crossTimer > 8.5;
        if (distSq < 9.5 || timedOut) {
          ped.isCrossing = false;
          ped.crossTimer = 0;
          if (timedOut) {
            ped.crossingCooldown = 12;
          }
        }
      }

      if (ped.waitAtSignal) {
        ped.waitSignalTimer = (ped.waitSignalTimer ?? 0) + dt;
        if (ped.waitSignalTimer > 11.0) {
          ped.waitAtSignal = false;
          ped.waitSignalTimer = 0;
          ped.crossingCooldown = 10;
        } else if (isSignalizedNode(targetNode.id)) {
          const sig = getSignalStateAt(targetNode.id, timeSec);
          const roadIsNS = Math.abs(segDirZ) >= Math.abs(segDirX);
          if (roadIsNS ? sig.ns === 'red' : sig.ew === 'red') {
            side = side === 1 ? -1 : 1;
            ped.sidewalkSide = side;
            ped.isCrossing = true;
            ped.crossTimer = 0;
            ped.waitAtSignal = false;
            ped.waitSignalTimer = 0;
            ped.crossingCooldown = 14;
          }
        } else {
          ped.waitAtSignal = false;
          ped.waitSignalTimer = 0;
        }
      }

      if (!ped.waitAtSignal) {
        const stalledWalk = (ped.stallTimer ?? 0) > 2.2;
        let overshotGoal = false;
        if (!ped.isCrossing && prevNode && distSq < 96 && distSq > 4) {
          const pnx = lngToX(prevNode.lng);
          const pnz = latToZ(prevNode.lat);
          const ax = tx - pnx;
          const az = tz - pnz;
          const aLen = Math.hypot(ax, az) || 1;
          const alongPast = ((px - tx) * ax + (pz - tz) * az) / aLen;
          if (alongPast > 2.5) {
            overshotGoal = true;
          }
        }

        if ((distSq < 18 && !ped.isCrossing) || overshotGoal || stalledWalk) {
          if (stalledWalk) {
            ped.steerPrefSign = (ped.steerPrefSign ?? 1) === 1 ? -1 : 1;
            ped.stallTimer = 0;
            ped.stallCheckX = px;
            ped.stallCheckZ = pz;
          }
          const neighbors = targetNode.neighbors;
          let nextId = targetNode.id;
          if (neighbors.length > 0) {
            let nonBackCount = 0;
            for (let k = 0; k < neighbors.length; k++) {
              if (neighbors[k] !== ped.prevNodeId) nonBackCount++;
            }
            if (nonBackCount > 0) {
              let pick = Math.floor(rng() * nonBackCount);
              for (let k = 0; k < neighbors.length; k++) {
                if (neighbors[k] !== ped.prevNodeId) {
                  if (pick === 0) {
                    nextId = neighbors[k];
                    break;
                  }
                  pick--;
                }
              }
            } else {
              nextId = neighbors[Math.floor(rng() * neighbors.length)];
            }
          }
          ped.prevNodeId = targetNode.id;
          ped.targetNodeId = nextId;
          const newSeg = getRoadSegmentBetween(targetNode.id, nextId);
          if (newSeg && newSeg.roadClass !== 5) {
            const nvx = newSeg.bx - newSeg.ax;
            const nvz = newSeg.bz - newSeg.az;
            const nLen = Math.hypot(nvx, nvz) || 1;
            const nX = -nvz / nLen;
            const nZ = nvx / nLen;
            const signed = (px - tx) * nX + (pz - tz) * nZ;
            side = signed >= 0 ? 1 : -1;
            ped.sidewalkSide = side;
          }
        }

        const rawDesiredAngle = Math.atan2(dz, dx);
        const prefSign = ped.steerPrefSign ?? (p % 2 === 0 ? 1 : -1);
        const steeredAngle = steerPedAroundObstacles(
          px,
          pz,
          rawDesiredAngle,
          p,
          peds,
          vehicles,
          playerOnFoot,
          playerX,
          playerZ,
          farSimLod && !ped.isCrossing && !ped.waitAtSignal,
          prefSign
        );
        const diff = normalizeAngle(steeredAngle - ped.heading);
        ped.heading = normalizeAngle(ped.heading + diff * Math.min(1, dt * 6.5));

        nx = px + Math.cos(ped.heading) * ped.speed * dt;
        nz = pz + Math.sin(ped.heading) * ped.speed * dt;
        movedStep = true;

        // Steer drifted street pedestrians smoothly back to nearest curb within speed * dt (zero teleportation!)
        const nextNodeDistSq = (tx - nx) * (tx - nx) + (tz - nz) * (tz - nz);
        if (
          !ped.isCrossing &&
          nextNodeDistSq > 36 &&
          !isInsideParquePlazaXZ(nx, nz) &&
          isOnAsphaltRoadXZ(nx, nz, 0.15)
        ) {
          const sw = projectToSidewalkXZ(nx, nz, side);
          const rx = sw.x - nx;
          const rz = sw.z - nz;
          const rDist = Math.hypot(rx, rz);
          if (rDist > 0.05 && sw.onSidewalk) {
            const maxStep = Math.min(rDist, Math.max(ped.speed * 1.15, 2.2) * dt);
            nx += (rx / rDist) * maxStep;
            nz += (rz / rDist) * maxStep;
            ped.sidewalkSide = sw.side;
          }
        }
      }
    }

    pushPointOutOfWorldInPlace(nx, nz, 0.48);
    const nLat = zToLat(_pushPtRes.z);
    const nLng = xToLng(_pushPtRes.x);
    ped.lat = nLat < bSouth ? bSouth : nLat > bNorth ? bNorth : nLat;
    ped.lng = nLng < bWest ? bWest : nLng > bEast ? bEast : nLng;
    _pedXBuf[p] = _pushPtRes.x;
    _pedZBuf[p] = _pushPtRes.z;
    if (movedStep) {
      ped.walkPhase = (ped.walkPhase + dt * (ped.speed * 4.2)) % (Math.PI * 2);
    }
  }
}

export function resolveCollisions(
  vehicles: Vehicle[],
  player: PlayerState,
  peds: Pedestrian[],
  _dt: number,
  callbacks?: {
    onCrash?: (lat: number, lng: number, severity: number, involvesPlayer: boolean) => void;
    onPedHit?: (ped: Pedestrian, involvesPlayer: boolean) => void;
    onMotoEject?: (moto: Vehicle, isPlayer: boolean, impactDv: number) => void;
    onWindshieldEject?: (
      veh: Vehicle,
      impactSpeed: number,
      glassX: number,
      glassY: number,
      glassZ: number,
      fwdX: number,
      fwdZ: number
    ) => void;
    rng?: () => number;
  },
  skipVehicleId?: string | null,
  skipPlayerCollisions?: boolean
): void {
  const playerOnFoot = player.vehicleId === null;
  let playerX = playerOnFoot ? lngToX(player.lng) : 0;
  let playerZ = playerOnFoot ? latToZ(player.lat) : 0;

  const vCount = vehicles.length;
  const pCount = peds.length;
  ensureVehBuffers(vCount);
  ensurePedBuffers(pCount);

  for (let i = 0; i < vCount; i++) {
    _vehXBuf[i] = lngToX(vehicles[i].lng);
    _vehZBuf[i] = latToZ(vehicles[i].lat);
  }
  for (let p = 0; p < pCount; p++) {
    _pedXBuf[p] = lngToX(peds[p].lng);
    _pedZBuf[p] = latToZ(peds[p].lat);
  }
  rebuildVehGrid(vCount);
  rebuildPedGrid(pCount);

  const bSouth = CALDAS_URBAN_BOUNDS.south;
  const bNorth = CALDAS_URBAN_BOUNDS.north;
  const bWest = CALDAS_URBAN_BOUNDS.west;
  const bEast = CALDAS_URBAN_BOUNDS.east;

  for (let i = 0; i < vCount; i++) {
    const a = vehicles[i];
    if (skipPlayerCollisions && a.occupiedBy === 'player') {
      continue;
    }
    const ax = _vehXBuf[i];
    const az = _vehZBuf[i];

    // Solid vehicle vs on-foot player separation (honor brief doorway/bail-out grace window)
    const graceSkip = a.id === player.exitGraceVehicleId && (player.exitGraceTimer ?? 0) > 0;
    if (!skipPlayerCollisions && playerOnFoot && a.id !== skipVehicleId && !graceSkip) {
      const dx = playerX - ax;
      const dz = playerZ - az;
      if (Math.abs(dx) < 6 && Math.abs(dz) < 6) {
        const fx = Math.cos(a.heading);
        const fz = Math.sin(a.heading);
        const rx = -fz;
        const rz = fx;
        const localF = dx * fx + dz * fz;
        const localR = dx * rx + dz * rz;
        const halfL = a.lengthM * 0.5 + 0.45;
        const halfW = a.widthM * 0.5 + 0.45;

        if (Math.abs(localF) < halfL && Math.abs(localR) < halfW) {
          const pRagActive = (player.ragdoll?.phase ?? 'none') !== 'none';
          if (pRagActive && player.ragdoll) {
            const vSpd = Math.hypot(a.speed, a.lateralSpeed);
            if (vSpd > 0.8) {
              player.ragdoll.sleeping = false;
              player.ragdoll.sleepTimer = 0;
            }
          } else {
            const penF = halfL - Math.abs(localF);
            const penR = halfW - Math.abs(localR);
            let pushX = 0;
            let pushZ = 0;
            if (penR < penF) {
              const s = localR >= 0 ? 1 : -1;
              pushX = rx * s * penR;
              pushZ = rz * s * penR;
            } else {
              const s = localF >= 0 ? 1 : -1;
              pushX = fx * s * penF;
              pushZ = fz * s * penF;
            }
            pushPointOutOfWorldInPlace(playerX + pushX, playerZ + pushZ, 0.52);
            const nLat = zToLat(_pushPtRes.z);
            const nLng = xToLng(_pushPtRes.x);
            player.lat = nLat < bSouth ? bSouth : nLat > bNorth ? bNorth : nLat;
            player.lng = nLng < bWest ? bWest : nLng > bEast ? bEast : nLng;
            playerX = _pushPtRes.x;
            playerZ = _pushPtRes.z;
          }

          if (a.kind === 'police') {
            // Police cars never run over or injure the on-foot player; they stop immediately
            a.speed = 0;
          } else {
            const vehHitSpd = Math.hypot(a.speed, a.lateralSpeed);
            const pPhase = player.euphoria?.phase ?? 'none';
            if (vehHitSpd > 6.2 && !pRagActive) {
              const vVx = fx * a.speed + rx * a.lateralSpeed;
              const vVz = fz * a.speed + rz * a.lateralSpeed;
              const dLen = Math.hypot(dx, dz) || 1;
              const lSpd = Math.min(13.0, 3.6 + vehHitSpd * 0.52);
              const lVx = (vVx / Math.max(1, vehHitSpd)) * lSpd * 0.78 + (dx / dLen) * 2.4;
              const lVz = (vVz / Math.max(1, vehHitSpd)) * lSpd * 0.78 + (dz / dLen) * 2.4;
              const lVy = Math.min(5.2, 2.0 + vehHitSpd * 0.14);
              const spin = (dx * vVz - dz * vVx >= 0 ? 1 : -1) * Math.min(7.5, 3.2 + vehHitSpd * 0.18);
              player.hp = Math.max(0, player.hp - Math.min(6, Math.max(1, Math.round(vehHitSpd * 0.35))));
              triggerRagdoll(player, {
                vx: lVx,
                vy: lVy,
                vz: lVz,
                spinRate: spin,
                impactZone: 'bumper_legs',
                impactDirX: vVx,
                impactDirY: 0.25,
                impactDirZ: vVz,
                impactStrength: Math.min(10, vehHitSpd * 0.55),
                startVertY: 0.14,
                holdDurationSec: 1.0,
                alive: player.hp > 0,
              });
              player.knockTimer = 1.6;
              player.hitFlash = 1;
            } else if (vehHitSpd > 2.4 && pPhase === 'none' && !pRagActive) {
              const vVx = fx * a.speed + rx * a.lateralSpeed;
              const vVz = fz * a.speed + rz * a.lateralSpeed;
              const impScale = Math.min(1.0, (vehHitSpd - 1.5) / 5.0);
              triggerEuphoriaStumble(player, vVx * 0.65, vVz * 0.65, impScale);
              player.hitFlash = 0.6;
            }
          }
        }
      }
    }

    // Vehicle vs Vehicle (exact 2D OBB-vs-OBB SAT + velocity-aware approach axis + lever-arm torque)
    const vcx = _vehCellX[i];
    const vcz = _vehCellZ[i];
    const aHalfL = a.lengthM * 0.5;
    const aHalfW = a.widthM * 0.5;
    for (let cx = vcx - 1; cx <= vcx + 1; cx++) {
      for (let cz = vcz - 1; cz <= vcz + 1; cz++) {
        let j = _vehGridHead[hashGridCell(cx, cz)];
        while (j !== -1) {
          if (
            j > i &&
            _vehCellX[j] === cx &&
            _vehCellZ[j] === cz &&
            !(skipPlayerCollisions && vehicles[j].occupiedBy === 'player')
          ) {
            const b = vehicles[j];
            const curAx = _vehXBuf[i];
            const curAz = _vehZBuf[i];
            const curBx = _vehXBuf[j];
            const curBz = _vehZBuf[j];
            const bHalfL = b.lengthM * 0.5;
            const bHalfW = b.widthM * 0.5;
            const broadR = aHalfL + bHalfL + 0.6;
            const dx = curBx - curAx;
            const dz = curBz - curAz;

            if (dx <= broadR && dx >= -broadR && dz <= broadR && dz >= -broadR) {
              const aFwdX = Math.cos(a.heading);
              const aFwdZ = Math.sin(a.heading);
              const aRightX = -aFwdZ;
              const aRightZ = aFwdX;
              const bFwdX = Math.cos(b.heading);
              const bFwdZ = Math.sin(b.heading);
              const bRightX = -bFwdZ;
              const bRightZ = bFwdX;

              const vAx = aFwdX * a.speed + aRightX * a.lateralSpeed;
              const vAz = aFwdZ * a.speed + aRightZ * a.lateralSpeed;
              const vBx = bFwdX * b.speed + bRightX * b.lateralSpeed;
              const vBz = bFwdZ * b.speed + bRightZ * b.lateralSpeed;

              if (
                resolveObbVsObbInPlace(
                  curAx,
                  curAz,
                  a.heading,
                  aHalfL,
                  aHalfW,
                  curBx,
                  curBz,
                  b.heading,
                  bHalfL,
                  bHalfW,
                  _obbRes,
                  vAx - vBx,
                  vAz - vBz
                )
              ) {
                const nx = _obbRes.nx;
                const nz = _obbRes.nz;
                const overlap = _obbRes.overlap;
                const contactX = _obbRes.contactX;
                const contactZ = _obbRes.contactZ;
                const totalMass = a.mass + b.mass;
                const ratioA = b.mass / totalMass;
                const ratioB = a.mass / totalMass;

                const rawAx = curAx - nx * overlap * ratioA;
                const rawAz = curAz - nz * overlap * ratioA;
                const rawBx = curBx + nx * overlap * ratioB;
                const rawBz = curBz + nz * overlap * ratioB;

                pushVehicleOutOfWorldInPlace(rawAx, rawAz, a.heading, a.lengthM, a.widthM);
                a.lat = zToLat(_pushVehRes.z);
                a.lng = xToLng(_pushVehRes.x);
                _vehXBuf[i] = _pushVehRes.x;
                _vehZBuf[i] = _pushVehRes.z;

                pushVehicleOutOfWorldInPlace(rawBx, rawBz, b.heading, b.lengthM, b.widthM);
                b.lat = zToLat(_pushVehRes.z);
                b.lng = xToLng(_pushVehRes.x);
                _vehXBuf[j] = _pushVehRes.x;
                _vehZBuf[j] = _pushVehRes.z;

                const aWasNpc = a.occupiedBy === 'npc';
                const bWasNpc = b.occupiedBy === 'npc';
                const aWasPlayer = a.occupiedBy === 'player';
                const bWasPlayer = b.occupiedBy === 'player';

                applyRigidBodyVehicleCollisionInPlace(
                  a,
                  b,
                  curAx,
                  curAz,
                  curBx,
                  curBz,
                  nx,
                  nz,
                  contactX,
                  contactZ,
                  _rbColOut
                );

                // Motorcycle rider ejection & topple when struck with sufficient impulse (both Player & NPC)
                // Pass pre-collision velocities & striking vehicle mass/kind so heavy cars launch lightweight motos & riders together.
                const heavyHitsMotoA =
                  a.kind === 'moto' &&
                  b.kind !== 'moto' &&
                  b.mass > a.mass * 1.8 &&
                  a.occupiedBy !== 'player' &&
                  _rbColOut.closingSpeed >= 10.5;
                if (
                  a.kind === 'moto' &&
                  (_rbColOut.deltaVa >= MOTO_EJECT_DV_THRESHOLD || heavyHitsMotoA) &&
                  shouldEjectMotoRider(a, vAx, vAz, _rbColOut.deltaVa, heavyHitsMotoA)
                ) {
                  const ejectedA = triggerMotoCrashEjection(a, -nx, -nz, Math.max(_rbColOut.deltaVa, _rbColOut.closingSpeed), player, peds, {
                    onMotoEject: callbacks?.onMotoEject,
                    preVx: vAx,
                    preVz: vAz,
                    otherPreVx: vBx,
                    otherPreVz: vBz,
                    otherMass: b.mass,
                    otherKind: b.kind,
                    forceDynamicCrash: heavyHitsMotoA,
                  });
                  if (ejectedA && bWasPlayer && aWasNpc) {
                    triggerCrimeAlert(player, a.lat, a.lng, 1, 1);
                  }
                }
                const heavyHitsMotoB =
                  b.kind === 'moto' &&
                  a.kind !== 'moto' &&
                  a.mass > b.mass * 1.8 &&
                  b.occupiedBy !== 'player' &&
                  _rbColOut.closingSpeed >= 10.5;
                if (
                  b.kind === 'moto' &&
                  (_rbColOut.deltaVb >= MOTO_EJECT_DV_THRESHOLD || heavyHitsMotoB) &&
                  shouldEjectMotoRider(b, vBx, vBz, _rbColOut.deltaVb, heavyHitsMotoB)
                ) {
                  const ejectedB = triggerMotoCrashEjection(b, nx, nz, Math.max(_rbColOut.deltaVb, _rbColOut.closingSpeed), player, peds, {
                    onMotoEject: callbacks?.onMotoEject,
                    preVx: vBx,
                    preVz: vBz,
                    otherPreVx: vAx,
                    otherPreVz: vAz,
                    otherMass: a.mass,
                    otherKind: a.kind,
                    forceDynamicCrash: heavyHitsMotoB,
                  });
                  if (ejectedB && aWasPlayer && bWasNpc) {
                    triggerCrimeAlert(player, b.lat, b.lng, 1, 1);
                  }
                }

                const maxDv = Math.max(_rbColOut.deltaVa, _rbColOut.deltaVb);
                const relSpeed = Math.max(0, _rbColOut.closingSpeed) + maxDv * 0.35;
                if (relSpeed > 4.2 || maxDv > 2.6) {
                  const sevA = Math.min(1, (_rbColOut.deltaVa * 0.78 + _rbColOut.closingSpeed * 0.22) / 16);
                  const sevB = Math.min(1, (_rbColOut.deltaVb * 0.78 + _rbColOut.closingSpeed * 0.22) / 16);
                  const globalSev = Math.min(1, relSpeed / 24);

                  const zoneA = _rbColOut.hitZoneA ?? 'front';
                  const sideA = _rbColOut.hitSideA ?? 1;
                  const impactMpsA = Math.max(
                    _rbColOut.deltaVa * 1.65,
                    Math.min(_rbColOut.closingSpeed * 0.9, _rbColOut.deltaVa * 2.6 + 2.5)
                  );
                  if (a.kind === 'moto') {
                    a.hp = Math.max(0, a.hp - sevA * 8);
                  } else {
                    const hpFactorA = applyVehiclePanelImpact(a, zoneA, sideA, impactMpsA, sevA * 0.34);
                    if (hpFactorA > 0) {
                      a.hp = Math.max(0, a.hp - sevA * 8 * hpFactorA);
                    }
                  }

                  const zoneB = _rbColOut.hitZoneB ?? 'front';
                  const sideB = _rbColOut.hitSideB ?? 1;
                  const impactMpsB = Math.max(
                    _rbColOut.deltaVb * 1.65,
                    Math.min(_rbColOut.closingSpeed * 0.9, _rbColOut.deltaVb * 2.6 + 2.5)
                  );
                  if (b.kind === 'moto') {
                    b.hp = Math.max(0, b.hp - sevB * 8);
                  } else {
                    const hpFactorB = applyVehiclePanelImpact(b, zoneB, sideB, impactMpsB, sevB * 0.34);
                    if (hpFactorB > 0) {
                      b.hp = Math.max(0, b.hp - sevB * 8 * hpFactorB);
                    }
                  }

                  a.hitFlash = Math.min(1, 0.35 + sevA * 0.75);
                  b.hitFlash = Math.min(1, 0.35 + sevB * 0.75);

                  const involvesPlayer = aWasPlayer || bWasPlayer;
                  if (
                    (aWasPlayer && b.kind === 'police') ||
                    (bWasPlayer && a.kind === 'police')
                  ) {
                    player.policeLethalAuthorized = true;
                    triggerCrimeAlert(player, player.lat, player.lng, 1, 2);
                  }

                  const feedbackSev = aWasPlayer
                    ? Math.min(1, Math.max(0.1, sevA * 0.8 + globalSev * 0.2))
                    : bWasPlayer
                    ? Math.min(1, Math.max(0.1, sevB * 0.8 + globalSev * 0.2))
                    : globalSev;
                  const contactLat = zToLat(contactZ);
                  const contactLng = xToLng(contactX);
                  callbacks?.onCrash?.(contactLat, contactLng, feedbackSev, involvesPlayer);

                  let carEjected = false;
                  if (aWasPlayer && a.kind !== 'moto' && b.kind !== 'moto' && zoneA === 'front') {
                    carEjected = Boolean(
                      tryCarWindshieldEjection(
                        a,
                        vAx,
                        vAz,
                        -nx,
                        -nz,
                        _rbColOut.closingSpeed,
                        player,
                        callbacks?.rng,
                        callbacks?.onWindshieldEject,
                        pushPointOutOfWorldForKnock
                      )
                    );
                  } else if (bWasPlayer && b.kind !== 'moto' && a.kind !== 'moto' && zoneB === 'front') {
                    carEjected = Boolean(
                      tryCarWindshieldEjection(
                        b,
                        vBx,
                        vBz,
                        nx,
                        nz,
                        _rbColOut.closingSpeed,
                        player,
                        callbacks?.rng,
                        callbacks?.onWindshieldEject,
                        pushPointOutOfWorldForKnock
                      )
                    );
                  }
                  if (!carEjected && involvesPlayer && relSpeed > 11.0) {
                    const bumpDmg = Math.min(4, Math.max(1, Math.round((relSpeed - 10) * 0.14)));
                    player.hp = Math.max(0, player.hp - bumpDmg);
                  }
                }
              }
            }
          }
          j = _vehGridNext[j];
        }
      }
    }

    const curAx = _vehXBuf[i];
    const curAz = _vehZBuf[i];
    const pCellX = Math.floor(curAx / PED_CELL_SIZE);
    const pCellZ = Math.floor(curAz / PED_CELL_SIZE);

    // Slow/parked vehicle vs Pedestrian solid OBB collision via spatial grid
    if (Math.abs(a.speed) <= 4.5) {
      const fx = Math.cos(a.heading);
      const fz = Math.sin(a.heading);
      const rx = -fz;
      const rz = fx;
      const halfL = a.lengthM * 0.5 + 0.42;
      const halfW = a.widthM * 0.5 + 0.42;
      for (let cx = pCellX - 1; cx <= pCellX + 1; cx++) {
        for (let cz = pCellZ - 1; cz <= pCellZ + 1; cz++) {
          let p = _pedGridHead[hashGridCell(cx, cz)];
          while (p !== -1) {
            if (_pedCellX[p] === cx && _pedCellZ[p] === cz) {
              const ped = peds[p];
              if (ped.state !== 'ko') {
                const dx = _pedXBuf[p] - curAx;
                const dz = _pedZBuf[p] - curAz;
                if (dx <= 5.5 && dx >= -5.5 && dz <= 5.5 && dz >= -5.5) {
                  const localF = dx * fx + dz * fz;
                  const localR = dx * rx + dz * rz;
                  if (Math.abs(localF) < halfL && Math.abs(localR) < halfW) {
                    const penF = halfL - Math.abs(localF);
                    const penR = halfW - Math.abs(localR);
                    let pushX = 0;
                    let pushZ = 0;
                    if (penR < penF) {
                      const s = localR >= 0 ? 1 : -1;
                      pushX = rx * s * penR;
                      pushZ = rz * s * penR;
                    } else {
                      const s = localF >= 0 ? 1 : -1;
                      pushX = fx * s * penF;
                      pushZ = fz * s * penF;
                    }
                    pushPointOutOfWorldInPlace(_pedXBuf[p] + pushX, _pedZBuf[p] + pushZ, 0.48);
                    const nLat = zToLat(_pushPtRes.z);
                    const nLng = xToLng(_pushPtRes.x);
                    ped.lat = nLat < bSouth ? bSouth : nLat > bNorth ? bNorth : nLat;
                    ped.lng = nLng < bWest ? bWest : nLng > bEast ? bEast : nLng;
                    _pedXBuf[p] = _pushPtRes.x;
                    _pedZBuf[p] = _pushPtRes.z;

                    // Moderate bumper tap (1.5..4.5 m/s) triggers Euphoria active-balance stumble + moto handlebar recoil!
                    const slowHitSpd = Math.hypot(a.speed, a.lateralSpeed);
                    const freshSlowContact =
                      (ped.euphoria?.phase ?? 'none') === 'none' && (ped.hitFlash ?? 0) < 0.15;
                    if (a.kind === 'moto' && !a.fallen && slowHitSpd > 1.5 && freshSlowContact) {
                      resolveMotoPedestrianImpactInPlace(
                        a,
                        ped,
                        localF,
                        localR,
                        fx,
                        fz,
                        rx,
                        rz,
                        false,
                        player,
                        peds,
                        callbacks,
                        _motoPedOut
                      );
                      if (_motoPedOut.pushBikeX !== 0 || _motoPedOut.pushBikeZ !== 0) {
                        pushPointOutOfWorldInPlace(
                          _vehXBuf[i] + _motoPedOut.pushBikeX,
                          _vehZBuf[i] + _motoPedOut.pushBikeZ,
                          a.widthM * 0.45
                        );
                        _vehXBuf[i] = _pushPtRes.x;
                        _vehZBuf[i] = _pushPtRes.z;
                        a.lat = Math.min(bNorth, Math.max(bSouth, zToLat(_pushPtRes.z)));
                        a.lng = Math.min(bEast, Math.max(bWest, xToLng(_pushPtRes.x)));
                      }
                    }
                    if (slowHitSpd > 1.8 && (ped.euphoria?.phase ?? 'none') === 'none') {
                      const vVx = fx * a.speed + rx * a.lateralSpeed;
                      const vVz = fz * a.speed + rz * a.lateralSpeed;
                      const stumbleScale = a.kind === 'moto' ? 0.92 : 0.82;
                      triggerEuphoriaStumble(ped, vVx * stumbleScale, vVz * stumbleScale, Math.min(0.95, slowHitSpd / 4.5));
                      ped.hitFlash = 0.7;
                      if (a.occupiedBy === 'player' && (ped.hp ?? 100) > 0 && ped.role !== 'police') {
                        ped.state = 'flee';
                        ped.panicTimer = Math.max(ped.panicTimer ?? 0, 8.5);
                        ped.panicOriginX = curAx;
                        ped.panicOriginZ = curAz;
                        if ((ped.dialogueCooldown ?? 0) <= 0 || getPedDialogueKind(ped) !== 'danger') {
                          setPedReactionDialogue(
                            ped,
                            pickReactionQuote(HIT_SURVIVED_QUOTES, p),
                            'danger',
                            5.5,
                            2.5
                          );
                        }
                      }
                    }

                    if (a.occupiedBy === 'player' && Math.abs(a.speed) > 1.2 && ped.role === 'police') {
                      ped.hitFlash = 1;
                      ped.state = 'combat';
                      ped.equippedWeapon = 'pistol';
                      ped.combatAggroTimer = 28;
                      if (!ped.sourceVehicleId) {
                        ped.combatReactionTimer = Math.max(ped.combatReactionTimer ?? 0, 1.0);
                      }
                      ped.fireCooldown = Math.min(ped.fireCooldown ?? 0.45, 0.45);
                      setPedReactionDialogue(ped, '¡AGRESIÓN A LA AUTORIDAD! ¡ALTO!', 'police', 7, 1.5);
                      player.policeLethalAuthorized = true;
                      triggerCrimeAlert(player, ped.lat, ped.lng, 2, 1);
                    }
                  }
                }
              }
            }
            p = _pedGridNext[p];
          }
        }
      }
    }

    // Moving vehicle vs Pedestrian tight hull OBB collision via spatial grid (no exaggerated side radius)
    if (Math.abs(a.speed) > 4.5) {
      const fx = Math.cos(a.heading);
      const fz = Math.sin(a.heading);
      const rx = -fz;
      const rz = fx;
      const halfL = a.lengthM * 0.5 + 0.28;
      const halfW = a.widthM * 0.5 + 0.24;
      const broadR = halfL + halfW + 0.35;
      for (let cx = pCellX - 1; cx <= pCellX + 1; cx++) {
        for (let cz = pCellZ - 1; cz <= pCellZ + 1; cz++) {
          let p = _pedGridHead[hashGridCell(cx, cz)];
          while (p !== -1) {
            if (_pedCellX[p] === cx && _pedCellZ[p] === cz) {
              const ped = peds[p];
              const dx = _pedXBuf[p] - curAx;
              const dz = _pedZBuf[p] - curAz;
              if (dx <= broadR && dx >= -broadR && dz <= broadR && dz >= -broadR) {
                const localF = dx * fx + dz * fz;
                const localR = dx * rx + dz * rz;
                if (Math.abs(localF) < halfL && Math.abs(localR) < halfW) {
                  if (ped.state !== 'ko') {
                    const involvesPlayer = a.occupiedBy === 'player';
                    const isMotoHit = a.kind === 'moto' && !a.fallen;
                    let motoPedDv = 0;
                    let motoEcc = 0;
                    if (isMotoHit) {
                      resolveMotoPedestrianImpactInPlace(
                        a,
                        ped,
                        localF,
                        localR,
                        fx,
                        fz,
                        rx,
                        rz,
                        false,
                        player,
                        peds,
                        callbacks,
                        _motoPedOut
                      );
                      motoPedDv = _motoPedOut.pedDv;
                      motoEcc = _motoPedOut.eccentricity;
                      if (_motoPedOut.pushBikeX !== 0 || _motoPedOut.pushBikeZ !== 0) {
                        pushPointOutOfWorldInPlace(
                          _vehXBuf[i] + _motoPedOut.pushBikeX,
                          _vehZBuf[i] + _motoPedOut.pushBikeZ,
                          a.widthM * 0.45
                        );
                        _vehXBuf[i] = _pushPtRes.x;
                        _vehZBuf[i] = _pushPtRes.z;
                        a.lat = Math.min(bNorth, Math.max(bSouth, zToLat(_pushPtRes.z)));
                        a.lng = Math.min(bEast, Math.max(bWest, xToLng(_pushPtRes.x)));
                      }
                    }

                    if (involvesPlayer && ped.role === 'police' && Math.abs(a.speed) <= 6.2) {
                      ped.hitFlash = 1;
                      ped.hp = Math.max(15, (ped.hp ?? 130) - 22);
                      ped.state = 'combat';
                      ped.equippedWeapon = 'pistol';
                      ped.combatAggroTimer = 28;
                      if (!ped.sourceVehicleId) {
                        ped.combatReactionTimer = Math.max(ped.combatReactionTimer ?? 0, 1.0);
                      }
                      ped.fireCooldown = Math.min(ped.fireCooldown ?? 0.45, 0.45);
                      ped.dialogueText = '¡AGRESIÓN A LA AUTORIDAD! ¡ABRAN FUEGO!';
                      ped.dialogueTimer = 7;
                      player.policeLethalAuthorized = true;
                      triggerCrimeAlert(player, ped.lat, ped.lng, 2, 1);
                    } else {
                      const hitSpd = Math.abs(a.speed);
                      const moveSign = Math.sign(a.speed || 1);
                      const afx = fx * moveSign;
                      const afz = fz * moveSign;
                      const sideOffset = localR >= 0 ? 1 : -1;
                      const sideKick = isMotoHit
                        ? 0.28 + 0.52 * motoEcc
                        : Math.abs(localR) > a.widthM * 0.2
                        ? 0.35
                        : 0.12;
                      ped.state = 'ko';
                      ped.koTimer = 5.4;
                      ped.hitFlash = 1;
                      const hitDmg = Math.round(Math.max(18, (isMotoHit ? Math.max(hitSpd, motoPedDv) : hitSpd) * 4.2));
                      if (ped.hp !== undefined) {
                        ped.hp = Math.max(0, ped.hp - hitDmg);
                      }
                      // Cars catch torso onto hood/windshield; motorcycles transfer Newtonian ped impulse forward/sideways
                      const launchSpd = isMotoHit
                        ? Math.min(11.5, Math.max(2.6, motoPedDv * 0.65))
                        : Math.min(4.2, 0.75 + hitSpd * 0.14);
                      const dirX = afx * (isMotoHit ? 0.85 : 0.78) + rx * sideOffset * sideKick;
                      const dirZ = afz * (isMotoHit ? 0.85 : 0.78) + rz * sideOffset * sideKick;
                      const dirLen = Math.hypot(dirX, dirZ) || 1;
                      const launchVx = (dirX / dirLen) * launchSpd;
                      const launchVz = (dirZ / dirLen) * launchSpd;
                      const launchVy = isMotoHit
                        ? Math.min(3.8, 1.35 + motoPedDv * 0.11)
                        : Math.min(3.1, 1.05 + hitSpd * 0.085);
                      const spinRate = (dx * afz - dz * afx >= 0 ? 1 : -1) * Math.min(5.8, 2.2 + hitSpd * 0.12);
                      triggerRagdoll(ped, {
                        vx: launchVx,
                        vy: launchVy,
                        vz: launchVz,
                        spinRate,
                        impactZone: 'bumper_legs',
                        impactDirX: afx,
                        impactDirY: 0.2,
                        impactDirZ: afz,
                        impactStrength: Math.min(8.5, (isMotoHit ? Math.max(hitSpd, motoPedDv) : hitSpd) * 0.42),
                        startVertY: 0.1,
                        holdDurationSec: (ped.hp ?? 100) > 0 ? 2.4 : 999,
                        alive: (ped.hp ?? 100) > 0,
                      });
                      if (involvesPlayer) {
                        if ((ped.hp ?? 100) > 0) {
                          ped.panicTimer = 9.5;
                          ped.panicOriginX = curAx;
                          ped.panicOriginZ = curAz;
                          setPedReactionDialogue(
                            ped,
                            pickReactionQuote(HIT_SURVIVED_QUOTES, p),
                            'danger',
                            6.5,
                            1.5
                          );
                        } else {
                          ped.dialogueText = null;
                          ped.dialogueTimer = 0;
                          triggerWitnessKillPanic(_pedXBuf[p], _pedZBuf[p], player, peds, ped.id);
                        }
                        if (ped.role === 'police') {
                          player.policeLethalAuthorized = true;
                        }
                        triggerCrimeAlert(player, ped.lat, ped.lng, ped.role === 'police' ? 2 : 1, 1);
                      }
                    }
                    callbacks?.onPedHit?.(ped, involvesPlayer);
                  } else if (ped.ragdoll && ped.ragdoll.phase === 'ragdoll') {
                    // Wake sleeping ragdoll on overlap; riding over a ragdoll on a motorcycle applies physical bump/weight!
                    ped.ragdoll.sleeping = false;
                    ped.ragdoll.sleepTimer = 0;
                    if (a.kind === 'moto' && !a.fallen && (ped.hitFlash ?? 0) < 0.15) {
                      ped.hitFlash = 0.65;
                      resolveMotoPedestrianImpactInPlace(
                        a,
                        ped,
                        localF,
                        localR,
                        fx,
                        fz,
                        rx,
                        rz,
                        true,
                        player,
                        peds,
                        callbacks,
                        _motoPedOut
                      );
                    }
                  }
                }
              }
            }
            p = _pedGridNext[p];
          }
        }
      }
    }
  }

  // Pedestrian vs Pedestrian solid circle collision box via spatial grid
  const pedMinSep = 0.85;
  const pedMinSepSq = pedMinSep * pedMinSep;
  for (let p = 0; p < pCount; p++) {
    const a = peds[p];
    if (a.state === 'ko') continue;
    const pcx = _pedCellX[p];
    const pcz = _pedCellZ[p];
    for (let cx = pcx - 1; cx <= pcx + 1; cx++) {
      for (let cz = pcz - 1; cz <= pcz + 1; cz++) {
        let q = _pedGridHead[hashGridCell(cx, cz)];
        while (q !== -1) {
          if (q > p && _pedCellX[q] === cx && _pedCellZ[q] === cz) {
            const b = peds[q];
            if (b.state !== 'ko') {
              const dx = _pedXBuf[q] - _pedXBuf[p];
              const dz = _pedZBuf[q] - _pedZBuf[p];
              if (dx <= pedMinSep && dx >= -pedMinSep && dz <= pedMinSep && dz >= -pedMinSep) {
                const dSq = dx * dx + dz * dz;
                if (dSq < pedMinSepSq) {
                  const dist = dSq > 1e-6 ? Math.sqrt(dSq) : 0;
                  const nx = dist > 1e-6 ? dx / dist : 1;
                  const nz = dist > 1e-6 ? dz / dist : 0;
                  const halfPush = (pedMinSep - dist) * 0.5;
                  pushPointOutOfWorldInPlace(_pedXBuf[p] - nx * halfPush, _pedZBuf[p] - nz * halfPush, 0.45);
                  _pedXBuf[p] = _pushPtRes.x;
                  _pedZBuf[p] = _pushPtRes.z;
                  a.lat = Math.min(bNorth, Math.max(bSouth, zToLat(_pushPtRes.z)));
                  a.lng = Math.min(bEast, Math.max(bWest, xToLng(_pushPtRes.x)));

                  pushPointOutOfWorldInPlace(_pedXBuf[q] + nx * halfPush, _pedZBuf[q] + nz * halfPush, 0.45);
                  _pedXBuf[q] = _pushPtRes.x;
                  _pedZBuf[q] = _pushPtRes.z;
                  b.lat = Math.min(bNorth, Math.max(bSouth, zToLat(_pushPtRes.z)));
                  b.lng = Math.min(bEast, Math.max(bWest, xToLng(_pushPtRes.x)));
                }
              }
            }
          }
          q = _pedGridNext[q];
        }
      }
    }

    // Pedestrian vs On-foot Player solid collision box
    if (playerOnFoot) {
      const dx = playerX - _pedXBuf[p];
      const dz = playerZ - _pedZBuf[p];
      const minP = 0.92;
      const dSq = dx * dx + dz * dz;
      if (dSq < minP * minP) {
        const dist = dSq > 1e-6 ? Math.sqrt(dSq) : 0;
        const nx = dist > 1e-6 ? dx / dist : 1;
        const nz = dist > 1e-6 ? dz / dist : 0;
        const halfPush = (minP - dist) * 0.5;
        pushPointOutOfWorldInPlace(_pedXBuf[p] - nx * halfPush, _pedZBuf[p] - nz * halfPush, 0.45);
        _pedXBuf[p] = _pushPtRes.x;
        _pedZBuf[p] = _pushPtRes.z;
        a.lat = Math.min(bNorth, Math.max(bSouth, zToLat(_pushPtRes.z)));
        a.lng = Math.min(bEast, Math.max(bWest, xToLng(_pushPtRes.x)));

        pushPointOutOfWorldInPlace(playerX + nx * halfPush, playerZ + nz * halfPush, 0.52);
        playerX = _pushPtRes.x;
        playerZ = _pushPtRes.z;
        player.lat = Math.min(bNorth, Math.max(bSouth, zToLat(_pushPtRes.z)));
        player.lng = Math.min(bEast, Math.max(bWest, xToLng(_pushPtRes.x)));
      }
    }
  }
}

export function findNearestStealableVehicle(
  lat: number,
  lng: number,
  vehicles: Vehicle[],
  maxDistM = 6.2
): Vehicle | null {
  let best: Vehicle | null = null;
  let bestDistSq = maxDistM * maxDistM;
  const px = lngToX(lng);
  const pz = latToZ(lat);
  for (let i = 0; i < vehicles.length; i++) {
    const v = vehicles[i];
    if (v.hp <= 0 || v.waterDamaged || v.occupiedBy === 'player') continue;
    if (v.kind !== 'moto' && v.fallen) continue;
    const dx = lngToX(v.lng) - px;
    if (dx > maxDistM || dx < -maxDistM) continue;
    const dz = latToZ(v.lat) - pz;
    if (dz > maxDistM || dz < -maxDistM) continue;
    const dSq = dx * dx + dz * dz;
    if (dSq < bestDistSq) {
      bestDistSq = dSq;
      best = v;
    }
  }
  return best;
}

export function hijackVehicle(
  player: PlayerState,
  vehicle: Vehicle,
  _peds: Pedestrian[],
  callbacks?: { onHijack?: (v: Vehicle, hadDriver: boolean) => void }
): boolean {
  if (vehicle.hp <= 0 || vehicle.waterDamaged) return false;
  if (vehicle.kind !== 'moto' && vehicle.fallen) return false;
  const hadDriver = vehicle.occupiedBy === 'npc';

  vehicle.occupiedBy = 'player';
  vehicle.coastingDriverless = false;
  vehicle.motoUnbalanced = false;
  vehicle.driverDead = false;
  player.vehicleId = vehicle.id;
  player.lat = vehicle.lat;
  player.lng = vehicle.lng;
  player.heading = vehicle.heading;

  if (hadDriver) {
    const wantedBump = vehicle.kind === 'police' ? 2 : 1;
    triggerCrimeAlert(player, vehicle.lat, vehicle.lng, wantedBump, 1);
  }
  if (vehicle.kind === 'police') {
    vehicle.sirenOn = true;
    vehicle.maxSpeed = 36;
    vehicle.accel = 10.4;
    vehicle.turnRate = 2.6;
  }

  callbacks?.onHijack?.(vehicle, hadDriver);
  return true;
}

export function exitVehicle(player: PlayerState, vehicles: Vehicle[]): void {
  if (!player.vehicleId) return;
  const v = vehicles.find((item) => item.id === player.vehicleId);
  if (!v) {
    player.vehicleId = null;
    player.speed = 0;
    return;
  }
  startVehicleExit(player, v, {
    forceImmediate: true,
    pushOutFn: pushPointOutOfWorld,
  });
}

export function getCrimeRadiusForLevel(wantedLevel: number): number {
  return 75 + Math.max(1, Math.min(6, wantedLevel)) * 10;
}

export function getPassiveCooldownDuration(wantedLevel: number): number {
  return 6.0 + Math.max(1, Math.min(6, wantedLevel)) * 1.0;
}

export function triggerCrimeAlert(
  player: PlayerState,
  incidentLat: number,
  incidentLng: number,
  starsBump = 1,
  minStars = 1
): void {
  const prevState = player.wantedState;
  player.wantedLevel = Math.min(6, Math.max(minStars, player.wantedLevel + starsBump));
  player.wantedState = 'active';
  player.wantedTimer = 18 + player.wantedLevel * 2;
  player.wantedEscaping = false;
  player.wantedEvadeProgress = 0;
  player.wantedCooldownLeft = 0;
  player.wantedSightLostTimer = 0;
  if (prevState === 'none') {
    // Show crime alert first; responding patrols arrive ~2.8s later with an initial catch-up speed boost
    player.wantedDispatchLeft = 2.8;
    player.policeCatchupLeft = 8.5;
  } else if (prevState === 'passive') {
    player.wantedDispatchLeft = 0;
    player.policeCatchupLeft = Math.max(player.policeCatchupLeft ?? 0, 6.5);
  }
  player.crimeLat = incidentLat;
  player.crimeLng = incidentLng;
  player.crimeRadiusM = getCrimeRadiusForLevel(player.wantedLevel);
}

export function clearCrimeAlert(player: PlayerState): void {
  player.wantedLevel = 0;
  player.wantedState = 'none';
  player.wantedTimer = 0;
  player.wantedEscaping = false;
  player.wantedEvadeProgress = 0;
  player.wantedCooldownLeft = 0;
  player.wantedSightLostTimer = 0;
  player.wantedDispatchLeft = 0;
  player.policeCatchupLeft = 0;
  player.crimeLat = null;
  player.crimeLng = null;
  player.crimeRadiusM = 0;
  player.bustedProgress = 0;
  player.policeLethalAuthorized = false;
}

export interface OutOfViewPoliceSpawnParams {
  playerX: number;
  playerZ: number;
  playerHeading: number;
  camX: number;
  camZ: number;
  camLookX: number;
  camLookZ: number;
  fovDeg?: number;
  aspect?: number;
  existingVehicles: ReadonlyArray<Vehicle>;
  minDistM?: number;
  maxDistM?: number;
  rng?: () => number;
}

export interface OutOfViewPoliceSpawnResult {
  node: RoadNode;
  targetNodeId: string;
  initHeading: number;
  isOccluded: boolean;
}

/**
 * Selects a road spawn node strictly outside the player's camera frustum OR hidden behind
 * solid buildings, clear of existing vehicles and spread around active police patrols.
 */
export function findOutOfViewPoliceSpawn(
  params: OutOfViewPoliceSpawnParams
): OutOfViewPoliceSpawnResult | null {
  const {
    playerX,
    playerZ,
    playerHeading,
    camX,
    camZ,
    camLookX,
    camLookZ,
    fovDeg = 60,
    aspect = 16 / 9,
    existingVehicles,
    minDistM = 92,
    maxDistM = 195,
    rng = Math.random,
  } = params;

  const lookDx = camLookX - camX;
  const lookDz = camLookZ - camZ;
  const lookLen = Math.hypot(lookDx, lookDz);
  const camFwdX = lookLen > 0.01 ? lookDx / lookLen : Math.cos(playerHeading);
  const camFwdZ = lookLen > 0.01 ? lookDz / lookLen : Math.sin(playerHeading);

  const vFovRad = (fovDeg * Math.PI) / 180;
  const halfHFov = Math.atan(Math.tan(vFovRad * 0.5) * Math.max(1.0, aspect));
  const inViewCos = Math.cos(Math.min(Math.PI * 0.85, halfHFov + 0.14));

  const vehCount = existingVehicles.length;
  const vehPosX: number[] = [];
  const vehPosZ: number[] = [];
  const activeCopDirX: number[] = [];
  const activeCopDirZ: number[] = [];

  for (let i = 0; i < vehCount; i++) {
    const ev = existingVehicles[i];
    const ex = lngToX(ev.lng);
    const ez = latToZ(ev.lat);
    vehPosX.push(ex);
    vehPosZ.push(ez);
    if (ev.kind === 'police' && ev.occupiedBy === 'npc' && ev.hp > 0) {
      const cd = Math.hypot(ex - playerX, ez - playerZ) || 1;
      activeCopDirX.push((ex - playerX) / cd);
      activeCopDirZ.push((ez - playerZ) / cd);
    }
  }

  const passes: Array<[number, number, boolean]> = [
    [minDistM, maxDistM, true],
    [Math.max(58, minDistM * 0.65), maxDistM * 1.25, true],
    [Math.max(58, minDistM * 0.65), maxDistM * 1.35, false],
  ];

  let chosenNode: RoadNode | null = null;
  let chosenOccluded = false;

  for (let pIdx = 0; pIdx < passes.length && !chosenNode; pIdx++) {
    const [rMin, rMax, requireHidden] = passes[pIdx];
    const rMin2 = rMin * rMin;
    const rMax2 = rMax * rMax;
    let bestScore = -Infinity;

    for (let i = 0; i < CALDAS_ROAD_NODES.length; i++) {
      const node = CALDAS_ROAD_NODES[i];
      if (node.neighbors.length === 0) continue;
      const nx = lngToX(node.lng);
      const nz = latToZ(node.lat);
      const pdx = nx - playerX;
      const pdz = nz - playerZ;
      const distP2 = pdx * pdx + pdz * pdz;
      if (distP2 < rMin2 || distP2 > rMax2) continue;

      let clear = true;
      for (let v = 0; v < vehCount; v++) {
        const vx = nx - vehPosX[v];
        const vz = nz - vehPosZ[v];
        if (vx * vx + vz * vz < 14 * 14) {
          clear = false;
          break;
        }
      }
      if (!clear) continue;

      const cdx = nx - camX;
      const cdz = nz - camZ;
      const cDist = Math.hypot(cdx, cdz) || 1;
      const camDot = (cdx * camFwdX + cdz * camFwdZ) / cDist;
      const outsideFrustum = camDot <= inViewCos;
      const occluded = !outsideFrustum && isLineBlockedByBuildingXZ(camX, camZ, nx, nz);

      if (requireHidden && !outsideFrustum && !occluded) {
        continue;
      }

      // Angular spread away from sibling police patrols so units approach from multiple streets
      const distP = Math.sqrt(distP2) || 1;
      const dirPX = pdx / distP;
      const dirPZ = pdz / distP;
      let maxCopDot = -1;
      for (let c = 0; c < activeCopDirX.length; c++) {
        const dot = dirPX * activeCopDirX[c] + dirPZ * activeCopDirZ[c];
        if (dot > maxCopDot) maxCopDot = dot;
      }

      const spreadBonus = activeCopDirX.length > 0 ? (1 - maxCopDot) * 0.9 : 0;
      const viewBonus = outsideFrustum ? (camDot < 0 ? 1.3 : 0.9) : occluded ? 0.85 : -2.0;
      const mainBonus = node.isMain ? 0.35 : 0.0;
      const score = viewBonus + spreadBonus + mainBonus + rng() * 0.3;

      if (score > bestScore) {
        bestScore = score;
        chosenNode = node;
        chosenOccluded = outsideFrustum || occluded;
      }
    }
  }

  if (!chosenNode) return null;

  const spawnX = lngToX(chosenNode.lng);
  const spawnZ = latToZ(chosenNode.lat);
  let targetNodeId = chosenNode.neighbors[0] ?? chosenNode.id;
  let bestTargetDot = -Infinity;
  const toPlayerX = playerX - spawnX;
  const toPlayerZ = playerZ - spawnZ;
  const toPlayerLen = Math.hypot(toPlayerX, toPlayerZ) || 1;
  const uPX = toPlayerX / toPlayerLen;
  const uPZ = toPlayerZ / toPlayerLen;

  for (let k = 0; k < chosenNode.neighbors.length; k++) {
    const nb = getRoadNodeById(chosenNode.neighbors[k]);
    if (!nb) continue;
    const ndx = lngToX(nb.lng) - spawnX;
    const ndz = latToZ(nb.lat) - spawnZ;
    const nLen = Math.hypot(ndx, ndz) || 1;
    const dot = (ndx * uPX + ndz * uPZ) / nLen;
    if (dot > bestTargetDot) {
      bestTargetDot = dot;
      targetNodeId = nb.id;
    }
  }

  const targetNode = getRoadNodeById(targetNodeId);
  const initHeading = targetNode
    ? Math.atan2(latToZ(targetNode.lat) - spawnZ, lngToX(targetNode.lng) - spawnX)
    : Math.atan2(playerZ - spawnZ, playerX - spawnX);

  return {
    node: chosenNode,
    targetNodeId,
    initHeading,
    isOccluded: chosenOccluded,
  };
}

export function canPoliceSeePlayer(
  unitLat: number,
  unitLng: number,
  unitHeading: number,
  player: PlayerState,
  maxDistM: number,
  closeRadiusM: number
): boolean {
  const ux = lngToX(unitLng);
  const uz = latToZ(unitLat);
  const px = lngToX(player.lng);
  const pz = latToZ(player.lat);
  const dx = px - ux;
  const dz = pz - uz;
  const distSq = dx * dx + dz * dz;
  if (distSq > maxDistM * maxDistM) return false;

  const dist = Math.sqrt(distSq);
  if (dist > closeRadiusM && dist > 1e-4) {
    const fwdX = Math.cos(unitHeading);
    const fwdZ = Math.sin(unitHeading);
    const dot = (dx * fwdX + dz * fwdZ) / dist;
    if (dot < 0.35) return false;
  }

  return !isLineBlockedByBuildingXZ(ux, uz, px, pz);
}

export function stepWantedDecay(player: PlayerState, dt: number): void {
  if (player.wantedLevel <= 0) {
    clearCrimeAlert(player);
    return;
  }
  if (player.wantedTimer > 0) {
    player.wantedTimer = Math.max(0, player.wantedTimer - dt);
  }
}

export function stepPolicePursuitAndEscape(
  player: PlayerState,
  vehicles: Vehicle[],
  peds: Pedestrian[],
  dt: number
): { escaped: boolean; enteredPassive: boolean; spottedAgain: boolean } {
  if (player.wantedLevel <= 0) {
    clearCrimeAlert(player);
    return _pursuitIdleResult;
  }

  if (player.crimeLat === null || player.crimeLng === null || player.crimeRadiusM <= 0) {
    player.crimeLat = player.lat;
    player.crimeLng = player.lng;
    player.crimeRadiusM = getCrimeRadiusForLevel(player.wantedLevel);
  }
  if (player.wantedState === 'none') {
    player.wantedState = 'active';
  }

  _crimeCenterScratch.lat = player.crimeLat;
  _crimeCenterScratch.lng = player.crimeLng;
  const crimeCenter = _crimeCenterScratch;
  const distFromCrime = haversineMeters(player, crimeCenter);
  const insideCrimeArea = distFromCrime <= player.crimeRadiusM;
  const playerNearCrimeArea = distFromCrime <= player.crimeRadiusM + 20;

  let closestOnFootCopDist = Infinity;
  let anyActiveSight = false;
  let spottedInCrimeArea = false;

  for (let i = 0; i < vehicles.length; i++) {
    const v = vehicles[i];
    if (v.kind !== 'police' || v.occupiedBy === 'player' || v.hp <= 0) continue;
    const d = haversineMeters(player, v);

    if (player.wantedState === 'active') {
      if (d < 22 || canPoliceSeePlayer(v.lat, v.lng, v.heading, player, 52, 16)) {
        anyActiveSight = true;
      }
    } else {
      const copInArea = haversineMeters(v, crimeCenter) <= player.crimeRadiusM + 40;
      if ((copInArea || playerNearCrimeArea) && canPoliceSeePlayer(v.lat, v.lng, v.heading, player, 44, 12)) {
        spottedInCrimeArea = true;
      }
    }
  }

  for (let i = 0; i < peds.length; i++) {
    const p = peds[i];
    if (p.role !== 'police' || p.state === 'ko' || (p.hp ?? 130) <= 0) continue;
    const d = haversineMeters(player, p);
    if (d < closestOnFootCopDist) closestOnFootCopDist = d;

    if (player.wantedState === 'active') {
      if (d < 14 || canPoliceSeePlayer(p.lat, p.lng, p.heading, player, 28, 10)) {
        anyActiveSight = true;
      }
    } else {
      const copInArea = haversineMeters(p, crimeCenter) <= player.crimeRadiusM + 35;
      if ((copInArea || playerNearCrimeArea) && canPoliceSeePlayer(p.lat, p.lng, p.heading, player, 24, 8)) {
        spottedInCrimeArea = true;
      }
    }
  }

  if (player.wantedState === 'active') {
    player.wantedEscaping = false;

    // Alert-first delay: show stars and crime circle before police patrols mobilize
    if ((player.wantedDispatchLeft ?? 0) > 0) {
      player.wantedDispatchLeft = Math.max(0, player.wantedDispatchLeft - dt);
      player.wantedSightLostTimer = 0;
      return { escaped: false, enteredPassive: false, spottedAgain: false };
    }

    if ((player.policeCatchupLeft ?? 0) > 0) {
      player.policeCatchupLeft = Math.max(0, player.policeCatchupLeft - dt);
    }

    // Physical arrest replaces proximity fill: only standing on-foot officers closing inside grab distance
    // build initial surrender tension; full arrest occurs strictly via physical officer subdue/pullout sequence.
    const onFootCopClosing = closestOnFootCopDist < 5.6 && player.speed < 1.8;
    if (onFootCopClosing && !player.bustedDone) {
      player.bustedProgress = Math.min(0.35, player.bustedProgress + dt * 0.25);
    } else if (!player.bustedDone) {
      player.bustedProgress = Math.max(0, player.bustedProgress - dt * 0.45);
    }

    // Police CANNOT enter passive search mode while the player remains inside the crime circle!
    if (anyActiveSight || insideCrimeArea) {
      player.wantedSightLostTimer = 0;
    } else {
      player.wantedSightLostTimer += dt;
      if (player.wantedSightLostTimer >= 0.9) {
        const total = getPassiveCooldownDuration(player.wantedLevel);
        player.wantedState = 'passive';
        player.wantedEscaping = true;
        player.wantedCooldownLeft = total;
        player.wantedEvadeProgress = 0;
        player.bustedProgress = 0;
        return { escaped: false, enteredPassive: true, spottedAgain: false };
      }
    }

    return { escaped: false, enteredPassive: false, spottedAgain: false };
  }

  // Passive search state: only re-aggro if a police unit passing through/near the crime area sees the player
  player.wantedEscaping = true;
  player.bustedProgress = Math.max(0, player.bustedProgress - dt * 0.7);

  if (spottedInCrimeArea) {
    player.wantedState = 'active';
    player.wantedEscaping = false;
    player.wantedEvadeProgress = 0;
    player.wantedCooldownLeft = 0;
    player.wantedSightLostTimer = 0;
    player.wantedDispatchLeft = 0;
    player.policeCatchupLeft = 7.0;
    return { escaped: false, enteredPassive: false, spottedAgain: true };
  }

  const totalCooldown = getPassiveCooldownDuration(player.wantedLevel);
  if (player.wantedCooldownLeft <= 0) {
    player.wantedCooldownLeft = totalCooldown;
  }
  const cooldownRate = insideCrimeArea ? 1.0 : 1.35;
  player.wantedCooldownLeft = Math.max(0, player.wantedCooldownLeft - dt * cooldownRate);
  player.wantedEvadeProgress = Math.min(1, 1 - player.wantedCooldownLeft / totalCooldown);

  if (player.wantedCooldownLeft <= 0) {
    clearCrimeAlert(player);
    player.cash += 100;
    return { escaped: true, enteredPassive: false, spottedAgain: false };
  }

  return { escaped: false, enteredPassive: false, spottedAgain: false };
}
