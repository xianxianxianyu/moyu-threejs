import * as THREE from 'three';
import type { Node } from 'three/webgpu';
import { abs, clamp, float, max, mix, pow, smoothstep, texture, vec2, vec3 } from 'three/tsl';
import { lod, lutCellDist, lutFbm, lutNoise, lutWarpVec3 } from '@/runtime';
import { getGrittyMicroTextures } from './grittyMicroTextures';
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
  /** Exposed underlying brick/masonry core blend inside deep spall cavities [0, 1] (default 0.45). */
  brickCoreExposure?: number;
  /** Lower-wall contact splash grime height in metres (default 1.35). */
  splashGrimeHeight?: number;
  /** World ground Y baseline for splash grime (default 0). */
  groundY?: number;
  /** Base roughness bounds [min, max] for plaster/concrete (default [0.74, 0.98]). */
  roughnessRange?: [number, number];
}

export interface SpalledConcreteRebarResult {
  /** Final multi-layer weathered linear albedo. */
  albedo: V3;
  /** Spatially varied physical roughness (dry pitted stucco vs raw concrete vs rough aggregate vs soot). */
  roughness: F;
  /** Metalness (0 on masonry, slightly lifted only on exposed spall rebar flecks). */
  metalness: F;
  /** Single-scalar height contribution (metres) for Mikkelsen `bumpNormal(height)`. */
  height: F;
  /** Spall mask (0 = intact exterior plaster, 1 = flaked/chipped structural concrete & aggregate). */
  spallMask: F;
  /** Deep coarse aggregate / brickwork exposure mask. */
  aggregateMask: F;
  /** Blast soot scorch mask. */
  sootMask: F;
  /** Bullet pockmark crater mask. */
  pockMask: F;
}

/**
 * Q3 `photoreal-gritty` Pure TSL Operator: Frostbite-grade multi-layer battlefield concrete/stucco breakdown.
 *
 * Combines Q1 `VolumeNoiseLUT` macro weathering with startup-baked **1024×1024 procedural `DataTexture`s**
 * (`concreteMicroTex` dry concrete pores & aggregate + `brickCoreTex` damaged brickwork core) via fast
 * dual-projection world-space sampling (0 external files, 0 runtime Perlin/Worley loops, zero waxy blobs):
 *  1. Dry pitted stucco/plaster with razor-sharp millimeter pores & sharp flaking plaster rims
 *  2. Chipped grey reinforced structural concrete underneath spalled patches
 *  3. Deep exposed fractured brick/masonry & coarse dark gravel aggregate inside heavy spall craters
 *  4. Blast soot scorch clouds & dark vertical rain/smoke runoff streaks
 *  5. Crisp bullet-pockmark craters + lower-wall splash/dust contact grime
 */
export function spalledConcreteRebar(opts: SpalledConcreteRebarOptions): SpalledConcreteRebarResult {
  const { P, N, occ, curvature, stuccoColor } = opts;
  const concreteCol = opts.concreteColor ?? hex('#706b63');
  const aggregateCol = opts.aggregateColor ?? hex('#3c3935');
  const rebarCol = opts.rebarColor ?? hex('#523223');
  const dmg = opts.damageIntensity ?? 0.58;
  const sootAmt = opts.sootIntensity ?? 0.38;
  const pockAmt = opts.bulletPockIntensity ?? 0.48;
  const brickExp = opts.brickCoreExposure ?? 0.48;
  const splashH = opts.splashGrimeHeight ?? 1.45;
  const groundY = opts.groundY ?? 0.0;
  const [rLo, rHi] = opts.roughnessRange ?? [0.74, 0.98];

  const { concreteMicroTex, brickCoreTex } = getGrittyMicroTextures();

  // Fast world-space dual-projection UVs (vertical facades + horizontal tops, blended smoothly by |N.y|)
  const wallUv = vec2(P.x.add(P.z), P.y);
  const topUv = vec2(P.x, P.z);
  const topBlend = smoothstep(0.45, 0.80, abs(N.y));

  // Sample 1024x1024 dry pitted concrete micro-detail (1 tile = 1.75 m -> ~1.7 mm texel resolution!)
  const microWall = texture(concreteMicroTex, wallUv.mul(0.58));
  const microTop = texture(concreteMicroTex, topUv.mul(0.58));
  const micro = mix(microWall, microTop, topBlend);
  const microHeight = micro.r; // millimeter concrete pores & troweled grit
  const microAgg = micro.g; // sharp coarse gravel aggregate stones
  const microSpeck = micro.b; // mineral salt-and-pepper + dark pore micro-AO
  const microRough = micro.a;

  // Sample 1024x1024 damaged brickwork & mortar core (1 tile = 2.0 m -> 250mm bricks!)
  const brickWall = texture(brickCoreTex, wallUv.mul(0.50));
  const brickH = brickWall.r;
  const brickFace = brickWall.g;
  const brickTone = brickWall.b;
  const brickRough = brickWall.a;

  // Macro & mid-scale domain-warped world weathering via Q1 VolumeNoiseLUT
  const warp = lutWarpVec3(P.mul(0.32)).mul(0.42);
  const Pw = P.add(warp);
  const macroFbm = lutFbm(Pw.mul(0.26), 3);
  const midFbm = lutFbm(Pw.mul(1.15), 3);

  const convexEdge = sat(curvature.mul(0.26));
  const concaveCrevice = sat(curvature.negate().mul(0.32));

  // 1. Multi-layer organic plaster flaking sharpened by high-res microAgg edge breakup
  const spallField = n01(macroFbm)
    .mul(0.52)
    .add(n01(midFbm).mul(0.28))
    .add(microAgg.mul(0.20))
    .add(convexEdge.mul(0.38));
  const spallThresh = clamp(float(0.84 - dmg * 0.44), 0.30, 0.82);
  // Crisp sharp spall transition (narrow smoothstep kills blobby clay transitions!)
  const spallMask = smoothstep(spallThresh.sub(0.032), spallThresh.add(0.028), spallField);
  const peelRim = smoothstep(spallThresh.sub(0.062), spallThresh.sub(0.018), spallField)
    .mul(float(1).sub(spallMask));

  // 2. Deep coarse aggregate & exposed damaged brick core inside deepest spall pockets
  const aggThreshold = clamp(float(0.92 - dmg * 0.36), 0.44, 0.88);
  const aggregateMask = smoothstep(aggThreshold.sub(0.035), aggThreshold.add(0.045), spallField).mul(spallMask);
  // Exposed brick appears predominantly on vertical walls (not flat floors) inside deep spalls
  const wallVertical = float(1).sub(topBlend);
  const brickPatchNoise = smoothstep(0.42, 0.72, n01(lutFbm(Pw.mul(0.55).add(vec3(2.3, 1.1, 4.7)), 2)));
  const brickMask = aggregateMask.mul(wallVertical).mul(brickPatchNoise).mul(float(brickExp));

  // Subtle exposed dark rusted steel rebar flecks deep in fractured corners
  const rebarVein = smoothstep(0.80, 0.94, n01(lutNoise(vec3(P.x.mul(3.5), P.y.mul(0.75), P.z.mul(3.5)))))
    .mul(aggregateMask)
    .mul(convexEdge);

  // 3. Sharp bullet pockmarks & shrapnel craters (sparse clusters)
  const pockDist = lutCellDist(P.mul(4.2).add(vec3(3.1, 1.7, 5.4)));
  const pockCluster = smoothstep(0.60, 0.86, n01(lutNoise(P.mul(0.72).add(vec3(7.3, 2.1, 1.9)))));
  const pockMask = smoothstep(0.11, 0.03, pockDist).mul(pockCluster).mul(float(pockAmt)).mul(lod(6.0));
  const pockRim = smoothstep(0.17, 0.10, pockDist)
    .mul(float(1).sub(smoothstep(0.10, 0.04, pockDist)))
    .mul(pockCluster)
    .mul(float(pockAmt))
    .mul(lod(6.0));

  // 4. Blast soot scorch & heavy dark vertical rain/smoke runoff streaks
  const sootCoord = vec3(P.x.mul(0.55), P.y.mul(0.20), P.z.mul(0.55));
  const sootField = n01(lutFbm(sootCoord.add(warp.mul(0.35)), 3));
  const vertStreak = n01(lutFbm(vec3(P.x.mul(3.2), P.y.mul(0.22), P.z.mul(3.2)), 3));
  const sootMask = smoothstep(0.48, 0.82, sootField.mul(0.60).add(vertStreak.mul(0.40))).mul(float(sootAmt));

  // 5. Lower-wall contact splash grime + damp dust banding
  const hAbove = max(P.y.sub(float(groundY)), float(0));
  const splashBand = float(1).sub(smoothstep(0.0, splashH, hAbove.add(midFbm.mul(0.32))));
  const splashGrime = sat(splashBand.mul(0.62).add(float(1).sub(occ).mul(0.48)));
  const creviceDark = sat(concaveCrevice.mul(0.48).add(float(1).sub(occ).mul(0.38)));

  // Compose sharp multi-layer dry concrete / stucco / brick-core linear albedo
  const gritContrast = float(0.76).add(microSpeck.mul(0.46));
  const stuccoMottled = stuccoColor
    .mul(float(0.88).add(macroFbm.mul(0.16)).add(midFbm.mul(0.09)))
    .mul(gritContrast);
  const concreteMottled = concreteCol
    .mul(float(0.84).add(midFbm.mul(0.16)).add(microAgg.mul(0.22)))
    .mul(gritContrast);
  const aggMottled = aggregateCol.mul(float(0.68).add(microAgg.mul(0.48)).add(microSpeck.mul(0.22)));

  // Dusty fired terracotta brickwork core inside chipped cavities
  const clayBrickCol = mix(hex('#5f4335'), hex('#805947'), brickTone);
  const mortarCol = hex('#8f8474').mul(float(0.84).add(microSpeck.mul(0.24)));
  const brickCoreCol = mix(mortarCol, clayBrickCol, brickFace).mul(float(0.82).add(microSpeck.mul(0.28)));

  let albedo: V3 = mix(stuccoMottled, concreteMottled, spallMask);
  // Crisp bright chalky exposed plaster edge around flakes & bullet craters
  albedo = mix(albedo, stuccoColor.mul(1.26), sat(peelRim.mul(0.68).add(pockRim.mul(0.72))));
  // Deep coarse aggregate core & exposed damaged brick masonry
  albedo = mix(albedo, aggMottled, sat(aggregateMask.mul(0.82).add(pockMask.mul(0.78))));
  albedo = mix(albedo, brickCoreCol, sat(brickMask));
  // Rust flecks
  albedo = mix(albedo, rebarCol, sat(rebarVein.mul(0.72)));
  // Blast soot scorch & vertical runoff grime
  albedo = mix(albedo, hex('#1f1e1d'), sat(sootMask.mul(0.66)));
  // Lower-wall dusty splash grime + crevice darkening
  albedo = mix(albedo, hex('#5d5244'), sat(splashGrime.mul(0.44)));
  albedo = albedo.mul(float(1).sub(creviceDark.mul(0.42)));

  // Upward-facing dusty khaki silt film on ledges, sills & copings
  const ledgeDust = smoothstep(0.45, 0.85, N.y).mul(n01(midFbm).mul(0.45).add(0.55));
  albedo = mix(albedo, hex('#b8a88e'), sat(ledgeDust.mul(0.56)));

  // Dry chalky matte roughness driven by 1024px microRough (kills waxy specular sheen completely!)
  const roughBase = mix(
    float(rLo),
    float(rHi),
    sat(microRough.mul(0.55).add(spallMask.mul(0.22)).add(aggregateMask.mul(0.20)).add(n01(midFbm).mul(0.18))),
  );
  const roughness = clamp(
    mix(roughBase, clamp(brickRough.add(0.16), 0.78, 0.99), brickMask)
      .add(sootMask.mul(0.05))
      .add(ledgeDust.mul(0.05))
      .sub(rebarVein.mul(0.24)),
    0.58,
    0.99,
  );
  const metalness = clamp(rebarVein.mul(0.45), 0.0, 0.5);

  // Single scalar height field (metres) dominated by razor-sharp 1024px pores, aggregate & brick relief!
  // Zero blobby medium-frequency sine-like bulges!
  const hPlasterStep = float(1).sub(spallMask).mul(0.011);
  const hPeelLip = peelRim.mul(0.0035);
  const hMicroPores = microHeight.sub(0.5).mul(0.014);
  const hAggregate = aggregateMask.mul(microAgg.sub(0.5)).mul(0.012);
  const hBrick = brickMask.mul(brickH.sub(0.5)).mul(0.016);
  const hPock = pockMask.mul(-0.012).add(pockRim.mul(0.0035));
  const hMacro = macroFbm.mul(0.0022).add(midFbm.mul(0.0018));
  const height = hPlasterStep
    .add(hPeelLip)
    .add(hMicroPores)
    .add(hAggregate)
    .add(hBrick)
    .add(hPock)
    .add(hMacro);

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
