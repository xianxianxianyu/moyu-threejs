import type { Node } from 'three/webgpu';
import { abs, clamp, dot, float, fract, mix, sin, smoothstep, texture3D, vec3 } from 'three/tsl';
import { getVolumeNoiseLUT, lod, lutCellEdge, lutFbm } from '@/runtime';
import { creviceCavityMask } from './crevicePatinaPolish';
import { microMineralGrit } from './microMineralGrit';

type F = Node<'float'>;
type V3 = Node<'vec3'>;

const sat = (x: F): F => clamp(x, 0, 1);
const n01 = (x: F): F => x.mul(0.5).add(0.5);

export interface WindErodedSandstoneParams {
  /** World-space position (`positionWorld`). */
  P: V3;
  /** World-space normal (`normalWorld`). */
  N: V3;
  /** Baked vertex contact occlusion (`contactOccNode()`), in [0, 1]. */
  occ: F;
  /** Signed differential surface curvature (`surfaceCurvature()`). */
  curvature: F;
  /** Primary ochre/tan sandstone base color (linear `vec3`). */
  baseColor: V3;
  /** Darker iron-rich oxidized sedimentary layer color (linear `vec3`). */
  strataDarkColor: V3;
  /** Sun-bleached pale sandstone / quartz dust highlight color (linear `vec3`). */
  bleachedColor: V3;
  /** Fine windblown ochre sand accumulation color on ledges & crevices (linear `vec3`). */
  sandColor: V3;
  /** Deep shadowed erosion fissure / cavity color (linear `vec3`). */
  creviceColor: V3;
  /** Roughness range `[min, max]` for sandstone (e.g. `[0.68, 0.96]`). */
  roughnessRange: [number, number];
  /** Vertical strata frequency in cycles/m (default `1.35`). */
  strataFreq?: number;
  /** Domain warp strength for geological bedding undulations (default `1.15`). */
  strataWarp?: number;
  /** Horizontal aeolian wind-flute intensity in [0, 1] (default `0.75`). */
  windFluteStrength?: number;
  /** Upward-facing ochre sand dust accumulation factor in [0, 1] (default `0.7`). */
  sandAccumulation?: number;
  /** Sun-bleaching intensity on exposed upward/convex rims in [0, 1] (default `0.45`). */
  bleachStrength?: number;
  /** Overall displacement height scale multiplier for single-height bump (default `1.0`). */
  heightScale?: number;
  /** Enable high-frequency chisel/joint fracture micro-detail (default `true`; false for far cliffs). */
  detail?: boolean;
  /** Optional prevailing wind direction in XZ plane (default `[0.86, 0.0, 0.51]`). */
  windDir?: [number, number, number];
}

export interface WindErodedSandstoneResult {
  /** Final multi-layered sandstone albedo (linear `vec3`). */
  albedo: V3;
  /** Spatially varying non-uniform roughness (guaranteed `σ > 0`). */
  roughness: F;
  /** Always dielectric (`0.0`). */
  metalness: F;
  /** Combined single scalar displacement height for one `bumpNormal(height)` write. */
  height: F;
  /** Sedimentary strata band mask in [0, 1]. */
  strataMask: F;
  /** Wind-carved horizontal flute relief in [-1, 1]. */
  windFlutes: F;
  /** Fine ochre sand accumulation mask in [0, 1]. */
  sandMask: F;
  /** Combined cavity/fissure darkening mask in [0, 1]. */
  creviceMask: F;
}

/**
 * Q3 Style Operator (`photoreal-ornate`): Wind-Eroded Stratified Sandstone Biome Operator.
 *
 * ALU-lean RGBA-packed `VolumeNoiseLUT` architecture (4–5 hardware 3D trilinear fetches total,
 * hitting >= 60 FPS on Retina 2880×1800 across both WebGPU & WebGL2):
 *   1. Stratified horizontal sedimentary bedding layers with domain-warped geological undulations.
 *   2. Anisotropically stretched horizontal aeolian wind-carved flutes & scour channels.
 *   3. Fine golden-ochre desert sand accumulation settling on upward-facing ledges & concave pockets.
 *   4. Sun-bleached dry quartz grit micro-grain & cavity darkening folded into a single scalar `height`
 *      for one Mikkelsen `bumpNormal()` write.
 */
export function windErodedSandstone(p: WindErodedSandstoneParams): WindErodedSandstoneResult {
  const { fbmTex } = getVolumeNoiseLUT();
  const detail = p.detail ?? true;
  const strataFreq = p.strataFreq ?? 1.35;
  const strataWarp = p.strataWarp ?? 1.15;
  const windFluteStrength = p.windFluteStrength ?? 0.75;
  const sandAccumulation = p.sandAccumulation ?? 0.7;
  const bleachStrength = p.bleachStrength ?? 0.45;
  const heightScale = p.heightScale ?? 1.0;

  const wRaw = p.windDir ?? [0.86, 0.0, 0.51];
  const wLen = Math.hypot(wRaw[0], wRaw[1], wRaw[2]) || 1;
  const windAxis = vec3(wRaw[0] / wLen, wRaw[1] / wLen, wRaw[2] / wLen);

  // Fetch 1: Macro RGBA LUT sample reused across strata tilt, domain warp, tone drift & bleach
  const macroSample = texture3D(fbmTex, p.P.mul(0.095 / 8));
  const macroTilt = macroSample.b.mul(2.0).sub(1.0);
  const macroWarp = macroSample.rgb.mul(2.0).sub(1.0).mul(1.65);

  // 1. Undulating horizontal sedimentary strata
  const strataCoord = p.P.y
    .mul(strataFreq)
    .add(macroTilt.mul(strataWarp))
    .add(p.P.x.mul(0.08))
    .add(p.P.z.mul(0.05));

  const f1 = fract(strataCoord);
  const f2 = fract(strataCoord.mul(2.37).add(0.41));
  const bedPrimary = smoothstep(0.08, 0.24, f1).mul(float(1).sub(smoothstep(0.76, 0.96, f1)));
  const bedThin = abs(f2.sub(0.5)).mul(2.0);
  const strataMask = sat(bedPrimary.mul(0.68).add(smoothstep(0.32, 0.78, bedThin).mul(0.32)));
  const beddingSeam = float(1).sub(smoothstep(0.0, 0.11, minEdge(f1))).mul(lod(strataFreq * 2.0));

  // Fetch 2: Horizontal aeolian wind-carved flutes (anisotropically stretched along canyon wind axis)
  const alongWind = dot(p.P, windAxis);
  const perpWind = p.P.sub(windAxis.mul(alongWind));
  const fluteCoord = vec3(
    perpWind.x.mul(1.8),
    p.P.y.mul(5.2).add(macroTilt.mul(1.4)),
    perpWind.z.mul(1.8),
  ).add(windAxis.mul(alongWind.mul(0.28)));
  const fluteNoise = lutFbm(fluteCoord.mul(0.65), 3);
  const fluteWave = sin(p.P.y.mul(11.5).add(fluteNoise.mul(4.2))).mul(0.5).add(0.5);
  const sideExposure = float(1).sub(smoothstep(0.55, 0.92, abs(p.N.y)));
  const windFlutes = fluteNoise.mul(0.65).add(fluteWave.sub(0.5).mul(0.55)).mul(sideExposure).mul(windFluteStrength).mul(lod(4.5));

  // Fetch 3: Geological block fracture joints (strongest on vertical cliff walls, softened on flat shelves)
  const blockEdge = lutCellEdge(p.P.add(macroWarp).mul(vec3(0.38, 0.85, 0.38)));
  const fractureCrack = float(1).sub(smoothstep(0.0, 0.048, blockEdge)).mul(sideExposure.mul(0.85).add(0.15));

  // Fetch 4 (detail only): Q3 microMineralGrit (1 RGBA 3D fetch gives grain, dark flecks & quartz glints)
  const micro = detail ? microMineralGrit(p.P) : null;
  const pit = detail ? smoothstep(0.58, 0.85, fluteNoise.negate()).mul(lod(10)) : float(0);
  const { cav, crev } = creviceCavityMask(p.occ, p.curvature, blockEdge, pit, macroTilt);
  const creviceMask = sat(crev.mul(0.75).add(beddingSeam.mul(0.42)).add(fractureCrack.mul(0.48)));

  // 4. Fine golden-ochre sand accumulation on upward-facing ledges & sheltered pockets (reuses macroSample.a)
  const upFace = smoothstep(0.46, 0.86, p.N.y);
  const sandPatch = macroSample.a.mul(2.0).sub(1.0);
  const pocketTrap = sat(cav.mul(0.65).add(beddingSeam.mul(0.45))).mul(smoothstep(0.15, 0.65, p.N.y));
  const sandMask = sat(
    upFace.mul(smoothstep(-0.35, 0.35, sandPatch).mul(0.75).add(0.25))
      .add(pocketTrap.mul(0.55))
      .mul(sandAccumulation),
  );

  // 5. Sun-bleached dry rims & convex crests (reuses macroSample.r)
  const convexCrest = smoothstep(0.5, 5.5, p.curvature);
  const bleachMask = sat(
    convexCrest.mul(0.55)
      .add(smoothstep(0.35, 0.85, p.N.y).mul(0.35))
      .add(smoothstep(0.35, 0.78, macroSample.r).mul(0.25)),
  ).mul(bleachStrength).mul(float(1).sub(creviceMask.mul(0.75)));

  // 6. Albedo composition
  const midTone = macroSample.g.mul(0.26).sub(0.13);
  let rock = mix(p.strataDarkColor, p.baseColor, strataMask);
  rock = rock.mul(float(0.92).add(midTone).add(windFlutes.mul(0.14)));
  rock = mix(rock, p.bleachedColor, bleachMask);

  if (micro) {
    rock = rock
      .mul(float(1).add(micro.grainN.mul(0.14)))
      .mul(float(1).sub(micro.fleck.mul(0.18)))
      .mul(float(1).add(micro.quartz.mul(0.22)));
  }

  let albedo = mix(rock, p.creviceColor, creviceMask.mul(0.68));
  const sandDetail = micro ? float(0.94).add(micro.grainN.mul(0.1)) : float(1);
  albedo = mix(albedo, p.sandColor.mul(sandDetail), sandMask);
  albedo = albedo.mul(float(1).sub(sat(float(1).sub(p.occ)).mul(0.38)));

  // 7. Non-uniform roughness
  const [rMin, rMax] = p.roughnessRange;
  const rVar = n01(macroTilt).mul(0.45)
    .add(float(1).sub(strataMask).mul(0.22))
    .add(creviceMask.mul(0.25))
    .sub(bleachMask.mul(0.14))
    .add(micro ? micro.grainN.mul(0.12) : float(0));
  const rockRough = mix(float(rMin), float(rMax), sat(rVar));
  const roughness = clamp(mix(rockRough, float(0.94), sandMask.mul(0.85)), 0.35, 0.99);

  // 8. Single scalar height field (one bumpNormal write downstream)
  const strataH = strataMask.mul(0.018).sub(beddingSeam.mul(0.014));
  const fluteH = windFlutes.mul(0.0085);
  const blockH = smoothstep(0.0, 0.14, blockEdge).mul(0.018).mul(sideExposure.mul(0.8).add(0.2));
  const microH = micro ? micro.grainN.mul(0.0011).sub(pit.mul(0.0014)) : float(0);
  const sandH = sandMask.mul(0.0022);
  const height = strataH.add(fluteH).add(blockH).add(microH).add(sandH).mul(heightScale);

  return {
    albedo,
    roughness,
    metalness: float(0),
    height,
    strataMask,
    windFlutes,
    sandMask,
    creviceMask,
  };
}

function minEdge(f: F): F {
  return float(0.5).sub(abs(f.sub(0.5)));
}
