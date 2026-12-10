import * as THREE from 'three/webgpu';
import {
  float,
  vec3,
  mix,
  smoothstep,
  pow,
  dot,
  max,
  sqrt,
  normalize,
  saturate,
  positionLocal,
  uniform,
} from 'three/tsl';
import type { Node } from 'three/webgpu';
import { getVolumeNoiseLUT, lutFbm, lutCellDist, lutWarpVec3 } from '@/runtime';

type F = Node<'float'>;
type V3 = Node<'vec3'>;

const makeFloatUniform = (v: number) => uniform(v);
const makeVec3Uniform = (v: THREE.Vector3) => uniform(v);
export type SkyFloatUniform = ReturnType<typeof makeFloatUniform>;
export type SkyVec3Uniform = ReturnType<typeof makeVec3Uniform>;

const DEG = Math.PI / 180;

const c3 = (hex: string): V3 => {
  const c = new THREE.Color(hex);
  return vec3(c.r, c.g, c.b);
};

/** Helper to convert azimuth (deg; 0 = -Z, -X = left/west, +X = right/east) and elevation (deg) to a unit 3D direction. */
export function skyDirFromAzEl(azDeg: number, elDeg: number): [number, number, number] {
  const az = azDeg * DEG;
  const el = elDeg * DEG;
  const ce = Math.cos(el);
  return [Math.sin(az) * ce, Math.sin(el), -Math.cos(az) * ce];
}

export interface PainterlyCloudTowerSpec {
  /** Sky direction vector (automatically normalized) where this cumulus tower sits. */
  dir: [number, number, number];
  /** Angular horizontal & vertical half-extents in radians [rx, ry]. */
  size: [number, number];
  /** Optional diagonal lean along horizontal tangent per unit vertical offset (+ leans right). */
  lean?: number;
  /** Density weight multiplier (default 1.0). */
  weight?: number;
  /** 'back' = monumental sunlit cumulus castles; 'front' = dramatic shaded lower rain-clearing cloud bank. */
  layer?: 'back' | 'front';
}

export interface PainterlySkyPalette {
  zenith: string;
  mid: string;
  horizon: string;
  below: string;
  sunGlow: string;
  cirrus: string;
  /** Sunlit warm-cream cauliflower crown highlight. */
  cloudCrown: string;
  /** Delicate warm peach-apricot bounce / silver-lining transition. */
  cloudSilverLining: string;
  /** Fresh sky-lavender / periwinkle mid-shadow transition. */
  cloudMidShadow: string;
  /** Rich cerulean shaded cumulus core & belly. */
  cloudBelly: string;
  /** Foreground shaded bank sunlit upper cauliflower crest. */
  frontRim: string;
  /** Foreground shaded bank mid-body vibrant teal-cerulean. */
  frontMid: string;
  /** Foreground shaded bank deep rain-clearing shadow core. */
  frontDeep: string;
}

export interface PainterlyCloudSkyOptions {
  /** Sky dome radius in world meters (default 3200; must sit inside camera.far). */
  radius?: number;
  /** Render order (default -50: after legacy sky domes at -100, before scene opaque geometry at 0). */
  renderOrder?: number;
  /** Initial mood blend: 0 = day / after-rain, 1 = golden hour sunset. */
  moodMix?: number;
  /** Optional external shared time uniform (seconds) for subtle cloud drift. */
  timeUniform?: SkyFloatUniform;
  /** Optional external shared mood mix uniform (0..1). */
  moodMixUniform?: SkyFloatUniform;
  /** Optional external shared sun direction uniform (unit vec3). */
  sunDirUniform?: SkyVec3Uniform;
  /** Override Day / After-Rain palette tokens. */
  dayPalette?: Partial<PainterlySkyPalette>;
  /** Override Golden Hour Sunset palette tokens. */
  sunsetPalette?: Partial<PainterlySkyPalette>;
  /** Sculpted cumulus tower specifications on the 360° sky sphere. */
  towers?: ReadonlyArray<PainterlyCloudTowerSpec>;
  /** Radiance intensity multipliers [day, sunset] (default [1.0, 1.03]). */
  intensity?: [number, number];
  /** Mesh name (default 'painterlyCloudSkyDome'). */
  name?: string;
}

export interface PainterlyCloudSkyHandle {
  readonly mesh: THREE.Mesh;
  readonly material: THREE.MeshBasicNodeMaterial;
  readonly timeUniform: SkyFloatUniform;
  readonly moodMixUniform: SkyFloatUniform;
  readonly sunDirUniform: SkyVec3Uniform;
  readonly towerCount: number;
  setMoodMix(mix01: number): void;
  setSunDir(dir: THREE.Vector3): void;
  update(elapsedSec: number): void;
  dispose(): void;
}

/** Makoto Shinkai After-Rain Rainbow Sky & Cumulus Palette (calibrated for AgX + selective post grade). */
export const SHINKAI_DAY_PALETTE: Readonly<PainterlySkyPalette> = {
  zenith: '#054ec4',
  mid: '#1c96f2',
  horizon: '#c6f1ff',
  below: '#358dc4',
  sunGlow: '#fff4dc',
  cirrus: '#e4f7ff',
  cloudCrown: '#fffdf7',
  cloudSilverLining: '#ffdfd0',
  cloudMidShadow: '#a6c6ee',
  cloudBelly: '#3f82c2',
  frontRim: '#4faad0',
  frontMid: '#216ca8',
  frontDeep: '#12467e',
};

/** Makoto Shinkai Golden Hour Sunset Sky & Cumulus Palette. */
export const SHINKAI_SUNSET_PALETTE: Readonly<PainterlySkyPalette> = {
  zenith: '#4c2d78',
  mid: '#de6a84',
  horizon: '#ffbe74',
  below: '#54386c',
  sunGlow: '#ffd48a',
  cirrus: '#ffd6b0',
  cloudCrown: '#ffe8ae',
  cloudSilverLining: '#ff9c70',
  cloudMidShadow: '#bd6d94',
  cloudBelly: '#56367a',
  frontRim: '#d87e70',
  frontMid: '#683d76',
  frontDeep: '#321e54',
};

/**
 * Iconic Makoto Shinkai coastal cumulonimbus composition (matching Image #3):
 * - Tall sculpted left & mid-left cauliflower castles with crisp deep-cobalt sky breathing room
 * - Luminous cumulus towers peeking behind the utility poles and coastal terraces on the right
 * - Dramatic sweeping lower-left dark teal-cerulean rain-clearing cloud bank above the curving headland
 * - Natural 360° horizon cloud ring for aerial / orbit completeness
 */
export const DEFAULT_SHINKAI_TOWERS: ReadonlyArray<PainterlyCloudTowerSpec> = [
  // Back Layer: Towering sunlit cumulonimbus castles (11 sculpted puffs & turrets)
  // 1. Iconic tall left cauliflower spire rising cleanly beside the rainbow
  { dir: skyDirFromAzEl(-29.5, 19.0), size: [0.095, 0.125], lean: -0.05, weight: 1.05, layer: 'back' },
  // 2. Left broad sunlit shoulder cluster directly below the spire
  { dir: skyDirFromAzEl(-33.0, 12.2), size: [0.15, 0.105], lean: -0.06, weight: 1.02, layer: 'back' },
  // 3. Second tall turret just right of the main left spire (double-peaked Shinkai cumulus!)
  { dir: skyDirFromAzEl(-22.0, 16.0), size: [0.105, 0.115], lean: 0.06, weight: 1.03, layer: 'back' },
  // 4. Mid-left sunlit puffs directly behind the primary rainbow
  { dir: skyDirFromAzEl(-14.0, 10.5), size: [0.125, 0.095], lean: 0.04, weight: 0.98, layer: 'back' },
  // 5. Lower-center horizon puffs peeking behind the distant bay gap
  { dir: skyDirFromAzEl(-5.5, 7.2), size: [0.12, 0.075], lean: 0.02, weight: 0.94, layer: 'back' },
  // 6. Iconic cauliflower cluster peeking right behind the tall utility poles (rounded billowing crown!)
  { dir: skyDirFromAzEl(2.5, 13.8), size: [0.105, 0.105], lean: 0.04, weight: 1.02, layer: 'back' },
  { dir: skyDirFromAzEl(7.0, 9.2), size: [0.125, 0.088], lean: 0.02, weight: 0.96, layer: 'back' },
  // 7. Right coastal terrace horizon puffs
  { dir: skyDirFromAzEl(17.5, 9.0), size: [0.145, 0.095], lean: 0.04, weight: 0.94, layer: 'back' },
  // 8. Surrounding 360° horizon cumulus banks for aerial / orbit views
  { dir: skyDirFromAzEl(-58.0, 10.5), size: [0.20, 0.105], lean: -0.04, weight: 0.92, layer: 'back' },
  { dir: skyDirFromAzEl(-102.0, 11.0), size: [0.28, 0.115], lean: 0.0, weight: 0.90, layer: 'back' },
  { dir: skyDirFromAzEl(78.0, 10.5), size: [0.26, 0.11], lean: 0.0, weight: 0.88, layer: 'back' },
  { dir: skyDirFromAzEl(168.0, 11.5), size: [0.32, 0.12], lean: 0.0, weight: 0.86, layer: 'back' },

  // Front Layer: Dramatic lower-left shaded teal-cerulean rain-clearing bank sweeping down toward bay (4 lobes)
  { dir: skyDirFromAzEl(-43.0, 8.2), size: [0.19, 0.082], lean: -0.26, weight: 1.14, layer: 'front' },
  { dir: skyDirFromAzEl(-29.5, 5.8), size: [0.175, 0.074], lean: -0.22, weight: 1.12, layer: 'front' },
  { dir: skyDirFromAzEl(-17.5, 3.8), size: [0.145, 0.058], lean: -0.18, weight: 1.04, layer: 'front' },
  { dir: skyDirFromAzEl(-62.0, 7.4), size: [0.23, 0.080], lean: -0.14, weight: 1.04, layer: 'front' },
];

/** Smooth maximum for organic metaball blending of sculpted cloud envelopes (pure ALU, zero texture fetches). */
function smoothMax(a: F, b: F, k: number): F {
  const h = saturate(float(0.5).add(float(0.5).mul(b.sub(a)).div(k)));
  return mix(a, b, h).add(float(k).mul(h).mul(float(1.0).sub(h)));
}

/**
 * Evaluate the smooth union of sculpted cumulus envelopes on the unit sky sphere.
 * Uses tangent-plane projection per puff so there are ZERO atan2 or polar seams anywhere in 360°.
 */
function evalTowerLayerEnvelope(d: V3, towers: ReadonlyArray<PainterlyCloudTowerSpec>, blendK: number): F {
  let acc: F = float(-1.0);
  const worldUp = new THREE.Vector3(0, 1, 0);

  for (const t of towers) {
    const cVec = new THREE.Vector3(t.dir[0], t.dir[1], t.dir[2]).normalize();
    const rVec = new THREE.Vector3().crossVectors(cVec, worldUp);
    if (rVec.lengthSq() < 1e-6) rVec.set(1, 0, 0);
    rVec.normalize();
    const uVec = new THREE.Vector3().crossVectors(rVec, cVec).normalize();

    const cNode = vec3(cVec.x, cVec.y, cVec.z);
    const rNode = vec3(rVec.x, rVec.y, rVec.z);
    const uNode = vec3(uVec.x, uVec.y, uVec.z);

    const forward = dot(d, cNode);
    const frontMask = smoothstep(0.05, 0.35, forward);

    const du = dot(d, rNode);
    const dv = dot(d, uNode);
    const lean = t.lean ?? 0;
    const duLean = lean !== 0 ? du.sub(dv.mul(lean)) : du;

    const uNorm = duLean.div(t.size[0]);
    const vNorm = dv.div(t.size[1]);
    // Buoyant rounded cumulus dome with slightly flatter convective underside (no pointy triangles!)
    const vShaped = mix(vNorm.mul(1.25), vNorm.mul(0.95), smoothstep(-0.2, 0.25, vNorm));
    const dist = sqrt(max(uNorm.mul(uNorm).add(vShaped.mul(vShaped)), float(0.0001)));
    const env = float(1.0).sub(dist).mul(t.weight ?? 1.0).mul(frontMask).sub(float(1.0).sub(frontMask));

    acc = smoothMax(acc, env, blendK);
  }
  return acc;
}

/**
 * Q3 Style Operator (`anime-painterly`): Shader-Driven Painterly Cumulus Sky Dome (`PainterlyCloudSky`).
 *
 * Renders authentic Makoto Shinkai sky gradients, crisp diagonal high-altitude cirrus brush wisps,
 * multi-scale Worley+FBM cauliflower cumulus castles, and a dramatic foreground shaded rain-clearing bank
 * directly in fragment shader space using hardware trilinear `VolumeNoiseLUT` fetches (`< 1.5 ms` at
 * Retina 2×, zero 3D cloud-sphere meshes, 100% WebGPU + WebGL2 dual-backend safe).
 */
export class PainterlyCloudSky implements PainterlyCloudSkyHandle {
  readonly mesh: THREE.Mesh;
  readonly material: THREE.MeshBasicNodeMaterial;
  readonly timeUniform: SkyFloatUniform;
  readonly moodMixUniform: SkyFloatUniform;
  readonly sunDirUniform: SkyVec3Uniform;
  readonly towerCount: number;

  private readonly geometry: THREE.SphereGeometry;

  constructor(opts: PainterlyCloudSkyOptions = {}) {
    getVolumeNoiseLUT();

    const day: PainterlySkyPalette = { ...SHINKAI_DAY_PALETTE, ...opts.dayPalette };
    const sun: PainterlySkyPalette = { ...SHINKAI_SUNSET_PALETTE, ...opts.sunsetPalette };
    const towers = opts.towers ?? DEFAULT_SHINKAI_TOWERS;
    const backTowers = towers.filter((t) => (t.layer ?? 'back') === 'back');
    const frontTowers = towers.filter((t) => t.layer === 'front');
    this.towerCount = towers.length;

    const uTime = opts.timeUniform ?? uniform(0);
    const uMood = opts.moodMixUniform ?? uniform(opts.moodMix ?? 0);
    const uSun = opts.sunDirUniform ?? uniform(new THREE.Vector3(-0.76, 0.57, -0.30).normalize());

    this.timeUniform = uTime;
    this.moodMixUniform = uMood;
    this.sunDirUniform = uSun;

    const pal = (key: keyof PainterlySkyPalette): V3 => mix(c3(day[key]), c3(sun[key]), uMood);

    const d = normalize(positionLocal);
    const hh = max(d.y, float(0.0));

    // =========================================================================
    // 1. Vibrant Shinkai Sky Gradient + Sun Forward Scatter + Crisp Diagonal Cirrus
    // =========================================================================
    const skyHorizon = pal('horizon');
    const skyMid = pal('mid');
    const skyZenith = pal('zenith');
    const skyBelow = pal('below');

    let skyCol: V3 = mix(skyHorizon, skyMid, smoothstep(0.0, 0.16, hh));
    skyCol = mix(skyCol, skyZenith, smoothstep(0.12, 0.44, hh));
    skyCol = mix(skyCol, skyZenith.mul(0.82), smoothstep(0.55, 0.92, hh));

    // Warm forward-scattered sun halo
    const sunDot = max(dot(d, uSun), float(0.0));
    const sunHalo = pow(sunDot, float(7.0))
      .mul(mix(float(0.14), float(0.40), uMood))
      .add(pow(sunDot, float(64.0)).mul(mix(float(0.28), float(0.72), uMood)));
    skyCol = skyCol.add(pal('sunGlow').mul(sunHalo));

    // Crisp diagonal high-altitude cirrus brush wisps sweeping across the upper sky (1 LUT fetch)
    const cirrusDrift = uTime.mul(0.005);
    const cirrusCoord = vec3(
      d.x.mul(3.6).sub(d.y.mul(6.8)).add(cirrusDrift),
      d.y.mul(12.5).add(d.x.mul(6.0)),
      d.z.mul(3.8),
    );
    const cirrusRaw = lutFbm(cirrusCoord.mul(1.9), 3);
    const cirrusBand = smoothstep(0.16, 0.30, hh).mul(float(1.0).sub(smoothstep(0.56, 0.86, hh)));
    const cirrusMask = smoothstep(0.32, 0.86, cirrusRaw).mul(cirrusBand).mul(0.25);
    skyCol = mix(skyCol, pal('cirrus'), cirrusMask);

    // =========================================================================
    // 2. Layer A: Multi-Scale Cauliflower Cumulus Castles (Zero 3D Spheres!)
    // =========================================================================
    const backEnv = backTowers.length > 0 ? evalTowerLayerEnvelope(d, backTowers, 0.14) : float(-1.0);

    // Tangent sun vector on the sky sphere (biased slightly upward for Shinkai top-left sky illumination)
    const sunTangent = normalize(uSun.sub(d.mul(dot(d, uSun))).add(vec3(0.0, 0.45, 0.0)));
    // Macro directional shadow gradient across the cloud castle (pure ALU, zero texture fetches!)
    const backEnvSun =
      backTowers.length > 0
        ? evalTowerLayerEnvelope(normalize(d.add(sunTangent.mul(0.048))), backTowers, 0.14)
        : float(-1.0);
    const macroSlope = backEnv.sub(backEnvSun);

    // Gentle convective domain warp in 3D direction space (keeps round plump domes, zero spindly spikes!)
    const drift = vec3(uTime.mul(0.004), uTime.mul(0.001), uTime.mul(-0.002));
    const warp = lutWarpVec3(d.mul(7.0).add(drift.mul(0.5)));
    const dw = d.add(warp.mul(0.018));

    // Three-scale cauliflower sculpting:
    // - Scale 1 (15.5): bold round billowing cumulus lobes
    // - Scale 2 (31.0): crisp scalloped medium cauliflower florets budding off every lobe
    // - Scale 3 (42.0): fine 3-oct FBM gouache edge texture
    const f1Large = lutCellDist(dw.mul(15.5).add(drift));
    const f1Med = lutCellDist(dw.mul(31.0).add(vec3(3.1, 1.7, 2.4)).add(drift.mul(1.3)));
    const fineCurl = lutFbm(dw.mul(42.0).add(vec3(1.4, 4.1, -2.3)).add(drift.mul(1.5)), 3);

    const puffLarge = smoothstep(0.96, 0.12, f1Large);
    const puffMed = smoothstep(0.92, 0.16, f1Med);
    const cauliflower = max(puffLarge.mul(0.86), puffLarge.mul(0.56).add(puffMed.mul(0.50))).add(
      fineCurl.mul(0.075),
    );

    // Carve and inflate macro silhouettes into lush, plump, crisp cauliflower spires
    // Attenuate outer billow push slightly outside the macro perimeter so zero stray detached dots float in open sky!
    const outerPinch = smoothstep(-0.34, 0.08, backEnv);
    const backDensity = backEnv.add(cauliflower.sub(0.52).mul(0.68).mul(outerPinch));
    const horizonFade = smoothstep(0.006, 0.045, d.y);
    // Razor-crisp painted anime cloud edge (zero polygonal edges, zero mushy blur!)
    const backAlpha = smoothstep(0.02, 0.056, backDensity).mul(horizonFade);

    // Per-floret 3D directional lighting (sun-offset derivative at both cauliflower scales)
    const dwSun = dw.add(sunTangent.mul(0.026));
    const f1LargeSun = lutCellDist(dwSun.mul(15.5).add(drift));
    const f1MedSun = lutCellDist(dwSun.mul(31.0).add(vec3(3.1, 1.7, 2.4)).add(drift.mul(1.3)));
    const puffLargeSun = smoothstep(0.96, 0.12, f1LargeSun);
    const puffMedSun = smoothstep(0.92, 0.16, f1MedSun);
    const cauliSun = max(puffLargeSun.mul(0.86), puffLargeSun.mul(0.56).add(puffMedSun.mul(0.50)));

    // Soft-bounded floret slope prevents harsh dark ink-spots inside sunlit upper cloud crowns
    const rawSlope = cauliflower.sub(cauliSun);
    const floretSlope = max(rawSlope, float(-0.34));
    const vLift = smoothstep(0.04, 0.28, d.y);
    const lowerShadowGate = smoothstep(0.24, 0.05, d.y);
    const backLit = saturate(
      float(0.43)
        .add(floretSlope.mul(0.96))
        .add(macroSlope.mul(1.25))
        .add(vLift.mul(0.24))
        .add(puffLarge.sub(0.52).mul(0.24))
        .add(puffMed.sub(0.50).mul(0.13))
        .add(fineCurl.mul(0.04)),
    );

    // Crisp Makoto Shinkai gouache cel-ramp:
    // Deep cerulean belly stays strictly in lower shaded cores; upper towers gleam with cream, peach & airy periwinkle!
    const cBelly = pal('cloudBelly');
    const cMid = pal('cloudMidShadow');
    const cPeach = pal('cloudSilverLining');
    const cCrown = pal('cloudCrown');

    const effectiveDeep = mix(cMid, cBelly, lowerShadowGate.mul(0.85));
    let backCloudCol: V3 = mix(effectiveDeep, cMid, smoothstep(0.18, 0.36, backLit));
    backCloudCol = mix(backCloudCol, cPeach, smoothstep(0.38, 0.56, backLit));
    backCloudCol = mix(backCloudCol, cCrown, smoothstep(0.56, 0.74, backLit));

    // Bright sunlit silver-lining exclusively on sun-facing outer cauliflower edges
    const sunRim = smoothstep(0.22, 0.04, backDensity).mul(smoothstep(-0.04, 0.16, floretSlope.add(macroSlope)));
    backCloudCol = mix(backCloudCol, cCrown.mul(1.06), sunRim.mul(0.48));

    // Soft coastal marine mist at the very base near horizon
    const horizonMist = float(1.0).sub(smoothstep(0.015, 0.10, d.y));
    backCloudCol = mix(backCloudCol, mix(skyHorizon, cMid, 0.45), horizonMist.mul(0.32));

    let col: V3 = mix(skyCol, backCloudCol, backAlpha);

    // =========================================================================
    // 3. Layer B: Dramatic Sweeping Lower-Left Dark Teal Rain-Clearing Cloud Bank
    // =========================================================================
    if (frontTowers.length > 0) {
      const frontEnv = evalTowerLayerEnvelope(d, frontTowers, 0.14);
      const frontEnvSun = evalTowerLayerEnvelope(normalize(d.add(sunTangent.mul(0.038))), frontTowers, 0.14);
      const frontMacroSlope = frontEnv.sub(frontEnvSun);

      // Diagonal sea-breeze sheared cauliflower coordinates (plump billowing waves, zero swiss-cheese holes!)
      const dShear = vec3(
        d.x.add(d.y.mul(0.42)),
        d.y.mul(1.18).sub(d.x.mul(0.16)),
        d.z,
      ).add(warp.mul(0.016));

      const ff1 = lutCellDist(dShear.mul(17.5).add(drift.mul(1.4)));
      const ff2 = lutCellDist(dShear.mul(34.0).add(vec3(2.4, -1.8, 3.7)).add(drift.mul(1.6)));
      const ffFine = lutFbm(dShear.mul(44.0).add(vec3(-2.1, 3.3, 1.5)), 3);

      const fp1 = smoothstep(0.95, 0.12, ff1);
      const fp2 = smoothstep(0.90, 0.18, ff2);
      const frontCauli = max(fp1.mul(0.86), fp1.mul(0.56).add(fp2.mul(0.48))).add(ffFine.mul(0.08));

      const frontOuterPinch = smoothstep(-0.30, 0.08, frontEnv);
      const frontDensity = frontEnv.add(frontCauli.sub(0.48).mul(0.58).mul(frontOuterPinch));
      const frontHorizonFade = smoothstep(0.004, 0.032, d.y);
      const frontAlpha = smoothstep(0.02, 0.064, frontDensity).mul(frontHorizonFade);

      // True directional upper-left lighting across every rolling teal billow
      const dShearSun = dShear.add(sunTangent.mul(0.024));
      const ff1Sun = lutCellDist(dShearSun.mul(17.5).add(drift.mul(1.4)));
      const ff2Sun = lutCellDist(dShearSun.mul(34.0).add(vec3(2.4, -1.8, 3.7)).add(drift.mul(1.6)));
      const frontCauliSun = max(
        smoothstep(0.95, 0.12, ff1Sun).mul(0.86),
        smoothstep(0.95, 0.12, ff1Sun).mul(0.56).add(smoothstep(0.90, 0.18, ff2Sun).mul(0.48)),
      );
      const frontFloretSlope = max(frontCauli.sub(frontCauliSun), float(-0.34));

      const frontLit = saturate(
        float(0.34)
          .add(frontFloretSlope.mul(1.05))
          .add(frontMacroSlope.mul(1.35))
          .add(smoothstep(0.02, 0.14, d.y).mul(0.26))
          .add(fp1.sub(0.5).mul(0.20))
          .add(ffFine.mul(0.05)),
      );

      const fDeep = pal('frontDeep');
      const fMid = pal('frontMid');
      const fRim = pal('frontRim');

      let frontCol: V3 = mix(fDeep, fMid, smoothstep(0.22, 0.46, frontLit));
      frontCol = mix(frontCol, fRim, smoothstep(0.54, 0.80, frontLit));
      // Soft misty turquoise scatter hugging the lower bay horizon right above the headland
      const lowBayMist = float(1.0).sub(smoothstep(0.010, 0.062, d.y));
      frontCol = mix(frontCol, mix(fRim, skyHorizon, 0.36), lowBayMist.mul(0.30));

      col = mix(col, frontCol, frontAlpha);
    }

    // Below-horizon fill & calibrated radiance intensity
    col = mix(col, skyBelow, smoothstep(0.0, -0.05, d.y));
    const [dayInt, sunInt] = opts.intensity ?? [1.0, 1.03];
    col = col.mul(mix(float(dayInt), float(sunInt), uMood));

    const mat = new THREE.MeshBasicNodeMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      depthTest: true,
    });
    mat.fog = false;
    mat.colorNode = col;
    mat.name = 'runtime:painterlyCloudSky';

    const geo = new THREE.SphereGeometry(1, 64, 40);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.name = opts.name ?? 'painterlyCloudSkyDome';
    mesh.scale.setScalar(opts.radius ?? 3200);
    mesh.renderOrder = opts.renderOrder ?? -50;
    mesh.frustumCulled = false;

    this.geometry = geo;
    this.material = mat;
    this.mesh = mesh;
  }

  setMoodMix(mix01: number): void {
    this.moodMixUniform.value = THREE.MathUtils.clamp(mix01, 0, 1);
  }

  setSunDir(dir: THREE.Vector3): void {
    this.sunDirUniform.value.copy(dir).normalize();
  }

  update(elapsedSec: number): void {
    this.timeUniform.value = elapsedSec;
  }

  dispose(): void {
    this.geometry.dispose();
    this.material.dispose();
  }
}

export function createPainterlyCloudSky(opts: PainterlyCloudSkyOptions = {}): PainterlyCloudSkyHandle {
  return new PainterlyCloudSky(opts);
}
