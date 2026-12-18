import {
  clampToBounds,
  groundHeightAtXZ,
  isLineBlockedByBuildingXZ,
  latToZ,
  lngToX,
  metersXZToLatLng,
  queryStaticCollidersNear,
} from './geo';
import {
  getPedDialogueKind,
  setPedReactionDialogue,
  triggerWitnessKillPanic,
} from './pedDialogue';
import { triggerCrimeAlert } from './physics';
import { triggerEuphoriaStumble } from './euphoriaPhysics';
import { triggerRagdoll } from './ragdollPhysics';
import { triggerDriverlessCoasting } from './vehicleImpactPhysics';
import type { Pedestrian, PlayerState, StaticCollider, Vehicle, WeaponId } from './types';
import {
  intersectRayAabb3D,
  intersectRayVerticalCylinder,
  raycastVehicleBallistics,
  raycastVehicleWindows,
  type VehicleWindowZone,
} from './vehicleBallistics';

export interface WeaponSlotMeta {
  id: WeaponId;
  name: string;
  subtitle: string;
  angleRad: number;
}

export const WEAPON_WHEEL_SLOTS: ReadonlyArray<WeaponSlotMeta> = [
  {
    id: 'unarmed',
    name: 'Sin arma',
    subtitle: 'Puños · Manos libres',
    angleRad: Math.PI, // West / Left
  },
  {
    id: 'molotov',
    name: 'Molotov',
    subtitle: 'Botella incendiaria · Área en llamas',
    angleRad: -Math.PI / 2, // North / Top
  },
  {
    id: 'pistol',
    name: 'Pistola 9mm',
    subtitle: 'Semi-automática · 12 balas',
    angleRad: 0, // East / Right
  },
];

export const GRENADE_SLOT_META: WeaponSlotMeta = {
  id: 'grenade',
  name: 'Granada',
  subtitle: 'Explosivo de fragmentación · Mecha 2.4s',
  angleRad: -Math.PI / 2,
};

export function getWeaponSlotMeta(id: WeaponId): WeaponSlotMeta {
  if (id === 'grenade') return GRENADE_SLOT_META;
  return WEAPON_WHEEL_SLOTS.find((s) => s.id === id) ?? WEAPON_WHEEL_SLOTS[0];
}

export const THROWABLE_SUB_WEAPONS: ReadonlyArray<'molotov' | 'grenade'> = ['molotov', 'grenade'];

export function isThrowableWeapon(id: WeaponId): id is 'molotov' | 'grenade' {
  return id === 'molotov' || id === 'grenade';
}

export function toggleThrowableWeapon(current: 'molotov' | 'grenade'): 'molotov' | 'grenade' {
  return current === 'molotov' ? 'grenade' : 'molotov';
}

export const PISTOL_MAX_RANGE_M = 115;
export const HIPFIRE_MAX_RANGE_M = 7.5;
export const PISTOL_AIMED_BODY_DAMAGE = 48;
export const PISTOL_AIMED_HEADSHOT_DAMAGE = 110;
export const PISTOL_HIPFIRE_BODY_DAMAGE = 18;
export const PISTOL_HIPFIRE_HEADSHOT_DAMAGE = 26;
export const PISTOL_COOLDOWN_SEC = 0.22;
export const PISTOL_RELOAD_SEC = 0.85;
export const PISTOL_MAG_SIZE = 12;
export const QUICK_WEAPON_BADGE_SEC = 2.0;

export function getWeaponShotDamage(isHeadshot: boolean, isAimed = true): number {
  if (isAimed) {
    return isHeadshot ? PISTOL_AIMED_HEADSHOT_DAMAGE : PISTOL_AIMED_BODY_DAMAGE;
  }
  return isHeadshot ? PISTOL_HIPFIRE_HEADSHOT_DAMAGE : PISTOL_HIPFIRE_BODY_DAMAGE;
}

export function computeGameplayTimeScale(opts: {
  radioWheelOpen: boolean;
  weaponWheelOpen: boolean;
}): number {
  return opts.radioWheelOpen || opts.weaponWheelOpen ? 0.16 : 1.0;
}

export const AVAILABLE_WEAPONS: ReadonlyArray<WeaponId> = [
  'unarmed',
  'pistol',
  'molotov',
  'grenade',
];

export function cycleNextWeapon(current: WeaponId): WeaponId {
  const idx = AVAILABLE_WEAPONS.indexOf(current);
  if (idx < 0) return AVAILABLE_WEAPONS[0];
  return AVAILABLE_WEAPONS[(idx + 1) % AVAILABLE_WEAPONS.length];
}

const PANIC_SHOT_QUOTES = [
  '¡AUXILIO! ¡ME DISPARARON!',
  '¡AYUDA! ¡ESTÁN DISPARANDO!',
  '¡CORRAN, TIENE UN ARMA!',
  '¡POLICÍA! ¡AUXILIO POR FAVOR!',
  '¡NO ME DISPARE, POR FAVOR!',
];

const PANIC_WITNESS_QUOTES = [
  '¡AUXILIO! ¡ALGUIEN ESTÁ DISPARANDO!',
  '¡CORRAN! ¡TIENE UNA PISTOLA!',
  '¡LLAMEN A LA POLICÍA YA!',
  '¡CUIDADO, ESTÁ ARMADO!',
  '¡MIERDA, ESCUCHÉ UN DISPARO!',
];

const POLICE_SHOT_QUOTES = [
  '¡AGENTE BAJO FUEGO! ¡REFUERZOS YA!',
  '¡SUELTE EL ARMA INMEDIATAMENTE!',
  '¡DISPAROS EN EL SECTOR! ¡CUBRANSE!',
];

export function selectWeaponFromWheelVector(
  dx: number,
  dy: number,
  currentWeapon: WeaponId,
  deadzone = 0.22,
  topSlotWeapon: 'molotov' | 'grenade' = 'molotov'
): WeaponId {
  const mag = Math.hypot(dx, dy);
  if (mag < deadzone) return currentWeapon;
  const ang = Math.atan2(dy, dx); // -PI..PI, -PI/2 is North/Up
  if (ang >= (-Math.PI * 5) / 6 && ang <= -Math.PI / 6) {
    return topSlotWeapon;
  }
  if (ang > -Math.PI / 6 && ang <= Math.PI / 2) {
    return 'pistol';
  }
  return 'unarmed';
}

export type WeaponHitKind = 'none' | 'ped' | 'vehicle' | 'occupant' | 'building' | 'ground';

export interface BrokenGlassRayHit {
  vehicleId: string;
  window: VehicleWindowZone;
  t: number;
  x: number;
  y: number;
  z: number;
  nx: number;
  ny: number;
  nz: number;
}

export interface WeaponRayHit {
  kind: WeaponHitKind;
  distance: number;
  x: number;
  y: number;
  z: number;
  nx: number;
  ny: number;
  nz: number;
  targetId?: string;
  isHeadshot?: boolean;
  throughGlass?: boolean;
  localX?: number;
  localY?: number;
  localZ?: number;
  localNx?: number;
  localNy?: number;
  localNz?: number;
  brokenGlassHits?: BrokenGlassRayHit[];
}

function pointInPoly2D(px: number, pz: number, pts: ReadonlyArray<readonly [number, number]>): boolean {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const xi = pts[i][0];
    const zi = pts[i][1];
    const xj = pts[j][0];
    const zj = pts[j][1];
    if ((zi > pz) !== (zj > pz) && px < ((xj - xi) * (pz - zi)) / (zj - zi) + xi) {
      inside = !inside;
    }
  }
  return inside;
}

function intersectRayExtrudedCollider(
  ox: number,
  oy: number,
  oz: number,
  dx: number,
  dy: number,
  dz: number,
  col: StaticCollider,
  maxDist: number
): { t: number; nx: number; ny: number; nz: number } | null {
  const gy = groundHeightAtXZ(col.x, col.z);
  const minY = gy - 1.2;
  const maxY = gy + (col.height ?? 6.0);

  if (col.kind === 'circle') {
    return intersectRayVerticalCylinder(ox, oy, oz, dx, dy, dz, col.x, col.z, col.radius, minY, maxY, maxDist);
  }
  if (col.kind === 'box') {
    return intersectRayAabb3D(
      ox,
      oy,
      oz,
      dx,
      dy,
      dz,
      col.x - col.halfW,
      col.x + col.halfW,
      minY,
      maxY,
      col.z - col.halfD,
      col.z + col.halfD,
      maxDist
    );
  }

  // Broad-phase bounding sphere check against polygon building
  const rBound = col.radius + 1.0;
  const toCx = col.x - ox;
  const toCz = col.z - oz;
  const proj = toCx * dx + toCz * dz;
  if (proj < -rBound || proj > maxDist + rBound) return null;

  let bestT = Infinity;
  let bNx = 0;
  let bNy = 0;
  let bNz = 0;

  const pts = col.pts;
  const n = pts.length;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const p1x = pts[j][0];
    const p1z = pts[j][1];
    const p2x = pts[i][0];
    const p2z = pts[i][1];
    const ex = p2x - p1x;
    const ez = p2z - p1z;
    const edgeLen = Math.hypot(ex, ez);
    if (edgeLen < 0.05) continue;

    const denom = dx * ez - dz * ex;
    if (Math.abs(denom) < 1e-6) continue;
    const qpx = p1x - ox;
    const qpz = p1z - oz;
    const t = (qpx * ez - qpz * ex) / denom;
    const u = (qpx * dz - qpz * dx) / denom;
    if (t > 0.25 && t < bestT && t <= maxDist && u >= 0 && u <= 1) {
      const hy = oy + dy * t;
      if (hy >= minY && hy <= maxY) {
        // Outward normal facing the ray origin
        let nx = ez / edgeLen;
        let nz = -ex / edgeLen;
        if (nx * dx + nz * dz > 0) {
          nx = -nx;
          nz = -nz;
        }
        bestT = t;
        bNx = nx;
        bNy = 0;
        bNz = nz;
      }
    }
  }

  // Optional roof hit if shooting downward from elevated hill/camera
  if (dy < -1e-5) {
    const tRoof = (maxY - oy) / dy;
    if (tRoof > 0.25 && tRoof < bestT && tRoof <= maxDist) {
      const hx = ox + dx * tRoof;
      const hz = oz + dz * tRoof;
      if (pointInPoly2D(hx, hz, pts)) {
        bestT = tRoof;
        bNx = 0;
        bNy = 1;
        bNz = 0;
      }
    }
  }

  return Number.isFinite(bestT) ? { t: bestT, nx: bNx, ny: bNy, nz: bNz } : null;
}

/**
 * Casts a 3D hit-scan ray against Caldas static buildings/props, vehicles, standing
 * pedestrians, and terrain ground. Returns exact impact position, surface normal,
 * and local vehicle coordinates (when hitting a vehicle) for attached decals.
 */
export function castWeaponRay(
  originX: number,
  originY: number,
  originZ: number,
  dirX: number,
  dirY: number,
  dirZ: number,
  maxDist: number,
  vehicles: ReadonlyArray<Vehicle>,
  peds: ReadonlyArray<Pedestrian>,
  ignoreVehicleId?: string | null
): WeaponRayHit {
  const dirLen = Math.hypot(dirX, dirY, dirZ) || 1;
  const dx = dirX / dirLen;
  const dy = dirY / dirLen;
  const dz = dirZ / dirLen;

  let best: WeaponRayHit = {
    kind: 'none',
    distance: maxDist,
    x: originX + dx * maxDist,
    y: originY + dy * maxDist,
    z: originZ + dz * maxDist,
    nx: -dx,
    ny: -dy,
    nz: -dz,
  };

  // 1. World buildings & static colliders along ray bounding box
  const midX = originX + dx * (maxDist * 0.5);
  const midZ = originZ + dz * (maxDist * 0.5);
  const nearbyCols = queryStaticCollidersNear(midX, midZ, maxDist * 0.55 + 12);
  for (let i = 0; i < nearbyCols.length; i++) {
    const res = intersectRayExtrudedCollider(
      originX,
      originY,
      originZ,
      dx,
      dy,
      dz,
      nearbyCols[i],
      best.distance
    );
    if (res && res.t < best.distance) {
      best = {
        kind: 'building',
        distance: res.t,
        x: originX + dx * res.t,
        y: originY + dy * res.t,
        z: originZ + dz * res.t,
        nx: res.nx,
        ny: res.ny,
        nz: res.nz,
        targetId: nearbyCols[i].id,
      };
    }
  }

  // 2. Terrain ground heightfield march + binary refinement
  const marchStep = 2.5;
  let prevT = 0.25;
  for (let t = 2.5; t <= best.distance; t += marchStep) {
    const gx = originX + dx * t;
    const gyRay = originY + dy * t;
    const gz = originZ + dz * t;
    const terrainY = groundHeightAtXZ(gx, gz) + 0.08;
    if (gyRay <= terrainY) {
      let lo = prevT;
      let hi = t;
      for (let it = 0; it < 5; it++) {
        const mid = (lo + hi) * 0.5;
        const mx = originX + dx * mid;
        const my = originY + dy * mid;
        const mz = originZ + dz * mid;
        if (my <= groundHeightAtXZ(mx, mz) + 0.08) hi = mid;
        else lo = mid;
      }
      if (hi < best.distance) {
        const hx = originX + dx * hi;
        const hy = originY + dy * hi;
        const hz = originZ + dz * hi;
        const hL = groundHeightAtXZ(hx - 0.5, hz);
        const hR = groundHeightAtXZ(hx + 0.5, hz);
        const hD = groundHeightAtXZ(hx, hz - 0.5);
        const hU = groundHeightAtXZ(hx, hz + 0.5);
        const tnx = hL - hR;
        const tny = 1.0;
        const tnz = hD - hU;
        const tLen = Math.hypot(tnx, tny, tnz) || 1;
        best = {
          kind: 'ground',
          distance: hi,
          x: hx,
          y: hy,
          z: hz,
          nx: tnx / tLen,
          ny: tny / tLen,
          nz: tnz / tLen,
        };
      }
      break;
    }
    prevT = t;
  }

  // 3. Vehicles (solid metal armor body + roof, transparent pass-through windows + occupant/rider cylinder)
  for (let i = 0; i < vehicles.length; i++) {
    const v = vehicles[i];
    if (ignoreVehicleId && v.id === ignoreVehicleId) continue;
    const vx = lngToX(v.lng);
    const vz = latToZ(v.lat);
    const vDist = Math.hypot(vx - originX, vz - originZ);
    if (vDist > best.distance + v.lengthM) continue;

    const res = raycastVehicleBallistics(
      originX,
      originY,
      originZ,
      dx,
      dy,
      dz,
      v,
      best.distance,
      v.occupiedBy === 'npc'
    );

    if (res && res.t < best.distance) {
      best = {
        kind: res.hitKind === 'occupant' ? 'occupant' : 'vehicle',
        distance: res.t,
        x: res.x,
        y: res.y,
        z: res.z,
        nx: res.nx,
        ny: res.ny,
        nz: res.nz,
        targetId: v.id,
        isHeadshot: res.isHeadshot,
        throughGlass: res.throughGlass,
        localX: res.localX,
        localY: res.localY,
        localZ: res.localZ,
        localNx: res.localNx,
        localNy: res.localNy,
        localNz: res.localNz,
      };
    }
  }

  // 4. Pedestrians (standing capsules/cylinders)
  for (let i = 0; i < peds.length; i++) {
    const p = peds[i];
    if (p.state === 'ko') continue;
    const px = lngToX(p.lng);
    const pz = latToZ(p.lat);
    if (Math.hypot(px - originX, pz - originZ) > best.distance + 1.5) continue;

    const pgy = groundHeightAtXZ(px, pz) + 0.14;
    const res = intersectRayVerticalCylinder(
      originX,
      originY,
      originZ,
      dx,
      dy,
      dz,
      px,
      pz,
      0.46,
      pgy,
      pgy + 1.72,
      best.distance
    );
    if (res && res.t < best.distance) {
      const hy = originY + dy * res.t;
      best = {
        kind: 'ped',
        distance: res.t,
        x: originX + dx * res.t,
        y: hy,
        z: originZ + dz * res.t,
        nx: res.nx,
        ny: res.ny,
        nz: res.nz,
        targetId: p.id,
        isHeadshot: hy >= pgy + 1.32,
      };
    }
  }

  // 5. Shatterable car glass panes intersected along the ray before the final stopping point
  let brokenGlassHits: BrokenGlassRayHit[] | undefined;
  const glassMaxDist = best.distance + 0.02;
  for (let i = 0; i < vehicles.length; i++) {
    const v = vehicles[i];
    if (v.kind === 'moto') continue;
    if (ignoreVehicleId && v.id === ignoreVehicleId) continue;
    const vx = lngToX(v.lng);
    const vz = latToZ(v.lat);
    const vDist = Math.hypot(vx - originX, vz - originZ);
    if (vDist > glassMaxDist + v.lengthM) continue;

    const wHits = raycastVehicleWindows(originX, originY, originZ, dx, dy, dz, v, glassMaxDist);
    for (let wi = 0; wi < wHits.length; wi++) {
      const wh = wHits[wi];
      if (v.brokenWindows?.[wh.window]) continue;
      if (!brokenGlassHits) brokenGlassHits = [];
      brokenGlassHits.push({
        vehicleId: v.id,
        window: wh.window,
        t: wh.t,
        x: wh.x,
        y: wh.y,
        z: wh.z,
        nx: wh.nx,
        ny: wh.ny,
        nz: wh.nz,
      });
    }
  }
  if (brokenGlassHits) {
    if (brokenGlassHits.length > 1) {
      brokenGlassHits.sort((a, b) => a.t - b.t);
    }
    best.brokenGlassHits = brokenGlassHits;
  }

  return best;
}

export interface WeaponShotOutcome {
  hit: WeaponRayHit;
  hitPed: Pedestrian | null;
  hitVehicle: Vehicle | null;
  pedKilled: boolean;
  alertedPedCount: number;
  wantedTriggered: boolean;
  brokenGlassHits: BrokenGlassRayHit[];
}

export interface WeaponShotDamageOptions {
  isAimed?: boolean;
}

/**
 * Applies damage, vehicle denting, pedestrian panic bubbles, and police wanted alerts
 * resulting from a weapon raycast shot.
 */
export function applyWeaponShotImpact(
  hit: WeaponRayHit,
  shooterOriginX: number,
  shooterOriginZ: number,
  player: PlayerState,
  vehicles: Vehicle[],
  peds: Pedestrian[],
  rng: () => number = Math.random,
  options: WeaponShotDamageOptions = {}
): WeaponShotOutcome {
  let hitPed: Pedestrian | null = null;
  let hitVehicle: Vehicle | null = null;
  let pedKilled = false;
  let alertedPedCount = 0;
  let wantedTriggered = false;
  const shatteredHits: BrokenGlassRayHit[] = [];
  const isAimed = options.isAimed !== false;
  const shotDamage = getWeaponShotDamage(Boolean(hit.isHeadshot), isAimed);

  const shotLat = player.lat;
  const shotLng = player.lng;

  if (hit.brokenGlassHits && hit.brokenGlassHits.length > 0) {
    for (let gi = 0; gi < hit.brokenGlassHits.length; gi++) {
      const gh = hit.brokenGlassHits[gi];
      const veh = vehicles.find((v) => v.id === gh.vehicleId);
      if (!veh || veh.kind === 'moto') continue;
      if (!veh.brokenWindows) {
        veh.brokenWindows = {};
      }
      if (!veh.brokenWindows[gh.window]) {
        veh.brokenWindows[gh.window] = true;
        shatteredHits.push(gh);
        veh.hitFlash = Math.max(veh.hitFlash, 0.55);
        if (veh.occupiedBy === 'npc') {
          veh.aiWaitTimer = 0;
          const fatalDriverShot =
            hit.kind === 'occupant' &&
            hit.targetId === veh.id &&
            (veh.driverHp ?? (veh.kind === 'police' ? 110 : 80)) - shotDamage <= 0;
          if (veh.kind === 'police') {
            veh.sirenOn = true;
            player.policeLethalAuthorized = true;
            triggerCrimeAlert(player, shotLat, shotLng, 2, 2);
          } else {
            if (!fatalDriverShot) {
              veh.speed = Math.min(veh.maxSpeed, Math.max(veh.speed, veh.maxSpeed * 0.72));
            }
            triggerCrimeAlert(player, shotLat, shotLng, 1, 1);
          }
          wantedTriggered = true;
        }
      }
    }
  }

  if (hit.kind === 'ped' && hit.targetId) {
    const ped = peds.find((p) => p.id === hit.targetId) ?? null;
    if (ped) {
      hitPed = ped;
      const dmg = shotDamage;
      const curHp = ped.hp ?? (ped.role === 'police' ? 130 : 100);
      const nextHp = Math.max(0, curHp - dmg);
      ped.hp = nextHp;
      ped.hitFlash = 1;

      if (nextHp <= 0) {
        pedKilled = true;
        ped.state = 'ko';
        ped.koTimer = 45;
        ped.panicTimer = 0;
        ped.combatAggroTimer = 0;
        ped.combatReactionTimer = 0;
        ped.combatApproachSeen = false;
        ped.combatMoveSpeed = 0;
        ped.equippedWeapon = 'unarmed';
        ped.dialogueText = null;
        // Authentic localized bullet ragdoll: headshots whip head back, chest shots fold torso back!
        const bdx = hit.x - shooterOriginX;
        const bdz = hit.z - shooterOriginZ;
        const bLen = Math.hypot(bdx, bdz) || 1;
        const bux = bdx / bLen;
        const buz = bdz / bLen;
        const shotSpd = hit.isHeadshot ? 3.8 : 3.0;
        triggerRagdoll(ped, {
          vx: bux * shotSpd,
          vy: hit.isHeadshot ? 1.25 : 0.75,
          vz: buz * shotSpd,
          spinRate: (rng() - 0.5) * 4.2,
          impactZone: hit.isHeadshot ? 'head' : 'chest',
          impactDirX: bux,
          impactDirY: 0.15,
          impactDirZ: buz,
          impactStrength: hit.isHeadshot ? 5.8 : 4.2,
          startVertY: 0.04,
          holdDurationSec: 999,
          alive: false,
          rng,
        });
      } else if (ped.role === 'police') {
        ped.state = 'combat';
        ped.equippedWeapon = 'pistol';
        ped.panicTimer = 0;
        ped.combatAggroTimer = 30;
        if (!ped.sourceVehicleId) {
          ped.combatReactionTimer = Math.max(ped.combatReactionTimer ?? 0, 0.9 + rng() * 0.3);
        }
        ped.fireCooldown = Math.min(ped.fireCooldown ?? 0.45, 0.45);
        setPedReactionDialogue(
          ped,
          POLICE_SHOT_QUOTES[Math.floor(rng() * POLICE_SHOT_QUOTES.length) % POLICE_SHOT_QUOTES.length],
          'police',
          10,
          1.5
        );
      } else {
        ped.state = 'flee';
        ped.panicTimer = 14;
        ped.panicOriginX = shooterOriginX;
        ped.panicOriginZ = shooterOriginZ;
        setPedReactionDialogue(
          ped,
          PANIC_SHOT_QUOTES[Math.floor(rng() * PANIC_SHOT_QUOTES.length) % PANIC_SHOT_QUOTES.length],
          'danger',
          10,
          1.5
        );
      }

      if (ped.role === 'police') {
        player.policeLethalAuthorized = true;
      }
      const stars = ped.role === 'police' ? 2 : 1;
      triggerCrimeAlert(player, shotLat, shotLng, stars, stars);
      wantedTriggered = true;
    }
  } else if (hit.kind === 'occupant' && hit.targetId) {
    const veh = vehicles.find((v) => v.id === hit.targetId) ?? null;
    if (veh) {
      hitVehicle = veh;
      const dmg = shotDamage;
      const curDriverHp = veh.driverHp ?? (veh.kind === 'police' ? 110 : 80);
      const nextDriverHp = Math.max(0, curDriverHp - dmg);
      veh.driverHp = nextDriverHp;
      veh.hitFlash = 1;
      veh.aiWaitTimer = 0;

      if (nextDriverHp <= 0) {
        pedKilled = true;
        veh.occupiedBy = 'none';
        veh.sirenOn = false;

        const bdx = hit.x - shooterOriginX;
        const bdz = hit.z - shooterOriginZ;
        const bLen = Math.hypot(bdx, bdz) || 1;
        const bux = bdx / bLen;
        const buz = bdz / bLen;
        const vFwdX = Math.cos(veh.heading);
        const vFwdZ = Math.sin(veh.heading);
        const vRightX = -vFwdZ;
        const vRightZ = vFwdX;
        const bulletRightDot = bux * vRightX + buz * vRightZ;
        const leanHint: -1 | 1 = bulletRightDot >= 0 ? 1 : -1;

        triggerDriverlessCoasting(veh, leanHint);

        if (veh.kind === 'moto') {
          veh.driverDead = false;
          const koId = `ped-rider-ko-${veh.id}`;
          const existingIdx = peds.findIndex((p) => p.id === koId);
          if (existingIdx >= 0) peds.splice(existingIdx, 1);
          const sideOffX = vRightX * leanHint * 0.72;
          const sideOffZ = vRightZ * leanHint * 0.72;
          const koLL = clampToBounds(
            metersXZToLatLng(lngToX(veh.lng) + sideOffX, latToZ(veh.lat) + sideOffZ)
          );
          const vehVx = vFwdX * veh.speed + vRightX * veh.lateralSpeed;
          const vehVz = vFwdZ * veh.speed + vRightZ * veh.lateralSpeed;
          const koPed: Pedestrian = {
            id: koId,
            lat: koLL.lat,
            lng: koLL.lng,
            heading: veh.heading,
            speed: Math.hypot(vehVx, vehVz),
            walkSpeed: 1.65,
            shirtColor: '#334155',
            hairColor: '#111827',
            role: 'citizen',
            state: 'ko',
            koTimer: 35,
            walkPhase: 0,
            hitFlash: 1,
            hp: 0,
            maxHp: 80,
            targetNodeId: veh.aiTargetNodeId,
            prevNodeId: veh.aiPrevNodeId,
            dialogueText: null,
            dialogueTimer: 0,
          };
          triggerRagdoll(koPed, {
            vx: vehVx * 0.84 + bux * 3.1,
            vy: 1.75,
            vz: vehVz * 0.84 + buz * 3.1,
            spinRate: leanHint * 3.2 + (rng() - 0.5) * 2.4,
            impactZone: hit.isHeadshot ? 'head' : 'chest',
            impactDirX: bux,
            impactDirY: 0.2,
            impactDirZ: buz,
            impactStrength: 5.2,
            startVertY: Math.max(0.28, (veh.verticalY ?? 0) + 0.26),
            holdDurationSec: 999,
            alive: false,
            fromMotoSeat: true,
            rng,
          });
          peds.push(koPed);
        } else {
          veh.driverDead = true;
        }
      } else if (veh.kind === 'police') {
        veh.sirenOn = true;
      } else {
        veh.speed = Math.min(veh.maxSpeed, Math.max(veh.speed, veh.maxSpeed * 0.78));
      }

      if (veh.kind === 'police') {
        player.policeLethalAuthorized = true;
      }
      const stars = veh.kind === 'police' ? 2 : 1;
      triggerCrimeAlert(player, shotLat, shotLng, stars, stars);
      wantedTriggered = true;
    }
  } else if (hit.kind === 'vehicle' && hit.targetId) {
    const veh = vehicles.find((v) => v.id === hit.targetId) ?? null;
    if (veh) {
      hitVehicle = veh;
      veh.hp = Math.max(0, veh.hp - 16);
      veh.hitFlash = 1;
      if (hit.localX !== undefined) {
        if (hit.localX > veh.lengthM * 0.18) veh.frontDamage = Math.min(1, veh.frontDamage + 0.14);
        else if (hit.localX < -veh.lengthM * 0.18) veh.rearDamage = Math.min(1, veh.rearDamage + 0.14);
        else veh.sideDamage = Math.min(1, veh.sideDamage + 0.14);
      }
      if (veh.occupiedBy === 'npc') {
        veh.aiWaitTimer = 0;
        if (veh.kind === 'police') {
          veh.sirenOn = true;
          player.policeLethalAuthorized = true;
          triggerCrimeAlert(player, shotLat, shotLng, 2, 2);
        } else {
          veh.speed = Math.min(veh.maxSpeed, Math.max(veh.speed, veh.maxSpeed * 0.72));
          triggerCrimeAlert(player, shotLat, shotLng, 1, 1);
        }
        wantedTriggered = true;
      }
    }
  }

  // Gunshot panic wave: nearby witnesses react whether the player hit someone else or fired at nothing nearby
  const panicCenterX = hit.kind !== 'none' ? hit.x : shooterOriginX;
  const panicCenterZ = hit.kind !== 'none' ? hit.z : shooterOriginZ;
  const hearRadiusSq = 18 * 18;
  const losRadiusSq = 30 * 30;
  let witnessSaw = false;

  if (pedKilled) {
    const killX = hit.kind !== 'none' ? hit.x : shooterOriginX;
    const killZ = hit.kind !== 'none' ? hit.z : shooterOriginZ;
    alertedPedCount += triggerWitnessKillPanic(
      killX,
      killZ,
      player,
      peds,
      hitPed?.id ?? null,
      rng
    );
  }

  for (let i = 0; i < peds.length; i++) {
    const p = peds[i];
    if (p.state === 'ko' || (p.hp ?? 100) <= 0 || p === hitPed) continue;
    const px = lngToX(p.lng);
    const pz = latToZ(p.lat);
    const d1Sq = (px - shooterOriginX) ** 2 + (pz - shooterOriginZ) ** 2;
    const d2Sq = (px - panicCenterX) ** 2 + (pz - panicCenterZ) ** 2;
    const minSq = Math.min(d1Sq, d2Sq);
    if (minSq > losRadiusSq) continue;

    if (
      minSq > hearRadiusSq &&
      isLineBlockedByBuildingXZ(px, pz, shooterOriginX, shooterOriginZ) &&
      (hit.kind === 'none' || isLineBlockedByBuildingXZ(px, pz, panicCenterX, panicCenterZ))
    ) {
      continue;
    }

    alertedPedCount++;
    if (p.role === 'police') {
      witnessSaw = true;
      const wasCombat = p.state === 'combat';
      p.state = 'combat';
      p.panicTimer = 0;
      p.combatAggroTimer = 28;
      if (!wasCombat && !p.sourceVehicleId) {
        p.combatReactionTimer = Math.max(p.combatReactionTimer ?? 0, 1.05 + rng() * 0.35);
        p.equippedWeapon = 'unarmed';
      } else {
        p.equippedWeapon = 'pistol';
      }
      p.fireCooldown = Math.min(p.fireCooldown ?? 0.55, 0.55);
      if (!pedKilled || !p.dialogueText || getPedDialogueKind(p) === 'calm') {
        setPedReactionDialogue(
          p,
          POLICE_SHOT_QUOTES[(i + Math.floor(rng() * POLICE_SHOT_QUOTES.length)) % POLICE_SHOT_QUOTES.length],
          'police',
          9,
          1.5
        );
      }
    } else {
      p.state = 'flee';
      p.panicTimer = Math.max(p.panicTimer ?? 0, 10.5);
      p.panicOriginX = shooterOriginX;
      p.panicOriginZ = shooterOriginZ;
      if (!pedKilled && (!p.dialogueText || getPedDialogueKind(p) === 'calm')) {
        setPedReactionDialogue(
          p,
          PANIC_WITNESS_QUOTES[(i + Math.floor(rng() * PANIC_WITNESS_QUOTES.length)) % PANIC_WITNESS_QUOTES.length],
          'danger',
          9,
          1.5
        );
      }
    }
  }

  // Firing near arresting/active police authorizes lethal response
  if (witnessSaw && player.wantedLevel >= 1) {
    player.policeLethalAuthorized = true;
  }

  // Firing in public near witnesses triggers 1 wanted star
  if (!wantedTriggered && witnessSaw && player.wantedLevel === 0) {
    triggerCrimeAlert(player, shotLat, shotLng, 1, 1);
    wantedTriggered = true;
  }

  return {
    hit,
    hitPed,
    hitVehicle,
    pedKilled,
    alertedPedCount,
    wantedTriggered,
    brokenGlassHits: shatteredHits,
  };
}

export interface MeleeAttackOutcome {
  hitPed: Pedestrian | null;
  pedKilled: boolean;
  wantedTriggered: boolean;
}

/**
 * Resolves an unarmed close-quarters punch against the nearest standing pedestrian.
 * Attacking a police pedestrian immediately prompts them to draw their pistol and fire back.
 */
export function applyUnarmedMeleeAttack(
  player: PlayerState,
  peds: Pedestrian[],
  rng: () => number = Math.random
): MeleeAttackOutcome {
  const px = lngToX(player.lng);
  const pz = latToZ(player.lat);
  const fwdX = Math.cos(player.heading);
  const fwdZ = Math.sin(player.heading);

  let bestPed: Pedestrian | null = null;
  let bestScore = Infinity;

  for (let i = 0; i < peds.length; i++) {
    const ped = peds[i];
    if (ped.state === 'ko') continue;
    const dx = lngToX(ped.lng) - px;
    const dz = latToZ(ped.lat) - pz;
    const dist = Math.hypot(dx, dz);
    if (dist > 2.45) continue;
    const dot = dist > 0.05 ? (dx * fwdX + dz * fwdZ) / dist : 1;
    if (dist > 1.25 && dot < 0.15) continue;
    const score = dist - dot * 0.45;
    if (score < bestScore) {
      bestScore = score;
      bestPed = ped;
    }
  }

  if (!bestPed) {
    return { hitPed: null, pedKilled: false, wantedTriggered: false };
  }

  const curHp = bestPed.hp ?? (bestPed.role === 'police' ? 130 : 100);
  const nextHp = Math.max(0, curHp - 28);
  bestPed.hp = nextHp;
  bestPed.hitFlash = 1;

  let pedKilled = false;
  if (nextHp <= 0) {
    pedKilled = true;
    bestPed.state = 'ko';
    bestPed.koTimer = 35;
    bestPed.panicTimer = 0;
    bestPed.combatAggroTimer = 0;
    bestPed.equippedWeapon = 'unarmed';
    bestPed.dialogueText = null;
    triggerRagdoll(bestPed, {
      vx: fwdX * 3.6,
      vy: 1.35,
      vz: fwdZ * 3.6,
      spinRate: (rng() - 0.5) * 3.8,
      impactZone: 'head',
      impactDirX: fwdX,
      impactDirY: 0.2,
      impactDirZ: fwdZ,
      impactStrength: 4.6,
      startVertY: 0.04,
      holdDurationSec: 999,
      alive: false,
      rng,
    });
    triggerWitnessKillPanic(
      lngToX(bestPed.lng),
      latToZ(bestPed.lat),
      player,
      peds,
      bestPed.id,
      rng
    );
  } else if (bestPed.role === 'police') {
    bestPed.state = 'combat';
    bestPed.equippedWeapon = 'pistol';
    bestPed.panicTimer = 0;
    bestPed.combatAggroTimer = 30;
    if (!bestPed.sourceVehicleId) {
      bestPed.combatReactionTimer = Math.max(bestPed.combatReactionTimer ?? 0, 0.9 + rng() * 0.25);
    }
    bestPed.fireCooldown = Math.min(bestPed.fireCooldown ?? 0.42, 0.42);
    setPedReactionDialogue(
      bestPed,
      POLICE_SHOT_QUOTES[Math.floor(rng() * POLICE_SHOT_QUOTES.length) % POLICE_SHOT_QUOTES.length],
      'police',
      9,
      1.5
    );
    player.policeLethalAuthorized = true;
    triggerEuphoriaStumble(bestPed, fwdX * 2.2, fwdZ * 2.2, 0.42);
  } else {
    bestPed.state = 'flee';
    bestPed.panicTimer = 12;
    bestPed.panicOriginX = px;
    bestPed.panicOriginZ = pz;
    setPedReactionDialogue(
      bestPed,
      PANIC_SHOT_QUOTES[Math.floor(rng() * PANIC_SHOT_QUOTES.length) % PANIC_SHOT_QUOTES.length],
      'danger',
      8,
      1.5
    );
    triggerEuphoriaStumble(bestPed, fwdX * 2.8, fwdZ * 2.8, 0.58);
  }

  const stars = bestPed.role === 'police' ? 2 : 1;
  triggerCrimeAlert(player, player.lat, player.lng, stars, stars);

  return {
    hitPed: bestPed,
    pedKilled,
    wantedTriggered: true,
  };
}

export interface ScreenCameraBasis {
  camX: number;
  camY: number;
  camZ: number;
  fwdX: number;
  fwdY: number;
  fwdZ: number;
  rightX: number;
  rightY: number;
  rightZ: number;
  upX: number;
  upY: number;
  upZ: number;
  tanHalfFovY: number;
  aspect: number;
}

export interface HipFireAutoAimTarget {
  ped: Pedestrian;
  targetX: number;
  targetY: number;
  targetZ: number;
  screenCenterDist: number;
  worldDist: number;
}

const _hipAimCandidatesScratch: HipFireAutoAimTarget[] = [];

/**
 * Selects the living, unobstructed NPC closest to the screen center (NDC 0,0)
 * when firing a weapon without aiming down sights (hip-fire auto-aim).
 */
export function findHipFireAutoAimTarget(
  shooterX: number,
  shooterY: number,
  shooterZ: number,
  cam: ScreenCameraBasis,
  peds: ReadonlyArray<Pedestrian>,
  vehicles: ReadonlyArray<Vehicle>,
  maxRangeM = PISTOL_MAX_RANGE_M,
  ignoreVehicleId?: string | null,
  maxScreenRadius = 0.98
): HipFireAutoAimTarget | null {
  _hipAimCandidatesScratch.length = 0;
  const tanY = Math.max(0.1, cam.tanHalfFovY);
  const tanX = tanY * Math.max(0.25, cam.aspect);

  for (let i = 0; i < peds.length; i++) {
    const ped = peds[i];
    if (ped.state === 'ko' || (ped.hp !== undefined && ped.hp <= 0)) continue;

    const px = lngToX(ped.lng);
    const pz = latToZ(ped.lat);
    const pgy = groundHeightAtXZ(px, pz) + 0.14;
    const py = pgy + 1.15;

    const worldDist = Math.hypot(px - shooterX, py - shooterY, pz - shooterZ);
    if (worldDist < 0.35 || worldDist > maxRangeM) continue;

    const cx = px - cam.camX;
    const cy = py - cam.camY;
    const cz = pz - cam.camZ;
    const depth = cx * cam.fwdX + cy * cam.fwdY + cz * cam.fwdZ;
    if (depth <= 0.6) continue;

    const rx = cx * cam.rightX + cy * cam.rightY + cz * cam.rightZ;
    const ry = cx * cam.upX + cy * cam.upY + cz * cam.upZ;
    const ndcX = rx / (depth * tanX);
    const ndcY = ry / (depth * tanY);

    if (Math.abs(ndcX) > maxScreenRadius || Math.abs(ndcY) > maxScreenRadius) continue;

    const screenCenterDist = Math.hypot(ndcX, ndcY);
    _hipAimCandidatesScratch.push({
      ped,
      targetX: px,
      targetY: py,
      targetZ: pz,
      screenCenterDist,
      worldDist,
    });
  }

  if (_hipAimCandidatesScratch.length === 0) return null;

  _hipAimCandidatesScratch.sort((a, b) => {
    const diff = a.screenCenterDist - b.screenCenterDist;
    return Math.abs(diff) > 1e-4 ? diff : a.worldDist - b.worldDist;
  });

  for (let i = 0; i < _hipAimCandidatesScratch.length; i++) {
    const cand = _hipAimCandidatesScratch[i];
    const dirX = cand.targetX - shooterX;
    const dirY = cand.targetY - shooterY;
    const dirZ = cand.targetZ - shooterZ;
    const losHit = castWeaponRay(
      shooterX,
      shooterY,
      shooterZ,
      dirX,
      dirY,
      dirZ,
      Math.min(maxRangeM, cand.worldDist + 1.5),
      vehicles,
      peds,
      ignoreVehicleId
    );
    if (losHit.kind === 'ped' && losHit.targetId === cand.ped.id) {
      return cand;
    }
  }

  return null;
}

export interface HipFireShotResolution {
  hit: WeaponRayHit;
  targetX: number;
  targetY: number;
  targetZ: number;
  usedAutoTarget: boolean;
}

/**
 * Resolves a shot fired without aiming down sights:
 * only locks onto an unobstructed NPC at very close range (<= HIPFIRE_MAX_RANGE_M);
 * otherwise fires strictly straight ahead along `facingHeading`.
 */
export function resolveHipFireShot(
  originX: number,
  originY: number,
  originZ: number,
  facingHeading: number,
  cam: ScreenCameraBasis,
  vehicles: ReadonlyArray<Vehicle>,
  peds: ReadonlyArray<Pedestrian>,
  ignoreVehicleId?: string | null,
  maxLockRangeM = HIPFIRE_MAX_RANGE_M
): HipFireShotResolution {
  const autoTarget = findHipFireAutoAimTarget(
    originX,
    originY,
    originZ,
    cam,
    peds,
    vehicles,
    maxLockRangeM,
    ignoreVehicleId
  );

  if (autoTarget) {
    const hit = castWeaponRay(
      originX,
      originY,
      originZ,
      autoTarget.targetX - originX,
      autoTarget.targetY - originY,
      autoTarget.targetZ - originZ,
      PISTOL_MAX_RANGE_M,
      vehicles,
      peds,
      ignoreVehicleId
    );
    return {
      hit,
      targetX: autoTarget.targetX,
      targetY: autoTarget.targetY,
      targetZ: autoTarget.targetZ,
      usedAutoTarget: true,
    };
  }

  const fwdX = Math.cos(facingHeading);
  const fwdZ = Math.sin(facingHeading);
  const hit = castWeaponRay(
    originX,
    originY,
    originZ,
    fwdX,
    0,
    fwdZ,
    PISTOL_MAX_RANGE_M,
    vehicles,
    peds,
    ignoreVehicleId
  );
  const targetDist = hit.kind === 'none' ? PISTOL_MAX_RANGE_M : Math.max(1.85, hit.distance);
  return {
    hit,
    targetX: originX + fwdX * targetDist,
    targetY: originY,
    targetZ: originZ + fwdZ * targetDist,
    usedAutoTarget: false,
  };
}


