import * as THREE from 'three';

export interface WorldMaterialEnhancerOptions {
  /** Strength of sky-hemisphere indirect cavity AO on vertical/recessed faces (0..0.55) */
  cavityAo?: number;
  /** How strongly vertex color darkness attenuates indirect bounce vs direct sunlight (0..0.6) */
  vertexAoIndirectBoost?: number;
  /** Adds subtle grazing sky Fresnel reflection on roads/asphalt (modulated by rain wetness) */
  asphaltWetFresnel?: boolean;
  /** Shared rain wetness uniform (0..1) */
  wetnessUniform?: { value: number };
  /** Shared night blend uniform (0..1) that relaxes indirect AO at night so dark facades remain legible */
  nightBlendUniform?: { value: number };
}

/**
 * Attaches a lightweight, shared shader enhancement to MeshStandardMaterial via `onBeforeCompile`
 * (keyed with `customProgramCacheKey` so Three.js compiles each variant once and shares programs):
 * - Attenuates indirect ambient bounce (`reflectedLight.indirectDiffuse`) on vertical/downward
 *   and bump-occluded crevices while preserving crisp direct sunlight contrast.
 * - Amplifies baked vertex-color AO specifically in indirect bounce (just like real-world AO).
 * - Relaxes indirect AO smoothly at night (`uNightBlend`) so moonlit streets/buildings stay readable.
 * - Adds grazing sky Fresnel sheen on asphalt/roads without extra render passes or draw calls.
 */
export function enhanceWorldStandardMaterial(
  mat: THREE.MeshStandardMaterial,
  opts: WorldMaterialEnhancerOptions
): THREE.MeshStandardMaterial {
  const cavityAo = opts.cavityAo ?? 0.28;
  const vertexAoBoost = opts.vertexAoIndirectBoost ?? 0.35;
  const asphaltWet = opts.asphaltWetFresnel ?? false;
  const wetnessUniform = opts.wetnessUniform ?? { value: 0 };
  const nightBlendUniform = opts.nightBlendUniform ?? { value: 0 };

  const cacheKey = `caldas-world-ao-v3:${cavityAo.toFixed(2)}:${vertexAoBoost.toFixed(2)}:${asphaltWet ? 1 : 0}`;
  mat.customProgramCacheKey = () => cacheKey;

  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uCavityAo = { value: cavityAo };
    shader.uniforms.uVertexAoBoost = { value: vertexAoBoost };
    shader.uniforms.uWetness = wetnessUniform;
    shader.uniforms.uNightBlend = nightBlendUniform;

    shader.vertexShader =
      'varying vec3 vCaldasSkyUpView;\n' +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vCaldasSkyUpView = normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz);`
      );

    const fragUniforms =
      'varying vec3 vCaldasSkyUpView;\n' +
      'uniform float uCavityAo;\n' +
      'uniform float uVertexAoBoost;\n' +
      'uniform float uWetness;\n' +
      'uniform float uNightBlend;\n';

    const fragHook = `
      #include <lights_fragment_end>
      {
        float caldasNightRelax = clamp(uNightBlend, 0.0, 1.0);
        float caldasEffCavity = uCavityAo * (1.0 - caldasNightRelax * 0.65);
        float caldasEffVertBoost = uVertexAoBoost * (1.0 - caldasNightRelax * 0.60);
        float caldasSkyUp = dot(normal, normalize(vCaldasSkyUpView)) * 0.5 + 0.5;
        float caldasSkyAo = mix(1.0 - caldasEffCavity, 1.06, smoothstep(0.18, 0.94, caldasSkyUp));
        #ifdef USE_COLOR
          float caldasVertLum = clamp(dot(vColor.rgb, vec3(0.299, 0.587, 0.114)), 0.15, 1.1);
          caldasSkyAo *= mix(1.0, clamp(caldasVertLum, 0.45, 1.05), caldasEffVertBoost);
        #endif
        reflectedLight.directDiffuse *= 1.08;
        reflectedLight.indirectDiffuse *= caldasSkyAo;
        reflectedLight.indirectDiffuse += diffuseColor.rgb * vec3(0.036, 0.048, 0.076) * caldasNightRelax;
        reflectedLight.indirectSpecular *= mix(0.68 + caldasNightRelax * 0.20, 1.08, caldasSkyUp);
        ${
          asphaltWet
            ? `
          float caldasNdotV = clamp(dot(normal, normalize(vViewPosition)), 0.0, 1.0);
          float caldasFresnel = pow(1.0 - caldasNdotV, 4.0);
          vec3 caldasSkyGlint = mix(vec3(0.32, 0.44, 0.56), vec3(0.62, 0.76, 0.88), uWetness);
          reflectedLight.indirectSpecular += caldasSkyGlint * caldasFresnel * (0.045 + uWetness * 0.24);
        `
            : ''
        }
      }
    `;

    shader.fragmentShader =
      fragUniforms +
      shader.fragmentShader.replace('#include <lights_fragment_end>', fragHook);
  };

  return mat;
}
