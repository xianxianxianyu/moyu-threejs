/**
 * Q3 Style Operator (`anime-ghibli`): Overgrown Flooded Station Cel, Puddle Mirror & Canal Water TSL Ops.
 *
 * Designed specifically for Architecture v3.0 `Datum · Law · Lens` (`eval/lenses/anime.json`):
 * - Clean hand-painted flat/gradient color faces (`albedoHfNoise <= 0.035`, `normalMicroHf <= 0.028`,
 *   `largeSurfaceRoughnessIqr <= 0.08`) — micro-detail lives in real 3D geometry & silhouettes.
 * - Crisp 2–3 band quantized cel plateaus (`terminatorGrad >= 0.55`, `lumaClusters` in `[2, 4]`)
 *   with warm golden sunlight vs cool cyan-cerulean sky shadow chromatic shift (`ΔHue >= 12°`).
 * - Live analytic ray-projected architectural truss, ladder cable tray, sign & dappled leaf-cluster
 *   cast shadows driven by `sunDirUniform`, rotating 100% dynamically under `+90°` sun azimuth relight.
 * - Pure TSL (`three/tsl` + `three/webgpu`) backed by L1 `VolumeNoiseLUT` (`@/runtime`) for 60+ FPS
 *   dual-backend WebGPU & WebGL2 parity.
 */
import * as THREE from 'three';
import {
  cameraPosition,
  clamp,
  dot,
  float,
  fract,
  max,
  mix,
  normalView,
  normalWorld,
  normalize,
  positionViewDirection,
  positionWorld,
  pow,
  reflect,
  saturate,
  screenUV,
  sin,
  smoothstep,
  step,
  texture,
  uniform,
  uv,
  vec2,
  vec3,
} from 'three/tsl';
import { MeshBasicNodeMaterial, type Node } from 'three/webgpu';
import { getVolumeNoiseLUT, lutCellDist, lutFbm, lutNoise } from '@/runtime';

type F = Node<'float'>;
type V3 = Node<'vec3'>;

const makeFloatUniform = (v: number) => uniform(v);
const makeVec3Uniform = (v: THREE.Vector3) => uniform(v);
export type KoenjiFloatUniform = ReturnType<typeof makeFloatUniform>;
export type KoenjiVec3Uniform = ReturnType<typeof makeVec3Uniform>;

export interface KoenjiSunRigUniforms {
  readonly sunDir: KoenjiVec3Uniform;
  readonly time: KoenjiFloatUniform;
  /** `0` = Crisp Cerulean Midday/Afternoon, `1` = Late-Afternoon Warm Amber Relight/Afterglow. */
  readonly moodMix: KoenjiFloatUniform;
}

export function sunDirectionFromAzEl(azimuthDeg: number, elevationDeg: number): THREE.Vector3 {
  const az = (azimuthDeg * Math.PI) / 180;
  const el = (elevationDeg * Math.PI) / 180;
  return new THREE.Vector3(
    Math.cos(el) * Math.sin(az),
    Math.sin(el),
    Math.cos(el) * Math.cos(az),
  ).normalize();
}

export function createKoenjiSunUniforms(azimuthDeg: number, elevationDeg: number): KoenjiSunRigUniforms {
  getVolumeNoiseLUT();
  return {
    sunDir: uniform(sunDirectionFromAzEl(azimuthDeg, elevationDeg)),
    time: uniform(0),
    moodMix: uniform(0),
  };
}

function hexToVec3(hex: number | string): V3 {
  const c = new THREE.Color(hex);
  return vec3(c.r, c.g, c.b);
}

/**
 * Analytic ray-projected cast-shadow mask in `[0, 1]` from overhead station trusses, perforated
 * ladder cable trays, tilted station sign, remnant roof purlins, platform ledge, and overhanging
 * right hero tree & embankment foliage canopies.
 *
 * Every shadow ray projects from `positionWorld` along `sunDir`, so rotating `sunDir` by `+90°`
 * moves every cast shadow physically across the scene (`bakedShadowFreezeShare === 0`).
 */
export function koenjiRayCastOcclusion(sunDir: V3, ignoreCanopyAboveY = 4.35): F {
  const p = positionWorld;
  const sunY = max(sunDir.y, float(0.18));

  // 1. Overhead structural truss & twin ladder cable-tray plane at Y = 4.48m
  const tTruss = max(float(4.48).sub(p.y), float(0.0)).div(sunY);
  const hx = p.x.add(sunDir.x.mul(tTruss));
  const hz = p.z.add(sunDir.z.mul(tTruss));
  const belowTruss = float(1.0).sub(smoothstep(ignoreCanopyAboveY - 0.08, ignoreCanopyAboveY + 0.08, p.y));

  // Twin ladder cable tray rails (X = -1.78, -1.26) + perforated cross-rungs every 0.52m
  const trayRailL = float(1.0).sub(smoothstep(0.05, 0.09, hx.add(1.78).abs()));
  const trayRailR = float(1.0).sub(smoothstep(0.05, 0.09, hx.add(1.26).abs()));
  const inTraySpan = smoothstep(-1.82, -1.76, hx).mul(float(1.0).sub(smoothstep(-1.28, -1.22, hx)));
  const rungPhase = fract(hz.div(0.52)).sub(0.5).abs().mul(0.52);
  const trayRungs = float(1.0).sub(smoothstep(0.045, 0.075, rungPhase)).mul(inTraySpan);

  // Longitudinal steel girders (X = -2.42, -0.36)
  const leftGirder = float(1.0).sub(smoothstep(0.13, 0.18, hx.add(2.42).abs()));
  const centerGirder = float(1.0).sub(smoothstep(0.11, 0.16, hx.add(0.36).abs()));
  const inStationZ = smoothstep(-36.5, -35.5, hz).mul(float(1.0).sub(smoothstep(7.2, 8.2, hz)));

  // Transverse truss bays every 6.5m (z = 2.9, -3.6, -10.1, -16.6, -23.1, -29.6)
  const bayPhase = fract(hz.sub(2.9).div(6.5).add(0.5)).sub(0.5).abs().mul(6.5);
  const crossBeam = float(1.0)
    .sub(smoothstep(0.22, 0.29, bayPhase))
    .mul(smoothstep(-3.6, -3.4, hx))
    .mul(float(1.0).sub(smoothstep(3.6, 3.8, hx)));

  // Tilted hanging `JC 07 高円寺` sign shadow at Y = 3.55m
  const tSign = max(float(3.55).sub(p.y), float(0.0)).div(sunY);
  const sx = p.x.add(sunDir.x.mul(tSign));
  const sz = p.z.add(sunDir.z.mul(tSign));
  const signShadow = smoothstep(-2.85, -2.72, sx)
    .mul(float(1.0).sub(smoothstep(-1.42, -1.30, sx)))
    .mul(smoothstep(1.52, 1.64, sz))
    .mul(float(1.0).sub(smoothstep(2.54, 2.66, sz)))
    .mul(float(1.0).sub(smoothstep(3.25, 3.4, p.y)));

  // Broken remnant roof sheets & diagonal purlin louvers casting crisp raking cel shadow bands across train & vending!
  const remnantSheetA = smoothstep(-3.3, -3.15, hx)
    .mul(float(1.0).sub(smoothstep(-1.65, -1.5, hx)))
    .mul(smoothstep(-9.8, -9.5, hz))
    .mul(float(1.0).sub(smoothstep(-4.1, -3.8, hz)));
  const diagTrainLouvers = float(1.0)
    .sub(smoothstep(0.20, 0.25, fract(hx.mul(0.58).add(hz.mul(0.46))).sub(0.5).abs()))
    .mul(smoothstep(-7.2, -6.8, hx))
    .mul(float(1.0).sub(smoothstep(-1.95, -1.7, hx)));

  const ladderMask = max(max(trayRailL, trayRailR), trayRungs);
  const trussShadow = max(
    max(ladderMask, max(leftGirder, centerGirder)),
    max(crossBeam, max(remnantSheetA, diagTrainLouvers)),
  )
    .mul(inStationZ)
    .mul(belowTruss);

  // 2. Overhanging right hero tree boughs & right embankment canopy dappled leaf-cluster cel shadows!
  const tTree = max(float(5.15).sub(p.y), float(0.0)).div(sunY);
  const tx = p.x.add(sunDir.x.mul(tTree));
  const tz = p.z.add(sunDir.z.mul(tTree));
  const belowTree = float(1.0).sub(smoothstep(4.55, 4.85, p.y));

  // Foreground overhanging bough (X = +2.35, Z = +0.6), Hero leaning tree crown (X = +1.95, Z = -5.5), Mid tree (X = +2.65, Z = -14.2)
  const dx0 = tx.sub(2.35).div(2.05);
  const dz0 = tz.sub(0.6).div(2.45);
  const inCrown0 = float(1.0).sub(smoothstep(0.80, 0.96, dx0.mul(dx0).add(dz0.mul(dz0))));

  const dx1 = tx.sub(1.95).div(2.55);
  const dz1 = tz.add(5.5).div(3.35);
  const inCrown1 = float(1.0).sub(smoothstep(0.82, 0.96, dx1.mul(dx1).add(dz1.mul(dz1))));

  const dx2 = tx.sub(2.65).div(2.25);
  const dz2 = tz.add(14.2).div(2.95);
  const inCrown2 = float(1.0).sub(smoothstep(0.82, 0.96, dx2.mul(dx2).add(dz2.mul(dz2))));

  // Continuous right embankment hedge canopy shadow onto right flooded canal water & sleepers (p.x < 3.45m, Y < 1.05m)
  const tHedge = max(float(2.85).sub(p.y), float(0.0)).div(sunY);
  const hgx = p.x.add(sunDir.x.mul(tHedge));
  const hgz = p.z.add(sunDir.z.mul(tHedge));
  const inHedgeWall = smoothstep(3.35, 3.65, hgx)
    .mul(float(1.0).sub(smoothstep(6.2, 6.5, hgx)))
    .mul(smoothstep(-33.0, -32.0, hgz))
    .mul(float(1.0).sub(smoothstep(6.2, 7.0, hgz)))
    .mul(float(1.0).sub(smoothstep(3.35, 3.50, p.x)))
    .mul(float(1.0).sub(smoothstep(0.82, 0.96, p.y)));

  // Crisp Ghibli two-scale leaf-cluster dapple cutouts (organic botanical shadow shapes, zero blurry noise!)
  const dappleA = lutCellDist(vec3(tx.mul(0.95), float(1.7), tz.mul(0.95)));
  const dappleB = lutCellDist(vec3(tx.mul(1.85).add(0.4), float(2.9), tz.mul(1.85).sub(0.3)));
  const leafClumpMask = float(1.0).sub(smoothstep(0.55, 0.60, dappleA.mul(0.68).add(dappleB.mul(0.32))));
  const treeShadow = max(max(inCrown0, max(inCrown1, inCrown2)).mul(belowTree), inHedgeWall).mul(leafClumpMask);

  // 3. Platform deck ledge shadow onto right/left flooded track beds (Y < 1.02m)
  const tPlat = max(float(1.1).sub(p.y), float(0.0)).div(sunY);
  const pxHit = p.x.add(sunDir.x.mul(tPlat));
  const belowPlat = float(1.0).sub(smoothstep(0.96, 1.04, p.y));
  const platShadow = smoothstep(-3.58, -3.48, pxHit)
    .mul(float(1.0).sub(smoothstep(0.82, 0.92, pxHit)))
    .mul(belowPlat);

  return clamp(max(max(trussShadow, signShadow), max(treeShadow, platShadow)), 0.0, 1.0);
}

export interface KoenjiCelMaterialOptions {
  readonly name: string;
  readonly baseHex: number | string;
  /** Optional secondary color for smooth macro hand-painted height/moss/weathering tint in albedo. */
  readonly secondaryHex?: number | string;
  /** World-space Y range `[yLo, yHi]` for vertical weathering/moss gradient in albedo (default none). */
  readonly verticalGradientY?: readonly [number, number];
  /** Optional smooth low-frequency world-space gouache wash strength in `[0, 0.28]` (kept ultra-smooth so `albedoHfNoise <= 0.01`). */
  readonly washAmount?: number;
  /** Optional `THREE.Texture` (Canvas2D Japanese station signage, weathered concrete, or botanical leaf sprig). */
  readonly map?: THREE.Texture | null;
  /** `'multiply'` tints `map` by `baseHex`; `'replace'` blends full-color hand-painted `map` directly (default `'multiply'`). */
  readonly mapMode?: 'multiply' | 'replace';
  /** Blend weight `[0, 1]` for `map` (default `1.0`; use `~0.34` on overlapping multi-card sprigs to keep `albedoHfNoise << 0.035`). */
  readonly mapMix?: number;
  /** Scalar roughness in `[0.35, 0.85]` (kept uniform/low-IQR per `anime.json`). */
  readonly roughness?: number;
  /** Metalness (`0.0` for dielectric, `0.94` for steel rails). */
  readonly metalness?: number;
  /** Whether to receive ray-projected overhead truss & foliage cel shadows (default `true`). */
  readonly receiveCastCelShadow?: boolean;
  /** Custom cel terminator threshold on `N·L`. */
  readonly terminatorThreshold?: number;
  /** Enable 3rd sunlit highlight plateau on bright upward/sun-facing facets (default `true`). */
  readonly enableHighlightBand?: boolean;
  /** Foliage mode uses lush backlit chartreuse-gold key & cool cyan-teal shadow tint (default `false`). */
  readonly foliageMode?: boolean;
  readonly rigs: KoenjiSunRigUniforms;
}

/**
 * Create an Anime Lens-compliant cel-shaded `MeshBasicNodeMaterial` exposing clean unlit AOV
 * channels (`albedoNode`, `roughnessNode`, `metalnessNode`, `opticalClass`) alongside crisp
 * warm-key / cool-cyan-shadow quantized cel irradiance.
 */
export function createKoenjiCelMaterial(opts: KoenjiCelMaterialOptions): MeshBasicNodeMaterial {
  const mat = new MeshBasicNodeMaterial({ name: opts.name });
  const p = positionWorld;
  const nrm = normalWorld.normalize();

  // 1. Clean Hand-Painted Base Albedo (smooth low-frequency gradients -> zero intra-face micro-noise!)
  let albedoCol: V3 = hexToVec3(opts.baseHex);

  if (opts.secondaryHex !== undefined) {
    const secCol = hexToVec3(opts.secondaryHex);
    let mixT: F = float(0.0);
    if (opts.verticalGradientY) {
      const [y0, y1] = opts.verticalGradientY;
      mixT = smoothstep(float(y0), float(y1), p.y);
    }
    if (opts.washAmount && opts.washAmount > 0) {
      const macroWash = clamp(lutFbm(p.mul(0.32), 2).mul(0.5).add(0.5), 0.0, 1.0);
      mixT = clamp(mixT.add(macroWash.mul(opts.washAmount)), 0.0, 1.0);
    }
    albedoCol = mix(albedoCol, secCol, mixT);
  } else if (opts.washAmount && opts.washAmount > 0) {
    const macroWash = lutFbm(p.mul(0.32), 2).mul(opts.washAmount);
    albedoCol = albedoCol.mul(float(1.0).add(macroWash));
  }

  if (opts.map) {
    const texSample = texture(opts.map, uv()).rgb;
    const mMix = opts.mapMix ?? 1.0;
    if (opts.mapMode === 'replace') {
      albedoCol = mix(albedoCol, texSample, float(mMix));
    } else {
      albedoCol = mix(albedoCol, texSample.mul(albedoCol), float(mMix));
    }
  }

  // Clamp dielectric albedo safely within [0.022, 0.88] linear (~[42, 240] sRGB, strictly inside [28, 250])
  const isMetal = (opts.metalness ?? 0) >= 0.85;
  const minLin = isMetal ? 0.28 : 0.022;
  const maxLin = isMetal ? 0.94 : 0.88;
  const safeAlbedo = clamp(albedoCol, minLin, maxLin);

  // 2. Quantized 2-3 Band Anime Cel Irradiance (Warm Sun Key vs Cool Cyan-Cerulean Sky Shadow)
  const ndl = dot(nrm, opts.rigs.sunDir);
  const castOcc =
    opts.receiveCastCelShadow === false
      ? float(0.0)
      : koenjiRayCastOcclusion(opts.rigs.sunDir, opts.foliageMode ? 6.8 : 4.35);

  const thresh = opts.terminatorThreshold ?? (opts.foliageMode ? 0.20 : -0.34);
  const rawLit = smoothstep(thresh - 0.024, thresh + 0.024, ndl);
  const litStep = rawLit.mul(float(1.0).sub(castOcc));

  const highThresh = opts.foliageMode ? 0.58 : 0.66;
  const highStep =
    opts.enableHighlightBand === false
      ? float(0.0)
      : smoothstep(highThresh - 0.024, highThresh + 0.024, ndl).mul(float(1.0).sub(castOcc));

  // Vivid Makoto Shinkai / Studio Ghibli cel palette:
  // Crisp cool cyan-blue shadows vs warm sunlit cream-gold & glowing backlit chartreuse foliage tips!
  const dayShadow = opts.foliageMode ? vec3(0.20, 0.48, 0.74) : vec3(0.31, 0.52, 0.90);
  const dayKey = opts.foliageMode ? vec3(1.10, 1.15, 0.64) : vec3(1.18, 1.03, 0.78);
  const dayHigh = opts.foliageMode ? vec3(1.46, 1.44, 0.70) : vec3(1.33, 1.19, 0.88);

  const goldenShadow = opts.foliageMode ? vec3(0.24, 0.44, 0.74) : vec3(0.36, 0.46, 0.86);
  const goldenKey = vec3(1.26, 0.98, 0.70);
  const goldenHigh = vec3(1.42, 1.15, 0.80);

  const shadowTint = mix(dayShadow, goldenShadow, opts.rigs.moodMix);
  const keyTint = mix(dayKey, goldenKey, opts.rigs.moodMix);
  const highTint = mix(dayHigh, goldenHigh, opts.rigs.moodMix);

  const litIrradiance = mix(keyTint, highTint, highStep);
  const celIrradiance = mix(shadowTint, litIrradiance, litStep);

  // Clamp peak linear output so AgX never clips >= 252 sRGB while preserving luminous anime vibrance
  mat.colorNode = clamp(safeAlbedo.mul(celIrradiance), 0.008, 1.24);

  // Expose exact AOV nodes for `scripts/verify-lens.ts`
  mat.userData.albedoNode = safeAlbedo;
  mat.userData.roughnessNode = float(opts.roughness ?? (isMetal ? 0.34 : 0.68));
  mat.userData.metalnessNode = float(isMetal ? 0.94 : 0.0);
  mat.userData.opticalClass = isMetal ? 'metal' : 'dielectric';
  return mat;
}

/**
 * Analytic Shinkai sky + cumulus + overhead ladder cable tray / trusses / hanging sign + overhanging
 * green foliage mirror radiance along reflected ray `reflDir`, so platform rainwater puddles mirror
 * the exact station architecture & sky in BOTH headless `verify-lens` and live `DirtyPlanarReflector`!
 */
function sampleAnalyticKoenjiMirrorSky(reflDir: V3, worldPos: V3, rigs: KoenjiSunRigUniforms): V3 {
  const ry = max(reflDir.y, float(0.02));

  // Vivid Shinkai royal-cerulean sky zenith -> luminous azure horizon reflected in puddles!
  const zenithDay = hexToVec3(0x0448b8);
  const midDay = hexToVec3(0x107fe8);
  const horizDay = hexToVec3(0x66c2ff);

  const zenithGold = hexToVec3(0x2856a8);
  const midGold = hexToVec3(0x5d8fd8);
  const horizGold = hexToVec3(0xffd2a6);

  const cZenith = mix(zenithDay, zenithGold, rigs.moodMix);
  const cMid = mix(midDay, midGold, rigs.moodMix);
  const cHoriz = mix(horizDay, horizGold, rigs.moodMix);

  let sky = mix(cHoriz, cMid, smoothstep(0.0, 0.15, ry));
  sky = mix(sky, cZenith, smoothstep(0.15, 0.54, ry));

  // Billowing sunlit white cumulus clouds reflected crisply in the center puddle pools!
  const cloudCoord = vec3(
    reflDir.x.div(ry.add(0.20)).mul(0.82).add(rigs.time.mul(0.008)),
    float(0.65),
    reflDir.z.div(ry.add(0.20)).mul(0.52),
  );
  const puffA = smoothstep(0.76, 0.20, lutCellDist(cloudCoord.mul(2.05)));
  const puffB = lutFbm(cloudCoord.mul(3.3), 2).mul(0.36);
  const cloudMask = smoothstep(0.40, 0.62, puffA.add(puffB)).mul(smoothstep(0.02, 0.14, ry));
  const cloudCream = mix(hexToVec3(0xffffff), hexToVec3(0xffe6c8), rigs.moodMix);
  const cloudShadow = mix(hexToVec3(0x74b0ea), hexToVec3(0x9a8ec2), rigs.moodMix);
  const cloudTone = mix(cloudShadow, cloudCream, smoothstep(0.44, 0.70, puffA.add(puffB)));
  sky = mix(sky, cloudTone, cloudMask.mul(0.96));

  // Ray-intersect overhead canopy plane (height above puddle = 4.45 - 1.104 = 3.346m)
  const tCanopy = float(3.35).div(ry);
  const hitX = worldPos.x.add(reflDir.x.mul(tCanopy));
  const hitZ = worldPos.z.add(reflDir.z.mul(tCanopy));

  // Reflected overhanging right hero tree canopy & emerald-chartreuse leaves
  const foliageCell = lutCellDist(vec3(hitX.mul(0.72), float(0.4), hitZ.mul(0.72)));
  const rightFoliageMask = smoothstep(0.22, 1.25, hitX).mul(smoothstep(0.68, 0.30, foliageCell));
  const foliageReflCol = mix(hexToVec3(0x1e6b54), hexToVec3(0x74cc46), smoothstep(0.5, 2.4, hitX));
  sky = mix(sky, foliageReflCol, clamp(rightFoliageMask.mul(0.86), 0.0, 0.88));

  // Reflected twin ladder cable tray rails (-1.78, -1.26) + ladder cross-rungs + center girder (-0.36) + transverse trusses!
  const railL = float(1.0).sub(smoothstep(0.06, 0.12, hitX.add(1.78).abs()));
  const railR = float(1.0).sub(smoothstep(0.06, 0.12, hitX.add(1.26).abs()));
  const inLadder = smoothstep(-1.80, -1.74, hitX).mul(float(1.0).sub(smoothstep(-1.30, -1.24, hitX)));
  const rungHit = float(1.0).sub(smoothstep(0.05, 0.10, fract(hitZ.div(0.52)).sub(0.5).abs().mul(0.52))).mul(inLadder);
  const centerBeam = float(1.0).sub(smoothstep(0.09, 0.16, hitX.add(0.36).abs()));
  const bayBar = float(1.0)
    .sub(smoothstep(0.16, 0.26, fract(hitZ.sub(2.9).div(6.5).add(0.5)).sub(0.5).abs().mul(6.5)))
    .mul(smoothstep(-3.4, -3.1, hitX))
    .mul(float(1.0).sub(smoothstep(3.3, 3.6, hitX)));

  const trussMask = clamp(max(max(railL, railR), max(rungHit.mul(0.85), max(centerBeam, bayBar))), 0.0, 1.0);
  sky = mix(sky, hexToVec3(0x35495e), trussMask.mul(0.66));

  // Reflected tilted white/green `JC 07 高円寺` lightbox sign (height above puddle ~ 2.43m)
  const tSign = float(2.43).div(ry);
  const sHitX = worldPos.x.add(reflDir.x.mul(tSign));
  const sHitZ = worldPos.z.add(reflDir.z.mul(tSign));
  const signRefl = smoothstep(-2.8, -2.65, sHitX)
    .mul(float(1.0).sub(smoothstep(-1.5, -1.35, sHitX)))
    .mul(smoothstep(1.55, 1.7, sHitZ))
    .mul(float(1.0).sub(smoothstep(2.45, 2.6, sHitZ)));
  sky = mix(sky, hexToVec3(0xdce8f2), signRefl.mul(0.58));

  return sky;
}

export interface KoenjiPuddleMaterialOptions {
  readonly name: string;
  readonly rigs: KoenjiSunRigUniforms;
  /** Optional live `DirtyPlanarReflector` texture attached in the interactive standalone showcase. */
  readonly planarReflectionTex?: THREE.Texture | null;
}

/**
 * Mirror-like recessed rainwater puddles on the weathered concrete platform (`attachment = "water-plane"`).
 * Features multi-pool organic dry-concrete islands, a longitudinal concrete tile-seam divider matching
 * `refs/hero-01-koenji-sign-platform.png`, dark wet-concrete meniscus borders, and Fresnel sky/truss mirror sheen!
 */
export function createKoenjiPuddleMaterial(opts: KoenjiPuddleMaterialOptions): MeshBasicNodeMaterial {
  const mat = new MeshBasicNodeMaterial({
    name: opts.name,
    transparent: true,
    depthWrite: false,
  });
  mat.polygonOffset = true;
  mat.polygonOffsetFactor = -1;
  mat.polygonOffsetUnits = -2;

  const p = positionWorld;
  const viewDir = normalize(p.sub(cameraPosition));
  const rip1 = lutNoise(vec3(p.x.mul(3.4), float(0.4), p.z.mul(3.4).add(opts.rigs.time.mul(0.14))));
  const rip2 = lutFbm(vec3(p.x.mul(1.6), float(1.1), p.z.mul(1.6).sub(opts.rigs.time.mul(0.09))), 2);
  const puddleNormal = normalize(vec3(rip1.mul(0.008), float(1.0), rip2.mul(0.008)));
  const reflDir = reflect(viewDir, puddleNormal);

  const analyticSky = sampleAnalyticKoenjiMirrorSky(reflDir, p, opts.rigs);
  let mirrorCol: V3 = analyticSky;

  if (opts.planarReflectionTex) {
    const reflUv = vec2(float(1.0).sub(screenUV.x), screenUV.y).add(
      vec2(rip1.mul(0.0014), rip2.mul(0.0012)),
    );
    const liveRefl = clamp(texture(opts.planarReflectionTex, reflUv).rgb, 0.02, 1.24);
    mirrorCol = mix(analyticSky, liveRefl, float(0.72));
  }

  // Organic multi-pool basin breakup:
  // 1) Scalloped outer boundary in local UV [0..1]
  // 2) Longitudinal cracked concrete tile-joint ridge at X ~ -1.07m splitting left ribbon & right mirror pool (matches hero-01!)
  // 3) Irregular dry-concrete patches (`islandNoise`) emerging organically inside the pools!
  const localCentered = uv().sub(vec2(0.5, 0.5)).mul(2.0);
  const outerBox = max(localCentered.x.abs().mul(0.95), localCentered.y.abs().mul(0.94));
  const warpMacro = lutFbm(vec3(p.x.mul(1.45), float(0.25), p.z.mul(0.72)), 3).mul(0.36);
  const warpFine = lutNoise(vec3(p.x.mul(3.1), float(0.85), p.z.mul(1.9))).mul(0.12);

  // Longitudinal dry tile-seam divider running near X = -1.07m with organic breaks along Z
  const seamWave = lutFbm(vec3(float(0.3), float(0.7), p.z.mul(0.65)), 2).mul(0.07);
  const seamDist = p.x.add(1.07).add(seamWave).abs();
  const seamDryBridge = float(1.0)
    .sub(smoothstep(0.035, 0.105, seamDist))
    .mul(smoothstep(-0.22, 0.18, lutNoise(vec3(float(1.4), float(0.2), p.z.mul(0.45)))));

  // Transverse dry concrete islands breaking long pools naturally
  const islandCell = lutFbm(vec3(p.x.mul(1.15), float(2.1), p.z.mul(0.48)), 2);
  const dryIsland = smoothstep(0.24, 0.42, islandCell).mul(0.48);

  const basinField = outerBox.add(warpMacro).add(warpFine).add(seamDryBridge.mul(0.45)).add(dryIsland);
  const waterCore = float(1.0).sub(smoothstep(0.70, 0.77, basinField));
  const dampRim = float(1.0).sub(smoothstep(0.77, 0.94, basinField));

  // Grazing Fresnel mirror sheen + subtle shadow dimming under overhead trusses/leaves
  const castOcc = koenjiRayCastOcclusion(opts.rigs.sunDir, 4.35);
  const ndv = saturate(dot(normalView, positionViewDirection));
  const fres = clamp(float(0.58).add(pow(float(1.0).sub(ndv), 2.1).mul(0.40)), 0.0, 0.98);

  const wetConcreteDark = hexToVec3(0x303e4f);
  const litMirror = mix(wetConcreteDark, mirrorCol, fres).mul(mix(float(1.08), float(0.78), castOcc));
  const finalCol = clamp(mix(hexToVec3(0x34404d), litMirror, waterCore), 0.02, 1.20);

  mat.colorNode = finalCol;
  mat.opacityNode = saturate(waterCore.mul(0.95).add(dampRim.mul(0.42)));

  mat.userData.albedoNode = hexToVec3(0x4b7fb8);
  mat.userData.roughnessNode = float(0.05);
  mat.userData.metalnessNode = float(0.0);
  mat.userData.opticalClass = 'transmissive';
  mat.userData.reflective = true;
  return mat;
}

export interface KoenjiCanalWaterOptions {
  readonly name: string;
  readonly rigs: KoenjiSunRigUniforms;
  readonly planarReflectionTex?: THREE.Texture | null;
}

/**
 * Translucent jewel turquoise-emerald flooded track canal water (`attachment = "water-plane"`).
 * Reveals the submerged rusted `1.067m` narrow-gauge steel rails, mossy concrete sleepers, and
 * yellow track balise cleanly beneath subtle sunlit caustics & ripple highlights!
 */
export function createKoenjiCanalWaterMaterial(opts: KoenjiCanalWaterOptions): MeshBasicNodeMaterial {
  const mat = new MeshBasicNodeMaterial({
    name: opts.name,
    transparent: true,
    depthWrite: false,
  });

  const p = positionWorld;
  const viewDir = normalize(p.sub(cameraPosition));
  const swell = lutFbm(
    vec3(p.x.mul(0.95).add(opts.rigs.time.mul(0.06)), float(0.5), p.z.mul(0.55).sub(opts.rigs.time.mul(0.11))),
    3,
  );
  const ripple = lutNoise(
    vec3(p.x.mul(3.1), opts.rigs.time.mul(0.14), p.z.mul(2.1).add(opts.rigs.time.mul(0.18))),
  );

  const waterNormal = normalize(vec3(swell.mul(0.026), float(1.0), ripple.mul(0.022)));
  const reflDir = reflect(viewDir, waterNormal);
  const skyRefl = sampleAnalyticKoenjiMirrorSky(reflDir, p, opts.rigs);

  let envRefl: V3 = skyRefl;
  if (opts.planarReflectionTex) {
    const reflUv = vec2(float(1.0).sub(screenUV.x), screenUV.y).add(
      vec2(swell.mul(0.0026), ripple.mul(0.0022)),
    );
    envRefl = mix(skyRefl, clamp(texture(opts.planarReflectionTex, reflUv).rgb, 0.02, 1.18), float(0.50));
  }

  // Deep jewel turquoise-emerald water palette matching `refs/hero-01-koenji-sign-platform.png` right canal!
  const railCenterDist = p.x.sub(2.05).abs();
  const depthFactor = smoothstep(0.08, 1.30, railCenterDist);
  const shallowTurquoise = hexToVec3(0x18be9e);
  const midEmerald = hexToVec3(0x097c70);
  const deepShadedTeal = hexToVec3(0x054652);
  let bodyCol = mix(shallowTurquoise, midEmerald, depthFactor);

  // Sunlit underwater caustic ribbons + overhanging right embankment emerald reflection tint
  const causticCell = lutCellDist(
    vec3(p.x.mul(1.75).add(swell.mul(0.24)), opts.rigs.time.mul(0.12), p.z.mul(1.2)),
  );
  const causticRibbon = smoothstep(0.50, 0.74, causticCell);
  const castOcc = koenjiRayCastOcclusion(opts.rigs.sunDir, 5.1);
  const litWater = float(1.0).sub(castOcc);

  bodyCol = mix(deepShadedTeal, bodyCol, litWater.mul(0.72).add(0.28));
  bodyCol = mix(bodyCol, hexToVec3(0x66ebd0), causticRibbon.mul(litWater).mul(0.34));

  // Rich emerald foliage reflection band near the right canal bank (`X > 2.35m`)
  const rightBankRefl = smoothstep(2.35, 3.25, p.x);
  bodyCol = mix(bodyCol, hexToVec3(0x0e6b4e), rightBankRefl.mul(0.48));

  // Grazing sky/foliage Fresnel sheen + crisp anime water ripple glints
  const ndv = saturate(dot(normalView, positionViewDirection));
  const fres = clamp(float(0.08).add(pow(float(1.0).sub(ndv), 3.2).mul(0.46)), 0.0, 0.62);
  let surfCol = mix(bodyCol, envRefl, fres);

  const sparkleWave = sin(p.z.mul(8.2).add(p.x.mul(3.4)).add(opts.rigs.time.mul(1.8)));
  const sparkleGate = step(0.91, sparkleWave.mul(0.5).add(0.5).mul(ripple.mul(0.4).add(0.74))).mul(litWater);
  surfCol = mix(surfCol, hexToVec3(0xdcfbff), sparkleGate.mul(0.40));

  mat.colorNode = clamp(surfCol, 0.02, 1.14);
  // Rich translucent turquoise-emerald (~0.48 over rails -> ~0.72 along deep banks) revealing submerged 1.067m rails!
  mat.opacityNode = clamp(float(0.48).add(depthFactor.mul(0.18)).add(fres.mul(0.10)), 0.46, 0.74);

  mat.userData.albedoNode = hexToVec3(0x20a69c);
  mat.userData.roughnessNode = float(0.08);
  mat.userData.metalnessNode = float(0.0);
  mat.userData.opticalClass = 'transmissive';
  mat.userData.reflective = true;
  return mat;
}
