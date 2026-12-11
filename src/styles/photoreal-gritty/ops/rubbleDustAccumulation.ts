import * as THREE from 'three';
import type { Node } from 'three/webgpu';
import { clamp, float, max, mix, smoothstep, vec3 } from 'three/tsl';
import { lod, lutFbm, lutNoise, lutWarpVec3 } from '@/runtime';
import type { RubbleScatterInstance, RubbleScatterParams } from './index';

type F = Node<'float'>;
type V3 = Node<'vec3'>;

const sat = (x: F): F => clamp(x, 0, 1);
const n01 = (x: F): F => x.mul(0.5).add(0.5);
const hex = (h: string): V3 => {
  const c = new THREE.Color(h);
  return vec3(c.r, c.g, c.b);
};

export interface RubbleDustAccumulationOptions {
  /** World-space position node. */
  P: V3;
  /** World-space unit normal node. */
  N: V3;
  /** Per-vertex contact occlusion node (`aOcc`, 1 = open, 0 = ground contact/crevice). */
  occ: F;
  /** Surface curvature node (negative in recessed cavities, positive on convex edges). */
  curvature: F;
  /** Underlying surface albedo before dust/grime layering. */
  baseAlbedo: V3;
  /** Underlying surface roughness before dust/grime layering. */
  baseRoughness: F;
  /** Underlying surface metalness (0 for masonry/road, >0 for burned vehicle metal). */
  baseMetalness?: F;
  /** Warm khaki/ash battlefield dust color (default `#bba98e`). */
  dustColor?: V3;
  /** Deep road oil/soot/crevice grime color (default `#302c28`). */
  grimeColor?: V3;
  /** Upward-normal dust coverage intensity in [0, 1] (default 0.68). */
  dustStrength?: number;
  /** Vertical soot/water-streak grime intensity on side faces in [0, 1] (default 0.34). */
  streakStrength?: number;
  /** Oil/charred grime intensity in low crevices & contact bases in [0, 1] (default 0.36). */
  oilGrimeStrength?: number;
  /** Surface-up threshold below which dust slides off (default 0.32). */
  upThreshold?: number;
}

export interface RubbleDustAccumulationResult {
  /** Final dust-coated and grime-streaked linear albedo. */
  albedo: V3;
  /** Updated physical roughness (matte powdery dust suppresses specular; oil streaks add subtle sheen). */
  roughness: F;
  /** Updated physical metalness (dust blanket masks metallic reflection on burned vehicles). */
  metalness: F;
  /** Scalar height delta (metres) for powdery dust drifts & gravel grit. */
  heightDelta: F;
  /** Dust blanket coverage mask in [0, 1]. */
  dustMask: F;
  /** Crevice + contact + oil grime mask in [0, 1]. */
  grimeMask: F;
}

/**
 * Q3 `photoreal-gritty` Pure TSL Operator: World-normal upward khaki/ash dust accumulation,
 * deep crevice occlusion, and vertical soot/oil/water-streak grime.
 *
 * Built exclusively on Q1 `VolumeNoiseLUT` (`lutFbm`, `lutNoise`, `lutWarpVec3`) — zero
 * cartoonish polygonal tile cracks and zero runtime Perlin/Worley ALU loops.
 */
export function rubbleDustAccumulation(opts: RubbleDustAccumulationOptions): RubbleDustAccumulationResult {
  const { P, N, occ, curvature, baseAlbedo, baseRoughness } = opts;
  const baseMetalness = opts.baseMetalness ?? float(0);
  const dustCol = opts.dustColor ?? hex('#bba98e');
  const grimeCol = opts.grimeColor ?? hex('#302c28');
  const dustStr = opts.dustStrength ?? 0.68;
  const streakStr = opts.streakStrength ?? 0.34;
  const oilStr = opts.oilGrimeStrength ?? 0.36;
  const upThresh = opts.upThreshold ?? 0.32;

  const warp = lutWarpVec3(P.mul(0.32)).mul(0.32);
  const Pw = P.add(warp);

  // Macro dust drift banks + micro powdery ash grain
  const driftNoise = n01(lutFbm(Pw.mul(0.28), 3));
  const powderNoise = n01(lutFbm(P.mul(2.2), 3));
  const fineAsh = lutNoise(P.mul(18.0)).mul(lod(18.0));

  // Upward-normal accumulation: dust settles heavily on flat tops & sloped debris aprons
  const upMask = smoothstep(upThresh, upThresh + 0.46, N.y.add(driftNoise.sub(0.5).mul(0.26)));
  const cavityCatch = sat(curvature.negate().mul(0.28));
  const dustMask = sat(
    upMask
      .mul(float(0.68).add(driftNoise.mul(0.36)))
      .add(cavityCatch.mul(0.20))
      .mul(float(dustStr)),
  );

  // Vertical soot / water-runoff streaks on steep faces (walls, barriers, car doors)
  const sideMask = float(1).sub(smoothstep(0.45, 0.85, max(N.y, float(0))));
  const streakCoord = vec3(P.x.mul(2.6), P.y.mul(0.26), P.z.mul(2.6));
  const streakFbm = n01(lutFbm(streakCoord.add(warp.mul(0.22)), 3));
  const streakMask = smoothstep(0.54, 0.86, streakFbm).mul(sideMask).mul(float(streakStr));

  // Contact occlusion + subtle oil/soot road grime pooling near bases
  const oilPatch = smoothstep(0.62, 0.88, n01(lutFbm(Pw.mul(0.45).add(vec3(4.2, 0.0, 2.7)), 2)));
  const contactDark = sat(float(1).sub(occ));
  const grimeMask = sat(
    contactDark
      .mul(0.58)
      .add(cavityCatch.mul(0.36))
      .add(oilPatch.mul(0.40).mul(upMask))
      .mul(float(oilStr))
      .add(streakMask.mul(0.55)),
  );

  // Dust color variation: slightly warmer sunlit sand pockets vs cool grey cement ash
  const dustVaried = dustCol.mul(float(0.88).add(powderNoise.mul(0.22)).add(fineAsh.mul(0.06)));

  let albedo: V3 = mix(baseAlbedo, grimeCol, sat(grimeMask.mul(0.64)));
  albedo = mix(albedo, dustVaried, dustMask);
  albedo = albedo.mul(float(1).sub(contactDark.mul(0.28)));

  // Roughness: powdery dust is ultra-matte (0.86–0.98); oil patches slightly lower roughness (0.50–0.62)
  const oilSheen = oilPatch.mul(upMask).mul(float(oilStr)).mul(float(1).sub(dustMask));
  const dustRough = mix(float(0.86), float(0.98), powderNoise);
  let roughness = mix(baseRoughness, float(0.56), sat(oilSheen.mul(0.6)));
  roughness = mix(roughness, dustRough, dustMask);
  roughness = clamp(roughness.add(streakMask.mul(0.05)), 0.24, 0.99);

  // Metalness suppressed underneath opaque powdery dust & heavy grime
  const metalness = clamp(baseMetalness.mul(float(1).sub(sat(dustMask.mul(0.88).add(grimeMask.mul(0.45))))), 0, 1);

  // Fine powdery dust drift ripples & gravel grit height delta (metres)
  const heightDelta = dustMask.mul(powderNoise.mul(0.0055).add(fineAsh.mul(0.0014)));

  return {
    albedo,
    roughness,
    metalness,
    heightDelta,
    dustMask,
    grimeMask,
  };
}

/** Deterministic fast PRNG (Mulberry32) for zero-drift procedural rubble scatters. */
function mulberry32(seed: number): () => number {
  let a = seed | 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Q3 `photoreal-gritty` Pure Geometry Operator (`RubbleScatterOp`):
 * Generates grounded, multi-scale debris chunk transforms conforming to any analytic heightField
 * with slight downward burial so zero chunks float above undulating rubble beds.
 */
export function rubbleScatter(params: RubbleScatterParams): RubbleScatterInstance[] {
  const rng = mulberry32(params.seed);
  const [sMin, sMax] = params.chunkScaleRange;
  const out: RubbleScatterInstance[] = [];
  const euler = new THREE.Euler();

  for (let i = 0; i < params.count; i++) {
    const angle = rng() * Math.PI * 2;
    const rad = Math.sqrt(rng()) * params.footprintRadius;
    const x = Math.cos(angle) * rad;
    const z = Math.sin(angle) * rad;
    const baseY = params.heightField(x, z);

    const u = Math.pow(rng(), 1.75);
    const s = sMin + (sMax - sMin) * u;
    const sx = s * (0.85 + rng() * 0.75);
    const sy = s * (0.32 + rng() * 0.45);
    const sz = s * (0.75 + rng() * 0.75);

    euler.set((rng() - 0.5) * 0.48, rng() * Math.PI * 2, (rng() - 0.5) * 0.48);
    const quat = new THREE.Quaternion().setFromEuler(euler);
    const y = baseY + sy * 0.22;

    out.push({
      position: new THREE.Vector3(x, y, z),
      quaternion: quat,
      scale: new THREE.Vector3(sx, sy, sz),
      seed01: rng(),
    });
  }

  return out;
}
