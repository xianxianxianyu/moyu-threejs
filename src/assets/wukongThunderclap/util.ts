import * as THREE from 'three';
import { MeshBasicNodeMaterial, MeshStandardNodeMaterial } from 'three/webgpu';
import { vec3 } from 'three/tsl';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { ImprovedNoise } from 'three/addons/math/ImprovedNoise.js';
import ds from '@/design-system/wukong-thunderclap.json';
import { ensureMaterialAttributes, longestAxis } from '@/materials/wukong7r/attributes';

const pal = {
  ...ds.palette.dominant60,
  ...ds.palette.secondary30,
  ...ds.palette.accent10,
};

export type ThunderclapRole =
  | 'snowDrift'
  | 'roofSnow'
  | 'graniteFlagstone'
  | 'graniteCarved'
  | 'graniteDark'
  | 'alpineRock'
  | 'timberDark'
  | 'timberAged'
  | 'lacquerDeep'
  | 'roofSlate'
  | 'pineBark'
  | 'pineNeedle'
  | 'winterTwig'
  | 'bronzeAged'
  | 'bronzeGold'
  | 'flame'
  | 'altarWarm';

const ROLE_COLOR: Record<ThunderclapRole, string> = {
  snowDrift: pal.snowLit,
  roofSnow: pal.snowLit,
  graniteFlagstone: pal.graniteDark,
  graniteCarved: pal.graniteMid,
  graniteDark: pal.graniteDark,
  alpineRock: pal.alpineRock,
  timberDark: pal.timberDark,
  timberAged: pal.timberAged,
  lacquerDeep: pal.lacquerDeep,
  roofSlate: pal.roofSlate,
  pineBark: pal.pineBark,
  pineNeedle: pal.pineNeedle,
  winterTwig: pal.winterTwig,
  bronzeAged: pal.bronzeAged,
  bronzeGold: pal.bronzeGold,
  flame: pal.flame,
  altarWarm: pal.altarWarm,
};

export const EMISSIVE_ROLES: Partial<Record<ThunderclapRole, true>> = {
  flame: true,
  altarWarm: true,
};

const matCache = new Map<string, THREE.Material>();

export function roleMaterial(
  role: ThunderclapRole,
  opts: { doubleSide?: boolean } = {},
): THREE.Material {
  const key = `${role}|${opts.doubleSide ? 2 : 1}`;
  let m = matCache.get(key);
  if (!m) {
    if (EMISSIVE_ROLES[role]) {
      const glow = new THREE.Color(ROLE_COLOR[role]).multiplyScalar(role === 'flame' ? 2.8 : 2.1);
      const basic = new MeshBasicNodeMaterial({ color: 0x000000 });
      basic.emissiveNode = vec3(glow.r, glow.g, glow.b);
      m = basic;
    } else {
      m = new MeshStandardNodeMaterial({
        color: ROLE_COLOR[role],
        roughness: 0.88,
        metalness: role === 'bronzeAged' || role === 'bronzeGold' ? 0.85 : 0,
      });
    }
    m.side = opts.doubleSide ? THREE.DoubleSide : THREE.FrontSide;
    m.name = `L0/${role}`;
    matCache.set(key, m);
  }
  return m;
}

// ---------------------------------------------------------------------------
// Deterministic RNG + Noise
// ---------------------------------------------------------------------------
export interface Rng {
  next(): number;
  range(lo: number, hi: number): number;
  sign(): number;
}

export function rng(seed: number): Rng {
  let a = seed >>> 0 || 1;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    next,
    range: (lo: number, hi: number) => lo + (hi - lo) * next(),
    sign: () => (next() < 0.5 ? -1 : 1),
  };
}

const perlin = new ImprovedNoise();
export const noise3 = (x: number, y: number, z: number) => perlin.noise(x, y, z);

export function fbm2(x: number, z: number, octaves = 4, seed = 0): number {
  let sum = 0;
  let amp = 0.5;
  let f = 1;
  for (let i = 0; i < octaves; i++) {
    sum += amp * perlin.noise(x * f, seed * 17.13 + i * 3.7, z * f);
    amp *= 0.5;
    f *= 2.03;
  }
  return sum;
}

export const smoothstep = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

// ---------------------------------------------------------------------------
// Transform Helper
// ---------------------------------------------------------------------------
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();

export function T(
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
  _q.setFromEuler(_e.set(rx, ry, rz, 'YXZ'));
  return new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), _q, new THREE.Vector3(sx, sy, sz));
}

// ---------------------------------------------------------------------------
// Parts Accumulator (merges per role + doubleSide, assigns per-part aSeed/aGrain/aOcc/aSway)
// ---------------------------------------------------------------------------
export class Parts {
  private buckets = new Map<string, { role: ThunderclapRole; double: boolean; geos: THREE.BufferGeometry[] }>();
  private seed = 0x243f6a88;

  add(role: ThunderclapRole, geo: THREE.BufferGeometry, m?: THREE.Matrix4, double = false): this {
    const g = geo.index ? geo.toNonIndexed() : geo.clone();
    for (const name of Object.keys(g.attributes)) {
      if (name !== 'position' && name !== 'normal' && name !== 'uv') g.deleteAttribute(name);
    }
    if (!g.attributes.normal) g.computeVertexNormals();
    if (!g.attributes.uv) {
      g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
    }
    const grainAxis = longestAxis(g, m);
    if (m) g.applyMatrix4(m);
    this.seed = (Math.imul(this.seed ^ (this.seed >>> 15), 0x2c1b3c6d) + 0x9e3779b9) >>> 0;
    const count = g.attributes.position.count;
    g.setAttribute('aSeed', new THREE.Float32BufferAttribute(new Float32Array(count).fill((this.seed % 10007) / 10007), 1));
    ensureMaterialAttributes(g, grainAxis);
    g.clearGroups();
    const key = `${role}|${double}`;
    let b = this.buckets.get(key);
    if (!b) {
      b = { role, double, geos: [] };
      this.buckets.set(key, b);
    }
    b.geos.push(g);
    return this;
  }

  build(name: string): THREE.Group {
    const group = new THREE.Group();
    group.name = name;
    for (const { role, double, geos } of this.buckets.values()) {
      const merged = mergeGeometries(geos, false);
      if (!merged) continue;
      merged.computeBoundingBox();
      merged.computeBoundingSphere();
      const mesh = new THREE.Mesh(merged, roleMaterial(role, { doubleSide: double }));
      mesh.name = `${name}/${role}`;
      mesh.userData.role = role;
      if (EMISSIVE_ROLES[role]) {
        mesh.userData.emissiveCore = true;
      } else {
        mesh.castShadow = true;
        mesh.receiveShadow = true;
      }
      group.add(mesh);
      for (const g of geos) g.dispose();
    }
    return group;
  }
}

// ---------------------------------------------------------------------------
// Primitives (base at y = 0 unless noted)
// ---------------------------------------------------------------------------
export function rbox(w: number, h: number, d: number, r = 0.02, seg = 2): THREE.BufferGeometry {
  const g = new RoundedBoxGeometry(
    w,
    h,
    d,
    seg,
    Math.min(r, w / 2 - 1e-3, h / 2 - 1e-3, d / 2 - 1e-3),
  );
  g.translate(0, h / 2, 0);
  return g;
}

export function prism(n: number, radius: number, height: number, bevel = 0.015, rot = 0): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  const r = Math.max(0.01, radius - bevel);
  for (let i = 0; i < n; i++) {
    const a = rot + (i / n) * Math.PI * 2;
    const x = Math.cos(a) * r;
    const y = Math.sin(a) * r;
    if (i === 0) shape.moveTo(x, y);
    else shape.lineTo(x, y);
  }
  shape.closePath();
  const bt = Math.min(bevel, height / 3);
  const g = new THREE.ExtrudeGeometry(shape, {
    depth: Math.max(1e-3, height - 2 * bt),
    bevelEnabled: bevel > 0,
    bevelThickness: bt,
    bevelSize: bevel,
    bevelSegments: 2,
    curveSegments: 1,
  });
  g.rotateX(-Math.PI / 2);
  g.translate(0, bt, 0);
  return g;
}

export function lathe(profile: [number, number][], segs = 28): THREE.BufferGeometry {
  return new THREE.LatheGeometry(
    profile.map(([r, y]) => new THREE.Vector2(Math.max(1e-4, r), y)),
    segs,
  );
}

export function taperedTube(
  curve: THREE.Curve<THREE.Vector3>,
  segs: number,
  radial: number,
  radius: (t: number) => number,
  wobble?: (t: number, a: number) => number,
): THREE.BufferGeometry {
  const frames = curve.computeFrenetFrames(segs, false);
  const pos: number[] = [];
  const nor: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  const p = new THREE.Vector3();
  const n = new THREE.Vector3();
  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    curve.getPointAt(t, p);
    const r0 = radius(t);
    for (let j = 0; j <= radial; j++) {
      const a = (j / radial) * Math.PI * 2;
      const r = r0 * (wobble ? 1 + wobble(t, a) : 1);
      n.copy(frames.normals[i])
        .multiplyScalar(Math.cos(a))
        .addScaledVector(frames.binormals[i], Math.sin(a))
        .normalize();
      pos.push(p.x + n.x * r, p.y + n.y * r, p.z + n.z * r);
      nor.push(n.x, n.y, n.z);
      uv.push(j / radial, t);
    }
  }
  for (let i = 0; i < segs; i++) {
    for (let j = 0; j < radial; j++) {
      const a = i * (radial + 1) + j;
      const b = a + radial + 1;
      idx.push(a, b, a + 1, b, b + 1, a + 1);
    }
  }
  for (const end of [0, 1]) {
    curve.getPointAt(end, p);
    const tan = curve.getTangentAt(end).multiplyScalar(end ? 1 : -1);
    const c = pos.length / 3;
    pos.push(p.x, p.y, p.z);
    nor.push(tan.x, tan.y, tan.z);
    uv.push(0.5, end);
    const ring = end ? segs * (radial + 1) : 0;
    for (let j = 0; j < radial; j++) {
      if (end) idx.push(c, ring + j, ring + j + 1);
      else idx.push(c, ring + j + 1, ring + j);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

export function gridSurface(
  nu: number,
  nv: number,
  fn: (u: number, v: number, out: THREE.Vector3) => void,
  flip = false,
): THREE.BufferGeometry {
  const pos: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  const p = new THREE.Vector3();
  for (let j = 0; j <= nv; j++) {
    for (let i = 0; i <= nu; i++) {
      fn(i / nu, j / nv, p);
      pos.push(p.x, p.y, p.z);
      uv.push(i / nu, j / nv);
    }
  }
  for (let j = 0; j < nv; j++) {
    for (let i = 0; i < nu; i++) {
      const a = j * (nu + 1) + i;
      const b = a + nu + 1;
      if (flip) idx.push(a, a + 1, b, b, a + 1, b + 1);
      else idx.push(a, b, a + 1, b, b + 1, a + 1);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

// ---------------------------------------------------------------------------
// Curved Chinese Temple Roof + Pillowed Snow Blanket Cap
// ---------------------------------------------------------------------------
export interface RoofFace {
  P0: THREE.Vector2;
  P1: THREE.Vector2;
  Q0: THREE.Vector2;
  Q1: THREE.Vector2;
}

export interface RoofOpts {
  baseY: number;
  height: number;
  power: number;
  lift: number;
  flare: number;
  thickness: number;
  center?: THREE.Vector2;
}

export function roofPoint(
  f: RoofFace,
  o: RoofOpts,
  a: number,
  t: number,
  out: THREE.Vector3,
  under = false,
): THREE.Vector3 {
  const s = (a + 1) / 2;
  const ex = f.P0.x + (f.P1.x - f.P0.x) * s;
  const ez = f.P0.y + (f.P1.y - f.P0.y) * s;
  const qx = f.Q0.x + (f.Q1.x - f.Q0.x) * s;
  const qz = f.Q0.y + (f.Q1.y - f.Q0.y) * s;
  let x = ex + (qx - ex) * t;
  let z = ez + (qz - ez) * t;
  const c = o.center ?? new THREE.Vector2();
  const corner = a >= 0 ? f.P1 : f.P0;
  const dx = corner.x - c.x;
  const dz = corner.y - c.y;
  const dl = Math.hypot(dx, dz) || 1;
  const fl = o.flare * Math.pow(Math.abs(a), 3.6) * Math.pow(1 - t, 2);
  x += (dx / dl) * fl;
  z += (dz / dl) * fl;
  let y = o.baseY + o.height * Math.pow(t, o.power) + o.lift * Math.pow(Math.abs(a), 2.8) * Math.pow(1 - t, 1.45);
  if (under) y -= o.thickness;
  return out.set(x, y, z);
}

function fixUpward(g: THREE.BufferGeometry, want: boolean | null): void {
  if (want === null) return;
  const n = g.attributes.normal as THREE.BufferAttribute;
  let sy = 0;
  for (let i = 0; i < n.count; i++) sy += n.getY(i);
  if ((sy >= 0) !== want && g.index) {
    const ix = g.index.array as Uint16Array | Uint32Array;
    for (let i = 0; i < ix.length; i += 3) {
      const tmp = ix[i + 1];
      ix[i + 1] = ix[i + 2];
      ix[i + 2] = tmp;
    }
    g.index.needsUpdate = true;
    g.computeVertexNormals();
  }
}

export function roofGeometry(
  faces: RoofFace[],
  o: RoofOpts,
  segA = 20,
  segT = 10,
): { tops: THREE.BufferGeometry[]; undersides: THREE.BufferGeometry[]; edges: THREE.BufferGeometry[] } {
  const tops: THREE.BufferGeometry[] = [];
  const undersides: THREE.BufferGeometry[] = [];
  const edges: THREE.BufferGeometry[] = [];
  for (const f of faces) {
    const top = gridSurface(segA, segT, (u, v, p) => roofPoint(f, o, u * 2 - 1, v, p));
    const bottom = gridSurface(segA, segT, (u, v, p) => roofPoint(f, o, u * 2 - 1, v, p, true), true);
    const edge = gridSurface(segA, 1, (u, v, p) => roofPoint(f, o, u * 2 - 1, 0, p, v > 0.5), true);
    fixUpward(top, true);
    fixUpward(bottom, false);
    tops.push(top);
    undersides.push(bottom);
    edges.push(edge);
  }
  return { tops, undersides, edges };
}

/**
 * Generates a thickened, softly pillowed snow blanket resting on curved Chinese roof faces.
 * Leaves the crisp upturned flying-eave tips and hip ridges exposed for authentic high-contrast silhouettes.
 */
export function roofSnowPillowGeometry(
  faces: RoofFace[],
  o: RoofOpts,
  thickness = 0.16,
  eaveMargin = 0.08,
  segA = 18,
  segT = 9,
): THREE.BufferGeometry[] {
  const out: THREE.BufferGeometry[] = [];
  const tmp = new THREE.Vector3();
  for (let fi = 0; fi < faces.length; fi++) {
    const f = faces[fi];
    const snowSurface = (u: number, v: number, p: THREE.Vector3, isEdge = false) => {
      const a = (u * 2 - 1) * 0.94;
      const t = eaveMargin + v * (0.98 - eaveMargin);
      roofPoint(f, o, a, t, p);
      if (isEdge) {
        p.y += 0.042;
        return;
      }
      // Pillow swells softly in the middle of the roof pitch and sits cleanly ABOVE top surface
      const edgeTaper = Math.sin(Math.min(1, Math.max(0, v)) * Math.PI);
      const sideTaper = Math.pow(Math.max(0, 1 - Math.pow(Math.abs(a), 4)), 0.45);
      const drift = 0.78 + 0.28 * noise3(p.x * 0.45 + fi * 3.1, p.y * 0.3, p.z * 0.45);
      const thick = thickness * (0.3 + 0.7 * edgeTaper) * sideTaper * drift;
      p.y += 0.055 + thick;
    };
    const top = gridSurface(segA, segT, (u, v, p) => snowSurface(u, v, p, false));
    fixUpward(top, true);
    out.push(top);
    const lip = gridSurface(segA, 1, (u, v, p) => {
      if (v < 0.5) snowSurface(u, 0, p, false);
      else {
        snowSurface(u, 0, tmp, true);
        p.copy(tmp);
      }
    });
    out.push(lip);
  }
  return out;
}

export function roofLine(
  f: RoofFace,
  o: RoofOpts,
  a: number,
  t0: number,
  t1: number,
  offset: number,
  n = 10,
): THREE.Vector3[] {
  const pts: THREE.Vector3[] = [];
  for (let i = 0; i <= n; i++) {
    const p = roofPoint(f, o, a, t0 + (t1 - t0) * (i / n), new THREE.Vector3());
    p.y += offset;
    pts.push(p);
  }
  return pts;
}

export interface AssetMeta {
  id: string;
  version: number;
  realDims: [number, number, number];
}

export function tagAsset<O extends THREE.Object3D>(
  root: O,
  meta: AssetMeta,
  contactPoints: THREE.Vector3[],
): O {
  root.userData.asset = meta;
  root.userData.contactPoints = contactPoints;
  return root;
}
