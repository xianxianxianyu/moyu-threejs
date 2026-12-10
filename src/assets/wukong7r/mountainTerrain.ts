import * as THREE from 'three';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { fbm2, noise3, paletteColor, rng, roleMaterial, smoothstep, tagAsset } from './util';
import type { StairwaySpec, TerraceSpec } from './stoneStairway';

/**
 * Terrain heightfield: a 120 m tensor-product grid. Inside the play core the spacing is 0.3 m;
 * outside it grows linearly to 1.6 m over 12 m. Every row shares the same x samples and every
 * column the same z samples, so chunks of different density meet without T-junction cracks.
 */
const TERRAIN_SIZE = 120, TERRAIN_CHUNKS = 6;
function gridAxis(core: [number, number]): number[] {
  const h = TERRAIN_SIZE / 2;
  const step = (x: number) => { const d = Math.max(core[0] - x, x - core[1], 0); return Math.min(1.6, 0.3 + (d / 12) * 1.3); };
  const out = [-h];
  while (out[out.length - 1] < h) out.push(out[out.length - 1] + step(out[out.length - 1]));
  out.pop();
  if (h - out[out.length - 1] < 0.15) out.pop();
  out.push(h);
  return out;
}
export const TERRAIN_XS = gridAxis([-16, 16]);
export const TERRAIN_ZS = gridAxis([-26, 12]);
/** Largest index k with axis[k] <= v (clamped to a valid cell). */
function cellOf(axis: number[], v: number): number {
  let lo = 0, hi = axis.length - 2;
  while (lo < hi) { const m = (lo + hi + 1) >> 1; if (axis[m] <= v) lo = m; else hi = m - 1; }
  return lo;
}

export interface Ground {
  /** Analytic terrain height (m) at world (x, z); the mesh samples it on the TERRAIN_XS × TERRAIN_ZS grid. */
  height(x: number, z: number): number;
  /** Height of the rendered terrain mesh at (x, z): the same grid samples and triangle split, interpolated. */
  surface(x: number, z: number): number;
}

/** A small root ledge carved into the slope where a tree grows (radius in metres). */
export interface GroundPad { x: number; z: number; r: number }

/**
 * Black Wind Mountain ravine: a flat stone plaza at y = 0, the stair bank rising with the
 * steps, the carved shrine terrace, steep mossy cliffs on both flanks, the forested hill
 * behind the shrine and a valley falling away in front. Cut zones under the stairs and
 * terrace are lowered so the masonry fully owns those surfaces; `pads` flatten small root
 * ledges so trees on the cliffs stand on ground instead of hanging off a 70° face.
 */
export function makeGround(st: StairwaySpec, ter: TerraceSpec, plazaHalf: number, pads: GroundPad[] = []): Ground {
  const stairHalf = st.width / 2 + st.curbWidth;
  const P = (z: number) => (z >= st.footZ ? 0 : z <= ter.zFront ? ter.topY : (ter.topY * (st.footZ - z)) / st.totalRun);
  const cutHalf = (z: number) => {
    const a = THREE.MathUtils.lerp(5.6, plazaHalf, smoothstep(-1, 2, z));
    return THREE.MathUtils.lerp(ter.xMax + 0.2, a, smoothstep(ter.zFront - 1, ter.zFront + 1, z));
  };
  const natural = (x: number, z: number) => {
    const ax = Math.abs(x);
    const side = Math.max(0, ax - cutHalf(z));
    const back = Math.max(0, ter.zBack - 0.2 - z);
    const sideH = 15 * (1 - Math.exp(-side / 6.5)) + 0.25 * side;
    const backH = 3.5 * (1 - Math.exp(-back / 4)) + 0.22 * back;
    // terraced benches every 3 m of rise (monotonic: d/dh = 1 - 0.8 cos ≥ 0.2)
    const rise = sideH + backH;
    const terraced = rise - (0.8 * 3 * Math.sin((2 * Math.PI * rise) / 3)) / (2 * Math.PI);
    const frontDrop = -7 * smoothstep(10, 42, z) * (1 - smoothstep(0, 18, side));
    const d = side + back + Math.max(0, z - 9);
    const plazaQuiet = 1 - smoothstep(2.5, 6, Math.hypot(x / 1.4, z - 0.5));
    // earthen banks beside the flight: lumpy, not a flat ramp
    const bank = smoothstep(stairHalf + 0.15, stairHalf + 1.4, ax) * smoothstep(ter.zFront - 1.5, ter.zFront + 0.5, z) * (1 - smoothstep(st.footZ - 0.5, st.footZ + 1.5, z));
    const amp = 0.06 * (1 - plazaQuiet) + 3.2 * smoothstep(0.5, 9, d) + 0.5 * bank;
    const rim = 10 * smoothstep(42, 60, ax);
    // ridged fracture relief on the cliffs so no large face reads flat
    const ridged = 1 - Math.abs(fbm2(x * 0.11, z * 0.11, 4, 11) * 2);
    const relief = 2.2 * smoothstep(1, 7, side + back) * (ridged * ridged - 0.35) + 0.6 * smoothstep(1, 5, side + back) * fbm2(x * 0.45, z * 0.45, 3, 13);
    return P(z) + terraced + frontDrop + rim + relief + 0.35 * bank * smoothstep(stairHalf, 5, ax) + amp * fbm2(x * 0.055, z * 0.055, 5, 1) + (0.35 * smoothstep(0, 3, d) + 0.25 * bank) * fbm2(x * 0.4, z * 0.4, 3, 7);
  };
  const padLevel = pads.map((p) => natural(p.x, p.z));
  const ground: Ground = {
    surface(x, z) {
      // cell (i, j) with u along x, v along z; triangles (00, 01, 10) for u + v <= 1, else (01, 11, 10)
      const i = cellOf(TERRAIN_XS, x), j = cellOf(TERRAIN_ZS, z);
      const x0 = TERRAIN_XS[i], x1 = TERRAIN_XS[i + 1], z0 = TERRAIN_ZS[j], z1 = TERRAIN_ZS[j + 1];
      const u = (x - x0) / (x1 - x0), v = (z - z0) / (z1 - z0);
      const h00 = ground.height(x0, z0), h10 = ground.height(x1, z0), h01 = ground.height(x0, z1);
      if (u + v <= 1) return h00 + u * (h10 - h00) + v * (h01 - h00);
      const h11 = ground.height(x1, z1);
      return h11 + (1 - u) * (h01 - h11) + (1 - v) * (h10 - h11);
    },
    height(x, z) {
      const ax = Math.abs(x);
      if (ax < ter.xMax && z < ter.zFront && z > ter.zBack) return ter.topY - 0.3;
      if (ax < stairHalf - 0.12 && z < st.footZ + 0.1 && z > ter.zFront - 0.1) return P(z) - 0.4;
      let h = natural(x, z);
      pads.forEach((p, i) => { h = THREE.MathUtils.lerp(h, padLevel[i], 1 - smoothstep(p.r, p.r * 2.4, Math.hypot(x - p.x, z - p.z))); });
      return h;
    },
  };
  return ground;
}

/** 120 × 120 m chunked heightfield (6 × 6 chunks over the variable-density grid) with slope/height vertex colours. */
export function createMountainTerrain(ground: Ground): THREE.Group {
  const root = new THREE.Group();
  root.name = 'mountainTerrain';
  const moss = paletteColor('terrainMoss'), rock = paletteColor('terrainRock'), earth = paletteColor('stoneDark');
  const mat = roleMaterial('terrainMoss', { vertexColors: true });
  const col = new THREE.Color();
  const split = (axis: number[]) => Array.from({ length: TERRAIN_CHUNKS + 1 }, (_, k) => Math.round((k * (axis.length - 1)) / TERRAIN_CHUNKS));
  const xb = split(TERRAIN_XS), zb = split(TERRAIN_ZS);
  for (let cx = 0; cx < TERRAIN_CHUNKS; cx++) for (let cz = 0; cz < TERRAIN_CHUNKS; cz++) {
    const xs = TERRAIN_XS.slice(xb[cx], xb[cx + 1] + 1), zs = TERRAIN_ZS.slice(zb[cz], zb[cz + 1] + 1);
    const nx = xs.length, nz = zs.length;
    const pos = new Float32Array(nx * nz * 3), colors = new Float32Array(nx * nz * 3);
    for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
      const k = (j * nx + i) * 3;
      pos[k] = xs[i]; pos[k + 1] = ground.height(xs[i], zs[j]); pos[k + 2] = zs[j];
    }
    const idx: number[] = [];
    for (let j = 0; j < nz - 1; j++) for (let i = 0; i < nx - 1; i++) {
      const a = j * nx + i, b = a + nx;
      idx.push(a, b, a + 1, b, b + 1, a + 1);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setIndex(idx);
    g.computeVertexNormals();
    const nor = g.attributes.normal as THREE.BufferAttribute;
    for (let v = 0; v < nx * nz; v++) {
      const x = pos[v * 3], z = pos[v * 3 + 2];
      const up = nor.getY(v);
      const mossy = smoothstep(0.55, 0.85, up) * (0.75 + 0.25 * noise3(x * 0.3, 0, z * 0.3));
      col.copy(rock).lerp(moss, THREE.MathUtils.clamp(mossy, 0, 1));
      const nearPath = 1 - smoothstep(0, 2.5, Math.abs(x) - 2);
      if (z > -12 && z < 9) col.lerp(earth, 0.35 * nearPath * (1 - smoothstep(4, 8, Math.abs(x))));
      col.multiplyScalar(0.9 + 0.2 * noise3(x * 1.7, 3, z * 1.7));
      colors[v * 3] = col.r; colors[v * 3 + 1] = col.g; colors[v * 3 + 2] = col.b;
    }
    g.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    g.computeBoundingBox(); g.computeBoundingSphere();
    const mesh = new THREE.Mesh(g, mat);
    mesh.name = `terrain/${cx}_${cz}`;
    mesh.receiveShadow = true; mesh.castShadow = true;
    mesh.userData.role = 'terrainMoss';
    mesh.userData.support = true;
    root.add(mesh);
  }
  return tagAsset(root, { id: 'mountainTerrain', version: 3, realDims: [TERRAIN_SIZE, 0, TERRAIN_SIZE] }, []);
}

/** Three layered distant ridge rings (r = 70 / 130 / 220 m) so no world edge is ever visible. */
export function createDistantRidges(): THREE.Group {
  const root = new THREE.Group();
  root.name = 'distantRidges';
  const layers: { R: number; depth: number; crest: [number, number]; role: 'ridgeNear' | 'ridgeFar'; seed: number }[] = [
    { R: 70, depth: 40, crest: [16, 34], role: 'ridgeNear', seed: 3 },
    { R: 130, depth: 70, crest: [30, 58], role: 'ridgeFar', seed: 8 },
    { R: 220, depth: 120, crest: [48, 88], role: 'ridgeFar', seed: 13 },
  ];
  for (const L of layers) {
    const N = 512;
    const rows: [number, number][] = [[-25, -10], [0, 0.45], [0.18, 0.85], [0.32, 1.0], [0.6, 0.7], [1.0, -0.4]]; // [radial offset (×depth, first is metres), height fraction]
    const pos: number[] = [], idx: number[] = [];
    for (let i = 0; i <= N; i++) {
      const th = (i / N) * Math.PI * 2;
      const c = Math.cos(th), s = Math.sin(th);
      const crestN = 0.5 + 0.5 * fbm2(c * 2.2 + L.seed, s * 2.2, 5, L.seed) * 1.6 + 0.25 * Math.abs(noise3(c * 9, L.seed, s * 9));
      const crest = THREE.MathUtils.lerp(L.crest[0], L.crest[1], THREE.MathUtils.clamp(crestN, 0, 1.2));
      rows.forEach(([ro, hf], j) => {
        const r = j === 0 ? L.R + ro : L.R + ro * L.depth;
        const y = j === 0 ? hf : hf * crest * (1 + 0.08 * noise3(c * 20, j, s * 20));
        pos.push(c * r, y, s * r);
      });
    }
    const nr = rows.length;
    for (let i = 0; i < N; i++) for (let j = 0; j < nr - 1; j++) {
      const a = i * nr + j, b = (i + 1) * nr + j;
      idx.push(a, a + 1, b, b, a + 1, b + 1);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setIndex(idx);
    g.computeVertexNormals();
    // the slope must face the valley: flip winding if the first crest-row normal points outward
    if ((g.attributes.normal as THREE.BufferAttribute).getX(2) > 0) {
      for (let i = 0; i < idx.length; i += 3) [idx[i + 1], idx[i + 2]] = [idx[i + 2], idx[i + 1]];
      g.setIndex(idx);
      g.computeVertexNormals();
    }
    const mesh = new THREE.Mesh(g, roleMaterial(L.role, { doubleSide: true }));
    mesh.name = `ridge/${L.R}`;
    mesh.userData.role = L.role;
    mesh.userData.distant = true;
    root.add(mesh);
  }
  return tagAsset(root, { id: 'distantRidges', version: 1, realDims: [440, 88, 440] }, []);
}

/**
 * Mossy cliff boulder (origin = centre): a dense (detail 18, ~6.5k unique verts) icosphere,
 * displaced by 4 noise octaves incl. a ridged fracture term, cut by 2–3 random fracture
 * planes (flat split faces with crisp edges), banded by bedding strata, with a flattened
 * seat. Vertices are welded before normals so the surface shades smooth, not faceted.
 */
export function createCliffBoulder(seed: number, dims: [number, number, number]): THREE.Group {
  const r = rng(seed);
  const g = mergeVertices(new THREE.IcosahedronGeometry(1, 18).deleteAttribute('normal').deleteAttribute('uv'));
  const p = g.attributes.position as THREE.BufferAttribute;
  const v = new THREE.Vector3();
  const o = r.range(0, 100);
  const planes = Array.from({ length: 2 + Math.floor(r.next() * 2) }, () => {
    const n = new THREE.Vector3(r.range(-1, 1), r.range(-0.2, 0.9), r.range(-1, 1)).normalize();
    return { n, d: r.range(0.62, 0.82) };
  });
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    const ridged = 1 - Math.abs(noise3(v.x * 2.3 + o, v.y * 2.3, v.z * 2.3 - o));
    const d = 1 + 0.26 * noise3(v.x * 1.1 + o, v.y * 1.1, v.z * 1.1) + 0.1 * ridged * ridged
      + 0.045 * noise3(v.x * 4.6, v.y * 4.6 + o, v.z * 4.6) + 0.018 * noise3(v.x * 11, v.y * 11, v.z * 11 + o);
    v.multiplyScalar(d);
    for (const pl of planes) { const s = v.dot(pl.n) - pl.d; if (s > 0) v.addScaledVector(pl.n, -s * 0.92); }
    v.y += 0.03 * Math.sin(v.y * 15 + o) + 0.012 * Math.sin(v.y * 41 + o * 2); // bedding strata
    if (v.y < -0.55) v.y = -0.55 + (v.y + 0.55) * 0.35; // flattened sitting base
    p.setXYZ(i, v.x * dims[0] / 2, v.y * dims[1] / 2, v.z * dims[2] / 2);
  }
  g.computeVertexNormals();
  const n = g.attributes.normal as THREE.BufferAttribute;
  const moss = paletteColor('moss'), stone = paletteColor('stoneDark'), lichen = paletteColor('stone');
  const cols = new Float32Array(p.count * 3), c = new THREE.Color();
  for (let i = 0; i < p.count; i++) {
    c.copy(stone).lerp(lichen, 0.5 + 0.5 * noise3(p.getX(i) * 2, p.getY(i) * 2, p.getZ(i) * 2));
    c.lerp(moss, smoothstep(0.35, 0.8, n.getY(i)));
    cols.set([c.r, c.g, c.b], i * 3);
  }
  g.setAttribute('color', new THREE.BufferAttribute(cols, 3));
  g.computeBoundingBox(); g.computeBoundingSphere();
  const mesh = new THREE.Mesh(g, roleMaterial('boulder', { vertexColors: true }));
  mesh.castShadow = mesh.receiveShadow = true;
  mesh.userData.role = 'boulder';
  const root = new THREE.Group();
  root.name = 'cliffBoulder';
  root.add(mesh);
  // grounding points: outermost lower-body vertex in 8 directions
  const contacts: THREE.Vector3[] = [];
  const minY = g.boundingBox!.min.y;
  for (let k = 0; k < 8; k++) {
    const a = (k / 8) * Math.PI * 2, dx = Math.cos(a), dz = Math.sin(a);
    let best = -1, bi = 0;
    for (let i = 0; i < p.count; i++) {
      if (p.getY(i) > minY + 0.18 * dims[1]) continue;
      const s = p.getX(i) * dx + p.getZ(i) * dz;
      if (s > best) { best = s; bi = i; }
    }
    contacts.push(new THREE.Vector3(p.getX(bi), p.getY(bi), p.getZ(bi)));
  }
  // rounded ellipsoid: clip-test the inscribed core, not the corner-padded AABB
  root.userData.clipBoxes = [new THREE.Box3(new THREE.Vector3(-dims[0] * 0.35, -dims[1] * 0.35, -dims[2] * 0.35), new THREE.Vector3(dims[0] * 0.35, dims[1] * 0.35, dims[2] * 0.35))];
  root.userData.embedMax = 14.0;
  return tagAsset(root, { id: 'cliffBoulder', version: 2, realDims: dims }, contacts);
}
