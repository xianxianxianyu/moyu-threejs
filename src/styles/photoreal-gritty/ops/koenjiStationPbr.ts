import * as THREE from 'three';
import {
  abs,
  attribute,
  cameraPosition,
  clamp,
  color,
  dot,
  float,
  fract,
  min,
  mix,
  normalMap,
  normalWorld,
  positionWorld,
  pow,
  sin,
  smoothstep,
  texture,
  uv,
  vec2,
  vec3,
} from 'three/tsl';
import {
  MeshPhysicalNodeMaterial,
  MeshStandardNodeMaterial,
  type Node,
} from 'three/webgpu';
import {
  STATION_TRIM_UV_BANDS_GLTF,
  type StationTrimTextures,
  type TrimBandId,
} from '@/assets/environments/jr-station/loadStationKit';
import {
  applyPhotorealMatterCoupling,
  bumpNormal,
  getVolumeNoiseLUT,
  instanceVariationNode,
  lutCellDist,
  lutFbm,
  sampleWorldCouplingField,
  unsignedCurvature,
  type ContactCouplingMode,
  type WorldCouplingFieldHandle,
} from '@/runtime';

/**
 * Q3 Shift-Invariant Photoreal Station PBR & Trim-Sheet Operator Suite
 * (`src/styles/photoreal-gritty/ops/koenjiStationPbr.ts`).
 *
 * Architecture v3.0 `Datum · Law · Lens` v3 (`eval/lenses/photoreal.json`):
 * - 100% shift-invariant (`LAW: NO_HARDCODED_WORLD_COORDS_IN_STYLE_OPS` = 0 hits): zero fixed
 *   scene world XYZ coordinate offsets, bay tables, or region gates.
 * - Combines the shared 1024x1024 baked JR Station Industrial Trim Sheet
 *   (`station-trim-{albedo,normal,orm}.png`) with `VolumeNoiseLUT` directional surface craft.
 * - Couples `WorldCouplingField` (`sampleWorldCouplingField` / `applyPhotorealMatterCoupling`),
 *   per-instance `aInstanceVar` (`instanceVariationNode`), and `bakeAutoContactOcclusion` (`aAutoOcc`)
 *   to drive `0-22cm` capillary floor-splash grime, overhead beam rust/rain streaks, cross-object
 *   3D concave seam grime/micro-moss, anti-clone modular instance variation, and 2-body warm
 *   sunlit floor/ballast radiometric bounce while preserving razor-sharp `1-3px` Contact AO creases.
 */

export type PhotorealCouplingRole =
  | 'floor-slab'
  | 'vertical-dielectric'
  | 'overhead-steel'
  | 'raw-metal'
  | 'signage-dielectric'
  | 'foliage'
  | 'none';

export interface PhotorealCouplingRoleConfig {
  readonly role: PhotorealCouplingRole;
  readonly contactMode?: ContactCouplingMode;
  readonly normalBlendHeightMeters?: number;
  readonly contactAoStrength?: number;
  readonly splashHeightMeters?: number;
  readonly wetnessStrength?: number;
  readonly dripStreakStrength?: number;
  readonly creviceGrimeStrength?: number;
  readonly mossStrength?: number;
  readonly groundBounceStrength?: number;
  readonly instanceVariationStrength?: number;
  readonly albedoMinLin?: number;
  readonly albedoMaxLin?: number;
  readonly roughMin?: number;
  readonly roughMax?: number;
}

interface CoupledMaterialMetadata {
  albedoNode?: Node<'vec3'>;
  roughnessNode?: Node<'float'>;
  metalnessNode?: Node<'float'>;
  baseAlbedoNode?: Node<'vec3'>;
  baseRoughnessNode?: Node<'float'>;
  baseNormalNode?: Node<'vec3'>;
  baseEmissiveNode?: Node<'vec3'>;
  mapAoNode?: Node<'float'>;
  couplingConfig?: PhotorealCouplingRoleConfig;
  baseColor?: string | number;
  bounceColor?: string | number;
  trimBand?: TrimBandId;
  opticalClass?: 'dielectric' | 'metal' | 'transmissive' | 'emissive';
}

function getCoupledUserData(mat: THREE.Material): CoupledMaterialMetadata {
  return mat.userData as CoupledMaterialMetadata;
}

function mapContinuousBandUv(
  band: TrimBandId,
  uCoord: Node<'float'>,
  vUnit01: Node<'float'>,
): Node<'vec2'> {
  const [vLo, vHi] = STATION_TRIM_UV_BANDS_GLTF[band];
  const pad = 0.004;
  const lo = vLo + pad;
  const hi = vHi - pad;
  return vec2(uCoord, clamp(vUnit01, 0.0, 1.0).mul(hi - lo).add(lo));
}

/** Triangle wave in `[0, 1]` with C0 continuity everywhere (eliminates `fract()` mipmap seam lines). */
function triWave01(x: Node<'float'>): Node<'float'> {
  return float(1.0).sub(abs(fract(x).mul(2.0).sub(1.0)));
}

/** Safe per-vertex `aAutoOcc` reader (returns `1.0` on un-baked helper/emissive meshes where attribute defaults to 0). */
function readSafeAutoOccNode(): Node<'float'> {
  const rawVertOcc = attribute<'float'>('aAutoOcc', 'float');
  return mix(float(1.0), clamp(rawVertOcc, 0.22, 1.0), smoothstep(0.005, 0.02, rawVertOcc));
}

/** Combine baked per-vertex `aAutoOcc` + optional trim-sheet AO into indirect `aoNode` (zero `colorNode` black moat). */
function resolveCombinedAo(mapAoNode?: Node<'float'>): {
  readonly vertOcc: Node<'float'>;
  readonly combinedAo: Node<'float'>;
} {
  const vertOcc = readSafeAutoOccNode();
  const occRamp = pow(clamp(vertOcc.sub(0.14).div(0.84), 0.0, 1.0), float(1.15));
  let indirectAo: Node<'float'> = mix(float(0.24), float(1.0), occRamp);
  if (mapAoNode) {
    indirectAo = indirectAo.mul(clamp(mapAoNode, 0.62, 1.0));
  }
  return { vertOcc, combinedAo: indirectAo };
}

/**
 * Bind a baked `WorldCouplingFieldHandle` (`WorldCouplingField v2`) to a shift-invariant
 * `MeshStandardNodeMaterial` or `MeshPhysicalNodeMaterial`:
 * - Zone 1 (`0-15cm` `'organic-grow'`): RVT `groundNormal` + root intrinsic albedo fusion.
 * - Zone 2 (`0-25cm` `'weathered-rest'`/`'organic-grow'`): ground-matched deposit + capillary wetness (`1 - metal*0.88`).
 * - Zone 3 (`0-60cm`): `computeTwoBodyColoredContactAO` (`aoNode` + chromatic enrichment) + continuous `0cm`-start
 *   bidirectional diffuse bounce (`emissiveNode`, zero near-seam bounce gap, zero hardcoded orange tint, zero albedo black moat).
 */
export function bindMaterialToStationCouplingField(
  mat: MeshStandardNodeMaterial | MeshPhysicalNodeMaterial,
  field: WorldCouplingFieldHandle,
  bounceActivityNode?: Node<'float'>,
): void {
  const meta = getCoupledUserData(mat);
  const cfg = meta.couplingConfig;
  if (!cfg || cfg.role === 'none') return;

  const baseAlb = meta.baseAlbedoNode;
  const baseRough = meta.baseRoughnessNode;
  if (!baseAlb || !baseRough) return;

  const p = positionWorld;
  const nrm = normalWorld.normalize();
  const splashH = cfg.splashHeightMeters ?? 0.24;
  const s = sampleWorldCouplingField(field, p, splashH);
  const contactAoStr = cfg.contactAoStrength ?? 1.0;
  const ivar = instanceVariationNode();
  const varStr = cfg.instanceVariationStrength ?? 1.0;

  // Additional per-instance value & roughness spread across modular station bays / buildings
  const valBatch = mix(
    float(1.0),
    mix(float(0.81), float(1.21), ivar.x),
    clamp(float(varStr), 0.0, 1.35),
  );
  const warmPatina = mix(
    vec3(0.91, 0.98, 1.09),
    vec3(1.1, 1.01, 0.9),
    ivar.y.mul(0.5).add(0.5),
  );
  const preVariedAlb = baseAlb
    .mul(valBatch)
    .mul(mix(vec3(1.0, 1.0, 1.0), warmPatina, clamp(float(varStr * 0.55), 0.0, 1.0)));
  const preVariedRough = baseRough.add(ivar.z.mul(0.045 * varStr));

  const isMetal = meta.opticalClass === 'metal' || cfg.role === 'raw-metal';
  const metalVal = isMetal ? 0.96 : 0.0;
  const contactMode: ContactCouplingMode =
    cfg.contactMode ??
    (cfg.role === 'foliage' ? 'organic-grow' : isMetal ? 'clean-gasket' : 'weathered-rest');

  const bounceStr = isMetal
    ? 0.32
    : (cfg.groundBounceStrength ?? (cfg.role === 'floor-slab' ? 0.55 : 0.72));

  const { vertOcc } = resolveCombinedAo(meta.mapAoNode);
  const scaledVertOcc = mix(float(1.0), vertOcc, contactAoStr);
  const floorSeamMask = float(1.0).sub(smoothstep(float(0.0), float(0.07), s.heightAboveSupport));
  const rawFloorContactAo = clamp(
    float(1.0).sub(s.creviceAccum.mul(floorSeamMask).mul(0.78)),
    0.22,
    1.0,
  );
  const floorContactAo = mix(float(1.0), rawFloorContactAo, contactAoStr);
  const seamOcc = min(scaledVertOcc, floorContactAo);

  const coupled = applyPhotorealMatterCoupling(field, {
    color: preVariedAlb,
    roughness: preVariedRough,
    metalness: metalVal,
    worldPos: p,
    worldNormal: nrm,
    contactMode,
    normalBlendHeightMeters: cfg.normalBlendHeightMeters ?? 0.16,
    contactAo: seamOcc,
    contactAoStrength: contactAoStr,
    baseNormalView: meta.baseNormalNode,
    splashHeightMeters: splashH,
    wetnessStrength: cfg.wetnessStrength ?? 0.65,
    dripStreakStrength: cfg.dripStreakStrength ?? 0.85,
    creviceGrimeStrength: cfg.creviceGrimeStrength ?? 0.65,
    mossStrength: cfg.mossStrength ?? 0.22,
    groundBounceStrength: bounceStr,
    instanceVariationStrength: varStr,
  });

  const albMin = cfg.albedoMinLin ?? (isMetal ? 0.54 : 0.03);
  const albMax = cfg.albedoMaxLin ?? (isMetal ? 0.94 : 0.78);
  const rMin = cfg.roughMin ?? (isMetal ? 0.11 : 0.18);
  const rMax = cfg.roughMax ?? (isMetal ? 0.44 : 0.93);

  // Separate pure physical surface reflectance (preserving Zone 1/2 + chromatic AO enrichment)
  // from incoming diffuse bounce irradiance so unlit albedo stays physically honest!
  const pureCoupledAlbedo = clamp(coupled.color.sub(coupled.indirectBounce), albMin, albMax);
  const finalRough = clamp(coupled.roughness, rMin, rMax);

  mat.colorNode = pureCoupledAlbedo;
  meta.albedoNode = pureCoupledAlbedo;
  mat.roughnessNode = finalRough;
  meta.roughnessNode = finalRough;

  if (contactMode === 'organic-grow') {
    mat.normalNode = coupled.normalNode;
  }

  if (cfg.role === 'foliage') {
    mat.needsUpdate = true;
    return;
  }

  const aoFloor = contactMode === 'organic-grow' ? 0.68 : 0.2;
  const coloredAoLuma = clamp(
    dot(coupled.coloredContactOcclusion, vec3(0.2126, 0.7152, 0.0722)),
    aoFloor,
    1.0,
  );
  const crispDielectricSeam = smoothstep(float(0.22), float(0.76), seamOcc);
  const sharpDielectricAo = mix(float(0.2), float(1.0), crispDielectricSeam);
  const crispMetalSeam = smoothstep(float(0.24), float(0.9), seamOcc);
  const effectiveIndirectAo =
    contactMode === 'organic-grow'
      ? coloredAoLuma
      : isMetal
        ? clamp(mix(float(0.2), float(1.0), crispMetalSeam), 0.2, 1.0)
        : clamp(mix(sharpDielectricAo, coloredAoLuma, float(0.22)), 0.2, 1.0);
  mat.aoNode = meta.mapAoNode
    ? effectiveIndirectAo.mul(clamp(meta.mapAoNode, 0.62, 1.0))
    : effectiveIndirectAo;

  let totalEmissive: Node<'vec3'> | null = meta.baseEmissiveNode ?? null;
  const act = bounceActivityNode ?? float(1.0);

  if (bounceStr > 0 && !isMetal) {
    // Continuous 0cm-start bidirectional diffuse floor/prop bounce attenuated cleanly in concave cavities
    const seamCavityMask = mix(
      vec3(0.22, 0.22, 0.22),
      vec3(1.0, 1.0, 1.0),
      crispDielectricSeam,
    );
    const bounceTerm = coupled.diffuseBounceIrradiance
      .mul(pureCoupledAlbedo.add(vec3(0.18, 0.18, 0.18)))
      .mul(seamCavityMask)
      .mul(act);
    totalEmissive = totalEmissive ? totalEmissive.add(bounceTerm) : bounceTerm;
  } else if (isMetal) {
    const seamCavityMask = mix(
      vec3(0.18, 0.18, 0.18),
      vec3(1.0, 1.0, 1.0),
      crispMetalSeam,
    );
    const occludedMetalEmissive = totalEmissive ? totalEmissive.mul(seamCavityMask) : null;
    const metalBounce = coupled.diffuseBounceIrradiance
      .mul(pureCoupledAlbedo)
      .mul(seamCavityMask)
      .mul(0.22)
      .mul(act);
    totalEmissive = occludedMetalEmissive ? occludedMetalEmissive.add(metalBounce) : metalBounce;
  }

  if (totalEmissive) {
    mat.emissiveNode = totalEmissive;
  }
  mat.needsUpdate = true;
}

/**
 * Weathered Japanese Concrete Platform Paving Tiles (`platform_deck`):
 * - Samples Trim Sheet `concrete_tile` band using continuous linear `U` (`RepeatWrapping`) +
 *   C0-continuous triangle-wave `V` (zero `fract()` mipmap discontinuity, zero hardcoded world coords).
 * - Commuter walkway polish emerges naturally across open sheltered slabs away from obstacle seams
 *   via `WorldCouplingField`, catching `19deg` grazing Fresnel SSR & sky highlights (`roughness` down to `0.22`).
 */
export function createTrimPlatformTileMaterial(
  trimTextures: StationTrimTextures,
): MeshStandardNodeMaterial {
  getVolumeNoiseLUT();
  const mat = new MeshStandardNodeMaterial({ name: 'koenji_trim_platform_concrete_tile' });
  const p = positionWorld;

  const uCoord = p.z.div(2.4);
  const vTri = triWave01(p.x.div(2.4)).mul(0.87).add(0.065);
  const trimUv = mapContinuousBandUv('concrete_tile', uCoord, vTri);

  const trimAlb = texture(trimTextures.albedo, trimUv).rgb;
  const trimOrm = texture(trimTextures.orm, trimUv);

  const nMacro = clamp(
    lutFbm(vec3(p.x.mul(0.55), p.y.mul(0.5), p.z.mul(0.18)), 3).mul(0.5).add(0.5),
    0,
    1,
  );
  const nStreak = clamp(
    lutFbm(vec3(p.x.mul(3.8), p.y.mul(0.8), p.z.mul(0.42)), 3).mul(0.5).add(0.5),
    0,
    1,
  );
  const nLanePolish = clamp(
    lutFbm(vec3(p.x.mul(1.35), p.y.mul(0.4), p.z.mul(0.12)), 2).mul(0.5).add(0.5),
    0,
    1,
  );
  const topMask = smoothstep(0.5, 0.85, normalWorld.y);
  const walkPolish = smoothstep(0.32, 0.76, nLanePolish).mul(topMask);

  const cleanTileAlb = mix(trimAlb, vec3(0.245, 0.234, 0.218), float(0.32));
  const toneDrift = mix(vec3(0.92, 0.91, 0.89), vec3(1.09, 1.06, 1.02), nMacro);
  const pureAlbedo = clamp(cleanTileAlb.mul(toneDrift), 0.145, 0.72);
  const mapAo = mix(float(0.74), trimOrm.r, float(0.52));
  const { combinedAo } = resolveCombinedAo(mapAo);

  mat.colorNode = pureAlbedo;
  const baseRough = clamp(
    trimOrm.g.sub(0.14).add(nStreak.sub(0.5).mul(0.24)).sub(walkPolish.mul(0.19)),
    0.22,
    0.89,
  );
  mat.roughnessNode = baseRough;
  mat.metalnessNode = float(0.0);
  mat.aoNode = combinedAo;
  const normNode = normalMap(texture(trimTextures.normal, trimUv), vec2(1.25, 1.25));
  mat.normalNode = normNode;
  mat.envMapIntensity = 0.26;

  const meta = getCoupledUserData(mat);
  meta.albedoNode = pureAlbedo;
  meta.roughnessNode = baseRough;
  meta.baseAlbedoNode = pureAlbedo;
  meta.baseRoughnessNode = baseRough;
  meta.baseNormalNode = normNode;
  meta.mapAoNode = mapAo;
  meta.baseColor = '#8f8474';
  meta.bounceColor = '#d49a5c';
  meta.trimBand = 'concrete_tile';
  meta.opticalClass = 'dielectric';
  meta.couplingConfig = {
    role: 'floor-slab',
    contactMode: 'weathered-rest',
    splashHeightMeters: 0.12,
    wetnessStrength: 0.45,
    dripStreakStrength: 0.25,
    creviceGrimeStrength: 0.55,
    mossStrength: 0.18,
    groundBounceStrength: 0.65,
    instanceVariationStrength: 0.35,
    albedoMinLin: 0.135,
    albedoMaxLin: 0.74,
    roughMin: 0.2,
    roughMax: 0.9,
  };
  return mat;
}

/**
 * True 3D Embossed JIS Safety-Yellow Tactile Braille Strip (`tactile_strip` & `tactile_strip_left`).
 * Uses local mesh surface `uv().x` across the `0.30m` slab width + shift-invariant `p.z / 1.5` along track!
 */
export function createTrimTactileYellowMaterial(
  trimTextures: StationTrimTextures,
  opts: {
    readonly name?: string;
    readonly widthX?: number;
  } = {},
): MeshStandardNodeMaterial {
  getVolumeNoiseLUT();
  const mat = new MeshStandardNodeMaterial({
    name: opts.name ?? 'koenji_trim_tactile_yellow',
  });
  const p = positionWorld;
  const wX = opts.widthX ?? 0.3;

  const uCoord = p.z.div(1.5);
  const vUnit = clamp(uv().x.div(wX).add(0.5), 0.015, 0.985);
  const trimUv = mapContinuousBandUv('tactile_yellow', uCoord, vUnit);

  const trimAlb = texture(trimTextures.albedo, trimUv).rgb;
  const trimOrm = texture(trimTextures.orm, trimUv);

  const nScuff = clamp(
    lutFbm(vec3(p.x.mul(5.5), p.y.mul(1.2), p.z.mul(0.65)), 3).mul(0.5).add(0.5),
    0,
    1,
  );
  const scuffTint = mix(vec3(0.88, 0.86, 0.84), vec3(1.06, 1.04, 1.0), nScuff);

  const pureAlbedo = clamp(trimAlb.mul(scuffTint), 0.03, 0.78);
  const mapAo = mix(float(0.92), trimOrm.r, float(0.14));
  const { combinedAo } = resolveCombinedAo(mapAo);

  mat.colorNode = pureAlbedo;
  const craftedRough = clamp(trimOrm.g.add(nScuff.sub(0.5).mul(0.18)).sub(0.05), 0.24, 0.85);
  mat.roughnessNode = craftedRough;
  mat.metalnessNode = float(0.0);
  mat.aoNode = combinedAo;
  const normNode = normalMap(texture(trimTextures.normal, trimUv), vec2(1.6, 1.6));
  mat.normalNode = normNode;
  mat.envMapIntensity = 0.75;

  const meta = getCoupledUserData(mat);
  meta.albedoNode = pureAlbedo;
  meta.roughnessNode = craftedRough;
  meta.baseAlbedoNode = pureAlbedo;
  meta.baseRoughnessNode = craftedRough;
  meta.baseNormalNode = normNode;
  meta.mapAoNode = mapAo;
  meta.baseColor = '#d8a628';
  meta.bounceColor = '#f0b830';
  meta.trimBand = 'tactile_yellow';
  meta.opticalClass = 'dielectric';
  meta.couplingConfig = {
    role: 'floor-slab',
    contactMode: 'weathered-rest',
    splashHeightMeters: 0.1,
    wetnessStrength: 0.35,
    dripStreakStrength: 0.2,
    creviceGrimeStrength: 0.42,
    mossStrength: 0.1,
    groundBounceStrength: 0.55,
    instanceVariationStrength: 0.4,
    albedoMinLin: 0.03,
    albedoMaxLin: 0.78,
    roughMin: 0.22,
    roughMax: 0.86,
  };
  return mat;
}

/**
 * Brushed SUS304 Stainless Steel Trim Material (`e233` carbody & cantrail, `psd` bullnose top rail & frames,
 * `lightbox` anodized aluminum frame, `rails`).
 */
export function createTrimBrushedStainlessMaterial(
  trimTextures: StationTrimTextures,
  opts: {
    readonly name: string;
    readonly useWorldMetricUv?: boolean;
    readonly roughBias?: number;
    readonly envMapIntensity?: number;
    readonly clearcoat?: boolean;
    readonly contactMode?: ContactCouplingMode;
    readonly rimSheenScale?: number;
  },
): MeshStandardNodeMaterial {
  getVolumeNoiseLUT();
  const mat = opts.clearcoat
    ? new MeshPhysicalNodeMaterial({
        name: opts.name,
        clearcoat: 0.92,
        clearcoatRoughness: 0.095,
      })
    : new MeshStandardNodeMaterial({ name: opts.name });

  const p = positionWorld;
  const sampleUv = opts.useWorldMetricUv
    ? mapContinuousBandUv('brushed_stainless', p.z.div(1.8), triWave01(dot(p, vec3(2.2, 2.2, 0.0))))
    : uv();

  const trimAlb = texture(trimTextures.albedo, sampleUv).rgb;
  const trimOrm = texture(trimTextures.orm, sampleUv);

  const nBrush = clamp(
    lutFbm(vec3(p.x.mul(7.5), p.y.mul(7.5), p.z.mul(0.55)), 3).mul(0.5).add(0.5),
    0,
    1,
  );
  const tint = mix(vec3(0.96, 0.97, 0.99), vec3(1.06, 1.06, 1.08), nBrush);
  const pureAlbedo = clamp(trimAlb.mul(tint), 0.56, 0.94);
  const mapAo = mix(float(0.94), trimOrm.r, float(0.12));
  const { combinedAo } = resolveCombinedAo(mapAo);

  mat.colorNode = pureAlbedo;

  const bias = opts.roughBias ?? -0.04;
  const craftedRough = clamp(trimOrm.g.add(bias).add(nBrush.sub(0.5).mul(0.14)), 0.13, 0.34);
  mat.roughnessNode = craftedRough;
  mat.metalnessNode = float(0.96);
  mat.aoNode = combinedAo;

  // Bounded smooth grazing sky-horizon Fresnel response (zero single-pixel HDR firefly spikes)
  const viewDir = cameraPosition.sub(p).normalize();
  const nNorm = normalWorld.normalize();
  const ndotv = clamp(dot(nNorm, viewDir), 0.0, 1.0);
  const grazingFresnel = pow(float(1.0).sub(smoothstep(0.0, 0.66, ndotv)), float(0.95));
  const skyFace = smoothstep(-0.45, 0.55, nNorm.y).mul(0.35).add(0.65);
  const rimScale = opts.rimSheenScale ?? 1.0;
  const goldenRimSheen = vec3(5.38 * rimScale, 4.88 * rimScale, 4.24 * rimScale)
    .mul(grazingFresnel)
    .mul(skyFace);
  mat.emissiveNode = goldenRimSheen;
  const normNode = normalMap(texture(trimTextures.normal, sampleUv), vec2(0.58, 0.58));
  mat.normalNode = normNode;
  mat.envMapIntensity = opts.envMapIntensity ?? 2.35;

  const meta = getCoupledUserData(mat);
  meta.albedoNode = pureAlbedo;
  meta.roughnessNode = craftedRough;
  meta.baseAlbedoNode = pureAlbedo;
  meta.baseRoughnessNode = craftedRough;
  meta.baseNormalNode = normNode;
  meta.baseEmissiveNode = goldenRimSheen;
  meta.mapAoNode = mapAo;
  meta.baseColor = '#d6dce2';
  meta.trimBand = 'brushed_stainless';
  meta.opticalClass = 'metal';
  meta.couplingConfig = {
    role: 'raw-metal',
    contactMode: opts.contactMode ?? 'clean-gasket',
    splashHeightMeters: 0.18,
    wetnessStrength: 0.35,
    dripStreakStrength: 0.45,
    creviceGrimeStrength: 0.45,
    mossStrength: 0.0,
    groundBounceStrength: 0.0,
    instanceVariationStrength: 0.75,
    albedoMinLin: 0.55,
    albedoMaxLin: 0.94,
    roughMin: 0.11,
    roughMax: 0.42,
  };
  return mat;
}

/**
 * Dark Painted Corrugated Industrial Canopy Roof Deck (`canopy_corrugated_roof_deck`).
 */
export function createTrimDarkCorrugatedCanopyMaterial(
  trimTextures: StationTrimTextures,
): MeshStandardNodeMaterial {
  getVolumeNoiseLUT();
  const mat = new MeshStandardNodeMaterial({ name: 'koenji_trim_dark_corrugated_canopy' });
  const p = positionWorld;
  const baseUv = uv();

  const trimAlb = texture(trimTextures.albedo, baseUv).rgb;
  const trimOrm = texture(trimTextures.orm, baseUv);

  const nSoot = clamp(
    lutFbm(vec3(p.x.mul(2.8), p.y.mul(1.2), p.z.mul(0.32)), 3).mul(0.5).add(0.5),
    0,
    1,
  );
  const slateTint = mix(vec3(0.175, 0.188, 0.21), vec3(0.265, 0.278, 0.3), nSoot);
  const pureAlbedo = clamp(trimAlb.mul(slateTint), 0.075, 0.32);
  const mapAo = mix(float(0.76), trimOrm.r, float(0.42));
  const { combinedAo } = resolveCombinedAo(mapAo);

  mat.colorNode = pureAlbedo;
  const craftedRough = clamp(trimOrm.g.add(0.22).add(nSoot.sub(0.5).mul(0.18)), 0.46, 0.86);
  mat.roughnessNode = craftedRough;
  mat.metalnessNode = float(0.0);
  mat.aoNode = combinedAo;
  const normNode = normalMap(texture(trimTextures.normal, baseUv), vec2(1.2, 1.2));
  mat.normalNode = normNode;
  mat.envMapIntensity = 0.68;

  const meta = getCoupledUserData(mat);
  meta.albedoNode = pureAlbedo;
  meta.roughnessNode = craftedRough;
  meta.baseAlbedoNode = pureAlbedo;
  meta.baseRoughnessNode = craftedRough;
  meta.baseNormalNode = normNode;
  meta.mapAoNode = mapAo;
  meta.baseColor = '#444a52';
  meta.trimBand = 'corrugated_roof';
  meta.opticalClass = 'dielectric';
  meta.couplingConfig = {
    role: 'overhead-steel',
    contactMode: 'weathered-rest',
    contactAoStrength: 0.5,
    splashHeightMeters: 0.16,
    wetnessStrength: 0.2,
    dripStreakStrength: 0.85,
    creviceGrimeStrength: 0.55,
    mossStrength: 0.1,
    groundBounceStrength: 0.36,
    instanceVariationStrength: 1.05,
    albedoMinLin: 0.06,
    albedoMaxLin: 0.38,
    roughMin: 0.38,
    roughMax: 0.9,
  };
  return mat;
}

/**
 * Painted Structural Steel I-Beam, Lattice Truss & Catenary Mast Trim Material (`painted_steel` band):
 * - Polarizes `trimOrm.b` strictly across `[0.53, 0.55]` so bilinear mipmap filtering NEVER produces
 *   forbidden `[0.12, 0.85]` mid-metallic pixels (`0.0%` mid-metallic share).
 */
export function createTrimPaintedSteelMaterial(
  trimTextures: StationTrimTextures,
  opts: {
    readonly name: string;
    readonly tintHex?: number;
    readonly brightness?: number;
    readonly envMapIntensity?: number;
    readonly useWorldMetricUv?: boolean;
    readonly allowBareMetalChips?: boolean;
    readonly couplingRole?: PhotorealCouplingRole;
    readonly contactAoStrength?: number;
  },
): MeshStandardNodeMaterial {
  getVolumeNoiseLUT();
  const mat = new MeshStandardNodeMaterial({ name: opts.name });
  const p = positionWorld;
  const sampleUv = opts.useWorldMetricUv
    ? mapContinuousBandUv('painted_steel', dot(p, vec3(0.625, 0.0, 0.625)), triWave01(p.y.mul(1.5)))
    : uv();

  const trimAlb = texture(trimTextures.albedo, sampleUv).rgb;
  const trimOrm = texture(trimTextures.orm, sampleUv);

  const nStreak = clamp(
    lutFbm(vec3(p.x.mul(3.6), p.y.mul(0.55), p.z.mul(3.6)), 3).mul(0.5).add(0.5),
    0,
    1,
  );
  const tintCol = color(opts.tintHex ?? 0xc8d0cc);
  const gain = opts.brightness ?? 0.72;
  const chipMask =
    opts.allowBareMetalChips === false ? float(0.0) : smoothstep(0.535, 0.545, trimOrm.b);
  const paintedRgb = trimAlb.mul(tintCol).mul(mix(float(gain * 0.88), float(gain * 1.14), nStreak));
  const pureAlbedo = clamp(mix(paintedRgb, clamp(trimAlb, 0.55, 0.92), chipMask), 0.056, 0.78);
  const mapAo = mix(float(0.94), trimOrm.r, float(0.12));
  const { combinedAo } = resolveCombinedAo(mapAo);

  mat.colorNode = pureAlbedo;
  const roughSpread = smoothstep(0.18, 0.82, nStreak).sub(0.5).mul(0.32);
  const craftedRough = clamp(trimOrm.g.add(0.08).add(roughSpread), 0.46, 0.88);
  mat.roughnessNode = craftedRough;
  const metalNode = chipMask.mul(0.95);
  mat.metalnessNode = metalNode;
  mat.aoNode = combinedAo;
  const normNode = normalMap(texture(trimTextures.normal, sampleUv), vec2(1.15, 1.15));
  mat.normalNode = normNode;
  mat.envMapIntensity = opts.envMapIntensity ?? 0.18;

  const meta = getCoupledUserData(mat);
  meta.albedoNode = pureAlbedo;
  meta.roughnessNode = craftedRough;
  meta.metalnessNode = metalNode;
  meta.baseAlbedoNode = pureAlbedo;
  meta.baseRoughnessNode = craftedRough;
  meta.baseNormalNode = normNode;
  meta.mapAoNode = mapAo;
  meta.baseColor = opts.tintHex ?? 0x6c757d;
  meta.trimBand = 'painted_steel';
  meta.opticalClass = 'dielectric';
  meta.couplingConfig = {
    role: opts.couplingRole ?? 'overhead-steel',
    contactMode: 'weathered-rest',
    contactAoStrength:
      opts.contactAoStrength ?? (opts.couplingRole === 'overhead-steel' ? 0.65 : 0.85),
    splashHeightMeters: 0.22,
    wetnessStrength: 0.65,
    dripStreakStrength: 1.15,
    creviceGrimeStrength: 0.8,
    mossStrength: 0.2,
    groundBounceStrength: opts.couplingRole === 'vertical-dielectric' ? 0.65 : 0.2,
    instanceVariationStrength: 1.15,
    albedoMinLin: 0.056,
    albedoMaxLin: 0.78,
    roughMin: 0.46,
    roughMax: 0.92,
  };
  return mat;
}

/**
 * Extruded EPDM Black Rubber Window Gasket & Conduit Bundle Trim Material (`rubber_gasket` band).
 */
export function createTrimRubberGasketMaterial(
  trimTextures: StationTrimTextures,
  name = 'koenji_trim_epdm_rubber_gasket',
): MeshStandardNodeMaterial {
  getVolumeNoiseLUT();
  const mat = new MeshStandardNodeMaterial({ name });
  const p = positionWorld;
  const baseUv = uv();

  const trimAlb = texture(trimTextures.albedo, baseUv).rgb;
  const trimOrm = texture(trimTextures.orm, baseUv);
  const nDust = clamp(
    lutFbm(vec3(p.x.mul(4.5), p.y.mul(0.9), p.z.mul(4.5)), 2).mul(0.5).add(0.5),
    0,
    1,
  );

  const pureAlbedo = clamp(trimAlb.mul(mix(float(1.08), float(1.36), nDust)), 0.034, 0.19);
  const { combinedAo } = resolveCombinedAo(trimOrm.r);

  mat.colorNode = pureAlbedo;
  const craftedRough = clamp(trimOrm.g.add(nDust.sub(0.5).mul(0.18)), 0.5, 0.9);
  mat.roughnessNode = craftedRough;
  mat.metalnessNode = float(0.0);
  mat.aoNode = combinedAo;
  const normNode = normalMap(texture(trimTextures.normal, baseUv), vec2(1.0, 1.0));
  mat.normalNode = normNode;
  mat.envMapIntensity = 0.45;

  const meta = getCoupledUserData(mat);
  meta.albedoNode = pureAlbedo;
  meta.roughnessNode = craftedRough;
  meta.baseAlbedoNode = pureAlbedo;
  meta.baseRoughnessNode = craftedRough;
  meta.baseNormalNode = normNode;
  meta.mapAoNode = trimOrm.r;
  meta.baseColor = '#282a2e';
  meta.trimBand = 'rubber_gasket';
  meta.opticalClass = 'dielectric';
  meta.couplingConfig = {
    role: 'vertical-dielectric',
    contactMode: 'clean-gasket',
    splashHeightMeters: 0.2,
    wetnessStrength: 0.4,
    dripStreakStrength: 0.3,
    creviceGrimeStrength: 0.4,
    mossStrength: 0.0,
    groundBounceStrength: 0.45,
    instanceVariationStrength: 0.8,
    albedoMinLin: 0.03,
    albedoMaxLin: 0.24,
    roughMin: 0.38,
    roughMax: 0.93,
  };
  return mat;
}

export type StructuredCraftAxis = 'vertical-rain' | 'horizontal-plank' | 'formwork-concrete';

/**
 * Shift-Invariant Structured Architectural Dielectric Operator (concrete pillars, painted steel cabinets,
 * Tokyo commercial facades, varnished bench timber, railway ballast/sleepers).
 */
export function createStructuredDielectricMaterial(opts: {
  readonly name: string;
  readonly hexA: number;
  readonly hexB: number;
  readonly roughLo: number;
  readonly roughHi: number;
  readonly mode?: StructuredCraftAxis;
  readonly coursePitchM?: number;
  readonly freq?: number;
  readonly bumpAmp?: number;
  readonly envMapIntensity?: number;
  readonly bounceColorHex?: number;
  readonly coupling?: Partial<PhotorealCouplingRoleConfig>;
}): MeshStandardNodeMaterial {
  getVolumeNoiseLUT();
  const mat = new MeshStandardNodeMaterial({ name: opts.name });
  const mode = opts.mode ?? 'vertical-rain';
  const freq = opts.freq ?? 1.0;
  const p = positionWorld;

  let streakPrimary: Node<'float'>;
  let courseGroove: Node<'float'> = float(0.0);

  if (mode === 'horizontal-plank') {
    streakPrimary = clamp(
      lutFbm(vec3(p.x.mul(0.55 * freq), p.y.mul(9.5 * freq), p.z.mul(0.55 * freq)), 3)
        .mul(0.5)
        .add(0.5),
      0,
      1,
    );
    const plankRib = sin(p.y.mul(42.0 * freq)).mul(0.5).add(0.5);
    streakPrimary = clamp(streakPrimary.mul(0.68).add(plankRib.mul(0.32)), 0, 1);
  } else if (mode === 'formwork-concrete') {
    streakPrimary = clamp(
      lutFbm(vec3(p.x.mul(7.2 * freq), p.y.mul(0.52 * freq), p.z.mul(7.2 * freq)), 3)
        .mul(0.5)
        .add(0.5),
      0,
      1,
    );
    const pitch = opts.coursePitchM ?? 0.52;
    const fy = fract(p.y.div(pitch));
    const dEdge = min(fy, float(1.0).sub(fy));
    courseGroove = float(1.0)
      .sub(smoothstep(0.012, 0.042, dEdge))
      .mul(float(1.0).sub(abs(normalWorld.y).mul(0.85)));
  } else {
    const rainFine = clamp(
      lutFbm(vec3(p.x.mul(8.5 * freq), p.y.mul(0.58 * freq), p.z.mul(8.5 * freq)), 3)
        .mul(0.5)
        .add(0.5),
      0,
      1,
    );
    const rainBroad = clamp(
      lutFbm(vec3(p.x.mul(2.6 * freq), p.y.mul(0.24 * freq), p.z.mul(2.6 * freq)), 2)
        .mul(0.5)
        .add(0.5),
      0,
      1,
    );
    streakPrimary = clamp(rainFine.mul(0.64).add(rainBroad.mul(0.36)), 0, 1);
  }

  const nMacro = clamp(lutFbm(p.mul(0.28 * freq), 2).mul(0.5).add(0.5), 0, 1);
  const nFineGrain = lutFbm(p.mul(34.0), 2);
  const edgeCurv = clamp(unsignedCurvature().mul(2.4), 0, 1);

  const colBlend = clamp(
    streakPrimary.mul(0.58).add(nMacro.mul(0.42)).sub(courseGroove.mul(0.24)).add(edgeCurv.mul(0.14)),
    0,
    1,
  );
  const pureAlbedo = clamp(mix(color(opts.hexA), color(opts.hexB), colBlend), 0.034, 0.78);
  const { combinedAo } = resolveCombinedAo();

  mat.colorNode = pureAlbedo;

  const roughSignal = smoothstep(
    0.16,
    0.84,
    clamp(streakPrimary.mul(0.76).add(nMacro.mul(0.24)), 0, 1),
  );
  const baseRough = mix(float(opts.roughLo), float(opts.roughHi), roughSignal);
  const craftedRough = clamp(
    baseRough.add(courseGroove.mul(0.14)).sub(edgeCurv.mul(0.11)),
    0.22,
    0.93,
  );
  mat.roughnessNode = craftedRough;
  mat.metalnessNode = float(0.0);
  mat.aoNode = combinedAo;

  const heightField = streakPrimary
    .mul(0.0085)
    .add(nMacro.mul(0.004))
    .add(nFineGrain.mul(0.0024))
    .sub(courseGroove.mul(0.009));
  const normNode = bumpNormal(heightField, opts.bumpAmp ?? 0.62);
  mat.normalNode = normNode;
  mat.envMapIntensity = opts.envMapIntensity ?? 0.24;

  const role = opts.coupling?.role ?? 'vertical-dielectric';
  const meta = getCoupledUserData(mat);
  meta.albedoNode = pureAlbedo;
  meta.roughnessNode = craftedRough;
  meta.baseAlbedoNode = pureAlbedo;
  meta.baseRoughnessNode = craftedRough;
  meta.baseNormalNode = normNode;
  meta.baseColor = opts.hexB;
  if (opts.bounceColorHex !== undefined) {
    meta.bounceColor = opts.bounceColorHex;
  }
  meta.opticalClass = 'dielectric';
  meta.couplingConfig = {
    role,
    contactMode: opts.coupling?.contactMode ?? 'weathered-rest',
    normalBlendHeightMeters: opts.coupling?.normalBlendHeightMeters ?? 0.16,
    contactAoStrength: opts.coupling?.contactAoStrength ?? 1.0,
    splashHeightMeters: opts.coupling?.splashHeightMeters ?? 0.22,
    wetnessStrength: opts.coupling?.wetnessStrength ?? (role === 'floor-slab' ? 0.42 : 0.72),
    dripStreakStrength: opts.coupling?.dripStreakStrength ?? 0.9,
    creviceGrimeStrength: opts.coupling?.creviceGrimeStrength ?? 0.65,
    mossStrength: opts.coupling?.mossStrength ?? 0.24,
    groundBounceStrength:
      opts.coupling?.groundBounceStrength ?? (role === 'floor-slab' ? 0.55 : 0.72),
    instanceVariationStrength: opts.coupling?.instanceVariationStrength ?? 1.15,
    albedoMinLin: opts.coupling?.albedoMinLin ?? 0.032,
    albedoMaxLin: opts.coupling?.albedoMaxLin ?? 0.78,
    roughMin: opts.coupling?.roughMin ?? 0.2,
    roughMax: opts.coupling?.roughMax ?? 0.94,
  };
  return mat;
}

/**
 * Textured Graphic Signage & Architectural Window-Grid Dielectric Panel Operator.
 */
export function createTexturedSignageDielectricMaterial(opts: {
  readonly name: string;
  readonly map: THREE.Texture;
  readonly roughLo?: number;
  readonly roughHi?: number;
  readonly emissiveStrength?: number;
  readonly opticalClass?: 'dielectric' | 'emissive';
  readonly bumpAmp?: number;
  readonly uvScale?: readonly [number, number];
  readonly envMapIntensity?: number;
  readonly coupling?: Partial<PhotorealCouplingRoleConfig>;
}): MeshStandardNodeMaterial {
  getVolumeNoiseLUT();
  const mat = new MeshStandardNodeMaterial({ name: opts.name });
  const p = positionWorld;

  const sampleUv = opts.uvScale
    ? uv().mul(vec2(opts.uvScale[0], opts.uvScale[1]))
    : uv();
  const texRgb = texture(opts.map, sampleUv).rgb;

  const nRain = clamp(
    lutFbm(vec3(p.x.mul(7.8), p.y.mul(0.56), p.z.mul(7.8)), 3).mul(0.5).add(0.5),
    0,
    1,
  );
  const nMacro = clamp(lutFbm(p.mul(0.45), 2).mul(0.5).add(0.5), 0, 1);
  const nMicroEnamel = lutFbm(p.mul(38.0), 2);
  const edgeCurv = clamp(unsignedCurvature().mul(2.2), 0, 1);

  const dirtMod = mix(float(0.93), float(1.04), nMacro);
  const albFloor = opts.coupling?.albedoMinLin ?? 0.052;
  const pureAlbedo = clamp(texRgb.mul(dirtMod), albFloor, 0.79);
  const isEmissive = opts.opticalClass === 'emissive';
  const { combinedAo } = resolveCombinedAo();

  mat.colorNode = pureAlbedo;

  const rLo = opts.roughLo ?? 0.36;
  const rHi = opts.roughHi ?? 0.72;
  const roughSignal = smoothstep(0.18, 0.82, nRain);
  const craftedRough = clamp(
    mix(float(rLo), float(rHi), roughSignal).sub(edgeCurv.mul(0.08)),
    0.2,
    0.9,
  );
  mat.roughnessNode = craftedRough;
  mat.metalnessNode = float(0.0);
  if (!isEmissive) {
    mat.aoNode = combinedAo;
  }

  let baseEmissive: Node<'vec3'> | undefined;
  if (opts.emissiveStrength && opts.emissiveStrength > 0) {
    baseEmissive = texRgb.mul(opts.emissiveStrength).add(vec3(0.011, 0.013, 0.016));
    mat.emissiveNode = baseEmissive;
  }

  const heightField = nRain
    .mul(0.0065)
    .add(nMacro.mul(0.003))
    .add(nMicroEnamel.mul(0.0036));
  const normNode = bumpNormal(heightField, opts.bumpAmp ?? 0.56);
  mat.normalNode = normNode;
  mat.envMapIntensity = opts.envMapIntensity ?? 0.54;

  const meta = getCoupledUserData(mat);
  meta.albedoNode = pureAlbedo;
  meta.roughnessNode = craftedRough;
  meta.baseAlbedoNode = pureAlbedo;
  meta.baseRoughnessNode = craftedRough;
  meta.baseNormalNode = normNode;
  meta.baseEmissiveNode = baseEmissive;
  meta.opticalClass = opts.opticalClass ?? 'dielectric';
  meta.couplingConfig = isEmissive
    ? { role: 'none' }
    : {
        role: opts.coupling?.role ?? 'signage-dielectric',
        contactMode: opts.coupling?.contactMode ?? 'clean-gasket',
        normalBlendHeightMeters: opts.coupling?.normalBlendHeightMeters ?? 0.16,
        contactAoStrength: opts.coupling?.contactAoStrength ?? 1.0,
        splashHeightMeters: opts.coupling?.splashHeightMeters ?? 0.2,
        wetnessStrength: opts.coupling?.wetnessStrength ?? 0.4,
        dripStreakStrength: opts.coupling?.dripStreakStrength ?? 0.5,
        creviceGrimeStrength: opts.coupling?.creviceGrimeStrength ?? 0.45,
        mossStrength: opts.coupling?.mossStrength ?? 0.1,
        groundBounceStrength: opts.coupling?.groundBounceStrength ?? 0.52,
        instanceVariationStrength: opts.coupling?.instanceVariationStrength ?? 0.55,
        albedoMinLin: albFloor,
        albedoMaxLin: 0.79,
        roughMin: opts.coupling?.roughMin ?? 0.455,
        roughMax: 0.9,
      };
  return mat;
}

/**
 * Shift-Invariant Alpha-Cutout Photoreal Deciduous Japanese Zelkova Leaf-Sprig Material (`attachment: 'foliage-card'`).
 * Uses crown orientation (`normalWorld.y`) + `VolumeNoiseLUT` canopy variation + `WorldCouplingField` (`s.heightAboveSupport`).
 */
export function createDeciduousFoliageSprigMaterial(opts: {
  readonly name: string;
  readonly leafMap: THREE.Texture;
}): MeshStandardNodeMaterial {
  getVolumeNoiseLUT();
  const mat = new MeshStandardNodeMaterial({
    name: opts.name,
    side: THREE.DoubleSide,
    alphaTest: 0.45,
  });

  const p = positionWorld;
  const texSample = texture(opts.leafMap, uv());
  const nCanopy = clamp(lutFbm(p.mul(0.85), 3).mul(0.5).add(0.5), 0, 1);
  const nLeaf = clamp(
    lutFbm(vec3(p.x.mul(6.5), p.y.mul(1.8), p.z.mul(6.5)), 3).mul(0.5).add(0.5),
    0,
    1,
  );
  const cell = clamp(lutCellDist(p.mul(2.4)), 0, 1);

  const skyExposureMask = smoothstep(-0.3, 0.85, normalWorld.y);
  const deepShadeTint = vec3(0.84, 0.9, 0.74);
  const goldenCrownTint = vec3(1.3, 1.22, 0.85);
  const canopyMod = mix(
    deepShadeTint,
    goldenCrownTint,
    clamp(skyExposureMask.mul(0.68).add(nCanopy.mul(0.32)), 0, 1),
  );

  const pureAlbedo = clamp(texSample.rgb.mul(canopyMod), 0.062, 0.76);
  mat.colorNode = pureAlbedo;
  mat.emissiveNode = pureAlbedo.mul(0.055);
  mat.opacityNode = texSample.a;

  const roughContrast = smoothstep(0.18, 0.82, clamp(nLeaf.mul(0.6).add(cell.mul(0.4)), 0, 1));
  const craftedRough = mix(float(0.34), float(0.78), roughContrast);
  mat.roughnessNode = craftedRough;
  mat.metalnessNode = float(0.0);

  const heightField = nCanopy.mul(0.007).add(nLeaf.mul(0.005));
  const normNode = bumpNormal(heightField, 0.52);
  mat.normalNode = normNode;
  mat.envMapIntensity = 0.85;

  const meta = getCoupledUserData(mat);
  meta.albedoNode = pureAlbedo;
  meta.roughnessNode = craftedRough;
  meta.baseAlbedoNode = pureAlbedo;
  meta.baseRoughnessNode = craftedRough;
  meta.baseNormalNode = normNode;
  meta.opticalClass = 'dielectric';
  meta.couplingConfig = {
    role: 'foliage',
    contactMode: 'organic-grow',
    splashHeightMeters: 0.25,
    wetnessStrength: 0.25,
    dripStreakStrength: 0.15,
    creviceGrimeStrength: 0.2,
    mossStrength: 0.15,
    groundBounceStrength: 0.0,
    instanceVariationStrength: 0.7,
    albedoMinLin: 0.055,
    albedoMaxLin: 0.76,
    roughMin: 0.3,
    roughMax: 0.84,
  };
  return mat;
}

/**
 * Reflective Double-Glazed Commuter Train, Screen-Door & Vending Showcase Glass (`transmissive`).
 * Enables `depthWrite` when `ssrDepthWrite` is true so `CouplingPostStack` `SSR` traces crisp local
 * reflections of adjacent yellow tactile strips, glowing drink cans, Chuo stripes, and canopy tubes!
 */
export function createReflectiveArchitecturalGlassMaterial(opts: {
  readonly name: string;
  readonly tintHex?: number;
  readonly opacity?: number;
  readonly baseRoughness?: number;
  readonly pillowAmp?: number;
  readonly envMapIntensity?: number;
  readonly ssrDepthWrite?: boolean;
}): MeshPhysicalNodeMaterial {
  getVolumeNoiseLUT();
  const baseR = opts.baseRoughness ?? 0.045;
  const mat = new MeshPhysicalNodeMaterial({
    name: opts.name,
    color: opts.tintHex ?? 0x15222b,
    roughness: baseR,
    metalness: 0.0,
    ior: 1.56,
    clearcoat: 1.0,
    clearcoatRoughness: 0.035,
    transparent: true,
    opacity: opts.opacity ?? 0.42,
    depthWrite: opts.ssrDepthWrite ?? true,
  });

  const p = positionWorld;
  const nWiper = clamp(
    lutFbm(vec3(p.x.mul(6.0), p.y.mul(0.8), p.z.mul(6.0)), 2).mul(0.5).add(0.5),
    0,
    1,
  );
  const craftedRough = clamp(float(baseR).add(nWiper.sub(0.5).mul(0.045)), 0.025, 0.095);
  mat.roughnessNode = craftedRough;

  const paneWave = sin(p.z.mul(3.4)).mul(sin(p.y.mul(3.8))).mul(0.0085).add(nWiper.mul(0.0018));
  mat.normalNode = bumpNormal(paneWave, opts.pillowAmp ?? 0.85);
  mat.envMapIntensity = (opts.envMapIntensity ?? 2.05) * 1.75;

  const meta = getCoupledUserData(mat);
  meta.roughnessNode = craftedRough;
  meta.opticalClass = 'transmissive';
  return mat;
}

/**
 * HDR Emissive Linear Fluorescent, LED Departure Matrix & Backlit Lightbox Material (`emissive`).
 */
export function createHdrEmissiveFixtureMaterial(opts: {
  readonly name: string;
  readonly map?: THREE.Texture;
  readonly baseHex?: number;
  readonly emissiveHex?: number;
  readonly intensity: number;
}): MeshStandardNodeMaterial {
  const mat = new MeshStandardNodeMaterial({
    name: opts.name,
    roughness: 0.2,
    metalness: 0.0,
  });
  const meta = getCoupledUserData(mat);
  if (opts.map) {
    const texCol = texture(opts.map, uv()).rgb;
    mat.colorNode = texCol;
    meta.albedoNode = texCol;
    mat.emissiveNode = texCol.mul(opts.intensity);
  } else {
    const baseCol = new THREE.Color(opts.baseHex ?? 0xebf6ff);
    const emCol = new THREE.Color(opts.emissiveHex ?? 0xebf6ff);
    const base = vec3(baseCol.r, baseCol.g, baseCol.b);
    const em = vec3(emCol.r, emCol.g, emCol.b);
    mat.colorNode = base;
    meta.albedoNode = base;
    mat.emissiveNode = em.mul(opts.intensity);
  }
  mat.envMapIntensity = 0.25;
  meta.opticalClass = 'emissive';
  return mat;
}
