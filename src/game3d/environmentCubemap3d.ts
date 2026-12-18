import * as THREE from 'three';

export interface OutdoorEnvironmentCubemaps {
  dayTexture: THREE.Texture;
  nightTexture: THREE.Texture;
  getTextureForNightAmount: (nightAmount: number) => THREE.Texture;
  dispose: () => void;
}

function makeEnvDomeMaterial(nightBlend: number): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: {
      uNightBlend: { value: nightBlend },
    },
    vertexShader: `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform float uNightBlend;
      varying vec3 vDir;

      void main() {
        vec3 d = normalize(vDir);
        float y = d.y;
        float az = atan(d.z, d.x);
        float ridge = 0.095
          + 0.032 * sin(az * 5.0 + 0.4)
          + 0.016 * cos(az * 11.0 - 0.5)
          + 0.009 * sin(az * 17.0 + 1.2);

        float t = clamp(uNightBlend, 0.0, 1.0);
        float duskArc = sin(t * 3.14159265);

        // Day radiance
        float daySkyT = pow(clamp(y, 0.0, 1.0), 0.58);
        vec3 dayCol = mix(vec3(0.84, 0.91, 0.96), vec3(0.22, 0.47, 0.84), daySkyT);
        vec3 sunDir = normalize(vec3(0.54, 0.68, 0.49));
        float sunDot = max(dot(d, sunDir), 0.0);
        float sunAureole = pow(sunDot, 12.0) * 0.42 + pow(sunDot, 120.0) * 5.2;
        dayCol += vec3(1.0, 0.91, 0.74) * sunAureole * (1.0 - smoothstep(0.0, 0.6, t));

        if (y < ridge) {
          float mtnMask = 1.0 - smoothstep(ridge - 0.03, ridge, y);
          float mtnShade = clamp((y + 0.02) / max(0.05, ridge), 0.0, 1.0);
          vec3 mtnCol = mix(vec3(0.09, 0.13, 0.10), vec3(0.19, 0.27, 0.20), mtnShade);
          dayCol = mix(dayCol, mtnCol, mtnMask);
        }
        if (y < 0.02) {
          float gndMask = 1.0 - smoothstep(-0.14, 0.02, y);
          float nadirT = clamp(-y, 0.0, 1.0);
          vec3 gndCol = mix(vec3(0.14, 0.145, 0.13), vec3(0.055, 0.058, 0.052), nadirT);
          dayCol = mix(dayCol, gndCol, gndMask);
        }

        // Night radiance
        float nightSkyT = pow(clamp(y, 0.0, 1.0), 0.6);
        vec3 nightCol = mix(vec3(0.26, 0.38, 0.62), vec3(0.055, 0.105, 0.20), nightSkyT);
        vec3 moonDir = normalize(vec3(-0.46, 0.72, -0.52));
        float moonDot = max(dot(d, moonDir), 0.0);
        float moonGlow = pow(moonDot, 16.0) * 0.42 + pow(moonDot, 140.0) * 2.6;
        nightCol += vec3(0.76, 0.87, 1.0) * moonGlow * smoothstep(0.35, 1.0, t);

        if (y < ridge) {
          float mtnMask = 1.0 - smoothstep(ridge - 0.03, ridge, y);
          nightCol = mix(nightCol, vec3(0.08, 0.12, 0.19), mtnMask);
        }
        if (y < 0.02) {
          float gndMask = 1.0 - smoothstep(-0.14, 0.02, y);
          nightCol = mix(nightCol, vec3(0.075, 0.095, 0.145), gndMask);
        }

        vec3 col = mix(dayCol, nightCol, t);
        // Subtle warm sunset sky tint at intermediate twilight stages
        if (duskArc > 0.01 && y > 0.0) {
          float horBand = pow(1.0 - clamp(y, 0.0, 1.0), 2.4);
          col += vec3(0.38, 0.16, 0.08) * horBand * duskArc * 0.55;
        }

        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
}

/**
 * Generates pre-filtered PMREM cubemaps once at startup across 5 gradual outdoor stages
 * (day -> golden -> sunset -> dusk -> night) with zero per-frame GPU cost, preventing
 * sudden cubemap reflection jumps during sunset/sunrise.
 */
export function createOutdoorEnvironmentCubemaps(
  renderer: THREE.WebGLRenderer
): OutdoorEnvironmentCubemaps {
  const pmremGenerator = new THREE.PMREMGenerator(renderer);
  pmremGenerator.compileCubemapShader();

  const envScene = new THREE.Scene();
  const sphereGeo = new THREE.SphereGeometry(20, 32, 20);
  const domeMat = makeEnvDomeMaterial(0);
  const dome = new THREE.Mesh(sphereGeo, domeMat);
  envScene.add(dome);

  const stageStops = [0.0, 0.25, 0.5, 0.75, 1.0];
  const stageRTs: THREE.WebGLRenderTarget[] = [];
  for (let i = 0; i < stageStops.length; i++) {
    const t = stageStops[i];
    domeMat.uniforms.uNightBlend.value = t;
    stageRTs.push(pmremGenerator.fromScene(envScene, 0.03 + t * 0.005));
  }

  envScene.remove(dome);
  sphereGeo.dispose();
  domeMat.dispose();
  pmremGenerator.dispose();

  return {
    dayTexture: stageRTs[0].texture,
    nightTexture: stageRTs[stageRTs.length - 1].texture,
    getTextureForNightAmount: (nightAmount: number) => {
      const clamped = nightAmount < 0 ? 0 : nightAmount > 1 ? 1 : nightAmount;
      const idx = Math.round(clamped * (stageRTs.length - 1));
      return stageRTs[idx].texture;
    },
    dispose: () => {
      for (let i = 0; i < stageRTs.length; i++) {
        stageRTs[i].dispose();
      }
    },
  };
}
