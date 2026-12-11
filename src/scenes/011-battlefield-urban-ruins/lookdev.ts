import * as THREE from 'three';
import type { WebGPURenderer } from 'three/webgpu';
import { ensureContactOcclusion, getVolumeNoiseLUT } from '@/runtime';
import { createBattlefieldMaterials } from '@/materials/battlefield11r/recipes';

function prepGeo(g: THREE.BufferGeometry, seedVal = 0.5): THREE.BufferGeometry {
  ensureContactOcclusion(g);
  const n = g.attributes.position.count;
  g.setAttribute('aSeed', new THREE.Float32BufferAttribute(new Float32Array(n).fill(seedVal), 1));
  return g;
}

/**
 * R4 Isolated Material LookDev Studio for `battlefield11r`:
 * Renders all 15 VolumeNoiseLUT + Q3 `photoreal-gritty` TSL recipes on Sphere + Rounded/Bevel Slab
 * triplets under neutral directional + cool fill + warm bounce studio lighting for AOV inspection.
 */
export async function renderLookdevLab(
  renderer: WebGPURenderer,
  width: number,
  height: number,
): Promise<{
  recipeCount: number;
  lutBakeMs: number;
  normalWritesMax: number;
  allNonUniformRoughness: boolean;
  recipes: Array<{ id: string; class: string; roughnessRange: [number, number]; lutBacked: boolean }>;
}> {
  const lutBakeMs = getVolumeNoiseLUT().bakeMs;
  const mats = createBattlefieldMaterials();
  const entries = Object.values(mats);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#202328');

  renderer.toneMapping = THREE.AgXToneMapping;
  renderer.toneMappingExposure = 1.1;

  // Neutral LookDev studio lighting (key + cool rim + soft hemisphere)
  const key = new THREE.DirectionalLight('#fff2dc', 3.0);
  key.position.set(14, 18, 16);
  scene.add(key);

  const fill = new THREE.DirectionalLight('#8da6c2', 1.15);
  fill.position.set(-14, 10, 10);
  scene.add(fill);

  const rim = new THREE.DirectionalLight('#ffd9a8', 0.85);
  rim.position.set(0, 12, -16);
  scene.add(rim);

  const hemi = new THREE.HemisphereLight('#d6d0c4', '#383430', 0.9);
  scene.add(hemi);

  // Neutral studio backdrop wall
  const backdrop = new THREE.Mesh(
    new THREE.PlaneGeometry(42, 26),
    new THREE.MeshStandardMaterial({ color: '#2b2e34', roughness: 0.92, metalness: 0 }),
  );
  backdrop.position.set(0, 0, -2.5);
  scene.add(backdrop);

  const cols = 5;
  const rows = Math.ceil(entries.length / cols);
  const cellW = 4.6;
  const cellH = 3.6;

  const sphereGeo = prepGeo(new THREE.SphereGeometry(0.68, 32, 24), 0.55);
  const cubeGeo = prepGeo(new THREE.BoxGeometry(1.12, 1.12, 1.12, 8, 8, 8), 0.45);
  const plateGeo = prepGeo(new THREE.BoxGeometry(1.05, 0.28, 1.05, 6, 2, 6), 0.62);

  let normalWritesMax = 0;
  let allNonUniformRoughness = true;

  entries.forEach((entry, idx) => {
    normalWritesMax = Math.max(normalWritesMax, entry.normalWrites);
    const [r0, r1] = entry.meta.roughnessRange;
    if (!(r1 > r0)) allNonUniformRoughness = false;

    const c = idx % cols;
    const r = Math.floor(idx / cols);
    const cx = (c - (cols - 1) * 0.5) * cellW;
    const cy = ((rows - 1) * 0.5 - r) * cellH;

    const cell = new THREE.Group();
    cell.position.set(cx, cy, 0);

    const sphere = new THREE.Mesh(sphereGeo, entry.material);
    sphere.position.set(-1.1, 0.2, 0);
    cell.add(sphere);

    const cube = new THREE.Mesh(cubeGeo, entry.material);
    cube.position.set(0.35, 0.15, 0);
    cube.rotation.set(0.32, 0.58, 0.08);
    cell.add(cube);

    const plate = new THREE.Mesh(plateGeo, entry.material);
    plate.position.set(1.55, -0.15, 0.2);
    plate.rotation.set(0.45, -0.35, 0.12);
    cell.add(plate);

    scene.add(cell);
  });

  const aspect = width / height;
  const frustumH = rows * cellH + 1.8;
  const frustumW = frustumH * aspect;
  const camera = new THREE.OrthographicCamera(
    -frustumW * 0.5,
    frustumW * 0.5,
    frustumH * 0.5,
    -frustumH * 0.5,
    0.1,
    100,
  );
  camera.position.set(0, 0, 18);
  camera.lookAt(0, 0, 0);

  await renderer.renderAsync(scene, camera);

  return {
    recipeCount: entries.length,
    lutBakeMs,
    normalWritesMax,
    allNonUniformRoughness,
    recipes: entries.map((e) => ({
      id: e.meta.id,
      class: e.meta.class,
      roughnessRange: e.meta.roughnessRange,
      lutBacked: e.meta.lutBacked,
    })),
  };
}
