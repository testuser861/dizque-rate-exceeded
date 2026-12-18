import { groundHeightAtXZ, latToZ, lngToX } from './geo';
import type { Vehicle, VehicleKind } from './types';

export interface VehicleCabinBallisticSpec {
  beltY: number;
  roofY: number;
  cabBackX: number;
  cabFrontX: number;
  roofBackX: number;
  roofFrontX: number;
  halfCabW: number;
  seatX: number;
  seatY: number;
  seatZ: number;
  riderMinY: number;
  riderMaxY: number;
  headshotY: number;
  riderRadius: number;
}

export function getVehicleCabinBallisticSpec(kind: VehicleKind): VehicleCabinBallisticSpec {
  if (kind === 'moto') {
    return {
      beltY: 0.9,
      roofY: 0.9,
      cabBackX: -0.6,
      cabFrontX: 0.4,
      roofBackX: -0.2,
      roofFrontX: 0.2,
      halfCabW: 0.36,
      seatX: -0.18,
      seatY: 0.74,
      seatZ: 0,
      riderMinY: 0.86,
      riderMaxY: 1.66,
      headshotY: 1.38,
      riderRadius: 0.36,
    };
  }
  if (kind === 'chiva') {
    return {
      beltY: 1.44,
      roofY: 2.48,
      cabBackX: -3.32,
      cabFrontX: 3.28,
      roofBackX: -3.28,
      roofFrontX: 3.06,
      halfCabW: 1.09,
      seatX: 2.25,
      seatY: 1.24,
      seatZ: -0.58,
      riderMinY: 1.4,
      riderMaxY: 2.16,
      headshotY: 1.84,
      riderRadius: 0.35,
    };
  }
  if (kind === 'suv') {
    return {
      beltY: 1.12,
      roofY: 1.86,
      cabBackX: -2.02,
      cabFrontX: 1.14,
      roofBackX: -1.84,
      roofFrontX: 0.64,
      halfCabW: 0.88,
      seatX: -0.08,
      seatY: 0.72,
      seatZ: -0.38,
      riderMinY: 1.06,
      riderMaxY: 1.64,
      headshotY: 1.32,
      riderRadius: 0.34,
    };
  }
  // sedan, taxi, police
  return {
    beltY: 0.96,
    roofY: 1.64,
    cabBackX: -1.26,
    cabFrontX: 1.06,
    roofBackX: -0.84,
    roofFrontX: 0.5,
    halfCabW: 0.81,
    seatX: -0.14,
    seatY: 0.56,
    seatZ: -0.36,
    riderMinY: 0.91,
    riderMaxY: 1.48,
    headshotY: 1.16,
    riderRadius: 0.34,
  };
}

export function intersectRayAabb3D(
  ox: number,
  oy: number,
  oz: number,
  dx: number,
  dy: number,
  dz: number,
  minX: number,
  maxX: number,
  minY: number,
  maxY: number,
  minZ: number,
  maxZ: number,
  maxDist: number
): { t: number; nx: number; ny: number; nz: number } | null {
  let tMin = 0.25;
  let tMax = maxDist;
  let hitNx = 0;
  let hitNy = 0;
  let hitNz = 0;

  const checkAxis = (
    o: number,
    d: number,
    bMin: number,
    bMax: number,
    ax: number,
    ay: number,
    az: number
  ): boolean => {
    if (Math.abs(d) < 1e-7) {
      return o >= bMin && o <= bMax;
    }
    const inv = 1 / d;
    let t1 = (bMin - o) * inv;
    let t2 = (bMax - o) * inv;
    let sign = -1;
    if (t1 > t2) {
      const tmp = t1;
      t1 = t2;
      t2 = tmp;
      sign = 1;
    }
    if (t1 > tMin) {
      tMin = t1;
      hitNx = ax * sign;
      hitNy = ay * sign;
      hitNz = az * sign;
    }
    if (t2 < tMax) {
      tMax = t2;
    }
    return tMin <= tMax;
  };

  if (!checkAxis(ox, dx, minX, maxX, 1, 0, 0)) return null;
  if (!checkAxis(oy, dy, minY, maxY, 0, 1, 0)) return null;
  if (!checkAxis(oz, dz, minZ, maxZ, 0, 0, 1)) return null;

  if (tMin <= 0.25 || tMin > maxDist) return null;
  return { t: tMin, nx: hitNx, ny: hitNy, nz: hitNz };
}

export function intersectRayVerticalCylinder(
  ox: number,
  oy: number,
  oz: number,
  dx: number,
  dy: number,
  dz: number,
  cx: number,
  cz: number,
  radius: number,
  minY: number,
  maxY: number,
  maxDist: number
): { t: number; nx: number; ny: number; nz: number } | null {
  const fx = ox - cx;
  const fz = oz - cz;
  const a = dx * dx + dz * dz;
  let bestT = Infinity;
  let bNx = 0;
  let bNy = 0;
  let bNz = 0;

  if (a > 1e-7) {
    const b = 2 * (fx * dx + fz * dz);
    const c = fx * fx + fz * fz - radius * radius;
    const disc = b * b - 4 * a * c;
    if (disc >= 0) {
      const sqrtD = Math.sqrt(disc);
      const t = (-b - sqrtD) / (2 * a);
      if (t > 0.25 && t <= maxDist) {
        const hy = oy + dy * t;
        if (hy >= minY && hy <= maxY) {
          const hx = ox + dx * t;
          const hz = oz + dz * t;
          const invR = 1 / Math.max(0.001, Math.hypot(hx - cx, hz - cz));
          bestT = t;
          bNx = (hx - cx) * invR;
          bNy = 0;
          bNz = (hz - cz) * invR;
        }
      }
    }
  }

  // Top cap intersection
  if (dy < -1e-5) {
    const tTop = (maxY - oy) / dy;
    if (tTop > 0.25 && tTop < bestT && tTop <= maxDist) {
      const hx = ox + dx * tTop - cx;
      const hz = oz + dz * tTop - cz;
      if (hx * hx + hz * hz <= radius * radius) {
        bestT = tTop;
        bNx = 0;
        bNy = 1;
        bNz = 0;
      }
    }
  }

  return Number.isFinite(bestT) ? { t: bestT, nx: bNx, ny: bNy, nz: bNz } : null;
}

export interface VehicleBallisticHit {
  hitKind: 'body' | 'occupant';
  t: number;
  x: number;
  y: number;
  z: number;
  nx: number;
  ny: number;
  nz: number;
  localX: number;
  localY: number;
  localZ: number;
  localNx: number;
  localNy: number;
  localNz: number;
  isHeadshot: boolean;
  throughGlass: boolean;
}

/**
 * Tests a 3D ray against a vehicle's opaque armor hull (lower body + roof) AND its
 * cabin window pass-through zone + seated driver / exposed moto rider silhouette.
 * Bullets striking lower doors/hood/trunk/roof hit 'body' and shield the occupant;
 * bullets entering through cabin glass or aimed at a moto rider hit 'occupant';
 * bullets passing through empty windows return null so the ray continues through the glass.
 */
export function raycastVehicleBallistics(
  ox: number,
  oy: number,
  oz: number,
  dx: number,
  dy: number,
  dz: number,
  v: Vehicle,
  maxDist: number,
  checkOccupant: boolean
): VehicleBallisticHit | null {
  const vx = lngToX(v.lng);
  const vz = latToZ(v.lat);
  const vgy = groundHeightAtXZ(vx, vz) + 0.14;
  const cosH = Math.cos(v.heading);
  const sinH = Math.sin(v.heading);

  const rx0 = ox - vx;
  const ry0 = oy - vgy;
  const rz0 = oz - vz;
  const lOx = rx0 * cosH + rz0 * sinH;
  const lOz = -rx0 * sinH + rz0 * cosH;
  const lDx = dx * cosH + dz * sinH;
  const lDz = -dx * sinH + dz * cosH;

  const spec = getVehicleCabinBallisticSpec(v.kind);
  let bestBody: { t: number; nx: number; ny: number; nz: number } | null = null;

  // 1. Solid lower chassis bodywork (hood, trunk, doors below window beltline, moto frame)
  const bodyHalfW = v.kind === 'moto' ? v.widthM * 0.46 : v.widthM * 0.5;
  const lowerRes = intersectRayAabb3D(
    lOx,
    ry0,
    lOz,
    lDx,
    dy,
    lDz,
    -v.lengthM * 0.5,
    v.lengthM * 0.5,
    0.16,
    spec.beltY,
    -bodyHalfW,
    bodyHalfW,
    maxDist
  );
  if (lowerRes) {
    bestBody = lowerRes;
  }

  // 2. Solid roof cap on enclosed vehicles (cabin window zone between beltY and roofY-0.08 lets bullets pass)
  if (v.kind !== 'moto') {
    const roofRes = intersectRayAabb3D(
      lOx,
      ry0,
      lOz,
      lDx,
      dy,
      lDz,
      spec.roofBackX,
      spec.roofFrontX,
      spec.roofY - 0.08,
      spec.roofY + 0.04,
      -spec.halfCabW,
      spec.halfCabW,
      bestBody ? bestBody.t : maxDist
    );
    if (roofRes && (!bestBody || roofRes.t < bestBody.t)) {
      bestBody = roofRes;
    }
  }

  // 3. Occupant inside cabin (exposed behind windows in cars, completely exposed on moto)
  let bestOccupant: { t: number; nx: number; ny: number; nz: number } | null = null;
  if (checkOccupant) {
    const occLimit = bestBody ? bestBody.t : maxDist;
    bestOccupant = intersectRayVerticalCylinder(
      lOx,
      ry0,
      lOz,
      lDx,
      dy,
      lDz,
      spec.seatX,
      spec.seatZ,
      spec.riderRadius,
      spec.riderMinY,
      spec.riderMaxY,
      occLimit
    );
  }

  if (bestOccupant && (!bestBody || bestOccupant.t < bestBody.t)) {
    const t = bestOccupant.t;
    const lx = lOx + lDx * t;
    const ly = ry0 + dy * t;
    const lz = lOz + lDz * t;
    const worldNx = bestOccupant.nx * cosH - bestOccupant.nz * sinH;
    const worldNz = bestOccupant.nx * sinH + bestOccupant.nz * cosH;
    return {
      hitKind: 'occupant',
      t,
      x: ox + dx * t,
      y: oy + dy * t,
      z: oz + dz * t,
      nx: worldNx,
      ny: bestOccupant.ny,
      nz: worldNz,
      localX: lx,
      localY: ly,
      localZ: lz,
      localNx: bestOccupant.nx,
      localNy: bestOccupant.ny,
      localNz: bestOccupant.nz,
      isHeadshot: ly >= spec.headshotY,
      throughGlass: v.kind !== 'moto',
    };
  }

  if (bestBody) {
    const t = bestBody.t;
    const lx = lOx + lDx * t;
    const ly = ry0 + dy * t;
    const lz = lOz + lDz * t;
    const worldNx = bestBody.nx * cosH - bestBody.nz * sinH;
    const worldNz = bestBody.nx * sinH + bestBody.nz * cosH;
    return {
      hitKind: 'body',
      t,
      x: ox + dx * t,
      y: oy + dy * t,
      z: oz + dz * t,
      nx: worldNx,
      ny: bestBody.ny,
      nz: worldNz,
      localX: lx,
      localY: ly,
      localZ: lz,
      localNx: bestBody.nx,
      localNy: bestBody.ny,
      localNz: bestBody.nz,
      isHeadshot: false,
      throughGlass: false,
    };
  }

  return null;
}

export type VehicleWindowZone = 'front' | 'rear' | 'left' | 'right';

export interface VehicleWindowHit {
  window: VehicleWindowZone;
  t: number;
  x: number;
  y: number;
  z: number;
  nx: number;
  ny: number;
  nz: number;
}

/**
 * Intersects a 3D ray against an enclosed vehicle's 4 glass window planes
 * (windshield, rear window, left door/quarter glass, right side glass) up to `maxDist`.
 * Returns hits sorted closest-first so bullets can shatter entry/exit glass without
 * stopping penetration, while respecting bodywork/occupant occlusion via `maxDist`.
 */
export function raycastVehicleWindows(
  ox: number,
  oy: number,
  oz: number,
  dx: number,
  dy: number,
  dz: number,
  v: Vehicle,
  maxDist: number
): VehicleWindowHit[] {
  if (v.kind === 'moto') return [];

  const vx = lngToX(v.lng);
  const vz = latToZ(v.lat);
  const vgy = groundHeightAtXZ(vx, vz) + 0.14;
  const cosH = Math.cos(v.heading);
  const sinH = Math.sin(v.heading);

  const rx0 = ox - vx;
  const ry0 = oy - vgy;
  const rz0 = oz - vz;
  const lOx = rx0 * cosH + rz0 * sinH;
  const lOz = -rx0 * sinH + rz0 * cosH;
  const lDx = dx * cosH + dz * sinH;
  const lDz = -dx * sinH + dz * cosH;

  const spec = getVehicleCabinBallisticSpec(v.kind);
  const hits: VehicleWindowHit[] = [];

  const pushHit = (
    window: VehicleWindowZone,
    t: number,
    lnx: number,
    lny: number,
    lnz: number
  ) => {
    const nLen = Math.hypot(lnx, lny, lnz) || 1;
    const ux = lnx / nLen;
    const uy = lny / nLen;
    const uz = lnz / nLen;
    // Ensure normal faces back toward incoming ray
    const dot = ux * lDx + uy * dy + uz * lDz;
    const sign = dot > 0 ? -1 : 1;
    const worldNx = (ux * cosH - uz * sinH) * sign;
    const worldNz = (ux * sinH + uz * cosH) * sign;
    hits.push({
      window,
      t,
      x: ox + dx * t,
      y: oy + dy * t,
      z: oz + dz * t,
      nx: worldNx,
      ny: uy * sign,
      nz: worldNz,
    });
  };

  // Front windshield sloped plane from (cabFrontX, beltY) to (roofFrontX, roofY)
  const fx = spec.roofFrontX - spec.cabFrontX;
  const fy = spec.roofY - spec.beltY;
  const fDenom = lDx * fy - dy * fx;
  if (Math.abs(fDenom) > 1e-6) {
    const t = ((spec.cabFrontX - lOx) * fy - (spec.beltY - ry0) * fx) / fDenom;
    if (t > 0.25 && t <= maxDist) {
      const hy = ry0 + dy * t;
      const hz = lOz + lDz * t;
      if (hy >= spec.beltY - 0.04 && hy <= spec.roofY - 0.02 && Math.abs(hz) <= spec.halfCabW - 0.02) {
        pushHit('front', t, fy, -fx, 0);
      }
    }
  }

  // Rear windshield sloped plane from (cabBackX, beltY) to (roofBackX, roofY)
  const bx = spec.roofBackX - spec.cabBackX;
  const by = spec.roofY - spec.beltY;
  const bDenom = lDx * by - dy * bx;
  if (Math.abs(bDenom) > 1e-6) {
    const t = ((spec.cabBackX - lOx) * by - (spec.beltY - ry0) * bx) / bDenom;
    if (t > 0.25 && t <= maxDist) {
      const hy = ry0 + dy * t;
      const hz = lOz + lDz * t;
      if (hy >= spec.beltY - 0.04 && hy <= spec.roofY - 0.02 && Math.abs(hz) <= spec.halfCabW - 0.02) {
        pushHit('rear', t, -by, bx, 0);
      }
    }
  }

  // Left (-Z) and Right (+Z) side cabin glass planes
  if (Math.abs(lDz) > 1e-6) {
    const hSpan = Math.max(0.1, spec.roofY - spec.beltY);
    for (let s = -1; s <= 1; s += 2) {
      const planeZ = s * spec.halfCabW;
      const t = (planeZ - lOz) / lDz;
      if (t > 0.25 && t <= maxDist) {
        const hx = lOx + lDx * t;
        const hy = ry0 + dy * t;
        if (hy >= spec.beltY - 0.03 && hy <= spec.roofY - 0.03) {
          const uY = Math.max(0, Math.min(1, (hy - spec.beltY) / hSpan));
          const minX = spec.cabBackX + (spec.roofBackX - spec.cabBackX) * uY;
          const maxX = spec.cabFrontX + (spec.roofFrontX - spec.cabFrontX) * uY;
          if (hx >= minX + 0.02 && hx <= maxX - 0.02) {
            pushHit(s < 0 ? 'left' : 'right', t, 0, 0, s);
          }
        }
      }
    }
  }

  if (hits.length > 1) {
    hits.sort((a, b) => a.t - b.t);
  }
  return hits;
}

