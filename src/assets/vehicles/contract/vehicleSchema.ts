import {
  VEHICLE_PHYSICS_PRESETS,
  type AxleSuspensionSpec,
  type DriveLayout,
  type HandlingPresetId,
  type PacejkaAxleSpec,
  type VehiclePhysicsConfig,
} from '@/runtime';

export type VehicleFamily =
  | 'hypercar'
  | 'jdm-street'
  | 'rally-offroad'
  | 'classic-muscle'
  | 'open-wheel'
  | 'special-utility';

export type VehicleStyleMode = 'wetNeon' | 'daylightGp' | 'grittyRally' | 'animeCel';

export type VehicleLicense = 'MIT' | 'CC0' | 'CC-BY-4.0';

export const ALLOWED_VEHICLE_LICENSES: ReadonlySet<string> = new Set<VehicleLicense>([
  'MIT',
  'CC0',
  'CC-BY-4.0',
]);

export interface VehicleFamilyMeta {
  readonly id: VehicleFamily;
  readonly label: string;
  readonly shortLabel: string;
  readonly accentHex: string;
  readonly description: string;
}

export const VEHICLE_FAMILIES: readonly VehicleFamilyMeta[] = [
  {
    id: 'hypercar',
    label: 'Hypercar',
    shortLabel: 'Hypercar',
    accentHex: '#ff2b45',
    description: 'Mid-engine aerodynamic hypercars & longtail streamliners.',
  },
  {
    id: 'jdm-street',
    label: 'JDM Street',
    shortLabel: 'JDM',
    accentHex: '#22e8ff',
    description: 'Japanese expressway legends, touge drift icons & kei micro-customs.',
  },
  {
    id: 'rally-offroad',
    label: 'Rally & Off-Road',
    shortLabel: 'Rally',
    accentHex: '#ff8a24',
    description: 'Long-travel desert trophy trucks, Group B homologation & overland crawlers.',
  },
  {
    id: 'classic-muscle',
    label: 'Classic & Muscle',
    shortLabel: 'Classic',
    accentHex: '#f5b82e',
    description: 'Supercharged V8 fastbacks, vintage GT berlinettas & 80s synth wedges.',
  },
  {
    id: 'open-wheel',
    label: 'Open-Wheel & Proto',
    shortLabel: 'Open-Wheel',
    accentHex: '#a855f7',
    description: 'High-downforce Grand Prix Formula, Le Mans LMDh prototypes & track missiles.',
  },
  {
    id: 'special-utility',
    label: 'Special & Utility',
    shortLabel: 'Special',
    accentHex: '#34d399',
    description: 'Exo spaceframes, 6x6 heavy expedition trucks & armored tactical rigs.',
  },
] as const;

export interface VehiclePaintSpec {
  readonly name: string;
  readonly baseHex: string;
  readonly flopHex: string;
  readonly flakeTintHex: string;
  readonly metalness: number;
  readonly flakeIntensity: number;
  readonly clearcoatRoughness: number;
}

export interface VehicleDimensionsM {
  readonly length: number;
  readonly width: number;
  readonly height: number;
  readonly wheelbase: number;
  readonly trackFront?: number;
  readonly trackRear?: number;
}

export interface VehicleThumbs {
  readonly hero: string;
  readonly rear: string;
  readonly wheel: string;
}

export interface VehiclePhysicsOverrides {
  readonly massKg?: number;
  readonly inertiaBody?: readonly [number, number, number];
  readonly cgHeightM?: number;
  readonly wheelbaseM?: number;
  readonly frontWeightShare?: number;
  readonly trackFrontM?: number;
  readonly trackRearM?: number;
  readonly halfWidthM?: number;
  readonly halfLengthM?: number;
  readonly maxSteerRad?: number;
  readonly speedSteerFadeMs?: number;
  readonly driveLayout?: DriveLayout;
  readonly driveType?: DriveLayout;
  readonly awdFrontSplit?: number;
  readonly lsdLockRatio?: number;
  readonly peakTorqueNm?: number;
  readonly peakPowerKw?: number;
  readonly idleRpm?: number;
  readonly redlineRpm?: number;
  readonly gearRatios?: readonly number[];
  readonly finalDrive?: number;
  readonly maxBrakeTorqueNm?: number;
  readonly brakeBiasFront?: number;
  readonly absEnabled?: boolean;
  readonly tcEnabled?: boolean;
  readonly driftYawAssist?: number;
  readonly aeroCdA?: number;
  readonly aeroClAFront?: number;
  readonly aeroClARear?: number;
  readonly rideHeightM?: number;
  readonly suspensionTravelM?: number;
  readonly gripScale?: number;
  readonly downforceCoeff?: number;
  readonly frontSuspension?: Partial<AxleSuspensionSpec>;
  readonly rearSuspension?: Partial<AxleSuspensionSpec>;
  readonly frontTyre?: Partial<PacejkaAxleSpec>;
  readonly rearTyre?: Partial<PacejkaAxleSpec>;
}

export interface VehicleSpec {
  readonly schema: 'moyu-vehicle-spec/v1';
  readonly id: string;
  readonly name: string;
  readonly family: VehicleFamily;
  readonly tagline: string;
  readonly license: VehicleLicense;
  readonly source: string;
  readonly modelPath: string;
  readonly rigPath: string;
  readonly thumbs: VehicleThumbs;
  readonly dimensionsM: VehicleDimensionsM;
  readonly triangles: number;
  readonly glbBytes: number;
  readonly drivetrain: DriveLayout;
  readonly massKg: number;
  readonly powerHp: number;
  readonly torqueNm: number;
  readonly defaultPaint: VehiclePaintSpec;
  readonly defaultStyle: VehicleStyleMode;
  readonly physicsPreset: HandlingPresetId;
  readonly physicsOverrides?: VehiclePhysicsOverrides;
}

export interface VehicleCatalogEntry {
  readonly id: string;
  readonly name: string;
  readonly family: VehicleFamily;
  readonly tagline: string;
  readonly license: VehicleLicense;
  readonly source: string;
  readonly specPath: string;
  readonly modelPath: string;
  readonly rigPath: string;
  readonly thumbs: VehicleThumbs;
  readonly dimensionsM: VehicleDimensionsM;
  readonly triangles: number;
  readonly glbBytes: number;
  readonly drivetrain: DriveLayout;
  readonly massKg: number;
  readonly powerHp: number;
  readonly torqueNm: number;
  readonly steerSpinAxis: readonly [number, number, number];
  readonly defaultPaint: VehiclePaintSpec;
  readonly defaultStyle: VehicleStyleMode;
  readonly physicsPreset: HandlingPresetId;
  readonly physicsOverrides?: VehiclePhysicsOverrides;
}

export interface VehicleCatalogManifest {
  readonly schema: 'moyu-vehicle-catalog/v1';
  readonly version: string;
  readonly totalVehicles: number;
  readonly familyCounts: Readonly<Record<VehicleFamily, number>>;
  readonly families: readonly VehicleFamilyMeta[];
  readonly vehicles: readonly VehicleCatalogEntry[];
}

/**
 * Pure helper: merge a Q1 `VEHICLE_PHYSICS_PRESETS[preset]` with per-vehicle `physicsOverrides`
 * (including compact shorthand keys like `driveType`, `peakPowerKw`, `gripScale`, `downforceCoeff`,
 * `rideHeightM`, `suspensionTravelM`) so every vehicle in the 18-car fleet drives with distinct physics.
 */
export function buildVehiclePhysicsConfig(
  preset: HandlingPresetId,
  overrides?: VehiclePhysicsOverrides,
  labelOverride?: string,
): VehiclePhysicsConfig {
  const base = VEHICLE_PHYSICS_PRESETS[preset];
  if (!overrides) {
    return labelOverride ? { ...base, label: labelOverride } : base;
  }

  const driveLayout: DriveLayout = overrides.driveLayout ?? overrides.driveType ?? base.driveLayout;
  const awdFrontSplit =
    overrides.awdFrontSplit ??
    (driveLayout === 'awd' ? Math.max(0.32, base.awdFrontSplit || 0.38) : 0.0);

  let peakTorqueNm = overrides.peakTorqueNm ?? base.peakTorqueNm;
  if (overrides.peakTorqueNm === undefined && overrides.peakPowerKw !== undefined) {
    // Derive realistic peak torque from kW & redline when spec provides peakPowerKw
    const peakRpm = (overrides.redlineRpm ?? base.redlineRpm) * 0.72;
    const derived = (overrides.peakPowerKw * 1000 * 60) / (2 * Math.PI * Math.max(3000, peakRpm));
    peakTorqueNm = Math.round(derived * 1.18);
  }

  const massRatio = (overrides.massKg ?? base.massKg) / base.massKg;
  const inertiaBody: readonly [number, number, number] = overrides.inertiaBody ?? [
    Math.round(base.inertiaBody[0] * massRatio),
    Math.round(base.inertiaBody[1] * massRatio),
    Math.round(base.inertiaBody[2] * massRatio),
  ];

  const gripScale = overrides.gripScale ?? 1.0;
  const dfCoeff = overrides.downforceCoeff;
  const aeroClAFront =
    overrides.aeroClAFront ?? (dfCoeff !== undefined ? Number((dfCoeff * 0.42).toFixed(3)) : base.aeroClAFront);
  const aeroClARear =
    overrides.aeroClARear ?? (dfCoeff !== undefined ? Number((dfCoeff * 0.58).toFixed(3)) : base.aeroClARear);

  const frontSuspension: AxleSuspensionSpec = {
    ...base.frontSuspension,
    ...(overrides.rideHeightM !== undefined ? { restLengthM: Math.max(0.14, overrides.rideHeightM + 0.12) } : {}),
    ...(overrides.suspensionTravelM !== undefined ? { maxTravelM: overrides.suspensionTravelM } : {}),
    ...overrides.frontSuspension,
  };

  const rearSuspension: AxleSuspensionSpec = {
    ...base.rearSuspension,
    ...(overrides.rideHeightM !== undefined ? { restLengthM: Math.max(0.15, overrides.rideHeightM + 0.13) } : {}),
    ...(overrides.suspensionTravelM !== undefined ? { maxTravelM: overrides.suspensionTravelM } : {}),
    ...overrides.rearSuspension,
  };

  const frontTyre: PacejkaAxleSpec = {
    ...base.frontTyre,
    peakMuX: Number((base.frontTyre.peakMuX * gripScale).toFixed(3)),
    peakMuY: Number((base.frontTyre.peakMuY * gripScale).toFixed(3)),
    ...overrides.frontTyre,
  };

  const rearTyre: PacejkaAxleSpec = {
    ...base.rearTyre,
    peakMuX: Number((base.rearTyre.peakMuX * gripScale).toFixed(3)),
    peakMuY: Number((base.rearTyre.peakMuY * gripScale).toFixed(3)),
    ...overrides.rearTyre,
  };

  return {
    ...base,
    label: labelOverride ?? base.label,
    massKg: overrides.massKg ?? base.massKg,
    inertiaBody,
    cgHeightM: overrides.cgHeightM ?? base.cgHeightM,
    wheelbaseM: overrides.wheelbaseM ?? base.wheelbaseM,
    frontWeightShare: overrides.frontWeightShare ?? base.frontWeightShare,
    trackFrontM: overrides.trackFrontM ?? base.trackFrontM,
    trackRearM: overrides.trackRearM ?? base.trackRearM,
    halfWidthM: overrides.halfWidthM ?? base.halfWidthM,
    halfLengthM: overrides.halfLengthM ?? base.halfLengthM,
    maxSteerRad: overrides.maxSteerRad ?? base.maxSteerRad,
    speedSteerFadeMs: overrides.speedSteerFadeMs ?? base.speedSteerFadeMs,
    driveLayout,
    awdFrontSplit,
    lsdLockRatio: overrides.lsdLockRatio ?? base.lsdLockRatio,
    peakTorqueNm,
    idleRpm: overrides.idleRpm ?? base.idleRpm,
    redlineRpm: overrides.redlineRpm ?? base.redlineRpm,
    gearRatios: overrides.gearRatios ?? base.gearRatios,
    finalDrive: overrides.finalDrive ?? base.finalDrive,
    maxBrakeTorqueNm: overrides.maxBrakeTorqueNm ?? base.maxBrakeTorqueNm,
    brakeBiasFront: overrides.brakeBiasFront ?? base.brakeBiasFront,
    absEnabled: overrides.absEnabled ?? base.absEnabled,
    tcEnabled: overrides.tcEnabled ?? base.tcEnabled,
    driftYawAssist: overrides.driftYawAssist ?? base.driftYawAssist,
    aeroCdA: overrides.aeroCdA ?? base.aeroCdA,
    aeroClAFront,
    aeroClARear,
    frontSuspension,
    rearSuspension,
    frontTyre,
    rearTyre,
  };
}
