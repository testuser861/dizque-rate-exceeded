import {
  groundHeightAtXZ,
  isLineBlockedByBuildingXZ,
  latToZ,
  lngToX,
} from './geo';
import type { Pedestrian, PlayerState } from './types';

export const SPEED_THREAT_QUOTES = [
  '¡EY, CUIDADO QUE VIENE CON TODO!',
  '¡APÁRTENSE! ¡ESE MAN NO VA A FRENAR!',
  '¡LOCO, BAJE LA VELOCIDAD!',
  '¡AYYY! ¡ME VA A TIRAR EL CARRO ENCIMA!',
] as const;

export const HIT_SURVIVED_QUOTES = [
  '¡AYYY! ¡ME ATROPELLÓ! ¡CASI ME MATA!',
  '¡AUXILIO! ¡ESTE LOCO ME DIO CON EL CARRO!',
  '¡QUÉ GOLPE! ¡MIRA POR DÓNDE MANEJAS!',
  '¡POLICÍA! ¡ME ATROPELLARON!',
] as const;

export const AIM_THREAT_QUOTES = [
  '¡NO ME APUNTE! ¡POR FAVOR, BAJE EL ARMA!',
  '¡AYUDA! ¡ME ESTÁN APUNTANDO CON UN ARMA!',
  '¡TRANQUILO, NO DISPARE! ¡ME RINDO!',
  '¡CUIDADO! ¡ESTÁ APUNTANDO HACIA ACÁ!',
] as const;

export const POLICE_AIM_QUOTES = [
  '¡BAJE EL ARMA AHORA MISMO!',
  '¡SUELTE EL ARMA! ¡MANOS ARRIBA!',
  '¡POLICÍA! ¡NO SE ATREVA A DISPARAR!',
] as const;

export const WITNESS_KILL_QUOTES = [
  '¡DIOS MÍO! ¡LO MATÓ! ¡AUXILIO!',
  '¡ASESINO! ¡ACABA DE MATAR A ALGUIEN!',
  '¡CORRAN! ¡MATÓ A UNA PERSONA!',
  '¡POLICÍA YA! ¡HUBO UN HOMICIDIO!',
] as const;

export const POLICE_WITNESS_KILL_QUOTES = [
  '¡HOMICIDIO EN LA ZONA! ¡ABRAN FUEGO!',
  '¡SUELTE EL ARMA! ¡POLICÍA!',
  '¡SOLICITANDO REFUERZOS! ¡SOSPECHOSO ARMADO!',
] as const;

export function pickReactionQuote(
  quotes: readonly string[],
  seed = 0,
  rng: () => number = Math.random
): string {
  const idx = Math.abs(seed + Math.floor(rng() * quotes.length)) % quotes.length;
  return quotes[idx];
}

export function getPedDialogueKind(ped: Pedestrian): 'calm' | 'danger' | 'police' {
  if (ped.dialogueKind) return ped.dialogueKind;
  if (ped.dialogueText && ped.calmQuote && ped.dialogueText === ped.calmQuote) {
    return 'calm';
  }
  if (ped.role === 'police' && ped.state === 'combat') {
    return 'police';
  }
  return 'danger';
}

export function setPedReactionDialogue(
  ped: Pedestrian,
  text: string | null,
  kind: 'calm' | 'danger' | 'police',
  durationSec: number,
  cooldownSec = 1.5
): void {
  ped.dialogueText = text;
  ped.dialogueKind = kind;
  ped.dialogueTimer = durationSec;
  if (cooldownSec > 0) {
    ped.dialogueCooldown = Math.max(ped.dialogueCooldown ?? 0, cooldownSec);
  }
}

/**
 * Alerts pedestrians directly in the player's armed weapon line of sight (both on foot
 * and while aiming/shooting from a vehicle) without panicking uninvolved bystanders.
 */
export function triggerAimedWeaponPanic(
  rayOx: number,
  rayOy: number,
  rayOz: number,
  rayDx: number,
  rayDy: number,
  rayDz: number,
  maxRangeM: number,
  player: PlayerState,
  peds: Pedestrian[],
  rng: () => number = Math.random
): number {
  const rayLen = Math.hypot(rayDx, rayDy, rayDz) || 1;
  const udx = rayDx / rayLen;
  const udy = rayDy / rayLen;
  const udz = rayDz / rayLen;
  const shooterX = lngToX(player.lng);
  const shooterZ = latToZ(player.lat);
  const effectiveRange = Math.min(28, Math.max(4, maxRangeM));
  let alerted = 0;

  for (let i = 0; i < peds.length; i++) {
    const ped = peds[i];
    if (ped.state === 'ko' || (ped.hp ?? 100) <= 0) continue;

    const px = lngToX(ped.lng);
    const pz = latToZ(ped.lat);
    const pgy = groundHeightAtXZ(px, pz);
    const py = pgy + 1.05;

    const dx = px - rayOx;
    const dy = py - rayOy;
    const dz = pz - rayOz;
    const proj = dx * udx + dy * udy + dz * udz;
    if (proj < 0.7 || proj > effectiveRange) continue;

    const cx = rayOx + udx * proj - px;
    const cy = rayOy + udy * proj - py;
    const cz = rayOz + udz * proj - pz;
    if (Math.abs(cy) > 1.35) continue;
    const perpSq = cx * cx + cy * cy + cz * cz;
    const coneRadius = 1.2 + proj * 0.02;
    if (perpSq > coneRadius * coneRadius) continue;

    if (isLineBlockedByBuildingXZ(shooterX, shooterZ, px, pz)) continue;

    if (ped.role === 'police') {
      const wasCombat = ped.state === 'combat';
      ped.state = 'combat';
      ped.panicTimer = 0;
      ped.combatAggroTimer = Math.max(ped.combatAggroTimer ?? 0, 22);
      if (!wasCombat && !ped.sourceVehicleId) {
        ped.combatReactionTimer = Math.max(ped.combatReactionTimer ?? 0, 0.85 + rng() * 0.35);
      }
      ped.equippedWeapon = 'pistol';
      ped.fireCooldown = Math.min(ped.fireCooldown ?? 0.55, 0.55);
      if ((ped.aimPanicCooldown ?? 0) <= 0) {
        setPedReactionDialogue(
          ped,
          pickReactionQuote(POLICE_AIM_QUOTES, i, rng),
          'police',
          5.5,
          2.2
        );
        ped.aimPanicCooldown = 2.4;
      }
      alerted++;
      continue;
    }

    ped.state = 'flee';
    ped.panicTimer = Math.max(ped.panicTimer ?? 0, 6.5);
    ped.panicOriginX = shooterX;
    ped.panicOriginZ = shooterZ;
    ped.isCrossing = false;
    ped.waitAtSignal = false;
    if ((ped.aimPanicCooldown ?? 0) <= 0 || !ped.dialogueText || getPedDialogueKind(ped) === 'calm') {
      setPedReactionDialogue(
        ped,
        pickReactionQuote(AIM_THREAT_QUOTES, i, rng),
        'danger',
        5.5,
        2.0
      );
      ped.aimPanicCooldown = 2.4;
    }
    alerted++;
  }

  return alerted;
}

/**
 * Triggers horrified witness reactions and police engagement when nearby NPCs witness
 * the player killing someone (by firearm, melee, or lethal vehicle collision).
 */
export function triggerWitnessKillPanic(
  killX: number,
  killZ: number,
  _player: PlayerState,
  peds: Pedestrian[],
  excludePedId: string | null = null,
  rng: () => number = Math.random
): number {
  const maxHearSq = 25 * 25;
  const closeHearSq = 13 * 13;
  let witnesses = 0;

  for (let i = 0; i < peds.length; i++) {
    const ped = peds[i];
    if (ped.id === excludePedId) continue;
    if (ped.state === 'ko' || (ped.hp ?? 100) <= 0) continue;

    const px = lngToX(ped.lng);
    const pz = latToZ(ped.lat);
    const dx = px - killX;
    const dz = pz - killZ;
    const dSq = dx * dx + dz * dz;
    if (dSq > maxHearSq) continue;

    const blocked = dSq > closeHearSq && isLineBlockedByBuildingXZ(px, pz, killX, killZ);
    if (blocked) continue;

    witnesses++;
    if (ped.role === 'police') {
      const wasCombat = ped.state === 'combat';
      ped.state = 'combat';
      ped.panicTimer = 0;
      ped.combatAggroTimer = Math.max(ped.combatAggroTimer ?? 0, 30);
      if (!wasCombat && !ped.sourceVehicleId) {
        ped.combatReactionTimer = Math.max(ped.combatReactionTimer ?? 0, 0.8 + rng() * 0.35);
      }
      ped.equippedWeapon = 'pistol';
      ped.fireCooldown = Math.min(ped.fireCooldown ?? 0.5, 0.5);
      setPedReactionDialogue(
        ped,
        pickReactionQuote(POLICE_WITNESS_KILL_QUOTES, i, rng),
        'police',
        6.5,
        1.5
      );
    } else {
      ped.state = 'flee';
      ped.panicTimer = Math.max(ped.panicTimer ?? 0, 11.5);
      ped.panicOriginX = killX;
      ped.panicOriginZ = killZ;
      ped.isCrossing = false;
      ped.waitAtSignal = false;
      setPedReactionDialogue(
        ped,
        pickReactionQuote(WITNESS_KILL_QUOTES, i, rng),
        'danger',
        6.5,
        1.5
      );
    }
  }

  return witnesses;
}

export interface SpeechBubbleCandidate {
  ped: Pedestrian | null;
  x: number;
  y: number;
  dist: number;
  staredAt: boolean;
  aimedAt: boolean;
  priority: number;
  kind: 'calm' | 'danger' | 'police';
}

export function createSpeechBubblePool(size = 24): SpeechBubbleCandidate[] {
  return Array.from({ length: size }, () => ({
    ped: null,
    x: 0,
    y: 0,
    dist: Infinity,
    staredAt: false,
    aimedAt: false,
    priority: 0,
    kind: 'calm',
  }));
}

export interface SpeechBubbleSelectionConfig {
  playerInVehicle: boolean;
  playerX: number;
  playerZ: number;
  camPosX: number;
  camPosY: number;
  camPosZ: number;
  camFwdX: number;
  camFwdY: number;
  camFwdZ: number;
  vpW: number;
  vpH: number;
  dt: number;
  aimingWeapon: boolean;
  /** ID of the pedestrian currently inside the player's crosshair on foot (or null if none). */
  aimedPedId?: string | null;
  /** Projects world (x, y, z) to screen pixels, returning false if behind camera / outside frustum. */
  projectToScreen: (
    wx: number,
    wy: number,
    wz: number,
    out: { x: number; y: number }
  ) => boolean;
  checkLineOfSight?: boolean;
  maxTotalSlots?: number;
  maxNonStaredCalm?: number;
  maxNonStaredTotal?: number;
  stareDotThreshold?: number;
  stareDwellThresholdSec?: number;
}

export interface DrivingCenterExclusionRect {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

const _drivingCenterRectScratch: DrivingCenterExclusionRect = {
  left: 0,
  right: 0,
  top: 0,
  bottom: 0,
};

export function getDrivingCenterExclusionRect(
  vpW: number,
  vpH: number,
  out: DrivingCenterExclusionRect = _drivingCenterRectScratch
): DrivingCenterExclusionRect {
  out.left = vpW * 0.30;
  out.right = vpW * 0.70;
  out.top = vpH * 0.21;
  out.bottom = vpH * 0.80;
  return out;
}

export function isBubbleInDrivingCenterZone(
  x: number,
  y: number,
  vpW: number,
  vpH: number
): boolean {
  const r = getDrivingCenterExclusionRect(vpW, vpH, _drivingCenterRectScratch);
  const halfBubbleW = 94;
  const bubbleH = 54;
  return x + halfBubbleW > r.left && x - halfBubbleW < r.right && y > r.top && y - bubbleH < r.bottom;
}

function clampVal(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

const MAX_DRIVING_LOCAL_NUDGE_PX = 18;

function tryFitDrivingBubbleNearNpc(
  sx: number,
  sy: number,
  vpW: number,
  vpH: number,
  out: { x: number; y: number }
): boolean {
  const safeMinX = Math.min(vpW * 0.45, 102);
  const safeMaxX = Math.max(vpW * 0.55, vpW - 102);
  const safeMinY = Math.min(vpH * 0.4, 62);
  const safeMaxY = Math.max(vpH * 0.6, vpH - 18);

  const tx = clampVal(sx, safeMinX, safeMaxX);
  const ty = clampVal(sy, safeMinY, safeMaxY);

  if (!isBubbleInDrivingCenterZone(tx, ty, vpW, vpH)) {
    out.x = tx;
    out.y = ty;
    return true;
  }

  // Allow only a tight local nudge (<= 40px) when the NPC is right on the border of the center corridor
  // so the bubble remains firmly attached over the NPC without drifting across the screen.
  const rect = getDrivingCenterExclusionRect(vpW, vpH, _drivingCenterRectScratch);
  const leftEdgeX = Math.max(safeMinX, rect.left - 96);
  const rightEdgeX = Math.min(safeMaxX, rect.right + 96);
  const topEdgeY = Math.max(safeMinY, rect.top - 2);

  let bestX = tx;
  let bestY = ty;
  let bestDist = Infinity;

  if (tx < vpW * 0.5 && Math.abs(leftEdgeX - sx) <= MAX_DRIVING_LOCAL_NUDGE_PX) {
    const d = Math.hypot(leftEdgeX - sx, ty - sy);
    if (!isBubbleInDrivingCenterZone(leftEdgeX, ty, vpW, vpH) && d < bestDist) {
      bestDist = d;
      bestX = leftEdgeX;
      bestY = ty;
    }
  }
  if (tx >= vpW * 0.5 && Math.abs(rightEdgeX - sx) <= MAX_DRIVING_LOCAL_NUDGE_PX) {
    const d = Math.hypot(rightEdgeX - sx, ty - sy);
    if (!isBubbleInDrivingCenterZone(rightEdgeX, ty, vpW, vpH) && d < bestDist) {
      bestDist = d;
      bestX = rightEdgeX;
      bestY = ty;
    }
  }
  if (Math.abs(topEdgeY - sy) <= MAX_DRIVING_LOCAL_NUDGE_PX) {
    const d = Math.hypot(tx - sx, topEdgeY - sy);
    if (!isBubbleInDrivingCenterZone(tx, topEdgeY, vpW, vpH) && d < bestDist) {
      bestDist = d;
      bestX = tx;
      bestY = topEdgeY;
    }
  }

  if (bestDist <= MAX_DRIVING_LOCAL_NUDGE_PX) {
    out.x = bestX;
    out.y = bestY;
    return true;
  }

  return false;
}

const _projScreenScratch = { x: 0, y: 0 };
const _deflectScratch = { x: 0, y: 0 };

/**
 * Filters, prioritizes, and de-overlaps visible pedestrian speech bubbles in-place with zero heap allocations:
 *  - Enforces a strict maximum of 3 simultaneous bubbles, allowing a 4th ONLY when the player
 *    is on foot and that 4th NPC is inside the player's aim crosshair.
 *  - Anchors every bubble firmly to its NPC's projected head position (no screen-lag detachment).
 *  - While driving, keeps the center street corridor completely clear without pulling bubbles far from NPCs.
 */
export function selectVisibleSpeechBubbles(
  peds: ReadonlyArray<Pedestrian>,
  pool: SpeechBubbleCandidate[],
  outSlots: SpeechBubbleCandidate[],
  cfg: SpeechBubbleSelectionConfig
): number {
  const {
    playerInVehicle,
    playerX,
    playerZ,
    camPosX,
    camPosY,
    camPosZ,
    camFwdX,
    camFwdY,
    camFwdZ,
    vpW,
    vpH,
    dt,
    aimingWeapon,
    aimedPedId,
    projectToScreen,
    checkLineOfSight = true,
    maxTotalSlots = 3,
    maxNonStaredCalm = 2,
    maxNonStaredTotal = 3,
    stareDotThreshold = 0.968,
    stareDwellThresholdSec = 0.35,
  } = cfg;

  let candidateCount = 0;

  for (let i = 0; i < peds.length; i++) {
    const ped = peds[i];
    const hp = ped.hp ?? 100;
    if (hp <= 0) {
      ped.gazeDwellSec = 0;
      continue;
    }

    const pedX = lngToX(ped.lng);
    const pedZ = latToZ(ped.lat);
    const dx = pedX - playerX;
    const dz = pedZ - playerZ;
    if (dx > 28 || dx < -28 || dz > 28 || dz < -28) {
      ped.gazeDwellSec = 0;
      continue;
    }
    const distSq = dx * dx + dz * dz;
    if (distSq > 28 * 28) {
      ped.gazeDwellSec = 0;
      continue;
    }

    const pgy = groundHeightAtXZ(pedX, pedZ);
    const headY = pgy + 1.55;
    const vx = pedX - camPosX;
    const vy = headY - camPosY;
    const vz = pedZ - camPosZ;
    const camDist = Math.hypot(vx, vy, vz) || 1;
    const camDot = (vx * camFwdX + vy * camFwdY + vz * camFwdZ) / camDist;

    const losClear = !checkLineOfSight || !isLineBlockedByBuildingXZ(camPosX, camPosZ, pedX, pedZ);
    const inGazeCone = camDist <= 23 && camDot >= stareDotThreshold;
    if (inGazeCone && losClear) {
      ped.gazeDwellSec = Math.min(3.0, (ped.gazeDwellSec ?? 0) + dt * (aimingWeapon ? 2.5 : 1.0));
    } else {
      ped.gazeDwellSec = Math.max(0, (ped.gazeDwellSec ?? 0) - dt * 2.2);
    }

    const staredAt = (ped.gazeDwellSec ?? 0) >= stareDwellThresholdSec;
    const aimedAt =
      !playerInVehicle &&
      (aimedPedId !== undefined
        ? aimedPedId !== null && ped.id === aimedPedId
        : aimingWeapon && camDist <= 28 && camDot >= 0.985 && losClear);

    // On foot: staring fixedly at a quiet pedestrian prompts them to say a calm greeting/phrase
    if (
      !playerInVehicle &&
      staredAt &&
      ped.state === 'walk' &&
      !ped.dialogueText &&
      ped.calmQuote &&
      (ped.dialogueCooldown ?? 0) <= 0
    ) {
      setPedReactionDialogue(ped, ped.calmQuote, 'calm', 4.2, 8.0);
    }

    if (!ped.dialogueText) continue;

    const kind = getPedDialogueKind(ped);
    // While driving, hide calm small talk completely so only genuine danger/witness/police reactions appear
    if (playerInVehicle && kind === 'calm') continue;
    // Do not display passive knocked-down calm chatter; keep 'danger' bubbles for alive victims who just got hit!
    if (ped.state === 'ko' && kind === 'calm') continue;

    if (camDot <= (playerInVehicle ? 0.25 : 0.35)) continue;
    if (!projectToScreen(pedX, pgy + 2.38, pedZ, _projScreenScratch)) continue;
    const sx = _projScreenScratch.x;
    const sy = _projScreenScratch.y;
    const padX = playerInVehicle ? 20 : 40;
    const padY = playerInVehicle ? 24 : 30;
    if (sx < padX || sx > vpW - padX || sy < padY || sy > vpH - padY) continue;

    let targetX = clampVal(sx, Math.min(vpW * 0.45, 102), Math.max(vpW * 0.55, vpW - 102));
    let targetY = clampVal(sy, Math.min(vpH * 0.4, 62), Math.max(vpH * 0.6, vpH - 18));
    if (playerInVehicle) {
      if (!tryFitDrivingBubbleNearNpc(sx, sy, vpW, vpH, _deflectScratch)) {
        continue;
      }
      targetX = _deflectScratch.x;
      targetY = _deflectScratch.y;
    }

    if (candidateCount >= pool.length) break;
    const dist = Math.sqrt(distSq);

    const slot = pool[candidateCount++];
    slot.ped = ped;
    slot.x = targetX;
    slot.y = targetY;
    slot.dist = dist;
    slot.staredAt = staredAt;
    slot.aimedAt = aimedAt;
    slot.kind = kind;
    // On-foot crosshair target gets top priority, followed by stared-at NPCs, danger/police reactions, then proximity
    slot.priority =
      (aimedAt ? 2500 : 0) +
      (staredAt ? 1000 : 0) +
      (kind === 'danger' ? 240 : kind === 'police' ? 200 : 40) -
      dist * 2.5;
  }

  // Insertion sort descending by priority (zero allocations)
  for (let i = 1; i < candidateCount; i++) {
    const cur = pool[i];
    let j = i - 1;
    while (j >= 0 && pool[j].priority < cur.priority) {
      pool[j + 1] = pool[j];
      j--;
    }
    pool[j + 1] = cur;
  }

  const baseSlotCap = Math.min(3, maxTotalSlots, outSlots.length);
  const absMaxSlots = Math.min(4, outSlots.length);
  let selected = 0;
  let regularSelected = 0;
  let aimedSelected = 0;
  let nonStaredSelected = 0;
  let nonStaredCalmSelected = 0;

  for (let i = 0; i < candidateCount && selected < absMaxSlots; i++) {
    const c = pool[i];
    const ped = c.ped!;
    if (c.aimedAt) {
      if (aimedSelected >= 1) continue;
    } else {
      if (regularSelected >= baseSlotCap) continue;
      if (!c.staredAt) {
        if (nonStaredSelected >= maxNonStaredTotal) continue;
        if (c.kind === 'calm' && nonStaredCalmSelected >= maxNonStaredCalm) continue;
      }
    }

    // De-overlap strictly in screen space without shifting bubbles off their NPC's head
    const overlapW = 168;
    const overlapH = 58;
    let overlapsScreen = false;
    for (let s = 0; s < selected; s++) {
      const prev = outSlots[s];
      if (Math.abs(c.x - prev.x) < overlapW && Math.abs(c.y - prev.y) < overlapH) {
        overlapsScreen = true;
        break;
      }
    }
    if (overlapsScreen && !c.aimedAt) continue;

    // Firmly keep bubble locked onto NPC head (no trailing screen interpolation lag)
    ped.bubbleScreenX = c.x;
    ped.bubbleScreenY = c.y;

    outSlots[selected++] = c;
    if (c.aimedAt) {
      aimedSelected++;
    } else {
      regularSelected++;
      if (!c.staredAt) {
        nonStaredSelected++;
        if (c.kind === 'calm') nonStaredCalmSelected++;
      }
    }
  }

  return selected;
}
