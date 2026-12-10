import * as THREE from 'three';
import { Parts, lathe, rbox, rng, taperedTube, tagAsset, T } from './util';

/** Small glazed ceramic incense cup (香杯) with a bed of ash and two burnt-down stubs. Origin = foot centre. */
export const CUP_DIMS: [number, number, number] = [0.12, 0.107, 0.12]; // incl. burnt stubs
export function createOfferingCup(): THREE.Group {
  const p = new Parts();
  p.add('ceramic', lathe([[0.0, 0], [0.035, 0], [0.038, 0.008], [0.03, 0.012], [0.045, 0.02], [0.058, 0.06], [0.06, 0.09], [0.054, 0.09], [0.051, 0.062], [0.04, 0.03], [0.0, 0.028]], 28));
  p.add('ash', lathe([[0.0, 0.07], [0.05, 0.07], [0.051, 0.072], [0.0, 0.074]], 20));
  for (const [x, z, h] of [[0.012, -0.006, 0.035], [-0.016, 0.01, 0.022]]) p.add('incense', taperedTube(new THREE.LineCurve3(new THREE.Vector3(x, 0.06, z), new THREE.Vector3(x * 1.3, 0.072 + h, z * 1.3)), 2, 5, () => 0.0035));
  const root = p.build('offeringCup');
  const contacts = [new THREE.Vector3()];
  for (let k = 0; k < 4; k++) { const a = (k / 4) * Math.PI * 2; contacts.push(new THREE.Vector3(Math.cos(a) * 0.03, 0, Math.sin(a) * 0.03)); }
  return tagAsset(root, { id: 'offeringCup', version: 1, realDims: CUP_DIMS }, contacts);
}

/** Bundle of unlit incense sticks lying on the paving, tied with two red silk bands. Origin = bottom centre, length along X. */
export const BUNDLE_DIMS: [number, number, number] = [0.337, 0.049, 0.047]; // measured: sticks + offsets + ribbon bands
export function createIncenseBundle(): THREE.Group {
  const p = new Parts();
  const r = rng(77);
  const L = 0.32, R = 0.0035; // stick length (bbox adds the stagger offsets)
  // hexagonal packing of 14 sticks in a lying bundle
  const rows: [number, number][] = [];
  for (const [n, y] of [[5, 0], [4, 1], [3, 2], [2, 3]] as const) for (let i = 0; i < n; i++) rows.push([(i - (n - 1) / 2) * 2 * R * 1.05, R + y * R * 1.75]);
  for (const [z, y] of rows) {
    const off = r.range(-0.01, 0.01);
    p.add('incense', taperedTube(new THREE.LineCurve3(new THREE.Vector3(-L / 2 + off, y, z), new THREE.Vector3(L / 2 + off - 0.04, y, z)), 2, 5, () => R));
    p.add('timber', taperedTube(new THREE.LineCurve3(new THREE.Vector3(L / 2 + off - 0.04, y, z), new THREE.Vector3(L / 2 + off, y, z)), 2, 5, () => R * 0.8)); // bare bamboo handle ends
  }
  for (const x of [-0.07, 0.06]) p.add('ribbon', new THREE.TorusGeometry(0.02, 0.0035, 6, 16), T(x, 0.017, 0, 0, Math.PI / 2, 0, 1, 1.05, 1.3));
  const root = p.build('incenseBundle');
  const contacts = [-0.12, -0.04, 0.04, 0.11].map((x) => new THREE.Vector3(x, 0, 0));
  return tagAsset(root, { id: 'incenseBundle', version: 1, realDims: BUNDLE_DIMS }, contacts);
}

/** Fallen, broken weathered stone tablet (石碑残片) lying face-up, with a carved border and worn character grooves. Origin = bottom centre. */
export const TABLET_DIMS: [number, number, number] = [0.557, 0.13, 0.38]; // measured: slab + raised border
export function createStoneTablet(): THREE.Group {
  const p = new Parts();
  const [w, h, d] = [0.55, 0.12, 0.38]; // slab (bbox adds the raised border)
  // slab with a broken, stepped end
  p.add('stoneCarved', rbox(w * 0.78, h, d, 0.025), T(-w * 0.11, 0, 0));
  p.add('stoneCarved', rbox(w * 0.24, h * 0.86, d * 0.72, 0.03), T(w * 0.37, 0, -d * 0.1, 0, 0.12, 0));
  // raised border frame on the face
  for (const sz of [-1, 1]) p.add('stoneCarved', rbox(w * 0.72, 0.012, 0.03, 0.005), T(-w * 0.12, h - 0.002, sz * (d / 2 - 0.035)));
  p.add('stoneCarved', rbox(0.03, 0.012, d - 0.07, 0.005), T(-w * 0.47, h - 0.002, 0));
  // worn carved characters: short groove strokes (inset, not raised)
  const r = rng(31);
  for (let col = 0; col < 3; col++) for (let k = 0; k < 4; k++) {
    const cx = -w * 0.38 + col * 0.11, cz = -d * 0.28 + k * 0.08;
    p.add('stoneDark', rbox(r.range(0.025, 0.05), 0.004, 0.008, 0.002), T(cx, h - 0.003, cz, 0, r.range(-1.2, 1.2), 0));
  }
  const root = p.build('stoneTablet');
  const contacts: THREE.Vector3[] = [new THREE.Vector3(-w * 0.11, 0, 0)];
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) contacts.push(new THREE.Vector3(-w * 0.11 + sx * w * 0.27, 0, sz * d * 0.33));
  return tagAsset(root, { id: 'stoneTablet', version: 1, realDims: TABLET_DIMS }, contacts);
}
