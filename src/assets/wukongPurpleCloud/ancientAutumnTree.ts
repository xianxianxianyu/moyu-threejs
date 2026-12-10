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
    // Tighter 0.50m sprig rosette for finer, lacier individual autumn leaf breakup (matching steam_2.jpg!)
    sharedClusterGeo = createAutumnLeafClusterGeometry(0.50);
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
  collarFlare = 0.24,
): THREE.CatmullRomCurve3 {
  const curve = new THREE.CatmullRomCurve3(pts);
  const geo = taperedTube(
    curve,
    tubularSegs,
    radialSegs,
    (t) => {
      const smoothT = Math.pow(t, 0.85);
      return rStart * (1 - smoothT) + rEnd * smoothT + rStart * collarFlare * Math.exp(-t * 10);
    },
    // Gentle organic longitudinal bark ridges (low angular frequency avoids sharp triangular spikes!)
    (t, a) =>
      gnarlAmp *
      (0.68 * Math.sin(a * 4 + t * 12 + seedPhase) + 0.32 * Math.sin(a * 7 - t * 8 + seedPhase * 1.4)),
  );
  p.add('ancientBark', geo);
  return curve;
}

/**
 * Hero Colossal Twisted Ancient Autumn Tree (紫云山千年古秋树) — modeled on `steam_2.jpg`.
 *
 * Features:
 * - Muscular gnarled dark-bark trunk with organically flared buttress roots;
 * - 7 sinuous S-curved primary boughs smoothly flaring out of the trunk (zero angular joints),
 *   arching boldly left AND sweeping horizontally right over the courtyard toward the Daoist pavilion;
 * - Dense calligraphic network of curved secondary boughs & delicate dark tertiary twigs weaving
 *   out into and through ~2,850 tightened alpha-tested golden autumn leaf sprig clusters;
 * - ZERO blob spheres or icosahedrons.
 */
export function createHeroAncientAutumnTree(spec: HeroAutumnTreeSpec = {}): AncientAutumnTreeResult {
  const r = rng(spec.seed ?? 9011);
  const S = spec.scale ?? 1.0;
  const p = new PurpleCloudParts();
  const v = (x: number, y: number, z: number) => new THREE.Vector3(x * S, y * S, z * S);

  // ---- 1. Colossal sinuous gnarled trunk with smooth organic muscular twist ----
  const trunkPts = [
    v(0.0, -0.5, 0.0),
    v(0.06, 0.72, 0.05),
    v(-0.22, 1.85, -0.04),
    v(0.12, 3.05, 0.06),
    v(0.58, 4.18, -0.10),
    v(0.92, 5.25, -0.22),
  ];
  const trunk = new THREE.CatmullRomCurve3(trunkPts);
  const trunkRad = (t: number) =>
    (0.64 * (1 - 0.52 * t) + 0.44 * Math.exp(-t * 8.5) + 0.045 * Math.sin(t * 11)) * S;
  p.add(
    'ancientBark',
    taperedTube(
      trunk,
      60,
      18,
      trunkRad,
      (t, a) =>
        0.055 * Math.sin(a * 5 + t * 14) +
        0.032 * Math.sin(a * 8 - t * 9) +
        0.10 * Math.exp(-t * 6.5) * Math.cos(a * 5 + 0.6),
    ),
  );

  // ---- 2. Organic flared muscular buttress roots gripping earth & mossy boulders ----
  const rootAngles = [-2.6, -1.8, -0.95, -0.15, 0.65, 1.55, 2.45];
  rootAngles.forEach((ang, idx) => {
    const a = ang + r.range(-0.15, 0.15);
    const c = Math.cos(a);
    const s = Math.sin(a);
    const len = r.range(1.9, 2.95) * S;
    const rootPts = [
      new THREE.Vector3(c * 0.25 * S, 1.15 * S, s * 0.25 * S),
      new THREE.Vector3(c * len * 0.40, 0.40 * S, s * len * 0.40),
      new THREE.Vector3(c * len * 0.74, 0.10 * S, s * len * 0.74),
      new THREE.Vector3(c * len, -0.35 * S, s * len),
    ];
    addCurvedLimb(p, rootPts, 0.34 * S, 0.08 * S, 18, 10, 0.045, idx * 2.1, 0.2);
  });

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
      const u = tStart + ((i + r.range(0.06, 0.94)) / steps) * (tEnd - tStart);
      curve.getPointAt(Math.min(0.995, Math.max(0.05, u)), pt);
      curve.getTangentAt(Math.min(0.995, Math.max(0.05, u)), tan);

      const subCount = i === steps - 1 ? 4 : 2 + Math.floor(r.next() * 2);
      for (let k = 0; k < subCount; k++) {
        const off = new THREE.Vector3(
          r.range(-spreadRad, spreadRad),
          r.range(-spreadRad * 0.38, spreadRad * 0.62),
          r.range(-spreadRad, spreadRad),
        );
        const pos = pt.clone().add(off);
        const dir = off.clone().addScaledVector(tan, 0.42).add(new THREE.Vector3(0, 0.30, 0)).normalize();
        const sc = baseScale * r.range(0.74, 1.24) * S;
        clusters.push({ pos, dir, scale: sc });
        if (k === 0 && r.next() < 0.14) leafSpawnPoints.push(pos.clone());
      }
    }
  };

  // ---- 3. Seven organically sinuous gnarled primary boughs (smooth flared collars, S-curves like steam_2.jpg!) ----
  const primarySpecs: Array<{
    pts: THREE.Vector3[];
    r0: number;
    r1: number;
    subCount: number;
    subLen: number;
    leafScale: number;
  }> = [
    // Bough 1: Iconic sweeping RIGHT gnarled S-arch overarching the courtyard toward the Daoist pavilion roof!
    {
      pts: [
        trunk.getPointAt(0.64),
        v(1.25, 4.10, 0.15),
        v(2.65, 4.78, 0.35),
        v(4.45, 5.20, 0.12),
        v(6.35, 5.88, -0.28),
        v(8.15, 6.45, -0.45),
        v(9.45, 7.10, -0.62),
      ],
      r0: 0.34 * S,
      r1: 0.048 * S,
      subCount: 7,
      subLen: 2.35 * S,
      leafScale: 1.02,
    },
    // Bough 2: Sweeping LOWER-RIGHT sculptural gnarled bough dipping gently then curving upward
    {
      pts: [
        trunk.getPointAt(0.50),
        v(1.10, 3.28, 0.42),
        v(2.45, 3.68, 0.92),
        v(3.95, 3.92, 1.12),
        v(5.45, 4.48, 0.85),
        v(6.65, 5.05, 0.55),
      ],
      r0: 0.27 * S,
      r1: 0.042 * S,
      subCount: 6,
      subLen: 1.95 * S,
      leafScale: 0.94,
    },
    // Bough 3: Tall twisting UPPER-LEFT-CENTER crown framing the pale morning sky
    {
      pts: [
        trunk.getPointAt(0.94),
        v(0.55, 6.05, -0.18),
        v(-0.45, 7.10, 0.08),
        v(-1.85, 7.95, 0.28),
        v(-3.35, 8.78, 0.18),
        v(-4.85, 9.45, -0.05),
      ],
      r0: 0.32 * S,
      r1: 0.046 * S,
      subCount: 8,
      subLen: 2.45 * S,
      leafScale: 1.08,
    },
    // Bough 4: Sweeping gnarled LOW-LEFT arm twisting gracefully toward the left gorge
    {
      pts: [
        trunk.getPointAt(0.54),
        v(-1.05, 3.55, 0.18),
        v(-2.55, 4.18, 0.52),
        v(-4.35, 4.02, 0.78),
        v(-6.05, 4.48, 0.65),
        v(-7.65, 5.12, 0.42),
      ],
      r0: 0.31 * S,
      r1: 0.046 * S,
      subCount: 7,
      subLen: 2.25 * S,
      leafScale: 1.0,
    },
    // Bough 5: Shorter gracefully curved forward-left bough (lets golden afternoon sun blaze onto foreground earth!)
    {
      pts: [
        trunk.getPointAt(0.72),
        v(-0.45, 4.65, 0.82),
        v(-1.25, 5.45, 1.95),
        v(-1.75, 6.05, 2.95),
        v(-1.35, 6.72, 3.65),
      ],
      r0: 0.25 * S,
      r1: 0.040 * S,
      subCount: 5,
      subLen: 1.95 * S,
      leafScale: 0.96,
    },
    // Bough 6: Soaring UPPER-RIGHT sculptural crown arching toward top-center sky
    {
      pts: [
        trunk.getPointAt(0.90),
        v(1.35, 6.12, -0.32),
        v(2.45, 7.32, -0.58),
        v(3.85, 8.15, -0.78),
        v(5.35, 8.95, -0.95),
      ],
      r0: 0.25 * S,
      r1: 0.042 * S,
      subCount: 6,
      subLen: 2.15 * S,
      leafScale: 1.02,
    },
    // Bough 7: Back-left depth limb giving full 3D crown volume from top45 & overview
    {
      pts: [
        trunk.getPointAt(0.62),
        v(-1.15, 4.45, -1.15),
        v(-2.65, 5.38, -2.45),
        v(-4.15, 6.18, -3.55),
        v(-5.35, 6.85, -4.35),
      ],
      r0: 0.25 * S,
      r1: 0.042 * S,
      subCount: 5,
      subLen: 2.1 * S,
      leafScale: 0.98,
    },
  ];

  const up = new THREE.Vector3(0, 1, 0);

  primarySpecs.forEach((bs, bIdx) => {
    const bCurve = addCurvedLimb(p, bs.pts, bs.r0, bs.r1, 32, 14, 0.045, bIdx * 3.1 + 1.2, 0.28);

    // Outer tip clusters of primary bough
    spawnTwigClusters(bCurve, 0.62, 1.0, 5, bs.leafScale * 1.02, 0.62 * S);

    // Sinuous curved secondary limbs branching organically off each primary bough
    for (let sIdx = 0; sIdx < bs.subCount; sIdx++) {
      const u = 0.24 + (0.74 * sIdx) / Math.max(1, bs.subCount - 1) + r.range(-0.04, 0.04);
      const uc = Math.min(0.96, Math.max(0.20, u));
      const origin = bCurve.getPointAt(uc);
      const tangent = bCurve.getTangentAt(uc);
      const side = new THREE.Vector3().crossVectors(tangent, up);
      if (side.lengthSq() < 1e-4) side.set(1, 0, 0);
      side.normalize();

      const flip = sIdx % 2 === 0 ? 1 : -1;
      const yawSpread = r.range(0.52, 1.02) * flip;
      const dir = tangent
        .clone()
        .multiplyScalar(r.range(0.45, 0.85))
        .addScaledVector(side, yawSpread)
        .add(new THREE.Vector3(0, r.range(0.18, 0.62), 0))
        .normalize();

      const len = bs.subLen * r.range(0.75, 1.22) * (1.1 - 0.32 * uc);
      // 4-point S-curved secondary bough so branches twist naturally instead of poking straight out!
      const p1 = origin
        .clone()
        .addScaledVector(dir, len * 0.34)
        .addScaledVector(side, flip * 0.16 * len)
        .add(new THREE.Vector3(0, r.range(-0.08, 0.24) * S, 0));
      const p2 = origin
        .clone()
        .addScaledVector(dir, len * 0.68)
        .addScaledVector(side, -flip * 0.12 * len)
        .add(new THREE.Vector3(0, r.range(0.12, 0.38) * S, 0));
      const tip = origin
        .clone()
        .addScaledVector(dir, len)
        .add(new THREE.Vector3(r.range(-0.28, 0.28) * S, r.range(0.22, 0.56) * S, r.range(-0.28, 0.28) * S));

      const sr0 = (bs.r0 * (1 - uc) + bs.r1 * uc) * 0.62;
      const sCurve = addCurvedLimb(p, [origin, p1, p2, tip], sr0, 0.020 * S, 16, 10, 0.035, bIdx * 13 + sIdx, 0.24);

      spawnTwigClusters(sCurve, 0.36, 1.0, 5, bs.leafScale * 0.94, 0.58 * S);

      // Calligraphic twisting dark tertiary twigs weaving right through the golden canopy!
      const twigCount = 4;
      for (let tIdx = 0; tIdx < twigCount; tIdx++) {
        const tu = 0.30 + (0.66 * tIdx) / (twigCount - 1);
        const tOrig = sCurve.getPointAt(tu);
        const tTan = sCurve.getTangentAt(tu);
        const tSide = new THREE.Vector3().crossVectors(tTan, up);
        if (tSide.lengthSq() < 1e-4) tSide.set(0, 0, 1);
        tSide.normalize();

        const tFlip = (tIdx + sIdx) % 2 === 0 ? 1 : -1;
        const tDir = tTan
          .clone()
          .multiplyScalar(0.62)
          .addScaledVector(tSide, tFlip * r.range(0.45, 0.95))
          .add(new THREE.Vector3(0, r.range(0.16, 0.58), 0))
          .normalize();
        const tLen = len * r.range(0.45, 0.74);
        const tMid = tOrig
          .clone()
          .addScaledVector(tDir, tLen * 0.50)
          .addScaledVector(tSide, -tFlip * 0.14 * tLen)
          .add(new THREE.Vector3(0, 0.14 * S, 0));
        const tTip = tOrig.clone().addScaledVector(tDir, tLen).add(new THREE.Vector3(0, 0.30 * S, 0));
        const tCurve = addCurvedLimb(p, [tOrig, tMid, tTip], sr0 * 0.40, 0.009 * S, 9, 6, 0.02, tIdx * 5 + sIdx, 0.15);

        spawnTwigClusters(tCurve, 0.34, 0.96, 3, bs.leafScale * 0.86, 0.48 * S);
      }
    }
  });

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
    const sx = cl.scale * r.range(0.86, 1.14);
    const sy = cl.scale * r.range(0.82, 1.10);
    const sz = cl.scale * r.range(0.86, 1.14);
    dummy.scale.set(sx, sy, sz);
    dummy.updateMatrix();
    canopyMesh.setMatrixAt(i, dummy.matrix);
  }
  canopyMesh.instanceMatrix.needsUpdate = true;
  canopyMesh.computeBoundingBox();
  canopyMesh.computeBoundingSphere();
  root.add(canopyMesh);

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
    new THREE.Vector3(0, -0.45, 0),
    new THREE.Vector3(leanX * 0.25, H * 0.25, leanZ * 0.25),
    new THREE.Vector3(leanX * 0.65 + r.range(-0.22, 0.22), H * 0.55, leanZ * 0.65 + r.range(-0.22, 0.22)),
    new THREE.Vector3(leanX, H * 0.84, leanZ),
  ];
  const trunk = addCurvedLimb(p, trunkPts, r0, r0 * 0.20, 18, 9, 0.035, spec.seed, 0.2);

  const anchors: Array<{ pos: THREE.Vector3; dir: THREE.Vector3; scale: number }> = [];
  const limbCount = 5 + Math.floor(r.next() * 3);
  for (let i = 0; i < limbCount; i++) {
    const u = 0.40 + (0.56 * i) / Math.max(1, limbCount - 1);
    const orig = trunk.getPointAt(Math.min(0.98, u));
    const ang = i * 2.39996 + r.range(-0.35, 0.35);
    const dir = new THREE.Vector3(Math.cos(ang), r.range(0.32, 0.72), Math.sin(ang)).normalize();
    const len = W * r.range(0.45, 0.85) * (1.12 - 0.35 * u);
    const mid = orig.clone().addScaledVector(dir, len * 0.52).add(new THREE.Vector3(0, 0.18, 0));
    const tip = orig.clone().addScaledVector(dir, len).add(new THREE.Vector3(0, 0.32, 0));
    const lCurve = addCurvedLimb(p, [orig, mid, tip], r0 * 0.46 * (1 - 0.4 * u), 0.018, 10, 7, 0.025, i * 3 + spec.seed, 0.18);

    for (let k = 0; k < 20; k++) {
      const tu = r.range(0.30, 1.0);
      const pt = lCurve.getPointAt(tu);
      const spread = W * 0.22;
      const pos = pt.clone().add(new THREE.Vector3(r.range(-spread, spread), r.range(-spread * 0.4, spread * 0.6), r.range(-spread, spread)));
      anchors.push({
        pos,
        dir: dir.clone().add(new THREE.Vector3(r.range(-0.4, 0.4), 0.4, r.range(-0.4, 0.4))).normalize(),
        scale: r.range(0.88, 1.42) * (H / 7.5),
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
