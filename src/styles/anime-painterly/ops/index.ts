export {
  PainterlyCloudSky,
  createPainterlyCloudSky,
  skyDirFromAzEl,
  SHINKAI_DAY_PALETTE,
  SHINKAI_SUNSET_PALETTE,
  DEFAULT_SHINKAI_TOWERS,
  type PainterlyCloudTowerSpec,
  type PainterlySkyPalette,
  type PainterlyCloudSkyOptions,
  type PainterlyCloudSkyHandle,
  type SkyFloatUniform,
  type SkyVec3Uniform,
} from './PainterlyCloudSky';

export {
  animeCelTerms,
  animeCelMix,
  type AnimeCelTerms,
} from './animeCelGradient';

export {
  sunHalationRim,
  type SunHalationTerms,
} from './sunHalationRim';

export {
  createCuppedLeafCard,
  createLeafClusterRosetteGeometry,
  getLeafClusterRosetteGeometry,
  computeCanopyDomeNormal,
  scallopedLeafClusterAlpha,
  type ScallopedLeafClusterResult,
} from './transferDomeNormals';

export { diagonalWindowGlint } from './diagonalWindowGlint';
