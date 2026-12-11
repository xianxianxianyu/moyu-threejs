import * as THREE from 'three';
import type { WebGPURenderer } from 'three/webgpu';
import {
  AutomotiveStudioIBL,
  createStaticShadowBaker,
  type LoadedHdriEntry,
  type StaticShadowBakerHandle,
} from '@/runtime';
import studioHdriUrl from '@/assets/hdri/studio_small_09_1k.hdr?url';
import type { LightingRigId } from './brief';

export interface ActiveLightVectors {
  readonly keyDir: THREE.Vector3;
  readonly keyColor: THREE.Color;
  readonly rimDir: THREE.Vector3;
  readonly rimColor: THREE.Color;
}

export interface CharacterLightingHandle {
  readonly ibl: AutomotiveStudioIBL;
  readonly studioHdri: LoadedHdriEntry;
  readonly keyLight: THREE.DirectionalLight;
  readonly fillLight: THREE.DirectionalLight;
  readonly rimLight: THREE.SpotLight;
  readonly shadowBaker: StaticShadowBakerHandle;
  setRig(rig: LightingRigId): ActiveLightVectors;
  getVectors(): ActiveLightVectors;
  rebakeShadow(): void;
  dispose(): void;
}

interface RigRecipe {
  readonly envIntensity: number;
  readonly envRotY: number;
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
  readonly hairKickerPos: readonly [number, number, number];
  readonly hairKickerColor: string;
  readonly hairKickerIntensity: number;
  readonly hemiSky: string;
  readonly hemiGround: string;
  readonly hemiIntensity: number;
}

const RIG_RECIPES: Readonly<Record<LightingRigId, RigRecipe>> = {
  // Classic Leica 85mm 45° Rembrandt 3/4 portrait: sculpted side-high warm key + deep cool shadow fill + golden rim!
  rembrandt: {
    envIntensity: 0.34,
    envRotY: 0.58,
    exposure: 0.94,
    keyPos: [-1.58, 1.32, 0.72],
    keyColor: '#ffe7c8',
    keyIntensity: 2.75,
    fillPos: [1.65, 0.48, 0.78],
    fillColor: '#6c8ab8',
    fillIntensity: 0.22,
    rimPos: [1.22, 0.86, -1.22],
    rimColor: '#ffb464',
    rimIntensity: 4.6,
    hairKickerPos: [-1.18, 1.18, -1.16],
    hairKickerColor: '#ffd4a6',
    hairKickerIntensity: 1.85,
    hemiSky: '#586a84',
    hemiGround: '#0e0a09',
    hemiIntensity: 0.08,
  },
  // Backlit SSS Stress: strong rear-flank warm rim drives ear/nostril blood-orange translucency & glowing hair halo!
  backlit: {
    envIntensity: 0.36,
    envRotY: 1.15,
    exposure: 0.98,
    keyPos: [-1.15, 0.95, 1.15],
    keyColor: '#ffe2be',
    keyIntensity: 1.45,
    fillPos: [1.45, 0.55, 0.95],
    fillColor: '#6d8bb8',
    fillIntensity: 0.28,
    rimPos: [-0.45, 0.68, -1.35],
    rimColor: '#ff963c',
    rimIntensity: 6.2,
    hairKickerPos: [0.95, 0.95, -1.25],
    hairKickerColor: '#ffae5a',
    hairKickerIntensity: 3.8,
    hemiSky: '#566882',
    hemiGround: '#100908',
    hemiIntensity: 0.10,
  },
  // Cool Studio Softbox: clean neutral 5600K commercial beauty softbox key with crisp white cornea catchlights!
  softbox: {
    envIntensity: 0.72,
    envRotY: 0.18,
    exposure: 0.95,
    keyPos: [0.95, 1.38, 1.32],
    keyColor: '#f6f8ff',
    keyIntensity: 2.45,
    fillPos: [-1.45, 0.75, 1.05],
    fillColor: '#9eb8de',
    fillIntensity: 0.62,
    rimPos: [-1.10, 1.05, -1.20],
    rimColor: '#d4e8ff',
    rimIntensity: 2.8,
    hairKickerPos: [1.10, 1.12, -1.15],
    hairKickerColor: '#e8f2ff',
    hairKickerIntensity: 1.6,
    hemiSky: '#8ca2c4',
    hemiGround: '#12141a',
    hemiIntensity: 0.16,
  },
};

/**
 * 3-Point Photographic Portrait Studio Lighting Rig for `016-character-optics-lab`.
 * Uses Q1 `AutomotiveStudioIBL` (CC0 Poly Haven `studio_small_09_1k.hdr`) + Q1 `StaticShadowBaker`
 * with tight 2048² 0.8mm-texel facial shadows (`0` shadow passes/frame in steady state!).
 */
export async function setupCharacterLighting(
  scene: THREE.Scene,
  renderer: WebGPURenderer,
  initialRig: LightingRigId = 'rembrandt',
): Promise<CharacterLightingHandle> {
  renderer.toneMapping = THREE.AgXToneMapping;
  renderer.toneMappingExposure = 1.04;

  const ibl = new AutomotiveStudioIBL(renderer);
  const studioHdri = await ibl.load('studio_small_09', studioHdriUrl, {
    groundBounceAttenuation: 0.28,
  });

  // 1. Primary Shadow-Casting Portrait Key Light (tight [-0.95, 0.95]m frustum -> sub-mm shadow fidelity!)
  const keyLight = new THREE.DirectionalLight('#ffedd6', 2.85);
  keyLight.target.position.set(0, 0.34, 0.02);
  keyLight.castShadow = true;
  keyLight.shadow.mapSize.set(2048, 2048);
  keyLight.shadow.camera.near = 0.25;
  keyLight.shadow.camera.far = 5.5;
  keyLight.shadow.camera.left = -0.95;
  keyLight.shadow.camera.right = 0.95;
  keyLight.shadow.camera.top = 0.95;
  keyLight.shadow.camera.bottom = -0.95;
  keyLight.shadow.bias = -0.00025;
  keyLight.shadow.normalBias = 0.0045;
  scene.add(keyLight);
  scene.add(keyLight.target);

  // 2. Cool Slate Fill Light
  const fillLight = new THREE.DirectionalLight('#9eb8dc', 0.72);
  fillLight.target.position.set(0, 0.34, 0.0);
  fillLight.castShadow = false;
  scene.add(fillLight);
  scene.add(fillLight.target);

  // 3. Crisp Focused Studio Backlit Rim SpotLight (illuminates bust ear SSS & hair halo WITHOUT washing out the dark backdrop!)
  const rimLight = new THREE.SpotLight('#ffc280', 18.0, 3.6, 0.62, 0.72, 1.4);
  rimLight.target.position.set(0, 0.38, 0.0);
  rimLight.castShadow = false;
  scene.add(rimLight);
  scene.add(rimLight.target);

  // 4. Secondary Opposite Focused Hair & Pauldron Rim Kicker SpotLight
  const hairKicker = new THREE.SpotLight('#ffe0ba', 9.0, 3.6, 0.65, 0.75, 1.4);
  hairKicker.target.position.set(0, 0.38, 0.0);
  hairKicker.castShadow = false;
  scene.add(hairKicker);
  scene.add(hairKicker.target);

  // 5. Subtle Gallery Ambient Bounce Hemisphere
  const hemiLight = new THREE.HemisphereLight('#a8bcd6', '#1a1513', 0.22);
  scene.add(hemiLight);

  // Soft dark-gallery separation light behind the pedestal (restrained so dark charcoal mood stays dramatic!)
  const backdropGlow = new THREE.PointLight('#ff9a52', 0.32, 3.2, 2.0);
  backdropGlow.position.set(0.0, 0.35, -1.55);
  scene.add(backdropGlow);

  const shadowBaker = createStaticShadowBaker(scene);

  const vectors: ActiveLightVectors = {
    keyDir: new THREE.Vector3(),
    keyColor: new THREE.Color(),
    rimDir: new THREE.Vector3(),
    rimColor: new THREE.Color(),
  };

  const applyRig = (rig: LightingRigId): ActiveLightVectors => {
    const r = RIG_RECIPES[rig];
    ibl.apply(scene, studioHdri, {
      environmentIntensity: r.envIntensity,
      rotationY: r.envRotY,
      asBackground: false,
    });
    scene.background = new THREE.Color('#090b0f');
    scene.fog = new THREE.FogExp2('#0a0c11', 0.085);

    keyLight.position.set(...r.keyPos);
    keyLight.color.set(r.keyColor);
    keyLight.intensity = r.keyIntensity;

    fillLight.position.set(...r.fillPos);
    fillLight.color.set(r.fillColor);
    fillLight.intensity = r.fillIntensity;

    rimLight.position.set(...r.rimPos);
    rimLight.color.set(r.rimColor);
    rimLight.intensity = r.rimIntensity * 4.2;

    hairKicker.position.set(...r.hairKickerPos);
    hairKicker.color.set(r.hairKickerColor);
    hairKicker.intensity = r.hairKickerIntensity * 4.0;

    hemiLight.color.set(r.hemiSky);
    hemiLight.groundColor.set(r.hemiGround);
    hemiLight.intensity = r.hemiIntensity;

    backdropGlow.color.set(rig === 'softbox' ? '#6c92c4' : '#d87a38');
    backdropGlow.intensity = rig === 'backlit' ? 0.45 : 0.24;

    renderer.toneMappingExposure = r.exposure;

    // Update normalized world-space light vectors for Q3 Skin SSS, Hair Anisotropy & Cloth Sheen!
    vectors.keyDir.set(...r.keyPos).sub(keyLight.target.position).normalize();
    vectors.keyColor.set(r.keyColor).multiplyScalar(Math.min(1.25, r.keyIntensity * 0.42));
    vectors.rimDir.set(...r.rimPos).sub(rimLight.target.position).normalize();
    vectors.rimColor.set(r.rimColor).multiplyScalar(Math.min(1.55, r.rimIntensity * 0.34));

    shadowBaker.rebakeAll();
    return vectors;
  };

  applyRig(initialRig);

  return {
    ibl,
    studioHdri,
    keyLight,
    fillLight,
    rimLight,
    shadowBaker,
    setRig: applyRig,
    getVectors: () => vectors,
    rebakeShadow() {
      shadowBaker.rebakeKey();
    },
    dispose() {
      ibl.dispose();
    },
  };
}
