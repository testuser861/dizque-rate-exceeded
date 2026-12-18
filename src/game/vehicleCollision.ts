import type { StaticCollider } from './types';

export interface ObbCollisionResult {
  hit: boolean;
  /** Unit separation normal pointing from A toward B (or from static collider toward vehicle) */
  nx: number;
  nz: number;
  /** Positive overlap penetration depth in meters */
  overlap: number;
  /** Approximate world-space contact point (for lever-arm torque and directional damage) */
  contactX: number;
  contactZ: number;
}

export function createObbCollisionResult(): ObbCollisionResult {
  return { hit: false, nx: 0, nz: 0, overlap: 0, contactX: 0, contactZ: 0 };
}

// Pre-allocated corner sign weights for zero-GC OBB contact manifold sampling
const OBB_CORNER_U = [1, 1, -1, -1];
const OBB_CORNER_V = [-1, 1, 1, -1];

/**
 * Exact 2D Oriented Bounding Box (OBB) vs OBB Separating Axis Theorem (SAT) collision solver.
 * - Zero heap allocations.
 * - Supports optional relative velocity (relVx = vAx - vBx, relVz = vAz - vBz) for accurate
 *   approach-axis recovery on deep high-speed overlaps (prevents narrow-body rear-ends from
 *   ejecting laterally instead of transferring forward momentum).
 */
export function resolveObbVsObbInPlace(
  ax: number,
  az: number,
  aHeading: number,
  aHalfL: number,
  aHalfW: number,
  bx: number,
  bz: number,
  bHeading: number,
  bHalfL: number,
  bHalfW: number,
  out: ObbCollisionResult,
  relVx = 0,
  relVz = 0
): boolean {
  const aFx = Math.cos(aHeading);
  const aFz = Math.sin(aHeading);
  const aRx = -aFz;
  const aRz = aFx;

  const bFx = Math.cos(bHeading);
  const bFz = Math.sin(bHeading);
  const bRx = -bFz;
  const bRz = bFx;

  const dx = bx - ax;
  const dz = bz - az;

  let minOverlap = Infinity;
  let bestNx = 1;
  let bestNz = 0;

  let bestToi = Infinity;
  let toiNx = 1;
  let toiNz = 0;
  let toiOverlap = 0;
  let minAxisClosing = 0;

  // Test all 4 separating axes: A forward, A right, B forward, B right
  for (let axis = 0; axis < 4; axis++) {
    let ux: number;
    let uz: number;
    if (axis === 0) {
      ux = aFx;
      uz = aFz;
    } else if (axis === 1) {
      ux = aRx;
      uz = aRz;
    } else if (axis === 2) {
      ux = bFx;
      uz = bFz;
    } else {
      ux = bRx;
      uz = bRz;
    }

    const rA = Math.abs(aFx * ux + aFz * uz) * aHalfL + Math.abs(aRx * ux + aRz * uz) * aHalfW;
    const rB = Math.abs(bFx * ux + bFz * uz) * bHalfL + Math.abs(bRx * ux + bRz * uz) * bHalfW;
    const centerProj = dx * ux + dz * uz;
    const overlap = rA + rB - Math.abs(centerProj);

    if (overlap <= 0) {
      out.hit = false;
      return false;
    }

    // Orient normal from A toward B
    let nx = ux;
    let nz = uz;
    if (centerProj < 0) {
      nx = -nx;
      nz = -nz;
    } else if (centerProj === 0 && relVx * nx + relVz * nz < 0) {
      nx = -nx;
      nz = -nz;
    }

    const closing = relVx * nx + relVz * nz;

    if (overlap < minOverlap) {
      minOverlap = overlap;
      bestNx = nx;
      bestNz = nz;
      minAxisClosing = closing;
    }

    if (closing > 1.5) {
      const toi = overlap / closing;
      if (toi < bestToi) {
        bestToi = toi;
        toiNx = nx;
        toiNz = nz;
        toiOverlap = overlap;
      }
    }
  }

  // Deep high-speed penetration recovery: if minimum static axis is nearly orthogonal to closing
  // velocity (e.g., narrow vehicle rear-ended deeply), use the minimum time-of-impact approach axis.
  let finalNx = bestNx;
  let finalNz = bestNz;
  let finalOverlap = minOverlap;
  if (minOverlap > 0.45 && bestToi < 0.35 && minAxisClosing < 0.75) {
    finalNx = toiNx;
    finalNz = toiNz;
    finalOverlap = toiOverlap;
  }

  // Exact 2D OBB contact manifold centroid: average all penetrating corners of A inside B and B inside A
  // so corner clips, rear-quarter PIT impacts, and side-door T-bones preserve true lever arms & hit zones.
  let sumX = 0;
  let sumZ = 0;
  let contactCount = 0;
  const tol = 0.04;

  for (let c = 0; c < 4; c++) {
    const px = ax + aFx * (OBB_CORNER_U[c] * aHalfL) + aRx * (OBB_CORNER_V[c] * aHalfW);
    const pz = az + aFz * (OBB_CORNER_U[c] * aHalfL) + aRz * (OBB_CORNER_V[c] * aHalfW);
    const rx = px - bx;
    const rz = pz - bz;
    const lf = rx * bFx + rz * bFz;
    const lr = rx * bRx + rz * bRz;
    if (lf <= bHalfL + tol && lf >= -bHalfL - tol && lr <= bHalfW + tol && lr >= -bHalfW - tol) {
      sumX += px;
      sumZ += pz;
      contactCount++;
    }
  }

  for (let c = 0; c < 4; c++) {
    const px = bx + bFx * (OBB_CORNER_U[c] * bHalfL) + bRx * (OBB_CORNER_V[c] * bHalfW);
    const pz = bz + bFz * (OBB_CORNER_U[c] * bHalfL) + bRz * (OBB_CORNER_V[c] * bHalfW);
    const rx = px - ax;
    const rz = pz - az;
    const lf = rx * aFx + rz * aFz;
    const lr = rx * aRx + rz * aRz;
    if (lf <= aHalfL + tol && lf >= -aHalfL - tol && lr <= aHalfW + tol && lr >= -aHalfW - tol) {
      sumX += px;
      sumZ += pz;
      contactCount++;
    }
  }

  let contactX: number;
  let contactZ: number;
  if (contactCount > 0) {
    contactX = sumX / contactCount;
    contactZ = sumZ / contactCount;
  } else {
    // Crossing-edge ("+" T-bone) fallback: clamp A's center onto B, then clamp that point onto A
    const abF = Math.max(-bHalfL, Math.min(bHalfL, (ax - bx) * bFx + (az - bz) * bFz));
    const abR = Math.max(-bHalfW, Math.min(bHalfW, (ax - bx) * bRx + (az - bz) * bRz));
    const qBx = bx + bFx * abF + bRx * abR;
    const qBz = bz + bFz * abF + bRz * abR;

    const baF = Math.max(-aHalfL, Math.min(aHalfL, (qBx - ax) * aFx + (qBz - az) * aFz));
    const baR = Math.max(-aHalfW, Math.min(aHalfW, (qBx - ax) * aRx + (qBz - az) * aRz));
    const qAx = ax + aFx * baF + aRx * baR;
    const qAz = az + aFz * baF + aRz * baR;

    contactX = (qAx + qBx) * 0.5;
    contactZ = (qAz + qBz) * 0.5;
  }

  out.hit = true;
  out.nx = finalNx;
  out.nz = finalNz;
  out.overlap = finalOverlap;
  out.contactX = contactX;
  out.contactZ = contactZ;
  return true;
}

export function resolveObbVsObb(
  ax: number,
  az: number,
  aHeading: number,
  aHalfL: number,
  aHalfW: number,
  bx: number,
  bz: number,
  bHeading: number,
  bHalfL: number,
  bHalfW: number,
  relVx = 0,
  relVz = 0
): ObbCollisionResult {
  const out = createObbCollisionResult();
  resolveObbVsObbInPlace(
    ax,
    az,
    aHeading,
    aHalfL,
    aHalfW,
    bx,
    bz,
    bHeading,
    bHalfL,
    bHalfW,
    out,
    relVx,
    relVz
  );
  return out;
}

// 12-point vehicle perimeter sampling weights (4 corners + 4 mid-edges + 4 quarter-sides)
const PERIM_U = [1, 1, -1, -1, 1, -1, 0, 0, 0.5, 0.5, -0.5, -0.5];
const PERIM_V = [-1, 1, 1, -1, 0, 0, -1, 1, -1, 1, -1, 1];

/**
 * Exact zero-GC 2D Vehicle OBB vs Static World Collider (`circle`, `box`, `poly`).
 * Returns push-out normal pointing FROM static collider TOWARD vehicle center.
 */
export function resolveObbVsStaticColliderInPlace(
  vx: number,
  vz: number,
  heading: number,
  halfL: number,
  halfW: number,
  col: StaticCollider,
  out: ObbCollisionResult
): boolean {
  const fx = Math.cos(heading);
  const fz = Math.sin(heading);
  const rx = -fz;
  const rz = fx;

  if (col.kind === 'circle') {
    // Transform circle center into OBB local frame
    const relX = col.x - vx;
    const relZ = col.z - vz;
    const localF = relX * fx + relZ * fz;
    const localR = relX * rx + relZ * rz;

    const clampedF = localF < -halfL ? -halfL : localF > halfL ? halfL : localF;
    const clampedR = localR < -halfW ? -halfW : localR > halfW ? halfW : localR;
    const df = localF - clampedF;
    const dr = localR - clampedR;
    const distSq = df * df + dr * dr;
    const r = col.radius;
    if (distSq >= r * r) {
      out.hit = false;
      return false;
    }

    if (distSq > 1e-8) {
      const dist = Math.sqrt(distSq);
      const overlap = r - dist;
      // Normal points from circle toward OBB
      const lnx = -df / dist;
      const lnz = -dr / dist;
      out.hit = true;
      out.nx = fx * lnx + rx * lnz;
      out.nz = fz * lnx + rz * lnz;
      out.overlap = overlap;
      out.contactX = vx + fx * clampedF + rx * clampedR;
      out.contactZ = vz + fz * clampedF + rz * clampedR;
      return true;
    }

    // Circle center is inside OBB: eject along shallowest OBB face
    const penPosF = halfL - localF + r;
    const penNegF = halfL + localF + r;
    const penPosR = halfW - localR + r;
    const penNegR = halfW + localR + r;
    const minPen = Math.min(penPosF, penNegF, penPosR, penNegR);
    let lnx = 0;
    let lnz = 0;
    if (minPen === penPosF) lnx = -1;
    else if (minPen === penNegF) lnx = 1;
    else if (minPen === penPosR) lnz = -1;
    else lnz = 1;

    out.hit = true;
    out.nx = fx * lnx + rx * lnz;
    out.nz = fz * lnx + rz * lnz;
    out.overlap = minPen;
    out.contactX = col.x;
    out.contactZ = col.z;
    return true;
  }

  if (col.kind === 'box') {
    // Box is an axis-aligned OBB (heading = 0): reuse exact OBB-vs-OBB SAT
    const hit = resolveObbVsObbInPlace(
      col.x,
      col.z,
      0,
      col.halfW,
      col.halfD,
      vx,
      vz,
      heading,
      halfL,
      halfW,
      out
    );
    return hit;
  }

  // Polygon building collider: fast bounding circle reject first
  const obbRad = Math.hypot(halfL, halfW);
  const bdx = vx - col.x;
  const bdz = vz - col.z;
  const maxR = col.radius + obbRad;
  if (bdx * bdx + bdz * bdz >= maxR * maxR) {
    out.hit = false;
    return false;
  }

  const pts = col.pts;
  const n = pts.length;
  if (n < 3) {
    out.hit = false;
    return false;
  }

  let deepestPen = 0;
  let bestPushX = 0;
  let bestPushZ = 0;
  let bestContactX = vx;
  let bestContactZ = vz;

  // Phase A: Test 12 vehicle perimeter points against the polygon interior
  for (let s = 0; s < 12; s++) {
    const px = vx + fx * (PERIM_U[s] * halfL) + rx * (PERIM_V[s] * halfW);
    const pz = vz + fz * (PERIM_U[s] * halfL) + rz * (PERIM_V[s] * halfW);

    let inside = false;
    let minEdgeDistSq = Infinity;
    let nearCx = px;
    let nearCz = pz;

    for (let i = 0, j = n - 1; i < n; j = i++) {
      const ax = pts[j][0];
      const az = pts[j][1];
      const bx = pts[i][0];
      const bz = pts[i][1];

      if ((az > pz) !== (bz > pz) && px < ((bx - ax) * (pz - az)) / (bz - az) + ax) {
        inside = !inside;
      }

      const ex = bx - ax;
      const ez = bz - az;
      const lenSq = ex * ex + ez * ez;
      let t = 0;
      if (lenSq > 1e-6) {
        t = ((px - ax) * ex + (pz - az) * ez) / lenSq;
        if (t < 0) t = 0;
        else if (t > 1) t = 1;
      }
      const cx = ax + t * ex;
      const cz = az + t * ez;
      const edx = px - cx;
      const edz = pz - cz;
      const dSq = edx * edx + edz * edz;
      if (dSq < minEdgeDistSq) {
        minEdgeDistSq = dSq;
        nearCx = cx;
        nearCz = cz;
      }
    }

    if (inside) {
      const pen = Math.sqrt(minEdgeDistSq) + 0.02;
      if (pen > deepestPen) {
        deepestPen = pen;
        const pvx = nearCx - px;
        const pvz = nearCz - pz;
        const pLen = Math.hypot(pvx, pvz);
        if (pLen > 1e-5) {
          bestPushX = pvx / pLen;
          bestPushZ = pvz / pLen;
        } else {
          const outLen = Math.hypot(vx - col.x, vz - col.z) || 1;
          bestPushX = (vx - col.x) / outLen;
          bestPushZ = (vz - col.z) / outLen;
        }
        bestContactX = nearCx;
        bestContactZ = nearCz;
      }
    }
  }

  // Phase B: Test polygon vertices inside the vehicle OBB (catches sharp building corners poking side doors)
  for (let i = 0; i < n; i++) {
    const wx = pts[i][0] - vx;
    const wz = pts[i][1] - vz;
    const localF = wx * fx + wz * fz;
    const localR = wx * rx + wz * rz;
    if (Math.abs(localF) < halfL && Math.abs(localR) < halfW) {
      const penF = halfL - Math.abs(localF);
      const penR = halfW - Math.abs(localR);
      if (penR <= penF) {
        const pen = penR + 0.02;
        if (pen > deepestPen) {
          deepestPen = pen;
          const sign = localR >= 0 ? -1 : 1;
          bestPushX = rx * sign;
          bestPushZ = rz * sign;
          bestContactX = pts[i][0];
          bestContactZ = pts[i][1];
        }
      } else {
        const pen = penF + 0.02;
        if (pen > deepestPen) {
          deepestPen = pen;
          const sign = localF >= 0 ? -1 : 1;
          bestPushX = fx * sign;
          bestPushZ = fz * sign;
          bestContactX = pts[i][0];
          bestContactZ = pts[i][1];
        }
      }
    }
  }

  if (deepestPen <= 0) {
    out.hit = false;
    return false;
  }

  out.hit = true;
  out.nx = bestPushX;
  out.nz = bestPushZ;
  out.overlap = deepestPen;
  out.contactX = bestContactX;
  out.contactZ = bestContactZ;
  return true;
}

export function resolveObbVsStaticCollider(
  vx: number,
  vz: number,
  heading: number,
  halfL: number,
  halfW: number,
  col: StaticCollider
): ObbCollisionResult {
  const out = createObbCollisionResult();
  resolveObbVsStaticColliderInPlace(vx, vz, heading, halfL, halfW, col, out);
  return out;
}
