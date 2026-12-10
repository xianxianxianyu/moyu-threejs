export { buildArtDecoHotel, hotelFacadeGrid, hotelHeights, FLOORS, HOTEL_VERSION } from './artDecoHotel';
export type { HotelParams } from './artDecoHotel';
export { buildPylon, buildCanopy, buildBlade, buildParapetLetters, neonText, verticalStackHeight, measureText, NEON_SIGN_VERSION } from './neonSign';
export { buildClassicCar, CAR_VERSION } from './classicConvertible';
export { buildCafeTerrace, CAFE_VERSION } from './cafeTerrace';
export type { TerraceParams } from './cafeTerrace';
export { buildPalm, PALM_VERSION } from './palmTree';
export { buildStreetSection, surfaceHeight, roadY, STREET_VERSION, MANHOLES, GUTTER_GRATES } from './streetSection';
export type { StreetSections } from './streetSection';
export { buildStreetLight, STREETLIGHT_VERSION } from './streetLight';
export { buildStreetProp, buildStreetClutter, PROPS_VERSION } from './streetProps';
export type { PropKind, ClutterParams } from './streetProps';
export { buildCoralSeawall, SEAWALL_VERSION } from './coralSeawall';
export { buildSkylineTower, SKYLINE_VERSION } from './skylineBackdrop';
export type { TowerSpec } from './skylineBackdrop';
export { MaterialLibrary, slotSpec } from './materials';
export type { Mode, Slot } from './materials';
export * from './kit';

/** The ten Batch-1 parametric assets (userData.asset.id values). */
export const VICE7R_ASSET_IDS = ['artDecoHotel', 'neonSign', 'classicConvertible', 'cafeTerrace', 'palmTree', 'streetSection', 'streetLight', 'streetProps', 'coralSeawall', 'skylineBackdrop'] as const;

/** Builder parameters each asset exposes (documented in src/assets/manifest.json). */
export const VICE7R_ASSET_PARAMS = {
  artDecoHotel: ['width', 'depth', 'body', 'accent', 'storeys', 'lod', 'roundedCorner', 'cornerRadius', 'tower', 'pylon', 'canopy', 'blade', 'parapetText', 'portholes', 'glassBlock', 'glassBlockSegments', 'parapetSteps', 'penthouse', 'seed'],
  neonSign: ['text', 'neon', 'flute', 'y0', 'topY', 'width', 'project', 'letterH'],
  classicConvertible: ['variant', 'paint', 'lightsOn'],
  cafeTerrace: ['rowsX', 'tablesZ', 'umbrellaRowX', 'planters', 'menuBoard', 'chairOffsetZ', 'planterDims', 'seed'],
  palmTree: ['species', 'height', 'leanAz', 'lean', 'seed', 'leafSegments'],
  streetSection: ['westLot', 'westSidewalk', 'carriageway.profile', 'carriageway.markings', 'eastSidewalk', 'lawn', 'beach', 'ocean', 'crossStreet', 'streetZ', 'seed'],
  streetLight: ['height', 'arm'],
  streetProps: ['kind', 'variant'],
  coralSeawall: ['z0', 'z1', 'height', 'thickness', 'openings', 'seed', 'bevelSegments'],
  skylineBackdrop: ['w', 'd', 'h', 'tiers', 'body', 'seed'],
} as const;
