export type GraphicsPreset = 'low' | 'medium' | 'high' | 'ultra' | 'custom';
export type ShadowQuality = 'off' | 'low' | 'medium' | 'high';
export type LodQuality = 'aggressive' | 'balanced' | 'high';
export type NpcDensity = 'low' | 'medium' | 'high' | 'ultra';
export type FpsCap = 0 | 30 | 60;

export interface GraphicsSettings {
  preset: GraphicsPreset;
  resolutionScale: number; // 0.5 | 0.75 | 1.0 | 1.25 | 1.5
  viewDistanceM: number; // 220..950
  lodBias: LodQuality;
  shadows: ShadowQuality;
  npcDensity: NpcDensity;
  dynamicLights: boolean;
  particles: boolean;
  anisotropy: 1 | 4 | 8;
  fpsCap: FpsCap;
  showFpsCounter: boolean;
}

export interface EffectiveRenderBudgets {
  viewDistanceM: number;
  buildingLod0DistM: number;
  buildingLod1DistM: number;
  shadowCastChunkDistM: number;
  treeLod1DistM: number;
  treeCullDistM: number;
  lampCullDistM: number;
  vehicleCullDistM: number;
  vehicleLod1DistM: number;
  vehicleLod2DistM: number;
  pedCullDistM: number;
  pedLod1DistM: number;
  shadowMapSize: 0 | 512 | 1024 | 2048;
  shadowFrustumM: number;
  fogScale: number;
  rainMaxCount: number;
  maxStreetLights: number;
  npcVehicleTarget: number;
  pedTarget: number;
  vehicleDespawnDistM: number;
  vehicleSpawnMinM: number;
  vehicleSpawnMaxM: number;
  pedDespawnDistM: number;
  pedSpawnMinM: number;
  pedSpawnMaxM: number;
}

export interface PerformanceTelemetry {
  fps: number;
  drawCalls: number;
  triangles: number;
  visibleChunks: number;
  totalChunks: number;
  activeVehicles: number;
  activePeds: number;
  renderWidth: number;
  renderHeight: number;
}

const STORAGE_KEY = 'caldas_graphics_settings_v1';

export function getPresetSettings(
  preset: Exclude<GraphicsPreset, 'custom'>
): GraphicsSettings {
  switch (preset) {
    case 'low':
      return {
        preset: 'low',
        resolutionScale: 0.75,
        viewDistanceM: 250,
        lodBias: 'aggressive',
        shadows: 'off',
        npcDensity: 'low',
        dynamicLights: false,
        particles: false,
        anisotropy: 1,
        fpsCap: 60,
        showFpsCounter: false,
      };
    case 'medium':
      return {
        preset: 'medium',
        resolutionScale: 1.0,
        viewDistanceM: 360,
        lodBias: 'balanced',
        shadows: 'low',
        npcDensity: 'medium',
        dynamicLights: true,
        particles: true,
        anisotropy: 4,
        fpsCap: 60,
        showFpsCounter: false,
      };
    case 'ultra':
      return {
        preset: 'ultra',
        resolutionScale: 1.25,
        viewDistanceM: 760,
        lodBias: 'high',
        shadows: 'high',
        npcDensity: 'ultra',
        dynamicLights: true,
        particles: true,
        anisotropy: 8,
        fpsCap: 0,
        showFpsCounter: false,
      };
    case 'high':
    default:
      return {
        preset: 'high',
        resolutionScale: 1.0,
        viewDistanceM: 520,
        lodBias: 'balanced',
        shadows: 'medium',
        npcDensity: 'high',
        dynamicLights: true,
        particles: true,
        anisotropy: 4,
        fpsCap: 0,
        showFpsCounter: false,
      };
  }
}

export function getDefaultGraphicsSettings(isSoftwareGl: boolean): GraphicsSettings {
  return getPresetSettings(isSoftwareGl ? 'medium' : 'high');
}

export function sanitizeGraphicsSettings(
  raw: Partial<GraphicsSettings> | null | undefined,
  fallback: GraphicsSettings
): GraphicsSettings {
  if (!raw || typeof raw !== 'object') return { ...fallback };
  const validScales = [0.5, 0.75, 1.0, 1.25, 1.5];
  const resScale =
    typeof raw.resolutionScale === 'number' && Number.isFinite(raw.resolutionScale)
      ? validScales.reduce((best, cand) =>
          Math.abs(cand - raw.resolutionScale!) < Math.abs(best - raw.resolutionScale!) ? cand : best
        )
      : fallback.resolutionScale;
  const viewDistanceM =
    typeof raw.viewDistanceM === 'number' && Number.isFinite(raw.viewDistanceM)
      ? Math.round(Math.max(220, Math.min(950, raw.viewDistanceM)) / 10) * 10
      : fallback.viewDistanceM;
  const lodBias: LodQuality =
    raw.lodBias === 'aggressive' || raw.lodBias === 'balanced' || raw.lodBias === 'high'
      ? raw.lodBias
      : fallback.lodBias;
  const shadows: ShadowQuality =
    raw.shadows === 'off' || raw.shadows === 'low' || raw.shadows === 'medium' || raw.shadows === 'high'
      ? raw.shadows
      : fallback.shadows;
  const npcDensity: NpcDensity =
    raw.npcDensity === 'low' ||
    raw.npcDensity === 'medium' ||
    raw.npcDensity === 'high' ||
    raw.npcDensity === 'ultra'
      ? raw.npcDensity
      : fallback.npcDensity;
  const anisotropy: 1 | 4 | 8 =
    raw.anisotropy === 1 || raw.anisotropy === 4 || raw.anisotropy === 8
      ? raw.anisotropy
      : fallback.anisotropy;
  const fpsCap: FpsCap =
    raw.fpsCap === 0 || raw.fpsCap === 30 || raw.fpsCap === 60 ? raw.fpsCap : fallback.fpsCap;
  const preset: GraphicsPreset =
    raw.preset === 'low' ||
    raw.preset === 'medium' ||
    raw.preset === 'high' ||
    raw.preset === 'ultra' ||
    raw.preset === 'custom'
      ? raw.preset
      : 'custom';

  return {
    preset,
    resolutionScale: resScale,
    viewDistanceM,
    lodBias,
    shadows,
    npcDensity,
    dynamicLights: typeof raw.dynamicLights === 'boolean' ? raw.dynamicLights : fallback.dynamicLights,
    particles: typeof raw.particles === 'boolean' ? raw.particles : fallback.particles,
    anisotropy,
    fpsCap,
    showFpsCounter: typeof raw.showFpsCounter === 'boolean' ? raw.showFpsCounter : fallback.showFpsCounter,
  };
}

export function loadGraphicsSettings(isSoftwareGl: boolean): GraphicsSettings {
  const def = getDefaultGraphicsSettings(isSoftwareGl);
  if (typeof window === 'undefined' || !window.localStorage) return def;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return def;
    return sanitizeGraphicsSettings(JSON.parse(raw) as Partial<GraphicsSettings>, def);
  } catch {
    return def;
  }
}

export function saveGraphicsSettings(settings: GraphicsSettings): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Ignore storage quota / sandbox restrictions
  }
}

export function computeEffectiveBudgets(settings: GraphicsSettings): EffectiveRenderBudgets {
  const viewDistanceM = Math.max(220, Math.min(950, settings.viewDistanceM));

  const lod0Frac =
    settings.lodBias === 'aggressive' ? 0.27 : settings.lodBias === 'high' ? 0.56 : 0.38;
  const buildingLod0DistM = Math.round(viewDistanceM * lod0Frac);
  const lod1Frac =
    settings.lodBias === 'aggressive' ? 0.52 : settings.lodBias === 'high' ? 0.8 : 0.66;
  const buildingLod1DistM = Math.round(Math.max(buildingLod0DistM + 40, viewDistanceM * lod1Frac));

  const vehicleLod1DistM =
    settings.lodBias === 'aggressive' ? 40 : settings.lodBias === 'high' ? 105 : 68;
  const pedLod1DistM =
    settings.lodBias === 'aggressive' ? 24 : settings.lodBias === 'high' ? 62 : 42;
  const treeLod1DistM =
    settings.lodBias === 'aggressive' ? 68 : settings.lodBias === 'high' ? 185 : 112;

  const vehicleCullDistM = Math.round(Math.min(340, Math.max(140, viewDistanceM * 0.58)));
  const vehicleLod2DistM = Math.round(
    Math.min(
      vehicleCullDistM - 20,
      vehicleLod1DistM + (settings.lodBias === 'aggressive' ? 48 : settings.lodBias === 'high' ? 100 : 72)
    )
  );
  const pedCullDistM = Math.round(Math.min(180, Math.max(90, viewDistanceM * 0.34)));
  const treeCullDistM = Math.round(Math.min(520, viewDistanceM * 0.78));
  const lampCullDistM = Math.round(Math.min(310, viewDistanceM * 0.54));

  const shadowMapSize: 0 | 512 | 1024 | 2048 =
    settings.shadows === 'off'
      ? 0
      : settings.shadows === 'low'
      ? 512
      : settings.shadows === 'high'
      ? 2048
      : 1024;
  const shadowFrustumM =
    settings.shadows === 'high' ? 78 : settings.shadows === 'low' ? 46 : 62;
  const shadowCastChunkDistM = shadowFrustumM + 48;

  // Shorter draw distances subtly thicken horizon fog so chunk culling blends cleanly into Andean mist
  const fogScale = Math.max(0.82, Math.min(2.25, 620 / viewDistanceM));

  const npcVehicleTarget =
    settings.npcDensity === 'low'
      ? 8
      : settings.npcDensity === 'medium'
      ? 14
      : settings.npcDensity === 'ultra'
      ? 26
      : 19;

  const pedTarget =
    settings.npcDensity === 'low'
      ? 12
      : settings.npcDensity === 'medium'
      ? 20
      : settings.npcDensity === 'ultra'
      ? 38
      : 28;

  const vehicleDespawnDistM = Math.max(vehicleCullDistM + 35, 195);
  const vehicleSpawnMinM = Math.max(72, Math.min(115, vehicleCullDistM * 0.42));
  const vehicleSpawnMaxM = Math.max(vehicleSpawnMinM + 45, vehicleDespawnDistM - 25);

  const pedDespawnDistM = Math.max(pedCullDistM + 25, 130);
  const pedSpawnMinM = Math.max(40, Math.min(68, pedCullDistM * 0.42));
  const pedSpawnMaxM = Math.max(pedSpawnMinM + 35, pedDespawnDistM - 18);

  return {
    viewDistanceM,
    buildingLod0DistM,
    buildingLod1DistM,
    shadowCastChunkDistM,
    treeLod1DistM,
    treeCullDistM,
    lampCullDistM,
    vehicleCullDistM,
    vehicleLod1DistM,
    vehicleLod2DistM,
    pedCullDistM,
    pedLod1DistM,
    shadowMapSize,
    shadowFrustumM,
    fogScale,
    rainMaxCount: settings.particles ? 900 : 180,
    maxStreetLights: settings.dynamicLights ? (settings.shadows === 'high' ? 6 : 4) : 0,
    npcVehicleTarget,
    pedTarget,
    vehicleDespawnDistM,
    vehicleSpawnMinM,
    vehicleSpawnMaxM,
    pedDespawnDistM,
    pedSpawnMinM,
    pedSpawnMaxM,
  };
}
