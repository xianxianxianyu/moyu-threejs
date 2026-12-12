/**
 * Q3 Style Operator (`anime-ghibli`): Overgrown Flooded Station Cel, Puddle Mirror & Canal Water TSL Ops.
 *
 * Designed specifically for Architecture v3.0 `Datum · Law · Lens` (`eval/lenses/anime.json`):
 * - Clean hand-painted flat/gradient color faces (`albedoHfNoise <= 0.035`, `normalMicroHf <= 0.028`,
 *   `largeSurfaceRoughnessIqr <= 0.08`) — micro-detail lives in real 3D geometry & silhouettes.
 * - Crisp 2–3 band quantized cel plateaus (`terminatorGrad >= 0.55`, `lumaClusters` in `[2, 4]`)
 *   with warm golden sunlight vs cool cerulean-teal sky shadow chromatic shift (`ΔHue >= 12°`).
 * - Live analytic ray-projected architectural truss, beam, pillar & foliage cast shadows driven by
 *   `sunDirUniform`, rotating 100% dynamically under `+90°` sun azimuth relight (`0` baked shadow freeze).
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
 * Analytic ray-projected cast-shadow mask in `[0, 1]` from overhead station trusses, cable trays,
 * remnant roof panels, left pillar line, platform ledge, and overhanging right hero tree canopies.
 *
 * Every shadow ray projects from `positionWorld` along `sunDir`, so rotating `sunDir` by `+90°`
 * moves every cast shadow physically across the scene (`bakedShadowFreezeShare === 0`).
 */
export function koenjiRayCastOcclusion(sunDir: V3, ignoreCanopyAboveY = 4.35): F {
  const p = positionWorld;
  const sunY = max(sunDir.y, float(0.18));

  // 1. Overhead structural truss & cable-tray plane at Y = 4.55m
  const tTruss = max(float(4.55).sub(p.y), float(0.0)).div(sunY);
  const hx = p.x.add(sunDir.x.mul(tTruss));
  const hz = p.z.add(sunDir.z.mul(tTruss));
  const belowTruss = float(1.0).sub(smoothstep(ignoreCanopyAboveY - 0.08, ignoreCanopyAboveY + 0.08, p.y));

  // Longitudinal cable trays & I-beams running down Z (X around -2.85, -1.55, -0.35)
  const tray1 = float(1.0).sub(smoothstep(0.24, 0.30, hx.add(1.52).abs()));
  const tray2 = float(1.0).sub(smoothstep(0.16, 0.22, hx.add(0.38).abs()));
  const leftGirder = float(1.0).sub(smoothstep(0.22, 0.28, hx.add(2.85).abs()));
  const inStationZ = smoothstep(-36.5, -35.5, hz).mul(float(1.0).sub(smoothstep(7.2, 8.2, hz)));

  // Transverse truss bays every 6.5m (z = 2.9, -3.6, -10.1, -16.6, -23.1, -29.6)
  const bayPhase = fract(hz.sub(2.9).div(6.5).add(0.5)).sub(0.5).abs().mul(6.5);
  const crossBeam = float(1.0)
    .sub(smoothstep(0.24, 0.31, bayPhase))
    .mul(smoothstep(-3.6, -3.4, hx))
    .mul(float(1.0).sub(smoothstep(3.6, 3.8, hx)));

  // Broken remnant roof sheets & diagonal purlin louvers casting raking anime cel shadow bands across train nose & platform!
  const remnantSheetA = smoothstep(-3.3, -3.15, hx)
    .mul(float(1.0).sub(smoothstep(-1.75, -1.6, hx)))
    .mul(smoothstep(-9.8, -9.5, hz))
    .mul(float(1.0).sub(smoothstep(-4.2, -3.9, hz)));
  const remnantSheetB = smoothstep(-3.3, -3.15, hx)
    .mul(float(1.0).sub(smoothstep(-1.35, -1.2, hx)))
    .mul(smoothstep(-22.5, -22.2, hz))
    .mul(float(1.0).sub(smoothstep(-16.8, -16.5, hz)));
  const diagTrainLouvers = float(1.0)
    .sub(smoothstep(0.22, 0.28, fract(hx.mul(0.55).add(hz.mul(0.45))).sub(0.5).abs()))
    .mul(smoothstep(-7.2, -6.8, hx))
    .mul(float(1.0).sub(smoothstep(-2.1, -1.8, hx)));

  const trussShadow = max(
    max(tray1, tray2),
    max(leftGirder, max(crossBeam, max(remnantSheetA, max(remnantSheetB, diagTrainLouvers)))),
  )
    .mul(inStationZ)
    .mul(belowTruss);

  // 2. Overhanging right hero tree canopy & right foliage dappled cel shadow at Y = 5.25m
  const tTree = max(float(5.25).sub(p.y), float(0.0)).div(sunY);
  const tx = p.x.add(sunDir.x.mul(tTree));
  const tz = p.z.add(sunDir.z.mul(tTree));
  const belowTree = float(1.0).sub(smoothstep(4.6, 4.9, p.y));

  // Hero tree crown envelope centered near (X = +2.15, Z = -5.2) + secondary tree at (X = +2.8, Z = -14.5)
  const dx1 = tx.sub(2.15).div(2.35);
  const dz1 = tz.add(5.2).div(3.1);
  const inCrown1 = float(1.0).sub(smoothstep(0.82, 0.96, dx1.mul(dx1).add(dz1.mul(dz1))));

  const dx2 = tx.sub(2.65).div(2.15);
  const dz2 = tz.add(14.5).div(2.8);
  const inCrown2 = float(1.0).sub(smoothstep(0.82, 0.96, dx2.mul(dx2).add(dz2.mul(dz2))));

  // Bold Ghibli leaf-cluster dapple cutouts (low-medium frequency LUT cells with razor-crisp cel threshold)
  const dappleCell = lutCellDist(vec3(tx.mul(0.85), float(1.7), tz.mul(0.85)));
  const leafClumpMask = float(1.0).sub(smoothstep(0.56, 0.62, dappleCell));
  const treeShadow = max(inCrown1, inCrown2).mul(leafClumpMask).mul(belowTree);

  // 3. Platform deck ledge shadow onto right/left flooded track beds (Y < 1.02m)
  const tPlat = max(float(1.1).sub(p.y), float(0.0)).div(sunY);
  const pxHit = p.x.add(sunDir.x.mul(tPlat));
  const belowPlat = float(1.0).sub(smoothstep(0.96, 1.04, p.y));
  const platShadow = smoothstep(-3.58, -3.48, pxHit)
    .mul(float(1.0).sub(smoothstep(0.82, 0.92, pxHit)))
    .mul(belowPlat);

  return clamp(max(trussShadow, max(treeShadow, platShadow)), 0.0, 1.0);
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
  /** Optional `THREE.Texture` (e.g. high-res Canvas2D Japanese station sign or hazard stripe). */
  readonly map?: THREE.Texture | null;
  /** Scalar roughness in `[0.35, 0.85]` (kept uniform/low-IQR per `anime.json`). */
  readonly roughness?: number;
  /** Metalness (`0.0` for dielectric, `0.94` for raw steel rails). */
  readonly metalness?: number;
  /** Whether to receive ray-projected overhead truss & foliage cel shadows (default `true`). */
  readonly receiveCastCelShadow?: boolean;
  /** Custom cel terminator threshold on `N·L` (default `0.06`). */
  readonly terminatorThreshold?: number;
  /** Enable 3rd sunlit highlight plateau on bright upward/sun-facing facets (default `true`). */
  readonly enableHighlightBand?: boolean;
  /** Foliage mode uses lush backlit chartreuse-gold key & cool jade-teal shadow tint (default `false`). */
  readonly foliageMode?: boolean;
  readonly rigs: KoenjiSunRigUniforms;
}

/**
 * Create an Anime Lens-compliant cel-shaded `MeshBasicNodeMaterial` exposing clean unlit AOV
 * channels (`albedoNode`, `roughnessNode`, `metalnessNode`, `opticalClass`) alongside crisp
 * warm-key / cool-shadow quantized cel irradiance.
 */
export function createKoenjiCelMaterial(opts: KoenjiCelMaterialOptions): MeshBasicNodeMaterial {
  const mat = new MeshBasicNodeMaterial({ name: opts.name });
  const p = positionWorld;
  const nrm = normalWorld.normalize();

  // 1. Clean Hand-Painted Base Albedo (smooth low-frequency gradients only -> zero intra-face micro-noise!)
  let albedoCol: V3 = hexToVec3(opts.baseHex);

  if (opts.secondaryHex !== undefined) {
    const secCol = hexToVec3(opts.secondaryHex);
    let mixT: F = float(0.0);
    if (opts.verticalGradientY) {
      const [y0, y1] = opts.verticalGradientY;
      mixT = smoothstep(float(y0), float(y1), p.y);
    }
    if (opts.washAmount && opts.washAmount > 0) {
      // Low-frequency 0.35/m LUT FBM gives broad painterly gouache drift with <0.003 neighbor Laplacian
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
    albedoCol = texSample.mul(albedoCol);
  }

  // Clamp dielectric albedo safely within [0.018, 0.88] linear (~[38, 240] sRGB)
  const isMetal = (opts.metalness ?? 0) >= 0.85;
  const minLin = isMetal ? 0.28 : 0.02;
  const maxLin = isMetal ? 0.94 : 0.88;
  const safeAlbedo = clamp(albedoCol, minLin, maxLin);

  // 2. Quantized 2-3 Band Anime Cel Irradiance (Warm Sun Key vs Cool Cerulean-Teal Sky Shadow)
  const ndl = dot(nrm, opts.rigs.sunDir);
  const castOcc =
    opts.receiveCastCelShadow === false
      ? float(0.0)
      : koenjiRayCastOcclusion(opts.rigs.sunDir, opts.foliageMode ? 6.8 : 4.35);

  // Wrapped anime sun terminator (-0.32 on architecture) lets +Z faces catch raking golden sun carved by diagonal truss shadows,
  // while flipping cleanly into full cool shadow under +90° sun azimuth relight!
  const thresh = opts.terminatorThreshold ?? (opts.foliageMode ? 0.22 : -0.34);
  const rawLit = smoothstep(thresh - 0.026, thresh + 0.026, ndl);
  const litStep = rawLit.mul(float(1.0).sub(castOcc));

  const highThresh = opts.foliageMode ? 0.62 : 0.66;
  const highStep =
    opts.enableHighlightBand === false
      ? float(0.0)
      : smoothstep(highThresh - 0.025, highThresh + 0.025, ndl).mul(float(1.0).sub(castOcc));

  // Rich, punchy Makoto Shinkai / Ghibli cel contrast:
  // Deep cool cerulean-teal shadows vs saturated warm golden sunlight & glowing chartreuse-cream highlights!
  const dayShadow = opts.foliageMode ? vec3(0.22, 0.48, 0.72) : vec3(0.35, 0.52, 0.88);
  const dayKey = opts.foliageMode ? vec3(1.08, 1.12, 0.68) : vec3(1.16, 1.02, 0.79);
  const dayHigh = opts.foliageMode ? vec3(1.42, 1.38, 0.74) : vec3(1.32, 1.18, 0.88);

  const goldenShadow = opts.foliageMode ? vec3(0.24, 0.44, 0.74) : vec3(0.38, 0.46, 0.84);
  const goldenKey = vec3(1.25, 0.98, 0.7);
  const goldenHigh = vec3(1.4, 1.14, 0.8);

  const shadowTint = mix(dayShadow, goldenShadow, opts.rigs.moodMix);
  const keyTint = mix(dayKey, goldenKey, opts.rigs.moodMix);
  const highTint = mix(dayHigh, goldenHigh, opts.rigs.moodMix);

  const litIrradiance = mix(keyTint, highTint, highStep);
  const celIrradiance = mix(shadowTint, litIrradiance, litStep);

  // Clamp peak linear output so AgX never clips >= 252 sRGB while keeping luminous anime vibrance
  mat.colorNode = clamp(safeAlbedo.mul(celIrradiance), 0.008, 1.24);

  // Expose exact AOV nodes for `scripts/verify-lens.ts`
  mat.userData.albedoNode = safeAlbedo;
  mat.userData.roughnessNode = float(opts.roughness ?? (isMetal ? 0.34 : 0.68));
  mat.userData.metalnessNode = float(isMetal ? 0.94 : 0.0);
  mat.userData.opticalClass = isMetal ? 'metal' : 'dielectric';
  return mat;
}

/**
 * Analytic Shinkai sky + cumulus + overhead truss & overhanging green foliage mirror radiance along
 * reflected ray `reflDir`, so platform rainwater puddles look lush and mirror-sharp in BOTH
 * headless `verify-lens` captures and live interactive `DirtyPlanarReflector` frames!
 */
function sampleAnalyticKoenjiMirrorSky(reflDir: V3, worldPos: V3, rigs: KoenjiSunRigUniforms): V3 {
  const ry = max(reflDir.y, float(0.02));

  // Vivid Shinkai royal-cerulean sky zenith -> azure horizon reflected in puddles!
  const zenithDay = hexToVec3(0x0654c8);
  const midDay = hexToVec3(0x1182eb);
  const horizDay = hexToVec3(0x64befc);

  const zenithGold = hexToVec3(0x2856a8);
  const midGold = hexToVec3(0x5d8fd8);
  const horizGold = hexToVec3(0xffd2a6);

  const cZenith = mix(zenithDay, zenithGold, rigs.moodMix);
  const cMid = mix(midDay, midGold, rigs.moodMix);
  const cHoriz = mix(horizDay, horizGold, rigs.moodMix);

  let sky = mix(cHoriz, cMid, smoothstep(0.0, 0.16, ry));
  sky = mix(sky, cZenith, smoothstep(0.16, 0.56, ry));

  // Billowing sunlit white cumulus clouds reflected crisply in the center puddle strip!
  const cloudCoord = vec3(
    reflDir.x.div(ry.add(0.22)).mul(0.85).add(rigs.time.mul(0.008)),
    float(0.65),
    reflDir.z.div(ry.add(0.22)).mul(0.55),
  );
  const puffA = smoothstep(0.76, 0.22, lutCellDist(cloudCoord.mul(2.1)));
  const puffB = lutFbm(cloudCoord.mul(3.4), 2).mul(0.35);
  const cloudMask = smoothstep(0.42, 0.64, puffA.add(puffB)).mul(smoothstep(0.03, 0.16, ry));
  const cloudCream = mix(hexToVec3(0xffffff), hexToVec3(0xffe6c8), rigs.moodMix);
  const cloudShadow = mix(hexToVec3(0x78b2ea), hexToVec3(0x9a8ec2), rigs.moodMix);
  const cloudTone = mix(cloudShadow, cloudCream, smoothstep(0.46, 0.72, puffA.add(puffB)));
  sky = mix(sky, cloudTone, cloudMask.mul(0.95));

  // Reflected right-side overhanging emerald-chartreuse tree canopy & left truss girders
  const tCanopy = float(3.45).div(ry);
  const hitX = worldPos.x.add(reflDir.x.mul(tCanopy));
  const hitZ = worldPos.z.add(reflDir.z.mul(tCanopy));

  const rightFoliageMask = smoothstep(0.45, 1.35, hitX).mul(
    smoothstep(0.68, 0.28, lutCellDist(vec3(hitX.mul(0.6), float(0.4), hitZ.mul(0.6)))),
  );
  const leftColumnMask = float(1.0)
    .sub(smoothstep(1.6, 2.5, hitX.add(3.2).abs()))
    .mul(smoothstep(-0.9, -0.3, hitX));
  const foliageReflCol = mix(hexToVec3(0x23755c), hexToVec3(0x72c84e), smoothstep(0.8, 2.6, hitX));
  sky = mix(sky, foliageReflCol, clamp(rightFoliageMask.mul(0.82), 0.0, 0.85));

  // Reflected overhead steel truss cross-bars & cable trays
  const bayBar = float(1.0).sub(smoothstep(0.18, 0.28, fract(hitZ.div(6.5)).sub(0.5).abs().mul(6.5)));
  const trayBar = float(1.0).sub(smoothstep(0.22, 0.34, hitX.add(1.35).abs()));
  const trussMask = clamp(max(bayBar, trayBar).add(leftColumnMask.mul(0.35)), 0.0, 1.0);
  sky = mix(sky, hexToVec3(0x41566e), trussMask.mul(0.48));

  return sky;
}

export interface KoenjiPuddleMaterialOptions {
  readonly name: string;
  readonly rigs: KoenjiSunRigUniforms;
  /** Optional live `DirtyPlanarReflector` texture attached in the interactive standalone showcase. */
  readonly planarReflectionTex?: THREE.Texture | null;
}

/**
 * Mirror-like recessed rainwater puddle material on the weathered concrete platform.
 * Uses `opticalClass = 'transmissive'` and `userData.reflective = true` so `DirtyPlanarReflector`
 * hides puddle receivers during mirror passes (`receiverDrawsInPass === 0`).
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
  const rip1 = lutNoise(vec3(p.x.mul(3.2), float(0.4), p.z.mul(3.2).add(opts.rigs.time.mul(0.16))));
  const rip2 = lutFbm(vec3(p.x.mul(1.5), float(1.1), p.z.mul(1.5).sub(opts.rigs.time.mul(0.10))), 2);
  const puddleNormal = normalize(vec3(rip1.mul(0.012), float(1.0), rip2.mul(0.012)));
  const reflDir = reflect(viewDir, puddleNormal);

  const analyticSky = sampleAnalyticKoenjiMirrorSky(reflDir, p, opts.rigs);
  let mirrorCol: V3 = analyticSky;

  if (opts.planarReflectionTex) {
    const reflUv = vec2(float(1.0).sub(screenUV.x), screenUV.y).add(
      vec2(rip1.mul(0.0018), rip2.mul(0.0014)),
    );
    const liveRefl = clamp(texture(opts.planarReflectionTex, reflUv).rgb, 0.02, 1.22);
    mirrorCol = mix(analyticSky, liveRefl, float(0.68));
  }

  // Organic scalloped puddle meniscus edge in local UV [0..1] + wet concrete darkening rim
  const localCentered = uv().sub(vec2(0.5, 0.5)).mul(2.0);
  const edgeDist = max(localCentered.x.abs(), localCentered.y.abs().mul(0.92));
  const edgeWarp = lutFbm(vec3(p.x.mul(1.35), float(0.25), p.z.mul(0.85)), 2).mul(0.24);
  const meniscusField = edgeDist.add(edgeWarp);
  const waterCore = float(1.0).sub(smoothstep(0.76, 0.84, meniscusField));
  const dampRim = float(1.0).sub(smoothstep(0.84, 0.96, meniscusField));

  // Overhead shadow slightly cools puddle brightness while keeping vivid blue sky reflection
  const castOcc = koenjiRayCastOcclusion(opts.rigs.sunDir, 4.35);
  const ndv = saturate(dot(normalView, positionViewDirection));
  const fres = clamp(float(0.38).add(pow(float(1.0).sub(ndv), 2.4).mul(0.62)), 0.0, 1.0);

  const wetConcreteBase = hexToVec3(0x3a4d66);
  const litMirror = mix(wetConcreteBase, mirrorCol, fres).mul(mix(float(1.06), float(0.74), castOcc));
  const finalCol = clamp(mix(hexToVec3(0x465468), litMirror, waterCore), 0.02, 1.16);

  mat.colorNode = finalCol;
  mat.opacityNode = saturate(waterCore.mul(0.92).add(dampRim.mul(0.28)));

  mat.userData.albedoNode = hexToVec3(0x4b7fb8);
  mat.userData.roughnessNode = float(0.06);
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
 * Crystal-clear turquoise-emerald flooded track canal water (`attachment = "water-plane"`).
 * Semi-transparent (`opacity ~ 0.56`) so the submerged `1.067m` narrow-gauge steel rails, concrete
 * sleepers, and yellow track transponder balise read clearly beneath the water surface!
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
    vec3(p.x.mul(2.8), opts.rigs.time.mul(0.14), p.z.mul(1.9).add(opts.rigs.time.mul(0.18))),
  );

  const waterNormal = normalize(vec3(swell.mul(0.03), float(1.0), ripple.mul(0.025)));
  const reflDir = reflect(viewDir, waterNormal);
  const skyRefl = sampleAnalyticKoenjiMirrorSky(reflDir, p, opts.rigs);

  let envRefl: V3 = skyRefl;
  if (opts.planarReflectionTex) {
    const reflUv = vec2(float(1.0).sub(screenUV.x), screenUV.y).add(
      vec2(swell.mul(0.003), ripple.mul(0.0025)),
    );
    envRefl = mix(skyRefl, clamp(texture(opts.planarReflectionTex, reflUv).rgb, 0.02, 1.18), float(0.52));
  }

  // Rich Ghibli/Shinkai shallow emerald-turquoise over sleepers -> deeper jewel teal along canal walls
  const railCenterDist = p.x.sub(2.05).abs();
  const depthFactor = smoothstep(0.12, 1.4, railCenterDist);
  const shallowAqua = hexToVec3(0x28c6aa);
  const midEmerald = hexToVec3(0x10887e);
  const deepTeal = hexToVec3(0x0b5662);
  let bodyCol = mix(shallowAqua, midEmerald, depthFactor);

  // Subtle sunlit caustic ribbons dancing across the shallow water
  const causticCell = lutCellDist(
    vec3(p.x.mul(1.65).add(swell.mul(0.25)), opts.rigs.time.mul(0.12), p.z.mul(1.15)),
  );
  const causticRibbon = smoothstep(0.52, 0.76, causticCell);
  const castOcc = koenjiRayCastOcclusion(opts.rigs.sunDir, 5.1);
  const litWater = float(1.0).sub(castOcc);

  bodyCol = mix(deepTeal, bodyCol, litWater.mul(0.68).add(0.32));
  bodyCol = mix(bodyCol, hexToVec3(0x7bf0d8), causticRibbon.mul(litWater).mul(0.34));

  // Grazing sky/foliage reflection + delicate horizontal anime sparkle dashes
  const ndv = saturate(dot(normalView, positionViewDirection));
  const fres = clamp(float(0.14).add(pow(float(1.0).sub(ndv), 3.0).mul(0.64)), 0.0, 0.82);
  let surfCol = mix(bodyCol, envRefl, fres);

  const sparkleWave = sin(p.z.mul(7.5).add(p.x.mul(3.2)).add(opts.rigs.time.mul(1.8)));
  const sparkleGate = step(0.92, sparkleWave.mul(0.5).add(0.5).mul(ripple.mul(0.4).add(0.72))).mul(litWater);
  surfCol = mix(surfCol, hexToVec3(0xdffbff), sparkleGate.mul(0.38));

  mat.colorNode = clamp(surfCol, 0.02, 1.15);
  // Crystal-clear shallow water over sleepers & rails (~0.40) deepening gently toward walls (~0.64)!
  mat.opacityNode = clamp(float(0.39).add(depthFactor.mul(0.18)).add(fres.mul(0.14)), 0.36, 0.68);

  mat.userData.albedoNode = hexToVec3(0x24a49c);
  mat.userData.roughnessNode = float(0.08);
  mat.userData.metalnessNode = float(0.0);
  mat.userData.opticalClass = 'transmissive';
  mat.userData.reflective = true;
  return mat;
}
