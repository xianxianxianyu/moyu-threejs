import type * as THREE from 'three/webgpu';
import type { Node } from 'three/webgpu';
import { concreteSpallFracture } from './spalledConcreteRebar';
import { rubbleScatter } from './rubbleDustAccumulation';
import { smokeMieScatter } from './battlefieldSmokeFireSky';

type F = Node<'float'>;
type V3 = Node<'vec3'>;

/**
 * Q3 Style Operators (`photoreal-gritty` — Battlefield / tactical war-torn realism archetype).
 *
 * Dual-backend WebGPU + WebGL2 pure TSL & procedural-geometry operators backed strictly by
 * Q1 `VolumeNoiseLUT`, `surfaceNormals`, and `contactOcclusion` (zero runtime `mx_noise_float`).
 */

export interface ConcreteSpallFractureParams {
  P: V3;
  N: V3;
  occ: F;
  curvature: F;
  albedo: V3;
  rebarColor: V3;
  damageIntensity: number;
}

export interface ConcreteSpallFractureResult {
  albedo: V3;
  roughness: F;
  metalness: F;
  height: F;
  spallMask: F;
}

export type ConcreteSpallFractureOp = (params: ConcreteSpallFractureParams) => ConcreteSpallFractureResult;

export interface SmokeMieScatterParams {
  worldPos: V3;
  cameraPos: V3;
  sunDir: V3;
  anisotropyG: number;
  smokeDensity: F;
  ashTint: V3;
  sunScatterTint: V3;
}

export interface SmokeMieScatterResult {
  color: V3;
  opacity: F;
}

export type SmokeMieScatterOp = (params: SmokeMieScatterParams) => SmokeMieScatterResult;

export interface RubbleScatterParams {
  seed: number;
  count: number;
  footprintRadius: number;
  heightField: (x: number, z: number) => number;
  chunkScaleRange: [number, number];
}

export interface RubbleScatterInstance {
  position: THREE.Vector3;
  quaternion: THREE.Quaternion;
  scale: THREE.Vector3;
  seed01: number;
}

export type RubbleScatterOp = (params: RubbleScatterParams) => RubbleScatterInstance[];

export interface PhotorealGrittyOpsContract {
  concreteSpallFracture: ConcreteSpallFractureOp;
  smokeMieScatter: SmokeMieScatterOp;
  rubbleScatter: RubbleScatterOp;
}

/** Canonical Q3 operator catalog for the `photoreal-gritty` style profile. */
export const PHOTOREAL_GRITTY_PLANNED_OPS = [
  'concreteSpallFracture',
  'smokeMieScatter',
  'rubbleScatter',
] as const;

export type PhotorealGrittyOpName = (typeof PHOTOREAL_GRITTY_PLANNED_OPS)[number];

/** Implemented Q3 `photoreal-gritty` contract bundle. */
export const PHOTOREAL_GRITTY_OPS: PhotorealGrittyOpsContract = {
  concreteSpallFracture,
  smokeMieScatter,
  rubbleScatter,
};

export {
  spalledConcreteRebar,
  concreteSpallFracture,
  blastFalloff,
  type SpalledConcreteRebarOptions,
  type SpalledConcreteRebarResult,
} from './spalledConcreteRebar';

export {
  rubbleDustAccumulation,
  rubbleScatter,
  type RubbleDustAccumulationOptions,
  type RubbleDustAccumulationResult,
} from './rubbleDustAccumulation';

export {
  getGrittyMicroTextures,
  type GrittyMicroTexturesBundle,
} from './grittyMicroTextures';

export {
  battleSkyDir,
  smokeMieScatter,
  createBattlefieldSkyDome,
  createSmokePlumeCurtainMaterial,
  createCombatFireCurtainMaterial,
  createDustHazeShaftMaterial,
  BATTLEFIELD_DAY_PALETTE,
  BATTLEFIELD_DUSK_PALETTE,
  DEFAULT_BATTLEFIELD_PLUMES,
  type BattlefieldFloatUniform,
  type BattlefieldVec3Uniform,
  type CombatSmokePlumeSpec,
  type BattlefieldSkyPalette,
  type BattlefieldSkyDomeOptions,
  type BattlefieldSkyDomeHandle,
  type SmokeCurtainMaterialOptions,
  type CombatFireCurtainOptions,
  type DustShaftCurtainOptions,
} from './battlefieldSmokeFireSky';

export {
  bindMaterialToStationCouplingField,
  createTrimPlatformTileMaterial,
  createTrimTactileYellowMaterial,
  createTrimBrushedStainlessMaterial,
  createTrimDarkCorrugatedCanopyMaterial,
  createTrimPaintedSteelMaterial,
  createTrimRubberGasketMaterial,
  createStructuredDielectricMaterial,
  createTexturedSignageDielectricMaterial,
  createDeciduousFoliageSprigMaterial,
  createReflectiveArchitecturalGlassMaterial,
  createHdrEmissiveFixtureMaterial,
  type PhotorealCouplingRole,
  type PhotorealCouplingRoleConfig,
  type StructuredCraftAxis,
} from './koenjiStationPbr';
