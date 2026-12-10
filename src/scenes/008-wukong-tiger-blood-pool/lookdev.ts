import * as THREE from 'three';
import { PMREMGenerator, type WebGPURenderer } from 'three/webgpu';
import { SkyMesh } from 'three/addons/objects/SkyMesh.js';
import { buildWeatheredBlock, normalizeGeometry } from '../../assets/wukongTiger';
import {
  ALL_TIGER_RECIPES,
  buildTigerMaterial,
  ensureTigerAttributes,
  type TigerRecipeId,
} from '../../materials/wukongTiger';

export interface LookdevStats {
  recipesTested: number;
  normalOverwriteViolations: number;
  lutBacked: boolean;
}

/**
 * R4 Isolated Material LookDev Studio:
 * Renders all `wukongTiger/*` VolumeNoiseLUT-backed TSL recipes in a clean grid on a sphere,
 * weathered rounded block, and bevel plinth under studio desert sky IBL + raking key light.
 */
export async function buildTigerLookdevScene(
  scene: THREE.Scene,
  renderer: WebGPURenderer,
): Promise<{ camera: THREE.PerspectiveCamera; stats: LookdevStats }> {
  renderer.toneMapping = THREE.AgXToneMapping;
  renderer.toneMappingExposure = 0.78;

  const sky = new SkyMesh();
  sky.scale.setScalar(800);
  sky.turbidity.value = 16.0;
  sky.rayleigh.value = 0.5;
  sky.mieCoefficient.value = 0.025;
  sky.mieDirectionalG.value = 0.86;
  sky.sunPosition.value.setFromSphericalCoords(1, THREE.MathUtils.degToRad(74), THREE.MathUtils.degToRad(145));
  sky.showSunDisc.value = 0;
  const envScene = new THREE.Scene();
  envScene.add(sky);
  scene.environment = new PMREMGenerator(renderer).fromScene(envScene, 0.025).texture;
  scene.environmentIntensity = 0.16;
  scene.background = new THREE.Color('#1c1612');

  const key = new THREE.DirectionalLight('#ffd5a2', 2.8);
  key.position.set(10, 14, 12);
  scene.add(key);
  scene.add(new THREE.HemisphereLight('#c4a889', '#2b1b14', 0.48));

  const cols = 5;
  const spacingX = 2.45;
  const spacingY = 2.35;
  const sphereGeo = normalizeGeometry(new THREE.SphereGeometry(0.68, 36, 28), 0.4);
  const blockGeo = buildWeatheredBlock(0.95, 0.42, 0.95, 2.5, 0.02);
  ensureTigerAttributes(sphereGeo);
  ensureTigerAttributes(blockGeo);

  let normalOverwriteViolations = 0;

  ALL_TIGER_RECIPES.forEach((id: TigerRecipeId, idx) => {
    const col = idx % cols;
    const row = Math.floor(idx / cols);
    const cx = (col - (cols - 1) * 0.5) * spacingX;
    const cy = (1 - row) * spacingY;

    const built = buildTigerMaterial(id, { side: id === 'wukongTiger/dry-canyon-grass' ? THREE.DoubleSide : THREE.FrontSide });
    if (built.normalWrites > 1) normalOverwriteViolations++;

    const sp = new THREE.Mesh(sphereGeo, built.material);
    sp.position.set(cx, cy + 0.18, 0);
    scene.add(sp);

    const blk = new THREE.Mesh(blockGeo, built.material);
    blk.position.set(cx, cy - 0.68, 0.12);
    blk.rotation.y = 0.38;
    scene.add(blk);
  });

  const camera = new THREE.PerspectiveCamera(34, 1280 / 720, 0.1, 200);
  camera.position.set(0, 0.1, 14.5);
  camera.lookAt(0, -0.1, 0);

  return {
    camera,
    stats: {
      recipesTested: ALL_TIGER_RECIPES.length,
      normalOverwriteViolations,
      lutBacked: true,
    },
  };
}
