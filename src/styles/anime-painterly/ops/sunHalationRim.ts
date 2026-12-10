import type { Node } from 'three/webgpu';
import {
  dot,
  float,
  normalView,
  normalWorld,
  positionViewDirection,
  pow,
  saturate,
  smoothstep,
} from 'three/tsl';

type F = Node<'float'>;

export interface SunHalationTerms {
  /** Clamped view-normal dot product (`N · V`). */
  ndv: F;
  /** Crisp grazing sunlit rim term (`pow(1 - ndv, 2.8) * sunGate`). */
  rim: F;
  /** Signature Shinkai warm peach-apricot grazing halation rim-wrap (`pow(1 - ndv, 2.15) * sunGate * upGrazing`). */
  halationRim: F;
}

/**
 * Q3 Style Operator (`anime-painterly`): Warm Peach-Apricot Grazing Sunlit Halation Rim-Wrap.
 * Recreates Makoto Shinkai afternoon atmospheric edge bloom along sunlit building corners,
 * balconies, steel railings, utility masts, and foliage fringes.
 */
export function sunHalationRim(ndl: F): SunHalationTerms {
  const ndv = saturate(dot(normalView, positionViewDirection));
  const rim = pow(float(1).sub(ndv), 2.8).mul(smoothstep(-0.22, 0.48, ndl));
  const upGrazing = smoothstep(-0.30, 0.75, normalWorld.y).mul(0.55).add(0.45);
  const halationRim = pow(float(1).sub(ndv), 2.15)
    .mul(smoothstep(-0.14, 0.52, ndl))
    .mul(upGrazing);
  return { ndv, rim, halationRim };
}
