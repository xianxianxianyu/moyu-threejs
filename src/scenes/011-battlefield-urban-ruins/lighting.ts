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

  const colTop = c3(isDusk ? '#324c78' : '#b2a898');
  const colMid = c3(isDusk ? '#6a4b44' : '#eadec8');
  const colBot = c3(isDusk ? '#2d2834' : '#5c544a');
  const colFire = c3(isDusk ? '#ff8428' : '#f49a40');

  const upBlend = pow(clamp(elev, 0, 1), float(0.6));
  const downBlend = pow(clamp(elev.negate(), 0, 1), float(0.55));
  let envCol = mix(colMid, colTop, upBlend);
  envCol = mix(envCol, colBot, downBlend);

  const fireDir = normalize(vec3(-0.42, 0.12, -0.9));
  const fireGlow = pow(max(dot(dir, fireDir), float(0)), float(4.0));
  envCol = envCol.add(colFire.mul(fireGlow.mul(isDusk ? 0.85 : 0.32)));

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
 * - Daylight Dust Siege: Warm golden-khaki directional sun casting crisp building shadows across the left curb
 *   while bathing the granular rubble bed & ochre facades in bright dusty sunlight; cool slate bounce fill
 *   preserves architectural detail on all shaded right-rear & left walls (zero pitch-black holes!)
 * - Dusk Firestorm: Cool twilight-indigo sky hemisphere + right-side cool bounce eliminating pure-black voids,
 *   contrasted against focused raking amber-orange conflagration firelight across rubble edges!
 * - Q1 `StaticShadowBaker` freezes shadows after startup/mood switch (`0` shadow passes/frame steady state!)
 */
export async function setupLighting(
  scene: THREE.Scene,
  renderer: WebGPURenderer,
  _built: BuiltBattlefieldScene,
  initialMood: BattlefieldMood = 'daylightDustSiege',
): Promise<BattlefieldLightRig> {
  renderer.toneMapping = THREE.AgXToneMapping;

  const sun = new THREE.DirectionalLight('#ffeed2', 3.65);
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

  // Cool atmospheric sky fill angled to lift both left & right shaded facades cleanly (kills black right void!)
  const fill = new THREE.DirectionalLight('#869eb5', 0.56);
  fill.name = 'battlefieldCoolFill';
  fill.position.set(-16, 20, 26);
  scene.add(fill);

  const hemi = new THREE.HemisphereLight('#ddd1bc', '#423c35', 0.78);
  hemi.name = 'battlefieldHemi';
  scene.add(hemi);

  // Practical burning roofline lights + focused raking corridor fire-rim (NO flat uniform orange wash!)
  const fireSpecs: Array<{ pos: [number, number, number]; dayW: number; duskW: number; dist: number }> = [
    { pos: [-12.4, 11.2, -23.5], dayW: 1.0, duskW: 1.25, dist: 50 },
    { pos: [-7.2, 10.2, -23.8], dayW: 0.72, duskW: 0.92, dist: 46 },
    { pos: [-2.6, 8.0, -24.5], dayW: 0.52, duskW: 0.72, dist: 42 },
    // Raking low-angle fire bounce from mid-left alley (creates warm amber rim vs cool indigo shadow on rubble!)
    { pos: [-3.4, 3.8, -8.5], dayW: 0.08, duskW: 0.42, dist: 32 },
    { pos: [-2.2, 2.8, 3.8], dayW: 0.04, duskW: 0.22, dist: 24 },
  ];
  const fireLights: THREE.PointLight[] = fireSpecs.map((fs, idx) => {
    const pl = new THREE.PointLight('#ff761a', 165 * fs.dayW, fs.dist, 2);
    pl.name = `rooftopFireLight_${idx}`;
    pl.position.set(...fs.pos);
    pl.userData.dayW = fs.dayW;
    pl.userData.duskW = fs.duskW;
    pl.castShadow = false;
    scene.add(pl);
    return pl;
  });

  const envDay = createProceduralEnvMap(renderer, 'daylightDustSiege');
  const envDusk = createProceduralEnvMap(renderer, 'duskFirestorm');
  const shadows = createStaticShadowBaker(scene);

  const sunDir = new THREE.Vector3();
  let currentMood: BattlefieldMood = initialMood;
  let baseFireIntensity = 165;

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
    scene.environmentIntensity = isDusk ? 0.72 : 0.62;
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
