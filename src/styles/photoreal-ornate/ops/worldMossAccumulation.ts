import type { Node } from 'three/webgpu';
import { clamp, float, mix, smoothstep, texture3D, vec3 } from 'three/tsl';
import { getVolumeNoiseLUT } from '@/runtime';

type F = Node<'float'>;
type V3 = Node<'vec3'>;

const sat = (x: F): F => clamp(x, 0, 1);
const n01 = (x: F): F => x.mul(0.5).add(0.5);

export interface WorldMossAccumulationParams {
  P: V3;
  N: V3;
  cavity: F;
  mossAmount: number;
  mossDeep: V3;
  mossLight: V3;
  fuzz: F;
  midColorNoise: F;
}

export interface WorldMossAccumulationResult {
  /** World-space upward-slope + crevice moss coverage mask in [0, 1]. */
  moss: F;
  /** Velvet fuzz-modulated deep-to-light moss albedo. */
  mossColor: V3;
  /** Soft velvet height offset contribution (metres). */
  mossHeight: F;
}

/**
 * Q3 Style Operator (`photoreal-ornate`): World-Space Upward-Slope & Crevice Moss Accumulation.
 * Grows plush velvet moss across upward-facing horizontal ledges (`N.y`) and damp stone cavities
 * using `VolumeNoiseLUT` macro colonies and fine fuzz relief.
 */
export function worldMossAccumulation(p: WorldMossAccumulationParams): WorldMossAccumulationResult {
  const { fbmTex } = getVolumeNoiseLUT();
  const upF = smoothstep(0.35, 0.85, p.N.y);
  const patchSample = texture3D(fbmTex, p.P.mul(0.9 / 8).add(vec3(7.1 / 8, 0, 3.3 / 8)));
  const patch = patchSample.b.mul(3.0).sub(1.5);
  const moss = sat(
    upF
      .mul(smoothstep(-0.12, 0.3, patch.add(p.mossAmount - 0.5)))
      .add(p.cavity.mul(0.55).mul(smoothstep(-0.3, 0.3, p.N.y))),
  );
  const mossColor = mix(p.mossDeep, p.mossLight, n01(p.midColorNoise)).mul(
    float(0.8).add(p.fuzz.mul(0.3)).add(patchSample.g.mul(2.7).sub(1.35).mul(0.2)),
  );
  const mossHeight = moss.mul(0.0015).mul(p.fuzz.add(1));
  return { moss, mossColor, mossHeight };
}
