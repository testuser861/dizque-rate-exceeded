import type { DrivingSurface, VehicleKind } from './types';

export type GamepadProfile = 'xbox' | 'playstation' | 'switch' | 'generic';

export interface GamepadButtonLabels {
  board: string;
  jumpOrHandbrake: string;
  mission: string;
  sprintOrAlt: string;
  throttle: string;
  brake: string;
  lookBehind: string;
  horn: string;
  camera: string;
  pause: string;
}

export interface GamepadButtonsState {
  jumpOrHandbrake: boolean; // buttons[0]: A / Cross / B(Switch)
  missionOrBack: boolean; // buttons[1]: B / Circle / A(Switch)
  sprintOrAlt: boolean; // buttons[2]: X / Square / Y(Switch)
  boardVehicle: boolean; // buttons[3]: Y / Triangle / X(Switch)
  lb: boolean; // buttons[4]: LB / L1 / L
  rb: boolean; // buttons[5]: RB / R1 / R
  back: boolean; // buttons[8]: View / Create / -
  start: boolean; // buttons[9]: Menu / Options / +
  l3: boolean; // buttons[10]: Left stick press
  r3: boolean; // buttons[11]: Right stick press
  dpadUp: boolean; // buttons[12]
  dpadDown: boolean; // buttons[13]
  dpadLeft: boolean; // buttons[14]
  dpadRight: boolean; // buttons[15]
}

export interface GamepadReadout {
  connected: boolean;
  index: number | null;
  profile: GamepadProfile;
  displayName: string;
  moveX: number;
  moveY: number;
  lookX: number;
  lookY: number;
  throttle: number;
  brake: number;
  buttons: GamepadButtonsState;
}

export type GamepadBindableInput =
  | 'a'
  | 'b'
  | 'x'
  | 'y'
  | 'lb'
  | 'rb'
  | 'lt'
  | 'rt'
  | 'back'
  | 'start'
  | 'l3'
  | 'r3'
  | 'dpadUp'
  | 'dpadDown'
  | 'dpadLeft'
  | 'dpadRight'
  | 'none';

export const ALL_GAMEPAD_BINDABLE_INPUTS: ReadonlyArray<GamepadBindableInput> = [
  'a',
  'b',
  'x',
  'y',
  'lb',
  'rb',
  'lt',
  'rt',
  'l3',
  'r3',
  'dpadUp',
  'dpadDown',
  'dpadLeft',
  'dpadRight',
  'back',
  'start',
];

export interface GamepadEdgeEvents {
  start: boolean;
  back: boolean;
  boardVehicle: boolean;
  jumpOrHandbrake: boolean;
  missionOrBack: boolean;
  sprintOrAlt: boolean;
  lb: boolean;
  rb: boolean;
  lt: boolean;
  rt: boolean;
  l3: boolean;
  r3: boolean;
  dpadUp: boolean;
  dpadDown: boolean;
  dpadLeft: boolean;
  dpadRight: boolean;
}

export interface GamepadEdgeTracker {
  prev: GamepadButtonsState;
  prevLt: boolean;
  prevRt: boolean;
}

const EMPTY_BUTTONS: GamepadButtonsState = {
  jumpOrHandbrake: false,
  missionOrBack: false,
  sprintOrAlt: false,
  boardVehicle: false,
  lb: false,
  rb: false,
  back: false,
  start: false,
  l3: false,
  r3: false,
  dpadUp: false,
  dpadDown: false,
  dpadLeft: false,
  dpadRight: false,
};

export const EMPTY_GAMEPAD_READOUT: GamepadReadout = {
  connected: false,
  index: null,
  profile: 'generic',
  displayName: 'Control',
  moveX: 0,
  moveY: 0,
  lookX: 0,
  lookY: 0,
  throttle: 0,
  brake: 0,
  buttons: { ...EMPTY_BUTTONS },
};

export function detectGamepadProfile(id: string): GamepadProfile {
  const lower = id.toLowerCase();
  if (
    lower.includes('nintendo') ||
    lower.includes('switch') ||
    lower.includes('pro controller') ||
    lower.includes('joy-con') ||
    lower.includes('057e')
  ) {
    return 'switch';
  }
  if (
    lower.includes('playstation') ||
    lower.includes('sony') ||
    lower.includes('dualsense') ||
    lower.includes('dualshock') ||
    lower.includes('054c')
  ) {
    return 'playstation';
  }
  if (
    lower.includes('xbox') ||
    lower.includes('microsoft') ||
    lower.includes('xinput') ||
    lower.includes('045e')
  ) {
    return 'xbox';
  }
  // Sony DualSense/DualShock often enumerate over Bluetooth strictly as "Wireless Controller"
  if (lower.includes('wireless controller')) {
    return 'playstation';
  }
  return 'generic';
}

export function getGamepadDisplayName(profile: GamepadProfile): string {
  switch (profile) {
    case 'xbox':
      return 'Xbox';
    case 'playstation':
      return 'PlayStation';
    case 'switch':
      return 'Switch Pro';
    default:
      return 'Control PC';
  }
}

export function getGamepadLabels(profile: GamepadProfile): GamepadButtonLabels {
  switch (profile) {
    case 'playstation':
      return {
        board: '△',
        jumpOrHandbrake: '✕',
        mission: '○',
        sprintOrAlt: '□',
        throttle: 'R2',
        brake: 'L2',
        lookBehind: 'R3',
        horn: 'L3',
        camera: 'Share',
        pause: 'Options',
      };
    case 'switch':
      return {
        board: 'X',
        jumpOrHandbrake: 'B',
        mission: 'A',
        sprintOrAlt: 'Y',
        throttle: 'ZR',
        brake: 'ZL',
        lookBehind: 'R3',
        horn: 'L3',
        camera: '−',
        pause: '+',
      };
    case 'xbox':
    default:
      return {
        board: 'Y',
        jumpOrHandbrake: 'A',
        mission: 'B',
        sprintOrAlt: 'X',
        throttle: 'RT',
        brake: 'LT',
        lookBehind: 'R3',
        horn: 'L3',
        camera: 'View',
        pause: 'Menu',
      };
  }
}

export function getGamepadInputLabel(
  input: GamepadBindableInput,
  profile: GamepadProfile = 'xbox'
): string {
  const isPs = profile === 'playstation';
  const isSw = profile === 'switch';
  switch (input) {
    case 'a':
      return isPs ? '✕ (Cruz)' : isSw ? 'B' : 'A';
    case 'b':
      return isPs ? '○ (Círculo)' : isSw ? 'A' : 'B';
    case 'x':
      return isPs ? '□ (Cuadrado)' : isSw ? 'Y' : 'X';
    case 'y':
      return isPs ? '△ (Triángulo)' : isSw ? 'X' : 'Y';
    case 'lb':
      return isPs ? 'L1' : isSw ? 'L' : 'LB';
    case 'rb':
      return isPs ? 'R1' : isSw ? 'R' : 'RB';
    case 'lt':
      return isPs ? 'L2' : isSw ? 'ZL' : 'LT';
    case 'rt':
      return isPs ? 'R2' : isSw ? 'ZR' : 'RT';
    case 'l3':
      return 'L3';
    case 'r3':
      return 'R3';
    case 'dpadUp':
      return 'D-Pad ↑';
    case 'dpadDown':
      return 'D-Pad ↓';
    case 'dpadLeft':
      return 'D-Pad ←';
    case 'dpadRight':
      return 'D-Pad →';
    case 'back':
      return isPs ? 'Share' : isSw ? '−' : 'View';
    case 'start':
      return isPs ? 'Options' : isSw ? '+' : 'Menu';
    case 'none':
      return 'Sin asignar';
  }
}

export function isGamepadInputHeld(readout: GamepadReadout, input: GamepadBindableInput): boolean {
  if (!readout.connected) return false;
  switch (input) {
    case 'a':
      return readout.buttons.jumpOrHandbrake;
    case 'b':
      return readout.buttons.missionOrBack;
    case 'x':
      return readout.buttons.sprintOrAlt;
    case 'y':
      return readout.buttons.boardVehicle;
    case 'lb':
      return readout.buttons.lb;
    case 'rb':
      return readout.buttons.rb;
    case 'lt':
      return readout.brake > 0.3;
    case 'rt':
      return readout.throttle > 0.3;
    case 'back':
      return readout.buttons.back;
    case 'start':
      return readout.buttons.start;
    case 'l3':
      return readout.buttons.l3;
    case 'r3':
      return readout.buttons.r3;
    case 'dpadUp':
      return readout.buttons.dpadUp;
    case 'dpadDown':
      return readout.buttons.dpadDown;
    case 'dpadLeft':
      return readout.buttons.dpadLeft;
    case 'dpadRight':
      return readout.buttons.dpadRight;
    case 'none':
      return false;
  }
}

export function isGamepadInputEdge(edges: GamepadEdgeEvents, input: GamepadBindableInput): boolean {
  switch (input) {
    case 'a':
      return edges.jumpOrHandbrake;
    case 'b':
      return edges.missionOrBack;
    case 'x':
      return edges.sprintOrAlt;
    case 'y':
      return edges.boardVehicle;
    case 'lb':
      return edges.lb;
    case 'rb':
      return edges.rb;
    case 'lt':
      return edges.lt;
    case 'rt':
      return edges.rt;
    case 'back':
      return edges.back;
    case 'start':
      return edges.start;
    case 'l3':
      return edges.l3;
    case 'r3':
      return edges.r3;
    case 'dpadUp':
      return edges.dpadUp;
    case 'dpadDown':
      return edges.dpadDown;
    case 'dpadLeft':
      return edges.dpadLeft;
    case 'dpadRight':
      return edges.dpadRight;
    case 'none':
      return false;
  }
}

export function detectPressedGamepadInput(edges: GamepadEdgeEvents): GamepadBindableInput | null {
  for (let i = 0; i < ALL_GAMEPAD_BINDABLE_INPUTS.length; i++) {
    const id = ALL_GAMEPAD_BINDABLE_INPUTS[i];
    if (isGamepadInputEdge(edges, id)) return id;
  }
  return null;
}

export function applyRadialDeadzone(
  rawX: number,
  rawY: number,
  deadzone = 0.16
): { x: number; y: number } {
  const mag = Math.hypot(rawX, rawY);
  if (mag <= deadzone || !Number.isFinite(mag)) {
    return { x: 0, y: 0 };
  }
  const scaled = Math.min(1, (mag - deadzone) / (1 - deadzone));
  const factor = scaled / mag;
  return {
    x: rawX * factor,
    y: rawY * factor,
  };
}

function readButtonPressed(pad: GamepadLike, idx: number, threshold = 0.35): boolean {
  const btn = pad.buttons[idx];
  if (!btn) return false;
  return Boolean(btn.pressed || (typeof btn.value === 'number' && btn.value >= threshold));
}

function readTriggerValue(pad: GamepadLike, idx: number, deadzone = 0.06): number {
  const btn = pad.buttons[idx];
  if (!btn) return 0;
  const raw = typeof btn.value === 'number' && btn.value > 0 ? btn.value : btn.pressed ? 1 : 0;
  if (raw <= deadzone) return 0;
  return Math.min(1, (raw - deadzone) / (1 - deadzone));
}

/**
 * Minimal structural subset of browser Gamepad for deterministic pure unit testing.
 */
export interface GamepadLike {
  id: string;
  index: number;
  connected: boolean;
  mapping?: string;
  axes: ReadonlyArray<number>;
  buttons: ReadonlyArray<{ pressed: boolean; value: number }>;
}

export function decodeGamepad(
  pad: GamepadLike | null | undefined,
  stickDeadzone = 0.16
): GamepadReadout {
  if (!pad || !pad.connected) {
    return {
      ...EMPTY_GAMEPAD_READOUT,
      buttons: { ...EMPTY_BUTTONS },
    };
  }

  const dz = Math.max(0.05, Math.min(0.4, stickDeadzone));
  const profile = detectGamepadProfile(pad.id || '');
  const ls = applyRadialDeadzone(pad.axes[0] ?? 0, pad.axes[1] ?? 0, dz);

  // Some non-standard Switch Pro / DualShock drivers expose right-stick Y on axis 5 instead of 3
  const rawRx = pad.axes[2] ?? 0;
  const rawRy =
    pad.mapping !== 'standard' && pad.axes.length > 5 && Math.abs(pad.axes[3] ?? 0) < 0.02
      ? pad.axes[5] ?? 0
      : pad.axes[3] ?? 0;
  const rs = applyRadialDeadzone(rawRx, rawRy, dz);

  // HID hat switch fallback on axis 9 (used by some Switch Pro / DirectInput drivers when mapping !== 'standard')
  let hatUp = false;
  let hatDown = false;
  let hatLeft = false;
  let hatRight = false;
  if (pad.mapping !== 'standard' && pad.axes.length >= 10) {
    const hat = pad.axes[9];
    if (hat !== undefined && hat <= 1.05 && hat >= -1.05) {
      // Standard Chromium/Linux HID hat encoding: -1 = N, -0.71 = NE, -0.43 = E, -0.14 = SE, 0.14 = S, 0.43 = SW, 0.71 = W, 1.0 = NW
      if (Math.abs(hat - -1.0) < 0.18 || Math.abs(hat - -0.714) < 0.14 || Math.abs(hat - 1.0) < 0.14) {
        hatUp = true;
      }
      if (Math.abs(hat - -0.428) < 0.18 || Math.abs(hat - -0.714) < 0.14 || Math.abs(hat - -0.143) < 0.14) {
        hatRight = true;
      }
      if (Math.abs(hat - 0.143) < 0.18 || Math.abs(hat - -0.143) < 0.14 || Math.abs(hat - 0.428) < 0.14) {
        hatDown = true;
      }
      if (Math.abs(hat - 0.714) < 0.18 || Math.abs(hat - 0.428) < 0.14 || Math.abs(hat - 1.0) < 0.14) {
        hatLeft = true;
      }
    }
  }

  return {
    connected: true,
    index: pad.index,
    profile,
    displayName: getGamepadDisplayName(profile),
    moveX: ls.x,
    moveY: ls.y,
    lookX: rs.x,
    lookY: rs.y,
    brake: readTriggerValue(pad, 6),
    throttle: readTriggerValue(pad, 7),
    buttons: {
      jumpOrHandbrake: readButtonPressed(pad, 0),
      missionOrBack: readButtonPressed(pad, 1),
      sprintOrAlt: readButtonPressed(pad, 2),
      boardVehicle: readButtonPressed(pad, 3),
      lb: readButtonPressed(pad, 4),
      rb: readButtonPressed(pad, 5),
      back: readButtonPressed(pad, 8),
      start: readButtonPressed(pad, 9),
      l3: readButtonPressed(pad, 10),
      r3: readButtonPressed(pad, 11),
      dpadUp: readButtonPressed(pad, 12) || hatUp,
      dpadDown: readButtonPressed(pad, 13) || hatDown,
      dpadLeft: readButtonPressed(pad, 14) || hatLeft,
      dpadRight: readButtonPressed(pad, 15) || hatRight,
    },
  };
}

export function selectActiveGamepad(
  pads: ReadonlyArray<GamepadLike | null | undefined>,
  preferredIndex: number | null = null
): GamepadLike | null {
  if (preferredIndex !== null) {
    const preferred = pads[preferredIndex];
    if (preferred && preferred.connected) return preferred;
  }
  for (let i = 0; i < pads.length; i++) {
    const p = pads[i];
    if (p && p.connected && p.buttons.length >= 8 && p.axes.length >= 2) {
      return p;
    }
  }
  return null;
}

export function createGamepadEdgeTracker(): GamepadEdgeTracker {
  return { prev: { ...EMPTY_BUTTONS }, prevLt: false, prevRt: false };
}

export function stepGamepadEdges(
  tracker: GamepadEdgeTracker,
  readout: GamepadReadout
): GamepadEdgeEvents {
  const cur = readout.buttons;
  const prev = tracker.prev;
  const ltNow = readout.brake > 0.35;
  const rtNow = readout.throttle > 0.35;
  const edges: GamepadEdgeEvents = {
    start: cur.start && !prev.start,
    back: cur.back && !prev.back,
    boardVehicle: cur.boardVehicle && !prev.boardVehicle,
    jumpOrHandbrake: cur.jumpOrHandbrake && !prev.jumpOrHandbrake,
    missionOrBack: cur.missionOrBack && !prev.missionOrBack,
    sprintOrAlt: cur.sprintOrAlt && !prev.sprintOrAlt,
    lb: cur.lb && !prev.lb,
    rb: cur.rb && !prev.rb,
    lt: ltNow && !tracker.prevLt,
    rt: rtNow && !tracker.prevRt,
    l3: cur.l3 && !prev.l3,
    r3: cur.r3 && !prev.r3,
    dpadUp: cur.dpadUp && !prev.dpadUp,
    dpadDown: cur.dpadDown && !prev.dpadDown,
    dpadLeft: cur.dpadLeft && !prev.dpadLeft,
    dpadRight: cur.dpadRight && !prev.dpadRight,
  };
  tracker.prev = { ...cur };
  tracker.prevLt = ltNow;
  tracker.prevRt = rtNow;
  return edges;
}

export function isGamepadLiveInput(readout: GamepadReadout): boolean {
  if (!readout.connected) return false;
  if (
    Math.hypot(readout.moveX, readout.moveY) > 0.08 ||
    Math.hypot(readout.lookX, readout.lookY) > 0.08 ||
    readout.throttle > 0.05 ||
    readout.brake > 0.05
  ) {
    return true;
  }
  const b = readout.buttons;
  return Boolean(
    b.jumpOrHandbrake ||
      b.missionOrBack ||
      b.sprintOrAlt ||
      b.boardVehicle ||
      b.lb ||
      b.rb ||
      b.back ||
      b.start ||
      b.l3 ||
      b.r3 ||
      b.dpadUp ||
      b.dpadDown ||
      b.dpadLeft ||
      b.dpadRight
  );
}

export function shouldAllowGamepadRumble(
  activeInputDevice: 'kbm' | 'gamepad',
  connected: boolean,
  vibrationEnabled: boolean
): boolean {
  return connected && vibrationEnabled && activeInputDevice === 'gamepad';
}

export function triggerGamepadRumble(
  padIndex: number | null,
  durationMs: number,
  weakMagnitude: number,
  strongMagnitude: number
): void {
  if (padIndex === null || typeof navigator === 'undefined' || !navigator.getGamepads) return;
  try {
    const pad = navigator.getGamepads()[padIndex] as
      | (Gamepad & {
          vibrationActuator?: {
            playEffect?: (
              type: string,
              params: {
                startDelay: number;
                duration: number;
                weakMagnitude: number;
                strongMagnitude: number;
              }
            ) => Promise<unknown>;
          };
        })
      | null
      | undefined;
    const actuator = pad?.vibrationActuator;
    if (actuator && typeof actuator.playEffect === 'function') {
      void actuator
        .playEffect('dual-rumble', {
          startDelay: 0,
          duration: Math.max(30, Math.min(450, Math.round(durationMs))),
          weakMagnitude: Math.max(0, Math.min(1, weakMagnitude)),
          strongMagnitude: Math.max(0, Math.min(1, strongMagnitude)),
        })
        .catch(() => undefined);
    }
  } catch {
    // Ignore browsers/controllers that do not expose dual-rumble haptics
  }
}

export interface SurfaceRumbleParams {
  surface: DrivingSurface;
  prevSurface?: DrivingSurface | null;
  speedMs: number;
  maxSpeedMs: number;
  lateralSpeedMs: number;
  handbrake: boolean;
  vehicleKind: VehicleKind;
  distTraveledM: number;
  suspVel: number;
}

export interface SurfaceRumbleOutput {
  weakMagnitude: number;
  strongMagnitude: number;
  durationMs: number;
  curbBump: boolean;
}

function isProtrudingSurface(surface: DrivingSurface): boolean {
  return surface === 'cobblestone' || surface === 'grass' || surface === 'offroad';
}

/**
 * Computes controller rumble ONLY for protruding/elevated terrain surfaces
 * (cobblestone sidewalks/plazas, grass parks, off-road dirt), curb transitions,
 * and sharp street bumps/suspension jolts — leaving normal street asphalt smooth.
 */
export function computeVehicleSurfaceRumble(params: SurfaceRumbleParams): SurfaceRumbleOutput {
  const absSpeed = Math.abs(params.speedMs);
  const absSuspVel = Math.abs(params.suspVel);
  const speedNorm = Math.min(1, absSpeed / Math.max(10, params.maxSpeedMs));
  const rollFactor = Math.min(1, Math.max(0, (absSpeed - 1.1) / 9));

  const curbBump =
    Boolean(params.prevSurface) &&
    params.prevSurface !== params.surface &&
    absSpeed >= 2.0 &&
    isProtrudingSurface(params.prevSurface!) !== isProtrudingSurface(params.surface);

  const onProtruding = isProtrudingSurface(params.surface);
  const streetBumpActive = absSuspVel >= 0.45 && absSpeed >= 2.0;

  if ((absSpeed < 1.1 && !curbBump) || (!onProtruding && !curbBump && !streetBumpActive)) {
    return {
      weakMagnitude: 0,
      strongMagnitude: 0,
      durationMs: 0,
      curbBump: false,
    };
  }

  let weak = 0;
  let strong = 0;
  const dist = params.distTraveledM;

  if (onProtruding) {
    switch (params.surface) {
      case 'cobblestone': {
        // Sidewalk / plaza raised cobble texture
        const cobble = 0.5 + 0.5 * Math.sin(dist * 4.2);
        weak = (0.20 + 0.24 * speedNorm) * (0.72 + 0.28 * cobble) * rollFactor;
        strong = (0.17 + 0.21 * speedNorm) * (0.62 + 0.38 * cobble) * rollFactor;
        break;
      }
      case 'grass': {
        // Soft rolling thuds over parks and fields
        const turf = 0.5 + 0.5 * Math.sin(dist * 1.45 + Math.cos(dist * 0.55));
        weak = (0.16 + 0.22 * speedNorm) * (0.78 + 0.22 * turf) * rollFactor;
        strong = (0.24 + 0.30 * speedNorm) * (0.68 + 0.32 * turf) * rollFactor;
        break;
      }
      case 'offroad': {
        // Gravel, ruts, and uneven dirt
        const rut = 0.5 + 0.5 * Math.sin(dist * 2.2 + Math.cos(dist * 0.77) * 1.3);
        weak = (0.28 + 0.34 * speedNorm) * (0.74 + 0.26 * rut) * rollFactor;
        strong = (0.38 + 0.42 * speedNorm) * (0.7 + 0.3 * rut) * rollFactor;
        break;
      }
    }
  }

  // Prominent street bump / suspension impulse (works on any surface when hitting a bump)
  if (streetBumpActive) {
    const bumpStrength = Math.min(1, (absSuspVel - 0.35) / 1.3);
    weak += bumpStrength * 0.16 * rollFactor;
    strong += Math.min(0.45, absSuspVel * 0.22) * rollFactor;
  }

  // Crisp curb climb / drop impulse when crossing between street asphalt and sidewalk/terrain
  if (curbBump) {
    weak += 0.24 + 0.14 * speedNorm;
    strong += 0.36 + 0.26 * speedNorm;
  }

  // Vehicle chassis character
  if (params.vehicleKind === 'moto') {
    weak *= 1.15;
    strong *= 0.9;
  } else if (params.vehicleKind === 'suv') {
    strong *= 0.86;
  } else if (params.vehicleKind === 'chiva') {
    strong *= 1.14;
  }

  return {
    weakMagnitude: Math.max(0, Math.min(1, weak)),
    strongMagnitude: Math.max(0, Math.min(1, strong)),
    durationMs: curbBump ? 135 : 95,
    curbBump,
  };
}

