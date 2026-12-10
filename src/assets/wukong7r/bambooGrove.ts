import * as THREE from 'three';
import { Parts, rng, taperedTube, tagAsset } from './util';
import type { Ground } from './mountainTerrain';

export interface BambooSpec { center: [number, number]; radius: [number, number]; culms: number; height: [number, number]; seed: number }

const Z = new THREE.Vector3(0, 0, 1);

/** One lanceolate leaf as 4 triangles with a folded midrib; returns flat xyz triplets. */
function leaf(out: number[], base: THREE.Vector3, dir: THREE.Vector3, len: number, width: number) {
  const side = new THREE.Vector3().crossVectors(dir, new THREE.Vector3(0, 1, 0));
  if (side.lengthSq() < 1e-6) side.set(1, 0, 0);
  side.normalize().multiplyScalar(width / 2);
  const mid = base.clone().addScaledVector(dir, len * 0.4).add(new THREE.Vector3(0, 0.008, 0));
  const tip = base.clone().addScaledVector(dir, len).add(new THREE.Vector3(0, -len * 0.25, 0)); // droop
  const l = mid.clone().sub(side), rr = mid.clone().add(side);
  l.y -= 0.006; rr.y -= 0.006;
  for (const [a, b, c] of [[base, l, mid], [base, mid, rr], [l, tip, mid], [mid, tip, rr]]) out.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
}

/** Deterministic culm base positions (y = 0) inside the grove ellipse, all with |x| > minAbsX. */
export function sampleCulmBases(spec: BambooSpec, minAbsX = 5.2): THREE.Vector3[] {
  const r = rng(spec.seed * 7919);
  const bases: THREE.Vector3[] = [];
  const [cx, cz] = spec.center;
  let guard = 0;
  while (bases.length < spec.culms && guard++ < 2000) {
    const a = r.range(0, Math.PI * 2), d = Math.sqrt(r.next());
    const x = cx + Math.cos(a) * d * spec.radius[0], z = cz + Math.sin(a) * d * spec.radius[1];
    if (Math.abs(x) <= minAbsX + 0.08) continue;
    if (bases.some((b) => Math.hypot(b.x - x, b.z - z) < 0.32)) continue;
    bases.push(new THREE.Vector3(x, 0, z));
  }
  return bases;
}

/**
 * Segmented bamboo grove: arched tapered culms with crisp 竹节 nodal rings, upper-node
 * branchlets and drooping leaf sprays, leaning outward away from the central sightline.
 * World-space asset (built on `ground`); every culm base satisfies |x| > 5.2 m.
 */
export function createBambooGrove(spec: BambooSpec, ground: Ground, minAbsX = 5.2): THREE.Group {
  const r = rng(spec.seed);
  const p = new Parts();
  const leaves: number[] = [];
  const bases = sampleCulmBases(spec, minAbsX);
  const outward = Math.sign(spec.center[0]);
  const q = new THREE.Quaternion();
  for (const b of bases) {
    b.y = ground.surface(b.x, b.z) - 0.08;
    const H = r.range(spec.height[0], spec.height[1]);
    const rad = r.range(0.032, 0.05);
    const lean = new THREE.Vector3(outward * r.range(0.04, 0.12), 0, r.range(-0.08, 0.08));
    const curve = new THREE.CatmullRomCurve3([
      b.clone(),
      b.clone().add(new THREE.Vector3(0, H * 0.35, 0)).addScaledVector(lean, H * 0.06),
      b.clone().add(new THREE.Vector3(0, H * 0.7, 0)).addScaledVector(lean, H * 0.2),
      b.clone().add(new THREE.Vector3(0, H * 0.97, 0)).addScaledVector(lean, H * 0.45),
    ]);
    const len = curve.getLength();
    p.add('bamboo', taperedTube(curve, Math.round(len * 6), 8, (t) => rad * (1 - 0.5 * t)));
    // 竹节 nodal rings + upper branchlets
    let s = 0.18, k = 0;
    while (s < len - 0.25) {
      const t = s / len;
      const pt = curve.getPointAt(t), tan = curve.getTangentAt(t);
      const rr = rad * (1 - 0.5 * t);
      const ring = new THREE.TorusGeometry(rr * 1.04, rr * 0.16, 4, 10);
      q.setFromUnitVectors(Z, tan);
      p.add('bamboo', ring, new THREE.Matrix4().compose(pt, q, new THREE.Vector3(1, 1, 1)));
      if (t > 0.4) {
        for (let j = 0; j < 2; j++) {
          const ba = r.range(-1.3, 1.3) + (outward > 0 ? 0 : Math.PI);
          const bd = new THREE.Vector3(Math.cos(ba), r.range(0.6, 1.0), Math.sin(ba)).normalize();
          const bl = r.range(0.35, 0.7) * (1.2 - t * 0.5);
          const end = pt.clone().addScaledVector(bd, bl);
          p.add('bamboo', taperedTube(new THREE.LineCurve3(pt, end), 2, 4, () => 0.006));
          for (let sp = 0; sp < 4; sp++) {
            const at = pt.clone().lerp(end, 0.4 + 0.2 * sp);
            const nLeaves = 8 + Math.floor(r.next() * 5);
            for (let l = 0; l < nLeaves; l++) {
              const la = ba + r.range(-1.4, 1.4);
              const ld = new THREE.Vector3(Math.cos(la), r.range(-0.6, 0.15), Math.sin(la)).normalize();
              leaf(leaves, at, ld, r.range(0.18, 0.28), r.range(0.024, 0.034));
            }
          }
        }
      }
      s += 0.24 + 0.16 * Math.min(1, t * 2.2) + r.range(-0.03, 0.03);
      k++;
    }
  }
  const lg = new THREE.BufferGeometry();
  lg.setAttribute('position', new THREE.Float32BufferAttribute(leaves, 3));
  lg.computeVertexNormals();
  p.add('bambooLeaf', lg, undefined, true);
  const root = p.build('bambooGrove');
  root.userData.clipBoxes = bases.map((b) => new THREE.Box3(b.clone().add(new THREE.Vector3(-0.06, 0, -0.06)), b.clone().add(new THREE.Vector3(0.06, 2.0, 0.06))));
  root.userData.culmBases = bases.map((b) => [b.x, b.z]);
  root.userData.embedMax = 0.3;
  root.userData.organic = true;
  const box = new THREE.Box3().setFromObject(root), size = box.getSize(new THREE.Vector3());
  return tagAsset(root, { id: 'bambooGrove', version: 2, realDims: [size.x, size.y, size.z] }, bases.map((b) => b.clone()));
}
