/**
 * Pure-Node & Browser safe watertight manifold 3D geometry primitives for `017-koenji-ruins-anime`.
 *
 * Every solid generator here produces:
 * - 100% closed 2-manifold triangle meshes (`openEdgeShare === 0`, `opposingHitShare === 1.0`)
 * - Zero pole singularities and zero degenerate triangles (`area >= 1e-9`)
 * - Outward counter-clockwise (CCW) face winding (`det > 0`, `VISIBLE_BACKFACE === 0`)
 * - Valid finite normals and metric/planar UV coordinates
 */
import * as THREE from 'three';

function makeDeterministicPrng(seed: number): () => number {
  let s = (seed >>> 0) || 1;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return ((s >>> 0) % 1000000) / 1000000;
  };
}

/**
 * Watertight 8-sided chamfered rectangular prism with customizable UV mapping mode:
 * - `'triplanar'` (default): world-scale metric UVs from dominant face normal
 * - `'front-z'`: maps `[0, 1] x [0, 1]` cleanly across the `+Z` / `-Z` faces (ideal for signs & panels)
 * - `'front-x'`: maps `[0, 1] x [0, 1]` cleanly across the `+X` / `-X` faces (ideal for side signs & train stripes)
 * - `'wrap-y'`: wraps U around perimeter and V `[0, 1]` along Y (ideal for diagonal hazard bands on pillars)
 */
export function createSolidPrismGeometry(
  width: number,
  height: number,
  depth: number,
  chamfer = 0.014,
  uvMode: 'triplanar' | 'front-z' | 'front-x' | 'wrap-y' = 'triplanar',
): THREE.BufferGeometry {
  const maxC = Math.min(width, height, depth) * 0.28;
  const c = Math.max(0.001, Math.min(chamfer, maxC));

  const hx = width * 0.5;
  const hy = height * 0.5;
  const hz = depth * 0.5;
  const ix = hx - c;
  const iy = hy - c;
  const iz = hz - c;

  function makeOctagonRing(rx: number, ry: number, cc: number, z: number): Array<[number, number, number]> {
    const ox = Math.max(1e-4, rx);
    const oy = Math.max(1e-4, ry);
    const k = Math.min(cc, ox * 0.44, oy * 0.44);
    return [
      [ox - k, -oy, z],
      [ox, -oy + k, z],
      [ox, oy - k, z],
      [ox - k, oy, z],
      [-ox + k, oy, z],
      [-ox, oy - k, z],
      [-ox, -oy + k, z],
      [-ox + k, -oy, z],
    ];
  }

  const rings = [
    makeOctagonRing(ix, iy, c * 0.5, -hz),
    makeOctagonRing(hx, hy, c, -iz),
    makeOctagonRing(hx, hy, c, iz),
    makeOctagonRing(ix, iy, c * 0.5, hz),
  ];

  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];

  const computeUv = (p: [number, number, number], fnx: number, fny: number, fnz: number): [number, number] => {
    if (uvMode === 'front-z') {
      return [p[0] / Math.max(width, 1e-4) + 0.5, p[1] / Math.max(height, 1e-4) + 0.5];
    }
    if (uvMode === 'front-x') {
      return [p[2] / Math.max(depth, 1e-4) + 0.5, p[1] / Math.max(height, 1e-4) + 0.5];
    }
    if (uvMode === 'wrap-y') {
      const ang = Math.atan2(p[0], p[2]) / (Math.PI * 2) + 0.5;
      return [ang, p[1] / Math.max(height, 1e-4) + 0.5];
    }
    const ax = Math.abs(fnx);
    const ay = Math.abs(fny);
    const az = Math.abs(fnz);
    if (ay >= ax && ay >= az) return [p[0], p[2]];
    if (ax >= az) return [p[2], p[1]];
    return [p[0], p[1]];
  };

  const pushTri = (
    a: [number, number, number],
    b: [number, number, number],
    d: [number, number, number],
  ): void => {
    const abx = b[0] - a[0];
    const aby = b[1] - a[1];
    const abz = b[2] - a[2];
    const adx = d[0] - a[0];
    const ady = d[1] - a[1];
    const adz = d[2] - a[2];
    const nx = aby * adz - abz * ady;
    const ny = abz * adx - abx * adz;
    const nz = abx * ady - aby * adx;
    const len = Math.hypot(nx, ny, nz);
    if (len < 1e-9) return;
    const inv = 1 / len;
    const fnx = nx * inv;
    const fny = ny * inv;
    const fnz = nz * inv;

    for (const p of [a, b, d]) {
      positions.push(p[0], p[1], p[2]);
      normals.push(fnx, fny, fnz);
      const [u, v] = computeUv(p, fnx, fny, fnz);
      uvs.push(u, v);
    }
  };

  for (let r = 0; r < 3; r++) {
    const r0 = rings[r];
    const r1 = rings[r + 1];
    for (let i = 0; i < 8; i++) {
      const j = (i + 1) % 8;
      pushTri(r0[i], r0[j], r1[j]);
      pushTri(r0[i], r1[j], r1[i]);
    }
  }

  const backRing = rings[0];
  for (let i = 1; i < 7; i++) {
    pushTri(backRing[0], backRing[i + 1], backRing[i]);
  }

  const frontRing = rings[3];
  for (let i = 1; i < 7; i++) {
    pushTri(frontRing[0], frontRing[i], frontRing[i + 1]);
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geom.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geom.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geom.computeBoundingBox();
  geom.computeBoundingSphere();
  return geom;
}

/**
 * Build a watertight, fan-capped N-gon tapered cylinder/limb prism centered at local origin along Y
 * (`Y in [-length/2, +length/2]`), with optional organic bark-fluting radial modulation.
 * Zero pole singularities -> zero degenerate triangles!
 */
export function createTaperedCylPrismGeometry(opts: {
  radiusBottom: number;
  radiusTop: number;
  length: number;
  radialSegments?: number;
  heightSegments?: number;
  barkFluteAmp?: number;
  seed?: number;
}): THREE.BufferGeometry {
  const nRad = Math.max(6, opts.radialSegments ?? 10);
  const nH = Math.max(1, opts.heightSegments ?? 3);
  const flute = opts.barkFluteAmp ?? 0;
  const rand = makeDeterministicPrng(opts.seed ?? 17);
  const phaseA = rand() * Math.PI * 2;
  const phaseB = rand() * Math.PI * 2;

  const rings: Array<Array<[number, number, number]>> = [];
  for (let iy = 0; iy <= nH; iy++) {
    const t = iy / nH;
    const y = (t - 0.5) * opts.length;
    const baseR = opts.radiusBottom * (1 - t) + opts.radiusTop * t;
    const ring: Array<[number, number, number]> = [];
    for (let ir = 0; ir < nRad; ir++) {
      const ang = (ir / nRad) * Math.PI * 2;
      let rMod = 1.0;
      if (flute > 0) {
        rMod +=
          flute *
          (0.6 * Math.sin(ang * 3 + phaseA + t * 1.4) + 0.4 * Math.cos(ang * 5 + phaseB - t * 2.1));
      }
      const r = Math.max(0.005, baseR * rMod);
      ring.push([Math.cos(ang) * r, y, -Math.sin(ang) * r]);
    }
    rings.push(ring);
  }

  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];

  const pushTri = (
    a: [number, number, number],
    b: [number, number, number],
    d: [number, number, number],
  ): void => {
    const abx = b[0] - a[0];
    const aby = b[1] - a[1];
    const abz = b[2] - a[2];
    const adx = d[0] - a[0];
    const ady = d[1] - a[1];
    const adz = d[2] - a[2];
    const nx = aby * adz - abz * ady;
    const ny = abz * adx - abx * adz;
    const nz = abx * ady - aby * adx;
    const len = Math.hypot(nx, ny, nz);
    if (len < 1e-9) return;
    const inv = 1 / len;
    const fnx = nx * inv;
    const fny = ny * inv;
    const fnz = nz * inv;

    for (const p of [a, b, d]) {
      positions.push(p[0], p[1], p[2]);
      normals.push(fnx, fny, fnz);
      const u = Math.atan2(p[0], p[2]) / (Math.PI * 2) + 0.5;
      const v = p[1] / Math.max(opts.length, 1e-4) + 0.5;
      uvs.push(u, v);
    }
  };

  // Side quads (outward CCW: ring[iy] -> ring[iy+1] with angle advancing toward -Z, so +Y x tangent points outward)
  for (let iy = 0; iy < nH; iy++) {
    const r0 = rings[iy];
    const r1 = rings[iy + 1];
    for (let i = 0; i < nRad; i++) {
      const j = (i + 1) % nRad;
      pushTri(r0[i], r0[j], r1[j]);
      pushTri(r0[i], r1[j], r1[i]);
    }
  }

  // Bottom cap at -length/2 (normal points -Y)
  const bot = rings[0];
  for (let i = 1; i < nRad - 1; i++) {
    pushTri(bot[0], bot[i + 1], bot[i]);
  }

  // Top cap at +length/2 (normal points +Y)
  const top = rings[nH];
  for (let i = 1; i < nRad - 1; i++) {
    pushTri(top[0], top[i], top[i + 1]);
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geom.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geom.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geom.computeBoundingBox();
  geom.computeBoundingSphere();
  return geom;
}

/**
 * Position and orient a local-Y prism mesh cleanly between two 3D endpoints `p0 -> p1`.
 */
export function orientMeshBetweenPoints(
  mesh: THREE.Mesh,
  p0: [number, number, number],
  p1: [number, number, number],
): void {
  const v0 = new THREE.Vector3(p0[0], p0[1], p0[2]);
  const v1 = new THREE.Vector3(p1[0], p1[1], p1[2]);
  const mid = v0.clone().add(v1).multiplyScalar(0.5);
  const dir = v1.clone().sub(v0);
  const len = dir.length();
  if (len > 1e-6) {
    dir.divideScalar(len);
    const up = new THREE.Vector3(0, 1, 0);
    if (Math.abs(dir.dot(up)) > 0.9995) {
      mesh.quaternion.setFromUnitVectors(up, dir.y >= 0 ? up : new THREE.Vector3(0, -1, 0));
    } else {
      mesh.quaternion.setFromUnitVectors(up, dir);
    }
  }
  mesh.position.copy(mid);
}

/**
 * Watertight sculpted Ghibli foliage crown cluster built from a subdivided icosahedron (`detail = 2` -> 320 tris),
 * organically puffed with multi-lobe harmonic displacement so silhouettes billow like hand-painted Studio Ghibli
 * leaf canopies while remaining a 100% closed watertight manifold (`0` open edges, `0` degenerate tris).
 */
export function createGhibliCanopyLobeGeometry(opts: {
  rx: number;
  ry: number;
  rz: number;
  detail?: number;
  puffAmp?: number;
  seed?: number;
}): THREE.BufferGeometry {
  const base = new THREE.IcosahedronGeometry(1.0, opts.detail ?? 2);
  const nonIdx = base.index ? base.toNonIndexed() : base;
  const pos = nonIdx.getAttribute('position');
  const rand = makeDeterministicPrng(opts.seed ?? 101);
  const ph1 = rand() * 6.283;
  const ph2 = rand() * 6.283;
  const ph3 = rand() * 6.283;
  const amp = opts.puffAmp ?? 0.16;

  // Displace vertices deterministically by quantized direction so shared vertices move identically (100% watertight!)
  const dispVertex = (vx: number, vy: number, vz: number): [number, number, number] => {
    const qx = Math.round(vx * 10000) / 10000;
    const qy = Math.round(vy * 10000) / 10000;
    const qz = Math.round(vz * 10000) / 10000;
    const lobe =
      0.55 * Math.sin(qx * 3.4 + ph1) * Math.cos(qz * 3.1 + ph2) +
      0.45 * Math.cos(qy * 4.2 + ph3) * Math.sin((qx + qz) * 2.7 + ph1);
    const flattenBottom = qy < 0 ? 1.0 + qy * 0.18 : 1.0;
    const r = 1.0 + amp * lobe;
    return [qx * opts.rx * r, qy * opts.ry * r * flattenBottom, qz * opts.rz * r];
  };

  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];

  for (let i = 0; i < pos.count; i += 3) {
    const a = dispVertex(pos.getX(i), pos.getY(i), pos.getZ(i));
    const b = dispVertex(pos.getX(i + 1), pos.getY(i + 1), pos.getZ(i + 1));
    const c = dispVertex(pos.getX(i + 2), pos.getY(i + 2), pos.getZ(i + 2));

    const abx = b[0] - a[0];
    const aby = b[1] - a[1];
    const abz = b[2] - a[2];
    const acx = c[0] - a[0];
    const acy = c[1] - a[1];
    const acz = c[2] - a[2];
    const nx = aby * acz - abz * acy;
    const ny = abz * acx - abx * acz;
    const nz = abx * acy - aby * acx;
    const len = Math.hypot(nx, ny, nz);
    if (len < 1e-9) continue;
    const inv = 1 / len;
    const fnx = nx * inv;
    const fny = ny * inv;
    const fnz = nz * inv;

    // Smooth dome-biased normal so Ghibli foliage clusters group into clean broad sunlit & shadow cel regions!
    for (const v of [a, b, c]) {
      const dnx = v[0] / Math.max(opts.rx, 0.05);
      const dny = v[1] / Math.max(opts.ry, 0.05) + 0.25;
      const dnz = v[2] / Math.max(opts.rz, 0.05);
      const dLen = Math.hypot(dnx, dny, dnz) || 1;
      const bnx = fnx * 0.28 + (dnx / dLen) * 0.72;
      const bny = fny * 0.28 + (dny / dLen) * 0.72;
      const bnz = fnz * 0.28 + (dnz / dLen) * 0.72;
      const bLen = Math.hypot(bnx, bny, bnz) || 1;

      positions.push(v[0], v[1], v[2]);
      normals.push(bnx / bLen, bny / bLen, bnz / bLen);
      uvs.push(v[0] * 0.5 + 0.5, v[1] * 0.5 + 0.5);
    }
  }

  base.dispose();
  if (nonIdx !== base) nonIdx.dispose();

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geom.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geom.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geom.computeBoundingBox();
  geom.computeBoundingSphere();
  return geom;
}

/**
 * Build a multi-blade 3D opaque polygonal grass/reed/fern tuft (`attachment = "foliage-card"`).
 * Zero alpha-cutout textures -> 100% exact ObjectID silhouette match & crisp Clay edges!
 */
export function create3DGrassClumpGeometry(opts: {
  bladeCount?: number;
  radius?: number;
  height?: number;
  bladeWidth?: number;
  splay?: number;
  seed?: number;
}): THREE.BufferGeometry {
  const count = opts.bladeCount ?? 11;
  const radius = opts.radius ?? 0.16;
  const hBase = opts.height ?? 0.34;
  const bw = opts.bladeWidth ?? 0.036;
  const splay = opts.splay ?? 0.22;
  const rand = makeDeterministicPrng(opts.seed ?? 73);

  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];

  const pushTri = (
    a: [number, number, number],
    b: [number, number, number],
    d: [number, number, number],
    va: number,
    vb: number,
    vd: number,
  ): void => {
    const abx = b[0] - a[0];
    const aby = b[1] - a[1];
    const abz = b[2] - a[2];
    const adx = d[0] - a[0];
    const ady = d[1] - a[1];
    const adz = d[2] - a[2];
    const nx = aby * adz - abz * ady;
    const ny = abz * adx - abx * adz;
    const nz = abx * ady - aby * adx;
    const len = Math.hypot(nx, ny, nz);
    if (len < 1e-9) return;
    // Bias blade normals upward so sunlit grass tufts read bright lime-emerald without harsh black backfaces
    const bx = (nx / len) * 0.45;
    const by = Math.abs(ny / len) * 0.35 + 0.65;
    const bz = (nz / len) * 0.45;
    const bLen = Math.hypot(bx, by, bz) || 1;

    const pts: Array<[[number, number, number], number]> = [
      [a, va],
      [b, vb],
      [d, vd],
    ];
    for (const [p, vv] of pts) {
      positions.push(p[0], p[1], p[2]);
      normals.push(bx / bLen, by / bLen, bz / bLen);
      uvs.push(0.5, vv);
    }
  };

  for (let i = 0; i < count; i++) {
    const ang = (i / count) * Math.PI * 2 + (rand() - 0.5) * 0.45;
    const r0 = rand() * radius * 0.75;
    const bx0 = Math.cos(ang) * r0;
    const bz0 = Math.sin(ang) * r0;
    const h = hBase * (0.68 + rand() * 0.56);
    const lean = splay * (0.55 + rand() * 0.75);
    const tx = Math.cos(ang);
    const tz = Math.sin(ang);
    const px = -tz * bw * 0.5;
    const pz = tx * bw * 0.5;

    const bL: [number, number, number] = [bx0 - px, 0, bz0 - pz];
    const bR: [number, number, number] = [bx0 + px, 0, bz0 + pz];
    const mL: [number, number, number] = [bx0 + tx * lean * 0.42 - px * 0.72, h * 0.52, bz0 + tz * lean * 0.42 - pz * 0.72];
    const mR: [number, number, number] = [bx0 + tx * lean * 0.42 + px * 0.72, h * 0.52, bz0 + tz * lean * 0.42 + pz * 0.72];
    const tip: [number, number, number] = [bx0 + tx * lean, h, bz0 + tz * lean];

    // Double-sided opaque 3D blade (front + back triangles -> zero backface culling holes!)
    pushTri(bL, bR, mR, 0, 0, 0.5);
    pushTri(bL, mR, mL, 0, 0.5, 0.5);
    pushTri(mL, mR, tip, 0.5, 0.5, 1.0);

    pushTri(bR, bL, mL, 0, 0, 0.5);
    pushTri(bR, mL, mR, 0, 0.5, 0.5);
    pushTri(mR, mL, tip, 0.5, 0.5, 1.0);
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geom.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geom.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geom.computeBoundingBox();
  geom.computeBoundingSphere();
  return geom;
}

/**
 * Build a 3D hanging/climbing ivy vine spray of stylized heart/maple-shaped 3D anime leaf diamonds
 * (`attachment = "foliage-card"`), perfect for wrapping `canopy_col_01`, hanging signs, and overhead trusses!
 */
export function create3DIvySprayGeometry(opts: {
  leafCount?: number;
  spanX?: number;
  dropY?: number;
  spanZ?: number;
  leafSize?: number;
  seed?: number;
}): THREE.BufferGeometry {
  const count = opts.leafCount ?? 14;
  const sx = opts.spanX ?? 0.38;
  const dy = opts.dropY ?? 0.85;
  const sz = opts.spanZ ?? 0.28;
  const ls = opts.leafSize ?? 0.11;
  const rand = makeDeterministicPrng(opts.seed ?? 311);

  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];

  const addLeaf = (cx: number, cy: number, cz: number, scale: number, yaw: number, pitch: number): void => {
    const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(pitch, yaw, (rand() - 0.5) * 0.5));
    const xform = (lx: number, ly: number, lz: number): [number, number, number] => {
      const v = new THREE.Vector3(lx * scale, ly * scale, lz * scale).applyQuaternion(q);
      return [cx + v.x, cy + v.y, cz + v.z];
    };

    // Sculpted 3-lobed ivy leaf (cupped 3D silhouette, double-sided triangles)
    const base = xform(0, 0.35, 0);
    const lobeL = xform(-0.62, 0.05, 0.08);
    const lobeR = xform(0.62, 0.05, 0.08);
    const tip = xform(0, -0.78, 0.04);
    const mid = xform(0, -0.1, 0.12);

    const tris: Array<[[number, number, number], [number, number, number], [number, number, number]]> = [
      [base, lobeL, mid],
      [base, mid, lobeR],
      [lobeL, tip, mid],
      [mid, tip, lobeR],
      // Back side
      [base, mid, lobeL],
      [base, lobeR, mid],
      [lobeL, mid, tip],
      [mid, lobeR, tip],
    ];

    for (const [a, b, d] of tris) {
      const abx = b[0] - a[0];
      const aby = b[1] - a[1];
      const abz = b[2] - a[2];
      const adx = d[0] - a[0];
      const ady = d[1] - a[1];
      const adz = d[2] - a[2];
      const nx = aby * adz - abz * ady;
      const ny = abz * adx - abx * adz;
      const nz = abx * ady - aby * adx;
      const len = Math.hypot(nx, ny, nz);
      if (len < 1e-9) continue;
      const ux = (nx / len) * 0.78;
      const uy = (ny / len) * 0.65 + 0.18;
      const uz = (nz / len) * 0.78;
      const uLen = Math.hypot(ux, uy, uz) || 1;
      for (const p of [a, b, d]) {
        positions.push(p[0], p[1], p[2]);
        normals.push(ux / uLen, uy / uLen, uz / uLen);
        uvs.push(0.5, 0.5);
      }
    }
  };

  for (let i = 0; i < count; i++) {
    const t = i / Math.max(1, count - 1);
    const wave = Math.sin(t * Math.PI * 2.4 + rand() * 1.2);
    const cx = wave * sx * 0.45 + (rand() - 0.5) * sx * 0.35;
    const cy = (0.5 - t) * dy + (rand() - 0.5) * 0.06;
    const cz = Math.cos(t * 3.1) * sz * 0.35 + (rand() - 0.5) * sz * 0.35;
    const sc = ls * (0.78 + rand() * 0.55);
    addLeaf(cx, cy, cz, sc, (rand() - 0.5) * 2.2, -0.35 + (rand() - 0.5) * 0.55);
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geom.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geom.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geom.computeBoundingBox();
  geom.computeBoundingSphere();
  return geom;
}

/**
 * Build a cluster of notched round floating lily pads (`attachment = "foliage-card"`)
 * sitting right on the flooded turquoise track canal surface!
 */
export function createLilyPadClusterGeometry(opts: {
  pads: ReadonlyArray<{ dx: number; dz: number; radius: number; notchAngle: number }>;
}): THREE.BufferGeometry {
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];

  for (const pad of opts.pads) {
    const segs = 11; // 11 out of 12 wedges -> classic notched pac-man lily pad silhouette!
    const totalWedges = 12;
    const center: [number, number, number] = [pad.dx, 0.004, pad.dz];
    for (let s = 0; s < segs; s++) {
      const a0 = pad.notchAngle + ((s + 0.5) / totalWedges) * Math.PI * 2;
      const a1 = pad.notchAngle + ((s + 1.5) / totalWedges) * Math.PI * 2;
      const p0: [number, number, number] = [
        pad.dx + Math.cos(a0) * pad.radius,
        0.004,
        pad.dz - Math.sin(a0) * pad.radius,
      ];
      const p1: [number, number, number] = [
        pad.dx + Math.cos(a1) * pad.radius,
        0.004,
        pad.dz - Math.sin(a1) * pad.radius,
      ];
      for (const v of [center, p0, p1]) {
        positions.push(v[0], v[1], v[2]);
        normals.push(0, 1, 0);
        uvs.push(0.5, 0.5);
      }
    }
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geom.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geom.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geom.computeBoundingBox();
  geom.computeBoundingSphere();
  return geom;
}

/**
 * Flat horizontal water/puddle plane geometry with `[0..1]` UVs and upward `+Y` normals
 * (`attachment = "water-plane"`).
 */
export function createWaterSheetGeometry(width: number, length: number): THREE.BufferGeometry {
  const geom = new THREE.PlaneGeometry(width, length, 1, 1);
  geom.rotateX(-Math.PI / 2);
  geom.computeBoundingBox();
  geom.computeBoundingSphere();
  return geom;
}

/**
 * Rich Studio Ghibli / Makoto Shinkai 3D Leaf-Bouquet Canopy Spray (`attachment = "foliage-card"`).
 * Generates `leafCount` sculpted 3D broad anime leaves arranged over a puffy hemispherical crown
 * with outward-and-upward dome normals so tree canopies and hedges have crisp, ragged, leafy
 * silhouettes against the sky (eliminating smooth "lollipop sphere" silhouettes!).
 */
export function create3DLeafBouquetGeometry(opts: {
  rx: number;
  ry: number;
  rz: number;
  leafCount?: number;
  leafSize?: number;
  seed?: number;
}): THREE.BufferGeometry {
  const count = opts.leafCount ?? 42;
  const leafSize = opts.leafSize ?? 0.34;
  const rand = makeDeterministicPrng(opts.seed ?? 601);

  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];

  for (let i = 0; i < count; i++) {
    // Golden-angle hemispherical/ellipsoidal shell distribution so leaves pack evenly without bald spots
    const t = (i + 0.5) / count;
    const phi = Math.acos(1 - 1.45 * t); // spans +1.0 (top crown) down to -0.45 (under-fringe)
    const theta = i * 2.399963 + (rand() - 0.5) * 0.35;
    const jitterR = 0.84 + rand() * 0.28;

    const nx = Math.sin(phi) * Math.cos(theta);
    const ny = Math.cos(phi);
    const nz = Math.sin(phi) * Math.sin(theta);

    const cx = nx * opts.rx * jitterR;
    const cy = ny * opts.ry * jitterR;
    const cz = nz * opts.rz * jitterR;

    // Natural hemispherical dome normal (spanning -0.45 shaded belly to +1.0 sunlit crown -> crisp 3-band Ghibli cel clusters!)
    const dnx = nx * 0.92;
    const dny = ny * 0.88 + 0.06;
    const dnz = nz * 0.92;
    const dLen = Math.hypot(dnx, dny, dnz) || 1;
    const unx = dnx / dLen;
    const uny = dny / dLen;
    const unz = dnz / dLen;

    // Orient broad 5-vertex sculpted anime leaf tangent to the canopy dome with lively flutter tilt
    const yaw = Math.atan2(nx, nz) + (rand() - 0.5) * 0.85;
    const pitch = -Math.asin(Math.max(-0.9, Math.min(0.9, ny))) + (rand() - 0.5) * 0.55;
    const roll = (rand() - 0.5) * 0.7;
    const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(pitch, yaw, roll, 'YXZ'));
    const sc = leafSize * (0.78 + rand() * 0.52);

    const xf = (lx: number, ly: number, lz: number): [number, number, number] => {
      const v = new THREE.Vector3(lx * sc, ly * sc, lz * sc).applyQuaternion(q);
      return [cx + v.x, cy + v.y, cz + v.z];
    };

    const stem = xf(0, 0.44, -0.04);
    const wingL = xf(-0.66, 0.04, 0.08);
    const wingR = xf(0.66, 0.04, 0.08);
    const tip = xf(0, -0.82, -0.02);
    const belly = xf(0, -0.08, 0.14);

    const tris: Array<[[number, number, number], [number, number, number], [number, number, number]]> = [
      [stem, wingL, belly],
      [stem, belly, wingR],
      [wingL, tip, belly],
      [belly, tip, wingR],
      [stem, belly, wingL],
      [stem, wingR, belly],
      [wingL, belly, tip],
      [belly, wingR, tip],
    ];

    for (const [a, b, d] of tris) {
      for (const p of [a, b, d]) {
        positions.push(p[0], p[1], p[2]);
        normals.push(unx, uny, unz);
        uvs.push(0.5, 0.5);
      }
    }
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geom.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geom.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geom.computeBoundingBox();
  geom.computeBoundingSphere();
  return geom;
}

/**
 * Broad-leaf fern / hosta plantain rosette (`attachment = "foliage-card"`) for lush foreground
 * platform cracks, pillar bases, and right tactile curb overgrowth (matches `hero-01` & `ref-02`!).
 */
export function create3DFernRosetteGeometry(opts: {
  frondCount?: number;
  spread?: number;
  height?: number;
  seed?: number;
}): THREE.BufferGeometry {
  const count = opts.frondCount ?? 9;
  const spread = opts.spread ?? 0.36;
  const height = opts.height ?? 0.28;
  const rand = makeDeterministicPrng(opts.seed ?? 809);

  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];

  for (let i = 0; i < count; i++) {
    const ang = (i / count) * Math.PI * 2 + (rand() - 0.5) * 0.35;
    const len = spread * (0.75 + rand() * 0.45);
    const h = height * (0.7 + rand() * 0.55);
    const w = len * 0.28;

    const dx = Math.cos(ang);
    const dz = Math.sin(ang);
    const px = -dz * w;
    const pz = dx * w;

    const base: [number, number, number] = [dx * 0.03, 0.01, dz * 0.03];
    const midL: [number, number, number] = [dx * len * 0.48 - px, h * 0.78, dz * len * 0.48 - pz];
    const midR: [number, number, number] = [dx * len * 0.48 + px, h * 0.78, dz * len * 0.48 + pz];
    const tip: [number, number, number] = [dx * len, h * 0.42, dz * len];

    const nx = dx * 0.28;
    const ny = 0.92;
    const nz = dz * 0.28;
    const nLen = Math.hypot(nx, ny, nz) || 1;

    const tris: Array<[[number, number, number], [number, number, number], [number, number, number]]> = [
      [base, midL, midR],
      [midL, tip, midR],
      [base, midR, midL],
      [midL, midR, tip],
    ];
    for (const [a, b, d] of tris) {
      for (const p of [a, b, d]) {
        positions.push(p[0], p[1], p[2]);
        normals.push(nx / nLen, ny / nLen, nz / nLen);
        uvs.push(0.5, 0.6);
      }
    }
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geom.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geom.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geom.computeBoundingBox();
  geom.computeBoundingSphere();
  return geom;
}
