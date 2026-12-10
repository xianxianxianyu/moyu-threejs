import type { Node } from 'three/webgpu';
import { float, smoothstep, texture3D, vec3 } from 'three/tsl';
import { getVolumeNoiseLUT, lod, lutCellDist, lutFbm } from '@/runtime';

type F = Node<'float'>;
type V3 = Node<'vec3'>;

export interface MicroMineralGritResult {
  /** Fine 38/m granite grain (LOD-faded). */
  grainN: F;
  /** High-frequency 55/m dark mineral flecks (LOD-faded). */
  fleck: F;
  /** Crisp 31/m specular quartz glints (LOD-faded). */
  quartz: F;
}

/**
 * Q3 Style Operator (`photoreal-ornate`): High-Frequency Micro-Mineral Grit & Quartz Glint.
 * One hardware trilinear `VolumeNoiseLUT` 3D fetch at `38/m` yields decorrelated fine stone
 * grain (`G`), dark mineral flecks (`R`, 55/m LOD), and bright quartz speckles (`A`, 31/m LOD).
 */
export function microMineralGrit(P: V3): MicroMineralGritResult {
  const { fbmTex } = getVolumeNoiseLUT();
  const hiSample = texture3D(fbmTex, P.mul(38 / 8));
  const lod38 = lod(38);
  const grainN = hiSample.g.mul(2.7).sub(1.35).mul(lod38);
  const fleck = smoothstep(0.12, 0.26, hiSample.r.mul(2.0).sub(1.0)).mul(lod(55));
  const quartz = smoothstep(0.16, 0.3, hiSample.a.mul(2.0).sub(1.0)).mul(lod(31));
  return { grainN, fleck, quartz };
}

export interface GranularSandFuzzResult {
  /** Mid-high 18/m granular sand relief (LOD-faded). */
  sand: F;
  /** 26/m velvet fuzz modulation for stone-bound moss (LOD-faded). */
  fuzz: F;
}

/**
 * Q3 Style Operator (`photoreal-ornate`): Shared 18/m LUT fetch for granular stone sand & moss fuzz.
 */
export function granularSandFuzz(P: V3): GranularSandFuzzResult {
  const { fbmTex } = getVolumeNoiseLUT();
  const sandSample = texture3D(fbmTex, P.mul(18 / 8).add(vec3(2 / 8, 6 / 8, 1 / 8)));
  const sand = sandSample.g.mul(2.7).sub(1.35).mul(lod(18));
  const fuzz = sandSample.a.mul(2.0).sub(1.0).mul(lod(26));
  return { sand, fuzz };
}

/**
 * Q3 Style Operator (`photoreal-ornate`): Worley F1 stone weathering pits (14/m) gated by low-frequency FBM.
 */
export function weatheringPits(P: V3): F {
  return float(1)
    .sub(smoothstep(0.0, 0.18, lutCellDist(P.mul(14))))
    .mul(smoothstep(-0.1, 0.3, lutFbm(P.mul(3.3).add(vec3(8, 2, 5)), 2)))
    .mul(lod(14));
}
