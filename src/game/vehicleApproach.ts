import {
  latToZ,
  lngToX,
  metersXZToLatLng,
  queryStaticCollidersNear,
  surfaceHeightAtXZ,
} from './geo';
import { getVehicleAnchors } from './hijack';
import {
  normalizeAngle,
  pushPointOutOfWorld,
  resolveCircleAgainstColliderInPlace,
} from './physics';
import type { InputSnapshot, PlayerState, UrbanBounds, Vehicle } from './types';

export interface WaypointXZ {
  x: number;
  z: number;
}

export interface VehicleApproachState {
  vehicleId: string;
  waypoints: WaypointXZ[];
  waypointIndex: number;
  goalX: number;
  goalZ: number;
  lastVehX: number;
  lastVehZ: number;
  elapsed: number;
  stuckTimer: number;
  lastProgressX: number;
  lastProgressZ: number;
}

export interface VehicleApproachStepResult {
  status: 'walking' | 'arrived' | 'cancelled' | 'aborted';
}

export interface ManualInputCheck {
  up?: boolean;
  down?: boolean;
  left?: boolean;
  right?: boolean;
  jumpJustPressed?: boolean;
  analogMoveX?: number;
  analogMoveY?: number;
}

const GRID_CELL_M = 0.55;
const GRID_PAD_M = 9.0;
const GRID_MAX_DIM = 68;
const PED_CLEAR_RADIUS_M = 0.38;
const VEH_HULL_PAD_M = 0.48;
const DOOR_ARRIVAL_DIST_CAR_M = 0.58;
const DOOR_ARRIVAL_DIST_MOTO_M = 0.72;
const MAX_BOARD_CHASE_DIST_M = 22.0;

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function lerpAngle(a: number, b: number, t: number): number {
  return normalizeAngle(a + normalizeAngle(b - a) * clamp(t, 0, 1));
}

/**
 * Returns true if the player is physically able to board or start approaching a vehicle
 * (strictly disallowed while ragdolled, euphoria-stumbling, knocked down, or dead).
 */
export function canPlayerBoardVehicle(player: PlayerState): boolean {
  if (player.hp <= 0) return false;
  if (player.vehicleId !== null) return false;
  if (player.ragdoll && player.ragdoll.phase !== 'none') return false;
  if (player.euphoria && player.euphoria.phase !== 'none') return false;
  if ((player.knockTimer ?? 0) > 0) return false;
  return true;
}

/**
 * Returns true when the player gives any manual locomotion/jump command that should
 * immediately cancel autonomous pathfinding and return control to the player.
 */
export function hasManualMovementInput(input: ManualInputCheck): boolean {
  if (input.up || input.down || input.left || input.right || input.jumpJustPressed) {
    return true;
  }
  const ax = input.analogMoveX ?? 0;
  const ay = input.analogMoveY ?? 0;
  return ax * ax + ay * ay > 0.14 * 0.14;
}

function isPointBlockedByStatic(x: number, z: number, radius: number): boolean {
  const nearby = queryStaticCollidersNear(x, z, radius + 1.0);
  for (let i = 0; i < nearby.length; i++) {
    if (resolveCircleAgainstColliderInPlace(x, z, radius, nearby[i])) {
      return true;
    }
  }
  return false;
}

function isPointInsideVehicleOBB(
  x: number,
  z: number,
  v: Vehicle,
  vx: number,
  vz: number,
  padM: number
): boolean {
  const dx = x - vx;
  const dz = z - vz;
  const maxSpan = v.lengthM * 0.5 + padM + 0.5;
  if (dx > maxSpan || dx < -maxSpan || dz > maxSpan || dz < -maxSpan) return false;
  const fwdX = Math.cos(v.heading);
  const fwdZ = Math.sin(v.heading);
  const rightX = -fwdZ;
  const rightZ = fwdX;
  const localF = dx * fwdX + dz * fwdZ;
  const localR = dx * rightX + dz * rightZ;
  const halfL = v.lengthM * 0.5 + padM;
  const halfW = v.widthM * 0.5 + padM;
  return Math.abs(localF) < halfL && Math.abs(localR) < halfW;
}

interface NearbyVehCache {
  v: Vehicle;
  x: number;
  z: number;
  isTarget: boolean;
}

function isPointBlockedForApproach(
  x: number,
  z: number,
  startX: number,
  startZ: number,
  goalX: number,
  goalZ: number,
  nearbyVehicles: NearbyVehCache[]
): boolean {
  if (isPointBlockedByStatic(x, z, PED_CLEAR_RADIUS_M)) {
    return true;
  }
  const nearGoal = (x - goalX) * (x - goalX) + (z - goalZ) * (z - goalZ) < 0.78 * 0.78;
  const nearStart = (x - startX) * (x - startX) + (z - startZ) * (z - startZ) < 0.45 * 0.45;
  for (let i = 0; i < nearbyVehicles.length; i++) {
    const nv = nearbyVehicles[i];
    if (nv.isTarget && (nearGoal || nearStart)) continue;
    if (isPointInsideVehicleOBB(x, z, nv.v, nv.x, nv.z, VEH_HULL_PAD_M)) {
      return true;
    }
  }
  return false;
}

function hasClearSegment(
  ax: number,
  az: number,
  bx: number,
  bz: number,
  startX: number,
  startZ: number,
  goalX: number,
  goalZ: number,
  nearbyVehicles: NearbyVehCache[]
): boolean {
  const dx = bx - ax;
  const dz = bz - az;
  const dist = Math.hypot(dx, dz);
  if (dist < 0.1) return true;
  const steps = Math.max(2, Math.ceil(dist / 0.28));
  for (let s = 1; s < steps; s++) {
    const t = s / steps;
    const px = ax + dx * t;
    const pz = az + dz * t;
    if (isPointBlockedForApproach(px, pz, startX, startZ, goalX, goalZ, nearbyVehicles)) {
      return false;
    }
  }
  return true;
}

/**
 * Computes the stand position next to the vehicle's boarding door, falling back cleanly
 * along the door flank or passenger side if a building wall blocks the primary driver door.
 */
export function resolveDoorGoalXZ(vehicle: Vehicle): { x: number; z: number } {
  const anchors = getVehicleAnchors(vehicle);
  if (!isPointBlockedByStatic(anchors.standX, anchors.standZ, 0.34)) {
    return { x: anchors.standX, z: anchors.standZ };
  }
  // Fallback 1: slightly further/closer along driver side
  const candidates: Array<[number, number]> = [
    [anchors.standX + anchors.leftX * 0.35, anchors.standZ + anchors.leftZ * 0.35],
    [anchors.standX - anchors.fwdX * 0.65, anchors.standZ - anchors.fwdZ * 0.65],
    [anchors.standX + anchors.fwdX * 0.65, anchors.standZ + anchors.fwdZ * 0.65],
    // Fallback 2: opposite passenger side if driver side is pinned flush against a wall
    [
      anchors.vx + anchors.fwdX * (anchors.standX - anchors.vx > 0 ? 0.0 : -0.1) - anchors.leftX * anchors.standLat,
      anchors.vz - anchors.leftZ * anchors.standLat,
    ],
  ];
  for (let i = 0; i < candidates.length; i++) {
    const [cx, cz] = candidates[i];
    if (!isPointBlockedByStatic(cx, cz, 0.34)) {
      return { x: cx, z: cz };
    }
  }
  return { x: anchors.standX, z: anchors.standZ };
}

/**
 * Computes a collision-free smoothed waypoint path from `(startX, startZ)` around buildings,
 * parked cars, and the target vehicle's own chassis to its boarding door.
 */
export function planPathToVehicleDoor(
  startX: number,
  startZ: number,
  vehicle: Vehicle,
  vehicles: Vehicle[]
): { waypoints: WaypointXZ[]; goalX: number; goalZ: number } {
  const goal = resolveDoorGoalXZ(vehicle);
  const goalX = goal.x;
  const goalZ = goal.z;

  const minX = Math.min(startX, goalX) - GRID_PAD_M;
  const maxX = Math.max(startX, goalX) + GRID_PAD_M;
  const minZ = Math.min(startZ, goalZ) - GRID_PAD_M;
  const maxZ = Math.max(startZ, goalZ) + GRID_PAD_M;

  const spanX = Math.max(6, maxX - minX);
  const spanZ = Math.max(6, maxZ - minZ);
  const cellM = Math.max(GRID_CELL_M, Math.max(spanX, spanZ) / (GRID_MAX_DIM - 2));
  const cols = clamp(Math.ceil(spanX / cellM) + 1, 8, GRID_MAX_DIM);
  const rows = clamp(Math.ceil(spanZ / cellM) + 1, 8, GRID_MAX_DIM);
  const originX = (minX + maxX) * 0.5 - (cols * cellM) * 0.5;
  const originZ = (minZ + maxZ) * 0.5 - (rows * cellM) * 0.5;

  const nearbyVehicles: NearbyVehCache[] = [];
  for (let i = 0; i < vehicles.length; i++) {
    const ov = vehicles[i];
    const ox = lngToX(ov.lng);
    const oz = latToZ(ov.lat);
    if (ox >= originX - 6 && ox <= originX + cols * cellM + 6 && oz >= originZ - 6 && oz <= originZ + rows * cellM + 6) {
      nearbyVehicles.push({
        v: ov,
        x: ox,
        z: oz,
        isTarget: ov.id === vehicle.id,
      });
    }
  }

  // Fast path: if direct line-of-sight to door is completely clear of hull & walls, walk straight!
  if (hasClearSegment(startX, startZ, goalX, goalZ, startX, startZ, goalX, goalZ, nearbyVehicles)) {
    return {
      waypoints: [{ x: goalX, z: goalZ }],
      goalX,
      goalZ,
    };
  }

  const totalCells = cols * rows;
  const blocked = new Uint8Array(totalCells);
  for (let r = 0; r < rows; r++) {
    const wz = originZ + (r + 0.5) * cellM;
    for (let c = 0; c < cols; c++) {
      const wx = originX + (c + 0.5) * cellM;
      if (isPointBlockedForApproach(wx, wz, startX, startZ, goalX, goalZ, nearbyVehicles)) {
        blocked[r * cols + c] = 1;
      }
    }
  }

  const toCol = (x: number) => clamp(Math.floor((x - originX) / cellM), 0, cols - 1);
  const toRow = (z: number) => clamp(Math.floor((z - originZ) / cellM), 0, rows - 1);
  const startC = toCol(startX);
  const startR = toRow(startZ);
  const goalC = toCol(goalX);
  const goalR = toRow(goalZ);

  const startIdx = startR * cols + startC;
  const goalIdx = goalR * cols + goalC;
  blocked[startIdx] = 0;
  blocked[goalIdx] = 0;

  // 8-directional grid A* with binary heap
  const gScore = new Float32Array(totalCells);
  gScore.fill(1e9);
  const parent = new Int32Array(totalCells);
  parent.fill(-1);
  const closed = new Uint8Array(totalCells);

  const heapIdx = new Int32Array(totalCells + 4);
  const heapF = new Float32Array(totalCells + 4);
  let heapSize = 0;

  const pushHeap = (cell: number, f: number) => {
    let i = heapSize++;
    heapIdx[i] = cell;
    heapF[i] = f;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (heapF[p] <= heapF[i]) break;
      const ti = heapIdx[p];
      const tf = heapF[p];
      heapIdx[p] = heapIdx[i];
      heapF[p] = heapF[i];
      heapIdx[i] = ti;
      heapF[i] = tf;
      i = p;
    }
  };

  const popHeap = (): number => {
    const top = heapIdx[0];
    heapSize--;
    if (heapSize > 0) {
      heapIdx[0] = heapIdx[heapSize];
      heapF[0] = heapF[heapSize];
      let i = 0;
      while (true) {
        let best = i;
        const l = i * 2 + 1;
        const r = l + 1;
        if (l < heapSize && heapF[l] < heapF[best]) best = l;
        if (r < heapSize && heapF[r] < heapF[best]) best = r;
        if (best === i) break;
        const ti = heapIdx[best];
        const tf = heapF[best];
        heapIdx[best] = heapIdx[i];
        heapF[best] = heapF[i];
        heapIdx[i] = ti;
        heapF[i] = tf;
        i = best;
      }
    }
    return top;
  };

  gScore[startIdx] = 0;
  pushHeap(startIdx, Math.hypot(goalC - startC, goalR - startR));

  const dCol = [1, -1, 0, 0, 1, 1, -1, -1];
  const dRow = [0, 0, 1, -1, 1, -1, 1, -1];
  const stepCost = [1, 1, 1, 1, Math.SQRT2, Math.SQRT2, Math.SQRT2, Math.SQRT2];

  let found = false;
  while (heapSize > 0) {
    const cur = popHeap();
    if (cur === goalIdx) {
      found = true;
      break;
    }
    if (closed[cur]) continue;
    closed[cur] = 1;

    const cc = cur % cols;
    const cr = (cur / cols) | 0;
    const curG = gScore[cur];

    for (let k = 0; k < 8; k++) {
      const nc = cc + dCol[k];
      const nr = cr + dRow[k];
      if (nc < 0 || nc >= cols || nr < 0 || nr >= rows) continue;
      const nIdx = nr * cols + nc;
      if (blocked[nIdx] || closed[nIdx]) continue;
      // Prevent diagonal corner clipping through adjacent blocked obstacles
      if (k >= 4 && (blocked[cr * cols + nc] || blocked[nr * cols + cc])) continue;

      const candG = curG + stepCost[k];
      if (candG < gScore[nIdx]) {
        gScore[nIdx] = candG;
        parent[nIdx] = cur;
        const h = Math.hypot(goalC - nc, goalR - nr);
        pushHeap(nIdx, candG + h);
      }
    }
  }

  if (!found) {
    // Fallback: walk outside vehicle perimeter toward door anchor
    return {
      waypoints: [{ x: goalX, z: goalZ }],
      goalX,
      goalZ,
    };
  }

  const rawPts: WaypointXZ[] = [];
  let trace = goalIdx;
  while (trace !== -1 && trace !== startIdx) {
    const c = trace % cols;
    const r = (trace / cols) | 0;
    rawPts.push({
      x: originX + (c + 0.5) * cellM,
      z: originZ + (r + 0.5) * cellM,
    });
    trace = parent[trace];
  }
  rawPts.reverse();
  if (rawPts.length > 0) {
    rawPts[rawPts.length - 1] = { x: goalX, z: goalZ };
  } else {
    rawPts.push({ x: goalX, z: goalZ });
  }

  // String-pulling path smoothing against walls + vehicle OBBs
  const smoothed: WaypointXZ[] = [];
  let anchorX = startX;
  let anchorZ = startZ;
  let idx = 0;
  while (idx < rawPts.length) {
    let furthest = idx;
    for (let look = rawPts.length - 1; look > idx; look--) {
      if (
        hasClearSegment(
          anchorX,
          anchorZ,
          rawPts[look].x,
          rawPts[look].z,
          startX,
          startZ,
          goalX,
          goalZ,
          nearbyVehicles
        )
      ) {
        furthest = look;
        break;
      }
    }
    const chosen = rawPts[furthest];
    smoothed.push(chosen);
    anchorX = chosen.x;
    anchorZ = chosen.z;
    idx = furthest + 1;
  }

  return { waypoints: smoothed, goalX, goalZ };
}

/**
 * Initiates autonomous pathfinding toward `vehicle`'s boarding door.
 * Returns `null` if the player is in ragdoll, incapacitated, dead, or the vehicle cannot be boarded.
 */
export function startVehicleApproach(
  player: PlayerState,
  vehicle: Vehicle,
  vehicles: Vehicle[]
): VehicleApproachState | null {
  if (!canPlayerBoardVehicle(player)) return null;
  if (vehicle.hp <= 0 || vehicle.onFire || vehicle.exploded || vehicle.waterDamaged || vehicle.occupiedBy === 'player') {
    return null;
  }

  const px = lngToX(player.lng);
  const pz = latToZ(player.lat);
  const plan = planPathToVehicleDoor(px, pz, vehicle, vehicles);

  return {
    vehicleId: vehicle.id,
    waypoints: plan.waypoints,
    waypointIndex: 0,
    goalX: plan.goalX,
    goalZ: plan.goalZ,
    lastVehX: lngToX(vehicle.lng),
    lastVehZ: latToZ(vehicle.lat),
    elapsed: 0,
    stuckTimer: 0,
    lastProgressX: px,
    lastProgressZ: pz,
  };
}

/**
 * Advances autonomous pathfinding locomotion toward the target vehicle door.
 * Cancels immediately if manual movement input is detected or if the player enters ragdoll.
 */
export function stepVehicleApproach(
  state: VehicleApproachState,
  player: PlayerState,
  vehicle: Vehicle | null,
  vehicles: Vehicle[],
  input: InputSnapshot & { analogMoveX?: number; analogMoveY?: number },
  dt: number,
  bounds: UrbanBounds
): VehicleApproachStepResult {
  if (hasManualMovementInput(input)) {
    return { status: 'cancelled' };
  }
  if (!canPlayerBoardVehicle(player)) {
    return { status: 'aborted' };
  }
  if (
    !vehicle ||
    vehicle.hp <= 0 ||
    vehicle.onFire ||
    vehicle.exploded ||
    vehicle.waterDamaged ||
    vehicle.occupiedBy === 'player'
  ) {
    player.speed = 0;
    return { status: 'aborted' };
  }

  const px = lngToX(player.lng);
  const pz = latToZ(player.lat);
  const vx = lngToX(vehicle.lng);
  const vz = latToZ(vehicle.lat);

  if (Math.hypot(vx - px, vz - pz) > MAX_BOARD_CHASE_DIST_M || Math.abs(vehicle.speed) > 11.5) {
    player.speed = 0;
    return { status: 'aborted' };
  }

  state.elapsed += dt;
  const vehMoved = Math.hypot(vx - state.lastVehX, vz - state.lastVehZ);
  if (vehMoved > 0.85) {
    const plan = planPathToVehicleDoor(px, pz, vehicle, vehicles);
    state.waypoints = plan.waypoints;
    state.waypointIndex = 0;
    state.goalX = plan.goalX;
    state.goalZ = plan.goalZ;
    state.lastVehX = vx;
    state.lastVehZ = vz;
  }

  const arrivalDist = vehicle.kind === 'moto' ? DOOR_ARRIVAL_DIST_MOTO_M : DOOR_ARRIVAL_DIST_CAR_M;
  const distToGoal = Math.hypot(state.goalX - px, state.goalZ - pz);
  if (distToGoal <= arrivalDist) {
    player.speed = 0;
    return { status: 'arrived' };
  }

  // Advance waypoint cursor when passing intermediate path nodes
  while (state.waypointIndex < state.waypoints.length - 1) {
    const wp = state.waypoints[state.waypointIndex];
    if (Math.hypot(wp.x - px, wp.z - pz) <= 0.55) {
      state.waypointIndex++;
    } else {
      break;
    }
  }

  const targetWp = state.waypoints[state.waypointIndex] ?? { x: state.goalX, z: state.goalZ };
  const dx = targetWp.x - px;
  const dz = targetWp.z - pz;
  const distToWp = Math.hypot(dx, dz);

  if (distToWp > 1e-4) {
    const desiredHeading = Math.atan2(dz, dx);
    player.heading = lerpAngle(player.heading, desiredHeading, dt * 11.5);

    const baseSpeed = player.swimming ? 2.8 : distToGoal > 3.2 ? 5.1 : distToGoal > 1.2 ? 4.2 : 3.2;
    const moveStep = Math.min(distToWp, baseSpeed * dt);
    const dirX = dx / distToWp;
    const dirZ = dz / distToWp;

    const rawNextX = px + dirX * moveStep;
    const rawNextZ = pz + dirZ * moveStep;
    const pushed = pushPointOutOfWorld(rawNextX, rawNextZ, 0.34);

    // Keep player from clipping into other vehicles while stepping
    let finalX = pushed.x;
    let finalZ = pushed.z;
    if (
      Math.hypot(finalX - state.goalX, finalZ - state.goalZ) > 0.72 &&
      isPointInsideVehicleOBB(finalX, finalZ, vehicle, vx, vz, 0.46)
    ) {
      // Tangential slide along vehicle flank toward door
      const fwdX = Math.cos(vehicle.heading);
      const fwdZ = Math.sin(vehicle.heading);
      const rightX = -fwdZ;
      const rightZ = fwdX;
      const relX = finalX - vx;
      const relZ = finalZ - vz;
      const localF = relX * fwdX + relZ * fwdZ;
      const localR = relX * rightX + relZ * rightZ;
      const halfL = vehicle.lengthM * 0.5 + 0.50;
      const halfW = vehicle.widthM * 0.5 + 0.50;
      const penF = halfL - Math.abs(localF);
      const penR = halfW - Math.abs(localR);
      if (penR < penF) {
        const signR = localR >= 0 ? 1 : -1;
        finalX = vx + fwdX * localF + rightX * (signR * halfW);
        finalZ = vz + fwdZ * localF + rightZ * (signR * halfW);
      } else {
        const signF = localF >= 0 ? 1 : -1;
        finalX = vx + fwdX * (signF * halfL) + rightX * localR;
        finalZ = vz + fwdZ * (signF * halfL) + rightZ * localR;
      }
    }

    const ll = metersXZToLatLng(finalX, finalZ);
    player.lat = clamp(ll.lat, bounds.south, bounds.north);
    player.lng = clamp(ll.lng, bounds.west, bounds.east);
    player.speed = baseSpeed;
    player.walkPhase += dt * (baseSpeed * 2.35);
    player.verticalY = 0;
    player.verticalVel = 0;

    // Gentle nudge to hold stopped/slow NPC car briefly right as player reaches the door
    if (vehicle.occupiedBy === 'npc' && Math.hypot(finalX - vx, finalZ - vz) < 5.0 && Math.abs(vehicle.speed) < 4.0) {
      vehicle.aiWaitTimer = Math.max(vehicle.aiWaitTimer, 0.25);
    }

    // Track progress to detect blocked/unresolvable paths
    const movedSinceCheck = Math.hypot(finalX - state.lastProgressX, finalZ - state.lastProgressZ);
    if (movedSinceCheck > 0.22) {
      state.lastProgressX = finalX;
      state.lastProgressZ = finalZ;
      state.stuckTimer = 0;
    } else {
      state.stuckTimer += dt;
      if (state.stuckTimer > 0.65 && state.stuckTimer < 0.72) {
        const replan = planPathToVehicleDoor(finalX, finalZ, vehicle, vehicles);
        state.waypoints = replan.waypoints;
        state.waypointIndex = 0;
        state.goalX = replan.goalX;
        state.goalZ = replan.goalZ;
      } else if (state.stuckTimer > 1.75) {
        player.speed = 0;
        return { status: 'aborted' };
      }
    }

    const postDistToGoal = Math.hypot(state.goalX - finalX, state.goalZ - finalZ);
    if (postDistToGoal <= arrivalDist) {
      player.speed = 0;
      return { status: 'arrived' };
    }
  } else {
    player.speed = 0;
    return { status: 'arrived' };
  }

  // Ground vertical elevation cleanly
  void surfaceHeightAtXZ(lngToX(player.lng), latToZ(player.lat));
  return { status: 'walking' };
}
