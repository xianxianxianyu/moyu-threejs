import * as THREE from 'three';
import { MeshBasicNodeMaterial, PMREMGenerator, type WebGPURenderer } from 'three/webgpu';
import { vec3 } from 'three/tsl';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import ds from '../../design-system/wukong-7r.json';
import { buildMaterial, lintRecipe, RECIPE_IDS, type LintResult } from '../../materials/wukong7r/recipes';
import { ensureMaterialAttributes } from '../../materials/wukong7r/attributes';
import { createTwilightSky } from './scene';

export type LookdevLight = 'twilight' | 'warm';
export type Aov = 'albedo' | 'roughness' | 'metalness';
export interface LookdevCell { id: string; rect: [number, number, number, number] }
export interface LookdevInfo { size: [number, number]; cells: LookdevCell[]; lint: LintResult[] }

const COLS = 5, CELL_W = 3.4, CELL_H = 2.7;
const DOUBLE_SIDED: Record<string, true> = { 'wukong7r/foliage-dark': true, 'wukong7r/tattered-silk': true };

/**
 * R4 LookDev lab: every wukong7r recipe on sphere + beveled cube + beveled tilted plane,
 * lit by the calibrated twilight IBL + neutral studio fill + warm accent (or the warm,
 * lantern-dominant variant). `aov` swaps every material for an unlit view of exactly the
 * albedo / roughness / metalness node that feeds its BSDF, over a magenta key background.
 */
export function buildLookdev(renderer: WebGPURenderer, scene: THREE.Scene, camera: THREE.OrthographicCamera, light: LookdevLight, aov: Aov | null, size: [number, number]): LookdevInfo {
  const rows = Math.ceil(RECIPE_IDS.length / COLS);
  const W = COLS * CELL_W + 0.4, H = W * (size[1] / size[0]);
  Object.assign(camera, { left: -W / 2, right: W / 2, top: H / 2, bottom: -H / 2, near: 0.1, far: 100 });
  camera.position.set(0, 4.2, 22);
  camera.lookAt(0, 0, 0);
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld(true);

  const sphere = ensureMaterialAttributes(new THREE.SphereGeometry(0.46, 96, 64));
  const cube = ensureMaterialAttributes(new RoundedBoxGeometry(0.78, 0.78, 0.78, 6, 0.08), new THREE.Vector3(1, 0, 0));
  const plane = ensureMaterialAttributes(new RoundedBoxGeometry(1.0, 0.07, 1.0, 4, 0.03), new THREE.Vector3(1, 0, 0));
  // demo contact occlusion: each shape's lower 40 % reads as sitting on a surface, so crevice-driven layers
  // (grime, verdigris, moss creep, soil skirts) are visible in the lab exactly as they behave in the scene
  for (const g of [sphere, cube, plane]) {
    g.computeBoundingBox();
    const { min, max } = g.boundingBox!;
    const pos = g.attributes.position as THREE.BufferAttribute, occ = g.attributes.aOcc as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) occ.setX(i, THREE.MathUtils.lerp(0.15, 1, THREE.MathUtils.smoothstep((pos.getY(i) - min.y) / (max.y - min.y), 0, 0.4)));
  }
  const cells: LookdevCell[] = [];
  const toPx = (v: THREE.Vector3) => { const p = v.clone().project(camera); return [(p.x * 0.5 + 0.5) * size[0], (1 - (p.y * 0.5 + 0.5)) * size[1]]; };

  RECIPE_IDS.forEach((id, i) => {
    const col = i % COLS, row = Math.floor(i / COLS);
    const cx = (col - (COLS - 1) / 2) * CELL_W, cy = ((rows - 1) / 2 - row) * CELL_H + 0.25;
    const side = DOUBLE_SIDED[id] ? THREE.DoubleSide : THREE.FrontSide;
    const bm = buildMaterial(id, { side });
    const mat = aov ? new MeshBasicNodeMaterial({ side }) : bm.material;
    if (mat instanceof MeshBasicNodeMaterial) mat.colorNode = aov === 'albedo' ? bm.albedo : aov === 'roughness' ? vec3(bm.roughness) : vec3(bm.metalness);
    const group = new THREE.Group();
    const s = new THREE.Mesh(sphere, mat); s.position.set(cx - 1.08, cy + 0.12, 0);
    const c = new THREE.Mesh(cube, mat); c.position.set(cx, cy + 0.1, 0); c.rotation.set(0.42, 0.62, 0);
    const p = new THREE.Mesh(plane, mat); p.position.set(cx + 1.1, cy - 0.05, 0.2); p.rotation.set(0.38, -0.35, 0);
    group.add(s, c, p);
    scene.add(group);
    group.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(group);
    const corners = [0, 1, 2, 3, 4, 5, 6, 7].map((k) => toPx(new THREE.Vector3(k & 1 ? box.max.x : box.min.x, k & 2 ? box.max.y : box.min.y, k & 4 ? box.max.z : box.min.z)));
    const xs = corners.map((q) => q[0]), ys = corners.map((q) => q[1]);
    cells.push({ id, rect: [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)].map(Math.round) as [number, number, number, number] });
  });

  if (aov) {
    scene.background = new THREE.Color(1, 0, 1);
    renderer.toneMapping = THREE.NoToneMapping;
  } else {
    // studio IBL = calibrated twilight sky + one large neutral softbox card (gives metals and gloss a readable highlight)
    const { sky } = createTwilightSky(renderer);
    const studio = new THREE.Scene();
    const card = new THREE.Mesh(new THREE.PlaneGeometry(60, 30), new MeshBasicNodeMaterial({ color: new THREE.Color(1, 0.97, 0.92).multiplyScalar(2.2), side: THREE.DoubleSide }));
    card.position.set(-30, 45, 60);
    card.lookAt(0, 0, 0);
    studio.add(sky, card);
    scene.environment = new PMREMGenerator(renderer).fromScene(studio, 0.03).texture;
    scene.background = new THREE.Color(0x2a2d31);
    renderer.toneMapping = THREE.AgXToneMapping;
    renderer.toneMappingExposure = ds.lighting.exposure;
    const warm = light === 'warm';
    scene.environmentIntensity = warm ? 0.45 : 1.0;
    const fill = new THREE.DirectionalLight(0xffffff, warm ? 0.35 : 2.6);
    fill.position.set(-6, 8, 12);
    const accent = new THREE.DirectionalLight(ds.lighting.lanternFire.color, warm ? 3.2 : 0.9);
    accent.position.set(9, 1.5, warm ? 8 : -4);
    scene.add(fill, accent);
  }
  return { size, cells, lint: RECIPE_IDS.map(lintRecipe) };
}

/** Crisp DOM labels under each cell (captured with the page screenshot). */
export function addLabels(info: LookdevInfo) {
  for (const c of info.cells) {
    const el = document.createElement('div');
    el.textContent = c.id;
    Object.assign(el.style, { position: 'absolute', left: `${(c.rect[0] + c.rect[2]) / 2}px`, top: `${c.rect[3] + 6}px`, transform: 'translateX(-50%)', color: '#e8e4da', font: '600 17px -apple-system, Helvetica, sans-serif', letterSpacing: '0.02em', textShadow: '0 1px 2px #000', pointerEvents: 'none', whiteSpace: 'nowrap' });
    document.body.appendChild(el);
  }
}
