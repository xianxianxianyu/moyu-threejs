import * as THREE from 'three';
import { MeshPhysicalNodeMaterial, MeshStandardNodeMaterial } from 'three/webgpu';
import {
  cameraPosition,
  clamp,
  dot,
  float,
  mix,
  normalWorld,
  normalize,
  positionLocal,
  positionWorld,
  pow,
  smoothstep,
  texture,
  uniform,
  uv,
  vec3,
} from 'three/tsl';

export type IrisPresetId = 'human-hazel' | 'wukong-fiery-gold' | 'tiger-amber' | 'immortal-jade';

export const IRIS_PRESET_ORDER: readonly IrisPresetId[] = [
  'human-hazel',
  'wukong-fiery-gold',
  'tiger-amber',
  'immortal-jade',
];

export interface IrisPresetSpec {
  readonly id: IrisPresetId;
  readonly label: string;
  readonly outerHex: string;
  readonly midHex: string;
  readonly collaretteHex: string;
  readonly limbalHex: string;
  readonly scleraTintHex: string;
  readonly emissiveStrength: number;
  readonly emissiveHex: string;
  readonly pupilRadiusNorm: number;
  readonly slitFactor: number;
}

export const IRIS_PRESETS: Readonly<Record<IrisPresetId, IrisPresetSpec>> = {
  'human-hazel': {
    id: 'human-hazel',
    label: 'Human Hazel',
    outerHex: '#3c4a38',
    midHex: '#6c5a34',
    collaretteHex: '#b47a32',
    limbalHex: '#151c1d',
    scleraTintHex: '#f1e7df',
    emissiveStrength: 0.0,
    emissiveHex: '#000000',
    pupilRadiusNorm: 0.30,
    slitFactor: 0.0,
  },
  'wukong-fiery-gold': {
    id: 'wukong-fiery-gold',
    label: 'Wukong Fiery Gold',
    outerHex: '#351304',
    midHex: '#94440a',
    collaretteHex: '#d48618',
    limbalHex: '#0a0402',
    scleraTintHex: '#9e8a7a',
    emissiveStrength: 0.14,
    emissiveHex: '#cc6a0e',
    pupilRadiusNorm: 0.36,
    slitFactor: 0.0,
  },
  'tiger-amber': {
    id: 'tiger-amber',
    label: 'Tiger Amber',
    outerHex: '#6b3b0e',
    midHex: '#cc7c16',
    collaretteHex: '#f4c046',
    limbalHex: '#181009',
    scleraTintHex: '#ece1d2',
    emissiveStrength: 0.26,
    emissiveHex: '#e08414',
    pupilRadiusNorm: 0.29,
    slitFactor: 0.38,
  },
  'immortal-jade': {
    id: 'immortal-jade',
    label: 'Immortal Jade',
    outerHex: '#1c5c52',
    midHex: '#3fa38d',
    collaretteHex: '#9cf2d6',
    limbalHex: '#0d2220',
    scleraTintHex: '#ebf0ed',
    emissiveStrength: 0.52,
    emissiveHex: '#42d8b4',
    pupilRadiusNorm: 0.28,
    slitFactor: 0.0,
  },
};

export interface ThreeLayerEyeOptions {
  /** Node name for the eye group (`Eye_L` or `Eye_R`). */
  name?: string;
  /** Physical eyeball radius in metres (default `0.0128` = 25.6mm diameter). */
  radius?: number;
  /** Initial iris preset (default `'human-hazel'`). */
  preset?: IrisPresetId;
  /** Whether to include the lower-lid wet tear-line meniscus (default `true`). */
  includeTearMeniscus?: boolean;
  /** Upper-eyelid ambient shadow darkening strength over top sclera/iris (default `0.62`; set `0.15` for bench specimen). */
  eyelidShadowStrength?: number;
}

export interface ThreeLayerEyeHandle {
  /** Outer mount group (stays stationary in socket; holds the non-rotating tear meniscus). */
  readonly root: THREE.Group;
  /** Inner rotating eyeball group (rotates smoothly for biological Look-At!). */
  readonly eyeball: THREE.Group;
  /** Layer 1 mesh: Inner sclera + physically recessed concave iris dish + deep black pupil. */
  readonly innerMesh: THREE.Mesh;
  /** Layer 2 mesh: Outer convex transparent cornea dome casting crisp HDRI catchlights. */
  readonly corneaMesh: THREE.Mesh;
  /** Layer 3 mesh: Lower-lid wet tear-line meniscus ribbon (when enabled). */
  readonly meniscusMesh: THREE.Mesh | null;
  /** Switch iris preset cleanly at runtime (zero geometry rebuild, zero shader recompile). */
  setPreset(preset: IrisPresetId): void;
  /** Dispose instance geometries and materials cleanly. */
  dispose(): void;
}

// ---------------------------------------------------------------------------
// Startup-Baked 512x512 Biological Iris + Sclera + Capillary Atlas
// ---------------------------------------------------------------------------

interface BakedEyeTextures {
  readonly colorTex: THREE.DataTexture;
  readonly emissiveMaskTex: THREE.DataTexture;
}

const EYE_TEX_CACHE = new Map<IrisPresetId, BakedEyeTextures>();

function hexToLinearRgb(hex: string): [number, number, number] {
  const c = new THREE.Color(hex);
  return [c.r, c.g, c.b];
}

function clamp01(x: number): number {
  return x < 0 ? 0 : x > 1 ? 1 : x;
}

function sstep(e0: number, e1: number, x: number): number {
  const t = clamp01((x - e0) / (e1 - e0));
  return t * t * (3 - 2 * t);
}

function hash1(n: number): number {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453123;
  return s - Math.floor(s);
}

/**
 * Retrieve (or deterministically bake once at startup) a 512x512 polar-projected eyeball texture:
 * - UV `(u, v)` maps front-pole `+Z` at `(0.5, 0.5)` radially outward so the iris occupies `r <= 0.34`,
 *   giving ultra-high texel density across the iris fibers, limbal ring, pupil, and surrounding sclera!
 */
export function getIrisAtlasTextures(preset: IrisPresetId): BakedEyeTextures {
  const cached = EYE_TEX_CACHE.get(preset);
  if (cached) return cached;

  const spec = IRIS_PRESETS[preset];
  const size = 512;
  const colData = new Uint8Array(size * size * 4);
  const emData = new Uint8Array(size * size * 4);

  const outerRgb = hexToLinearRgb(spec.outerHex);
  const midRgb = hexToLinearRgb(spec.midHex);
  const collaRgb = hexToLinearRgb(spec.collaretteHex);
  const limbalRgb = hexToLinearRgb(spec.limbalHex);
  const scleraRgb = hexToLinearRgb(spec.scleraTintHex);
  const emRgb = hexToLinearRgb(spec.emissiveHex);

  // Pre-generate deterministic radial iris stroma fiber harmonics & Fuchs' crypt positions
  const numSpokes = 48;
  const spokeFreq = new Float32Array(numSpokes);
  const spokePhase = new Float32Array(numSpokes);
  const spokeAmp = new Float32Array(numSpokes);
  for (let i = 0; i < numSpokes; i++) {
    spokeFreq[i] = 14 + Math.floor(hash1(i * 3.1 + 7) * 58);
    spokePhase[i] = hash1(i * 5.7 + 13) * Math.PI * 2;
    spokeAmp[i] = (hash1(i * 9.3 + 29) - 0.35) * 0.14;
  }

  // Iris outer boundary in front-pole UV disk space (maps to ~26.5° polar angle on eyeball!)
  const irisOuterR = 0.34;
  const pupilR = irisOuterR * spec.pupilRadiusNorm;

  // Linear -> sRGB byte helper (colorTex uses SRGBColorSpace for crisp dark-tone precision!)
  const linToSrgbByte = (x: number): number => {
    const c = clamp01(x);
    const s = c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055;
    return Math.round(clamp01(s) * 255);
  };

  for (let py = 0; py < size; py++) {
    const ny = ((py + 0.5) / size) * 2 - 1; // [-1, 1]
    const row = py * size;
    for (let px = 0; px < size; px++) {
      const nx = ((px + 0.5) / size) * 2 - 1; // [-1, 1]
      const r = Math.hypot(nx, ny);
      const ang = Math.atan2(ny, nx);

      // Optional subtle vertical slit pupil (for Tiger Amber)
      const slitX = nx * (1.0 + spec.slitFactor * 1.15);
      const slitY = ny * (1.0 - spec.slitFactor * 0.22);
      const rPupil = Math.hypot(slitX, slitY);

      // Normalized radial position inside iris [0 = pupil edge, 1 = limbal outer edge]
      const tIris = (r - pupilR) / Math.max(0.01, irisOuterR - pupilR);

      let lr = scleraRgb[0];
      let lg = scleraRgb[1];
      let lb = scleraRgb[2];
      let er = 0;
      let eg = 0;
      let eb = 0;

      // Subtle wavy radial distortion for organic fibrous stroma
      const angularWave =
        Math.sin(ang * 7.0 + 0.4) * 0.014 +
        Math.sin(ang * 13.0 - 1.1) * 0.009 +
        Math.cos(ang * 23.0 + 0.7) * 0.005;

      // 1. Sclera region (r > irisOuterR - soft transition)
      const scleraBlend = sstep(irisOuterR - 0.018, irisOuterR + 0.022, r);

      // Compute detailed fibrous iris color for all r <= irisOuterR + 0.03
      let ir = 0;
      let ig = 0;
      let ib = 0;
      let irisGlow = 0;

      if (r <= irisOuterR + 0.032) {
        // Fine radial collagen filaments (180+ effective micro-fibers via multi-harmonic radial sum!)
        let fiber = 0.5;
        const aWarp = ang + Math.sin(tIris * 8.0 + ang * 5.0) * 0.035;
        fiber += Math.sin(aWarp * 42.0 + tIris * 3.0) * 0.14;
        fiber += Math.sin(aWarp * 86.0 - tIris * 5.0) * 0.11;
        fiber += Math.cos(aWarp * 138.0 + tIris * 7.0) * 0.08;
        fiber += Math.sin(aWarp * 210.0) * 0.05;

        // Irregular organic radial spokes & darker Fuchs' crypt pockets
        let crypt = 0.0;
        for (let s = 0; s < 12; s++) {
          const v = Math.sin(aWarp * spokeFreq[s] * 0.65 + spokePhase[s]);
          fiber += v * spokeAmp[s];
          const cWave = Math.sin(aWarp * (9 + s * 2) + spokePhase[s] + tIris * 4.5);
          if (cWave > 0.78) crypt += (cWave - 0.78) * 1.1;
        }
        fiber = clamp01(fiber);
        crypt = clamp01(crypt * sstep(0.12, 0.40, tIris) * sstep(0.92, 0.55, tIris));

        // Concentric contraction furrows in outer third of iris
        const furrow =
          Math.pow(0.5 + 0.5 * Math.sin(tIris * 24.0 + angularWave * 18.0), 3.0) *
          sstep(0.45, 0.85, tIris) *
          0.18;

        // Bright collarette starburst ring around tIris ≈ 0.24..0.38
        const collaR = 0.29 + angularWave * 2.2;
        const collaMask = Math.exp(-Math.pow((tIris - collaR) / 0.14, 2.0)) * (0.55 + 0.45 * fiber);
        const midBand = sstep(0.06, 0.35, tIris) * (1 - sstep(0.68, 0.94, tIris));

        // Blend outer -> mid -> bright collarette -> fine light fibrous highlights
        const tOut = clamp01(tIris * 0.85 + (1 - fiber) * 0.25);
        ir = midRgb[0] * (1 - tOut) + outerRgb[0] * tOut;
        ig = midRgb[1] * (1 - tOut) + outerRgb[1] * tOut;
        ib = midRgb[2] * (1 - tOut) + outerRgb[2] * tOut;

        // Layer warm collarette starburst
        const cW = clamp01(collaMask * 0.92 + midBand * fiber * 0.22);
        ir = ir * (1 - cW) + collaRgb[0] * cW;
        ig = ig * (1 - cW) + collaRgb[1] * cW;
        ib = ib * (1 - cW) + collaRgb[2] * cW;

        // Modulate by radial fiber depth, crypt shadows, and concentric furrows
        const reliefShade = (0.58 + 0.72 * fiber) * (1.0 - crypt * 0.52) * (1.0 - furrow);
        ir *= reliefShade;
        ig *= reliefShade;
        ib *= reliefShade;

        // Crisp dark feathered limbal ring at outer iris perimeter (tIris ∈ [0.80, 1.04])
        const limbal = sstep(0.76, 0.94, tIris) * (1.0 - sstep(0.99, 1.07, tIris));
        const limbalW = clamp01(limbal * 0.92);
        ir = ir * (1 - limbalW) + limbalRgb[0] * limbalW;
        ig = ig * (1 - limbalW) + limbalRgb[1] * limbalW;
        ib = ib * (1 - limbalW) + limbalRgb[2] * limbalW;

        // Velvety jet-black pupil core with soft biological edge feather
        const pupilEdge = sstep(pupilR - 0.008, pupilR + 0.011, rPupil);
        ir *= pupilEdge;
        ig *= pupilEdge;
        ib *= pupilEdge;

        // Inner mythical emissive mask (strictly masked inside iris fibers & collarette, 0 on pupil/sclera!)
        irisGlow =
          spec.emissiveStrength *
          pupilEdge *
          (1.0 - limbalW) *
          (1.0 - scleraBlend) *
          (0.35 * fiber + 0.75 * collaMask);
      }

      // Compute organic living sclera with pink vascular periphery & delicate branching corner capillaries!
      if (scleraBlend > 0.001) {
        // Subtle warm vascular pinkening toward corners (|nx| large) and rear periphery
        const cornerPink = sstep(0.38, 0.88, r) * (0.45 + 0.55 * Math.pow(Math.abs(Math.cos(ang)), 1.6));
        const softLimbalTint = (1.0 - sstep(irisOuterR, irisOuterR + 0.065, r)) * 0.14;

        // Delicate branching scleral capillaries near horizontal eye corners
        const horizAlign = Math.pow(Math.abs(Math.cos(ang)), 2.2);
        const capZone = sstep(irisOuterR + 0.05, 0.78, r) * horizAlign;
        const v1 = Math.abs(Math.sin(ang * 19.0 + r * 14.0 + Math.sin(r * 26.0) * 0.9));
        const v2 = Math.abs(Math.sin(ang * 31.0 - r * 18.0 + Math.cos(ang * 9.0) * 1.1));
        const vein = (sstep(0.085, 0.018, v1) * 0.65 + sstep(0.065, 0.014, v2) * 0.45) * capZone;

        // Subtle creamy-warm sclera mottling (never pure sterile #ffffff!)
        const mottle = 0.96 + 0.04 * Math.sin(nx * 17.0 + ny * 13.0) * Math.cos(ny * 21.0 - nx * 9.0);
        let sr = scleraRgb[0] * mottle * (1.0 - softLimbalTint * 0.55);
        let sg = scleraRgb[1] * mottle * (1.0 - softLimbalTint * 0.65);
        let sb = scleraRgb[2] * mottle * (1.0 - softLimbalTint * 0.45);

        // Blend subtle pink vascular sclera tint + capillary micro-vessels
        sr = sr * (1.0 - cornerPink * 0.16) + 0.64 * (cornerPink * 0.16);
        sg = sg * (1.0 - cornerPink * 0.34) + 0.24 * (cornerPink * 0.34);
        sb = sb * (1.0 - cornerPink * 0.38) + 0.22 * (cornerPink * 0.38);

        const vw = clamp01(vein * 0.42);
        sr = sr * (1.0 - vw) + 0.52 * vw;
        sg = sg * (1.0 - vw) + 0.10 * vw;
        sb = sb * (1.0 - vw) + 0.10 * vw;

        lr = ir * (1.0 - scleraBlend) + sr * scleraBlend;
        lg = ig * (1.0 - scleraBlend) + sg * scleraBlend;
        lb = ib * (1.0 - scleraBlend) + sb * scleraBlend;
      } else {
        lr = ir;
        lg = ig;
        lb = ib;
      }

      er = emRgb[0] * irisGlow;
      eg = emRgb[1] * irisGlow;
      eb = emRgb[2] * irisGlow;

      const o = (row + px) * 4;
      colData[o] = linToSrgbByte(lr);
      colData[o + 1] = linToSrgbByte(lg);
      colData[o + 2] = linToSrgbByte(lb);
      colData[o + 3] = 255;

      emData[o] = Math.round(clamp01(er) * 255);
      emData[o + 1] = Math.round(clamp01(eg) * 255);
      emData[o + 2] = Math.round(clamp01(eb) * 255);
      emData[o + 3] = 255;
    }
  }

  const colorTex = new THREE.DataTexture(colData, size, size, THREE.RGBAFormat, THREE.UnsignedByteType);
  colorTex.name = `ornate/eye-iris-color-${preset}`;
  colorTex.colorSpace = THREE.SRGBColorSpace;
  colorTex.wrapS = THREE.ClampToEdgeWrapping;
  colorTex.wrapT = THREE.ClampToEdgeWrapping;
  colorTex.minFilter = THREE.LinearMipmapLinearFilter;
  colorTex.magFilter = THREE.LinearFilter;
  colorTex.generateMipmaps = true;
  colorTex.anisotropy = 8;
  colorTex.needsUpdate = true;

  const emissiveMaskTex = new THREE.DataTexture(emData, size, size, THREE.RGBAFormat, THREE.UnsignedByteType);
  emissiveMaskTex.name = `ornate/eye-iris-emissive-${preset}`;
  emissiveMaskTex.colorSpace = THREE.NoColorSpace;
  emissiveMaskTex.wrapS = THREE.ClampToEdgeWrapping;
  emissiveMaskTex.wrapT = THREE.ClampToEdgeWrapping;
  emissiveMaskTex.minFilter = THREE.LinearMipmapLinearFilter;
  emissiveMaskTex.magFilter = THREE.LinearFilter;
  emissiveMaskTex.generateMipmaps = true;
  emissiveMaskTex.needsUpdate = true;

  const bundle: BakedEyeTextures = { colorTex, emissiveMaskTex };
  EYE_TEX_CACHE.set(preset, bundle);
  return bundle;
}

// ---------------------------------------------------------------------------
// Custom Anatomically Accurate 3-Layer Eye Geometries
// ---------------------------------------------------------------------------

/**
 * Layer 1 Geometry: Inner Sclera Sphere with a Physically Recessed Concave Iris Dish facing `+Z`!
 * Polar UV mapping centers the iris at `(0.5, 0.5)` for maximum macro texel density and zero pole pinching.
 */
function buildInnerScleraIrisGeometry(radius: number): THREE.BufferGeometry {
  const rings = 36;
  const segs = 48;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  // Polar angle theta = 0 at +Z (pupil center) -> pi at -Z (optic nerve back)
  const irisTheta = 0.445; // ~25.5 deg -> anatomical 11.5mm iris diameter on 25.6mm eyeball!
  const irisUvRad = 0.34;

  for (let j = 0; j <= rings; j++) {
    const t = j / rings;
    // Concentrate extra ring density across the iris & limbal rim [0..0.55 rad] for crisp concavity!
    const theta = t < 0.55 ? (t / 0.55) * 0.60 : 0.60 + ((t - 0.55) / 0.45) * (Math.PI - 0.60);
    const sinT = Math.sin(theta);
    const cosT = Math.cos(theta);

    // Physical concave iris recess: sclera follows sphere radius, then gently dips inward into a flat-concave
    // iris dish ~1.6mm deep behind the cornea dome so macro parallax & oblique rim lighting look 100% real!
    let r = radius;
    let z = cosT * radius;
    if (theta < irisTheta + 0.04) {
      const k = 1.0 - sstep(irisTheta - 0.04, irisTheta + 0.04, theta);
      // Flatten front iris plane slightly concave toward the pupil center!
      const flatZ = Math.cos(irisTheta) * radius - 0.0005 * (1.0 - Math.min(1, theta / irisTheta)) * (radius / 0.0128);
      z = z * (1.0 - k) + flatZ * k;
    }

    // Polar UV radius: exact linear mapping inside iris so `r_uv == 0.34` aligns with `theta == irisTheta`!
    const uvR =
      theta <= irisTheta
        ? (theta / irisTheta) * irisUvRad
        : irisUvRad + ((theta - irisTheta) / (Math.PI * 0.72 - irisTheta)) * (0.98 - irisUvRad);
    const clampedUvR = Math.min(0.99, uvR);

    for (let i = 0; i <= segs; i++) {
      const phi = (i / segs) * Math.PI * 2;
      const x = Math.cos(phi) * sinT * r;
      const y = Math.sin(phi) * sinT * r;
      positions.push(x, y, z);
      uvs.push(0.5 + Math.cos(phi) * clampedUvR * 0.5, 0.5 + Math.sin(phi) * clampedUvR * 0.5);
    }
  }

  const stride = segs + 1;
  for (let j = 0; j < rings; j++) {
    for (let i = 0; i < segs; i++) {
      const a = j * stride + i;
      const b = a + 1;
      const c = a + stride;
      const d = c + 1;
      indices.push(a, c, b, b, c, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Layer 2 Geometry: Outer Convex Transparent Cornea Dome with authentic anatomical corneal apex bulge (+0.75mm)!
 */
function buildOuterCorneaDomeGeometry(radius: number): THREE.BufferGeometry {
  const rings = 30;
  const segs = 44;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  const outerR = radius * 1.022;
  const bulgeMax = radius * 0.072; // authentic protruding convex corneal dome!

  for (let j = 0; j <= rings; j++) {
    // Cover front 115° hemisphere where cornea & wet conjunctiva wrap the exposed eye
    const theta = (j / rings) * (Math.PI * 0.64);
    const sinT = Math.sin(theta);
    const cosT = Math.cos(theta);
    const domeFactor = 1.0 - sstep(0.0, 0.52, theta);
    const r = outerR;
    const z = cosT * r + domeFactor * domeFactor * bulgeMax;

    for (let i = 0; i <= segs; i++) {
      const phi = (i / segs) * Math.PI * 2;
      positions.push(Math.cos(phi) * sinT * r, Math.sin(phi) * sinT * r, z);
      uvs.push(i / segs, j / rings);
    }
  }

  const stride = segs + 1;
  for (let j = 0; j < rings; j++) {
    for (let i = 0; i < segs; i++) {
      const a = j * stride + i;
      const b = a + 1;
      const c = a + stride;
      const d = c + 1;
      indices.push(a, c, b, b, c, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Layer 3 Geometry: Curved Lower-Lid Wet Tear-Line Meniscus Ribbon hugging the bottom sclera-eyelid crease!
 */
function buildTearMeniscusGeometry(radius: number): THREE.BufferGeometry {
  const uSegs = 24;
  const vSegs = 6;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  const rBase = radius * 1.036;
  const tubeRad = radius * 0.055; // crisp ~0.7mm concave wet tear prism

  for (let j = 0; j <= vSegs; j++) {
    const vt = j / vSegs;
    const vAng = (vt - 0.5) * Math.PI * 0.85;
    for (let i = 0; i <= uSegs; i++) {
      const ut = i / uSegs;
      // Wrap smoothly along lower eyelid arc (-50° to +50° horizontal)
      const hAng = (ut - 0.5) * 1.65;
      const taper = Math.sin(ut * Math.PI);
      const elev = -0.30 - 0.14 * Math.cos(hAng * 1.4);

      const cx = Math.sin(hAng) * Math.cos(elev) * rBase;
      const cy = Math.sin(elev) * rBase;
      const cz = Math.cos(hAng) * Math.cos(elev) * rBase;

      const rad = tubeRad * (0.25 + 0.75 * taper);
      const px = cx;
      const py = cy + Math.sin(vAng) * rad;
      const pz = cz + Math.cos(vAng) * rad * 0.85;
      positions.push(px, py, pz);
      uvs.push(ut, vt);
    }
  }

  const stride = uSegs + 1;
  for (let j = 0; j < vSegs; j++) {
    for (let i = 0; i < uSegs; i++) {
      const a = j * stride + i;
      const b = a + 1;
      const c = a + stride;
      const d = c + 1;
      indices.push(a, b, c, b, d, c);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Q3 Style Operator (`photoreal-ornate`): 3-Layer Biological Eye & Cornea Optics Factory.
 *
 * Returns a clean riggable eyeball group (`Eye_L` / `Eye_R`) with 3 physically distinct optical layers:
 * 1. Inner Sclera + Physically Recessed Concave Iris Dish + Deep Black Pupil (startup-baked 512² fibrous stroma,
 *    dark limbal ring, subtle scleral pink capillaries, and soft upper-lid socket shadow gradient).
 * 2. Outer Convex Transparent Cornea Dome (`clearcoat: 1.0`, `roughness: 0.015`, `ior: 1.376`) casting
 *    razor-sharp HDRI catchlights across the iris without ever fogging it.
 * 3. Lower-Lid Wet Tear-Line Meniscus catching a crisp thin liquid-glint highlight along the lower lid rim.
 */
export function createThreeLayerEye(opts: ThreeLayerEyeOptions = {}): ThreeLayerEyeHandle {
  const radius = opts.radius ?? 0.0128;
  const initPreset: IrisPresetId = opts.preset ?? 'human-hazel';
  const includeMeniscus = opts.includeTearMeniscus ?? true;
  const lidShadow = opts.eyelidShadowStrength ?? 0.62;

  const root = new THREE.Group();
  root.name = opts.name ?? 'Eye_Group';

  const eyeball = new THREE.Group();
  eyeball.name = `${root.name}_Ball`;
  root.add(eyeball);

  // Pre-warm textures for initial preset
  const initPack = getIrisAtlasTextures(initPreset);
  const colorTexNode = texture(initPack.colorTex, uv());
  const emissiveTexNode = texture(initPack.emissiveMaskTex, uv());
  const uEmissiveGain = uniform(1.45);

  // Layer 1: Inner Sclera + Concave Iris Dish + Deep Black Pupil
  const innerGeo = buildInnerScleraIrisGeometry(radius);
  const innerMat = new MeshStandardNodeMaterial();
  innerMat.name = `ornate/eye-inner-iris-${root.name}`;

  // MetaHuman-grade upper-eyelid cast ambient shadow across top ~28% of sclera/iris + soft orbital corner AO
  // (Eliminates glass-marble stare and grounds the eyeball naturally under the upper eyelid hood!)
  const yNorm = positionLocal.y.div(float(radius));
  const xNorm = positionLocal.x.div(float(radius));
  const upperLidBand = smoothstep(0.02, 0.44, yNorm).mul(float(lidShadow));
  const upperDeepRim = smoothstep(0.26, 0.62, yNorm).mul(float(lidShadow * 0.42));
  const upperLidShadow = float(1.0).sub(clamp(upperLidBand.add(upperDeepRim), 0.0, 0.86));
  const lowerRimSoftAO = float(1.0).sub(smoothstep(-0.14, -0.56, yNorm).mul(float(lidShadow * 0.48)));
  const cornerShadow = float(1.0).sub(smoothstep(0.38, 0.86, xNorm.abs()).mul(float(lidShadow * 0.58)));
  const socketAO = clamp(upperLidShadow.mul(lowerRimSoftAO).mul(cornerShadow), 0.14, 1.0);

  innerMat.colorNode = colorTexNode.rgb.mul(socketAO);
  // Iris stroma slightly velvety-matte (`0.38`) so cornea clearcoat provides ALL crisp specular catchlights;
  // wet sclera subtly glossier (`0.18`).
  const uvDist = uv().sub(0.5).length().mul(2.0);
  innerMat.roughnessNode = mix(float(0.36), float(0.16), smoothstep(0.30, 0.40, uvDist));
  innerMat.metalness = 0.0;
  innerMat.emissiveNode = emissiveTexNode.rgb.mul(uEmissiveGain).mul(socketAO);
  innerMat.envMapIntensity = 0.65;

  const innerMesh = new THREE.Mesh(innerGeo, innerMat);
  innerMesh.name = `${root.name}_InnerIris`;
  innerMesh.castShadow = false;
  innerMesh.receiveShadow = true;
  eyeball.add(innerMesh);

  // Layer 2: Outer Convex Transparent Cornea Dome (Razor-Sharp HDRI Catchlights, ZERO Fogging!)
  const corneaGeo = buildOuterCorneaDomeGeometry(radius);
  const corneaMat = new MeshPhysicalNodeMaterial();
  corneaMat.name = `ornate/eye-cornea-dome-${root.name}`;
  {
    const N = normalize(normalWorld);
    const V = normalize(cameraPosition.sub(positionWorld));
    const ndotv = clamp(dot(N, V), 0.0, 1.0);
    // Fresnel opacity: crystal-clear 0.022 straight-on over the pupil so iris & pupil stay razor-sharp,
    // climbing smoothly to ~0.24 at grazing rim + crisp studio softbox catchlight reflection!
    const fresnel = pow(float(1.0).sub(ndotv), float(3.4));
    // Crisp analytical softbox primary & secondary catchlight glints on the convex cornea dome!
    const keyH = normalize(vec3(-0.42, 0.56, 0.71).add(V));
    const fillH = normalize(vec3(0.55, 0.34, 0.76).add(V));
    const catchMain = pow(clamp(dot(N, keyH), 0.0, 1.0), float(380.0)).mul(1.15);
    const catchSub = pow(clamp(dot(N, fillH), 0.0, 1.0), float(460.0)).mul(0.35);
    const catchGlint = catchMain.add(catchSub);
    corneaMat.colorNode = vec3(0.96, 0.98, 1.0);
    corneaMat.opacityNode = clamp(float(0.020).add(fresnel.mul(0.22)).add(catchGlint.mul(0.85)), 0.02, 0.94);
    corneaMat.emissiveNode = vec3(1.0, 0.98, 0.95).mul(catchGlint);
    corneaMat.roughness = 0.012;
    corneaMat.metalness = 0.0;
    corneaMat.ior = 1.376;
    corneaMat.reflectivity = 0.94;
    corneaMat.clearcoat = 1.0;
    corneaMat.clearcoatRoughness = 0.010;
    corneaMat.specularIntensity = 1.25;
    corneaMat.envMapIntensity = 1.85;
    corneaMat.transparent = true;
    corneaMat.depthWrite = false;
  }

  const corneaMesh = new THREE.Mesh(corneaGeo, corneaMat);
  corneaMesh.name = `${root.name}_CorneaDome`;
  corneaMesh.renderOrder = 3;
  corneaMesh.castShadow = false;
  corneaMesh.receiveShadow = false;
  eyeball.add(corneaMesh);

  // Layer 3: Lower-Lid Wet Tear-Line Meniscus (non-rotating, stays seated along lower eyelid rim!)
  let meniscusMesh: THREE.Mesh | null = null;
  let meniscusGeo: THREE.BufferGeometry | null = null;
  let meniscusMat: MeshPhysicalNodeMaterial | null = null;
  if (includeMeniscus) {
    meniscusGeo = buildTearMeniscusGeometry(radius);
    meniscusMat = new MeshPhysicalNodeMaterial();
    meniscusMat.name = `ornate/eye-tear-meniscus-${root.name}`;
    const N = normalize(normalWorld);
    const V = normalize(cameraPosition.sub(positionWorld));
    const fres = pow(float(1.0).sub(clamp(dot(N, V), 0.0, 1.0)), float(2.2));
    const edgeFade = smoothstep(0.0, 0.18, uv().x).mul(smoothstep(1.0, 0.82, uv().x));
    meniscusMat.colorNode = vec3(0.94, 0.90, 0.90);
    meniscusMat.opacityNode = clamp(float(0.14).add(fres.mul(0.45)).mul(edgeFade), 0.0, 0.58);
    meniscusMat.roughness = 0.02;
    meniscusMat.metalness = 0.0;
    meniscusMat.ior = 1.333;
    meniscusMat.clearcoat = 1.0;
    meniscusMat.clearcoatRoughness = 0.015;
    meniscusMat.envMapIntensity = 2.1;
    meniscusMat.transparent = true;
    meniscusMat.depthWrite = false;

    meniscusMesh = new THREE.Mesh(meniscusGeo, meniscusMat);
    meniscusMesh.name = `${root.name}_TearMeniscus`;
    meniscusMesh.renderOrder = 4;
    root.add(meniscusMesh);
  }

  const setPreset = (next: IrisPresetId): void => {
    const pack = getIrisAtlasTextures(next);
    colorTexNode.value = pack.colorTex;
    emissiveTexNode.value = pack.emissiveMaskTex;
  };

  return {
    root,
    eyeball,
    innerMesh,
    corneaMesh,
    meniscusMesh,
    setPreset,
    dispose() {
      innerGeo.dispose();
      innerMat.dispose();
      corneaGeo.dispose();
      corneaMat.dispose();
      meniscusGeo?.dispose();
      meniscusMat?.dispose();
    },
  };
}
