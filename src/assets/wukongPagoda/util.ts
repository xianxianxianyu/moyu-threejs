import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { ensureContactOcclusion } from '@/runtime';
import type { PagodaMaterialRole } from '@/materials/wukongPagoda';

export function makeRng(seed: number): () => number {
  let a = seed >>> 0 || 1;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Normalize a BufferGeometry for clean non-destructive merging:
 * converts to non-indexed, guarantees `position`, `normal`, `uv`, and `aOcc` (default 1.0).
 */
export function normalizeGeo(geo: THREE.BufferGeometry, defaultOcc = 1.0): THREE.BufferGeometry {
  const g = geo.index ? geo.toNonIndexed() : geo.clone();
  if (!g.attributes.normal) g.computeVertexNormals();
  if (!g.attributes.uv) {
    const pos = g.attributes.position as THREE.BufferAttribute;
    const uvArr = new Float32Array(pos.count * 2);
    for (let i = 0; i < pos.count; i++) {
      uvArr[i * 2] = pos.getX(i) * 0.25 + pos.getZ(i) * 0.25;
      uvArr[i * 2 + 1] = pos.getY(i) * 0.25;
    }
    g.setAttribute('uv', new THREE.BufferAttribute(uvArr, 2));
  }
  // Drop stray attributes so all merged geometries share exact layout
  for (const key of Object.keys(g.attributes)) {
    if (key !== 'position' && key !== 'normal' && key !== 'uv' && key !== 'aOcc') {
      g.deleteAttribute(key);
    }
  }
  ensureContactOcclusion(g);
  if (defaultOcc !== 1.0) {
    const occ = g.attributes.aOcc as THREE.BufferAttribute;
    for (let i = 0; i < occ.count; i++) occ.setX(i, defaultOcc);
    occ.needsUpdate = true;
  }
  return g;
}

export function mergeClean(geos: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const norm = geos.map((g) => normalizeGeo(g));
  const merged = mergeGeometries(norm, false);
  for (const g of norm) g.dispose();
  if (!merged) throw new Error('wukongPagoda: mergeGeometries returned null');
  merged.computeBoundingBox();
  merged.computeBoundingSphere();
  return merged;
}

export function tagMesh(
  geo: THREE.BufferGeometry,
  role: PagodaMaterialRole,
  name: string,
  opts: {
    castShadow?: boolean;
    receiveShadow?: boolean;
    uvRepeat?: readonly [number, number];
    side?: THREE.Side;
    emissiveCore?: boolean;
  } = {},
): THREE.Mesh {
  ensureContactOcclusion(geo);
  const mat = new THREE.MeshStandardMaterial({ color: 0x808080, roughness: 0.8, side: opts.side ?? THREE.FrontSide });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = name;
  mesh.castShadow = opts.castShadow ?? true;
  mesh.receiveShadow = opts.receiveShadow ?? true;
  mesh.userData.role = role;
  if (opts.uvRepeat) mesh.userData.uvRepeat = opts.uvRepeat;
  if (opts.side !== undefined) mesh.userData.side = opts.side;
  if (opts.emissiveCore) mesh.userData.emissiveCore = true;
  return mesh;
}

/**
 * Build a sculpted tapered 3D tube along a CatmullRomCurve3 with custom radius profile and
 * optional square-beveled relief cross-section (ideal for carved bronze cloud scrolls & ribbons).
 */
export function buildSculptedTube(
  points: THREE.Vector3[],
  opts: {
    tubularSegments?: number;
    radialSegments?: number;
    radiusFn: (t: number) => number;
    /** Optional cross-section squaring/beveling factor [0=circle, 0.35=chamfered carved scroll rib]. */
    bevelFactor?: number;
    /** Optional radial flattening along curve normal vs binormal `[scaleN, scaleB]`. */
    aspect?: readonly [number, number];
    closed?: boolean;
    uScale?: number;
    vScale?: number;
    occFn?: (t: number, radialAngle: number) => number;
  },
): THREE.BufferGeometry {
  const curve = new THREE.CatmullRomCurve3(points, opts.closed ?? false, 'centripetal', 0.5);
  const tSegs = opts.tubularSegments ?? 28;
  const rSegs = opts.radialSegments ?? 8;
  const bevel = opts.bevelFactor ?? 0.22;
  const [scaleN, scaleB] = opts.aspect ?? [1.0, 0.72];
  const uScale = opts.uScale ?? 1.0;
  const vScale = opts.vScale ?? 2.0;

  const frames = curve.computeFrenetFrames(tSegs, opts.closed ?? false);
  const positions: number[] = [];
  const uvs: number[] = [];
  const occs: number[] = [];
  const indices: number[] = [];

  const P = new THREE.Vector3();
  const vPos = new THREE.Vector3();

  for (let i = 0; i <= tSegs; i++) {
    const t = i / tSegs;
    curve.getPointAt(t, P);
    const N = frames.normals[i];
    const B = frames.binormals[i];
    const r = Math.max(0.015, opts.radiusFn(t));

    for (let j = 0; j <= rSegs; j++) {
      const s = j / rSegs;
      const ang = s * Math.PI * 2;
      // Subtle superellipse chamfer gives carved architectural bronze bevels instead of noodle tubes!
      const ca = Math.cos(ang);
      const sa = Math.sin(ang);
      const sculpt = 1.0 + bevel * Math.cos(4 * ang) * 0.25;
      const rn = r * sculpt * scaleN * ca;
      const rb = r * sculpt * scaleB * sa;

      vPos.copy(P).addScaledVector(N, rn).addScaledVector(B, rb);
      positions.push(vPos.x, vPos.y, vPos.z);
      uvs.push(s * uScale, t * vScale);
      occs.push(opts.occFn ? opts.occFn(t, ang) : 0.85 + 0.15 * Math.sin(ang));
    }
  }

  const stride = rSegs + 1;
  for (let i = 0; i < tSegs; i++) {
    for (let j = 0; j < rSegs; j++) {
      const a = i * stride + j;
      const b = (i + 1) * stride + j;
      const c = (i + 1) * stride + (j + 1);
      const d = i * stride + (j + 1);
      indices.push(a, b, d, b, c, d);
    }
  }

  // End caps when open
  if (!opts.closed) {
    const addCap = (ringStart: number, centerPt: THREE.Vector3, flip: boolean) => {
      const cIdx = positions.length / 3;
      positions.push(centerPt.x, centerPt.y, centerPt.z);
      uvs.push(0.5, flip ? 0 : 1);
      occs.push(0.75);
      for (let j = 0; j < rSegs; j++) {
        const a = ringStart + j;
        const b = ringStart + j + 1;
        if (flip) indices.push(cIdx, b, a);
        else indices.push(cIdx, a, b);
      }
    };
    addCap(0, points[0], true);
    addCap(tSegs * stride, points[points.length - 1], false);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setAttribute('aOcc', new THREE.Float32BufferAttribute(occs, 1));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return normalizeGeo(geo);
}

/**
 * Create an angular, stratified sedimentary canyon rock monolith / stepped cliff slab
 * (sharply terraced horizontal bedding planes + faceted fracture faces — zero smooth blobby spheres!).
 */
export function createStratifiedRockMonolith(
  width: number,
  height: number,
  depth: number,
  seed: number,
  opts: {
    segX?: number;
    segY?: number;
    segZ?: number;
    strataSteps?: number;
    overhangTilt?: number;
    taperTop?: number;
    roughnessAmp?: number;
  } = {},
): THREE.BufferGeometry {
  const segX = opts.segX ?? 6;
  const segY = opts.segY ?? 10;
  const segZ = opts.segZ ?? 6;
  const strataSteps = opts.strataSteps ?? 5;
  const overhangTilt = opts.overhangTilt ?? 0;
  const taperTop = opts.taperTop ?? 0.82;
  const amp = opts.roughnessAmp ?? 0.22;

  const geo = new THREE.BoxGeometry(width, height, depth, segX, segY, segZ);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  const rand = makeRng(seed);
  const p1 = rand() * 12;
  const p2 = rand() * 12;
  const p3 = rand() * 12;

  // Deterministic pseudo-3D trigonometric rock fracture field
  const n3 = (x: number, y: number, z: number) =>
    Math.sin(x * 1.13 + p1 + Math.cos(y * 0.77 + z * 0.91)) * 0.55 +
    Math.cos(y * 1.71 + p2 - Math.sin(z * 1.37 + x * 0.63)) * 0.30 +
    Math.sin(z * 2.41 + p3 + x * 1.93) * 0.15;

  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    let y = pos.getY(i);
    let z = pos.getZ(i);

    const ny = (y + height * 0.5) / Math.max(height, 1e-4); // 0 bottom .. 1 top
    const taper = THREE.MathUtils.lerp(1.08, taperTop, ny);

    // Distinct stepped horizontal sandstone strata ledges (iconic Pagoda Realm canyon walls!)
    const strataWave = Math.sin(ny * Math.PI * 2 * strataSteps + p1 * 0.4);
    const strataLedge = Math.sign(strataWave) * Math.pow(Math.abs(strataWave), 0.55) * 0.14;

    const fracture = n3(x * 0.24, y * 0.18, z * 0.24);
    const radScale = taper + strataLedge + fracture * amp;

    x *= radScale;
    z *= radScale;
    // Slight inward overhang lean toward chasm center
    z += overhangTilt * ny * ny;
    // Craggy fractured top cap
    if (ny > 0.88) {
      y += n3(x * 0.3, 1.5, z * 0.3) * height * 0.08;
    }

    pos.setXYZ(i, x, y, z);
  }

  // Convert to non-indexed before computing normals for crisp faceted sedimentary rock breaks!
  const nonIdx = geo.toNonIndexed();
  geo.dispose();
  nonIdx.computeVertexNormals();
  return normalizeGeo(nonIdx);
}
