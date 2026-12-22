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
  positionLocal,
  positionWorld,
  pow,
  sin,
  smoothstep,
  texture,
  transformDirection,
  uniform,
  uv,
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
  sampleWorldCouplingField,
  surfaceCurvature,
  type ContactCouplingMode,
  type WorldCouplingFieldHandle,
} from '@/runtime';

type F = Node<'float'>;
type V3 = Node<'vec3'>;

const sat = (x: F): F => clamp(x, 0.0, 1.0);
const safeNorm3 = (v: V3): V3 => v.div(max(v.length(), float(1e-4)));

export interface MingBastionMaterialBaseOptions {
  /** Optional scene-baked `WorldCouplingFieldHandle` (gracefully falls back to neutral D65 defaults when omitted). */
  readonly couplingField?: WorldCouplingFieldHandle | null;
  /** Tri-zone contact coupling classification (defaults per material). */
  readonly contactMode?: ContactCouplingMode;
  /** Snow coverage multiplier in `[0, 1.5]` (default `1.0`). */
  readonly snowAmount?: number;
  /** Windward Northwest snow/drift direction (normalized internally; defaults to `[-0.68, 0.24, -0.69]`). */
  readonly windDir?: readonly [number, number, number];
  /** World-space sun direction vector for subsurface wrap & micro-glints (default `[-0.58, 0.52, 0.62]`). */
  readonly sunDir?: readonly [number, number, number];
  /** Basal meltwater & splash capillary height in meters (default `0.60` for walls / `0.55` for columns). */
  readonly basalWetnessHeight?: number;
  /** Multi-bounce colored contact AO strength `[0, 2]` (default `1.0`). */
  readonly contactAoStrength?: number;
  /** Bidirection floor/prop diffuse bounce strength `[0, 2]` (default `0.42`). */
  readonly groundBounceStrength?: number;
  /** Optional scene-wide relight activity uniform scaling indirect diffuse bounce (`0.35..1.35`). */
  readonly bounceActivityUniform?: UniformNode<'float', number>;
  /** Per-instance non-cloning variation strength `[0, 1.5]` (default `1.0`). */
  readonly instanceVariationStrength?: number;
  /** Optional material debug name. */
  readonly name?: string;
}

export interface MingFortressBrickOptions extends MingBastionMaterialBaseOptions {
  /** Brick course repeat density in courses/meter (default `10.5`). */
  readonly courseFreqY?: number;
  /** Brick horizontal pitch in bricks/meter (default `2.55`). */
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

interface ResolvedCouplingContext {
  readonly wetnessSplash: F;
  readonly overheadShelter: F;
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

function normTuple(v: readonly [number, number, number] | undefined, fallback: readonly [number, number, number]): V3 {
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
  if (field) {
    const s = sampleWorldCouplingField(field, positionWorld, splashHeightMeters);
    const overheadShelter = clamp(s.overheadDripAndCanopy, 0.0, 1.0);
    return {
      wetnessSplash: s.wetnessSplash,
      overheadShelter,
      openSky: float(1.0).sub(overheadShelter),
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
    openSky: float(1.0),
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

export interface MingFortressCompoundOptions extends MingBastionMaterialBaseOptions {
  /** Optional shared `yh-masonry-trim` albedo & ORM textures (2 samplers only; keeps WebGL2 <= 16). */
  readonly masonryAlbedoTex?: THREE.Texture | null;
  readonly masonryOrmTex?: THREE.Texture | null;
  /** Optional embedded calligraphy tablet texture (`玉皇阁 / 靖边楼`). */
  readonly plaqueTexture?: THREE.Texture | null;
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
  /** Optional explicit snow amount multiplier `[0, 1.5]` (default `1.0`). */
  readonly snowAmount?: number;
}

interface CoupledResult {
  readonly pureAlbedo: V3;
  readonly bounceIrradiance: V3;
  readonly aoLuma: F;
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
  albedoMax = 0.78,
): CoupledResult {
  const vertexAo = autoContactAoNode();
  const fieldSeamAo = float(1.0).sub(
    ctx.creviceAccum
      .mul(float(1.0).sub(smoothstep(0.0, 0.08, ctx.heightAboveSupport)))
      .mul(0.36),
  );
  const effAo = clamp(min(vertexAo, fieldSeamAo), 0.24, 1.0);
  const coloredAo = computeTwoBodyColoredContactAO(
    effAo,
    baseColor,
    ctx.groundIntrinsicAlbedo,
    opts.contactAoStrength ?? 1.0,
  );

  const aoLuma = clamp(dot(coloredAo, vec3(0.2126, 0.7152, 0.0722)), 0.24, 1.0);
  const aoChroma = clamp(
    coloredAo.div(max(aoLuma, float(0.18))),
    vec3(0.76, 0.76, 0.76),
    vec3(1.32, 1.32, 1.32),
  );

  const bounceAmt = opts.groundBounceStrength ?? 0.32;
  const bounceActivity = opts.bounceActivityUniform ?? float(1.0);
  const bounceFacing = clamp(float(0.85).sub(worldNormal.y.mul(0.85)), 0.0, 1.0);
  const bounceFalloff = exp(ctx.heightAboveSupport.negate().mul(1.85));
  const upward = ctx.groundAlbedo
    .mul(bounceFacing)
    .mul(bounceFalloff)
    .mul(ctx.groundBounceLuma)
    .mul(float(1.0).sub(metalness.mul(0.65)))
    .mul(bounceAmt)
    .mul(bounceActivity);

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
  return { pureAlbedo, bounceIrradiance, aoLuma };
}

function composeFinalNormalView(
  height: F,
  bumpStrength: number,
  contactMode: ContactCouplingMode,
  ctx: ResolvedCouplingContext,
): V3 {
  const bumped = bumpNormal(height, bumpStrength);
  if (contactMode === 'organic-grow') {
    const blendW = float(1.0).sub(smoothstep(0.0, 0.14, ctx.heightAboveSupport));
    const groundViewN = safeNorm3(transformDirection(ctx.groundNormal, cameraViewMatrix));
    return safeNorm3(mix(bumped, groundViewN, blendW.mul(0.75)));
  }
  return bumped;
}

/**
 * 1. Weathered Ming Fortress Kiln Brick:
 * Grey-ochre running-bond brick courses, recessed mortar joints, alkali frost efflorescence,
 * windward Northwest snow lodging gated by `(1 - overheadShelter)`, and `0-60cm` basal meltwater.
 */
export function createMingFortressBrickMaterial(
  opts: MingFortressBrickOptions = {},
): MeshStandardNodeMaterial {
  const contactMode: ContactCouplingMode = opts.contactMode ?? 'weathered-rest';
  const basalH = opts.basalWetnessHeight ?? 0.60;
  const snowAmt = opts.snowAmount ?? 1.0;
  const efflAmt = opts.efflorescence ?? 0.55;
  const courseFreqY = opts.courseFreqY ?? 4.6;
  const brickFreqXZ = opts.brickFreqXZ ?? 2.25;

  const ctx = resolveCoupling(opts, basalH, [0.22, 0.21, 0.19]);
  const windVec = normTuple(opts.windDir, [-0.68, 0.24, -0.69]);
  const sunVec = normTuple(opts.sunDir, [-0.58, 0.52, 0.62]);

  const nW = safeNorm3(normalWorld);
  const curv = surfaceCurvature();
  const phaseVec = vec3(ctx.phaseSeed.mul(5.3), ctx.phaseSeed.mul(3.1), ctx.phaseSeed.mul(7.7));

  // Frequency-scaled running-bond coordinates (switching cleanly between X-facing and Z-facing faces)
  const spBrick = positionWorld.mul(vec3(brickFreqXZ, courseFreqY, brickFreqXZ));
  const horiz = mix(spBrick.x, spBrick.z, smoothstep(0.45, 0.55, abs(nW.x)));
  const rowIdx = floor(spBrick.y);
  const rowFrac = fract(spBrick.y);
  const stagger = fract(rowIdx.mul(0.5)).mul(0.5);
  const colIdx = floor(horiz.add(stagger));
  const colFrac = fract(horiz.add(stagger));

  const jointLod = lod(courseFreqY * 0.34);
  const mortarY = float(1.0).sub(smoothstep(0.075, 0.165, min(rowFrac, float(1.0).sub(rowFrac))));
  const mortarX = float(1.0).sub(smoothstep(0.036, 0.082, min(colFrac, float(1.0).sub(colFrac))));
  const mortar = max(mortarY, mortarX).mul(jointLod);

  const brickSeed = fract(sin(rowIdx.mul(12.9898).add(colIdx.mul(78.233))).mul(43758.5453));
  const spMacro = positionWorld.mul(0.32).add(phaseVec);
  const spFine = positionWorld.mul(6.8).add(phaseVec);
  const macroN = lutFbm(spMacro, 3).mul(0.5).add(0.5);
  const gritN = lutFbm(spFine, 2).mul(0.5).add(0.5);
  const crackEdge = lutCellEdge(positionWorld.mul(2.1).add(phaseVec));
  const microCrack = float(1.0).sub(smoothstep(0.0, 0.055, crackEdge)).mul(lod(5.0));

  // Strong kiln-fired Ming slate-grey brick vs cool recessed lime-ash mortar contrast
  const coldGrey = vec3(0.145, 0.158, 0.172);
  const warmOchre = vec3(0.225, 0.205, 0.186);
  const darkSoot = vec3(0.105, 0.112, 0.122);
  let brickCol = mix(coldGrey, warmOchre, brickSeed.mul(0.72).add(macroN.mul(0.28)));
  brickCol = mix(brickCol, darkSoot, smoothstep(0.66, 0.90, macroN).mul(0.36));
  brickCol = brickCol.mul(float(0.84).add(gritN.mul(0.30))).mul(float(1.0).sub(microCrack.mul(0.22)));

  const mortarCol = vec3(0.33, 0.34, 0.36).mul(float(0.90).add(gritN.mul(0.18)));
  let col = mix(brickCol, mortarCol, mortar);
  // Real geometric curvature wear along chamfered masonry corners & parapet coping
  const edgeWear = smoothstep(0.08, 0.52, abs(curv));
  col = mix(col, vec3(0.46, 0.45, 0.43), edgeWear.mul(0.55));

  // Alkali frost efflorescence blooms along mortar seams & porous lower walls
  const frostBloom = smoothstep(0.42, 0.78, lutFbm(positionWorld.mul(1.15).add(phaseVec), 2).mul(0.5).add(0.5))
    .mul(max(mortar.mul(0.9), smoothstep(0.3, 0.9, float(1.0).sub(macroN)).mul(0.45)))
    .mul(efflAmt);
  col = mix(col, vec3(0.56, 0.59, 0.62), frostBloom.mul(0.42));

  // 0-60cm basal meltwater & capillary darkening
  const wickNoise = lutFbm(positionWorld.mul(vec3(2.8, 1.8, 2.8)).add(phaseVec), 2).mul(0.065);
  const basalMask = float(1.0)
    .sub(smoothstep(0.0, float(basalH), max(float(0.0), ctx.heightAboveSupport.add(wickNoise))))
    .mul(max(float(0.42), ctx.wetnessSplash.mul(0.95).add(ctx.creviceAccum.mul(0.35))));
  col = col.mul(float(1.0).sub(basalMask.mul(0.28)));

  // Windward Northwest snow lodging + crisp snow caps on upward ledges/copings/merlons gated by (1 - overheadShelter)
  const windFace = sat(dot(nW, windVec).mul(0.85).add(0.15));
  const upLedge = smoothstep(0.70, 0.88, nW.y).mul(0.86);
  const mortarSnow = mortar.mul(smoothstep(0.12, 0.65, windFace.add(nW.y.mul(0.5)))).mul(0.65);
  const snowRaw = max(upLedge, smoothstep(0.42, 0.78, nW.y).mul(smoothstep(0.26, 0.64, macroN))).add(mortarSnow.mul(0.32));
  const snowMask = sat(snowRaw.mul(snowAmt)).mul(ctx.openSky);
  const sssWrap = sat(dot(nW, sunVec).mul(0.5).add(0.5));
  const snowCol = mix(vec3(0.46, 0.58, 0.74), vec3(0.70, 0.76, 0.84), sssWrap);
  col = mix(col, snowCol, snowMask);

  const brickBaseRough = mix(float(0.48), float(0.72), brickSeed.mul(0.68).add(gritN.mul(0.32)));
  const brickRough = mix(brickBaseRough, float(0.95), max(mortar, edgeWear.mul(0.80)));
  const wetRough = mix(brickRough, float(0.24), basalMask.mul(0.76));
  const rough = clamp(mix(wetRough, float(0.58), snowMask.mul(0.85)), 0.18, 0.98);
  const metal = float(0.0);

  const height = float(0.0065)
    .mul(float(1.0).sub(mortar))
    .add(brickSeed.mul(0.0018))
    .add(gritN.mul(0.0014))
    .sub(microCrack.mul(0.0022))
    .sub(curv.mul(0.0001))
    .add(snowMask.mul(0.0045));

  const varied = applyInstanceVariation(col, rough, ctx, opts);
  const coupled = applyContactAndBounce(varied.color, nW, metal, ctx, opts);

  const mat = new MeshStandardNodeMaterial({ color: new THREE.Color(0x635d54) });
  mat.name = opts.name ?? 'photoreal-ornate/ming-fortress-brick';
  mat.colorNode = coupled.pureAlbedo;
  mat.emissiveNode = coupled.bounceIrradiance;
  mat.roughnessNode = varied.rough;
  mat.metalnessNode = metal;
  mat.aoNode = max(coupled.aoLuma, float(0.54));
  mat.normalNode = composeFinalNormalView(height, 1.0, contactMode, ctx);
  mat.userData.albedoNode = coupled.pureAlbedo;
  mat.userData.roughnessNode = varied.rough;
  mat.userData.normalNode = mat.normalNode;
  mat.userData.normalWrites = 1;
  mat.userData.contactMode = contactMode;
  return mat;
}

/**
 * 2. Glazed Snow Roof Tiles (`'grey-clay' | 'green-glazed'`):
 * Cylindrical barrel rib micro-normals, overlap drip courses, directional snow packed in tile troughs
 * gated by `(1 - overheadShelter)`, and icy glazed clearcoat modulation.
 */
export function createGlazedSnowRoofTileMaterial(
  opts: GlazedSnowRoofTileOptions = {},
): MeshPhysicalNodeMaterial {
  const variant: GlazedRoofTileVariant = opts.variant ?? 'grey-clay';
  const contactMode: ContactCouplingMode = opts.contactMode ?? 'weathered-rest';
  const snowAmt = opts.snowAmount ?? 1.0;
  const ribFreq = opts.ribFreq ?? 3.2;
  const courseFreq = opts.courseFreq ?? 2.4;

  const isGreen = variant === 'green-glazed';
  const fallbackAlb: readonly [number, number, number] = isGreen ? [0.06, 0.16, 0.11] : [0.11, 0.12, 0.13];
  const ctx = resolveCoupling(opts, 0.30, fallbackAlb);
  const windVec = normTuple(opts.windDir, [-0.68, 0.24, -0.69]);
  const sunVec = normTuple(opts.sunDir, [-0.58, 0.52, 0.62]);

  const nW = safeNorm3(normalWorld);
  const phaseVec = vec3(ctx.phaseSeed.mul(4.1), ctx.phaseSeed.mul(2.3), ctx.phaseSeed.mul(6.7));

  const spTile = positionWorld.mul(vec3(ribFreq, courseFreq, courseFreq));
  const ribArg = mix(spTile.x, spTile.z, smoothstep(0.45, 0.55, abs(nW.z)));
  const courseArg = mix(spTile.z, spTile.x, smoothstep(0.45, 0.55, abs(nW.z))).add(spTile.y.mul(0.65));

  const ribFrac = fract(ribArg);
  // 0 = valley trough, 1 = cylindrical barrel ridge
  const ribProfile = pow(max(float(0.0), sin(ribFrac.mul(Math.PI))), float(0.72));
  const overlapFrac = fract(courseArg);
  const dripStep = smoothstep(0.0, 0.12, overlapFrac);
  const troughMask = float(1.0).sub(smoothstep(0.18, 0.72, ribProfile));

  const macroN = lutFbm(positionWorld.mul(0.55).add(phaseVec), 3).mul(0.5).add(0.5);
  const fineN = lutFbm(positionWorld.mul(8.5).add(phaseVec), 2).mul(0.5).add(0.5);

  const baseTile = isGreen
    ? mix(vec3(0.042, 0.118, 0.082), vec3(0.088, 0.215, 0.142), macroN.mul(0.65).add(ribProfile.mul(0.35)))
    : mix(vec3(0.075, 0.082, 0.090), vec3(0.142, 0.148, 0.156), macroN.mul(0.55).add(ribProfile.mul(0.45)));
  let col = baseTile.mul(float(0.82).add(dripStep.mul(0.18)).add(fineN.mul(0.10)));

  // Lush snow blankets (68%-82% slope coverage) with dark barrel-tile ridge ribs peeking cleanly through
  const upFace = isGreen ? smoothstep(0.42, 0.74, nW.y) : smoothstep(0.26, 0.58, nW.y);
  const windBias = sat(dot(nW, windVec).mul(0.45).add(0.55));
  const roofCover = isGreen
    ? troughMask.mul(0.52).add(macroN.mul(0.34))
    : mix(float(0.68), float(0.96), macroN).add(troughMask.mul(0.30)).sub(smoothstep(0.76, 0.96, ribProfile).mul(0.34));
  const snowMask = sat(
    upFace.mul(roofCover).mul(float(0.75).add(windBias.mul(0.25))).mul(snowAmt),
  ).mul(ctx.openSky);
  const frostEdge = smoothstep(0.08, 0.35, snowMask.mul(1.25).add(troughMask.mul(0.25)))
    .mul(float(1.0).sub(snowMask))
    .mul(ctx.openSky);

  const sssWrap = sat(dot(nW, sunVec).mul(0.5).add(0.5));
  const snowCol = mix(vec3(0.46, 0.58, 0.74), vec3(0.70, 0.76, 0.84), sssWrap);
  col = mix(col, vec3(0.56, 0.66, 0.78), frostEdge.mul(0.42));
  col = mix(col, snowCol, snowMask);

  const tileRough = isGreen
    ? mix(float(0.18), float(0.42), fineN.mul(0.6).add(float(1.0).sub(ribProfile).mul(0.4)))
    : mix(float(0.58), float(0.84), fineN.mul(0.7).add(troughMask.mul(0.3)));
  const rough = clamp(mix(tileRough, float(0.58), snowMask.mul(0.82)), 0.12, 0.96);
  const clearcoatVal = isGreen
    ? mix(float(0.86), float(0.14), snowMask)
    : mix(float(0.32), float(0.10), snowMask);
  const clearcoatRough = clamp(mix(isGreen ? float(0.16) : float(0.34), float(0.62), snowMask), 0.10, 0.88);
  const metal = float(0.0);

  const ribH = ribProfile.mul(0.022).mul(lod(ribFreq * 2.2));
  const stepH = dripStep.mul(0.008).mul(lod(courseFreq * 2.0));
  const snowH = snowMask.mul(mix(float(0.014), float(0.006), ribProfile));
  const height = mix(ribH.add(stepH).add(fineN.mul(0.0018)), ribH.mul(0.35).add(snowH), snowMask);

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
  mat.aoNode = coupled.aoLuma;
  mat.normalNode = composeFinalNormalView(height, 1.0, contactMode, ctx);
  mat.userData.albedoNode = coupled.pureAlbedo;
  mat.userData.roughnessNode = varied.rough;
  mat.userData.normalNode = mat.normalNode;
  mat.userData.normalWrites = 1;
  mat.userData.contactMode = contactMode;
  return mat;
}

/**
 * 3. Weathered Polychrome Ming Timber (`'crimson-pillar' | 'xuanzi-beam' | 'aged-plank'`):
 * Desaturated historical Ming mineral pigments, flaking paint revealing wood grain underneath,
 * moisture-darkened column bases (`0-55cm` via `heightAboveSupport`), and shelter-gated frost.
 */
export function createWeatheredPolychromeTimberMaterial(
  opts: WeatheredPolychromeTimberOptions = {},
): MeshStandardNodeMaterial {
  const variant: PolychromeTimberVariant = opts.variant ?? 'crimson-pillar';
  const contactMode: ContactCouplingMode = opts.contactMode ?? 'weathered-rest';
  const basalH = opts.basalWetnessHeight ?? 0.55;
  const flakeAmt = opts.flakeAmount ?? 0.52;
  const snowAmt = opts.snowAmount ?? 0.65;

  const fallbackRgb: readonly [number, number, number] =
    variant === 'crimson-pillar'
      ? [0.24, 0.06, 0.05]
      : variant === 'xuanzi-beam'
        ? [0.09, 0.16, 0.18]
        : [0.16, 0.13, 0.10];

  const ctx = resolveCoupling(opts, basalH, fallbackRgb);
  const nW = safeNorm3(normalWorld);
  const curv = surfaceCurvature();
  const phaseVec = vec3(ctx.phaseSeed.mul(3.7), ctx.phaseSeed.mul(6.1), ctx.phaseSeed.mul(4.9));

  // Anisotropic stretched wood fiber coordinates (vertical for pillars, horizontal for beams/planks)
  const grainScale =
    variant === 'crimson-pillar' ? vec3(18.0, 2.2, 18.0) : vec3(2.4, 16.0, 16.0);
  const grainN = lutFbm(positionWorld.mul(grainScale).add(phaseVec), 3).mul(0.5).add(0.5);
  const fineGrain = lutFbm(positionWorld.mul(grainScale.mul(2.1)).add(phaseVec), 2).mul(0.5).add(0.5);
  const macroN = lutFbm(positionWorld.mul(0.85).add(phaseVec), 2).mul(0.5).add(0.5);
  const flakeCell = lutCellEdge(positionWorld.mul(5.2).add(phaseVec));

  const woodCol = mix(vec3(0.088, 0.068, 0.052), vec3(0.195, 0.152, 0.112), grainN.mul(0.7).add(fineGrain.mul(0.3)));

  let paintCol: V3;
  let paintRoughBase: F;
  if (variant === 'crimson-pillar') {
    paintCol = mix(vec3(0.18, 0.036, 0.028), vec3(0.31, 0.072, 0.052), macroN.mul(0.6).add(grainN.mul(0.4)));
    paintRoughBase = float(0.48);
  } else if (variant === 'xuanzi-beam') {
    const bandCoord = fract(positionWorld.mul(vec3(1.15, 2.1, 1.15)).x.add(positionWorld.mul(1.15).z));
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
    paintCol = mix(vec3(0.11, 0.095, 0.082), vec3(0.21, 0.175, 0.145), grainN.mul(0.65).add(macroN.mul(0.35)));
    paintRoughBase = float(0.76);
  }

  // Flaking historical pigment mask concentrated on macro patches, crack borders, and convex edges
  const peelDrive = smoothstep(0.36, 0.72, macroN.mul(0.75).add(float(1.0).sub(smoothstep(0.0, 0.14, flakeCell)).mul(0.45)))
    .add(smoothstep(0.4, 3.2, curv).mul(0.35));
  const flakeMask = variant === 'aged-plank' ? float(0.0) : sat(peelDrive.mul(flakeAmt));
  let col = mix(paintCol, woodCol, flakeMask);

  // Moisture-darkened column bases (0-55cm via heightAboveSupport)
  const dampMask = float(1.0)
    .sub(smoothstep(0.0, float(basalH), max(float(0.0), ctx.heightAboveSupport)))
    .mul(max(float(0.36), ctx.wetnessSplash.mul(0.95).add(ctx.creviceAccum.mul(0.35))));
  col = col.mul(float(1.0).sub(dampMask.mul(0.44)));

  // Light shelter-gated frost/snow dust on upward exposed faces
  const upFrost = smoothstep(0.48, 0.88, nW.y).mul(smoothstep(0.32, 0.76, macroN)).mul(snowAmt).mul(ctx.openSky);
  col = mix(col, vec3(0.68, 0.74, 0.82), upFrost.mul(0.72));

  const roughBase = mix(paintRoughBase, float(0.84), flakeMask);
  const roughDamp = mix(roughBase, float(0.28), dampMask.mul(0.72));
  const rough = clamp(mix(roughDamp, float(0.64), upFrost.mul(0.6)), 0.22, 0.96);
  const metal = float(0.0);

  const height = grainN
    .mul(0.0045)
    .add(fineGrain.mul(0.0022))
    .add(float(1.0).sub(flakeMask).mul(0.0038))
    .add(upFrost.mul(0.003));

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
  mat.aoNode = coupled.aoLuma;
  mat.normalNode = composeFinalNormalView(height, 1.0, contactMode, ctx);
  mat.userData.albedoNode = coupled.pureAlbedo;
  mat.userData.roughnessNode = varied.rough;
  mat.userData.normalNode = mat.normalNode;
  mat.userData.normalWrites = 1;
  mat.userData.contactMode = contactMode;
  return mat;
}

/**
 * 4. Carved Northern Bluestone (`青石`):
 * Chiseled mineral grain, Worley pitting, snow-packed crevices gated by `(1 - overheadShelter)`,
 * and subtle foot-polished sheen along exposed horizontal step faces.
 */
export function createCarvedBluestoneMaterial(
  opts: CarvedBluestoneOptions = {},
): MeshStandardNodeMaterial {
  const contactMode: ContactCouplingMode = opts.contactMode ?? 'weathered-rest';
  const footPolish = opts.footPolish ?? 0.62;
  const blockFreq = opts.blockFreq ?? 0.85;
  const snowAmt = opts.snowAmount ?? 0.85;

  const ctx = resolveCoupling(opts, 0.42, [0.22, 0.24, 0.26]);
  const sunVec = normTuple(opts.sunDir, [-0.58, 0.52, 0.62]);
  const nW = safeNorm3(normalWorld);
  const curv = surfaceCurvature();
  const phaseVec = vec3(ctx.phaseSeed.mul(5.9), ctx.phaseSeed.mul(2.7), ctx.phaseSeed.mul(8.3));

  const macroN = lutFbm(positionWorld.mul(0.65).add(phaseVec), 3).mul(0.5).add(0.5);
  const chiselN = lutFbm(positionWorld.mul(11.5).add(phaseVec), 2).mul(0.5).add(0.5);
  const pitDist = lutCellDist(positionWorld.mul(14.0).add(phaseVec));
  const pitMask = float(1.0).sub(smoothstep(0.0, 0.24, pitDist)).mul(lod(12.0));
  const seamEdge = lutCellEdge(positionWorld.mul(blockFreq).add(phaseVec));
  const seamMask = float(1.0).sub(smoothstep(0.0, 0.042, seamEdge)).mul(lod(blockFreq * 2.5));

  // Aligned running-bond Ming bluestone flagstone courses (strong directional anisotropy >= 0.75)
  const spCourse = positionWorld.mul(vec3(blockFreq * 1.15, blockFreq * 2.2, blockFreq * 0.72));
  const cRow = mix(spCourse.z, spCourse.y, smoothstep(0.45, 0.55, abs(nW.z).add(abs(nW.x))));
  const cCol = mix(spCourse.x, spCourse.z, smoothstep(0.45, 0.55, abs(nW.x)));
  const rIdx = floor(cRow);
  const rFrac = fract(cRow);
  const cFrac = fract(cCol.add(fract(rIdx.mul(0.5)).mul(0.5)));
  const courseLod = lod(blockFreq * 2.6);
  const ashlarH = float(1.0).sub(smoothstep(0.025, 0.075, min(rFrac, float(1.0).sub(rFrac)))).mul(courseLod);
  const ashlarV = float(1.0).sub(smoothstep(0.020, 0.058, min(cFrac, float(1.0).sub(cFrac)))).mul(courseLod);
  const ashlarJoint = max(ashlarH, ashlarV);
  const tileSeed = fract(sin(rIdx.mul(17.13).add(floor(cCol).mul(61.71))).mul(43758.5453));

  const baseDark = vec3(0.115, 0.128, 0.145);
  const baseMid = vec3(0.225, 0.242, 0.264);
  let col = mix(baseDark, baseMid, macroN.mul(0.45).add(tileSeed.mul(0.35)).add(chiselN.mul(0.20)));
  col = col
    .mul(float(1.0).sub(pitMask.mul(0.24)))
    .mul(float(1.0).sub(max(seamMask.mul(0.30), ashlarJoint.mul(0.48))));

  // Snow-packed crevices, concave joints & crisp coping snow caps on upward bluestone faces
  const upFace = smoothstep(0.45, 0.85, nW.y);
  const copingCap = smoothstep(0.70, 0.88, nW.y).mul(0.78);
  const cav = max(ctx.creviceAccum, sat(curv.negate().mul(0.18)));
  const snowMask = sat(
    max(
      max(max(seamMask.mul(0.65), ashlarJoint.mul(0.88)), cav.mul(0.75)),
      copingCap.mul(smoothstep(0.22, 0.62, macroN).mul(0.55).add(0.45)),
    )
      .mul(smoothstep(-0.05, 0.45, nW.y))
      .mul(snowAmt),
  ).mul(ctx.openSky);
  const sssWrap = sat(dot(nW, sunVec).mul(0.5).add(0.5));
  const snowCol = mix(vec3(0.46, 0.58, 0.74), vec3(0.70, 0.76, 0.84), sssWrap);
  col = mix(col, snowCol, snowMask);

  // Subtle foot-polished sheen along exposed horizontal step faces (snow-free tread center)
  const polishedMask = upFace
    .mul(float(1.0).sub(snowMask))
    .mul(float(1.0).sub(max(seamMask, ashlarJoint)))
    .mul(smoothstep(0.25, 0.72, macroN))
    .mul(footPolish);
  col = mix(col, col.mul(1.10), polishedMask.mul(0.35));

  // Basal meltwater darkening
  const wetMask = ctx.capillaryWetness.mul(0.75);
  col = col.mul(float(1.0).sub(wetMask.mul(0.32)));

  const stoneRough = mix(float(0.60), float(0.88), chiselN.mul(0.5).add(ashlarJoint.mul(0.3)).add(pitMask.mul(0.2)));
  const polRough = mix(stoneRough, float(0.30), polishedMask);
  const wetRough = mix(polRough, float(0.22), wetMask.mul(0.65));
  const rough = clamp(mix(wetRough, float(0.60), snowMask.mul(0.82)), 0.16, 0.96);
  const metal = float(0.0);

  const height = float(0.011)
    .mul(float(1.0).sub(max(seamMask.mul(0.5), ashlarJoint)))
    .add(tileSeed.mul(0.0025))
    .add(chiselN.mul(0.0036))
    .sub(pitMask.mul(0.0040))
    .add(snowMask.mul(0.006));

  const varied = applyInstanceVariation(col, rough, ctx, opts);
  const coupled = applyContactAndBounce(varied.color, nW, metal, ctx, opts);

  const mat = new MeshStandardNodeMaterial({ color: new THREE.Color(0x565d65) });
  mat.name = opts.name ?? 'photoreal-ornate/ming-carved-bluestone';
  mat.colorNode = coupled.pureAlbedo;
  mat.emissiveNode = coupled.bounceIrradiance;
  mat.roughnessNode = varied.rough;
  mat.metalnessNode = metal;
  mat.aoNode = coupled.aoLuma;
  mat.normalNode = composeFinalNormalView(height, 1.0, contactMode, ctx);
  mat.userData.albedoNode = coupled.pureAlbedo;
  mat.userData.roughnessNode = varied.rough;
  mat.userData.normalNode = mat.normalNode;
  mat.userData.normalWrites = 1;
  mat.userData.contactMode = contactMode;
  return mat;
}

/**
 * 5. Wind-Sculpted Snow Ground:
 * Anisotropic sastrugi ripples, Karis-safe LOD-faded crystalline micro-sparkle glint,
 * cool sky shadow wrap / subsurface scatter tint, and D65-calibrated lit snow albedo (`<= 0.85`).
 */
export function createWindSculptedSnowGroundMaterial(
  opts: WindSculptedSnowGroundOptions = {},
): MeshStandardNodeMaterial {
  const contactMode: ContactCouplingMode = opts.contactMode ?? 'organic-grow';
  const rippleFreq = opts.rippleFreq ?? 0.42;
  const glintStrength = opts.glintStrength ?? 0.38;

  const ctx = resolveCoupling(opts, 0.30, [0.70, 0.74, 0.80]);
  const windVec = normTuple(opts.windDir, [-0.68, 0.24, -0.69]);
  const sunVec = normTuple(opts.sunDir, [-0.58, 0.52, 0.62]);

  const nW = safeNorm3(normalWorld);
  const phaseVec = vec3(ctx.phaseSeed.mul(3.1), ctx.phaseSeed.mul(1.9), ctx.phaseSeed.mul(5.7));

  // Wind-aligned anisotropic sastrugi ripples
  const spW = positionWorld.mul(rippleFreq).add(phaseVec);
  const alongW = dot(spW, windVec);
  const perpW = spW.sub(windVec.mul(alongW));
  const rippleCoord = perpW.mul(2.35).add(windVec.mul(alongW.mul(0.55)));
  const sastrugi = lutFbm(rippleCoord, 3).mul(0.5).add(0.5);
  const microGrain = lutFbm(positionWorld.mul(9.5).add(phaseVec), 2).mul(0.5).add(0.5);

  // Subtle crystalline micro-sparkle glint (strictly LOD-faded & Karis-safe amplitude <= 0.45)
  const crystalEdge = lutCellEdge(positionWorld.mul(14.5).add(phaseVec));
  const viewDir = safeNorm3(cameraPosition.sub(positionWorld));
  const halfVec = safeNorm3(viewDir.add(sunVec));
  const ndh = sat(dot(nW, halfVec));
  const glint = smoothstep(0.11, 0.015, crystalEdge)
    .mul(pow(ndh, float(12.0)).mul(0.75).add(0.25))
    .mul(lod(16.0))
    .mul(glintStrength);

  // Cool sky shadow wrap / subsurface scatter tint with D65-honest lit albedo <= 0.85
  const sssWrap = sat(dot(nW, sunVec).mul(0.52).add(0.48));
  const troughShade = smoothstep(0.24, 0.76, sastrugi);
  const crustMask = smoothstep(0.32, 0.70, sastrugi.mul(0.72).add(microGrain.mul(0.28)));
  const shadowMix = sat(
    float(1.0).sub(sssWrap).mul(0.56).add(float(1.0).sub(troughShade).mul(0.34)).add(ctx.overheadShelter.mul(0.22)),
  );
  const snowLit = vec3(0.62, 0.69, 0.78);
  const snowShadow = vec3(0.30, 0.48, 0.72);
  let col = mix(snowLit, snowShadow, shadowMix.mul(0.62)).mul(float(0.95).add(microGrain.mul(0.08)));
  col = col.add(vec3(0.72, 0.82, 0.94).mul(glint.mul(0.42)));

  // Distinct wind-glazed snow crust ridges (~0.32) vs soft powdery troughs (~0.88) for IQR > 0.12
  const rough = clamp(
    mix(float(0.88), float(0.32), crustMask).sub(glint.mul(0.16)),
    0.26,
    0.92,
  );
  const metal = float(0.0);
  const height = sastrugi.mul(0.020).add(microGrain.mul(0.003));

  const varied = applyInstanceVariation(col, rough, ctx, opts);
  const coupled = applyContactAndBounce(varied.color, nW, metal, ctx, {
    ...opts,
    groundBounceStrength: opts.groundBounceStrength ?? 0.18,
    contactAoStrength: opts.contactAoStrength ?? 1.35,
  });

  const mat = new MeshStandardNodeMaterial({ color: new THREE.Color(0xc4cdd8) });
  mat.name = opts.name ?? 'photoreal-ornate/ming-wind-sculpted-snow';
  mat.colorNode = coupled.pureAlbedo;
  mat.emissiveNode = coupled.bounceIrradiance;
  mat.roughnessNode = varied.rough;
  mat.metalnessNode = metal;
  mat.aoNode = coupled.aoLuma;
  mat.normalNode = composeFinalNormalView(height, 1.0, contactMode, ctx);
  mat.userData.albedoNode = coupled.pureAlbedo;
  mat.userData.roughnessNode = varied.rough;
  mat.userData.normalNode = mat.normalNode;
  mat.userData.normalWrites = 1;
  mat.userData.contactMode = contactMode;
  return mat;
}

/**
 * 6. Frozen Moat Ice:
 * Deep dark slate-teal sub-ice absorption, parallax layered frost fracture lines,
 * wind-dusted snow patches gated by `(1 - overheadShelter)`, and crisp Fresnel reflection.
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

  const spIce = positionWorld.mul(0.48).add(phaseVec);
  const surfaceCrackEdge = lutCellEdge(positionWorld.mul(0.95).add(phaseVec));
  const surfaceCrack = float(1.0).sub(smoothstep(0.0, 0.032, surfaceCrackEdge)).mul(lod(3.2));

  // Sub-ice parallax fracture plane shifted smoothly by view tangent
  const deepShift = viewDir.mul(vec3(-0.18, 0.0, -0.18));
  const deepCrackEdge = lutCellEdge(positionWorld.mul(0.62).add(deepShift).add(phaseVec));
  const deepCrack = float(1.0).sub(smoothstep(0.0, 0.055, deepCrackEdge)).mul(lod(2.5));

  const thicknessN = lutFbm(spIce, 3).mul(0.5).add(0.5);
  const frostMicro = lutFbm(positionWorld.mul(7.2).add(phaseVec), 2).mul(0.5).add(0.5);

  const deepAbsorb = vec3(0.018, 0.058, 0.078);
  const midTeal = vec3(0.048, 0.128, 0.162);
  let iceCol = mix(deepAbsorb, midTeal, thicknessN.mul(0.65).add(frostMicro.mul(0.2)));
  iceCol = mix(iceCol, vec3(0.19, 0.34, 0.42), deepCrack.mul(0.55 * crackStrength));
  iceCol = mix(iceCol, vec3(0.58, 0.69, 0.78), surfaceCrack.mul(0.75 * crackStrength));

  // Crisp Fresnel icy sky reflection modulation
  const fresnel = pow(max(float(0.0), float(1.0).sub(max(dot(nW, viewDir), float(0.0)))), float(4.0));
  iceCol = iceCol.add(vec3(0.32, 0.46, 0.62).mul(fresnel.mul(0.32)));

  // Subtle wind-swept snow streaks over deep jade-teal frozen moat ice (avoid zebra spots from aerial view)
  const dustNoise = lutFbm(positionWorld.mul(vec3(0.08, 0.5, 0.42)).add(phaseVec), 3).mul(0.5).add(0.5);
  const snowMask = sat(
    smoothstep(0.54, 0.88, dustNoise).mul(snowDustAmt * 1.15),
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
  mat.userData.normalWrites = 1;
  mat.userData.contactMode = contactMode;
  return mat;
}

/**
 * 7. Warm Lantern Paper & Brazier Charcoal Embers (`'lantern-paper' | 'brazier-embers'`):
 * `2200K` oiled mulberry paper warmth with bamboo ribs or pulsing incandescent charcoal bed
 * driven by shared `timeUniform` (e.g. `WinterAtmospherePool.windTimeUniform`).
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
    // 2200K warm candlelight core transmitted through oiled mulberry paper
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
    const charcoalCol = mix(vec3(0.032, 0.028, 0.026), vec3(0.11, 0.098, 0.092), ashN);
    baseCol = charcoalCol;
    const emberHue = mix(vec3(0.95, 0.18, 0.02), vec3(1.0, 0.62, 0.16), crackGlow);
    emissiveCol = emberHue.mul(crackGlow).mul(pulse).mul(emissiveIntensity);
    rough = clamp(mix(float(0.86), float(0.97), ashN), 0.72, 0.99);
    height = smoothstep(0.0, 0.22, chunkEdge).mul(0.014).add(ashN.mul(0.003));
  }

  const metal = float(0.0);
  const varied = applyInstanceVariation(baseCol, rough, ctx, opts);
  const coupled = applyContactAndBounce(varied.color, nW, metal, ctx, opts);

  const mat = new MeshStandardNodeMaterial({
    color: new THREE.Color(isLantern ? 0xd99b52 : 0x261f1c),
  });
  mat.name = opts.name ?? `photoreal-ornate/ming-${variant}`;
  mat.colorNode = coupled.pureAlbedo;
  mat.emissiveNode = emissiveCol.add(coupled.bounceIrradiance);
  mat.roughnessNode = varied.rough;
  mat.metalnessNode = metal;
  mat.aoNode = coupled.aoLuma;
  mat.normalNode = composeFinalNormalView(height, 1.0, contactMode, ctx);
  mat.userData.albedoNode = coupled.pureAlbedo;
  mat.userData.roughnessNode = varied.rough;
  mat.userData.normalNode = mat.normalNode;
  mat.userData.normalWrites = 1;
  mat.userData.contactMode = contactMode;
  mat.userData.timeUniform = timeUniform;
  return mat;
}

/**
 * 8. Unified Multi-Part Ming Fortress Compound Material (`aPartMeta`):
 * Reads per-vertex `aPartMeta = vec4(partId, intraOcc, windWeight, snowBias)`, `aAutoOcc`, and
 * `aInstanceVar` to shade all 16 Ming architectural & prop classes in a single draw call per module
 * while keeping WebGL2 texture samplers minimal (`<= 3` extra maps), `normalWrites === 1`,
 * zero hardcoded world XYZ literals, and zero static displacement at `timeUniform === 0`.
 *
 * Part IDs:
 *   0 fortress_brick     1 bluestone        2 roof_grey_tile   3 roof_green_glazed
 *   4 timber_crimson     5 timber_xuanzi    6 timber_plank     7 lattice_door
 *   8 cast_iron          9 bronze_gold     10 lantern_paper   11 brazier_embers
 *  12 pine_bark         13 pine_needles    14 banner_cloth    15 plaque_tablet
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
  const sunVec = normTuple(opts.sunDir, [-0.58, 0.52, 0.62]);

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

  const nW = safeNorm3(normalWorld);
  const curv = surfaceCurvature();
  const phaseVec = vec3(ctx.phaseSeed.mul(5.1), ctx.phaseSeed.mul(2.9), ctx.phaseSeed.mul(7.3));

  const macroN = lutFbm(positionWorld.mul(0.45).add(phaseVec), 3).mul(0.5).add(0.5);
  const midN = lutFbm(positionWorld.mul(2.4).add(phaseVec), 2).mul(0.5).add(0.5);
  const fineN = lutFbm(positionWorld.mul(9.2).add(phaseVec), 2).mul(0.5).add(0.5);
  const edgeCell = lutCellEdge(positionWorld.mul(3.4).add(phaseVec));
  const crackMask = float(1.0).sub(smoothstep(0.0, 0.055, edgeCell)).mul(lod(6.0));

  // Running-bond brick courses (part 0) & flagstone ribs (part 1)
  const spBrick = positionWorld.mul(vec3(2.25, 8.2, 2.25));
  const bHoriz = mix(spBrick.x, spBrick.z, smoothstep(0.45, 0.55, abs(nW.x)));
  const bRow = floor(spBrick.y);
  const bRowF = fract(spBrick.y);
  const bColF = fract(bHoriz.add(fract(bRow.mul(0.5)).mul(0.5)));
  const bMortar = max(
    float(1.0).sub(smoothstep(0.06, 0.14, min(bRowF, float(1.0).sub(bRowF)))),
    float(1.0).sub(smoothstep(0.028, 0.068, min(bColF, float(1.0).sub(bColF)))),
  ).mul(lod(5.2));
  const bSeed = fract(sin(bRow.mul(12.9898).add(floor(bHoriz).mul(78.233))).mul(43758.5453));

  const brickCol = mix(
    mix(vec3(0.145, 0.148, 0.142), vec3(0.265, 0.222, 0.175), bSeed.mul(0.68).add(macroN.mul(0.32))),
    vec3(0.285, 0.278, 0.262),
    bMortar,
  ).mul(float(0.84).add(fineN.mul(0.28)));

  // Bluestone (part 1) with strong ashlar course directionality
  const stoneCourse = mix(
    float(1.0).sub(smoothstep(0.025, 0.072, min(fract(positionWorld.z.mul(0.95)), float(1.0).sub(fract(positionWorld.z.mul(0.95)))))),
    float(1.0).sub(smoothstep(0.025, 0.072, min(fract(positionWorld.x.mul(0.95)), float(1.0).sub(fract(positionWorld.x.mul(0.95)))))),
    smoothstep(0.45, 0.55, abs(nW.z)),
  ).mul(lod(3.2));
  const stoneCol = mix(vec3(0.135, 0.148, 0.165), vec3(0.255, 0.268, 0.285), macroN.mul(0.6).add(midN.mul(0.4)))
    .mul(float(1.0).sub(stoneCourse.mul(0.42)))
    .mul(float(0.90).add(fineN.mul(0.20)));

  // Curved cylindrical barrel roof tiles (parts 2 & 3)
  const ribCoord = mix(positionWorld.x, positionWorld.z, smoothstep(0.45, 0.55, abs(nW.z))).mul(3.4);
  const ribProf = pow(max(float(0.0), sin(fract(ribCoord).mul(Math.PI))), float(0.72));
  const troughMask = float(1.0).sub(smoothstep(0.18, 0.70, ribProf));
  const roofGreyCol = mix(vec3(0.135, 0.142, 0.155), vec3(0.23, 0.24, 0.255), macroN.mul(0.55).add(ribProf.mul(0.45)));
  const roofGreenCol = mix(vec3(0.085, 0.205, 0.140), vec3(0.155, 0.315, 0.215), macroN.mul(0.6).add(ribProf.mul(0.4)));

  // Timber & Ming polychrome (parts 4, 5, 6, 7)
  const grainV = lutFbm(positionWorld.mul(vec3(15.0, 2.2, 15.0)).add(phaseVec), 2).mul(0.5).add(0.5);
  const grainH = lutFbm(positionWorld.mul(vec3(2.4, 15.0, 15.0)).add(phaseVec), 2).mul(0.5).add(0.5);
  const rawWood = mix(vec3(0.125, 0.098, 0.074), vec3(0.225, 0.175, 0.130), grainV.mul(0.65).add(grainH.mul(0.35)));
  const peelMask = smoothstep(0.56, 0.84, midN.mul(0.7).add(smoothstep(0.5, 3.0, curv).mul(0.35))).mul(0.42);
  const crimsonCol = mix(
    mix(vec3(0.25, 0.085, 0.070), vec3(0.42, 0.135, 0.095), macroN.mul(0.55).add(grainV.mul(0.45))),
    rawWood,
    peelMask,
  );
  const xBand = fract(positionWorld.x.mul(1.25).add(positionWorld.z.mul(1.25)));
  const xMix = smoothstep(0.30, 0.36, xBand).mul(float(1.0).sub(smoothstep(0.64, 0.70, xBand)));
  const xGold = float(1.0).sub(smoothstep(0.02, 0.055, abs(xBand.sub(0.33)))).add(
    float(1.0).sub(smoothstep(0.02, 0.055, abs(xBand.sub(0.67)))),
  );
  const xuanziCol = mix(
    mix(mix(vec3(0.095, 0.178, 0.305), vec3(0.105, 0.255, 0.172), xMix), vec3(0.44, 0.325, 0.135), sat(xGold).mul(0.85)),
    rawWood,
    peelMask.mul(0.65),
  );
  const plankCol = mix(vec3(0.135, 0.112, 0.088), vec3(0.235, 0.188, 0.145), grainH.mul(0.7).add(macroN.mul(0.3)));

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
  const barkCol = mix(vec3(0.132, 0.112, 0.096), vec3(0.215, 0.182, 0.152), grainV.mul(0.72).add(crackMask.mul(0.28)));
  const needleCol = mix(vec3(0.100, 0.182, 0.108), vec3(0.175, 0.268, 0.155), midN.mul(0.55).add(fineN.mul(0.45)));
  const weave = abs(sin(positionWorld.y.mul(22.0)).mul(sin(positionWorld.x.mul(22.0).add(positionWorld.z.mul(22.0)))));
  const bannerCol = mix(vec3(0.36, 0.052, 0.042), vec3(0.52, 0.088, 0.064), macroN.mul(0.65).add(weave.mul(0.35)));

  // Optional plaque tablet texture sampling (1 sampler)
  const plaqueCol = opts.plaqueTexture
    ? texture(opts.plaqueTexture, uv()).rgb
    : vec3(0.12, 0.16, 0.34);

  // Optional shared masonry trim texture subtle micro-modulation on brick/stone (1-2 samplers total)
  const useTrimAlbedo = Boolean(opts.masonryAlbedoTex);
  const trimAlbSample = opts.masonryAlbedoTex
    ? texture(opts.masonryAlbedoTex, uv()).rgb
    : vec3(1.0, 1.0, 1.0);
  const trimOrmSample = opts.masonryOrmTex
    ? texture(opts.masonryOrmTex, uv())
    : vec3(1.0, 0.72, 0.0);

  let col: V3 = brickCol;
  if (useTrimAlbedo) {
    col = mix(col, col.mul(trimAlbSample.mul(1.85)), float(0.26));
  }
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

  // Base roughness & height by class
  let rough: F = mix(float(0.74), float(0.94), fineN.mul(0.6).add(bMortar.mul(0.4)));
  if (opts.masonryOrmTex) {
    rough = mix(rough, clamp(trimOrmSample.g, 0.25, 0.96), float(0.28));
  }
  rough = mix(rough, mix(float(0.56), float(0.84), fineN), wStone);
  rough = mix(rough, mix(float(0.52), float(0.78), fineN), wRoofGrey);
  rough = mix(rough, mix(float(0.18), float(0.38), fineN), wRoofGreen);
  rough = mix(rough, mix(float(0.46), float(0.78), peelMask), wCrimson);
  rough = mix(rough, mix(float(0.50), float(0.80), peelMask), wXuanzi);
  rough = mix(rough, mix(float(0.66), float(0.88), fineN), wPlank);
  rough = mix(rough, mix(float(0.52), float(0.74), latFrame), wLattice);
  rough = mix(rough, mix(float(0.32), float(0.84), macroN.mul(0.50).add(midN.mul(0.35)).add(fineN.mul(0.15))), wIron);
  rough = mix(rough, mix(float(0.26), float(0.52), fineN.mul(0.65).add(plaqueCarving.mul(0.35))), wBronze);
  rough = mix(rough, float(0.70), wLantern);
  rough = mix(rough, float(0.92), wEmbers);
  rough = mix(rough, mix(float(0.64), float(0.94), grainV.mul(0.60).add(crackMask.mul(0.40))), wBark);
  rough = mix(rough, mix(float(0.46), float(0.88), macroN.mul(0.55).add(midN.mul(0.45))), wNeedles);
  rough = mix(rough, float(0.84), wBanner);
  rough = mix(rough, float(0.44), wPlaque);

  // Basal meltwater darkening (skip emissive/banner/plaque)
  const dampAllowed = float(1.0).sub(sat(wLantern.add(wEmbers).add(wBanner).add(wPlaque).add(wNeedles)));
  const basalMask = float(1.0)
    .sub(smoothstep(0.0, float(basalH), max(float(0.0), ctx.heightAboveSupport)))
    .mul(max(float(0.28), ctx.wetnessSplash.mul(0.92).add(ctx.creviceAccum.mul(0.32))))
    .mul(dampAllowed);
  col = col.mul(float(1.0).sub(basalMask.mul(0.32)));
  rough = mix(rough, float(0.28), basalMask.mul(0.62));

  // Windward Northwest snow accumulation gated by (1 - overheadShelter) + per-part snowBias
  // Strictly mask brick mortar to wBrick and stone courses to wStone so crimson wooden pillars stay smooth wood!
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
  const ironRimSnow = float(0.0);
  const otherUpSnow = float(1.0)
    .sub(sat(wBrick.add(wStone).add(wRoofGrey).add(wRoofGreen).add(wNeedles).add(wIron).add(wLantern).add(wEmbers).add(wPlaque).add(wBanner).add(wCrimson).add(wXuanzi)))
    .mul(smoothstep(0.55, 0.88, nW.y))
    .mul(smoothstep(0.35, 0.75, macroN))
    .mul(0.55);

  const snowAllow = sat(snowBias)
    .mul(float(1.0).sub(sat(wLantern.add(wEmbers).add(wPlaque).add(wBanner))));
  const snowRaw = max(
    max(max(masonrySnow, jointSnow), max(roofGreySnow, roofGreenSnow)),
    max(max(pineSnow, ironRimSnow), otherUpSnow),
  );
  const snowMask = sat(snowRaw.mul(snowAmt).mul(snowAllow)).mul(ctx.openSky);
  // Soft drifted snow collar across flared pine roots (0..34cm)
  const pineRootBlend = wBark
    .mul(float(1.0).sub(smoothstep(0.0, 0.34, ctx.heightAboveSupport)))
    .mul(0.55);
  const sssWrap = sat(dot(nW, sunVec).mul(0.5).add(0.5));
  const snowCol = mix(
    mix(vec3(0.46, 0.57, 0.72), vec3(0.68, 0.74, 0.82), sssWrap),
    vec3(0.48, 0.56, 0.66),
    wNeedles.mul(0.70),
  );
  col = mix(col, snowCol, snowMask);
  col = mix(col, ctx.groundIntrinsicAlbedo, pineRootBlend);
  rough = clamp(mix(rough, float(0.62), max(snowMask.mul(0.82), pineRootBlend)), 0.14, 0.98);
  const wArch = float(1.0).sub(
    sat(
      wIron
        .add(wBronze)
        .add(wBark)
        .add(wNeedles)
        .add(wLantern)
        .add(wEmbers)
        .add(wPlaque)
        .add(wBanner),
    ),
  );
  const edgeWear = smoothstep(0.08, 0.52, abs(curv)).mul(wArch);
  col = mix(col, col.mul(1.08).add(vec3(0.025, 0.024, 0.022)), edgeWear.mul(0.35));
  rough = clamp(mix(rough, float(0.95), edgeWear.mul(0.85)), 0.14, 0.98);

  // Height relief for single `mat.normalNode` write
  const brickH = float(0.014).mul(float(1.0).sub(bMortar)).add(bSeed.mul(0.003)).add(fineN.mul(0.002));
  const tileH = ribProf.mul(0.022).mul(lod(6.2));
  const woodH = grainV.mul(0.004).add(grainH.mul(0.002));
  let height: F = brickH;
  height = mix(height, float(0.009).mul(float(1.0).sub(stoneCourse)).add(fineN.mul(0.003)), wStone);
  height = mix(height, tileH, sat(wRoofGrey.add(wRoofGreen)));
  height = mix(height, woodH, sat(wCrimson.add(wXuanzi).add(wPlank).add(wBark)));
  height = mix(height, latFrame.mul(0.012), wLattice);
  height = mix(height, fineN.mul(0.004), sat(wIron.add(wBronze).add(wBanner)));
  height = mix(height, midN.mul(0.012).add(fineN.mul(0.005)), wNeedles);
  height = height.add(snowMask.mul(0.008));

  // Emissive 2200K warm lantern paper, pulsing brazier embers & warm interior lattice dusk glow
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
  const coupled = applyContactAndBounce(varied.color, nW, metal, ctx, opts, 0.78);
  // Class-aware AO floor: brick/bluestone preserve deep concave contact seams (>= 24%),
  // while dark iron/pine/eaves/roofs stay protected from +90deg relight shadow freeze
  const protectDarkClass = sat(
    wIron.add(wBronze).add(wNeedles).add(wBark).add(wCrimson).add(wXuanzi).add(wRoofGrey).add(wRoofGreen),
  );
  const aoFloor = mix(float(0.28), float(0.86), protectDarkClass);
  const safeIntraOcc = mix(aoFloor, float(1.0), clamp(intraOcc, float(0.0), float(1.0)));
  const effAo = clamp(min(coupled.aoLuma, safeIntraOcc), aoFloor, 1.0);

  const finalNormalNode = composeFinalNormalView(height, 1.0, contactMode, ctx);

  const mat = new MeshStandardNodeMaterial({ color: new THREE.Color(0x6c655c) });
  mat.name = opts.name ?? 'photoreal-ornate/ming-fortress-compound';
  mat.colorNode = coupled.pureAlbedo;
  mat.emissiveNode = lanternEmit.add(emberEmit).add(latticeEmit).add(coupled.bounceIrradiance);
  mat.roughnessNode = varied.rough;
  mat.metalnessNode = metal;
  mat.aoNode = effAo;
  mat.normalNode = finalNormalNode;
  mat.userData.albedoNode = coupled.pureAlbedo;
  mat.userData.roughnessNode = varied.rough;
  mat.userData.normalNode = mat.normalNode;
  mat.userData.normalWrites = 1;
  mat.userData.contactMode = contactMode;
  mat.userData.timeUniform = timeUniform;

  // GPU Vertex Wind for banners (`wBanner`) & hanging corner `铁铎` wind bells (`windWeight > 0`):
  // Strictly ZERO displacement when `timeUniform === 0` so Law/Lens static captures stay bit-exact!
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
 * 9. Yanshan Alpine Snow-vs-Granite Terrain Material (shift-invariant, `normalWrites === 1`):
 * Steep eroded faces (`normalWorld.y < 0.64`) expose stratified dark blue-grey Northern Hebei
 * slate granite with vertical rock fissures, while gentler slopes and ridges hold crisp winter snow.
 */
export function createYanshanAlpineTerrainMaterial(
  opts: MingBastionMaterialBaseOptions = {},
): MeshStandardNodeMaterial {
  const contactMode: ContactCouplingMode = opts.contactMode ?? 'organic-grow';
  const ctx = resolveCoupling(opts, 0.45, [0.46, 0.54, 0.64]);
  const sunVec = normTuple(opts.sunDir, [-0.58, 0.52, 0.62]);
  const windVec = normTuple(opts.windDir, [-0.68, 0.24, -0.69]);
  const nW = safeNorm3(normalWorld);
  const phaseVec = vec3(ctx.phaseSeed.mul(2.3), ctx.phaseSeed.mul(1.7), ctx.phaseSeed.mul(4.1));

  // Stratified sedimentary/slate rock layers + vertical fissure joints
  const strataN = lutFbm(positionWorld.mul(vec3(0.025, 0.14, 0.025)).add(phaseVec), 3).mul(0.5).add(0.5);
  const rockMacro = lutFbm(positionWorld.mul(0.035).add(phaseVec), 3).mul(0.5).add(0.5);
  const fissureEdge = lutCellEdge(positionWorld.mul(vec3(0.08, 0.025, 0.08)).add(phaseVec));
  const fissure = float(1.0).sub(smoothstep(0.0, 0.08, fissureEdge)).mul(lod(2.0));
  const graniteCol = mix(
    vec3(0.058, 0.074, 0.102),
    vec3(0.145, 0.165, 0.195),
    strataN.mul(0.62).add(rockMacro.mul(0.38)),
  ).mul(float(1.0).sub(fissure.mul(0.32)));

  // Slope-driven crisp blue-white alpine snow with wind-scoured sastrugi ripples
  const spW = positionWorld.mul(0.048).add(phaseVec);
  const alongW = dot(spW, windVec);
  const ripple = lutFbm(spW.sub(windVec.mul(alongW)).mul(1.8).add(windVec.mul(alongW.mul(0.55))), 3).mul(0.5).add(0.5);
  const sssWrap = sat(dot(nW, sunVec).mul(0.52).add(0.48));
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
  mat.userData.normalWrites = 1;
  mat.userData.contactMode = contactMode;
  return mat;
}
