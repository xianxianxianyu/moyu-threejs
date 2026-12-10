import type { Node } from 'three/webgpu';
import {
  clamp,
  dot,
  faceDirection,
  float,
  fwidth,
  length,
  max,
  normalView,
  normalWorld,
  positionView,
  positionWorld,
  smoothstep,
} from 'three/tsl';

type F = Node<'float'>;
type V3 = Node<'vec3'>;

/**
 * Q1 Universal Surface Math: Screen-space world size of one pixel (metres/pixel).
 * Used to anti-alias world-space procedural patterns before they shimmer or moiré.
 */
export const pixelSize = (): F => length(fwidth(positionWorld));

/**
 * Q1 Universal Surface Math: Smoothstep LOD visibility factor in [0, 1] for a
 * world-space pattern of `freq` cycles/m (1 while resolvable, fading to 0 past ~0.5 cycles/pixel).
 */
export const lod = (freq: number): F => float(1).sub(smoothstep(0.25, 0.55, pixelSize().mul(freq)));

/**
 * Q1 Universal Surface Math: Linear anti-aliasing attenuation for a spatial frequency `freq` (1/m).
 * Default `cutoff = 0.7` matches `vice7r`; pass `0.65` for `anime6r`.
 */
export const aaFactor = (freq: number, cutoff = 0.7): F =>
  clamp(float(1).sub(pixelSize().mul(freq * cutoff)), 0, 1);

/**
 * Q1 Universal Surface Math: Signed mean surface curvature from screen-space derivatives.
 * Positive on convex edges/bevels, negative in concave creases/cavities.
 */
export function surfaceCurvature(): F {
  const nx = normalWorld.dFdx();
  const ny = normalWorld.dFdy();
  const px = positionWorld.dFdx();
  const py = positionWorld.dFdy();
  const k = dot(nx, px)
    .div(max(dot(px, px), 1e-10))
    .add(dot(ny, py).div(max(dot(py, py), 1e-10)));
  return clamp(k.mul(0.5), -40, 40);
}

/**
 * Q1 Universal Surface Math: Unsigned surface curvature magnitude (1/m) from screen-space derivatives.
 * Useful for lighting up bevelled architectural edges and chamfers uniformly.
 */
export const unsignedCurvature = (): F =>
  length(fwidth(normalWorld)).div(pixelSize().add(1e-4));

/**
 * Q1 Universal Surface Math: Mikkelsen (2010) unnormalized surface-gradient bump.
 * Perturbs the interpolated view-space normal from ONE summed world-space height field `h` (metres)
 * so all surface height layers compose cleanly and bump slope stays distance-invariant.
 */
export function bumpNormal(h: F, strength = 1): V3 {
  const sx = positionView.dFdx();
  const sy = positionView.dFdy();
  const nv = normalView;
  const r1 = sy.cross(nv);
  const r2 = nv.cross(sx);
  const det = sx.dot(r1).mul(faceDirection);
  const dhx = strength === 1 ? h.dFdx() : h.dFdx().mul(strength);
  const dhy = strength === 1 ? h.dFdy() : h.dFdy().mul(strength);
  const grad = det.sign().mul(r1.mul(dhx).add(r2.mul(dhy)));
  return det.abs().mul(nv).sub(grad).normalize();
}
