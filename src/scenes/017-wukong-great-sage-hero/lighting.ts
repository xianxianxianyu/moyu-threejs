import * as THREE from 'three';
import type { WebGPURenderer } from 'three/webgpu';
import {
  AutomotiveStudioIBL,
  createStaticShadowBaker,
  type LoadedHdriEntry,
  type StaticShadowBakerHandle,
} from '@/runtime';
import studioHdriUrl from '@/assets/hdri/studio_small_09_1k.hdr?url';
import sunsetHdriUrl from '@/assets/hdri/qwantani_sunset_puresky_1k.hdr?url';
import type { LightingEnvId } from './brief';

export interface ActiveHeroLightVectors {
  readonly keyDir: THREE.Vector3;
  readonly keyColor: THREE.Color;
  readonly rimDir: THREE.Vector3;
  readonly rimColor: THREE.Color;
}

export interface GreatSageLightingHandle {
  readonly ibl: AutomotiveStudioIBL;
  readonly keyLight: THREE.DirectionalLight;
  readonly fillLight: THREE.DirectionalLight;
  readonly rimLight: THREE.SpotLight;
  readonly shadowBaker: StaticShadowBakerHandle;
  setEnv(env: LightingEnvId): ActiveHeroLightVectors;
  getVectors(): ActiveHeroLightVectors;
  rebakeShadow(): void;
  dispose(): void;
}

interface EnvRecipe {
  readonly hdriId: 'studio' | 'dawn';
  readonly envIntensity: number;
  readonly envRotY: number;
  readonly asBackground: boolean;
  readonly bgColor: string;
  readonly fogColor: string;
  readonly fogDensity: number;
  readonly exposure: number;
  readonly keyPos: readonly [number, number, number];
  readonly keyColor: string;
  readonly keyIntensity: number;
  readonly fillPos: readonly [number, number, number];
  readonly fillColor: string;
  readonly fillIntensity: number;
  readonly rimPos: readonly [number, number, number];
  readonly rimColor: string;
  readonly rimIntensity: number;
  readonly kickerPos: readonly [number, number, number];
  readonly kickerColor: string;
  readonly kickerIntensity: number;
  readonly hemiSky: string;
  readonly hemiGround: string;
  readonly hemiIntensity: number;
  readonly shrineGlowColor: string;
  readonly shrineGlowIntensity: number;
}

const ENV_RECIPES: Readonly<Record<LightingEnvId, EnvRecipe>> = {
  // Moody dark brutalist temple studio + sculpted warm-gold rim separating armor, fur & crimson cape!
  'shrine-studio': {
    hdriId: 'studio',
    envIntensity: 0.44,
    envRotY: 0.48,
    asBackground: false,
    bgColor: '#07080b',
    fogColor: '#08090d',
    fogDensity: 0.068,
    exposure: 0.94,
    keyPos: [-2.65, 3.15, 2.25],
    keyColor: '#ffe7c6',
    keyIntensity: 2.75,
    fillPos: [2.80, 1.55, 1.95],
    fillColor: '#6280ad',
    fillIntensity: 0.36,
    rimPos: [2.05, 2.55, -2.50],
    rimColor: '#ffa242',
    rimIntensity: 36.0,
    kickerPos: [-2.15, 2.45, -2.30],
    kickerColor: '#ffce8a',
    kickerIntensity: 20.0,
    hemiSky: '#506486',
    hemiGround: '#140c08',
    hemiIntensity: 0.14,
    shrineGlowColor: '#e87e28',
    shrineGlowIntensity: 1.4,
  },
  // Dramatic golden-hour Thunderclap Dawn backlit rim making fur cards, phoenix plumes, gold scales & eyes blaze!
  'thunderclap-dawn': {
    hdriId: 'dawn',
    envIntensity: 0.62,
    envRotY: 2.35,
    asBackground: false,
    bgColor: '#130c08',
    fogColor: '#130c08',
    fogDensity: 0.072,
    exposure: 0.94,
    keyPos: [-2.20, 2.60, 2.50],
    keyColor: '#ffd49c',
    keyIntensity: 2.20,
    fillPos: [2.50, 1.65, 1.80],
    fillColor: '#5c78a6',
    fillIntensity: 0.40,
    rimPos: [-0.85, 2.15, -3.10],
    rimColor: '#ff8422',
    rimIntensity: 52.0,
    kickerPos: [2.10, 2.65, -2.45],
    kickerColor: '#ffb658',
    kickerIntensity: 30.0,
    hemiSky: '#8c725c',
    hemiGround: '#160c06',
    hemiIntensity: 0.18,
    shrineGlowColor: '#ff7e20',
    shrineGlowIntensity: 2.2,
  },
};

/**
 * Dual Museum Lighting Rig (`Shrine Studio` + `Thunderclap Dawn`) for `017-wukong-great-sage-hero`.
 * Reuses Q1 `AutomotiveStudioIBL` (CC0 Poly Haven HDRIs, offline data-URI safe) + Q1 `StaticShadowBaker`.
 */
export async function setupGreatSageLighting(
  scene: THREE.Scene,
  renderer: WebGPURenderer,
  initialEnv: LightingEnvId = 'shrine-studio',
): Promise<GreatSageLightingHandle> {
  renderer.toneMapping = THREE.AgXToneMapping;
  renderer.toneMappingExposure = 1.02;

  const ibl = new AutomotiveStudioIBL(renderer);
  const [studioHdri, dawnHdri]: [LoadedHdriEntry, LoadedHdriEntry] = await Promise.all([
    ibl.load('shrine_studio_09', studioHdriUrl, { groundBounceAttenuation: 0.25 }),
    ibl.load('thunderclap_dawn', sunsetHdriUrl, { groundBounceAttenuation: 0.22, horizonRibbonBoost: 0.28 }),
  ]);

  // 1. Primary Shadow-Casting Key Light (tight [-1.85, 1.85]m frustum covering full 1.80m hero + plumes + Jingubang!)
  const keyLight = new THREE.DirectionalLight('#ffebd0', 2.95);
  keyLight.target.position.set(0, 1.15, 0.0);
  keyLight.castShadow = true;
  keyLight.shadow.mapSize.set(2048, 2048);
  keyLight.shadow.camera.near = 0.5;
  keyLight.shadow.camera.far = 11.0;
  keyLight.shadow.camera.left = -1.95;
  keyLight.shadow.camera.right = 1.95;
  keyLight.shadow.camera.top = 2.05;
  keyLight.shadow.camera.bottom = -1.65;
  keyLight.shadow.bias = -0.0003;
  keyLight.shadow.normalBias = 0.012;
  scene.add(keyLight);
  scene.add(keyLight.target);

  // 2. Cool Slate Shadow-Side Fill Light
  const fillLight = new THREE.DirectionalLight('#7696c4', 0.48);
  fillLight.target.position.set(0, 1.15, 0);
  fillLight.castShadow = false;
  scene.add(fillLight);
  scene.add(fillLight.target);

  // 3. Dramatic Warm-Gold Backlit Rim SpotLight (lights fur fringe, plumes, gold scales & silk cape edges!)
  const rimLight = new THREE.SpotLight('#ffa84a', 32.0, 9.5, 0.72, 0.76, 1.35);
  rimLight.target.position.set(0, 1.38, 0.0);
  rimLight.castShadow = false;
  scene.add(rimLight);
  scene.add(rimLight.target);

  // 4. Opposite Sculpted Gold Armor & Plume Kicker SpotLight
  const kickerLight = new THREE.SpotLight('#ffd496', 18.0, 9.5, 0.75, 0.78, 1.35);
  kickerLight.target.position.set(0, 1.42, 0.0);
  kickerLight.castShadow = false;
  scene.add(kickerLight);
  scene.add(kickerLight.target);

  // 5. Gallery Hemisphere Ambient Bounce
  const hemiLight = new THREE.HemisphereLight('#687ca0', '#1a110b', 0.18);
  scene.add(hemiLight);

  // 6. Subtle Warm Incense/Shrine Pedestal Separation Glow
  const shrineGlow = new THREE.PointLight('#e87e28', 1.6, 5.2, 1.8);
  shrineGlow.position.set(0.0, 0.95, -2.15);
  scene.add(shrineGlow);

  const shadowBaker = createStaticShadowBaker(scene);

  const vectors: ActiveHeroLightVectors = {
    keyDir: new THREE.Vector3(),
    keyColor: new THREE.Color(),
    rimDir: new THREE.Vector3(),
    rimColor: new THREE.Color(),
  };

  const applyEnv = (env: LightingEnvId): ActiveHeroLightVectors => {
    const r = ENV_RECIPES[env];
    const hdri = r.hdriId === 'dawn' ? dawnHdri : studioHdri;

    ibl.apply(scene, hdri, {
      environmentIntensity: r.envIntensity,
      rotationY: r.envRotY,
      asBackground: r.asBackground,
      backgroundBlurriness: r.asBackground ? 0.72 : 0.0,
      backgroundIntensity: r.asBackground ? 0.11 : 1.0,
    });
    if (!r.asBackground) {
      scene.background = new THREE.Color(r.bgColor);
    }
    scene.fog = new THREE.FogExp2(r.fogColor, r.fogDensity);

    keyLight.position.set(...r.keyPos);
    keyLight.color.set(r.keyColor);
    keyLight.intensity = r.keyIntensity;

    fillLight.position.set(...r.fillPos);
    fillLight.color.set(r.fillColor);
    fillLight.intensity = r.fillIntensity;

    rimLight.position.set(...r.rimPos);
    rimLight.color.set(r.rimColor);
    rimLight.intensity = r.rimIntensity;

    kickerLight.position.set(...r.kickerPos);
    kickerLight.color.set(r.kickerColor);
    kickerLight.intensity = r.kickerIntensity;

    hemiLight.color.set(r.hemiSky);
    hemiLight.groundColor.set(r.hemiGround);
    hemiLight.intensity = r.hemiIntensity;

    shrineGlow.color.set(r.shrineGlowColor);
    shrineGlow.intensity = r.shrineGlowIntensity;

    renderer.toneMappingExposure = r.exposure;

    vectors.keyDir.set(...r.keyPos).sub(keyLight.target.position).normalize();
    vectors.keyColor.set(r.keyColor).multiplyScalar(Math.min(1.25, r.keyIntensity * 0.42));
    vectors.rimDir.set(...r.rimPos).sub(rimLight.target.position).normalize();
    vectors.rimColor.set(r.rimColor).multiplyScalar(env === 'thunderclap-dawn' ? 1.55 : 1.15);

    shadowBaker.rebakeAll();
    return vectors;
  };

  applyEnv(initialEnv);

  return {
    ibl,
    keyLight,
    fillLight,
    rimLight,
    shadowBaker,
    setEnv: applyEnv,
    getVectors: () => vectors,
    rebakeShadow() {
      shadowBaker.rebakeKey();
    },
    dispose() {
      ibl.dispose();
    },
  };
}
