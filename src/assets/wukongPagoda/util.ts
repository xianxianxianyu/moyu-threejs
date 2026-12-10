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
 * Build a heavy cast-bronze sculpted beveled molding along a 3D CatmullRom spline.
 * Uses a stepped architectural fluted/grooved cross-section (`profileMode: 'fluted'`) so carved
 * cloud scrolls read as thick solid cast-bronze reliefs with crisp specular bevels and deep grooves
 * instead of thin bent sheet-metal ribbons!
 */
export function buildSculptedTube(
  points: THREE.Vector3[],
  opts: {
    tubularSegments?: number;
    radialSegments?: number;
    radiusFn: (t: number) => number;
    /** Cross-section chamfer/flute relief depth (0 = round, 0.25..0.42 = deeply beveled cast-bronze molding). */
    bevelFactor?: number;
    /** Cross-section aspect `[scaleN, scaleB]`. */
    aspect?: readonly [number, number];
    /** Add an architectural chased twin-ridge relief groove along the scroll crest. */
    fluted?: boolean;
    closed?: boolean;
    uScale?: number;
    vScale?: number;
    occFn?: (t: number, radialAngle: number) => number;
  },
): THREE.BufferGeometry {
  const curve = new THREE.CatmullRomCurve3(points, opts.closed ?? false, 'centripetal', 0.5);
  const tSegs = opts.tubularSegments ?? 28;
  const rSegs = opts.radialSegments ?? 12;
  const bevel = opts.bevelFactor ?? 0.28;
  const [scaleN, scaleB] = opts.aspect ?? [1.0, 0.88];
  const uScale = opts.uScale ?? 0.6;
  const vScale = opts.vScale ?? 1.4;
  const fluted = opts.fluted ?? false;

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
    const r = Math.max(0.02, opts.radiusFn(t));

    for (let j = 0; j <= rSegs; j++) {
      const s = j / rSegs;
      const ang = s * Math.PI * 2;
      const ca = Math.cos(ang);
      const sa = Math.sin(ang);

      // Stepped architectural cast-bronze cross-section: bold square-chamfer shoulders + chased groove!
      let sculpt = 1.0 + bevel * Math.cos(4 * ang) * 0.26;
      if (fluted) {
        // Deep incised central bronze relief channel flanked by raised twin specular bead ridges
        sculpt -= Math.exp(-Math.pow((ang - Math.PI * 0.5) / 0.34, 2)) * 0.24;
        sculpt += Math.exp(-Math.pow((ang - Math.PI * 0.24) / 0.18, 2)) * 0.14;
        sculpt += Math.exp(-Math.pow((ang - Math.PI * 0.76) / 0.18, 2)) * 0.14;
      }

      const rn = r * sculpt * scaleN * ca;
      const rb = r * sculpt * scaleB * sa;

      vPos.copy(P).addScaledVector(N, rn).addScaledVector(B, rb);
      positions.push(vPos.x, vPos.y, vPos.z);
      uvs.push(s * uScale, t * vScale);
      const grooveOcc = fluted ? 1.0 - Math.exp(-Math.pow((ang - Math.PI * 0.5) / 0.36, 2)) * 0.42 : 1.0;
      const baseOcc = opts.occFn ? opts.occFn(t, ang) : 0.78 + 0.22 * Math.sin(ang);
      occs.push(Math.max(0.22, baseOcc * grooveOcc));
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

  if (!opts.closed) {
    const addCap = (ringStart: number, centerPt: THREE.Vector3, flip: boolean) => {
      const cIdx = positions.length / 3;
      positions.push(centerPt.x, centerPt.y, centerPt.z);
      uvs.push(0.5, flip ? 0 : 1);
      occs.push(0.55);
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
 * Create a craggy, sharply terraced, fractured sedimentary red-rock cliff monolith.
 * Uses quantized sedimentary bedding shelves + ridged angular cleavage planes (`1 - |n|`) +
 * deep undercut overhang crevices so rock walls read as real weathered canyon cliffs (zero smooth boxes!).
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
  const segX = opts.segX ?? 9;
  const segY = opts.segY ?? 18;
  const segZ = opts.segZ ?? 9;
  const strataSteps = opts.strataSteps ?? 7;
  const overhangTilt = opts.overhangTilt ?? 0;
  const taperTop = opts.taperTop ?? 0.78;
  const amp = opts.roughnessAmp ?? 0.30;

  const geo = new THREE.BoxGeometry(width, height, depth, segX, segY, segZ);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  const rand = makeRng(seed);
  const p1 = rand() * 17;
  const p2 = rand() * 17;
  const p3 = rand() * 17;

  // Ridged multi-octave angular fracture field for sharp geological cleavage faces
  const fbm = (x: number, y: number, z: number) =>
    Math.sin(x * 1.27 + p1 + Math.cos(y * 0.89 + z * 1.07)) * 0.50 +
    Math.cos(y * 1.93 + p2 - Math.sin(z * 1.57 + x * 0.79)) * 0.30 +
    Math.sin(z * 3.11 + p3 + x * 2.33 - y * 1.41) * 0.20;

  const ridged = (x: number, y: number, z: number) => 1.0 - 2.0 * Math.abs(fbm(x, y, z));

  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    let y = pos.getY(i);
    let z = pos.getZ(i);

    const ny = (y + height * 0.5) / Math.max(height, 1e-4); // 0 bottom .. 1 top
    const taper = THREE.MathUtils.lerp(1.12, taperTop, ny);

    // Sharp stepped sedimentary strata shelves (terraced overhang lips + recessed shale undercuts!)
    const strataCoord = ny * strataSteps + fbm(x * 0.14, y * 0.08, z * 0.14) * 0.32;
    const strataFrac = strataCoord - Math.floor(strataCoord);
    // Asymmetric stepped cliff profile: sharp jutting sandstone lip at top of bed, deep recessed undercut below!
    const strataShelf =
      strataFrac < 0.24
        ? -0.18 * (1.0 - strataFrac / 0.24)
        : 0.16 * Math.pow((strataFrac - 0.24) / 0.76, 0.45);

    // Vertical angular cleavage ribs & craggy jutting rock spurs
    const macroBreak = fbm(x * 0.20, y * 0.14, z * 0.20);
    const cragRidge = ridged(x * 0.38, y * 0.22, z * 0.38);
    const fineChip = fbm(x * 0.65, y * 0.55, z * 0.65);

    const radScale = Math.max(
      0.42,
      taper + strataShelf + macroBreak * amp * 0.85 + cragRidge * amp * 0.42 + fineChip * 0.07,
    );

    x *= radScale;
    z *= radScale;
    // Slight angular diagonal strata shear & inward overhang lean
    x += Math.sin(ny * Math.PI * 1.5 + p2) * width * 0.08;
    z += overhangTilt * ny * ny;

    // Jagged craggy top silhouette ridge (no flat tabletop boxes!)
    if (ny > 0.84) {
      const topMix = (ny - 0.84) / 0.16;
      y += (cragRidge * 0.55 + macroBreak * 0.45) * height * 0.12 * topMix;
    }

    pos.setXYZ(i, x, y, z);
  }

  // Non-indexed normals produce crisp faceted angular sandstone fracture planes!
  const nonIdx = geo.toNonIndexed();
  geo.dispose();
  nonIdx.computeVertexNormals();
  return normalizeGeo(nonIdx);
}
