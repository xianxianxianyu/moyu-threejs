import * as THREE from 'three/webgpu';
import { vec3 } from 'three/tsl';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import ds from '@/design-system/vice-7r.json';
import { slotSpec } from '@/assets/vice7r';
import type { Slot } from '@/assets/vice7r';
import { buildRecipe } from '@/materials/vice7r/recipes';
import type { BuiltMaterial } from '@/materials/vice7r/recipes';
import { twilightSky, dirFrom } from './lighting';

export type LookdevVariant = 'studio' | 'neon' | 'rough';

/** One LookDev cell: a design-system slot rendered through its vice7r recipe (optionally with param overrides). */
interface CellSpec { slot: Slot; label: string; params?: Record<string, number> }

const CELLS: CellSpec[] = [
  { slot: 'stucco_coral', label: 'stucco-pastel · coral' }, { slot: 'stucco_mint', label: 'stucco-pastel · mint' },
  { slot: 'stucco_butter', label: 'stucco-pastel · lemon' }, { slot: 'stucco_lavender', label: 'stucco-pastel · lilac' },
  { slot: 'asphalt', label: 'asphalt-wet' }, { slot: 'puddle', label: 'asphalt-wet · puddle' },
  { slot: 'concrete', label: 'terrazzo-sidewalk' },
  { slot: 'paint_yellow', label: 'road-paint · yellow' }, { slot: 'curb', label: 'concrete-curb' },
  { slot: 'coral_stone', label: 'coral-keystone' }, { slot: 'glass', label: 'storefront-glass' },
  { slot: 'glass_block', label: 'storefront-glass · glass block' }, { slot: 'emit_window', label: 'interior-room · lit' },
  { slot: 'interior_dark', label: 'interior-room · dim' },
  { slot: 'neon_pink', label: 'neon-tube · pink' }, { slot: 'neon_cyan', label: 'neon-tube · cyan' },
  { slot: 'headlight', label: 'lamp-emitter · headlamp' }, { slot: 'car_paint_pearl', label: 'car-paint · pearl cream' },
  { slot: 'car_paint_red', label: 'car-paint · cherry' }, { slot: 'chrome', label: 'chrome' },
  { slot: 'aluminum', label: 'brushed-aluminum' }, { slot: 'rubber', label: 'tire-rubber' },
  { slot: 'pole_paint', label: 'painted-cast-iron' }, { slot: 'umbrella_coral', label: 'canvas-umbrella (damp border)' },
  { slot: 'palm_trunk', label: 'palm-bark · coconut' }, { slot: 'palm_frond', label: 'palm-frond' },
  { slot: 'lawn', label: 'park-lawn' }, { slot: 'wood_bar', label: 'painted-dielectric · wood' },
];

const COLS = 7, ROWS = 4, CELL_W = 3.66, CELL_H = 3.6;

export interface LookdevCell { label: string; slot: Slot; recipe: string; rect: [number, number, number, number]; layers: string[]; normalWrites: number }
export interface Lookdev { scene: THREE.Scene; camera: THREE.OrthographicCamera; cells: LookdevCell[]; built: BuiltMaterial[]; overlay: HTMLElement }

/** 28-cell LookDev sheet (7x4): every vice7r recipe on sphere, rounded cube and bevelled plate, HTML labels. */
export function buildLookdev(variant: LookdevVariant, renderer: THREE.WebGPURenderer, W: number, H: number): Lookdev {
  const scene = new THREE.Scene();
  const sunDir = dirFrom(ds.lighting.blueHourV2.sun.azimuthDeg, 20);
  const camera = new THREE.OrthographicCamera(-(COLS * CELL_W) / 2, (COLS * CELL_W) / 2, (ROWS * CELL_H) / 2, -(ROWS * CELL_H) / 2, 0.1, 100);
  camera.position.set(0, 7.2, 30);
  camera.lookAt(0, 7.2, 0);
  camera.updateMatrixWorld(true);
  const pm = new THREE.PMREMGenerator(renderer);
  if (variant === 'neon') {
    const envScene = new THREE.Scene();
    const sky = twilightSky();
    sky.scale.setScalar(900);
    envScene.add(sky);
    scene.environment = pm.fromScene(envScene, 0, 1, 2000).texture;
    scene.background = new THREE.Color('#0b1230');
  } else if (variant === 'studio') {
    scene.environment = pm.fromScene(new RoomEnvironment(), 0.03).texture;
    scene.environmentIntensity = 0.8;
    scene.background = new THREE.Color('#25272b');
  } else {
    scene.background = new THREE.Color('#000000');
  }
  const sphere = new THREE.SphereGeometry(0.58, 64, 40);
  const cube = new RoundedBoxGeometry(0.98, 0.98, 0.98, 4, 0.13);
  const plate = new RoundedBoxGeometry(1.12, 0.13, 1.12, 3, 0.05);
  const cells: LookdevCell[] = [];
  const built: BuiltMaterial[] = [];
  const overlay = document.createElement('div');
  Object.assign(overlay.style, { position: 'absolute', left: '0', top: '0', width: `${W}px`, height: `${H}px`, pointerEvents: 'none', font: '600 21px/1.2 -apple-system, Helvetica, Arial, sans-serif', color: variant === 'rough' ? '#888' : '#ece8df' });
  CELLS.forEach((c, i) => {
    const col = i % COLS, row = Math.floor(i / COLS);
    const cx = -(COLS * CELL_W) / 2 + CELL_W * (col + 0.5);
    const cy = ROWS * CELL_H - CELL_H * (row + 0.5) + 0.2;
    const s = slotSpec(c.slot);
    const params = { ...(s.params ?? {}), ...(c.params ?? {}), ...(c.slot.startsWith('umbrella') ? { dampY: cy - 0.1 } : {}) };
    const b = buildRecipe(s.recipe, { albedo: s.albedo, emissive: s.emissive, intensity: s.intensity, params }, { sunDir });
    built.push(b);
    const mat: THREE.Material = variant === 'rough' ? Object.assign(new THREE.MeshBasicNodeMaterial(), { colorNode: vec3(b.roughness, b.roughness, b.roughness), side: b.material.side }) : b.material;
    const meshes = [
      new THREE.Mesh(sphere, mat),
      new THREE.Mesh(cube, mat),
      new THREE.Mesh(plate, mat),
    ];
    meshes[0].position.set(cx - 1.2, cy, 0);
    meshes[1].position.set(cx, cy, 0);
    meshes[1].rotation.set(0.42, 0.62, 0);
    meshes[2].position.set(cx + 1.2, cy, 0);
    meshes[2].rotation.set(1.05, 0.0, 0.35);
    const box = new THREE.Box3();
    for (const m of meshes) { scene.add(m); m.updateMatrixWorld(true); box.expandByObject(m); }
    const a = box.min.clone().project(camera), z = box.max.clone().project(camera);
    const rect: [number, number, number, number] = [Math.round(((a.x + 1) / 2) * W), Math.round(((1 - z.y) / 2) * H), Math.round(((z.x + 1) / 2) * W), Math.round(((1 - a.y) / 2) * H)];
    cells.push({ label: c.label, slot: c.slot, recipe: s.recipe, rect, layers: b.layers, normalWrites: b.normalWrites });
    const lab = document.createElement('div');
    lab.textContent = c.label;
    Object.assign(lab.style, { position: 'absolute', left: `${((cx - CELL_W / 2 + 0.12) / (COLS * CELL_W) + 0.5) * W}px`, top: `${rect[3] + 18}px`, width: `${(CELL_W / (COLS * CELL_W)) * W - 16}px`, textAlign: 'center', whiteSpace: 'nowrap' });
    overlay.appendChild(lab);
  });
  if (variant !== 'rough') {
    const key = new THREE.DirectionalLight(variant === 'neon' ? '#ffd2b0' : '#ffffff', variant === 'neon' ? 1.2 : 2.4);
    key.position.set(-6, 14, 12);
    scene.add(key);
    if (variant === 'neon') {
      for (let r = 0; r < ROWS; r++) {
        const y = ROWS * CELL_H - CELL_H * (r + 0.5) + 0.9;
        const warm = new THREE.PointLight('#ffa757', 30, 0, 2);
        warm.position.set(-7, y, 2.2);
        const pink = new THREE.PointLight('#ff2d9b', 22, 0, 2);
        pink.position.set(3, y, 2.0);
        const cyan = new THREE.PointLight('#22e8ff', 18, 0, 2);
        cyan.position.set(10, y, 2.0);
        scene.add(warm, pink, cyan);
      }
    } else {
      const fill = new THREE.DirectionalLight('#cfd8ff', 0.6);
      fill.position.set(10, 4, 8);
      scene.add(fill);
    }
  }
  return { scene, camera, cells, built, overlay };
}
