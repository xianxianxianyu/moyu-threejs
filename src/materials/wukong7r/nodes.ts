import { Color } from 'three';
import type { Node } from 'three/webgpu';
import {
  abs, attribute, clamp, cos, dot, positionLocal, sin, uniform, faceDirection, float, fwidth, length, max, mix, mx_fractal_noise_float, mx_noise_float,
  mx_worley_noise_vec2, normalView, normalWorld, positionView, positionWorld, smoothstep, sqrt, vec2, vec3,
} from 'three/tsl';

/**
 * Shared TSL building blocks for the wukong7r material library.
 * All patterns are 3D solid noise evaluated in world space, so no surface ever shows UV
 * tiling or triplanar seams. Every height layer is summed into ONE height field and the
 * normal is perturbed once (Mikkelsen surface-gradient bump), so layers compose instead of
 * overwriting each other.
 */
export type F = Node<'float'>;
export type V3 = Node<'vec3'>;

export const P: V3 = positionWorld;
export const N: V3 = normalWorld;
/** Per-vertex exposure (1 = open, 0 = fully occluded / at a contact). Baked on the CPU. */
export const occ = (): F => attribute<'float'>('aOcc', 'float');
/** Per-vertex timber/bark grain axis (world). Baked by Parts from each part's longest axis. */
export const grain = (): V3 => attribute<'vec3'>('aGrain', 'vec3').normalize();
/** Shared wind clock (seconds). Captures keep it at 0 so frames are deterministic. */
export const windTime = uniform(0);
/**
 * Wind sway offset for vegetation: zero at t = 0 and at the plant base (aSway = 0), growing with
 * height above the base (≈ 0.1 m at 10 m), phase-shifted by position so trees do not move in lockstep.
 */
export function windOffset(): V3 {
  const h = attribute<'float'>('aSway', 'float');
  const p = positionLocal;
  const ph = p.x.mul(0.31).add(p.z.mul(0.17));
  const amp = h.max(0).pow(1.4).mul(0.004);
  const sx = sin(windTime.mul(0.7).add(ph)).sub(sin(ph)), sz = cos(windTime.mul(0.53).add(ph.mul(1.3))).sub(cos(ph.mul(1.3)));
  return vec3(sx.mul(amp), 0, sz.mul(amp.mul(0.7)));
}

/** Per-part random in [0, 1] (each stone, beam or culm has its own). */
export const seed = (): F => attribute<'float'>('aSeed', 'float');

/** World-space size of one pixel; used to fade detail before it aliases. */
export const pixelSize = (): F => length(fwidth(positionWorld));
/** 1 while a pattern of `freq` cycles/m is resolvable, fading to 0 past ~0.5 cycles/pixel (fBm detail, so residual aliasing reads as grain, not moiré). */
export const lod = (freq: number): F => float(1).sub(smoothstep(0.25, 0.55, pixelSize().mul(freq)));

export const fbm = (p: V3, octaves = 4): F => mx_fractal_noise_float(p, octaves, 2.0, 0.5);
export const noise = (p: V3): F => mx_noise_float(p);
/** Worley cell edges: 0 on a crack, rising to ~0.5 at a cell centre. */
export const cellEdge = (p: V3): F => {
  const f = mx_worley_noise_vec2(p);
  return sqrt(f.y).sub(sqrt(f.x));
};
/** Worley F1 distance (0 at feature point). */
export const cellDist = (p: V3): F => sqrt(mx_worley_noise_vec2(p).x);

/** Coordinates stretched `along` the unit axis `g` (wood grain, bark plates, culm fibres). */
export function stretch(p: V3, g: V3, across: number, along: number): V3 {
  const d = dot(p, g);
  return p.sub(g.mul(d)).mul(across).add(g.mul(d.mul(along)));
}

/** Mean surface curvature from screen derivatives: > 0 convex edges, < 0 concave creases. */
export function curvature(): F {
  const nx = normalWorld.dFdx(), ny = normalWorld.dFdy();
  const px = positionWorld.dFdx(), py = positionWorld.dFdy();
  const k = dot(nx, px).div(max(dot(px, px), 1e-10)).add(dot(ny, py).div(max(dot(py, py), 1e-10)));
  return clamp(k.mul(0.5), -40, 40);
}

/**
 * Perturbed view-space normal for a world-space height field `h` (metres).
 * Unnormalised surface-gradient form, so the bump strength is distance invariant.
 */
export function bumpNormal(h: F, strength = 1): V3 {
  const sx = positionView.dFdx(), sy = positionView.dFdy();
  const nv = normalView;
  const r1 = sy.cross(nv), r2 = nv.cross(sx);
  const det = sx.dot(r1).mul(faceDirection);
  const dh = vec2(h.dFdx(), h.dFdy()).mul(strength);
  const grad = det.sign().mul(r1.mul(dh.x).add(r2.mul(dh.y)));
  return det.abs().mul(nv).sub(grad).normalize();
}

/** sRGB hex → linear working-space vec3 constant. */
export const hex = (c: string): V3 => { const k = new Color(c); return vec3(k.r, k.g, k.b); };
export const lerp3 = (a: V3, b: V3, t: F | number): V3 => mix(a, b, t);
export const sat = (x: F): F => clamp(x, 0, 1);
export const up = (): F => N.y;
export { abs, float, smoothstep, vec3, mix, max };

// NodeMaterial.setupOutgoingLight() adds `emissiveNode` for every node material (incl. Basic and
// Sprite), but @types/three only declares it on the lit subclasses.
declare module 'three/src/materials/nodes/NodeMaterial.js' {
  interface NodeMaterialNodeProperties { emissiveNode: Node | null }
}
