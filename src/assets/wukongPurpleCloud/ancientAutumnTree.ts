import * as THREE from 'three';
import { createAutumnLeafClusterGeometry } from '@/styles/photoreal-ornate/ops/autumnSubsurfaceFoliage';
import { PurpleCloudParts, blockoutMaterial, rng, tagAsset, taperedTube, type Rng } from './util';

export interface AncientAutumnTreeResult {
  group: THREE.Group;
  canopyMesh: THREE.InstancedMesh;
  /** World-local twig anchor positions where drifting autumn leaves can spawn. */
  leafSpawnPoints: THREE.Vector3[];
}

export interface HeroAutumnTreeSpec {
  seed?: number;
  scale?: number;
}

export interface HillsideAutumnTreeSpec {
  height: number;
  spread: number;
  seed: number;
  crimson?: boolean;
}

let sharedClusterGeo: THREE.BufferGeometry | null = null;
function getClusterGeo(): THREE.BufferGeometry {
  if (!sharedClusterGeo) {
    sharedClusterGeo = createAutumnLeafClusterGeometry(0.64);
  }
  return sharedClusterGeo;
}

function addCurvedLimb(
  p: PurpleCloudParts,
  pts: THREE.Vector3[],
  rStart: number,
  rEnd: number,
  tubularSegs: number,
  radialSegs: number,
  gnarlAmp: number,
  seedPhase: number,
): THREE.CatmullRomCurve3 {
  const curve = new THREE.CatmullRomCurve3(pts);
  const geo = taperedTube(
    curve,
    tubularSegs,
    radialSegs,
    (t) => rStart * (1 - t) + rEnd * t + rStart * 0.14 * Math.exp(-t * 14),
    (t, a) =>
      gnarlAmp *
      (0.62 * Math.sin(a * 5 + t * 18 + seedPhase) + 0.38 * Math.sin(a * 9 - t * 11 + seedPhase * 1.7)),
  );
  p.add('ancientBark', geo);
  return curve;
}

/**
 * Hero Colossal Twisted Ancient Autumn Tree (紫云山千年古秋树) — modeled on `steam_2.jpg`.
 *
 * Features:
 * - Muscular gnarled dark-bark trunk with gripping exposed buttress roots (`base diameter ~1.35 m`);
 * - 5 sculptural sprawling primary boughs arching boldly left AND sweeping right across the courtyard
 *   sky toward the Daoist pavilion eaves, splitting into sinuous secondary limbs and fine dark twigs;
 * - ~2,650 instanced crossed/cupped alpha-tested autumn leaf sprig clusters (`InstancedMesh`) placed
 *   along outer twigs, preserving airy sunlit sky pockets and casting crisp lacy dappled shadows!
 * - ZERO blob spheres or icosahedrons.
 */
export function createHeroAncientAutumnTree(spec: HeroAutumnTreeSpec = {}): AncientAutumnTreeResult {
  const r = rng(spec.seed ?? 9011);
  const S = spec.scale ?? 1.0;
  const p = new PurpleCloudParts();
  const v = (x: number, y: number, z: number) => new THREE.Vector3(x * S, y * S, z * S);

  // ---- 1. Colossal gnarled muscular trunk (slightly leaning right-upward like steam_2.jpg) ----
  const trunkPts = [
    v(0.0, -0.45, 0.0),
    v(0.08, 0.75, 0.04),
    v(-0.14, 1.95, -0.06),
    v(0.16, 3.15, 0.08),
    v(0.55, 4.35, -0.12),
    v(0.85, 5.45, -0.25),
  ];
  const trunk = new THREE.CatmullRomCurve3(trunkPts);
  const trunkRad = (t: number) =>
    (0.66 * (1 - 0.56 * t) + 0.42 * Math.exp(-t * 9.5) + 0.06 * Math.sin(t * 14)) * S;
  p.add(
    'ancientBark',
    taperedTube(
      trunk,
      56,
      16,
      trunkRad,
      (t, a) =>
        0.09 * Math.sin(a * 6 + t * 22) +
        0.05 * Math.sin(a * 11 - t * 14) +
        0.12 * Math.exp(-t * 7) * Math.cos(a * 5 + 0.7),
    ),
  );

  // ---- 2. Gripping exposed muscular buttress roots anchoring into earth & boulders ----
  const rootAngles = [-2.6, -1.8, -0.95, -0.15, 0.65, 1.55, 2.45];
  rootAngles.forEach((ang, idx) => {
    const a = ang + r.range(-0.15, 0.15);
    const c = Math.cos(a);
    const s = Math.sin(a);
    const len = r.range(1.9, 2.95) * S;
    const rootPts = [
      new THREE.Vector3(c * 0.36 * S, 1.05 * S, s * 0.36 * S),
      new THREE.Vector3(c * len * 0.42, 0.36 * S, s * len * 0.42),
      new THREE.Vector3(c * len * 0.76, 0.08 * S, s * len * 0.76),
      new THREE.Vector3(c * len, -0.35 * S, s * len),
    ];
    addCurvedLimb(p, rootPts, 0.34 * S, 0.08 * S, 16, 9, 0.08, idx * 2.1);
  });

  // Collect leaf sprig cluster placements: position, outward direction, scale
  interface ClusterAnchor {
    pos: THREE.Vector3;
    dir: THREE.Vector3;
    scale: number;
  }
  const clusters: ClusterAnchor[] = [];
  const leafSpawnPoints: THREE.Vector3[] = [];

  const spawnTwigClusters = (
    curve: THREE.CatmullRomCurve3,
    tStart: number,
    tEnd: number,
    density: number,
    baseScale: number,
    spreadRad: number,
  ) => {
    const steps = Math.max(2, Math.round(density));
    const pt = new THREE.Vector3();
    const tan = new THREE.Vector3();
    for (let i = 0; i < steps; i++) {
      const u = tStart + ((i + r.range(0.05, 0.95)) / steps) * (tEnd - tStart);
      curve.getPointAt(Math.min(0.995, Math.max(0.05, u)), pt);
      curve.getTangentAt(Math.min(0.995, Math.max(0.05, u)), tan);

      // Place 2–4 clustered sprigs radiating organically around the twig
      const subCount = i === steps - 1 ? 4 : 2 + Math.floor(r.next() * 2);
      for (let k = 0; k < subCount; k++) {
        const off = new THREE.Vector3(
          r.range(-spreadRad, spreadRad),
          r.range(-spreadRad * 0.42, spreadRad * 0.65),
          r.range(-spreadRad, spreadRad),
        );
        const pos = pt.clone().add(off);
        const dir = off.clone().addScaledVector(tan, 0.4).add(new THREE.Vector3(0, 0.28, 0)).normalize();
        const sc = baseScale * r.range(0.76, 1.32) * S;
        clusters.push({ pos, dir, scale: sc });
        if (k === 0 && r.next() < 0.14) leafSpawnPoints.push(pos.clone());
      }
    }
  };

  // ---- 3. Five iconic sprawling primary boughs (matching steam_2.jpg silhouette!) ----
  const primarySpecs: Array<{
    pts: THREE.Vector3[];
    r0: number;
    r1: number;
    subCount: number;
    subLen: number;
    leafScale: number;
  }> = [
    // Bough 1: Iconic dramatic sweeping RIGHT arch over the courtyard toward the Daoist pavilion!
    {
      pts: [
        trunk.getPointAt(0.68),
        v(2.1, 4.75, 0.25),
        v(4.4, 5.65, 0.05),
        v(6.6, 6.25, -0.35),
        v(8.4, 7.15, -0.55),
      ],
      r0: 0.36 * S,
      r1: 0.065 * S,
      subCount: 7,
      subLen: 2.55 * S,
      leafScale: 1.05,
    },
    // Bough 2: Sweeping LOWER-RIGHT sculptural limb curving gracefully above midground
    {
      pts: [
        trunk.getPointAt(0.52),
        v(1.85, 3.65, 0.95),
        v(3.85, 4.15, 1.25),
        v(5.75, 4.85, 0.95),
      ],
      r0: 0.29 * S,
      r1: 0.055 * S,
      subCount: 6,
      subLen: 2.15 * S,
      leafScale: 0.96,
    },
    // Bough 3: Massive UPPER-LEFT-CENTER crown reaching high against the pale sunlit sky
    {
      pts: [
        trunk.getPointAt(0.95),
        v(0.25, 6.65, -0.18),
        v(-1.35, 7.95, 0.15),
        v(-2.95, 8.95, 0.35),
        v(-4.35, 9.55, 0.15),
      ],
      r0: 0.34 * S,
      r1: 0.058 * S,
      subCount: 8,
      subLen: 2.65 * S,
      leafScale: 1.12,
    },
    // Bough 4: Sweeping LOW-LEFT gnarled arm overarching the misty waterfall gorge (left edge of steam_2.jpg!)
    {
      pts: [
        trunk.getPointAt(0.56),
        v(-1.75, 4.15, 0.35),
        v(-3.85, 4.55, 0.72),
        v(-5.95, 4.25, 0.85),
        v(-7.55, 4.95, 0.65),
      ],
      r0: 0.33 * S,
      r1: 0.06 * S,
      subCount: 7,
      subLen: 2.4 * S,
      leafScale: 1.02,
    },
    // Bough 5: Forward-left overhanging canopy bough (casts crisp lacy dappled shadows onto foreground earth!)
    {
      pts: [
        trunk.getPointAt(0.74),
        v(-0.85, 5.25, 1.55),
        v(-1.65, 5.95, 3.35),
        v(-2.15, 6.45, 4.95),
        v(-1.65, 6.95, 6.15),
      ],
      r0: 0.28 * S,
      r1: 0.05 * S,
      subCount: 6,
      subLen: 2.35 * S,
      leafScale: 1.04,
    },
    // Bough 6: Upper-right sunlit crown soaring high toward top-center sky
    {
      pts: [
        trunk.getPointAt(0.92),
        v(1.65, 6.85, -0.35),
        v(3.15, 8.25, -0.65),
        v(4.85, 9.15, -0.85),
      ],
      r0: 0.27 * S,
      r1: 0.05 * S,
      subCount: 6,
      subLen: 2.25 * S,
      leafScale: 1.06,
    },
    // Bough 7: Back-left depth limb giving full 3D silhouette from top45 & overview
    {
      pts: [
        trunk.getPointAt(0.64),
        v(-1.55, 4.85, -1.65),
        v(-3.45, 5.85, -3.15),
        v(-5.15, 6.65, -4.15),
      ],
      r0: 0.26 * S,
      r1: 0.05 * S,
      subCount: 5,
      subLen: 2.2 * S,
      leafScale: 1.0,
    },
  ];

  const up = new THREE.Vector3(0, 1, 0);

  primarySpecs.forEach((bs, bIdx) => {
    const bCurve = addCurvedLimb(p, bs.pts, bs.r0, bs.r1, 26, 10, 0.075, bIdx * 3.1 + 1.2);

    // Outer tip clusters of primary bough
    spawnTwigClusters(bCurve, 0.65, 1.0, 5, bs.leafScale * 1.05, 0.72 * S);

    // Secondary sinuous limbs branching off each primary bough
    for (let sIdx = 0; sIdx < bs.subCount; sIdx++) {
      const u = 0.26 + (0.72 * sIdx) / Math.max(1, bs.subCount - 1) + r.range(-0.04, 0.04);
      const uc = Math.min(0.96, Math.max(0.22, u));
      const origin = bCurve.getPointAt(uc);
      const tangent = bCurve.getTangentAt(uc);
      const side = new THREE.Vector3().crossVectors(tangent, up);
      if (side.lengthSq() < 1e-4) side.set(1, 0, 0);
      side.normalize();

      const flip = sIdx % 2 === 0 ? 1 : -1;
      const yawSpread = r.range(0.55, 1.05) * flip;
      const dir = tangent
        .clone()
        .multiplyScalar(r.range(0.45, 0.85))
        .addScaledVector(side, yawSpread)
        .add(new THREE.Vector3(0, r.range(0.22, 0.68), 0))
        .normalize();

      const len = bs.subLen * r.range(0.75, 1.2) * (1.1 - 0.35 * uc);
      const mid1 = origin
        .clone()
        .addScaledVector(dir, len * 0.46)
        .add(new THREE.Vector3(r.range(-0.25, 0.25) * S, r.range(0.1, 0.42) * S, r.range(-0.25, 0.25) * S));
      const tip = origin
        .clone()
        .addScaledVector(dir, len)
        .add(new THREE.Vector3(r.range(-0.35, 0.35) * S, r.range(0.18, 0.58) * S, r.range(-0.35, 0.35) * S));

      const sr0 = (bs.r0 * (1 - uc) + bs.r1 * uc) * 0.66;
      const sCurve = addCurvedLimb(p, [origin, mid1, tip], sr0, 0.024 * S, 12, 7, 0.06, bIdx * 13 + sIdx);

      // Foliage sprigs along outer 60% of secondary limb
      spawnTwigClusters(sCurve, 0.38, 1.0, 5, bs.leafScale * 0.96, 0.68 * S);

      // Tertiary dark calligraphic twigs (crucial for steam_2.jpg fine lacy branch silhouette!)
      const twigCount = 3;
      for (let tIdx = 0; tIdx < twigCount; tIdx++) {
        const tu = 0.38 + (0.58 * tIdx) / (twigCount - 1);
        const tOrig = sCurve.getPointAt(tu);
        const tTan = sCurve.getTangentAt(tu);
        const tSide = new THREE.Vector3().crossVectors(tTan, up);
        if (tSide.lengthSq() < 1e-4) tSide.set(0, 0, 1);
        tSide.normalize();

        const tFlip = (tIdx + sIdx) % 2 === 0 ? 1 : -1;
        const tDir = tTan
          .clone()
          .multiplyScalar(0.65)
          .addScaledVector(tSide, tFlip * r.range(0.5, 0.95))
          .add(new THREE.Vector3(0, r.range(0.18, 0.62), 0))
          .normalize();
        const tLen = len * r.range(0.42, 0.68);
        const tMid = tOrig.clone().addScaledVector(tDir, tLen * 0.52).add(new THREE.Vector3(0, 0.14 * S, 0));
        const tTip = tOrig.clone().addScaledVector(tDir, tLen).add(new THREE.Vector3(0, 0.28 * S, 0));
        const tCurve = addCurvedLimb(p, [tOrig, tMid, tTip], sr0 * 0.42, 0.012 * S, 7, 5, 0.04, tIdx * 5 + sIdx);

        spawnTwigClusters(tCurve, 0.35, 1.0, 4, bs.leafScale * 0.88, 0.56 * S);
      }
    }
  });

  // Build dark-bark skeleton mesh group
  const root = p.build('heroAncientAutumnTree');

  // ---- 4. Instanced alpha-tested autumn leaf sprig clusters (ZERO sphere blobs!) ----
  const clusterGeo = getClusterGeo();
  const canopyMesh = new THREE.InstancedMesh(clusterGeo, blockoutMaterial('autumnCanopy', true), clusters.length);
  canopyMesh.name = 'heroAncientAutumnTree/autumnCanopy';
  canopyMesh.userData.role = 'autumnCanopy';
  canopyMesh.userData.isFoliageCluster = true;
  canopyMesh.castShadow = true;
  canopyMesh.receiveShadow = true;

  const dummy = new THREE.Object3D();
  const yAxis = new THREE.Vector3(0, 1, 0);
  const qAlign = new THREE.Quaternion();
  const qSpin = new THREE.Quaternion();
  for (let i = 0; i < clusters.length; i++) {
    const cl = clusters[i];
    dummy.position.copy(cl.pos);
    qAlign.setFromUnitVectors(yAxis, cl.dir);
    qSpin.setFromEuler(new THREE.Euler(r.range(-0.45, 0.45), r.range(0, Math.PI * 2), r.range(-0.45, 0.45)));
    dummy.quaternion.copy(qAlign).multiply(qSpin);
    const sx = cl.scale * r.range(0.88, 1.15);
    const sy = cl.scale * r.range(0.82, 1.12);
    const sz = cl.scale * r.range(0.88, 1.15);
    dummy.scale.set(sx, sy, sz);
    dummy.updateMatrix();
    canopyMesh.setMatrixAt(i, dummy.matrix);
  }
  canopyMesh.instanceMatrix.needsUpdate = true;
  canopyMesh.computeBoundingBox();
  canopyMesh.computeBoundingSphere();
  root.add(canopyMesh);

  // Measure real dims & attach grounding metadata
  const box = new THREE.Box3().setFromObject(root);
  const size = box.getSize(new THREE.Vector3());
  const contacts = [
    new THREE.Vector3(0, 0, 0),
    new THREE.Vector3(1.1 * S, 0, 0.5 * S),
    new THREE.Vector3(-1.1 * S, 0, 0.5 * S),
    new THREE.Vector3(0, 0, -1.1 * S),
  ];
  root.userData.clipBoxes = [new THREE.Box3(new THREE.Vector3(-0.7 * S, 0, -0.7 * S), new THREE.Vector3(0.7 * S, 3.2 * S, 0.7 * S))];
  root.userData.embedMax = 0.75;
  root.userData.organic = true;
  tagAsset(root, { id: 'heroAncientAutumnTree', version: 1, realDims: [size.x, size.y, size.z] }, contacts);

  return { group: root, canopyMesh, leafSpawnPoints };
}

/**
 * Secondary Hillside Autumn Maple / Golden-Olive Mountain Tree (matching scene_purple_cloud.jpg).
 * Uses gnarled slender trunk + branching limbs + instanced alpha-tested sprig clusters.
 */
export function createHillsideAutumnTree(spec: HillsideAutumnTreeSpec): THREE.Group {
  const r: Rng = rng(spec.seed);
  const H = spec.height;
  const W = spec.spread;
  const p = new PurpleCloudParts();
  const r0 = Math.max(0.14, 0.032 * H);

  const leanX = r.range(-0.14, 0.14) * H;
  const leanZ = r.range(-0.14, 0.14) * H;
  const trunkPts = [
    new THREE.Vector3(0, -0.4, 0),
    new THREE.Vector3(leanX * 0.25, H * 0.25, leanZ * 0.25),
    new THREE.Vector3(leanX * 0.65 + r.range(-0.22, 0.22), H * 0.55, leanZ * 0.65 + r.range(-0.22, 0.22)),
    new THREE.Vector3(leanX, H * 0.84, leanZ),
  ];
  const trunk = addCurvedLimb(p, trunkPts, r0, r0 * 0.22, 16, 8, 0.06, spec.seed);

  const anchors: Array<{ pos: THREE.Vector3; dir: THREE.Vector3; scale: number }> = [];
  const limbCount = 5 + Math.floor(r.next() * 3);
  for (let i = 0; i < limbCount; i++) {
    const u = 0.42 + (0.55 * i) / Math.max(1, limbCount - 1);
    const orig = trunk.getPointAt(Math.min(0.98, u));
    const ang = (i * 2.39996) + r.range(-0.35, 0.35);
    const dir = new THREE.Vector3(Math.cos(ang), r.range(0.32, 0.72), Math.sin(ang)).normalize();
    const len = W * r.range(0.45, 0.85) * (1.12 - 0.35 * u);
    const mid = orig.clone().addScaledVector(dir, len * 0.52).add(new THREE.Vector3(0, 0.18, 0));
    const tip = orig.clone().addScaledVector(dir, len).add(new THREE.Vector3(0, 0.32, 0));
    const lCurve = addCurvedLimb(p, [orig, mid, tip], r0 * 0.48 * (1 - 0.4 * u), 0.02, 8, 6, 0.04, i * 3 + spec.seed);

    for (let k = 0; k < 18; k++) {
      const tu = r.range(0.32, 1.0);
      const pt = lCurve.getPointAt(tu);
      const spread = W * 0.22;
      const pos = pt.clone().add(new THREE.Vector3(r.range(-spread, spread), r.range(-spread * 0.4, spread * 0.6), r.range(-spread, spread)));
      anchors.push({
        pos,
        dir: dir.clone().add(new THREE.Vector3(r.range(-0.4, 0.4), 0.4, r.range(-0.4, 0.4))).normalize(),
        scale: r.range(0.85, 1.38) * (H / 7.5),
      });
    }
  }

  const root = p.build(spec.crimson ? 'hillsideCrimsonMaple' : 'hillsideGoldenTree');
  const role = spec.crimson ? 'autumnCanopyCrimson' : 'autumnCanopy';
  const canopy = new THREE.InstancedMesh(getClusterGeo(), blockoutMaterial(role, true), anchors.length);
  canopy.name = `${root.name}/${role}`;
  canopy.userData.role = role;
  canopy.userData.isFoliageCluster = true;
  canopy.castShadow = true;
  canopy.receiveShadow = true;

  const dummy = new THREE.Object3D();
  for (let i = 0; i < anchors.length; i++) {
    const a = anchors[i];
    dummy.position.copy(a.pos);
    dummy.rotation.set(r.range(-0.6, 0.6), r.range(0, Math.PI * 2), r.range(-0.6, 0.6));
    dummy.scale.setScalar(a.scale);
    dummy.updateMatrix();
    canopy.setMatrixAt(i, dummy.matrix);
  }
  canopy.instanceMatrix.needsUpdate = true;
  canopy.computeBoundingBox();
  canopy.computeBoundingSphere();
  root.add(canopy);

  const box = new THREE.Box3().setFromObject(root);
  const size = box.getSize(new THREE.Vector3());
  root.userData.embedMax = 0.75;
  root.userData.organic = true;
  tagAsset(root, { id: root.name, version: 1, realDims: [size.x, size.y, size.z] }, [new THREE.Vector3(0, 0, 0)]);
  return root;
}
