import type { Node } from 'three/webgpu';
import { dot, float, mix, normalWorld, smoothstep } from 'three/tsl';
import { sunHalationRim } from './sunHalationRim';

type F = Node<'float'>;
type V3 = Node<'vec3'>;

export interface AnimeCelTerms {
  ndl: F;
  litBand: F;
  hotSun: F;
  shadowMask: F;
  rim: F;
  halationRim: F;
  ndv: F;
}

/**
 * Q3 Style Operator (`anime-painterly`): Brush-Warped Stylized Cel-Gradient Shading Terms.
 * Perturbs the Lambertian terminator (`N · L`) with world-space LUT brushwork so shadow boundaries
 * read as organic gouache washes rather than smooth plastic gradients, paired with `sunHalationRim`.
 */
export function animeCelTerms(sunDirNode: V3, brushNoise: F): AnimeCelTerms {
  const ndl = dot(normalWorld, sunDirNode);
  const warpedNdl = ndl.add(brushNoise.mul(0.085));
  const litBand = smoothstep(-0.14, 0.22, warpedNdl);
  const hotSun = smoothstep(0.36, 0.86, warpedNdl);
  const shadowMask = float(1).sub(litBand);
  const { ndv, rim, halationRim } = sunHalationRim(ndl);
  return { ndl, litBand, hotSun, shadowMask, rim, halationRim, ndv };
}

/**
 * Q3 Style Operator (`anime-painterly`): Luminous Cobalt-Violet Shadow Hue Shift.
 * Shifts unlit faces into saturated cool cobalt-violet shadow tones instead of muddy dark grey.
 */
export function animeCelMix(
  litCol: V3,
  cobaltShadow: V3,
  violetDeep: V3,
  litBand: F,
  cobaltBoost = 1.18,
  violetMix = 0.26,
): V3 {
  const shdCol = mix(litCol.mul(cobaltShadow).mul(cobaltBoost), violetDeep, float(violetMix));
  return mix(shdCol, litCol, litBand);
}
