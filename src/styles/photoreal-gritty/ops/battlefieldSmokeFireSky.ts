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

/**
 * Daylight Dust Siege palette anchored to Battlefield 6 Siege of Cairo hero reference:
 * Bright golden-khaki backlit Mie dust horizon + sculpted cauliflower smoke with luminous
 * sunlit cream-ochre upper-right crests and cool slate-taupe shadowed bellies (NOT flat dark grey!).
 */
export const BATTLEFIELD_DAY_PALETTE: Readonly<BattlefieldSkyPalette> = {
  zenith: '#7d786f',
  midSky: '#b7ab98',
  horizonHaze: '#eadec8',
  belowHorizon: '#686055',
  sunDiscGlow: '#fff6e0',
  dustShaftTint: '#f4e5c8',
  smokeLitRim: '#e6d9c4',
  smokeMidBody: '#7e766d',
  smokeShadowCore: '#32373e',
  fireGlowCore: '#ff9630',
  fireGlowRim: '#c94c14',
};

/** Dusk Firestorm palette — luminous twilight slate-indigo zenith lit dramatically by amber conflagration below. */
export const BATTLEFIELD_DUSK_PALETTE: Readonly<BattlefieldSkyPalette> = {
  zenith: '#1e2f4d',
  midSky: '#35496c',
  horizonHaze: '#8c5a44',
  belowHorizon: '#252028',
  sunDiscGlow: '#ffa858',
  dustShaftTint: '#de8146',
  smokeLitRim: '#c27042',
  smokeMidBody: '#433b4a',
  smokeShadowCore: '#1c2233',
  fireGlowCore: '#ffc050',
  fireGlowRim: '#e84612',
};

/**
 * Sculpted towering cauliflower combat smoke plumes matching Battlefield 6 Siege of Cairo:
 * - Multi-lobe billowing cauliflower towers rising cleanly behind the left burning block (-24° to -8° az)
 * - Luminous golden-khaki Mie dust sun-haze breach pouring diagonally from center-left (-2° to +10° az)
 * - Distant 360° perimeter smoke banks for orbit completeness
 */
export const DEFAULT_BATTLEFIELD_PLUMES: ReadonlyArray<CombatSmokePlumeSpec> = [
  // 1. Hero upper-left cauliflower head (iconic billowing turret catching sunlit warm rim!)
  { dir: battleSkyDir(-19.5, 22.0), size: [0.125, 0.132], lean: 0.20, weight: 1.24, fireUnderGlow: 0.62 },
  // 2. Lower base lobe erupting right behind the left burning roofline
  { dir: battleSkyDir(-22.5, 11.8), size: [0.118, 0.098], lean: 0.16, weight: 1.22, fireUnderGlow: 0.95 },
  // 3. Mid-left curling secondary cauliflower crest catching bright upper-right sun edge
  { dir: battleSkyDir(-11.8, 16.0), size: [0.108, 0.102], lean: 0.24, weight: 1.05, fireUnderGlow: 0.55 },
  // 4. High upper-left crown puff dissolving into smoky sky
  { dir: battleSkyDir(-16.0, 30.5), size: [0.138, 0.098], lean: 0.28, weight: 0.88, fireUnderGlow: 0.18 },
  // 5. Subtle lower-center smoke drift softening the horizon gap without blocking the sun-haze shaft
  { dir: battleSkyDir(-5.5, 10.5), size: [0.095, 0.075], lean: 0.22, weight: 0.64, fireUnderGlow: 0.50 },
  // 6. Far-left flank continuation plume (Flank & Overview presets)
  { dir: battleSkyDir(-42.0, 17.0), size: [0.165, 0.135], lean: 0.20, weight: 0.96, fireUnderGlow: 0.42 },
  // 7. Distant right-side city smoke plume
  { dir: battleSkyDir(44.0, 15.0), size: [0.155, 0.115], lean: 0.18, weight: 0.78, fireUnderGlow: 0.30 },
  // 8. Rear 360° perimeter horizon smoke column
  { dir: battleSkyDir(155.0, 14.5), size: [0.185, 0.120], lean: 0.15, weight: 0.72, fireUnderGlow: 0.25 },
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
 * Renders a 360° Frostbite war-torn hazy sky with:
 * - Luminous golden-khaki backlit dust horizon & diagonal crepuscular god-ray shafts
 * - Directionally-lit sculpted cauliflower combat smoke plumes via Q1 `VolumeNoiseLUT`
 *   (bright warm sunlit cream-grey upper-right edges vs cool slate-grey undersides — ZERO spheres!)
 * - Warm amber-orange under-lighting where plumes rise above distant burning rooftops
 * - Seamless Daylight Dust Siege <-> Dusk Firestorm mood crossfade
 */
export function createBattlefieldSkyDome(opts: BattlefieldSkyDomeOptions = {}): BattlefieldSkyDomeHandle {
  getVolumeNoiseLUT();

  const radius = opts.radius ?? 420;
  const timeU = opts.timeUniform ?? makeFloatUniform(0);
  const moodU = opts.moodMixUniform ?? makeFloatUniform(opts.moodMix ?? 0);
  const defaultSun = new THREE.Vector3(...battleSkyDir(-2.5, 22.0)).normalize();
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

  // 1. Dusty sky backdrop gradient + stratified high atmospheric dust veil
  const tLow = smoothstep(-0.04, 0.24, elev);
  const tHigh = smoothstep(0.18, 0.72, elev);
  let sky: V3 = mix(colHorizon, colMid, tLow);
  sky = mix(sky, colZenith, tHigh);
  sky = mix(colBelow, sky, smoothstep(-0.14, 0.01, elev));

  const driftVec = vec3(timeU.mul(0.010), timeU.mul(-0.016), timeU.mul(0.006));
  const veilCoord = dir.mul(vec3(3.4, 5.2, 3.4)).add(driftVec.mul(0.45));
  const veilFbm = lutFbm(veilCoord, 3).mul(0.5).add(0.5);
  const veilMask = smoothstep(0.04, 0.36, elev).mul(float(1).sub(smoothstep(0.48, 0.85, elev)));
  sky = mix(sky, colHorizon.mul(1.08), veilFbm.mul(veilMask).mul(0.26));

  // 2. Luminous backlit Mie forward-scattered sun-haze & diagonal crepuscular dust shafts
  const sunHaloWide = pow(max(sunDot, float(0)), float(3.4));
  const sunHaloMid = pow(max(sunDot, float(0)), float(14.0));
  const sunCore = pow(max(sunDot, float(0)), float(64.0));
  const horizonBoost = float(1).sub(smoothstep(0.0, 0.56, max(elev, float(0))));

  const sunRight = normalize(vec3(sunDir.z.negate(), float(0), sunDir.x));
  const sunUp = normalize(vec3(float(0), float(1), float(0)).sub(sunDir.mul(sunDir.y)));
  const relX = dot(dir, sunRight);
  const relY = dot(dir, sunUp);
  // Diagonal rays slanting down-right across the corridor (~34°)
  const rayCoord = relX.mul(0.83).add(relY.mul(0.56));
  const rayNoise = lutFbm(vec3(rayCoord.mul(8.5), elev.mul(1.1), timeU.mul(0.018)), 2).mul(0.5).add(0.5);
  const rayCone = smoothstep(0.48, 0.94, sunDot).mul(smoothstep(-0.02, 0.42, elev));
  const dustShaft = pow(saturate(rayNoise.mul(1.2).sub(0.14)), float(1.45)).mul(rayCone);

  sky = sky
    .add(colShaft.mul(sunHaloWide.mul(0.56).mul(float(0.52).add(horizonBoost.mul(0.48)))))
    .add(colSunGlow.mul(sunHaloMid.mul(0.62).add(sunCore.mul(0.68))))
    .add(colShaft.mul(dustShaft.mul(0.42)));

  // 3. Sculpted directionally-lit cauliflower combat smoke plumes (domain-warped LUT FBM + soft Worley billows)
  const smokeWarp = lutWarpVec3(dir.mul(5.8).add(driftVec)).mul(0.16);
  const billowA = float(1).sub(clamp(lutCellDist(dir.mul(12.5).add(smokeWarp.mul(2.4)).add(driftVec.mul(1.4))), 0, 1));
  const fineBillow = lutFbm(dir.mul(18.0).add(smokeWarp.mul(3.2)).add(driftVec.mul(1.8)), 3).mul(0.5).add(0.5);
  const fineBillowSun = lutFbm(dir.add(sunDir.mul(0.038)).mul(18.0).add(smokeWarp.mul(3.2)).add(driftVec.mul(1.8)), 3).mul(0.5).add(0.5);
  const billowRidge = clamp(fineBillow.sub(fineBillowSun).mul(1.45).add(0.52), 0, 1);

  const cauliflower = saturate(fineBillow.mul(0.64).add(billowA.mul(0.36)));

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
    const warpR = r2.add(smokeWarp.x.mul(0.55)).add(cauliflower.sub(0.5).mul(0.58));
    const env = smoothstep(1.20, 0.16, warpR).mul(frontGate);

    const dPlume = saturate(env.mul(float(0.66).add(cauliflower.mul(0.64))).sub(0.14).mul(1.56)).mul(float(weight));

    // Directional volumetric lighting: bright sunlit upper-right crests + self-shadowed cool slate undersides!
    const litGrad = saturate(
      ny.mul(0.42)
        .add(nx.mul(0.46))
        .add(billowRidge.mul(0.44))
        .add(cauliflower.mul(0.32))
        .add(0.08),
    );
    const fireBase = smoothstep(0.28, -0.85, ny)
      .mul(smoothstep(1.05, 0.0, abs(nx)))
      .mul(float(fireW));

    totalDensity = max(totalDensity, dPlume);
    weightedLit = max(weightedLit, litGrad.mul(dPlume));
    weightedFire = max(weightedFire, fireBase.mul(dPlume));
  }

  const smokeAlpha = saturate(totalDensity);
  const litNorm = saturate(weightedLit.div(max(totalDensity, float(0.001))));
  const fireNorm = saturate(weightedFire.div(max(totalDensity, float(0.001))));

  // Sculpted 3-stop directional smoke shading (cool slate shadow -> dusty taupe mid -> luminous sunlit cream rim)
  let smokeCol: V3 = mix(colSmokeDeep, colSmokeMid, smoothstep(0.18, 0.56, litNorm));
  smokeCol = mix(smokeCol, colSmokeRim, smoothstep(0.52, 0.86, litNorm));
  // Sunlit silver-lining edge scatter where sun hits thin outer cauliflower billows
  const silverRim = pow(max(sunDot, float(0)), float(4.0))
    .mul(smoothstep(0.15, 0.65, smokeAlpha))
    .mul(float(1).sub(smokeAlpha.mul(0.52)));
  smokeCol = smokeCol.add(colSunGlow.mul(silverRim.mul(0.58)));
  // Naturalistic warm amber-orange under-lighting from distant rooftop fires
  const fireBoost = mix(float(0.88), float(1.75), moodU);
  const underGlow = mix(colFireRim, colFireCore, smoothstep(0.25, 0.82, fireNorm));
  smokeCol = smokeCol.add(underGlow.mul(fireNorm.mul(fireBoost).mul(0.62)));

  const leftBurnAz = smoothstep(-0.68, -0.32, dir.x).mul(smoothstep(0.16, -0.18, dir.x)).mul(smoothstep(0.1, -0.4, dir.z));
  const burnFlicker = sin(timeU.mul(4.5).add(dir.x.mul(22.0))).mul(0.12).add(0.88);
  const burnHorizonBand = smoothstep(0.13, 0.015, elev).mul(smoothstep(-0.04, 0.015, elev)).mul(leftBurnAz).mul(burnFlicker);

  let finalSky: V3 = mix(sky, smokeCol, smokeAlpha.mul(0.95));
  finalSky = finalSky.add(colFireCore.mul(burnHorizonBand.mul(mix(float(0.38), float(0.98), moodU))));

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
  /** Whether scene fog affects this curtain (default false so tall combat plumes keep crisp contrast). */
  useFog?: boolean;
}

/**
 * Q3 `photoreal-gritty` Directionally-Lit Volumetric 3D Smoke Plume Curtain Material:
 * Uses directional finite-difference cauliflower puff normals via Q1 `VolumeNoiseLUT` so every
 * billowing smoke lobe catches bright sunlit cream-ochre highlights on its upper-right crest and
 * cool slate-grey shadows on its underside (replacing flat grey smudges, zero sphere balls!).
 */
export function createSmokePlumeCurtainMaterial(opts: SmokeCurtainMaterialOptions): THREE.MeshBasicNodeMaterial {
  getVolumeNoiseLUT();
  const { timeUniform: timeU, moodMixUniform: moodU, sunDirUniform: sunDirU } = opts;
  const baseOp = opts.opacity ?? 0.76;
  const fireGlow = opts.fireGlow ?? 0.45;
  const off = opts.phaseOffset ?? [0, 0, 0];

  const vUv = uv();
  const centered = vUv.sub(vec2(0.5, 0.5));
  const radial = centered.x.mul(centered.x).mul(3.0).add(centered.y.mul(centered.y).mul(2.8));

  const pSmoke = vec3(
    vUv.x.mul(2.4).add(off[0]).sub(timeU.mul(0.035)),
    vUv.y.mul(2.5).add(off[1]).sub(timeU.mul(0.09)),
    float(off[2]).add(timeU.mul(0.02)),
  );
  const warp = lutWarpVec3(pSmoke.mul(0.58)).mul(0.42);
  const pW = pSmoke.mul(1.45).add(warp);
  const cellPuff = float(1).sub(clamp(lutCellDist(pW), 0, 1));
  const fbmDetail = lutFbm(pSmoke.mul(2.1).add(warp.mul(1.35)), 3).mul(0.5).add(0.5);
  const fbmSun = lutFbm(pSmoke.add(vec3(0.22, 0.20, 0.0)).mul(2.1).add(warp.mul(1.35)), 3).mul(0.5).add(0.5);
  const puffRidge = clamp(fbmDetail.sub(fbmSun).mul(1.45).add(0.54), 0, 1);

  const cauliflower = saturate(fbmDetail.mul(0.66).add(cellPuff.mul(0.34)));

  const edgeFade = smoothstep(0.0, 0.24, vUv.x)
    .mul(smoothstep(1.0, 0.76, vUv.x))
    .mul(smoothstep(0.0, 0.20, vUv.y))
    .mul(smoothstep(1.0, 0.74, vUv.y));
  const shape = smoothstep(1.08, 0.14, radial.add(cauliflower.sub(0.5).mul(0.76))).mul(edgeFade);
  const alpha = saturate(shape.mul(float(0.62).add(cauliflower.mul(0.72))).mul(float(baseOp)));

  // Sculpted directional sunlight on upper-right cauliflower crests vs cool slate-grey undersides
  const lit = saturate(
    vUv.y.mul(0.38)
      .add(vUv.x.mul(0.38))
      .add(puffRidge.mul(0.46))
      .add(cauliflower.mul(0.28))
      .sub(0.24),
  );
  const cLit = mix(c3(BATTLEFIELD_DAY_PALETTE.smokeLitRim), c3(BATTLEFIELD_DUSK_PALETTE.smokeLitRim), moodU);
  const cMid = mix(c3(BATTLEFIELD_DAY_PALETTE.smokeMidBody), c3(BATTLEFIELD_DUSK_PALETTE.smokeMidBody), moodU);
  const cDeep = mix(c3(BATTLEFIELD_DAY_PALETTE.smokeShadowCore), c3(BATTLEFIELD_DUSK_PALETTE.smokeShadowCore), moodU);

  let col: V3 = mix(cDeep, cMid, smoothstep(0.18, 0.54, lit));
  col = mix(col, cLit, smoothstep(0.50, 0.84, lit));

  const mie = smokeMieScatter({
    worldPos: positionWorld,
    cameraPos: vec3(float(0), float(1.7), float(14)),
    sunDir: sunDirU,
    anisotropyG: 0.58,
    smokeDensity: alpha,
    ashTint: col,
    sunScatterTint: mix(c3('#f0e2c8'), c3('#dc7f44'), moodU),
  });
  col = mix(col, mie.color, 0.26);

  // Warm amber-orange fire bounce lighting the bottom belly of plumes directly over burning blocks
  const underMask = smoothstep(0.50, 0.04, vUv.y).mul(cauliflower).mul(float(fireGlow));
  const fireCol = mix(c3('#ff7a20'), c3('#ffb23e'), moodU);
  col = col.add(fireCol.mul(underMask.mul(mix(float(0.58), float(1.42), moodU))));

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
 * Layered turbulent flames rising organically behind burning building parapets with selective MRT
 * `emissiveNode` so `AdaptivePostStack` bloom adds hot amber-orange halation through rising smoke.
 */
export function createCombatFireCurtainMaterial(opts: CombatFireCurtainOptions): THREE.MeshBasicNodeMaterial {
  getVolumeNoiseLUT();
  const { timeUniform: timeU, moodMixUniform: moodU } = opts;
  const intensity = opts.intensity ?? 3.8;
  const phase = opts.phaseOffset ?? 0;

  const vUv = uv();
  const xDist = abs(vUv.x.sub(0.5)).mul(2.0);
  const taper = float(1).sub(vUv.y.mul(0.58));
  const pFlame = vec3(
    vUv.x.mul(4.8).add(float(phase)),
    vUv.y.mul(3.6).sub(timeU.mul(1.85)),
    float(phase * 0.7).add(timeU.mul(0.35)),
  );
  const n1 = lutFbm(pFlame, 3).mul(0.5).add(0.5);
  const n2 = lutNoise(pFlame.mul(2.4)).mul(0.5).add(0.5);
  const turb = n1.mul(0.68).add(n2.mul(0.32));

  const body = smoothstep(taper.add(0.04), float(0.0), xDist.add(turb.sub(0.5).mul(0.64)));
  const vert = smoothstep(0.0, 0.14, vUv.y).mul(smoothstep(1.0, 0.16, vUv.y.add(turb.sub(0.5).mul(0.54))));
  const mask = saturate(body.mul(vert).mul(1.52).sub(0.20));

  const coreHeat = saturate(mask.mul(float(1.12).sub(vUv.y.mul(0.68))));
  const colOuter = c3('#b82808');
  const colMid = c3('#ff6814');
  const colHot = c3('#ffdc7a');
  let flameCol: V3 = mix(colOuter, colMid, smoothstep(0.16, 0.56, coreHeat));
  flameCol = mix(flameCol, colHot, smoothstep(0.62, 0.94, coreHeat));

  const moodBoost = mix(float(0.95), float(1.42), moodU);
  const emissive = flameCol.mul(float(intensity)).mul(moodBoost).mul(mask);

  const mat = new THREE.MeshBasicNodeMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.NormalBlending,
    fog: false,
  });
  mat.colorNode = flameCol.mul(1.35);
  mat.emissiveNode = emissive;
  mat.opacityNode = saturate(mask.mul(0.92));
  return mat;
}

export interface DustShaftCurtainOptions {
  timeUniform: BattlefieldFloatUniform;
  moodMixUniform: BattlefieldFloatUniform;
  /** Subtle dust haze shaft opacity (default 0.16 — never opaque geometric cones!). */
  opacity?: number;
  phaseOffset?: number;
}

/**
 * Q3 `photoreal-gritty` Soft Backlit Diagonal Sun-Haze Dust Veil Curtain Material:
 * Creates luminous golden-khaki atmospheric depth shafts pouring diagonally across midground ruins
 * with soft feathered edges and drifting VolumeNoiseLUT dust wisps (zero hard geometric cones).
 */
export function createDustHazeShaftMaterial(opts: DustShaftCurtainOptions): THREE.MeshBasicNodeMaterial {
  getVolumeNoiseLUT();
  const { timeUniform: timeU, moodMixUniform: moodU } = opts;
  const baseOp = opts.opacity ?? 0.16;
  const phase = opts.phaseOffset ?? 0;

  const vUv = uv();
  // Diagonal slanting beam coordinates (~34 deg from upper-left down-right)
  const diag = vUv.x.mul(0.82).sub(vUv.y.mul(0.56));
  const rayBands = lutFbm(vec3(diag.mul(5.2).add(phase), vUv.y.mul(0.8), timeU.mul(0.025)), 2).mul(0.5).add(0.5);
  const wisp = lutFbm(vec3(vUv.x.mul(2.4).sub(timeU.mul(0.03)), vUv.y.mul(2.2), float(phase)), 3).mul(0.5).add(0.5);

  const edgeX = smoothstep(0.0, 0.30, vUv.x).mul(smoothstep(1.0, 0.70, vUv.x));
  const edgeY = smoothstep(0.0, 0.25, vUv.y).mul(smoothstep(1.0, 0.65, vUv.y));
  const alpha = saturate(edgeX.mul(edgeY).mul(float(0.45).add(rayBands.mul(0.55))).mul(float(0.55).add(wisp.mul(0.45))).mul(float(baseOp)));

  const dayTint = c3('#efe0c2');
  const duskTint = c3('#c77442');
  const col = mix(dayTint, duskTint, moodU);

  const mat = new THREE.MeshBasicNodeMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    fog: false,
  });
  mat.colorNode = col;
  mat.opacityNode = alpha.mul(mix(float(1.0), float(0.65), moodU));
  return mat;
}
