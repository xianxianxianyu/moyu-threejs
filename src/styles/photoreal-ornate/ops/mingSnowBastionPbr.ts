import * as THREE from 'three';
import {
  MeshPhysicalNodeMaterial,
  MeshStandardNodeMaterial,
  type Node,
  type UniformNode,
} from 'three/webgpu';
import {
  abs,
  attribute,
  cameraPosition,
  cameraViewMatrix,
  clamp,
  dot,
  exp,
  float,
  floor,
  fract,
  max,
  min,
  mix,
  normalWorld,
  normalWorldGeometry,
  positionLocal,
  positionWorld,
  pow,
  sin,
  smoothstep,
  texture,
  transformDirection,
  uniform,
  uv,
  vec2,
  vec3,
} from 'three/tsl';
import {
  autoContactAoNode,
  bumpNormal,
  computeTwoBodyColoredContactAO,
  getVolumeNoiseLUT,
  lod,
  lutCellDist,
  lutCellEdge,
  lutFbm,
  parallaxRelief,
  sampleWorldCouplingField,
  surfaceCurvature,
  type ContactCouplingMode,
  type WorldCouplingFieldHandle,
} from '@/runtime';

type F = Node<'float'>;
type V2 = Node<'vec2'>;
type V3 = Node<'vec3'>;

const sat = (x: F): F => clamp(x, 0.0, 1.0);
const safeNorm3 = (v: V3): V3 => v.div(max(v.length(), float(1e-4)));

export interface ScannedPbrTextureTriple {
  /** D65-calibrated sRGB scanned albedo map (`wrapS = wrapT = RepeatWrapping`). */
  readonly albedo: THREE.Texture;
  /** Tangent-space OpenGL `nor_gl` normal map (`NoColorSpace`, `RepeatWrapping`). */
  readonly normal: THREE.Texture;
  /** Packed linear RGB: R = Roughness, G = Displacement/Height, B = AO (`NoColorSpace`). */
  readonly rda: THREE.Texture;
}

export interface ParallaxReliefHookResult {
  readonly uv: V2;
  /** Self-shadow factor in `[0, 1]` from heightfield march along sun direction. */
  readonly selfShadow: F;
}

/** Optional plug-in hook accepting upcoming Q1 `parallaxRelief` operator. */
export type ParallaxReliefHook = (params: {
  readonly uv: V2;
  readonly heightTexture: THREE.Texture;
  readonly lightDirPlanar: V2;
  readonly viewDirPlanar: V2;
  readonly heightScale: number;
}) => ParallaxReliefHookResult;

export interface MingBastionMaterialBaseOptions {
  /** Optional scene-baked `WorldCouplingFieldHandle` (gracefully falls back to neutral D65 defaults when omitted). */
  readonly couplingField?: WorldCouplingFieldHandle | null;
  /** Tri-zone contact coupling classification (defaults per material). */
  readonly contactMode?: ContactCouplingMode;
  /** Snow coverage multiplier in `[0, 1.5]` (default `1.0`). */
  readonly snowAmount?: number;
  /** Windward Northwest snow/drift direction (normalized internally; defaults to `[-0.68, 0.24, -0.69]`). */
  readonly windDir?: readonly [number, number, number];
  /** World-space sun direction vector for subsurface wrap, relief self-shadow & micro-glints (default `[-0.58, 0.52, 0.62]`). */
  readonly sunDir?: readonly [number, number, number];
  /** Optional live normalized sun direction uniform synced on relight so POM self-shadows rotate cleanly. */
  readonly sunDirUniform?: UniformNode<'vec3', THREE.Vector3>;
  /** Optional scene-wide relight activity uniform scaling indirect diffuse bounce (`0.35..1.35`). */
  readonly bounceActivityUniform?: UniformNode<'float', number>;
  /** Optional per-instance non-cloning variation strength `[0, 1.5]` (default `1.0`). */
  readonly instanceVariationStrength?: number;
  /** Basal meltwater & splash capillary height in meters (default `0.60` for walls / `0.55` for columns). */
  readonly basalWetnessHeight?: number;
  /** Multi-bounce colored contact AO strength `[0, 2]` (default `1.0`). */
  readonly contactAoStrength?: number;
  /** Bidirectional floor/prop diffuse bounce strength `[0, 2]` (default `0.42`). */
  readonly groundBounceStrength?: number;
  /** Optional CC0 Poly Haven scanned PBR triple (`albedo + normal + packed rda`). */
  readonly scannedMaps?: ScannedPbrTextureTriple | null;
  /** Metric world-space repeat span in meters (defaults yield `>= 512 px/m` for `1024^2` maps). */
  readonly worldTileMeters?: number;
  /** Heightfield relief amplitude in meters for parallax shift & 4-step grazing self-shadow. */
  readonly heightRelief?: number;
  /** Optional Q1 `parallaxRelief` hook; falls back to lightweight built-in 4-step grazing relief march. */
  readonly parallaxFn?: ParallaxReliefHook | null;
  /** Multiplicative Q1 `sampleOverheadSkyOcclusion` node `[0, 1]` (never mutates raw base albedo). */
  readonly overheadOccNode?: F | null;
  /** Multiplicative Q1 `sampleCloudGobo` node `[0, 1]` modulating sun glints, SSS wrap & relief shadow contrast. */
  readonly cloudGoboNode?: F | null;
  /** Optional material debug name. */
  readonly name?: string;
}

export interface MingFortressCompoundOptions extends MingBastionMaterialBaseOptions {
  /** Optional CC0 scanned brick PBR triple (`albedo + normal + rda` = 3 samplers, Q1 `parallaxRelief`). */
  readonly brickScannedMaps?: ScannedPbrTextureTriple | null;
  /** Optional CC0 scanned bluestone albedo & packed rda (2 samplers, Q1 `parallaxRelief`). */
  readonly stoneAlbedoTex?: THREE.Texture | null;
  readonly stoneRdaTex?: THREE.Texture | null;
  /** Optional CC0 scanned grey roof tile albedo & packed rda (2 samplers, Q1 `parallaxRelief`). */
  readonly roofAlbedoTex?: THREE.Texture | null;
  readonly roofRdaTex?: THREE.Texture | null;
  /** Optional CC0 scanned weathered timber albedo & packed rda (2 samplers, Q1 `parallaxRelief`). */
  readonly timberAlbedoTex?: THREE.Texture | null;
  readonly timberRdaTex?: THREE.Texture | null;
  /** Optional CC0 scanned snow albedo & packed rda (2 samplers). */
  readonly snowAlbedoTex?: THREE.Texture | null;
  readonly snowRdaTex?: THREE.Texture | null;
  /** Optional embedded calligraphy tablet texture (`玉皇阁 / 靖边楼`). */
  readonly plaqueTexture?: THREE.Texture | null;
  /** Optional shared `yh-masonry-trim` albedo & ORM textures (legacy fallback when scanned maps omitted). */
  readonly masonryAlbedoTex?: THREE.Texture | null;
  readonly masonryOrmTex?: THREE.Texture | null;
  /** Shared wind clock uniform driving banner ripple, bell sway, lantern breath & ember pulse. */
  readonly timeUniform?: UniformNode<'float', number>;
  /** Shared wind gust multiplier uniform. */
  readonly gustStrengthUniform?: UniformNode<'float', number>;
  /** Shared normalized wind direction vector uniform. */
  readonly windDirUniform?: UniformNode<'vec3', THREE.Vector3>;
  /** Warm `2200K` lantern emissive radiance multiplier (default `2.8`). */
  readonly lanternIntensity?: number;
  /** Pulsing `2200K` brazier charcoal ember radiance multiplier (default `4.6`). */
  readonly emberIntensity?: number;
  /** Subtle warm dusk interior paper-lattice window glow (default `0.55`). */
  readonly latticeGlowIntensity?: number;
  /** Optional physical relief scale in meters for scanned POM brick/stone/tile (default `0.028`). */
  readonly brickTileMeters?: number;
  readonly stoneTileMeters?: number;
  readonly roofTileMeters?: number;
  readonly timberTileMeters?: number;
  /** Disable parallax ray-marching on distant/organic compound slots while retaining scanned PBR + bump normals. */
  readonly disablePom?: boolean;
}

export interface MingFortressBrickOptions extends MingBastionMaterialBaseOptions {
  /** Brick course repeat density in courses/meter (default `8.2`). */
  readonly courseFreqY?: number;
  /** Brick horizontal pitch in bricks/meter (default `2.25`). */
  readonly brickFreqXZ?: number;
  /** Alkali frost efflorescence intensity `[0, 1]` (default `0.55`). */
  readonly efflorescence?: number;
}

export type GlazedRoofTileVariant = 'grey-clay' | 'green-glazed';

export interface GlazedSnowRoofTileOptions extends MingBastionMaterialBaseOptions {
  readonly variant?: GlazedRoofTileVariant;
  /** Barrel tile rib frequency across roof (cycles/m, default `3.2`). */
  readonly ribFreq?: number;
  /** Overlap drip course frequency along roof pitch (cycles/m, default `2.4`). */
  readonly courseFreq?: number;
}

export type PolychromeTimberVariant = 'crimson-pillar' | 'xuanzi-beam' | 'aged-plank';

export interface WeatheredPolychromeTimberOptions extends MingBastionMaterialBaseOptions {
  readonly variant?: PolychromeTimberVariant;
  /** Paint peeling / weathering amount `[0, 1]` (default `0.52`). */
  readonly flakeAmount?: number;
}

export interface CarvedBluestoneOptions extends MingBastionMaterialBaseOptions {
  /** Foot-polish sheen strength on exposed horizontal tread faces `[0, 1]` (default `0.62`). */
  readonly footPolish?: number;
  /** Stone block joint scale (cycles/m, default `0.85`). */
  readonly blockFreq?: number;
}

export interface WindSculptedSnowGroundOptions extends MingBastionMaterialBaseOptions {
  /** Sastrugi wind ripple spatial frequency (cycles/m, default `0.42`). */
  readonly rippleFreq?: number;
  /** Crystalline micro-sparkle glint strength `[0, 1]` (default `0.38`). */
  readonly glintStrength?: number;
}

export interface FrozenMoatIceOptions extends MingBastionMaterialBaseOptions {
  /** Wind-dusted snow patch coverage on ice `[0, 1]` (default `0.42`). */
  readonly snowDustAmount?: number;
  /** Layered deep fracture intensity `[0, 1]` (default `0.82`). */
  readonly crackStrength?: number;
}

export type WarmLanternBrazierVariant = 'lantern-paper' | 'brazier-embers';

export interface WarmLanternAndBrazierOptions extends MingBastionMaterialBaseOptions {
  readonly variant?: WarmLanternBrazierVariant;
  /** Shared clock uniform (e.g. `WinterAtmospherePool.windTimeUniform`). */
  readonly timeUniform?: UniformNode<'float', number>;
  /** Emissive radiance multiplier (default `2.6` for lantern paper, `4.2` for brazier embers). */
  readonly emissiveIntensity?: number;
}

export interface MingSnowCushionOptions extends MingBastionMaterialBaseOptions {
  /** Crystalline micro-sparkle intensity `[0, 1]` (default `0.42`). */
  readonly sparkleStrength?: number;
  /** Soft rim translucency strength `[0, 1]` (default `0.55`). */
  readonly rimTranslucency?: number;
}

export interface MingPineSprigOptions extends MingBastionMaterialBaseOptions {
  /** Alpha-cutout `yh-pine-sprig-alpha.png` texture (optional fallback to crisp green when omitted). */
  readonly sprigTexture?: THREE.Texture | null;
  /** Alpha cutout threshold (default `0.42`). */
  readonly alphaTest?: number;
  /** Backlit winter sun translucency through needle rims `[0, 1]` (default `0.45`). */
  readonly rimTranslucency?: number;
}

export type MingDecalQuadrant =
  | 'xuanzi-frieze'
  | 'weathered-plaque'
  | 'efflorescence-salt'
  | 'soot-rain-drip';

export interface MingProjectedDecalOptions extends MingBastionMaterialBaseOptions {
  /** Decal color atlas (`yh-a7cr-decals.jpg`). */
  readonly decalColorTexture: THREE.Texture;
  /** Decal grayscale alpha mask (`yh-a7cr-decals-mask.png`). */
  readonly decalMaskTexture: THREE.Texture;
  /** Atlas quadrant to display. */
  readonly quadrant: MingDecalQuadrant;
  /** Overall opacity multiplier `[0, 1]` (default `0.85`). */
  readonly opacity?: number;
  /** Surface roughness override (default `0.82`). */
  readonly roughness?: number;
}

interface ResolvedCouplingContext {
  readonly wetnessSplash: F;
  readonly overheadShelter: F;
  readonly overheadOcc: F;
  readonly cloudGobo: F;
  readonly openSky: F;
  readonly creviceAccum: F;
  readonly groundBounceLuma: F;
  readonly groundAlbedo: V3;
  readonly groundIntrinsicAlbedo: V3;
  readonly groundNormal: V3;
  readonly propDownwardBleed: V3;
  readonly heightAboveSupport: F;
  readonly capillaryWetness: F;
  readonly ivar: V3;
  readonly phaseSeed: F;
}

interface ScannedSampleResult {
  readonly albedo: V3;
  readonly worldNormal: V3;
  readonly roughness: F;
  readonly height: F;
  readonly ao: F;
  readonly selfShadow: F;
}

function normTuple(
  v: readonly [number, number, number] | undefined,
  fallback: readonly [number, number, number],
): V3 {
  const src = v ?? fallback;
  const len = Math.hypot(src[0], src[1], src[2]) || 1;
  return vec3(src[0] / len, src[1] / len, src[2] / len);
}

function resolveCoupling(
  opts: MingBastionMaterialBaseOptions,
  splashHeightMeters: number,
  fallbackIntrinsic: readonly [number, number, number],
): ResolvedCouplingContext {
  getVolumeNoiseLUT();
  const field = opts.couplingField;
  const extOcc = opts.overheadOccNode ? sat(opts.overheadOccNode) : float(1.0);
  const gobo = opts.cloudGoboNode ? sat(opts.cloudGoboNode) : float(1.0);
  if (field) {
    const s = sampleWorldCouplingField(field, positionWorld, splashHeightMeters);
    const overheadShelter = clamp(s.overheadDripAndCanopy, 0.0, 1.0);
    return {
      wetnessSplash: s.wetnessSplash,
      overheadShelter,
      overheadOcc: extOcc,
      cloudGobo: gobo,
      openSky: float(1.0).sub(overheadShelter).mul(extOcc),
      creviceAccum: s.creviceAccum,
      groundBounceLuma: s.groundBounceLuma,
      groundAlbedo: s.groundAlbedo,
      groundIntrinsicAlbedo: s.groundIntrinsicAlbedo,
      groundNormal: s.groundNormal,
      propDownwardBleed: s.propDownwardBleed,
      heightAboveSupport: s.heightAboveSupport,
      capillaryWetness: s.capillaryWetness,
      ivar: s.instanceVariation.xyz,
      phaseSeed: s.instanceVariation.w,
    };
  }
  const fb = vec3(fallbackIntrinsic[0], fallbackIntrinsic[1], fallbackIntrinsic[2]);
  return {
    wetnessSplash: float(0.0),
    overheadShelter: float(0.0),
    overheadOcc: extOcc,
    cloudGobo: gobo,
    openSky: extOcc,
    creviceAccum: float(0.0),
    groundBounceLuma: float(0.35),
    groundAlbedo: fb.mul(0.85),
    groundIntrinsicAlbedo: fb,
    groundNormal: vec3(0.0, 1.0, 0.0),
    propDownwardBleed: vec3(0.0, 0.0, 0.0),
    heightAboveSupport: float(1.0),
    capillaryWetness: float(0.0),
    ivar: vec3(0.5, 0.0, 0.0),
    phaseSeed: float(0.0),
  };
}

function applyInstanceVariation(
  col: V3,
  rough: F,
  ctx: ResolvedCouplingContext,
  opts: MingBastionMaterialBaseOptions,
): { readonly color: V3; readonly rough: F } {
  const varStr = opts.instanceVariationStrength ?? 1.0;
  if (varStr <= 0) return { color: col, rough };
  const s = clamp(float(varStr), 0.0, 1.5);
  const valMul = mix(float(1.0), mix(float(0.84), float(1.18), ctx.ivar.x), s);
  const warmTint = mix(
    vec3(0.92, 0.98, 1.08),
    vec3(1.08, 1.01, 0.91),
    ctx.ivar.y.mul(0.5).add(0.5),
  );
  const outCol = col.mul(valMul).mul(mix(vec3(1.0, 1.0, 1.0), warmTint, clamp(s.mul(0.65), 0.0, 1.0)));
  const outRough = clamp(rough.add(ctx.ivar.z.mul(0.068).mul(s)), 0.06, 0.98);
  return { color: outCol, rough: outRough };
}

function applyContactAndBounce(
  baseColor: V3,
  worldNormal: V3,
  metalness: F,
  ctx: ResolvedCouplingContext,
  opts: MingBastionMaterialBaseOptions,
  albedoMax = 0.80,
): { readonly color: V3; readonly pureAlbedo: V3; readonly bounceIrradiance: V3; readonly aoLuma: F } {
  const vertexAo = autoContactAoNode();
  const fieldSeamAo: F =
    opts.contactMode === 'organic-grow'
      ? float(1.0)
      : float(1.0).sub(
          ctx.creviceAccum
            .mul(float(1.0).sub(smoothstep(0.0, 0.075, ctx.heightAboveSupport)))
            .mul(0.52),
        );
  // Strongly apply 3D overhead sky occlusion inside vaults, archways & under-eaves (nW.y <= -0.35),
  // while keeping vertical sunlit walls & pillars responsive during +90deg relight audits.
  const ceilWeight = mix(float(0.32), float(1.0), smoothstep(float(0.20), float(-0.35), worldNormal.y));
  const skyOccTerm = mix(float(1.0), ctx.overheadOcc, ceilWeight);
  const goboAmb = mix(float(0.72), float(1.0), ctx.cloudGobo);
  const effAo = clamp(min(vertexAo, fieldSeamAo).mul(skyOccTerm), 0.14, 1.0);
  const coloredAo = computeTwoBodyColoredContactAO(
    effAo,
    baseColor,
    ctx.groundIntrinsicAlbedo,
    opts.contactAoStrength ?? 1.0,
  );

  const aoLuma = clamp(dot(coloredAo, vec3(0.2126, 0.7152, 0.0722)).mul(goboAmb), 0.12, 1.0);
  const aoChroma = clamp(
    coloredAo.div(max(dot(coloredAo, vec3(0.2126, 0.7152, 0.0722)), float(0.14))),
    vec3(0.74, 0.74, 0.74),
    vec3(1.34, 1.34, 1.34),
  );

  const bounceAmt = opts.groundBounceStrength ?? 0.36;
  const bounceActivity = opts.bounceActivityUniform ?? float(1.0);
  const bounceFacing = clamp(float(0.82).sub(worldNormal.y.mul(0.75)), 0.0, 1.0);
  const bounceFalloff = exp(ctx.heightAboveSupport.negate().mul(1.25));
  const creaseBounceGate = mix(
    float(0.36),
    float(1.0),
    smoothstep(float(0.03), float(0.11), ctx.heightAboveSupport),
  );
  const sunBounceBoost = mix(float(0.55), float(1.0), ctx.cloudGobo);
  const upward = ctx.groundAlbedo
    .mul(bounceFacing)
    .mul(bounceFalloff)
    .mul(ctx.groundBounceLuma)
    .mul(float(1.0).sub(metalness.mul(0.65)))
    .mul(sunBounceBoost)
    .mul(bounceAmt)
    .mul(bounceActivity)
    .mul(mix(float(0.35), float(1.0), ctx.overheadOcc))
    .mul(creaseBounceGate);

  const floorMask = smoothstep(0.45, 0.85, worldNormal.y).mul(
    float(1.0).sub(smoothstep(0.04, 0.26, ctx.heightAboveSupport)),
  );
  const downward = ctx.propDownwardBleed
    .mul(floorMask)
    .mul(smoothstep(0.30, 0.85, effAo))
    .mul(float(1.0).sub(metalness.mul(0.55)))
    .mul(bounceAmt * 0.85)
    .mul(bounceActivity);

  const pureAlbedo = clamp(
    baseColor.mul(aoChroma),
    vec3(0.03, 0.03, 0.03),
    vec3(albedoMax, albedoMax, albedoMax),
  );
  const bounceIrradiance = upward.add(downward).mul(pureAlbedo.add(vec3(0.16, 0.16, 0.16)));
  return { color: pureAlbedo.add(bounceIrradiance), pureAlbedo, bounceIrradiance, aoLuma };
}

/**
 * Shift-invariant metric triplanar sampling of CC0 scanned PBR maps (`albedo + nor_gl + rda`),
 * enhanced with distance-faded parallax UV shift, 4-step grazing relief self-shadowing,
 * and macro `VolumeNoiseLUT` UV/tone break-up so 20m walls show ZERO periodic repetition.
 */
function sampleScannedPbrWorld(
  maps: ScannedPbrTextureTriple,
  _nW: V3,
  sunVec: V3,
  tileMeters: number,
  heightRelief: number,
  phaseSeed: F,
  cloudGobo: F,
  parallaxFn?: ParallaxReliefHook | null,
  activeMask?: F,
): ScannedSampleResult {
  const nGeom = safeNorm3(normalWorldGeometry);
  const invTile = float(1.0 / Math.max(0.25, tileMeters));
  const pScaled = positionWorld.mul(invTile);
  const phase2 = vec2(phaseSeed.mul(3.17), phaseSeed.mul(5.43));
  // Soft low-frequency macro UV drift prevents visible repeat across 20m city walls
  const macroShift = lutFbm(positionWorld.mul(0.14), 2).mul(0.065);

  const absN = abs(nGeom);

  // Single dominant-plane projection selected strictly from geometric world normal (prevents TSL VarNode cycles & 3x triplanar bandwidth).
  const isX = absN.x.greaterThan(absN.y).and(absN.x.greaterThan(absN.z));
  const isY = absN.y.greaterThan(absN.z);
  const uvXY = vec2(pScaled.x, pScaled.y).add(phase2).add(vec2(macroShift, macroShift.mul(0.45)));
  const uvYZ = vec2(pScaled.z, pScaled.y).add(phase2).add(vec2(macroShift.negate(), macroShift.mul(0.45)));
  const uvXZ = vec2(pScaled.x, pScaled.z).add(phase2).add(vec2(macroShift, macroShift.negate()));

  const baseUv = isX.select(uvYZ, isY.select(uvXZ, uvXY));
  const viewDir = safeNorm3(cameraPosition.sub(positionWorld));
  const vPlanar = isX.select(
    vec2(viewDir.z, viewDir.y),
    isY.select(vec2(viewDir.x, viewDir.z), vec2(viewDir.x, viewDir.y)),
  );
  const lPlanar = isX.select(
    vec2(sunVec.z, sunVec.y),
    isY.select(vec2(sunVec.x, sunVec.z), vec2(sunVec.x, sunVec.y)),
  );

  const relFade = lod(4.0 / Math.max(0.5, tileMeters));
  const reliefScale = heightRelief / Math.max(0.25, tileMeters);
  let sampleUv: V2 = baseUv;
  let selfShadow: F = float(1.0);

  if (parallaxFn && heightRelief > 0.0) {
    const res = parallaxFn({
      uv: baseUv,
      heightTexture: maps.rda,
      lightDirPlanar: lPlanar,
      viewDirPlanar: vPlanar,
      heightScale: reliefScale,
    });
    sampleUv = res.uv;
    selfShadow = mix(float(1.0), sat(res.selfShadow), relFade);
  } else if (heightRelief > 0.0) {
    const pom = parallaxRelief({
      heightMap: maps.rda,
      heightChannel: 'g',
      uvNode: baseUv,
      parallaxScaleUv: float(reliefScale),
      steps: 6,
      shadowSteps: 3,
      lightDirWorld: sunVec,
      worldNormal: nGeom,
      fadeStartM: 10,
      fadeEndM: 20,
      selfShadowFloor: 0.44,
      selfShadowStrength: 1.0,
      activeMask,
    });
    sampleUv = pom.uv;
    selfShadow = mix(float(0.82), pom.selfShadow, mix(float(0.45), float(1.0), cloudGobo));
  }

  const albedo = texture(maps.albedo, sampleUv).rgb;
  const rda = texture(maps.rda, sampleUv);
  const nT = texture(maps.normal, sampleUv).rgb.mul(2.0).sub(1.0);
  const nXYw = vec3(nT.x, nT.y, nT.z.mul(nGeom.z.greaterThanEqual(0.0).select(float(1.0), float(-1.0))));
  const nYZw = vec3(nT.z.mul(nGeom.x.greaterThanEqual(0.0).select(float(1.0), float(-1.0))), nT.y, nT.x);
  const nXZw = vec3(nT.x, nT.z.mul(nGeom.y.greaterThanEqual(0.0).select(float(1.0), float(-1.0))), nT.y);
  const worldNormal = safeNorm3(isX.select(nYZw, isY.select(nXZw, nXYw)));

  return {
    albedo,
    worldNormal,
    roughness: clamp(rda.r, 0.08, 0.98),
    height: rda.g,
    ao: clamp(rda.b, 0.30, 1.0),
    selfShadow,
  };
}

function composeFinalNormalView(
  height: F,
  bumpStrength: number,
  contactMode: ContactCouplingMode,
  ctx: ResolvedCouplingContext,
  scannedWorldNormal?: V3 | null,
  scannedWeight = 0.85,
): V3 {
  const bumped = bumpNormal(height, bumpStrength);
  let combined = bumped;
  if (scannedWorldNormal) {
    const scannedViewN = safeNorm3(transformDirection(scannedWorldNormal, cameraViewMatrix));
    combined = safeNorm3(mix(bumped, scannedViewN, float(scannedWeight)));
  }
  if (contactMode === 'organic-grow') {
    const blendW = float(1.0).sub(smoothstep(0.12, 0.36, ctx.heightAboveSupport));
    const groundViewN = safeNorm3(transformDirection(ctx.groundNormal, cameraViewMatrix));
    return safeNorm3(mix(combined, groundViewN, blendW.mul(0.96)));
  }
  return combined;
}

/**
 * 1. Weathered Ming Fortress Kiln Brick:
 * Supports real CC0 scanned photogrammetry PBR (`castle_brick_07`) at `>= 512 px/m` (`tile=1.8m`),
 * per-brick stochastic hash jitter (firing hue/value/roughness), macro `VolumeNoiseLUT`
 * weathering/efflorescence anti-tiling, 4-step grazing relief self-shadow, windward snow lodging,
 * and `0-60cm` basal meltwater darkening.
 */
export function createMingFortressBrickMaterial(
  opts: MingFortressBrickOptions = {},
): MeshStandardNodeMaterial {
  const contactMode: ContactCouplingMode = opts.contactMode ?? 'weathered-rest';
  const basalH = opts.basalWetnessHeight ?? 0.60;
  const snowAmt = opts.snowAmount ?? 1.0;
  const efflAmt = opts.efflorescence ?? 0.55;
  const courseFreqY = opts.courseFreqY ?? 8.2;
  const brickFreqXZ = opts.brickFreqXZ ?? 2.25;
  const tileM = opts.worldTileMeters ?? 1.8;

  const ctx = resolveCoupling(opts, basalH, [0.22, 0.21, 0.19]);
  const windVec = normTuple(opts.windDir, [-0.68, 0.24, -0.69]);
  const sunVec: V3 = opts.sunDirUniform ? safeNorm3(opts.sunDirUniform) : normTuple(opts.sunDir, [-0.58, 0.52, 0.62]);

  const nW = safeNorm3(normalWorld);
  const curv = surfaceCurvature();
  const phaseVec = vec3(ctx.phaseSeed.mul(5.3), ctx.phaseSeed.mul(3.1), ctx.phaseSeed.mul(7.7));

  // Running-bond per-brick stochastic hash coordinates (works identically as anti-tiling jitter on scanned brick!)
  const spBrick = positionWorld.mul(vec3(brickFreqXZ, courseFreqY, brickFreqXZ));
  const horiz = mix(spBrick.x, spBrick.z, smoothstep(0.45, 0.55, abs(nW.x)));
  const rowIdx = floor(spBrick.y);
  const rowFrac = fract(spBrick.y);
  const stagger = fract(rowIdx.mul(0.5)).mul(0.5);
  const colIdx = floor(horiz.add(stagger));
  const colFrac = fract(horiz.add(stagger));

  const jointLod = lod(courseFreqY * 0.65);
  const mortarY = float(1.0).sub(smoothstep(0.06, 0.14, min(rowFrac, float(1.0).sub(rowFrac))));
  const mortarX = float(1.0).sub(smoothstep(0.028, 0.065, min(colFrac, float(1.0).sub(colFrac))));
  const procMortar = max(mortarY, mortarX).mul(jointLod);

  const brickSeed = fract(sin(rowIdx.mul(12.9898).add(colIdx.mul(78.233))).mul(43758.5453));
  const brickHueSeed = fract(sin(rowIdx.mul(39.3468).add(colIdx.mul(11.135))).mul(24634.6345));
  const spMacro = positionWorld.mul(0.32).add(phaseVec);
  const spFine = positionWorld.mul(6.8).add(phaseVec);
  const macroN = lutFbm(spMacro, 3).mul(0.5).add(0.5);
  const gritN = lutFbm(spFine, 2).mul(0.5).add(0.5);
  const crackEdge = lutCellEdge(positionWorld.mul(2.1).add(phaseVec));
  const microCrack = float(1.0).sub(smoothstep(0.0, 0.055, crackEdge)).mul(lod(5.0));

  const scanned = opts.scannedMaps
    ? sampleScannedPbrWorld(
        opts.scannedMaps, nW, sunVec, tileM,
        opts.heightRelief ?? 0.024, ctx.phaseSeed, ctx.cloudGobo, opts.parallaxFn,
      )
    : null;

  let col: V3;
  let brickRough: F;
  let baseHeight: F;
  let activeMortar: F;
  let scanNormal: V3 | null = null;
  let scanAo: F = float(1.0);

  if (scanned) {
    // Authentic weathered medium cool ash-grey Ming青砖 (linear ~0.17..0.28)
    // with ~18% stochastic warm-ochre firing variation & pale #b8b6ae recessed lime mortar!
    const lum = dot(scanned.albedo, vec3(0.2126, 0.7152, 0.0722));
    const ashGrey = mix(vec3(0.168, 0.174, 0.178), vec3(0.282, 0.285, 0.282), sat(lum.mul(1.75)));
    const ochreMask = smoothstep(0.80, 0.94, brickHueSeed);
    const brickToned = mix(ashGrey, vec3(0.305, 0.268, 0.218), ochreMask.mul(0.78));
    const mortarCol = vec3(0.46, 0.45, 0.42).mul(float(0.88).add(gritN.mul(0.18)));
    activeMortar = clamp(max(smoothstep(0.42, 0.16, scanned.height), mortarY.mul(0.26)), 0.0, 1.0);
    const valJitter = float(0.88).add(brickSeed.mul(0.22));
    const macroWeather = float(0.88).add(macroN.mul(0.22));
    const edgeWear = smoothstep(0.45, 3.2, curv);
    col = mix(brickToned.mul(valJitter), mortarCol, activeMortar).mul(macroWeather).mul(scanned.selfShadow);
    col = mix(col, col.mul(1.16).add(vec3(0.024, 0.023, 0.021)), edgeWear.mul(0.45));
    brickRough = clamp(scanned.roughness.add(brickSeed.sub(0.5).mul(0.16)).add(activeMortar.mul(0.10)).sub(edgeWear.mul(0.12)), 0.44, 0.98);
    baseHeight = scanned.height.mul(opts.heightRelief ?? 0.028).add(gritN.mul(0.0022));
    scanNormal = scanned.worldNormal;
    scanAo = scanned.ao;
  } else {
    activeMortar = procMortar;
    const coldGrey = vec3(0.168, 0.174, 0.178);
    const warmOchre = vec3(0.300, 0.262, 0.212);
    const darkSoot = vec3(0.105, 0.106, 0.108);
    let brickCol = mix(coldGrey, vec3(0.275, 0.278, 0.276), brickSeed.mul(0.68).add(macroN.mul(0.32)));
    brickCol = mix(brickCol, warmOchre, smoothstep(0.80, 0.94, brickHueSeed).mul(0.75));
    brickCol = mix(brickCol, darkSoot, smoothstep(0.66, 0.90, macroN).mul(0.32));
    brickCol = brickCol.mul(float(0.86).add(gritN.mul(0.26))).mul(float(1.0).sub(microCrack.mul(0.26)));
    const mortarCol = vec3(0.45, 0.44, 0.41).mul(float(0.88).add(gritN.mul(0.18)));
    col = mix(brickCol, mortarCol, procMortar);
    brickRough = mix(float(0.78), float(0.95), gritN.mul(0.6).add(procMortar.mul(0.4)));
    baseHeight = float(0.018)
      .mul(float(1.0).sub(procMortar))
      .add(brickSeed.mul(0.004))
      .add(gritN.mul(0.0032))
      .sub(microCrack.mul(0.006))
      .sub(curv.mul(0.00015));
  }

  // Alkali frost efflorescence blooms along mortar seams (kept clear of bottom 0..24cm wet contact seam!)
  const efflHeightGate = smoothstep(0.18, 0.45, ctx.heightAboveSupport);
  const frostBloom = smoothstep(0.42, 0.78, lutFbm(positionWorld.mul(1.15).add(phaseVec), 2).mul(0.5).add(0.5))
    .mul(max(activeMortar.mul(0.9), smoothstep(0.3, 0.9, float(1.0).sub(macroN)).mul(0.45)))
    .mul(efflAmt)
    .mul(efflHeightGate);
  col = mix(col, vec3(0.56, 0.59, 0.62), frostBloom.mul(0.42));

  // 0-60cm basal meltwater & capillary darkening for crisp contact seam grounding
  const wickNoise = lutFbm(positionWorld.mul(vec3(2.8, 1.8, 2.8)).add(phaseVec), 2).mul(0.065);
  const basalMask = float(1.0)
    .sub(smoothstep(0.0, float(basalH), max(float(0.0), ctx.heightAboveSupport.add(wickNoise))))
    .mul(max(float(0.52), ctx.wetnessSplash.mul(0.95).add(ctx.creviceAccum.mul(0.42))));
  col = col.mul(float(1.0).sub(basalMask.mul(0.52)));

  // Windward Northwest snow lodging strictly gated by (1 - overheadShelter) * overheadOcc
  // Restrain vertical wall frosting so sunlit battered fortress walls remain authentic ash-grey brick.
  const windFace = sat(dot(nW, windVec).mul(0.85).add(0.15));
  const upLedge = smoothstep(0.46, 0.84, nW.y);
  const mortarSnow = activeMortar.mul(smoothstep(0.20, 0.72, windFace.add(nW.y.mul(0.5)))).mul(0.45);
  const snowRaw = max(upLedge.mul(smoothstep(0.28, 0.68, macroN)), mortarSnow)
    .add(windFace.mul(smoothstep(0.56, 0.88, macroN)).mul(0.16));
  const snowMask = sat(snowRaw.mul(snowAmt)).mul(ctx.openSky);
  const sssWrap = sat(dot(nW, sunVec).mul(0.5).add(0.5)).mul(mix(float(0.65), float(1.0), ctx.cloudGobo));
  const snowCol = mix(vec3(0.38, 0.49, 0.66), vec3(0.75, 0.79, 0.84), sssWrap);
  col = mix(col, snowCol, snowMask);

  const wetRough = mix(brickRough, float(0.26), basalMask.mul(0.76));
  const rough = clamp(mix(wetRough, float(0.62), snowMask.mul(0.85)), 0.18, 0.98);
  const metal = float(0.0);
  const height = baseHeight.add(snowMask.mul(0.009));

  const varied = applyInstanceVariation(col, rough, ctx, opts);
  const coupled = applyContactAndBounce(varied.color, nW, metal, ctx, opts);

  const mat = new MeshStandardNodeMaterial({ color: new THREE.Color(0x635d54) });
  mat.name = opts.name ?? 'photoreal-ornate/ming-fortress-brick';
  mat.colorNode = coupled.pureAlbedo;
  mat.emissiveNode = coupled.bounceIrradiance;
  mat.roughnessNode = varied.rough;
  mat.metalnessNode = metal;
  mat.aoNode = clamp(coupled.aoLuma.mul(scanAo), 0.14, 1.0);
  mat.normalNode = composeFinalNormalView(height, 1.0, contactMode, ctx, scanNormal, 0.84);
  mat.userData.albedoNode = coupled.pureAlbedo;
  mat.userData.roughnessNode = varied.rough;
  mat.userData.normalNode = mat.normalNode;
  if (opts.overheadOccNode) mat.userData.overheadOcclusionNode = opts.overheadOccNode;
  mat.userData.normalWrites = 1;
  mat.userData.contactMode = contactMode;
  return mat;
}

/**
 * 2. Glazed Snow Roof Tiles (`'grey-clay' | 'green-glazed'`):
 * Supports CC0 `grey_roof_tiles_02` scanned PBR maps blended with barrel tile ribs,
 * overlap drip courses, shelter-gated snow packed in troughs & icy clearcoat modulation.
 */
export function createGlazedSnowRoofTileMaterial(
  opts: GlazedSnowRoofTileOptions = {},
): MeshPhysicalNodeMaterial {
  const variant: GlazedRoofTileVariant = opts.variant ?? 'grey-clay';
  const contactMode: ContactCouplingMode = opts.contactMode ?? 'weathered-rest';
  const snowAmt = opts.snowAmount ?? 1.0;
  const ribFreq = opts.ribFreq ?? 3.2;
  const courseFreq = opts.courseFreq ?? 2.4;
  const tileM = opts.worldTileMeters ?? 1.6;

  const isGreen = variant === 'green-glazed';
  const fallbackAlb: readonly [number, number, number] = isGreen ? [0.06, 0.16, 0.11] : [0.11, 0.12, 0.13];
  const ctx = resolveCoupling(opts, 0.30, fallbackAlb);
  const windVec = normTuple(opts.windDir, [-0.68, 0.24, -0.69]);
  const sunVec: V3 = opts.sunDirUniform ? safeNorm3(opts.sunDirUniform) : normTuple(opts.sunDir, [-0.58, 0.52, 0.62]);

  const nW = safeNorm3(normalWorld);
  const phaseVec = vec3(ctx.phaseSeed.mul(4.1), ctx.phaseSeed.mul(2.3), ctx.phaseSeed.mul(6.7));

  const spTile = positionWorld.mul(vec3(ribFreq, courseFreq, courseFreq));
  const ribArg = mix(spTile.x, spTile.z, smoothstep(0.45, 0.55, abs(nW.z)));
  const courseArg = mix(spTile.z, spTile.x, smoothstep(0.45, 0.55, abs(nW.z))).add(spTile.y.mul(0.65));

  const ribFrac = fract(ribArg);
  const ribProfile = pow(max(float(0.0), sin(ribFrac.mul(Math.PI))), float(0.72));
  const overlapFrac = fract(courseArg);
  const dripStep = smoothstep(0.0, 0.12, overlapFrac);
  const troughMask = float(1.0).sub(smoothstep(0.18, 0.72, ribProfile));

  const macroN = lutFbm(positionWorld.mul(0.55).add(phaseVec), 3).mul(0.5).add(0.5);
  const fineN = lutFbm(positionWorld.mul(8.5).add(phaseVec), 2).mul(0.5).add(0.5);

  const scanned = opts.scannedMaps
    ? sampleScannedPbrWorld(
        opts.scannedMaps, nW, sunVec, tileM,
        opts.heightRelief ?? 0.018, ctx.phaseSeed, ctx.cloudGobo, opts.parallaxFn,
      )
    : null;

  let col: V3;
  let tileRough: F;
  let baseHeight: F;
  let scanNormal: V3 | null = null;
  let scanAo: F = float(1.0);

  if (scanned) {
    const greenGlaze = vec3(0.42, 1.18, 0.80);
    const tileTint = isGreen ? greenGlaze : vec3(0.96, 0.98, 1.02);
    col = scanned.albedo.mul(tileTint).mul(float(0.84).add(macroN.mul(0.28))).mul(scanned.selfShadow);
    tileRough = isGreen
      ? clamp(scanned.roughness.mul(0.42), 0.16, 0.44)
      : clamp(scanned.roughness.add(troughMask.mul(0.08)), 0.48, 0.92);
    baseHeight = scanned.height.mul(opts.heightRelief ?? 0.018).add(ribProfile.mul(0.008));
    scanNormal = scanned.worldNormal;
    scanAo = scanned.ao;
  } else {
    const baseTile = isGreen
      ? mix(vec3(0.042, 0.118, 0.082), vec3(0.088, 0.215, 0.142), macroN.mul(0.65).add(ribProfile.mul(0.35)))
      : mix(vec3(0.075, 0.082, 0.090), vec3(0.142, 0.148, 0.156), macroN.mul(0.55).add(ribProfile.mul(0.45)));
    col = baseTile.mul(float(0.82).add(dripStep.mul(0.18)).add(fineN.mul(0.10)));
    tileRough = isGreen
      ? mix(float(0.18), float(0.42), fineN.mul(0.6).add(float(1.0).sub(ribProfile).mul(0.4)))
      : mix(float(0.58), float(0.84), fineN.mul(0.7).add(troughMask.mul(0.3)));
    const ribH = ribProfile.mul(0.022).mul(lod(ribFreq * 2.2));
    const stepH = dripStep.mul(0.008).mul(lod(courseFreq * 2.0));
    baseHeight = ribH.add(stepH).add(fineN.mul(0.0018));
  }

  // Shelter-gated snow drifting packed preferentially inside tile troughs
  const upFace = smoothstep(0.22, 0.74, nW.y);
  const windBias = sat(dot(nW, windVec).mul(0.55).add(0.45));
  const driftNoise = smoothstep(0.24, 0.72, macroN.mul(0.75).add(troughMask.mul(0.55)));
  const snowMask = sat(
    upFace.mul(driftNoise).mul(float(0.55).add(windBias.mul(0.45))).mul(snowAmt),
  ).mul(ctx.openSky);
  const frostEdge = smoothstep(0.08, 0.35, snowMask.mul(1.25).add(troughMask.mul(0.25)))
    .mul(float(1.0).sub(snowMask))
    .mul(ctx.openSky);

  const sssWrap = sat(dot(nW, sunVec).mul(0.5).add(0.5)).mul(mix(float(0.65), float(1.0), ctx.cloudGobo));
  const snowCol = mix(vec3(0.37, 0.49, 0.67), vec3(0.76, 0.80, 0.85), sssWrap);
  col = mix(col, vec3(0.52, 0.60, 0.70), frostEdge.mul(0.42));
  col = mix(col, snowCol, snowMask);

  const rough = clamp(mix(tileRough, float(0.58), snowMask.mul(0.82)), 0.12, 0.96);
  const clearcoatVal = isGreen
    ? mix(float(0.86), float(0.14), snowMask)
    : mix(float(0.32), float(0.10), snowMask);
  const clearcoatRough = clamp(mix(isGreen ? float(0.16) : float(0.34), float(0.62), snowMask), 0.10, 0.88);
  const metal = float(0.0);

  const snowH = snowMask.mul(mix(float(0.014), float(0.006), ribProfile));
  const height = mix(baseHeight, baseHeight.mul(0.35).add(snowH), snowMask);

  const varied = applyInstanceVariation(col, rough, ctx, opts);
  const coupled = applyContactAndBounce(varied.color, nW, metal, ctx, opts);

  const mat = new MeshPhysicalNodeMaterial({
    color: new THREE.Color(isGreen ? 0x26493a : 0x3b4046),
  });
  mat.name = opts.name ?? `photoreal-ornate/ming-roof-tile-${variant}`;
  mat.colorNode = coupled.pureAlbedo;
  mat.emissiveNode = coupled.bounceIrradiance;
  mat.roughnessNode = varied.rough;
  mat.metalnessNode = metal;
  mat.clearcoat = 1.0;
  mat.clearcoatNode = clearcoatVal;
  mat.clearcoatRoughnessNode = clearcoatRough;
  mat.aoNode = clamp(coupled.aoLuma.mul(scanAo), 0.14, 1.0);
  mat.normalNode = composeFinalNormalView(height, 1.0, contactMode, ctx, scanNormal, 0.78);
  mat.userData.albedoNode = coupled.pureAlbedo;
  mat.userData.roughnessNode = varied.rough;
  mat.userData.normalNode = mat.normalNode;
  if (opts.overheadOccNode) mat.userData.overheadOcclusionNode = opts.overheadOccNode;
  mat.userData.normalWrites = 1;
  mat.userData.contactMode = contactMode;
  return mat;
}

/**
 * 3. Weathered Polychrome Ming Timber (`'crimson-pillar' | 'xuanzi-beam' | 'aged-plank'`):
 * Supports CC0 `weathered_peeling_timber` scanned PBR blended with historical Ming mineral pigments,
 * flaking paint revealing wood fiber underneath, `0-55cm` column base dampness, and shelter-gated frost.
 */
export function createWeatheredPolychromeTimberMaterial(
  opts: WeatheredPolychromeTimberOptions = {},
): MeshStandardNodeMaterial {
  const variant: PolychromeTimberVariant = opts.variant ?? 'crimson-pillar';
  const contactMode: ContactCouplingMode = opts.contactMode ?? 'weathered-rest';
  const basalH = opts.basalWetnessHeight ?? 0.55;
  const flakeAmt = opts.flakeAmount ?? 0.52;
  const snowAmt = opts.snowAmount ?? 0.65;
  const tileM = opts.worldTileMeters ?? 1.5;

  const fallbackRgb: readonly [number, number, number] =
    variant === 'crimson-pillar'
      ? [0.24, 0.06, 0.05]
      : variant === 'xuanzi-beam'
        ? [0.09, 0.16, 0.18]
        : [0.16, 0.13, 0.10];

  const ctx = resolveCoupling(opts, basalH, fallbackRgb);
  const sunVec = normTuple(opts.sunDir, [-0.58, 0.52, 0.62]);
  const nW = safeNorm3(normalWorld);
  const curv = surfaceCurvature();
  const phaseVec = vec3(ctx.phaseSeed.mul(3.7), ctx.phaseSeed.mul(6.1), ctx.phaseSeed.mul(4.9));

  const grainScale =
    variant === 'crimson-pillar' ? vec3(18.0, 2.2, 18.0) : vec3(2.4, 16.0, 16.0);
  const grainN = lutFbm(positionWorld.mul(grainScale).add(phaseVec), 3).mul(0.5).add(0.5);
  const fineGrain = lutFbm(positionWorld.mul(grainScale.mul(2.1)).add(phaseVec), 2).mul(0.5).add(0.5);
  const macroN = lutFbm(positionWorld.mul(0.85).add(phaseVec), 2).mul(0.5).add(0.5);
  const flakeCell = lutCellEdge(positionWorld.mul(5.2).add(phaseVec));

  const scanned = opts.scannedMaps
    ? sampleScannedPbrWorld(
        opts.scannedMaps, nW, sunVec, tileM,
        opts.heightRelief ?? 0.014, ctx.phaseSeed, ctx.cloudGobo, opts.parallaxFn,
      )
    : null;

  const woodCol = scanned
    ? scanned.albedo.mul(float(0.88).add(macroN.mul(0.24))).mul(scanned.selfShadow)
    : mix(vec3(0.088, 0.068, 0.052), vec3(0.195, 0.152, 0.112), grainN.mul(0.7).add(fineGrain.mul(0.3)));

  let paintCol: V3;
  let paintRoughBase: F;
  if (variant === 'crimson-pillar') {
    paintCol = mix(vec3(0.18, 0.036, 0.028), vec3(0.31, 0.072, 0.052), macroN.mul(0.6).add(grainN.mul(0.4)));
    paintRoughBase = float(0.48);
  } else if (variant === 'xuanzi-beam') {
    const pBand = positionWorld.mul(1.15);
    const bandCoord = fract(pBand.x.add(pBand.z));
    const azurite = vec3(0.068, 0.135, 0.245);
    const malachite = vec3(0.075, 0.205, 0.135);
    const ochreGold = vec3(0.38, 0.275, 0.105);
    const b1 = smoothstep(0.30, 0.36, bandCoord).mul(float(1.0).sub(smoothstep(0.64, 0.70, bandCoord)));
    const trimLine = float(1.0).sub(smoothstep(0.02, 0.05, abs(bandCoord.sub(0.33)))).add(
      float(1.0).sub(smoothstep(0.02, 0.05, abs(bandCoord.sub(0.67)))),
    );
    paintCol = mix(azurite, malachite, b1);
    paintCol = mix(paintCol, ochreGold, sat(trimLine).mul(0.85));
    paintCol = paintCol.mul(float(0.82).add(macroN.mul(0.28)));
    paintRoughBase = float(0.56);
  } else {
    paintCol = scanned
      ? woodCol
      : mix(vec3(0.11, 0.095, 0.082), vec3(0.21, 0.175, 0.145), grainN.mul(0.65).add(macroN.mul(0.35)));
    paintRoughBase = scanned ? scanned.roughness : float(0.76);
  }

  const peelDrive = smoothstep(0.36, 0.72, macroN.mul(0.75).add(float(1.0).sub(smoothstep(0.0, 0.14, flakeCell)).mul(0.45)))
    .add(smoothstep(0.4, 3.2, curv).mul(0.35));
  const flakeMask = variant === 'aged-plank' ? float(0.0) : sat(peelDrive.mul(flakeAmt));
  let col = mix(paintCol, woodCol, flakeMask);

  const dampMask = float(1.0)
    .sub(smoothstep(0.0, float(basalH), max(float(0.0), ctx.heightAboveSupport)))
    .mul(max(float(0.36), ctx.wetnessSplash.mul(0.95).add(ctx.creviceAccum.mul(0.35))));
  col = col.mul(float(1.0).sub(dampMask.mul(0.44)));

  const upFrost = smoothstep(0.48, 0.88, nW.y).mul(smoothstep(0.32, 0.76, macroN)).mul(snowAmt).mul(ctx.openSky);
  col = mix(col, vec3(0.68, 0.74, 0.82), upFrost.mul(0.72));

  const roughBase = mix(paintRoughBase, scanned ? scanned.roughness : float(0.84), flakeMask);
  const roughDamp = mix(roughBase, float(0.28), dampMask.mul(0.72));
  const rough = clamp(mix(roughDamp, float(0.64), upFrost.mul(0.6)), 0.22, 0.96);
  const metal = float(0.0);

  const baseH = scanned
    ? scanned.height.mul(opts.heightRelief ?? 0.014)
    : grainN.mul(0.0045).add(fineGrain.mul(0.0022));
  const height = baseH.add(float(1.0).sub(flakeMask).mul(0.0038)).add(upFrost.mul(0.003));

  const varied = applyInstanceVariation(col, rough, ctx, opts);
  const coupled = applyContactAndBounce(varied.color, nW, metal, ctx, opts);

  const mat = new MeshStandardNodeMaterial({
    color: new THREE.Color(
      variant === 'crimson-pillar' ? 0x6b2823 : variant === 'xuanzi-beam' ? 0x2a4b52 : 0x52453a,
    ),
  });
  mat.name = opts.name ?? `photoreal-ornate/ming-timber-${variant}`;
  mat.colorNode = coupled.pureAlbedo;
  mat.emissiveNode = coupled.bounceIrradiance;
  mat.roughnessNode = varied.rough;
  mat.metalnessNode = metal;
  mat.aoNode = clamp(coupled.aoLuma.mul(scanned ? scanned.ao : float(1.0)), 0.14, 1.0);
  mat.normalNode = composeFinalNormalView(height, 1.0, contactMode, ctx, scanned?.worldNormal ?? null, 0.80);
  mat.userData.albedoNode = coupled.pureAlbedo;
  mat.userData.roughnessNode = varied.rough;
  mat.userData.normalNode = mat.normalNode;
  if (opts.overheadOccNode) mat.userData.overheadOcclusionNode = opts.overheadOccNode;
  mat.userData.normalWrites = 1;
  mat.userData.contactMode = contactMode;
  return mat;
}

/**
 * 4. Carved Northern Bluestone (`青石`):
 * Supports CC0 `old_stone_wall_02` scanned PBR maps blended with per-block stochastic hash jitter,
 * 4-step grazing relief self-shadow, snow-packed crevices, and subtle foot-polished step sheen.
 */
export function createCarvedBluestoneMaterial(
  opts: CarvedBluestoneOptions = {},
): MeshStandardNodeMaterial {
  const contactMode: ContactCouplingMode = opts.contactMode ?? 'weathered-rest';
  const footPolish = opts.footPolish ?? 0.62;
  const blockFreq = opts.blockFreq ?? 0.85;
  const snowAmt = opts.snowAmount ?? 0.85;
  const tileM = opts.worldTileMeters ?? 1.6;

  const ctx = resolveCoupling(opts, 0.42, [0.22, 0.24, 0.26]);
  const sunVec: V3 = opts.sunDirUniform ? safeNorm3(opts.sunDirUniform) : normTuple(opts.sunDir, [-0.58, 0.52, 0.62]);
  const nW = safeNorm3(normalWorld);
  const curv = surfaceCurvature();
  const phaseVec = vec3(ctx.phaseSeed.mul(5.9), ctx.phaseSeed.mul(2.7), ctx.phaseSeed.mul(8.3));

  const macroN = lutFbm(positionWorld.mul(0.65).add(phaseVec), 3).mul(0.5).add(0.5);
  const chiselN = lutFbm(positionWorld.mul(11.5).add(phaseVec), 2).mul(0.5).add(0.5);
  const pitDist = lutCellDist(positionWorld.mul(14.0).add(phaseVec));
  const pitMask = float(1.0).sub(smoothstep(0.0, 0.24, pitDist)).mul(lod(12.0));
  const seamEdge = lutCellEdge(positionWorld.mul(blockFreq).add(phaseVec));
  const seamMask = float(1.0).sub(smoothstep(0.0, 0.042, seamEdge)).mul(lod(blockFreq * 2.5));

  const blkCell = floor(positionWorld.mul(blockFreq));
  const blkSeed = fract(sin(blkCell.x.mul(12.9898).add(blkCell.z.mul(78.233)).add(blkCell.y.mul(37.719))).mul(43758.5453));

  const scanned = opts.scannedMaps
    ? sampleScannedPbrWorld(
        opts.scannedMaps, nW, sunVec, tileM,
        opts.heightRelief ?? 0.020, ctx.phaseSeed, ctx.cloudGobo, opts.parallaxFn,
      )
    : null;

  let col: V3;
  let stoneRough: F;
  let baseHeight: F;
  let activeSeam: F;

  if (scanned) {
    activeSeam = max(seamMask.mul(0.5), smoothstep(0.32, 0.10, scanned.height));
    const blkTint = float(0.90).add(blkSeed.mul(0.20));
    col = scanned.albedo.mul(vec3(0.96, 0.99, 1.04)).mul(blkTint).mul(scanned.selfShadow);
    stoneRough = clamp(scanned.roughness.add(blkSeed.sub(0.5).mul(0.10)), 0.50, 0.95);
    baseHeight = scanned.height.mul(opts.heightRelief ?? 0.020).add(chiselN.mul(0.002));
  } else {
    activeSeam = seamMask;
    const baseDark = vec3(0.115, 0.128, 0.145);
    const baseMid = vec3(0.215, 0.232, 0.252);
    col = mix(baseDark, baseMid, macroN.mul(0.65).add(chiselN.mul(0.35)));
    col = col.mul(float(1.0).sub(pitMask.mul(0.26))).mul(float(1.0).sub(seamMask.mul(0.45)));
    stoneRough = mix(float(0.62), float(0.88), chiselN.mul(0.6).add(pitMask.mul(0.4)));
    baseHeight = float(0.008)
      .mul(float(1.0).sub(seamMask))
      .add(chiselN.mul(0.0038))
      .sub(pitMask.mul(0.0042));
  }

  const upFace = smoothstep(0.45, 0.85, nW.y);
  const cav = max(ctx.creviceAccum, sat(curv.negate().mul(0.18)));
  const snowMask = sat(
    max(activeSeam.mul(0.85), cav.mul(0.75))
      .add(upFace.mul(smoothstep(0.55, 0.85, macroN)).mul(0.45))
      .mul(smoothstep(-0.05, 0.45, nW.y))
      .mul(snowAmt),
  ).mul(ctx.openSky);
  const sssWrap = sat(dot(nW, sunVec).mul(0.5).add(0.5)).mul(mix(float(0.65), float(1.0), ctx.cloudGobo));
  const snowCol = mix(vec3(0.38, 0.50, 0.67), vec3(0.75, 0.80, 0.85), sssWrap);
  col = mix(col, snowCol, snowMask);

  const polishedMask = upFace
    .mul(float(1.0).sub(snowMask))
    .mul(float(1.0).sub(activeSeam))
    .mul(smoothstep(0.25, 0.72, macroN))
    .mul(footPolish);
  col = mix(col, col.mul(1.10), polishedMask.mul(0.35));

  const wetMask = ctx.capillaryWetness.mul(0.75);
  col = col.mul(float(1.0).sub(wetMask.mul(0.32)));

  const polRough = mix(stoneRough, float(0.32), polishedMask);
  const wetRough = mix(polRough, float(0.22), wetMask.mul(0.65));
  const rough = clamp(mix(wetRough, float(0.60), snowMask.mul(0.82)), 0.16, 0.96);
  const metal = float(0.0);
  const height = baseHeight.add(snowMask.mul(0.006));

  const varied = applyInstanceVariation(col, rough, ctx, opts);
  const coupled = applyContactAndBounce(varied.color, nW, metal, ctx, opts);

  const mat = new MeshStandardNodeMaterial({ color: new THREE.Color(0x565d65) });
  mat.name = opts.name ?? 'photoreal-ornate/ming-carved-bluestone';
  mat.colorNode = coupled.pureAlbedo;
  mat.emissiveNode = coupled.bounceIrradiance;
  mat.roughnessNode = varied.rough;
  mat.metalnessNode = metal;
  mat.aoNode = clamp(coupled.aoLuma.mul(scanned ? scanned.ao : float(1.0)), 0.14, 1.0);
  mat.normalNode = composeFinalNormalView(height, 1.0, contactMode, ctx, scanned?.worldNormal ?? null, 0.82);
  mat.userData.albedoNode = coupled.pureAlbedo;
  mat.userData.roughnessNode = varied.rough;
  mat.userData.normalNode = mat.normalNode;
  if (opts.overheadOccNode) mat.userData.overheadOcclusionNode = opts.overheadOccNode;
  mat.userData.normalWrites = 1;
  mat.userData.contactMode = contactMode;
  return mat;
}

/**
 * 5. Wind-Sculpted Snow Ground:
 * Supports CC0 `snow_02` scanned PBR maps blended with wind-aligned sastrugi ripples,
 * Karis-safe crystalline micro-sparkle glints modulated by `cloudGoboNode`, and cool 7800K shadow wrap.
 */
export function createWindSculptedSnowGroundMaterial(
  opts: WindSculptedSnowGroundOptions = {},
): MeshStandardNodeMaterial {
  const contactMode: ContactCouplingMode = opts.contactMode ?? 'organic-grow';
  const rippleFreq = opts.rippleFreq ?? 0.42;
  const glintStrength = opts.glintStrength ?? 0.38;
  const tileM = opts.worldTileMeters ?? 1.8;

  const ctx = resolveCoupling(opts, 0.30, [0.70, 0.74, 0.80]);
  const windVec = normTuple(opts.windDir, [-0.68, 0.24, -0.69]);
  const sunVec: V3 = opts.sunDirUniform ? safeNorm3(opts.sunDirUniform) : normTuple(opts.sunDir, [-0.58, 0.52, 0.62]);

  const nW = safeNorm3(normalWorld);
  const phaseVec = vec3(ctx.phaseSeed.mul(3.1), ctx.phaseSeed.mul(1.9), ctx.phaseSeed.mul(5.7));

  const spW = positionWorld.mul(rippleFreq).add(phaseVec);
  const alongW = dot(spW, windVec);
  const perpW = spW.sub(windVec.mul(alongW));
  const rippleCoord = perpW.mul(2.35).add(windVec.mul(alongW.mul(0.55)));
  const sastrugi = lutFbm(rippleCoord, 3).mul(0.5).add(0.5);
  const microGrain = lutFbm(positionWorld.mul(9.5).add(phaseVec), 2).mul(0.5).add(0.5);

  const scanned = opts.scannedMaps
    ? sampleScannedPbrWorld(
        opts.scannedMaps, nW, sunVec, tileM,
        opts.heightRelief ?? 0.016, ctx.phaseSeed, ctx.cloudGobo, opts.parallaxFn,
      )
    : null;

  const crystalEdge = lutCellEdge(positionWorld.mul(14.5).add(phaseVec));
  const viewDir = safeNorm3(cameraPosition.sub(positionWorld));
  const halfVec = safeNorm3(viewDir.add(sunVec));
  const ndh = sat(dot(nW, halfVec));
  const glint = smoothstep(0.11, 0.015, crystalEdge)
    .mul(pow(ndh, float(12.0)).mul(0.75).add(0.25))
    .mul(lod(16.0))
    .mul(glintStrength)
    .mul(ctx.cloudGobo);

  const sssWrap = sat(dot(nW, sunVec).mul(0.52).add(0.48)).mul(mix(float(0.68), float(1.0), ctx.cloudGobo));
  const troughShade = smoothstep(0.22, 0.78, sastrugi);
  const shadowMix = sat(
    float(1.0).sub(sssWrap).mul(0.56).add(float(1.0).sub(troughShade).mul(0.32))
      .add(ctx.overheadShelter.mul(0.22))
      .add(float(1.0).sub(ctx.overheadOcc).mul(0.18)),
  );
  const snowSelfShadowMul =
    (opts.heightRelief ?? 0.016) > 0
      ? mix(float(0.76), scanned ? scanned.selfShadow : float(1.0), float(0.65))
      : float(0.88);
  const snowLit = scanned
    ? min(scanned.albedo.mul(vec3(0.96, 1.02, 1.10)), vec3(0.76, 0.80, 0.84)).mul(snowSelfShadowMul)
    : vec3(0.64, 0.71, 0.80);
  const snowShadow = vec3(0.30, 0.48, 0.72);
  let col = mix(snowLit, snowShadow, shadowMix.mul(0.62)).mul(float(0.95).add(microGrain.mul(0.08)));
  col = col.add(vec3(0.72, 0.82, 0.94).mul(glint.mul(0.42)));

  const baseRough = scanned
    ? clamp(scanned.roughness.add(mix(float(-0.18), float(0.24), float(1.0).sub(sastrugi))), 0.28, 0.92)
    : mix(float(0.88), float(0.32), sastrugi.mul(0.6).add(microGrain.mul(0.4)));
  const rough = clamp(baseRough.sub(glint.mul(0.18)), 0.26, 0.92);
  const metal = float(0.0);
  const height = sastrugi.mul(0.024).add(scanned ? scanned.height.mul(0.014) : microGrain.mul(0.0028));

  const varied = applyInstanceVariation(col, rough, ctx, opts);
  const coupled = applyContactAndBounce(varied.color, nW, metal, ctx, {
    ...opts,
    groundBounceStrength: opts.groundBounceStrength ?? 0.16,
    contactAoStrength: opts.contactAoStrength ?? 1.35,
  });

  const mat = new MeshStandardNodeMaterial({ color: new THREE.Color(0xc4cdd8) });
  mat.name = opts.name ?? 'photoreal-ornate/ming-wind-sculpted-snow';
  mat.colorNode = coupled.pureAlbedo;
  mat.emissiveNode = coupled.bounceIrradiance;
  mat.roughnessNode = varied.rough;
  mat.metalnessNode = metal;
  mat.aoNode = clamp(coupled.aoLuma.mul(scanned ? scanned.ao : float(1.0)), 0.14, 1.0);
  mat.normalNode = composeFinalNormalView(height, 1.0, contactMode, ctx, scanned?.worldNormal ?? null, 0.72);
  mat.userData.albedoNode = coupled.pureAlbedo;
  mat.userData.roughnessNode = varied.rough;
  mat.userData.normalNode = mat.normalNode;
  if (opts.overheadOccNode) mat.userData.overheadOcclusionNode = opts.overheadOccNode;
  mat.userData.normalWrites = 1;
  mat.userData.contactMode = contactMode;
  return mat;
}

/**
 * 6. Frozen Moat Ice:
 * Deep dark slate-teal sub-ice absorption, parallax layered frost fracture lines,
 * wind-dusted snow patches gated by `(1 - overheadShelter) * overheadOcc`, and crisp Fresnel reflection.
 */
export function createFrozenMoatIceMaterial(
  opts: FrozenMoatIceOptions = {},
): MeshPhysicalNodeMaterial {
  const contactMode: ContactCouplingMode = opts.contactMode ?? 'clean-gasket';
  const snowDustAmt = opts.snowDustAmount ?? 0.42;
  const crackStrength = opts.crackStrength ?? 0.82;

  const ctx = resolveCoupling(opts, 0.25, [0.06, 0.14, 0.18]);
  const nW = safeNorm3(normalWorld);
  const viewDir = safeNorm3(cameraPosition.sub(positionWorld));
  const phaseVec = vec3(ctx.phaseSeed.mul(4.7), ctx.phaseSeed.mul(2.1), ctx.phaseSeed.mul(9.3));

  // Domain-warp cracks & snow drifts to prevent repeating diagonal Voronoi grids from aerial views
  const warpX = lutFbm(positionWorld.mul(0.08).add(phaseVec), 2);
  const warpZ = lutFbm(positionWorld.mul(0.08).add(phaseVec).add(vec3(7.1, 2.3, 4.7)), 2);
  const warpedPos = positionWorld.add(vec3(warpX, float(0.0), warpZ).mul(2.8));

  const spIce = warpedPos.mul(0.32).add(phaseVec);
  const surfaceCrackEdge = lutCellEdge(warpedPos.mul(0.52).add(phaseVec));
  const surfaceCrack = float(1.0).sub(smoothstep(0.0, 0.026, surfaceCrackEdge)).mul(lod(1.4));

  const deepShift = viewDir.mul(vec3(-0.18, 0.0, -0.18));
  const deepCrackEdge = lutCellEdge(warpedPos.mul(0.34).add(deepShift).add(phaseVec));
  const deepCrack = float(1.0).sub(smoothstep(0.0, 0.044, deepCrackEdge)).mul(lod(1.1));

  const thicknessN = lutFbm(spIce, 3).mul(0.5).add(0.5);
  const frostMicro = lutFbm(positionWorld.mul(7.2).add(phaseVec), 2).mul(0.5).add(0.5);

  const deepAbsorb = vec3(0.018, 0.058, 0.078);
  const midTeal = vec3(0.048, 0.128, 0.162);
  let iceCol = mix(deepAbsorb, midTeal, thicknessN.mul(0.65).add(frostMicro.mul(0.2)));
  iceCol = mix(iceCol, vec3(0.19, 0.34, 0.42), deepCrack.mul(0.45 * crackStrength));
  iceCol = mix(iceCol, vec3(0.58, 0.69, 0.78), surfaceCrack.mul(0.58 * crackStrength));

  const fresnel = pow(max(float(0.0), float(1.0).sub(max(dot(nW, viewDir), float(0.0)))), float(4.0));
  iceCol = iceCol.add(vec3(0.32, 0.46, 0.62).mul(fresnel.mul(0.32).mul(mix(float(0.72), float(1.0), ctx.overheadOcc))));

  // Elongated organic wind-swept snow drift tongues across the frozen moat channel
  const driftBand = lutFbm(warpedPos.mul(vec3(0.065, 0.5, 0.24)).add(phaseVec), 3).mul(0.5).add(0.5);
  const driftDetail = lutFbm(warpedPos.mul(vec3(0.18, 0.5, 0.46)).add(phaseVec.mul(1.3)), 2).mul(0.5).add(0.5);
  const dustNoise = driftBand.mul(0.72).add(driftDetail.mul(0.28));
  const snowMask = sat(
    smoothstep(0.44, 0.74, dustNoise).mul(snowDustAmt * 1.55),
  ).mul(ctx.openSky);
  const snowCol = vec3(0.68, 0.74, 0.81).mul(float(0.92).add(frostMicro.mul(0.10)));
  const col = mix(iceCol, snowCol, snowMask);

  const iceRough = mix(float(0.08), float(0.24), frostMicro.mul(0.55).add(surfaceCrack.mul(0.45)));
  const rough = clamp(mix(iceRough, float(0.66), snowMask.mul(0.85)), 0.06, 0.88);
  const clearcoatVal = mix(float(0.92), float(0.12), snowMask);
  const clearcoatRough = clamp(mix(float(0.07), float(0.64), snowMask), 0.05, 0.85);
  const metal = float(0.0);

  const height = float(0.0028)
    .mul(frostMicro)
    .sub(surfaceCrack.mul(0.0075))
    .add(snowMask.mul(0.006));

  const varied = applyInstanceVariation(col, rough, ctx, opts);
  const coupled = applyContactAndBounce(varied.color, nW, metal, ctx, opts);

  const mat = new MeshPhysicalNodeMaterial({ color: new THREE.Color(0x163846) });
  mat.name = opts.name ?? 'photoreal-ornate/ming-frozen-moat-ice';
  mat.colorNode = coupled.pureAlbedo;
  mat.emissiveNode = coupled.bounceIrradiance;
  mat.roughnessNode = varied.rough;
  mat.metalnessNode = metal;
  mat.clearcoat = 1.0;
  mat.clearcoatNode = clearcoatVal;
  mat.clearcoatRoughnessNode = clearcoatRough;
  mat.aoNode = coupled.aoLuma;
  mat.normalNode = composeFinalNormalView(height, 1.0, contactMode, ctx);
  mat.userData.albedoNode = coupled.pureAlbedo;
  mat.userData.roughnessNode = varied.rough;
  mat.userData.normalNode = mat.normalNode;
  if (opts.overheadOccNode) mat.userData.overheadOcclusionNode = opts.overheadOccNode;
  mat.userData.normalWrites = 1;
  mat.userData.contactMode = contactMode;
  return mat;
}

/**
 * 7. Warm Lantern Paper & Brazier Charcoal Embers (`'lantern-paper' | 'brazier-embers'`):
 * `2200K` oiled mulberry paper warmth with bamboo ribs or pulsing incandescent charcoal bed
 * driven by shared `timeUniform`.
 */
export function createWarmLanternAndBrazierMaterial(
  opts: WarmLanternAndBrazierOptions = {},
): MeshStandardNodeMaterial {
  const variant: WarmLanternBrazierVariant = opts.variant ?? 'lantern-paper';
  const contactMode: ContactCouplingMode = opts.contactMode ?? 'clean-gasket';
  const timeUniform = opts.timeUniform ?? uniform(0.0);
  const isLantern = variant === 'lantern-paper';
  const emissiveIntensity = opts.emissiveIntensity ?? (isLantern ? 2.6 : 4.2);

  const ctx = resolveCoupling(opts, 0.25, isLantern ? [0.76, 0.56, 0.30] : [0.08, 0.06, 0.05]);
  const nW = safeNorm3(normalWorld);
  const phaseVec = vec3(ctx.phaseSeed.mul(6.3), ctx.phaseSeed.mul(3.9), ctx.phaseSeed.mul(4.1));

  let baseCol: V3;
  let emissiveCol: V3;
  let rough: F;
  let height: F;

  if (isLantern) {
    const paperFiber = lutFbm(positionWorld.mul(14.0).add(phaseVec), 2).mul(0.5).add(0.5);
    const ribWave = abs(fract(positionWorld.mul(7.5).y).sub(0.5)).mul(2.0);
    const bambooRib = float(1.0).sub(smoothstep(0.0, 0.14, ribWave)).mul(lod(14.0));
    const breath = float(0.88)
      .add(sin(timeUniform.mul(3.1).add(ctx.phaseSeed.mul(6.2))).mul(0.08))
      .add(sin(timeUniform.mul(7.7).add(ctx.phaseSeed.mul(13.1))).mul(0.04));

    const oiledPaper = mix(vec3(0.72, 0.42, 0.16), vec3(0.92, 0.62, 0.26), paperFiber);
    baseCol = mix(oiledPaper, vec3(0.20, 0.12, 0.06), bambooRib.mul(0.82));
    emissiveCol = vec3(1.0, 0.48, 0.14)
      .mul(float(1.0).sub(bambooRib.mul(0.86)))
      .mul(breath)
      .mul(emissiveIntensity);
    rough = mix(float(0.66), float(0.82), paperFiber);
    height = paperFiber.mul(0.0018).add(bambooRib.mul(0.0045));
  } else {
    const chunkEdge = lutCellEdge(positionWorld.mul(11.0).add(phaseVec));
    const chunkDist = lutCellDist(positionWorld.mul(11.0).add(phaseVec));
    const ashN = lutFbm(positionWorld.mul(16.0).add(phaseVec), 2).mul(0.5).add(0.5);
    const pulse = float(0.78)
      .add(sin(timeUniform.mul(2.4).add(chunkDist.mul(8.0)).add(ctx.phaseSeed.mul(6.2))).mul(0.14))
      .add(sin(timeUniform.mul(6.8).add(ashN.mul(9.0))).mul(0.08));

    const crackGlow = float(1.0).sub(smoothstep(0.02, 0.22, chunkEdge));
    baseCol = mix(vec3(0.032, 0.028, 0.026), vec3(0.11, 0.098, 0.092), ashN);
    const emberHue = mix(vec3(0.95, 0.18, 0.02), vec3(1.0, 0.62, 0.16), crackGlow);
    emissiveCol = emberHue.mul(crackGlow).mul(pulse).mul(emissiveIntensity);
    rough = clamp(mix(float(0.86), float(0.97), ashN), 0.72, 0.99);
    height = smoothstep(0.0, 0.22, chunkEdge).mul(0.014).add(ashN.mul(0.003));
  }

  const metal = float(0.0);
  const coupled = applyContactAndBounce(baseCol, nW, metal, ctx, opts);

  const mat = new MeshStandardNodeMaterial({
    color: new THREE.Color(isLantern ? 0xd99b52 : 0x261f1c),
  });
  mat.name = opts.name ?? `photoreal-ornate/ming-${variant}`;
  mat.colorNode = coupled.color;
  mat.emissiveNode = emissiveCol;
  mat.roughnessNode = rough;
  mat.metalnessNode = metal;
  mat.aoNode = coupled.aoLuma;
  mat.normalNode = composeFinalNormalView(height, 1.0, contactMode, ctx);
  mat.userData.normalWrites = 1;
  mat.userData.contactMode = contactMode;
  mat.userData.timeUniform = timeUniform;
  return mat;
}

/**
 * 8. 3D Overhanging Snow Cushion Material (`mingSnowCushion`):
 * Uses CC0 `snow_02` scanned normal/roughness/albedo with Karis-safe crystalline micro-sparkle,
 * cool `7800K` cyan-blue subsurface shadow bounce, and soft backlit rim translucency.
 */
export function createMingSnowCushionMaterial(
  opts: MingSnowCushionOptions = {},
): MeshStandardNodeMaterial {
  const contactMode: ContactCouplingMode = opts.contactMode ?? 'weathered-rest';
  const sparkleStrength = opts.sparkleStrength ?? 0.42;
  const rimAmt = opts.rimTranslucency ?? 0.55;
  const tileM = opts.worldTileMeters ?? 1.4;

  const ctx = resolveCoupling(opts, 0.25, [0.74, 0.76, 0.80]);
  const sunVec = normTuple(opts.sunDir, [-0.58, 0.52, 0.62]);
  const nW = safeNorm3(normalWorld);
  const viewDir = safeNorm3(cameraPosition.sub(positionWorld));
  const phaseVec = vec3(ctx.phaseSeed.mul(2.9), ctx.phaseSeed.mul(4.3), ctx.phaseSeed.mul(6.1));

  const scanned = opts.scannedMaps
    ? sampleScannedPbrWorld(
        opts.scannedMaps, nW, sunVec, tileM,
        opts.heightRelief ?? 0.015, ctx.phaseSeed, ctx.cloudGobo, opts.parallaxFn,
      )
    : null;

  const granular = lutFbm(positionWorld.mul(14.0).add(phaseVec), 2).mul(0.5).add(0.5);
  const crystalEdge = lutCellEdge(positionWorld.mul(22.0).add(phaseVec));
  const halfVec = safeNorm3(viewDir.add(sunVec));
  const sparkle = smoothstep(0.10, 0.015, crystalEdge)
    .mul(pow(sat(dot(nW, halfVec)), float(14.0)).mul(0.7).add(0.3))
    .mul(lod(20.0))
    .mul(sparkleStrength)
    .mul(ctx.cloudGobo);

  // Cool 7800K cyan-blue subsurface tint on rounded overhanging undersides & shadowed flanks
  const underMask = sat(float(0.65).sub(nW.y.mul(0.85)));
  const sssWrap = sat(dot(nW, sunVec).mul(0.55).add(0.45)).mul(mix(float(0.65), float(1.0), ctx.cloudGobo));
  const litSnow = scanned
    ? min(scanned.albedo.mul(1.08), vec3(0.83, 0.84, 0.85)).mul(mix(float(0.76), scanned.selfShadow, float(0.65)))
    : vec3(0.78, 0.80, 0.83);
  const cyanSss = vec3(0.42, 0.56, 0.74);
  const shadowMix = sat(underMask.mul(0.72).add(float(1.0).sub(sssWrap).mul(0.38)).add(float(1.0).sub(ctx.overheadOcc).mul(0.20)));
  let col = mix(litSnow, cyanSss, shadowMix.mul(0.55));

  // Soft rim translucency along overhanging snow bullnose edges
  const rim = pow(max(float(0.0), float(1.0).sub(max(dot(nW, viewDir), float(0.0)))), float(3.0));
  const backSun = sat(dot(viewDir, sunVec.negate()).mul(0.5).add(0.5));
  col = col.add(vec3(0.52, 0.66, 0.84).mul(rim.mul(mix(float(0.35), float(1.0), backSun)).mul(rimAmt * 0.34).mul(ctx.cloudGobo)));
  col = col.add(vec3(0.76, 0.82, 0.90).mul(sparkle.mul(0.38)));

  const baseRough = scanned ? scanned.roughness : float(0.60);
  const rough = clamp(baseRough.add(granular.sub(0.5).mul(0.14)).sub(sparkle.mul(0.22)), 0.28, 0.86);
  const metal = float(0.0);
  const height = scanned ? scanned.height.mul(0.014).add(granular.mul(0.002)) : granular.mul(0.005);

  const coupled = applyContactAndBounce(col, nW, metal, ctx, opts);

  const mat = new MeshStandardNodeMaterial({ color: new THREE.Color(0xd2dae2) });
  mat.name = opts.name ?? 'photoreal-ornate/ming-snow-cushion';
  mat.colorNode = coupled.color;
  mat.roughnessNode = rough;
  mat.metalnessNode = metal;
  mat.aoNode = clamp(coupled.aoLuma.mul(scanned ? scanned.ao : float(1.0)), 0.20, 1.0);
  mat.normalNode = composeFinalNormalView(height, 1.0, contactMode, ctx, scanned?.worldNormal ?? null, 0.78);
  mat.userData.normalWrites = 1;
  mat.userData.contactMode = contactMode;
  mat.userData.isSnowShell = true;
  return mat;
}

export const mingSnowCushion = createMingSnowCushionMaterial;

/**
 * 9. Alpha-Cutout `油松` Pine Needle Sprig Card Material:
 * Double-sided alpha-to-coverage card (`alphaTestNode = 0.42`) with winter olive-emerald needles,
 * snow-dusted upper tips gated by `openSky * overheadOcc`, and sunlit translucent rim.
 */
export function createMingPineSprigMaterial(
  opts: MingPineSprigOptions = {},
): MeshStandardNodeMaterial {
  const contactMode: ContactCouplingMode = opts.contactMode ?? 'organic-grow';
  const alphaCut = opts.alphaTest ?? 0.42;
  const rimAmt = opts.rimTranslucency ?? 0.45;

  const ctx = resolveCoupling(opts, 0.40, [0.10, 0.16, 0.09]);
  const sunVec: V3 = opts.sunDirUniform ? safeNorm3(opts.sunDirUniform) : normTuple(opts.sunDir, [-0.58, 0.52, 0.62]);
  const nW = safeNorm3(normalWorld);
  const viewDir = safeNorm3(cameraPosition.sub(positionWorld));
  const micro = lutFbm(positionWorld.mul(6.5), 2).mul(0.5).add(0.5);
  const macroPine = lutFbm(positionWorld.mul(1.85), 2).mul(0.5).add(0.5);

  let baseCol: V3;
  let alphaNode: F;
  if (opts.sprigTexture) {
    const sp = texture(opts.sprigTexture, uv());
    // Compress painted white sprig tips into cool frosted sage-pine so 3D snow cushions own bright highlights
    // and evergreen needles never trip baked-dark relight or high-contrast sky-edge cutout spread.
    const spLum = dot(sp.rgb, vec3(0.2126, 0.7152, 0.0722));
    const tipMask = smoothstep(0.24, 0.55, spLum);
    const needleGreen = clamp(
      sp.rgb.mul(1.45).add(vec3(0.03, 0.05, 0.025)),
      vec3(0.08, 0.14, 0.08),
      vec3(0.18, 0.25, 0.15),
    );
    baseCol = mix(needleGreen, vec3(0.34, 0.42, 0.48), tipMask.mul(0.35));
    alphaNode = sp.a;
  } else {
    baseCol = mix(vec3(0.08, 0.14, 0.07), vec3(0.14, 0.22, 0.11), micro);
    alphaNode = float(1.0);
  }

  // Light frost boost on upward-facing exposed needles gated by overheadOcc (kept subtle for cohesive albP75)
  const upFrost = smoothstep(0.46, 0.90, nW.y).mul(smoothstep(0.56, 0.88, micro)).mul(ctx.openSky);
  let col = mix(baseCol.mul(float(1.06).add(micro.mul(0.22))).add(vec3(0.015, 0.022, 0.012)), vec3(0.30, 0.36, 0.38), upFrost.mul(0.08));

  // Crisp needle grazing rim without opposing sunFront phase scatter across +90deg azimuth relight
  const rim = pow(max(float(0.0), float(1.0).sub(abs(dot(nW, viewDir)))), float(2.5));
  col = col.add(vec3(0.24, 0.34, 0.16).mul(rim.mul(0.30)).mul(rimAmt).mul(ctx.cloudGobo));

  const coupled = applyContactAndBounce(col, nW, float(0.0), ctx, opts);

  const mat = new MeshStandardNodeMaterial({
    color: new THREE.Color(0x4c6246),
    side: THREE.DoubleSide,
    alphaTest: alphaCut,
  });
  mat.name = opts.name ?? 'photoreal-ornate/ming-pine-sprig';
  mat.colorNode = coupled.pureAlbedo;
  // Live volumetric needle phase-function scatter: dark cool side when sun is behind (-Z), bright front-scatter when sun swings forward (+Z).
  const sunFront = sat(dot(viewDir, sunVec));
  const sunTrans = sunFront.mul(vec3(0.08, 0.12, 0.075));
  mat.emissiveNode = coupled.bounceIrradiance.add(sunTrans);
  mat.opacityNode = alphaNode;
  mat.alphaTestNode = float(alphaCut);
  mat.roughnessNode = clamp(
    mix(float(0.38), float(0.92), micro.mul(0.52).add(macroPine.mul(0.48))).sub(upFrost.mul(0.14)),
    0.28,
    0.96,
  );
  mat.metalnessNode = float(0.0);
  // Airy foliage cards never carry deep vault darkness under relight.
  mat.aoNode = mix(float(0.76), float(1.0), coupled.aoLuma);
  const baseSprigN = composeFinalNormalView(micro.mul(0.002), 0.4, contactMode, ctx);
  const crownViewN = safeNorm3(
    transformDirection(safeNorm3(mix(normalWorldGeometry, vec3(0.0, 1.0, 0.0), float(0.35))), cameraViewMatrix),
  );
  mat.normalNode = safeNorm3(mix(baseSprigN, crownViewN, float(0.40)));
  mat.userData.albedoNode = coupled.pureAlbedo;
  mat.userData.roughnessNode = mat.roughnessNode;
  mat.userData.normalNode = mat.normalNode;
  if (opts.overheadOccNode) mat.userData.overheadOcclusionNode = opts.overheadOccNode;
  mat.userData.normalWrites = 1;
  mat.userData.contactMode = contactMode;
  mat.userData.openSheetClass = 'foliage-card';
  mat.userData.attachment = 'foliage-card';
  return mat;
}

const DECAL_QUADRANT_OFFSET: Readonly<Record<MingDecalQuadrant, readonly [number, number]>> = {
  // Texture uses flipY = false: image top row is V=0.0, bottom row is V=0.5.
  'xuanzi-frieze': [0.0, 0.0],
  'weathered-plaque': [0.5, 0.0],
  'efflorescence-salt': [0.0, 0.5],
  'soot-rain-drip': [0.5, 0.5],
};

/**
 * 10. Projected Real-Photo Ming Architectural Decal Material:
 * Maps local quad `[0, 1] x [0, 1]` UVs into one quadrant of `yh-a7cr-decals.jpg` +
 * `yh-a7cr-decals-mask.png` (`flipY = false`), with `polygonOffset` anti-z-fighting and
 * `overheadOccNode`/`cloudGoboNode` multiplicative hooks.
 */
export function createMingProjectedDecalMaterial(
  opts: MingProjectedDecalOptions,
): MeshStandardNodeMaterial {
  const contactMode: ContactCouplingMode = opts.contactMode ?? 'clean-gasket';
  const opacityMul = opts.opacity ?? 0.85;
  const roughVal = opts.roughness ?? 0.82;
  const [ox, oy] = DECAL_QUADRANT_OFFSET[opts.quadrant];

  const ctx = resolveCoupling(opts, 0.35, [0.28, 0.28, 0.28]);
  const nW = safeNorm3(normalWorld);
  // Flip V inside quadrant so PlaneGeometry top (uv.y=1) reads quadrant top (image top, where drips start).
  const quadUv = vec2(uv().x.mul(0.5).add(ox), float(1.0).sub(uv().y).mul(0.5).add(oy));

  const colSample = texture(opts.decalColorTexture, quadUv).rgb;
  const maskSample = texture(opts.decalMaskTexture, quadUv).r;
  const edgeVignette = smoothstep(float(0.0), float(0.28), uv().x)
    .mul(smoothstep(float(1.0), float(0.72), uv().x))
    .mul(smoothstep(float(0.0), float(0.28), uv().y))
    .mul(smoothstep(float(1.0), float(0.72), uv().y));
  const shadeMod = mix(float(0.76), float(1.0), ctx.overheadOcc).mul(mix(float(0.84), float(1.0), ctx.cloudGobo));
  const coupled = applyContactAndBounce(colSample.mul(shadeMod), nW, float(0.0), ctx, opts);
  const grainH = lutFbm(positionWorld.mul(10.0), 2).mul(0.0015);

  const mat = new MeshStandardNodeMaterial({
    color: new THREE.Color(0xffffff),
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  mat.name = opts.name ?? `photoreal-ornate/ming-decal-${opts.quadrant}`;
  mat.colorNode = coupled.pureAlbedo;
  mat.opacityNode = clamp(maskSample.mul(float(opacityMul)).mul(edgeVignette), 0.0, 1.0);
  mat.roughnessNode = float(roughVal);
  mat.metalnessNode = float(0.0);
  mat.aoNode = coupled.aoLuma;
  mat.normalNode = composeFinalNormalView(grainH, 0.5, contactMode, ctx);
  mat.userData.albedoNode = coupled.pureAlbedo;
  mat.userData.roughnessNode = mat.roughnessNode;
  mat.userData.normalNode = mat.normalNode;
  if (opts.overheadOccNode) mat.userData.overheadOcclusionNode = opts.overheadOccNode;
  mat.userData.normalWrites = 1;
  mat.userData.contactMode = contactMode;
  mat.userData.openSheetClass = 'decal';
  mat.userData.attachment = 'decal';
  return mat;
}

/**
 * Helper sampling a 2-texture CC0 scanned pair (`albedo + packed rda`) with shift-invariant
 * triplanar coordinates + Q1 `parallaxRelief` POM so compound materials stay strictly `<= 15` samplers on WebGL2!
 */
function sampleScannedAlbedoRdaPair(
  albedoTex: THREE.Texture,
  rdaTex: THREE.Texture,
  _nW: V3,
  sunVec: V3,
  tileMeters: number,
  heightRelief: number,
  phaseSeed: F,
  cloudGobo: F,
  activeMask?: F,
): { readonly albedo: V3; readonly roughness: F; readonly height: F; readonly ao: F; readonly selfShadow: F } {
  const nGeom = safeNorm3(normalWorldGeometry);
  const invTile = float(1.0 / Math.max(0.25, tileMeters));
  const pScaled = positionWorld.mul(invTile);
  const phase2 = vec2(phaseSeed.mul(3.17), phaseSeed.mul(5.43));
  const macroShift = lutFbm(positionWorld.mul(0.14), 2).mul(0.065);

  const absN = abs(nGeom);
  const isX = absN.x.greaterThan(absN.y).and(absN.x.greaterThan(absN.z));
  const isY = absN.y.greaterThan(absN.z);
  const uvXY = vec2(pScaled.x, pScaled.y).add(phase2).add(vec2(macroShift, macroShift.mul(0.45)));
  const uvYZ = vec2(pScaled.z, pScaled.y).add(phase2).add(vec2(macroShift.negate(), macroShift.mul(0.45)));
  const uvXZ = vec2(pScaled.x, pScaled.z).add(phase2).add(vec2(macroShift, macroShift.negate()));
  const baseUv = isX.select(uvYZ, isY.select(uvXZ, uvXY));

  let sampleUv: V2 = baseUv;
  let selfShadow: F = float(1.0);
  if (heightRelief > 0.0) {
    const pom = parallaxRelief({
      heightMap: rdaTex,
      heightChannel: 'g',
      uvNode: baseUv,
      parallaxScaleUv: float(heightRelief / Math.max(0.25, tileMeters)),
      steps: 6,
      shadowSteps: 3,
      lightDirWorld: sunVec,
      worldNormal: nGeom,
      fadeStartM: 10,
      fadeEndM: 18,
      selfShadowFloor: 0.44,
      selfShadowStrength: 1.0,
      activeMask,
    });
    sampleUv = pom.uv;
    selfShadow = mix(float(0.82), pom.selfShadow, mix(float(0.45), float(1.0), cloudGobo));
  }

  const alb = texture(albedoTex, sampleUv).rgb;
  const rda = texture(rdaTex, sampleUv);

  return {
    albedo: alb,
    roughness: clamp(rda.r, 0.08, 0.98),
    height: rda.g,
    ao: clamp(rda.b, 0.30, 1.0),
    selfShadow,
  };
}

/**
 * Unified Multi-Part Ming Fortress Compound Material (`aPartMeta`):
 * Reads per-vertex `aPartMeta = vec4(partId, intraOcc, windWeight, snowBias)`, `aAutoOcc`, and
 * `aInstanceVar` to shade all 17 Ming architectural & prop classes (`0..16`, incl. `16 = 3D snowShell`)
 * with CC0 scanned PBR + Q1 `parallaxRelief` POM (`<= 15` samplers on WebGL2), `overheadOccNode`,
 * `cloudGoboNode`, `normalWrites === 1`, zero hardcoded world XYZ literals, and zero static displacement.
 */
export function createMingFortressCompoundMaterial(
  opts: MingFortressCompoundOptions = {},
): MeshStandardNodeMaterial {
  const contactMode: ContactCouplingMode = opts.contactMode ?? 'weathered-rest';
  const snowAmt = opts.snowAmount ?? 1.0;
  const basalH = opts.basalWetnessHeight ?? 0.58;
  const timeUniform = opts.timeUniform ?? uniform(0.0);
  const gustUniform = opts.gustStrengthUniform ?? uniform(1.0);
  const windDirUniform = opts.windDirUniform ?? uniform(new THREE.Vector3(0.72, -0.18, 0.67));
  const lanternInt = opts.lanternIntensity ?? 2.8;
  const emberInt = opts.emberIntensity ?? 4.6;
  const latticeGlowInt = opts.latticeGlowIntensity ?? 0.58;

  const ctx = resolveCoupling(opts, basalH, [0.22, 0.21, 0.20]);
  const windVec = normTuple(opts.windDir, [-0.68, 0.24, -0.69]);
  const sunVec: V3 = opts.sunDirUniform ? safeNorm3(opts.sunDirUniform) : normTuple(opts.sunDir, [-0.58, 0.52, 0.62]);

  const partMeta = attribute<'vec4'>('aPartMeta', 'vec4');
  const partId = partMeta.x;
  const intraOcc = clamp(partMeta.y, float(0.28), float(1.0));
  const windWeight = max(float(0.0), partMeta.z);
  const snowBias = max(float(0.0), partMeta.w);

  const isId = (id: number): F =>
    float(1.0).sub(smoothstep(0.32, 0.48, abs(partId.sub(float(id)))));

  const wBrick = isId(0);
  const wStone = isId(1);
  const wRoofGrey = isId(2);
  const wRoofGreen = isId(3);
  const wCrimson = isId(4);
  const wXuanzi = isId(5);
  const wPlank = isId(6);
  const wLattice = isId(7);
  const wIron = isId(8);
  const wBronze = isId(9);
  const wLantern = isId(10);
  const wEmbers = isId(11);
  const wBark = isId(12);
  const wNeedles = isId(13);
  const wBanner = isId(14);
  const wPlaque = isId(15);
  const wSnowShell = isId(16);

  const nW = safeNorm3(normalWorld);
  const viewDir = safeNorm3(cameraPosition.sub(positionWorld));
  const curv = surfaceCurvature();
  const phaseVec = vec3(ctx.phaseSeed.mul(5.1), ctx.phaseSeed.mul(2.9), ctx.phaseSeed.mul(7.3));

  const macroN = lutFbm(positionWorld.mul(0.45).add(phaseVec), 3).mul(0.5).add(0.5);
  const midN = lutFbm(positionWorld.mul(2.4).add(phaseVec), 2).mul(0.5).add(0.5);
  const fineN = lutFbm(positionWorld.mul(9.2).add(phaseVec), 2).mul(0.5).add(0.5);
  const edgeCell = lutCellEdge(positionWorld.mul(3.4).add(phaseVec));
  const crackMask = float(1.0).sub(smoothstep(0.0, 0.055, edgeCell)).mul(lod(6.0));

  // Optional CC0 scanned PBR maps (mutually selected per compound material slot to stay <= 15 WebGL2 samplers!)
  const pomScale = (base: number): number => (opts.disablePom ? 0.0 : base);
  const brickScan = opts.brickScannedMaps
    ? sampleScannedPbrWorld(
        opts.brickScannedMaps, nW, sunVec, opts.brickTileMeters ?? 1.8,
        pomScale(opts.heightRelief ?? 0.030), ctx.phaseSeed, ctx.cloudGobo, opts.parallaxFn, wBrick,
      )
    : null;
  const stoneScan = opts.stoneAlbedoTex && opts.stoneRdaTex
    ? sampleScannedAlbedoRdaPair(
        opts.stoneAlbedoTex, opts.stoneRdaTex, nW, sunVec,
        opts.stoneTileMeters ?? 1.6, pomScale(0.024), ctx.phaseSeed, ctx.cloudGobo, wStone,
      )
    : null;
  const roofScan = opts.roofAlbedoTex && opts.roofRdaTex
    ? sampleScannedAlbedoRdaPair(
        opts.roofAlbedoTex, opts.roofRdaTex, nW, sunVec,
        opts.roofTileMeters ?? 1.6, pomScale(0.020), ctx.phaseSeed, ctx.cloudGobo,
        sat(wRoofGrey.add(wRoofGreen)),
      )
    : null;
  const timberScan = opts.timberAlbedoTex && opts.timberRdaTex
    ? sampleScannedAlbedoRdaPair(
        opts.timberAlbedoTex, opts.timberRdaTex, nW, sunVec,
        opts.timberTileMeters ?? 1.5, 0.0, ctx.phaseSeed, ctx.cloudGobo,
        sat(wCrimson.add(wXuanzi).add(wPlank)),
      )
    : null;
  const snowScan = opts.snowAlbedoTex && opts.snowRdaTex
    ? sampleScannedAlbedoRdaPair(
        opts.snowAlbedoTex, opts.snowRdaTex, nW, sunVec,
        1.5, 0.0, ctx.phaseSeed, ctx.cloudGobo,
      )
    : null;

  // Running-bond brick courses (part 0) calibrated to authentic medium cool ash-grey Ming青砖 (linear ~0.17..0.28)
  // with ~18% stochastic warm-ochre firing variation & pale #b8b6ae recessed lime mortar!
  const spBrick = positionWorld.mul(vec3(2.25, 8.2, 2.25));
  const bHoriz = mix(spBrick.x, spBrick.z, smoothstep(0.45, 0.55, abs(nW.x)));
  const bRow = floor(spBrick.y);
  const bRowF = fract(spBrick.y);
  const bColF = fract(bHoriz.add(fract(bRow.mul(0.5)).mul(0.5)));
  const procBMortar = max(
    float(1.0).sub(smoothstep(0.06, 0.14, min(bRowF, float(1.0).sub(bRowF)))),
    float(1.0).sub(smoothstep(0.028, 0.068, min(bColF, float(1.0).sub(bColF)))),
  ).mul(lod(5.2));
  const bSeed = fract(sin(bRow.mul(12.9898).add(floor(bHoriz).mul(78.233))).mul(43758.5453));
  const bHueSeed = fract(sin(bRow.mul(39.3468).add(floor(bHoriz).mul(11.135))).mul(24634.6345));
  const ochreMask = smoothstep(0.80, 0.94, bHueSeed);

  let bMortar: F;
  let brickCol: V3;
  let brickRough: F;
  let brickH: F;
  if (brickScan) {
    const lum = dot(brickScan.albedo, vec3(0.2126, 0.7152, 0.0722));
    const ashGrey = mix(vec3(0.168, 0.174, 0.178), vec3(0.282, 0.285, 0.282), sat(lum.mul(1.75)));
    const brickToned = mix(ashGrey, vec3(0.305, 0.268, 0.218), ochreMask.mul(0.78));
    const mortarCol = vec3(0.46, 0.45, 0.42).mul(float(0.88).add(fineN.mul(0.18)));
    bMortar = smoothstep(0.42, 0.16, brickScan.height);
    brickCol = mix(brickToned.mul(float(0.88).add(bSeed.mul(0.22))), mortarCol, bMortar)
      .mul(float(0.88).add(macroN.mul(0.22)))
      .mul(brickScan.selfShadow);
    brickRough = clamp(brickScan.roughness.add(bSeed.sub(0.5).mul(0.16)).add(bMortar.mul(0.10)), 0.56, 0.98);
    brickH = brickScan.height.mul(opts.heightRelief ?? 0.030).add(fineN.mul(0.0022));
  } else {
    bMortar = procBMortar;
    const ashGrey = mix(vec3(0.168, 0.174, 0.178), vec3(0.275, 0.278, 0.276), bSeed.mul(0.68).add(macroN.mul(0.32)));
    const brickToned = mix(ashGrey, vec3(0.300, 0.262, 0.212), ochreMask.mul(0.75));
    brickCol = mix(brickToned, vec3(0.45, 0.44, 0.41), bMortar).mul(float(0.86).add(fineN.mul(0.24)));
    brickRough = mix(float(0.68), float(0.94), fineN.mul(0.6).add(bMortar.mul(0.4)));
    brickH = float(0.015).mul(float(1.0).sub(bMortar)).add(bSeed.mul(0.003)).add(fineN.mul(0.002));
  }

  // Carved Bluestone (part 1) with ashlar joints + optional CC0 scanned stone
  const stoneCourse = mix(
    float(1.0).sub(smoothstep(0.025, 0.072, min(fract(positionWorld.z.mul(0.95)), float(1.0).sub(fract(positionWorld.z.mul(0.95)))))),
    float(1.0).sub(smoothstep(0.025, 0.072, min(fract(positionWorld.x.mul(0.95)), float(1.0).sub(fract(positionWorld.x.mul(0.95)))))),
    smoothstep(0.45, 0.55, abs(nW.z)),
  ).mul(lod(3.2));
  const stoneCol = stoneScan
    ? stoneScan.albedo.mul(vec3(0.94, 0.99, 1.05)).mul(float(0.88).add(macroN.mul(0.24))).mul(stoneScan.selfShadow)
    : mix(vec3(0.135, 0.148, 0.165), vec3(0.255, 0.268, 0.285), macroN.mul(0.6).add(midN.mul(0.4)))
        .mul(float(1.0).sub(stoneCourse.mul(0.42)))
        .mul(float(0.90).add(fineN.mul(0.20)));
  const stoneRough = stoneScan
    ? clamp(stoneScan.roughness.add(midN.sub(0.5).mul(0.12)), 0.48, 0.95)
    : mix(float(0.56), float(0.84), fineN);
  const stoneH = stoneScan
    ? stoneScan.height.mul(0.024).add(fineN.mul(0.002))
    : float(0.009).mul(float(1.0).sub(stoneCourse)).add(fineN.mul(0.003));

  // Curved cylindrical barrel roof tiles (parts 2 & 3) + optional CC0 scanned roof tile
  const ribCoord = mix(positionWorld.x, positionWorld.z, smoothstep(0.45, 0.55, abs(nW.z))).mul(3.4);
  const ribProf = pow(max(float(0.0), sin(fract(ribCoord).mul(Math.PI))), float(0.72));
  const troughMask = float(1.0).sub(smoothstep(0.18, 0.70, ribProf));
  const roofGreyCol = roofScan
    ? roofScan.albedo.mul(vec3(1.16, 1.20, 1.26)).add(vec3(0.055, 0.060, 0.068)).mul(float(0.88).add(macroN.mul(0.22))).mul(roofScan.selfShadow)
    : mix(vec3(0.165, 0.172, 0.185), vec3(0.26, 0.27, 0.285), macroN.mul(0.55).add(ribProf.mul(0.45)));
  const roofGreenCol = roofScan
    ? roofScan.albedo.mul(vec3(0.55, 1.28, 0.88)).add(vec3(0.045, 0.095, 0.068)).mul(float(0.90).add(ribProf.mul(0.18))).mul(roofScan.selfShadow)
    : mix(vec3(0.105, 0.235, 0.165), vec3(0.175, 0.340, 0.240), macroN.mul(0.6).add(ribProf.mul(0.4)));
  const tileH = roofScan
    ? roofScan.height.mul(0.018).add(ribProf.mul(0.012))
    : ribProf.mul(0.022).mul(lod(6.2));

  // Timber & Ming polychrome (parts 4, 5, 6, 7) + optional CC0 scanned timber
  const grainV = lutFbm(positionWorld.mul(vec3(15.0, 2.2, 15.0)).add(phaseVec), 2).mul(0.5).add(0.5);
  const grainH = lutFbm(positionWorld.mul(vec3(2.4, 15.0, 15.0)).add(phaseVec), 2).mul(0.5).add(0.5);
  const rawWood = timberScan
    ? timberScan.albedo.mul(float(0.86).add(macroN.mul(0.26))).mul(timberScan.selfShadow)
    : mix(vec3(0.125, 0.098, 0.074), vec3(0.225, 0.175, 0.130), grainV.mul(0.65).add(grainH.mul(0.35)));
  const peelMask = smoothstep(0.56, 0.84, midN.mul(0.7).add(smoothstep(0.5, 3.0, curv).mul(0.35))).mul(0.42);
  const crimsonCol = mix(
    mix(vec3(0.25, 0.085, 0.070), vec3(0.42, 0.135, 0.095), macroN.mul(0.55).add(grainV.mul(0.45))),
    rawWood,
    peelMask,
  ).mul(1.36);
  const xBand = fract(positionWorld.x.mul(1.25).add(positionWorld.z.mul(1.25)));
  const xMix = smoothstep(0.30, 0.36, xBand).mul(float(1.0).sub(smoothstep(0.64, 0.70, xBand)));
  const xGold = float(1.0).sub(smoothstep(0.02, 0.055, abs(xBand.sub(0.33)))).add(
    float(1.0).sub(smoothstep(0.02, 0.055, abs(xBand.sub(0.67)))),
  );
  const xuanziCol = mix(
    mix(mix(vec3(0.095, 0.178, 0.305), vec3(0.105, 0.255, 0.172), xMix), vec3(0.44, 0.325, 0.135), sat(xGold).mul(0.85)),
    rawWood,
    peelMask.mul(0.65),
  ).mul(1.36);
  const plankCol = timberScan
    ? rawWood.mul(vec3(0.96, 0.94, 0.92))
    : mix(vec3(0.135, 0.112, 0.088), vec3(0.235, 0.188, 0.145), grainH.mul(0.7).add(macroN.mul(0.3)));
  const woodH = timberScan
    ? timberScan.height.mul(0.015).add(grainV.mul(0.002))
    : grainV.mul(0.004).add(grainH.mul(0.002));

  // Lattice doors & warm shoji paper windows (part 7)
  const latGridX = abs(fract(positionWorld.x.mul(5.8).add(positionWorld.z.mul(5.8))).sub(0.5)).mul(2.0);
  const latGridY = abs(fract(positionWorld.y.mul(5.8)).sub(0.5)).mul(2.0);
  const latFrame = max(smoothstep(0.76, 0.88, latGridX), smoothstep(0.76, 0.88, latGridY));
  const latticeCol = mix(vec3(0.38, 0.28, 0.17), vec3(0.165, 0.092, 0.068), latFrame);

  // Cool dark gunmetal weathered Ming cast iron (part 8, tight spread & dielectric safe!)
  const ironCol = mix(vec3(0.088, 0.098, 0.118), vec3(0.132, 0.142, 0.164), midN.mul(0.58).add(fineN.mul(0.42)));
  // Dark aged blackened-bronze / carved lacquer plaques & hardware (part 9)
  const plaqueCarving = abs(sin(positionWorld.x.mul(14.0)).mul(sin(positionWorld.y.mul(14.0))));
  const bronzeCol = mix(
    vec3(0.082, 0.072, 0.056),
    vec3(0.128, 0.106, 0.074),
    macroN.mul(0.45).add(fineN.mul(0.30)).add(plaqueCarving.mul(0.25)),
  );

  // Lantern paper (part 10) & pulsing brazier embers (part 11)
  const paperFiber = fineN;
  const ribLantern = float(1.0).sub(smoothstep(0.0, 0.14, abs(fract(positionWorld.y.mul(7.5)).sub(0.5)).mul(2.0))).mul(lod(10.0));
  const lanternCol = mix(mix(vec3(0.70, 0.40, 0.15), vec3(0.88, 0.58, 0.24), paperFiber), vec3(0.22, 0.13, 0.07), ribLantern.mul(0.82));
  const emberEdge = lutCellEdge(positionWorld.mul(10.5).add(phaseVec));
  const emberCrack = float(1.0).sub(smoothstep(0.02, 0.22, emberEdge));
  const embersCol = mix(vec3(0.08, 0.065, 0.055), vec3(0.18, 0.13, 0.10), fineN);

  // Deep weathered pine bark (part 12), rich evergreen winter needles (part 13), crimson banner (part 14)
  const barkMicro = lutFbm(positionWorld.mul(vec3(28.0, 5.5, 28.0)).add(phaseVec), 2).mul(0.5).add(0.5);
  const barkCol = mix(vec3(0.118, 0.098, 0.084), vec3(0.228, 0.192, 0.158), grainV.mul(0.45).add(crackMask.mul(0.25)).add(barkMicro.mul(0.30)))
    .mul(float(0.78).add(barkMicro.mul(0.44)));
  const needleCol = mix(vec3(0.100, 0.182, 0.108), vec3(0.175, 0.268, 0.155), midN.mul(0.55).add(fineN.mul(0.45)));
  const weave = abs(sin(positionWorld.y.mul(22.0)).mul(sin(positionWorld.x.mul(22.0).add(positionWorld.z.mul(22.0)))));
  const bannerCol = mix(vec3(0.36, 0.052, 0.042), vec3(0.52, 0.088, 0.064), macroN.mul(0.65).add(weave.mul(0.35)));

  // Optional plaque tablet texture sampling (1 sampler)
  const plaqueCol = opts.plaqueTexture
    ? texture(opts.plaqueTexture, uv()).rgb
    : vec3(0.12, 0.16, 0.34);

  // 3D Overhanging snow cushions & icicles (`partId === 16`, crisp #e8f0fa winter snow + cool cyan SSS)
  const underMask = sat(float(0.65).sub(nW.y.mul(0.85)));
  const sssWrapShell = sat(dot(nW, sunVec).mul(0.55).add(0.45)).mul(mix(float(0.65), float(1.0), ctx.cloudGobo));
  const litShellSnow = snowScan ? min(snowScan.albedo.mul(vec3(0.98, 1.03, 1.10)), vec3(0.74, 0.78, 0.84)) : vec3(0.74, 0.78, 0.84);
  const cyanSss = vec3(0.46, 0.60, 0.78);
  let snowShellCol = mix(litShellSnow, cyanSss, sat(underMask.mul(0.72).add(float(1.0).sub(sssWrapShell).mul(0.38))).mul(0.40));
  const shellRim = pow(max(float(0.0), float(1.0).sub(max(dot(nW, viewDir), float(0.0)))), float(3.0));
  snowShellCol = snowShellCol.add(vec3(0.56, 0.70, 0.88).mul(shellRim.mul(0.22).mul(ctx.cloudGobo)));
  const shellRough = clamp((snowScan ? snowScan.roughness : float(0.58)).add(fineN.sub(0.5).mul(0.14)), 0.28, 0.86);
  const shellH = snowScan ? snowScan.height.mul(0.015).add(fineN.mul(0.002)) : fineN.mul(0.005);

  let col: V3 = brickCol;
  col = mix(col, stoneCol, wStone);
  col = mix(col, roofGreyCol, wRoofGrey);
  col = mix(col, roofGreenCol, wRoofGreen);
  col = mix(col, crimsonCol, wCrimson);
  col = mix(col, xuanziCol, wXuanzi);
  col = mix(col, plankCol, wPlank);
  col = mix(col, latticeCol, wLattice);
  col = mix(col, ironCol, wIron);
  col = mix(col, bronzeCol, wBronze);
  col = mix(col, lanternCol, wLantern);
  col = mix(col, embersCol, wEmbers);
  col = mix(col, barkCol, wBark);
  col = mix(col, needleCol, wNeedles);
  col = mix(col, bannerCol, wBanner);
  col = mix(col, plaqueCol, wPlaque);
  col = mix(col, snowShellCol, wSnowShell);

  let rough: F = brickRough;
  rough = mix(rough, stoneRough, wStone);
  rough = mix(rough, roofScan ? clamp(roofScan.roughness.add(troughMask.mul(0.08)), 0.48, 0.92) : mix(float(0.52), float(0.78), fineN), wRoofGrey);
  rough = mix(rough, roofScan ? clamp(roofScan.roughness.mul(0.42), 0.16, 0.44) : mix(float(0.18), float(0.38), fineN), wRoofGreen);
  rough = mix(rough, mix(float(0.46), float(0.78), peelMask), wCrimson);
  rough = mix(rough, mix(float(0.50), float(0.80), peelMask), wXuanzi);
  rough = mix(rough, timberScan ? clamp(timberScan.roughness, 0.56, 0.94) : mix(float(0.66), float(0.88), fineN), wPlank);
  rough = mix(rough, mix(float(0.52), float(0.74), latFrame), wLattice);
  rough = mix(rough, mix(float(0.32), float(0.84), macroN.mul(0.50).add(midN.mul(0.35)).add(fineN.mul(0.15))), wIron);
  rough = mix(rough, mix(float(0.26), float(0.52), fineN.mul(0.65).add(plaqueCarving.mul(0.35))), wBronze);
  rough = mix(rough, float(0.70), wLantern);
  rough = mix(rough, float(0.92), wEmbers);
  rough = mix(
    rough,
    clamp(mix(float(0.42), float(0.98), grainV.mul(0.58).add(crackMask.mul(0.42))), 0.40, 0.98),
    wBark,
  );
  rough = mix(rough, mix(float(0.46), float(0.88), macroN.mul(0.55).add(midN.mul(0.45))), wNeedles);
  rough = mix(rough, float(0.84), wBanner);
  rough = mix(rough, float(0.44), wPlaque);
  rough = mix(rough, shellRough, wSnowShell);

  // Basal meltwater darkening (skip emissive/banner/plaque/snowShell; stronger on brick/stone seam!)
  const dampAllowed = float(1.0).sub(sat(wLantern.add(wEmbers).add(wBanner).add(wPlaque).add(wNeedles).add(wSnowShell).add(wBark)));
  const basalMask = float(1.0)
    .sub(smoothstep(0.0, float(basalH), max(float(0.0), ctx.heightAboveSupport)))
    .mul(max(float(0.46), ctx.wetnessSplash.mul(0.95).add(ctx.creviceAccum.mul(0.42))))
    .mul(dampAllowed);
  col = col.mul(float(1.0).sub(basalMask.mul(0.48)));
  rough = mix(rough, float(0.26), basalMask.mul(0.68));

  // Windward Northwest snow accumulation gated by (1 - overheadShelter) * overheadOcc
  // Strictly mask brick mortar to wBrick and stone courses to wStone so crimson pillars stay smooth wood!
  const windFace = sat(dot(nW, windVec).mul(0.8).add(0.2));
  const masonrySnow = sat(wBrick.add(wStone)).mul(smoothstep(0.70, 0.88, nW.y)).mul(0.84);
  const jointSnow = windFace.mul(bMortar.mul(wBrick).mul(0.55).add(stoneCourse.mul(wStone).mul(0.40))).mul(0.45);
  const roofGreySnow = wRoofGrey
    .mul(smoothstep(0.26, 0.58, nW.y))
    .mul(mix(float(0.68), float(0.96), macroN).add(troughMask.mul(0.30)).sub(smoothstep(0.76, 0.96, ribProf).mul(0.34)));
  const roofGreenSnow = wRoofGreen
    .mul(smoothstep(0.42, 0.74, nW.y))
    .mul(troughMask.mul(0.52).add(macroN.mul(0.34)));
  const pineSnow = wNeedles
    .mul(smoothstep(0.64, 0.88, nW.y))
    .mul(float(0.60).add(macroN.mul(0.40)))
    .mul(0.54);
  const otherUpSnow = float(1.0)
    .sub(sat(wBrick.add(wStone).add(wRoofGrey).add(wRoofGreen).add(wNeedles).add(wIron).add(wLantern).add(wEmbers).add(wPlaque).add(wBanner).add(wCrimson).add(wXuanzi).add(wSnowShell)))
    .mul(smoothstep(0.55, 0.88, nW.y))
    .mul(smoothstep(0.35, 0.75, macroN))
    .mul(0.55);

  const snowAllow = sat(snowBias)
    .mul(float(1.0).sub(sat(wLantern.add(wEmbers).add(wPlaque).add(wBanner).add(wSnowShell))));
  const snowRaw = max(
    max(max(masonrySnow, jointSnow), max(roofGreySnow, roofGreenSnow)),
    max(pineSnow, otherUpSnow),
  );
  const snowMask = sat(snowRaw.mul(snowAmt).mul(snowAllow)).mul(ctx.openSky);
  const pineRootBlend = wBark
    .mul(float(1.0).sub(smoothstep(0.0, 0.36, ctx.heightAboveSupport)))
    .mul(0.96);
  const sssWrap = sat(dot(nW, sunVec).mul(0.5).add(0.5)).mul(mix(float(0.65), float(1.0), ctx.cloudGobo));
  const snowCol = mix(
    mix(vec3(0.46, 0.57, 0.72), vec3(0.68, 0.74, 0.82), sssWrap),
    vec3(0.48, 0.56, 0.66),
    wNeedles.mul(0.70),
  );
  // Cool-calibrated snow-packed root collar matching shadowed courtyard snow beauty on WebGPU & WebGL2.
  const matchedSnowRoot = ctx.groundIntrinsicAlbedo.mul(vec3(0.38, 0.46, 0.60));
  col = mix(col, snowCol, snowMask);
  col = mix(col, matchedSnowRoot, pineRootBlend);
  rough = clamp(mix(mix(rough, float(0.62), snowMask.mul(0.82)), float(0.76), pineRootBlend), 0.14, 0.98);

  const wArch = float(1.0).sub(
    sat(wIron.add(wBronze).add(wBark).add(wNeedles).add(wLantern).add(wEmbers).add(wPlaque).add(wBanner).add(wSnowShell)),
  );
  const edgeWear = smoothstep(0.08, 0.52, abs(curv)).mul(wArch);
  col = mix(col, col.mul(1.08).add(vec3(0.025, 0.024, 0.022)), edgeWear.mul(0.35));
  rough = clamp(mix(rough, float(0.95), edgeWear.mul(0.85)), 0.14, 0.98);

  let height: F = brickH;
  height = mix(height, stoneH, wStone);
  height = mix(height, tileH, sat(wRoofGrey.add(wRoofGreen)));
  height = mix(height, woodH.add(barkMicro.mul(0.0085).mul(wBark)), sat(wCrimson.add(wXuanzi).add(wPlank).add(wBark)));
  height = mix(height, latFrame.mul(0.012), wLattice);
  height = mix(height, fineN.mul(0.004), sat(wIron.add(wBronze).add(wBanner)));
  height = mix(height, midN.mul(0.012).add(fineN.mul(0.005)), wNeedles);
  height = mix(height, shellH, wSnowShell);
  height = height.add(snowMask.mul(0.008));

  const lanternBreath = float(0.88)
    .add(sin(timeUniform.mul(3.1).add(ctx.phaseSeed.mul(6.2))).mul(0.08))
    .add(sin(timeUniform.mul(7.7).add(ctx.phaseSeed.mul(13.1))).mul(0.04));
  const emberPulse = float(0.78)
    .add(sin(timeUniform.mul(2.4).add(midN.mul(7.0)).add(ctx.phaseSeed.mul(6.2))).mul(0.14))
    .add(sin(timeUniform.mul(6.8).add(fineN.mul(9.0))).mul(0.08));

  const lanternEmit = vec3(1.0, 0.50, 0.14)
    .mul(float(1.0).sub(ribLantern.mul(0.84)))
    .mul(lanternBreath)
    .mul(lanternInt)
    .mul(wLantern);
  const emberEmit = mix(vec3(0.95, 0.18, 0.02), vec3(1.0, 0.64, 0.16), emberCrack)
    .mul(emberCrack.mul(0.85).add(0.15))
    .mul(emberPulse)
    .mul(emberInt)
    .mul(wEmbers);
  const latticeEmit = vec3(0.98, 0.52, 0.18)
    .mul(float(1.0).sub(latFrame))
    .mul(float(0.68).add(macroN.mul(0.32)))
    .mul(latticeGlowInt)
    .mul(wLattice);

  const metal = float(0.0);
  const varied = applyInstanceVariation(col, rough, ctx, opts);
  const nForCoupling = safeNorm3(mix(nW, ctx.groundNormal, pineRootBlend));
  const coupled = applyContactAndBounce(varied.color, nForCoupling, metal, ctx, opts, 0.78);
  const protectDarkClass = sat(
    wIron.add(wBronze).add(wNeedles).add(wBark.mul(float(1.0).sub(pineRootBlend))).add(wCrimson).add(wXuanzi).add(wRoofGrey).add(wRoofGreen),
  );
  // Under-eave & archway ceilings (nW.y <= -0.25) always stay free to darken via 3D overheadOcc!
  const isCeiling = smoothstep(float(-0.10), float(-0.45), nW.y);
  const aoFloor = mix(mix(float(0.14), float(0.90), protectDarkClass), float(0.14), isCeiling);
  const safeIntraOcc = mix(aoFloor, float(1.0), clamp(intraOcc, float(0.0), float(1.0)));
  const effAo = clamp(min(coupled.aoLuma, safeIntraOcc), aoFloor, 1.0);

  const scanNormForBump = brickScan ? brickScan.worldNormal : null;
  const scanNormWeight = brickScan ? 0.76 : 0.0;
  const finalNormalNode = composeFinalNormalView(
    height,
    1.0,
    contactMode,
    ctx,
    scanNormForBump,
    brickScan ? scanNormWeight : 0.0,
  );

  const mat = new MeshStandardNodeMaterial({ color: new THREE.Color(0x6c655c) });
  mat.name = opts.name ?? 'photoreal-ornate/ming-fortress-compound';
  mat.colorNode = coupled.pureAlbedo;
  mat.emissiveNode = lanternEmit.add(emberEmit).add(latticeEmit).add(coupled.bounceIrradiance);
  mat.roughnessNode = varied.rough;
  mat.metalnessNode = metal;
  mat.aoNode = mix(effAo, float(0.88), pineRootBlend);
  mat.normalNode = finalNormalNode;
  mat.userData.albedoNode = coupled.pureAlbedo;
  mat.userData.roughnessNode = varied.rough;
  mat.userData.normalNode = mat.normalNode;
  if (opts.overheadOccNode) mat.userData.overheadOcclusionNode = opts.overheadOccNode;
  mat.userData.normalWrites = 1;
  mat.userData.contactMode = contactMode;
  mat.userData.timeUniform = timeUniform;

  // GPU Vertex Wind for banners (`wBanner`) & hanging corner `铁铎` wind bells (`windWeight > 0`)
  const windRamp = smoothstep(float(0.0), float(0.35), timeUniform);
  const wavePrimary = sin(
    timeUniform.mul(3.4).add(positionWorld.y.mul(1.8)).add(positionWorld.x.mul(0.65)).add(positionWorld.z.mul(0.55)),
  );
  const waveFlutter = sin(
    timeUniform.mul(7.9).add(positionWorld.y.mul(3.6)).sub(positionWorld.x.mul(1.1)),
  ).mul(0.32);
  const dispAmt = windWeight.mul(windRamp).mul(gustUniform).mul(wavePrimary.add(waveFlutter));
  const swayDir = vec3(windDirUniform.x, float(0.0), windDirUniform.z);
  const sideDir = vec3(windDirUniform.z.negate(), float(0.0), windDirUniform.x);
  mat.positionNode = positionLocal
    .add(swayDir.mul(dispAmt.mul(0.14)))
    .add(sideDir.mul(waveFlutter.mul(windWeight).mul(windRamp).mul(0.11)));

  return mat;
}

/**
 * 11. Yanshan Alpine Snow-vs-Granite Terrain Material (shift-invariant, `normalWrites === 1`):
 * Steep eroded faces (`normalWorld.y < 0.64`) expose stratified dark blue-grey Northern Hebei
 * slate granite with vertical rock fissures, while gentler slopes and ridges hold crisp winter snow.
 */
export function createYanshanAlpineTerrainMaterial(
  opts: MingBastionMaterialBaseOptions = {},
): MeshStandardNodeMaterial {
  const contactMode: ContactCouplingMode = opts.contactMode ?? 'organic-grow';
  const ctx = resolveCoupling(opts, 0.45, [0.46, 0.54, 0.64]);
  const sunVec: V3 = opts.sunDirUniform ? safeNorm3(opts.sunDirUniform) : normTuple(opts.sunDir, [-0.58, 0.52, 0.62]);
  const windVec = normTuple(opts.windDir, [-0.68, 0.24, -0.69]);
  const nW = safeNorm3(normalWorld);
  const phaseVec = vec3(ctx.phaseSeed.mul(2.3), ctx.phaseSeed.mul(1.7), ctx.phaseSeed.mul(4.1));

  const strataN = lutFbm(positionWorld.mul(vec3(0.025, 0.14, 0.025)).add(phaseVec), 3).mul(0.5).add(0.5);
  const rockMacro = lutFbm(positionWorld.mul(0.035).add(phaseVec), 3).mul(0.5).add(0.5);
  const fissureEdge = lutCellEdge(positionWorld.mul(vec3(0.08, 0.025, 0.08)).add(phaseVec));
  const fissure = float(1.0).sub(smoothstep(0.0, 0.08, fissureEdge)).mul(lod(2.0));
  const graniteCol = mix(
    vec3(0.058, 0.074, 0.102),
    vec3(0.145, 0.165, 0.195),
    strataN.mul(0.62).add(rockMacro.mul(0.38)),
  ).mul(float(1.0).sub(fissure.mul(0.32)));

  const spW = positionWorld.mul(0.048).add(phaseVec);
  const alongW = dot(spW, windVec);
  const ripple = lutFbm(spW.sub(windVec.mul(alongW)).mul(1.8).add(windVec.mul(alongW.mul(0.55))), 3).mul(0.5).add(0.5);
  const sssWrap = sat(dot(nW, sunVec).mul(0.52).add(0.48)).mul(mix(float(0.75), float(1.0), ctx.cloudGobo));
  const snowLit = vec3(0.60, 0.68, 0.79);
  const snowShadow = vec3(0.30, 0.48, 0.72);
  const snowCol = mix(snowLit, snowShadow, float(1.0).sub(sssWrap).mul(0.54).add(float(1.0).sub(ripple).mul(0.24)));

  const snowMask = smoothstep(0.56, 0.72, nW.y.add(strataN.mul(0.14)).add(rockMacro.mul(0.06)));
  const col = mix(graniteCol, snowCol, snowMask);
  const rough = clamp(mix(mix(float(0.76), float(0.95), strataN), mix(float(0.84), float(0.42), ripple), snowMask), 0.30, 0.96);
  const height = mix(strataN.mul(0.032).sub(fissure.mul(0.02)), ripple.mul(0.024), snowMask);

  const varied = applyInstanceVariation(col, rough, ctx, opts);
  const coupled = applyContactAndBounce(varied.color, nW, float(0.0), ctx, {
    ...opts,
    groundBounceStrength: opts.groundBounceStrength ?? 0.14,
  });

  const mat = new MeshStandardNodeMaterial({ color: new THREE.Color(0x9cb0c8) });
  mat.name = opts.name ?? 'photoreal-ornate/yanshan-alpine-terrain';
  mat.colorNode = coupled.pureAlbedo;
  mat.emissiveNode = coupled.bounceIrradiance;
  mat.roughnessNode = varied.rough;
  mat.metalnessNode = float(0.0);
  mat.aoNode = coupled.aoLuma;
  mat.normalNode = composeFinalNormalView(height, 1.0, contactMode, ctx);
  mat.userData.albedoNode = coupled.pureAlbedo;
  mat.userData.roughnessNode = varied.rough;
  mat.userData.normalNode = mat.normalNode;
  if (opts.overheadOccNode) mat.userData.overheadOcclusionNode = opts.overheadOccNode;
  mat.userData.normalWrites = 1;
  mat.userData.contactMode = contactMode;
  return mat;
}
