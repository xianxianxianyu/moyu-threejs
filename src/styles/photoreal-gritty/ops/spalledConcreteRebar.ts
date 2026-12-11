import * as THREE from 'three';
import type { Node } from 'three/webgpu';
import { clamp, float, max, mix, pow, smoothstep, vec3 } from 'three/tsl';
import { lod, lutCellDist, lutCellEdge, lutFbm, lutNoise, lutWarpVec3 } from '@/runtime';
import type { ConcreteSpallFractureParams, ConcreteSpallFractureResult } from './index';

type F = Node<'float'>;
type V3 = Node<'vec3'>;

const sat = (x: F): F => clamp(x, 0, 1);
const n01 = (x: F): F => x.mul(0.5).add(0.5);
const hex = (h: string): V3 => {
  const c = new THREE.Color(h);
  return vec3(c.r, c.g, c.b);
};

export interface SpalledConcreteRebarOptions {
  /** World-space position node. */
  P: V3;
  /** World-space unit normal node. */
  N: V3;
  /** Per-vertex contact occlusion node (`aOcc`, 1 = open, 0 = occluded base/crevice). */
  occ: F;
  /** Surface curvature node (positive on convex corners/edges, negative in cavities). */
  curvature: F;
  /** Exterior stucco / plaster color (linear vec3). */
  stuccoColor: V3;
  /** Chipped underlying structural concrete color (linear vec3). */
  concreteColor?: V3;
  /** Deep exposed coarse dark basalt/gravel aggregate color (linear vec3). */
  aggregateColor?: V3;
  /** Exposed dark rusted rebar tint (linear vec3). */
  rebarColor?: V3;
  /** Overall spalling & flakiness intensity in [0, 1] (default 0.58). */
  damageIntensity?: number;
  /** Blast soot / scorch intensity in [0, 1] (default 0.35). */
  sootIntensity?: number;
  /** Bullet-pockmark density/depth in [0, 1] (default 0.45). */
  bulletPockIntensity?: number;
  /** Lower-wall contact splash grime height in metres (default 1.35). */
  splashGrimeHeight?: number;
  /** World ground Y baseline for splash grime (default 0). */
  groundY?: number;
  /** Base roughness bounds [min, max] for plaster/concrete (default [0.70, 0.96]). */
  roughnessRange?: [number, number];
}

export interface SpalledConcreteRebarResult {
  /** Final multi-layer weathered linear albedo. */
  albedo: V3;
  /** Spatially varied physical roughness (stucco vs raw concrete vs rough aggregate vs soot). */
  roughness: F;
  /** Metalness (0 on masonry, slightly lifted only on exposed spall rebar flecks). */
  metalness: F;
  /** Single-scalar height contribution (metres) for Mikkelsen `bumpNormal(height)`. */
  height: F;
  /** Spall mask (0 = intact exterior plaster, 1 = flaked/chipped structural concrete & aggregate). */
  spallMask: F;
  /** Deep coarse aggregate exposure mask. */
  aggregateMask: F;
  /** Blast soot scorch mask. */
  sootMask: F;
  /** Bullet pockmark crater mask. */
  pockMask: F;
}

/**
 * Q3 `photoreal-gritty` Pure TSL Operator: Frostbite-grade multi-layer battlefield concrete/stucco breakdown.
 *
 * Composes 5 physically grounded destruction strata strictly on Q1 `VolumeNoiseLUT` (0 runtime Perlin/Worley ALU loops):
 *  1. Flaking exterior ochre/slate plaster/stucco with organic domain-warped peeling patches & raised rims
 *  2. Chipped grey reinforced structural concrete underneath spalled zones
 *  3. Fine granular coarse dark gravel/basalt aggregate exposed at edges, corners, and blast pockets
 *  4. Blast soot scorch clouds & vertical thermal smoke/rain runoff streaks
 *  5. Subtle shrapnel/bullet pockmarks + lower-wall splash/dust contact grime
 *
 * Returns a single scalar `height` delta so calling recipes perform exactly one `bumpNormal(height)` write.
 */
export function spalledConcreteRebar(opts: SpalledConcreteRebarOptions): SpalledConcreteRebarResult {
  const { P, N, occ, curvature, stuccoColor } = opts;
  const concreteCol = opts.concreteColor ?? hex('#757068');
  const aggregateCol = opts.aggregateColor ?? hex('#43403b');
  const rebarCol = opts.rebarColor ?? hex('#523223');
  const dmg = opts.damageIntensity ?? 0.56;
  const sootAmt = opts.sootIntensity ?? 0.34;
  const pockAmt = opts.bulletPockIntensity ?? 0.42;
  const splashH = opts.splashGrimeHeight ?? 1.35;
  const groundY = opts.groundY ?? 0.0;
  const [rLo, rHi] = opts.roughnessRange ?? [0.72, 0.96];

  // Multi-scale domain-warped world coordinates via Q1 VolumeNoiseLUT (zero ALU noise loops)
  const warp = lutWarpVec3(P.mul(0.32)).mul(0.45);
  const Pw = P.add(warp);

  const macroFbm = lutFbm(Pw.mul(0.26), 3);
  const midFbm = lutFbm(Pw.mul(1.15), 3);
  const detailFbm = lutFbm(P.mul(4.2), 3).mul(lod(4.2));
  const fineGrit = lutNoise(P.mul(16.0)).mul(lod(16.0));
  const microSand = lutNoise(P.mul(34.0)).mul(lod(34.0));

  // Convex architectural corner chipping + concave crevice occlusion
  const convexEdge = sat(curvature.mul(0.24));
  const concaveCrevice = sat(curvature.negate().mul(0.30));

  // 1. Organic multi-scale plaster flaking (NO cartoonish regular Voronoi polygon webs!)
  const spallField = n01(macroFbm)
    .mul(0.55)
    .add(n01(midFbm).mul(0.32))
    .add(n01(detailFbm).mul(0.13))
    .add(convexEdge.mul(0.38));
  const spallThresh = clamp(float(0.86 - dmg * 0.44), 0.32, 0.84);
  const spallMask = smoothstep(spallThresh.sub(0.065), spallThresh.add(0.055), spallField);
  // Crisp thin peeling plaster lip right along the spall boundary
  const peelRim = smoothstep(spallThresh.sub(0.095), spallThresh.sub(0.035), spallField)
    .mul(float(1).sub(spallMask));

  // Subtle localized fine stress fracture ONLY inside damaged zones (high-freq, whisper-thin)
  const microCrackDist = lutCellEdge(Pw.mul(2.4));
  const fineFracture = float(1)
    .sub(smoothstep(0.008, 0.032, microCrackDist))
    .mul(spallMask)
    .mul(lod(5.0));

  // 2. Fine granular coarse concrete aggregate exposed in deepest spalls & fractured corners
  const aggGrain = n01(lutFbm(P.mul(9.5), 3)).mul(lod(9.5));
  const aggSpeck = smoothstep(0.55, 0.85, n01(lutNoise(P.mul(22.0)))).mul(lod(22.0));
  const aggThreshold = clamp(float(0.95 - dmg * 0.38), 0.45, 0.90);
  const aggregateMask = smoothstep(aggThreshold.sub(0.06), aggThreshold.add(0.08), spallField).mul(spallMask);

  // Subtle exposed dark rusted steel rebar flecks deep in fractured concrete edges
  const rebarVein = smoothstep(0.80, 0.94, n01(lutNoise(vec3(P.x.mul(3.5), P.y.mul(0.75), P.z.mul(3.5)))))
    .mul(aggregateMask)
    .mul(convexEdge);

  // 3. Subtle localized bullet pockmarks & shrapnel pits (sparse clusters, small scale)
  const pockDist = lutCellDist(P.mul(4.2).add(vec3(3.1, 1.7, 5.4)));
  const pockCluster = smoothstep(0.64, 0.88, n01(lutNoise(P.mul(0.72).add(vec3(7.3, 2.1, 1.9)))));
  const pockMask = smoothstep(0.11, 0.03, pockDist).mul(pockCluster).mul(float(pockAmt)).mul(lod(6.0));
  const pockRim = smoothstep(0.17, 0.10, pockDist)
    .mul(float(1).sub(smoothstep(0.10, 0.04, pockDist)))
    .mul(pockCluster)
    .mul(float(pockAmt))
    .mul(lod(6.0));

  // 4. Blast soot scorch & vertical rain/dust runoff streaks
  const sootCoord = vec3(P.x.mul(0.55), P.y.mul(0.22), P.z.mul(0.55));
  const sootField = n01(lutFbm(sootCoord.add(warp.mul(0.35)), 3));
  const vertStreak = n01(lutFbm(vec3(P.x.mul(2.6), P.y.mul(0.25), P.z.mul(2.6)), 3));
  const sootMask = smoothstep(0.52, 0.84, sootField.mul(0.65).add(vertStreak.mul(0.35))).mul(float(sootAmt));

  // 5. Lower-wall contact splash grime & dust banding
  const hAbove = max(P.y.sub(float(groundY)), float(0));
  const splashBand = float(1).sub(smoothstep(0.0, splashH, hAbove.add(midFbm.mul(0.32))));
  const splashGrime = sat(splashBand.mul(0.58).add(float(1).sub(occ).mul(0.45)));
  const creviceDark = sat(concaveCrevice.mul(0.45).add(fineFracture.mul(0.35)).add(float(1).sub(occ).mul(0.35)));

  // Compose multi-layer linear albedo with rich micro-mineral tonal variation & Frostbite grit
  const stuccoMottled = stuccoColor.mul(
    float(0.86)
      .add(macroFbm.mul(0.18))
      .add(midFbm.mul(0.12))
      .add(detailFbm.mul(0.10))
      .add(fineGrit.mul(0.08)),
  );
  const concreteMottled = concreteCol.mul(
    float(0.84).add(midFbm.mul(0.20)).add(detailFbm.mul(0.14)).add(fineGrit.mul(0.10)),
  );
  const aggMottled = aggregateCol.mul(float(0.72).add(aggGrain.mul(0.42)).add(aggSpeck.mul(0.32)));

  let albedo: V3 = mix(stuccoMottled, concreteMottled, spallMask);
  // Bright dusty chalky edge on chipped plaster rim & bullet impact halo
  albedo = mix(albedo, stuccoColor.mul(1.22), sat(peelRim.mul(0.65).add(pockRim.mul(0.68))));
  // Coarse aggregate pocket inside deepest spall & pocks
  albedo = mix(albedo, aggMottled, sat(aggregateMask.mul(0.84).add(pockMask.mul(0.76))));
  // Rust streaks / micro-rebar exposure
  albedo = mix(albedo, rebarCol, sat(rebarVein.mul(0.68)));
  // Blast soot scorch & vertical weathering streaks
  albedo = mix(albedo, hex('#242220'), sat(sootMask.mul(0.64)));
  // Lower-wall dusty splash grime + crevice darkening
  albedo = mix(albedo, hex('#64594a'), sat(splashGrime.mul(0.42)));
  albedo = albedo.mul(float(1).sub(creviceDark.mul(0.42)));

  // Upward-facing dusty khaki silt film on ledges, sills, and copings
  const ledgeDust = smoothstep(0.45, 0.86, N.y).mul(n01(midFbm).mul(0.45).add(0.55));
  albedo = mix(albedo, hex('#b6a68d'), sat(ledgeDust.mul(0.55)));

  // Non-uniform physical roughness (plaster -> raw concrete -> gritty aggregate -> dusty top)
  const roughBase = mix(
    float(rLo),
    float(rHi),
    sat(n01(midFbm).mul(0.45).add(spallMask.mul(0.28)).add(aggregateMask.mul(0.22)).add(n01(detailFbm).mul(0.12))),
  );
  const roughness = clamp(
    roughBase
      .add(sootMask.mul(0.06))
      .add(ledgeDust.mul(0.05))
      .sub(peelRim.mul(0.04))
      .sub(rebarVein.mul(0.22)),
    0.48,
    0.99,
  );
  const metalness = clamp(rebarVein.mul(0.45), 0.0, 0.5);

  // Single scalar height field (metres) for Mikkelsen bumpNormal() — crunchy Frostbite plaster/aggregate relief!
  const hPlasterStep = float(1).sub(spallMask).mul(0.015);
  const hPeelLip = peelRim.mul(0.005);
  const hAggregate = aggregateMask.mul(aggGrain.sub(0.5).mul(0.012).add(aggSpeck.mul(0.006)));
  const hCrack = fineFracture.mul(-0.0055);
  const hPock = pockMask.mul(-0.013).add(pockRim.mul(0.0038));
  const hMicro = macroFbm
    .mul(0.0065)
    .add(midFbm.mul(0.0052))
    .add(detailFbm.mul(0.0040))
    .add(fineGrit.mul(0.0026))
    .add(microSand.mul(0.0014));
  const height = hPlasterStep.add(hPeelLip).add(hAggregate).add(hCrack).add(hPock).add(hMicro);

  return {
    albedo,
    roughness,
    metalness,
    height,
    spallMask,
    aggregateMask,
    sootMask,
    pockMask,
  };
}

/**
 * Contract-compliant Q3 adapter implementing `ConcreteSpallFractureOp`
 * exported from `src/styles/photoreal-gritty/ops/index.ts`.
 */
export function concreteSpallFracture(params: ConcreteSpallFractureParams): ConcreteSpallFractureResult {
  const res = spalledConcreteRebar({
    P: params.P,
    N: params.N,
    occ: params.occ,
    curvature: params.curvature,
    stuccoColor: params.albedo,
    rebarColor: params.rebarColor,
    damageIntensity: params.damageIntensity,
  });
  return {
    albedo: res.albedo,
    roughness: res.roughness,
    metalness: res.metalness,
    height: res.height,
    spallMask: res.spallMask,
  };
}

/** Helper power curve exposed for optional custom crater/blast weighting. */
export const blastFalloff = (dist: F, radius: number): F =>
  pow(sat(float(1).sub(dist.div(float(Math.max(radius, 0.001))))), float(1.8));
