import * as THREE from 'three';
import { surfaceHeightAtXZ } from '../game/geo';
import type { EffectiveRenderBudgets } from '../game/graphicsSettings';
import {
  computeSolarLightingState,
  SOLAR_START_HOURS,
  stepSolarTime,
  wrapSolarHours,
} from '../game/solarLighting';
import type { WeatherState } from '../game/types';

export interface Weather3DUpdateResult {
  nightAmount: number;
  rainAmount: number;
  environmentIntensity: number;
  exposure: number;
  unlitTintR: number;
  unlitTintG: number;
  unlitTintB: number;
  solarHours: number;
}

export interface Weather3DRig {
  update: (
    weather: WeatherState,
    cameraPos: THREE.Vector3,
    targetWorld: THREE.Vector3,
    dt: number,
    simDt?: number
  ) => Weather3DUpdateResult;
  syncShadowLight: (targetWorld: THREE.Vector3) => void;
  applyGraphicsSettings: (budgets: EffectiveRenderBudgets, isSoftwareGl: boolean) => void;
  setPrewarmVisibility: (active: boolean) => void;
  setSolarTimeHours: (hours: number) => void;
  getSolarTimeHours: () => number;
  dispose: () => void;
}

export function createWeather3DRig(
  scene: THREE.Scene,
  isSoftwareGl: boolean
): Weather3DRig {
  let solarHours = SOLAR_START_HOURS;
  const initialSolar = computeSolarLightingState(solarHours, {
    current: 'clear',
    next: 'clear',
    blend: 1,
    cycleTimer: 120,
    lightningFlash: 0,
    nextLightningDelay: 6,
  });

  // Atmospheric gradient sky dome with Sun, opposite Moon, and subtle night stars
  const skyGeo = new THREE.SphereGeometry(2200, 24, 16);
  const skyUniforms = {
    topColor: { value: new THREE.Color().setRGB(...initialSolar.skyTopRgb, THREE.SRGBColorSpace) },
    bottomColor: {
      value: new THREE.Color().setRGB(...initialSolar.skyHorizonRgb, THREE.SRGBColorSpace),
    },
    sunDir: {
      value: new THREE.Vector3(initialSolar.sunDir.x, initialSolar.sunDir.y, initialSolar.sunDir.z),
    },
    sunColor: { value: new THREE.Color().setRGB(...initialSolar.sunDiscRgb, THREE.SRGBColorSpace) },
    sunGlow: { value: initialSolar.sunDiscIntensity },
    moonDir: {
      value: new THREE.Vector3(
        initialSolar.moonDir.x,
        initialSolar.moonDir.y,
        initialSolar.moonDir.z
      ),
    },
    moonGlow: { value: initialSolar.moonDiscIntensity },
    starAmount: { value: initialSolar.starVisibility },
  };
  const skyMat = new THREE.ShaderMaterial({
    uniforms: skyUniforms,
    vertexShader: `
      varying vec3 vWorldDir;
      void main() {
        vec4 worldPosition = modelMatrix * vec4(position, 1.0);
        vWorldDir = normalize(position);
        gl_Position = projectionMatrix * viewMatrix * worldPosition;
      }
    `,
    fragmentShader: `
      uniform vec3 topColor;
      uniform vec3 bottomColor;
      uniform vec3 sunDir;
      uniform vec3 sunColor;
      uniform float sunGlow;
      uniform vec3 moonDir;
      uniform float moonGlow;
      uniform float starAmount;
      varying vec3 vWorldDir;
      void main() {
        vec3 dir = normalize(vWorldDir);
        float h = dir.y;
        float t = pow(max(h, 0.0), 0.52);
        vec3 col = mix(bottomColor, topColor, t);

        // Soft Mie forward atmospheric scattering band near horizon on sunny days
        if (sunGlow > 0.01) {
          float muSky = max(dot(dir, normalize(sunDir)), 0.0);
          float horizonBand = pow(1.0 - clamp(h, 0.0, 1.0), 3.6);
          col += sunColor * (pow(muSky, 3.5) * 0.16 * horizonBand) * sunGlow;
        }

        float moonDiscMask = 0.0;
        if (moonGlow > 0.01) {
          vec3 mDir = normalize(moonDir);
          float muM = max(dot(dir, mDir), 0.0);
          moonDiscMask = smoothstep(0.9985, 0.9993, muM);
        }

        if (starAmount > 0.01 && h > 0.05) {
          vec3 grid = floor(dir * 165.0);
          float hash = fract(sin(dot(grid, vec3(12.9898, 78.233, 37.719))) * 43758.5453);
          if (hash > 0.9945) {
            vec3 cellCenter = normalize(grid + 0.5);
            float starDist = length(dir - cellCenter) * 165.0;
            float starSpark = smoothstep(0.32, 0.06, starDist) * smoothstep(0.05, 0.35, h);
            col += vec3(0.76, 0.85, 1.0) * starSpark * starAmount * 0.75 * (1.0 - moonDiscMask * moonGlow);
          }
        }

        if (sunGlow > 0.01) {
          float mu = max(dot(dir, normalize(sunDir)), 0.0);
          float halo = pow(mu, 14.0) * 0.38 + pow(mu, 96.0) * 0.65;
          float disc = smoothstep(0.9982, 0.9994, mu) * 1.45;
          col += sunColor * (halo + disc) * sunGlow;
        }

        if (moonGlow > 0.01) {
          vec3 mDir = normalize(moonDir);
          float muM = max(dot(dir, mDir), 0.0);
          float moonHalo = pow(muM, 340.0) * 0.09 + pow(muM, 1400.0) * 0.16;
          float maria = 0.86 + 0.14 * sin(dir.x * 260.0 + dir.z * 190.0) * cos(dir.y * 220.0);
          vec3 moonCol = vec3(0.74, 0.84, 1.0) * moonHalo + vec3(0.94, 0.96, 1.0) * (moonDiscMask * maria * 1.05);
          col += moonCol * moonGlow;
        }

        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
    side: THREE.BackSide,
    depthWrite: false,
  });
  const skyDome = new THREE.Mesh(skyGeo, skyMat);
  skyDome.matrixAutoUpdate = false;
  skyDome.updateMatrix();
  scene.add(skyDome);

  const fog = new THREE.FogExp2(
    new THREE.Color().setRGB(...initialSolar.fogRgb, THREE.SRGBColorSpace).getHex(),
    initialSolar.fogDensity
  );
  scene.fog = fog;
  scene.background = new THREE.Color().setRGB(...initialSolar.skyHorizonRgb, THREE.SRGBColorSpace);

  // Warm/Cool Lighting Contrast: Directional sun/moon key + Hemisphere fill + Night base ambient floor
  const hemiLight = new THREE.HemisphereLight(
    new THREE.Color().setRGB(...initialSolar.hemiSkyRgb, THREE.SRGBColorSpace),
    new THREE.Color().setRGB(...initialSolar.hemiGroundRgb, THREE.SRGBColorSpace),
    initialSolar.hemiIntensity
  );
  scene.add(hemiLight);

  const nightAmbientLight = new THREE.AmbientLight(
    new THREE.Color().setRGB(...initialSolar.nightBaseAmbientRgb, THREE.SRGBColorSpace),
    initialSolar.nightBaseAmbientIntensity
  );
  scene.add(nightAmbientLight);

  let currentShadowFrustum = 62;
  let currentShadowMapSize = isSoftwareGl ? 0 : 1024;
  let currentFogScale = 1.0;

  let keyDirX = initialSolar.keyLightDir.x;
  let keyDirY = initialSolar.keyLightDir.y;
  let keyDirZ = initialSolar.keyLightDir.z;

  const sunLight = new THREE.DirectionalLight(
    new THREE.Color().setRGB(...initialSolar.keyLightRgb, THREE.SRGBColorSpace),
    initialSolar.keyLightIntensity
  );
  sunLight.position.set(keyDirX * 145, keyDirY * 145, keyDirZ * 145);
  sunLight.castShadow = !isSoftwareGl;
  if (!isSoftwareGl) {
    sunLight.shadow.mapSize.set(1024, 1024);
    const d = currentShadowFrustum;
    sunLight.shadow.camera.left = -d;
    sunLight.shadow.camera.right = d;
    sunLight.shadow.camera.top = d;
    sunLight.shadow.camera.bottom = -d;
    sunLight.shadow.camera.near = 10;
    sunLight.shadow.camera.far = 360;
    sunLight.shadow.bias = -0.0004;
    sunLight.shadow.normalBias = 0.022;
  }
  scene.add(sunLight);
  scene.add(sunLight.target);

  // Soft stylized Andean sky clouds (InstancedMesh) with baked top-sunlit vs cool-underside AO
  const cloudCount = 28;
  const cloudGeo = new THREE.DodecahedronGeometry(12, 1);
  {
    const cPos = cloudGeo.getAttribute('position') as THREE.BufferAttribute;
    const cCols = new Float32Array(cPos.count * 3);
    for (let i = 0; i < cPos.count; i++) {
      const t = Math.max(0, Math.min(1, (cPos.getY(i) + 12) / 24));
      cCols[i * 3] = 0.74 + t * 0.26;
      cCols[i * 3 + 1] = 0.80 + t * 0.19;
      cCols[i * 3 + 2] = 0.88 + t * 0.08;
    }
    cloudGeo.setAttribute('color', new THREE.BufferAttribute(cCols, 3));
  }
  const cloudMat = new THREE.MeshLambertMaterial({
    color: 0xf8fafc,
    vertexColors: true,
    transparent: true,
    opacity: 0.82,
    depthWrite: false,
  });
  const clouds = new THREE.InstancedMesh(cloudGeo, cloudMat, cloudCount);
  const cloudBases: Array<{ x: number; y: number; z: number; sx: number; sy: number; sz: number; speed: number }> = [];
  const dummy = new THREE.Object3D();
  for (let i = 0; i < cloudCount; i++) {
    const ang = (i / cloudCount) * Math.PI * 2;
    const rad = 180 + (i % 5) * 140;
    const bx = Math.cos(ang) * rad;
    const bz = Math.sin(ang) * rad;
    const by = 145 + (i % 4) * 28;
    const sx = 1.6 + (i % 3) * 0.9;
    const sy = 0.45 + (i % 2) * 0.18;
    const sz = 1.1 + ((i + 1) % 3) * 0.6;
    cloudBases.push({ x: bx, y: by, z: bz, sx, sy, sz, speed: 3.5 + (i % 4) * 1.4 });
    dummy.position.set(bx, by, bz);
    dummy.scale.set(sx, sy, sz);
    dummy.updateMatrix();
    clouds.setMatrixAt(i, dummy.matrix);
  }
  clouds.instanceMatrix.needsUpdate = true;
  scene.add(clouds);

  // Localized rain streaks cylinder around player/camera (softly translucent)
  const maxRainCapacity = 420;
  let activeRainCount = isSoftwareGl ? 170 : 420;
  const rainPositions = new Float32Array(maxRainCapacity * 6);
  const streakBounced = new Uint8Array(maxRainCapacity);
  for (let i = 0; i < maxRainCapacity; i++) {
    const r = 1.5 + Math.sqrt(Math.random()) * 15.0;
    const theta = Math.random() * Math.PI * 2;
    const rx = Math.cos(theta) * r;
    const ry = Math.random() * 26;
    const rz = Math.sin(theta) * r;
    rainPositions[i * 6 + 0] = rx;
    rainPositions[i * 6 + 1] = ry;
    rainPositions[i * 6 + 2] = rz;
    rainPositions[i * 6 + 3] = rx - 0.18;
    rainPositions[i * 6 + 4] = ry - 1.75;
    rainPositions[i * 6 + 5] = rz - 0.12;
  }
  const rainGeo = new THREE.BufferGeometry();
  rainGeo.setAttribute('position', new THREE.BufferAttribute(rainPositions, 3));
  rainGeo.setDrawRange(0, activeRainCount * 2);
  const rainMat = new THREE.LineBasicMaterial({
    color: 0xdbeafe,
    transparent: true,
    opacity: 0,
    depthWrite: false,
  });
  const rainLines = new THREE.LineSegments(rainGeo, rainMat);
  rainLines.frustumCulled = false;
  rainLines.visible = false;
  scene.add(rainLines);

  // Tiny, subtle translucent raindrop ground-bounce droplets (zero-GC InstancedMesh ring buffer)
  const maxBounceCapacity = isSoftwareGl ? 64 : 110;
  const bounceGeo = new THREE.OctahedronGeometry(0.036, 0);
  const bounceMat = new THREE.MeshBasicMaterial({
    color: 0xe0f2fe,
    transparent: true,
    opacity: 0.32,
    depthWrite: false,
  });
  const bounceMesh = new THREE.InstancedMesh(bounceGeo, bounceMat, maxBounceCapacity);
  bounceMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  bounceMesh.frustumCulled = false;
  bounceMesh.visible = false;

  const bounceDummy = new THREE.Object3D();
  const bounceZeroMat = new THREE.Matrix4().makeScale(0, 0, 0);
  interface RainBounceSlot {
    active: boolean;
    x: number;
    y: number;
    z: number;
    vx: number;
    vy: number;
    vz: number;
    life: number;
    maxLife: number;
    size: number;
  }
  const bounceSlots: RainBounceSlot[] = [];
  for (let i = 0; i < maxBounceCapacity; i++) {
    bounceSlots.push({
      active: false,
      x: 0,
      y: -100,
      z: 0,
      vx: 0,
      vy: 0,
      vz: 0,
      life: 0,
      maxLife: 0.16,
      size: 1,
    });
    bounceMesh.setMatrixAt(i, bounceZeroMat);
  }
  bounceMesh.instanceMatrix.needsUpdate = true;
  scene.add(bounceMesh);
  let bounceCursor = 0;
  let bounceActiveCount = 0;

  const spawnRainBounce = (x: number, y: number, z: number) => {
    const slot = bounceSlots[bounceCursor];
    bounceCursor = (bounceCursor + 1) % maxBounceCapacity;
    if (!slot.active) {
      bounceActiveCount++;
    }
    slot.active = true;
    slot.x = x;
    slot.y = y;
    slot.z = z;
    slot.vx = (Math.random() - 0.5) * 0.78;
    slot.vz = (Math.random() - 0.5) * 0.78;
    slot.vy = 1.05 + Math.random() * 0.75;
    slot.maxLife = 0.18 + Math.random() * 0.10;
    slot.life = slot.maxLife;
    slot.size = 0.74 + Math.random() * 0.42;
    bounceMesh.visible = true;
  };

  const _weatherOut: Weather3DUpdateResult = {
    nightAmount: initialSolar.nightAmount,
    rainAmount: initialSolar.rainAmount,
    environmentIntensity: initialSolar.environmentIntensity,
    exposure: initialSolar.exposure,
    unlitTintR: initialSolar.unlitTintRgb[0],
    unlitTintG: initialSolar.unlitTintRgb[1],
    unlitTintB: initialSolar.unlitTintRgb[2],
    solarHours,
  };

  let cloudUpdateAcc = 0;
  let lastSkyX = Number.NaN;
  let lastSkyY = Number.NaN;
  let lastSkyZ = Number.NaN;
  let lastShadowSnapX = Number.NaN;
  let lastShadowTargetY = Number.NaN;
  let lastShadowSnapZ = Number.NaN;
  let lastShadowKeyX = Number.NaN;
  let lastShadowKeyY = Number.NaN;
  let lastShadowKeyZ = Number.NaN;
  let lastSolarStateKey = '';

  const applyGraphicsSettings = (budgets: EffectiveRenderBudgets, swGl: boolean) => {
    currentFogScale = budgets.fogScale;
    const scaledMax = Math.round(budgets.rainMaxCount * 0.48);
    const nextRain = Math.min(maxRainCapacity, swGl ? Math.min(170, scaledMax) : scaledMax);
    if (nextRain !== activeRainCount) {
      activeRainCount = nextRain;
      rainGeo.setDrawRange(0, activeRainCount * 2);
    }

    const desiredShadowSize = swGl ? 0 : budgets.shadowMapSize;
    sunLight.castShadow = desiredShadowSize > 0;
    if (desiredShadowSize > 0) {
      if (currentShadowMapSize !== desiredShadowSize) {
        currentShadowMapSize = desiredShadowSize;
        sunLight.shadow.mapSize.set(desiredShadowSize, desiredShadowSize);
        sunLight.shadow.map?.dispose();
        sunLight.shadow.map = null;
        lastShadowSnapX = Number.NaN;
      }
      if (currentShadowFrustum !== budgets.shadowFrustumM) {
        currentShadowFrustum = budgets.shadowFrustumM;
        const d = currentShadowFrustum;
        sunLight.shadow.camera.left = -d;
        sunLight.shadow.camera.right = d;
        sunLight.shadow.camera.top = d;
        sunLight.shadow.camera.bottom = -d;
        sunLight.shadow.camera.updateProjectionMatrix();
        lastShadowSnapX = Number.NaN;
      }
    } else {
      currentShadowMapSize = 0;
    }
  };

  const syncShadowLight = (targetWorld: THREE.Vector3) => {
    // Snap shadow frustum target to texel increments to eliminate shadow crawl while keeping zero frame lag
    const shadowTexel = currentShadowMapSize > 0 ? (currentShadowFrustum * 2) / currentShadowMapSize : 0.12;
    const snapX = currentShadowMapSize > 0 ? Math.round(targetWorld.x / shadowTexel) * shadowTexel : targetWorld.x;
    const snapZ = currentShadowMapSize > 0 ? Math.round(targetWorld.z / shadowTexel) * shadowTexel : targetWorld.z;
    if (
      snapX === lastShadowSnapX &&
      targetWorld.y === lastShadowTargetY &&
      snapZ === lastShadowSnapZ &&
      keyDirX === lastShadowKeyX &&
      keyDirY === lastShadowKeyY &&
      keyDirZ === lastShadowKeyZ
    ) {
      return;
    }
    lastShadowSnapX = snapX;
    lastShadowTargetY = targetWorld.y;
    lastShadowSnapZ = snapZ;
    lastShadowKeyX = keyDirX;
    lastShadowKeyY = keyDirY;
    lastShadowKeyZ = keyDirZ;

    sunLight.position.set(
      snapX + keyDirX * 145,
      targetWorld.y + keyDirY * 145,
      snapZ + keyDirZ * 145
    );
    sunLight.target.position.set(snapX, targetWorld.y, snapZ);
    sunLight.updateMatrixWorld();
    sunLight.target.updateMatrixWorld();
  };

  const update = (
    weather: WeatherState,
    cameraPos: THREE.Vector3,
    targetWorld: THREE.Vector3,
    dt: number,
    simDt = dt
  ): Weather3DUpdateResult => {
    solarHours = stepSolarTime(solarHours, weather, simDt);
    const solar = computeSolarLightingState(solarHours, weather);

    keyDirX = solar.keyLightDir.x;
    keyDirY = solar.keyLightDir.y;
    keyDirZ = solar.keyLightDir.z;

    const solarStateKey = `${solarHours.toFixed(4)}|${weather.current}|${solar.rainAmount.toFixed(3)}|${weather.lightningFlash.toFixed(3)}|${currentFogScale.toFixed(3)}`;
    if (solarStateKey !== lastSolarStateKey) {
      lastSolarStateKey = solarStateKey;

      skyUniforms.topColor.value.setRGB(
        solar.skyTopRgb[0],
        solar.skyTopRgb[1],
        solar.skyTopRgb[2],
        THREE.SRGBColorSpace
      );
      skyUniforms.bottomColor.value.setRGB(
        solar.skyHorizonRgb[0],
        solar.skyHorizonRgb[1],
        solar.skyHorizonRgb[2],
        THREE.SRGBColorSpace
      );
      skyUniforms.sunDir.value.set(solar.sunDir.x, solar.sunDir.y, solar.sunDir.z);
      skyUniforms.sunColor.value.setRGB(
        solar.sunDiscRgb[0],
        solar.sunDiscRgb[1],
        solar.sunDiscRgb[2],
        THREE.SRGBColorSpace
      );
      skyUniforms.sunGlow.value = solar.sunDiscIntensity;
      skyUniforms.moonDir.value.set(solar.moonDir.x, solar.moonDir.y, solar.moonDir.z);
      skyUniforms.moonGlow.value = solar.moonDiscIntensity;
      skyUniforms.starAmount.value = solar.starVisibility;

      if (scene.background instanceof THREE.Color) {
        scene.background.setRGB(
          solar.skyHorizonRgb[0],
          solar.skyHorizonRgb[1],
          solar.skyHorizonRgb[2],
          THREE.SRGBColorSpace
        );
      }

      fog.color.setRGB(solar.fogRgb[0], solar.fogRgb[1], solar.fogRgb[2], THREE.SRGBColorSpace);
      fog.density = solar.fogDensity * currentFogScale;

      sunLight.color.setRGB(
        solar.keyLightRgb[0],
        solar.keyLightRgb[1],
        solar.keyLightRgb[2],
        THREE.SRGBColorSpace
      );
      sunLight.intensity = solar.keyLightIntensity;

      hemiLight.color.setRGB(
        solar.hemiSkyRgb[0],
        solar.hemiSkyRgb[1],
        solar.hemiSkyRgb[2],
        THREE.SRGBColorSpace
      );
      hemiLight.groundColor.setRGB(
        solar.hemiGroundRgb[0],
        solar.hemiGroundRgb[1],
        solar.hemiGroundRgb[2],
        THREE.SRGBColorSpace
      );
      hemiLight.intensity = solar.hemiIntensity;

      nightAmbientLight.color.setRGB(
        solar.nightBaseAmbientRgb[0],
        solar.nightBaseAmbientRgb[1],
        solar.nightBaseAmbientRgb[2],
        THREE.SRGBColorSpace
      );
      nightAmbientLight.intensity = solar.nightBaseAmbientIntensity;

      // Tint clouds subtly toward twilight/night so they blend gently without stark dark cutouts
      const cloudLum = 0.28 + (1 - solar.nightAmount) * 0.72;
      cloudMat.color.setRGB(
        cloudLum * (0.94 + solar.twilight01 * 0.06),
        cloudLum * (0.95 - solar.twilight01 * 0.08),
        cloudLum * (0.98 - solar.twilight01 * 0.14),
        THREE.SRGBColorSpace
      );
      cloudMat.opacity = Math.max(0.11, 0.82 - solar.nightAmount * 0.68);

      const rainAlpha = Math.min(0.42, (solar.rainAmount / 1.25) * 0.42);
      rainMat.opacity = rainAlpha;
      rainLines.visible = rainAlpha > 0.025;
      bounceMat.opacity = Math.min(0.36, rainAlpha * 0.85);
    }

    syncShadowLight(targetWorld);

    if (
      Number.isNaN(lastSkyX) ||
      Math.abs(cameraPos.x - lastSkyX) + Math.abs(cameraPos.y - lastSkyY) + Math.abs(cameraPos.z - lastSkyZ) > 0.05
    ) {
      lastSkyX = cameraPos.x;
      lastSkyY = cameraPos.y;
      lastSkyZ = cameraPos.z;
      skyDome.position.copy(cameraPos);
      skyDome.updateMatrix();
    }

    // Drift clouds gently (throttled to ~20Hz)
    cloudUpdateAcc += simDt;
    if (cloudUpdateAcc >= 0.05) {
      const cdt = cloudUpdateAcc;
      cloudUpdateAcc = 0;
      for (let i = 0; i < cloudCount; i++) {
        const cb = cloudBases[i];
        cb.x += cb.speed * cdt;
        if (cb.x > 850) cb.x = -850;
        dummy.position.set(cb.x, cb.y, cb.z);
        dummy.scale.set(cb.sx, cb.sy, cb.sz);
        dummy.updateMatrix();
        clouds.setMatrixAt(i, dummy.matrix);
      }
      clouds.instanceMatrix.needsUpdate = true;
    }

    // Update rain particles & subtle ground bounce droplets
    if (rainLines.visible && simDt > 0) {
      const originX = cameraPos.x * 0.35 + targetWorld.x * 0.65;
      const originY = Math.max(0, targetWorld.y);
      const originZ = cameraPos.z * 0.35 + targetWorld.z * 0.65;
      rainLines.position.set(originX, originY, originZ);
      const posAttr = rainGeo.getAttribute('position') as THREE.BufferAttribute;
      const arr = posAttr.array as Float32Array;
      const fall = 36 * simDt;
      for (let i = 0; i < activeRainCount; i++) {
        const idx = i * 6;
        arr[idx + 1] -= fall;
        arr[idx + 4] -= fall;
        const tipLocalY = arr[idx + 4];
        if (tipLocalY < 2.4) {
          const wx = originX + arr[idx + 0];
          const wz = originZ + arr[idx + 2];
          const gy = surfaceHeightAtXZ(wx, wz);
          if (originY + tipLocalY <= gy && streakBounced[i] === 0) {
            streakBounced[i] = 1;
            const dxT = wx - targetWorld.x;
            const dzT = wz - targetWorld.z;
            if (dxT * dxT + dzT * dzT < 15.0 * 15.0 && Math.random() < 0.75) {
              spawnRainBounce(wx, gy + 0.018, wz);
            }
          }
          if (originY + arr[idx + 1] <= gy || arr[idx + 1] < -4) {
            const ny = 20 + Math.random() * 8;
            arr[idx + 1] = ny;
            arr[idx + 4] = ny - 1.75;
            streakBounced[i] = 0;
          }
        } else if (arr[idx + 1] < -2) {
          const ny = 20 + Math.random() * 8;
          arr[idx + 1] = ny;
          arr[idx + 4] = ny - 1.75;
          streakBounced[i] = 0;
        }
      }
      posAttr.needsUpdate = true;
    }

    if (bounceActiveCount > 0 && simDt > 0) {
      let remaining = bounceActiveCount;
      let dirty = false;
      for (let i = 0; i < maxBounceCapacity; i++) {
        const slot = bounceSlots[i];
        if (!slot.active) continue;
        remaining--;
        dirty = true;
        slot.life -= simDt;
        if (slot.life <= 0) {
          slot.active = false;
          bounceActiveCount--;
          bounceMesh.setMatrixAt(i, bounceZeroMat);
          if (remaining === 0) break;
          continue;
        }
        slot.x += slot.vx * simDt;
        slot.z += slot.vz * simDt;
        slot.y += slot.vy * simDt;
        slot.vy -= 11.5 * simDt;
        const lifeT = slot.life / slot.maxLife;
        const s = slot.size * (0.45 + 0.55 * lifeT);
        bounceDummy.position.set(slot.x, slot.y, slot.z);
        bounceDummy.scale.set(s, s * (0.85 + 0.35 * lifeT), s);
        bounceDummy.updateMatrix();
        bounceMesh.setMatrixAt(i, bounceDummy.matrix);
        if (remaining === 0) break;
      }
      if (dirty) {
        bounceMesh.instanceMatrix.needsUpdate = true;
      }
      if (bounceActiveCount === 0) {
        bounceMesh.visible = false;
      }
    }

    _weatherOut.nightAmount = solar.nightAmount;
    _weatherOut.rainAmount = solar.rainAmount;
    _weatherOut.environmentIntensity = solar.environmentIntensity;
    _weatherOut.exposure = solar.exposure;
    _weatherOut.unlitTintR = solar.unlitTintRgb[0];
    _weatherOut.unlitTintG = solar.unlitTintRgb[1];
    _weatherOut.unlitTintB = solar.unlitTintRgb[2];
    _weatherOut.solarHours = solar.solarHours;
    return _weatherOut;
  };

  const setPrewarmVisibility = (active: boolean) => {
    rainLines.visible = active ? true : rainMat.opacity > 0.025;
    bounceMesh.visible = active ? true : bounceActiveCount > 0;
  };

  const setSolarTimeHours = (hours: number) => {
    solarHours = wrapSolarHours(hours);
  };

  const getSolarTimeHours = () => solarHours;

  const dispose = () => {
    scene.remove(skyDome, hemiLight, nightAmbientLight, sunLight, sunLight.target, clouds, rainLines, bounceMesh);
    sunLight.shadow.map?.dispose();
    skyGeo.dispose();
    skyMat.dispose();
    cloudGeo.dispose();
    cloudMat.dispose();
    rainGeo.dispose();
    rainMat.dispose();
    bounceGeo.dispose();
    bounceMat.dispose();
  };

  return {
    update,
    syncShadowLight,
    applyGraphicsSettings,
    setPrewarmVisibility,
    setSolarTimeHours,
    getSolarTimeHours,
    dispose,
  };
}
