import {
  REAL_BUILDING_POLYS,
  REAL_CALDAS_BOUNDS_XZ,
  REAL_GREEN_AREAS,
  REAL_ROAD_WAYS,
  REAL_WATERWAYS,
} from './caldasRealMapData';
import { groundHeightAtXZ } from './geo';

export type OfflineMapTheme = 'tactical' | 'topo';

export const ATLAS_SIZE = 2048;
export const ATLAS_MIN_X = REAL_CALDAS_BOUNDS_XZ.minX - 20;
export const ATLAS_MAX_X = REAL_CALDAS_BOUNDS_XZ.maxX + 20;
export const ATLAS_MIN_Z = REAL_CALDAS_BOUNDS_XZ.minZ - 20;
export const ATLAS_MAX_Z = REAL_CALDAS_BOUNDS_XZ.maxZ + 20;
export const ATLAS_SPAN_X = ATLAS_MAX_X - ATLAS_MIN_X;
export const ATLAS_SPAN_Z = ATLAS_MAX_Z - ATLAS_MIN_Z;
export const ATLAS_PX_PER_M = ATLAS_SIZE / Math.max(ATLAS_SPAN_X, ATLAS_SPAN_Z);

export function worldXZToAtlasPx(x: number, z: number): { px: number; py: number } {
  return {
    px: (x - ATLAS_MIN_X) * ATLAS_PX_PER_M,
    py: (z - ATLAS_MIN_Z) * ATLAS_PX_PER_M,
  };
}

const atlasCache: Partial<Record<OfflineMapTheme, HTMLCanvasElement>> = {};

interface PaletteSpec {
  bg: string;
  contour: string;
  parkFill: string;
  parkStroke: string;
  plazaFill: string;
  plazaStroke: string;
  pitchFill: string;
  pitchStroke: string;
  waterFill: string;
  waterBank: string;
  bldgFill: string;
  bldgBrick: string;
  bldgModern: string;
  bldgLandmark: string;
  bldgStroke: string;
  bldgLandmarkStroke: string;
  roadCasing: string;
  roadTrunk: string;
  roadPrimary: string;
  roadTertiary: string;
  roadResidential: string;
  roadService: string;
  roadPed: string;
  streetLabel: string;
  streetLabelHalo: string;
  districtLabel: string;
}

const PALETTES: Record<OfflineMapTheme, PaletteSpec> = {
  tactical: {
    bg: '#131922',
    contour: 'rgba(148, 163, 184, 0.055)',
    parkFill: '#1b3429',
    parkStroke: '#29503d',
    plazaFill: '#252e3a',
    plazaStroke: '#3e4c60',
    pitchFill: '#1a4231',
    pitchStroke: '#2f6d52',
    waterFill: '#10445c',
    waterBank: '#0b2535',
    bldgFill: '#2c3747',
    bldgBrick: '#2e394a',
    bldgModern: '#364357',
    bldgLandmark: '#4b4538',
    bldgStroke: '#415068',
    bldgLandmarkStroke: '#c9973b',
    roadCasing: '#0a0e14',
    roadTrunk: '#d99a32',
    roadPrimary: '#d7e0ec',
    roadTertiary: '#a5b3c6',
    roadResidential: '#6c7b92',
    roadService: '#49566a',
    roadPed: '#3c485a',
    streetLabel: 'rgba(226, 232, 240, 0.78)',
    streetLabelHalo: 'rgba(10, 14, 20, 0.92)',
    districtLabel: 'rgba(248, 250, 252, 0.22)',
  },
  topo: {
    bg: '#2c3d2d',
    contour: 'rgba(255, 250, 235, 0.08)',
    parkFill: '#3b643b',
    parkStroke: '#50814f',
    plazaFill: '#7f786c',
    plazaStroke: '#a09788',
    pitchFill: '#2f7a49',
    pitchStroke: '#4aa366',
    waterFill: '#186a87',
    waterBank: '#4f5d52',
    bldgFill: '#8b4632',
    bldgBrick: '#9d4f38',
    bldgModern: '#738294',
    bldgLandmark: '#c9973b',
    bldgStroke: '#35221a',
    bldgLandmarkStroke: '#fde68a',
    roadCasing: '#1b1f24',
    roadTrunk: '#e0a43b',
    roadPrimary: '#4d5561',
    roadTertiary: '#424a56',
    roadResidential: '#38404b',
    roadService: '#313842',
    roadPed: '#68645c',
    streetLabel: 'rgba(254, 249, 235, 0.9)',
    streetLabelHalo: 'rgba(15, 23, 42, 0.9)',
    districtLabel: 'rgba(255, 250, 235, 0.34)',
  },
};

function tracePolygon(ctx: CanvasRenderingContext2D, flat: number[]): void {
  if (flat.length < 6) return;
  const p0 = worldXZToAtlasPx(flat[0], flat[1]);
  ctx.beginPath();
  ctx.moveTo(p0.px, p0.py);
  for (let i = 2; i < flat.length; i += 2) {
    const p = worldXZToAtlasPx(flat[i], flat[i + 1]);
    ctx.lineTo(p.px, p.py);
  }
  ctx.closePath();
}

function tracePolyline(ctx: CanvasRenderingContext2D, flat: number[]): void {
  if (flat.length < 4) return;
  const p0 = worldXZToAtlasPx(flat[0], flat[1]);
  ctx.beginPath();
  ctx.moveTo(p0.px, p0.py);
  for (let i = 2; i < flat.length; i += 2) {
    const p = worldXZToAtlasPx(flat[i], flat[i + 1]);
    ctx.lineTo(p.px, p.py);
  }
}

/**
 * Generates and caches a crisp 2048x2048 100% offline 1:1 Caldas vector atlas
 * matching every single 3D building polygon, street curve, park, and river 1:1.
 */
export function getOfflineCaldasAtlas(theme: OfflineMapTheme): HTMLCanvasElement {
  const existing = atlasCache[theme];
  if (existing) return existing;

  const canvas = document.createElement('canvas');
  canvas.width = ATLAS_SIZE;
  canvas.height = ATLAS_SIZE;
  const ctx = canvas.getContext('2d')!;
  const pal = PALETTES[theme];

  // 1. Base terrain background
  ctx.fillStyle = pal.bg;
  ctx.fillRect(0, 0, ATLAS_SIZE, ATLAS_SIZE);

  // Subtle topographic contour shading bands matching groundHeightAtXZ
  const step = 32;
  ctx.strokeStyle = pal.contour;
  ctx.lineWidth = 1.2;
  for (let py = 0; py < ATLAS_SIZE; py += step) {
    const wz = ATLAS_MIN_Z + py / ATLAS_PX_PER_M;
    for (let px = 0; px < ATLAS_SIZE; px += step) {
      const wx = ATLAS_MIN_X + px / ATLAS_PX_PER_M;
      const h = groundHeightAtXZ(wx, wz);
      const band = Math.floor(h / 3.5);
      const hR = groundHeightAtXZ(wx + step / ATLAS_PX_PER_M, wz);
      const hD = groundHeightAtXZ(wx, wz + step / ATLAS_PX_PER_M);
      if (Math.floor(hR / 3.5) !== band) {
        ctx.beginPath();
        ctx.moveTo(px + step, py);
        ctx.lineTo(px + step, py + step);
        ctx.stroke();
      }
      if (Math.floor(hD / 3.5) !== band) {
        ctx.beginPath();
        ctx.moveTo(px, py + step);
        ctx.lineTo(px + step, py + step);
        ctx.stroke();
      }
    }
  }

  // 2. Real parks, sports fields & plazas (47 real Caldas polygons)
  for (let i = 0; i < REAL_GREEN_AREAS.length; i++) {
    const [kind, , flat] = REAL_GREEN_AREAS[i];
    tracePolygon(ctx, flat);
    ctx.fillStyle = kind === 0 ? pal.plazaFill : kind === 2 ? pal.pitchFill : pal.parkFill;
    ctx.fill();
    ctx.strokeStyle = kind === 0 ? pal.plazaStroke : kind === 2 ? pal.pitchStroke : pal.parkStroke;
    ctx.lineWidth = 1.6;
    ctx.stroke();
  }

  // 3. Real waterways (Río Medellín, Quebrada La Valeria, Quebrada La Corralita)
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (let i = 0; i < REAL_WATERWAYS.length; i++) {
    const [w, , flat] = REAL_WATERWAYS[i];
    tracePolyline(ctx, flat);
    ctx.strokeStyle = pal.waterBank;
    ctx.lineWidth = Math.max(4, (w + 4) * ATLAS_PX_PER_M);
    ctx.stroke();
    ctx.strokeStyle = pal.waterFill;
    ctx.lineWidth = Math.max(2.5, w * ATLAS_PX_PER_M);
    ctx.stroke();
  }

  // 4. Real 1:1 Roads — Pass A: Casing (bottom to top by importance: ped -> service -> res -> tert -> primary -> trunk)
  const roadsByOrder = [...REAL_ROAD_WAYS].sort((a, b) => b[0] - a[0]);

  for (let i = 0; i < roadsByOrder.length; i++) {
    const [roadClass, widthM, , , flat] = roadsByOrder[i];
    if (roadClass === 5) continue;
    tracePolyline(ctx, flat);
    ctx.strokeStyle = pal.roadCasing;
    ctx.lineWidth = Math.max(3, widthM * ATLAS_PX_PER_M + 3.2);
    ctx.stroke();
  }

  // Pass B: Crisp Road Fill
  for (let i = 0; i < roadsByOrder.length; i++) {
    const [roadClass, widthM, , , flat] = roadsByOrder[i];
    tracePolyline(ctx, flat);
    ctx.strokeStyle =
      roadClass === 0
        ? pal.roadTrunk
        : roadClass === 1
          ? pal.roadPrimary
          : roadClass === 2
            ? pal.roadTertiary
            : roadClass === 3
              ? pal.roadResidential
              : roadClass === 4
                ? pal.roadService
                : pal.roadPed;
    ctx.lineWidth = Math.max(1.8, widthM * ATLAS_PX_PER_M);
    ctx.stroke();

    // Crisp center dash on Autopista Sur / Variante
    if (roadClass === 0) {
      ctx.save();
      ctx.setLineDash([8, 8]);
      ctx.strokeStyle = 'rgba(255, 250, 235, 0.55)';
      ctx.lineWidth = 1.4;
      ctx.stroke();
      ctx.restore();
    }
  }

  // 5. ALL 1,782 REAL BUILDING FOOTPRINT POLYGONS (Exact 1:1 footprints!)
  for (let i = 0; i < REAL_BUILDING_POLYS.length; i++) {
    const [, styleCode, , , name, flat] = REAL_BUILDING_POLYS[i];
    const isLandmark = styleCode === 3 || styleCode === 5 || Boolean(name && name.length > 3);
    tracePolygon(ctx, flat);
    ctx.fillStyle = isLandmark
      ? pal.bldgLandmark
      : styleCode === 2
        ? pal.bldgModern
        : styleCode === 0
          ? pal.bldgBrick
          : pal.bldgFill;
    ctx.fill();
    ctx.strokeStyle = isLandmark ? pal.bldgLandmarkStroke : pal.bldgStroke;
    ctx.lineWidth = isLandmark ? 1.5 : 0.85;
    ctx.stroke();
  }

  // 6. Subtle Caldasrotten District Watermarks
  const districts: Array<[string, number, number]> = [
    ['PARQUE PRINCIPAL', 0, -2],
    ['ANDALUCÍA', 250, -210],
    ['LA INMACULADA', -280, -450],
    ['LA LOCERÍA', -350, -140],
    ['UNIDAD DEPORTIVA', 355, 295],
    ['EL CARRUSEL', -120, 229],
    ['CRISTO REY', -480, 30],
    ['FELIPE ECHAVARRÍA', 235, 560],
    ['RÍO MEDELLÍN', 230, 80],
  ];
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = '800 22px system-ui, -apple-system, sans-serif';
  for (const [label, dx, dz] of districts) {
    const p = worldXZToAtlasPx(dx, dz);
    ctx.fillStyle = pal.districtLabel;
    ctx.fillText(label, p.px, p.py);
  }

  // 7. Clean Deduplicated Real Street Labels along major Caldas corridors
  const placedLabels: Array<[number, number]> = [];
  ctx.font = '700 13px system-ui, -apple-system, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  for (let i = 0; i < REAL_ROAD_WAYS.length; i++) {
    const [roadClass, , , name, flat] = REAL_ROAD_WAYS[i];
    if (!name || roadClass > 3 || flat.length < 4) continue;

    // Pick longest segment in this way
    let bestLen = 0;
    let mx = 0;
    let mz = 0;
    let ang = 0;
    for (let j = 0; j + 3 < flat.length; j += 2) {
      const dx = flat[j + 2] - flat[j];
      const dz = flat[j + 3] - flat[j + 1];
      const len = Math.hypot(dx, dz);
      if (len > bestLen) {
        bestLen = len;
        mx = (flat[j] + flat[j + 2]) * 0.5;
        mz = (flat[j + 1] + flat[j + 3]) * 0.5;
        ang = Math.atan2(dz, dx);
      }
    }
    if (bestLen < 32) continue;

    const p = worldXZToAtlasPx(mx, mz);
    let tooClose = false;
    for (let k = 0; k < placedLabels.length; k++) {
      const d = Math.hypot(placedLabels[k][0] - p.px, placedLabels[k][1] - p.py);
      if (d < 125) {
        tooClose = true;
        break;
      }
    }
    if (tooClose) continue;
    placedLabels.push([p.px, p.py]);

    // Keep text upright
    if (ang > Math.PI / 2) ang -= Math.PI;
    if (ang < -Math.PI / 2) ang += Math.PI;

    ctx.save();
    ctx.translate(p.px, p.py);
    ctx.rotate(ang);
    ctx.lineWidth = 3.5;
    ctx.strokeStyle = pal.streetLabelHalo;
    ctx.strokeText(name, 0, 0);
    ctx.fillStyle = pal.streetLabel;
    ctx.fillText(name, 0, 0);
    ctx.restore();
  }

  atlasCache[theme] = canvas;
  return canvas;
}
