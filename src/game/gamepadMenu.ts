import type { GamepadEdgeEvents, GamepadProfile, GamepadReadout } from './gamepad';

export type NavDirection = 'up' | 'down' | 'left' | 'right';

export interface RectBox {
  x: number;
  y: number;
  width: number;
  height: number;
  disabled?: boolean;
}

export interface GamepadMenuRepeater {
  heldDir: NavDirection | null;
  nextRepeatMs: number;
  prevLb: boolean;
  prevRb: boolean;
  prevSprintOrAlt: boolean;
}

export interface GamepadMenuEvent {
  dir: NavDirection | null;
  confirm: boolean;
  back: boolean;
  start: boolean;
  altX: boolean;
  altY: boolean;
  lb: boolean;
  rb: boolean;
}

export interface GamepadMenuHints {
  confirm: string;
  back: string;
  tabPrev: string;
  tabNext: string;
  altX: string;
  altY: string;
  start: string;
}

export function getGamepadMenuHints(profile: GamepadProfile): GamepadMenuHints {
  switch (profile) {
    case 'playstation':
      return {
        confirm: '✕',
        back: '○',
        tabPrev: 'L1',
        tabNext: 'R1',
        altX: '□',
        altY: '△',
        start: 'Options',
      };
    case 'switch':
      return {
        confirm: 'B',
        back: 'A',
        tabPrev: 'L',
        tabNext: 'R',
        altX: 'Y',
        altY: 'X',
        start: '+',
      };
    case 'xbox':
    default:
      return {
        confirm: 'A',
        back: 'B',
        tabPrev: 'LB',
        tabNext: 'RB',
        altX: 'X',
        altY: 'Y',
        start: 'Menu',
      };
  }
}

export function createGamepadMenuRepeater(): GamepadMenuRepeater {
  return {
    heldDir: null,
    nextRepeatMs: 0,
    prevLb: false,
    prevRb: false,
    prevSprintOrAlt: false,
  };
}

/**
 * Spatial 2D focus navigation across any set of rectangular UI controls.
 * Favors aligned columns for up/down and same-row siblings for left/right.
 */
export function selectNextSpatialIndex(
  rects: ReadonlyArray<RectBox>,
  currentIndex: number,
  dir: NavDirection
): number {
  if (rects.length === 0) return -1;
  if (currentIndex < 0 || currentIndex >= rects.length || rects[currentIndex].disabled) {
    for (let i = 0; i < rects.length; i++) {
      if (!rects[i].disabled) return i;
    }
    return -1;
  }

  const cur = rects[currentIndex];
  const curCx = cur.x + cur.width * 0.5;
  const curCy = cur.y + cur.height * 0.5;
  const curRight = cur.x + cur.width;
  const curBottom = cur.y + cur.height;

  let bestIdx = currentIndex;
  let bestScore = Infinity;

  for (let i = 0; i < rects.length; i++) {
    if (i === currentIndex || rects[i].disabled) continue;
    const r = rects[i];
    const rCx = r.x + r.width * 0.5;
    const rCy = r.y + r.height * 0.5;
    const dx = rCx - curCx;
    const dy = rCy - curCy;

    let primary = 0;
    let perp = 0;
    let overlap = false;

    if (dir === 'up') {
      if (dy >= -3) continue;
      primary = -dy;
      perp = Math.abs(dx);
      overlap = Math.min(curRight, r.x + r.width) - Math.max(cur.x, r.x) > 4;
    } else if (dir === 'down') {
      if (dy <= 3) continue;
      primary = dy;
      perp = Math.abs(dx);
      overlap = Math.min(curRight, r.x + r.width) - Math.max(cur.x, r.x) > 4;
    } else if (dir === 'left') {
      if (dx >= -3) continue;
      primary = -dx;
      perp = Math.abs(dy);
      overlap = Math.min(curBottom, r.y + r.height) - Math.max(cur.y, r.y) > 4;
    } else {
      if (dx <= 3) continue;
      primary = dx;
      perp = Math.abs(dy);
      overlap = Math.min(curBottom, r.y + r.height) - Math.max(cur.y, r.y) > 4;
    }

    // Strongly favor candidates whose cross-axis overlaps the current control
    const perpWeight = overlap ? 0.35 : 2.4;
    const score = primary + perp * perpWeight + (overlap ? 0 : 120);
    if (score < bestScore) {
      bestScore = score;
      bestIdx = i;
    }
  }

  return bestIdx;
}

function readHeldNavDirection(readout: GamepadReadout, stickThresh = 0.55): NavDirection | null {
  const b = readout.buttons;
  if (b.dpadUp) return 'up';
  if (b.dpadDown) return 'down';
  if (b.dpadLeft) return 'left';
  if (b.dpadRight) return 'right';

  const ax = readout.moveX;
  const ay = readout.moveY;
  if (Math.abs(ax) >= Math.abs(ay)) {
    if (ax <= -stickThresh) return 'left';
    if (ax >= stickThresh) return 'right';
  } else {
    if (ay <= -stickThresh) return 'up';
    if (ay >= stickThresh) return 'down';
  }
  return null;
}

/**
 * Converts raw gamepad D-Pad, left stick, and face/shoulder buttons into
 * clean discrete menu navigation events with console-style repeat timing.
 */
export function stepGamepadMenuNav(
  repeater: GamepadMenuRepeater,
  readout: GamepadReadout,
  edges: GamepadEdgeEvents,
  nowMs: number,
  options: { allowStickNav?: boolean; initialDelayMs?: number; repeatIntervalMs?: number } = {}
): GamepadMenuEvent {
  const allowStick = options.allowStickNav ?? true;
  const initialDelayMs = options.initialDelayMs ?? 330;
  const repeatIntervalMs = options.repeatIntervalMs ?? 135;

  const lbEdge = readout.buttons.lb && !repeater.prevLb;
  const rbEdge = readout.buttons.rb && !repeater.prevRb;
  const altXEdge = readout.buttons.sprintOrAlt && !repeater.prevSprintOrAlt;
  repeater.prevLb = readout.buttons.lb;
  repeater.prevRb = readout.buttons.rb;
  repeater.prevSprintOrAlt = readout.buttons.sprintOrAlt;

  let dir: NavDirection | null = null;
  let heldNow: NavDirection | null = null;

  if (edges.dpadUp) dir = 'up';
  else if (edges.dpadDown) dir = 'down';
  else if (edges.dpadLeft) dir = 'left';
  else if (edges.dpadRight) dir = 'right';

  if (allowStick) {
    heldNow = readHeldNavDirection(readout);
  } else {
    const b = readout.buttons;
    heldNow = b.dpadUp ? 'up' : b.dpadDown ? 'down' : b.dpadLeft ? 'left' : b.dpadRight ? 'right' : null;
  }

  if (dir !== null) {
    repeater.heldDir = dir;
    repeater.nextRepeatMs = nowMs + initialDelayMs;
  } else if (heldNow !== null) {
    if (repeater.heldDir !== heldNow) {
      repeater.heldDir = heldNow;
      repeater.nextRepeatMs = nowMs + initialDelayMs;
      dir = heldNow;
    } else if (nowMs >= repeater.nextRepeatMs) {
      repeater.nextRepeatMs = nowMs + repeatIntervalMs;
      dir = heldNow;
    }
  } else {
    repeater.heldDir = null;
    repeater.nextRepeatMs = 0;
  }

  return {
    dir,
    confirm: edges.jumpOrHandbrake,
    back: edges.missionOrBack,
    start: edges.start,
    altX: altXEdge,
    altY: edges.boardVehicle,
    lb: lbEdge,
    rb: rbEdge,
  };
}

// =============================================================================
// DOM SPATIAL FOCUS BRIDGE FOR ALL MENUS & MODALS
// =============================================================================

const FOCUS_ATTR = 'data-gp-focused';

export function clearGamepadMenuFocus(): void {
  if (typeof document === 'undefined') return;
  const prev = document.querySelectorAll(`[${FOCUS_ATTR}="true"]`);
  for (let i = 0; i < prev.length; i++) {
    prev[i].removeAttribute(FOCUS_ATTR);
  }
}

export function setGamepadFocusedElement(el: HTMLElement | null): void {
  clearGamepadMenuFocus();
  if (!el) return;
  el.setAttribute(FOCUS_ATTR, 'true');
  el.focus({ preventScroll: true });
  if (typeof el.scrollIntoView === 'function') {
    el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }
}

function getMenuFocusableElements(container: HTMLElement): HTMLElement[] {
  const raw = container.querySelectorAll<HTMLElement>(
    'button:not([disabled]), input[type="range"]:not([disabled]), input[type="checkbox"]:not([disabled]), [data-gp-focusable="true"]'
  );
  const out: HTMLElement[] = [];
  for (let i = 0; i < raw.length; i++) {
    const el = raw[i];
    if (el.getAttribute('data-gp-skip') === 'true') continue;
    const rect = el.getBoundingClientRect();
    if (rect.width < 4 || rect.height < 4) continue;
    out.push(el);
  }
  return out;
}

export function ensureDefaultGamepadFocus(container: HTMLElement): HTMLElement | null {
  const existing = container.querySelector<HTMLElement>(`[${FOCUS_ATTR}="true"]`);
  if (existing && existing.isConnected && !existing.hasAttribute('disabled')) {
    const r = existing.getBoundingClientRect();
    if (r.width >= 4 && r.height >= 4) return existing;
  }
  const items = getMenuFocusableElements(container);
  if (items.length === 0) return null;
  const preferred =
    items.find((el) => el.getAttribute('data-gp-default') === 'true') ?? items[0];
  setGamepadFocusedElement(preferred);
  return preferred;
}

function stepRangeInputBy(input: HTMLInputElement, deltaSign: 1 | -1): boolean {
  const min = Number(input.min || 0);
  const max = Number(input.max || 100);
  const baseStep = Number(input.step || 1);
  const customStep = Number(input.getAttribute('data-gp-step') || 0);
  const step = customStep > 0 ? customStep : baseStep * (max - min > 100 ? 2 : 1);
  const cur = Number(input.value);
  const next = Math.max(min, Math.min(max, cur + deltaSign * step));
  if (next === cur) return false;

  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
  if (setter) {
    setter.call(input, String(next));
  } else {
    input.value = String(next);
  }
  input.dispatchEvent(new Event('input', { bubbles: true }));
  input.dispatchEvent(new Event('change', { bubbles: true }));
  return true;
}

/**
 * Applies a discrete controller menu event to any active DOM menu/modal container.
 * Returns true if the event was consumed by a focused element or direction move.
 */
export function applyGamepadMenuEventToDom(
  container: HTMLElement,
  ev: GamepadMenuEvent
): boolean {
  const items = getMenuFocusableElements(container);
  if (items.length === 0) return false;

  let current = container.querySelector<HTMLElement>(`[${FOCUS_ATTR}="true"]`);
  let curIdx = current ? items.indexOf(current) : -1;

  if (curIdx < 0) {
    current = ensureDefaultGamepadFocus(container);
    curIdx = current ? items.indexOf(current) : 0;
  }

  if (ev.dir) {
    // Allow Left/Right on range sliders to scrub the slider value cleanly
    if (
      current &&
      current instanceof HTMLInputElement &&
      current.type === 'range' &&
      (ev.dir === 'left' || ev.dir === 'right')
    ) {
      stepRangeInputBy(current, ev.dir === 'right' ? 1 : -1);
      return true;
    }

    const rects: RectBox[] = items.map((el) => {
      const r = el.getBoundingClientRect();
      return { x: r.left, y: r.top, width: r.width, height: r.height };
    });
    const nextIdx = selectNextSpatialIndex(rects, curIdx, ev.dir);
    if (nextIdx >= 0 && nextIdx < items.length) {
      setGamepadFocusedElement(items[nextIdx]);
      return true;
    }
  }

  if (ev.confirm && current) {
    if (current instanceof HTMLInputElement && current.type === 'range') {
      stepRangeInputBy(current, 1);
    } else {
      current.click();
    }
    return true;
  }

  return false;
}
