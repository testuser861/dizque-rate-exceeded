import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { EuphoriaBodyState, RagdollState, Vehicle, VehicleKind } from '../game/types';
import type { PoliceArrestMode, PoliceArrestPhase } from '../game/policeArrest';
import {
  computeRagdollTorsoFrameInPlace,
  RN_ELBOW_L,
  RN_ELBOW_R,
  RN_FOOT_L,
  RN_FOOT_R,
  RN_HAND_L,
  RN_HAND_R,
  RN_HEAD,
  RN_KNEE_L,
  RN_KNEE_R,
  RN_PELVIS,
  RN_SHOULDER_L,
  RN_SHOULDER_R,
} from '../game/ragdollPhysics';
import { getVehicleChassisSpec } from '../game/vehicleSuspension';

export interface VehicleRig {
  kind: VehicleKind;
  root: THREE.Group;
  chassisPivot: THREE.Group;
  wheelsGroup: THREE.Group;
  wheelHubs: THREE.Group[];
  motoForkPivot: THREE.Group | null;
  lod0Group: THREE.Group;
  lod1Group: THREE.Group;
  lod2Mesh: THREE.Mesh;
  shadowMesh: THREE.Mesh;
  shadowCasts: THREE.Object3D[];
  driverSeatAnchor: THREE.Group;
  driverDoorPivot: THREE.Group | null;
  npcDriverSilhouette: THREE.Group;
  steeringWheel: THREE.Object3D | null;
  hoodPivot: THREE.Group | null;
  trunkPivot: THREE.Group | null;
  hoodIntactMesh: THREE.Mesh | null;
  hoodDamagedMesh: THREE.Mesh | null;
  trunkIntactMesh: THREE.Mesh | null;
  trunkDamagedMesh: THREE.Mesh | null;
  leftDoorIntactMesh: THREE.Mesh | null;
  leftDoorDamagedMesh: THREE.Mesh | null;
  leftDoorTrimIntactMesh: THREE.Mesh | null;
  leftDoorTrimDamagedMesh: THREE.Mesh | null;
  leftDoorBandIntactMesh: THREE.Mesh | null;
  leftDoorBandDamagedMesh: THREE.Mesh | null;
  rightDoorIntactMesh: THREE.Mesh | null;
  rightDoorDamagedMesh: THREE.Mesh | null;
  rightDoorTrimIntactMesh: THREE.Mesh | null;
  rightDoorTrimDamagedMesh: THREE.Mesh | null;
  rightDoorBandIntactMesh: THREE.Mesh | null;
  rightDoorBandDamagedMesh: THREE.Mesh | null;
  wheels: THREE.Object3D[];
  frontSteerPivots: THREE.Group[];
  wheelRadius: number;
  bodyMat: THREE.MeshStandardMaterial;
  glassMat: THREE.MeshStandardMaterial;
  frontGlassMesh: THREE.Mesh | null;
  rearGlassMesh: THREE.Mesh | null;
  rightGlassMesh: THREE.Mesh | null;
  leftQuarterGlassMesh: THREE.Mesh | null;
  doorGlassMesh: THREE.Mesh | null;
  brokenFrontGlassMesh: THREE.Mesh | null;
  brokenRearGlassMesh: THREE.Mesh | null;
  brokenRightGlassMesh: THREE.Mesh | null;
  brokenLeftQuarterGlassMesh: THREE.Mesh | null;
  brokenDoorGlassMesh: THREE.Mesh | null;
  lastBrokenWindowMask: number;
  headlightLenses: THREE.MeshStandardMaterial;
  taillightMat: THREE.MeshStandardMaterial;
  taillightGroundMat: THREE.MeshBasicMaterial;
  taillightGroundGlows: THREE.Mesh[];
  sirenRedMat: THREE.MeshStandardMaterial | null;
  sirenBlueMat: THREE.MeshStandardMaterial | null;
  accentMeshes: THREE.Mesh[];
  baseColor: THREE.Color;
  lastDamageKey: number;
  lastEmissiveState: number;
  lastTaillightState: number;
  lastTailGroundHex: number;
  lastTailGroundOpacity: number;
  lastSirenState: number;
  tailSmoothIntensity: number;
  stoppedNpcHold: number;
  lastLightsActive: boolean;
  lastLod: 0 | 1 | 2;
  lastCastShadow: boolean;
}

export interface CharacterRig {
  isPolice: boolean;
  root: THREE.Group;
  bodyPivot: THREE.Group;
  headPivot: THREE.Group;
  lod1Group: THREE.Group;
  shadowMesh: THREE.Mesh;
  shadowCasts: THREE.Object3D[];
  legL: THREE.Group;
  legR: THREE.Group;
  kneeL: THREE.Group;
  kneeR: THREE.Group;
  armL: THREE.Group;
  armR: THREE.Group;
  elbowL: THREE.Group;
  elbowR: THREE.Group;
  hairMesh: THREE.Mesh | null;
  shirtMat: THREE.MeshStandardMaterial;
  lastEmissiveActive: boolean;
  lastLod: 0 | 1;
  lastCastShadow: boolean;
  pistolGroup: THREE.Group | null;
  muzzleFlashMesh: THREE.Mesh | null;
  molotovGroup: THREE.Group | null;
  molotovFlameMesh: THREE.Mesh | null;
  grenadeGroup: THREE.Group | null;
}

interface MergedCarTemplate {
  bodyGeo: THREE.BufferGeometry;
  darkTrimGeo: THREE.BufferGeometry;
  chromeGeo: THREE.BufferGeometry;
  interiorGeo: THREE.BufferGeometry;
  seatGeo: THREE.BufferGeometry;
  frontGlassGeo: THREE.BufferGeometry;
  rearGlassGeo: THREE.BufferGeometry;
  rightGlassGeo: THREE.BufferGeometry;
  leftQuarterGlassGeo: THREE.BufferGeometry | null;
  brokenFrontGlassGeo: THREE.BufferGeometry;
  brokenRearGlassGeo: THREE.BufferGeometry;
  brokenRightGlassGeo: THREE.BufferGeometry;
  brokenLeftQuarterGlassGeo: THREE.BufferGeometry | null;
  headlightGeo: THREE.BufferGeometry;
  taillightGeo: THREE.BufferGeometry;
  doorBodyGeo: THREE.BufferGeometry;
  doorBodyDamagedGeo: THREE.BufferGeometry;
  doorTrimGeo: THREE.BufferGeometry;
  doorTrimDamagedGeo: THREE.BufferGeometry;
  doorGlassGeo: THREE.BufferGeometry;
  brokenDoorGlassGeo: THREE.BufferGeometry;
  doorBandGeo: THREE.BufferGeometry | null;
  doorBandDamagedGeo: THREE.BufferGeometry | null;
  doorHingePos: [number, number, number];
  rightDoorBodyGeo: THREE.BufferGeometry;
  rightDoorBodyDamagedGeo: THREE.BufferGeometry;
  rightDoorTrimGeo: THREE.BufferGeometry;
  rightDoorTrimDamagedGeo: THREE.BufferGeometry;
  rightDoorBandGeo: THREE.BufferGeometry | null;
  rightDoorBandDamagedGeo: THREE.BufferGeometry | null;
  rightDoorPos: [number, number, number];
  hoodPos: [number, number, number];
  hoodGeo: THREE.BufferGeometry;
  hoodDamagedGeo: THREE.BufferGeometry;
  trunkPos: [number, number, number];
  trunkGeo: THREE.BufferGeometry;
  trunkDamagedGeo: THREE.BufferGeometry;
  rearGlassOnTrunk: boolean;
  extraTireGeo: THREE.BufferGeometry | null;
  extraSignGeo: THREE.BufferGeometry | null;
  extraBandGeo: THREE.BufferGeometry | null;
  sirenRedGeo: THREE.BufferGeometry | null;
  sirenBlueGeo: THREE.BufferGeometry | null;
  driverSeatPos: [number, number, number];
  steeringWheelPos: [number, number, number];
  axleX: number;
  trackZ: number;
  wheelRadius: number;
}

interface MergedMotoTemplate {
  bodyGeo: THREE.BufferGeometry;
  darkTrimGeo: THREE.BufferGeometry;
  chromeGeo: THREE.BufferGeometry;
  seatGeo: THREE.BufferGeometry;
  taillightGeo: THREE.BufferGeometry;
  forkBodyGeo: THREE.BufferGeometry;
  forkChromeGeo: THREE.BufferGeometry;
  forkHeadlightGeo: THREE.BufferGeometry;
}

interface SharedAssets {
  shadowTex: THREE.CanvasTexture;
  shadowGeo: THREE.PlaneGeometry;
  shadowMat: THREE.MeshBasicMaterial;
  taillightGroundTex: THREE.CanvasTexture;
  taillightGroundGeo: THREE.PlaneGeometry;
  tireGeo: THREE.CylinderGeometry;
  rimGeo: THREE.BufferGeometry;
  motoTireGeo: THREE.CylinderGeometry;
  motoRimGeo: THREE.BufferGeometry;
  swRimGeo: THREE.TorusGeometry;
  swSpokeGeo: THREE.BoxGeometry;
  strutGeo: THREE.CylinderGeometry;
  tireMat: THREE.MeshStandardMaterial;
  rimMat: THREE.MeshStandardMaterial;
  chromeMat: THREE.MeshStandardMaterial;
  darkTrimMat: THREE.MeshStandardMaterial;
  interiorMat: THREE.MeshStandardMaterial;
  seatMat: THREE.MeshStandardMaterial;
  brokenGlassMat: THREE.MeshStandardMaterial;
  taillightMat: THREE.MeshStandardMaterial;
  taxiSignMat: THREE.MeshStandardMaterial;
  npcDriverMatDefault: THREE.MeshStandardMaterial;
  npcDriverMatPolice: THREE.MeshStandardMaterial;
  pedPantsMat: THREE.MeshStandardMaterial;
  pedShoeMat: THREE.MeshStandardMaterial;
  pedSkinMat: THREE.MeshStandardMaterial;
  pedCapMat: THREE.MeshStandardMaterial;
  pedBackpackMat: THREE.MeshStandardMaterial;
  pedVestMat: THREE.MeshStandardMaterial;
  pedHairMats: Map<string, THREE.MeshStandardMaterial>;
  accentMats: Map<string, THREE.MeshStandardMaterial>;
  pedHeadGeo: THREE.SphereGeometry;
  pedTorsoGeo: THREE.BoxGeometry;
  pedUpperLegGeo: THREE.BoxGeometry;
  pedLowerLegGeo: THREE.BoxGeometry;
  pedUpperArmGeo: THREE.BoxGeometry;
  pedLowerArmGeo: THREE.BoxGeometry;
  pedShoeGeo: THREE.BoxGeometry;
  pedHandGeo: THREE.SphereGeometry;
  pedBackpackGeo: THREE.BoxGeometry;
  pedVestGeo: THREE.BoxGeometry;
  pedCapGeo: THREE.CylinderGeometry;
  pedVisorGeo: THREE.BoxGeometry;
  pedHairGeo: THREE.SphereGeometry;
  pedLod1BodyGeo: THREE.BoxGeometry;
  pedLod1HeadGeo: THREE.BoxGeometry;
  driverTorsoGeo: THREE.BoxGeometry;
  driverHairGeo: THREE.SphereGeometry;
  motoTemplate: MergedMotoTemplate;
  carTemplates: Map<string, MergedCarTemplate>;
  carLod1Bodies: Map<string, THREE.BufferGeometry>;
  carLod1Trims: Map<string, THREE.BufferGeometry>;
  carLod2Boxes: Map<string, THREE.BufferGeometry>;
  motoLod1Body: THREE.BufferGeometry;
  motoLod1Trim: THREE.BufferGeometry;
  motoLod2Box: THREE.BufferGeometry;
  pistolMetalGeo: THREE.BufferGeometry;
  pistolGripGeo: THREE.BoxGeometry;
  pistolFlashGeo: THREE.OctahedronGeometry;
  pistolGunMat: THREE.MeshStandardMaterial;
  pistolGripMat: THREE.MeshStandardMaterial;
  pistolFlashMat: THREE.MeshBasicMaterial;
  molotovBodyGeo: THREE.BufferGeometry;
  molotovClothGeo: THREE.BoxGeometry;
  molotovFlameGeo: THREE.ConeGeometry;
  molotovGlassMat: THREE.MeshStandardMaterial;
  molotovClothMat: THREE.MeshBasicMaterial;
  molotovFlameMat: THREE.MeshBasicMaterial;
  grenadeBodyGeo: THREE.BufferGeometry;
  grenadeFuseGeo: THREE.BufferGeometry;
  grenadeOliveMat: THREE.MeshStandardMaterial;
  grenadeMetalMat: THREE.MeshStandardMaterial;
}

let cachedAssets: SharedAssets | null = null;

function makeExtrudedProfileBand(
  pts: Array<[number, number]>,
  zMin: number,
  zMax: number,
  bevelSize = 0.06
): THREE.ExtrudeGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) {
    shape.lineTo(pts[i][0], pts[i][1]);
  }
  shape.closePath();

  const span = Math.max(0.08, zMax - zMin);
  const effBevel = Math.min(bevelSize, span * 0.35);
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: Math.max(0.02, span - effBevel * 2),
    bevelEnabled: true,
    bevelThickness: effBevel,
    bevelSize: effBevel,
    bevelSegments: 2,
    curveSegments: 4,
  });
  geo.translate(0, 0, zMin + effBevel);
  return geo;
}

/**
 * Normalizes and merges an array of positioned BufferGeometries into a single draw-call geometry.
 */
function mergeNormalized(geos: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const ready: THREE.BufferGeometry[] = [];
  for (const raw of geos) {
    const g = raw.index ? raw.toNonIndexed() : raw.clone();
    if (!g.getAttribute('normal')) {
      g.computeVertexNormals();
    }
    if (!g.getAttribute('uv')) {
      const count = g.getAttribute('position').count;
      g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(count * 2), 2));
    }
    // Strip any mismatched extra attributes so mergeGeometries never fails
    for (const key of Object.keys(g.attributes)) {
      if (key !== 'position' && key !== 'normal' && key !== 'uv') {
        g.deleteAttribute(key);
      }
    }
    ready.push(g);
    raw.dispose();
  }
  const merged = mergeGeometries(ready, false);
  for (const g of ready) g.dispose();
  return merged;
}

const _tmpMat4 = new THREE.Matrix4();
const _tmpPos = new THREE.Vector3();
const _tmpQuat = new THREE.Quaternion();
const _tmpEuler = new THREE.Euler();
const _tmpScale = new THREE.Vector3(1, 1, 1);

function freezeStaticObject(obj: THREE.Object3D): void {
  obj.updateMatrix();
  obj.matrixAutoUpdate = false;
}

/**
 * Generates crisp jagged perimeter shard teeth around a polygon window opening
 * so shot-out windows leave authentic broken glass splinters along the seal.
 */
function makeBrokenWindowRimGeo(
  corners: Array<[number, number, number]>,
  teethPerEdge = 3,
  insetScale = 0.2
): THREE.BufferGeometry {
  let cx = 0;
  let cy = 0;
  let cz = 0;
  for (let i = 0; i < corners.length; i++) {
    cx += corners[i][0];
    cy += corners[i][1];
    cz += corners[i][2];
  }
  const invN = 1 / Math.max(1, corners.length);
  cx *= invN;
  cy *= invN;
  cz *= invN;

  const positions: number[] = [];
  for (let i = 0; i < corners.length; i++) {
    const a = corners[i];
    const b = corners[(i + 1) % corners.length];
    for (let t = 0; t < teethPerEdge; t++) {
      const u0 = t / teethPerEdge;
      const u1 = (t + 1) / teethPerEdge;
      const um = (u0 + u1) * 0.5 + (t % 2 === 0 ? 0.05 : -0.05);
      const ax = a[0] + (b[0] - a[0]) * u0;
      const ay = a[1] + (b[1] - a[1]) * u0;
      const az = a[2] + (b[2] - a[2]) * u0;

      const bx = a[0] + (b[0] - a[0]) * u1;
      const by = a[1] + (b[1] - a[1]) * u1;
      const bz = a[2] + (b[2] - a[2]) * u1;

      const mx = a[0] + (b[0] - a[0]) * um;
      const my = a[1] + (b[1] - a[1]) * um;
      const mz = a[2] + (b[2] - a[2]) * um;

      const toothDepth = insetScale * (t % 2 === 0 ? 1.15 : 0.72);
      const tx = mx + (cx - mx) * toothDepth;
      const ty = my + (cy - my) * toothDepth;
      const tz = mz + (cz - mz) * toothDepth;

      positions.push(ax, ay, az, bx, by, bz, tx, ty, tz);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.computeVertexNormals();
  const count = positions.length / 3;
  geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(count * 2), 2));
  return geo;
}

function placed(
  geo: THREE.BufferGeometry,
  px: number,
  py: number,
  pz: number,
  rx = 0,
  ry = 0,
  rz = 0,
  order: THREE.EulerOrder = 'XYZ',
  sx = 1,
  sy = 1,
  sz = 1
): THREE.BufferGeometry {
  _tmpPos.set(px, py, pz);
  _tmpEuler.set(rx, ry, rz, order);
  _tmpQuat.setFromEuler(_tmpEuler);
  _tmpScale.set(sx, sy, sz);
  _tmpMat4.compose(_tmpPos, _tmpQuat, _tmpScale);
  geo.applyMatrix4(_tmpMat4);
  return geo;
}

function buildMotoTemplate(): MergedMotoTemplate {
  const bodyParts = [
    placed(new THREE.BoxGeometry(0.64, 0.28, 0.38), 0.26, 0.8, 0, 0, 0, -0.14),
    placed(new THREE.BoxGeometry(0.55, 0.12, 0.22), -0.76, 0.68, 0, 0, 0, 0.18),
  ];

  const darkTrimParts = [placed(new THREE.BoxGeometry(1.36, 0.34, 0.28), 0, 0.5, 0)];

  const chromeParts = [
    placed(new THREE.BoxGeometry(0.45, 0.28, 0.34), 0.05, 0.42, 0),
    placed(new THREE.CylinderGeometry(0.025, 0.025, 0.62, 6), -0.14, 0.34, 0, Math.PI / 2, 0, 0),
    placed(new THREE.CylinderGeometry(0.055, 0.068, 0.94, 8), -0.46, 0.34, 0.2, 0, 0, Math.PI / 2),
  ];

  const seatGeo = placed(new THREE.BoxGeometry(0.72, 0.14, 0.3), -0.34, 0.73, 0, 0, 0, 0.08);
  const taillightGeo = placed(new THREE.BoxGeometry(0.08, 0.11, 0.18), -1.02, 0.72, 0);

  const forkBodyParts = [
    placed(new THREE.BoxGeometry(0.42, 0.08, 0.18), 0.02, 0.34, 0),
    placed(new THREE.BoxGeometry(0.24, 0.26, 0.3), -0.04, 0.56, 0, 0, 0, -0.25),
  ];

  const forkChromeParts = [
    placed(new THREE.CylinderGeometry(0.032, 0.032, 0.76, 8), -0.09, 0.36, -0.11, 0, 0, 0.32),
    placed(new THREE.CylinderGeometry(0.032, 0.032, 0.76, 8), -0.09, 0.36, 0.11, 0, 0, 0.32),
    placed(new THREE.CylinderGeometry(0.026, 0.026, 0.78, 8), -0.28, 0.72, 0, Math.PI / 2, 0, 0),
  ];

  const forkHeadlightGeo = placed(new THREE.SphereGeometry(0.11, 10, 8), 0.08, 0.54, 0);

  return {
    bodyGeo: mergeNormalized(bodyParts),
    darkTrimGeo: mergeNormalized(darkTrimParts),
    chromeGeo: mergeNormalized(chromeParts),
    seatGeo: mergeNormalized([seatGeo]),
    taillightGeo: mergeNormalized([taillightGeo]),
    forkBodyGeo: mergeNormalized(forkBodyParts),
    forkChromeGeo: mergeNormalized(forkChromeParts),
    forkHeadlightGeo: mergeNormalized([forkHeadlightGeo]),
  };
}

function makeDeformedBoxGeo(
  len: number,
  height: number,
  thick: number,
  segX: number,
  segY: number,
  segZ: number,
  offsetX: number,
  offsetY: number,
  offsetZ: number,
  deformVertex: (x: number, y: number, z: number, out: [number, number, number]) => void
): THREE.BufferGeometry {
  const geo = new THREE.BoxGeometry(len, height, thick, segX, segY, segZ);
  geo.translate(offsetX, offsetY, offsetZ);
  const pos = geo.getAttribute('position') as THREE.BufferAttribute;
  const out: [number, number, number] = [0, 0, 0];
  for (let i = 0; i < pos.count; i++) {
    deformVertex(pos.getX(i), pos.getY(i), pos.getZ(i), out);
    pos.setXYZ(i, out[0], out[1], out[2]);
  }
  pos.needsUpdate = true;
  geo.computeVertexNormals();
  return geo;
}

function buildCarTemplate(
  kind: VehicleKind,
  lengthM: number,
  widthM: number,
  tireGeo: THREE.CylinderGeometry
): MergedCarTemplate {
  const spec = getVehicleChassisSpec(kind);
  const isChiva = kind === 'chiva';
  const isSuv = kind === 'suv';
  const wheelRadius = spec.wheelRadius;
  const frontAxleX = spec.wheels[0].x;
  const rearAxleX = spec.wheels[spec.wheels.length - 1].x;
  const trackZ = Math.abs(spec.wheels[0].z);

  const hullWidth = isChiva ? 2.26 : isSuv ? 1.94 : 1.78;
  const halfHull = hullWidth * 0.5;
  const bevel = isChiva ? 0.065 : isSuv ? 0.06 : 0.055;
  const botY = isChiva ? 0.44 : isSuv ? 0.36 : 0.28;
  const sillY = isChiva ? 0.58 : isSuv ? 0.50 : 0.42;
  const beltY = isChiva ? 1.44 : isSuv ? 1.12 : 0.96;
  const roofY = isChiva ? 2.48 : isSuv ? 1.86 : 1.64;
  const cabBackX = isChiva ? -3.32 : isSuv ? -2.02 : -1.26;
  const cabFrontX = isChiva ? 3.28 : isSuv ? 1.14 : 1.06;
  const roofBackX = isChiva ? -3.28 : isSuv ? -1.84 : -0.84;
  const roofFrontX = isChiva ? 3.06 : isSuv ? 0.64 : 0.5;
  const cabW = isChiva ? 2.18 : isSuv ? 1.76 : 1.62;
  const halfCabW = cabW * 0.5;

  const doorRearX = isChiva ? 1.56 : isSuv ? -0.26 : -0.24;
  const doorFrontX = isChiva ? 2.86 : isSuv ? 0.80 : 0.74;
  const doorLen = doorFrontX - doorRearX;
  const doorThick = 0.11;
  const doorHingeZ = -(halfHull - doorThick * 0.5);
  const doorHingePos: [number, number, number] = [doorFrontX, 0, doorHingeZ];
  const rightDoorPos: [number, number, number] = [doorFrontX, 0, -doorHingeZ];

  const archHalfW = wheelRadius + 0.11;
  const archTopY = Math.min(beltY - 0.10, wheelRadius * 2 + 0.12);
  const innerWellZ = Math.max(0.32, Math.min(halfHull - 0.14, trackZ - spec.wheelWidth * 0.5 - 0.07));

  // Center rear & front profiles are recessed inside [-innerWellZ..innerWellZ] beneath trunk/hood panels
  // so opening the hinged hood/trunk reveals real recessed engine & trunk compartments with zero clipping!
  const rearClipCenterProfile: Array<[number, number]> = isChiva
    ? [
        [-3.45, 0.44],
        [-3.42, 0.64],
        [-3.32, 0.64],
        [-3.32, 1.44],
        [doorRearX, 1.44],
        [doorRearX, 0.44],
      ]
    : isSuv
    ? [
        [-2.25, 0.36],
        [-2.20, 0.60],
        [-2.02, 0.60],
        [-2.00, 1.12],
        [doorRearX, 1.12],
        [doorRearX, 0.36],
      ]
    : [
        [-2.12, 0.28],
        [-2.08, 0.70],
        [-1.98, 0.62],
        [-1.34, 0.64],
        [-1.26, 0.96],
        [doorRearX, 0.96],
        [doorRearX, 0.28],
      ];

  const rearFenderOuterProfile: Array<[number, number]> = isChiva
    ? [
        [-3.45, 0.44],
        [-3.42, 1.44],
        [doorRearX, 1.44],
        [doorRearX, 0.44],
      ]
    : isSuv
    ? [
        [-2.25, 0.36],
        [-2.2, 1.12],
        [doorRearX, 1.12],
        [doorRearX, 0.36],
      ]
    : [
        [-2.12, 0.28],
        [-2.08, 0.92],
        [-1.34, 0.96],
        [doorRearX, 0.96],
        [doorRearX, 0.28],
      ];

  const rearFenderProfile: Array<[number, number]> = [
    ...rearFenderOuterProfile,
    [rearAxleX + archHalfW, botY],
    [rearAxleX + archHalfW * 0.66, archTopY],
    [rearAxleX - archHalfW * 0.66, archTopY],
    [rearAxleX - archHalfW, botY],
  ];

  const frontClipCenterProfile: Array<[number, number]> = isChiva
    ? [
        [doorFrontX, 0.44],
        [doorFrontX, 1.44],
        [3.32, 1.44],
        [3.34, 0.64],
        [3.46, 0.64],
        [3.35, 0.44],
      ]
    : isSuv
    ? [
        [doorFrontX, 0.36],
        [doorFrontX, 1.12],
        [1.16, 1.12],
        [1.24, 0.78],
        [2.10, 0.74],
        [2.18, 0.98],
        [2.3, 0.44],
        [2.15, 0.36],
      ]
    : [
        [doorFrontX, 0.28],
        [doorFrontX, 0.96],
        [1.08, 0.96],
        [1.16, 0.66],
        [1.96, 0.62],
        [2.05, 0.80],
        [2.16, 0.42],
        [2.05, 0.28],
      ];

  const frontFenderOuterProfile: Array<[number, number]> = isChiva
    ? [
        [doorFrontX, 0.44],
        [doorFrontX, 1.44],
        [3.35, 1.44],
        [3.48, 0.65],
        [3.35, 0.44],
      ]
    : isSuv
    ? [
        [doorFrontX, 0.36],
        [doorFrontX, 1.12],
        [1.26, 1.12],
        [2.2, 1.02],
        [2.3, 0.44],
        [2.15, 0.36],
      ]
    : [
        [doorFrontX, 0.28],
        [doorFrontX, 0.96],
        [1.18, 0.96],
        [2.05, 0.84],
        [2.16, 0.42],
        [2.05, 0.28],
      ];

  const frontFenderProfile: Array<[number, number]> = isChiva
    ? frontFenderOuterProfile
    : [
        ...frontFenderOuterProfile,
        [frontAxleX + archHalfW, botY],
        [frontAxleX + archHalfW * 0.66, archTopY],
        [frontAxleX - archHalfW * 0.66, archTopY],
        [frontAxleX - archHalfW, botY],
      ];

  const sillProfile: Array<[number, number]> = [
    [doorRearX - 0.02, botY],
    [doorRearX - 0.02, sillY],
    [doorFrontX + 0.02, sillY],
    [doorFrontX + 0.02, botY],
  ];

  // Inner cabin tunnel stops short of the outer passenger door skin (`halfHull - doorThick`)
  // so the passenger door can swap independently to a predefined inward-dented panel!
  const tunnelZ = -0.14;
  const passengerInnerLimitZ = halfHull - doorThick - 0.02;
  const passengerDoorWallProfile: Array<[number, number]> = isChiva
    ? [
        [doorRearX - 0.04, sillY - 0.02],
        [doorRearX - 0.04, beltY],
        [doorFrontX + 0.04, beltY],
        [doorFrontX + 0.04, sillY - 0.02],
        [frontAxleX + archHalfW, sillY - 0.02],
        [frontAxleX + archHalfW * 0.66, archTopY],
        [frontAxleX - archHalfW * 0.66, archTopY],
        [frontAxleX - archHalfW, sillY - 0.02],
      ]
    : [
        [doorRearX - 0.04, sillY - 0.02],
        [doorRearX - 0.04, beltY],
        [doorFrontX + 0.04, beltY],
        [doorFrontX + 0.04, sillY - 0.02],
      ];

  const bodyParts: THREE.BufferGeometry[] = [
    makeExtrudedProfileBand(rearClipCenterProfile, -innerWellZ, innerWellZ, bevel * 0.8),
    makeExtrudedProfileBand(rearFenderProfile, -halfHull, -innerWellZ, bevel * 0.75),
    makeExtrudedProfileBand(rearFenderProfile, innerWellZ, halfHull, bevel * 0.75),
    makeExtrudedProfileBand(frontClipCenterProfile, -innerWellZ, innerWellZ, bevel * 0.8),
    makeExtrudedProfileBand(frontFenderProfile, -halfHull, -innerWellZ, bevel * 0.75),
    makeExtrudedProfileBand(frontFenderProfile, innerWellZ, halfHull, bevel * 0.75),
    makeExtrudedProfileBand(
      sillProfile,
      isChiva ? -innerWellZ : -halfHull,
      isChiva ? innerWellZ : halfHull,
      bevel * 0.7
    ),
    makeExtrudedProfileBand(passengerDoorWallProfile, tunnelZ, passengerInnerLimitZ, bevel * 0.7),
  ];

  const halfL = lengthM * 0.5;
  const halfW = widthM * 0.5;

  const driverSeatPos: [number, number, number] = isChiva
    ? [2.25, 1.24, -0.58]
    : isSuv
    ? [-0.08, 0.72, -0.38]
    : [-0.14, 0.56, -0.36];

  const steeringWheelPos: [number, number, number] = [
    driverSeatPos[0] + 0.44,
    beltY + 0.06,
    driverSeatPos[2],
  ];

  const roofLen = roofFrontX - roofBackX;
  const roofCenterX = (roofFrontX + roofBackX) * 0.5;
  bodyParts.push(placed(new THREE.BoxGeometry(roofLen, 0.09, cabW - 0.06), roofCenterX, roofY, 0));

  const addPillarPart = (x0: number, y0: number, x1: number, y1: number, z: number, thickness = 0.085) => {
    const dx = x1 - x0;
    const dy = y1 - y0;
    const len = Math.hypot(dx, dy);
    bodyParts.push(
      placed(
        new THREE.BoxGeometry(thickness, len, thickness),
        (x0 + x1) * 0.5,
        (y0 + y1) * 0.5,
        z,
        0,
        0,
        -Math.atan2(dx, dy)
      )
    );
  };

  for (const side of [-1, 1]) {
    const pz = side * (halfCabW - 0.06);
    addPillarPart(cabFrontX - 0.04, beltY, roofFrontX - 0.04, roofY, pz, 0.085);
    if (isChiva) {
      for (const bx of [-1.8, -0.3, 1.2]) {
        addPillarPart(bx, beltY, bx, roofY, pz, 0.09);
      }
    } else {
      addPillarPart(roofCenterX - 0.06, beltY, roofCenterX - 0.06, roofY, pz, 0.075);
    }
    addPillarPart(cabBackX + 0.04, beltY, roofBackX + 0.04, roofY, pz, 0.095);
  }

  // Passenger (+Z) side mirror rides on passenger door assembly so side impacts dent it too!

  // 2. Interior dashboard, cabin floor/doorway jamb liners (both sides), & recessed engine/trunk tubs -> 1 draw call
  const interiorParts: THREE.BufferGeometry[] = [
    placed(new THREE.BoxGeometry(0.45, 0.24, cabW - 0.14), cabFrontX - 0.34, beltY - 0.04, 0),
    placed(
      new THREE.BoxGeometry(doorLen + 0.08, 0.06, halfHull - 0.16),
      (doorFrontX + doorRearX) * 0.5,
      sillY + 0.01,
      -(halfHull + 0.12) * 0.5
    ),
    placed(
      new THREE.BoxGeometry(0.05, beltY - sillY, 0.16),
      doorRearX,
      (beltY + sillY) * 0.5,
      -(halfHull - 0.12)
    ),
    placed(
      new THREE.BoxGeometry(0.05, beltY - sillY, 0.16),
      doorFrontX,
      (beltY + sillY) * 0.5,
      -(halfHull - 0.12)
    ),
    // Passenger-side inner jamb & sill liner visible behind bent-inward right door
    placed(
      new THREE.BoxGeometry(0.05, beltY - sillY, 0.14),
      doorRearX,
      (beltY + sillY) * 0.5,
      halfHull - 0.11
    ),
    placed(
      new THREE.BoxGeometry(0.05, beltY - sillY, 0.14),
      doorFrontX,
      (beltY + sillY) * 0.5,
      halfHull - 0.11
    ),
  ];

  // Dark trunk liner floor inside recessed trunk bay
  if (!isChiva && !isSuv) {
    interiorParts.push(
      placed(new THREE.BoxGeometry(0.68, 0.06, innerWellZ * 1.85), -1.66, 0.67, 0)
    );
  } else if (isSuv) {
    interiorParts.push(
      placed(new THREE.BoxGeometry(0.45, 0.08, innerWellZ * 1.85), -2.02, 0.63, 0)
    );
  }

  const interiorGeo = mergeNormalized(interiorParts);

  // 3. Front seats + headrests -> 1 draw call
  const seatParts: THREE.BufferGeometry[] = [];
  for (const sz of [-0.36, 0.36]) {
    const zPos = isChiva ? sz * 1.45 : sz;
    seatParts.push(
      placed(new THREE.BoxGeometry(0.14, 0.46, 0.42), driverSeatPos[0] - 0.22, beltY + 0.06, zPos, 0, 0, 0.14)
    );
    seatParts.push(
      placed(new THREE.BoxGeometry(0.1, 0.14, 0.22), driverSeatPos[0] - 0.26, beltY + 0.34, zPos)
    );
  }

  // 4. Hinged Front Hood ("Capó") & Rear Trunk/Tailgate ("Cajuela") intact + predefined deformed geometries
  const hoodWidth = innerWellZ * 2 + bevel * 1.55;
  let hoodPos: [number, number, number];
  let hoodGeo: THREE.BufferGeometry;
  let hoodDamagedGeo: THREE.BufferGeometry;

  if (isChiva) {
    // Chiva front radiator/hood access flap hinges at top cowl and flips upward/forward
    hoodPos = [3.34, 1.41, 0];
    const hH = 0.72;
    const hW = innerWellZ * 1.92;
    hoodGeo = makeDeformedBoxGeo(0.11, hH, hW, 2, 4, 4, 0.06, -hH * 0.5, 0, (x, y, z, out) => {
      const drop = Math.max(0, -y / hH);
      out[0] = x + drop * 0.08;
      out[1] = y;
      out[2] = z;
    });
    hoodDamagedGeo = makeDeformedBoxGeo(0.11, hH, hW, 3, 5, 5, 0.06, -hH * 0.5, 0, (x, y, z, out) => {
      const uY = clamp01(-y / hH);
      const uZ = z / Math.max(0.1, hW * 0.5);
      const dent = Math.sin(uY * Math.PI) * (0.09 + 0.03 * (1 - uZ * uZ));
      const buckle = Math.sin(uY * Math.PI * 2) * 0.03;
      out[0] = x + uY * 0.06 - dent;
      out[1] = y + (1 - uY) * 0.02 + buckle * 0.4;
      out[2] = z * (1 - 0.03 * Math.sin(uY * Math.PI));
    });
  } else {
    const hStartX = isSuv ? 1.18 : 1.10;
    const hEndX = isSuv ? 2.18 : 2.04;
    const hLen = hEndX - hStartX;
    const hDrop = isSuv ? -0.10 : -0.125;
    hoodPos = [hStartX, beltY - 0.02, 0];
    hoodGeo = makeDeformedBoxGeo(hLen, 0.055, hoodWidth, 6, 2, 4, hLen * 0.5, 0, 0, (x, y, z, out) => {
      const u = clamp01(x / hLen);
      const crown = (1 - Math.abs(z / Math.max(0.1, hoodWidth * 0.5)) * 0.6) * 0.015;
      out[0] = x;
      out[1] = y + u * hDrop + crown;
      out[2] = z;
    });
    hoodDamagedGeo = makeDeformedBoxGeo(
      hLen,
      0.06,
      hoodWidth,
      8,
      2,
      6,
      hLen * 0.5,
      0,
      0,
      (x, y, z, out) => {
        const u = clamp01(x / hLen);
        const zNorm = z / Math.max(0.1, hoodWidth * 0.5);
        // Classic GTA 3D-era crumpled hood: V-fold peak around mid-hood, crushed front lip pushed backward
        const creaseFold = Math.sin(Math.pow(u, 0.9) * Math.PI) * (0.125 - 0.025 * Math.abs(zNorm));
        const frontCrushX = -Math.pow(u, 1.8) * (0.12 + 0.025 * (1 - zNorm * zNorm));
        const tipDroop = u > 0.72 ? -(u - 0.72) * 0.16 : 0;
        const twist = Math.sin(u * Math.PI) * zNorm * 0.028;
        out[0] = x + frontCrushX;
        out[1] = y + u * hDrop + creaseFold + tipDroop + twist;
        out[2] = z * (1 + 0.04 * Math.sin(u * Math.PI));
      }
    );
  }

  let trunkPos: [number, number, number];
  let trunkGeo: THREE.BufferGeometry;
  let trunkDamagedGeo: THREE.BufferGeometry;
  const rearGlassOnTrunk = isSuv;

  if (isSuv) {
    // SUV full rear liftgate pivoted at roof edge [-1.86, 1.81, 0], extending back-down to [-2.22, 0.58]
    trunkPos = [roofBackX - 0.02, roofY - 0.05, 0];
    const hatchTopDx = cabBackX - trunkPos[0];
    const hatchBotDx = -2.21 - trunkPos[0];
    const hatchBotY = 0.60 - trunkPos[1];
    const hatchSpanY = -hatchBotY;
    const hatchW = innerWellZ * 2 + bevel * 1.45;
    // Lower tailgate door panel (beltY..0.60) + upper pillar framing around rear glass
    const intactLower = makeDeformedBoxGeo(
      0.11,
      beltY - 0.60,
      hatchW,
      2,
      4,
      4,
      hatchBotDx + 0.06,
      (beltY + 0.60) * 0.5 - trunkPos[1],
      0,
      (x, y, z, out) => {
        out[0] = x;
        out[1] = y;
        out[2] = z;
      }
    );
    const intactPillars = [
      placed(
        new THREE.BoxGeometry(0.08, 0.10, hatchW),
        (hatchTopDx + 0) * 0.5,
        -0.02,
        0
      ),
      placed(
        new THREE.BoxGeometry(0.08, roofY - beltY, 0.09),
        (hatchTopDx + hatchBotDx) * 0.5,
        (beltY - trunkPos[1]) * 0.5,
        -(hatchW * 0.5 - 0.05),
        0,
        0,
        -Math.atan2(cabBackX - roofBackX, roofY - beltY)
      ),
      placed(
        new THREE.BoxGeometry(0.08, roofY - beltY, 0.09),
        (hatchTopDx + hatchBotDx) * 0.5,
        (beltY - trunkPos[1]) * 0.5,
        hatchW * 0.5 - 0.05,
        0,
        0,
        -Math.atan2(cabBackX - roofBackX, roofY - beltY)
      ),
    ];
    trunkGeo = mergeNormalized([intactLower, ...intactPillars]);

    const dmgLower = makeDeformedBoxGeo(
      0.11,
      beltY - 0.60,
      hatchW,
      3,
      5,
      5,
      hatchBotDx + 0.06,
      (beltY + 0.60) * 0.5 - trunkPos[1],
      0,
      (x, y, z, out) => {
        const uY = clamp01((y - (0.60 - trunkPos[1])) / Math.max(0.2, beltY - 0.60));
        const uZ = z / Math.max(0.1, hatchW * 0.5);
        const dent = Math.sin(uY * Math.PI) * (0.11 + 0.04 * (1 - uZ * uZ));
        out[0] = x + dent;
        out[1] = y + (1 - uY) * 0.04;
        out[2] = z * (1 - 0.03 * Math.sin(uY * Math.PI));
      }
    );
    const dmgPillars = [
      placed(new THREE.BoxGeometry(0.08, 0.10, hatchW), (hatchTopDx + 0) * 0.5, -0.02, 0),
      placed(
        new THREE.BoxGeometry(0.08, roofY - beltY, 0.09),
        (hatchTopDx + hatchBotDx) * 0.5 + 0.03,
        (beltY - trunkPos[1]) * 0.5,
        -(hatchW * 0.5 - 0.05),
        0,
        0,
        -Math.atan2(cabBackX - roofBackX, roofY - beltY) + 0.06
      ),
      placed(
        new THREE.BoxGeometry(0.08, roofY - beltY, 0.09),
        (hatchTopDx + hatchBotDx) * 0.5 + 0.03,
        (beltY - trunkPos[1]) * 0.5,
        hatchW * 0.5 - 0.05,
        0,
        0,
        -Math.atan2(cabBackX - roofBackX, roofY - beltY) - 0.04
      ),
    ];
    trunkDamagedGeo = mergeNormalized([dmgLower, ...dmgPillars]);
    void hatchSpanY;
  } else if (isChiva) {
    trunkPos = [-3.40, 1.40, 0];
    const tH = 0.76;
    const tW = innerWellZ * 1.9;
    trunkGeo = makeDeformedBoxGeo(0.10, tH, tW, 2, 4, 4, -0.03, -tH * 0.5, 0, (x, y, z, out) => {
      out[0] = x;
      out[1] = y;
      out[2] = z;
    });
    trunkDamagedGeo = makeDeformedBoxGeo(0.10, tH, tW, 3, 5, 5, -0.03, -tH * 0.5, 0, (x, y, z, out) => {
      const uY = clamp01(-y / tH);
      const uZ = z / Math.max(0.1, tW * 0.5);
      const dent = Math.sin(uY * Math.PI) * (0.10 + 0.03 * (1 - uZ * uZ));
      out[0] = x + dent;
      out[1] = y + (1 - uY) * 0.025;
      out[2] = z * (1 - 0.03 * Math.sin(uY * Math.PI));
    });
  } else {
    // Classic 3-box sedan/taxi/police trunk decklid ("cajuela") hinged at rear windshield base
    const tStartX = cabBackX; // -1.26
    const tEndX = -2.08;
    const tLen = tStartX - tEndX; // 0.82
    trunkPos = [tStartX, beltY - 0.02, 0];
    trunkGeo = makeDeformedBoxGeo(tLen, 0.055, hoodWidth, 6, 2, 4, -tLen * 0.5, 0, 0, (x, y, z, out) => {
      const u = clamp01(-x / tLen);
      out[0] = x;
      out[1] = y - u * 0.045;
      out[2] = z;
    });
    trunkDamagedGeo = makeDeformedBoxGeo(
      tLen,
      0.06,
      hoodWidth,
      8,
      2,
      6,
      -tLen * 0.5,
      0,
      0,
      (x, y, z, out) => {
        const u = clamp01(-x / tLen);
        const zNorm = z / Math.max(0.1, hoodWidth * 0.5);
        // Rear bumper impact buckles trunk lid forward (+X) and folds middle ridge upward (+Y)
        const creaseFold = Math.sin(Math.pow(u, 0.88) * Math.PI) * (0.115 - 0.02 * Math.abs(zNorm));
        const rearCrushX = Math.pow(u, 1.7) * (0.10 + 0.03 * (1 - zNorm * zNorm));
        const lipCurl = u > 0.78 ? (u - 0.78) * 0.14 : 0;
        const twist = Math.sin(u * Math.PI) * zNorm * -0.025;
        out[0] = x + rearCrushX;
        out[1] = y - u * 0.045 + creaseFold + lipCurl + twist;
        out[2] = z * (1 + 0.04 * Math.sin(u * Math.PI));
      }
    );
  }

  // 5. Translucent Glass split per window (front + rear + passenger full window + driver rear quarter glass)
  const fdx = roofFrontX - cabFrontX;
  const fdy = roofY - beltY;
  const fLen = Math.hypot(fdx, fdy);
  const frontGlassGeo = mergeNormalized([
    placed(
      new THREE.PlaneGeometry(cabW - 0.14, fLen),
      (cabFrontX + roofFrontX) * 0.5,
      (beltY + roofY) * 0.5,
      0,
      Math.atan2(fdx, fdy),
      Math.PI / 2,
      0,
      'YXZ'
    ),
  ]);
  const brokenFrontGlassGeo = makeBrokenWindowRimGeo([
    [cabFrontX, beltY + 0.02, -(halfCabW - 0.07)],
    [cabFrontX, beltY + 0.02, halfCabW - 0.07],
    [roofFrontX, roofY - 0.03, halfCabW - 0.07],
    [roofFrontX, roofY - 0.03, -(halfCabW - 0.07)],
  ]);

  const bdx = roofBackX - cabBackX;
  const bdy = roofY - beltY;
  const bLen = Math.hypot(bdx, bdy);
  const rgOffX = rearGlassOnTrunk ? -trunkPos[0] : 0;
  const rgOffY = rearGlassOnTrunk ? -trunkPos[1] : 0;
  const rearGlassGeo = mergeNormalized([
    placed(
      new THREE.PlaneGeometry(cabW - 0.16, bLen),
      (cabBackX + roofBackX) * 0.5 + rgOffX,
      (beltY + roofY) * 0.5 + rgOffY,
      0,
      -Math.atan2(bdx, bdy),
      -Math.PI / 2,
      0,
      'YXZ'
    ),
  ]);
  const brokenRearGlassGeo = makeBrokenWindowRimGeo([
    [cabBackX + rgOffX, beltY + 0.02 + rgOffY, -(halfCabW - 0.08)],
    [cabBackX + rgOffX, beltY + 0.02 + rgOffY, halfCabW - 0.08],
    [roofBackX + rgOffX, roofY - 0.03 + rgOffY, halfCabW - 0.08],
    [roofBackX + rgOffX, roofY - 0.03 + rgOffY, -(halfCabW - 0.08)],
  ]);

  const sideWinShape = new THREE.Shape();
  sideWinShape.moveTo(cabBackX + 0.08, beltY + 0.02);
  sideWinShape.lineTo(cabFrontX - 0.08, beltY + 0.02);
  sideWinShape.lineTo(roofFrontX - 0.04, roofY - 0.03);
  sideWinShape.lineTo(roofBackX + 0.04, roofY - 0.03);
  sideWinShape.closePath();
  const rightGlassZ = halfCabW - 0.04;
  const rightGlassGeo = mergeNormalized([
    placed(new THREE.ShapeGeometry(sideWinShape), 0, 0, rightGlassZ),
  ]);
  const brokenRightGlassGeo = makeBrokenWindowRimGeo([
    [cabBackX + 0.08, beltY + 0.02, rightGlassZ],
    [cabFrontX - 0.08, beltY + 0.02, rightGlassZ],
    [roofFrontX - 0.04, roofY - 0.03, rightGlassZ],
    [roofBackX + 0.04, roofY - 0.03, rightGlassZ],
  ]);

  // Rear fixed glass on driver side (-Z) behind the door
  let leftQuarterGlassGeo: THREE.BufferGeometry | null = null;
  let brokenLeftQuarterGlassGeo: THREE.BufferGeometry | null = null;
  if (doorRearX > cabBackX + 0.15) {
    const leftGlassZ = -(halfCabW - 0.04);
    const rearLeftWin = new THREE.Shape();
    rearLeftWin.moveTo(cabBackX + 0.08, beltY + 0.02);
    rearLeftWin.lineTo(doorRearX - 0.03, beltY + 0.02);
    rearLeftWin.lineTo(doorRearX - 0.03, roofY - 0.03);
    rearLeftWin.lineTo(roofBackX + 0.04, roofY - 0.03);
    rearLeftWin.closePath();
    leftQuarterGlassGeo = mergeNormalized([
      placed(new THREE.ShapeGeometry(rearLeftWin), 0, 0, leftGlassZ),
    ]);
    brokenLeftQuarterGlassGeo = makeBrokenWindowRimGeo([
      [cabBackX + 0.08, beltY + 0.02, leftGlassZ],
      [doorRearX - 0.03, beltY + 0.02, leftGlassZ],
      [doorRearX - 0.03, roofY - 0.03, leftGlassZ],
      [roofBackX + 0.04, roofY - 0.03, leftGlassZ],
    ]);
  }

  // Helper: smooth inward door dent profile keeping hinge edge (uX = 0) flush and buckling middle inward
  const doorDentAt = (uX: number, uY: number): number => {
    const spanX = Math.sin(Math.pow(clamp01(uX), 0.92) * Math.PI);
    const spanY = 0.52 + 0.48 * Math.sin(clamp01(uY) * Math.PI);
    return 0.155 * spanX * spanY;
  };

  // Hinged Driver Door Geometry (-Z side, hinged at [doorFrontX, 0, doorHingeZ], extending -X)
  const doorH = beltY - sillY;
  const doorBodyParts: THREE.BufferGeometry[] = [
    placed(
      new THREE.BoxGeometry(doorLen - 0.03, doorH, doorThick),
      -doorLen * 0.5,
      (beltY + sillY) * 0.5,
      0
    ),
    placed(
      new THREE.BoxGeometry(0.055, roofY - beltY - 0.02, 0.05),
      -doorLen + 0.04,
      (beltY + roofY) * 0.5,
      halfHull - halfCabW + 0.01
    ),
  ];
  if (!isChiva) {
    doorBodyParts.push(
      placed(new THREE.BoxGeometry(0.14, 0.1, 0.18), -0.06, beltY + 0.06, -0.1)
    );
  }

  // Predefined deformed Left Driver Door (dented & folded inward toward +Z!)
  const doorBodyDamagedParts: THREE.BufferGeometry[] = [
    makeDeformedBoxGeo(
      doorLen - 0.03,
      doorH,
      doorThick,
      6,
      4,
      2,
      -doorLen * 0.5,
      (beltY + sillY) * 0.5,
      0,
      (x, y, z, out) => {
        const uX = clamp01(-x / doorLen);
        const uY = clamp01((y - sillY) / Math.max(0.1, doorH));
        const dentZ = doorDentAt(uX, uY);
        const creasePinchY = Math.sin(uX * Math.PI) * 0.018 * Math.sin(uY * Math.PI * 2);
        out[0] = x;
        out[1] = y + creasePinchY;
        out[2] = z + dentZ;
      }
    ),
    placed(
      new THREE.BoxGeometry(0.055, roofY - beltY - 0.02, 0.05),
      -doorLen + 0.04,
      (beltY + roofY) * 0.5,
      halfHull - halfCabW + 0.075,
      0.11,
      0,
      0.04
    ),
  ];
  if (!isChiva) {
    doorBodyDamagedParts.push(
      placed(new THREE.BoxGeometry(0.14, 0.1, 0.18), -0.06, beltY + 0.04, -0.04, 0.18, 0.16, -0.14)
    );
  }

  const doorTrimParts: THREE.BufferGeometry[] = [
    placed(
      new THREE.BoxGeometry(0.16, 0.045, 0.04),
      -doorLen + 0.19,
      beltY - 0.12,
      -doorThick * 0.5 - 0.012
    ),
    placed(
      new THREE.BoxGeometry(doorLen - 0.04, 0.04, 0.06),
      -doorLen * 0.5,
      beltY + 0.01,
      halfHull - halfCabW + 0.02
    ),
  ];
  const doorTrimDamagedParts: THREE.BufferGeometry[] = [
    placed(
      new THREE.BoxGeometry(0.16, 0.045, 0.04),
      -doorLen + 0.19,
      beltY - 0.12,
      -doorThick * 0.5 - 0.012 + doorDentAt(0.8, 0.78),
      0,
      -0.14,
      0.04
    ),
    makeDeformedBoxGeo(
      doorLen - 0.04,
      0.04,
      0.06,
      5,
      1,
      1,
      -doorLen * 0.5,
      beltY + 0.01,
      halfHull - halfCabW + 0.02,
      (x, y, z, out) => {
        const uX = clamp01(-x / doorLen);
        out[0] = x;
        out[1] = y - Math.sin(uX * Math.PI) * 0.02;
        out[2] = z + doorDentAt(uX, 0.95) * 0.72;
      }
    ),
  ];

  // Passenger (+Z) Door intact + predefined inward-dented (-Z) geometries mounted at rightDoorPos
  const rightDoorBodyParts: THREE.BufferGeometry[] = [
    placed(
      new THREE.BoxGeometry(doorLen - 0.02, doorH, doorThick),
      -doorLen * 0.5,
      (beltY + sillY) * 0.5,
      0
    ),
  ];
  const rightDoorBodyDamagedParts: THREE.BufferGeometry[] = [
    makeDeformedBoxGeo(
      doorLen - 0.02,
      doorH,
      doorThick,
      6,
      4,
      2,
      -doorLen * 0.5,
      (beltY + sillY) * 0.5,
      0,
      (x, y, z, out) => {
        const uX = clamp01(-x / doorLen);
        const uY = clamp01((y - sillY) / Math.max(0.1, doorH));
        const dentZ = doorDentAt(uX, uY);
        const creasePinchY = Math.sin(uX * Math.PI) * 0.018 * Math.sin(uY * Math.PI * 2);
        out[0] = x;
        out[1] = y + creasePinchY;
        out[2] = z - dentZ;
      }
    ),
  ];
  if (!isChiva) {
    rightDoorBodyParts.push(
      placed(new THREE.BoxGeometry(0.14, 0.1, 0.18), -0.06, beltY + 0.06, 0.1)
    );
    rightDoorBodyDamagedParts.push(
      placed(new THREE.BoxGeometry(0.14, 0.1, 0.18), -0.06, beltY + 0.04, 0.04, -0.18, -0.16, -0.14)
    );
  }

  const rightDoorTrimParts: THREE.BufferGeometry[] = [
    placed(
      new THREE.BoxGeometry(0.16, 0.045, 0.04),
      -doorLen + 0.19,
      beltY - 0.12,
      doorThick * 0.5 + 0.012
    ),
  ];
  const rightDoorTrimDamagedParts: THREE.BufferGeometry[] = [
    placed(
      new THREE.BoxGeometry(0.16, 0.045, 0.04),
      -doorLen + 0.19,
      beltY - 0.12,
      doorThick * 0.5 + 0.012 - doorDentAt(0.8, 0.78),
      0,
      0.14,
      0.04
    ),
  ];

  // Door glass shape (matches cab roofline slope on front edge)
  const winFrontTopX = Math.min(0, roofFrontX - doorFrontX);
  const doorWinShape = new THREE.Shape();
  const doorGlassZ = halfHull - halfCabW + 0.015;
  const doorWinCorners: Array<[number, number, number]> = [
    [-doorLen + 0.04, beltY + 0.02, doorGlassZ],
    [-0.04, beltY + 0.02, doorGlassZ],
  ];
  doorWinShape.moveTo(-doorLen + 0.04, beltY + 0.02);
  doorWinShape.lineTo(-0.04, beltY + 0.02);
  if (winFrontTopX < -0.06) {
    doorWinShape.lineTo(-0.04, beltY + (roofY - beltY) * 0.45);
    doorWinShape.lineTo(winFrontTopX, roofY - 0.03);
    doorWinCorners.push([-0.04, beltY + (roofY - beltY) * 0.45, doorGlassZ]);
    doorWinCorners.push([winFrontTopX, roofY - 0.03, doorGlassZ]);
  } else {
    doorWinShape.lineTo(-0.04, roofY - 0.03);
    doorWinCorners.push([-0.04, roofY - 0.03, doorGlassZ]);
  }
  doorWinCorners.push([-doorLen + 0.04, roofY - 0.03, doorGlassZ]);
  doorWinShape.lineTo(-doorLen + 0.04, roofY - 0.03);
  doorWinShape.closePath();
  const doorGlassGeo = mergeNormalized([
    placed(new THREE.ShapeGeometry(doorWinShape), 0, 0, doorGlassZ),
  ]);
  const brokenDoorGlassGeo = makeBrokenWindowRimGeo(doorWinCorners);

  // 6. Dark trim, engine bay detail, recessed inner wheel-well liners & chrome parts -> 1 draw call each!
  const darkTrimParts: THREE.BufferGeometry[] = [
    placed(new THREE.BoxGeometry(0.22, 0.24, widthM * 0.96), -halfL + 0.04, 0.36, 0),
    placed(new THREE.BoxGeometry(0.08, 0.24, widthM * 0.48), halfL - 0.02, 0.62, 0),
  ];
  const chromeParts: THREE.BufferGeometry[] = [
    placed(new THREE.CylinderGeometry(0.045, 0.045, 0.24, 8), -halfL - 0.02, 0.24, halfW * 0.55, 0, 0, Math.PI / 2),
  ];

  // Engine block & radiator visible when front hood opens!
  if (!isChiva) {
    const engX = isSuv ? 1.64 : 1.56;
    const engY = isSuv ? 0.86 : 0.72;
    darkTrimParts.push(
      placed(new THREE.BoxGeometry(0.56, 0.22, innerWellZ * 1.15), engX, engY - 0.02, 0),
      placed(new THREE.BoxGeometry(0.10, 0.22, innerWellZ * 1.65), engX + 0.38, engY, 0)
    );
    chromeParts.push(
      placed(new THREE.BoxGeometry(0.38, 0.08, 0.34), engX - 0.02, engY + 0.11, 0),
      placed(new THREE.CylinderGeometry(0.06, 0.06, 0.24, 8), engX + 0.12, engY + 0.09, 0.22, 0, 0, Math.PI / 2)
    );
  } else {
    darkTrimParts.push(
      placed(new THREE.BoxGeometry(0.06, 0.58, innerWellZ * 1.55), 3.36, 1.02, 0)
    );
    chromeParts.push(
      placed(new THREE.BoxGeometry(0.04, 0.38, innerWellZ * 1.1), 3.38, 1.05, 0)
    );
  }

  for (const ax of [frontAxleX, rearAxleX]) {
    for (const side of [-1, 1]) {
      darkTrimParts.push(
        placed(
          new THREE.BoxGeometry(archHalfW * 1.75, archTopY - botY + 0.06, 0.05),
          ax,
          (archTopY + botY) * 0.5 + 0.02,
          side * (innerWellZ + 0.02)
        )
      );
    }
  }

  if (isSuv) {
    darkTrimParts.push(placed(new THREE.BoxGeometry(2.1, 0.09, 1.35), -0.6, roofY + 0.09, 0));
    darkTrimParts.push(placed(new THREE.BoxGeometry(0.22, 0.24, widthM * 0.96), halfL - 0.04, 0.36, 0));
  } else {
    chromeParts.push(placed(new THREE.BoxGeometry(0.22, 0.24, widthM * 0.96), halfL - 0.04, 0.36, 0));
  }

  // 7. Headlights & Taillights
  const headlightParts: THREE.BufferGeometry[] = [];
  const taillightParts: THREE.BufferGeometry[] = [];
  const rearFaceX = isChiva ? -3.505 : isSuv ? -2.285 : -2.155;
  for (const side of [-1, 1]) {
    headlightParts.push(
      placed(new THREE.BoxGeometry(0.1, 0.16, 0.32), halfL - 0.03, isChiva ? 0.85 : 0.64, side * (halfW * 0.66))
    );
    darkTrimParts.push(
      placed(new THREE.BoxGeometry(0.072, 0.17, 0.38), rearFaceX + 0.02, spec.taillightY, side * spec.taillightZ)
    );
    taillightParts.push(
      placed(new THREE.BoxGeometry(0.03, 0.15, 0.35), rearFaceX - 0.035, spec.taillightY, side * spec.taillightZ)
    );
  }

  let extraTireGeo: THREE.BufferGeometry | null = null;
  let extraSignGeo: THREE.BufferGeometry | null = null;
  let extraBandGeo: THREE.BufferGeometry | null = null;
  let doorBandGeo: THREE.BufferGeometry | null = null;
  let doorBandDamagedGeo: THREE.BufferGeometry | null = null;
  let rightDoorBandGeo: THREE.BufferGeometry | null = null;
  let rightDoorBandDamagedGeo: THREE.BufferGeometry | null = null;
  let sirenRedGeo: THREE.BufferGeometry | null = null;
  let sirenBlueGeo: THREE.BufferGeometry | null = null;

  const addSplitSideBandBoth = (
    parts: THREE.BufferGeometry[],
    xMin: number,
    xMax: number,
    yCenter: number,
    h: number
  ) => {
    for (const sideSign of [-1, 1]) {
      const zFace = sideSign * (halfHull + 0.005);
      if (doorRearX > xMin + 0.05) {
        const rLen = doorRearX - xMin;
        parts.push(
          placed(new THREE.BoxGeometry(rLen, h, 0.04), xMin + rLen * 0.5, yCenter, zFace)
        );
      }
      if (xMax > doorFrontX + 0.05) {
        const fBandLen = xMax - doorFrontX;
        parts.push(
          placed(new THREE.BoxGeometry(fBandLen, h, 0.04), doorFrontX + fBandLen * 0.5, yCenter, zFace)
        );
      }
    }
  };

  const makeDoorStripePair = (yCenter: number, h: number, leftSide: boolean, damaged: boolean) => {
    const zSign = leftSide ? -1 : 1;
    const zBase = zSign * (doorThick * 0.5 + 0.006);
    if (!damaged) {
      return mergeNormalized([
        placed(new THREE.BoxGeometry(doorLen - 0.04, h, 0.04), -doorLen * 0.5, yCenter, zBase),
      ]);
    }
    const uY = clamp01((yCenter - sillY) / Math.max(0.1, doorH));
    return makeDeformedBoxGeo(
      doorLen - 0.04,
      h,
      0.04,
      6,
      1,
      1,
      -doorLen * 0.5,
      yCenter,
      zBase,
      (x, y, z, out) => {
        const uX = clamp01(-x / doorLen);
        const dentZ = doorDentAt(uX, uY);
        out[0] = x;
        out[1] = y - Math.sin(uX * Math.PI) * 0.015;
        out[2] = z + (leftSide ? dentZ : -dentZ);
      }
    );
  };

  if (kind === 'taxi') {
    extraSignGeo = mergeNormalized([placed(new THREE.BoxGeometry(0.28, 0.16, 0.56), -0.14, roofY + 0.12, 0)]);
    addSplitSideBandBoth(darkTrimParts, -1.4, 1.2, 0.68, 0.09);
    doorTrimParts.push(
      placed(new THREE.BoxGeometry(doorLen - 0.04, 0.09, 0.04), -doorLen * 0.5, 0.68, -doorThick * 0.5 - 0.005)
    );
    doorTrimDamagedParts.push(makeDoorStripePair(0.68, 0.09, true, true));
    rightDoorTrimParts.push(
      placed(new THREE.BoxGeometry(doorLen - 0.04, 0.09, 0.04), -doorLen * 0.5, 0.68, doorThick * 0.5 + 0.005)
    );
    rightDoorTrimDamagedParts.push(makeDoorStripePair(0.68, 0.09, false, true));
  } else if (kind === 'police') {
    const bandParts: THREE.BufferGeometry[] = [];
    addSplitSideBandBoth(bandParts, -1.25, 1.05, 0.66, 0.36);
    extraBandGeo = mergeNormalized(bandParts);
    doorBandGeo = makeDoorStripePair(0.66, 0.36, true, false);
    doorBandDamagedGeo = makeDoorStripePair(0.66, 0.36, true, true);
    rightDoorBandGeo = makeDoorStripePair(0.66, 0.36, false, false);
    rightDoorBandDamagedGeo = makeDoorStripePair(0.66, 0.36, false, true);
    darkTrimParts.push(placed(new THREE.BoxGeometry(0.24, 0.08, 1.05), -0.14, roofY + 0.08, 0));
    sirenRedGeo = mergeNormalized([placed(new THREE.BoxGeometry(0.2, 0.12, 0.44), -0.14, roofY + 0.15, -0.26)]);
    sirenBlueGeo = mergeNormalized([placed(new THREE.BoxGeometry(0.2, 0.12, 0.44), -0.14, roofY + 0.15, 0.26)]);
  } else if (kind === 'suv') {
    // Spare tire rides on SUV trunkPivot so it swings open with the rear tailgate!
    extraTireGeo = mergeNormalized([
      placed(
        tireGeo.clone(),
        -halfL - 0.08 - trunkPos[0],
        1.04 - trunkPos[1],
        0,
        0,
        Math.PI / 2,
        Math.PI / 2,
        'XYZ',
        0.95,
        0.95,
        0.95
      ),
    ]);
  } else if (kind === 'chiva') {
    const bandParts: THREE.BufferGeometry[] = [];
    addSplitSideBandBoth(bandParts, -3.4, 3.2, 1.25, 0.22);
    extraBandGeo = mergeNormalized(bandParts);
    doorBandGeo = makeDoorStripePair(1.25, 0.22, true, false);
    doorBandDamagedGeo = makeDoorStripePair(1.25, 0.22, true, true);
    rightDoorBandGeo = makeDoorStripePair(1.25, 0.22, false, false);
    rightDoorBandDamagedGeo = makeDoorStripePair(1.25, 0.22, false, true);
    darkTrimParts.push(placed(new THREE.BoxGeometry(4.8, 0.16, 1.85), -0.3, roofY + 0.12, 0));
  }

  return {
    bodyGeo: mergeNormalized(bodyParts),
    darkTrimGeo: mergeNormalized(darkTrimParts),
    chromeGeo: mergeNormalized(chromeParts),
    interiorGeo,
    seatGeo: mergeNormalized(seatParts),
    frontGlassGeo,
    rearGlassGeo,
    rightGlassGeo,
    leftQuarterGlassGeo,
    brokenFrontGlassGeo,
    brokenRearGlassGeo,
    brokenRightGlassGeo,
    brokenLeftQuarterGlassGeo,
    headlightGeo: mergeNormalized(headlightParts),
    taillightGeo: mergeNormalized(taillightParts),
    doorBodyGeo: mergeNormalized(doorBodyParts),
    doorBodyDamagedGeo: mergeNormalized(doorBodyDamagedParts),
    doorTrimGeo: mergeNormalized(doorTrimParts),
    doorTrimDamagedGeo: mergeNormalized(doorTrimDamagedParts),
    doorGlassGeo,
    brokenDoorGlassGeo,
    doorBandGeo,
    doorBandDamagedGeo,
    doorHingePos,
    rightDoorBodyGeo: mergeNormalized(rightDoorBodyParts),
    rightDoorBodyDamagedGeo: mergeNormalized(rightDoorBodyDamagedParts),
    rightDoorTrimGeo: mergeNormalized(rightDoorTrimParts),
    rightDoorTrimDamagedGeo: mergeNormalized(rightDoorTrimDamagedParts),
    rightDoorBandGeo,
    rightDoorBandDamagedGeo,
    rightDoorPos,
    hoodPos,
    hoodGeo,
    hoodDamagedGeo,
    trunkPos,
    trunkGeo,
    trunkDamagedGeo,
    rearGlassOnTrunk,
    extraTireGeo,
    extraSignGeo,
    extraBandGeo,
    sirenRedGeo,
    sirenBlueGeo,
    driverSeatPos,
    steeringWheelPos,
    axleX: frontAxleX,
    trackZ,
    wheelRadius,
  };
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function getSharedAssets(): SharedAssets {
  if (cachedAssets) return cachedAssets;

  const shCanvas = document.createElement('canvas');
  shCanvas.width = 128;
  shCanvas.height = 128;
  const ctx = shCanvas.getContext('2d')!;
  const grad = ctx.createRadialGradient(64, 64, 10, 64, 64, 60);
  grad.addColorStop(0, 'rgba(5, 8, 14, 0.72)');
  grad.addColorStop(0.6, 'rgba(5, 8, 14, 0.34)');
  grad.addColorStop(1, 'rgba(5, 8, 14, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 128, 128);
  const shadowTex = new THREE.CanvasTexture(shCanvas);
  shadowTex.colorSpace = THREE.SRGBColorSpace;

  const shadowGeo = new THREE.PlaneGeometry(1, 1);
  shadowGeo.rotateX(-Math.PI / 2);

  const shadowMat = new THREE.MeshBasicMaterial({
    map: shadowTex,
    transparent: true,
    depthWrite: false,
    opacity: 0.78,
  });

  // Asymmetric rearward-only taillight reflection pool texture:
  // u = 1 (+X, toward car rear bumper) drops strictly to 0 alpha before the bumper edge
  // so red light NEVER bleeds underneath or inside the car body; peaks just behind the lens and fans backward.
  const tlCanvas = document.createElement('canvas');
  const tlW = 128;
  const tlH = 96;
  tlCanvas.width = tlW;
  tlCanvas.height = tlH;
  const tlCtx = tlCanvas.getContext('2d')!;
  const tlImg = tlCtx.createImageData(tlW, tlH);
  const tlData = tlImg.data;
  for (let py = 0; py < tlH; py++) {
    const vNorm = (py + 0.5) / tlH - 0.5; // -0.5 .. +0.5 laterally
    for (let px = 0; px < tlW; px++) {
      const u = (px + 0.5) / tlW; // 0 = far rear, 1 = car bumper edge
      let alpha = 0;
      if (u < 0.96 && u > 0.03) {
        // Longitudinal envelope: fast rise right behind bumper (u=0.96..0.82), smooth rearward decay (0.82..0.03)
        const frontFade = u > 0.82 ? Math.max(0, (0.96 - u) / 0.14) : 1;
        const rearFade = u <= 0.82 ? Math.pow(Math.max(0, (u - 0.03) / 0.79), 1.45) : 1;
        // Conical lateral spread: narrow near the taillight lens, widening cleanly rearward
        const halfSpread = 0.19 + (1 - u) * 0.31;
        const latNorm = Math.abs(vNorm) / halfSpread;
        if (latNorm < 1) {
          const latEnv = Math.pow(1 - latNorm * latNorm, 1.8);
          alpha = frontFade * frontFade * rearFade * latEnv * 0.92;
        }
      }
      const idx = (py * tlW + px) * 4;
      tlData[idx] = 255;
      tlData[idx + 1] = 255;
      tlData[idx + 2] = 255;
      tlData[idx + 3] = Math.round(Math.max(0, Math.min(1, alpha)) * 255);
    }
  }
  tlCtx.putImageData(tlImg, 0, 0);
  const taillightGroundTex = new THREE.CanvasTexture(tlCanvas);
  taillightGroundTex.colorSpace = THREE.SRGBColorSpace;
  taillightGroundTex.wrapS = THREE.ClampToEdgeWrapping;
  taillightGroundTex.wrapT = THREE.ClampToEdgeWrapping;

  const taillightGroundGeo = new THREE.PlaneGeometry(1, 1);
  taillightGroundGeo.rotateX(-Math.PI / 2);

  const tireGeo = new THREE.CylinderGeometry(0.36, 0.36, 0.25, 16);
  tireGeo.rotateX(Math.PI / 2);

  // Merge hub rim + 3 visible spinning spokes into 1 single geometry (saves 12 draw calls per car!)
  const rimCore = new THREE.CylinderGeometry(0.21, 0.21, 0.27, 10);
  rimCore.rotateX(Math.PI / 2);
  const rimGeo = mergeNormalized([
    rimCore,
    placed(new THREE.BoxGeometry(0.36, 0.044, 0.285), 0, 0, 0, 0, 0, 0),
    placed(new THREE.BoxGeometry(0.36, 0.044, 0.285), 0, 0, 0, 0, 0, Math.PI / 3),
    placed(new THREE.BoxGeometry(0.36, 0.044, 0.285), 0, 0, 0, 0, 0, (2 * Math.PI) / 3),
  ]);

  const motoTireGeo = new THREE.CylinderGeometry(0.32, 0.32, 0.14, 14);
  motoTireGeo.rotateX(Math.PI / 2);
  const motoRimCore = new THREE.CylinderGeometry(0.19, 0.19, 0.16, 10);
  motoRimCore.rotateX(Math.PI / 2);
  const motoRimGeo = mergeNormalized([
    motoRimCore,
    placed(new THREE.BoxGeometry(0.32, 0.036, 0.175), 0, 0, 0, 0, 0, 0),
    placed(new THREE.BoxGeometry(0.32, 0.036, 0.175), 0, 0, 0, 0, 0, Math.PI / 3),
    placed(new THREE.BoxGeometry(0.32, 0.036, 0.175), 0, 0, 0, 0, 0, (2 * Math.PI) / 3),
  ]);

  const swRimGeo = new THREE.TorusGeometry(0.15, 0.024, 6, 14);
  swRimGeo.rotateY(Math.PI / 2);
  swRimGeo.rotateZ(-0.35);
  const swSpokeGeo = new THREE.BoxGeometry(0.03, 0.03, 0.28);
  const strutGeo = new THREE.CylinderGeometry(0.042, 0.048, 0.34, 6);

  cachedAssets = {
    shadowTex,
    shadowGeo,
    shadowMat,
    taillightGroundTex,
    taillightGroundGeo,
    tireGeo,
    rimGeo,
    motoTireGeo,
    motoRimGeo,
    swRimGeo,
    swSpokeGeo,
    strutGeo,
    tireMat: new THREE.MeshStandardMaterial({ color: 0x18181b, roughness: 0.88, metalness: 0.05 }),
    rimMat: new THREE.MeshStandardMaterial({ color: 0xd4d4d8, roughness: 0.20, metalness: 0.84, envMapIntensity: 1.25 }),
    chromeMat: new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.16, metalness: 0.90, envMapIntensity: 1.35 }),
    darkTrimMat: new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.78, metalness: 0.14 }),
    interiorMat: new THREE.MeshStandardMaterial({ color: 0x111827, roughness: 0.92, metalness: 0.04 }),
    seatMat: new THREE.MeshStandardMaterial({ color: 0x27272a, roughness: 0.85, metalness: 0.05 }),
    brokenGlassMat: new THREE.MeshStandardMaterial({
      color: 0xe0f2fe,
      emissive: 0x1e293b,
      emissiveIntensity: 0.15,
      roughness: 0.2,
      metalness: 0.4,
      transparent: true,
      opacity: 0.74,
      depthWrite: false,
      side: THREE.DoubleSide,
    }),
    taillightMat: new THREE.MeshStandardMaterial({
      color: 0xef4444,
      emissive: 0xdc2626,
      emissiveIntensity: 1.4,
      roughness: 0.25,
    }),
    taxiSignMat: new THREE.MeshStandardMaterial({
      color: 0xfef08a,
      emissive: 0xfacc15,
      emissiveIntensity: 0.75,
      roughness: 0.2,
    }),
    npcDriverMatDefault: new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.75 }),
    npcDriverMatPolice: new THREE.MeshStandardMaterial({ color: 0x15803d, roughness: 0.75 }),
    pedPantsMat: new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.85 }),
    pedShoeMat: new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.7 }),
    pedSkinMat: new THREE.MeshStandardMaterial({ color: 0xd9a077, roughness: 0.68 }),
    pedCapMat: new THREE.MeshStandardMaterial({ color: 0x14532d, roughness: 0.6 }),
    pedBackpackMat: new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.7 }),
    pedVestMat: new THREE.MeshStandardMaterial({ color: 0xa3e635, roughness: 0.5 }),
    pedHairMats: new Map(),
    accentMats: new Map(),
    pedHeadGeo: new THREE.SphereGeometry(0.18, 12, 10),
    pedTorsoGeo: new THREE.BoxGeometry(0.32, 0.56, 0.44),
    pedUpperLegGeo: new THREE.BoxGeometry(0.16, 0.29, 0.16),
    pedLowerLegGeo: new THREE.BoxGeometry(0.15, 0.28, 0.15),
    pedUpperArmGeo: new THREE.BoxGeometry(0.13, 0.25, 0.13),
    pedLowerArmGeo: new THREE.BoxGeometry(0.12, 0.25, 0.12),
    pedShoeGeo: new THREE.BoxGeometry(0.22, 0.1, 0.16),
    pedHandGeo: new THREE.SphereGeometry(0.075, 8, 8),
    pedBackpackGeo: new THREE.BoxGeometry(0.22, 0.34, 0.3),
    pedVestGeo: new THREE.BoxGeometry(0.35, 0.34, 0.46),
    pedCapGeo: new THREE.CylinderGeometry(0.19, 0.19, 0.11, 10),
    pedVisorGeo: new THREE.BoxGeometry(0.16, 0.04, 0.24),
    pedHairGeo: new THREE.SphereGeometry(0.19, 10, 8, 0, Math.PI * 2, 0, Math.PI * 0.58),
    pedLod1BodyGeo: new THREE.BoxGeometry(0.36, 1.08, 0.44),
    pedLod1HeadGeo: new THREE.BoxGeometry(0.3, 0.32, 0.3),
    driverTorsoGeo: new THREE.BoxGeometry(0.26, 0.42, 0.38),
    driverHairGeo: new THREE.SphereGeometry(0.185, 8, 6, 0, Math.PI * 2, 0, Math.PI * 0.55),
    motoTemplate: buildMotoTemplate(),
    carTemplates: new Map(),
    carLod1Bodies: new Map(),
    carLod1Trims: new Map(),
    carLod2Boxes: new Map(),
    motoLod1Body: mergeNormalized([placed(new THREE.BoxGeometry(1.75, 0.55, 0.52), 0, 0.62, 0)]),
    motoLod1Trim: mergeNormalized([
      placed(new THREE.CylinderGeometry(0.3, 0.3, 0.16, 8), -0.68, 0.3, 0, Math.PI / 2, 0, 0),
      placed(new THREE.CylinderGeometry(0.3, 0.3, 0.16, 8), 0.7, 0.3, 0, Math.PI / 2, 0, 0),
    ]),
    motoLod2Box: mergeNormalized([placed(new THREE.BoxGeometry(1.85, 0.78, 0.56), 0, 0.54, 0)]),
    pistolMetalGeo: mergeNormalized([
      placed(new THREE.BoxGeometry(0.072, 0.28, 0.056), 0.025, -0.1, 0),
      placed(new THREE.BoxGeometry(0.03, 0.06, 0.032), 0.024, -0.25, 0),
    ]),
    pistolGripGeo: new THREE.BoxGeometry(0.115, 0.068, 0.05),
    pistolFlashGeo: new THREE.OctahedronGeometry(0.095, 0),
    pistolGunMat: new THREE.MeshStandardMaterial({
      color: 0x1e242c,
      roughness: 0.35,
      metalness: 0.72,
    }),
    pistolGripMat: new THREE.MeshStandardMaterial({
      color: 0x0f172a,
      roughness: 0.78,
      metalness: 0.15,
    }),
    pistolFlashMat: new THREE.MeshBasicMaterial({
      color: 0xfef08a,
      transparent: true,
      opacity: 0.92,
      depthWrite: false,
    }),
    molotovBodyGeo: mergeNormalized([
      placed(new THREE.CylinderGeometry(0.048, 0.052, 0.19, 8), 0, 0.02, 0),
      placed(new THREE.CylinderGeometry(0.02, 0.042, 0.09, 8), 0, 0.15, 0),
    ]),
    molotovClothGeo: new THREE.BoxGeometry(0.032, 0.078, 0.032),
    molotovFlameGeo: (() => {
      const g = new THREE.ConeGeometry(0.045, 0.145, 6);
      g.translate(0, 0.07, 0);
      return g;
    })(),
    molotovGlassMat: new THREE.MeshStandardMaterial({
      color: 0x65a30d,
      roughness: 0.18,
      metalness: 0.12,
      emissive: 0x451a03,
      emissiveIntensity: 0.3,
    }),
    molotovClothMat: new THREE.MeshBasicMaterial({ color: 0xfef3c7 }),
    molotovFlameMat: new THREE.MeshBasicMaterial({
      color: 0xffa726,
      transparent: true,
      opacity: 0.96,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
    grenadeBodyGeo: mergeNormalized([
      placed(new THREE.SphereGeometry(0.068, 10, 8), 0, 0, 0),
      placed(new THREE.CylinderGeometry(0.064, 0.058, 0.07, 10), 0, 0, 0),
      placed(new THREE.CylinderGeometry(0.032, 0.044, 0.032, 8), 0, 0.072, 0),
    ]),
    grenadeFuseGeo: mergeNormalized([
      placed(new THREE.CylinderGeometry(0.022, 0.024, 0.042, 8), 0, 0.1, 0),
      placed(new THREE.BoxGeometry(0.022, 0.088, 0.014), 0.038, 0.062, 0),
      placed(new THREE.TorusGeometry(0.022, 0.005, 6, 12), -0.028, 0.108, 0),
    ]),
    grenadeOliveMat: new THREE.MeshStandardMaterial({
      color: 0x4d6b2b,
      roughness: 0.62,
      metalness: 0.25,
    }),
    grenadeMetalMat: new THREE.MeshStandardMaterial({
      color: 0x94a3b8,
      roughness: 0.34,
      metalness: 0.78,
    }),
  };

  return cachedAssets;
}

function getCachedAccentMat(assets: SharedAssets, color: string, roughness: number): THREE.MeshStandardMaterial {
  const key = `${color}_${roughness}`;
  let mat = assets.accentMats.get(key);
  if (!mat) {
    mat = new THREE.MeshStandardMaterial({ color, roughness });
    assets.accentMats.set(key, mat);
  }
  return mat;
}

function getCachedHairMat(assets: SharedAssets, color: string): THREE.MeshStandardMaterial {
  let mat = assets.pedHairMats.get(color);
  if (!mat) {
    mat = new THREE.MeshStandardMaterial({ color, roughness: 0.85 });
    assets.pedHairMats.set(color, mat);
  }
  return mat;
}

export function getSharedAccentMaterial(color: string, roughness: number): THREE.MeshStandardMaterial {
  return getCachedAccentMat(getSharedAssets(), color, roughness);
}

export function getSharedHairMaterial(color: string): THREE.MeshStandardMaterial {
  return getCachedHairMat(getSharedAssets(), color);
}

function makeWheelAssembly(
  assets: SharedAssets,
  isMoto: boolean,
  isSoftwareGl: boolean,
  shadowCasts: THREE.Object3D[],
  scale = 1
): THREE.Group {
  const wheelGroup = new THREE.Group();
  const tire = new THREE.Mesh(isMoto ? assets.motoTireGeo : assets.tireGeo, assets.tireMat);
  const rim = new THREE.Mesh(isMoto ? assets.motoRimGeo : assets.rimGeo, assets.rimMat);
  tire.castShadow = !isSoftwareGl;
  freezeStaticObject(tire);
  freezeStaticObject(rim);
  shadowCasts.push(tire);
  wheelGroup.add(tire, rim);
  if (scale !== 1) wheelGroup.scale.setScalar(scale);
  return wheelGroup;
}

function makeNpcDriverSilhouette(assets: SharedAssets, isPolice: boolean): THREE.Group {
  const g = new THREE.Group();
  const torso = new THREE.Mesh(
    assets.driverTorsoGeo,
    isPolice ? assets.npcDriverMatPolice : assets.npcDriverMatDefault
  );
  torso.position.set(0, 0.34, 0);
  freezeStaticObject(torso);
  const head = new THREE.Mesh(assets.pedHeadGeo, assets.pedSkinMat);
  head.position.set(0.02, 0.74, 0);
  freezeStaticObject(head);
  const hair = new THREE.Mesh(assets.driverHairGeo, assets.pedShoeMat);
  hair.position.set(0, 0.77, 0);
  freezeStaticObject(hair);
  g.add(torso, head, hair);
  return g;
}

export function createVehicleGroup(v: Vehicle, isSoftwareGl: boolean): VehicleRig {
  const assets = getSharedAssets();
  const spec = getVehicleChassisSpec(v.kind);
  const root = new THREE.Group();
  const chassisPivot = new THREE.Group();
  const wheelsGroup = new THREE.Group();
  root.add(chassisPivot, wheelsGroup);

  const lod0Group = new THREE.Group();
  const lod1Group = new THREE.Group();
  lod1Group.visible = false;
  chassisPivot.add(lod0Group, lod1Group);

  const driverSeatAnchor = new THREE.Group();
  lod0Group.add(driverSeatAnchor);

  const npcDriverSilhouette = makeNpcDriverSilhouette(assets, v.kind === 'police');
  driverSeatAnchor.add(npcDriverSilhouette);

  const baseColor = new THREE.Color(v.kind === 'police' ? '#f8fafc' : v.color);
  const bodyMat = new THREE.MeshStandardMaterial({
    color: baseColor,
    roughness: v.kind === 'chiva' ? 0.38 : 0.21,
    metalness: v.kind === 'chiva' ? 0.14 : 0.44,
    envMapIntensity: v.kind === 'chiva' ? 0.95 : 1.18,
  });
  bodyMat.customProgramCacheKey = () => 'caldas-vehicle-body-ao-v1';
  bodyMat.onBeforeCompile = (shader) => {
    shader.vertexShader =
      'varying float vCaldasBodyY;\n' +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\n        vCaldasBodyY = position.y;'
      );
    shader.fragmentShader =
      'varying float vCaldasBodyY;\n' +
      shader.fragmentShader.replace(
        '#include <lights_fragment_end>',
        `#include <lights_fragment_end>
        {
          float rockerAo = mix(0.74, 1.03, smoothstep(0.18, 0.88, vCaldasBodyY));
          reflectedLight.indirectDiffuse *= rockerAo;
          reflectedLight.indirectSpecular *= mix(0.68, 1.06, smoothstep(0.18, 0.88, vCaldasBodyY));
        }`
      );
  };

  // Translucent sky-glint automotive glass so the player & interior are clearly visible!
  const glassMat = new THREE.MeshStandardMaterial({
    color: 0x9ccbf9,
    roughness: 0.06,
    metalness: 0.42,
    envMapIntensity: 1.55,
    transparent: true,
    opacity: 0.30,
    depthWrite: false,
    side: THREE.DoubleSide,
  });

  const headlightLenses = new THREE.MeshStandardMaterial({
    color: 0xfef9c3,
    emissive: 0xfef08a,
    emissiveIntensity: 0.4,
    roughness: 0.15,
  });

  const taillightMat = new THREE.MeshStandardMaterial({
    color: 0xdc2626,
    emissive: 0x991b1b,
    emissiveIntensity: 0.45,
    roughness: 0.25,
  });

  const taillightGroundMat = new THREE.MeshBasicMaterial({
    map: assets.taillightGroundTex,
    color: 0xe60000,
    transparent: true,
    opacity: 0,
    depthTest: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    polygonOffset: true,
    polygonOffsetFactor: -6,
    polygonOffsetUnits: -6,
  });

  const wheelHubs: THREE.Group[] = [];
  const wheels: THREE.Object3D[] = [];
  const frontSteerPivots: THREE.Group[] = [];
  const shadowCasts: THREE.Object3D[] = [];
  let motoForkPivot: THREE.Group | null = null;
  let hoodPivot: THREE.Group | null = null;
  let trunkPivot: THREE.Group | null = null;
  let hoodIntactMesh: THREE.Mesh | null = null;
  let hoodDamagedMesh: THREE.Mesh | null = null;
  let trunkIntactMesh: THREE.Mesh | null = null;
  let trunkDamagedMesh: THREE.Mesh | null = null;
  let leftDoorIntactMesh: THREE.Mesh | null = null;
  let leftDoorDamagedMesh: THREE.Mesh | null = null;
  let leftDoorTrimIntactMesh: THREE.Mesh | null = null;
  let leftDoorTrimDamagedMesh: THREE.Mesh | null = null;
  let leftDoorBandIntactMesh: THREE.Mesh | null = null;
  let leftDoorBandDamagedMesh: THREE.Mesh | null = null;
  let rightDoorIntactMesh: THREE.Mesh | null = null;
  let rightDoorDamagedMesh: THREE.Mesh | null = null;
  let rightDoorTrimIntactMesh: THREE.Mesh | null = null;
  let rightDoorTrimDamagedMesh: THREE.Mesh | null = null;
  let rightDoorBandIntactMesh: THREE.Mesh | null = null;
  let rightDoorBandDamagedMesh: THREE.Mesh | null = null;
  let steeringWheel: THREE.Object3D | null = null;
  let driverDoorPivot: THREE.Group | null = null;
  let sirenRedMat: THREE.MeshStandardMaterial | null = null;
  let sirenBlueMat: THREE.MeshStandardMaterial | null = null;
  const accentMeshes: THREE.Mesh[] = [];
  let frontGlassMesh: THREE.Mesh | null = null;
  let rearGlassMesh: THREE.Mesh | null = null;
  let rightGlassMesh: THREE.Mesh | null = null;
  let leftQuarterGlassMesh: THREE.Mesh | null = null;
  let doorGlassMesh: THREE.Mesh | null = null;
  let brokenFrontGlassMesh: THREE.Mesh | null = null;
  let brokenRearGlassMesh: THREE.Mesh | null = null;
  let brokenRightGlassMesh: THREE.Mesh | null = null;
  let brokenLeftQuarterGlassMesh: THREE.Mesh | null = null;
  let brokenDoorGlassMesh: THREE.Mesh | null = null;
  let lod2Mesh: THREE.Mesh;

  const shadowMesh = new THREE.Mesh(assets.shadowGeo, assets.shadowMat);
  shadowMesh.position.y = 0.025;
  shadowMesh.scale.set(v.lengthM * 1.18, 1, v.widthM * 1.35);
  root.add(shadowMesh);

  // Dual strictly-rearward grounded red taillight reflection pools on 4-wheelers (1 centered on motos).
  // Front edge starts strictly behind bumper, tilted to road slope every frame -> ZERO slope flicker!
  const taillightGroundGlows: THREE.Mesh[] = [];
  const glowLen = spec.taillightCount === 1 ? 1.45 : 1.64;
  const glowWid = spec.taillightCount === 1 ? 1.05 : 1.24;
  const glowBackX = spec.taillightX - glowLen * 0.5 - 0.06;
  if (spec.taillightCount === 1) {
    const glow = new THREE.Mesh(assets.taillightGroundGeo, taillightGroundMat);
    glow.position.set(glowBackX, 0.07, 0);
    glow.scale.set(glowLen, 1, glowWid);
    glow.renderOrder = 3;
    glow.visible = false;
    root.add(glow);
    taillightGroundGlows.push(glow);
  } else {
    for (const side of [-1, 1]) {
      const glow = new THREE.Mesh(assets.taillightGroundGeo, taillightGroundMat);
      glow.position.set(glowBackX, 0.07, side * spec.taillightZ);
      glow.scale.set(glowLen, 1, glowWid);
      glow.renderOrder = 3;
      glow.visible = false;
      root.add(glow);
      taillightGroundGlows.push(glow);
    }
  }

  const wheelRadius = spec.wheelRadius;

  if (v.kind === 'moto') {
    const tpl = assets.motoTemplate;
    driverSeatAnchor.position.set(-0.18, 0.74, 0);
    freezeStaticObject(driverSeatAnchor);

    const frame = new THREE.Mesh(tpl.darkTrimGeo, assets.darkTrimMat);
    frame.castShadow = !isSoftwareGl;
    const chrome = new THREE.Mesh(tpl.chromeGeo, assets.chromeMat);
    const body = new THREE.Mesh(tpl.bodyGeo, bodyMat);
    body.castShadow = !isSoftwareGl;
    shadowCasts.push(frame, body);
    const seat = new THREE.Mesh(tpl.seatGeo, assets.tireMat);
    const tail = new THREE.Mesh(tpl.taillightGeo, taillightMat);
    freezeStaticObject(frame);
    freezeStaticObject(chrome);
    freezeStaticObject(body);
    freezeStaticObject(seat);
    freezeStaticObject(tail);
    lod0Group.add(frame, chrome, body, seat, tail);

    // Steering fork & headlight stay attached to chassisPivot (lean with bike),
    // while front & rear wheels sit independently in wheelsGroup clamped to the asphalt!
    const forkPivot = new THREE.Group();
    forkPivot.position.set(spec.wheels[0].x, wheelRadius, 0);
    const forkChrome = new THREE.Mesh(tpl.forkChromeGeo, assets.chromeMat);
    const forkBody = new THREE.Mesh(tpl.forkBodyGeo, bodyMat);
    const hLens = new THREE.Mesh(tpl.forkHeadlightGeo, headlightLenses);
    freezeStaticObject(forkChrome);
    freezeStaticObject(forkBody);
    freezeStaticObject(hLens);
    forkPivot.add(forkChrome, forkBody, hLens);
    lod0Group.add(forkPivot);
    motoForkPivot = forkPivot;

    const wheelScale = wheelRadius / 0.32;
    for (let i = 0; i < spec.wheels.length; i++) {
      const wm = spec.wheels[i];
      const hub = new THREE.Group();
      hub.position.set(wm.x, wm.radius, wm.z);
      const wAsm = makeWheelAssembly(assets, true, isSoftwareGl, shadowCasts, wheelScale);
      hub.add(wAsm);
      if (i === 1) {
        const rearStrut = new THREE.Mesh(assets.strutGeo, assets.darkTrimMat);
        rearStrut.position.set(-0.06, 0.18, 0);
        rearStrut.rotation.z = 0.32;
        rearStrut.scale.set(0.65, 0.85, 0.65);
        freezeStaticObject(rearStrut);
        hub.add(rearStrut);
      }
      wheelsGroup.add(hub);
      wheelHubs.push(hub);
      wheels.push(wAsm);
      if (wm.steers) {
        frontSteerPivots.push(hub);
      }
    }

    // Lightweight LOD1 proxy (2 draw calls, zero fork/chrome hierarchy)
    const lod1B = new THREE.Mesh(assets.motoLod1Body, bodyMat);
    const lod1T = new THREE.Mesh(assets.motoLod1Trim, assets.darkTrimMat);
    freezeStaticObject(lod1B);
    freezeStaticObject(lod1T);
    lod1Group.add(lod1B, lod1T);
    lod2Mesh = new THREE.Mesh(assets.motoLod2Box, bodyMat);
    lod2Mesh.visible = false;
    freezeStaticObject(lod2Mesh);
    chassisPivot.add(lod2Mesh);
  } else {
    const tplKey = `${v.kind}_${v.lengthM.toFixed(2)}_${v.widthM.toFixed(2)}`;
    let tpl = assets.carTemplates.get(tplKey);
    if (!tpl) {
      tpl = buildCarTemplate(v.kind, v.lengthM, v.widthM, assets.tireGeo);
      assets.carTemplates.set(tplKey, tpl);
    }

    let lod1BodyGeo = assets.carLod1Bodies.get(tplKey);
    let lod1TrimGeo = assets.carLod1Trims.get(tplKey);
    let lod2BoxGeo = assets.carLod2Boxes.get(tplKey);
    if (!lod1BodyGeo || !lod1TrimGeo || !lod2BoxGeo) {
      const isChiva = v.kind === 'chiva';
      const isSuv = v.kind === 'suv';
      const beltY = isChiva ? 1.44 : isSuv ? 1.12 : 0.96;
      const roofY = isChiva ? 2.48 : isSuv ? 1.86 : 1.64;
      const cabLen = isChiva ? v.lengthM * 0.88 : isSuv ? v.lengthM * 0.56 : v.lengthM * 0.46;
      const cabOffsetX = isChiva ? -0.1 : isSuv ? -0.52 : -0.22;
      lod1BodyGeo = mergeNormalized([
        placed(new THREE.BoxGeometry(v.lengthM * 0.96, beltY - 0.32, v.widthM * 0.94), 0, (beltY + 0.32) * 0.5, 0),
        placed(new THREE.BoxGeometry(cabLen * 0.86, 0.14, v.widthM * 0.84), cabOffsetX, roofY - 0.04, 0),
      ]);
      const lod1WheelParts: THREE.BufferGeometry[] = [
        placed(new THREE.BoxGeometry(cabLen * 0.88, roofY - beltY - 0.08, v.widthM * 0.82), cabOffsetX, (roofY + beltY) * 0.5, 0),
      ];
      for (let i = 0; i < spec.wheels.length; i++) {
        const wm = spec.wheels[i];
        lod1WheelParts.push(
          placed(new THREE.BoxGeometry(wm.radius * 2, wm.radius * 2, 0.28), wm.x, wm.radius, wm.z)
        );
      }
      lod1TrimGeo = mergeNormalized(lod1WheelParts);
      lod2BoxGeo = mergeNormalized([
        placed(new THREE.BoxGeometry(v.lengthM * 0.94, roofY - 0.22, v.widthM * 0.9), 0, (roofY + 0.22) * 0.5, 0),
      ]);
      assets.carLod1Bodies.set(tplKey, lod1BodyGeo);
      assets.carLod1Trims.set(tplKey, lod1TrimGeo);
      assets.carLod2Boxes.set(tplKey, lod2BoxGeo);
    }

    const lod1B = new THREE.Mesh(lod1BodyGeo, bodyMat);
    const lod1T = new THREE.Mesh(lod1TrimGeo, assets.darkTrimMat);
    freezeStaticObject(lod1B);
    freezeStaticObject(lod1T);
    lod1Group.add(lod1B, lod1T);
    lod2Mesh = new THREE.Mesh(lod2BoxGeo, bodyMat);
    lod2Mesh.visible = false;
    freezeStaticObject(lod2Mesh);
    chassisPivot.add(lod2Mesh);

    driverSeatAnchor.position.set(tpl.driverSeatPos[0], tpl.driverSeatPos[1], tpl.driverSeatPos[2]);
    freezeStaticObject(driverSeatAnchor);

    // Merged static meshes: cached template geometries with swappable intact/damaged panels
    const bodyMesh = new THREE.Mesh(tpl.bodyGeo, bodyMat);
    bodyMesh.castShadow = !isSoftwareGl;
    bodyMesh.receiveShadow = !isSoftwareGl;
    shadowCasts.push(bodyMesh);

    const trimMesh = new THREE.Mesh(tpl.darkTrimGeo, assets.darkTrimMat);
    const chromeMesh = new THREE.Mesh(tpl.chromeGeo, assets.chromeMat);
    const interiorMesh = new THREE.Mesh(tpl.interiorGeo, assets.interiorMat);
    const seatMesh = new THREE.Mesh(tpl.seatGeo, assets.seatMat);
    frontGlassMesh = new THREE.Mesh(tpl.frontGlassGeo, glassMat);
    rearGlassMesh = new THREE.Mesh(tpl.rearGlassGeo, glassMat);
    rightGlassMesh = new THREE.Mesh(tpl.rightGlassGeo, glassMat);
    brokenFrontGlassMesh = new THREE.Mesh(tpl.brokenFrontGlassGeo, assets.brokenGlassMat);
    brokenRearGlassMesh = new THREE.Mesh(tpl.brokenRearGlassGeo, assets.brokenGlassMat);
    brokenRightGlassMesh = new THREE.Mesh(tpl.brokenRightGlassGeo, assets.brokenGlassMat);
    brokenFrontGlassMesh.visible = false;
    brokenRearGlassMesh.visible = false;
    brokenRightGlassMesh.visible = false;
    const hlMesh = new THREE.Mesh(tpl.headlightGeo, headlightLenses);
    const tlMesh = new THREE.Mesh(tpl.taillightGeo, taillightMat);
    freezeStaticObject(bodyMesh);
    freezeStaticObject(trimMesh);
    freezeStaticObject(chromeMesh);
    freezeStaticObject(interiorMesh);
    freezeStaticObject(seatMesh);
    freezeStaticObject(frontGlassMesh);
    freezeStaticObject(rearGlassMesh);
    freezeStaticObject(rightGlassMesh);
    freezeStaticObject(brokenFrontGlassMesh);
    freezeStaticObject(brokenRearGlassMesh);
    freezeStaticObject(brokenRightGlassMesh);
    freezeStaticObject(hlMesh);
    freezeStaticObject(tlMesh);

    lod0Group.add(
      bodyMesh,
      trimMesh,
      chromeMesh,
      interiorMesh,
      seatMesh,
      frontGlassMesh,
      rightGlassMesh,
      brokenFrontGlassMesh,
      brokenRightGlassMesh,
      hlMesh,
      tlMesh
    );

    // Hinged Front Hood ("Capó") with intact vs predefined crumpled mesh
    hoodPivot = new THREE.Group();
    hoodPivot.position.set(tpl.hoodPos[0], tpl.hoodPos[1], tpl.hoodPos[2]);
    hoodIntactMesh = new THREE.Mesh(tpl.hoodGeo, bodyMat);
    hoodIntactMesh.castShadow = !isSoftwareGl;
    hoodDamagedMesh = new THREE.Mesh(tpl.hoodDamagedGeo, bodyMat);
    hoodDamagedMesh.castShadow = !isSoftwareGl;
    hoodDamagedMesh.visible = false;
    freezeStaticObject(hoodIntactMesh);
    freezeStaticObject(hoodDamagedMesh);
    shadowCasts.push(hoodIntactMesh, hoodDamagedMesh);
    hoodPivot.add(hoodIntactMesh, hoodDamagedMesh);
    lod0Group.add(hoodPivot);

    // Hinged Rear Trunk/Tailgate ("Cajuela") with intact vs predefined crumpled mesh
    trunkPivot = new THREE.Group();
    trunkPivot.position.set(tpl.trunkPos[0], tpl.trunkPos[1], tpl.trunkPos[2]);
    trunkIntactMesh = new THREE.Mesh(tpl.trunkGeo, bodyMat);
    trunkIntactMesh.castShadow = !isSoftwareGl;
    trunkDamagedMesh = new THREE.Mesh(tpl.trunkDamagedGeo, bodyMat);
    trunkDamagedMesh.castShadow = !isSoftwareGl;
    trunkDamagedMesh.visible = false;
    freezeStaticObject(trunkIntactMesh);
    freezeStaticObject(trunkDamagedMesh);
    shadowCasts.push(trunkIntactMesh, trunkDamagedMesh);
    trunkPivot.add(trunkIntactMesh, trunkDamagedMesh);
    if (tpl.rearGlassOnTrunk) {
      trunkPivot.add(rearGlassMesh, brokenRearGlassMesh);
    } else {
      lod0Group.add(rearGlassMesh, brokenRearGlassMesh);
    }
    lod0Group.add(trunkPivot);

    if (tpl.leftQuarterGlassGeo && tpl.brokenLeftQuarterGlassGeo) {
      leftQuarterGlassMesh = new THREE.Mesh(tpl.leftQuarterGlassGeo, glassMat);
      brokenLeftQuarterGlassMesh = new THREE.Mesh(tpl.brokenLeftQuarterGlassGeo, assets.brokenGlassMat);
      brokenLeftQuarterGlassMesh.visible = false;
      freezeStaticObject(leftQuarterGlassMesh);
      freezeStaticObject(brokenLeftQuarterGlassMesh);
      lod0Group.add(leftQuarterGlassMesh, brokenLeftQuarterGlassMesh);
    }

    // Hinged driver-side door assembly (-Z) with intact vs predefined bent-inward panels
    const doorPivot = new THREE.Group();
    doorPivot.position.set(tpl.doorHingePos[0], tpl.doorHingePos[1], tpl.doorHingePos[2]);
    leftDoorIntactMesh = new THREE.Mesh(tpl.doorBodyGeo, bodyMat);
    leftDoorIntactMesh.castShadow = !isSoftwareGl;
    leftDoorDamagedMesh = new THREE.Mesh(tpl.doorBodyDamagedGeo, bodyMat);
    leftDoorDamagedMesh.castShadow = !isSoftwareGl;
    leftDoorDamagedMesh.visible = false;
    shadowCasts.push(leftDoorIntactMesh, leftDoorDamagedMesh);
    leftDoorTrimIntactMesh = new THREE.Mesh(tpl.doorTrimGeo, assets.darkTrimMat);
    leftDoorTrimDamagedMesh = new THREE.Mesh(tpl.doorTrimDamagedGeo, assets.darkTrimMat);
    leftDoorTrimDamagedMesh.visible = false;
    doorGlassMesh = new THREE.Mesh(tpl.doorGlassGeo, glassMat);
    brokenDoorGlassMesh = new THREE.Mesh(tpl.brokenDoorGlassGeo, assets.brokenGlassMat);
    brokenDoorGlassMesh.visible = false;
    freezeStaticObject(leftDoorIntactMesh);
    freezeStaticObject(leftDoorDamagedMesh);
    freezeStaticObject(leftDoorTrimIntactMesh);
    freezeStaticObject(leftDoorTrimDamagedMesh);
    freezeStaticObject(doorGlassMesh);
    freezeStaticObject(brokenDoorGlassMesh);
    doorPivot.add(
      leftDoorIntactMesh,
      leftDoorDamagedMesh,
      leftDoorTrimIntactMesh,
      leftDoorTrimDamagedMesh,
      doorGlassMesh,
      brokenDoorGlassMesh
    );
    if (tpl.doorBandGeo && tpl.doorBandDamagedGeo) {
      const bandMat = getCachedAccentMat(assets, v.accentColor, v.kind === 'chiva' ? 0.4 : 0.35);
      leftDoorBandIntactMesh = new THREE.Mesh(tpl.doorBandGeo, bandMat);
      leftDoorBandDamagedMesh = new THREE.Mesh(tpl.doorBandDamagedGeo, bandMat);
      leftDoorBandDamagedMesh.visible = false;
      freezeStaticObject(leftDoorBandIntactMesh);
      freezeStaticObject(leftDoorBandDamagedMesh);
      doorPivot.add(leftDoorBandIntactMesh, leftDoorBandDamagedMesh);
      accentMeshes.push(leftDoorBandIntactMesh, leftDoorBandDamagedMesh);
    }
    lod0Group.add(doorPivot);
    driverDoorPivot = doorPivot;

    // Passenger-side (+Z) door assembly with intact vs predefined bent-inward panels
    const rightDoorGroup = new THREE.Group();
    rightDoorGroup.position.set(tpl.rightDoorPos[0], tpl.rightDoorPos[1], tpl.rightDoorPos[2]);
    freezeStaticObject(rightDoorGroup);
    rightDoorIntactMesh = new THREE.Mesh(tpl.rightDoorBodyGeo, bodyMat);
    rightDoorIntactMesh.castShadow = !isSoftwareGl;
    rightDoorDamagedMesh = new THREE.Mesh(tpl.rightDoorBodyDamagedGeo, bodyMat);
    rightDoorDamagedMesh.castShadow = !isSoftwareGl;
    rightDoorDamagedMesh.visible = false;
    shadowCasts.push(rightDoorIntactMesh, rightDoorDamagedMesh);
    rightDoorTrimIntactMesh = new THREE.Mesh(tpl.rightDoorTrimGeo, assets.darkTrimMat);
    rightDoorTrimDamagedMesh = new THREE.Mesh(tpl.rightDoorTrimDamagedGeo, assets.darkTrimMat);
    rightDoorTrimDamagedMesh.visible = false;
    freezeStaticObject(rightDoorIntactMesh);
    freezeStaticObject(rightDoorDamagedMesh);
    freezeStaticObject(rightDoorTrimIntactMesh);
    freezeStaticObject(rightDoorTrimDamagedMesh);
    rightDoorGroup.add(
      rightDoorIntactMesh,
      rightDoorDamagedMesh,
      rightDoorTrimIntactMesh,
      rightDoorTrimDamagedMesh
    );
    if (tpl.rightDoorBandGeo && tpl.rightDoorBandDamagedGeo) {
      const bandMat = getCachedAccentMat(assets, v.accentColor, v.kind === 'chiva' ? 0.4 : 0.35);
      rightDoorBandIntactMesh = new THREE.Mesh(tpl.rightDoorBandGeo, bandMat);
      rightDoorBandDamagedMesh = new THREE.Mesh(tpl.rightDoorBandDamagedGeo, bandMat);
      rightDoorBandDamagedMesh.visible = false;
      freezeStaticObject(rightDoorBandIntactMesh);
      freezeStaticObject(rightDoorBandDamagedMesh);
      rightDoorGroup.add(rightDoorBandIntactMesh, rightDoorBandDamagedMesh);
      accentMeshes.push(rightDoorBandIntactMesh, rightDoorBandDamagedMesh);
    }
    lod0Group.add(rightDoorGroup);

    // Steering wheel & column
    const swGroup = new THREE.Group();
    swGroup.position.set(tpl.steeringWheelPos[0], tpl.steeringWheelPos[1], tpl.steeringWheelPos[2]);
    const swRim = new THREE.Mesh(assets.swRimGeo, assets.tireMat);
    const swSpoke = new THREE.Mesh(assets.swSpokeGeo, assets.darkTrimMat);
    freezeStaticObject(swRim);
    freezeStaticObject(swSpoke);
    swGroup.add(swRim, swSpoke);
    lod0Group.add(swGroup);
    steeringWheel = swGroup;

    if (tpl.extraSignGeo) {
      const sm = new THREE.Mesh(tpl.extraSignGeo, assets.taxiSignMat);
      freezeStaticObject(sm);
      lod0Group.add(sm);
    }
    if (tpl.extraBandGeo) {
      const bandMat = getCachedAccentMat(assets, v.accentColor, v.kind === 'chiva' ? 0.4 : 0.35);
      const em = new THREE.Mesh(tpl.extraBandGeo, bandMat);
      freezeStaticObject(em);
      lod0Group.add(em);
      accentMeshes.push(em);
    }
    if (tpl.extraTireGeo) {
      const etm = new THREE.Mesh(tpl.extraTireGeo, assets.tireMat);
      freezeStaticObject(etm);
      if (v.kind === 'suv' && trunkPivot) {
        trunkPivot.add(etm);
      } else {
        lod0Group.add(etm);
      }
    }
    if (tpl.sirenRedGeo && tpl.sirenBlueGeo) {
      sirenRedMat = new THREE.MeshStandardMaterial({
        color: 0xef4444,
        emissive: 0xef4444,
        emissiveIntensity: 0.2,
        roughness: 0.15,
      });
      sirenBlueMat = new THREE.MeshStandardMaterial({
        color: 0x3b82f6,
        emissive: 0x3b82f6,
        emissiveIntensity: 0.2,
        roughness: 0.15,
      });
      const sRed = new THREE.Mesh(tpl.sirenRedGeo, sirenRedMat);
      const sBlue = new THREE.Mesh(tpl.sirenBlueGeo, sirenBlueMat);
      freezeStaticObject(sRed);
      freezeStaticObject(sBlue);
      lod0Group.add(sRed, sBlue);
    }

    // Independent 4-wheel hubs parented to wheelsGroup (sibling of chassisPivot):
    // wheels track exact surface elevation & never inherit chassis pitch/roll/heave!
    const wheelScale = wheelRadius / 0.36;
    for (let i = 0; i < spec.wheels.length; i++) {
      const wm = spec.wheels[i];
      const hub = new THREE.Group();
      hub.position.set(wm.x, wm.radius, wm.z);
      const wGroup = makeWheelAssembly(assets, false, isSoftwareGl, shadowCasts, wheelScale);
      const strut = new THREE.Mesh(assets.strutGeo, assets.darkTrimMat);
      strut.position.set(0, 0.19, wm.z > 0 ? -0.10 : 0.10);
      freezeStaticObject(strut);
      hub.add(wGroup, strut);
      wheelsGroup.add(hub);
      wheelHubs.push(hub);
      wheels.push(wGroup);
      if (wm.steers) {
        frontSteerPivots.push(hub);
      }
    }
  }

  freezeStaticObject(lod0Group);
  freezeStaticObject(lod1Group);
  npcDriverSilhouette.visible = v.occupiedBy === 'npc';

  return {
    kind: v.kind,
    root,
    chassisPivot,
    wheelsGroup,
    wheelHubs,
    motoForkPivot,
    lod0Group,
    lod1Group,
    lod2Mesh,
    shadowMesh,
    shadowCasts,
    driverSeatAnchor,
    driverDoorPivot,
    npcDriverSilhouette,
    steeringWheel,
    hoodPivot,
    trunkPivot,
    hoodIntactMesh,
    hoodDamagedMesh,
    trunkIntactMesh,
    trunkDamagedMesh,
    leftDoorIntactMesh,
    leftDoorDamagedMesh,
    leftDoorTrimIntactMesh,
    leftDoorTrimDamagedMesh,
    leftDoorBandIntactMesh,
    leftDoorBandDamagedMesh,
    rightDoorIntactMesh,
    rightDoorDamagedMesh,
    rightDoorTrimIntactMesh,
    rightDoorTrimDamagedMesh,
    rightDoorBandIntactMesh,
    rightDoorBandDamagedMesh,
    wheels,
    frontSteerPivots,
    wheelRadius,
    bodyMat,
    glassMat,
    frontGlassMesh,
    rearGlassMesh,
    rightGlassMesh,
    leftQuarterGlassMesh,
    doorGlassMesh,
    brokenFrontGlassMesh,
    brokenRearGlassMesh,
    brokenRightGlassMesh,
    brokenLeftQuarterGlassMesh,
    brokenDoorGlassMesh,
    lastBrokenWindowMask: 0,
    headlightLenses,
    taillightMat,
    taillightGroundMat,
    taillightGroundGlows,
    sirenRedMat,
    sirenBlueMat,
    accentMeshes,
    baseColor,
    lastDamageKey: -1,
    lastEmissiveState: -1,
    lastTaillightState: -1,
    lastTailGroundHex: -1,
    lastTailGroundOpacity: -1,
    lastSirenState: -1,
    tailSmoothIntensity: 0,
    stoppedNpcHold: 0,
    lastLightsActive: false,
    lastLod: 0,
    lastCastShadow: !isSoftwareGl,
  };
}

export function setVehicleLodAndShadow(
  rig: VehicleRig,
  lod: 0 | 1 | 2,
  castShadow: boolean
): void {
  if (rig.lastLod !== lod) {
    rig.lastLod = lod;
    rig.lod0Group.visible = lod === 0;
    rig.wheelsGroup.visible = lod === 0;
    rig.lod1Group.visible = lod === 1;
    rig.lod2Mesh.visible = lod === 2;
    rig.shadowMesh.visible = lod === 0;
    if (lod !== 0) {
      for (let i = 0; i < rig.taillightGroundGlows.length; i++) {
        rig.taillightGroundGlows[i].visible = false;
      }
    }
  }
  const effectiveCast = lod === 0 && castShadow;
  if (rig.lastCastShadow !== effectiveCast) {
    rig.lastCastShadow = effectiveCast;
    for (let i = 0; i < rig.shadowCasts.length; i++) {
      rig.shadowCasts[i].castShadow = effectiveCast;
    }
  }
}

const _wreckTint = new THREE.Color('#27272a');
const _explodedTint = new THREE.Color('#141416');

export function updateVehicleDamageVisuals(rig: VehicleRig, v: Vehicle): void {
  // Continuously update hinged hood & trunk aerodynamic angles at 0 allocation
  if (rig.hoodPivot) {
    rig.hoodPivot.rotation.z = v.hoodDamaged ? (v.hoodAngle ?? 0.09) : 0;
  }
  if (rig.trunkPivot) {
    rig.trunkPivot.rotation.z = v.trunkDamaged ? -(v.trunkAngle ?? 0.1) : 0;
  }

  const stateTag = v.exploded ? 2 : v.onFire ? 1 : 0;
  const panelMask =
    (v.hoodDamaged ? 1 : 0) |
    (v.trunkDamaged ? 2 : 0) |
    (v.leftDoorDamaged ? 4 : 0) |
    (v.rightDoorDamaged ? 8 : 0);
  const dmgKey =
    panelMask * 100000000 +
    stateTag * 10000000 +
    Math.round(v.hp) * 10000 +
    Math.round((v.frontDamage + v.rearDamage + v.sideDamage) * 100);
  if (rig.lastDamageKey === dmgKey) return;
  rig.lastDamageKey = dmgKey;

  if (v.exploded) {
    rig.bodyMat.color.copy(_explodedTint);
    rig.glassMat.roughness = 0.65;
    rig.glassMat.opacity = 0.55;
  } else {
    const dmgRatio = 1 - Math.max(0, v.hp) / Math.max(1, v.maxHp);
    rig.bodyMat.color.copy(rig.baseColor).lerp(_wreckTint, dmgRatio * 0.72);
    const frontGlassDmg = v.kind !== 'moto' && !v.hoodDamaged ? 0 : v.frontDamage;
    const sideGlassDmg =
      v.kind !== 'moto' && !v.leftDoorDamaged && !v.rightDoorDamaged ? 0 : v.sideDamage;
    rig.glassMat.roughness = 0.08 + Math.min(0.45, (frontGlassDmg + sideGlassDmg) * 0.25);
    rig.glassMat.opacity = 0.28 + Math.min(0.28, (frontGlassDmg + sideGlassDmg) * 0.22);
  }

  const hoodDmg = (panelMask & 1) !== 0;
  const trunkDmg = (panelMask & 2) !== 0;
  const leftDmg = (panelMask & 4) !== 0;
  const rightDmg = (panelMask & 8) !== 0;

  if (rig.hoodIntactMesh) rig.hoodIntactMesh.visible = !hoodDmg;
  if (rig.hoodDamagedMesh) rig.hoodDamagedMesh.visible = hoodDmg;

  if (rig.trunkIntactMesh) rig.trunkIntactMesh.visible = !trunkDmg;
  if (rig.trunkDamagedMesh) rig.trunkDamagedMesh.visible = trunkDmg;

  if (rig.leftDoorIntactMesh) rig.leftDoorIntactMesh.visible = !leftDmg;
  if (rig.leftDoorDamagedMesh) rig.leftDoorDamagedMesh.visible = leftDmg;
  if (rig.leftDoorTrimIntactMesh) rig.leftDoorTrimIntactMesh.visible = !leftDmg;
  if (rig.leftDoorTrimDamagedMesh) rig.leftDoorTrimDamagedMesh.visible = leftDmg;
  if (rig.leftDoorBandIntactMesh) rig.leftDoorBandIntactMesh.visible = !leftDmg;
  if (rig.leftDoorBandDamagedMesh) rig.leftDoorBandDamagedMesh.visible = leftDmg;

  if (rig.rightDoorIntactMesh) rig.rightDoorIntactMesh.visible = !rightDmg;
  if (rig.rightDoorDamagedMesh) rig.rightDoorDamagedMesh.visible = rightDmg;
  if (rig.rightDoorTrimIntactMesh) rig.rightDoorTrimIntactMesh.visible = !rightDmg;
  if (rig.rightDoorTrimDamagedMesh) rig.rightDoorTrimDamagedMesh.visible = rightDmg;
  if (rig.rightDoorBandIntactMesh) rig.rightDoorBandIntactMesh.visible = !rightDmg;
  if (rig.rightDoorBandDamagedMesh) rig.rightDoorBandDamagedMesh.visible = rightDmg;
}

export function updateVehicleWindowVisuals(rig: VehicleRig, v: Vehicle): void {
  const bw = v.brokenWindows;
  const mask =
    (bw?.front ? 1 : 0) |
    (bw?.rear ? 2 : 0) |
    (bw?.left ? 4 : 0) |
    (bw?.right ? 8 : 0);
  if (rig.lastBrokenWindowMask === mask) return;
  rig.lastBrokenWindowMask = mask;

  const frontBroken = (mask & 1) !== 0;
  const rearBroken = (mask & 2) !== 0;
  const leftBroken = (mask & 4) !== 0;
  const rightBroken = (mask & 8) !== 0;

  if (rig.frontGlassMesh) rig.frontGlassMesh.visible = !frontBroken;
  if (rig.brokenFrontGlassMesh) rig.brokenFrontGlassMesh.visible = frontBroken;

  if (rig.rearGlassMesh) rig.rearGlassMesh.visible = !rearBroken;
  if (rig.brokenRearGlassMesh) rig.brokenRearGlassMesh.visible = rearBroken;

  if (rig.rightGlassMesh) rig.rightGlassMesh.visible = !rightBroken;
  if (rig.brokenRightGlassMesh) rig.brokenRightGlassMesh.visible = rightBroken;

  if (rig.leftQuarterGlassMesh) rig.leftQuarterGlassMesh.visible = !leftBroken;
  if (rig.brokenLeftQuarterGlassMesh) rig.brokenLeftQuarterGlassMesh.visible = leftBroken;

  if (rig.doorGlassMesh) rig.doorGlassMesh.visible = !leftBroken;
  if (rig.brokenDoorGlassMesh) rig.brokenDoorGlassMesh.visible = leftBroken;
}

export function createCharacterGroup(opts: {
  shirtColor: string;
  hairColor: string;
  isPlayer?: boolean;
  isPolice?: boolean;
  isSoftwareGl?: boolean;
}): CharacterRig {
  const assets = getSharedAssets();
  const root = new THREE.Group();
  const bodyPivot = new THREE.Group();
  const lod1Group = new THREE.Group();
  lod1Group.visible = false;
  root.add(bodyPivot, lod1Group);

  const castShadow = !opts.isSoftwareGl;
  const shadowCasts: THREE.Object3D[] = [];

  const shadowMesh = new THREE.Mesh(assets.shadowGeo, assets.shadowMat);
  shadowMesh.position.y = 0.02;
  shadowMesh.scale.set(0.95, 1, 0.95);
  root.add(shadowMesh);

  const shirtMat = new THREE.MeshStandardMaterial({
    color: opts.shirtColor,
    roughness: 0.72,
  });
  const hairMat = getCachedHairMat(assets, opts.hairColor);

  const lod1Torso = new THREE.Mesh(assets.pedLod1BodyGeo, shirtMat);
  lod1Torso.position.set(0, 0.56, 0);
  freezeStaticObject(lod1Torso);
  const lod1Head = new THREE.Mesh(assets.pedLod1HeadGeo, assets.pedSkinMat);
  lod1Head.position.set(0, 1.36, 0);
  freezeStaticObject(lod1Head);
  lod1Group.add(lod1Torso, lod1Head);
  freezeStaticObject(lod1Group);

  const makeLeg = (zOffset: number) => {
    const piv = new THREE.Group();
    piv.position.set(0, 0.62, zOffset);
    const upperLeg = new THREE.Mesh(assets.pedUpperLegGeo, assets.pedPantsMat);
    upperLeg.position.y = -0.14;
    upperLeg.castShadow = castShadow;
    freezeStaticObject(upperLeg);
    shadowCasts.push(upperLeg);

    const knee = new THREE.Group();
    knee.position.set(0, -0.28, 0);
    const lowerLeg = new THREE.Mesh(assets.pedLowerLegGeo, assets.pedPantsMat);
    lowerLeg.position.y = -0.14;
    lowerLeg.castShadow = castShadow;
    freezeStaticObject(lowerLeg);
    shadowCasts.push(lowerLeg);
    const shoe = new THREE.Mesh(assets.pedShoeGeo, assets.pedShoeMat);
    shoe.position.set(0.04, -0.28, 0);
    freezeStaticObject(shoe);
    knee.add(lowerLeg, shoe);

    piv.add(upperLeg, knee);
    bodyPivot.add(piv);
    return { piv, knee };
  };

  const makeArm = (zOffset: number) => {
    const piv = new THREE.Group();
    piv.position.set(0, 1.18, zOffset);
    const upperArm = new THREE.Mesh(assets.pedUpperArmGeo, shirtMat);
    upperArm.position.y = -0.12;
    upperArm.castShadow = castShadow;
    freezeStaticObject(upperArm);
    shadowCasts.push(upperArm);

    const elbow = new THREE.Group();
    elbow.position.set(0, -0.24, 0);
    const lowerArm = new THREE.Mesh(assets.pedLowerArmGeo, shirtMat);
    lowerArm.position.y = -0.12;
    lowerArm.castShadow = castShadow;
    freezeStaticObject(lowerArm);
    shadowCasts.push(lowerArm);
    const hand = new THREE.Mesh(assets.pedHandGeo, assets.pedSkinMat);
    hand.position.y = -0.24;
    freezeStaticObject(hand);
    elbow.add(lowerArm, hand);

    piv.add(upperArm, elbow);
    bodyPivot.add(piv);
    return { piv, elbow };
  };

  const legLPack = makeLeg(-0.12);
  const legRPack = makeLeg(0.12);
  const armLPack = makeArm(-0.29);
  const armRPack = makeArm(0.29);
  const legL = legLPack.piv;
  const legR = legRPack.piv;
  const kneeL = legLPack.knee;
  const kneeR = legRPack.knee;
  const armL = armLPack.piv;
  const armR = armRPack.piv;
  const elbowL = armLPack.elbow;
  const elbowR = armRPack.elbow;
  armL.rotation.order = 'YXZ';
  armR.rotation.order = 'YXZ';

  const torso = new THREE.Mesh(assets.pedTorsoGeo, shirtMat);
  torso.position.set(0, 0.95, 0);
  torso.castShadow = castShadow;
  freezeStaticObject(torso);
  shadowCasts.push(torso);
  bodyPivot.add(torso);

  if (opts.isPlayer) {
    const backpack = new THREE.Mesh(assets.pedBackpackGeo, assets.pedBackpackMat);
    backpack.position.set(-0.16, 0.98, 0);
    freezeStaticObject(backpack);
    bodyPivot.add(backpack);
  } else if (opts.isPolice) {
    const vest = new THREE.Mesh(assets.pedVestGeo, assets.pedVestMat);
    vest.position.set(0, 0.98, 0);
    freezeStaticObject(vest);
    bodyPivot.add(vest);
  }

  // Articulated neck/head pivot so Euphoria stumble, whiplash & ragdoll tilt the head independently!
  const headPivot = new THREE.Group();
  headPivot.position.set(0, 1.24, 0);
  headPivot.rotation.order = 'YXZ';
  bodyPivot.add(headPivot);

  const head = new THREE.Mesh(assets.pedHeadGeo, assets.pedSkinMat);
  head.position.set(0, 0.2, 0);
  head.castShadow = castShadow;
  freezeStaticObject(head);
  shadowCasts.push(head);
  headPivot.add(head);

  let hairMesh: THREE.Mesh | null = null;
  if (opts.isPolice) {
    const cap = new THREE.Mesh(assets.pedCapGeo, assets.pedCapMat);
    cap.position.set(0, 0.32, 0);
    freezeStaticObject(cap);
    const visor = new THREE.Mesh(assets.pedVisorGeo, assets.pedShoeMat);
    visor.position.set(0.15, 0.28, 0);
    freezeStaticObject(visor);
    headPivot.add(cap, visor);
  } else {
    const hair = new THREE.Mesh(assets.pedHairGeo, hairMat);
    hair.position.set(-0.02, 0.23, 0);
    freezeStaticObject(hair);
    headPivot.add(hair);
    hairMesh = hair;
  }

  let pistolGroup: THREE.Group | null = null;
  let muzzleFlashMesh: THREE.Mesh | null = null;
  let molotovGroup: THREE.Group | null = null;
  let molotovFlameMesh: THREE.Mesh | null = null;
  let grenadeGroup: THREE.Group | null = null;
  if (opts.isPlayer || opts.isPolice) {
    pistolGroup = new THREE.Group();
    // Attached to armR hand; armR rotated +PI/2 around Z aligns -Y -> forward (+X) and +X -> up (+Y)
    pistolGroup.position.set(0.03, -0.25, 0);
    pistolGroup.scale.set(1.22, 1.22, 1.22);

    const metalMesh = new THREE.Mesh(assets.pistolMetalGeo, assets.pistolGunMat);
    freezeStaticObject(metalMesh);
    const gripMesh = new THREE.Mesh(assets.pistolGripGeo, assets.pistolGripMat);
    gripMesh.position.set(-0.045, 0.01, 0);
    freezeStaticObject(gripMesh);

    muzzleFlashMesh = new THREE.Mesh(assets.pistolFlashGeo, assets.pistolFlashMat);
    muzzleFlashMesh.scale.set(0.7, 1.5, 0.7);
    muzzleFlashMesh.position.set(0.024, -0.34, 0);
    muzzleFlashMesh.visible = false;

    pistolGroup.add(metalMesh, gripMesh, muzzleFlashMesh);
    pistolGroup.visible = false;
    elbowR.add(pistolGroup);
  }

  if (opts.isPlayer) {
    molotovGroup = new THREE.Group();
    molotovGroup.position.set(0.055, -0.24, 0);
    molotovGroup.rotation.set(0, 0, -0.78);

    const glassMesh = new THREE.Mesh(assets.molotovBodyGeo, assets.molotovGlassMat);
    freezeStaticObject(glassMesh);
    const clothMesh = new THREE.Mesh(assets.molotovClothGeo, assets.molotovClothMat);
    clothMesh.position.set(0, 0.21, 0);
    clothMesh.rotation.z = 0.25;
    freezeStaticObject(clothMesh);

    molotovFlameMesh = new THREE.Mesh(assets.molotovFlameGeo, assets.molotovFlameMat);
    molotovFlameMesh.position.set(0.01, 0.24, 0);

    molotovGroup.add(glassMesh, clothMesh, molotovFlameMesh);
    molotovGroup.visible = false;
    elbowR.add(molotovGroup);

    grenadeGroup = new THREE.Group();
    grenadeGroup.position.set(0.05, -0.24, 0);
    grenadeGroup.rotation.set(0, 0, -0.78);
    grenadeGroup.scale.set(1.25, 1.25, 1.25);

    const grenadeBodyMesh = new THREE.Mesh(assets.grenadeBodyGeo, assets.grenadeOliveMat);
    freezeStaticObject(grenadeBodyMesh);
    const grenadeFuseMesh = new THREE.Mesh(assets.grenadeFuseGeo, assets.grenadeMetalMat);
    freezeStaticObject(grenadeFuseMesh);

    grenadeGroup.add(grenadeBodyMesh, grenadeFuseMesh);
    grenadeGroup.visible = false;
    elbowR.add(grenadeGroup);
  }

  return {
    isPolice: Boolean(opts.isPolice),
    root,
    bodyPivot,
    headPivot,
    lod1Group,
    shadowMesh,
    shadowCasts,
    legL,
    legR,
    kneeL,
    kneeR,
    armL,
    armR,
    elbowL,
    elbowR,
    hairMesh,
    shirtMat,
    lastEmissiveActive: false,
    lastLod: 0,
    lastCastShadow: castShadow,
    pistolGroup,
    muzzleFlashMesh,
    molotovGroup,
    molotovFlameMesh,
    grenadeGroup,
  };
}

export function setCharacterLodAndShadow(
  rig: CharacterRig,
  lod: 0 | 1,
  castShadow: boolean
): void {
  if (rig.lastLod !== lod) {
    rig.lastLod = lod;
    rig.bodyPivot.visible = lod === 0;
    rig.shadowMesh.visible = lod === 0;
    rig.lod1Group.visible = lod === 1;
  }
  const effectiveCast = lod === 0 && castShadow;
  if (rig.lastCastShadow !== effectiveCast) {
    rig.lastCastShadow = effectiveCast;
    for (let i = 0; i < rig.shadowCasts.length; i++) {
      rig.shadowCasts[i].castShadow = effectiveCast;
    }
  }
}

/**
 * Pose character cleanly seated on a motorcycle or behind a car steering wheel,
 * optionally aiming a sidearm out the window/side during drive-by shooting.
 */
export interface MotoRiderPose {
  leanRad: number;
  tuck01: number;
  wheelie01: number;
  stoppie01: number;
  speed: number;
  reversing: boolean;
  reversePaddlePhase: number;
}

export function applyCharacterSeatedPose(
  rig: CharacterRig,
  vehicleKind: VehicleKind,
  steerAngle: number,
  driveBy?: {
    hasPistol: boolean;
    isAiming: boolean;
    aimYawLocal: number;
    aimPitch: number;
    torsoYaw?: number;
    armYaw?: number;
    headYaw?: number;
    headPitch?: number;
    recoil01: number;
    muzzleFlashActive: boolean;
  },
  motoPose?: MotoRiderPose
): void {
  rig.shadowMesh.visible = false;
  rig.root.position.set(0, 0, 0);
  rig.root.rotation.set(0, 0, 0);

  const showGun = Boolean(driveBy?.hasPistol && (driveBy.isAiming || driveBy.recoil01 > 0.02));
  if (rig.pistolGroup) rig.pistolGroup.visible = showGun;
  if (rig.molotovGroup) rig.molotovGroup.visible = false;
  if (rig.grenadeGroup) rig.grenadeGroup.visible = false;
  if (rig.muzzleFlashMesh) {
    rig.muzzleFlashMesh.visible = showGun && Boolean(driveBy?.muzzleFlashActive);
    if (rig.muzzleFlashMesh.visible) {
      rig.muzzleFlashMesh.rotation.y += 0.7;
    }
  }

  rig.elbowL.rotation.set(0, 0, 0);
  rig.elbowR.rotation.set(0, 0, 0);
  rig.kneeL.rotation.set(0, 0, 0);
  rig.kneeR.rotation.set(0, 0, 0);

  const fallbackTorsoYaw = showGun && driveBy ? Math.max(-0.55, Math.min(0.55, driveBy.aimYawLocal * 0.3)) : 0;
  const torsoYaw = showGun && driveBy ? (driveBy.torsoYaw ?? fallbackTorsoYaw) : 0;
  const armYaw = showGun && driveBy ? (driveBy.armYaw ?? (driveBy.aimYawLocal - torsoYaw)) : 0;
  const pitchClamped = showGun && driveBy ? Math.max(-0.82, Math.min(0.82, driveBy.aimPitch)) : 0;
  const kick = showGun && driveBy ? driveBy.recoil01 * 0.28 : 0;

  if (vehicleKind === 'moto') {
    const leanRad = motoPose?.leanRad ?? 0;
    const tuck01 = motoPose?.tuck01 ?? 0;
    const wheelie01 = motoPose?.wheelie01 ?? 0;
    const stoppie01 = motoPose?.stoppie01 ?? 0;
    const speed = motoPose?.speed ?? 5;
    const reversing = motoPose?.reversing ?? false;
    const revPhase = motoPose?.reversePaddlePhase ?? 0;

    // Rider hangs slightly into the turn, tucks low over the tank at speed, and leans back during wheelies
    const riderLeanX = Math.max(-0.18, Math.min(0.18, leanRad * 0.24));
    const riderPitchZ = -0.26 - tuck01 * 0.34 + wheelie01 * 0.28 - stoppie01 * 0.14;
    const seatDropY = -0.56 - tuck01 * 0.065 + wheelie01 * 0.03;
    rig.bodyPivot.position.set(0, seatDropY, 0);
    rig.bodyPivot.rotation.set(riderLeanX, torsoYaw, riderPitchZ);

    if (showGun && driveBy) {
      const hYaw = driveBy.headYaw ?? Math.max(-0.78, Math.min(0.78, armYaw * 0.85));
      const hPitch = driveBy.headPitch ?? Math.max(-0.58, Math.min(0.58, -pitchClamped * 0.68));
      rig.headPivot.rotation.set(0, hYaw, hPitch);
    } else {
      // Look smoothly into the corner and tilt chin up when tucked low
      const lookYaw = Math.max(-0.26, Math.min(0.26, -leanRad * 0.28));
      const lookPitch = tuck01 * 0.34 - wheelie01 * 0.2 + stoppie01 * 0.12;
      rig.headPivot.rotation.set(-riderLeanX * 0.45, lookYaw, lookPitch);
    }

    rig.legL.position.z = -0.22;
    rig.legR.position.z = 0.22;

    if (reversing && speed < -0.2) {
      // Slow GTA SA foot-paddle backward
      const stride = Math.sin(revPhase);
      rig.legL.rotation.set(-0.34, 0, 0.24 + stride * 0.26);
      rig.legR.rotation.set(0.34, 0, 0.24 - stride * 0.26);
      rig.kneeL.rotation.set(0, 0, -0.32 - Math.max(0, -stride) * 0.22);
      rig.kneeR.rotation.set(0, 0, -0.32 - Math.max(0, stride) * 0.22);
    } else {
      // At a standstill, plant left boot down on asphalt; lift onto pegs once moving
      const pegsBlend = Math.max(0, Math.min(1, (Math.abs(speed) - 0.35) / 1.8));
      const kneeSplayL = -0.32 + pegsBlend * 0.1 - Math.max(0, -leanRad) * 0.18;
      const kneeSplayR = 0.32 - pegsBlend * 0.1 + Math.max(0, leanRad) * 0.18;
      rig.legL.rotation.set(kneeSplayL, 0, 0.22 + pegsBlend * 0.56);
      rig.legR.rotation.set(kneeSplayR, 0, 0.68 + pegsBlend * 0.1);
      rig.kneeL.rotation.set(0, 0, -0.28 - pegsBlend * 0.62);
      rig.kneeR.rotation.set(0, 0, -0.78 - pegsBlend * 0.12);
    }

    const armCompPitch = tuck01 * 0.32 - wheelie01 * 0.22 + stoppie01 * 0.12;
    rig.armL.rotation.set(0.12, 0, 1.15 - steerAngle * 0.42 + armCompPitch);
    rig.elbowL.rotation.set(0, 0, tuck01 * 0.28);
    if (showGun && driveBy) {
      rig.armR.rotation.set(0, armYaw, Math.PI * 0.5 - pitchClamped + kick);
    } else {
      rig.armR.rotation.set(-0.12, 0, 1.15 + steerAngle * 0.42 + armCompPitch);
      rig.elbowR.rotation.set(0, 0, tuck01 * 0.28);
    }
  } else {
    if (showGun && driveBy) {
      const hYaw = driveBy.headYaw ?? Math.max(-0.78, Math.min(0.78, armYaw * 0.85));
      const hPitch = driveBy.headPitch ?? Math.max(-0.58, Math.min(0.58, -pitchClamped * 0.68));
      rig.headPivot.rotation.set(0, hYaw, hPitch);
    } else {
      rig.headPivot.rotation.set(0, 0, 0);
    }
    rig.bodyPivot.position.set(0, -0.62, 0);
    rig.bodyPivot.rotation.set(0, torsoYaw, 0.06);
    rig.legL.position.z = -0.12;
    rig.legR.position.z = 0.12;
    rig.legL.rotation.set(0, 0, 1.25);
    rig.legR.rotation.set(0, 0, 1.25);
    rig.armL.rotation.set(0.1, 0, 1.05 - steerAngle * 0.45);
    if (showGun && driveBy) {
      rig.armR.rotation.set(0, armYaw, Math.PI * 0.5 - pitchClamped + kick);
    } else {
      rig.armR.rotation.set(-0.1, 0, 1.05 + steerAngle * 0.45);
    }
  }
}

export function resetCharacterStandingPose(rig: CharacterRig): void {
  rig.shadowMesh.visible = true;
  rig.shadowMesh.position.set(0, 0.02, 0);
  rig.bodyPivot.position.set(0, 0, 0);
  rig.bodyPivot.rotation.set(0, 0, 0);
  rig.headPivot.rotation.set(0, 0, 0);
  rig.legL.position.set(0, 0.62, -0.12);
  rig.legR.position.set(0, 0.62, 0.12);
  rig.legL.rotation.set(0, 0, 0);
  rig.legR.rotation.set(0, 0, 0);
  rig.kneeL.rotation.set(0, 0, 0);
  rig.kneeR.rotation.set(0, 0, 0);
  rig.armL.position.set(0, 1.18, -0.29);
  rig.armR.position.set(0, 1.18, 0.29);
  rig.armL.rotation.set(0, 0, 0);
  rig.armR.rotation.set(0, 0, 0);
  rig.elbowL.rotation.set(0, 0, 0);
  rig.elbowR.rotation.set(0, 0, 0);
  if (rig.pistolGroup) rig.pistolGroup.visible = false;
  if (rig.muzzleFlashMesh) rig.muzzleFlashMesh.visible = false;
  if (rig.molotovGroup) rig.molotovGroup.visible = false;
  if (rig.grenadeGroup) rig.grenadeGroup.visible = false;
}

export function applyCharacterAimPose(
  rig: CharacterRig,
  aimPitchRad: number,
  movingRatio: number,
  walkPhase: number,
  isAiming: boolean,
  recoil01: number,
  muzzleFlashActive: boolean,
  jumpY: number,
  aimYawRad = 0,
  torsoYawRad = 0,
  headYawRad = 0,
  headPitchRad = 0
): void {
  if (rig.pistolGroup) rig.pistolGroup.visible = true;
  if (rig.muzzleFlashMesh) {
    rig.muzzleFlashMesh.visible = muzzleFlashActive;
    if (muzzleFlashActive) {
      rig.muzzleFlashMesh.rotation.y += 0.7;
    }
  }

  const s = Math.sin(walkPhase);
  rig.legL.rotation.set(0, 0, jumpY > 0.1 ? 0.32 : s * 0.58 * movingRatio);
  rig.legR.rotation.set(0, 0, jumpY > 0.1 ? -0.28 : -s * 0.58 * movingRatio);
  rig.bodyPivot.position.y = jumpY > 0.1 ? 0 : Math.abs(s) * 0.05 * movingRatio;

  if (isAiming || recoil01 > 0.02) {
    const pitchClamped = Math.max(-0.85, Math.min(0.85, aimPitchRad));
    const kick = recoil01 * 0.28;
    rig.bodyPivot.rotation.set(0, torsoYawRad, 0);
    rig.headPivot.rotation.set(0, headYawRad, headPitchRad);
    rig.armR.rotation.set(0, aimYawRad, Math.PI * 0.5 - pitchClamped + kick);
    rig.armL.rotation.set(0, aimYawRad - 0.56, Math.PI * 0.48 - pitchClamped * 0.92 + kick * 0.45);
  } else {
    rig.bodyPivot.rotation.set(0, 0, 0);
    rig.headPivot.rotation.set(0, 0, 0);
    rig.armL.rotation.set(0, 0, -s * 0.52 * movingRatio);
    // Carried ready at low-ready side pose when walking/idle with pistol
    rig.armR.rotation.set(0, 0, 0.34 + s * 0.16 * movingRatio);
  }
}

export function applyCharacterMolotovPose(
  rig: CharacterRig,
  aimPitchRad: number,
  movingRatio: number,
  walkPhase: number,
  isAiming: boolean,
  throwAnim01: number,
  jumpY: number,
  timeSec: number,
  hasBottle: boolean,
  heldKind: 'molotov' | 'grenade' = 'molotov'
): void {
  if (rig.pistolGroup) rig.pistolGroup.visible = false;
  if (rig.muzzleFlashMesh) rig.muzzleFlashMesh.visible = false;
  const showHeld = hasBottle && throwAnim01 < 0.2;
  if (rig.molotovGroup) {
    rig.molotovGroup.visible = showHeld && heldKind === 'molotov';
    if (rig.molotovFlameMesh && rig.molotovGroup.visible) {
      const flk = 0.84 + 0.32 * Math.sin(timeSec * 22.0) + 0.15 * Math.cos(timeSec * 31.0);
      rig.molotovFlameMesh.scale.set(flk, 0.86 + 0.34 * Math.sin(timeSec * 27.0), flk);
      rig.molotovFlameMesh.rotation.y = timeSec * 5.2;
    }
  }
  if (rig.grenadeGroup) {
    rig.grenadeGroup.visible = showHeld && heldKind === 'grenade';
  }

  const s = Math.sin(walkPhase);
  rig.legL.rotation.set(0, 0, jumpY > 0.1 ? 0.32 : s * 0.58 * movingRatio);
  rig.legR.rotation.set(0, 0, jumpY > 0.1 ? -0.28 : -s * 0.58 * movingRatio);
  rig.bodyPivot.position.y = jumpY > 0.1 ? 0 : Math.abs(s) * 0.055 * movingRatio;

  if (throwAnim01 > 0.02) {
    // Crisp overhand throw whip motion
    const swing = Math.sin((1 - throwAnim01) * Math.PI);
    rig.bodyPivot.rotation.set(0, -0.26 + swing * 0.58, -0.08 * swing);
    rig.armR.rotation.set(0, 0.12, 2.35 - (1 - throwAnim01) * 1.65);
    rig.elbowR.rotation.set(0, 0, 0.25);
    rig.armL.rotation.set(0.12, 0, -0.42);
    if (rig.molotovGroup) rig.molotovGroup.rotation.set(0, 0, -0.8);
    if (rig.grenadeGroup) rig.grenadeGroup.rotation.set(0, 0, -0.8);
  } else if (isAiming) {
    const pitchClamped = Math.max(-0.7, Math.min(0.7, aimPitchRad));
    rig.bodyPivot.rotation.set(0, -0.22, 0);
    rig.headPivot.rotation.set(0, 0.22, -pitchClamped * 0.45);
    // Raise throwable cocked above right shoulder ready to throw along parabolic arc
    rig.armR.rotation.set(-0.22, -0.18, 2.08 - pitchClamped * 0.42);
    rig.elbowR.rotation.set(0, 0, 0.58);
    rig.armL.rotation.set(0.24, 0.32, 0.92);
    if (rig.molotovGroup) rig.molotovGroup.rotation.set(0, 0, -2.55 + pitchClamped * 0.35);
    if (rig.grenadeGroup) rig.grenadeGroup.rotation.set(0, 0, -2.55 + pitchClamped * 0.35);
  } else {
    rig.bodyPivot.rotation.set(0, 0, 0);
    rig.headPivot.rotation.set(0, 0, 0);
    rig.armL.rotation.set(0, 0, -s * 0.52 * movingRatio);
    // Hold throwable slightly outward and up-right so it is clearly visible
    rig.armR.rotation.set(-0.34, 0.14, 0.72 + s * 0.14 * movingRatio);
    rig.elbowR.rotation.set(0, 0, 0.62);
    if (rig.molotovGroup) rig.molotovGroup.rotation.set(0, 0, -1.34);
    if (rig.grenadeGroup) rig.grenadeGroup.rotation.set(0, 0, -1.34);
  }
}

/**
 * Applies expressive hijack / door-forcing / seat-entry poses for the protagonist.
 */
export function applyCharacterHijackPose(
  rig: CharacterRig,
  pose: 'walk' | 'force_door' | 'open_door' | 'pull_driver' | 'enter_seat' | 'moto_mount',
  phase01: number
): void {
  const t = Math.max(0, Math.min(1, phase01));
  if (pose === 'walk') {
    const s = Math.sin(t * Math.PI * 3);
    rig.bodyPivot.position.set(0, Math.abs(s) * 0.05, 0);
    rig.bodyPivot.rotation.set(0, 0, 0);
    rig.legL.rotation.set(0, 0, s * 0.55);
    rig.legR.rotation.set(0, 0, -s * 0.55);
    rig.armL.rotation.set(0, 0, -s * 0.45);
    rig.armR.rotation.set(0, 0, 0.55);
    return;
  }

  if (pose === 'force_door') {
    // 3 heavy yanks prying at a locked car door handle
    const yank = Math.max(0, Math.sin(t * Math.PI * 3));
    rig.bodyPivot.position.set(0, -0.08 * yank, 0);
    rig.bodyPivot.rotation.set(0, 0, -0.14 + yank * 0.34);
    rig.legL.position.z = -0.15;
    rig.legR.position.z = 0.15;
    rig.legL.rotation.set(0, 0, -0.22 - yank * 0.14);
    rig.legR.rotation.set(0, 0, 0.24 + yank * 0.12);
    rig.armL.rotation.set(0.14, 0, 1.32 - yank * 0.52);
    rig.armR.rotation.set(-0.14, 0, 1.24 - yank * 0.48);
    return;
  }

  if (pose === 'open_door') {
    rig.bodyPivot.position.set(0, 0, 0);
    rig.bodyPivot.rotation.set(0, -0.22 * t, 0.1 * t);
    rig.legL.rotation.set(0, 0, -0.1);
    rig.legR.rotation.set(0, 0, 0.12);
    rig.armL.rotation.set(0, 0, 0.2);
    rig.armR.rotation.set(-0.1, 0, 1.25 - t * 0.65);
    return;
  }

  if (pose === 'pull_driver') {
    // Reach into cabin, grab driver shoulder/jacket, and drag them out backward
    const pull = Math.sin(t * Math.PI);
    rig.bodyPivot.position.set(0, -0.05 * pull, 0);
    rig.bodyPivot.rotation.set(0, -0.32 * t, -0.15 + pull * 0.42);
    rig.legL.rotation.set(0, 0, -0.28 * pull);
    rig.legR.rotation.set(0, 0, 0.32 * pull);
    rig.armL.rotation.set(0.16, 0, 1.4 - t * 0.92);
    rig.armR.rotation.set(-0.16, 0, 1.35 - t * 0.88);
    return;
  }

  if (pose === 'enter_seat') {
    const crouch = Math.sin(t * Math.PI) * 0.24 + t * 0.38;
    rig.bodyPivot.position.set(0, -crouch, 0);
    rig.bodyPivot.rotation.set(0, 0, -0.12 * Math.sin(t * Math.PI));
    rig.legL.rotation.set(0, 0, 0.45 + 0.75 * t);
    rig.legR.rotation.set(0, 0, 0.15 + 0.95 * t);
    rig.armL.rotation.set(0.1, 0, 0.65 + 0.4 * t);
    rig.armR.rotation.set(-0.1, 0, 0.75 + 0.35 * t);
    return;
  }

  // 'moto_mount': swing right leg high over saddle into riding posture
  const arc = Math.sin(t * Math.PI);
  rig.bodyPivot.position.set(0, -0.52 * t, 0);
  rig.bodyPivot.rotation.set(0, 0, -0.22 * t);
  rig.legL.position.z = -0.12 - 0.1 * t;
  rig.legR.position.z = 0.12 + 0.1 * t;
  rig.legL.rotation.set(-0.2 * t, 0, 0.58 * t);
  rig.legR.rotation.set(0.22 * t + arc * 0.95, 0, 0.58 * t);
  rig.armL.rotation.set(0.12 * t, 0, 1.12 * t);
  rig.armR.rotation.set(-0.12 * t, 0, 1.12 * t);
}

/**
 * Applies smooth, continuous dismount & door-closing poses matching seat height and doorway clearances.
 */
export function applyCharacterExitPose(
  rig: CharacterRig,
  pose: 'car_open_door' | 'car_exit_seat' | 'car_close_door' | 'moto_dismount',
  phase01: number,
  vehicleKind: VehicleKind,
  seatHeightOffsetM = 0
): void {
  const t = Math.max(0, Math.min(1, phase01));
  const ease = t * t * (3 - 2 * t);

  if (rig.pistolGroup) rig.pistolGroup.visible = false;
  if (rig.muzzleFlashMesh) rig.muzzleFlashMesh.visible = false;

  if (pose === 'car_open_door') {
    // Seated inside driverSeatAnchor: unlatch & push door outward on left (-Z)
    rig.shadowMesh.visible = false;
    rig.root.position.set(0, 0, 0);
    rig.root.rotation.set(0, 0, 0);
    rig.bodyPivot.position.set(0, -0.62, 0);
    rig.bodyPivot.rotation.set(-0.08 * ease, 0.24 * ease, 0.06 - 0.1 * ease);
    rig.headPivot.rotation.set(0, 0.32 * ease, 0);
    rig.legL.position.z = -0.12;
    rig.legR.position.z = 0.12;
    rig.legL.rotation.set(-0.12 * ease, 0, 1.25 - 0.22 * ease);
    rig.legR.rotation.set(0, 0, 1.25);
    rig.kneeL.rotation.set(0, 0, -0.15 * ease);
    rig.kneeR.rotation.set(0, 0, 0);
    rig.armL.rotation.set(0.32 + 0.55 * ease, 0, 1.12 - 0.22 * ease);
    rig.elbowL.rotation.set(0, 0, 0.28 * (1 - ease));
    rig.armR.rotation.set(-0.1, 0, 1.05 * (1 - 0.35 * ease));
    return;
  }

  if (pose === 'car_exit_seat') {
    // Rising from cabin height onto pavement while swinging legs out left and clearing roof rail
    const duckArc = Math.sin(t * Math.PI);
    const bodyY = seatHeightOffsetM - duckArc * (vehicleKind === 'chiva' ? 0.1 : 0.16);
    rig.bodyPivot.position.set(0, bodyY, 0);
    rig.bodyPivot.rotation.set(0.06 * (1 - ease), 0.14 * (1 - ease), -0.18 * duckArc);
    rig.headPivot.rotation.set(0, 0.12 * (1 - ease), 0.12 * duckArc);

    const sitRem = 1 - ease;
    rig.legL.position.z = -0.13;
    rig.legR.position.z = 0.13;
    rig.legL.rotation.set(-0.12 * sitRem, 0, 0.92 * sitRem + duckArc * 0.28);
    rig.legR.rotation.set(0.10 * sitRem, 0, 1.18 * sitRem + Math.sin(t * Math.PI * 0.85) * 0.22);
    rig.kneeL.rotation.set(0, 0, -0.35 * sitRem);
    rig.kneeR.rotation.set(0, 0, -0.45 * sitRem);

    rig.armL.rotation.set(0.25 * sitRem, 0, 0.72 * sitRem + 0.12 * duckArc);
    rig.armR.rotation.set(-0.12 * sitRem, 0, 0.62 * sitRem);
    return;
  }

  if (pose === 'car_close_door') {
    // Standing beside car, pushing door shut gently then returning arms to natural standing rest
    const pushArc = Math.sin(t * Math.PI);
    const swayFade = 1 - ease;
    rig.bodyPivot.position.set(0, -0.04 * pushArc, 0);
    rig.bodyPivot.rotation.set(0, -0.22 * pushArc, -0.08 * pushArc);
    rig.headPivot.rotation.set(0, 0.12 * swayFade, 0);
    rig.legL.position.z = -0.12;
    rig.legR.position.z = 0.12;
    rig.legL.rotation.set(0, 0, -0.12 * pushArc);
    rig.legR.rotation.set(0, 0, 0.14 * pushArc);
    rig.armL.rotation.set(0.08 * swayFade, 0, 0.28 * pushArc);
    rig.armR.rotation.set(-0.14 * pushArc, 0, 1.05 * pushArc);
    return;
  }

  // 'moto_dismount': shift weight to left planted boot, swing right leg over rear saddle, stand upright
  const legArc = Math.sin(t * Math.PI);
  const sitRem = 1 - ease;
  rig.bodyPivot.position.set(0, seatHeightOffsetM - 0.04 * legArc, 0);
  rig.bodyPivot.rotation.set(-0.12 * legArc, 0.24 * legArc, -0.22 * sitRem);
  rig.headPivot.rotation.set(0, 0.16 * sitRem, 0);
  rig.legL.position.z = -0.22 + 0.1 * ease;
  rig.legR.position.z = 0.22 - 0.1 * ease;
  rig.legL.rotation.set(-0.24 * sitRem, 0, 0.28 * sitRem);
  rig.legR.rotation.set(0.28 * sitRem + legArc * 0.98, 0, 0.56 * sitRem);
  rig.kneeL.rotation.set(0, 0, -0.25 * sitRem);
  rig.kneeR.rotation.set(0, 0, -0.45 * sitRem);
  rig.armL.rotation.set(0.12 * sitRem, 0, 1.08 * sitRem);
  rig.armR.rotation.set(-0.12 * sitRem, 0, 1.08 * sitRem);
}

/**
 * Animates both the arresting police officer and the detained player during
 * either `foot_subdue` (physical restraint + kneel) or `vehicle_pullout` (door yank + extract + subdue).
 */
export function applyCharacterPoliceArrestPose(
  rig: CharacterRig,
  role: 'player' | 'officer',
  mode: PoliceArrestMode,
  phase: PoliceArrestPhase,
  phase01: number
): void {
  const t = Math.max(0, Math.min(1, phase01));
  const ease = t * t * (3 - 2 * t);
  if (rig.pistolGroup) rig.pistolGroup.visible = false;
  if (rig.muzzleFlashMesh) rig.muzzleFlashMesh.visible = false;

  if (role === 'officer') {
    if (phase === 'open_door') {
      rig.bodyPivot.position.set(0, -0.04 * ease, 0);
      rig.bodyPivot.rotation.set(0, -0.24 * ease, 0.14 * ease);
      rig.headPivot.rotation.set(0, 0.08, -0.06);
      rig.legL.rotation.set(0, 0, -0.14);
      rig.legR.rotation.set(0, 0, 0.18);
      rig.armL.rotation.set(0.12, 0, 0.45);
      rig.armR.rotation.set(-0.14, 0, 1.32 - ease * 0.55);
      return;
    }
    if (phase === 'pull_out') {
      const pull = Math.sin(t * Math.PI);
      rig.bodyPivot.position.set(0, -0.06 * pull, 0);
      rig.bodyPivot.rotation.set(0, -0.28 * ease, -0.16 + pull * 0.38);
      rig.headPivot.rotation.set(0, 0.1, 0);
      rig.legL.rotation.set(0, 0, -0.32 * pull);
      rig.legR.rotation.set(0, 0, 0.34 * pull);
      rig.armL.rotation.set(0.16, 0, 1.38 - ease * 0.68);
      rig.armR.rotation.set(-0.16, 0, 1.35 - ease * 0.65);
      return;
    }
    if (phase === 'approach_grab') {
      rig.bodyPivot.position.set(0, -0.03 * ease, 0);
      rig.bodyPivot.rotation.set(0, 0, 0.14 * ease);
      rig.legL.rotation.set(0, 0, 0.22 * ease);
      rig.legR.rotation.set(0, 0, -0.18 * ease);
      rig.armL.rotation.set(0.18 * ease, 0, 1.25 * ease);
      rig.armR.rotation.set(-0.18 * ease, 0, 1.25 * ease);
      return;
    }
    // Officer holding detained suspect down / securing cuffs
    const brace = 0.72 + 0.28 * ease;
    rig.bodyPivot.position.set(0, -0.18 * brace, 0);
    rig.bodyPivot.rotation.set(0.04, 0.08 * Math.sin(t * Math.PI), 0.28 * brace);
    rig.headPivot.rotation.set(0, 0, -0.18 * brace);
    rig.legL.rotation.set(0, 0, 0.38 * brace);
    rig.legR.rotation.set(0, 0, -0.34 * brace);
    rig.kneeL.rotation.set(0, 0, -0.42 * brace);
    rig.kneeR.rotation.set(0, 0, -0.32 * brace);
    rig.armL.rotation.set(0.24, 0, 1.08 * brace);
    rig.armR.rotation.set(-0.24, 0, 1.08 * brace);
    return;
  }

  // Player poses during arrest
  if (mode === 'vehicle_pullout' && phase === 'open_door') {
    // Sitting surprised inside driverSeatAnchor as officer opens door
    rig.shadowMesh.visible = false;
    rig.root.position.set(0, 0, 0);
    rig.root.rotation.set(0, 0, 0);
    rig.bodyPivot.position.set(0, -0.62, 0);
    rig.bodyPivot.rotation.set(-0.06 * ease, 0.34 * ease, -0.08 * ease);
    rig.headPivot.rotation.set(0, 0.45 * ease, 0);
    rig.legL.rotation.set(0, 0, 1.25);
    rig.legR.rotation.set(0, 0, 1.25);
    rig.armL.rotation.set(0.25 * ease, 0, 1.05 - 0.35 * ease);
    rig.armR.rotation.set(-0.25 * ease, 0, 1.05 - 0.35 * ease);
    return;
  }

  if (mode === 'vehicle_pullout' && phase === 'pull_out') {
    // Pulled out of cabin sideways onto pavement
    const flail = Math.sin(t * Math.PI);
    rig.bodyPivot.position.set(0, -0.28 * (1 - ease) - 0.08 * flail, 0);
    rig.bodyPivot.rotation.set(0.18 * flail, 0.22 * (1 - ease), -0.24 * flail);
    rig.headPivot.rotation.set(0, 0.2 * flail, 0.16 * flail);
    rig.legL.rotation.set(-0.12 * (1 - ease), 0, 0.68 * (1 - ease) + 0.32 * flail);
    rig.legR.rotation.set(0.12 * (1 - ease), 0, 0.85 * (1 - ease) - 0.22 * flail);
    rig.armL.rotation.set(0.32 * flail, 0, 0.88 * flail);
    rig.armR.rotation.set(-0.32 * flail, 0, 0.92 * flail);
    return;
  }

  if (phase === 'approach_grab') {
    // Startled hands raise slightly as officer grabs shoulders
    rig.bodyPivot.position.set(0, -0.04 * ease, 0);
    rig.bodyPivot.rotation.set(0, 0, -0.1 * ease);
    rig.legL.rotation.set(0, 0, -0.12 * ease);
    rig.legR.rotation.set(0, 0, 0.14 * ease);
    rig.armL.rotation.set(0.22 * ease, 0, 0.65 * ease);
    rig.armR.rotation.set(-0.22 * ease, 0, 0.65 * ease);
    return;
  }

  // 'subdue': player drops to kneeling surrender with wrists restrained behind back
  const kneel = ease;
  rig.bodyPivot.position.set(0, -0.38 * kneel, 0);
  rig.bodyPivot.rotation.set(0, 0, 0.26 * kneel);
  rig.headPivot.rotation.set(0, 0, 0.22 * kneel);
  rig.legL.rotation.set(0, 0, 0.62 * kneel);
  rig.legR.rotation.set(0, 0, 0.56 * kneel);
  rig.kneeL.rotation.set(0, 0, -1.48 * kneel);
  rig.kneeR.rotation.set(0, 0, -1.44 * kneel);
  rig.armL.rotation.set(-0.26 * kneel, 0, -0.68 * kneel);
  rig.armR.rotation.set(0.26 * kneel, 0, -0.68 * kneel);
  rig.elbowL.rotation.set(0, 0, 0.55 * kneel);
  rig.elbowR.rotation.set(0, 0, 0.55 * kneel);
}

export function applyEjectedDriverPose(
  rig: CharacterRig,
  pitchRad: number,
  flailPhase: number
): void {
  rig.shadowMesh.visible = true;
  rig.bodyPivot.position.set(0, 0, 0);
  rig.bodyPivot.rotation.set(0, 0, -pitchRad);
  const f = Math.sin(flailPhase);
  rig.legL.rotation.set(0, 0, f * 0.65);
  rig.legR.rotation.set(0, 0, -f * 0.65);
  rig.armL.rotation.set(0.2, 0, 0.9 + f * 0.6);
  rig.armR.rotation.set(-0.2, 0, 0.9 - f * 0.6);
}

/**
 * Applies ballistic airborne tumble or ground-slide knockdown pose for ejected motorcycle riders.
 */
export function applyCharacterKnockdownPose(
  rig: CharacterRig,
  pitchRad: number,
  rollRad: number,
  flailPhase: number,
  airborne: boolean,
  verticalY: number
): void {
  rig.shadowMesh.visible = true;
  rig.shadowMesh.position.y = Math.max(-verticalY + 0.02, -4.0);
  const sScale = Math.max(0.55, 1 - verticalY * 0.16);
  rig.shadowMesh.scale.set(0.95 * sScale, 1, 0.95 * sScale);

  if (airborne) {
    rig.bodyPivot.position.set(0, 0.22, 0);
    rig.bodyPivot.rotation.set(rollRad * 0.45, 0, -Math.min(Math.PI * 0.65, pitchRad + 0.35));
    const f = Math.sin(flailPhase);
    rig.legL.rotation.set(0.18 * f, 0, 0.5 + f * 0.65);
    rig.legR.rotation.set(-0.18 * f, 0, -0.35 - f * 0.65);
    rig.armL.rotation.set(0.28, 0, 1.35 + f * 0.7);
    rig.armR.rotation.set(-0.28, 0, 1.35 - f * 0.7);
  } else {
    rig.bodyPivot.position.set(0, 0.2, 0);
    rig.bodyPivot.rotation.set(0.15 * Math.sin(rollRad), 0, -Math.PI * 0.48);
    rig.legL.rotation.set(0.12, 0, 0.18);
    rig.legR.rotation.set(-0.12, 0, -0.14);
    rig.armL.rotation.set(0.35, 0, 0.85);
    rig.armR.rotation.set(-0.35, 0, 0.55);
  }
}

/**
 * Animates treading water (upright sculling) blending smoothly into prone freestyle crawl
 * with alternating overhead arm strokes, elbow bend, body roll, and flutter kicks.
 */
export function applyCharacterSwimPose(
  rig: CharacterRig,
  swimPhase: number,
  movingRatio: number,
  timeSec: number
): void {
  if (rig.pistolGroup) rig.pistolGroup.visible = false;
  if (rig.muzzleFlashMesh) rig.muzzleFlashMesh.visible = false;

  const moveBlend = Math.max(0, Math.min(1, movingRatio));
  const bob = Math.sin(timeSec * 3.1) * 0.045 * (1 - 0.5 * moveBlend);
  const bodyRoll = Math.sin(swimPhase) * 0.16 * moveBlend;

  rig.bodyPivot.position.set(0, 0.92 * moveBlend + bob, 0);
  rig.bodyPivot.rotation.set(bodyRoll, 0, -0.10 - 1.15 * moveBlend);
  rig.headPivot.rotation.set(-bodyRoll * 0.55, 0, 0.06 + 0.56 * moveBlend);

  const treadL = Math.sin(swimPhase);
  const treadR = Math.sin(swimPhase + Math.PI);
  const treadArmOut = 0.46;
  const crawlArmSweepL = swimPhase;
  const crawlArmSweepR = swimPhase + Math.PI;

  const strokeL =
    (0.45 + treadL * 0.35) * (1 - moveBlend) +
    (Math.PI * 0.5 + Math.cos(crawlArmSweepL) * 1.18) * moveBlend;
  const strokeR =
    (0.45 + treadR * 0.35) * (1 - moveBlend) +
    (Math.PI * 0.5 + Math.cos(crawlArmSweepR) * 1.18) * moveBlend;

  const flareL =
    treadArmOut * (1 - moveBlend) + (0.26 + Math.max(0, Math.sin(crawlArmSweepL)) * 0.38) * moveBlend;
  const flareR =
    -treadArmOut * (1 - moveBlend) - (0.26 + Math.max(0, Math.sin(crawlArmSweepR)) * 0.38) * moveBlend;

  rig.armL.rotation.set(flareL, 0, strokeL);
  rig.armR.rotation.set(flareR, 0, strokeR);
  rig.elbowL.rotation.set(0, 0, 0.35 + Math.max(0, Math.sin(crawlArmSweepL)) * 0.65 * moveBlend);
  rig.elbowR.rotation.set(0, 0, 0.35 + Math.max(0, Math.sin(crawlArmSweepR)) * 0.65 * moveBlend);

  const kickAmp = 0.28 + 0.38 * moveBlend;
  const kickWave = Math.sin(swimPhase * 1.8);
  rig.legL.rotation.set(0, 0, -0.08 + kickWave * kickAmp);
  rig.legR.rotation.set(0, 0, -0.08 - kickWave * kickAmp);
  rig.kneeL.rotation.set(0, 0, -0.22 - Math.max(0, -kickWave) * 0.28);
  rig.kneeR.rotation.set(0, 0, -0.22 - Math.max(0, kickWave) * 0.28);
}

/**
 * Renders full Euphoria-style articulated active-balance stumble, airborne reflexive bracing,
 * spring-damper limb tumble/splay, independent neck/head whiplash, and smooth crouch get-up.
 */
export function applyCharacterEuphoriaPose(
  rig: CharacterRig,
  e: EuphoriaBodyState
): void {
  const verticalY = e.vertY;
  rig.shadowMesh.visible = true;
  rig.shadowMesh.position.y = Math.max(-verticalY + 0.02, -4.0);
  const sScale = Math.max(0.55, 1 - verticalY * 0.15);
  rig.shadowMesh.scale.set(0.95 * sScale, 1, 0.95 * sScale);
  if (rig.pistolGroup) rig.pistolGroup.visible = false;
  if (rig.muzzleFlashMesh) rig.muzzleFlashMesh.visible = false;

  if (e.phase === 'stumble') {
    const dip = Math.abs(Math.sin(e.stumblePhase)) * 0.08 * e.stumbleInstability;
    rig.bodyPivot.position.set(0, -dip, 0);
  } else if (e.phase === 'getup') {
    const t = e.getupProgress;
    const smooth = t * t * (3 - 2 * t);
    const crouchDip = Math.sin(smooth * Math.PI) * 0.18;
    rig.bodyPivot.position.set(0, 0.22 * (1 - smooth) - crouchDip, 0);
  } else {
    // Lying/airborne torso height lifts cleanly above asphalt so head/shoulders never clip underground
    const flatBlend = Math.min(1, Math.abs(Math.sin(e.torsoPitch)));
    rig.bodyPivot.position.set(0, 0.22 * flatBlend, 0);
  }

  rig.bodyPivot.rotation.set(e.torsoRoll, e.torsoTwist, e.torsoPitch);
  rig.headPivot.rotation.set(e.headRoll, e.headYaw, e.headPitch);

  rig.armL.rotation.set(e.armLRoll, 0, e.armLPitch);
  rig.armR.rotation.set(e.armRRoll, 0, e.armRPitch);
  rig.legL.rotation.set(e.legLRoll, 0, e.legLPitch);
  rig.legR.rotation.set(e.legRRoll, 0, e.legRPitch);
  rig.elbowL.rotation.set(0, 0, 0);
  rig.elbowR.rotation.set(0, 0, 0);
  rig.kneeL.rotation.set(0, 0, 0);
  rig.kneeR.rotation.set(0, 0, 0);
}

// Pre-allocated zero-GC scratch math for 12-node 3D ragdoll skeletal skinning
const _rgFrame = {
  chestX: 0,
  chestY: 0,
  chestZ: 0,
  upX: 0,
  upY: 1,
  upZ: 0,
  rightX: 0,
  rightY: 0,
  rightZ: 1,
  fwdX: 1,
  fwdY: 0,
  fwdZ: 0,
};
const _rgMat4 = new THREE.Matrix4();
const _rgVecFwd = new THREE.Vector3();
const _rgVecUp = new THREE.Vector3();
const _rgVecRight = new THREE.Vector3();
const _rgQuatTorso = new THREE.Quaternion();
const _rgQuatTorsoInv = new THREE.Quaternion();
const _rgQuatParentWorld = new THREE.Quaternion();
const _rgQuatParentWorldInv = new THREE.Quaternion();
const _rgDir = new THREE.Vector3();
const _rgUnitUp = new THREE.Vector3(0, 1, 0);
const _rgUnitDown = new THREE.Vector3(0, -1, 0);

function orientBoneFromWorldVec(
  bone: THREE.Object3D,
  parentWorldInv: THREE.Quaternion,
  restAxis: THREE.Vector3,
  dx: number,
  dy: number,
  dz: number
): void {
  const len = Math.hypot(dx, dy, dz);
  if (!Number.isFinite(len) || len < 1e-5) {
    bone.quaternion.identity();
    return;
  }
  _rgDir.set(dx / len, dy / len, dz / len).applyQuaternion(parentWorldInv).normalize();
  // Guard exact 180-degree opposite vector so setFromUnitVectors stays smooth & NaN-free
  if (_rgDir.dot(restAxis) < -0.9995) {
    bone.quaternion.setFromAxisAngle(_rgVecRight.set(0, 0, 1), Math.PI);
  } else {
    bone.quaternion.setFromUnitVectors(restAxis, _rgDir);
  }
}

/**
 * Drives EVERY bone of `CharacterRig` (pelvis/torso, neck/head, upperArms, forearms/elbows,
 * thighs, shins/knees) directly from the live 12-node 3D Verlet ragdoll world coordinates.
 * Zero GC allocations per frame; handles both full ragdoll physics and smooth zero-snap get-up.
 */
export function applyCharacterRagdollPose(rig: CharacterRig, r: RagdollState): void {
  const pos = r.pos;
  const pelX = pos[RN_PELVIS * 3];
  const pelY = pos[RN_PELVIS * 3 + 1];
  const pelZ = pos[RN_PELVIS * 3 + 2];
  if (!Number.isFinite(pelX) || !Number.isFinite(pelY) || !Number.isFinite(pelZ)) {
    return;
  }

  // Root sits directly at world PELVIS with identity rotation so all 3D bone vectors map 1:1
  rig.root.position.set(pelX, pelY, pelZ);
  rig.root.rotation.set(0, 0, 0);
  if (rig.pistolGroup) rig.pistolGroup.visible = false;
  if (rig.muzzleFlashMesh) rig.muzzleFlashMesh.visible = false;
  if (rig.molotovGroup) rig.molotovGroup.visible = false;
  if (rig.grenadeGroup) rig.grenadeGroup.visible = false;

  const f = computeRagdollTorsoFrameInPlace(pos, _rgFrame);

  // Ground contact shadow projected cleanly onto exact terrain beneath torso center
  rig.shadowMesh.visible = true;
  rig.shadowMesh.position.set(
    (f.chestX - pelX) * 0.5,
    Math.max(-4.5, r.pelvisGroundY - pelY + 0.025),
    (f.chestZ - pelZ) * 0.5
  );
  const sScale = Math.max(0.55, 1.05 - r.pelvisHeightAboveGround * 0.14);
  rig.shadowMesh.scale.set(1.15 * sScale, 1, 1.15 * sScale);

  // Build exact 3D torso orientation quaternion from orthonormal basis [fwd (+X), up (+Y), right (+Z)]
  _rgVecFwd.set(f.fwdX, f.fwdY, f.fwdZ);
  _rgVecUp.set(f.upX, f.upY, f.upZ);
  _rgVecRight.set(f.rightX, f.rightY, f.rightZ);
  _rgMat4.makeBasis(_rgVecFwd, _rgVecUp, _rgVecRight);
  _rgQuatTorso.setFromRotationMatrix(_rgMat4);
  _rgQuatTorsoInv.copy(_rgQuatTorso).invert();

  // Align bodyPivot so its local pelvis point (0, 0.66, 0) coincides with world PELVIS (0, 0, 0 in root)
  rig.bodyPivot.quaternion.copy(_rgQuatTorso);
  rig.bodyPivot.position.set(0, -0.66, 0).applyQuaternion(_rgQuatTorso);

  // Ensure standard limb socket positions on torso
  rig.armL.position.set(0, 1.18, -0.29);
  rig.armR.position.set(0, 1.18, 0.29);
  rig.legL.position.set(0, 0.62, -0.12);
  rig.legR.position.set(0, 0.62, 0.12);

  // 1) Head / neck orientation toward simulated HEAD particle
  const neckBaseX = f.chestX + f.upX * 0.06;
  const neckBaseY = f.chestY + f.upY * 0.06;
  const neckBaseZ = f.chestZ + f.upZ * 0.06;
  orientBoneFromWorldVec(
    rig.headPivot,
    _rgQuatTorsoInv,
    _rgUnitUp,
    pos[RN_HEAD * 3] - neckBaseX,
    pos[RN_HEAD * 3 + 1] - neckBaseY,
    pos[RN_HEAD * 3 + 2] - neckBaseZ
  );

  // 2) Left arm (upper arm -> elbow -> hand)
  orientBoneFromWorldVec(
    rig.armL,
    _rgQuatTorsoInv,
    _rgUnitDown,
    pos[RN_ELBOW_L * 3] - pos[RN_SHOULDER_L * 3],
    pos[RN_ELBOW_L * 3 + 1] - pos[RN_SHOULDER_L * 3 + 1],
    pos[RN_ELBOW_L * 3 + 2] - pos[RN_SHOULDER_L * 3 + 2]
  );
  _rgQuatParentWorld.multiplyQuaternions(_rgQuatTorso, rig.armL.quaternion);
  _rgQuatParentWorldInv.copy(_rgQuatParentWorld).invert();
  orientBoneFromWorldVec(
    rig.elbowL,
    _rgQuatParentWorldInv,
    _rgUnitDown,
    pos[RN_HAND_L * 3] - pos[RN_ELBOW_L * 3],
    pos[RN_HAND_L * 3 + 1] - pos[RN_ELBOW_L * 3 + 1],
    pos[RN_HAND_L * 3 + 2] - pos[RN_ELBOW_L * 3 + 2]
  );

  // 3) Right arm (upper arm -> elbow -> hand)
  orientBoneFromWorldVec(
    rig.armR,
    _rgQuatTorsoInv,
    _rgUnitDown,
    pos[RN_ELBOW_R * 3] - pos[RN_SHOULDER_R * 3],
    pos[RN_ELBOW_R * 3 + 1] - pos[RN_SHOULDER_R * 3 + 1],
    pos[RN_ELBOW_R * 3 + 2] - pos[RN_SHOULDER_R * 3 + 2]
  );
  _rgQuatParentWorld.multiplyQuaternions(_rgQuatTorso, rig.armR.quaternion);
  _rgQuatParentWorldInv.copy(_rgQuatParentWorld).invert();
  orientBoneFromWorldVec(
    rig.elbowR,
    _rgQuatParentWorldInv,
    _rgUnitDown,
    pos[RN_HAND_R * 3] - pos[RN_ELBOW_R * 3],
    pos[RN_HAND_R * 3 + 1] - pos[RN_ELBOW_R * 3 + 1],
    pos[RN_HAND_R * 3 + 2] - pos[RN_ELBOW_R * 3 + 2]
  );

  // 4) Left leg (hip -> knee -> foot)
  const hipLX = pelX - f.upX * 0.04 - f.rightX * 0.12;
  const hipLY = pelY - f.upY * 0.04 - f.rightY * 0.12;
  const hipLZ = pelZ - f.upZ * 0.04 - f.rightZ * 0.12;
  orientBoneFromWorldVec(
    rig.legL,
    _rgQuatTorsoInv,
    _rgUnitDown,
    pos[RN_KNEE_L * 3] - hipLX,
    pos[RN_KNEE_L * 3 + 1] - hipLY,
    pos[RN_KNEE_L * 3 + 2] - hipLZ
  );
  _rgQuatParentWorld.multiplyQuaternions(_rgQuatTorso, rig.legL.quaternion);
  _rgQuatParentWorldInv.copy(_rgQuatParentWorld).invert();
  orientBoneFromWorldVec(
    rig.kneeL,
    _rgQuatParentWorldInv,
    _rgUnitDown,
    pos[RN_FOOT_L * 3] - pos[RN_KNEE_L * 3],
    pos[RN_FOOT_L * 3 + 1] - pos[RN_KNEE_L * 3 + 1],
    pos[RN_FOOT_L * 3 + 2] - pos[RN_KNEE_L * 3 + 2]
  );

  // 5) Right leg (hip -> knee -> foot)
  const hipRX = pelX - f.upX * 0.04 + f.rightX * 0.12;
  const hipRY = pelY - f.upY * 0.04 + f.rightY * 0.12;
  const hipRZ = pelZ - f.upZ * 0.04 + f.rightZ * 0.12;
  orientBoneFromWorldVec(
    rig.legR,
    _rgQuatTorsoInv,
    _rgUnitDown,
    pos[RN_KNEE_R * 3] - hipRX,
    pos[RN_KNEE_R * 3 + 1] - hipRY,
    pos[RN_KNEE_R * 3 + 2] - hipRZ
  );
  _rgQuatParentWorld.multiplyQuaternions(_rgQuatTorso, rig.legR.quaternion);
  _rgQuatParentWorldInv.copy(_rgQuatParentWorld).invert();
  orientBoneFromWorldVec(
    rig.kneeR,
    _rgQuatParentWorldInv,
    _rgUnitDown,
    pos[RN_FOOT_R * 3] - pos[RN_KNEE_R * 3],
    pos[RN_FOOT_R * 3 + 1] - pos[RN_KNEE_R * 3 + 1],
    pos[RN_FOOT_R * 3 + 2] - pos[RN_KNEE_R * 3 + 2]
  );
}
