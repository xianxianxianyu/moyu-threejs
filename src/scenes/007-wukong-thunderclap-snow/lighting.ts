import * as THREE from 'three';
import { MeshBasicNodeMaterial, PMREMGenerator, type WebGPURenderer } from 'three/webgpu';
import {
  clamp,
  dot,
  float,
  max,
  mix,
  normalize,
  positionLocal,
  pow,
  smoothstep,
  texture3D,
  uniform,
  vec3,
} from 'three/tsl';
import ds from '@/design-system/wukong-thunderclap.json';
import { createStaticShadowBaker, getVolumeNoiseLUT, type StaticShadowBakerHandle } from '@/runtime';
import {
  THUNDERCLAP_SNOW_LIT,
  THUNDERCLAP_SNOW_SHADOW,
  THUNDERCLAP_SUN_DIR,
} from '@/materials/wukongThunderclap/recipes';
import type { BuiltThunderclapScene } from './scene';

export type ThunderclapMood = 'overcastSnow' | 'alpineDawn';

export interface ThunderclapLightingRig {
  sky: THREE.Mesh;
  sun: THREE.DirectionalLight;
  hemi: THREE.HemisphereLight;
  practicals: Array<{ light: THREE.PointLight; base: number }>;
  shadows: StaticShadowBakerHandle;
  setMood(mood: ThunderclapMood): void;
}

/**
 * Procedural Winter Alpine Cloud Sky Dome (VolumeNoiseLUT-backed, 2 hardware trilinear fetches):
 * Renders pale silver-blue winter zenith, luminous snow-bounced horizon mist, billowing sunlit
 * stratocumulus clouds (`scene_thunderclap.jpg`), and soft sunbreak bloom — switching seamlessly
 * between `Overcast Snow` and `Alpine Dawn` alpenglow!
 */
function createWinterCloudSky(initialMood: ThunderclapMood) {
  const m0 = ds.lighting[initialMood];
  const uZenith = uniform(new THREE.Color(m0.skyZenith));
  const uHorizon = uniform(new THREE.Color(m0.skyHorizon));
  const uCloudLit = uniform(new THREE.Color(m0.cloudLit));
  const uCloudShadow = uniform(new THREE.Color(m0.cloudShadow));
  const uSunGlow = uniform(new THREE.Color(m0.sunGlow));
  const uSunDir = uniform(new THREE.Vector3(m0.sunDir[0], m0.sunDir[1], m0.sunDir[2]).normalize());

  const { fbmTex } = getVolumeNoiseLUT();
  const dir = normalize(positionLocal);
  const elev = clamp(dir.y, 0, 1);

  // Smooth alpine winter sky gradient (luminous misty horizon -> crisp silver-blue zenith)
  const skyGrad = mix(uHorizon, uZenith, pow(elev, float(0.58)));

  // Project onto an elevated cloud plane using 2 fast 3D LUT fetches (bold billowing winter clouds!)
  const projScale = float(1.0).div(max(elev.add(0.14), float(0.14)));
  const cp = vec3(dir.x.mul(projScale).mul(0.28), float(0.32), dir.z.mul(projScale).mul(0.28));
  const c1 = texture3D(fbmTex, cp.add(vec3(0.21, 0.17, 0.44)));
  const c2 = texture3D(fbmTex, cp.mul(2.5).add(vec3(0.57, 0.11, 0.73)));
  const density = c1.b.mul(0.66).add(c2.g.mul(0.34));

  // Crisp sculpted winter cumulus-stratocumulus bands with clear sky peeks matching `scene_thunderclap.jpg`
  const horizonFade = smoothstep(0.01, 0.22, elev);
  const cloudMask = smoothstep(0.38, 0.64, density).mul(horizonFade);

  // High-contrast sunlit cloud tops vs sculpted cool silver-blue undersides
  const sunDot = max(dot(dir, uSunDir), float(0));
  const cloudShade = clamp(c2.b.mul(0.55).add(c1.g.mul(0.35)).add(pow(sunDot, float(2.5)).mul(0.45)), 0, 1);
  const cloudCol = mix(uCloudShadow, uCloudLit, smoothstep(0.22, 0.78, cloudShade));

  // Luminous alpine sunbreak glow
  const sunHalo = pow(sunDot, float(16.0)).mul(0.42).add(pow(sunDot, float(3.5)).mul(0.18));

  const finalSky = mix(skyGrad, cloudCol, cloudMask.mul(0.92)).add(uSunGlow.mul(sunHalo));

  const mat = new MeshBasicNodeMaterial({ side: THREE.BackSide, depthWrite: false });
  mat.colorNode = finalSky;
  mat.fog = false;
  mat.name = 'wukongThunderclap/winter-cloud-sky';

  const mesh = new THREE.Mesh(new THREE.SphereGeometry(420, 32, 20), mat);
  mesh.name = 'winterCloudSky';
  mesh.frustumCulled = false;
  mesh.userData.fx = 'sky';

  const applyMood = (mood: ThunderclapMood) => {
    const m = ds.lighting[mood];
    uZenith.value.set(m.skyZenith);
    uHorizon.value.set(m.skyHorizon);
    uCloudLit.value.set(m.cloudLit);
    uCloudShadow.value.set(m.cloudShadow);
    uSunGlow.value.set(m.sunGlow);
    uSunDir.value.set(m.sunDir[0], m.sunDir[1], m.sunDir[2]).normalize();
  };

  return { mesh, applyMood };
}

/**
 * Sets up the complete physical winter lighting rig:
 *  - Procedural winter cloud sky dome + PMREM IBL environment reflection probe
 *  - Key directional alpine winter sun with tight shadow frustum covering Gate -> Hall -> Pagoda
 *  - Cool winter sky / snow bounce hemisphere light
 *  - Subtle physically decaying (`decay = 2`) warm practical lights in lanterns & Mahavira Hall sanctuary
 *  - Q1 `StaticShadowBaker` (0 shadow passes/frame steady state, instant `rebakeKey()` on mood toggle!)
 */
export async function setupLighting(
  scene: THREE.Scene,
  renderer: WebGPURenderer,
  built: BuiltThunderclapScene,
  initialMood: ThunderclapMood = 'overcastSnow',
): Promise<ThunderclapLightingRig> {
  const m0 = ds.lighting[initialMood];
  renderer.toneMapping = THREE.AgXToneMapping;
  renderer.toneMappingExposure = m0.exposure;

  const { mesh: sky, applyMood: applySkyMood } = createWinterCloudSky(initialMood);
  scene.add(sky);

  // Build PMREM IBL environment map from a lightweight sky-only probe scene (dual-backend safe!)
  const pmrem = new PMREMGenerator(renderer);
  const envMaps: Partial<Record<ThunderclapMood, THREE.Texture>> = {};
  const bakeEnv = (mood: ThunderclapMood): THREE.Texture => {
    const cached = envMaps[mood];
    if (cached) return cached;
    const probeScene = new THREE.Scene();
    const { mesh: probeSky } = createWinterCloudSky(mood);
    probeScene.add(probeSky);
    const rt = pmrem.fromScene(probeScene, 0.04);
    probeSky.geometry.dispose();
    (probeSky.material as THREE.Material).dispose();
    envMaps[mood] = rt.texture;
    return rt.texture;
  };
  scene.environment = bakeEnv(initialMood);
  scene.environmentIntensity = 0.72;

  // Key directional winter sun (casts bold diagonal shadows across gate flagstones, Hall & Pagoda)
  const sun = new THREE.DirectionalLight(m0.sunColor, m0.sunIntensity);
  sun.name = 'keySun';
  const sdir = new THREE.Vector3(m0.sunDir[0], m0.sunDir[1], m0.sunDir[2]).normalize();
  sun.position.copy(sdir).multiplyScalar(95).add(new THREE.Vector3(0, 0, -18));
  sun.target.position.set(0, 4, -18);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.camera.near = 10;
  sun.shadow.camera.far = 210;
  sun.shadow.camera.left = -52;
  sun.shadow.camera.right = 52;
  sun.shadow.camera.top = 56;
  sun.shadow.camera.bottom = -42;
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.035;
  scene.add(sun, sun.target);

  // Cool alpine sky + snow-reflected ground bounce fill
  const hemi = new THREE.HemisphereLight(m0.hemiSky, m0.hemiGround, m0.hemiIntensity);
  hemi.name = 'alpineHemi';
  scene.add(hemi);

  // Warm sacred practical point lights (non-shadow-casting for 0 extra shadow passes, decay = 2)
  const practicals: Array<{ light: THREE.PointLight; base: number; kind: 'lantern' | 'hall' }> = [];

  for (const [i, lp] of built.anchors.gateLanterns.entries()) {
    const pt = new THREE.PointLight(m0.lanternColor, m0.lanternIntensity, 10, 2);
    pt.name = `gateLanternLight_${i}`;
    pt.position.copy(lp);
    pt.castShadow = false;
    scene.add(pt);
    practicals.push({ light: pt, base: m0.lanternIntensity, kind: 'lantern' });
  }
  for (const [i, lp] of built.anchors.courtyardLanterns.entries()) {
    const pt = new THREE.PointLight(m0.lanternColor, m0.lanternIntensity * 0.9, 9, 2);
    pt.name = `courtyardLanternLight_${i}`;
    pt.position.copy(lp);
    pt.castShadow = false;
    scene.add(pt);
    practicals.push({ light: pt, base: m0.lanternIntensity * 0.9, kind: 'lantern' });
  }
  const hallPt = new THREE.PointLight(m0.hallGlowColor, m0.hallGlowIntensity, 18, 2);
  hallPt.name = 'mahaviraSanctuaryLight';
  hallPt.position.copy(built.anchors.hallSanctuary);
  hallPt.castShadow = false;
  scene.add(hallPt);
  practicals.push({ light: hallPt, base: m0.hallGlowIntensity, kind: 'hall' });

  // Sync shader snow uniforms with initial mood
  const _tmpCol = new THREE.Color();
  const syncSnowUniforms = (mood: ThunderclapMood) => {
    const m = ds.lighting[mood];
    THUNDERCLAP_SUN_DIR.value.set(m.sunDir[0], m.sunDir[1], m.sunDir[2]).normalize();
    if (mood === 'overcastSnow') {
      _tmpCol.set('#e6eef7');
      THUNDERCLAP_SNOW_LIT.value.set(_tmpCol.r, _tmpCol.g, _tmpCol.b);
      _tmpCol.set('#8ca6c6');
      THUNDERCLAP_SNOW_SHADOW.value.set(_tmpCol.r, _tmpCol.g, _tmpCol.b);
    } else {
      _tmpCol.set('#ffe7cf');
      THUNDERCLAP_SNOW_LIT.value.set(_tmpCol.r, _tmpCol.g, _tmpCol.b);
      _tmpCol.set('#6f8ab2');
      THUNDERCLAP_SNOW_SHADOW.value.set(_tmpCol.r, _tmpCol.g, _tmpCol.b);
    }
  };
  syncSnowUniforms(initialMood);

  // Q1 StaticShadowBaker: single-bake static directional shadows (0 shadow passes/frame steady state!)
  const shadows = createStaticShadowBaker(scene);

  const setMood = (mood: ThunderclapMood) => {
    const m = ds.lighting[mood];
    renderer.toneMappingExposure = m.exposure;
    applySkyMood(mood);
    scene.environment = bakeEnv(mood);
    scene.environmentIntensity = mood === 'overcastSnow' ? 0.72 : 0.62;

    const dir = new THREE.Vector3(m.sunDir[0], m.sunDir[1], m.sunDir[2]).normalize();
    sun.position.copy(dir).multiplyScalar(95).add(new THREE.Vector3(0, 0, -18));
    sun.color.set(m.sunColor);
    sun.intensity = m.sunIntensity;
    sun.updateMatrixWorld(true);

    hemi.color.set(m.hemiSky);
    hemi.groundColor.set(m.hemiGround);
    hemi.intensity = m.hemiIntensity;

    for (const p of practicals) {
      if (p.kind === 'lantern') {
        p.light.color.set(m.lanternColor);
        p.base = m.lanternIntensity;
        p.light.intensity = p.base;
      } else {
        p.light.color.set(m.hallGlowColor);
        p.base = m.hallGlowIntensity;
        p.light.intensity = p.base;
      }
    }

    syncSnowUniforms(mood);
    shadows.rebakeKey();
  };

  return { sky, sun, hemi, practicals, shadows, setMood };
}
