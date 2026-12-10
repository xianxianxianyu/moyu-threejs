import * as THREE from 'three';
import {
  buildLoftedTube,
  makeRoleMesh,
  mergeGeos,
  normalizeGeometry,
  rng,
  tagAsset,
  type Rng,
} from './util';

export interface GnarledTreeSpec {
  id: string;
  seed: number;
  scale: number;
  lean: [number, number];
  /** `'sprawl'` = ancient gnarled horizontal bonsai-like desert tree (left hero); `'lacy'` = spreading upright silhouette (right cliff). */
  archetype?: 'sprawl' | 'lacy';
  detail: 'hero' | 'bg';
}

/**
 * Twisted, skeletal, leafless ancient desert tree (`photoreal-ornate` dark mythic silhouette).
 * Matches BOTH iconic trees in `steam_1.jpg`:
 *   - `'sprawl'` (Left Hero): heavy gnarled crooked trunk with sweeping horizontal tortured boughs
 *     arching dramatically across the upper-left foreground frame!
 *   - `'lacy'` (Right Cliff): slender bifurcating twisted desert tree fanning lacy dark dead twigs
 *     across the bright sunlit desert canyon sky gap!
 */
export function createGnarledDesertTree(spec: GnarledTreeSpec): THREE.Group {
  const r = rng(spec.seed);
  const geos: THREE.BufferGeometry[] = [];
  const s = spec.scale;
  const archetype = spec.archetype ?? 'lacy';
  const maxDepth = spec.detail === 'hero' ? 4 : 3;

  // 1. Gnarled root buttresses gripping down into the sandstone rock
  const rootCount = spec.detail === 'hero' ? 5 : 3;
  for (let i = 0; i < rootCount; i++) {
    const ang = (i / rootCount) * Math.PI * 2 + r.range(-0.35, 0.35);
    const reach = r.range(1.6, 2.8) * s;
    const curve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(Math.cos(ang) * 0.28 * s, 1.1 * s, Math.sin(ang) * 0.28 * s),
      new THREE.Vector3(Math.cos(ang + 0.22) * reach * 0.45, 0.32 * s, Math.sin(ang + 0.22) * reach * 0.45),
      new THREE.Vector3(Math.cos(ang - 0.14) * reach * 0.82, -0.18 * s, Math.sin(ang - 0.14) * reach * 0.82),
      new THREE.Vector3(Math.cos(ang) * reach, -0.7 * s, Math.sin(ang) * reach),
    ]);
    geos.push(
      normalizeGeometry(
        buildLoftedTube(curve, (t) => (0.3 - 0.22 * t) * s, 7, 10, {
          flutes: 3,
          fluteDepth: 0.18,
          wobble: 0.12,
          seed: spec.seed + i * 3.1,
        }),
        (i * 0.23) % 1,
      ),
    );
  }

  // 2. Recursive gnarled branch generator with strong crooked elbow bends
  function spawnBranch(
    origin: THREE.Vector3,
    dir: THREE.Vector3,
    length: number,
    radStart: number,
    radEnd: number,
    depth: number,
    branchSeed: number,
  ): void {
    const segs = depth === 0 ? 6 : depth === 1 ? 5 : 3;
    const pts: THREE.Vector3[] = [origin.clone()];
    const curPos = origin.clone();
    const curDir = dir.clone().normalize();
    const stepLen = length / segs;

    for (let k = 1; k <= segs; k++) {
      const t = k / segs;
      const twistAmp = depth === 0 ? 0.46 : depth === 1 ? 0.58 : 0.68;
      curDir.x += r.range(-twistAmp, twistAmp) + (depth <= 1 ? spec.lean[0] * (archetype === 'sprawl' ? 0.28 : 0.12) : 0);
      curDir.z += r.range(-twistAmp, twistAmp) + (depth <= 1 ? spec.lean[1] * 0.16 : 0);
      if (archetype === 'sprawl' && depth === 1) {
        // Sweeping horizontal tortured desert boughs with gnarled S-undulation
        curDir.y += r.range(-0.28, 0.24) + (t > 0.65 ? 0.16 : -0.06);
      } else {
        curDir.y += depth >= 2 ? r.range(-0.18, 0.34) + 0.12 * t : r.range(0.05, 0.32);
      }
      curDir.normalize();
      curPos.addScaledVector(curDir, stepLen);
      pts.push(curPos.clone());
    }

    const curve = new THREE.CatmullRomCurve3(pts);
    const radialSegs = depth === 0 ? 10 : depth === 1 ? 7 : depth === 2 ? 5 : 4;
    const tubularSegs = depth === 0 ? 18 : depth === 1 ? 13 : depth === 2 ? 8 : 5;
    geos.push(
      normalizeGeometry(
        buildLoftedTube(
          curve,
          (t) => THREE.MathUtils.lerp(radStart, radEnd, Math.pow(t, 0.82)),
          radialSegs,
          tubularSegs,
          {
            flutes: depth <= 1 ? 4 : 0,
            fluteDepth: depth === 0 ? 0.18 : 0.11,
            wobble: depth <= 1 ? 0.11 : 0.06,
            seed: branchSeed,
            capEnds: depth <= 1,
          },
        ),
        (branchSeed * 0.17) % 1,
      ),
    );

    if (depth >= maxDepth) return;

    const childCount =
      depth === 0
        ? (spec.detail === 'hero' ? 6 : 4)
        : depth === 1
          ? (spec.detail === 'hero' ? 4 : 3)
          : depth === 2
            ? (spec.detail === 'hero' ? 3 : 2)
            : 2;

    for (let c = 0; c < childCount; c++) {
      const attachT = c === childCount - 1 ? 0.96 : THREE.MathUtils.lerp(0.32, 0.88, c / Math.max(1, childCount - 1)) + r.range(-0.05, 0.05);
      const tClamped = Math.max(0.25, Math.min(0.98, attachT));
      const attachPos = curve.getPointAt(tClamped);
      const parentTan = curve.getTangentAt(tClamped);
      const parentRad = THREE.MathUtils.lerp(radStart, radEnd, Math.pow(tClamped, 0.82));

      const spreadAz = (c / childCount) * Math.PI * 2 + r.range(-0.55, 0.55) + depth * 1.15;
      const horizBias = archetype === 'sprawl' ? 0.92 : 0.68;
      const upBias = archetype === 'sprawl' ? (depth === 0 ? 0.25 : 0.34) : 0.62;
      const childDir = new THREE.Vector3(
        Math.cos(spreadAz) * horizBias + spec.lean[0] * (depth === 0 ? 0.72 : 0.25),
        upBias + r.range(-0.18, 0.32),
        Math.sin(spreadAz) * horizBias * 0.75 + spec.lean[1] * 0.25,
      )
        .addScaledVector(parentTan, 0.36)
        .normalize();

      const childLen = length * (archetype === 'sprawl' && depth === 0 ? r.range(0.75, 1.05) : r.range(0.58, 0.78));
      const childRadStart = Math.max(0.014, parentRad * r.range(0.56, 0.74));
      const childRadEnd = Math.max(0.009, childRadStart * r.range(0.32, 0.52));

      spawnBranch(attachPos, childDir, childLen, childRadStart, childRadEnd, depth + 1, branchSeed + c * 17.3 + depth * 5.7);
    }
  }

  // Primary gnarled twisted trunk
  const trunkDir = new THREE.Vector3(spec.lean[0] * 0.45, 0.92, spec.lean[1] * 0.25).normalize();
  spawnBranch(
    new THREE.Vector3(0, -0.4 * s, 0),
    trunkDir,
    (archetype === 'sprawl' ? 4.4 : 4.8) * s,
    (archetype === 'sprawl' ? 0.64 : 0.44) * s,
    (archetype === 'sprawl' ? 0.28 : 0.2) * s,
    0,
    spec.seed * 0.13 + 1.1,
  );

  // Extra sprawling gnarled horizontal boughs arching over the left/right edges of the hero frame
  if (spec.detail === 'hero' && archetype === 'sprawl') {
    const bough1 = new THREE.Vector3(spec.lean[0] * 1.1, 0.28, 0.35).normalize();
    spawnBranch(
      new THREE.Vector3(spec.lean[0] * 0.3 * s, 2.3 * s, 0.1 * s),
      bough1,
      6.4 * s,
      0.38 * s,
      0.1 * s,
      1,
      spec.seed * 0.29 + 7.7,
    );
    const bough2 = new THREE.Vector3(spec.lean[0] * 0.85, 0.62, -0.15).normalize();
    spawnBranch(
      new THREE.Vector3(spec.lean[0] * 0.5 * s, 3.6 * s, 0.0),
      bough2,
      5.8 * s,
      0.32 * s,
      0.09 * s,
      1,
      spec.seed * 0.41 + 13.3,
    );
  }

  const group = new THREE.Group();
  const merged = mergeGeos(geos);
  const mesh = makeRoleMesh(merged, 'gnarledBark', `${spec.id}Mesh`, '#211711');
  group.add(mesh);

  const dims: [number, number, number] = [12.5 * s, 10.5 * s, 9.0 * s];
  return tagAsset(group, spec.id, 'rooted', dims);
}

export type { Rng };
