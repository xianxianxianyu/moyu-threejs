import * as THREE from 'three';
import { PMREMGenerator, type WebGPURenderer } from 'three/webgpu';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { ensureMaterialAttributes } from '@/materials/wukong7r/attributes';
import {
  buildThunderclapMaterial,
  getAllThunderclapRoles,
  THUNDERCLAP_RECIPES,
} from '@/materials/wukongThunderclap/recipes';

export interface LookdevSummary {
  recipes: number;
  lutBacked: number;
  normalWriteViolations: number;
  uniformRoughnessCount: number;
  cells: number;
}

/**
 * R4 Material LookDev Lab for `wukongThunderclap/*`:
 * Displays all 17 procedural TSL recipes on Sphere + Rounded Cube + Bevel Plate inside a neutral
 * alpine daylight studio, proving VolumeNoiseLUT backing, single-height bump, and non-uniform roughness.
 */
export function buildLookdevStudio(
  renderer: WebGPURenderer,
  W: number,
  H: number,
): {
  scene: THREE.Scene;
  camera: THREE.OrthographicCamera;
  overlay: HTMLElement;
  summary: LookdevSummary;
} {
  renderer.toneMapping = THREE.AgXToneMapping;
  renderer.toneMappingExposure = 1.1;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#232933');

  // Neutral studio IBL
  const pmrem = new PMREMGenerator(renderer);
  const envScene = new THREE.Scene();
  envScene.background = new THREE.Color('#c8d5e4');
  const keyPanel = new THREE.Mesh(
    new THREE.PlaneGeometry(8, 8),
    new THREE.MeshBasicMaterial({ color: 0xffffff, side: THREE.DoubleSide }),
  );
  keyPanel.position.set(-5, 6, 5);
  keyPanel.lookAt(0, 0, 0);
  envScene.add(keyPanel);
  scene.environment = pmrem.fromScene(envScene, 0.04).texture;
  scene.environmentIntensity = 0.85;

  const key = new THREE.DirectionalLight('#f4f7fc', 2.8);
  key.position.set(-6, 9, 8);
  const fill = new THREE.HemisphereLight('#bfd2e8', '#485260', 0.95);
  scene.add(key, fill);

  const roles = getAllThunderclapRoles();
  const cols = 5;
  const rows = Math.ceil(roles.length / cols);
  const cellW = 3.2;
  const cellH = 2.4;

  const sphereProto = new THREE.SphereGeometry(0.48, 32, 24);
  ensureMaterialAttributes(sphereProto, new THREE.Vector3(0, 1, 0));
  const boxProto = new RoundedBoxGeometry(0.76, 0.76, 0.76, 3, 0.06);
  ensureMaterialAttributes(boxProto, new THREE.Vector3(0, 1, 0));
  const plateProto = new RoundedBoxGeometry(0.78, 0.24, 0.78, 2, 0.03);
  ensureMaterialAttributes(plateProto, new THREE.Vector3(1, 0, 0));

  let lutBacked = 0;
  let normalWriteViolations = 0;
  let uniformRoughnessCount = 0;

  const overlay = document.createElement('div');
  overlay.style.cssText =
    'position:fixed;inset:0;pointer-events:none;font:600 12px/1.2 -apple-system,sans-serif;color:#eef4fa;';

  const totalW = cols * cellW;
  const totalH = rows * cellH;
  const aspect = W / H;
  const halfH = Math.max(totalH * 0.56, (totalW * 0.54) / aspect);
  const halfW = halfH * aspect;

  roles.forEach((role, idx) => {
    const c = idx % cols;
    const r = Math.floor(idx / cols);
    const cx = (c - (cols - 1) / 2) * cellW;
    const cy = ((rows - 1) / 2 - r) * cellH;

    const built = buildThunderclapMaterial(role);
    const meta = THUNDERCLAP_RECIPES[role];
    if (meta.lutBacked) lutBacked++;
    if (built.normalWrites > 1) normalWriteViolations++;
    if (meta.roughnessRange[1] <= meta.roughnessRange[0]) uniformRoughnessCount++;

    const grp = new THREE.Group();
    grp.position.set(cx, cy, 0);

    const sMesh = new THREE.Mesh(sphereProto, built.material);
    sMesh.position.set(-0.62, 0.14, 0);
    const bMesh = new THREE.Mesh(boxProto, built.material);
    bMesh.position.set(0.54, 0.14, 0);
    bMesh.rotation.set(0.32, 0.55, 0);
    const pMesh = new THREE.Mesh(plateProto, built.material);
    pMesh.position.set(0, -0.58, 0);
    pMesh.rotation.set(0.45, 0.25, 0);

    grp.add(sMesh, bMesh, pMesh);
    scene.add(grp);

    // Label projected to viewport CSS
    const px = ((cx + halfW) / (2 * halfW)) * 100;
    const py = ((halfH - (cy - 0.96)) / (2 * halfH)) * 100;
    const tag = document.createElement('div');
    tag.textContent = `${meta.id.replace('wukongThunderclap/', '')} [${meta.class}]`;
    tag.style.cssText = `position:absolute;left:${px.toFixed(2)}%;top:${py.toFixed(2)}%;transform:translate(-50%,-50%);background:rgba(12,16,24,0.72);padding:2px 7px;border-radius:4px;white-space:nowrap;`;
    overlay.appendChild(tag);
  });

  const camera = new THREE.OrthographicCamera(-halfW, halfW, halfH, -halfH, 0.1, 40);
  camera.position.set(0, 0, 12);
  camera.lookAt(0, 0, 0);

  return {
    scene,
    camera,
    overlay,
    summary: {
      recipes: roles.length,
      lutBacked,
      normalWriteViolations,
      uniformRoughnessCount,
      cells: roles.length,
    },
  };
}
