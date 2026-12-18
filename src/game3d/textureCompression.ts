import * as THREE from 'three';

export interface TextureCompressionCaps {
  s3tc: boolean;
  s3tcSrgb: boolean;
}

export interface MipLevelData {
  data: Uint8Array;
  width: number;
  height: number;
}

export interface CompressTextureOptions {
  isColor: boolean;
  anisotropy: number;
  repeatX?: number;
  repeatY?: number;
  wrapS?: THREE.Wrapping;
  wrapT?: THREE.Wrapping;
  caps: TextureCompressionCaps;
  /** Keep linear bump/roughness channels in 2-byte RGFormat if S3TC is unavailable */
  isLinearGray?: boolean;
  /** Match CanvasTexture default flipY=true so upright UVs (windows, signs) are never inverted */
  flipY?: boolean;
}

export function detectTextureCompressionCaps(renderer?: THREE.WebGLRenderer | null): TextureCompressionCaps {
  if (!renderer) {
    return { s3tc: false, s3tcSrgb: false };
  }
  return {
    s3tc: renderer.extensions.has('WEBGL_compressed_texture_s3tc'),
    s3tcSrgb: renderer.extensions.has('WEBGL_compressed_texture_s3tc_srgb'),
  };
}

function rgb888ToRgb565(r: number, g: number, b: number): number {
  return ((r & 0xf8) << 8) | ((g & 0xfc) << 3) | (b >> 3);
}

function rgb565ToRgb888(c: number): [number, number, number] {
  const r5 = (c >> 11) & 0x1f;
  const g6 = (c >> 5) & 0x3f;
  const b5 = c & 0x1f;
  return [
    (r5 << 3) | (r5 >> 2),
    (g6 << 2) | (g6 >> 4),
    (b5 << 3) | (b5 >> 2),
  ];
}

/**
 * Encodes a single mip level of RGBA8 pixels into opaque BC1/DXT1 (64 bits per 4x4 block = 8:1 compression).
 * Uses bounding-box endpoint quantization with subtle inset and fast squared-error LUT matching.
 */
export function encodeDxt1Level(
  rgba: Uint8Array | Uint8ClampedArray,
  width: number,
  height: number
): Uint8Array {
  const blocksX = Math.max(1, Math.ceil(width / 4));
  const blocksY = Math.max(1, Math.ceil(height / 4));
  const out = new Uint8Array(blocksX * blocksY * 8);

  const blockR = new Uint8Array(16);
  const blockG = new Uint8Array(16);
  const blockB = new Uint8Array(16);
  const palR = new Int32Array(4);
  const palG = new Int32Array(4);
  const palB = new Int32Array(4);

  let outOffset = 0;

  for (let by = 0; by < blocksY; by++) {
    const py0 = by * 4;
    for (let bx = 0; bx < blocksX; bx++) {
      const px0 = bx * 4;
      let minR = 255;
      let minG = 255;
      let minB = 255;
      let maxR = 0;
      let maxG = 0;
      let maxB = 0;
      let minLum = 0x7fffffff;
      let maxLum = -1;
      let minLumIdx = 0;
      let maxLumIdx = 0;

      for (let ly = 0; ly < 4; ly++) {
        const sy = Math.min(height - 1, py0 + ly);
        const rowBase = sy * width;
        for (let lx = 0; lx < 4; lx++) {
          const sx = Math.min(width - 1, px0 + lx);
          const idx = (rowBase + sx) * 4;
          const r = rgba[idx];
          const g = rgba[idx + 1];
          const b = rgba[idx + 2];
          const p = ly * 4 + lx;
          blockR[p] = r;
          blockG[p] = g;
          blockB[p] = b;

          if (r < minR) minR = r;
          if (g < minG) minG = g;
          if (b < minB) minB = b;
          if (r > maxR) maxR = r;
          if (g > maxG) maxG = g;
          if (b > maxB) maxB = b;

          const lum = r * 77 + g * 150 + b * 29;
          if (lum < minLum) {
            minLum = lum;
            minLumIdx = p;
          }
          if (lum > maxLum) {
            maxLum = lum;
            maxLumIdx = p;
          }
        }
      }

      // Blend bounding box with min/max-luminance endpoints and apply 1/16 inset to reduce fringe error
      const insetR = (maxR - minR) >> 4;
      const insetG = (maxG - minG) >> 4;
      const insetB = (maxB - minB) >> 4;

      const hiR = Math.min(255, ((maxR - insetR) * 3 + blockR[maxLumIdx]) >> 2);
      const hiG = Math.min(255, ((maxG - insetG) * 3 + blockG[maxLumIdx]) >> 2);
      const hiB = Math.min(255, ((maxB - insetB) * 3 + blockB[maxLumIdx]) >> 2);

      const loR = Math.max(0, ((minR + insetR) * 3 + blockR[minLumIdx]) >> 2);
      const loG = Math.max(0, ((minG + insetG) * 3 + blockG[minLumIdx]) >> 2);
      const loB = Math.max(0, ((minB + insetB) * 3 + blockB[minLumIdx]) >> 2);

      let c0 = rgb888ToRgb565(hiR, hiG, hiB);
      let c1 = rgb888ToRgb565(loR, loG, loB);

      if (c0 === c1) {
        out[outOffset] = c0 & 0xff;
        out[outOffset + 1] = (c0 >> 8) & 0xff;
        out[outOffset + 2] = c1 & 0xff;
        out[outOffset + 3] = (c1 >> 8) & 0xff;
        out[outOffset + 4] = 0;
        out[outOffset + 5] = 0;
        out[outOffset + 6] = 0;
        out[outOffset + 7] = 0;
        outOffset += 8;
        continue;
      }

      if (c0 < c1) {
        const tmp = c0;
        c0 = c1;
        c1 = tmp;
      }

      const [r0, g0, b0] = rgb565ToRgb888(c0);
      const [r1, g1, b1] = rgb565ToRgb888(c1);

      palR[0] = r0;
      palG[0] = g0;
      palB[0] = b0;
      palR[1] = r1;
      palG[1] = g1;
      palB[1] = b1;
      palR[2] = ((r0 * 2 + r1) / 3) | 0;
      palG[2] = ((g0 * 2 + g1) / 3) | 0;
      palB[2] = ((b0 * 2 + b1) / 3) | 0;
      palR[3] = ((r0 + r1 * 2) / 3) | 0;
      palG[3] = ((g0 + g1 * 2) / 3) | 0;
      palB[3] = ((b0 + b1 * 2) / 3) | 0;

      let indices = 0;
      for (let p = 0; p < 16; p++) {
        const pr = blockR[p];
        const pg = blockG[p];
        const pb = blockB[p];

        let bestIdx = 0;
        let bestErr = 0x7fffffff;
        for (let ci = 0; ci < 4; ci++) {
          const dr = pr - palR[ci];
          const dg = pg - palG[ci];
          const db = pb - palB[ci];
          const err = dr * dr + dg * dg + db * db;
          if (err < bestErr) {
            bestErr = err;
            bestIdx = ci;
          }
        }
        indices |= bestIdx << (p * 2);
      }

      out[outOffset] = c0 & 0xff;
      out[outOffset + 1] = (c0 >> 8) & 0xff;
      out[outOffset + 2] = c1 & 0xff;
      out[outOffset + 3] = (c1 >> 8) & 0xff;
      out[outOffset + 4] = indices & 0xff;
      out[outOffset + 5] = (indices >> 8) & 0xff;
      out[outOffset + 6] = (indices >> 16) & 0xff;
      out[outOffset + 7] = (indices >>> 24) & 0xff;
      outOffset += 8;
    }
  }

  return out;
}

function downsampleBox2x2(
  src: Uint8Array | Uint8ClampedArray,
  srcW: number,
  srcH: number
): { data: Uint8Array; width: number; height: number } {
  const dstW = Math.max(1, srcW >> 1);
  const dstH = Math.max(1, srcH >> 1);
  const dst = new Uint8Array(dstW * dstH * 4);

  for (let y = 0; y < dstH; y++) {
    const sy0 = Math.min(srcH - 1, y * 2);
    const sy1 = Math.min(srcH - 1, sy0 + 1);
    for (let x = 0; x < dstW; x++) {
      const sx0 = Math.min(srcW - 1, x * 2);
      const sx1 = Math.min(srcW - 1, sx0 + 1);

      const i00 = (sy0 * srcW + sx0) * 4;
      const i10 = (sy0 * srcW + sx1) * 4;
      const i01 = (sy1 * srcW + sx0) * 4;
      const i11 = (sy1 * srcW + sx1) * 4;

      const di = (y * dstW + x) * 4;
      dst[di] = (src[i00] + src[i10] + src[i01] + src[i11] + 2) >> 2;
      dst[di + 1] = (src[i00 + 1] + src[i10 + 1] + src[i01 + 1] + src[i11 + 1] + 2) >> 2;
      dst[di + 2] = (src[i00 + 2] + src[i10 + 2] + src[i01 + 2] + src[i11 + 2] + 2) >> 2;
      dst[di + 3] = (src[i00 + 3] + src[i10 + 3] + src[i01 + 3] + src[i11 + 3] + 2) >> 2;
    }
  }

  return { data: dst, width: dstW, height: dstH };
}

/**
 * Generates a full GPU-ready DXT1/BC1 mipmap pyramid from an RGBA8 buffer.
 */
export function encodeDxt1Mipmaps(
  rgba: Uint8Array | Uint8ClampedArray,
  width: number,
  height: number
): MipLevelData[] {
  const mipmaps: MipLevelData[] = [];
  let curData: Uint8Array | Uint8ClampedArray = rgba;
  let curW = width;
  let curH = height;

  while (true) {
    mipmaps.push({
      data: encodeDxt1Level(curData, curW, curH),
      width: curW,
      height: curH,
    });
    if (curW === 1 && curH === 1) break;
    const next = downsampleBox2x2(curData, curW, curH);
    curData = next.data;
    curW = next.width;
    curH = next.height;
  }

  return mipmaps;
}

export function flipRgbaVertical(
  rgba: Uint8Array | Uint8ClampedArray,
  width: number,
  height: number
): Uint8Array {
  const rowBytes = width * 4;
  const out = new Uint8Array(rowBytes * height);
  for (let y = 0; y < height; y++) {
    const srcStart = (height - 1 - y) * rowBytes;
    const dstStart = y * rowBytes;
    out.set(rgba.subarray(srcStart, srcStart + rowBytes), dstStart);
  }
  return out;
}

/**
 * Compresses an RGBA8 image into GPU DXT1/BC1 (4bpp, 8:1 compression) when S3TC is supported,
 * or 2-channel RG8 (16bpp, 2:1 compression) for linear bump/roughness maps when S3TC is absent,
 * or RGBA8 DataTexture fallback for color maps without s3tc_srgb.
 */
export function compressRgbaToTexture(
  rgba: Uint8Array | Uint8ClampedArray,
  width: number,
  height: number,
  options: CompressTextureOptions
): THREE.Texture {
  const wrapS = options.wrapS ?? THREE.RepeatWrapping;
  const wrapT = options.wrapT ?? THREE.RepeatWrapping;
  const repeatX = options.repeatX ?? 1;
  const repeatY = options.repeatY ?? 1;
  const anisotropy = Math.max(1, options.anisotropy);
  const shouldFlipY = options.flipY !== false;
  const oriented = shouldFlipY ? flipRgbaVertical(rgba, width, height) : rgba;

  const canUseDxt1 = options.isColor ? options.caps.s3tcSrgb : options.caps.s3tc;
  if (canUseDxt1) {
    const mipmaps = encodeDxt1Mipmaps(oriented, width, height);
    const tex = new THREE.CompressedTexture(
      mipmaps as unknown as ImageData[],
      width,
      height,
      THREE.RGB_S3TC_DXT1_Format
    );
    tex.wrapS = wrapS;
    tex.wrapT = wrapT;
    tex.repeat.set(repeatX, repeatY);
    tex.anisotropy = anisotropy;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.generateMipmaps = false;
    tex.flipY = false;
    tex.colorSpace = options.isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    tex.needsUpdate = true;
    return tex;
  }

  // Fallback for linear bump / roughness maps without S3TC: 2-channel RG8 (50% VRAM vs RGBA8)
  // Storing value in both R and G guarantees bumpMap (.r) and roughnessMap (.g) sample identically!
  if (!options.isColor && options.isLinearGray) {
    const pixelCount = width * height;
    const rg = new Uint8Array(pixelCount * 2);
    for (let i = 0; i < pixelCount; i++) {
      const v = oriented[i * 4 + 1];
      rg[i * 2] = v;
      rg[i * 2 + 1] = v;
    }
    const tex = new THREE.DataTexture(rg, width, height, THREE.RGFormat, THREE.UnsignedByteType);
    tex.wrapS = wrapS;
    tex.wrapT = wrapT;
    tex.repeat.set(repeatX, repeatY);
    tex.anisotropy = anisotropy;
    tex.minFilter = THREE.LinearMipmapLinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.generateMipmaps = true;
    tex.flipY = false;
    tex.colorSpace = THREE.NoColorSpace;
    tex.needsUpdate = true;
    return tex;
  }

  // Fallback DataTexture (RGBA8) if s3tc_srgb is unavailable on a device/driver
  const copy =
    oriented instanceof Uint8Array
      ? new Uint8Array(oriented)
      : new Uint8Array(oriented.buffer.slice(oriented.byteOffset, oriented.byteOffset + oriented.byteLength));
  const tex = new THREE.DataTexture(copy, width, height, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.wrapS = wrapS;
  tex.wrapT = wrapT;
  tex.repeat.set(repeatX, repeatY);
  tex.anisotropy = anisotropy;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = true;
  tex.flipY = false;
  tex.colorSpace = options.isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.needsUpdate = true;
  return tex;
}

export function compressCanvasToTexture(
  canvas: HTMLCanvasElement,
  options: CompressTextureOptions
): THREE.Texture {
  const ctx = canvas.getContext('2d')!;
  const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
  return compressRgbaToTexture(imgData.data, canvas.width, canvas.height, {
    flipY: true,
    ...options,
  });
}
