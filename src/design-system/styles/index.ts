import photorealOrnateJson from './photoreal-ornate.json';
import photorealGrittyJson from './photoreal-gritty.json';
import photorealCinematicJson from './photoreal-cinematic.json';
import animePainterlyJson from './anime-painterly.json';
import crossStyleTransformsJson from './cross-style-transforms.json';

export type StyleProfileId =
  | 'photoreal-ornate'
  | 'photoreal-gritty'
  | 'photoreal-cinematic'
  | 'anime-painterly';

export type ShadingModel =
  | 'pbr-metallic-roughness'
  | 'tsl-painterly-cel-gradient';

export type MaterialClassId =
  | 'dielectric'
  | 'metal'
  | 'glass'
  | 'foliage'
  | 'water'
  | 'emissive';

export interface StyleShadingContract {
  model: ShadingModel;
  shadowTint: string;
  shadowLiftStrength: number;
  highlightWarmth: string;
  celStepSoftness?: number;
  normalTransferFoliage: boolean;
  rimLightStrength: number;
  requireWorldSpaceLUT: boolean;
  singleHeightBump: boolean;
  allowStylizedEmissiveBounce: boolean;
}

export interface StyleToneMappingContract {
  operator: 'AgX' | 'ACESFilmic' | 'Neutral';
  exposureRange: [number, number];
  saturationTarget: [number, number];
  contrastTarget: [number, number];
}

export interface StyleLumaContract {
  meanMin: number;
  meanMax: number;
  nearBlackThreshold: number;
  nearBlackMaxFrac: number;
  clipThreshold: number;
  clipMaxFrac: number;
  chromaMeanMin?: number;
}

export interface StyleClassBounds {
  albedoLinearLuma?: [number, number];
  roughness?: [number, number];
  metalness?: [number, number];
  opacity?: [number, number];
  intensity?: [number, number];
}

export interface StylePostContract {
  aoStrength: [number, number];
  bloomStyle: 'selective-emissive' | 'soft-highlight-dreamy';
  bloomThreshold: number;
  bloomStrength: [number, number];
  vignetteStrength: [number, number];
  splitTone: {
    shadowTint: string;
    highlightTint: string;
  };
}

export interface StyleSkyAtmosphereContract {
  skyStyle: string;
  aerialHazeMode: string;
  cloudStyle: string;
  rainbowEnabled?: boolean;
}

export interface StyleGateThresholds {
  flatBlockMaxFrac: number;
  flatBlockRelStd: number;
  warmPixelMinFrac: number;
  coolPixelMinFrac: number;
  skyMinFrac?: number;
  skyMaxFrac?: number;
  roughnessStdMin: number;
  requireNonUniformRoughness: boolean;
}

export interface StyleProfile {
  id: StyleProfileId;
  name: string;
  archetype: string;
  referenceScenes: string[];
  shading: StyleShadingContract;
  toneMapping: StyleToneMappingContract;
  lumaContract: StyleLumaContract;
  materialBounds: Record<MaterialClassId, StyleClassBounds>;
  post: StylePostContract;
  skyAtmosphere: StyleSkyAtmosphereContract;
  gateThresholds: StyleGateThresholds;
  antiPatterns: string[];
}

export const STYLE_PROFILES: Readonly<Record<StyleProfileId, StyleProfile>> = {
  'photoreal-ornate': photorealOrnateJson as unknown as StyleProfile,
  'photoreal-gritty': photorealGrittyJson as unknown as StyleProfile,
  'photoreal-cinematic': photorealCinematicJson as unknown as StyleProfile,
  'anime-painterly': animePainterlyJson as unknown as StyleProfile,
};

/** Declarative 4-dimension cross-style transformation matrix across all 4 style profiles. */
export const CROSS_STYLE_TRANSFORMS = crossStyleTransformsJson;

export const STYLE_PROFILE_IDS: readonly StyleProfileId[] = [
  'photoreal-ornate',
  'photoreal-gritty',
  'photoreal-cinematic',
  'anime-painterly',
] as const;

export function isStyleProfileId(id: string): id is StyleProfileId {
  return id in STYLE_PROFILES;
}

export function getStyleProfile(id: StyleProfileId): StyleProfile {
  const profile = STYLE_PROFILES[id];
  if (!profile) {
    throw new Error(`Unknown style profile "${id}". Available: ${STYLE_PROFILE_IDS.join(', ')}`);
  }
  return profile;
}

export function listStyleProfiles(): StyleProfile[] {
  return STYLE_PROFILE_IDS.map((id) => STYLE_PROFILES[id]);
}

export interface FrameLumaStats {
  mean: number;
  nearBlackFrac: number;
  clipFrac: number;
  chromaMean?: number;
}

export interface LumaEvaluation {
  pass: boolean;
  styleId: StyleProfileId;
  failures: string[];
}

/** Evaluate rendered frame luminance & chroma against a StyleProfile's lumaContract. */
export function evaluateLumaContract(profile: StyleProfile, stats: FrameLumaStats): LumaEvaluation {
  const c = profile.lumaContract;
  const failures: string[] = [];
  if (stats.mean < c.meanMin || stats.mean > c.meanMax) {
    failures.push(`mean luma ${stats.mean.toFixed(3)} outside [${c.meanMin}, ${c.meanMax}]`);
  }
  if (stats.nearBlackFrac > c.nearBlackMaxFrac) {
    failures.push(`nearBlackFrac ${stats.nearBlackFrac.toFixed(4)} > ${c.nearBlackMaxFrac}`);
  }
  if (stats.clipFrac > c.clipMaxFrac) {
    failures.push(`clipFrac ${stats.clipFrac.toFixed(4)} > ${c.clipMaxFrac}`);
  }
  if (c.chromaMeanMin !== undefined && stats.chromaMean !== undefined && stats.chromaMean < c.chromaMeanMin) {
    failures.push(`chromaMean ${stats.chromaMean.toFixed(3)} < ${c.chromaMeanMin}`);
  }
  return { pass: failures.length === 0, styleId: profile.id, failures };
}
