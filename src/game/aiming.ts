export interface AimAnglesResult {
  torsoYaw: number;
  armYaw: number;
  aimPitch: number;
  headYaw: number;
  headPitch: number;
}

export interface Vec3Like {
  x: number;
  y: number;
  z: number;
}

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

export function normalizeAngleRad(a: number): number {
  if (!Number.isFinite(a)) return 0;
  if (a > -Math.PI && a <= Math.PI) return a;
  const twoPi = Math.PI * 2;
  let r = ((a + Math.PI) % twoPi + twoPi) % twoPi - Math.PI;
  if (r <= -Math.PI) r += twoPi;
  return r;
}

/**
 * Solves exact local character aiming angles (torso twist + arm yaw/pitch + head look)
 * from a target vector expressed in character-root or bodyPivot local coordinates
 * relative to the right-shoulder pivot:
 *   +X = forward, +Y = up, +Z = right.
 *
 * Matches CharacterRig hierarchy where:
 *   bodyPivot.rotation.order = 'XYZ' (rotation.y = torsoYaw, positive = turn left)
 *   armR.rotation.order = 'YXZ' (rotation.y = armYaw, rotation.z = PI/2 - aimPitch)
 *   barrel points along armR local -Y axis.
 */
export function computeCharacterAimAnglesFromLocalTargetInPlace(
  lx: number,
  ly: number,
  lz: number,
  maxTorsoYaw: number,
  torsoShare: number,
  maxPitch: number,
  out: AimAnglesResult
): AimAnglesResult {
  const len = Math.hypot(lx, ly, lz);
  if (len < 1e-4) {
    out.torsoYaw = 0;
    out.armYaw = 0;
    out.aimPitch = 0;
    out.headYaw = 0;
    out.headPitch = 0;
    return out;
  }

  const ux = lx / len;
  const uy = ly / len;
  const uz = lz / len;

  // In Three.js Y-up right-handed coords:
  // Rz(PI/2 - pitch) * (0, -1, 0) = (cos(pitch), -sin(pitch), 0)
  // Ry(totalYaw) * (cos(pitch), -sin(pitch), 0) = (cos(pitch)*cos(totalYaw), -sin(pitch), -cos(pitch)*sin(totalYaw))
  // Solving for totalYaw & pitch so barrel matches (ux, uy, uz):
  const totalYaw = Math.atan2(-uz, ux);
  const rawPitch = -Math.asin(clamp(uy, -0.96, 0.96));
  const aimPitch = clamp(rawPitch, -maxPitch, maxPitch);

  const clampedShare = clamp(torsoShare, 0, 1);
  const torsoYaw = clamp(totalYaw * clampedShare, -maxTorsoYaw, maxTorsoYaw);
  const armYaw = normalizeAngleRad(totalYaw - torsoYaw);

  // Head tracks the aim target naturally within ergonomic neck limits
  out.torsoYaw = torsoYaw;
  out.armYaw = armYaw;
  out.aimPitch = aimPitch;
  out.headYaw = clamp(armYaw * 0.85, -0.78, 0.78);
  out.headPitch = clamp(-aimPitch * 0.68, -0.58, 0.58);
  return out;
}

export function computeCharacterAimAnglesFromLocalTarget(
  lx: number,
  ly: number,
  lz: number,
  maxTorsoYaw = 0.45,
  torsoShare = 0.35,
  maxPitch = 0.82
): AimAnglesResult {
  return computeCharacterAimAnglesFromLocalTargetInPlace(
    lx,
    ly,
    lz,
    maxTorsoYaw,
    torsoShare,
    maxPitch,
    { torsoYaw: 0, armYaw: 0, aimPitch: 0, headYaw: 0, headPitch: 0 }
  );
}

/**
 * Forward kinematics check: returns the unit world/root direction of the pistol barrel
 * produced by (torsoYaw, armYaw, aimPitch) in CharacterRig local space (+X fwd, +Y up, +Z right).
 */
export function computeBarrelDirectionFromAimAngles(
  torsoYaw: number,
  armYaw: number,
  aimPitch: number
): Vec3Like {
  const totalYaw = torsoYaw + armYaw;
  const cosP = Math.cos(aimPitch);
  return {
    x: cosP * Math.cos(totalYaw),
    y: -Math.sin(aimPitch),
    z: -cosP * Math.sin(totalYaw),
  };
}
