import { Color } from 'three';
import type { Node } from 'three/webgpu';
import {
  abs,
  attribute,
  clamp,
  cos,
  float,
  max,
  mix,
  mx_fractal_noise_float,
  mx_noise_float,
  mx_worley_noise_vec2,
  normalWorld,
  positionLocal,
  positionWorld,
  sin,
  smoothstep,
  sqrt,
  uniform,
  vec3,
} from 'three/tsl';
import { bumpNormal, contactOccNode, lod, pixelSize, surfaceCurvature } from '@/runtime';
import { stretchAlongGrain } from '@/styles/photoreal-ornate/ops';

/**
 * Shared TSL building blocks for the wukong7r material library.
 * Delegates universal surface math (`bumpNormal`, `lod`, `pixelSize`, `curvature`, `occ`)
 * to Q1 (`@/runtime`) and grain stretching (`stretch`) to Q3 (`@/styles/photoreal-ornate/ops`).
 */
export type F = Node<'float'>;
export type V3 = Node<'vec3'>;

export const P: V3 = positionWorld;
export const N: V3 = normalWorld;
/** Per-vertex exposure (1 = open, 0 = fully occluded / at a contact). Baked on the CPU. */
export const occ = contactOccNode;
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
  const sx = sin(windTime.mul(0.7).add(ph)).sub(sin(ph));
  const sz = cos(windTime.mul(0.53).add(ph.mul(1.3))).sub(cos(ph.mul(1.3)));
  return vec3(sx.mul(amp), 0, sz.mul(amp.mul(0.7)));
}

/** Per-part random in [0, 1] (each stone, beam or culm has its own). */
export const seed = (): F => attribute<'float'>('aSeed', 'float');

export { pixelSize, lod, bumpNormal };
export const curvature = surfaceCurvature;
export const stretch = stretchAlongGrain;

export const fbm = (p: V3, octaves = 4): F => mx_fractal_noise_float(p, octaves, 2.0, 0.5);
export const noise = (p: V3): F => mx_noise_float(p);
/** Worley cell edges: 0 on a crack, rising to ~0.5 at a cell centre. */
export const cellEdge = (p: V3): F => {
  const f = mx_worley_noise_vec2(p);
  return sqrt(f.y).sub(sqrt(f.x));
};
/** Worley F1 distance (0 at feature point). */
export const cellDist = (p: V3): F => sqrt(mx_worley_noise_vec2(p).x);

/** sRGB hex → linear working-space vec3 constant. */
export const hex = (c: string): V3 => {
  const k = new Color(c);
  return vec3(k.r, k.g, k.b);
};
export const lerp3 = (a: V3, b: V3, t: F | number): V3 => mix(a, b, t);
export const sat = (x: F): F => clamp(x, 0, 1);
export const up = (): F => N.y;
export { abs, float, smoothstep, vec3, mix, max };

// NodeMaterial.setupOutgoingLight() adds `emissiveNode` for every node material (incl. Basic and
// Sprite), but @types/three only declares it on the lit subclasses.
declare module 'three/src/materials/nodes/NodeMaterial.js' {
  interface NodeMaterialNodeProperties {
    emissiveNode: Node | null;
  }
}
