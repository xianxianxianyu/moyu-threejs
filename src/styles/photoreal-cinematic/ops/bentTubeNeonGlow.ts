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
  sin,
  step,
  time,
  vec3,
} from 'three/tsl';
import { aaFactor, lutNoise } from '@/runtime';

type F = Node<'float'>;
type V3 = Node<'vec3'>;

const n01 = (x: F): F => x.mul(0.5).add(0.5);
const rangeMix = (r: [number, number], t: F): F => mix(float(r[0]), float(r[1]), saturate(t));
const c3 = (hex: string): V3 => {
  const c = new THREE.Color(hex);
  return vec3(c.r, c.g, c.b);
};

export interface BentTubeNeonGlowParams {
  P: V3;
  neonColor: V3;
  intensity: number;
  isLamp: boolean;
  roughnessRange: [number, number];
  /** Uniform 0 for deterministic still renders, 1 for live showcase hum/flicker. */
  animate: F;
}

export interface BentTubeNeonGlowResult {
  albedo: V3;
  emissive: V3;
  roughness: F;
  height: F;
  heightLayerName: 'lensRidges' | 'envelopeVariation';
}

/**
 * Q3 Style Operator (`photoreal-cinematic`): Emissive Bent-Tube Neon & Prismatic Lamp Glow.
 * Produces a white-hot view-aligned filament core (`pow(ndv, 6)`), saturated silhouette halo for
 * selective MRT bloom, glass envelope / lens ridge micro-relief, and `animate`-gated electrical hum.
 */
export function bentTubeNeonGlow(p: BentTubeNeonGlowParams): BentTubeNeonGlowResult {
  const ndv = saturate(dot(normalView, positionViewDirection));
  const core = pow(ndv, 6);
  const ridge = p.isLamp ? sin(p.P.x.add(p.P.y).add(p.P.z).mul(260)).mul(aaFactor(260)) : float(0);
  const phase = mx_cell_noise_float(floor(p.P.mul(0.25)));
  const live = p.isLamp
    ? float(1).sub(p.animate.mul(n01(lutNoise(vec3(time.mul(7), p.P.x.mul(3), p.P.z.mul(3))))).mul(0.22))
    : float(1).sub(
        p.animate.mul(
          sin(time.mul(118).add(phase.mul(40)))
            .mul(0.025)
            .add(step(0.985, n01(lutNoise(vec3(time.mul(2.5), phase.mul(9), 0)))).mul(0.35)),
        ),
      );
  const emissive = mix(p.neonColor, mix(p.neonColor, c3('#ffffff'), p.isLamp ? 0.75 : 0.35), core)
    .mul(core.mul(0.35).add(0.75))
    .mul(ridge.mul(0.06).add(1))
    .mul(p.intensity)
    .mul(live);
  const height = p.isLamp ? ridge.mul(0.0002) : lutNoise(p.P.mul(30)).mul(aaFactor(30)).mul(0.0002);
  const albedo = p.neonColor.mul(0.08);
  const roughness = rangeMix(p.roughnessRange, n01(lutNoise(p.P.mul(20))));
  return {
    albedo,
    emissive,
    roughness,
    height,
    heightLayerName: p.isLamp ? 'lensRidges' : 'envelopeVariation',
  };
}
