import type { GamepadBindableInput } from './gamepad';

export type HudScaleMode = 'compact' | 'normal' | 'large';

export interface DisplaySettings {
  hudScale: HudScaleMode;
  showControlHints: boolean;
  showZoneBanners: boolean;
}

export interface AudioSettings {
  muted: boolean;
  masterVolume: number;
  sfxVolume: number;
  engineVolume: number;
  ambientVolume: number;
  radioVolume: number;
  uiVolume: number;
}

export type PcActionId =
  | 'moveForward'
  | 'moveBackward'
  | 'moveLeft'
  | 'moveRight'
  | 'sprint'
  | 'jumpOrHandbrake'
  | 'interact'
  | 'aim'
  | 'fire'
  | 'weaponWheel'
  | 'quickWeaponSwitch'
  | 'radio'
  | 'reload'
  | 'mission'
  | 'horn'
  | 'lookBehind'
  | 'camera'
  | 'headlights'
  | 'weather'
  | 'map'
  | 'missionBoard'
  | 'mute'
  | 'pause';

export type PcKeyBindings = Record<PcActionId, string>;

export interface PcControlsSettings {
  mouseSensitivity: number;
  invertY: boolean;
  bindings: PcKeyBindings;
}

export type GamepadActionId =
  | 'boardVehicle'
  | 'jumpOrHandbrake'
  | 'sprint'
  | 'mission'
  | 'onFootAim'
  | 'onFootFire'
  | 'weaponWheel'
  | 'vehicleAim'
  | 'vehicleFire'
  | 'vehicleWeaponSwitch'
  | 'vehicleHandbrake'
  | 'camera'
  | 'horn'
  | 'lookBehind'
  | 'headlights'
  | 'map'
  | 'pause';

export type GamepadButtonBindings = Record<GamepadActionId, GamepadBindableInput>;

export interface GamepadControlsSettings {
  lookSensitivity: number;
  invertY: boolean;
  deadzone: number;
  vibration: boolean;
  bindings: GamepadButtonBindings;
}

const DISPLAY_KEY = 'caldas_display_settings_v1';
const AUDIO_KEY = 'caldas_audio_settings_v1';
const PC_CONTROLS_KEY = 'caldas_pc_controls_v1';
const GP_CONTROLS_KEY = 'caldas_gamepad_controls_v1';

export function getDefaultDisplaySettings(): DisplaySettings {
  return {
    hudScale: 'normal',
    showControlHints: true,
    showZoneBanners: true,
  };
}

export function sanitizeDisplaySettings(
  raw: Partial<DisplaySettings> | null | undefined
): DisplaySettings {
  const def = getDefaultDisplaySettings();
  if (!raw || typeof raw !== 'object') return def;
  const hudScale: HudScaleMode =
    raw.hudScale === 'compact' || raw.hudScale === 'normal' || raw.hudScale === 'large'
      ? raw.hudScale
      : def.hudScale;
  return {
    hudScale,
    showControlHints:
      typeof raw.showControlHints === 'boolean' ? raw.showControlHints : def.showControlHints,
    showZoneBanners:
      typeof raw.showZoneBanners === 'boolean' ? raw.showZoneBanners : def.showZoneBanners,
  };
}

export function loadDisplaySettings(): DisplaySettings {
  const def = getDefaultDisplaySettings();
  if (typeof window === 'undefined' || !window.localStorage) return def;
  try {
    const raw = window.localStorage.getItem(DISPLAY_KEY);
    return raw ? sanitizeDisplaySettings(JSON.parse(raw) as Partial<DisplaySettings>) : def;
  } catch {
    return def;
  }
}

export function saveDisplaySettings(settings: DisplaySettings): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(DISPLAY_KEY, JSON.stringify(settings));
  } catch {
    // Ignore storage errors
  }
}

export function getDefaultAudioSettings(): AudioSettings {
  return {
    muted: false,
    masterVolume: 0.85,
    sfxVolume: 0.9,
    engineVolume: 0.8,
    ambientVolume: 0.85,
    radioVolume: 0.85,
    uiVolume: 0.8,
  };
}

function clamp01(val: unknown, fallback: number): number {
  if (typeof val !== 'number' || !Number.isFinite(val)) return fallback;
  return Math.max(0, Math.min(1, Math.round(val * 100) / 100));
}

export function sanitizeAudioSettings(
  raw: Partial<AudioSettings> | null | undefined
): AudioSettings {
  const def = getDefaultAudioSettings();
  if (!raw || typeof raw !== 'object') return def;
  return {
    muted: typeof raw.muted === 'boolean' ? raw.muted : def.muted,
    masterVolume: clamp01(raw.masterVolume, def.masterVolume),
    sfxVolume: clamp01(raw.sfxVolume, def.sfxVolume),
    engineVolume: clamp01(raw.engineVolume, def.engineVolume),
    ambientVolume: clamp01(raw.ambientVolume, def.ambientVolume),
    radioVolume: clamp01(raw.radioVolume, def.radioVolume),
    uiVolume: clamp01(raw.uiVolume, def.uiVolume),
  };
}

export function loadAudioSettings(): AudioSettings {
  const def = getDefaultAudioSettings();
  if (typeof window === 'undefined' || !window.localStorage) return def;
  try {
    const raw = window.localStorage.getItem(AUDIO_KEY);
    return raw ? sanitizeAudioSettings(JSON.parse(raw) as Partial<AudioSettings>) : def;
  } catch {
    return def;
  }
}

export function saveAudioSettings(settings: AudioSettings): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(AUDIO_KEY, JSON.stringify(settings));
  } catch {
    // Ignore storage errors
  }
}

export function getDefaultPcControls(): PcControlsSettings {
  return {
    mouseSensitivity: 1.0,
    invertY: false,
    bindings: {
      moveForward: 'KeyW',
      moveBackward: 'KeyS',
      moveLeft: 'KeyA',
      moveRight: 'KeyD',
      sprint: 'ShiftLeft',
      jumpOrHandbrake: 'Space',
      interact: 'KeyF',
      aim: 'Mouse2',
      fire: 'Mouse0',
      weaponWheel: 'Tab',
      quickWeaponSwitch: 'none',
      radio: 'KeyQ',
      reload: 'KeyR',
      mission: 'KeyE',
      horn: 'KeyH',
      lookBehind: 'KeyB',
      camera: 'KeyV',
      headlights: 'none',
      weather: 'KeyC',
      map: 'KeyG',
      missionBoard: 'KeyJ',
      mute: 'KeyM',
      pause: 'KeyP',
    },
  };
}

export function sanitizePcControls(
  raw: Partial<PcControlsSettings> | null | undefined
): PcControlsSettings {
  const def = getDefaultPcControls();
  if (!raw || typeof raw !== 'object') return def;
  const sens =
    typeof raw.mouseSensitivity === 'number' && Number.isFinite(raw.mouseSensitivity)
      ? Math.max(0.35, Math.min(2.5, Math.round(raw.mouseSensitivity * 20) / 20))
      : def.mouseSensitivity;
  const bindings: PcKeyBindings = { ...def.bindings };
  if (raw.bindings && typeof raw.bindings === 'object') {
    for (const k of Object.keys(def.bindings) as PcActionId[]) {
      const val = raw.bindings[k];
      if (typeof val === 'string' && val.trim().length > 0 && val.length <= 24) {
        bindings[k] = val;
      }
    }
    if (!raw.bindings.radio && raw.bindings.quickWeaponSwitch === 'KeyQ') {
      bindings.quickWeaponSwitch = 'none';
    }
  }
  return {
    mouseSensitivity: sens,
    invertY: typeof raw.invertY === 'boolean' ? raw.invertY : def.invertY,
    bindings,
  };
}

export function loadPcControls(): PcControlsSettings {
  const def = getDefaultPcControls();
  if (typeof window === 'undefined' || !window.localStorage) return def;
  try {
    const raw = window.localStorage.getItem(PC_CONTROLS_KEY);
    return raw ? sanitizePcControls(JSON.parse(raw) as Partial<PcControlsSettings>) : def;
  } catch {
    return def;
  }
}

export function savePcControls(settings: PcControlsSettings): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(PC_CONTROLS_KEY, JSON.stringify(settings));
  } catch {
    // Ignore storage errors
  }
}

export function formatPcBindingLabel(code: string): string {
  if (!code || code === 'none') return 'Sin asignar';
  if (code === 'Mouse0') return 'Clic Izq';
  if (code === 'Mouse1') return 'Clic Medio';
  if (code === 'Mouse2') return 'Clic Der';
  if (code === 'Space') return 'Espacio';
  if (code === 'ShiftLeft' || code === 'ShiftRight') return 'Shift';
  if (code === 'ControlLeft' || code === 'ControlRight') return 'Ctrl';
  if (code === 'AltLeft' || code === 'AltRight') return 'Alt';
  if (code === 'Tab') return 'Tab';
  if (code === 'Enter') return 'Enter';
  if (code === 'Backspace') return 'Retroceso';
  if (code.startsWith('Key')) return code.slice(3);
  if (code.startsWith('Digit')) return code.slice(5);
  if (code.startsWith('Arrow')) return `Flecha ${code.slice(5)}`;
  return code;
}

const VALID_GP_INPUTS = new Set<string>([
  'a',
  'b',
  'x',
  'y',
  'lb',
  'rb',
  'lt',
  'rt',
  'back',
  'start',
  'l3',
  'r3',
  'dpadUp',
  'dpadDown',
  'dpadLeft',
  'dpadRight',
  'none',
]);

export function getDefaultGamepadControls(): GamepadControlsSettings {
  return {
    lookSensitivity: 1.0,
    invertY: false,
    deadzone: 0.16,
    vibration: true,
    bindings: {
      boardVehicle: 'y',
      jumpOrHandbrake: 'a',
      sprint: 'x',
      mission: 'b',
      onFootAim: 'lt',
      onFootFire: 'rt',
      weaponWheel: 'lb',
      vehicleAim: 'lb',
      vehicleFire: 'rb',
      vehicleWeaponSwitch: 'dpadRight',
      vehicleHandbrake: 'a',
      camera: 'back',
      horn: 'l3',
      lookBehind: 'r3',
      headlights: 'none',
      map: 'dpadRight',
      pause: 'start',
    },
  };
}

export function sanitizeGamepadControls(
  raw: Partial<GamepadControlsSettings> | null | undefined
): GamepadControlsSettings {
  const def = getDefaultGamepadControls();
  if (!raw || typeof raw !== 'object') return def;
  const sens =
    typeof raw.lookSensitivity === 'number' && Number.isFinite(raw.lookSensitivity)
      ? Math.max(0.35, Math.min(2.5, Math.round(raw.lookSensitivity * 20) / 20))
      : def.lookSensitivity;
  const dz =
    typeof raw.deadzone === 'number' && Number.isFinite(raw.deadzone)
      ? Math.max(0.06, Math.min(0.32, Math.round(raw.deadzone * 100) / 100))
      : def.deadzone;
  const bindings: GamepadButtonBindings = { ...def.bindings };
  if (raw.bindings && typeof raw.bindings === 'object') {
    for (const k of Object.keys(def.bindings) as GamepadActionId[]) {
      const val = raw.bindings[k];
      if (typeof val === 'string' && VALID_GP_INPUTS.has(val)) {
        bindings[k] = val as GamepadBindableInput;
      }
    }
  }
  return {
    lookSensitivity: sens,
    invertY: typeof raw.invertY === 'boolean' ? raw.invertY : def.invertY,
    deadzone: dz,
    vibration: typeof raw.vibration === 'boolean' ? raw.vibration : def.vibration,
    bindings,
  };
}

export function loadGamepadControls(): GamepadControlsSettings {
  const def = getDefaultGamepadControls();
  if (typeof window === 'undefined' || !window.localStorage) return def;
  try {
    const raw = window.localStorage.getItem(GP_CONTROLS_KEY);
    return raw
      ? sanitizeGamepadControls(JSON.parse(raw) as Partial<GamepadControlsSettings>)
      : def;
  } catch {
    return def;
  }
}

export function saveGamepadControls(settings: GamepadControlsSettings): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(GP_CONTROLS_KEY, JSON.stringify(settings));
  } catch {
    // Ignore storage errors
  }
}

export interface PcActionMeta {
  id: PcActionId;
  label: string;
  category: 'Movimiento y Combate' | 'Vehículo y Mundo';
}

export const PC_ACTION_META: ReadonlyArray<PcActionMeta> = [
  { id: 'moveForward', label: 'Avanzar / Acelerar', category: 'Movimiento y Combate' },
  { id: 'moveBackward', label: 'Retroceder / Frenar', category: 'Movimiento y Combate' },
  { id: 'moveLeft', label: 'Izquierda', category: 'Movimiento y Combate' },
  { id: 'moveRight', label: 'Derecha', category: 'Movimiento y Combate' },
  { id: 'sprint', label: 'Esprintar', category: 'Movimiento y Combate' },
  { id: 'jumpOrHandbrake', label: 'Saltar / Freno de mano', category: 'Movimiento y Combate' },
  { id: 'aim', label: 'Apuntar (a pie y vehículo)', category: 'Movimiento y Combate' },
  { id: 'fire', label: 'Disparar (a pie y vehículo)', category: 'Movimiento y Combate' },
  { id: 'weaponWheel', label: 'Rueda de armas / Cambio en auto', category: 'Movimiento y Combate' },
  { id: 'quickWeaponSwitch', label: 'Cambio rápido de arma', category: 'Movimiento y Combate' },
  { id: 'reload', label: 'Recargar arma', category: 'Movimiento y Combate' },
  { id: 'interact', label: 'Subir / Bajar vehículo', category: 'Vehículo y Mundo' },
  { id: 'radio', label: 'Radio (Tap: cambiar · Mantener: rueda)', category: 'Vehículo y Mundo' },
  { id: 'mission', label: 'Aceptar misión cercana', category: 'Vehículo y Mundo' },
  { id: 'horn', label: 'Claxon / Bocina', category: 'Vehículo y Mundo' },
  { id: 'lookBehind', label: 'Mirar atrás / Retrovisor', category: 'Vehículo y Mundo' },
  { id: 'camera', label: 'Cambiar cámara', category: 'Vehículo y Mundo' },
  { id: 'headlights', label: 'Luces del vehículo', category: 'Vehículo y Mundo' },
  { id: 'map', label: 'Abrir Mapa 1:1 GPS', category: 'Vehículo y Mundo' },
  { id: 'missionBoard', label: 'Panel de misiones', category: 'Vehículo y Mundo' },
  { id: 'weather', label: 'Cambiar clima', category: 'Vehículo y Mundo' },
  { id: 'mute', label: 'Silenciar audio', category: 'Vehículo y Mundo' },
  { id: 'pause', label: 'Pausar partida', category: 'Vehículo y Mundo' },
];

export interface GamepadActionMeta {
  id: GamepadActionId;
  label: string;
  category: 'En Vehículo (Drive-By y Conducción)' | 'A Pie y General';
}

export const GAMEPAD_ACTION_META: ReadonlyArray<GamepadActionMeta> = [
  { id: 'vehicleAim', label: 'Apuntar desde vehículo', category: 'En Vehículo (Drive-By y Conducción)' },
  { id: 'vehicleFire', label: 'Disparar desde vehículo', category: 'En Vehículo (Drive-By y Conducción)' },
  { id: 'vehicleWeaponSwitch', label: 'Cambiar arma en vehículo', category: 'En Vehículo (Drive-By y Conducción)' },
  { id: 'vehicleHandbrake', label: 'Freno de mano / Drift', category: 'En Vehículo (Drive-By y Conducción)' },
  { id: 'boardVehicle', label: 'Subir / Bajar vehículo', category: 'A Pie y General' },
  { id: 'onFootAim', label: 'Apuntar a pie', category: 'A Pie y General' },
  { id: 'onFootFire', label: 'Disparar a pie', category: 'A Pie y General' },
  { id: 'weaponWheel', label: 'Rueda de armas (a pie)', category: 'A Pie y General' },
  { id: 'jumpOrHandbrake', label: 'Saltar (a pie)', category: 'A Pie y General' },
  { id: 'sprint', label: 'Esprintar (a pie)', category: 'A Pie y General' },
  { id: 'mission', label: 'Aceptar misión cercana', category: 'A Pie y General' },
  { id: 'horn', label: 'Claxon / Bocina', category: 'A Pie y General' },
  { id: 'lookBehind', label: 'Mirar atrás / Retrovisor', category: 'A Pie y General' },
  { id: 'camera', label: 'Cambiar cámara', category: 'A Pie y General' },
  { id: 'headlights', label: 'Luces del vehículo', category: 'A Pie y General' },
  { id: 'map', label: 'Abrir Mapa 1:1 (a pie)', category: 'A Pie y General' },
  { id: 'pause', label: 'Pausa', category: 'A Pie y General' },
];
