import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

export type Role =
  | 'sandstoneCliff'
  | 'sandstoneFar'
  | 'sandstoneOutcrop'
  | 'buddhaStone'
  | 'templeAshlar'
  | 'votiveStone'
  | 'bloodPool'
  | 'bloodFloor'
  | 'gnarledBark'
  | 'desertSand'
  | 'dryGrass'
  | 'bronze'
  | 'altarGold'
  | 'wineJar'
  | 'crimsonSilk';

export interface Rng {
  next(): number;
  range(lo: number, hi: number): number;
  int(lo: number, hi: number): number;
  sign(): number;
}

/** Deterministic Mulberry32 PRNG for bit-reproducible procedural assets & dressing. */
export function rng(seed: number): Rng {
  let a = seed >>> 0;
  const next = () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    next,
    range: (lo, hi) => lo + (hi - lo) * next(),
    int: (lo, hi) => Math.floor(lo + (hi - lo + 1) * next()),
    sign: () => (next() < 0.5 ? -1 : 1),
  };
}

export function clamp(x: number, lo: number, hi: number): number {
  return x < lo ? lo : x > hi ? hi : x;
}

export function smoothstep(e0: number, e1: number, x: number): number {
  const t = clamp((x - e0) / (e1 - e0 || 1e-6), 0, 1);
  return t * t * (3 - 2 * t);
}

function hash3(ix: number, iy: number, iz: number): number {
  let h = Math.imul(ix, 374761393) + Math.imul(iy, 668265263) + Math.imul(iz, 2147483647);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** Smooth 3D value noise in [-1, 1] for deterministic CPU rock/stone sculpting. */
export function noise3(x: number, y: number, z: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fy = y - iy;
  const fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const uz = fz * fz * (3 - 2 * fz);

  const n000 = hash3(ix, iy, iz);
  const n100 = hash3(ix + 1, iy, iz);
  const n010 = hash3(ix, iy + 1, iz);
  const n110 = hash3(ix + 1, iy + 1, iz);
  const n001 = hash3(ix, iy, iz + 1);
  const n101 = hash3(ix + 1, iy, iz + 1);
  const n011 = hash3(ix, iy + 1, iz + 1);
  const n111 = hash3(ix + 1, iy + 1, iz + 1);

  const x00 = n000 + (n100 - n000) * ux;
  const x10 = n010 + (n110 - n010) * ux;
  const x01 = n001 + (n101 - n001) * ux;
  const x11 = n011 + (n111 - n011) * ux;
  const y0 = x00 + (x10 - x00) * uy;
  const y1 = x01 + (x11 - x01) * uy;
  return (y0 + (y1 - y0) * uz) * 2 - 1;
}

export function fbm3(x: number, y: number, z: number, octaves = 3): number {
  let sum = 0;
  let amp = 0.5;
  let freq = 1;
  let norm = 0;
  for (let i = 0; i < octaves; i++) {
    sum += amp * noise3(x * freq, y * freq, z * freq);
    norm += amp;
    amp *= 0.5;
    freq *= 2.03;
  }
  return sum / (norm || 1);
}

/** Ensure consistent vertex attributes before merging geometries. */
export function normalizeGeometry(geo: THREE.BufferGeometry, seedVal = 0.5): THREE.BufferGeometry {
  const g = geo.index ? geo.toNonIndexed() : geo.clone();
  if (!g.attributes.normal) g.computeVertexNormals();
  const count = g.attributes.position.count;
  if (!g.attributes.uv) {
    const uvs = new Float32Array(count * 2);
    const pos = g.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < count; i++) {
      uvs[i * 2] = pos.getX(i) * 0.25 + pos.getZ(i) * 0.25;
      uvs[i * 2 + 1] = pos.getY(i) * 0.25;
    }
    g.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  }
  if (!g.attributes.aGrain) {
    const grain = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      grain[i * 3] = 0;
      grain[i * 3 + 1] = 1;
      grain[i * 3 + 2] = 0;
    }
    g.setAttribute('aGrain', new THREE.BufferAttribute(grain, 3));
  }
  if (!g.attributes.aOcc) {
    const occ = new Float32Array(count);
    occ.fill(1);
    g.setAttribute('aOcc', new THREE.BufferAttribute(occ, 1));
  }
  if (!g.attributes.aSeed) {
    const sd = new Float32Array(count);
    sd.fill(seedVal);
    g.setAttribute('aSeed', new THREE.BufferAttribute(sd, 1));
  }
  for (const key of Object.keys(g.attributes)) {
    if (!['position', 'normal', 'uv', 'aGrain', 'aOcc', 'aSeed'].includes(key)) {
      g.deleteAttribute(key);
    }
  }
  return g;
}

export function mergeGeos(geos: THREE.BufferGeometry[]): THREE.BufferGeometry {
  if (geos.length === 0) return normalizeGeometry(new THREE.BoxGeometry(0.01, 0.01, 0.01));
  const normed = geos.map((g, i) => normalizeGeometry(g, (i * 0.6180339) % 1));
  const merged = mergeGeometries(normed, false);
  for (const g of normed) g.dispose();
  if (!merged) throw new Error('mergeGeos failed');
  return merged;
}

/** Displace vertices in place and recompute smooth normals. */
export function sculptDisplace(
  geo: THREE.BufferGeometry,
  fn: (v: THREE.Vector3, n: THREE.Vector3) => void,
): THREE.BufferGeometry {
  if (!geo.attributes.normal) geo.computeVertexNormals();
  const pos = geo.attributes.position as THREE.BufferAttribute;
  const nor = geo.attributes.normal as THREE.BufferAttribute;
  const v = new THREE.Vector3();
  const n = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    n.fromBufferAttribute(nor, i);
    fn(v, n);
    pos.setXYZ(i, v.x, v.y, v.z);
  }
  pos.needsUpdate = true;
  geo.computeVertexNormals();
  return geo;
}

export interface LoftTubeOptions {
  scaleX?: number;
  scaleY?: number;
  flutes?: number;
  fluteDepth?: number;
  wobble?: number;
  seed?: number;
  capEnds?: boolean;
}

/**
 * Sweep an organic, variable-radius, optionally fluted/flattened cross-section along a 3D curve.
 * Uses right-handed Bishop parallel-transport frames (`N × B = +T`) and GUARANTEED outward-facing
 * CCW triangle winding so tubes NEVER turn inside-out or exhibit backface artifacts!
 */
export function buildLoftedTube(
  curve: THREE.Curve<THREE.Vector3>,
  radiusAt: (t: number) => number,
  radialSegs: number,
  tubularSegs: number,
  opts: LoftTubeOptions = {},
): THREE.BufferGeometry {
  const scaleX = opts.scaleX ?? 1;
  const scaleY = opts.scaleY ?? 1;
  const flutes = opts.flutes ?? 0;
  const fluteDepth = opts.fluteDepth ?? 0.14;
  const wobble = opts.wobble ?? 0.04;
  const sd = opts.seed ?? 1.7;
  const capEnds = opts.capEnds ?? true;

  // Build torsion-free parallel-transport frames with strict right-handedness (N × B = T)
  const tangents: THREE.Vector3[] = [];
  const normals: THREE.Vector3[] = [];
  const binormals: THREE.Vector3[] = [];

  for (let i = 0; i <= tubularSegs; i++) {
    tangents.push(curve.getTangentAt(i / tubularSegs).normalize());
  }

  const t0 = tangents[0];
  const ref = Math.abs(t0.y) < 0.9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0);
  const n0 = new THREE.Vector3().crossVectors(ref, t0).normalize();
  const b0 = new THREE.Vector3().crossVectors(t0, n0).normalize();
  normals.push(n0);
  binormals.push(b0);

  const axis = new THREE.Vector3();
  const q = new THREE.Quaternion();
  for (let i = 1; i <= tubularSegs; i++) {
    const prevT = tangents[i - 1];
    const currT = tangents[i];
    const prevN = normals[i - 1].clone();
    axis.crossVectors(prevT, currT);
    const sinA = axis.length();
    if (sinA > 1e-6) {
      axis.divideScalar(sinA);
      const angle = Math.acos(clamp(prevT.dot(currT), -1, 1));
      q.setFromAxisAngle(axis, angle);
      prevN.applyQuaternion(q);
    }
    // Re-orthogonalize strictly so N × B = +T
    prevN.addScaledVector(currT, -prevN.dot(currT)).normalize();
    const currB = new THREE.Vector3().crossVectors(currT, prevN).normalize();
    normals.push(prevN);
    binormals.push(currB);
  }

  const positions: number[] = [];
  const uvs: number[] = [];
  const grains: number[] = [];
  const occs: number[] = [];
  const indices: number[] = [];

  const pt = new THREE.Vector3();
  const vert = new THREE.Vector3();

  for (let i = 0; i <= tubularSegs; i++) {
    const t = i / tubularSegs;
    curve.getPointAt(t, pt);
    const N = normals[i];
    const B = binormals[i];
    const T = tangents[i];
    const baseR = Math.max(0.005, radiusAt(t));

    for (let j = 0; j <= radialSegs; j++) {
      const u = j / radialSegs;
      const ang = u * Math.PI * 2;
      const flute = flutes > 0 ? 1 + fluteDepth * Math.cos(ang * flutes + t * 2.0) : 1;
      const wob = wobble > 0 ? 1 + wobble * noise3(pt.x * 1.4 + sd, pt.y * 1.4 + Math.cos(ang), pt.z * 1.4 + Math.sin(ang)) : 1;
      const r = baseR * flute * wob;
      const cx = Math.cos(ang) * r * scaleX;
      const cy = Math.sin(ang) * r * scaleY;

      vert.copy(pt).addScaledVector(N, cx).addScaledVector(B, cy);
      positions.push(vert.x, vert.y, vert.z);
      uvs.push(u, t);
      grains.push(T.x, T.y, T.z);
      occs.push(flutes > 0 ? clamp(0.84 + 0.16 * Math.cos(ang * flutes + t * 2.0), 0.58, 1) : 1);
    }
  }

  // Since dP/dt = +T and dP/dang = (-sin*N + cos*B) = T × radial,
  // (dP/dt) × (dP/dang) = T × (T × radial) = -radial -> so CCW outward winding is (a, d, b) & (b, d, c)!
  const stride = radialSegs + 1;
  for (let i = 0; i < tubularSegs; i++) {
    for (let j = 0; j < radialSegs; j++) {
      const a = i * stride + j;
      const b = (i + 1) * stride + j;
      const c = (i + 1) * stride + (j + 1);
      const d = i * stride + (j + 1);
      indices.push(a, d, b, b, d, c);
    }
  }

  if (capEnds) {
    const startCenter = positions.length / 3;
    const p0 = curve.getPointAt(0);
    positions.push(p0.x, p0.y, p0.z);
    uvs.push(0.5, 0);
    grains.push(t0.x, t0.y, t0.z);
    occs.push(0.75);
    for (let j = 0; j < radialSegs; j++) {
      indices.push(startCenter, j, j + 1);
    }

    const endCenter = positions.length / 3;
    const p1 = curve.getPointAt(1);
    const t1 = tangents[tubularSegs];
    positions.push(p1.x, p1.y, p1.z);
    uvs.push(0.5, 1);
    grains.push(t1.x, t1.y, t1.z);
    occs.push(0.95);
    const lastRing = tubularSegs * stride;
    for (let j = 0; j < radialSegs; j++) {
      indices.push(endCenter, lastRing + j + 1, lastRing + j);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setAttribute('aGrain', new THREE.Float32BufferAttribute(grains, 3));
  geo.setAttribute('aOcc', new THREE.Float32BufferAttribute(occs, 1));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/** Build a chipped, weathered ashlar stone block with beveled edges and subtle erosion. */
export function buildWeatheredBlock(
  w: number,
  h: number,
  d: number,
  seedVal = 1.0,
  chipAmp = 0.024,
): THREE.BufferGeometry {
  const segX = Math.max(3, Math.min(12, Math.round(w * 2.5)));
  const segY = Math.max(2, Math.min(8, Math.round(h * 3.0)));
  const segZ = Math.max(3, Math.min(10, Math.round(d * 2.5)));
  const g = new THREE.BoxGeometry(w, h, d, segX, segY, segZ);
  const hw = w * 0.5;
  const hh = h * 0.5;
  const hd = d * 0.5;
  const bevel = Math.min(w, h, d) * 0.07;

  sculptDisplace(g, (v) => {
    const ex = Math.max(0, Math.abs(v.x) - (hw - bevel)) / (bevel || 1);
    const ey = Math.max(0, Math.abs(v.y) - (hh - bevel)) / (bevel || 1);
    const ez = Math.max(0, Math.abs(v.z) - (hd - bevel)) / (bevel || 1);
    const edgeFactor = clamp(ex * ey + ey * ez + ez * ex, 0, 1);
    const n1 = fbm3(v.x * 1.9 + seedVal * 13.7, v.y * 2.3 + seedVal * 5.1, v.z * 1.9 + seedVal * 9.3, 3);
    const chip = (0.35 + 0.65 * edgeFactor) * chipAmp * n1;
    v.x -= Math.sign(v.x) * bevel * 0.2 * edgeFactor;
    v.y -= Math.sign(v.y) * bevel * 0.18 * edgeFactor;
    v.z -= Math.sign(v.z) * bevel * 0.2 * edgeFactor;
    v.x += chip * 0.8;
    v.y += chip * 0.6;
    v.z += chip * 0.8;
  });
  return normalizeGeometry(g, (seedVal * 0.37) % 1);
}

/** Place a geometry translated/rotated/scaled in place. */
export function xform(
  geo: THREE.BufferGeometry,
  pos: [number, number, number] = [0, 0, 0],
  rot: [number, number, number] = [0, 0, 0],
  scl: [number, number, number] = [1, 1, 1],
): THREE.BufferGeometry {
  const m = new THREE.Matrix4().compose(
    new THREE.Vector3(...pos),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(...rot)),
    new THREE.Vector3(...scl),
  );
  geo.applyMatrix4(m);
  return geo;
}

/** Build a tagged mesh with default placeholder material for R2 blockout (replaced in R5). */
export function makeRoleMesh(
  geo: THREE.BufferGeometry,
  role: Role,
  name: string,
  colorHex: string,
  opts: { castShadow?: boolean; receiveShadow?: boolean; side?: THREE.Side } = {},
): THREE.Mesh {
  const mat = new THREE.MeshStandardMaterial({
    color: colorHex,
    roughness: role === 'bloodPool' ? 0.08 : role === 'bronze' ? 0.35 : 0.85,
    metalness: role === 'bronze' ? 0.9 : 0,
    side: opts.side ?? THREE.FrontSide,
  });
  if (role === 'altarGold') {
    mat.emissive = new THREE.Color('#ffb84d');
    mat.emissiveIntensity = 3.2;
  }
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = name;
  mesh.userData.role = role;
  mesh.castShadow = opts.castShadow ?? (role !== 'bloodPool' && role !== 'bloodFloor' && role !== 'altarGold');
  mesh.receiveShadow = opts.receiveShadow ?? (role !== 'altarGold');
  return mesh;
}

export function tagAsset(
  group: THREE.Group,
  briefId: string,
  contact: 'flush' | 'rooted',
  realDims: [number, number, number],
): THREE.Group {
  group.name = briefId;
  group.userData.briefId = briefId;
  group.userData.contact = contact;
  group.userData.realDims = realDims;
  return group;
}
