import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { ensureContactOcclusion } from '@/runtime';

/**
 * 如意金箍棒 (Ruyi Jingu Bang) — Modular L2 Hero Prop (`2.10 m` real-world length).
 *
 * Coordinate convention:
 *   - Staff central axis runs along +Y / -Y from `y = -1.05 m` to `y = +1.05 m` (origin = exact center).
 *   - Symmetric ornate golden end assemblies (`|y| ∈ [0.36, 1.05]`) flank the `0.72 m` engraved dark
 *     iron-bronze central grip shaft (`y ∈ [-0.36, +0.36]`).
 *   - Emits 5 cleanly merged, low-draw-call sub-meshes tagged via `userData.slot`:
 *       1. `sleeveRelief`   — ornate golden dragon sleeves, cloud-medallion drums & 3D raised cloud scrolls
 *       2. `coiledDragon`   — genuine 3D helically coiled dragons (sculpted heads, horns, whiskers, claws, dorsal fins)
 *       3. `sculptedTrim`   — openwork flared dragon-fin guard arches + studs, 3D cupped lotus petals, pearl beads & fluted ribs
 *       4. `darkBronzeCore` — recessed 12-flute dark antique bronze core inside the openwork arch waist
 *       5. `ironShaft`      — central dark iron-bronze patinated grip shaft with inlaid "如意金箍棒" seal script
 */

export const JINGUBANG_LENGTH = 2.10;
export const JINGUBANG_DIMS: [number, number, number] = [0.118, JINGUBANG_LENGTH, 0.118];

export type JingubangSlot =
  | 'sleeveRelief'
  | 'coiledDragon'
  | 'sculptedTrim'
  | 'darkBronzeCore'
  | 'ironShaft';

export interface JingubangMaterials {
  sleeveRelief: THREE.Material;
  coiledDragon: THREE.Material;
  sculptedTrim: THREE.Material;
  darkBronzeCore: THREE.Material;
  ironShaft: THREE.Material;
}

// ---------------------------------------------------------------------------
// Geometry Accumulation Helper (preserves UV + per-vertex `aOcc` across merge)
// ---------------------------------------------------------------------------

class SlotBuilder {
  private readonly buckets = new Map<JingubangSlot, THREE.BufferGeometry[]>();

  add(
    slot: JingubangSlot,
    geo: THREE.BufferGeometry,
    matrix?: THREE.Matrix4,
    occFn?: (pos: THREE.Vector3, normal: THREE.Vector3, uv: THREE.Vector2) => number,
  ): this {
    const g = geo.index ? geo.toNonIndexed() : geo.clone();
    // Strip extraneous attributes so mergeGeometries never mismatches
    for (const k of Object.keys(g.attributes)) {
      if (k !== 'position' && k !== 'normal' && k !== 'uv' && k !== 'aOcc') {
        g.deleteAttribute(k);
      }
    }
    if (!g.attributes.normal) g.computeVertexNormals();
    if (!g.attributes.uv) {
      g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
    }
    ensureContactOcclusion(g);
    if (matrix) g.applyMatrix4(matrix);
    // Re-orient normals cleanly if matrix has negative determinant (mirroring bottom half)
    if (matrix && matrix.determinant() < 0) {
      flipWinding(g);
      g.computeVertexNormals();
    }
    if (occFn) {
      const posAttr = g.attributes.position as THREE.BufferAttribute;
      const nrmAttr = g.attributes.normal as THREE.BufferAttribute;
      const uvAttr = g.attributes.uv as THREE.BufferAttribute;
      const occAttr = g.attributes.aOcc as THREE.BufferAttribute;
      const p = new THREE.Vector3();
      const n = new THREE.Vector3();
      const u = new THREE.Vector2();
      for (let i = 0; i < posAttr.count; i++) {
        p.fromBufferAttribute(posAttr, i);
        n.fromBufferAttribute(nrmAttr, i);
        u.fromBufferAttribute(uvAttr, i);
        occAttr.setX(i, THREE.MathUtils.clamp(occAttr.getX(i) * occFn(p, n, u), 0.08, 1));
      }
    }
    g.clearGroups();
    let list = this.buckets.get(slot);
    if (!list) {
      list = [];
      this.buckets.set(slot, list);
    }
    list.push(g);
    geo.dispose();
    return this;
  }

  build(materials?: Partial<JingubangMaterials>): THREE.Group {
    const root = new THREE.Group();
    root.name = 'ruyiJingubang';
    for (const [slot, geos] of this.buckets.entries()) {
      const merged = mergeGeometries(geos, false);
      if (!merged) continue;
      merged.computeBoundingBox();
      merged.computeBoundingSphere();
      const mat =
        materials?.[slot] ??
        new THREE.MeshStandardMaterial({
          color: slot === 'ironShaft' || slot === 'darkBronzeCore' ? 0x261f1a : 0xd2b058,
          roughness: 0.4,
          metalness: 0.85,
        });
      const mesh = new THREE.Mesh(merged, mat);
      mesh.name = `jingubang/${slot}`;
      mesh.userData.slot = slot;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      root.add(mesh);
      for (const g of geos) g.dispose();
    }
    root.userData.asset = {
      id: 'wukong7r/jingubang',
      version: 1,
      realDims: JINGUBANG_DIMS,
    };
    return root;
  }
}

function flipWinding(g: THREE.BufferGeometry): void {
  const pos = g.attributes.position as THREE.BufferAttribute;
  const nrm = g.attributes.normal as THREE.BufferAttribute | undefined;
  const uv = g.attributes.uv as THREE.BufferAttribute | undefined;
  const occ = g.attributes.aOcc as THREE.BufferAttribute | undefined;
  for (let i = 0; i < pos.count; i += 3) {
    swapAttr(pos, i + 1, i + 2);
    if (nrm) swapAttr(nrm, i + 1, i + 2);
    if (uv) swapAttr(uv, i + 1, i + 2);
    if (occ) swapAttr(occ, i + 1, i + 2);
  }
}

function swapAttr(attr: THREE.BufferAttribute, a: number, b: number): void {
  const size = attr.itemSize;
  for (let c = 0; c < size; c++) {
    const tmp = attr.array[a * size + c];
    attr.array[a * size + c] = attr.array[b * size + c];
    attr.array[b * size + c] = tmp;
  }
}

const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();

function M(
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
// Custom Sculpted Geometry Primitives
// ---------------------------------------------------------------------------

/** Lathe geometry with clean cylindrical UV parameterization (U around circumference, V proportional to arc length). */
function sculptedLathe(
  pts: ReadonlyArray<readonly [number, number]>,
  segments = 48,
  uRepeat = 1,
  vRepeat = 1,
): THREE.BufferGeometry {
  const v2 = pts.map(([r, y]) => new THREE.Vector2(Math.max(0.0001, r), y));
  const geo = new THREE.LatheGeometry(v2, segments);
  const uvAttr = geo.attributes.uv as THREE.BufferAttribute;
  // Recompute V smoothly by cumulative arc length so textures never stretch on bevels
  const arcLen: number[] = [0];
  for (let i = 1; i < v2.length; i++) {
    arcLen.push(arcLen[i - 1] + v2[i].distanceTo(v2[i - 1]));
  }
  const totalLen = Math.max(arcLen[arcLen.length - 1], 1e-5);
  const ringCount = v2.length;
  for (let s = 0; s <= segments; s++) {
    const u = (s / segments) * uRepeat;
    for (let r = 0; r < ringCount; r++) {
      const idx = s * ringCount + r;
      uvAttr.setXY(idx, u, (arcLen[r] / totalLen) * vRepeat);
    }
  }
  geo.computeVertexNormals();
  return geo;
}

/**
 * Custom oval-profile tapered tube along a 3D spline with oriented radial normal frame
 * (keeps the dragon's dorsal spine pointing outward away from the staff Y-axis!).
 */
function radialAlignedDragonTube(
  curve: THREE.Curve<THREE.Vector3>,
  tubularSegs: number,
  radialSegs: number,
  radiusFn: (t: number) => [number, number], // [radialThickness (outward), tangentialWidth (along cylinder)]
  uTiles = 1.6,
  vTiles = 5.5,
): THREE.BufferGeometry {
  const positions: number[] = [];
  const uvs: number[] = [];
  const occs: number[] = [];
  const indices: number[] = [];

  const pt = new THREE.Vector3();
  const tangent = new THREE.Vector3();
  const outward = new THREE.Vector3();
  const side = new THREE.Vector3();
  const vertex = new THREE.Vector3();

  for (let i = 0; i <= tubularSegs; i++) {
    const t = i / tubularSegs;
    curve.getPointAt(t, pt);
    curve.getTangentAt(t, tangent).normalize();

    // Outward radial vector away from central Y axis
    outward.set(pt.x, 0, pt.z);
    if (outward.lengthSq() < 1e-6) outward.set(1, 0, 0);
    outward.normalize();
    // Gram-Schmidt orthogonalize outward against tangent
    outward.addScaledVector(tangent, -outward.dot(tangent)).normalize();
    side.crossVectors(tangent, outward).normalize();

    const [radOut, radSide] = radiusFn(t);

    for (let j = 0; j <= radialSegs; j++) {
      const phi = (j / radialSegs) * Math.PI * 2;
      const c = Math.cos(phi); // +1 = outer dorsal ridge, -1 = belly hugging the sleeve
      const s = Math.sin(phi);
      // Slight dorsal keel pinch along the top ridge (c > 0) for authentic sculpted dragon back
      const keel = c > 0 ? Math.pow(c, 3) * 0.18 * radOut : 0;
      const localOut = c * radOut + keel;
      const localSide = s * radSide;

      vertex.copy(pt).addScaledVector(outward, localOut).addScaledVector(side, localSide);
      positions.push(vertex.x, vertex.y, vertex.z);
      uvs.push((j / radialSegs) * uTiles, t * vTiles);
      // Belly hugging the sleeve is occluded; dorsal ridge is fully exposed bright gold
      occs.push(THREE.MathUtils.clamp(0.45 + 0.55 * (c * 0.5 + 0.5), 0.28, 1.0));
    }
  }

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

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setAttribute('aOcc', new THREE.Float32BufferAttribute(occs, 1));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Custom beveled diamond/arch-rib sweep for the iconic openwork flared dragon-fin guard arches!
 * Has a crisp raised outer spine ridge, faceted golden flanks, and recessed dark underside.
 */
function beveledArchRib(
  curve: THREE.Curve<THREE.Vector3>,
  angle: number,
  tubularSegs: number,
  widthFn: (t: number) => number,
  depthFn: (t: number) => number,
): THREE.BufferGeometry {
  // 8-point sculpted gothic-bronze cross-section in (outward, tangent-side) plane
  const profile: ReadonlyArray<readonly [number, number, number]> = [
    [1.0, 0.0, 1.0],      // sharp bright gold outer crest
    [0.76, 0.58, 0.98],   // outer upper bevel flank (gleaming sculpted antique gold)
    [0.25, 1.0, 0.92],    // broad chamfered golden cheek
    [-0.45, 0.72, 0.52],  // inner recessed bevel
    [-1.0, 0.0, 0.24],    // deep shadowed inner spine facing shaft
    [-0.45, -0.72, 0.52],
    [0.25, -1.0, 0.92],
    [0.76, -0.58, 0.98],
  ];

  const radialDir = new THREE.Vector3(Math.cos(angle), 0, Math.sin(angle));
  const sideDir = new THREE.Vector3(-Math.sin(angle), 0, Math.cos(angle));
  const pt = new THREE.Vector3();
  const tang = new THREE.Vector3();
  const normOut = new THREE.Vector3();
  const v = new THREE.Vector3();

  const positions: number[] = [];
  const uvs: number[] = [];
  const occs: number[] = [];
  const indices: number[] = [];
  const nProf = profile.length;

  for (let i = 0; i <= tubularSegs; i++) {
    const t = i / tubularSegs;
    curve.getPointAt(t, pt);
    curve.getTangentAt(t, tang).normalize();
    // Outward normal lying in the radial plane (perpendicular to curve tangent)
    normOut.copy(radialDir).addScaledVector(tang, -radialDir.dot(tang));
    if (normOut.lengthSq() < 1e-6) normOut.copy(radialDir);
    normOut.normalize();

    const w = widthFn(t);
    const d = depthFn(t);
    for (let j = 0; j <= nProf; j++) {
      const [po, ps, pOcc] = profile[j % nProf];
      v.copy(pt).addScaledVector(normOut, po * d).addScaledVector(sideDir, ps * w);
      positions.push(v.x, v.y, v.z);
      uvs.push(j / nProf, t * 2.5);
      occs.push(pOcc);
    }
  }

  const stride = nProf + 1;
  for (let i = 0; i < tubularSegs; i++) {
    for (let j = 0; j < nProf; j++) {
      const a = i * stride + j;
      const b = (i + 1) * stride + j;
      const c = (i + 1) * stride + (j + 1);
      const d = i * stride + (j + 1);
      indices.push(a, b, d, b, c, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setAttribute('aOcc', new THREE.Float32BufferAttribute(occs, 1));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Individual sculpted 3D cupped lotus petal (`仰莲瓣`) with plump convex cheek,
 * pointed ogee tip, raised outer border rim, and dark shadowed recessed perimeter.
 */
function createCuppedLotusPetal(
  petalWidth: number,
  petalHeight: number,
  thickness: number,
  cupOut: number,
): THREE.BufferGeometry {
  const segU = 8;
  const segV = 8;
  const positions: number[] = [];
  const uvs: number[] = [];
  const occs: number[] = [];
  const indices: number[] = [];

  for (let iv = 0; iv <= segV; iv++) {
    const v = iv / segV; // 0 = base, 1 = pointed ogee tip
    // Ogee lotus petal width silhouette: swells plump in lower-mid body, pinches to lotus tip
    const halfW = petalWidth * 0.5 * Math.sin(Math.pow(v, 0.72) * Math.PI) * (1.0 + 0.16 * (1 - v));
    for (let iu = 0; iu <= segU; iu++) {
      const u = iu / segU; // 0..1 across width
      const s = u * 2 - 1; // -1..1
      const x = s * halfW;
      const y = v * petalHeight;
      // Plump convex cheek + subtle upturned rim ridge + cupped outward flare
      const dome = Math.cos(s * Math.PI * 0.5);
      const vArch = Math.sin(v * Math.PI);
      const centerRidge = Math.exp(-s * s * 6.5) * 0.25 * vArch;
      const z =
        thickness * (0.25 + 0.75 * dome * (0.35 + 0.65 * vArch) + centerRidge) +
        cupOut * Math.pow(v, 1.35) * (1 - 0.3 * s * s);
      positions.push(x, y, z);
      uvs.push(u, v);
      // Perimeter clefts dark, convex petal cheek bright burnished gold
      occs.push(THREE.MathUtils.clamp(0.32 + 0.68 * dome * (0.35 + 0.65 * vArch), 0.24, 1.0));
    }
  }

  const stride = segU + 1;
  for (let iv = 0; iv < segV; iv++) {
    for (let iu = 0; iu < segU; iu++) {
      const a = iv * stride + iu;
      const b = iv * stride + iu + 1;
      const c = (iv + 1) * stride + iu + 1;
      const d = (iv + 1) * stride + iu;
      indices.push(a, b, d, b, c, d);
    }
  }

  // Back closing cap so petals are solid watertight 3D forms
  const baseBack = positions.length / 3;
  for (let iv = 0; iv <= segV; iv++) {
    const v = iv / segV;
    const halfW = petalWidth * 0.5 * Math.sin(Math.pow(v, 0.72) * Math.PI) * (1.0 + 0.16 * (1 - v));
    for (let iu = 0; iu <= segU; iu++) {
      const u = iu / segU;
      const s = u * 2 - 1;
      positions.push(s * halfW, v * petalHeight, cupOut * Math.pow(v, 1.35) * 0.45 - 0.002);
      uvs.push(u, v);
      occs.push(0.28);
    }
  }
  for (let iv = 0; iv < segV; iv++) {
    for (let iu = 0; iu < segU; iu++) {
      const a = baseBack + iv * stride + iu;
      const b = baseBack + iv * stride + iu + 1;
      const c = baseBack + (iv + 1) * stride + iu + 1;
      const d = baseBack + (iv + 1) * stride + iu;
      indices.push(a, d, b, b, d, c);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setAttribute('aOcc', new THREE.Float32BufferAttribute(occs, 1));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/** Sculpted 3D raised Ruyi cloud plaque hugging a cylinder of radius `cylR` at `(y0, theta0)`. */
function createCylinderCloudBoss(
  cylR: number,
  y0: number,
  theta0: number,
  scale: number,
  flip: number,
  lift: number,
): THREE.BufferGeometry {
  // Curved C-scroll volute tube pressed snugly onto the sleeve cylinder surface
  const pts: THREE.Vector3[] = [];
  const steps = 12;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const spAng = -0.3 + t * Math.PI * 1.95;
    const rad = scale * (1.0 - t * 0.64);
    const dTheta = (Math.cos(spAng) * rad * flip) / cylR;
    const dY = Math.sin(spAng) * rad * 0.82;
    const a = theta0 + dTheta;
    const r = cylR + lift * (0.45 + 0.55 * Math.sin(t * Math.PI));
    pts.push(new THREE.Vector3(Math.cos(a) * r, y0 + dY, Math.sin(a) * r));
  }
  const curve = new THREE.CatmullRomCurve3(pts);
  return radialAlignedDragonTube(
    curve,
    14,
    7,
    (t) => {
      const w = scale * (0.28 * (1 - 0.45 * t) + 0.08 * Math.sin(t * Math.PI));
      return [lift * 0.88, w];
    },
    0.8,
    1.2,
  );
}

/** Sculpted 3D curved dorsal dragon spine fin plate. */
function createDragonFinPlate(length: number, height: number, thickness: number): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(-length * 0.5, 0);
  shape.quadraticCurveTo(-length * 0.1, height * 0.65, length * 0.15, height);
  shape.quadraticCurveTo(length * 0.45, height * 0.52, length * 0.52, 0);
  shape.closePath();
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: thickness,
    bevelEnabled: true,
    bevelThickness: thickness * 0.35,
    bevelSize: thickness * 0.35,
    bevelSegments: 1,
    curveSegments: 4,
  });
  geo.translate(0, 0, -thickness * 0.5);
  return geo;
}

// ---------------------------------------------------------------------------
// Build One Complete Ornate End Assembly (y > 0), then Mirror for Bottom End
// ---------------------------------------------------------------------------

function buildOrnateEndAssembly(sb: SlotBuilder, sign: 1 | -1): void {
  const mirrorMat = sign === 1 ? new THREE.Matrix4() : new THREE.Matrix4().makeScale(1, -1, 1);
  // Rotate bottom end 180 deg around Y so both coiled dragon heads face outward harmoniously
  const endMat =
    sign === 1
      ? mirrorMat
      : new THREE.Matrix4().multiplyMatrices(mirrorMat, new THREE.Matrix4().makeRotationY(Math.PI));

  const place = (
    slot: JingubangSlot,
    geo: THREE.BufferGeometry,
    localMat?: THREE.Matrix4,
    occFn?: (pos: THREE.Vector3, normal: THREE.Vector3, uv: THREE.Vector2) => number,
  ) => {
    const m = localMat ? new THREE.Matrix4().multiplyMatrices(endMat, localMat) : endMat;
    sb.add(slot, geo, m, occFn);
  };

  // =========================================================================
  // 1. END-CAP CROWN & BEVELED LIP (y = 0.992 -> 1.050 m)
  // =========================================================================
  const capLathe = sculptedLathe(
    [
      [0.0365, 0.992],
      [0.0402, 0.996],
      [0.0418, 1.004],
      [0.0422, 1.024],
      [0.0408, 1.036],
      [0.0372, 1.044],
      [0.0315, 1.047],
      [0.0240, 1.0445], // recessed medallion groove
      [0.0170, 1.0485], // raised concentric ruyi center boss
      [0.0080, 1.050],
      [0.0005, 1.050],
    ],
    48,
    2.0,
    0.55,
  );
  place('sleeveRelief', capLathe);

  // Beaded pearl rim ring at base of end-cap crown (y = 0.995)
  const capBeads = 24;
  for (let i = 0; i < capBeads; i++) {
    const a = (i / capBeads) * Math.PI * 2;
    place(
      'sculptedTrim',
      new THREE.SphereGeometry(0.0036, 8, 6),
      M(Math.cos(a) * 0.0405, 0.996, Math.sin(a) * 0.0405),
      (_p, n) => THREE.MathUtils.clamp(0.45 + 0.55 * Math.hypot(n.x, n.z), 0.35, 1),
    );
  }
  // Raised 3D cloud-scroll rim medallions around the end-cap collar (y = 1.018)
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2 + 0.25;
    place('sleeveRelief', createCylinderCloudBoss(0.0415, 1.018, a, 0.014, i % 2 === 0 ? 1 : -1, 0.0036));
  }

  // =========================================================================
  // 2. COILED DRAGON GOLDEN SLEEVE (y = 0.665 -> 0.992 m, length 0.327 m)
  // =========================================================================
  // Precompute the 3D coiled dragon centerline spline so the sleeve can bake real dragon contact shadows!
  // Chosen so at t=0.96 the sculpted dragon head sits right at front-center (+Z, theta ≈ PI/2) facing heroically!
  const dragonPts: THREE.Vector3[] = [];
  const dragonSteps = 44;
  const sleeveBaseR = 0.0365;
  const totalTurns = 1.62;
  const startTheta = Math.PI * 0.44 - Math.PI * 2 * totalTurns * 0.96;
  for (let i = 0; i <= dragonSteps; i++) {
    const t = i / dragonSteps; // 0 = lower tail near collar (y=0.678), 1 = upper neck/head (y=0.922)
    const y = THREE.MathUtils.lerp(0.678, 0.926, t) + Math.sin(t * Math.PI * 3.5) * 0.008;
    const theta = startTheta + t * Math.PI * 2 * totalTurns;
    // Slight barrel swell along sleeve + muscular dragon body proud of the sleeve
    const sleeveR = sleeveBaseR + 0.0018 * Math.sin(t * Math.PI);
    const coilLift = 0.0068 + 0.0036 * Math.sin(t * Math.PI * 0.92);
    const r = sleeveR + coilLift;
    dragonPts.push(new THREE.Vector3(Math.cos(theta) * r, y, Math.sin(theta) * r));
  }
  const dragonCurve = new THREE.CatmullRomCurve3(dragonPts);
  const sampledDragon = dragonCurve.getPoints(64);

  // Subtle barrel-contoured ornate golden sleeve with genuine dragon contact-shadow occlusion baked into `aOcc`
  const sleeveGeo = sculptedLathe(
    [
      [0.0352, 0.665],
      [0.0368, 0.680],
      [0.0378, 0.745],
      [0.0384, 0.830],
      [0.0379, 0.920],
      [0.0372, 0.978],
      [0.0365, 0.992],
    ],
    56,
    2.0,
    2.6,
  );
  // Bake dragon proximity contact occlusion in local end space before mirroring
  {
    const posA = sleeveGeo.attributes.position as THREE.BufferAttribute;
    ensureContactOcclusion(sleeveGeo);
    const occA = sleeveGeo.attributes.aOcc as THREE.BufferAttribute;
    const v = new THREE.Vector3();
    for (let i = 0; i < posA.count; i++) {
      v.fromBufferAttribute(posA, i);
      let minD2 = 1e9;
      for (let k = 0; k < sampledDragon.length; k++) {
        const d2 = v.distanceToSquared(sampledDragon[k]);
        if (d2 < minD2) minD2 = d2;
      }
      const d = Math.sqrt(minD2);
      // Dark bronze contact shadow under & immediately adjacent to coiled dragon torso
      const shadow = THREE.MathUtils.smoothstep(d, 0.0085, 0.026);
      occA.setX(i, 0.24 + 0.76 * shadow);
    }
  }
  place('sleeveRelief', sleeveGeo);

  // Genuine 3D Raised Ruyi Cloud Scrolls hugging the sleeve between the dragon's coils
  // (breaks up the cylinder silhouette with real stepped sculptural relief!)
  const cloudPlacements: ReadonlyArray<readonly [number, number, number, number]> = [
    [0.708, 0.85, 0.019, 1],
    [0.715, 2.45, 0.020, -1],
    [0.720, 4.10, 0.018, 1],
    [0.755, 1.55, 0.021, -1],
    [0.765, 3.25, 0.020, 1],
    [0.770, 5.05, 0.019, -1],
    [0.810, 0.35, 0.021, 1],
    [0.818, 2.15, 0.020, -1],
    [0.822, 3.85, 0.021, 1],
    [0.830, 5.55, 0.019, -1],
    [0.872, 1.15, 0.020, -1],
    [0.878, 2.85, 0.021, 1],
    [0.885, 4.55, 0.019, -1],
    [0.925, 0.45, 0.020, 1],
    [0.935, 2.25, 0.019, -1],
    [0.942, 3.95, 0.020, 1],
    [0.962, 1.35, 0.017, -1],
    [0.968, 5.15, 0.018, 1],
  ];
  for (const [cy, cTheta, cScale, cFlip] of cloudPlacements) {
    // Skip if directly intersecting dragon centerline so dragon stands clean and proud
    const testPt = new THREE.Vector3(Math.cos(cTheta) * 0.041, cy, Math.sin(cTheta) * 0.041);
    let tooClose = false;
    for (let k = 0; k < sampledDragon.length; k += 2) {
      if (testPt.distanceToSquared(sampledDragon[k]) < 0.0155 * 0.0155) {
        tooClose = true;
        break;
      }
    }
    if (!tooClose) {
      place('sleeveRelief', createCylinderCloudBoss(0.0378, cy, cTheta, cScale, cFlip, 0.0044));
    }
  }

  // --- 2A. GENUINE 3D COILED DRAGON TORSO (scaled tube + dorsal ridge fins) ---
  const dragonBody = radialAlignedDragonTube(
    dragonCurve,
    92,
    14,
    (t) => {
      // Tapered muscular serpentine dragon torso: slender tail (t=0) -> muscular mid-body -> strong neck (t=0.92)
      const girth = 0.0048 + 0.0068 * Math.sin(Math.pow(t, 0.65) * Math.PI * 0.88);
      return [girth * 0.88, girth * 1.18];
    },
    1.5,
    8.5,
  );
  place('coiledDragon', dragonBody);

  // 30 sculpted 3D dorsal spine ridge fins marching along the dragon's outer back!
  const finCount = 26;
  const ptTmp = new THREE.Vector3();
  const tanTmp = new THREE.Vector3();
  const outTmp = new THREE.Vector3();
  const sideTmp = new THREE.Vector3();
  const basisMat = new THREE.Matrix4();
  for (let i = 2; i < finCount; i++) {
    const t = 0.06 + (i / finCount) * 0.86;
    dragonCurve.getPointAt(t, ptTmp);
    dragonCurve.getTangentAt(t, tanTmp).normalize();
    outTmp.set(ptTmp.x, 0, ptTmp.z).normalize();
    outTmp.addScaledVector(tanTmp, -outTmp.dot(tanTmp)).normalize();
    sideTmp.crossVectors(tanTmp, outTmp).normalize();

    const girth = 0.0054 + 0.0072 * Math.sin(Math.pow(t, 0.65) * Math.PI * 0.88);
    const finH = 0.0036 + 0.0026 * Math.sin(t * Math.PI);
    const finL = 0.0115 + 0.004 * Math.sin(t * Math.PI);
    const finGeo = createDragonFinPlate(finL, finH, 0.0024);
    // Align X = tangent, Y = outward dorsal normal, Z = side
    basisMat.makeBasis(tanTmp, outTmp, sideTmp);
    basisMat.setPosition(ptTmp.clone().addScaledVector(outTmp, girth * 0.72));
    place('coiledDragon', finGeo, basisMat);
  }

  // --- 2B. SCULPTED 3D IMPERIAL DRAGON HEAD (snout, brows, open jaws, antlers, whiskers) ---
  {
    const headT = 0.96;
    const hPos = dragonCurve.getPointAt(headT);
    const hTan = dragonCurve.getTangentAt(headT).normalize();
    const hOut = new THREE.Vector3(hPos.x, 0, hPos.z).normalize();
    hOut.addScaledVector(hTan, -hOut.dot(hTan)).normalize();
    const hSide = new THREE.Vector3().crossVectors(hTan, hOut).normalize();

    // Head local frame: +X = forward along snout, +Y = outward/upward brow, +Z = left/right cheek
    const headFrame = new THREE.Matrix4().makeBasis(hTan, hOut, hSide);
    headFrame.setPosition(hPos.clone().addScaledVector(hOut, 0.0045));

    const addHeadPart = (geo: THREE.BufferGeometry, localM: THREE.Matrix4, slot: JingubangSlot = 'coiledDragon') => {
      place(slot, geo, new THREE.Matrix4().multiplyMatrices(headFrame, localM));
    };

    // Cranium + elongated upper snout bridge + upturned dragon nose crest
    addHeadPart(new THREE.SphereGeometry(0.0115, 12, 10), M(0.004, 0.003, 0, 0, 0, -0.1, 1.35, 0.95, 1.05));
    addHeadPart(new THREE.BoxGeometry(0.022, 0.0085, 0.0125), M(0.017, 0.0028, 0, 0, 0, -0.06));
    // Flared nostril bosses at snout tip
    for (const sz of [-1, 1]) {
      addHeadPart(new THREE.SphereGeometry(0.0042, 8, 6), M(0.0265, 0.0052, sz * 0.0044, 0, 0, 0, 1.2, 0.95, 0.95));
      // Fierce brow ridge crests & gleaming eye orbs
      addHeadPart(new THREE.SphereGeometry(0.0046, 8, 6), M(0.009, 0.0088, sz * 0.0068, 0, 0, 0.25, 1.5, 0.65, 0.85));
      addHeadPart(new THREE.SphereGeometry(0.0029, 8, 6), M(0.010, 0.0062, sz * 0.0076));
      // Sculpted fangs
      addHeadPart(new THREE.ConeGeometry(0.0014, 0.0055, 6), M(0.0225, -0.0025, sz * 0.0042, 0, 0, Math.PI));
    }
    // Lower jaw angled open with chin beard tuft
    addHeadPart(new THREE.BoxGeometry(0.0185, 0.0052, 0.0102), M(0.014, -0.0048, 0, 0, 0, -0.26));
    addHeadPart(new THREE.ConeGeometry(0.0038, 0.011, 6), M(0.008, -0.0085, 0, 0, 0, 2.35));
    // Dark bronze recessed open mouth cavity
    addHeadPart(new THREE.BoxGeometry(0.014, 0.0045, 0.0078), M(0.015, -0.001, 0), 'darkBronzeCore');

    // Twin swept-back branching imperial dragon antlers / horns!
    for (const sz of [-1, 1]) {
      const hornCurve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(0.002, 0.009, sz * 0.005),
        new THREE.Vector3(-0.010, 0.016, sz * 0.011),
        new THREE.Vector3(-0.024, 0.019, sz * 0.015),
        new THREE.Vector3(-0.036, 0.015, sz * 0.012),
      ]);
      addHeadPart(
        new THREE.TubeGeometry(hornCurve, 14, 0.0021, 6, false),
        new THREE.Matrix4(),
        'sculptedTrim',
      );
      // Antler tine branch
      const tineCurve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(-0.014, 0.017, sz * 0.012),
        new THREE.Vector3(-0.021, 0.024, sz * 0.016),
      ]);
      addHeadPart(new THREE.TubeGeometry(tineCurve, 6, 0.0014, 5, false), new THREE.Matrix4(), 'sculptedTrim');

      // Twin flowing swept dragon whiskers (龙须) curling gracefully off the snout!
      const whiskerCurve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(0.025, 0.001, sz * 0.006),
        new THREE.Vector3(0.029, -0.002, sz * 0.016),
        new THREE.Vector3(0.018, 0.003, sz * 0.024),
        new THREE.Vector3(0.002, 0.001, sz * 0.022),
      ]);
      addHeadPart(new THREE.TubeGeometry(whiskerCurve, 14, 0.0013, 5, false), new THREE.Matrix4(), 'sculptedTrim');

      // Cheekbone flame-mane tufts
      for (let m = 0; m < 3; m++) {
        addHeadPart(
          createDragonFinPlate(0.012, 0.0065, 0.0018),
          M(-0.004 - m * 0.005, 0.004 + m * 0.001, sz * (0.009 + m * 0.0015), sz * 0.55, sz * 0.35, 0.4),
        );
      }
    }
  }

  // --- 2C. TWO SCULPTED 3D FOUR-CLAWED DRAGON LIMBS GRIPPING THE SLEEVE ---
  for (const [limbT, limbSide] of [[0.72, 1], [0.34, -1]] as const) {
    const lPos = dragonCurve.getPointAt(limbT);
    const lTan = dragonCurve.getTangentAt(limbT).normalize();
    const lOut = new THREE.Vector3(lPos.x, 0, lPos.z).normalize();
    lOut.addScaledVector(lTan, -lOut.dot(lTan)).normalize();
    const lSide = new THREE.Vector3().crossVectors(lTan, lOut).normalize().multiplyScalar(limbSide);

    const shoulder = lPos.clone().addScaledVector(lSide, 0.006);
    const elbow = shoulder.clone().addScaledVector(lSide, 0.014).addScaledVector(lTan, -0.008).addScaledVector(lOut, 0.004);
    const wrist = elbow.clone().addScaledVector(lSide, 0.011).addScaledVector(lTan, 0.014).addScaledVector(lOut, -0.005);
    // Project wrist snug onto sleeve surface
    const wristR = Math.hypot(wrist.x, wrist.z);
    if (wristR > 1e-4) {
      const targetR = 0.0415;
      wrist.x *= targetR / wristR;
      wrist.z *= targetR / wristR;
    }
    const legCurve = new THREE.CatmullRomCurve3([shoulder, elbow, wrist]);
    place('coiledDragon', new THREE.TubeGeometry(legCurve, 12, 0.0038, 7, false));

    // Four splayed golden dragon talons clutching the sleeve
    for (let c = 0; c < 4; c++) {
      const spread = (c - 1.5) * 0.48;
      const clawDir = lTan.clone().multiplyScalar(Math.cos(spread)).addScaledVector(lSide, Math.sin(spread)).normalize();
      const clawTip = wrist.clone().addScaledVector(clawDir, 0.011).addScaledVector(lOut, -0.002);
      const clawMid = wrist.clone().addScaledVector(clawDir, 0.006).addScaledVector(lOut, 0.0025);
      place(
        'sculptedTrim',
        new THREE.TubeGeometry(new THREE.CatmullRomCurve3([wrist, clawMid, clawTip]), 6, 0.0014, 5, false),
      );
    }
  }

  // =========================================================================
  // 3. TRANSITION BEADED COLLAR & STEPPED MOLDING RING (y = 0.638 -> 0.665 m)
  // =========================================================================
  place(
    'sculptedTrim',
    sculptedLathe(
      [
        [0.0255, 0.638],
        [0.0365, 0.641],
        [0.0408, 0.648],
        [0.0412, 0.656],
        [0.0385, 0.662],
        [0.0355, 0.665],
      ],
      48,
      2.0,
      0.45,
    ),
  );
  // 24 crisp golden pearl beads encircling the sleeve-to-arch transition collar
  for (let i = 0; i < 24; i++) {
    const a = (i / 24) * Math.PI * 2;
    place(
      'sculptedTrim',
      new THREE.SphereGeometry(0.0034, 8, 6),
      M(Math.cos(a) * 0.0408, 0.652, Math.sin(a) * 0.0408),
    );
  }

  // =========================================================================
  // 4. OPENWORK FLARED DRAGON-ARCH GUARD WAIST (y = 0.505 -> 0.640 m, 0.135 m)
  // =========================================================================
  // 4A. Recessed 12-flute dark antique bronze inner core (visible through the open arches!)
  const coreGeo = sculptedLathe(
    [
      [0.0265, 0.503],
      [0.0235, 0.515],
      [0.0218, 0.550],
      [0.0216, 0.595],
      [0.0235, 0.628],
      [0.0265, 0.641],
    ],
    36,
    1.5,
    1.0,
  );
  place('darkBronzeCore', coreGeo, undefined, () => 0.42);
  // 12 vertical crisp dark-bronze flutes along the recessed inner core
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    place(
      'darkBronzeCore',
      new THREE.CylinderGeometry(0.0024, 0.0026, 0.132, 6),
      M(Math.cos(a) * 0.0222, 0.572, Math.sin(a) * 0.0222),
      () => 0.52,
    );
  }

  // 4B. FOUR SYMMETRIC SCULPTED FLARED 3D DRAGON-FIN GUARD ARCHES (iconic silhouette in Image #1!)
  // Broad sculpted antique-gold dragon-fin flanges with integrated recurved volute ends & sleek nested dorsal studs!
  const archCount = 4;
  for (let i = 0; i < archCount; i++) {
    const a = (i / archCount) * Math.PI * 2 + Math.PI * 0.25;
    const c = Math.cos(a);
    const s = Math.sin(a);
    const ptAt = (r: number, y: number) => new THREE.Vector3(c * r, y, s * r);

    // Sculpted S-curve arch with smooth integrated upper volute curl, muscular outward belly (r=0.054m), and lower claw foot!
    const archCurve = new THREE.CatmullRomCurve3([
      ptAt(0.028, 0.638), // anchored cleanly into upper collar
      ptAt(0.044, 0.629), // broad upper shoulder flare
      ptAt(0.047, 0.614), // recurved upper dragon-fin lip
      ptAt(0.038, 0.593), // graceful sculpted waist pinch
      ptAt(0.050, 0.562), // outward dragon-arch swell
      ptAt(0.054, 0.534), // maximum dramatic openwork flare (crisp dark shadow window behind!)
      ptAt(0.046, 0.514), // lower recurved hook
      ptAt(0.033, 0.506), // anchored seamlessly into lotus crown ring
    ]);

    place(
      'sculptedTrim',
      beveledArchRib(
        archCurve,
        a,
        40,
        (t) => 0.0072 + 0.0042 * Math.sin(t * Math.PI),
        (t) => 0.0076 + 0.0044 * Math.sin(Math.pow(t, 0.85) * Math.PI),
      ),
    );

    // Integrated sculpted solid volute bosses at the upper & lower shoulder curves (blended into arch cheeks)
    place(
      'sculptedTrim',
      new THREE.SphereGeometry(0.0068, 10, 8),
      M(c * 0.044, 0.618, s * 0.044, 0, -a, 0, 0.9, 1.25, 0.9),
    );
    place(
      'sculptedTrim',
      new THREE.SphereGeometry(0.0060, 10, 8),
      M(c * 0.044, 0.515, s * 0.044, 0, -a, 0, 0.9, 1.15, 0.9),
    );

    // 9 SLEEK INTEGRATED GOLDEN DORSAL STUDS nested halfway along the outer arch crest (exact Image #1 silhouette!)
    const studCount = 9;
    for (let k = 0; k < studCount; k++) {
      const t = 0.18 + (k / (studCount - 1)) * 0.68;
      const sp = archCurve.getPointAt(t);
      const depth = 0.0076 + 0.0044 * Math.sin(Math.pow(t, 0.85) * Math.PI);
      const studPos = sp.clone().add(new THREE.Vector3(c * (depth * 0.72), 0, s * (depth * 0.72)));
      const studR = 0.0022 + 0.0009 * Math.sin(t * Math.PI);
      place(
        'sculptedTrim',
        new THREE.SphereGeometry(studR, 8, 6),
        M(studPos.x, studPos.y, studPos.z, 0, 0, 0, 1.0, 1.15, 1.0),
        () => 1.0,
      );
    }
  }

  // =========================================================================
  // 5. SCULPTED 3D LOTUS-PETAL CROWN RING (y = 0.470 -> 0.506 m)
  // =========================================================================
  // Inner stepped lotus collar core
  place(
    'sculptedTrim',
    sculptedLathe(
      [
        [0.0335, 0.468],
        [0.0378, 0.478],
        [0.0385, 0.494],
        [0.0350, 0.504],
        [0.0265, 0.506],
      ],
      40,
      2.0,
      0.4,
    ),
    undefined,
    () => 0.48,
  );
  // 12 individual sculpted 3D cupped overlapping lotus petals (仰莲瓣) radiating around the ring!
  const petalCount = 12;
  for (let i = 0; i < petalCount; i++) {
    const a = (i / petalCount) * Math.PI * 2;
    const petal = createCuppedLotusPetal(0.0225, 0.038, 0.0072, 0.0045);
    // Point petal outward along radial angle `a` (local +Z faces outward when rotated ry = PI/2 - a)
    place(
      'sculptedTrim',
      petal,
      M(Math.cos(a) * 0.0358, 0.470, Math.sin(a) * 0.0358, -0.14, Math.PI / 2 - a, 0),
    );
  }

  // =========================================================================
  // 6. BULBOUS AUSPICIOUS CLOUD-SCROLL MEDALLION DRUM (y = 0.408 -> 0.470 m)
  // =========================================================================
  place(
    'sleeveRelief',
    sculptedLathe(
      [
        [0.0315, 0.408],
        [0.0362, 0.417],
        [0.0412, 0.434],
        [0.0416, 0.448],
        [0.0384, 0.462],
        [0.0340, 0.470],
      ],
      48,
      2.0,
      0.95,
    ),
  );
  // 8 sculpted 3D protruding ruyi cloud bosses wrapping the bulbous drum equator
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2 + 0.18;
    place('sleeveRelief', createCylinderCloudBoss(0.0405, 0.440, a, 0.0155, i % 2 === 0 ? 1 : -1, 0.0042));
  }

  // =========================================================================
  // 7. FLAME-BUD WAIST + FLARED SPIRAL RIM + FLUTED FERRULE CUFF (y = 0.356 -> 0.408 m)
  // =========================================================================
  // Recessed dark waist + flared spiral rim + concave fluted cuff tapering down to central shaft
  place(
    'sculptedTrim',
    sculptedLathe(
      [
        [0.0248, 0.356], // meets iron-bronze central shaft cleanly
        [0.0278, 0.360], // lower cuff bead
        [0.0282, 0.367],
        [0.0268, 0.371], // concave fluted waist start
        [0.0298, 0.382],
        [0.0378, 0.391], // flared spiral-carved rim collar (iconic ring at bottom of Image #1!)
        [0.0405, 0.396],
        [0.0398, 0.401],
        [0.0322, 0.404], // undercut groove below cloud drum
        [0.0315, 0.408],
      ],
      48,
      2.0,
      0.85,
    ),
  );

  // 8 sculpted golden flame/claw bud bosses protruding around the waist groove (y = 0.405)
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    place(
      'sculptedTrim',
      new THREE.SphereGeometry(0.0045, 8, 6),
      M(Math.cos(a) * 0.0348, 0.406, Math.sin(a) * 0.0348, 0, -a, 0.3, 1.3, 1.15, 0.85),
    );
  }

  // 16 crisp 3D raised golden-bronze vertical flute ribs curving down the concave cuff (y = 0.362 -> 0.393)
  const fluteRibs = 16;
  for (let i = 0; i < fluteRibs; i++) {
    const a = (i / fluteRibs) * Math.PI * 2;
    const c = Math.cos(a);
    const s = Math.sin(a);
    const ribCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(c * 0.0275, 0.363, s * 0.0275),
      new THREE.Vector3(c * 0.0282, 0.374, s * 0.0282),
      new THREE.Vector3(c * 0.0322, 0.384, s * 0.0322),
      new THREE.Vector3(c * 0.0385, 0.393, s * 0.0385),
    ]);
    place('sculptedTrim', new THREE.TubeGeometry(ribCurve, 10, 0.0023, 6, false));
  }

  // 20 pearl beads around the lower ferrule lip meeting the dark iron shaft (y = 0.362)
  for (let i = 0; i < 20; i++) {
    const a = (i / 20) * Math.PI * 2;
    place(
      'sculptedTrim',
      new THREE.SphereGeometry(0.0026, 7, 5),
      M(Math.cos(a) * 0.0284, 0.362, Math.sin(a) * 0.0284),
    );
  }
}

// ---------------------------------------------------------------------------
// Public Factory: createRuyiJingubang
// ---------------------------------------------------------------------------

export function createRuyiJingubang(materials?: Partial<JingubangMaterials>): THREE.Group {
  const sb = new SlotBuilder();

  // Build symmetric top (+Y) and bottom (-Y) ornate golden dragon & arch assemblies
  buildOrnateEndAssembly(sb, 1);
  buildOrnateEndAssembly(sb, -1);

  // Build central dark patinated iron-bronze grip shaft (y = -0.358 -> +0.358 m, length 0.716 m)
  // Slight organic hand-forged entasis swell at center + contact darkening near the golden ferrules
  const shaftGeo = sculptedLathe(
    [
      [0.0246, -0.358],
      [0.0243, -0.320],
      [0.0248, -0.160],
      [0.0252, 0.0],
      [0.0248, 0.160],
      [0.0243, 0.320],
      [0.0246, 0.358],
    ],
    48,
    1.0,
    1.0,
  );
  sb.add('ironShaft', shaftGeo, _m.identity(), (pos) => {
    // Contact occlusion shadow tucked right beside the upper & lower golden ferrule collars
    const distFromEnd = 0.358 - Math.abs(pos.y);
    return 0.42 + 0.58 * THREE.MathUtils.smoothstep(distFromEnd, 0.0, 0.042);
  });

  return sb.build(materials);
}
