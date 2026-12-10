import * as THREE from 'three';
import { MeshBasicNodeMaterial, MeshStandardNodeMaterial, PMREMGenerator, type WebGPURenderer } from 'three/webgpu';
import { SkyMesh } from 'three/addons/objects/SkyMesh.js';
import ds from '../../design-system/wukong-tiger.json';
import type { BuiltTigerScene, Round } from './layout';

export type TigerMood = 'noon' | 'dusk';

type MoodLightSpec = (typeof ds.lighting)['noon'];

export interface TigerLightRig {
  sky: SkyMesh | null;
  sun: THREE.DirectionalLight | null;
  hemi: THREE.HemisphereLight | null;
  flickerLights: Array<{ light: THREE.PointLight; base: number }>;
  setMood(mood: TigerMood): void;
}

function configureSky(sky: SkyMesh, S: MoodLightSpec['sky']): void {
  sky.turbidity.value = S.turbidity;
  sky.rayleigh.value = S.rayleigh;
  sky.mieCoefficient.value = S.mieCoefficient;
  sky.mieDirectionalG.value = S.mieDirectionalG;
  sky.sunPosition.value.setFromSphericalCoords(
    1,
    THREE.MathUtils.degToRad(90 - S.sunElevationDeg),
    THREE.MathUtils.degToRad(S.sunAzimuthDeg),
  );
}

function bakeSkyEnv(renderer: WebGPURenderer, sky: SkyMesh, S: MoodLightSpec['sky']): THREE.Texture {
  const groundDisc = new THREE.Mesh(
    new THREE.CircleGeometry(1500, 48).rotateX(-Math.PI / 2),
    new MeshBasicNodeMaterial({ color: S.iblGround }),
  );
  groundDisc.position.y = -2;
  const parent = sky.parent;
  const envScene = new THREE.Scene();
  envScene.add(sky, groundDisc);
  sky.showSunDisc.value = 0;
  const env = new PMREMGenerator(renderer).fromScene(envScene, 0.025).texture;
  envScene.remove(sky);
  parent?.add(sky);
  return env;
}

/** R3 Neutral Matte Clay Override (`#9a9a9a`, roughness `0.78`, metalness `0`). */
export function applyNeutralClayOverride(root: THREE.Object3D): void {
  const o = ds.lighting.neutralOverride;
  const front = new MeshStandardNodeMaterial({ color: o.color, roughness: o.roughness, metalness: o.metalness });
  front.name = 'R3/neutral-clay-front';
  const dbl = new MeshStandardNodeMaterial({
    color: o.color,
    roughness: o.roughness,
    metalness: o.metalness,
    side: THREE.DoubleSide,
  });
  dbl.name = 'R3/neutral-clay-double';

  root.traverse((obj) => {
    const m = obj as THREE.Mesh;
    if (!m.isMesh || obj.userData.isSky || m.userData.role === 'altarGold') return;
    m.material = (m.material as THREE.Material).side === THREE.DoubleSide ? dbl : front;
  });
}

/**
 * R3–R7 Physical Lighting Rig & Preetham Desert Sky (`SkyMesh` -> PMREM IBL).
 * Supports instant `Scorching Dust Noon` <-> `Blood Dusk` switching (pre-baked PMREM caches).
 */
export async function setupTigerLighting(
  round: Round,
  scene: THREE.Scene,
  renderer: WebGPURenderer,
  built: BuiltTigerScene | null,
  initialMood: TigerMood = 'noon',
): Promise<TigerLightRig> {
  renderer.toneMapping = THREE.AgXToneMapping;

  if (round === 'r1' || round === 'r2') {
    renderer.toneMappingExposure = 1.05;
    scene.background = new THREE.Color(round === 'r1' ? '#b8b3aa' : ds.palette.dominant60.skyHorizon);
    const hemi = new THREE.HemisphereLight('#f0dfc8', '#5c4b3b', 1.45);
    const sun = new THREE.DirectionalLight('#fff2df', 2.0);
    sun.position.set(22, 28, 18);
    sun.target.position.set(0, 3, -10);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    Object.assign(sun.shadow.camera, { left: -32, right: 32, top: 32, bottom: -32, near: 1, far: 120 });
    sun.shadow.bias = -0.0005;
    sun.shadow.normalBias = 0.03;
    scene.add(hemi, sun, sun.target);
    return { sky: null, sun, hemi, flickerLights: [], setMood: () => {} };
  }

  const sky = new SkyMesh();
  sky.name = 'tigerSkyDome';
  sky.scale.setScalar(1800);
  sky.cloudCoverage.value = 0.28;
  sky.userData.isSky = true;
  sky.material.allowOverride = false;
  sky.material.fog = false;

  // Pre-bake PMREM environments for both moods so live toggling has 0 stall
  configureSky(sky, ds.lighting.dusk.sky);
  const envDusk = bakeSkyEnv(renderer, sky, ds.lighting.dusk.sky);
  configureSky(sky, ds.lighting.noon.sky);
  const envNoon = bakeSkyEnv(renderer, sky, ds.lighting.noon.sky);
  scene.add(sky);

  const target = new THREE.Vector3(0, 3.0, -9.5);
  const sun = new THREE.DirectionalLight(ds.lighting.noon.sun.color, ds.lighting.noon.sun.intensity);
  sun.name = 'tigerKeySun';
  sun.castShadow = true;
  sun.shadow.mapSize.set(ds.lighting.noon.sun.shadowMapSize, ds.lighting.noon.sun.shadowMapSize);
  const b = ds.lighting.noon.sun.shadowBounds;
  Object.assign(sun.shadow.camera, { left: -b, right: b, top: b, bottom: -b, near: 2, far: 130 });
  sun.shadow.bias = ds.lighting.noon.sun.shadowBias;
  sun.shadow.normalBias = ds.lighting.noon.sun.shadowNormalBias;
  sun.target.position.copy(target);
  scene.add(sun, sun.target);

  const hemi = new THREE.HemisphereLight(ds.lighting.noon.hemi.sky, ds.lighting.noon.hemi.ground, ds.lighting.noon.hemi.intensity);
  scene.add(hemi);

  // Practical physically-decaying lights: Blazing Golden Chest Altar + Stair Spill + Braziers + Blood Pool Bounce
  const altarPos = built?.altarAnchor ?? new THREE.Vector3(0, 5.7, -11.4);
  const altarKey = new THREE.PointLight(ds.lighting.noon.altarKey.color, ds.lighting.noon.altarKey.intensity, ds.lighting.noon.altarKey.distance, ds.lighting.noon.altarKey.decay);
  altarKey.position.set(altarPos.x, altarPos.y + 0.3, altarPos.z + 1.45);
  scene.add(altarKey);

  const altarFill = new THREE.PointLight(ds.lighting.noon.altarFill.color, ds.lighting.noon.altarFill.intensity, ds.lighting.noon.altarFill.distance, ds.lighting.noon.altarFill.decay);
  altarFill.position.set(0, 3.3, -8.1);
  scene.add(altarFill);

  const bloodBounce = new THREE.PointLight(ds.lighting.noon.bloodBounce.color, ds.lighting.noon.bloodBounce.intensity, ds.lighting.noon.bloodBounce.distance, ds.lighting.noon.bloodBounce.decay);
  bloodBounce.position.set(0, 0.85, -3.2);
  scene.add(bloodBounce);

  const flickerLights: Array<{ light: THREE.PointLight; base: number }> = [
    { light: altarKey, base: ds.lighting.noon.altarKey.intensity },
    { light: altarFill, base: ds.lighting.noon.altarFill.intensity },
  ];

  const applyMood = (mood: TigerMood) => {
    const M: MoodLightSpec = ds.lighting[mood];
    renderer.toneMappingExposure = round === 'r3' ? M.exposure * 0.92 : M.exposure;
    configureSky(sky, M.sky);
    sky.showSunDisc.value = 0;
    scene.environment = mood === 'noon' ? envNoon : envDusk;
    scene.environmentIntensity = M.sky.envIntensity;

    sun.color.set(M.sun.color);
    sun.intensity = M.sun.intensity;
    const dir = new THREE.Vector3(...(M.sun.dirFrom as [number, number, number])).normalize();
    sun.position.copy(target).addScaledVector(dir, 58);

    hemi.color.set(M.hemi.sky);
    hemi.groundColor.set(M.hemi.ground);
    hemi.intensity = M.hemi.intensity;

    altarKey.color.set(M.altarKey.color);
    altarKey.intensity = M.altarKey.intensity;
    altarFill.color.set(M.altarFill.color);
    altarFill.intensity = M.altarFill.intensity;
    bloodBounce.color.set(M.bloodBounce.color);
    bloodBounce.intensity = M.bloodBounce.intensity;

    flickerLights[0].base = M.altarKey.intensity;
    flickerLights[1].base = M.altarFill.intensity;
  };

  applyMood(initialMood);

  return {
    sky,
    sun,
    hemi,
    flickerLights,
    setMood: applyMood,
  };
}
