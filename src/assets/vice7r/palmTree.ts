import * as THREE from 'three/webgpu';
import { Parts, M, rng, tags, stampAsset, taperTube, DEG } from './kit';
import { MaterialLibrary, Slot } from './materials';

export const PALM_VERSION = '2.0.0';

/** `leafSegments`: segments along each leaflet blade (default 4; R7 uses 3, the droop curve stays smooth at >= 6 m). */
export interface PalmParams { id: string; species: 'coconut' | 'royal'; height: number; leanAz: number; lean: number; seed: number; leafSegments?: number }

interface FrondSpec { az: number; elev: number; length: number; droop: number; leafDroop: number; slot: Slot; leaflets: number; leafLen: number }

const UP = new THREE.Vector3(0, 1, 0);

/**
 * One frond: rachis tube + individual V-folded leaflet blades on both sides, appended
 * to a shared leaflet buffer (positions/indices) so a whole crown is one draw call.
 */
function addFrond(p: Parts, f: FrondSpec, base: THREE.Vector3, buf: { pos: number[]; idx: number[] }, S: number) {
  const dirH = new THREE.Vector3(Math.sin(f.az), 0, -Math.cos(f.az));
  const pts: THREE.Vector3[] = [];
  const N = 14;
  for (let i = 0; i <= N; i++) {
    const s = (i / N) * f.length;
    pts.push(base.clone().addScaledVector(dirH, s * Math.cos(f.elev)).addScaledVector(UP, s * Math.sin(f.elev) - f.droop * s * s));
  }
  const curve = new THREE.CatmullRomCurve3(pts);
  p.geo('palm_trunk', taperTube(curve, (t) => 0.045 * (1 - t) + 0.008, 24, 5));
  const T = new THREE.Vector3(), P = new THREE.Vector3();
  for (let k = 0; k < f.leaflets; k++) {
    const u = 0.08 + (k / (f.leaflets - 1)) * 0.9;
    curve.getPointAt(u, P);
    curve.getTangentAt(u, T);
    const side = new THREE.Vector3().crossVectors(T, UP).normalize();
    const len = f.leafLen * Math.pow(Math.sin(Math.PI * (0.12 + 0.82 * u)), 0.7) * (0.9 + 0.2 * ((k * 7919) % 13) / 13);
    for (const sgn of [-1, 1]) {
      const d = side.clone().multiplyScalar(sgn).addScaledVector(T, 0.55).normalize();
      d.addScaledVector(UP, -Math.tan(f.leafDroop * (0.7 + 0.6 * u))).normalize();
      const wdir = new THREE.Vector3().crossVectors(d, UP).normalize();
      const nrm = new THREE.Vector3().crossVectors(wdir, d).normalize();
      const w0 = 0.028 + 0.02 * Math.sin(Math.PI * u);
      const start = buf.pos.length / 3;
      for (let j = 0; j <= S; j++) {
        const v = j / S;
        const c = P.clone().addScaledVector(d, v * len).addScaledVector(UP, -0.18 * v * v * len);
        const w = w0 * Math.pow(1 - v, 0.55) + 0.002;
        const a = c.clone().addScaledVector(wdir, -w), b = c.clone().addScaledVector(wdir, w), m = c.clone().addScaledVector(nrm, w * 0.45);
        buf.pos.push(a.x, a.y, a.z, m.x, m.y, m.z, b.x, b.y, b.z);
      }
      for (let j = 0; j < S; j++) {
        const r0 = start + j * 3, r1 = r0 + 3;
        buf.idx.push(r0, r1, r0 + 1, r0 + 1, r1, r1 + 1, r0 + 1, r1 + 1, r0 + 2, r0 + 2, r1 + 1, r1 + 2);
      }
    }
  }
}

/** Coconut palm (curved leaning ringed trunk, drooping crown, nuts) or royal palm (grey column, green crownshaft). */
export function buildPalm(pp: PalmParams, lib: MaterialLibrary): THREE.Group {
  const rand = rng(pp.seed);
  const crown = new Parts();
  const frondBufs = new Map<Slot, { pos: number[]; idx: number[] }>();
  const royal = pp.species === 'royal';
  const nFronds = royal ? 15 : 17;
  const origin = new THREE.Vector3();
  for (let i = 0; i < nFronds; i++) {
    const young = i / nFronds;
    const az = (i * 137.5 + rand() * 20) * DEG;
    const spec: FrondSpec = royal
      ? { az, elev: (62 - young * 70 + rand() * 10) * DEG, length: 3.6 + rand() * 0.8, droop: 0.1, leafDroop: (rand() < 0.5 ? 10 : 45) * DEG, slot: 'palm_frond', leaflets: 40, leafLen: 0.85 }
      : { az, elev: (40 - young * 80 + rand() * 10) * DEG, length: 4.0 + rand() * 0.9, droop: 0.075 + young * 0.05, leafDroop: 38 * DEG, slot: 'palm_frond', leaflets: 38, leafLen: 0.95 };
    let buf = frondBufs.get(spec.slot);
    if (!buf) frondBufs.set(spec.slot, (buf = { pos: [], idx: [] }));
    addFrond(crown, spec, origin, buf, pp.leafSegments ?? 4);
  }
  if (!royal) {
    const dry = frondBufs.get('palm_frond_dry') ?? { pos: [], idx: [] };
    frondBufs.set('palm_frond_dry', dry);
    for (let k = 0; k < 3; k++) addFrond(crown, { az: (k * 120 + rand() * 40) * DEG, elev: -62 * DEG, length: 2.6, droop: 0.02, leafDroop: 70 * DEG, slot: 'palm_frond_dry', leaflets: 22, leafLen: 0.6 }, new THREE.Vector3(0, -0.25, 0), dry, pp.leafSegments ?? 4);
    for (let k = 0; k < 7; k++) {
      const a = k * 51 * DEG;
      crown.geo('coconut', new THREE.SphereGeometry(0.11, 10, 8), M(Math.cos(a) * 0.24, -0.35 - (k % 3) * 0.08, Math.sin(a) * 0.24));
    }
    crown.geo('palm_trunk', new THREE.SphereGeometry(0.3, 14, 10), M(0, -0.1, 0, 0, 0, 0, 1, 0.8, 1));
  }
  for (const [slot, b] of frondBufs) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(b.pos, 3));
    g.setIndex(b.idx);
    g.computeVertexNormals();
    crown.geo(slot, g);
  }
  // measure crown rise so the overall height equals the brief height
  const crownGroup = crown.build(lib, `${pp.id}:crown`);
  const cb = new THREE.Box3().setFromObject(crownGroup);
  const crownBaseOffset = royal ? 1.9 : 0;
  const trunkH = pp.height - cb.max.y - crownBaseOffset;

  const trunk = new Parts();
  const dir = new THREE.Vector3(Math.sin(pp.leanAz * DEG), 0, -Math.cos(pp.leanAz * DEG));
  const pts: THREE.Vector3[] = [];
  for (let i = 0; i <= 12; i++) {
    const t = i / 12;
    const bend = royal ? pp.lean * t : pp.lean * Math.pow(t, 1.7);
    pts.push(new THREE.Vector3(0, t * trunkH, 0).addScaledVector(dir, bend));
  }
  const curve = new THREE.CatmullRomCurve3(pts);
  const rings = Math.round(trunkH / 0.09);
  const radius = royal
    ? (t: number) => (0.3 - 0.08 * t + 0.05 * Math.sin(Math.PI * Math.min(1, t * 1.6)) + (t < 0.04 ? (0.04 - t) * 3 : 0))
    : (t: number) => (0.19 - 0.05 * t + (t < 0.06 ? (0.06 - t) * 2.5 : 0)) * (1 + 0.05 * Math.sin(t * rings * Math.PI * 2));
  trunk.geo(royal ? 'palm_trunk_royal' : 'palm_trunk', taperTube(curve, radius, Math.min(rings, 160), 12));
  const top = curve.getPointAt(1);
  if (royal) {
    trunk.cy('palm_crownshaft', 0.235, top.y, top.y + crownBaseOffset, top.x, top.z, { rTop: 0.19, seg: 16 });
    trunk.geo('palm_crownshaft', new THREE.SphereGeometry(0.19, 12, 8), M(top.x, top.y + crownBaseOffset, top.z));
  }
  const group = trunk.build(lib, pp.id);
  crownGroup.position.set(top.x, top.y + crownBaseOffset, top.z);
  group.add(crownGroup);
  group.traverse((o) => { tags(o).palm = true; });
  const t = tags(group);
  t.grounded = true;
  t.solids = [new THREE.Box3(new THREE.Vector3(-0.4, 0, -0.4), new THREE.Vector3(0.4, 2.5, 0.4))];
  stampAsset(group, 'palmTree', PALM_VERSION);
  return group;
}
