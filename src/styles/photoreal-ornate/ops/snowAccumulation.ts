import type { Node } from 'three/webgpu';
import {
  cameraPosition,
  clamp,
  dot,
  float,
  max,
  mix,
  pow,
  smoothstep,
  texture3D,
  vec3,
} from 'three/tsl';
import { getVolumeNoiseLUT, lod } from '@/runtime';

type F = Node<'float'>;
type V3 = Node<'vec3'>;

const sat = (x: F): F => clamp(x, 0, 1);

export interface SnowAccumulationParams {
  /** World-space surface position (`positionWorld`). */
  P: V3;
  /** World-space geometric normal (`normalWorld`). */
  N: V3;
  /** Crevice / contact occlusion mask in `[0, 1]` (higher = deeper crevice). */
  cavity: F;
  /** Snow coverage bias in `[0, 1]` (`0` = bare, `0.5` = dusted, `0.85+` = heavy roof snow pillow). */
  snowAmount: number;
  /** Optional upward-slope normal threshold `[lo, hi]` (defaults to `[0.32, 0.78]`). */
  slopeRange?: [number, number];
  /** Windward horizontal drift direction (normalized internally; defaults to `[-0.62, 0.28, 0.73]`). */
  windDir?: [number, number, number];
  /** Optional world-space sun direction node for ice-blue subsurface shadow tinting & crystal glints. */
  sunDir?: V3;
  /** Sunlit fresh snow linear albedo (defaults to cool white `#e8eef5`). */
  snowLit?: V3;
  /** Cool ice-blue subsurface snow shadow tint (defaults to `#9fb8d4`). */
  snowShadow?: V3;
  /** Frost-rim transition intensity along stone/wood/bronze edges `[0, 1]` (defaults to `0.55`). */
  frostRim?: number;
  /** Microscopic snow-crystal glint intensity `[0, 1]` (LOD-faded; defaults to `0.45`). */
  glintStrength?: number;
  /** Physical snow-pillow bump amplitude in metres (defaults to `0.0065`). */
  pillowHeight?: number;
}

export interface SnowAccumulationResult {
  /** World-space upward-facing + windward drift snow coverage mask in `[0, 1]`. */
  snow: F;
  /** Frost-rim edge & crevice rime mask in `[0, 1]` bridging bare substrate to snow. */
  frost: F;
  /** Subsurface-tinted snow albedo (`#e8eef5` lit -> `#9fb8d4` cool ice-blue shadows) with crystal glints. */
  snowColor: V3;
  /** Snow surface roughness (`0.42..0.72`) with crisp micro-crystal facet reduction. */
  snowRoughness: F;
  /** Smooth pillowed snow drift height contribution (metres) for single-height Mikkelsen bump. */
  snowHeight: F;
  /** View-dependent microscopic snow-crystal glint term in `[0, 1]`. */
  glint: F;
}

export interface SnowBlendSurface {
  albedo: V3;
  roughness: F;
  metalness: F;
  height: F;
}

/**
 * Q3 Style Operator (`photoreal-ornate`): World-Space Alpine Snow Accumulation, Windward Pillows,
 * Cool Ice-Blue Subsurface Shadows, Frost-Rim Roughness Transition, and LOD-Faded Crystal Glints.
 *
 * Backed strictly by Q1 `VolumeNoiseLUT` (`64^3` seamless 3D LUTs) — 2 hardware trilinear fetches
 * total — and outputs a scalar `snowHeight` to preserve single-height Mikkelsen `bumpNormal` parity.
 */
export function snowAccumulation(p: SnowAccumulationParams): SnowAccumulationResult {
  const { fbmTex, worleyTex } = getVolumeNoiseLUT();

  const [sLo, sHi] = p.slopeRange ?? [0.32, 0.78];
  const wd = p.windDir ?? [-0.62, 0.28, 0.73];
  const wLen = Math.hypot(wd[0], wd[1], wd[2]) || 1;
  const windVec = vec3(wd[0] / wLen, wd[1] / wLen, wd[2] / wLen);

  // 1st LUT fetch: macro snow-drift breakup + wind-sculpted ripple channels
  const driftSample = texture3D(fbmTex, p.P.mul(0.42 / 8).add(vec3(2.7 / 8, 1.3 / 8, 5.9 / 8)));
  const drift = driftSample.b.mul(2.8).sub(1.4);
  const pillow = driftSample.g.mul(2.2).sub(1.1);

  // 2nd LUT fetch: mid-scale wind-packed grain + Worley crystal facet seeds
  const microSample = texture3D(worleyTex, p.P.mul(5.8 / 4).add(vec3(0.19, 0.61, 0.37)));
  const crystalCell = microSample.r;
  const microGrain = microSample.g.mul(2.0).sub(1.0);

  // Upward-facing slope + windward face bias (wind pushes snow slightly onto windward eaves/boughs)
  const windBias = max(dot(p.N, windVec), float(0)).mul(0.24);
  const upF = smoothstep(sLo, sHi, p.N.y.add(windBias));

  // Snow coverage mask: upward slope modulated by drift breakup + crevice snow-catch in mortar/joints
  const coverageDrive = drift.mul(0.42).add(pillow.mul(0.18)).add(p.snowAmount * 1.15 - 0.42);
  const slopeSnow = upF.mul(smoothstep(-0.18, 0.34, coverageDrive));
  const creviceSnow = p.cavity.mul(smoothstep(-0.08, 0.48, p.N.y)).mul(Math.min(0.65, p.snowAmount * 0.72));
  const snow = sat(slopeSnow.add(creviceSnow));

  // Frost rim: crisp frozen-rime halo around the snowline, stone edges, and damp upward crevices
  const frostAmt = p.frostRim ?? 0.55;
  const band = smoothstep(0.02, 0.42, snow.add(upF.mul(0.32)).add(p.cavity.mul(0.22))).mul(float(1).sub(snow));
  const frost = sat(band.mul(frostAmt).mul(float(0.65).add(microGrain.mul(0.35))));

  // Cool ice-blue subsurface snow shadows (#9fb8d4 in cavities, undersides, and grazing slopes)
  const snowLit = p.snowLit ?? vec3(0.79, 0.84, 0.90);
  const snowShadow = p.snowShadow ?? vec3(0.34, 0.46, 0.64);
  const sun = p.sunDir ?? vec3(-0.55, 0.68, 0.48).normalize();
  const sssWrap = sat(dot(p.N, sun).mul(0.55).add(0.45));
  const shadowMix = sat(
    float(1).sub(sssWrap).mul(0.55).add(p.cavity.mul(0.52)).add(smoothstep(0.35, -0.35, pillow).mul(0.22)),
  );

  // Microscopic snow-crystal glints (view + half-vector aligned, strictly LOD-faded so distance never aliases)
  const viewDir = cameraPosition.sub(p.P).normalize();
  const halfVec = viewDir.add(sun).normalize();
  const ndh = sat(dot(p.N, halfVec));
  const facet = smoothstep(0.14, 0.015, crystalCell);
  const viewSparkle = pow(ndh, float(10)).mul(0.75).add(0.25);
  const glint = facet
    .mul(viewSparkle)
    .mul(lod(14.0))
    .mul(snow)
    .mul(p.glintStrength ?? 0.45);

  const baseSnowCol = mix(snowLit, snowShadow, shadowMix.mul(0.62)).mul(
    float(0.95).add(microGrain.mul(0.045)).add(pillow.mul(0.035)),
  );
  const snowColor = baseSnowCol.add(vec3(0.85, 0.92, 1.0).mul(glint.mul(0.55)));

  // Roughness: crisp granular snow (0.48..0.72), dipping slightly on crystal glints
  const snowRoughness = clamp(
    float(0.58).add(pillow.mul(0.1)).add(microGrain.mul(0.06)).sub(glint.mul(0.34)),
    0.34,
    0.78,
  );

  // Smooth wind-pillowed drift relief
  const pillowAmp = p.pillowHeight ?? 0.0065;
  const snowHeight = snow
    .mul(pillowAmp)
    .mul(float(0.65).add(pillow.mul(0.35)).add(microGrain.mul(0.08)));

  return { snow, frost, snowColor, snowRoughness, snowHeight, glint };
}

/**
 * 1-line compositor blending any `photoreal-ornate` base surface (`stone`, `cedar`, `tile`, `bronze`)
 * with Q3 `snowAccumulation` (frost-rim transition + windward snow pillows + metalness damping).
 */
export function applySnowAccumulation(
  base: SnowBlendSurface,
  params: SnowAccumulationParams,
): SnowBlendSurface & { snowMask: F; frostMask: F } {
  const s = snowAccumulation(params);
  const frostTint = vec3(0.66, 0.74, 0.84);
  let albedo = mix(base.albedo, mix(base.albedo, frostTint, 0.48), s.frost);
  albedo = mix(albedo, s.snowColor, s.snow);

  // Frost rim slightly glazes rough stone/wood with icy sheen, while snow pillows establish crisp matte-sparkle
  let roughness = mix(base.roughness, clamp(base.roughness.mul(0.76), 0.34, 0.72), s.frost);
  roughness = mix(roughness, s.snowRoughness, s.snow);

  // Snow and frost dampen underlying metalness (e.g. frosted bronze lanterns / pagoda spire)
  const metalness = base.metalness.mul(float(1).sub(sat(s.snow.add(s.frost.mul(0.55)))));

  // Preserve underlying substrate micro-relief where bare, pillowing cleanly under thick snow
  const height = mix(base.height, base.height.mul(0.28).add(s.snowHeight), s.snow);

  return { albedo, roughness, metalness, height, snowMask: s.snow, frostMask: s.frost };
}
