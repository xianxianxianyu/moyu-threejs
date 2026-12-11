import * as THREE from 'three';
import { ensureContactOcclusion } from '@/runtime';

export type BattlefieldRole =
  | 'stuccoOchre'
  | 'stuccoSlate'
  | 'concreteCore'
  | 'concreteCoping'
  | 'brickMasonry'
  | 'streetRubbleBed'
  | 'rubbleChunk'
  | 'rustedRebar'
  | 'charredVehicle'
  | 'corrugatedTin'
  | 'sandbagBurlap'
  | 'darkInterior'
  | 'charredTimber'
  | 'utilityCable'
  | 'emberCoals';

/** Deterministic PRNG (Mulberry32) so every fracture, rebar bend, and debris chunk is reproducible. */
export function makeRng(seed: number): () => number {
  let a = seed | 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Analytic continuous battlefield streetbed & banked wall-foot talus height field (metres).
 * - Center street (|x| < 3.0) undulates gently with rubble mounds and shallow blast depressions.
 * - Along both walls (|x| > 3.2) and the foreground right cover wall foot, talus debris banks
 *   smoothly up 0.28–0.85 m so ZERO walls meet a sterile 90° flat ground seam.
 */
export function streetHeight(x: number, z: number): number {
  // Subtle road camber + undulating compacted rubble bed
  const macro =
    Math.sin(x * 0.28 + z * 0.14) * 0.08 +
    Math.cos(x * 0.55 - z * 0.24) * 0.05 +
    Math.sin(z * 0.09) * 0.06;

  // Mild longitudinal rise toward the mid-far ruined street bend
  const grade = Math.max(0, (-z - 6) * 0.012);

  // Banked rubble talus along the right foreground cover wall foot (x ~ 2.1..3.5, z ~ 7.0..14.0)
  const fgBankX = THREE.MathUtils.smoothstep(x, 1.45, 3.35);
  const fgBankZ =
    THREE.MathUtils.smoothstep(z, 6.2, 8.2) * (1 - THREE.MathUtils.smoothstep(z, 12.8, 15.2));
  const fgBank = fgBankX * fgBankZ * 0.42;

  // Cascading masonry talus spilling from the right midground blasted corner block (x ~ 1.6..4.0, z ~ -4..7)
  const midRightX = THREE.MathUtils.smoothstep(x, 1.25, 3.6);
  const midRightZ =
    THREE.MathUtils.smoothstep(z, -6.0, -2.5) * (1 - THREE.MathUtils.smoothstep(z, 5.5, 8.0));
  const midRightBank = midRightX * midRightZ * (0.52 + 0.14 * Math.sin(z * 0.9 + x));

  // Left curb debris shoulder (x ~ -3.4..-5.4)
  const leftCurbX = THREE.MathUtils.smoothstep(-x, 3.1, 5.2);
  const leftCurbZ =
    THREE.MathUtils.smoothstep(z, -24, -18) * (1 - THREE.MathUtils.smoothstep(z, 14, 20));
  const leftBank = leftCurbX * leftCurbZ * 0.26;

  // Center-mid rubble heap behind the tilted concrete barrier (x ~ -0.5..2.0, z ~ -6.5..-1.8)
  const dxHeap = (x - 0.55) / 2.6;
  const dzHeap = (z + 4.2) / 2.9;
  const heapDist2 = dxHeap * dxHeap + dzHeap * dzHeap;
  const barrierHeap = Math.exp(-heapDist2 * 1.4) * 0.46;

  // Distant side-wall & cross-street mounds
  const farRubble = THREE.MathUtils.smoothstep(-z, 18, 34) * 0.35;

  return macro + grade + fgBank + midRightBank + leftBank + barrierHeap + farRubble;
}

/** Attach per-vertex `aSeed` (for tonal breakup) and `aOcc` (Q1 contact occlusion) to a geometry. */
export function prepareGeometry(g: THREE.BufferGeometry, seedVal = 0.5, occVal = 1.0): THREE.BufferGeometry {
  ensureContactOcclusion(g);
  const n = g.attributes.position.count;
  if (!g.attributes.aSeed) {
    g.setAttribute('aSeed', new THREE.Float32BufferAttribute(new Float32Array(n).fill(seedVal), 1));
  }
  if (occVal !== 1.0) {
    const occ = g.attributes.aOcc as THREE.BufferAttribute;
    for (let i = 0; i < n; i++) occ.setX(i, occ.getX(i) * occVal);
    occ.needsUpdate = true;
  }
  return g;
}

/** Tag a mesh with its material role and whitebox/blockout clay tint for R1–R3 rounds. */
export function makeRoleMesh(
  geo: THREE.BufferGeometry,
  role: BattlefieldRole,
  opts: {
    pos?: [number, number, number];
    rot?: [number, number, number];
    scale?: [number, number, number];
    castShadow?: boolean;
    receiveShadow?: boolean;
    seed?: number;
    occ?: number;
    name?: string;
  } = {},
): THREE.Mesh {
  prepareGeometry(geo, opts.seed ?? 0.5, opts.occ ?? 1.0);
  const mat = new THREE.MeshStandardMaterial({
    color: BLOCKOUT_COLORS[role],
    roughness: role === 'rustedRebar' || role === 'charredVehicle' ? 0.55 : 0.85,
    metalness: role === 'rustedRebar' ? 0.65 : role === 'charredVehicle' ? 0.35 : 0.0,
  });
  const mesh = new THREE.Mesh(geo, mat);
  if (opts.pos) mesh.position.set(...opts.pos);
  if (opts.rot) mesh.rotation.set(...opts.rot);
  if (opts.scale) mesh.scale.set(...opts.scale);
  mesh.castShadow = opts.castShadow ?? true;
  mesh.receiveShadow = opts.receiveShadow ?? true;
  mesh.userData.role = role;
  if (opts.name) mesh.name = opts.name;
  return mesh;
}

export const BLOCKOUT_COLORS: Record<BattlefieldRole, string> = {
  stuccoOchre: '#a8967c',
  stuccoSlate: '#5f6368',
  concreteCore: '#746e66',
  concreteCoping: '#968f84',
  brickMasonry: '#7c5343',
  streetRubbleBed: '#9e8e76',
  rubbleChunk: '#8c8070',
  rustedRebar: '#4d3124',
  charredVehicle: '#2b2e32',
  corrugatedTin: '#5c554e',
  sandbagBurlap: '#9c8c6e',
  darkInterior: '#16171a',
  charredTimber: '#3c3128',
  utilityCable: '#1e1f22',
  emberCoals: '#ff7a20',
};

/**
 * Create a jagged, vertex-displaced broken concrete slab / rubble chunk geometry.
 * Avoids flat pristine box silhouettes by displacing corners & edges deterministically.
 */
export function createJaggedSlabGeometry(
  w: number,
  h: number,
  d: number,
  seed: number,
  jaggedness = 0.22,
  segX = 4,
  segY = 2,
  segZ = 4,
): THREE.BufferGeometry {
  const geo = new THREE.BoxGeometry(w, h, d, segX, segY, segZ);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  const rng = makeRng(seed);

  // Build deterministic spatial hash table by quantized position so shared box seams stay welded
  const offsetMap = new Map<string, [number, number, number]>();
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const key = `${Math.round(x * 100)}_${Math.round(y * 100)}_${Math.round(z * 100)}`;
    let off = offsetMap.get(key);
    if (!off) {
      // Stronger fracture displacement near outer edges and top faces
      const edgeFrac = Math.min(1, Math.hypot(x / (w * 0.5 + 1e-4), z / (d * 0.5 + 1e-4)));
      const amp = jaggedness * (0.45 + 0.55 * edgeFrac);
      off = [
        (rng() - 0.5) * w * amp * 0.65,
        (rng() - 0.5) * h * amp * 0.95,
        (rng() - 0.5) * d * amp * 0.65,
      ];
      offsetMap.set(key, off);
    }
    pos.setXYZ(i, x + off[0], y + off[1], z + off[2]);
  }
  geo.computeVertexNormals();
  return geo;
}

/**
 * Create a wall section with a genuine jagged fractured top silhouette (blasted parapet / collapsed floor edge).
 * Bottom stays level at y = 0; top edge height varies according to `topProfile(u)` in [0, 1].
 */
export function createFracturedWallGeometry(
  length: number,
  maxHeight: number,
  thickness: number,
  seed: number,
  topProfile: (u: number) => number,
  segmentsX = 18,
  segmentsY = 6,
): THREE.BufferGeometry {
  const geo = new THREE.BoxGeometry(length, maxHeight, thickness, segmentsX, segmentsY, 2);
  // Shift base to y = 0
  geo.translate(0, maxHeight * 0.5, 0);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  const rng = makeRng(seed);

  // Pre-generate deterministic vertical column profile + jagged fracture teeth
  const colHeights: number[] = [];
  for (let s = 0; s <= segmentsX; s++) {
    const u = s / segmentsX;
    const baseFrac = THREE.MathUtils.clamp(topProfile(u), 0.12, 1.0);
    const jitter = (rng() - 0.5) * 0.085;
    colHeights.push(Math.max(0.12, Math.min(1.04, baseFrac + jitter)) * maxHeight);
  }

  const keyJitter = new Map<string, [number, number]>();
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const u = THREE.MathUtils.clamp((x + length * 0.5) / Math.max(length, 1e-4), 0, 1);
    const colIdx = Math.round(u * segmentsX);
    const targetTop = colHeights[colIdx] ?? maxHeight;
    const v = y / Math.max(maxHeight, 1e-4);

    // Scale vertex Y into [0, targetTop]
    let ny = v * targetTop;
    let nx = x;
    let nz = z;

    // Roughen upper fractured edge vertices so broken parapet reads authentically chipped in 3D
    if (v > 0.65) {
      const k = `${colIdx}_${Math.round(v * 20)}_${Math.round(z * 40)}`;
      let jk = keyJitter.get(k);
      if (!jk) {
        const strength = (v - 0.65) / 0.35;
        jk = [(rng() - 0.5) * 0.14 * strength, (rng() - 0.5) * thickness * 0.32 * strength];
        keyJitter.set(k, jk);
      }
      nx += jk[0];
      nz += jk[1];
      if (v > 0.96) ny += (rng() - 0.5) * 0.08;
    }

    pos.setXYZ(i, nx, ny, nz);
  }
  geo.computeVertexNormals();
  return geo;
}

/**
 * Create a cluster of bent, protruding rusted steel rebar rods emerging from fractured concrete.
 * Uses slim 4-sided TubeGeometry curves for high silhouette crispness and minimal triangle budget.
 */
export function createRebarCluster(
  count: number,
  seed: number,
  opts: {
    spreadX?: number;
    spreadY?: number;
    spreadZ?: number;
    dir?: THREE.Vector3;
    lengthRange?: [number, number];
    radius?: number;
  } = {},
): THREE.Group {
  const g = new THREE.Group();
  const rng = makeRng(seed);
  const spreadX = opts.spreadX ?? 1.4;
  const spreadY = opts.spreadY ?? 0.35;
  const spreadZ = opts.spreadZ ?? 0.35;
  const baseDir = (opts.dir ?? new THREE.Vector3(0, 1, 0)).clone().normalize();
  const [lMin, lMax] = opts.lengthRange ?? [0.45, 1.35];
  const radius = opts.radius ?? 0.016;

  for (let i = 0; i < count; i++) {
    const ox = (rng() - 0.5) * spreadX;
    const oy = (rng() - 0.5) * spreadY;
    const oz = (rng() - 0.5) * spreadZ;
    const len = lMin + rng() * (lMax - lMin);

    const d1 = baseDir
      .clone()
      .add(new THREE.Vector3((rng() - 0.5) * 0.55, (rng() - 0.5) * 0.45, (rng() - 0.5) * 0.55))
      .normalize();
    // Sharp mid-rod structural bend (classic blasted concrete rebar deformation)
    const d2 = d1
      .clone()
      .add(new THREE.Vector3((rng() - 0.5) * 0.95, -0.25 - rng() * 0.65, (rng() - 0.5) * 0.95))
      .normalize();

    const p0 = new THREE.Vector3(ox, oy, oz);
    const p1 = p0.clone().addScaledVector(d1, len * 0.52);
    const p2 = p1.clone().addScaledVector(d2, len * 0.48);
    const curve = new THREE.CatmullRomCurve3([p0, p1, p2]);
    const tube = new THREE.TubeGeometry(curve, 5, radius * (0.85 + rng() * 0.35), 4, false);
    g.add(makeRoleMesh(tube, 'rustedRebar', { castShadow: true, receiveShadow: false, seed: rng() }));
  }

  return g;
}

/**
 * Create a realistic sagging catenary utility wire / draped electrical cable between two 3D points.
 */
export function createCatenaryCable(
  start: [number, number, number],
  end: [number, number, number],
  sag: number,
  radius = 0.014,
  segments = 12,
): THREE.Mesh {
  const a = new THREE.Vector3(...start);
  const b = new THREE.Vector3(...end);
  const pts: THREE.Vector3[] = [];
  for (let i = 0; i <= segments; i++) {
    const t = i / segments;
    const p = new THREE.Vector3().lerpVectors(a, b, t);
    // Parabolic catenary droop
    p.y -= 4 * t * (1 - t) * sag;
    pts.push(p);
  }
  const curve = new THREE.CatmullRomCurve3(pts);
  const geo = new THREE.TubeGeometry(curve, segments, radius, 4, false);
  return makeRoleMesh(geo, 'utilityCable', { castShadow: false, receiveShadow: false });
}

/**
 * Create an angular irregular masonry/concrete rubble boulder geometry for instanced debris fields.
 */
export function createRubbleChunkGeometry(seed: number, flatness = 0.55): THREE.BufferGeometry {
  const geo = new THREE.IcosahedronGeometry(0.5, 1);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  const rng = makeRng(seed);
  const map = new Map<string, [number, number, number]>();

  // Random planar fracture shears for crisp concrete-break facets (NOT round pebbles!)
  const shearX = (rng() - 0.5) * 0.35;
  const shearZ = (rng() - 0.5) * 0.35;

  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const key = `${Math.round(x * 1000)}_${Math.round(y * 1000)}_${Math.round(z * 1000)}`;
    let p = map.get(key);
    if (!p) {
      const rScale = 0.68 + rng() * 0.62;
      let nx = x * rScale + y * shearX;
      let ny = y * rScale * flatness;
      let nz = z * rScale + y * shearZ;
      // Flatten underside slightly so chunks sit stably on streetbeds
      if (ny < -0.18) ny = -0.18 + (ny + 0.18) * 0.35;
      p = [nx, ny, nz];
      map.set(key, p);
    }
    pos.setXYZ(i, p[0], p[1], p[2]);
  }
  const nonIdx = geo.index ? geo.toNonIndexed() : geo;
  nonIdx.computeVertexNormals();
  if (nonIdx !== geo) geo.dispose();
  return prepareGeometry(nonIdx, rng());
}
