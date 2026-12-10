import * as THREE from 'three';
import { PMREMGenerator, type WebGPURenderer } from 'three/webgpu';
import { SkyMesh } from 'three/addons/objects/SkyMesh.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { ensureMaterialAttributes } from '@/materials/wukong7r/attributes';
import {
  buildPurpleCloudMaterials,
  PURPLE_CLOUD_RECIPE_META,
  type PurpleCloudRecipeId,
} from '@/materials/wukongPurpleCloud/recipes';
import ds from '@/design-system/wukong-purple-cloud.json';

export interface LookdevSpecimenResult {
  recipe: PurpleCloudRecipeId;
  class: string;
  roughnessRange: [number, number];
  metalness: number;
  pass: boolean;
}

export const LOOKDEV_RECIPES: PurpleCloudRecipeId[] = [
  'courtyardEarth',
  'flagstone',
  'stoneCarved',
  'ancientBark',
  'daoistRoofTile',
  'darkPavilionTimber',
  'plasterWall',
  'antiqueBronze',
  'mountainCliff',
  'autumnCanopy',
  'autumnCanopyCrimson',
  'fallenLeaves',
  'pebbleRock',
  'courtyardPuddle',
  'fernFoliage',
  'lanternGlow',
];

/**
 * R4 Isolated Material LookDev Studio:
 * Displays every `wukongPurpleCloud/*` procedural TSL recipe on a 4×4 calibrated studio grid
 * (each cell holds a sphere + rounded cube + bevel swatch plate under neutral Preetham IBL + sun key).
 */
export async function buildLookdevStudio(
  renderer: WebGPURenderer,
): Promise<{ scene: THREE.Scene; camera: THREE.PerspectiveCamera; results: LookdevSpecimenResult[] }> {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#23262b');
  renderer.toneMapping = THREE.AgXToneMapping;
  renderer.toneMappingExposure = 1.15;

  // Neutral studio IBL from Preetham sky
  const sky = new SkyMesh();
  sky.scale.setScalar(1000);
  sky.turbidity.value = 5.0;
  sky.rayleigh.value = 1.4;
  sky.sunPosition.value.setFromSphericalCoords(1, THREE.MathUtils.degToRad(62), THREE.MathUtils.degToRad(-125));
  sky.showSunDisc.value = 0;
  const envScene = new THREE.Scene();
  envScene.add(sky);
  const pmrem = new PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(envScene, 0.03).texture;
  scene.environmentIntensity = 0.9;
  pmrem.dispose();

  const key = new THREE.DirectionalLight('#ffe4ba', 3.4);
  key.position.set(-8, 12, 10);
  key.castShadow = true;
  key.shadow.mapSize.set(2048, 2048);
  Object.assign(key.shadow.camera, { left: -12, right: 12, top: 12, bottom: -12, near: 1, far: 40 });
  scene.add(key);

  const fill = new THREE.HemisphereLight('#b8cbe0', '#4a3d30', 0.65);
  scene.add(fill);

  // Calibrated dark-grey backdrop plane
  const backdrop = new THREE.Mesh(
    new THREE.PlaneGeometry(24, 18),
    new THREE.MeshStandardMaterial({ color: '#2b2f35', roughness: 0.92, metalness: 0 }),
  );
  backdrop.position.set(0, 0, -1.2);
  backdrop.receiveShadow = true;
  scene.add(backdrop);

  const mats = buildPurpleCloudMaterials({ lookdevOpaque: true });

  const sphereGeo = new THREE.SphereGeometry(0.46, 36, 24);
  ensureMaterialAttributes(sphereGeo, new THREE.Vector3(0, 1, 0));
  const cubeGeo = new RoundedBoxGeometry(0.62, 0.62, 0.62, 3, 0.07);
  ensureMaterialAttributes(cubeGeo, new THREE.Vector3(1, 0, 0));
  const plateGeo = new RoundedBoxGeometry(1.42, 0.14, 0.54, 2, 0.025);
  ensureMaterialAttributes(plateGeo, new THREE.Vector3(1, 0, 0));

  const cols = 4;
  const spacingX = 2.65;
  const spacingY = 2.05;
  const results: LookdevSpecimenResult[] = [];

  LOOKDEV_RECIPES.forEach((id, idx) => {
    const colIdx = idx % cols;
    const rowIdx = Math.floor(idx / cols);
    const cx = (colIdx - (cols - 1) / 2) * spacingX;
    const cy = ((Math.ceil(LOOKDEV_RECIPES.length / cols) - 1) / 2 - rowIdx) * spacingY;

    const mat = mats[id];
    const cell = new THREE.Group();
    cell.position.set(cx, cy, 0);

    const sp = new THREE.Mesh(sphereGeo, mat);
    sp.position.set(-0.36, 0.14, 0);
    sp.castShadow = true;
    sp.receiveShadow = true;
    cell.add(sp);

    const cb = new THREE.Mesh(cubeGeo, mat);
    cb.position.set(0.44, 0.08, 0.04);
    cb.rotation.set(0.28, -0.48, 0.12);
    cb.castShadow = true;
    cb.receiveShadow = true;
    cell.add(cb);

    const pl = new THREE.Mesh(plateGeo, mat);
    pl.position.set(0.04, -0.44, 0.18);
    pl.rotation.x = 0.25;
    pl.receiveShadow = true;
    cell.add(pl);

    scene.add(cell);

    const meta = PURPLE_CLOUD_RECIPE_META[id];
    const nonDegenerate = meta.roughnessRange[1] > meta.roughnessRange[0];
    const boundsOk =
      meta.class === 'metal'
        ? meta.metalness >= ds.physicalBounds.bronze.metalness[0]
        : meta.metalness <= 0.05;
    results.push({
      recipe: id,
      class: meta.class,
      roughnessRange: meta.roughnessRange,
      metalness: meta.metalness,
      pass: nonDegenerate && boundsOk && (mat.userData.normalWrites ?? 1) === 1,
    });
  });

  const camera = new THREE.PerspectiveCamera(34, 16 / 9, 0.1, 100);
  camera.position.set(0, 0.1, 15.8);
  camera.lookAt(0, 0, 0);
  return { scene, camera, results };
}
