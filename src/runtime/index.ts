export {
  VolumeNoiseLUT,
  getVolumeNoiseLUT,
  lutNoise,
  lutFbm,
  lutWarpVec3,
  lutCellEdge,
  lutCellDist,
  type VolumeNoiseLUTBundle,
} from './VolumeNoiseLUT';

export {
  StaticShadowBaker,
  createStaticShadowBaker,
  type StaticShadowBakerOptions,
  type StaticShadowBakerHandle,
} from './StaticShadowBaker';

export {
  StaticMergeProxy,
  buildStaticMergeProxy,
  enableCameraLayers,
  type StaticMergeProxyOptions,
  type StaticMergeProxyStats,
} from './StaticMergeProxy';

export {
  AdaptivePostStack,
  createAdaptivePostStack,
  QUALITY_PRESET_ORDER,
  QUALITY_PRESET_LABELS,
  QUALITY_DPR_CAPS,
  effectiveDprForQuality,
  nextQualityPreset,
  type QualityPreset,
  type AdaptiveGTAOConfig,
  type AdaptiveBloomConfig,
  type AdaptiveGradeConfig,
  type AdaptiveVignetteConfig,
  type AdaptivePostStackOptions,
  type AdaptivePostStackHandle,
} from './AdaptivePostStack';

export {
  DirtyPlanarReflector,
  attachDirtyPlanarReflector,
  type DirtyPlanarReflectorOptions,
  type DirtyReflectorHandle,
  type MultiReceiverReflectorOptions,
  type MultiReceiverReflectorStats,
} from './DirtyPlanarReflector';

export {
  bumpNormal,
  pixelSize,
  lod,
  aaFactor,
  surfaceCurvature,
  unsignedCurvature,
} from './surfaceNormals';

export {
  bakeOcc,
  ensureContactOcclusion,
  contactOccNode,
} from './contactOcclusion';

export {
  VehiclePhysics6DOF,
  VEHICLE_PHYSICS_PRESETS,
  FLAT_GROUND_QUERY,
  type DriveLayout,
  type HandlingPresetId,
  type SurfaceType,
  type WheelCornerId,
  type GroundSurfaceHit,
  type GroundSurfaceQuery,
  type VehicleControlInput,
  type PacejkaAxleSpec,
  type AxleSuspensionSpec,
  type VehiclePhysicsConfig,
  type Wheel6DOFState,
  type Vehicle6DOFTelemetry,
} from './VehiclePhysics6DOF';

export {
  AutomotiveStudioIBL,
  createAutomotiveStudioIBL,
  loadOfflineArrayBuffer,
  parseHdrBufferToDataTexture,
  type LoadedHdriEntry,
  type HdriLoadOptions,
  type ApplyHdriOptions,
} from './AutomotiveStudioIBL';

export {
  createBakedContactShadow,
  createProceduralContactShadowTexture,
  type WheelContactSpec,
  type BakedContactShadowOptions,
  type BakedContactShadowHandle,
} from './BakedContactShadow';

export {
  WHEEL_INDEX,
  BRAKE_TEMP_MIN_C,
  BRAKE_TEMP_MAX_C,
  createVehicleTelemetry,
  brakeTempNormToCelsius,
  celsiusToBrakeTempNorm,
  advanceLightsBlinkPhase,
  syncVehicleTelemetryFrom6DOF,
  getPeakBrakeTemp,
  getMeanWheelClearance,
  type VehicleLightsTelemetry,
  type VehicleTelemetry,
} from './VehicleTelemetry';

export {
  ArticulatedRigSolver,
  createArticulatedRigSolver,
  type ArticulatedWheelRigLike,
  type ArticulatedCarRigLike,
  type ArticulatedJointId,
  type ArticulatedJointSpec,
  type ArticulatedJointStateSnapshot,
  type ArticulatedRigSolverOptions,
  type IndustrialJointSpecLike,
  type IndustrialExplodableClusterLike,
  type IndustrialAssemblyManifestLike,
} from './ArticulatedRigSolver';

export {
  CharacterRigSolver,
  createCharacterRigSolver,
  type CharacterLookAtLimits,
  type WindChainConfig,
  type ArmorExplodeBinding,
  type CharacterRigSolverOptions,
  type CharacterRigStateSnapshot,
} from './CharacterRigSolver';

export {
  SimulationKernel,
  createSimulationKernel,
  createTickInput,
  clearTickInput,
  KernelAction,
  KernelEventType,
  KernelSignals,
  KERNEL_BONE_ORDER,
  type KernelActionCode,
  type FighterCommand,
  type KernelTickInput,
  type SimulationKernelOptions,
  type SnapshotLayout,
  type FighterSnapshotLayout,
} from './SimulationKernel';

export {
  dsin,
  dcos,
  datan,
  datan2,
  dacos,
  wrapAngle,
  fnv1a32,
  prngNext,
} from './detMath';

export {
  createPhysicalSkyPMREM,
  physicalSkySunDirection,
  type PhysicalSkyPreset,
  type PhysicalSkyPMREMOptions,
  type ApplyPhysicalSkySceneOptions,
  type PhysicalSkyPMREMHandle,
} from './PhysicalSkyPMREM';

export {
  bakeAutoContactOcclusion,
  autoContactAoNode,
  type AutoContactOcclusionOptions,
  type AutoContactOcclusionStats,
} from './autoContactOcclusion';

export {
  buildWorldCouplingField,
  sampleWorldCouplingField,
  sampleOverheadSkyOcclusion,
  applyPhotorealMatterCoupling,
  applyAnimeWatercolorCoupling,
  wireMaterialToWorldCouplingField,
  bakeInstanceVariationAttribute,
  instanceVariationNode,
  computeTwoBodyColoredContactAO,
  type ContactCouplingMode,
  type WorldCouplingFieldOptions,
  type OverheadSkyOcclusionOptions,
  type WorldCouplingFieldBounds,
  type WorldCouplingFieldStats,
  type WorldCouplingFieldUniforms,
  type WorldCouplingFieldHandle,
  type InstanceVariationOptions,
  type InstanceVariationStats,
  type WorldCouplingSampleNodes,
  type PhotorealMatterCouplingInput,
  type AnimeWatercolorCouplingInput,
  type MatterCouplingOutput,
} from './WorldCouplingField';

export {
  createCloudGoboUniforms,
  updateCloudGobo,
  sampleCloudGobo,
  type CloudGoboConfig,
  type CloudGoboUniforms,
} from './cloudGoboLight';

export {
  parallaxRelief,
  type ParallaxHeightChannel,
  type ParallaxReliefOptions,
  type ParallaxReliefResult,
} from './parallaxRelief';

export {
  CouplingPostStack,
  createCouplingPostStack,
  createCouplingRenderBeauty,
  type CouplingPostMode,
  type CouplingSSGIConfig,
  type CouplingSSRConfig,
  type CouplingGodraysConfig,
  type CouplingLensOpticsConfig,
  type AnimeKuwaharaConfig,
  type AnimeWatercolorEdgeConfig,
  type AnimeLightWrapConfig,
  type StratifiedMistBandConfig,
  type StratifiedMistConfig,
  type CouplingPostStackOptions,
  type CouplingPostConfig,
} from './CouplingPostStack';

export {
  FreeRoamController,
  createFreeRoamController,
  buildCollider,
  type FreeRoamMode,
  type FreeRoamPerspective,
  type FreeRoamCameraPreset,
  type FreeRoamSpawnConfig,
  type FreeRoamInputState,
  type OrbitControlsLike,
  type OrbitControlsConstructor,
  type FreeRoamColliderStats,
  type FreeRoamCollider,
  type FreeRoamStateSnapshot,
  type FreeRoamControllerOptions,
} from './FreeRoamController';

export {
  WinterAtmospherePool,
  createWinterAtmospherePool,
  type WinterAtmosphereOptions,
  type WinterAtmosphereCounts,
  type WinterAtmospherePoolHandle,
} from './WinterAtmospherePool';
