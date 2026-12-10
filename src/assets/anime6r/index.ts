export { MaterialLibrary, slotSpec } from './materials';
export type { Mode, Slot, SlotSpec, RecipeBuilderFn } from './materials';
export { Parts, M, DEG, mulberry32, stampAsset, tags } from './kit';
export type { AssetMeta, GateTags } from './kit';

export { createCoastalTerraceBuilding } from './coastalTerraceBuilding';
export type { CoastalBuildingOptions } from './coastalTerraceBuilding';
export { createSeasideBoardwalk } from './seasideBoardwalk';
export type { SeasideBoardwalkOptions } from './seasideBoardwalk';
export { createMetalRailing } from './metalRailing';
export type { MetalRailingOptions } from './metalRailing';
export { createUtilityPole, createCatenaryWireSpans } from './utilityPole';
export type { UtilityPoleOptions, UtilityPoleResult } from './utilityPole';
export { createAcUnitAndProps } from './acUnitAndProps';
export type { AcPropKind, AcPropOptions } from './acUnitAndProps';
export { createPainterlyFoliage } from './painterlyFoliage';
export type { PainterlyFoliageOptions } from './painterlyFoliage';
export { createDistantCoastline } from './distantCoastline';
export type { DistantCoastlineOptions } from './distantCoastline';
export { createStylizedOcean } from './stylizedOcean';
export type { StylizedOceanOptions } from './stylizedOcean';

export const ANIME6R_ASSET_IDS = [
  'anime6r/coastalTerraceBuilding',
  'anime6r/seasideBoardwalk',
  'anime6r/metalRailing',
  'anime6r/utilityPole',
  'anime6r/acUnitAndProps',
  'anime6r/painterlyFoliage',
  'anime6r/distantCoastline',
  'anime6r/stylizedOcean',
] as const;
