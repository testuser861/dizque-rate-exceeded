export type OutdoorEnvMode = 'day' | 'night';

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp01((x - edge0) / Math.max(1e-6, edge1 - edge0));
  return t * t * (3 - 2 * t);
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/**
 * Pure HDR radiance sampler for the procedural Andean outdoor environment cubemap.
 * Matches the GLSL environment shader in `environmentCubemap3d.ts` so reflection
 * brightness, sun/moon specular hotspots, mountain horizon band, and ground occlusion
 * can be deterministically verified in unit tests.
 */
export function sampleOutdoorEnvHdr(
  dx: number,
  dy: number,
  dz: number,
  mode: OutdoorEnvMode
): [number, number, number] {
  const len = Math.hypot(dx, dy, dz) || 1;
  const x = dx / len;
  const y = dy / len;
  const z = dz / len;

  const az = Math.atan2(z, x);
  const ridge =
    0.095 +
    0.032 * Math.sin(az * 5.0 + 0.4) +
    0.016 * Math.cos(az * 11.0 - 0.5) +
    0.009 * Math.sin(az * 17.0 + 1.2);

  if (mode === 'day') {
    const skyT = Math.pow(clamp01(y), 0.58);
    // Natural Andean cerulean zenith -> luminous misty horizon
    let r = lerp(0.84, 0.22, skyT);
    let g = lerp(0.91, 0.47, skyT);
    let b = lerp(0.96, 0.84, skyT);

    // Subtle warm sunlit horizon haze near sun azimuth (+X/+Z)
    const sx = 0.54;
    const sy = 0.68;
    const sz = 0.49;
    const sLen = Math.hypot(sx, sy, sz);
    const sunDot = Math.max(0, (x * sx + y * sy + z * sz) / sLen);
    const sunAureole = Math.pow(sunDot, 12) * 0.42 + Math.pow(sunDot, 120) * 5.2;
    r += sunAureole * 1.0;
    g += sunAureole * 0.91;
    b += sunAureole * 0.74;

    // Aburra cordillera mountain band between horizon and low sky
    if (y < ridge) {
      const mtnMask = 1 - smoothstep(ridge - 0.03, ridge, y);
      const mtnShade = clamp01((y + 0.02) / Math.max(0.05, ridge));
      const mtnR = lerp(0.09, 0.19, mtnShade);
      const mtnG = lerp(0.13, 0.27, mtnShade);
      const mtnB = lerp(0.10, 0.20, mtnShade);
      r = lerp(r, mtnR, mtnMask);
      g = lerp(g, mtnG, mtnMask);
      b = lerp(b, mtnB, mtnMask);
    }

    // Ground hemisphere: natural shaded valley soil/asphalt (breaks studio-white bounce)
    if (y < 0.02) {
      const gndMask = 1 - smoothstep(-0.14, 0.02, y);
      const nadirT = clamp01(-y);
      const gndR = lerp(0.14, 0.055, nadirT);
      const gndG = lerp(0.145, 0.058, nadirT);
      const gndB = lerp(0.13, 0.052, nadirT);
      r = lerp(r, gndR, gndMask);
      g = lerp(g, gndG, gndMask);
      b = lerp(b, gndB, gndMask);
    }

    return [r, g, b];
  }

  // Night mode: luminous moonlit indigo sky + soft valley city bounce + clear lunar glint
  const skyT = Math.pow(clamp01(y), 0.6);
  let r = lerp(0.26, 0.055, skyT);
  let g = lerp(0.38, 0.105, skyT);
  let b = lerp(0.62, 0.20, skyT);

  const mx = -0.46;
  const my = 0.72;
  const mz = -0.52;
  const mLen = Math.hypot(mx, my, mz);
  const moonDot = Math.max(0, (x * mx + y * my + z * mz) / mLen);
  const moonGlow = Math.pow(moonDot, 16) * 0.42 + Math.pow(moonDot, 140) * 2.6;
  r += moonGlow * 0.76;
  g += moonGlow * 0.87;
  b += moonGlow * 1.0;

  if (y < ridge) {
    const mtnMask = 1 - smoothstep(ridge - 0.03, ridge, y);
    r = lerp(r, 0.08, mtnMask);
    g = lerp(g, 0.12, mtnMask);
    b = lerp(b, 0.19, mtnMask);
  }

  if (y < 0.02) {
    const gndMask = 1 - smoothstep(-0.14, 0.02, y);
    r = lerp(r, 0.075, gndMask);
    g = lerp(g, 0.095, gndMask);
    b = lerp(b, 0.145, gndMask);
  }

  return [r, g, b];
}
