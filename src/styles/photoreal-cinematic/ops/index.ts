export {
  stuccoWaterStreak,
  type StuccoWaterStreakParams,
  type StuccoWaterStreakResult,
} from './stuccoWaterStreak';

export {
  bentTubeNeonGlow,
  type BentTubeNeonGlowParams,
  type BentTubeNeonGlowResult,
} from './bentTubeNeonGlow';

export {
  metallicClearcoatPaint,
  type MetallicClearcoatPaintParams,
  type MetallicClearcoatPaintResult,
} from './metallicClearcoatPaint';

export {
  porosityWetten,
  streakedPlanarReflection,
  schlickFresnel,
  wetAsphaltReflect,
  type PlanarReflectionSource,
  type WetAsphaltReflectParams,
  type WetAsphaltReflectResult,
} from './wetAsphaltReflect';

export {
  AUTOMOTIVE_PAINT_SWATCHES,
  PAINT_SWATCH_ORDER,
  FERRARI_OEM_SWATCH_ORDER,
  getAutomotiveFlakeTextures,
  automotiveMetallicFlake,
  type PaintSwatchId,
  type PaintSwatchSpec,
  type AutomotiveFlakeTextureBundle,
  type AutomotiveMetallicFlakeUniforms,
  type AutomotiveMetallicFlakeParams,
  type AutomotiveMetallicFlakeResult,
} from './automotiveMetallicFlake';

export {
  automotiveGlassOptics,
  createAutomotiveGlassMaterial,
  type AutomotiveGlassOpticsParams,
  type AutomotiveGlassOpticsResult,
  type CreateAutomotiveGlassMaterialOptions,
} from './automotiveGlassOptics';

export {
  createHeadlightOpticsPack,
  applyHeadlightOpticsToCar,
  type HeadlightOpticsPack,
  type HeadlightOpticsOptions,
} from './headlightOptics';

export {
  getCarbonFiberWeaveTextures,
  carbonFiberWeave,
  type CarbonFiberWeaveTextureBundle,
  type CarbonFiberWeaveParams,
  type CarbonFiberWeaveResult,
} from './carbonFiberWeave';

export {
  getBrakeRotorTextures,
  anisotropicBrakeRotor,
  type BrakeRotorTextureBundle,
  type AnisotropicBrakeRotorParams,
  type AnisotropicBrakeRotorResult,
} from './anisotropicBrakeRotor';

export {
  getRubberTreadTextures,
  rubberTreadWear,
  type RubberTreadTextureBundle,
  type RubberTreadWearParams,
  type RubberTreadWearResult,
} from './rubberTreadWear';
