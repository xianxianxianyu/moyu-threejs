import * as THREE from 'three';
import { MeshBasicNodeMaterial, PMREMGenerator, type WebGPURenderer } from 'three/webgpu';
import { clamp, dot, float, max, mix, normalize, positionLocal, pow, vec3 } from 'three/tsl';
import ds from '@/design-system/battlefield-urban-ruins.json';
import { createStaticShadowBaker, type StaticShadowBakerHandle } from '@/runtime';
import { BATTLEFIELD_MOOD_MIX } from '@/materials/battlefield11r/recipes';
import type { BuiltBattlefieldScene } from './scene';

export type BattlefieldMood = 'daylightDustSiege' | 'duskFirestorm';

export interface BattlefieldLightRig {
  mood: BattlefieldMood;
  sun: THREE.DirectionalLight;
  fill: THREE.DirectionalLight;
  hemi: THREE.HemisphereLight;
  fireLights: THREE.PointLight[];
  shadows: StaticShadowBakerHandle;
  sunDir: THREE.Vector3;
  setMood(m: BattlefieldMood): void;
  updateFireFlicker(t: number): void;
  dispose(): void;
}

const c3 = (hex: string) => {
  const c = new THREE.Color(hex);
  return vec3(c.r, c.g, c.b);
};

/**
 * Dual-backend WebGPU + WebGL2 safe offline PMREM environment map using `PMREMGenerator`
 * and `MeshBasicNodeMaterial` from `'three/webgpu'` (zero ShaderMaterial warnings/errors!).
 */
function createProceduralEnvMap(renderer: WebGPURenderer, mood: BattlefieldMood): THREE.Texture {
  const pmrem = new PMREMGenerator(renderer);
  const envScene = new THREE.Scene();

  const isDusk = mood === 'duskFirestorm';
  const dir = normalize(positionLocal);
  const elev = dir.y;

  const colTop = c3(isDusk ? '#263858' : '#a89f90');
  const colMid = c3(isDusk ? '#68453c' : '#e2d5be');
  const colBot = c3(isDusk ? '#30211c' : '#5e564c');
  const colFire = c3(isDusk ? '#ff8428' : '#f49a40');

  const upBlend = pow(clamp(elev, 0, 1), float(0.6));
  const downBlend = pow(clamp(elev.negate(), 0, 1), float(0.55));
  let envCol = mix(colMid, colTop, upBlend);
  envCol = mix(envCol, colBot, downBlend);

  const fireDir = normalize(vec3(-0.42, 0.12, -0.9));
  const fireGlow = pow(max(dot(dir, fireDir), float(0)), float(4.0));
  envCol = envCol.add(colFire.mul(fireGlow.mul(isDusk ? 0.95 : 0.35)));

  const skyGeo = new THREE.SphereGeometry(20, 24, 16);
  const skyMat = new MeshBasicNodeMaterial({ side: THREE.BackSide });
  skyMat.colorNode = envCol;
  envScene.add(new THREE.Mesh(skyGeo, skyMat));

  const rt = pmrem.fromScene(envScene, 0.04);
  skyGeo.dispose();
  skyMat.dispose();
  pmrem.dispose();
  return rt.texture;
}

/**
 * R3/R7 Physical Lighting Rig for `011-battlefield-urban-ruins`:
 * - Directional sun from upper-left-front casting crisp building shadows across the left street curb
 *   while bathing the center-right rubble carpet & ochre ruined facades in warm dusty sunlight
 * - Cool slate alley fill + hemisphere sky/ground bounce keeping shadows rich & legible (0 crushed black)
 * - Physically decaying (decay = 2) practical fire lights along the burning left roofline + warm
 *   corridor fire-bounce point lights (intensified during Dusk Firestorm!)
 * - Q1 `StaticShadowBaker` freezes shadows after startup/mood switch (`0` shadow passes/frame steady state!)
 */
export async function setupLighting(
  scene: THREE.Scene,
  renderer: WebGPURenderer,
  _built: BuiltBattlefieldScene,
  initialMood: BattlefieldMood = 'daylightDustSiege',
): Promise<BattlefieldLightRig> {
  renderer.toneMapping = THREE.AgXToneMapping;

  const sun = new THREE.DirectionalLight('#fff1d8', 3.85);
  sun.name = 'battlefieldSunKey';
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.camera.near = 6;
  sun.shadow.camera.far = 140;
  sun.shadow.camera.left = -28;
  sun.shadow.camera.right = 28;
  sun.shadow.camera.top = 28;
  sun.shadow.camera.bottom = -28;
  sun.shadow.bias = -0.00045;
  sun.shadow.normalBias = 0.035;
  sun.target.position.set(0, 1.5, -4);
  scene.add(sun);
  scene.add(sun.target);

  // Cool atmospheric sky fill from upper-right-rear so shadowed walls read cool slate-grey, never black
  const fill = new THREE.DirectionalLight('#8fa5ba', 0.96);
  fill.name = 'battlefieldCoolFill';
  fill.position.set(24, 18, 22);
  scene.add(fill);

  const hemi = new THREE.HemisphereLight('#dcd2c0', '#524c44', 1.38);
  hemi.name = 'battlefieldHemi';
  scene.add(hemi);

  // Practical blazing fire lights along the burning left roofline + mid-corridor conflagration bounce (decay = 2)
  const fireSpecs: Array<{ pos: [number, number, number]; dayW: number; duskW: number; dist: number }> = [
    { pos: [-11.8, 10.8, -21.2], dayW: 1.0, duskW: 1.15, dist: 48 },
    { pos: [-6.2, 10.0, -21.0], dayW: 0.78, duskW: 0.95, dist: 46 },
    { pos: [-2.4, 7.8, -22.5], dayW: 0.62, duskW: 0.85, dist: 44 },
    // Mid-corridor & foreground warm firelight bounce off smoke canopy (subtle in Day, dramatic in Dusk!)
    { pos: [-0.8, 5.4, -6.5], dayW: 0.12, duskW: 0.62, dist: 34 },
    { pos: [0.4, 4.2, 6.2], dayW: 0.06, duskW: 0.42, dist: 28 },
  ];
  const fireLights: THREE.PointLight[] = fireSpecs.map((fs, idx) => {
    const pl = new THREE.PointLight('#ff7a1e', 180 * fs.dayW, fs.dist, 2);
    pl.name = `rooftopFireLight_${idx}`;
    pl.position.set(...fs.pos);
    pl.userData.dayW = fs.dayW;
    pl.userData.duskW = fs.duskW;
    pl.castShadow = false;
    scene.add(pl);
    return pl;
  });

  // Pre-bake offline WebGPU/WebGL2 PMREM IBL for both moods (0 console errors!)
  const envDay = createProceduralEnvMap(renderer, 'daylightDustSiege');
  const envDusk = createProceduralEnvMap(renderer, 'duskFirestorm');

  const shadows = createStaticShadowBaker(scene);

  const sunDir = new THREE.Vector3();
  let currentMood: BattlefieldMood = initialMood;
  let baseFireIntensity = 185;

  const applyMood = (m: BattlefieldMood) => {
    currentMood = m;
    const isDusk = m === 'duskFirestorm';
    const cfg = ds.lighting[m];
    renderer.toneMappingExposure = cfg.exposure;
    sun.position.set(...(cfg.sunPos as [number, number, number]));
    sun.color.set(cfg.sunColor);
    sun.intensity = cfg.sunIntensity;
    sunDir.set(...(cfg.sunDir as [number, number, number])).normalize();

    fill.color.set(cfg.fillColor);
    fill.intensity = cfg.fillIntensity;
    hemi.color.set(cfg.hemiSky);
    hemi.groundColor.set(cfg.hemiGround);
    hemi.intensity = cfg.hemiIntensity;

    baseFireIntensity = cfg.fireIntensity;
    for (const pl of fireLights) {
      const w = isDusk ? (pl.userData.duskW as number) : (pl.userData.dayW as number);
      pl.color.set(cfg.fireColor);
      pl.intensity = cfg.fireIntensity * w;
    }

    scene.fog = new THREE.FogExp2(cfg.fogColor, cfg.fogDensity);
    scene.environment = isDusk ? envDusk : envDay;
    scene.environmentIntensity = isDusk ? 0.56 : 0.58;
    BATTLEFIELD_MOOD_MIX.value = isDusk ? 1.0 : 0.0;
    shadows.rebakeAll();
  };

  applyMood(initialMood);

  return {
    get mood() {
      return currentMood;
    },
    sun,
    fill,
    hemi,
    fireLights,
    shadows,
    sunDir,
    setMood: applyMood,
    updateFireFlicker(t: number) {
      const isDusk = currentMood === 'duskFirestorm';
      for (let i = 0; i < fireLights.length; i++) {
        const pl = fireLights[i];
        const w = isDusk ? (pl.userData.duskW as number) : (pl.userData.dayW as number);
        const flick =
          0.88 +
          0.09 * Math.sin(t * 7.3 + i * 2.1) +
          0.06 * Math.sin(t * 14.9 + i * 4.3);
        pl.intensity = baseFireIntensity * w * flick;
      }
    },
    dispose() {
      envDay.dispose();
      envDusk.dispose();
    },
  };
}
