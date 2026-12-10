import * as THREE from 'three/webgpu';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { MaterialLibrary, Slot, slotSpec } from './materials';

export interface AssetMeta { id: string; version: string; realDims: { x: number; y: number; z: number } }
export interface StorefrontProbe { origin: [number, number, number]; dir: [number, number, number]; glassOffset: number; id: string }

export type LightKind = 'neonPink' | 'neonCyan' | 'neonMint' | 'interior' | 'terrace' | 'streetLight' | 'headlight' | 'taillight';
/** Local-space light anchor; the round's lighting rig decides whether/how to light it. */
export interface LightAnchor { kind: LightKind; pos: [number, number, number]; dir?: [number, number, number] }
/** userData contract read by the in-page gates (see scenes/005-vice-ocean-drive-7r/gates.ts). */
export interface GateTags {
  asset?: AssetMeta;
  invId?: string;
  inv?: Record<string, number>;
  grounded?: boolean;
  solids?: THREE.Box3[];
  storefronts?: StorefrontProbe[];
  lights?: LightAnchor[];
  focal?: THREE.Box3;
  surface?: string;
  palm?: boolean;
  glass?: boolean;
  noRaycast?: boolean;
  rounded?: number;
}

export function tags(o: THREE.Object3D): GateTags {
  return o.userData as GateTags;
}

const _p = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _s = new THREE.Vector3();
const _e = new THREE.Euler();

/** Compose a transform: translate (x,y,z), rotate XYZ (radians), scale. */
export function M(x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = sx, sz = sx): THREE.Matrix4 {
  _e.set(rx, ry, rz, 'YXZ');
  return new THREE.Matrix4().compose(_p.set(x, y, z), _q.setFromEuler(_e), _s.set(sx, sy, sz));
}

/** Collects geometry per material slot and merges each slot into one mesh (few draw calls). */
export class Parts {
  private bins = new Map<Slot, THREE.BufferGeometry[]>();

  geo(slot: Slot, g: THREE.BufferGeometry, m?: THREE.Matrix4): this {
    const geo = g.index ? g.toNonIndexed() : g.clone();
    g.dispose();
    for (const name of Object.keys(geo.attributes)) {
      if (name !== 'position' && name !== 'normal' && name !== 'uv') geo.deleteAttribute(name);
    }
    if (!geo.attributes.normal) geo.computeVertexNormals();
    if (!geo.attributes.uv) geo.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(geo.attributes.position.count * 2), 2));
    if (m) geo.applyMatrix4(m);
    let bin = this.bins.get(slot);
    if (!bin) this.bins.set(slot, (bin = []));
    bin.push(geo);
    return this;
  }

  /** Axis-aligned box by min/max extents; optional edge radius (bevel) with `seg` segments per rounded edge. */
  bx(slot: Slot, x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, r = 0, m?: THREE.Matrix4, seg = 2): this {
    if (x1 < x0) [x0, x1] = [x1, x0];
    if (y1 < y0) [y0, y1] = [y1, y0];
    if (z1 < z0) [z0, z1] = [z1, z0];
    const w = x1 - x0, h = y1 - y0, d = z1 - z0;
    const g = r > 0 ? new RoundedBoxGeometry(w, h, d, seg, Math.min(r, w / 2 - 1e-4, h / 2 - 1e-4, d / 2 - 1e-4)) : new THREE.BoxGeometry(w, h, d);
    const t = M((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
    return this.geo(slot, g, m ? m.clone().multiply(t) : t);
  }

  /** Vertical cylinder (or sector) between y0 and y1 centred on (x,z). */
  cy(slot: Slot, r: number, y0: number, y1: number, x: number, z: number, o: { rTop?: number; seg?: number; t0?: number; tl?: number; open?: boolean; m?: THREE.Matrix4 } = {}): this {
    const g = new THREE.CylinderGeometry(o.rTop ?? r, r, y1 - y0, o.seg ?? 24, 1, o.open ?? false, o.t0 ?? 0, o.tl ?? Math.PI * 2);
    const t = M(x, (y0 + y1) / 2, z);
    return this.geo(slot, g, o.m ? o.m.clone().multiply(t) : t);
  }

  /** Append another Parts' geometry under a transform. */
  merge(other: Parts, m: THREE.Matrix4): this {
    for (const [slot, list] of other.bins) for (const g of list) this.geo(slot, g.clone(), m);
    return this;
  }

  /** Merge each slot into one mesh; with `matrices`, one InstancedMesh per slot sharing those instance transforms. */
  build(lib: MaterialLibrary, name: string, matrices?: THREE.Matrix4[]): THREE.Group {
    const group = new THREE.Group();
    group.name = name;
    for (const [slot, list] of this.bins) {
      const merged = list.length === 1 ? list[0] : mergeGeometries(list, false);
      if (!merged) throw new Error(`mergeGeometries failed for ${name}:${slot}`);
      merged.computeBoundingBox();
      merged.computeBoundingSphere();
      let mesh: THREE.Mesh;
      if (matrices) {
        const im = new THREE.InstancedMesh(merged, lib.get(slot), matrices.length);
        matrices.forEach((m, i) => im.setMatrixAt(i, m));
        im.instanceMatrix.needsUpdate = true;
        im.computeBoundingBox();
        im.computeBoundingSphere();
        mesh = im;
      } else {
        mesh = new THREE.Mesh(merged, lib.get(slot));
      }
      mesh.name = `${name}:${slot}`;
      const cls = slotSpec(slot).class;
      mesh.castShadow = cls !== 'glass' && cls !== 'emissive';
      mesh.receiveShadow = cls !== 'emissive';
      if (cls === 'glass') tags(mesh).glass = true;
      group.add(mesh);
    }
    this.bins.clear();
    return group;
  }
}

/** Stamp the asset contract; realDims are measured from the built geometry. */
export function stampAsset(o: THREE.Object3D, id: string, version: string): AssetMeta {
  o.updateMatrixWorld(true);
  const parentInv = o.matrixWorld.clone().invert();
  const box = new THREE.Box3();
  o.traverse((c) => {
    const mesh = c as THREE.Mesh;
    if (!mesh.isMesh) return;
    const g = mesh.geometry;
    if (!g.boundingBox) g.computeBoundingBox();
    const local = new THREE.Matrix4().multiplyMatrices(parentInv, mesh.matrixWorld);
    if ((mesh as unknown as THREE.InstancedMesh).isInstancedMesh) {
      const im = mesh as unknown as THREE.InstancedMesh;
      const mi = new THREE.Matrix4();
      for (let i = 0; i < im.count; i++) {
        im.getMatrixAt(i, mi);
        box.union(g.boundingBox!.clone().applyMatrix4(local.clone().multiply(mi)));
      }
    } else {
      box.union(g.boundingBox!.clone().applyMatrix4(local));
    }
  });
  const size = box.getSize(new THREE.Vector3());
  const meta: AssetMeta = { id, version, realDims: { x: +size.x.toFixed(3), y: +size.y.toFixed(3), z: +size.z.toFixed(3) } };
  tags(o).asset = meta;
  return meta;
}

// ---------------------------------------------------------------- curves & tubes

/** Replace interior polyline corners with short quadratic bends (neon-tube style). */
export function bendPolyline(pts: THREE.Vector3[], r: number, steps = 4): THREE.Vector3[] {
  if (pts.length < 3) return pts.map((p) => p.clone());
  const out: THREE.Vector3[] = [pts[0].clone()];
  for (let i = 1; i < pts.length - 1; i++) {
    const a = pts[i - 1], b = pts[i], c = pts[i + 1];
    const la = a.distanceTo(b), lc = c.distanceTo(b);
    const rr = Math.min(r, la * 0.45, lc * 0.45);
    const p0 = b.clone().add(a.clone().sub(b).setLength(rr));
    const p2 = b.clone().add(c.clone().sub(b).setLength(rr));
    const q = new THREE.QuadraticBezierCurve3(p0, b.clone(), p2);
    for (let s = 0; s <= steps; s++) out.push(q.getPoint(s / steps));
  }
  out.push(pts[pts.length - 1].clone());
  return out;
}

export function tubeAlong(points: THREE.Vector3[], radius: number, radial = 8, closed = false): THREE.BufferGeometry {
  const curve = new THREE.CatmullRomCurve3(points, closed, 'centripetal');
  const segs = Math.max(8, Math.ceil(curve.getLength() / 0.04));
  return new THREE.TubeGeometry(curve, Math.min(segs, 400), radius, radial, closed);
}

/** Tube along a curve with per-ring radius r(t); rings stay perpendicular to the curve. */
export function taperTube(curve: THREE.Curve<THREE.Vector3>, radius: (t: number) => number, tubular: number, radial: number): THREE.BufferGeometry {
  const g = new THREE.TubeGeometry(curve, tubular, 1, radial, false);
  const pos = g.attributes.position as THREE.BufferAttribute;
  const c = new THREE.Vector3(), v = new THREE.Vector3();
  for (let i = 0; i <= tubular; i++) {
    const t = i / tubular;
    curve.getPointAt(t, c);
    const r = radius(t);
    for (let j = 0; j <= radial; j++) {
      const k = i * (radial + 1) + j;
      v.fromBufferAttribute(pos, k).sub(c).multiplyScalar(r).add(c);
      pos.setXYZ(k, v.x, v.y, v.z);
    }
  }
  g.computeVertexNormals();
  return g;
}

/** Deterministic PRNG (mulberry32). */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const DEG = Math.PI / 180;

/** Reverse triangle winding and normals (inner faces of curved walls). */
export function flipFaces(g: THREE.BufferGeometry): THREE.BufferGeometry {
  const geo = g.index ? g.toNonIndexed() : g;
  for (const name of Object.keys(geo.attributes)) {
    const a = geo.attributes[name] as THREE.BufferAttribute;
    for (let i = 0; i < a.count; i += 3) {
      for (let k = 0; k < a.itemSize; k++) {
        const t = a.array[(i + 1) * a.itemSize + k];
        (a.array as Float32Array)[(i + 1) * a.itemSize + k] = a.array[(i + 2) * a.itemSize + k];
        (a.array as Float32Array)[(i + 2) * a.itemSize + k] = t;
      }
    }
  }
  const n = geo.attributes.normal as THREE.BufferAttribute;
  for (let i = 0; i < n.array.length; i++) (n.array as Float32Array)[i] *= -1;
  return geo;
}
