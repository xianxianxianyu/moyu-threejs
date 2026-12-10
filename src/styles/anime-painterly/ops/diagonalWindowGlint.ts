import type { Node } from 'three/webgpu';
import { float, fract, saturate, smoothstep, vec3 } from 'three/tsl';
import { lutNoise } from '@/runtime';

type F = Node<'float'>;
type V3 = Node<'vec3'>;

/**
 * Q3 Style Operator (`anime-painterly`): Crisp Diagonal Anime Window Reflection Bands.
 * Generates per-bay-offset dual diagonal sky glint ribbons across recessed indigo glass panes
 * without robotic repetition across adjacent balconies.
 */
export function diagonalWindowGlint(P: V3, roomSeed: F): F {
  const bayOffset = lutNoise(vec3(P.x.mul(0.30), P.y.mul(0.25), P.z.mul(0.18))).mul(0.45);
  const diagCoord = fract(P.x.mul(0.28).add(P.y.mul(0.52)).add(P.z.mul(0.24)).add(bayOffset));
  const band1 = smoothstep(0.36, 0.39, diagCoord).mul(float(1).sub(smoothstep(0.43, 0.46, diagCoord)));
  const band2 = smoothstep(0.50, 0.515, diagCoord)
    .mul(float(1).sub(smoothstep(0.535, 0.55, diagCoord)))
    .mul(0.65);
  return saturate(band1.add(band2)).mul(smoothstep(-0.2, 0.5, roomSeed).mul(0.55).add(0.45));
}
