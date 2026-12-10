import * as THREE from 'three';
import { Parts, noise3, rng, tagAsset, taperedTube, type Rng } from './util';

export interface SnowPineSpec {
  height: number;
  lean: [number, number];
  seed: number;
  /** Optional hero framing mode: extends sculpted sweeping boughs more dramatically toward the lean side. */
  heroReach?: boolean;
}

/**
 * Organic multi-lobed snow-frosted pine bough cluster:
 * Builds irregular displaced needle sub-masses with radiating thin needle-fan blades around their
 * entire rim (ZERO primitive cones/spheres/flat slabs) PLUS a soft scalloped snow cap clinging to
 * the windward upper crest of the bough pad.
 */
function snowBoughPad(
  p: Parts,
  r: Rng,
  center: THREE.Vector3,
  radius: number,
  tilt: THREE.Vector2,
  snowCover = 0.75,
): void {
  const tri: number[] = [];
  const v = new THREE.Vector3();
  const dir = new THREE.Vector3();
  const side = new THREE.Vector3();
  const tip = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);

  const lumps = 4 + Math.floor(r.next() * 3);
  for (let l = 0; l < lumps; l++) {
    const a = r.range(0, Math.PI * 2);
    const d = l === 0 ? 0 : radius * r.range(0.38, 0.78);
    const lc = new THREE.Vector3(
      center.x + Math.cos(a) * d,
      center.y + r.range(-0.1, 0.16) * radius + (Math.cos(a) * tilt.x + Math.sin(a) * tilt.y) * d * 0.14,
      center.z + Math.sin(a) * d * 0.85,
    );
    const lr = radius * (l === 0 ? 0.56 : r.range(0.32, 0.48));
    const sx = lr;
    const sy = lr * r.range(0.34, 0.5);
    const sz = lr * r.range(0.76, 1.0);
    const core = new THREE.IcosahedronGeometry(1, 2);
    const pos = core.attributes.position as THREE.BufferAttribute;
    const o = r.range(0, 60);
    const skin: [THREE.Vector3, THREE.Vector3][] = [];
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i);
      const n1 = noise3(v.x * 1.9 + o, v.y * 1.9, v.z * 1.9 + o);
      const n2 = noise3(v.x * 4.4 + o, v.y * 4.4, v.z * 4.4);
      v.multiplyScalar(1 + 0.4 * n1 + 0.16 * n2);
      if (v.y < -0.3) v.y = -0.3 + (v.y + 0.3) * 0.4;
      const n = v.clone().normalize();
      v.set(v.x * sx, v.y * sy, v.z * sz).add(lc);
      pos.setXYZ(i, v.x, v.y, v.z);
      if (n.y > -0.42) skin.push([v.clone(), n]);
    }
    core.computeVertexNormals();
    p.add('pineNeedle', core);

    // Delicate radiating pine needle sprays (silhouetted against pale winter sky!)
    const tufts = Math.round(lr * 85);
    for (let k = 0; k < tufts; k++) {
      const [base, n] = skin[Math.floor(r.next() * skin.length)];
      for (let b = 0; b < 6; b++) {
        dir
          .copy(n)
          .add(new THREE.Vector3(r.range(-0.55, 0.55), r.range(-0.18, 0.48), r.range(-0.55, 0.55)))
          .normalize();
        tip.copy(base).addScaledVector(dir, r.range(0.16, 0.34));
        side.crossVectors(dir, up);
        if (side.lengthSq() < 1e-6) side.set(1, 0, 0);
        side.normalize().multiplyScalar(0.013);
        tri.push(
          base.x - side.x,
          base.y - side.y,
          base.z - side.z,
          base.x + side.x,
          base.y + side.y,
          base.z + side.z,
          tip.x,
          tip.y,
          tip.z,
        );
      }
    }

    // Clinging scalloped snow cushion perched softly on the upper half of major needle lobes
    if (snowCover > 0.2 && (l === 0 || r.next() < snowCover)) {
      const cap = new THREE.SphereGeometry(1, 10, 6, 0, Math.PI * 2, 0, Math.PI * 0.54);
      const cp = cap.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < cp.count; i++) {
        v.fromBufferAttribute(cp, i);
        const w = 1 + 0.25 * noise3(v.x * 2.5 + o, v.y * 2.5, v.z * 2.5 + o);
        v.set(v.x * sx * 0.88 * w, v.y * sy * 0.52 * w + sy * 0.38, v.z * sz * 0.88 * w).add(lc);
        cp.setXYZ(i, v.x, v.y, v.z);
      }
      cap.computeVertexNormals();
      p.add('snowDrift', cap);
    }
  }

  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(tri, 3));
  g.computeVertexNormals();
  p.add('pineNeedle', g, undefined, true);
}

/**
 * Ancient Snow-Laden Chinese Mountain Pine (雪境迎客古松):
 * Modeled directly on the sweeping upper-left pine in `scene_thunderclap.jpg` and the massive
 * arched trunk in `entrance_2.jpg`: muscular twisted trunk, flared roots, bold sweeping gnarled
 * limbs extending gracefully across the frame, forked sub-branches, and frost-dusted needle pads.
 * Origin: trunk base on ground at y = 0.
 */
export function createSnowGnarledPine(spec: SnowPineSpec): THREE.Group {
  const r = rng(spec.seed);
  const H = spec.height;
  const p = new Parts();
  const r0 = (spec.heroReach ? 0.044 : 0.032) * H;
  const lean = new THREE.Vector2(spec.lean[0], spec.lean[1]);

  // Sculpted sweeping S-curve trunk
  const ctrl: THREE.Vector3[] = [];
  for (let i = 0; i <= 6; i++) {
    const t = i / 6;
    const wig = t * 0.06 * H;
    const arch = Math.sin(t * Math.PI) * 0.05 * H;
    ctrl.push(
      new THREE.Vector3(
        lean.x * H * Math.pow(t, 1.25) + r.range(-wig, wig) * (i > 0 ? 1 : 0),
        t * H * 0.84 + arch,
        lean.y * H * Math.pow(t, 1.25) + r.range(-wig, wig) * (i > 0 ? 1 : 0),
      ),
    );
  }
  const trunk = new THREE.CatmullRomCurve3(ctrl);
  const rad = (t: number) => r0 * (1 - 0.76 * t) + r0 * 0.42 * Math.exp(-t * 18);
  p.add(
    'pineBark',
    taperedTube(
      trunk,
      44,
      12,
      rad,
      (t, a) => 0.075 * Math.sin(a * 5 + t * 24) + 0.04 * Math.sin(a * 11 - t * 14),
    ),
  );

  // Flared anchor roots gripping the snowy bank
  for (let k = 0; k < 5; k++) {
    const a = (k / 5) * Math.PI * 2 + r.range(-0.25, 0.25);
    const c = Math.cos(a);
    const s = Math.sin(a);
    const rootCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(c * r0 * 0.35, r0 * 1.5, s * r0 * 0.35),
      new THREE.Vector3(c * r0 * 1.5, r0 * 0.48, s * r0 * 1.5),
      new THREE.Vector3(c * r0 * 2.8, -0.18, s * r0 * 2.8),
    ]);
    p.add('pineBark', taperedTube(rootCurve, 8, 7, (t) => r0 * (0.52 - 0.38 * t)));
  }

  // Sweeping gnarled limbs in staggered tiers
  const leanAng = Math.atan2(lean.y, lean.x);
  const nLimbs = spec.heroReach ? 7 : 6;
  const tmp = new THREE.Vector3();
  for (let k = 0; k < nLimbs; k++) {
    const t = 0.38 + (0.56 * k) / Math.max(1, nLimbs - 1) + r.range(-0.025, 0.025);
    const base = trunk.getPointAt(Math.min(0.97, t));
    // For heroReach pine, bias dramatic sweeping boughs rightward into the upper-left framing arc
    let ang: number;
    if (spec.heroReach && k < 4) {
      ang = leanAng + r.range(-0.55, 0.65) + (k % 2 === 0 ? -0.15 : 0.25);
    } else {
      ang = (k % 2 ? leanAng : leanAng + Math.PI * 0.78) + r.range(-0.9, 0.9) + k * 1.6;
    }
    const dir = new THREE.Vector3(Math.cos(ang), 0, Math.sin(ang));
    const perp = new THREE.Vector3(-dir.z, 0, dir.x);
    const reachScale = spec.heroReach && k < 4 ? 0.38 : 0.26;
    const L = H * r.range(reachScale * 0.85, reachScale * 1.15) * (1.12 - 0.48 * (t - 0.38));
    const limb = new THREE.CatmullRomCurve3([
      base.clone(),
      tmp.copy(base).addScaledVector(dir, L * 0.34).add(new THREE.Vector3(0, L * 0.08, 0)).clone(),
      tmp
        .copy(base)
        .addScaledVector(dir, L * 0.7)
        .addScaledVector(perp, r.range(-0.14, 0.14) * L)
        .add(new THREE.Vector3(0, -L * 0.04, 0))
        .clone(),
      tmp
        .copy(base)
        .addScaledVector(dir, L)
        .addScaledVector(perp, r.range(-0.18, 0.18) * L)
        .add(new THREE.Vector3(0, L * 0.09, 0))
        .clone(),
    ]);
    const lr = rad(t) * 0.58;
    p.add(
      'pineBark',
      taperedTube(limb, 20, 8, (u) => lr * (1 - 0.78 * u) + 0.015, (u, a) => 0.05 * Math.sin(a * 4 + u * 18)),
    );
    snowBoughPad(
      p,
      r,
      limb.getPointAt(1).add(new THREE.Vector3(0, 0.14, 0)),
      r.range(0.85, 1.25) * (H / 10.5),
      new THREE.Vector2(dir.x, dir.z),
      0.8,
    );

    // Forked gnarled sub-branches with delicate snow-frosted needle fans
    for (const u of [0.46, 0.74]) {
      const sb = limb.getPointAt(u);
      const sang = ang + r.sign() * r.range(0.55, 1.15);
      const sd = new THREE.Vector3(Math.cos(sang), 0, Math.sin(sang));
      const sl = L * r.range(0.28, 0.42);
      const sub = new THREE.CatmullRomCurve3([
        sb,
        sb.clone().addScaledVector(sd, sl * 0.52).add(new THREE.Vector3(0, sl * 0.05, 0)),
        sb.clone().addScaledVector(sd, sl).add(new THREE.Vector3(0, sl * 0.16, 0)),
      ]);
      p.add('pineBark', taperedTube(sub, 10, 6, (w) => lr * 0.42 * (1 - 0.7 * w) + 0.012));
      snowBoughPad(
        p,
        r,
        sub.getPointAt(1).add(new THREE.Vector3(0, 0.1, 0)),
        r.range(0.55, 0.82) * (H / 10.5),
        new THREE.Vector2(sd.x, sd.z),
        0.72,
      );
    }
  }

  // Asymmetric layered crown pads
  const top = trunk.getPointAt(1);
  snowBoughPad(p, r, top.clone().add(new THREE.Vector3(0, 0.18, 0)), 1.0 * (H / 10.5), lean, 0.85);
  snowBoughPad(
    p,
    r,
    top.clone().add(new THREE.Vector3(r.range(-0.7, 0.7), -0.65, r.range(-0.7, 0.7))),
    0.88 * (H / 10.5),
    lean,
    0.78,
  );

  const root = p.build('snowGnarledPine');
  const box = new THREE.Box3().setFromObject(root);
  const size = box.getSize(new THREE.Vector3());
  const contacts = [new THREE.Vector3(0, 0, 0)];
  for (let k = 0; k < 4; k++) {
    const a = (k / 4) * Math.PI * 2 + 0.4;
    contacts.push(new THREE.Vector3(Math.cos(a) * r0 * 1.2, 0, Math.sin(a) * r0 * 1.2));
  }
  root.userData.clipBoxes = [
    new THREE.Box3(new THREE.Vector3(-r0 * 1.2, 0, -r0 * 1.2), new THREE.Vector3(r0 * 1.2, 2.5, r0 * 1.2)),
  ];
  root.userData.embedMax = 0.85;
  root.userData.organic = true;
  return tagAsset(root, { id: 'snowGnarledPine', version: 1, realDims: [size.x, size.y, size.z] }, contacts);
}

export interface WinterTreeSpec {
  height: number;
  seed: number;
}

/**
 * Frosted Alpine Winter Deciduous Tree (挂雪枯枝古树):
 * Matches the intricate snow-rimmed branching trees flanking the right side of the courtyard
 * in `scene_thunderclap.jpg`: twisting dark bark trunk, recursive spreading limbs & fine twigs,
 * dusted with clinging rime snow cushions along upper forks.
 */
export function createFrostedWinterTree(spec: WinterTreeSpec): THREE.Group {
  const r = rng(spec.seed);
  const H = spec.height;
  const p = new Parts();
  const r0 = 0.03 * H;

  const trunkPts: THREE.Vector3[] = [];
  for (let i = 0; i <= 5; i++) {
    const t = i / 5;
    trunkPts.push(new THREE.Vector3(r.range(-0.35, 0.35) * t, t * H * 0.56, r.range(-0.35, 0.35) * t));
  }
  const trunk = new THREE.CatmullRomCurve3(trunkPts);
  p.add('winterTwig', taperedTube(trunk, 20, 9, (t) => r0 * (1 - 0.62 * t) + r0 * 0.3 * Math.exp(-t * 14)));

  const branches = 9;
  for (let b = 0; b < branches; b++) {
    const t = 0.42 + (b / Math.max(1, branches - 1)) * 0.55;
    const base = trunk.getPointAt(Math.min(0.98, t));
    const ang = (b / branches) * Math.PI * 2 + r.range(-0.35, 0.35);
    const L = H * r.range(0.32, 0.48) * (1.12 - 0.35 * t);
    const dir = new THREE.Vector3(Math.cos(ang), r.range(0.52, 0.92), Math.sin(ang)).normalize();
    const mid = base.clone().addScaledVector(dir, L * 0.52).add(new THREE.Vector3(r.range(-0.25, 0.25), 0.18, r.range(-0.25, 0.25)));
    const tip = base.clone().addScaledVector(dir, L).add(new THREE.Vector3(r.range(-0.35, 0.35), 0.22, r.range(-0.35, 0.35)));
    const limb = new THREE.CatmullRomCurve3([base, mid, tip]);
    const lr = r0 * 0.4 * (1 - 0.3 * t);
    p.add('winterTwig', taperedTube(limb, 12, 6, (u) => lr * (1 - 0.78 * u) + 0.01));

    // Delicate multi-forked winter twigs + tiny lacy frosted rime clusters (zero blobby snowballs!)
    for (let s = 0; s < 4; s++) {
      const u = 0.32 + s * 0.22;
      const sb = limb.getPointAt(Math.min(0.96, u));
      const sa = ang + (s % 2 === 0 ? 1 : -1) * r.range(0.45, 1.05);
      const sl = L * r.range(0.28, 0.48);
      const sd = new THREE.Vector3(Math.cos(sa), r.range(0.32, 0.82), Math.sin(sa)).normalize();
      const stip = sb.clone().addScaledVector(sd, sl);
      const smid = sb.clone().lerp(stip, 0.5).add(new THREE.Vector3(0, 0.1, 0));
      p.add('winterTwig', taperedTube(new THREE.CatmullRomCurve3([sb, smid, stip]), 6, 4, (w) => lr * 0.32 * (1 - 0.72 * w) + 0.008));

      // Fine tertiary twigs for airy alpine woodland silhouette
      for (let f = 0; f < 2; f++) {
        const fa = sa + (f === 0 ? 0.55 : -0.55) + r.range(-0.2, 0.2);
        const fl = sl * r.range(0.38, 0.58);
        const fd = new THREE.Vector3(Math.cos(fa), r.range(0.25, 0.75), Math.sin(fa)).normalize();
        const fbase = f === 0 ? smid : stip;
        const ftip = fbase.clone().addScaledVector(fd, fl);
        p.add('winterTwig', taperedTube(new THREE.CatmullRomCurve3([fbase, ftip]), 3, 3, (w) => 0.014 * (1 - 0.55 * w)));

        // Small crisp snow-frost rime cluster clinging to fork (lacy silhouette)
        if (r.next() < 0.65) {
          const puff = new THREE.IcosahedronGeometry(r.range(0.08, 0.16), 1);
          const pos = puff.attributes.position as THREE.BufferAttribute;
          const vv = new THREE.Vector3();
          for (let vi = 0; vi < pos.count; vi++) {
            vv.fromBufferAttribute(pos, vi);
            vv.multiplyScalar(1 + 0.45 * noise3(vv.x * 5 + b, vv.y * 5 + s, vv.z * 5 + f));
            vv.y *= 0.42;
            vv.add(fbase.clone().lerp(ftip, 0.55));
            pos.setXYZ(vi, vv.x, vv.y, vv.z);
          }
          puff.computeVertexNormals();
          p.add('snowDrift', puff);
        }
      }
    }
  }

  const root = p.build('frostedWinterTree');
  const box = new THREE.Box3().setFromObject(root);
  const size = box.getSize(new THREE.Vector3());
  root.userData.clipBoxes = [
    new THREE.Box3(new THREE.Vector3(-r0 * 1.2, 0, -r0 * 1.2), new THREE.Vector3(r0 * 1.2, 2.2, r0 * 1.2)),
  ];
  root.userData.embedMax = 0.85;
  root.userData.organic = true;
  return tagAsset(root, { id: 'frostedWinterTree', version: 1, realDims: [size.x, size.y, size.z] }, [
    new THREE.Vector3(0, 0, 0),
  ]);
}
