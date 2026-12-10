import * as THREE from 'three/webgpu';
import { Parts, M, tags, stampAsset } from './kit';
import { MaterialLibrary, Slot } from './materials';

export const PROPS_VERSION = '2.0.0';

export type PropKind = 'parkingMeter' | 'hydrant' | 'trashBin' | 'newsBox' | 'bollard';

function parkingMeter(p: Parts) {
  p.cy('meter_grey', 0.09, 0, 0.04, 0, 0, { seg: 12 });
  p.cy('meter_grey', 0.035, 0.04, 1.02, 0, 0, { seg: 10 });
  p.bx('meter_grey', -0.09, 0.09, 1.0, 1.22, -0.11, 0.11, 0.04);
  p.cy('meter_grey', 0.1, 1.2, 1.25, 0, 0, { seg: 16 });
  p.geo('meter_grey', new THREE.SphereGeometry(0.1, 16, 8, 0, Math.PI * 2, 0, Math.PI / 2), M(0, 1.25, 0, 0, 0, 0, 1, 0.7, 1.2));
  p.bx('glass', 0.085, 0.095, 1.08, 1.18, -0.07, 0.07);
  p.bx('newsbox_blue', -0.095, -0.085, 1.06, 1.16, -0.06, 0.06);
}

function hydrant(p: Parts) {
  p.cy('hydrant_yellow', 0.16, 0, 0.08, 0, 0, { rTop: 0.14, seg: 16 });
  p.cy('hydrant_yellow', 0.12, 0.08, 0.58, 0, 0, { seg: 16 });
  p.cy('hydrant_yellow', 0.15, 0.56, 0.62, 0, 0, { seg: 16 });
  p.geo('hydrant_yellow', new THREE.SphereGeometry(0.12, 16, 8, 0, Math.PI * 2, 0, Math.PI / 2), M(0, 0.62, 0));
  p.cy('hydrant_yellow', 0.03, 0.72, 0.78, 0, 0, { seg: 5 });
  for (const a of [0, Math.PI / 2, Math.PI]) p.cy('hydrant_yellow', a === Math.PI / 2 ? 0.07 : 0.05, -0.1, 0.1, 0, 0, { seg: 12, m: M(Math.cos(a) * 0.12, 0.42, Math.sin(a) * 0.12, 0, -a, Math.PI / 2) });
}

function trashBin(p: Parts) {
  p.cy('bin_green', 0.3, 0, 0.05, 0, 0, { seg: 24 });
  for (let k = 0; k < 18; k++) {
    const a = (k / 18) * Math.PI * 2;
    p.bx('bin_green', -0.035, 0.035, 0.05, 0.85, 0.27, 0.3, 0, M(0, 0, 0, 0, a, 0));
  }
  p.cy('iron', 0.255, 0.05, 0.84, 0, 0, { seg: 24 });
  for (const y of [0.2, 0.75]) p.geo('bin_green', new THREE.TorusGeometry(0.3, 0.015, 6, 32), M(0, y, 0, Math.PI / 2, 0, 0));
  p.cy('bin_green', 0.31, 0.85, 0.9, 0, 0, { seg: 24 });
  p.geo('bin_green', new THREE.SphereGeometry(0.3, 20, 6, 0, Math.PI * 2, 0, Math.PI / 2), M(0, 0.9, 0, 0, 0, 0, 1, 0.18, 1));
}

function newsBox(p: Parts, slot: 'newsbox_blue' | 'newsbox_red') {
  for (const x of [-0.2, 0.2]) for (const z of [-0.17, 0.17]) p.bx('iron', x - 0.015, x + 0.015, 0, 0.42, z - 0.015, z + 0.015);
  p.bx(slot, -0.25, 0.25, 0.42, 1.06, -0.22, 0.22, 0.03);
  p.geo(slot, new THREE.CylinderGeometry(0.22, 0.22, 0.5, 20, 1, false, 0, Math.PI), M(0, 1.06, 0, 0, 0, Math.PI / 2, 0.25, 1, 1));
  p.bx('glass', 0.245, 0.255, 0.68, 0.98, -0.16, 0.16);
  p.bx('trim_white', 0.25, 0.26, 0.58, 0.64, -0.12, 0.12);
}

function bollard(p: Parts) {
  p.cy('bollard', 0.13, 0, 0.82, 0, 0, { rTop: 0.11, seg: 16 });
  p.geo('bollard', new THREE.SphereGeometry(0.11, 16, 8, 0, Math.PI * 2, 0, Math.PI / 2), M(0, 0.82, 0, 0, 0, 0, 1, 0.9, 1));
  p.cy('accent_coral', 0.122, 0.62, 0.7, 0, 0, { seg: 16 });
}

/** Ocean Drive street furniture; origin at ground contact, front facing +x. */
export function buildStreetProp(id: string, kind: PropKind, lib: MaterialLibrary, variant?: string): THREE.Group {
  const p = new Parts();
  if (kind === 'parkingMeter') parkingMeter(p);
  else if (kind === 'hydrant') hydrant(p);
  else if (kind === 'trashBin') trashBin(p);
  else if (kind === 'newsBox') newsBox(p, variant === 'red' ? 'newsbox_red' : 'newsbox_blue');
  else bollard(p);
  const group = p.build(lib, id);
  const meta = stampAsset(group, 'streetProps', PROPS_VERSION);
  const t = tags(group);
  t.grounded = true;
  const d = meta.realDims;
  t.solids = [new THREE.Box3(new THREE.Vector3(-d.x / 2, 0, -d.z / 2), new THREE.Vector3(d.x / 2, d.y, d.z / 2))];
  return group;
}

export interface ClutterParams {
  id: string;
  /** world [x, y, z, rotY] of fallen palm leaflets lying on the gutter / sidewalk surface */
  leaflets: [number, number, number, number][];
  /** wall / box-face flyers: world centre, facing yaw (0 = +x), size, colour slot */
  posters: { x: number; y: number; z: number; rotY: number; w: number; h: number; slot: Slot }[];
  /** world [x, y, z] of bistro table tops (cup + saucer + sugar caddy sets) */
  tabletops: [number, number, number][];
}

function leafletGeometry(): THREE.BufferGeometry {
  const pos: number[] = [], idx: number[] = [];
  const L = 0.46, S = 6;
  for (let i = 0; i <= S; i++) {
    const u = i / S, w = 0.022 * Math.pow(1 - u, 0.6) + 0.002, y = 0.004 + 0.018 * Math.sin(Math.PI * u) * 0.6;
    pos.push(u * L, y, -w, u * L, y + 0.004, 0, u * L, y, w);
  }
  for (let i = 0; i < S; i++) { const a = i * 3, b = a + 3; idx.push(a, b, a + 1, a + 1, b, b + 1, a + 1, b + 1, a + 2, a + 2, b + 1, b + 2); }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/** R6 narrative micro-dressing: rain-dropped palm leaflets, street flyers, cafe tabletop sets. */
export function buildStreetClutter(cp: ClutterParams, lib: MaterialLibrary): THREE.Group {
  const group = new THREE.Group();
  group.name = cp.id;
  const dry = cp.leaflets.filter((_, i) => i % 4 !== 0), fresh = cp.leaflets.filter((_, i) => i % 4 === 0);
  const toM = ([x, y, z, r]: [number, number, number, number]) => M(x, y, z, 0, r, 0);
  for (const [slot, list] of [['palm_frond_dry', dry], ['palm_frond', fresh]] as const) {
    if (!list.length) continue;
    const g = new Parts().geo(slot, leafletGeometry()).build(lib, `${cp.id}:leaflets:${slot}`, list.map(toM));
    tags(g).grounded = true;
    group.add(g);
  }
  const fl = new Parts();
  for (const p of cp.posters) {
    const m = M(p.x, p.y, p.z, 0, p.rotY, 0);
    fl.bx(p.slot, 0, 0.004, -p.h / 2, p.h / 2, -p.w / 2, p.w / 2, 0, m);
    fl.bx('trim_white', 0.004, 0.006, p.h / 2 - 0.14, p.h / 2 - 0.05, -p.w / 2 + 0.04, p.w / 2 - 0.04, 0, m);
    for (let k = 0; k < 4; k++) fl.bx('car_trim', 0.004, 0.006, -p.h / 2 + 0.08 + k * 0.07, -p.h / 2 + 0.11 + k * 0.07, -p.w / 2 + 0.05, p.w / 2 - 0.05 - (k % 2) * 0.08, 0, m);
    fl.bx('trim_white', 0.004, 0.0065, -0.02, 0.12, -p.w / 4, p.w / 4, 0, m);
  }
  if (cp.posters.length) group.add(fl.build(lib, `${cp.id}:flyers`));
  const set = new Parts();
  set.cy('trim_white', 0.07, 0, 0.008, 0.1, 0.05, { seg: 20 });
  set.cy('trim_white', 0.04, 0.008, 0.085, 0.1, 0.05, { rTop: 0.045, seg: 16 });
  set.cy('chrome', 0.025, 0, 0.09, -0.12, -0.08, { seg: 12 });
  set.cy('trim_white', 0.06, 0, 0.006, -0.06, 0.12, { seg: 16 });
  if (cp.tabletops.length) group.add(set.build(lib, `${cp.id}:tabletop`, cp.tabletops.map(([x, y, z], i) => M(x, y, z, 0, i * 1.3, 0))));
  const t = tags(group);
  t.inv = { fallenLeaflet: cp.leaflets.length, streetFlyer: cp.posters.length, tabletopSet: cp.tabletops.length };
  stampAsset(group, 'streetProps', PROPS_VERSION);
  return group;
}
