import * as THREE from 'three';
import type { Node } from 'three/webgpu';
import {
  attribute,
  clamp,
  float,
  mix,
  normalWorld,
  positionWorld,
  uniform,
  vec3,
} from 'three/tsl';
import { contactOccNode, ensureContactOcclusion } from '@/runtime';

export type F = Node<'float'>;
export type V3 = Node<'vec3'>;

/** World-space position & normal nodes. */
export const P = positionWorld;
export const N = normalWorld;

/** Shared animated time uniform (seconds; 0 in deterministic static captures). */
export const tigerTime = uniform(0);

/** Convert hex color string to linear-space TSL `vec3`. */
export const hex = (h: string): V3 => {
  const c = new THREE.Color(h);
  return vec3(c.r, c.g, c.b);
};

export const sat = (x: F): F => clamp(x, 0, 1);
export const n01 = (x: F): F => x.mul(0.5).add(0.5);
export const range = (r: [number, number], t: F): F => mix(float(r[0]), float(r[1]), sat(t));

/** Per-vertex contact occlusion (`aOcc`), baked via Q1 `bakeOcc`. */
export const occ = (): F => contactOccNode();

/** Per-vertex fiber/branch grain direction (`aGrain`). */
export const grain = (): V3 => attribute('aGrain', 'vec3').normalize();

/** Per-vertex stone/part variation seed (`aSeed`). */
export const seed = (): F => attribute('aSeed', 'float');

/** Ensure every mesh geometry carries `aOcc`, `aGrain`, and `aSeed` before TSL compilation. */
export function ensureTigerAttributes(geo: THREE.BufferGeometry): void {
  ensureContactOcclusion(geo);
  const count = geo.attributes.position.count;
  if (!geo.attributes.aGrain) {
    const g = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      g[i * 3] = 0;
      g[i * 3 + 1] = 1;
      g[i * 3 + 2] = 0;
    }
    geo.setAttribute('aGrain', new THREE.BufferAttribute(g, 3));
  }
  if (!geo.attributes.aSeed) {
    const s = new Float32Array(count);
    s.fill(0.5);
    geo.setAttribute('aSeed', new THREE.BufferAttribute(s, 1));
  }
}
