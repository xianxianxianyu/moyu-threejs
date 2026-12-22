import * as THREE from 'three';
import {
  MeshPhysicalNodeMaterial,
  MeshStandardNodeMaterial,
  type Node,
  type UniformNode,
} from 'three/webgpu';
import {
  abs,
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
  positionWorld,
  pow,
  sin,
  smoothstep,
  transformDirection,
  uniform,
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

function applyContactAndBounce(
  baseColor: V3,
  worldNormal: V3,
  metalness: F,
  ctx: ResolvedCouplingContext,
  opts: MingBastionMaterialBaseOptions,
): { readonly color: V3; readonly aoLuma: F } {
  const vertexAo = autoContactAoNode();
  const fieldSeamAo = float(1.0).sub(
    ctx.creviceAccum
      .mul(float(1.0).sub(smoothstep(0.0, 0.06, ctx.heightAboveSupport)))
      .mul(0.28),
  );
  const effAo = clamp(min(vertexAo, fieldSeamAo), 0.18, 1.0);
  const coloredAo = computeTwoBodyColoredContactAO(
    effAo,
    baseColor,
    ctx.groundIntrinsicAlbedo,
    opts.contactAoStrength ?? 1.0,
  );

  const aoLuma = clamp(dot(coloredAo, vec3(0.2126, 0.7152, 0.0722)), 0.10, 1.0);
  const aoChroma = clamp(
    coloredAo.div(max(aoLuma, float(0.10))),
    vec3(0.70, 0.70, 0.70),
    vec3(1.38, 1.38, 1.38),
  );

  const bounceAmt = opts.groundBounceStrength ?? 0.42;
  const bounceFacing = clamp(float(0.72).sub(worldNormal.y.mul(0.55)), 0.0, 1.0);
  const bounceFalloff = exp(ctx.heightAboveSupport.negate().mul(1.45));
  const upward = ctx.groundAlbedo
    .mul(bounceFacing)
    .mul(bounceFalloff)
    .mul(ctx.groundBounceLuma)
    .mul(float(1.0).sub(metalness.mul(0.65)))
    .mul(bounceAmt);

  const floorMask = smoothstep(0.45, 0.85, worldNormal.y).mul(
    float(1.0).sub(smoothstep(0.04, 0.24, ctx.heightAboveSupport)),
  );
  const downward = ctx.propDownwardBleed
    .mul(floorMask)
    .mul(float(1.0).sub(metalness.mul(0.55)))
    .mul(bounceAmt * 0.85);

  const bounced = baseColor.mul(aoChroma).add(upward.add(downward).mul(baseColor.add(vec3(0.18, 0.18, 0.18))));
  return { color: bounced, aoLuma };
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
  const courseFreqY = opts.courseFreqY ?? 8.2;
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

  const jointLod = lod(courseFreqY * 0.65);
  const mortarY = float(1.0).sub(smoothstep(0.06, 0.14, min(rowFrac, float(1.0).sub(rowFrac))));
  const mortarX = float(1.0).sub(smoothstep(0.028, 0.065, min(colFrac, float(1.0).sub(colFrac))));
  const mortar = max(mortarY, mortarX).mul(jointLod);

  const brickSeed = fract(sin(rowIdx.mul(12.9898).add(colIdx.mul(78.233))).mul(43758.5453));
  const spMacro = positionWorld.mul(0.32).add(phaseVec);
  const spFine = positionWorld.mul(6.8).add(phaseVec);
  const macroN = lutFbm(spMacro, 3).mul(0.5).add(0.5);
  const gritN = lutFbm(spFine, 2).mul(0.5).add(0.5);
  const crackEdge = lutCellEdge(positionWorld.mul(2.1).add(phaseVec));
  const microCrack = float(1.0).sub(smoothstep(0.0, 0.055, crackEdge)).mul(lod(5.0));

  // Grey-ochre weathered Ming kiln bricks vs paler lime-ash mortar
  const coldGrey = vec3(0.145, 0.148, 0.142);
  const warmOchre = vec3(0.245, 0.212, 0.172);
  const darkSoot = vec3(0.072, 0.070, 0.068);
  let brickCol = mix(coldGrey, warmOchre, brickSeed.mul(0.72).add(macroN.mul(0.28)));
  brickCol = mix(brickCol, darkSoot, smoothstep(0.66, 0.90, macroN).mul(0.38));
  brickCol = brickCol.mul(float(0.84).add(gritN.mul(0.30))).mul(float(1.0).sub(microCrack.mul(0.28)));

  const mortarCol = vec3(0.28, 0.27, 0.25).mul(float(0.88).add(gritN.mul(0.22)));
  let col = mix(brickCol, mortarCol, mortar);

  // Alkali frost efflorescence blooms along mortar seams & porous lower walls
  const frostBloom = smoothstep(0.42, 0.78, lutFbm(positionWorld.mul(1.15).add(phaseVec), 2).mul(0.5).add(0.5))
    .mul(max(mortar.mul(0.9), smoothstep(0.3, 0.9, float(1.0).sub(macroN)).mul(0.45)))
    .mul(efflAmt);
  col = mix(col, vec3(0.56, 0.59, 0.62), frostBloom.mul(0.52));

  // 0-60cm basal meltwater & capillary darkening
  const wickNoise = lutFbm(positionWorld.mul(vec3(2.8, 1.8, 2.8)).add(phaseVec), 2).mul(0.065);
  const basalMask = float(1.0)
    .sub(smoothstep(0.0, float(basalH), max(float(0.0), ctx.heightAboveSupport.add(wickNoise))))
    .mul(max(float(0.42), ctx.wetnessSplash.mul(0.95).add(ctx.creviceAccum.mul(0.35))));
  col = col.mul(float(1.0).sub(basalMask.mul(0.38)));

  // Windward Northwest snow lodging strictly gated by (1 - overheadShelter)
  const windFace = sat(dot(nW, windVec).mul(0.85).add(0.15));
  const upLedge = smoothstep(0.36, 0.80, nW.y);
  const mortarSnow = mortar.mul(smoothstep(0.12, 0.65, windFace.add(nW.y.mul(0.5)))).mul(0.75);
  const snowRaw = max(upLedge.mul(smoothstep(0.28, 0.68, macroN)), mortarSnow)
    .add(windFace.mul(smoothstep(0.48, 0.84, macroN)).mul(0.42));
  const snowMask = sat(snowRaw.mul(snowAmt)).mul(ctx.openSky);
  const sssWrap = sat(dot(nW, sunVec).mul(0.5).add(0.5));
  const snowCol = mix(vec3(0.38, 0.49, 0.66), vec3(0.75, 0.79, 0.84), sssWrap);
  col = mix(col, snowCol, snowMask);

  const brickRough = mix(float(0.78), float(0.95), gritN.mul(0.6).add(mortar.mul(0.4)));
  const wetRough = mix(brickRough, float(0.26), basalMask.mul(0.76));
  const rough = clamp(mix(wetRough, float(0.62), snowMask.mul(0.85)), 0.18, 0.98);
  const metal = float(0.0);

  const height = float(0.018)
    .mul(float(1.0).sub(mortar))
    .add(brickSeed.mul(0.004))
    .add(gritN.mul(0.0032))
    .sub(microCrack.mul(0.006))
    .sub(curv.mul(0.00015))
    .add(snowMask.mul(0.009));

  const coupled = applyContactAndBounce(col, nW, metal, ctx, opts);

  const mat = new MeshStandardNodeMaterial({ color: new THREE.Color(0x635d54) });
  mat.name = opts.name ?? 'photoreal-ornate/ming-fortress-brick';
  mat.colorNode = coupled.color;
  mat.roughnessNode = rough;
  mat.metalnessNode = metal;
  mat.aoNode = coupled.aoLuma;
  mat.normalNode = composeFinalNormalView(height, 1.0, contactMode, ctx);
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

  const sssWrap = sat(dot(nW, sunVec).mul(0.5).add(0.5));
  const snowCol = mix(vec3(0.37, 0.49, 0.67), vec3(0.76, 0.80, 0.85), sssWrap);
  col = mix(col, vec3(0.52, 0.60, 0.70), frostEdge.mul(0.42));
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

  const coupled = applyContactAndBounce(col, nW, metal, ctx, opts);

  const mat = new MeshPhysicalNodeMaterial({
    color: new THREE.Color(isGreen ? 0x26493a : 0x3b4046),
  });
  mat.name = opts.name ?? `photoreal-ornate/ming-roof-tile-${variant}`;
  mat.colorNode = coupled.color;
  mat.roughnessNode = rough;
  mat.metalnessNode = metal;
  mat.clearcoat = 1.0;
  mat.clearcoatNode = clearcoatVal;
  mat.clearcoatRoughnessNode = clearcoatRough;
  mat.aoNode = coupled.aoLuma;
  mat.normalNode = composeFinalNormalView(height, 1.0, contactMode, ctx);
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

  const coupled = applyContactAndBounce(col, nW, metal, ctx, opts);

  const mat = new MeshStandardNodeMaterial({
    color: new THREE.Color(
      variant === 'crimson-pillar' ? 0x6b2823 : variant === 'xuanzi-beam' ? 0x2a4b52 : 0x52453a,
    ),
  });
  mat.name = opts.name ?? `photoreal-ornate/ming-timber-${variant}`;
  mat.colorNode = coupled.color;
  mat.roughnessNode = rough;
  mat.metalnessNode = metal;
  mat.aoNode = coupled.aoLuma;
  mat.normalNode = composeFinalNormalView(height, 1.0, contactMode, ctx);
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

  const baseDark = vec3(0.115, 0.128, 0.145);
  const baseMid = vec3(0.215, 0.232, 0.252);
  let col = mix(baseDark, baseMid, macroN.mul(0.65).add(chiselN.mul(0.35)));
  col = col.mul(float(1.0).sub(pitMask.mul(0.26))).mul(float(1.0).sub(seamMask.mul(0.45)));

  // Snow-packed crevices & concave stone joints gated by overheadShelter
  const upFace = smoothstep(0.45, 0.85, nW.y);
  const cav = max(ctx.creviceAccum, sat(curv.negate().mul(0.18)));
  const snowMask = sat(
    max(seamMask.mul(0.85), cav.mul(0.75))
      .add(upFace.mul(smoothstep(0.55, 0.85, macroN)).mul(0.45))
      .mul(smoothstep(-0.05, 0.45, nW.y))
      .mul(snowAmt),
  ).mul(ctx.openSky);
  const sssWrap = sat(dot(nW, sunVec).mul(0.5).add(0.5));
  const snowCol = mix(vec3(0.38, 0.50, 0.67), vec3(0.75, 0.80, 0.85), sssWrap);
  col = mix(col, snowCol, snowMask);

  // Subtle foot-polished sheen along exposed horizontal step faces (snow-free tread center)
  const polishedMask = upFace
    .mul(float(1.0).sub(snowMask))
    .mul(float(1.0).sub(seamMask))
    .mul(smoothstep(0.25, 0.72, macroN))
    .mul(footPolish);
  col = mix(col, col.mul(1.10), polishedMask.mul(0.35));

  // Basal meltwater darkening
  const wetMask = ctx.capillaryWetness.mul(0.75);
  col = col.mul(float(1.0).sub(wetMask.mul(0.32)));

  const stoneRough = mix(float(0.62), float(0.88), chiselN.mul(0.6).add(pitMask.mul(0.4)));
  const polRough = mix(stoneRough, float(0.32), polishedMask);
  const wetRough = mix(polRough, float(0.22), wetMask.mul(0.65));
  const rough = clamp(mix(wetRough, float(0.60), snowMask.mul(0.82)), 0.16, 0.96);
  const metal = float(0.0);

  const height = float(0.008)
    .mul(float(1.0).sub(seamMask))
    .add(chiselN.mul(0.0038))
    .sub(pitMask.mul(0.0042))
    .add(snowMask.mul(0.006));

  const coupled = applyContactAndBounce(col, nW, metal, ctx, opts);

  const mat = new MeshStandardNodeMaterial({ color: new THREE.Color(0x565d65) });
  mat.name = opts.name ?? 'photoreal-ornate/ming-carved-bluestone';
  mat.colorNode = coupled.color;
  mat.roughnessNode = rough;
  mat.metalnessNode = metal;
  mat.aoNode = coupled.aoLuma;
  mat.normalNode = composeFinalNormalView(height, 1.0, contactMode, ctx);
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
  const troughShade = smoothstep(0.22, 0.78, sastrugi);
  const shadowMix = sat(
    float(1.0).sub(sssWrap).mul(0.56).add(float(1.0).sub(troughShade).mul(0.32)).add(ctx.overheadShelter.mul(0.22)),
  );
  const snowLit = vec3(0.74, 0.78, 0.83);
  const snowShadow = vec3(0.36, 0.48, 0.65);
  let col = mix(snowLit, snowShadow, shadowMix.mul(0.62)).mul(float(0.95).add(microGrain.mul(0.08)));
  col = col.add(vec3(0.68, 0.76, 0.86).mul(glint.mul(0.42)));

  const rough = clamp(
    mix(float(0.48), float(0.72), sastrugi.mul(0.6).add(microGrain.mul(0.4))).sub(glint.mul(0.24)),
    0.30,
    0.82,
  );
  const metal = float(0.0);
  const height = sastrugi.mul(0.024).add(microGrain.mul(0.0028));

  const coupled = applyContactAndBounce(col, nW, metal, ctx, opts);

  const mat = new MeshStandardNodeMaterial({ color: new THREE.Color(0xc4cdd8) });
  mat.name = opts.name ?? 'photoreal-ornate/ming-wind-sculpted-snow';
  mat.colorNode = coupled.color;
  mat.roughnessNode = rough;
  mat.metalnessNode = metal;
  mat.aoNode = coupled.aoLuma;
  mat.normalNode = composeFinalNormalView(height, 1.0, contactMode, ctx);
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

  // Dusted wind snow patches gated by (1 - overheadShelter)
  const dustNoise = lutFbm(positionWorld.mul(vec3(0.26, 0.5, 0.72)).add(phaseVec), 3).mul(0.5).add(0.5);
  const snowMask = sat(
    smoothstep(0.46, 0.80, dustNoise).mul(snowDustAmt * 1.45),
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

  const coupled = applyContactAndBounce(col, nW, metal, ctx, opts);

  const mat = new MeshPhysicalNodeMaterial({ color: new THREE.Color(0x163846) });
  mat.name = opts.name ?? 'photoreal-ornate/ming-frozen-moat-ice';
  mat.colorNode = coupled.color;
  mat.roughnessNode = rough;
  mat.metalnessNode = metal;
  mat.clearcoat = 1.0;
  mat.clearcoatNode = clearcoatVal;
  mat.clearcoatRoughnessNode = clearcoatRough;
  mat.aoNode = coupled.aoLuma;
  mat.normalNode = composeFinalNormalView(height, 1.0, contactMode, ctx);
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
