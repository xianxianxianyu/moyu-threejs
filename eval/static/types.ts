export type VerificationStage = 'LAW' | 'LENS';
export type FaultOwner = 'GEOMETRY' | 'LAYOUT' | 'MATERIAL' | 'LIGHT';
export type LensId = 'photoreal' | 'anime';
export type AttachmentKind = 'ground' | 'rest' | 'anchor' | 'foliage-card' | 'water-plane' | 'decal';
export type ContactMode = 'organic-grow' | 'weathered-rest' | 'clean-gasket';
export type OpticalClass = 'dielectric' | 'metal' | 'transmissive' | 'emissive';

export type Band2 = readonly [number, number];
export type Vec3Tuple = readonly [number, number, number];
export type BBoxPx = readonly [number, number, number, number];

export interface CoverageLedger {
  readonly totalMeshes: number;
  readonly checkedMeshes: number;
}

export interface Fault {
  readonly stage: VerificationStage;
  readonly rule: string;
  readonly status: 'FAIL';
  readonly mesh: string;
  readonly material?: string;
  readonly worldPos?: Vec3Tuple;
  readonly screenSharePct?: number;
  readonly measured: number | string | Readonly<Record<string, number>>;
  readonly expectedBand: Band2 | string | Readonly<Record<string, number>>;
  readonly bboxPx?: BBoxPx;
  readonly physicalCause: string;
  readonly owner: FaultOwner;
}

export interface DatumPerspectiveCamera {
  readonly pos: Vec3Tuple;
  readonly target: Vec3Tuple;
  readonly fov: number;
  readonly near?: number;
  readonly far?: number;
}

export interface DatumOrthoTopCamera {
  readonly pos: Vec3Tuple;
  readonly target: Vec3Tuple;
  readonly orthoHalfHeight: number;
  readonly near?: number;
  readonly far?: number;
}

export interface DatumCameras {
  readonly hero: DatumPerspectiveCamera;
  readonly oblique_45: DatumPerspectiveCamera;
  readonly ortho_top: DatumOrthoTopCamera;
}

export type GaugeMeasureKind =
  | 'span-x'
  | 'span-y'
  | 'span-z'
  | 'min-span-xz'
  | 'max-span-xz'
  | 'inner-gap-x'
  | 'inner-gap-z'
  | 'center-dist-x'
  | 'center-dist-z'
  | 'center-dist-xz'
  | 'vertical-clearance'
  | 'top-offset-y';

export interface DatumGaugeSpec {
  readonly measure: GaugeMeasureKind;
  readonly targets: readonly [string] | readonly [string, string];
  readonly bandM: Band2;
  readonly nominalM?: number;
}

export interface DatumAttachmentOverride {
  readonly kind: AttachmentKind;
  readonly parent?: string;
}

export interface DatumSpec {
  readonly sceneId: string;
  readonly title: string;
  readonly lens: LensId;
  readonly units: 'meters';
  readonly heroReference: string;
  readonly references: readonly string[];
  readonly sun: {
    readonly azimuthDeg: number;
    readonly elevationDeg: number;
  };
  readonly cameras: DatumCameras;
  readonly gauges: Readonly<Record<string, DatumGaugeSpec>>;
  readonly sceneGlb?: string;
  readonly sceneModule?: string;
  readonly attachments?: Readonly<Record<string, DatumAttachmentOverride>>;
  /** Defaults to `true` for all real scenes; `false` allowed only in tiny unit self-test fixtures. */
  readonly horizonClosure?: boolean;
}

export interface LensStructuredCraftProfile {
  readonly enabled: boolean;
  readonly minEdgeRoughnessDelta: number;
  readonly minEdgeAlbedoDelta: number;
  readonly minStructureAnisotropyP85: number;
}

export interface LensOpticsProfile {
  readonly transmissiveContrastMin: number;
  readonly transmissiveGradP75Min: number;
  readonly grazingSpecularEnabled: boolean;
  readonly grazingMaxRoughness: number;
  readonly grazingBeautyOverAlbedoMin: number;
}

export interface LensInstanceVariationProfile {
  readonly minScreenSharePct: number;
  readonly minFamilyInstances: number;
  readonly minInstanceSpread: number;
}

export interface LensRadiometricBounceProfile {
  readonly enabled: boolean;
  readonly maxJunctionDepthDeltaM: number;
  readonly maxNormalDot: number;
  readonly minDonorWarmAdvantage: number;
  readonly minBounceIrradianceLift: number;
  readonly minBounceWarmBleed: number;
}

export interface LensSilhouetteSpreadProfile {
  readonly enabled: boolean;
  readonly minContrastBeautyLin: number;
  readonly minDepthDeltaM: number;
  readonly edgeSpreadPxBand: Band2;
}

export interface LensPainterlyBrushworkProfile {
  readonly enabled: boolean;
  readonly block4StrokeDeltaBand: Band2;
  readonly minStrokeCoherenceRatio: number;
}

export interface LensSunlitLightWrapProfile {
  readonly enabled: boolean;
  readonly minBrightDonorLin: number;
  readonly minDarkSideWrap: number;
}

export interface LensCrossBoundaryCouplingProfile {
  readonly radiometricBounce: LensRadiometricBounceProfile;
  readonly silhouetteSpread: LensSilhouetteSpreadProfile;
  readonly painterlyBrushwork: LensPainterlyBrushworkProfile;
  readonly sunlitLightWrap: LensSunlitLightWrapProfile;
}

export interface LensBoundaryColorContinuityProfile {
  readonly enabled: boolean;
  readonly maxContactDepthDeltaM: number;
  readonly organicMaxContactDepthDeltaM: number;
  readonly minGrooveAlbedoRatio: number;
  readonly minGrooveChromaRatio: number;
  readonly chromaShoulderFloor: number;
  readonly minGrooveShadingRatio: number;
  readonly organicMaxDeltaEOklabP75: number;
  readonly monotonicBounceEnabled: boolean;
  readonly minActiveBouncePull: number;
  readonly minNearOverMidBounceRatio: number;
  readonly minBounceDeficit: number;
}

export interface LensDepthPlaneSeparationProfile {
  readonly enabled: boolean;
  readonly nearMaxM: number;
  readonly midMaxM: number;
  readonly minBandPixelShare: number;
  readonly minBandLumaSpread: number;
  readonly minContrastDecay: number;
  readonly minReferenceContrast: number;
}

export interface LensCavityOcclusionProfile {
  readonly enabled: boolean;
  readonly ceilingNormalYMax: number;
  readonly facadeNormalYMin: number;
  readonly minCeilingPixelShare: number;
  readonly minFacadePixelShare: number;
  readonly maxCeilingToFacadeRatio: number;
}

export interface LensMultiScaleDetailSpectrumProfile {
  readonly enabled: boolean;
  readonly minScreenShare: number;
  readonly minRoughnessMedian: number;
  readonly maxMedianDepthM: number;
  readonly erodePx: number;
  readonly minHfRms: number;
  readonly periodicLagRangePx: Band2;
  readonly maxPeriodicPeak: number;
  readonly minAutocorrSignalRms: number;
  readonly minAutocorrProminence: number;
}

export interface LensProfile {
  readonly lensId: LensId;
  readonly description: string;
  readonly minScreenSharePct: number;
  readonly litShadowSharePct: number;
  readonly largeSurfaceSharePct: number;
  readonly albedo: {
    readonly dielectricSrgbBand: Band2;
    readonly dielectricLinearBand: Band2;
    readonly metalSrgbBand: Band2;
    readonly forbiddenMidMetallicBand: Band2;
    readonly maxMidMetallicShare: number;
    readonly intraFaceHfNoiseBand: Band2;
  };
  readonly microSurface: {
    readonly largeSurfaceRoughnessIqrBand: Band2;
    readonly normalMicroHfBand: Band2;
    readonly structuredCraft: LensStructuredCraftProfile;
  };
  readonly shading: {
    readonly terminatorGradBand: Band2;
    readonly lumaClusterCountBand: Band2;
    readonly keyShadowRatioMin: number;
    readonly shadowKeyHueShiftDegBand: Band2;
    readonly contactAoDropMin: number;
    readonly contactMaxDepthDeltaM: number;
  };
  readonly optics: LensOpticsProfile;
  readonly instanceVariation: LensInstanceVariationProfile;
  readonly crossBoundaryCoupling: LensCrossBoundaryCouplingProfile;
  readonly boundaryColorContinuity: LensBoundaryColorContinuityProfile;
  readonly depthPlaneSeparation: LensDepthPlaneSeparationProfile;
  readonly cavityOcclusion: LensCavityOcclusionProfile;
  readonly multiScaleDetailSpectrum: LensMultiScaleDetailSpectrumProfile | null;
  readonly relight: {
    readonly azimuthDeltaDeg: 90;
    readonly maxBlackCrushShare: number;
    readonly maxWhiteClipShare: number;
    readonly minDirectionalRelightDelta: number;
    readonly maxBakedShadowFreezeShare: number;
  };
}

export interface LawMeshAudit {
  readonly mesh: string;
  readonly material: string;
  readonly attachment: AttachmentKind;
  readonly supportParent: string | null;
  readonly grounded: boolean;
  readonly triangles: number;
  readonly surfaceAreaM2: number;
  readonly orthoTriadAreaShare: number;
  readonly bevelCreaseMPerM2: number;
  readonly minThicknessMm: number;
  readonly embedMm: number;
  readonly worldPos: Vec3Tuple;
}

export interface LawGaugeAudit {
  readonly id: string;
  readonly measure: GaugeMeasureKind;
  readonly targets: readonly string[];
  readonly measuredM: number;
  readonly bandM: Band2;
  readonly deltaMm: number;
  readonly pass: boolean;
}

export interface LawScaleDensityAudit {
  readonly macroShare: number;
  readonly mesoShare: number;
  readonly microShare: number;
  readonly mesoCreaseEdges: number;
  readonly microCreaseEdges: number;
}

export interface LawHorizonClosureAudit {
  readonly checked: boolean;
  readonly totalRays: number;
  readonly missedRays: number;
  readonly subHorizonVoidShare: number;
  readonly oblique45TotalRays?: number;
  readonly oblique45MissedRays?: number;
  readonly oblique45VoidShare?: number;
  readonly roam360TotalRays?: number;
  readonly roam360MissedRays?: number;
  readonly roam360VoidShare?: number;
  readonly failingAzimuthsDeg?: readonly number[];
  readonly pass: boolean;
}

export interface LawStyleSourceAudit {
  readonly filePath: string;
  readonly hardcodedCoordHits: number;
  readonly pass: boolean;
}

export interface LawSceneSourceAudit {
  readonly filePath: string;
  readonly cameraDependentBakeHits: number;
  readonly pass: boolean;
}

export interface LawReport {
  readonly sceneId: string;
  readonly stage: 'LAW';
  readonly status: 'PASS' | 'FAIL';
  readonly durationMs: number;
  readonly coverage: CoverageLedger;
  readonly scaleDensity: LawScaleDensityAudit;
  readonly horizonClosure: LawHorizonClosureAudit;
  readonly styleOps: readonly LawStyleSourceAudit[];
  readonly sceneSources?: readonly LawSceneSourceAudit[];
  readonly gauges: readonly LawGaugeAudit[];
  readonly meshes: readonly LawMeshAudit[];
  readonly faults: readonly Fault[];
}

export interface LensInstanceFamilyAudit {
  readonly familyId: string;
  readonly members: readonly string[];
  readonly crossInstanceSpread: number;
  readonly relAlbedoSpread: number;
  readonly roughnessSpread: number;
  readonly warmCoolSpread: number;
  readonly chromaSpread: number;
  readonly ambientIrrSpread: number;
  readonly pass: boolean;
}

export interface LensDepthBandStats {
  readonly band: 'near' | 'mid' | 'far';
  readonly pixelCount: number;
  readonly screenSharePct: number;
  readonly medianLuma: number;
  readonly lumaIqr: number;
  readonly meanGrad: number;
  readonly active: boolean;
}

export interface LensDepthPlaneAudit {
  readonly activeBandCount: number;
  readonly bands: readonly LensDepthBandStats[];
  readonly bandLumaSpread: number;
  readonly contrastDecayRatio: number;
  readonly evaluated: boolean;
  readonly pass: boolean;
}

export interface LensCavityOcclusionAudit {
  readonly ceilingPixels: number;
  readonly ceilingSharePct: number;
  readonly facadePixels: number;
  readonly facadeSharePct: number;
  readonly ceilingMedianLuma: number;
  readonly facadeMedianLuma: number;
  readonly ceilingToFacadeRatio: number;
  readonly dominantCeilingMesh: string | null;
  readonly evaluated: boolean;
  readonly pass: boolean;
}

export interface LensObjectAudit {
  readonly objectId: number;
  readonly mesh: string;
  readonly material: string;
  readonly opticalClass: OpticalClass;
  readonly pixelCount: number;
  readonly screenSharePct: number;
  readonly evaluatedOptics: boolean;
  readonly bboxPx?: BBoxPx;
  readonly worldPos: Vec3Tuple;
  readonly metrics?: {
    readonly albedoSrgbMedian: number;
    readonly albedoSrgbP10: number;
    readonly albedoSrgbP90: number;
    readonly albedoLinearMedian: number;
    readonly albedoHfNoise: number;
    readonly metallicMedian: number;
    readonly midMetallicShare: number;
    readonly roughnessMedian: number;
    readonly roughnessIqr: number;
    readonly normalMicroHf: number;
    readonly terminatorGrad: number;
    readonly lumaClusters: number;
    readonly keyShadowRatio: number;
    readonly shadowKeyHueShiftDeg: number;
    readonly contactAoDrop: number;
    readonly transmissiveContrast: number;
    readonly transmissiveGradP75: number;
    readonly grazingBeautyP95: number;
    readonly edgeRoughnessDelta: number;
    readonly edgeAlbedoDelta: number;
    readonly structureAnisotropyP85: number;
    readonly bounceIrradianceLift: number;
    readonly bounceWarmBleed: number;
    readonly silhouetteSpreadPx: number;
    readonly sunlitDarkSideWrap: number;
    readonly strokeBlock4Delta: number;
    readonly strokePixel1Noise: number;
    readonly strokeCoherenceRatio: number;
    readonly boundaryGrooveAlbedoRatio?: number;
    readonly boundaryGrooveChromaRatio?: number;
    readonly boundaryGrooveShadingRatio?: number;
    readonly boundaryOrganicDeltaEOklabP75?: number;
    readonly boundaryNearBouncePull?: number;
    readonly boundaryMidBouncePull?: number;
    readonly medianDepthM?: number;
    readonly detailHfRms?: number;
    readonly detailHfRmsBeauty?: number;
    readonly detailHfRmsAlbedo?: number;
    readonly periodicAutocorrPeak?: number;
    readonly periodicAutocorrLagPx?: number;
    readonly relightBlackCrushShare: number;
    readonly relightWhiteClipShare: number;
    readonly relightMeanDelta: number;
    readonly bakedShadowFreezeShare: number;
  };
}

export interface LensReport {
  readonly sceneId: string;
  readonly lens: LensId;
  readonly backend: 'WebGPU' | 'WebGL2';
  readonly stage: 'LENS';
  readonly mode?: 'full' | 'clay-hierarchy';
  readonly status: 'PASS' | 'FAIL' | 'BLOCKED_BY_LAW';
  readonly durationMs: number;
  readonly coverage: CoverageLedger;
  readonly unknownObjectIdPixels: number;
  readonly strips?: {
    readonly clay?: string;
    readonly beauty?: string;
    readonly honesty?: string;
    readonly clayHierarchy?: string;
  };
  readonly aovs?: Readonly<Record<string, string>>;
  readonly depthPlaneHierarchy?: LensDepthPlaneAudit;
  readonly cavityOcclusion?: LensCavityOcclusionAudit;
  readonly instanceFamilies?: readonly LensInstanceFamilyAudit[];
  readonly objects: readonly LensObjectAudit[];
  readonly faults: readonly Fault[];
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function readString(obj: Record<string, unknown>, key: string, ctx: string): string {
  const val = obj[key];
  if (typeof val !== 'string' || val.length === 0) {
    throw new Error(`${ctx}.${key}: expected non-empty string`);
  }
  return val;
}

function readNumber(obj: Record<string, unknown>, key: string, ctx: string): number {
  const val = obj[key];
  if (typeof val !== 'number' || !Number.isFinite(val)) {
    throw new Error(`${ctx}.${key}: expected finite number`);
  }
  return val;
}

function readBoolean(obj: Record<string, unknown>, key: string, ctx: string): boolean {
  const val = obj[key];
  if (typeof val !== 'boolean') {
    throw new Error(`${ctx}.${key}: expected boolean`);
  }
  return val;
}

function readBand2(obj: Record<string, unknown>, key: string, ctx: string): Band2 {
  const val = obj[key];
  if (
    !Array.isArray(val) ||
    val.length !== 2 ||
    typeof val[0] !== 'number' ||
    typeof val[1] !== 'number' ||
    !Number.isFinite(val[0]) ||
    !Number.isFinite(val[1]) ||
    val[0] > val[1]
  ) {
    throw new Error(`${ctx}.${key}: expected [min, max] numeric band with min <= max`);
  }
  return [val[0], val[1]];
}

function readVec3(obj: Record<string, unknown>, key: string, ctx: string): Vec3Tuple {
  const val = obj[key];
  if (
    !Array.isArray(val) ||
    val.length !== 3 ||
    typeof val[0] !== 'number' ||
    typeof val[1] !== 'number' ||
    typeof val[2] !== 'number' ||
    !Number.isFinite(val[0]) ||
    !Number.isFinite(val[1]) ||
    !Number.isFinite(val[2])
  ) {
    throw new Error(`${ctx}.${key}: expected [x, y, z] finite numeric tuple`);
  }
  return [val[0], val[1], val[2]];
}

export function isLensId(v: unknown): v is LensId {
  return v === 'photoreal' || v === 'anime';
}

export function isAttachmentKind(v: unknown): v is AttachmentKind {
  return (
    v === 'ground' ||
    v === 'rest' ||
    v === 'anchor' ||
    v === 'foliage-card' ||
    v === 'water-plane' ||
    v === 'decal'
  );
}

export function isContactMode(v: unknown): v is ContactMode {
  return v === 'organic-grow' || v === 'weathered-rest' || v === 'clean-gasket';
}

const VALID_GAUGE_MEASURES = new Set<GaugeMeasureKind>([
  'span-x',
  'span-y',
  'span-z',
  'min-span-xz',
  'max-span-xz',
  'inner-gap-x',
  'inner-gap-z',
  'center-dist-x',
  'center-dist-z',
  'center-dist-xz',
  'vertical-clearance',
  'top-offset-y',
]);

function isGaugeMeasureKind(v: unknown): v is GaugeMeasureKind {
  return typeof v === 'string' && VALID_GAUGE_MEASURES.has(v as GaugeMeasureKind);
}

export function parseDatumSpec(raw: unknown, ctx = 'datum.json'): DatumSpec {
  if (!isRecord(raw)) throw new Error(`${ctx}: expected JSON object`);
  const lens = raw.lens;
  if (!isLensId(lens)) throw new Error(`${ctx}.lens: expected "photoreal" | "anime"`);
  if (raw.units !== 'meters') throw new Error(`${ctx}.units: expected "meters"`);

  const refsRaw = raw.references;
  if (!Array.isArray(refsRaw) || !refsRaw.every((x): x is string => typeof x === 'string' && x.length > 0)) {
    throw new Error(`${ctx}.references: expected string[]`);
  }

  if (!isRecord(raw.sun)) throw new Error(`${ctx}.sun: expected object`);
  if (!isRecord(raw.cameras)) throw new Error(`${ctx}.cameras: expected object`);
  if (!isRecord(raw.cameras.hero)) throw new Error(`${ctx}.cameras.hero: expected object`);
  if (!isRecord(raw.cameras.oblique_45)) throw new Error(`${ctx}.cameras.oblique_45: expected object`);
  if (!isRecord(raw.cameras.ortho_top)) throw new Error(`${ctx}.cameras.ortho_top: expected object`);

  const parsePersp = (c: Record<string, unknown>, label: string): DatumPerspectiveCamera => ({
    pos: readVec3(c, 'pos', label),
    target: readVec3(c, 'target', label),
    fov: readNumber(c, 'fov', label),
    near: typeof c.near === 'number' ? c.near : undefined,
    far: typeof c.far === 'number' ? c.far : undefined,
  });

  const orthoRaw = raw.cameras.ortho_top;
  const orthoTop: DatumOrthoTopCamera = {
    pos: readVec3(orthoRaw, 'pos', `${ctx}.cameras.ortho_top`),
    target: readVec3(orthoRaw, 'target', `${ctx}.cameras.ortho_top`),
    orthoHalfHeight: readNumber(orthoRaw, 'orthoHalfHeight', `${ctx}.cameras.ortho_top`),
    near: typeof orthoRaw.near === 'number' ? orthoRaw.near : undefined,
    far: typeof orthoRaw.far === 'number' ? orthoRaw.far : undefined,
  };

  if (!isRecord(raw.gauges)) throw new Error(`${ctx}.gauges: expected object`);
  const gauges: Record<string, DatumGaugeSpec> = {};
  for (const [gid, gval] of Object.entries(raw.gauges)) {
    const gctx = `${ctx}.gauges.${gid}`;
    if (!isRecord(gval)) throw new Error(`${gctx}: expected object`);
    if (!isGaugeMeasureKind(gval.measure)) {
      throw new Error(`${gctx}.measure: invalid measure kind "${String(gval.measure)}"`);
    }
    const t = gval.targets;
    if (
      !Array.isArray(t) ||
      (t.length !== 1 && t.length !== 2) ||
      !t.every((s): s is string => typeof s === 'string' && s.length > 0)
    ) {
      throw new Error(`${gctx}.targets: expected 1 or 2 target names`);
    }
    const targets: readonly [string] | readonly [string, string] =
      t.length === 1 ? [t[0]] : [t[0], t[1]];
    gauges[gid] = {
      measure: gval.measure,
      targets,
      bandM: readBand2(gval, 'bandM', gctx),
      nominalM: typeof gval.nominalM === 'number' ? gval.nominalM : undefined,
    };
  }

  let attachments: Record<string, DatumAttachmentOverride> | undefined;
  if (raw.attachments !== undefined) {
    if (!isRecord(raw.attachments)) throw new Error(`${ctx}.attachments: expected object`);
    attachments = {};
    for (const [mName, aVal] of Object.entries(raw.attachments)) {
      if (!isRecord(aVal) || !isAttachmentKind(aVal.kind)) {
        throw new Error(`${ctx}.attachments.${mName}: invalid attachment kind`);
      }
      attachments[mName] = {
        kind: aVal.kind,
        parent: typeof aVal.parent === 'string' ? aVal.parent : undefined,
      };
    }
  }

  if (raw.horizonClosure !== undefined && typeof raw.horizonClosure !== 'boolean') {
    throw new Error(`${ctx}.horizonClosure: expected boolean when specified`);
  }

  return {
    sceneId: readString(raw, 'sceneId', ctx),
    title: readString(raw, 'title', ctx),
    lens,
    units: 'meters',
    heroReference: readString(raw, 'heroReference', ctx),
    references: refsRaw,
    sun: {
      azimuthDeg: readNumber(raw.sun, 'azimuthDeg', `${ctx}.sun`),
      elevationDeg: readNumber(raw.sun, 'elevationDeg', `${ctx}.sun`),
    },
    cameras: {
      hero: parsePersp(raw.cameras.hero, `${ctx}.cameras.hero`),
      oblique_45: parsePersp(raw.cameras.oblique_45, `${ctx}.cameras.oblique_45`),
      ortho_top: orthoTop,
    },
    gauges,
    sceneGlb: typeof raw.sceneGlb === 'string' ? raw.sceneGlb : undefined,
    sceneModule: typeof raw.sceneModule === 'string' ? raw.sceneModule : undefined,
    attachments,
    horizonClosure: typeof raw.horizonClosure === 'boolean' ? raw.horizonClosure : undefined,
  };
}

export function parseLensProfile(raw: unknown, ctx = 'lens.json'): LensProfile {
  if (!isRecord(raw)) throw new Error(`${ctx}: expected JSON object`);
  const lensId = raw.lensId;
  if (!isLensId(lensId)) throw new Error(`${ctx}.lensId: expected "photoreal" | "anime"`);
  if (!isRecord(raw.albedo)) throw new Error(`${ctx}.albedo: expected object`);
  if (!isRecord(raw.microSurface)) throw new Error(`${ctx}.microSurface: expected object`);
  if (!isRecord(raw.microSurface.structuredCraft)) {
    throw new Error(`${ctx}.microSurface.structuredCraft: expected object`);
  }
  if (!isRecord(raw.shading)) throw new Error(`${ctx}.shading: expected object`);
  if (!isRecord(raw.optics)) throw new Error(`${ctx}.optics: expected object`);
  if (!isRecord(raw.instanceVariation)) throw new Error(`${ctx}.instanceVariation: expected object`);
  if (!isRecord(raw.crossBoundaryCoupling)) {
    throw new Error(`${ctx}.crossBoundaryCoupling: expected object`);
  }
  const bcc = raw.boundaryColorContinuity;
  const bccCtx = `${ctx}.boundaryColorContinuity`;
  if (!isRecord(bcc)) {
    throw new Error(`${bccCtx}: expected object`);
  }
  const dps = raw.depthPlaneSeparation;
  const dpsCtx = `${ctx}.depthPlaneSeparation`;
  if (!isRecord(dps)) {
    throw new Error(`${dpsCtx}: expected object`);
  }
  const cav = raw.cavityOcclusion;
  const cavCtx = `${ctx}.cavityOcclusion`;
  if (!isRecord(cav)) {
    throw new Error(`${cavCtx}: expected object`);
  }
  const msdRaw = raw.multiScaleDetailSpectrum;
  const msdCtx = `${ctx}.multiScaleDetailSpectrum`;
  if (msdRaw !== null && !isRecord(msdRaw)) {
    throw new Error(`${msdCtx}: expected object or null`);
  }
  if (!isRecord(raw.relight)) throw new Error(`${ctx}.relight: expected object`);
  if (raw.relight.azimuthDeltaDeg !== 90) {
    throw new Error(`${ctx}.relight.azimuthDeltaDeg: expected 90`);
  }

  const sc = raw.microSurface.structuredCraft;
  const scCtx = `${ctx}.microSurface.structuredCraft`;
  const op = raw.optics;
  const opCtx = `${ctx}.optics`;
  const iv = raw.instanceVariation;
  const ivCtx = `${ctx}.instanceVariation`;
  const cbc = raw.crossBoundaryCoupling;
  const rb = cbc.radiometricBounce;
  const rbCtx = `${ctx}.crossBoundaryCoupling.radiometricBounce`;
  if (!isRecord(rb)) throw new Error(`${rbCtx}: expected object`);
  const ss = cbc.silhouetteSpread;
  const ssCtx = `${ctx}.crossBoundaryCoupling.silhouetteSpread`;
  if (!isRecord(ss)) throw new Error(`${ssCtx}: expected object`);
  const pb = cbc.painterlyBrushwork;
  const pbCtx = `${ctx}.crossBoundaryCoupling.painterlyBrushwork`;
  if (!isRecord(pb)) throw new Error(`${pbCtx}: expected object`);
  const lw = cbc.sunlitLightWrap;
  const lwCtx = `${ctx}.crossBoundaryCoupling.sunlitLightWrap`;
  if (!isRecord(lw)) throw new Error(`${lwCtx}: expected object`);

  return {
    lensId,
    description: readString(raw, 'description', ctx),
    minScreenSharePct: readNumber(raw, 'minScreenSharePct', ctx),
    litShadowSharePct: readNumber(raw, 'litShadowSharePct', ctx),
    largeSurfaceSharePct: readNumber(raw, 'largeSurfaceSharePct', ctx),
    albedo: {
      dielectricSrgbBand: readBand2(raw.albedo, 'dielectricSrgbBand', `${ctx}.albedo`),
      dielectricLinearBand: readBand2(raw.albedo, 'dielectricLinearBand', `${ctx}.albedo`),
      metalSrgbBand: readBand2(raw.albedo, 'metalSrgbBand', `${ctx}.albedo`),
      forbiddenMidMetallicBand: readBand2(raw.albedo, 'forbiddenMidMetallicBand', `${ctx}.albedo`),
      maxMidMetallicShare: readNumber(raw.albedo, 'maxMidMetallicShare', `${ctx}.albedo`),
      intraFaceHfNoiseBand: readBand2(raw.albedo, 'intraFaceHfNoiseBand', `${ctx}.albedo`),
    },
    microSurface: {
      largeSurfaceRoughnessIqrBand: readBand2(raw.microSurface, 'largeSurfaceRoughnessIqrBand', `${ctx}.microSurface`),
      normalMicroHfBand: readBand2(raw.microSurface, 'normalMicroHfBand', `${ctx}.microSurface`),
      structuredCraft: {
        enabled: readBoolean(sc, 'enabled', scCtx),
        minEdgeRoughnessDelta: readNumber(sc, 'minEdgeRoughnessDelta', scCtx),
        minEdgeAlbedoDelta: readNumber(sc, 'minEdgeAlbedoDelta', scCtx),
        minStructureAnisotropyP85: readNumber(sc, 'minStructureAnisotropyP85', scCtx),
      },
    },
    shading: {
      terminatorGradBand: readBand2(raw.shading, 'terminatorGradBand', `${ctx}.shading`),
      lumaClusterCountBand: readBand2(raw.shading, 'lumaClusterCountBand', `${ctx}.shading`),
      keyShadowRatioMin: readNumber(raw.shading, 'keyShadowRatioMin', `${ctx}.shading`),
      shadowKeyHueShiftDegBand: readBand2(raw.shading, 'shadowKeyHueShiftDegBand', `${ctx}.shading`),
      contactAoDropMin: readNumber(raw.shading, 'contactAoDropMin', `${ctx}.shading`),
      contactMaxDepthDeltaM: readNumber(raw.shading, 'contactMaxDepthDeltaM', `${ctx}.shading`),
    },
    optics: {
      transmissiveContrastMin: readNumber(op, 'transmissiveContrastMin', opCtx),
      transmissiveGradP75Min: readNumber(op, 'transmissiveGradP75Min', opCtx),
      grazingSpecularEnabled: readBoolean(op, 'grazingSpecularEnabled', opCtx),
      grazingMaxRoughness: readNumber(op, 'grazingMaxRoughness', opCtx),
      grazingBeautyOverAlbedoMin: readNumber(op, 'grazingBeautyOverAlbedoMin', opCtx),
    },
    instanceVariation: {
      minScreenSharePct: readNumber(iv, 'minScreenSharePct', ivCtx),
      minFamilyInstances: readNumber(iv, 'minFamilyInstances', ivCtx),
      minInstanceSpread: readNumber(iv, 'minInstanceSpread', ivCtx),
    },
    crossBoundaryCoupling: {
      radiometricBounce: {
        enabled: readBoolean(rb, 'enabled', rbCtx),
        maxJunctionDepthDeltaM: readNumber(rb, 'maxJunctionDepthDeltaM', rbCtx),
        maxNormalDot: readNumber(rb, 'maxNormalDot', rbCtx),
        minDonorWarmAdvantage: readNumber(rb, 'minDonorWarmAdvantage', rbCtx),
        minBounceIrradianceLift: readNumber(rb, 'minBounceIrradianceLift', rbCtx),
        minBounceWarmBleed: readNumber(rb, 'minBounceWarmBleed', rbCtx),
      },
      silhouetteSpread: {
        enabled: readBoolean(ss, 'enabled', ssCtx),
        minContrastBeautyLin: readNumber(ss, 'minContrastBeautyLin', ssCtx),
        minDepthDeltaM: readNumber(ss, 'minDepthDeltaM', ssCtx),
        edgeSpreadPxBand: readBand2(ss, 'edgeSpreadPxBand', ssCtx),
      },
      painterlyBrushwork: {
        enabled: readBoolean(pb, 'enabled', pbCtx),
        block4StrokeDeltaBand: readBand2(pb, 'block4StrokeDeltaBand', pbCtx),
        minStrokeCoherenceRatio: readNumber(pb, 'minStrokeCoherenceRatio', pbCtx),
      },
      sunlitLightWrap: {
        enabled: readBoolean(lw, 'enabled', lwCtx),
        minBrightDonorLin: readNumber(lw, 'minBrightDonorLin', lwCtx),
        minDarkSideWrap: readNumber(lw, 'minDarkSideWrap', lwCtx),
      },
    },
    boundaryColorContinuity: {
      enabled: readBoolean(bcc, 'enabled', bccCtx),
      maxContactDepthDeltaM: readNumber(bcc, 'maxContactDepthDeltaM', bccCtx),
      organicMaxContactDepthDeltaM: readNumber(bcc, 'organicMaxContactDepthDeltaM', bccCtx),
      minGrooveAlbedoRatio: readNumber(bcc, 'minGrooveAlbedoRatio', bccCtx),
      minGrooveChromaRatio: readNumber(bcc, 'minGrooveChromaRatio', bccCtx),
      chromaShoulderFloor: readNumber(bcc, 'chromaShoulderFloor', bccCtx),
      minGrooveShadingRatio: readNumber(bcc, 'minGrooveShadingRatio', bccCtx),
      organicMaxDeltaEOklabP75: readNumber(bcc, 'organicMaxDeltaEOklabP75', bccCtx),
      monotonicBounceEnabled: readBoolean(bcc, 'monotonicBounceEnabled', bccCtx),
      minActiveBouncePull: readNumber(bcc, 'minActiveBouncePull', bccCtx),
      minNearOverMidBounceRatio: readNumber(bcc, 'minNearOverMidBounceRatio', bccCtx),
      minBounceDeficit: readNumber(bcc, 'minBounceDeficit', bccCtx),
    },
    depthPlaneSeparation: {
      enabled: readBoolean(dps, 'enabled', dpsCtx),
      nearMaxM: readNumber(dps, 'nearMaxM', dpsCtx),
      midMaxM: readNumber(dps, 'midMaxM', dpsCtx),
      minBandPixelShare: readNumber(dps, 'minBandPixelShare', dpsCtx),
      minBandLumaSpread: readNumber(dps, 'minBandLumaSpread', dpsCtx),
      minContrastDecay: readNumber(dps, 'minContrastDecay', dpsCtx),
      minReferenceContrast: readNumber(dps, 'minReferenceContrast', dpsCtx),
    },
    cavityOcclusion: {
      enabled: readBoolean(cav, 'enabled', cavCtx),
      ceilingNormalYMax: readNumber(cav, 'ceilingNormalYMax', cavCtx),
      facadeNormalYMin: readNumber(cav, 'facadeNormalYMin', cavCtx),
      minCeilingPixelShare: readNumber(cav, 'minCeilingPixelShare', cavCtx),
      minFacadePixelShare: readNumber(cav, 'minFacadePixelShare', cavCtx),
      maxCeilingToFacadeRatio: readNumber(cav, 'maxCeilingToFacadeRatio', cavCtx),
    },
    multiScaleDetailSpectrum: msdRaw
      ? {
          enabled: readBoolean(msdRaw, 'enabled', msdCtx),
          minScreenShare: readNumber(msdRaw, 'minScreenShare', msdCtx),
          minRoughnessMedian: readNumber(msdRaw, 'minRoughnessMedian', msdCtx),
          maxMedianDepthM: readNumber(msdRaw, 'maxMedianDepthM', msdCtx),
          erodePx: readNumber(msdRaw, 'erodePx', msdCtx),
          minHfRms: readNumber(msdRaw, 'minHfRms', msdCtx),
          periodicLagRangePx: readBand2(msdRaw, 'periodicLagRangePx', msdCtx),
          maxPeriodicPeak: readNumber(msdRaw, 'maxPeriodicPeak', msdCtx),
          minAutocorrSignalRms: readNumber(msdRaw, 'minAutocorrSignalRms', msdCtx),
          minAutocorrProminence: readNumber(msdRaw, 'minAutocorrProminence', msdCtx),
        }
      : null,
    relight: {
      azimuthDeltaDeg: 90,
      maxBlackCrushShare: readNumber(raw.relight, 'maxBlackCrushShare', `${ctx}.relight`),
      maxWhiteClipShare: readNumber(raw.relight, 'maxWhiteClipShare', `${ctx}.relight`),
      minDirectionalRelightDelta: readNumber(raw.relight, 'minDirectionalRelightDelta', `${ctx}.relight`),
      maxBakedShadowFreezeShare: readNumber(raw.relight, 'maxBakedShadowFreezeShare', `${ctx}.relight`),
    },
  };
}
