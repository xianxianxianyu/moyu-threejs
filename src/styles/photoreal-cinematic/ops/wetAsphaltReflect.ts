import * as THREE from 'three/webgpu';
import type { Node } from 'three/webgpu';
import {
  dot,
  float,
  floor,
  mix,
  mx_cell_noise_float,
  normalView,
  positionViewDirection,
  pow,
  saturate,
  screenUV,
  smoothstep,
  texture,
  vec2,
  vec3,
} from 'three/tsl';
import { aaFactor, lutCellDist, lutFbm, lutNoise } from '@/runtime';

type F = Node<'float'>;
type V3 = Node<'vec3'>;

const n01 = (x: F): F => x.mul(0.5).add(0.5);
const rangeMix = (r: [number, number], t: F): F => mix(float(r[0]), float(r[1]), saturate(t));

export interface PlanarReflectionSource {
  texture: THREE.Texture;
  spread: number;
  taps: number;
  strength: number;
}

/**
 * Q3 Style Operator (`photoreal-cinematic`): Lagarde-style porosity rain wetting.
 * Darkens diffuse albedo in proportion to surface porosity and pulls roughness toward a water film.
 */
export function porosityWetten(col: V3, rough: F, porosity: number, amount: F): [V3, F] {
  return [
    col.mul(mix(float(1), float(1 - 0.6 * porosity), amount)),
    mix(rough, rough.mul(0.35 + 0.4 * (1 - porosity)), amount),
  ];
}

/**
 * Q3 Style Operator (`photoreal-cinematic`): Vertically streaked planar-reflection lookup
 * for post-rain wet roads (with optional per-pixel hash jitter dissolving tap banding).
 */
export function streakedPlanarReflection(
  src: PlanarReflectionSource,
  distort: Node<'vec2'>,
  spreadMul: F,
  jitter: boolean,
): V3 {
  const j = jitter
    ? mx_cell_noise_float(vec3(floor(screenUV.mul(vec2(1280, 720))), 0))
        .sub(0.5)
        .mul(spreadMul)
        .mul(src.spread * 1.6)
    : float(0);
  const base = vec2(float(1).sub(screenUV.x), screenUV.y.add(j)).add(distort);
  const w = [0.05, 0.1, 0.17, 0.36, 0.17, 0.1, 0.05].slice(3 - (src.taps >> 1), 4 + (src.taps >> 1));
  const norm = w.reduce((a, b) => a + b, 0);
  let acc: V3 = vec3(0);
  w.forEach((wk, i) => {
    const k = i - (w.length >> 1);
    acc = acc.add(texture(src.texture, base.add(vec2(0, spreadMul.mul(src.spread * k)))).rgb.mul(wk / norm));
  });
  return acc;
}

/** Schlick Fresnel helper for grazing wet-road reflection handover. */
export function schlickFresnel(f0: number): F {
  const ndv = saturate(dot(normalView, positionViewDirection));
  return float(f0).add(pow(float(1).sub(ndv), 5).mul(1 - f0));
}

export interface WetAsphaltReflectParams {
  P: V3;
  albedo: V3;
  wetness: F;
  forcedPuddle: boolean;
  stage6: boolean;
}

export interface WetAsphaltReflectResult {
  albedo: V3;
  roughness: F;
  aggregateHeight: F;
  puddleMask: F;
  reflectionWeight: F;
  reflectionDistort: Node<'vec2'>;
  reflectionSpreadMul: F;
}

/**
 * Q3 Style Operator (`photoreal-cinematic`): Post-Rain Wet Asphalt & Puddle Reflection Blend.
 * Evaluates Worley road aggregate bump, crown/gutter puddle basins, Lagarde porosity rain darkening,
 * wind ripple roughness modulation, and planar reflection handover weights.
 */
export function wetAsphaltReflect(p: WetAsphaltReflectParams): WetAsphaltReflectResult {
  const agg = lutCellDist(p.P.mul(38));
  const speck = float(1).sub(smoothstep(0.08, 0.3, agg)).mul(aaFactor(38));
  const fine = lutFbm(p.P.mul(70), 2).mul(aaFactor(70));
  const macro = lutFbm(p.P.mul(0.25), 3);
  const low = float(1).sub(smoothstep(0.004, 0.045, p.P.y));
  const pud = p.forcedPuddle
    ? float(1)
    : smoothstep(
        0.55,
        0.64,
        n01(lutFbm(vec3(p.P.x.mul(0.45), 0, p.P.z.mul(0.3)), 3)).add(low.mul(0.3)),
      );
  const aggregateHeight = speck.mul(0.004).add(fine.mul(0.0012)).mul(float(1).sub(pud));

  let col = p.albedo.mul(macro.mul(0.12).add(1)).add(speck.mul(0.045));
  const dry = rangeMix([0.72, 0.9], n01(fine).add(speck.mul(-0.3)));
  let rough: F;
  [col, rough] = porosityWetten(col, dry, p.stage6 ? 0.72 : 0.9, p.wetness);

  const ripple = lutNoise(p.P.mul(vec3(3, 0, 3)));
  const pudRough = rangeMix([0.03, 0.08], n01(ripple));
  rough = mix(rough, pudRough, pud);
  col = mix(col, col.mul(0.45), pud);

  const reflectionWeight = pud.add(float(1).sub(pud).mul(p.wetness).mul(0.32));
  const reflectionDistort = vec2(ripple.mul(0.0025), 0);
  const reflectionSpreadMul = float(1).sub(pud.mul(0.85));

  return {
    albedo: col,
    roughness: rough,
    aggregateHeight,
    puddleMask: pud,
    reflectionWeight,
    reflectionDistort,
    reflectionSpreadMul,
  };
}
