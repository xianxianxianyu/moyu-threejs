import * as THREE from 'three/webgpu';
import { Parts, M, rng, tags, stampAsset, tubeAlong, flipFaces, DEG, LightAnchor } from './kit';
import { MaterialLibrary } from './materials';

export const CAFE_VERSION = '2.0.0';

const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

/** Bent-aluminium bistro chair, seat front facing +x, origin on the floor. 0.44 w x 0.84 h x 0.5 d. */
function chairParts(): Parts {
  const p = new Parts(), r = 0.011;
  for (const z of [-0.2, 0.2]) {
    p.geo('aluminum', tubeAlong([V(0.2, 0, z), V(0.2, 0.44, z), V(-0.17, 0.45, z)], r, 6));
    p.geo('aluminum', tubeAlong([V(-0.21, 0, z), V(-0.19, 0.45, z), V(-0.23, 0.78, z), V(-0.25, 0.84, z * 0.85)], r, 6));
    p.geo('aluminum', tubeAlong([V(0.2, 0.14, z), V(-0.205, 0.14, z)], r * 0.8, 6));
  }
  const back = [V(-0.25, 0.84, -0.17), V(-0.29, 0.845, 0), V(-0.25, 0.84, 0.17)];
  p.geo('aluminum', tubeAlong(back, r, 6));
  for (const y of [0.62, 0.72]) p.geo('aluminum', tubeAlong([V(-0.215, y, -0.2), V(-0.25, y, 0), V(-0.215, y, 0.2)], 0.018, 6));
  for (let k = 0; k < 5; k++) {
    const x = -0.15 + k * 0.077;
    p.bx('aluminum', x - 0.03, x + 0.03, 0.44, 0.455, -0.2, 0.2, 0.006);
  }
  p.geo('aluminum', tubeAlong([V(0.2, 0.14, -0.2), V(0.2, 0.14, 0.2)], r * 0.8, 6));
  return p;
}

/** Pedestal bistro table, 0.6 m top at 0.74 m. */
function tableParts(): Parts {
  const p = new Parts();
  for (let k = 0; k < 4; k++) p.bx('aluminum', 0, 0.26, 0, 0.03, -0.025, 0.025, 0.01, M(0, 0, 0, 0, k * 90 * DEG + 45 * DEG, 0));
  p.cy('aluminum', 0.045, 0, 0.06, 0, 0, { seg: 16 });
  p.cy('aluminum', 0.028, 0.06, 0.715, 0, 0, { seg: 12 });
  p.cy('table_top', 0.3, 0.715, 0.74, 0, 0, { seg: 32 });
  p.geo('aluminum', new THREE.TorusGeometry(0.3, 0.012, 6, 40), M(0, 0.727, 0, Math.PI / 2, 0, 0));
  return p;
}

/** Octagonal market umbrella through the table centre. Pole base on the floor. */
function umbrellaParts(slot: 'umbrella_cream' | 'umbrella_coral'): Parts {
  const p = new Parts(), R = 1.35;
  p.cy('aluminum', 0.018, 0, 2.6, 0, 0, { seg: 8 });
  p.cy('aluminum', 0.2, 0, 0.04, 0, 0, { seg: 20 });
  const cone = new THREE.CylinderGeometry(0.06, R, 0.42, 8, 1, true);
  p.geo(slot, cone.clone(), M(0, 2.29, 0));
  p.geo(slot, flipFaces(cone), M(0, 2.289, 0));
  const val = new THREE.CylinderGeometry(R, R, 0.16, 8, 1, true);
  p.geo(slot, val.clone(), M(0, 2.0, 0));
  p.geo(slot, flipFaces(val), M(0, 2.0, 0));
  for (let k = 0; k < 8; k++) {
    const a = (k / 8) * Math.PI * 2 + Math.PI / 8;
    const c = Math.cos(a) * R * 0.98, s = Math.sin(a) * R * 0.98;
    p.geo('aluminum', tubeAlong([V(0, 2.48, 0), V(c, 2.07, s)], 0.008, 4));
    p.geo('aluminum', tubeAlong([V(0, 1.75, 0), V(c * 0.45, 2.27, s * 0.45)], 0.006, 4));
  }
  p.geo('aluminum', new THREE.SphereGeometry(0.04, 10, 8), M(0, 2.6, 0));
  return p;
}

function lampParts(): Parts {
  const p = new Parts();
  p.cy('aluminum', 0.05, 0.74, 0.755, 0, 0, { seg: 16 });
  p.cy('table_lamp', 0.042, 0.755, 0.86, 0, 0, { seg: 16 });
  p.cy('aluminum', 0.052, 0.86, 0.9, 0, 0, { rTop: 0.02, seg: 16 });
  return p;
}

function planterParts(seed: number, dims: { x: number; y: number; z: number }): Parts {
  const p = new Parts(), rand = rng(seed);
  p.bx('planter', -dims.x / 2, dims.x / 2, 0, dims.y * 0.62, -dims.z / 2, dims.z / 2, 0.04);
  p.bx('trim_white', -dims.x / 2 - 0.02, dims.x / 2 + 0.02, dims.y * 0.62, dims.y * 0.62 + 0.04, -dims.z / 2 - 0.02, dims.z / 2 + 0.02, 0.015);
  for (let k = 0; k < 5; k++) {
    const x = -dims.x / 2 + 0.3 + (k * (dims.x - 0.6)) / 4;
    p.geo('foliage', new THREE.IcosahedronGeometry(0.24 + rand() * 0.06, 1), M(x, dims.y * 0.66 + 0.06, 0, 0, rand() * 6, 0, 1, 0.75, 0.8));
  }
  return p;
}

function menuBoardParts(): Parts {
  const p = new Parts(), a = 17 * DEG, h = 1.0;
  for (const s of [-1, 1]) {
    // panel feet at z = +/- h tan(a), leaning inward so the tops meet at the hinge
    const m = M(0, 0, s * h * Math.tan(a), -s * a, 0, 0);
    p.bx('wood_bar', -0.275, 0.275, 0, h / Math.cos(a), -0.012, 0.012, 0.01, m);
    p.bx('menu_board', -0.23, 0.23, 0.08, h - 0.08, s * 0.013 - 0.002, s * 0.013 + 0.002, 0, m);
    // chalk lettering: a heading bar and ragged menu lines
    const zc = s * 0.0152;
    p.bx('trim_white', -0.16, 0.16, h - 0.2, h - 0.15, zc - 0.0008, zc + 0.0008, 0, m);
    for (let k = 0; k < 7; k++) {
      const w = 0.1 + ((k * 37) % 11) / 60;
      p.bx('trim_white', -0.19, -0.19 + w, h - 0.3 - k * 0.075, h - 0.285 - k * 0.075, zc - 0.0008, zc + 0.0008, 0, m);
      p.bx('trim_white', 0.12, 0.19, h - 0.3 - k * 0.075, h - 0.285 - k * 0.075, zc - 0.0008, zc + 0.0008, 0, m);
    }
  }
  return p;
}

export interface TerraceParams { id: string; rowsX: number[]; tablesZ: number[]; umbrellaRowX: number; planters: { x: number; z: number }[]; menuBoard: { x: number; z: number }; seed: number; chairOffsetZ: number; planterDims: { x: number; y: number; z: number } }

/** Ocean Drive cafe terrace in its own local frame (coordinates given relative to the terrace origin). */
export function buildCafeTerrace(tp: TerraceParams, lib: MaterialLibrary): THREE.Group {
  const rand = rng(tp.seed);
  const group = new THREE.Group();
  group.name = tp.id;
  const tables: THREE.Matrix4[] = [], chairs: THREE.Matrix4[] = [], lamps: THREE.Matrix4[] = [];
  const umbA: THREE.Matrix4[] = [], umbB: THREE.Matrix4[] = [];
  const solids: THREE.Box3[] = [];
  const lights: LightAnchor[] = [];
  let ui = 0;
  for (const x of tp.rowsX) for (const z of tp.tablesZ) {
    tables.push(M(x, 0, z, 0, rand() * Math.PI, 0));
    lamps.push(M(x + 0.08, 0, z - 0.06));
    for (const s of [-1, 1]) {
      const jitter = (rand() - 0.5) * 16 * DEG;
      chairs.push(M(x + (rand() - 0.5) * 0.06, 0, z + s * tp.chairOffsetZ, 0, (s > 0 ? 90 : -90) * DEG + jitter, 0));
    }
    solids.push(new THREE.Box3(V(x - 0.34, 0, z - tp.chairOffsetZ - 0.3), V(x + 0.34, 0.9, z + tp.chairOffsetZ + 0.3)));
    if (Math.abs(x - tp.umbrellaRowX) < 1e-6) {
      (ui++ % 2 === 0 ? umbA : umbB).push(M(x, 0, z));
      solids.push(new THREE.Box3(V(x - 1.35, 1.9, z - 1.35), V(x + 1.35, 2.62, z + 1.35)));
    }
  }
  const add = (g: THREE.Group, grounded: boolean) => {
    tags(g).grounded = grounded;
    group.add(g);
  };
  add(tableParts().build(lib, `${tp.id}:tables`, tables), true);
  add(chairParts().build(lib, `${tp.id}:chairs`, chairs), true);
  add(lampParts().build(lib, `${tp.id}:lamps`, lamps), false);
  if (umbA.length) add(umbrellaParts('umbrella_cream').build(lib, `${tp.id}:umbrellasA`, umbA), true);
  if (umbB.length) add(umbrellaParts('umbrella_coral').build(lib, `${tp.id}:umbrellasB`, umbB), true);
  tp.planters.forEach((pl, i) => {
    const g = planterParts(tp.seed + i, tp.planterDims).build(lib, `${tp.id}:planter${i}`);
    g.position.set(pl.x, 0, pl.z);
    tags(g).grounded = true;
    group.add(g);
    solids.push(new THREE.Box3(V(pl.x - tp.planterDims.x / 2, 0, pl.z - tp.planterDims.z / 2), V(pl.x + tp.planterDims.x / 2, tp.planterDims.y, pl.z + tp.planterDims.z / 2)));
  });
  const mb = menuBoardParts().build(lib, `${tp.id}:menuBoard`);
  mb.position.set(tp.menuBoard.x, 0, tp.menuBoard.z);
  tags(mb).grounded = true;
  group.add(mb);
  solids.push(new THREE.Box3(V(tp.menuBoard.x - 0.28, 0, tp.menuBoard.z - 0.32), V(tp.menuBoard.x + 0.28, 1.0, tp.menuBoard.z + 0.32)));
  const zs = tp.tablesZ;
  for (const f of [0.25, 0.75]) lights.push({ kind: 'terrace', pos: [(tp.rowsX[0] + tp.rowsX[tp.rowsX.length - 1]) / 2, 1.7, zs[0] + (zs[zs.length - 1] - zs[0]) * f] });
  const t = tags(group);
  t.solids = solids;
  t.lights = lights;
  const n = tables.length;
  t.inv = { terrace: 1, bistroTable: n, bistroChair: chairs.length, marketUmbrella: umbA.length + umbB.length, tableLamp: n, planter: tp.planters.length, menuBoard: 1 };
  const box = new THREE.Box3();
  for (const s of solids) box.union(s);
  t.focal = box;
  stampAsset(group, 'cafeTerrace', CAFE_VERSION);
  return group;
}
