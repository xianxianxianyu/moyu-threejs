import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { bakeOcc, ensureContactOcclusion } from '@/runtime';
import {
  createPlantainFanMaterials,
  type PlantainFanMaterialSet,
} from '@/materials/wukong7r/plantainFanMaterials';

export interface PlantainFanOptions {
  /** Display tilt around Z in radians (default -0.42 rad ≈ -24° clockwise, matching official hero angle). */
  displayTiltZ?: number;
  /** Optional pre-created material set to share across instances. */
  materials?: PlantainFanMaterialSet;
}

export interface PlantainFanAsset {
  root: THREE.Group;
  materials: PlantainFanMaterialSet;
  /** Pivot group for subtle charm/tassel motion. */
  charmsGroup: THREE.Group;
  /** Hero bounding dimensions in meters (local upright). */
  realDims: [number, number, number];
  /** Total triangle count across all sub-meshes. */
  triangleCount: number;
  dispose(): void;
}

// ---- Blade Parametric Silhouette & 3D Camber (matched to 芭蕉扇 official reference) ----
const BLADE_Y_MIN = 0.010;
const BLADE_Y_MAX = 0.405;
const BLADE_HEIGHT = BLADE_Y_MAX - BLADE_Y_MIN;

/**
 * Smooth C² waisted double-lobed / hourglass-lotus half-width profile for v in [0, 1].
 * Eliminates waist kinks while preserving the lush upper ruyi-cloud shoulders,
 * open crystal waist window, and graceful lower filigree lobe.
 */
function fanHalfWidth(v: number): number {
  const t = THREE.MathUtils.clamp(v, 0, 1);
  // Smooth bell envelope at base and crown
  const endMask = Math.pow(Math.sin(t * Math.PI), 0.52);
  // Smooth waisted-hourglass modulation (two rich lobes peaking at t=0.22 and t=0.80, gentle waist at t=0.50)
  const lowerLobe = 0.072 * Math.exp(-Math.pow((t - 0.21) / 0.19, 2));
  const upperLobe = 0.104 * Math.exp(-Math.pow((t - 0.80) / 0.20, 2));
  const waistDip = -0.024 * Math.exp(-Math.pow((t - 0.50) / 0.14, 2));
  const baseWidth = 0.096 + lowerLobe + upperLobe + waistDip;
  // Subtle baroque cloud-scroll edge undulation
  const scallop = 1 + 0.022 * Math.sin(t * Math.PI * 8.0);
  return Math.max(0.016, baseWidth * endMask * scallop);
}

/**
 * Gentle organic 3D surface camber z(u, v) where u in [-1, 1], v in [0, 1].
 */
function fanCamberZ(u: number, v: number): number {
  const cup = -0.0105 * (1 - u * u) * Math.sin(THREE.MathUtils.clamp(v, 0, 1) * Math.PI);
  const sWave = 0.0045 * Math.sin((v - 0.35) * Math.PI * 1.45);
  const edgeCurl = 0.0028 * Math.pow(Math.abs(u), 2.4) * Math.sin(v * Math.PI);
  return cup + sWave + edgeCurl;
}

function bladePoint(u: number, v: number, zOffset = 0): THREE.Vector3 {
  const y = BLADE_Y_MIN + v * BLADE_HEIGHT;
  const x = u * fanHalfWidth(v);
  const z = fanCamberZ(u, v) + zOffset;
  return new THREE.Vector3(x, y, z);
}

// ---- Geometry Helpers ----

function normalizeGeo(
  raw: THREE.BufferGeometry,
  occFn?: (x: number, y: number, z: number, nx: number, ny: number, nz: number) => number,
): THREE.BufferGeometry {
  const g = raw.index ? raw.toNonIndexed() : raw.clone();
  if (!g.getAttribute('normal')) g.computeVertexNormals();
  const pos = g.getAttribute('position') as THREE.BufferAttribute;
  if (!g.getAttribute('uv')) {
    const uvs = new Float32Array(pos.count * 2);
    for (let i = 0; i < pos.count; i++) {
      uvs[i * 2] = pos.getX(i) * 4 + 0.5;
      uvs[i * 2 + 1] = pos.getY(i) * 4 + 0.5;
    }
    g.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  }
  ensureContactOcclusion(g);
  if (occFn) {
    const nrm = g.getAttribute('normal') as THREE.BufferAttribute;
    const occ = g.getAttribute('aOcc') as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) {
      occ.setX(
        i,
        THREE.MathUtils.clamp(
          occFn(pos.getX(i), pos.getY(i), pos.getZ(i), nrm.getX(i), nrm.getY(i), nrm.getZ(i)),
          0.12,
          1.0,
        ),
      );
    }
    occ.needsUpdate = true;
  }
  for (const key of Object.keys(g.attributes)) {
    if (key !== 'position' && key !== 'normal' && key !== 'uv' && key !== 'aOcc') {
      g.deleteAttribute(key);
    }
  }
  return g;
}

/**
 * Builds a sculpted variable-radius, fluted/beveled 3D ribbon/scroll tube along a curve.
 */
function buildSculptedTube(
  curve: THREE.Curve<THREE.Vector3>,
  tubularSegments: number,
  radialSegments: number,
  radiusFn: (t: number) => number,
  opts: {
    aspectZ?: number;
    fluteCount?: number;
    fluteAmp?: number;
    beadingFreq?: number;
    beadingAmp?: number;
    occBase?: number;
  } = {},
): THREE.BufferGeometry {
  const aspectZ = opts.aspectZ ?? 0.68;
  const fluteCount = opts.fluteCount ?? 0;
  const fluteAmp = opts.fluteAmp ?? 0;
  const beadFreq = opts.beadingFreq ?? 0;
  const beadAmp = opts.beadingAmp ?? 0;
  const occBase = opts.occBase ?? 0.80;

  const frames = curve.computeFrenetFrames(tubularSegments, false);
  const ringVerts = radialSegments + 1;
  const vertCount = (tubularSegments + 1) * ringVerts;

  const positions = new Float32Array(vertCount * 3);
  const uvs = new Float32Array(vertCount * 2);
  const occs = new Float32Array(vertCount);
  const indices: number[] = [];

  const P = new THREE.Vector3();
  const N = new THREE.Vector3();
  const B = new THREE.Vector3();
  const V = new THREE.Vector3();
  const refZ = new THREE.Vector3(0, 0, 1);

  for (let i = 0; i <= tubularSegments; i++) {
    const t = i / tubularSegments;
    curve.getPointAt(t, P);
    const tangent = frames.tangents[i];

    N.crossVectors(tangent, refZ);
    if (N.lengthSq() < 1e-4) {
      N.copy(frames.normals[i]);
      B.copy(frames.binormals[i]);
    } else {
      N.normalize();
      B.crossVectors(N, tangent).normalize();
    }

    let rBase = Math.max(0.00035, radiusFn(t));
    if (beadFreq > 0 && beadAmp > 0) {
      rBase *= 1 + beadAmp * Math.sin(t * Math.PI * 2 * beadFreq);
    }

    for (let j = 0; j <= radialSegments; j++) {
      const a = (j / radialSegments) * Math.PI * 2;
      const flute = fluteCount > 0 ? 1 + fluteAmp * Math.cos(a * fluteCount) : 1;
      const rx = rBase * flute;
      const rz = rBase * aspectZ * flute;
      const ca = Math.cos(a);
      const sa = Math.sin(a);

      V.copy(P).addScaledVector(N, ca * rx).addScaledVector(B, sa * rz);

      const idx = i * ringVerts + j;
      positions[idx * 3] = V.x;
      positions[idx * 3 + 1] = V.y;
      positions[idx * 3 + 2] = V.z;
      uvs[idx * 2] = t;
      uvs[idx * 2 + 1] = j / radialSegments;
      const ridgeBoost = Math.abs(sa) * 0.22;
      occs[idx] = THREE.MathUtils.clamp(occBase + ridgeBoost - (1 - flute) * 0.9, 0.20, 1.0);
    }
  }

  for (let i = 0; i < tubularSegments; i++) {
    for (let j = 0; j < radialSegments; j++) {
      const a = i * ringVerts + j;
      const b = (i + 1) * ringVerts + j;
      const c = (i + 1) * ringVerts + (j + 1);
      const d = i * ringVerts + (j + 1);
      indices.push(a, b, d, b, c, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setAttribute('aOcc', new THREE.BufferAttribute(occs, 1));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return normalizeGeo(geo);
}

/**
 * Generates an organic 3D ruyi-cloud spiral volute with chased bevel rib across the cambered fan surface.
 */
function buildCloudVolute(opts: {
  cx: number;
  cy: number;
  startR: number;
  endR: number;
  turns: number;
  startAngle: number;
  chirality: 1 | -1;
  maxThickness: number;
  zOffset?: number;
  segments?: number;
  aspectZ?: number;
  occBase?: number;
}): THREE.BufferGeometry {
  const segs = opts.segments ?? 28;
  const pts: THREE.Vector3[] = [];
  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    const angle = opts.startAngle + opts.chirality * t * opts.turns * Math.PI * 2;
    const r = THREE.MathUtils.lerp(opts.startR, opts.endR, Math.pow(t, 0.84));
    const x = opts.cx + Math.cos(angle) * r;
    const y = opts.cy + Math.sin(angle) * r;
    const v = THREE.MathUtils.clamp((y - BLADE_Y_MIN) / BLADE_HEIGHT, 0, 1);
    const hw = fanHalfWidth(v);
    const u = THREE.MathUtils.clamp(x / Math.max(hw, 0.02), -1, 1);
    const curlLift = Math.sin(t * Math.PI) * 0.0024;
    const z = fanCamberZ(u, v) + (opts.zOffset ?? 0) + curlLift;
    pts.push(new THREE.Vector3(x, y, z));
  }
  const curve = new THREE.CatmullRomCurve3(pts);
  return buildSculptedTube(
    curve,
    segs,
    8,
    (t) => opts.maxThickness * (0.30 + 0.82 * Math.sin(Math.pow(t, 0.72) * Math.PI)),
    {
      aspectZ: opts.aspectZ ?? 0.65,
      fluteCount: 3,
      fluteAmp: 0.16,
      beadingFreq: 10,
      beadingAmp: 0.06,
      occBase: opts.occBase ?? 0.72,
    },
  );
}

/**
 * Builds a deeply sculpted, ribbed 3D pointed lotus petal with dorsal ridge & overlapping cup.
 */
function buildLotusPetal(opts: {
  length: number;
  width: number;
  thickness: number;
  cupDepth: number;
  tipCurl: number;
  segsU?: number;
  segsV?: number;
}): THREE.BufferGeometry {
  const su = opts.segsU ?? 10;
  const sv = opts.segsV ?? 14;
  const positions: number[] = [];
  const uvs: number[] = [];
  const occs: number[] = [];
  const indices: number[] = [];

  const ring = (v: number, side: 1 | -1) => {
    const wEnv = Math.sin(Math.pow(v, 0.66) * Math.PI) * (1 - 0.12 * v);
    const halfW = opts.width * 0.5 * wEnv;
    const y = v * opts.length;
    const curlZ = -opts.cupDepth * Math.sin(v * Math.PI) + opts.tipCurl * Math.pow(v, 2.3);
    const thickEnv = opts.thickness * Math.sin(Math.pow(v, 0.52) * Math.PI);

    for (let iu = 0; iu <= su; iu++) {
      const u = (iu / su) * 2 - 1;
      const x = u * halfW;
      // Sculpted central dorsal keel + twin subtle side veins on outer face
      const keel = Math.exp(-u * u * 12.0) * thickEnv * 0.65;
      const sideRibs = Math.exp(-Math.pow(Math.abs(u) - 0.48, 2) * 26.0) * thickEnv * 0.25;
      const body = Math.sqrt(Math.max(0, 1 - u * u)) * thickEnv * 0.52;
      const cupX = (1 - u * u) * opts.cupDepth * 0.28;
      const z = curlZ - cupX + side * (body + (side > 0 ? keel + sideRibs : 0));
      positions.push(x, y, z);
      uvs.push((u + 1) * 0.5, v);
      // Deep base crease occlusion + raised luminous dorsal rib
      const baseOcc = THREE.MathUtils.smoothstep(v, 0.0, 0.32);
      const groove = Math.abs(u) > 0.15 && Math.abs(u) < 0.72 ? -0.14 : 0.14;
      const ridgeOcc = side > 0 ? groove : -0.18;
      occs.push(THREE.MathUtils.clamp(0.36 + baseOcc * 0.52 + ridgeOcc, 0.18, 1.0));
    }
  };

  for (let iv = 0; iv <= sv; iv++) ring(iv / sv, 1);
  const stride = su + 1;
  const frontCount = (sv + 1) * stride;
  for (let iv = 0; iv < sv; iv++) {
    for (let iu = 0; iu < su; iu++) {
      const a = iv * stride + iu;
      const b = (iv + 1) * stride + iu;
      const c = (iv + 1) * stride + (iu + 1);
      const d = iv * stride + (iu + 1);
      indices.push(a, d, b, b, d, c);
    }
  }
  for (let iv = 0; iv <= sv; iv++) ring(iv / sv, -1);
  for (let iv = 0; iv < sv; iv++) {
    for (let iu = 0; iu < su; iu++) {
      const a = frontCount + iv * stride + iu;
      const b = frontCount + (iv + 1) * stride + iu;
      const c = frontCount + (iv + 1) * stride + (iu + 1);
      const d = frontCount + iv * stride + (iu + 1);
      indices.push(a, b, d, b, c, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setAttribute('aOcc', new THREE.Float32BufferAttribute(occs, 1));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return normalizeGeo(geo);
}

function mirrorX(geo: THREE.BufferGeometry): THREE.BufferGeometry {
  const m = geo.clone();
  const pos = m.getAttribute('position') as THREE.BufferAttribute;
  const nrm = m.getAttribute('normal') as THREE.BufferAttribute;
  const uv = m.getAttribute('uv') as THREE.BufferAttribute;
  const occ = m.getAttribute('aOcc') as THREE.BufferAttribute;

  for (let i = 0; i < pos.count; i++) {
    pos.setX(i, -pos.getX(i));
    nrm.setX(i, -nrm.getX(i));
  }
  for (let i = 0; i < pos.count; i += 3) {
    const i1 = i + 1;
    const i2 = i + 2;
    for (const attr of [pos, nrm]) {
      const x1 = attr.getX(i1), y1 = attr.getY(i1), z1 = attr.getZ(i1);
      attr.setXYZ(i1, attr.getX(i2), attr.getY(i2), attr.getZ(i2));
      attr.setXYZ(i2, x1, y1, z1);
    }
    const u1 = uv.getX(i1), v1 = uv.getY(i1);
    uv.setXY(i1, uv.getX(i2), uv.getY(i2));
    uv.setXY(i2, u1, v1);
    const o1 = occ.getX(i1);
    occ.setX(i1, occ.getX(i2));
    occ.setX(i2, o1);
  }
  pos.needsUpdate = true;
  nrm.needsUpdate = true;
  uv.needsUpdate = true;
  occ.needsUpdate = true;
  return m;
}

function buildLeafMembraneGeometry(): THREE.BufferGeometry {
  const segU = 44;
  const segV = 64;
  const vertCount = (segU + 1) * (segV + 1);
  const positions = new Float32Array(vertCount * 3);
  const uvs = new Float32Array(vertCount * 2);
  const indices: number[] = [];

  for (let iv = 0; iv <= segV; iv++) {
    const v = iv / segV;
    const y = BLADE_Y_MIN + v * BLADE_HEIGHT;
    const hw = fanHalfWidth(v) * 0.965;
    for (let iu = 0; iu <= segU; iu++) {
      const uNorm = iu / segU;
      const u = uNorm * 2 - 1;
      const x = u * hw;
      const leafRipple = 0.00075 * Math.sin(v * 26 - Math.abs(u) * 11) * (1 - u * u) * Math.sin(v * Math.PI);
      const z = fanCamberZ(u, v) + leafRipple;
      const idx = iv * (segU + 1) + iu;
      positions[idx * 3] = x;
      positions[idx * 3 + 1] = y;
      positions[idx * 3 + 2] = z;
      uvs[idx * 2] = uNorm;
      uvs[idx * 2 + 1] = v;
    }
  }

  for (let iv = 0; iv < segV; iv++) {
    for (let iu = 0; iu < segU; iu++) {
      const a = iv * (segU + 1) + iu;
      const b = (iv + 1) * (segU + 1) + iu;
      const c = (iv + 1) * (segU + 1) + (iu + 1);
      const d = iv * (segU + 1) + (iu + 1);
      indices.push(a, d, b, b, d, c);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * L2 Modular Hero Asset Factory: 芭蕉扇 (Plantain Fan — Black Myth: Wukong).
 * Multi-layered chased silver filigree + deeply sculpted overlapping lotus-pod collar +
 * Q3 iridescent veined crystal membrane + gnarled silver-bronze stem + gravity-aligned chains & tassel.
 */
export function createPlantainFan(opts: PlantainFanOptions = {}): PlantainFanAsset {
  const materials = opts.materials ?? createPlantainFanMaterials();
  const displayTiltZ = opts.displayTiltZ ?? -0.42;

  const localDown = new THREE.Vector3(-Math.sin(displayTiltZ), -Math.cos(displayTiltZ), 0).normalize();
  const charmDirLeft = new THREE.Vector3(localDown.x - 0.56, localDown.y - 0.14, 0.04).normalize();

  const root = new THREE.Group();
  root.name = 'wukong7r/plantainFan';

  const silverGeos: THREE.BufferGeometry[] = [];
  const darkSilverGeos: THREE.BufferGeometry[] = [];
  const stemGeos: THREE.BufferGeometry[] = [];
  const gildedGeos: THREE.BufferGeometry[] = [];
  const ivoryGeos: THREE.BufferGeometry[] = [];
  const silkGeos: THREE.BufferGeometry[] = [];

  interface GemPlacement { pos: THREE.Vector3; normal: THREE.Vector3; scale: [number, number, number]; bezel?: boolean }
  const emeraldGems: GemPlacement[] = [];
  const pearlGems: GemPlacement[] = [];

  const pushSym = (geo: THREE.BufferGeometry, target = silverGeos) => {
    target.push(geo);
    target.push(mirrorX(geo));
  };

  // ============================================================================
  // 1. WAISTED DOUBLE-LOBED ORNATE PIERCED SILVER CLOUD-SCROLL BORDER FRAME
  // ============================================================================
  {
    const outerPts: THREE.Vector3[] = [];
    const innerPts: THREE.Vector3[] = [];
    const N = 64;
    for (let i = 0; i <= N; i++) {
      const v = i / N;
      const pOut = bladePoint(1.0, v, 0);
      pOut.x += 0.0032 * Math.sin(v * Math.PI * 6.0);
      outerPts.push(pOut);

      const pIn = bladePoint(0.90, Math.max(0.03, Math.min(0.97, v)), 0.0012);
      innerPts.push(pIn);
    }
    const outerCurve = new THREE.CatmullRomCurve3(outerPts);
    const innerCurve = new THREE.CatmullRomCurve3(innerPts);

    // Chased outer sculpted silver contour rail (rich flattened-bevel baroque profile)
    pushSym(
      buildSculptedTube(
        outerCurve,
        80,
        10,
        (t) => 0.0056 + 0.0018 * Math.sin(t * Math.PI * 4.0) + 0.0012 * Math.sin(t * Math.PI),
        { aspectZ: 0.78, fluteCount: 4, fluteAmp: 0.14, beadingFreq: 32, beadingAmp: 0.08, occBase: 0.84 },
      ),
    );
    // Dark oxidized backing rim directly behind outer rail for deep relief contrast
    pushSym(
      buildSculptedTube(
        innerCurve,
        64,
        8,
        (t) => 0.0032 + 0.0009 * Math.sin(t * Math.PI),
        { aspectZ: 0.72, occBase: 0.52 },
      ),
      darkSilverGeos,
    );

    // Interlocking lacy scroll bridges along waist & shoulder margins
    for (let i = 0; i < 13; i++) {
      const v = 0.07 + (i / 12) * 0.86;
      const p0 = bladePoint(0.88, v, 0.0015);
      const p1 = bladePoint(0.955, v + 0.022, 0.0034);
      const p2 = bladePoint(1.005, v - 0.012, 0.0005);
      pushSym(
        buildSculptedTube(new THREE.CatmullRomCurve3([p0, p1, p2]), 12, 6, (t) => 0.0024 * (0.42 + 0.62 * Math.sin(t * Math.PI)), {
          aspectZ: 0.72,
          occBase: 0.70,
        }),
      );
    }

    // ---- Upper Lush Cloud-Scroll Shoulder Ears (v = 0.66 .. 0.97) ----
    // Dense layered bright chased scrolls + recessed oxidized filigree backing curls (rich Tang openwork!)
    const upperFrontVolutes = [
      { cx: 0.100, cy: 0.344, startR: 0.038, endR: 0.005, turns: 1.50, startAngle: 0.25, chirality: 1 as const, maxThickness: 0.0052, zOffset: 0.0026 },
      { cx: 0.126, cy: 0.314, startR: 0.030, endR: 0.004, turns: 1.40, startAngle: -0.55, chirality: -1 as const, maxThickness: 0.0046, zOffset: 0.0020 },
      { cx: 0.072, cy: 0.369, startR: 0.029, endR: 0.004, turns: 1.35, startAngle: 1.25, chirality: -1 as const, maxThickness: 0.0048, zOffset: 0.0028 },
      { cx: 0.044, cy: 0.379, startR: 0.022, endR: 0.004, turns: 1.25, startAngle: 2.05, chirality: 1 as const, maxThickness: 0.0042, zOffset: 0.0024 },
      { cx: 0.106, cy: 0.284, startR: 0.025, endR: 0.004, turns: 1.25, startAngle: -1.30, chirality: 1 as const, maxThickness: 0.0040, zOffset: 0.0018 },
      { cx: 0.076, cy: 0.326, startR: 0.023, endR: 0.0035, turns: 1.30, startAngle: 0.85, chirality: -1 as const, maxThickness: 0.0038, zOffset: 0.0025 },
      { cx: 0.132, cy: 0.342, startR: 0.019, endR: 0.0035, turns: 1.20, startAngle: -0.1, chirality: 1 as const, maxThickness: 0.0036, zOffset: 0.0016 },
      // Rear sculptural parity
      { cx: 0.100, cy: 0.344, startR: 0.036, endR: 0.005, turns: 1.38, startAngle: 0.25, chirality: 1 as const, maxThickness: 0.0040, zOffset: -0.0028 },
      { cx: 0.072, cy: 0.369, startR: 0.026, endR: 0.004, turns: 1.25, startAngle: 1.25, chirality: -1 as const, maxThickness: 0.0036, zOffset: -0.0026 },
    ];
    for (const vSpec of upperFrontVolutes) pushSym(buildCloudVolute(vSpec), silverGeos);

    // Recessed oxidized dark-silver inner cloud filigree under-layer (gives authentic pierced-lace depth!)
    const upperUnderVolutes = [
      { cx: 0.092, cy: 0.352, startR: 0.032, endR: 0.006, turns: 1.25, startAngle: 0.9, chirality: -1 as const, maxThickness: 0.0044, zOffset: 0.0002, occBase: 0.42 },
      { cx: 0.118, cy: 0.324, startR: 0.024, endR: 0.005, turns: 1.15, startAngle: 0.1, chirality: 1 as const, maxThickness: 0.0040, zOffset: 0.0001, occBase: 0.40 },
      { cx: 0.064, cy: 0.356, startR: 0.022, endR: 0.004, turns: 1.20, startAngle: -0.7, chirality: 1 as const, maxThickness: 0.0038, zOffset: 0.0002, occBase: 0.42 },
    ];
    for (const vSpec of upperUnderVolutes) pushSym(buildCloudVolute(vSpec), darkSilverGeos);

    // Sweeping sculpted upper shoulder S-scroll arch linking cloud curls into the crown
    const upperArch = new THREE.CatmullRomCurve3([
      bladePoint(0.14, 0.94, 0.0032),
      bladePoint(0.46, 0.96, 0.0054),
      bladePoint(0.80, 0.89, 0.0044),
      bladePoint(0.95, 0.76, 0.0022),
      bladePoint(0.72, 0.67, 0.0032),
    ]);
    pushSym(
      buildSculptedTube(upperArch, 34, 8, (t) => 0.0048 * (0.48 + 0.56 * Math.sin(t * Math.PI)), {
        aspectZ: 0.74,
        fluteCount: 3,
        fluteAmp: 0.16,
        occBase: 0.84,
      }),
    );

    // ---- Lower Scroll Shoulders & Pierced Lotus-Flame Filigree Apron (v = 0.04 .. 0.46) ----
    const lowerFrontVolutes = [
      { cx: 0.088, cy: 0.095, startR: 0.036, endR: 0.005, turns: 1.48, startAngle: -0.5, chirality: 1 as const, maxThickness: 0.0050, zOffset: 0.0024 },
      { cx: 0.062, cy: 0.056, startR: 0.028, endR: 0.004, turns: 1.38, startAngle: -1.8, chirality: -1 as const, maxThickness: 0.0046, zOffset: 0.0026 },
      { cx: 0.096, cy: 0.142, startR: 0.027, endR: 0.004, turns: 1.32, startAngle: 0.4, chirality: -1 as const, maxThickness: 0.0042, zOffset: 0.0022 },
      { cx: 0.058, cy: 0.132, startR: 0.025, endR: 0.004, turns: 1.28, startAngle: 1.4, chirality: 1 as const, maxThickness: 0.0042, zOffset: 0.0028 },
      { cx: 0.042, cy: 0.178, startR: 0.022, endR: 0.0035, turns: 1.24, startAngle: 0.9, chirality: -1 as const, maxThickness: 0.0038, zOffset: 0.0026 },
      { cx: 0.082, cy: 0.186, startR: 0.020, endR: 0.0035, turns: 1.18, startAngle: -0.8, chirality: 1 as const, maxThickness: 0.0035, zOffset: 0.0020 },
      { cx: 0.038, cy: 0.104, startR: 0.018, endR: 0.0035, turns: 1.18, startAngle: -1.1, chirality: 1 as const, maxThickness: 0.0036, zOffset: 0.0024 },
      // Rear sculptural parity
      { cx: 0.088, cy: 0.095, startR: 0.033, endR: 0.005, turns: 1.32, startAngle: -0.5, chirality: 1 as const, maxThickness: 0.0038, zOffset: -0.0026 },
      { cx: 0.058, cy: 0.132, startR: 0.023, endR: 0.004, turns: 1.18, startAngle: 1.4, chirality: 1 as const, maxThickness: 0.0034, zOffset: -0.0024 },
    ];
    for (const vSpec of lowerFrontVolutes) pushSym(buildCloudVolute(vSpec), silverGeos);

    // Dark oxidized under-layer curls in lower lotus apron
    const lowerUnderVolutes = [
      { cx: 0.078, cy: 0.108, startR: 0.030, endR: 0.006, turns: 1.22, startAngle: 0.4, chirality: -1 as const, maxThickness: 0.0042, zOffset: 0.0002, occBase: 0.42 },
      { cx: 0.054, cy: 0.148, startR: 0.022, endR: 0.005, turns: 1.15, startAngle: -0.6, chirality: 1 as const, maxThickness: 0.0038, zOffset: 0.0001, occBase: 0.40 },
    ];
    for (const vSpec of lowerUnderVolutes) pushSym(buildCloudVolute(vSpec), darkSilverGeos);

    // Rising sculpted silver lotus-flame arabesque horns ascending from lotus throat into lower membrane
    const flameHorn1 = new THREE.CatmullRomCurve3([
      bladePoint(0.16, 0.20, 0.0042),
      bladePoint(0.42, 0.27, 0.0058),
      bladePoint(0.54, 0.40, 0.0046),
      bladePoint(0.32, 0.48, 0.0034),
      bladePoint(0.20, 0.39, 0.0024),
    ]);
    pushSym(
      buildSculptedTube(flameHorn1, 30, 8, (t) => 0.0044 * Math.pow(Math.sin(t * Math.PI), 0.70), {
        aspectZ: 0.70,
        fluteCount: 3,
        fluteAmp: 0.16,
        occBase: 0.80,
      }),
    );

    const flameHorn2 = new THREE.CatmullRomCurve3([
      bladePoint(0.22, 0.16, 0.0036),
      bladePoint(0.68, 0.23, 0.0044),
      bladePoint(0.86, 0.36, 0.0028),
      bladePoint(0.64, 0.45, 0.0024),
    ]);
    pushSym(
      buildSculptedTube(flameHorn2, 24, 7, (t) => 0.0036 * Math.pow(Math.sin(t * Math.PI), 0.74), {
        aspectZ: 0.72,
        occBase: 0.76,
      }),
    );

    // Emerald-jade cabochon inlays nestled into the spiral scroll eyes
    const scrollGemCoords: [number, number, number][] = [
      [0.100, 0.344, 0.0046],
      [0.072, 0.369, 0.0040],
      [0.125, 0.314, 0.0036],
      [0.045, 0.379, 0.0034],
      [0.105, 0.284, 0.0032],
      [0.088, 0.095, 0.0042],
      [0.062, 0.056, 0.0036],
      [0.095, 0.142, 0.0034],
      [0.058, 0.132, 0.0036],
    ];
    for (const [gx, gy, r] of scrollGemCoords) {
      const v = THREE.MathUtils.clamp((gy - BLADE_Y_MIN) / BLADE_HEIGHT, 0, 1);
      const hw = fanHalfWidth(v);
      const u = THREE.MathUtils.clamp(gx / Math.max(hw, 0.02), -1, 1);
      const z = fanCamberZ(u, v);
      for (const sx of [1, -1] as const) {
        emeraldGems.push({
          pos: new THREE.Vector3(sx * gx, gy, z + 0.0044),
          normal: new THREE.Vector3(0, 0, 1),
          scale: [r, r * 1.15, r * 0.65],
          bezel: true,
        });
        emeraldGems.push({
          pos: new THREE.Vector3(sx * gx, gy, z - 0.0042),
          normal: new THREE.Vector3(0, 0, -1),
          scale: [r * 0.85, r, r * 0.55],
          bezel: true,
        });
      }
    }
  }

  // ============================================================================
  // 2. CENTRAL SCULPTED SILVER MIDRIB SPINE (Organically Chased — Zero Wireframe Grid)
  // ============================================================================
  {
    const spinePts: THREE.Vector3[] = [];
    for (let i = 0; i <= 30; i++) {
      const v = 0.20 + (i / 30) * 0.80;
      spinePts.push(bladePoint(0, v, 0));
    }
    const spineCurve = new THREE.CatmullRomCurve3(spinePts);
    silverGeos.push(
      buildSculptedTube(
        spineCurve,
        52,
        10,
        (t) => {
          const spindleBoss = 0.0076 * Math.exp(-Math.pow((t - 0.24) / 0.13, 2));
          const upperCollar = 0.0056 * Math.exp(-Math.pow((t - 0.86) / 0.12, 2));
          const base = 0.0036 + 0.0014 * (1 - t);
          return base + spindleBoss + upperCollar;
        },
        { aspectZ: 0.92, fluteCount: 6, fluteAmp: 0.15, occBase: 0.84 },
      ),
    );

    // Sculpted diamond-lotus relief petals hugging the lower-mid spindle boss
    for (const side of [1, -1] as const) {
      const spPetal = buildLotusPetal({
        length: 0.072,
        width: 0.024,
        thickness: 0.0058,
        cupDepth: 0.0032,
        tipCurl: 0.0022,
      });
      spPetal.rotateY(side > 0 ? 0 : Math.PI);
      spPetal.translate(0, 0.144, fanCamberZ(0, 0.42) + side * 0.0056);
      silverGeos.push(spPetal);
    }

    // 3 vertically stacked glowing emerald-jade cabochons on the upper midrib collar + 1 on spindle boss
    const midribGems: [number, number][] = [
      [0.376, 0.0050],
      [0.356, 0.0044],
      [0.338, 0.0036],
      [0.195, 0.0042],
    ];
    for (const [gy, gr] of midribGems) {
      const v = (gy - BLADE_Y_MIN) / BLADE_HEIGHT;
      const z = fanCamberZ(0, v);
      emeraldGems.push({
        pos: new THREE.Vector3(0, gy, z + 0.0074),
        normal: new THREE.Vector3(0, 0, 1),
        scale: [gr * 0.88, gr * 1.25, gr * 0.65],
        bezel: true,
      });
      emeraldGems.push({
        pos: new THREE.Vector3(0, gy, z - 0.0072),
        normal: new THREE.Vector3(0, 0, -1),
        scale: [gr * 0.82, gr * 1.15, gr * 0.60],
        bezel: true,
      });
    }
  }

  // ============================================================================
  // 3. CROWN LOTUS-BUD FINIAL + MANDORLA HALO + LUSH CURLED CLOUD CREST WINGS
  // ============================================================================
  {
    const crownBaseY = 0.398;
    const crownZ = fanCamberZ(0, 0.99);

    // Narrow dark inner bud core so overlapping ribbed lotus petals dominate the crown silhouette
    const budCore = normalizeGeo(
      new THREE.SphereGeometry(0.011, 14, 12).scale(0.85, 1.55, 0.80).translate(0, crownBaseY + 0.032, crownZ),
      (_x, y) => 0.35 + THREE.MathUtils.smoothstep(y, crownBaseY, crownBaseY + 0.055) * 0.45,
    );
    darkSilverGeos.push(budCore);

    // 8 deeply ribbed overlapping crown lotus petals
    const crownPetalCount = 8;
    for (let i = 0; i < crownPetalCount; i++) {
      const ang = (i / crownPetalCount) * Math.PI * 2;
      const petal = buildLotusPetal({
        length: 0.056,
        width: 0.024,
        thickness: 0.0048,
        cupDepth: 0.0095,
        tipCurl: -0.0065,
      });
      petal.translate(0, 0, 0.011);
      petal.rotateY(ang);
      petal.translate(0, crownBaseY + 0.005, crownZ);
      silverGeos.push(petal);
    }

    // Pointed mandorla crescent silver halo framing the crown lotus bud
    const haloPts: THREE.Vector3[] = [];
    for (let i = 0; i <= 22; i++) {
      const t = i / 22;
      const x = Math.sin(t * Math.PI) * 0.035 * (1 - 0.14 * t);
      const y = crownBaseY - 0.002 + t * 0.072;
      const z = crownZ + Math.sin(t * Math.PI) * 0.004;
      haloPts.push(new THREE.Vector3(x, y, z));
    }
    pushSym(
      buildSculptedTube(new THREE.CatmullRomCurve3(haloPts), 24, 8, (t) => 0.0040 * (0.45 + 0.65 * Math.sin(t * Math.PI)), {
        aspectZ: 0.78,
        fluteCount: 2,
        fluteAmp: 0.14,
        occBase: 0.86,
      }),
    );

    // Lush curled ruyi-cloud silver crest volutes hugging the crown shoulders (NO bare insect antennae!)
    pushSym(
      buildCloudVolute({
        cx: 0.046,
        cy: crownBaseY + 0.014,
        startR: 0.022,
        endR: 0.004,
        turns: 1.35,
        startAngle: 2.3,
        chirality: -1,
        maxThickness: 0.0038,
        zOffset: 0.002,
      }),
    );
    pushSym(
      buildCloudVolute({
        cx: 0.068,
        cy: crownBaseY + 0.002,
        startR: 0.017,
        endR: 0.0035,
        turns: 1.25,
        startAngle: 1.8,
        chirality: 1,
        maxThickness: 0.0034,
        zOffset: 0.001,
      }),
    );

    // Sculpted flanking lotus crest leaves on left & right of the crown
    const crestLeaf = buildLotusPetal({
      length: 0.038,
      width: 0.016,
      thickness: 0.0034,
      cupDepth: 0.004,
      tipCurl: 0.006,
    });
    crestLeaf.rotateZ(-0.92);
    crestLeaf.translate(0.026, crownBaseY + 0.018, crownZ + 0.002);
    pushSym(crestLeaf);

    for (const sx of [1, -1] as const) {
      emeraldGems.push({
        pos: new THREE.Vector3(sx * 0.022, crownBaseY + 0.004, crownZ + 0.008),
        normal: new THREE.Vector3(sx * 0.25, 0, 0.96).normalize(),
        scale: [0.0040, 0.0046, 0.0030],
        bezel: true,
      });
    }
  }

  // ============================================================================
  // 4. DEEPLY SCULPTED 3D LOTUS-POD THROAT COLLAR + EMERALD CABOCHON RING
  // ============================================================================
  {
    const throatY = 0.026;
    const throatZ = fanCamberZ(0, 0.05);

    // Narrow recessed dark oxidized inner core (petals completely swell & wrap the silhouette!)
    const podCore = normalizeGeo(
      new THREE.SphereGeometry(0.017, 16, 14).scale(0.92, 1.36, 0.92).translate(0, throatY + 0.036, throatZ),
      () => 0.22,
    );
    darkSilverGeos.push(podCore);

    // Upper chased neck collar ring joining lotus pod into central blade spine
    const neckRing = normalizeGeo(
      new THREE.TorusGeometry(0.0155, 0.0048, 10, 24).rotateX(Math.PI * 0.5).translate(0, throatY + 0.074, throatZ),
      () => 0.80,
    );
    silverGeos.push(neckRing);

    // Inner Tier: 10 tall upright pointed ribbed lotus petals cupping outward around the upper pod
    const podPetals = 10;
    for (let i = 0; i < podPetals; i++) {
      const ang = ((i + 0.5) / podPetals) * Math.PI * 2;
      const innerPetal = buildLotusPetal({
        length: 0.076,
        width: 0.025,
        thickness: 0.0056,
        cupDepth: -0.010, // bows OUTWARD into a lush lotus bud belly!
        tipCurl: -0.010,
      });
      innerPetal.translate(0, 0, 0.018);
      innerPetal.rotateY(ang);
      innerPetal.translate(0, throatY + 0.006, throatZ);
      silverGeos.push(innerPetal);
    }

    // Outer Tier: 10 prominent overlapping deeply-ribbed lotus petals forming the iconic bulbous pod!
    for (let i = 0; i < podPetals; i++) {
      const ang = (i / podPetals) * Math.PI * 2;
      const outerPetal = buildLotusPetal({
        length: 0.068,
        width: 0.028,
        thickness: 0.0064,
        cupDepth: -0.012, // bows OUTWARD so sculpted ribbed petals dominate the lotus throat!
        tipCurl: -0.009,
      });
      outerPetal.translate(0, 0, 0.022);
      outerPetal.rotateY(ang);
      outerPetal.translate(0, throatY + 0.002, throatZ);
      silverGeos.push(outerPetal);

      // Glowing emerald-jade cabochon inlaid cleanly ON the sculpted convex outer lotus petal!
      const gx = Math.sin(ang) * 0.0405;
      const gz = throatZ + Math.cos(ang) * 0.0405;
      const gy = throatY + 0.034;
      const nrm = new THREE.Vector3(Math.sin(ang), 0.14, Math.cos(ang)).normalize();
      emeraldGems.push({
        pos: new THREE.Vector3(gx, gy, gz),
        normal: nrm,
        scale: [0.0050, 0.0064, 0.0034],
        bezel: true,
      });
    }

    // Tier 3: 8 lower flaring calyx sepals framing the lotus pod base
    const calyxCount = 8;
    for (let i = 0; i < calyxCount; i++) {
      const ang = ((i + 0.5) / calyxCount) * Math.PI * 2;
      const sepal = buildLotusPetal({
        length: 0.044,
        width: 0.025,
        thickness: 0.0048,
        cupDepth: 0.007,
        tipCurl: 0.010,
      });
      sepal.rotateX(0.46);
      sepal.translate(0, 0, 0.023);
      sepal.rotateY(ang);
      sepal.translate(0, throatY - 0.004, throatZ);
      silverGeos.push(sepal);
    }

    // Inverted lower lotus calyx gripping the gnarled stem top
    const stemSocketCount = 6;
    for (let i = 0; i < stemSocketCount; i++) {
      const ang = (i / stemSocketCount) * Math.PI * 2;
      const leaf = buildLotusPetal({
        length: 0.034,
        width: 0.017,
        thickness: 0.0036,
        cupDepth: 0.005,
        tipCurl: 0.007,
      });
      leaf.rotateX(Math.PI - 0.28);
      leaf.translate(0, 0, 0.013);
      leaf.rotateY(ang);
      leaf.translate(0, throatY - 0.008, throatZ);
      silverGeos.push(leaf);
    }
    const baseBead = normalizeGeo(
      new THREE.TorusGeometry(0.0185, 0.0044, 10, 22).rotateX(Math.PI * 0.5).translate(0, throatY - 0.006, throatZ),
      () => 0.78,
    );
    silverGeos.push(baseBead);
  }

  // ============================================================================
  // 5. SLENDER GNARLED ANTIQUE SILVER-BRONZE STEM HANDLE + SPIRAL VINE TENDRIL
  // ============================================================================
  {
    const topZ = fanCamberZ(0, 0.05);
    const stemPts = [
      new THREE.Vector3(0.000, 0.012, topZ),
      new THREE.Vector3(-0.004, -0.048, topZ + 0.003),
      new THREE.Vector3(0.006, -0.106, topZ + 0.006),
      new THREE.Vector3(-0.007, -0.156, topZ + 0.002),
      new THREE.Vector3(0.004, -0.215, topZ - 0.003),
      new THREE.Vector3(-0.003, -0.268, topZ - 0.002),
      new THREE.Vector3(0.000, -0.320, topZ),
    ];
    const stemCurve = new THREE.CatmullRomCurve3(stemPts);
    stemGeos.push(
      buildSculptedTube(
        stemCurve,
        60,
        12,
        (t) => {
          const topFlare = 0.0044 * Math.exp(-Math.pow(t / 0.14, 2));
          const midKnot = 0.0058 * Math.exp(-Math.pow((t - 0.49) / 0.085, 2));
          const gnarl = 0.0012 * Math.sin(t * Math.PI * 13.0);
          return 0.0084 - t * 0.0022 + topFlare + midKnot + gnarl;
        },
        { aspectZ: 0.94, fluteCount: 6, fluteAmp: 0.18, occBase: 0.78 },
      ),
    );

    const nodeBud = buildLotusPetal({
      length: 0.058,
      width: 0.026,
      thickness: 0.0078,
      cupDepth: 0.006,
      tipCurl: -0.004,
    });
    nodeBud.rotateZ(0.18);
    nodeBud.translate(-0.008, -0.182, topZ + 0.005);
    stemGeos.push(nodeBud);

    // Graceful detached vine tendril looping off the right side of the upper handle
    const tendrilCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0.004, -0.015, topZ + 0.002),
      new THREE.Vector3(0.024, -0.052, topZ + 0.009),
      new THREE.Vector3(0.036, -0.104, topZ + 0.012),
      new THREE.Vector3(0.026, -0.148, topZ + 0.007),
      new THREE.Vector3(0.001, -0.178, topZ + 0.003),
    ]);
    stemGeos.push(
      buildSculptedTube(tendrilCurve, 34, 8, (t) => 0.0028 * (0.52 + 0.55 * Math.sin(t * Math.PI)), {
        aspectZ: 0.9,
        fluteCount: 3,
        fluteAmp: 0.12,
        occBase: 0.84,
      }),
    );

    // Fine spiraling vine accent wrapping lower half of handle
    const spiralPts: THREE.Vector3[] = [];
    for (let i = 0; i <= 28; i++) {
      const u = i / 28;
      const tStem = 0.52 + u * 0.36;
      const cp = stemCurve.getPointAt(tStem);
      const ang = u * Math.PI * 3.2;
      const rad = 0.0092 - u * 0.0018;
      spiralPts.push(new THREE.Vector3(cp.x + Math.cos(ang) * rad, cp.y, cp.z + Math.sin(ang) * rad));
    }
    stemGeos.push(
      buildSculptedTube(new THREE.CatmullRomCurve3(spiralPts), 28, 6, (t) => 0.0018 * (0.4 + 0.6 * Math.sin(t * Math.PI)), {
        aspectZ: 0.95,
        occBase: 0.80,
      }),
    );
  }

  // ============================================================================
  // 6. COILED GILDED WIRE WRAP + CARVED VAJRA / LOTUS POMMEL + RAW SILK TASSEL
  // ============================================================================
  const pommelTopY = -0.305;
  const pommelZ = fanCamberZ(0, 0.05);
  {
    const wireCyl = normalizeGeo(
      new THREE.CylinderGeometry(0.0082, 0.0096, 0.026, 18, 4).translate(0, pommelTopY - 0.011, pommelZ),
      (_x, y) => 0.54 + 0.38 * Math.sin(((y - (pommelTopY - 0.024)) / 0.026) * Math.PI),
    );
    gildedGeos.push(wireCyl);

    const bellCap = normalizeGeo(
      new THREE.CylinderGeometry(0.0092, 0.0175, 0.022, 18, 2).translate(0, pommelTopY - 0.033, pommelZ),
      () => 0.78,
    );
    silverGeos.push(bellCap);

    const vajraCore = normalizeGeo(
      new THREE.SphereGeometry(0.0125, 14, 12).scale(0.9, 1.45, 0.9).translate(0, pommelTopY - 0.062, pommelZ),
      () => 0.22,
    );
    darkSilverGeos.push(vajraCore);

    const prongCount = 6;
    for (let i = 0; i < prongCount; i++) {
      const ang = (i / prongCount) * Math.PI * 2;
      const ca = Math.cos(ang);
      const sa = Math.sin(ang);
      const prongCurve = new THREE.CatmullRomCurve3([
        new THREE.Vector3(ca * 0.014, pommelTopY - 0.042, pommelZ + sa * 0.014),
        new THREE.Vector3(ca * 0.0225, pommelTopY - 0.060, pommelZ + sa * 0.0225),
        new THREE.Vector3(ca * 0.015, pommelTopY - 0.078, pommelZ + sa * 0.015),
        new THREE.Vector3(ca * 0.005, pommelTopY - 0.088, pommelZ + sa * 0.005),
      ]);
      silverGeos.push(
        buildSculptedTube(prongCurve, 16, 7, (t) => 0.0036 * (0.55 + 0.55 * Math.sin(t * Math.PI)), {
          aspectZ: 0.9,
          occBase: 0.86,
        }),
      );
    }

    for (let i = 0; i < 4; i++) {
      const ang = (i / 4) * Math.PI * 2 + Math.PI * 0.25;
      emeraldGems.push({
        pos: new THREE.Vector3(Math.cos(ang) * 0.0215, pommelTopY - 0.061, pommelZ + Math.sin(ang) * 0.0215),
        normal: new THREE.Vector3(Math.cos(ang), 0, Math.sin(ang)),
        scale: [0.0036, 0.0044, 0.0026],
        bezel: true,
      });
    }

    const dropRing = normalizeGeo(
      new THREE.TorusGeometry(0.0068, 0.0022, 8, 16).translate(0, pommelTopY - 0.094, pommelZ),
      () => 0.82,
    );
    silverGeos.push(dropRing);

    // Fine Raw Silk Tassel (20 overlapping fine strands + bound silk knot collar)
    const tasselDir = new THREE.Vector3(-0.08, -1.0, 0.02).normalize();
    const tasselAnchor = new THREE.Vector3(0, pommelTopY - 0.096, pommelZ);
    const knotQuat = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, -1, 0), tasselDir);
    const silkKnot = new THREE.CylinderGeometry(0.0046, 0.0058, 0.014, 12);
    silkKnot.translate(0, -0.007, 0);
    silkKnot.applyQuaternion(knotQuat);
    silkKnot.translate(tasselAnchor.x, tasselAnchor.y, tasselAnchor.z);
    silkGeos.push(normalizeGeo(silkKnot, () => 0.72));

    const strandCount = 20;
    for (let s = 0; s < strandCount; s++) {
      const ringT = s < 7 ? 0.36 : 0.94;
      const ang = (s / strandCount) * Math.PI * 2 + (s % 2) * 0.28;
      const spread0 = 0.0036 * ringT;
      const spread1 = 0.0112 * ringT;
      const len = 0.084 + (s % 3) * 0.006;
      const p0 = tasselAnchor.clone().add(new THREE.Vector3(Math.cos(ang) * spread0, 0, Math.sin(ang) * spread0));
      const pMid = p0
        .clone()
        .addScaledVector(tasselDir, len * 0.52)
        .add(new THREE.Vector3(Math.cos(ang) * spread1 * 0.45, 0, Math.sin(ang) * spread1 * 0.45));
      const pEnd = p0
        .clone()
        .addScaledVector(tasselDir, len)
        .add(new THREE.Vector3(Math.cos(ang) * spread1, 0, Math.sin(ang) * spread1));
      silkGeos.push(
        buildSculptedTube(new THREE.CatmullRomCurve3([p0, pMid, pEnd]), 10, 5, (t) => 0.0020 * (1.0 - 0.30 * t), {
          aspectZ: 0.95,
          occBase: 0.55 + ringT * 0.34,
        }),
      );
    }

    const laceFin = buildLotusPetal({
      length: 0.032,
      width: 0.014,
      thickness: 0.0026,
      cupDepth: 0.003,
      tipCurl: 0.004,
    });
    laceFin.rotateX(Math.PI);
    laceFin.rotateZ(0.28);
    laceFin.translate(0.006, pommelTopY - 0.095, pommelZ + 0.003);
    silverGeos.push(laceFin);
  }

  // ============================================================================
  // 7. DANGLING SILVER CHAINS, HOOPS, IVORY TALISMAN RODS & THREADED JADE/PEARL CHARMS
  // ============================================================================
  const charmsGroup = new THREE.Group();
  charmsGroup.name = 'charmsGroup';

  const addChainStrand = (
    start: THREE.Vector3,
    dir: THREE.Vector3,
    length: number,
    linkCount: number,
    linkRadius: number,
    targetGeo: THREE.BufferGeometry[],
  ): THREE.Vector3 => {
    const end = start.clone().addScaledVector(dir, length);
    const quat = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, -1, 0), dir);
    for (let i = 0; i < linkCount; i++) {
      const t = (i + 0.5) / linkCount;
      const pos = new THREE.Vector3().lerpVectors(start, end, t);
      const link = new THREE.TorusGeometry(linkRadius, linkRadius * 0.28, 6, 12);
      link.scale(0.68, 1.25, 1.0);
      if (i % 2 === 1) link.rotateY(Math.PI * 0.5);
      link.applyQuaternion(quat);
      link.translate(pos.x, pos.y, pos.z);
      targetGeo.push(normalizeGeo(link, () => 0.72));
    }
    return end;
  };

  /** Adds a continuous fine silver wire pin threading strung beads so ZERO beads ever float! */
  const addSilverWire = (
    start: THREE.Vector3,
    dir: THREE.Vector3,
    length: number,
    radius: number,
    targetGeo: THREE.BufferGeometry[],
  ) => {
    const quat = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, -1, 0), dir);
    const wire = new THREE.CylinderGeometry(radius, radius, length, 8);
    wire.translate(0, -length * 0.5, 0);
    wire.applyQuaternion(quat);
    wire.translate(start.x, start.y, start.z);
    targetGeo.push(normalizeGeo(wire, () => 0.80));
  };

  const addIvoryRod = (anchor: THREE.Vector3, dir: THREE.Vector3, len: number, rTop: number, rBot: number) => {
    const quat = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, -1, 0), dir);
    const cap = new THREE.CylinderGeometry(rTop * 0.8, rTop * 1.18, len * 0.18, 10);
    cap.translate(0, -len * 0.09, 0);
    cap.applyQuaternion(quat);
    cap.translate(anchor.x, anchor.y, anchor.z);
    silverGeos.push(normalizeGeo(cap, () => 0.85));

    const rod = new THREE.CylinderGeometry(rTop, rBot, len, 12);
    rod.translate(0, -len * 0.58, 0);
    rod.applyQuaternion(quat);
    rod.translate(anchor.x, anchor.y, anchor.z);
    ivoryGeos.push(normalizeGeo(rod, () => 0.86));
  };

  {
    // A. Lower-Left Rich Cluster of Silver Hoops, Chains, Ivory Rods & Threaded Jade/Pearl Beads
    const llAnchor = bladePoint(-0.96, 0.14, 0.002);
    for (let h = 0; h < 2; h++) {
      const hoop = new THREE.TorusGeometry(0.024 + h * 0.005, 0.0022, 8, 24);
      hoop.rotateY(0.32 + h * 0.55);
      hoop.rotateZ(0.25);
      hoop.translate(llAnchor.x - 0.016 - h * 0.010, llAnchor.y - 0.022 - h * 0.012, llAnchor.z + 0.004);
      darkSilverGeos.push(normalizeGeo(hoop, () => 0.65));
    }

    // Strand 1: Outer left ivory talisman drop
    const s1Anchor = llAnchor.clone().add(new THREE.Vector3(-0.012, -0.008, 0.003));
    const s1Dir = charmDirLeft.clone().add(new THREE.Vector3(-0.22, 0.08, 0)).normalize();
    const s1End = addChainStrand(s1Anchor, s1Dir, 0.048, 7, 0.0034, darkSilverGeos);
    addIvoryRod(s1End, s1Dir, 0.032, 0.0022, 0.0038);

    // Strand 2: Long threaded jade + pearl beaded charm chain trailing downward-left
    const s2Anchor = llAnchor.clone().add(new THREE.Vector3(0.006, -0.024, 0.005));
    const s2End = addChainStrand(s2Anchor, charmDirLeft, 0.068, 10, 0.0030, darkSilverGeos);
    // Continuous silver wire pin threading all 4 beads straight down into the pointed silver tip!
    addSilverWire(s2End, charmDirLeft, 0.064, 0.0011, silverGeos);

    const beadOffsets = [0.009, 0.023, 0.037, 0.051];
    const beadQuat = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, -1, 0), charmDirLeft);
    beadOffsets.forEach((off, idx) => {
      const bp = s2End.clone().addScaledVector(charmDirLeft, off);
      // Tiny silver spacer collar between beads
      const spacer = new THREE.TorusGeometry(0.0022, 0.0008, 6, 10);
      spacer.rotateX(Math.PI * 0.5);
      spacer.applyQuaternion(beadQuat);
      const spPos = s2End.clone().addScaledVector(charmDirLeft, off - 0.006);
      spacer.translate(spPos.x, spPos.y, spPos.z);
      silverGeos.push(normalizeGeo(spacer, () => 0.80));

      if (idx % 2 === 0) {
        emeraldGems.push({ pos: bp, normal: new THREE.Vector3(0, 0, 1), scale: [0.0042, 0.0042, 0.0042] });
      } else {
        pearlGems.push({ pos: bp, normal: new THREE.Vector3(0, 0, 1), scale: [0.0048, 0.0052, 0.0048] });
      }
    });
    const tipDrop = new THREE.ConeGeometry(0.0034, 0.015, 8);
    tipDrop.rotateX(Math.PI);
    tipDrop.applyQuaternion(beadQuat);
    const tipPos = s2End.clone().addScaledVector(charmDirLeft, 0.066);
    tipDrop.translate(tipPos.x, tipPos.y, tipPos.z);
    silverGeos.push(normalizeGeo(tipDrop, () => 0.85));

    // Strand 3: Inner twin ivory charm hanging closer to the stem
    const s3Anchor = bladePoint(-0.74, 0.05, 0.003);
    const s3Dir = charmDirLeft.clone().add(new THREE.Vector3(0.18, -0.12, 0.03)).normalize();
    const s3End = addChainStrand(s3Anchor, s3Dir, 0.044, 6, 0.0028, darkSilverGeos);
    addIvoryRod(s3End, s3Dir, 0.028, 0.0022, 0.0032);

    // B. Upper-Left & Upper-Right Waist Edge Teardrop Charms (with wire pin threading the emerald bead!)
    for (const side of [-1, 1] as const) {
      const wAnchor = bladePoint(side * 1.01, side < 0 ? 0.67 : 0.65, 0.001);
      const wDir = side < 0
        ? new THREE.Vector3(-0.34, -0.94, 0.02).normalize()
        : new THREE.Vector3(0.08, -0.99, 0.02).normalize();
      const wEnd = addChainStrand(wAnchor, wDir, 0.026, 4, 0.0026, silverGeos);
      addSilverWire(wEnd, wDir, 0.014, 0.0010, silverGeos);
      emeraldGems.push({
        pos: wEnd.clone().addScaledVector(wDir, 0.005),
        normal: new THREE.Vector3(0, 0, 1),
        scale: [0.0038, 0.0044, 0.0038],
      });
      addIvoryRod(wEnd.clone().addScaledVector(wDir, 0.011), wDir, 0.024, 0.0018, 0.0032);
    }
  }

  // ============================================================================
  // 8. SILVER BEZEL COLLARS AROUND INLAID EMERALD CABOCHONS
  // ============================================================================
  {
    const upZ = new THREE.Vector3(0, 0, 1);
    const q = new THREE.Quaternion();
    for (const g of emeraldGems) {
      if (!g.bezel) continue;
      const maxR = Math.max(g.scale[0], g.scale[1]);
      const bezel = new THREE.TorusGeometry(maxR * 1.06, 0.0015, 6, 14);
      bezel.scale(g.scale[0] / maxR, g.scale[1] / maxR, 1.0);
      q.setFromUnitVectors(upZ, g.normal);
      bezel.applyQuaternion(q);
      bezel.translate(g.pos.x, g.pos.y, g.pos.z);
      silverGeos.push(normalizeGeo(bezel, () => 0.72));
    }
  }

  // ============================================================================
  // 9. MERGE PER-MATERIAL GEOMETRIES & ASSEMBLE HERO MESHES
  // ============================================================================
  let totalTriangles = 0;

  const addMergedMesh = (
    name: string,
    geos: THREE.BufferGeometry[],
    mat: THREE.Material,
    castShadow = true,
    receiveShadow = true,
    parent: THREE.Object3D = root,
  ): THREE.Mesh | null => {
    if (geos.length === 0) return null;
    const merged = mergeGeometries(geos, false);
    for (const g of geos) g.dispose();
    if (!merged) return null;
    const mesh = new THREE.Mesh(merged, mat);
    mesh.name = name;
    mesh.castShadow = castShadow;
    mesh.receiveShadow = receiveShadow;
    parent.add(mesh);
    const pos = merged.getAttribute('position');
    totalTriangles += Math.floor((merged.index ? merged.index.count : pos.count) / 3);
    return mesh;
  };

  addMergedMesh('silverFiligreeFrame', silverGeos, materials.antiqueSilver, true, true);
  addMergedMesh('silverOxidizedDetails', darkSilverGeos, materials.antiqueSilverDark, true, true);
  addMergedMesh('gnarledStemHandle', stemGeos, materials.gnarledStem, true, true);
  addMergedMesh('gildedWireCollar', gildedGeos, materials.gildedWire, true, true);
  addMergedMesh('ivoryTalismanCharms', ivoryGeos, materials.ivoryCharm, true, true, charmsGroup);
  addMergedMesh('rawSilkTassel', silkGeos, materials.silkTassel, true, true, charmsGroup);
  root.add(charmsGroup);

  const membraneGeo = buildLeafMembraneGeometry();
  const membraneMesh = new THREE.Mesh(membraneGeo, materials.leafMembrane);
  membraneMesh.name = 'iridescentLeafMembrane';
  membraneMesh.castShadow = false;
  membraneMesh.receiveShadow = true;
  membraneMesh.renderOrder = 2;
  root.add(membraneMesh);
  totalTriangles += Math.floor((membraneGeo.index ? membraneGeo.index.count : membraneGeo.getAttribute('position').count) / 3);

  const buildGemInstances = (name: string, list: GemPlacement[], mat: THREE.Material) => {
    if (list.length === 0) return;
    const domeGeo = new THREE.SphereGeometry(1, 14, 10);
    const inst = new THREE.InstancedMesh(domeGeo, mat, list.length);
    inst.name = name;
    inst.castShadow = true;
    inst.receiveShadow = true;
    const dummy = new THREE.Object3D();
    const upZ = new THREE.Vector3(0, 0, 1);
    const q = new THREE.Quaternion();
    list.forEach((g, idx) => {
      q.setFromUnitVectors(upZ, g.normal);
      dummy.position.copy(g.pos);
      dummy.quaternion.copy(q);
      dummy.scale.set(g.scale[0], g.scale[1], g.scale[2]);
      dummy.updateMatrix();
      inst.setMatrixAt(idx, dummy.matrix);
    });
    inst.instanceMatrix.needsUpdate = true;
    root.add(inst);
    totalTriangles += Math.floor((domeGeo.index ? domeGeo.index.count : domeGeo.getAttribute('position').count) / 3) * list.length;
  };

  buildGemInstances('emeraldJadeCabochons', emeraldGems, materials.emeraldJade);
  buildGemInstances('moonstonePearlBeads', pearlGems, materials.pearlBead);

  root.traverse((obj) => {
    if ((obj as THREE.Mesh).isMesh && obj.name === 'gnarledStemHandle') {
      bakeOcc(obj as THREE.Mesh, (p) => {
        const throatPinch = THREE.MathUtils.smoothstep(Math.abs(p.y - 0.008), 0.0, 0.035);
        const wirePinch = THREE.MathUtils.smoothstep(Math.abs(p.y + 0.305), 0.0, 0.025);
        const lateral = 0.85 + 0.15 * Math.min(1, Math.abs(p.x) * 40);
        return THREE.MathUtils.clamp(0.42 + 0.58 * throatPinch * wirePinch * lateral, 0.25, 1.0);
      });
    }
  });

  root.updateMatrixWorld(true);
  const bbox = new THREE.Box3().setFromObject(root);
  const size = new THREE.Vector3();
  bbox.getSize(size);

  return {
    root,
    materials,
    charmsGroup,
    realDims: [Number(size.x.toFixed(3)), Number(size.y.toFixed(3)), Number(size.z.toFixed(3))],
    triangleCount: totalTriangles,
    dispose() {
      root.traverse((obj) => {
        if ((obj as THREE.Mesh).isMesh) {
          (obj as THREE.Mesh).geometry.dispose();
        }
      });
      if (!opts.materials) materials.dispose();
    },
  };
}
