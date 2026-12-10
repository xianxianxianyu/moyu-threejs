import * as THREE from 'three/webgpu';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { MaterialLibrary, slotSpec } from './materials';
import type { Slot } from './materials';

export const DEG = Math.PI / 180;

export interface AssetMeta {
  id: string;
  version: string;
  realDims: { x: number; y: number; z: number };
}

export interface GateTags {
  asset?: AssetMeta;
  invId?: string;
  inv?: Record<string, number>;
  grounded?: boolean;
  solids?: THREE.Box3[];
  surface?: string;
  glass?: boolean;
  foliage?: boolean;
  noRaycast?: boolean;
}

export function tags(o: THREE.Object3D): GateTags {
  return o.userData as GateTags;
}

const _p = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _s = new THREE.Vector3();
const _e = new THREE.Euler();

/** Compose a transform: translate (x,y,z), rotate XYZ (radians), scale. */
export function M(
  x = 0,
  y = 0,
  z = 0,
  rx = 0,
  ry = 0,
  rz = 0,
  sx = 1,
  sy = sx,
  sz = sx,
): THREE.Matrix4 {
  _e.set(rx, ry, rz, 'YXZ');
  return new THREE.Matrix4().compose(_p.set(x, y, z), _q.setFromEuler(_e), _s.set(sx, sy, sz));
}

/** Deterministic PRNG for repeatable procedural foliage puffs and coastal village placement. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Collects geometry per material slot and merges each slot into one mesh. */
export class Parts {
  private bins = new Map<Slot, THREE.BufferGeometry[]>();

  geo(slot: Slot, g: THREE.BufferGeometry, m?: THREE.Matrix4): this {
    const geo = g.index ? g.toNonIndexed() : g.clone();
    g.dispose();
    for (const name of Object.keys(geo.attributes)) {
      if (name !== 'position' && name !== 'normal' && name !== 'uv') {
        geo.deleteAttribute(name);
      }
    }
    if (!geo.attributes.normal) geo.computeVertexNormals();
    if (!geo.attributes.uv) {
      geo.setAttribute(
        'uv',
        new THREE.Float32BufferAttribute(new Float32Array(geo.attributes.position.count * 2), 2),
      );
    }
    if (m) geo.applyMatrix4(m);
    let bin = this.bins.get(slot);
    if (!bin) this.bins.set(slot, (bin = []));
    bin.push(geo);
    return this;
  }

  /** Axis-aligned box by min/max extents; optional bevel radius r. */
  bx(
    slot: Slot,
    x0: number,
    x1: number,
    y0: number,
    y1: number,
    z0: number,
    z1: number,
    r = 0,
    m?: THREE.Matrix4,
    seg = 2,
  ): this {
    if (x1 < x0) [x0, x1] = [x1, x0];
    if (y1 < y0) [y0, y1] = [y1, y0];
    if (z1 < z0) [z0, z1] = [z1, z0];
    const w = Math.max(x1 - x0, 1e-4);
    const h = Math.max(y1 - y0, 1e-4);
    const d = Math.max(z1 - z0, 1e-4);
    const g =
      r > 0
        ? new RoundedBoxGeometry(w, h, d, seg, Math.min(r, w / 2 - 1e-4, h / 2 - 1e-4, d / 2 - 1e-4))
        : new THREE.BoxGeometry(w, h, d);
    const t = M((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
    return this.geo(slot, g, m ? m.clone().multiply(t) : t);
  }

  /** Vertical cylinder between y0 and y1 centered on (x, z). */
  cy(
    slot: Slot,
    r: number,
    y0: number,
    y1: number,
    x: number,
    z: number,
    o: { rTop?: number; seg?: number; open?: boolean; m?: THREE.Matrix4 } = {},
  ): this {
    const h = Math.max(Math.abs(y1 - y0), 1e-4);
    const g = new THREE.CylinderGeometry(o.rTop ?? r, r, h, o.seg ?? 16, 1, o.open ?? false);
    const t = M(x, (y0 + y1) / 2, z);
    return this.geo(slot, g, o.m ? o.m.clone().multiply(t) : t);
  }

  /** Cylindrical tube along an arbitrary segment p0 -> p1. */
  tube(slot: Slot, p0: THREE.Vector3, p1: THREE.Vector3, radius: number, seg = 8): this {
    const dir = p1.clone().sub(p0);
    const len = dir.length();
    if (len < 1e-4) return this;
    const g = new THREE.CylinderGeometry(radius, radius, len, seg, 1);
    const mid = p0.clone().add(p1).multiplyScalar(0.5);
    const quat = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
    const mat = new THREE.Matrix4().compose(mid, quat, new THREE.Vector3(1, 1, 1));
    return this.geo(slot, g, mat);
  }

  /** Append another Parts' geometry under a transform. */
  merge(other: Parts, m?: THREE.Matrix4): this {
    for (const [slot, list] of other.bins) {
      for (const g of list) this.geo(slot, g.clone(), m);
    }
    return this;
  }

  /** Merge each slot into one mesh. */
  build(lib: MaterialLibrary, name: string): THREE.Group {
    const group = new THREE.Group();
    group.name = name;
    for (const [slot, list] of this.bins) {
      const merged = list.length === 1 ? list[0] : mergeGeometries(list, false);
      if (!merged) throw new Error(`mergeGeometries failed for ${name}:${slot}`);
      merged.computeBoundingBox();
      merged.computeBoundingSphere();
      const mesh = new THREE.Mesh(merged, lib.get(slot));
      mesh.name = `${name}:${slot}`;
      const cls = slotSpec(slot).class;
      mesh.castShadow = cls !== 'glass' && cls !== 'water';
      mesh.receiveShadow = true;
      if (cls === 'glass') tags(mesh).glass = true;
      if (cls === 'foliage') tags(mesh).foliage = true;
      group.add(mesh);
    }
    this.bins.clear();
    return group;
  }
}

/** Stamp asset metadata with measured bounding box dimensions. */
export function stampAsset(o: THREE.Object3D, id: string, version: string): AssetMeta {
  o.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(o);
  const sz = box.getSize(new THREE.Vector3());
  const meta: AssetMeta = {
    id,
    version,
    realDims: { x: +sz.x.toFixed(3), y: +sz.y.toFixed(3), z: +sz.z.toFixed(3) },
  };
  tags(o).asset = meta;
  return meta;
}
