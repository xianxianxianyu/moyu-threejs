import * as THREE from 'three/webgpu';
import type { Node } from 'three/webgpu';
import {
  abs,
  clamp,
  dot,
  exp,
  float,
  max,
  mix,
  normalize,
  positionLocal,
  positionWorld,
  pow,
  saturate,
  sin,
  smoothstep,
  uniform,
  uv,
  vec2,
  vec3,
} from 'three/tsl';
import { getVolumeNoiseLUT, lutCellDist, lutFbm, lutNoise, lutWarpVec3 } from '@/runtime';
import type { SmokeMieScatterParams, SmokeMieScatterResult } from './index';

type F = Node<'float'>;
type V3 = Node<'vec3'>;

const makeFloatUniform = (v: number) => uniform(v);
const makeVec3Uniform = (v: THREE.Vector3) => uniform(v);
export type BattlefieldFloatUniform = ReturnType<typeof makeFloatUniform>;
export type BattlefieldVec3Uniform = ReturnType<typeof makeVec3Uniform>;

const DEG = Math.PI / 180;
const c3 = (h: string): V3 => {
  const c = new THREE.Color(h);
  return vec3(c.r, c.g, c.b);
};

/** Azimuth (deg: 0 = -Z, -X = left, +X = right) and elevation (deg) to unit 3D sky direction. */
export function battleSkyDir(azDeg: number, elDeg: number): [number, number, number] {
  const az = azDeg * DEG;
  const el = elDeg * DEG;
  const ce = Math.cos(el);
  return [Math.sin(az) * ce, Math.sin(el), -Math.cos(az) * ce];
}

/**
 * Q3 `photoreal-gritty` Pure TSL Operator (`SmokeMieScatterOp`):
 * Henyey-Greenstein anisotropic Mie forward scattering for backlit combat smoke & dust clouds.
 * 100% dual-backend WebGPU + WebGL2 safe, zero loops.
 */
export function smokeMieScatter(params: SmokeMieScatterParams): SmokeMieScatterResult {
  const viewDir = normalize(params.worldPos.sub(params.cameraPos));
  const cosTheta = dot(viewDir, normalize(params.sunDir));
  const g = float(Math.max(-0.85, Math.min(0.88, params.anisotropyG)));
  const g2 = g.mul(g);
  const denom = pow(max(float(1).add(g2).sub(g.mul(2).mul(cosTheta)), float(0.04)), float(1.5));
  const hgPhase = float(1).sub(g2).div(denom.mul(12.56637));
  const forwardGlow = saturate(hgPhase.mul(0.85));

  const trans = exp(params.smokeDensity.negate().mul(1.65));
  const scatterTerm = forwardGlow.mul(float(0.35).add(trans.mul(0.65)));
  const color = mix(params.ashTint, params.sunScatterTint, saturate(scatterTerm));
  const opacity = saturate(float(1).sub(trans));
  return { color, opacity };
}

export interface CombatSmokePlumeSpec {
  /** Sky dome direction (normalized automatically) where this billowing plume column rises. */
  dir: [number, number, number];
  /** Angular [horizontal, vertical] half-extents in radians. */
  size: [number, number];
  /** Windward diagonal lean per unit vertical offset (+ leans right with prevailing breeze). */
  lean?: number;
  /** Density weight multiplier (default 1.0). */
  weight?: number;
  /** Fire under-glow weight (0 = pure sunlit dust smoke, 1 = actively fed by burning building below). */
  fireUnderGlow?: number;
}

export interface BattlefieldSkyPalette {
  zenith: string;
  midSky: string;
  horizonHaze: string;
  belowHorizon: string;
  sunDiscGlow: string;
  dustShaftTint: string;
  smokeLitRim: string;
  smokeMidBody: string;
  smokeShadowCore: string;
  fireGlowCore: string;
  fireGlowRim: string;
}

/** Daylight Dust Siege palette anchored to Battlefield 6 Siege of Cairo hero reference. */
export const BATTLEFIELD_DAY_PALETTE: Readonly<BattlefieldSkyPalette> = {
  zenith: '#726d64',
  midSky: '#a89c8a',
  horizonHaze: '#e2d4bc',
  belowHorizon: '#5f574c',
  sunDiscGlow: '#fff2d8',
  dustShaftTint: '#ebd9bc',
  smokeLitRim: '#d7c8b0',
  smokeMidBody: '#5b534b',
  smokeShadowCore: '#221f1d',
  fireGlowCore: '#ff9630',
  fireGlowRim: '#c84b14',
};

/** Dusk Firestorm palette — rich slate-indigo twilight sky lit violently from below by amber-orange conflagration. */
export const BATTLEFIELD_DUSK_PALETTE: Readonly<BattlefieldSkyPalette> = {
  zenith: '#1a2740',
  midSky: '#314260',
  horizonHaze: '#85533e',
  belowHorizon: '#231b1b',
  sunDiscGlow: '#ffa452',
  dustShaftTint: '#db7c42',
  smokeLitRim: '#b86234',
  smokeMidBody: '#383038',
  smokeShadowCore: '#151620',
  fireGlowCore: '#ffc050',
  fireGlowRim: '#e84612',
};

/**
 * Default billowing combat smoke plumes matching the Battlefield 6 hero corridor composition:
 * - Sculpted towering cauliflower smoke columns rising cleanly in upper-left (-23° to -6° azimuth, 10°–29° elev)
 * - Right side left open & luminous for the blinding diagonal Mie sun-haze shaft!
 * - Distant perimeter smoke banks around 360° horizon for orbit completeness
 */
export const DEFAULT_BATTLEFIELD_PLUMES: ReadonlyArray<CombatSmokePlumeSpec> = [
  // 1. Primary hero upper-left cauliflower smoke head (bold silhouette directly in upper-left of hero frame!)
  { dir: battleSkyDir(-18.5, 22.5), size: [0.135, 0.140], lean: 0.22, weight: 1.28, fireUnderGlow: 0.72 },
  // 2. Lower billowing base lobe erupting directly above the burning left roofline
  { dir: battleSkyDir(-21.5, 12.5), size: [0.125, 0.105], lean: 0.18, weight: 1.25, fireUnderGlow: 1.0 },
  // 3. Mid-left secondary cauliflower turret curling right toward the sun-haze gap
  { dir: battleSkyDir(-10.5, 16.5), size: [0.118, 0.110], lean: 0.26, weight: 1.08, fireUnderGlow: 0.65 },
  // 4. High upper-left drifting crown puff
  { dir: battleSkyDir(-15.5, 31.0), size: [0.145, 0.105], lean: 0.28, weight: 0.92, fireUnderGlow: 0.22 },
  // 5. Lower-center hazy smoke collar behind the blasted right shoulder
  { dir: battleSkyDir(-4.5, 11.5), size: [0.105, 0.082], lean: 0.20, weight: 0.72, fireUnderGlow: 0.58 },
  // 6. Far-left flank continuation plume (visible when panning left / flank preset)
  { dir: battleSkyDir(-42.0, 17.0), size: [0.165, 0.135], lean: 0.20, weight: 0.96, fireUnderGlow: 0.45 },
  // 7. Distant right-side city fire smoke plume (visible on right pan / overview)
  { dir: battleSkyDir(44.0, 15.0), size: [0.155, 0.115], lean: 0.18, weight: 0.78, fireUnderGlow: 0.35 },
  // 8. Rear 360° perimeter horizon smoke column
  { dir: battleSkyDir(155.0, 14.5), size: [0.185, 0.120], lean: 0.15, weight: 0.72, fireUnderGlow: 0.30 },
];

export interface BattlefieldSkyDomeOptions {
  radius?: number;
  renderOrder?: number;
  moodMix?: number;
  timeUniform?: BattlefieldFloatUniform;
  moodMixUniform?: BattlefieldFloatUniform;
  sunDirUniform?: BattlefieldVec3Uniform;
  dayPalette?: Partial<BattlefieldSkyPalette>;
  duskPalette?: Partial<BattlefieldSkyPalette>;
  plumes?: ReadonlyArray<CombatSmokePlumeSpec>;
  name?: string;
}

export interface BattlefieldSkyDomeHandle {
  readonly mesh: THREE.Mesh;
  readonly material: THREE.MeshBasicNodeMaterial;
  readonly timeUniform: BattlefieldFloatUniform;
  readonly moodMixUniform: BattlefieldFloatUniform;
  readonly sunDirUniform: BattlefieldVec3Uniform;
  setMoodMix(mix01: number): void;
  setSunDir(dir: THREE.Vector3): void;
  update(elapsedSec: number): void;
  dispose(): void;
}

/**
 * Q3 `photoreal-gritty` Procedural Combat Sky Dome (`battlefieldSmokeFireSky`):
 * Renders a 360° war-torn hazy sky with:
 * - Choked desert-urban dust gradient + intense diagonal Mie sun-haze shaft
 * - Multi-layered cauliflower combat smoke plumes sculpted via Q1 `VolumeNoiseLUT`
 *   (domain-warped FBM + Worley billow lobes — STRICTLY ZERO 3D sphere-ball clouds!)
 * - Bottom-up fiery amber-orange under-lighting where plumes rise above burning city blocks
 * - Seamless Day Dust Siege <-> Dusk Firestorm mood crossfade
 */
export function createBattlefieldSkyDome(opts: BattlefieldSkyDomeOptions = {}): BattlefieldSkyDomeHandle {
  getVolumeNoiseLUT();

  const radius = opts.radius ?? 420;
  const timeU = opts.timeUniform ?? makeFloatUniform(0);
  const moodU = opts.moodMixUniform ?? makeFloatUniform(opts.moodMix ?? 0);
  // Default sun cutting diagonally from upper-center-left through the dust corridor
  const defaultSun = new THREE.Vector3(...battleSkyDir(-4.0, 24.0)).normalize();
  const sunDirU = opts.sunDirUniform ?? makeVec3Uniform(defaultSun);

  const dayPal: BattlefieldSkyPalette = { ...BATTLEFIELD_DAY_PALETTE, ...opts.dayPalette };
  const duskPal: BattlefieldSkyPalette = { ...BATTLEFIELD_DUSK_PALETTE, ...opts.duskPalette };
  const plumes = opts.plumes ?? DEFAULT_BATTLEFIELD_PLUMES;

  const mixPal = (dHex: string, kHex: string): V3 => mix(c3(dHex), c3(kHex), moodU);
  const colZenith = mixPal(dayPal.zenith, duskPal.zenith);
  const colMid = mixPal(dayPal.midSky, duskPal.midSky);
  const colHorizon = mixPal(dayPal.horizonHaze, duskPal.horizonHaze);
  const colBelow = mixPal(dayPal.belowHorizon, duskPal.belowHorizon);
  const colSunGlow = mixPal(dayPal.sunDiscGlow, duskPal.sunDiscGlow);
  const colShaft = mixPal(dayPal.dustShaftTint, duskPal.dustShaftTint);
  const colSmokeRim = mixPal(dayPal.smokeLitRim, duskPal.smokeLitRim);
  const colSmokeMid = mixPal(dayPal.smokeMidBody, duskPal.smokeMidBody);
  const colSmokeDeep = mixPal(dayPal.smokeShadowCore, duskPal.smokeShadowCore);
  const colFireCore = mixPal(dayPal.fireGlowCore, duskPal.fireGlowCore);
  const colFireRim = mixPal(dayPal.fireGlowRim, duskPal.fireGlowRim);

  const dir = normalize(positionLocal);
  const elev = dir.y;
  const sunDir = normalize(sunDirU);
  const sunDot = dot(dir, sunDir);

  // 1. Dusty sky backdrop gradient + subtle stratified high smoke veil
  const tLow = smoothstep(-0.04, 0.22, elev);
  const tHigh = smoothstep(0.16, 0.72, elev);
  let sky: V3 = mix(colHorizon, colMid, tLow);
  sky = mix(sky, colZenith, tHigh);
  sky = mix(colBelow, sky, smoothstep(-0.14, 0.01, elev));

  const driftVec = vec3(timeU.mul(0.012), timeU.mul(-0.018), timeU.mul(0.008));
  const veilCoord = dir.mul(vec3(3.4, 5.2, 3.4)).add(driftVec.mul(0.45));
  const veilFbm = lutFbm(veilCoord, 3).mul(0.5).add(0.5);
  const veilMask = smoothstep(0.04, 0.35, elev).mul(float(1).sub(smoothstep(0.45, 0.85, elev)));
  sky = mix(sky, colHorizon.mul(1.06), veilFbm.mul(veilMask).mul(0.24));

  // 2. Intense backlit Mie forward-scattered sun-haze & diagonal dusty god-ray shafts
  const sunHaloWide = pow(max(sunDot, float(0)), float(4.0));
  const sunHaloMid = pow(max(sunDot, float(0)), float(16.0));
  const sunCore = pow(max(sunDot, float(0)), float(80.0));
  const horizonBoost = float(1).sub(smoothstep(0.0, 0.52, max(elev, float(0))));

  const sunRight = normalize(vec3(sunDir.z.negate(), float(0), sunDir.x));
  const sunUp = normalize(vec3(float(0), float(1), float(0)).sub(sunDir.mul(sunDir.y)));
  const relX = dot(dir, sunRight);
  const relY = dot(dir, sunUp);
  const rayCoord = relX.mul(0.84).add(relY.mul(0.54));
  const rayNoise = lutFbm(vec3(rayCoord.mul(9.5), elev.mul(1.2), timeU.mul(0.02)), 2).mul(0.5).add(0.5);
  const rayCone = smoothstep(0.55, 0.96, sunDot).mul(smoothstep(-0.02, 0.38, elev));
  const dustShaft = pow(saturate(rayNoise.mul(1.15).sub(0.15)), float(1.5)).mul(rayCone);

  sky = sky
    .add(colShaft.mul(sunHaloWide.mul(0.46).mul(float(0.55).add(horizonBoost.mul(0.45)))))
    .add(colSunGlow.mul(sunHaloMid.mul(0.52).add(sunCore.mul(0.58))))
    .add(colShaft.mul(dustShaft.mul(0.32)));

  // 3. Sculpted billowing cauliflower combat smoke plumes (domain-warped LUT FBM + Worley cells)
  const smokeWarp = lutWarpVec3(dir.mul(6.2).add(driftVec)).mul(0.14);
  const billowCell = float(1).sub(clamp(lutCellDist(dir.mul(15.0).add(smokeWarp.mul(2.4)).add(driftVec.mul(1.6))), 0, 1));
  const fineBillow = lutFbm(dir.mul(24.0).add(smokeWarp.mul(3.0)).add(driftVec.mul(2.2)), 3).mul(0.5).add(0.5);
  const cauliflower = saturate(billowCell.mul(0.62).add(fineBillow.mul(0.38)));

  let totalDensity: F = float(0);
  let weightedLit: F = float(0);
  let weightedFire: F = float(0);

  for (const plume of plumes) {
    const pDir = new THREE.Vector3(...plume.dir).normalize();
    const right = new THREE.Vector3(-pDir.z, 0, pDir.x).normalize();
    const up = new THREE.Vector3().crossVectors(right, pDir).normalize();
    const lean = plume.lean ?? 0.2;
    const weight = plume.weight ?? 1.0;
    const fireW = plume.fireUnderGlow ?? 0.4;

    const pDirNode = vec3(pDir.x, pDir.y, pDir.z);
    const rightNode = vec3(right.x, right.y, right.z);
    const upNode = vec3(up.x, up.y, up.z);

    const dx0 = dot(dir, rightNode);
    const dy = dot(dir, upNode);
    const frontGate = smoothstep(0.15, 0.65, dot(dir, pDirNode));
    const dx = dx0.sub(dy.mul(lean));

    const widthProfile = float(1).add(clamp(dy.div(float(plume.size[1])), -0.8, 1.0).mul(0.28));
    const nx = dx.div(float(plume.size[0]).mul(widthProfile));
    const ny = dy.div(float(plume.size[1]));
    const r2 = nx.mul(nx).add(ny.mul(ny));
    const warpR = r2.add(smokeWarp.x.mul(0.58)).add(cauliflower.sub(0.5).mul(0.55));
    const env = smoothstep(1.22, 0.14, warpR).mul(frontGate);

    const dPlume = saturate(env.mul(float(0.65).add(cauliflower.mul(0.65))).sub(0.12).mul(1.52)).mul(float(weight));

    // High-contrast cauliflower lighting: bright sunlit upper-right crests vs deep charcoal bellies
    const litGrad = saturate(
      ny.mul(0.48)
        .add(nx.mul(0.42))
        .add(cauliflower.mul(0.52))
        .add(0.18),
    );
    const fireBase = smoothstep(0.32, -0.85, ny)
      .mul(smoothstep(1.1, 0.0, abs(nx)))
      .mul(float(fireW));

    totalDensity = max(totalDensity, dPlume);
    weightedLit = max(weightedLit, litGrad.mul(dPlume));
    weightedFire = max(weightedFire, fireBase.mul(dPlume));
  }

  const smokeAlpha = saturate(totalDensity);
  const litNorm = saturate(weightedLit.div(max(totalDensity, float(0.001))));
  const fireNorm = saturate(weightedFire.div(max(totalDensity, float(0.001))));

  // Three-tone volumetric smoke shading: deep shadow core -> taupe mid-body -> bright sunlit rim
  let smokeCol: V3 = mix(colSmokeDeep, colSmokeMid, smoothstep(0.16, 0.56, litNorm));
  smokeCol = mix(smokeCol, colSmokeRim, smoothstep(0.56, 0.90, litNorm));
  const silverRim = pow(max(sunDot, float(0)), float(5.0)).mul(float(1).sub(smokeAlpha.mul(0.45)));
  smokeCol = smokeCol.add(colShaft.mul(silverRim.mul(0.42)));
  const fireBoost = mix(float(0.95), float(1.85), moodU);
  const underGlow = mix(colFireRim, colFireCore, smoothstep(0.25, 0.82, fireNorm));
  smokeCol = smokeCol.add(underGlow.mul(fireNorm.mul(fireBoost).mul(0.75)));

  const leftBurnAz = smoothstep(-0.68, -0.32, dir.x).mul(smoothstep(0.18, -0.18, dir.x)).mul(smoothstep(0.1, -0.4, dir.z));
  const burnFlicker = sin(timeU.mul(4.5).add(dir.x.mul(22.0))).mul(0.12).add(0.88);
  const burnHorizonBand = smoothstep(0.14, 0.015, elev).mul(smoothstep(-0.04, 0.015, elev)).mul(leftBurnAz).mul(burnFlicker);

  let finalSky: V3 = mix(sky, smokeCol, smokeAlpha.mul(0.96));
  finalSky = finalSky.add(colFireCore.mul(burnHorizonBand.mul(mix(float(0.42), float(1.05), moodU))));

  const material = new THREE.MeshBasicNodeMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
  });
  material.colorNode = finalSky;

  const geometry = new THREE.SphereGeometry(radius, 48, 32);
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = opts.name ?? 'battlefieldSmokeFireSkyDome';
  mesh.renderOrder = opts.renderOrder ?? -50;
  mesh.frustumCulled = false;

  return {
    mesh,
    material,
    timeUniform: timeU,
    moodMixUniform: moodU,
    sunDirUniform: sunDirU,
    setMoodMix(mix01: number) {
      moodU.value = Math.max(0, Math.min(1, mix01));
    },
    setSunDir(d: THREE.Vector3) {
      sunDirU.value.copy(d).normalize();
    },
    update(elapsedSec: number) {
      timeU.value = elapsedSec;
    },
    dispose() {
      geometry.dispose();
      material.dispose();
    },
  };
}

export interface SmokeCurtainMaterialOptions {
  timeUniform: BattlefieldFloatUniform;
  moodMixUniform: BattlefieldFloatUniform;
  sunDirUniform: BattlefieldVec3Uniform;
  /** Base opacity multiplier (default 0.72). */
  opacity?: number;
  /** Fire under-glow intensity on lower half of the plume curtain (default 0.48). */
  fireGlow?: number;
  /** Unique noise phase offset so layered curtains never repeat identically. */
  phaseOffset?: [number, number, number];
  /** Whether scene fog affects this curtain (default false so tall combat plumes keep strong contrast!). */
  useFog?: boolean;
}

/**
 * Q3 `photoreal-gritty` Volumetric 3D Smoke Plume Curtain Material (Billboard / Crossed-Card):
 * Replaces primitive sphere clouds with LUT-warped cauliflower smoke curtains featuring
 * crisp sunlit upper rims, deep smoky undersides, upward drift animation, and bottom-up fire bounce glow.
 */
export function createSmokePlumeCurtainMaterial(opts: SmokeCurtainMaterialOptions): THREE.MeshBasicNodeMaterial {
  getVolumeNoiseLUT();
  const { timeUniform: timeU, moodMixUniform: moodU, sunDirUniform: sunDirU } = opts;
  const baseOp = opts.opacity ?? 0.72;
  const fireGlow = opts.fireGlow ?? 0.48;
  const off = opts.phaseOffset ?? [0, 0, 0];

  const vUv = uv();
  const centered = vUv.sub(vec2(0.5, 0.5));
  const radial = centered.x.mul(centered.x).mul(3.1).add(centered.y.mul(centered.y).mul(2.9));

  // Rising turbulent cauliflower smoke coordinates via Q1 VolumeNoiseLUT
  const pSmoke = vec3(
    vUv.x.mul(2.8).add(off[0]).sub(timeU.mul(0.04)),
    vUv.y.mul(2.9).add(off[1]).sub(timeU.mul(0.10)),
    float(off[2]).add(timeU.mul(0.02)),
  );
  const warp = lutWarpVec3(pSmoke.mul(0.55)).mul(0.38);
  const cellPuff = float(1).sub(clamp(lutCellDist(pSmoke.mul(1.65).add(warp)), 0, 1));
  const fbmDetail = lutFbm(pSmoke.mul(2.4).add(warp.mul(1.2)), 3).mul(0.5).add(0.5);
  const cauliflower = saturate(cellPuff.mul(0.68).add(fbmDetail.mul(0.32)));

  const edgeFade = smoothstep(0.0, 0.24, vUv.x)
    .mul(smoothstep(1.0, 0.76, vUv.x))
    .mul(smoothstep(0.0, 0.22, vUv.y))
    .mul(smoothstep(1.0, 0.74, vUv.y));
  const shape = smoothstep(1.06, 0.14, radial.add(cauliflower.sub(0.5).mul(0.75))).mul(edgeFade);
  const alpha = saturate(shape.mul(float(0.64).add(cauliflower.mul(0.72))).mul(float(baseOp)));

  // High-contrast sunlit upper-right rim vs deep charcoal-brown shadowed belly
  const lit = saturate(vUv.y.mul(0.46).add(vUv.x.mul(0.34)).add(cauliflower.mul(0.62)).sub(0.16));
  const dayLit = c3(BATTLEFIELD_DAY_PALETTE.smokeLitRim);
  const dayMid = c3(BATTLEFIELD_DAY_PALETTE.smokeMidBody);
  const dayDeep = c3(BATTLEFIELD_DAY_PALETTE.smokeShadowCore);
  const duskLit = c3(BATTLEFIELD_DUSK_PALETTE.smokeLitRim);
  const duskMid = c3(BATTLEFIELD_DUSK_PALETTE.smokeMidBody);
  const duskDeep = c3(BATTLEFIELD_DUSK_PALETTE.smokeShadowCore);

  const cLit = mix(dayLit, duskLit, moodU);
  const cMid = mix(dayMid, duskMid, moodU);
  const cDeep = mix(dayDeep, duskDeep, moodU);

  let col: V3 = mix(cDeep, cMid, smoothstep(0.16, 0.56, lit));
  col = mix(col, cLit, smoothstep(0.56, 0.90, lit));

  const mie = smokeMieScatter({
    worldPos: positionWorld,
    cameraPos: vec3(float(0), float(1.7), float(14)),
    sunDir: sunDirU,
    anisotropyG: 0.55,
    smokeDensity: alpha,
    ashTint: col,
    sunScatterTint: mix(c3('#e8d9bf'), c3('#d97a40'), moodU),
  });
  col = mix(col, mie.color, 0.22);

  // Fiery amber-orange under-lighting at the bottom of smoke plumes
  const underMask = smoothstep(0.55, 0.04, vUv.y).mul(cauliflower).mul(float(fireGlow));
  const fireCol = mix(c3('#ff7a20'), c3('#ffb23e'), moodU);
  col = col.add(fireCol.mul(underMask.mul(mix(float(0.62), float(1.48), moodU))));

  const mat = new THREE.MeshBasicNodeMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    fog: opts.useFog ?? false,
  });
  mat.colorNode = col;
  mat.opacityNode = alpha;
  return mat;
}

export interface CombatFireCurtainOptions {
  timeUniform: BattlefieldFloatUniform;
  moodMixUniform: BattlefieldFloatUniform;
  /** Emissive intensity for selective MRT bloom (default 3.8). */
  intensity?: number;
  phaseOffset?: number;
}

/**
 * Q3 `photoreal-gritty` Animated Rooftop Fire Tongue Curtain Material:
 * Layered turbulent flames rising behind burning building parapets with selective MRT `emissiveNode`
 * so `AdaptivePostStack` bloom adds natural hot amber-orange halation without washing out daylight concrete.
 */
export function createCombatFireCurtainMaterial(opts: CombatFireCurtainOptions): THREE.MeshBasicNodeMaterial {
  getVolumeNoiseLUT();
  const { timeUniform: timeU, moodMixUniform: moodU } = opts;
  const intensity = opts.intensity ?? 3.8;
  const phase = opts.phaseOffset ?? 0;

  const vUv = uv();
  const xDist = abs(vUv.x.sub(0.5)).mul(2.0);
  const taper = float(1).sub(vUv.y.mul(0.55));
  const pFlame = vec3(
    vUv.x.mul(4.5).add(float(phase)),
    vUv.y.mul(3.4).sub(timeU.mul(1.85)),
    float(phase * 0.7).add(timeU.mul(0.35)),
  );
  const n1 = lutFbm(pFlame, 3).mul(0.5).add(0.5);
  const n2 = lutNoise(pFlame.mul(2.4)).mul(0.5).add(0.5);
  const turb = n1.mul(0.68).add(n2.mul(0.32));

  const body = smoothstep(taper.add(0.05), float(0.0), xDist.add(turb.sub(0.5).mul(0.62)));
  const vert = smoothstep(0.0, 0.14, vUv.y).mul(smoothstep(1.0, 0.15, vUv.y.add(turb.sub(0.5).mul(0.52))));
  const mask = saturate(body.mul(vert).mul(1.55).sub(0.18));

  const coreHeat = saturate(mask.mul(float(1.15).sub(vUv.y.mul(0.65))));
  const colOuter = c3('#c82a08');
  const colMid = c3('#ff6e14');
  const colHot = c3('#ffe284');
  let flameCol: V3 = mix(colOuter, colMid, smoothstep(0.15, 0.55, coreHeat));
  flameCol = mix(flameCol, colHot, smoothstep(0.58, 0.92, coreHeat));

  const moodBoost = mix(float(1.0), float(1.45), moodU);
  const emissive = flameCol.mul(float(intensity)).mul(moodBoost).mul(mask);

  const mat = new THREE.MeshBasicNodeMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.NormalBlending,
    fog: false,
  });
  mat.colorNode = flameCol.mul(1.4);
  mat.emissiveNode = emissive;
  mat.opacityNode = saturate(mask.mul(0.95));
  return mat;
}
