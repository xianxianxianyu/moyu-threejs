import type { Node } from 'three/webgpu';
import { abs, dot, fract, smoothstep } from 'three/tsl';
import { lod, lutFbm } from '@/runtime';

type F = Node<'float'>;
type V3 = Node<'vec3'>;

/**
 * Q3 Style Operator (`photoreal-ornate`): Anisotropic coordinate stretch along unit grain axis `g`.
 * Scales perpendicular coordinates by `across` and longitudinal coordinates by `along` so wood
 * fibers, pine bark plates, and bamboo culm striations align seamlessly with each part's `aGrain`.
 */
export function stretchAlongGrain(p: V3, g: V3, across: number, along: number): V3 {
  const d = dot(p, g);
  return p.sub(g.mul(d)).mul(across).add(g.mul(d.mul(along)));
}

/**
 * Q3 Style Operator (`photoreal-ornate`): LOD-faded anisotropic fiber grain noise via `VolumeNoiseLUT`.
 */
export function organicGrainStretch(
  P: V3,
  g: V3,
  across: number,
  along: number,
  octaves = 3,
  lodFreq = across,
): F {
  return lutFbm(stretchAlongGrain(P, g, across, along), octaves).mul(lod(lodFreq));
}

/**
 * Q3 Style Operator (`photoreal-ornate`): Procedural wood growth-ring bands aligned along `aGrain`.
 */
export function woodGrowthRings(P: V3, g: V3, across = 7, along = 0.35, ringFreq = 5): F {
  return smoothstep(0.05, 0.3, abs(fract(lutFbm(stretchAlongGrain(P, g, across, along), 2).mul(ringFreq)).sub(0.5)));
}
