import * as THREE from 'three';
import { Parts, noise3, rng, taperedTube, tagAsset, type Rng } from './util';

export interface PineSpec { height: number; lean: [number, number]; seed: number }

/**
 * Organic bough cluster: 4–7 overlapping lumpy, flattened sub-masses give a lobed, uneven
 * outline, and needle sprays radiate from their whole outer skin (sides and rim, not just the
 * top), so the cluster never reads as a flat slab.
 */
function boughPad(p: Parts, r: Rng, c: THREE.Vector3, radius: number, tilt: THREE.Vector2) {
  const tri: number[] = [];
  const v = new THREE.Vector3(), dir = new THREE.Vector3(), side = new THREE.Vector3(), tip = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
  const lumps = 4 + Math.floor(r.next() * 4);
  for (let l = 0; l < lumps; l++) {
    const a = r.range(0, Math.PI * 2), d = l === 0 ? 0 : radius * r.range(0.35, 0.75);
    const lc = new THREE.Vector3(c.x + Math.cos(a) * d, c.y + r.range(-0.12, 0.18) * radius + (Math.cos(a) * tilt.x + Math.sin(a) * tilt.y) * d * 0.15, c.z + Math.sin(a) * d * 0.85);
    const lr = radius * (l === 0 ? 0.6 : r.range(0.32, 0.5));
    const sx = lr, sy = lr * r.range(0.42, 0.6), sz = lr * r.range(0.8, 1.0);
    const core = new THREE.IcosahedronGeometry(1, 2);
    const pos = core.attributes.position as THREE.BufferAttribute;
    const o = r.range(0, 50);
    const skin: [THREE.Vector3, THREE.Vector3][] = [];
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i);
      v.multiplyScalar(1 + 0.42 * noise3(v.x * 1.8 + o, v.y * 1.8, v.z * 1.8 + o) + 0.18 * noise3(v.x * 4.5 + o, v.y * 4.5, v.z * 4.5));
      if (v.y < -0.35) v.y = -0.35 + (v.y + 0.35) * 0.45;
      const n = v.clone().normalize();
      v.set(v.x * sx, v.y * sy, v.z * sz).add(lc);
      pos.setXYZ(i, v.x, v.y, v.z);
      if (n.y > -0.45) skin.push([v.clone(), n]);
    }
    core.computeVertexNormals();
    p.add('needle', core);
    const tufts = Math.round(lr * 120);
    for (let k = 0; k < tufts; k++) {
      const [base, n] = skin[Math.floor(r.next() * skin.length)];
      for (let b = 0; b < 8; b++) {
        dir.copy(n).add(new THREE.Vector3(r.range(-0.5, 0.5), r.range(-0.2, 0.45), r.range(-0.5, 0.5))).normalize();
        tip.copy(base).addScaledVector(dir, r.range(0.14, 0.3));
        side.crossVectors(dir, up);
        if (side.lengthSq() < 1e-6) side.set(1, 0, 0);
        side.normalize().multiplyScalar(0.011);
        tri.push(base.x - side.x, base.y - side.y, base.z - side.z, base.x + side.x, base.y + side.y, base.z + side.z, tip.x, tip.y, tip.z);
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(tri, 3));
  g.computeVertexNormals();
  p.add('needle', g, undefined, true);
}

/**
 * 黄山松-style gnarled mountain pine: twisted tapered trunk with bark ridges and root flares,
 * near-horizontal sweeping limbs with upturned tips, sub-branches, and layered asymmetric
 * needle pads (no cylinder/cone/sphere foliage). Origin = trunk base on the ground.
 */
export function createGnarledPine(spec: PineSpec): THREE.Group {
  const r = rng(spec.seed);
  const H = spec.height;
  const p = new Parts();
  const r0 = 0.028 * H;
  const lean = new THREE.Vector2(spec.lean[0], spec.lean[1]);
  const ctrl: THREE.Vector3[] = [];
  for (let i = 0; i <= 6; i++) {
    const t = i / 6;
    const wig = t * 0.07 * H;
    ctrl.push(new THREE.Vector3(lean.x * H * t ** 1.4 + r.range(-wig, wig) * (i > 0 ? 1 : 0), t * H * 0.86, lean.y * H * t ** 1.4 + r.range(-wig, wig) * (i > 0 ? 1 : 0)));
  }
  const trunk = new THREE.CatmullRomCurve3(ctrl);
  const rad = (t: number) => r0 * (1 - 0.78 * t) + r0 * 0.45 * Math.exp(-t * 22);
  p.add('bark', taperedTube(trunk, 64, 14, rad, (t, a) => 0.07 * Math.sin(a * 5 + t * 26) + 0.04 * Math.sin(a * 11 - t * 13)));
  // root flares
  const roots = 5;
  for (let k = 0; k < roots; k++) {
    const a = (k / roots) * Math.PI * 2 + r.range(-0.3, 0.3);
    const c = Math.cos(a), s = Math.sin(a);
    const root = new THREE.CatmullRomCurve3([new THREE.Vector3(c * r0 * 0.3, r0 * 1.6, s * r0 * 0.3), new THREE.Vector3(c * r0 * 1.4, r0 * 0.5, s * r0 * 1.4), new THREE.Vector3(c * r0 * 2.8, -0.12, s * r0 * 2.8)]);
    p.add('bark', taperedTube(root, 10, 8, (t) => r0 * (0.55 - 0.4 * t)));
  }
  // limbs in layered tiers
  const nLimbs = 6 + Math.floor(r.next() * 3);
  const leanAng = Math.atan2(lean.y, lean.x);
  const tmp = new THREE.Vector3();
  for (let k = 0; k < nLimbs; k++) {
    const t = 0.42 + (0.5 * k) / (nLimbs - 1) + r.range(-0.03, 0.03);
    const base = trunk.getPointAt(Math.min(0.98, t));
    const ang = (k % 2 ? leanAng : leanAng + Math.PI) + r.range(-1.2, 1.2) + k * 2.4;
    const dir = new THREE.Vector3(Math.cos(ang), 0, Math.sin(ang));
    const perp = new THREE.Vector3(-dir.z, 0, dir.x);
    const L = H * r.range(0.2, 0.32) * (1.15 - 0.6 * (t - 0.42));
    const limb = new THREE.CatmullRomCurve3([
      base.clone(),
      tmp.copy(base).addScaledVector(dir, L * 0.33).add(new THREE.Vector3(0, L * 0.1, 0)).clone(),
      tmp.copy(base).addScaledVector(dir, L * 0.68).addScaledVector(perp, r.range(-0.15, 0.15) * L).add(new THREE.Vector3(0, -L * 0.03, 0)).clone(),
      tmp.copy(base).addScaledVector(dir, L).addScaledVector(perp, r.range(-0.2, 0.2) * L).add(new THREE.Vector3(0, L * 0.1, 0)).clone(),
    ]);
    const lr = rad(t) * 0.62;
    p.add('bark', taperedTube(limb, 28, 9, (u) => lr * (1 - 0.8 * u) + 0.012, (u, a) => 0.05 * Math.sin(a * 4 + u * 20)));
    const tipPad = limb.getPointAt(1).add(new THREE.Vector3(0, 0.16, 0));
    boughPad(p, r, tipPad, r.range(0.85, 1.3) * (H / 9.5), new THREE.Vector2(dir.x, dir.z));
    // sub-branches
    for (const u of [0.45, 0.72]) {
      if (r.next() < 0.25) continue;
      const sb = limb.getPointAt(u);
      const sang = ang + r.sign() * r.range(0.6, 1.2);
      const sd = new THREE.Vector3(Math.cos(sang), 0, Math.sin(sang));
      const sl = L * r.range(0.28, 0.4);
      const sub = new THREE.CatmullRomCurve3([sb, sb.clone().addScaledVector(sd, sl * 0.5).add(new THREE.Vector3(0, sl * 0.05, 0)), sb.clone().addScaledVector(sd, sl).add(new THREE.Vector3(0, sl * 0.18, 0))]);
      p.add('bark', taperedTube(sub, 12, 6, (w) => lr * 0.45 * (1 - 0.7 * w) + 0.01));
      boughPad(p, r, sub.getPointAt(1).add(new THREE.Vector3(0, 0.12, 0)), r.range(0.6, 0.9) * (H / 9.5), new THREE.Vector2(sd.x, sd.z));
    }
  }
  // crown
  const top = trunk.getPointAt(1);
  boughPad(p, r, top.clone().add(new THREE.Vector3(0, 0.2, 0)), 1.05 * (H / 9.5), lean);
  boughPad(p, r, top.clone().add(new THREE.Vector3(r.range(-0.6, 0.6), -0.7, r.range(-0.6, 0.6))), 0.9 * (H / 9.5), lean);

  const root = p.build('gnarledPine');
  const box = new THREE.Box3().setFromObject(root);
  const size = box.getSize(new THREE.Vector3());
  const contacts = [new THREE.Vector3(0, 0, 0)];
  for (let k = 0; k < 4; k++) { const a = (k / 4) * Math.PI * 2 + 0.4; contacts.push(new THREE.Vector3(Math.cos(a) * r0 * 1.3, 0, Math.sin(a) * r0 * 1.3)); }
  root.userData.clipBoxes = [new THREE.Box3(new THREE.Vector3(-r0 * 1.2, 0, -r0 * 1.2), new THREE.Vector3(r0 * 1.2, 2.5, r0 * 1.2))];
  root.userData.embedMax = 0.6;
  root.userData.organic = true;
  return tagAsset(root, { id: 'gnarledPine', version: 1, realDims: [size.x, size.y, size.z] }, contacts);
}
