import * as THREE from 'three';
import { groundHeightAtXZ } from '../game/geo';
import type { BuildingFootprint } from '../game/types';
import type { TextureCompressionCaps } from './textureCompression';

export interface SkylineBuildingSlice {
  offsetM: number; // local horizontal offset along tile width [-tileSize/2 .. tileSize/2]
  widthM: number;
  baseOffsetY: number;
  heightM: number;
  wallColor: string;
  roofColor: string;
  isPitched: boolean;
}

export interface SkylineSectorDescriptor {
  key: string;
  cx: number;
  cz: number;
  centerX: number;
  centerZ: number;
  baseY: number;
  tileWidthM: number;
  maxHeightM: number;
  nsSlices: SkylineBuildingSlice[]; // Cross-plane along X (facing +/- Z)
  ewSlices: SkylineBuildingSlice[]; // Cross-plane along Z (facing +/- X)
}

/**
 * Groups real building footprints into coarse urban tiles and computes orthographic
 * facade silhouette slices along N-S and E-W axes for ultra-lightweight distant horizon rendering.
 */
export function buildSkylineSectorDescriptors(
  buildings: ReadonlyArray<BuildingFootprint>,
  tileSizeM = 140
): SkylineSectorDescriptor[] {
  const buckets = new Map<string, { cx: number; cz: number; list: BuildingFootprint[] }>();
  for (let i = 0; i < buildings.length; i++) {
    const b = buildings[i];
    const cx = Math.floor(b.x / tileSizeM);
    const cz = Math.floor(b.z / tileSizeM);
    const key = `${cx},${cz}`;
    let entry = buckets.get(key);
    if (!entry) {
      entry = { cx, cz, list: [] };
      buckets.set(key, entry);
    }
    entry.list.push(b);
  }

  const descriptors: SkylineSectorDescriptor[] = [];
  for (const entry of buckets.values()) {
    const centerX = (entry.cx + 0.5) * tileSizeM;
    const centerZ = (entry.cz + 0.5) * tileSizeM;
    let minBaseY = Infinity;
    let maxTopY = -Infinity;

    for (let i = 0; i < entry.list.length; i++) {
      const b = entry.list[i];
      const gy = groundHeightAtXZ(b.x, b.z);
      if (gy < minBaseY) minBaseY = gy;
      const top = gy + b.height + 2.8;
      if (top > maxTopY) maxTopY = top;
    }
    if (!Number.isFinite(minBaseY)) minBaseY = 0;
    const baseY = minBaseY - 1.0;
    const maxHeightM = Math.max(18, Math.ceil(maxTopY - baseY + 2));

    // Depth-sort N-S slices back-to-front by Z, E-W slices by X so taller front silhouettes stack cleanly
    const byZ = [...entry.list].sort((a, b) => a.z - b.z);
    const byX = [...entry.list].sort((a, b) => a.x - b.x);

    const nsSlices: SkylineBuildingSlice[] = byZ.map((b) => {
      const gy = groundHeightAtXZ(b.x, b.z);
      return {
        offsetM: b.x - centerX,
        widthM: Math.max(4, b.width),
        baseOffsetY: Math.max(0, gy - baseY),
        heightM: b.height,
        wallColor: b.wallColor,
        roofColor: b.roofColor,
        isPitched: b.style === 'brick' || b.style === 'colonial' || b.style === 'church',
      };
    });

    const ewSlices: SkylineBuildingSlice[] = byX.map((b) => {
      const gy = groundHeightAtXZ(b.x, b.z);
      return {
        offsetM: b.z - centerZ,
        widthM: Math.max(4, b.depth),
        baseOffsetY: Math.max(0, gy - baseY),
        heightM: b.height,
        wallColor: b.wallColor,
        roofColor: b.roofColor,
        isPitched: b.style === 'brick' || b.style === 'colonial' || b.style === 'church',
      };
    });

    descriptors.push({
      key: `${entry.cx},${entry.cz}`,
      cx: entry.cx,
      cz: entry.cz,
      centerX,
      centerZ,
      baseY,
      tileWidthM: tileSizeM,
      maxHeightM,
      nsSlices,
      ewSlices,
    });
  }

  return descriptors;
}

export interface DistantSkylineLayer {
  mesh: THREE.Mesh;
  updateSectorVisibility: (
    camX: number,
    camZ: number,
    active3dChunkKeys: ReadonlySet<string>,
    minDistM: number,
    maxDistM: number
  ) => number;
  setAnisotropy: (anisotropy: number) => void;
  setTintColor: (r: number, g: number, b: number) => void;
  dispose: () => void;
}

function paintSlicesToCell(
  ctx: CanvasRenderingContext2D,
  cellX: number,
  cellY: number,
  cellW: number,
  cellH: number,
  tileWidthM: number,
  maxHeightM: number,
  slices: ReadonlyArray<SkylineBuildingSlice>
): void {
  const pxPerM_X = cellW / tileWidthM;
  const pxPerM_Y = (cellH - 4) / maxHeightM;

  ctx.save();
  ctx.beginPath();
  ctx.rect(cellX, cellY, cellW, cellH);
  ctx.clip();

  for (let i = 0; i < slices.length; i++) {
    const s = slices[i];
    const wPx = Math.max(2, s.widthM * pxPerM_X);
    const hPx = Math.max(3, s.heightM * pxPerM_Y);
    const xPx = cellX + cellW * 0.5 + s.offsetM * pxPerM_X - wPx * 0.5;
    const basePx = cellY + cellH - s.baseOffsetY * pxPerM_Y;
    const topPx = basePx - hPx;

    // Slight aerial haze tint so distant facade tiles blend organically with mountain valley mist
    ctx.fillStyle = s.wallColor;
    ctx.fillRect(xPx, topPx, wPx, hPx + 2);

    // Sunlit left facade edge & stronger shadowed right side for crisp pseudo-3D contrast
    if (wPx >= 4) {
      ctx.fillStyle = 'rgba(255, 248, 232, 0.12)';
      ctx.fillRect(xPx, topPx, Math.max(1, wPx * 0.22), hPx + 2);
    }
    ctx.fillStyle = 'rgba(15, 23, 42, 0.26)';
    ctx.fillRect(xPx + wPx * 0.68, topPx, wPx * 0.32, hPx + 2);

    // Ground-contact AO darkening at base of distant skyline blocks
    const baseAoH = Math.max(2, hPx * 0.22);
    ctx.fillStyle = 'rgba(12, 18, 28, 0.26)';
    ctx.fillRect(xPx, basePx - baseAoH, wPx, baseAoH + 2);

    // Roof silhouette cap
    const roofH = s.isPitched ? Math.max(2.5, Math.min(5, wPx * 0.25)) : 2;
    ctx.fillStyle = s.roofColor;
    if (s.isPitched) {
      ctx.beginPath();
      ctx.moveTo(xPx - 0.5, topPx);
      ctx.lineTo(xPx + wPx * 0.5, topPx - roofH);
      ctx.lineTo(xPx + wPx + 0.5, topPx);
      ctx.closePath();
      ctx.fill();
    } else {
      ctx.fillRect(xPx, topPx - 1.5, wPx, roofH);
    }

    // Distant facade window bands
    if (hPx >= 7 && wPx >= 4) {
      ctx.fillStyle = 'rgba(30, 41, 59, 0.34)';
      const stepY = Math.max(3, Math.floor(hPx / 4));
      for (let wy = topPx + 2; wy < basePx - 2; wy += stepY) {
        ctx.fillRect(xPx + 1, wy, Math.max(1, wPx - 2), 1.2);
      }
    }
  }

  ctx.restore();
}

/**
 * Renders far-away urban blocks as a single batched alpha-tested billboard-cross mesh
 * backed by a single compressed texture atlas generated from real CALDAS_BUILDINGS footprints.
 */
export function createDistantSkylineLayer(
  parent: THREE.Object3D,
  buildings: ReadonlyArray<BuildingFootprint>,
  maxAnisotropy: number,
  caps: TextureCompressionCaps
): DistantSkylineLayer {
  const TILE_SIZE = 140;
  const descriptors = buildSkylineSectorDescriptors(buildings, TILE_SIZE);

  // Two orthographic cards per sector (NS + EW); pack cleanly into 2048x1024 (16 x 16 cells of 128x64)
  const COLS = 16;
  const ROWS = 16;
  const MAX_CARDS = COLS * ROWS; // 256 cards (up to 128 urban sectors)
  const CELL_W = 128;
  const CELL_H = 64;
  const ATLAS_W = COLS * CELL_W; // 2048
  const ATLAS_H = ROWS * CELL_H; // 1024

  const canvas = document.createElement('canvas');
  canvas.width = ATLAS_W;
  canvas.height = ATLAS_H;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, ATLAS_W, ATLAS_H);

  const activeSectors = descriptors.slice(0, Math.floor(MAX_CARDS / 2));
  const cardCount = activeSectors.length * 2;
  const positions = new Float32Array(cardCount * 4 * 3);
  const restingPositions = new Float32Array(cardCount * 4 * 3);
  const uvs = new Float32Array(cardCount * 4 * 2);
  const indices = new Uint16Array(cardCount * 6);

  const sectorMeta: Array<{
    key: string;
    centerX: number;
    centerZ: number;
    vtxOffset: number;
    visible: boolean;
  }> = [];

  let cardIdx = 0;
  for (let sIdx = 0; sIdx < activeSectors.length; sIdx++) {
    const sec = activeSectors[sIdx];
    const startVtx = cardIdx * 4;
    const halfW = sec.tileWidthM * 0.48;
    const y0 = sec.baseY;
    const y1 = sec.baseY + sec.maxHeightM;

    const addCard = (
      xA: number,
      zA: number,
      xB: number,
      zB: number,
      slices: ReadonlyArray<SkylineBuildingSlice>
    ) => {
      const col = cardIdx % COLS;
      const row = Math.floor(cardIdx / COLS);
      const px = col * CELL_W;
      const py = row * CELL_H;

      paintSlicesToCell(ctx, px, py, CELL_W, CELL_H, sec.tileWidthM, sec.maxHeightM, slices);

      const u0 = (px + 1) / ATLAS_W;
      const u1 = (px + CELL_W - 1) / ATLAS_W;
      // FlipY = true means row 0 at top of canvas maps to V near 1.0
      const vTop = 1 - (py + 1) / ATLAS_H;
      const vBot = 1 - (py + CELL_H - 1) / ATLAS_H;

      const vBase = cardIdx * 4;
      const pOff = vBase * 3;
      const uvOff = vBase * 2;

      // 4 corners: bottom-left, bottom-right, top-right, top-left
      const coords = [
        xA, y0, zA,
        xB, y0, zB,
        xB, y1, zB,
        xA, y1, zA,
      ];
      for (let k = 0; k < 12; k++) {
        restingPositions[pOff + k] = coords[k];
        positions[pOff + k] = coords[k];
      }

      uvs[uvOff] = u0;
      uvs[uvOff + 1] = vBot;
      uvs[uvOff + 2] = u1;
      uvs[uvOff + 3] = vBot;
      uvs[uvOff + 4] = u1;
      uvs[uvOff + 5] = vTop;
      uvs[uvOff + 6] = u0;
      uvs[uvOff + 7] = vTop;

      const iOff = cardIdx * 6;
      indices[iOff] = vBase;
      indices[iOff + 1] = vBase + 1;
      indices[iOff + 2] = vBase + 2;
      indices[iOff + 3] = vBase;
      indices[iOff + 4] = vBase + 2;
      indices[iOff + 5] = vBase + 3;

      cardIdx++;
    };

    // Card 1: West->East span across centerZ (visible from N/S)
    addCard(sec.centerX - halfW, sec.centerZ, sec.centerX + halfW, sec.centerZ, sec.nsSlices);
    // Card 2: North->South span across centerX (visible from E/W)
    addCard(sec.centerX, sec.centerZ - halfW, sec.centerX, sec.centerZ + halfW, sec.ewSlices);

    sectorMeta.push({
      key: sec.key,
      centerX: sec.centerX,
      centerZ: sec.centerZ,
      vtxOffset: startVtx,
      visible: true,
    });
  }

  const atlasTex = new THREE.CanvasTexture(canvas);
  atlasTex.colorSpace = THREE.SRGBColorSpace;
  atlasTex.wrapS = THREE.ClampToEdgeWrapping;
  atlasTex.wrapT = THREE.ClampToEdgeWrapping;
  atlasTex.anisotropy = Math.min(4, maxAnisotropy);
  atlasTex.minFilter = THREE.LinearMipmapLinearFilter;
  atlasTex.magFilter = THREE.LinearFilter;
  atlasTex.generateMipmaps = true;
  atlasTex.needsUpdate = true;

  const geo = new THREE.BufferGeometry();
  const posAttr = new THREE.BufferAttribute(positions, 3);
  posAttr.setUsage(THREE.DynamicDrawUsage);
  geo.setAttribute('position', posAttr);
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(new THREE.BufferAttribute(indices, 1));
  geo.computeBoundingSphere();

  const mat = new THREE.MeshBasicMaterial({
    map: atlasTex,
    alphaTest: 0.42,
    transparent: false,
    side: THREE.DoubleSide,
    fog: true,
  });

  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false; // Single horizon batch covers whole perimeter
  mesh.matrixAutoUpdate = false;
  mesh.updateMatrix();
  parent.add(mesh);

  let lastCamX = Number.NaN;
  let lastCamZ = Number.NaN;
  let lastMinDistM = -1;
  let lastMaxDistM = -1;
  let lastShownCount = 0;
  let lastTintR = -1;
  let lastTintG = -1;
  let lastTintB = -1;
  const lastActiveKeys = new Set<string>();

  const updateSectorVisibility = (
    camX: number,
    camZ: number,
    active3dChunkKeys: ReadonlySet<string>,
    minDistM: number,
    maxDistM: number
  ): number => {
    const movedSq = (camX - lastCamX) * (camX - lastCamX) + (camZ - lastCamZ) * (camZ - lastCamZ);
    if (movedSq < 0.64 && minDistM === lastMinDistM && maxDistM === lastMaxDistM && active3dChunkKeys.size === lastActiveKeys.size) {
      let keysMatch = true;
      for (const k of active3dChunkKeys) {
        if (!lastActiveKeys.has(k)) {
          keysMatch = false;
          break;
        }
      }
      if (keysMatch) {
        return lastShownCount;
      }
    }

    lastCamX = camX;
    lastCamZ = camZ;
    lastMinDistM = minDistM;
    lastMaxDistM = maxDistM;
    lastActiveKeys.clear();
    for (const k of active3dChunkKeys) {
      lastActiveKeys.add(k);
    }

    const minDistSq = minDistM * minDistM;
    const maxDistSq = maxDistM * maxDistM;
    let dirty = false;
    let shownCount = 0;

    for (let i = 0; i < sectorMeta.length; i++) {
      const s = sectorMeta[i];
      const dx = s.centerX - camX;
      const dz = s.centerZ - camZ;
      const distSq = dx * dx + dz * dz;
      const wantVisible =
        distSq >= minDistSq && distSq <= maxDistSq && !active3dChunkKeys.has(s.key);

      if (wantVisible) shownCount++;
      if (wantVisible === s.visible) continue;

      s.visible = wantVisible;
      dirty = true;
      const fStart = s.vtxOffset * 3;
      const fEnd = fStart + 24; // 8 vertices * 3 floats (2 crossed quads per sector)
      if (wantVisible) {
        positions.set(restingPositions.subarray(fStart, fEnd), fStart);
      } else {
        positions.fill(0, fStart, fEnd);
      }
    }

    if (dirty) {
      posAttr.needsUpdate = true;
    }
    lastShownCount = shownCount;
    return shownCount;
  };

  const setAnisotropy = (anisotropy: number) => {
    atlasTex.anisotropy = Math.min(4, anisotropy);
    atlasTex.needsUpdate = true;
  };

  const setTintColor = (r: number, g: number, b: number) => {
    if (
      Math.abs(r - lastTintR) < 0.0005 &&
      Math.abs(g - lastTintG) < 0.0005 &&
      Math.abs(b - lastTintB) < 0.0005
    ) {
      return;
    }
    lastTintR = r;
    lastTintG = g;
    lastTintB = b;
    mat.color.setRGB(r, g, b, THREE.SRGBColorSpace);
  };

  const dispose = () => {
    parent.remove(mesh);
    geo.dispose();
    mat.dispose();
    atlasTex.dispose();
  };

  return {
    mesh,
    updateSectorVisibility,
    setAnisotropy,
    setTintColor,
    dispose,
  };
}
