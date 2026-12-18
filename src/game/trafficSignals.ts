import { findNearestRoadNodeXZ } from './geo';

export type SignalColor = 'green' | 'yellow' | 'red';

export interface IntersectionSignalState {
  ns: SignalColor;
  ew: SignalColor;
}

interface SignalAnchorSpec {
  x: number;
  z: number;
  label: string;
  phaseOffsetSec: number;
}

/**
 * Real signalized intersections across Caldas, Antioquia resolved onto the exact
 * 1:1 connected road graph (Parque Principal, Cra 50, Cra 49, Cll 128–132 Sur, Variante Sur).
 */
const SIGNAL_ANCHORS: SignalAnchorSpec[] = [
  { x: -35, z: -36, label: 'Cra 50 x Cll 129 Sur', phaseOffsetSec: 0 },
  { x: 35, z: -38, label: 'Cra 49 x Cll 129 Sur', phaseOffsetSec: 2 },
  { x: -28, z: 34, label: 'Cra 50 x Cll 130 Sur', phaseOffsetSec: 4 },
  { x: 32, z: 36, label: 'Cra 49 x Cll 130 Sur', phaseOffsetSec: 6 },
  { x: -38, z: -120, label: 'Cra 50 x Cll 128 Sur', phaseOffsetSec: 3 },
  { x: 40, z: -120, label: 'Cra 49 x Cll 128 Sur', phaseOffsetSec: 5 },
  { x: -35, z: -215, label: 'Cra 50 x Cll 127 Sur', phaseOffsetSec: 7 },
  { x: 42, z: -215, label: 'Cra 49 x Cll 127 Sur', phaseOffsetSec: 9 },
  { x: -34, z: 120, label: 'Cra 50 x Cll 131 Sur', phaseOffsetSec: 8 },
  { x: 38, z: 120, label: 'Cra 49 x Cll 131 Sur', phaseOffsetSec: 10 },
  { x: -38, z: 215, label: 'Cra 50 x Cll 132 Sur', phaseOffsetSec: 12 },
  { x: 145, z: -46, label: 'Cra 48 x Cll 129 Sur', phaseOffsetSec: 1 },
  { x: 140, z: 38, label: 'Cra 48 x Cll 130 Sur', phaseOffsetSec: 6 },
  { x: -120, z: 229, label: 'Parque El Carrusel', phaseOffsetSec: 11 },
];

export const CALDAS_SIGNALIZED_NODES: ReadonlyArray<{
  nodeId: string;
  label: string;
  phaseOffsetSec: number;
}> = (() => {
  const seen = new Set<string>();
  const resolved: Array<{ nodeId: string; label: string; phaseOffsetSec: number }> = [];
  for (const spec of SIGNAL_ANCHORS) {
    const node = findNearestRoadNodeXZ(spec.x, spec.z, 3) ?? findNearestRoadNodeXZ(spec.x, spec.z, 1);
    if (!node || seen.has(node.id)) continue;
    seen.add(node.id);
    resolved.push({
      nodeId: node.id,
      label: spec.label,
      phaseOffsetSec: spec.phaseOffsetSec,
    });
  }
  return resolved;
})();

const SIGNAL_OFFSET_MAP = new Map<string, number>(
  CALDAS_SIGNALIZED_NODES.map((s) => [s.nodeId, s.phaseOffsetSec])
);

const GREEN_DUR = 10.5;
const YELLOW_DUR = 2.5;
const ALL_RED_DUR = 1.2;
const HALF_CYCLE = GREEN_DUR + YELLOW_DUR + ALL_RED_DUR; // 14.2s
export const FULL_SIGNAL_CYCLE_SEC = HALF_CYCLE * 2; // 28.4s

export function isSignalizedNode(nodeId: string): boolean {
  return SIGNAL_OFFSET_MAP.has(nodeId);
}

const SIG_NS_GREEN: IntersectionSignalState = Object.freeze({ ns: 'green', ew: 'red' });
const SIG_NS_YELLOW: IntersectionSignalState = Object.freeze({ ns: 'yellow', ew: 'red' });
const SIG_ALL_RED: IntersectionSignalState = Object.freeze({ ns: 'red', ew: 'red' });
const SIG_EW_GREEN: IntersectionSignalState = Object.freeze({ ns: 'red', ew: 'green' });
const SIG_EW_YELLOW: IntersectionSignalState = Object.freeze({ ns: 'red', ew: 'yellow' });

export function getSignalStateAt(nodeId: string, timeSec: number): IntersectionSignalState {
  const offset = SIGNAL_OFFSET_MAP.get(nodeId) ?? 0;
  const raw = (timeSec + offset) % FULL_SIGNAL_CYCLE_SEC;
  const t = raw < 0 ? raw + FULL_SIGNAL_CYCLE_SEC : raw;

  if (t < GREEN_DUR) {
    return SIG_NS_GREEN;
  }
  if (t < GREEN_DUR + YELLOW_DUR) {
    return SIG_NS_YELLOW;
  }
  if (t < HALF_CYCLE) {
    return SIG_ALL_RED;
  }
  const t2 = t - HALF_CYCLE;
  if (t2 < GREEN_DUR) {
    return SIG_EW_GREEN;
  }
  if (t2 < GREEN_DUR + YELLOW_DUR) {
    return SIG_EW_YELLOW;
  }
  return SIG_ALL_RED;
}

/**
 * Returns true if traffic approaching along the given unit vector (dx, dz)
 * must stop for a red or yellow light at `nodeId`.
 */
export function mustStopForSignal(
  nodeId: string,
  approachDx: number,
  approachDz: number,
  timeSec: number
): boolean {
  if (!SIGNAL_OFFSET_MAP.has(nodeId)) return false;
  const state = getSignalStateAt(nodeId, timeSec);
  const isNorthSouth = Math.abs(approachDz) >= Math.abs(approachDx);
  const myColor = isNorthSouth ? state.ns : state.ew;
  return myColor !== 'green';
}
