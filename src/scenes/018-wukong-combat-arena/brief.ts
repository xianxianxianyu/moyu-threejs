/**
 * 018 · Black Myth: Wukong Combat Arena (黑神话：大圣演武场) — scene brief (Q4 creative tokens only).
 *
 * No evaluation thresholds live here: every pass/fail bound is in the Q2 `DynamicContract` STL catalog read by
 * `eval/dynamic/`. Collider placements come from the contract, never from this file.
 */
export type CameraPresetId = 'gameplay' | 'arena-wide' | 'low-hero' | 'macro-grip';

export const SCENE_ID = '018-wukong-combat-arena';
export const SCENE_TITLE = '黑神话：大圣演武场 · Wukong Combat Arena';

export interface ObserverCameraSpec {
  readonly id: CameraPresetId;
  readonly label: string;
  readonly fov: number;
}

export const CAMERA_PRESET_ORDER: readonly CameraPresetId[] = ['gameplay', 'arena-wide', 'low-hero', 'macro-grip'];

export const CAMERA_PRESETS: Readonly<Record<CameraPresetId, ObserverCameraSpec>> = {
  gameplay: { id: 'gameplay', label: 'Lock-On Combat Cam (Domain ④)', fov: 48 },
  'arena-wide': { id: 'arena-wide', label: 'Arena Crane (observer)', fov: 38 },
  'low-hero': { id: 'low-hero', label: 'Low Heroic Angle (observer)', fov: 34 },
  'macro-grip': { id: 'macro-grip', label: 'Grip & Foot Macro (observer)', fov: 30 },
};

/** Gate 0 references. Hero references are the vetted 017 Great Sage pack (reused, not duplicated). */
export const REFERENCES = [
  'src/scenes/017-wukong-great-sage-hero/refs/ref-01-great-sage-armor-full.webp',
  'src/scenes/017-wukong-great-sage-hero/refs/ref-02-great-sage-crown-full.webp',
  'src/scenes/017-wukong-great-sage-hero/refs/ref-03-shoulder-staff-closeup.webp',
] as const;

/** Game Science night-courtyard chiaroscuro tokens. */
export const LIGHTING = {
  exposure: 1.0,
  envIntensity: 0.2,
  envRotY: 2.1,
  fogColor: '#0c111a',
  fogDensity: 0.022,
  keyColor: '#ffb874',
  keyIntensity: 3.3,
  keyOffset: [7.5, 6.2, 4.5] as const,
  moonColor: '#8fa8d6',
  moonIntensity: 2.3,
  moonOffset: [-6.0, 9.0, -12.0] as const,
  rimColor: '#ffa04a',
  rimIntensity: 38,
  hemiSky: '#26344e',
  hemiGround: '#120c08',
  hemiIntensity: 0.14,
} as const;

/** Narrative of the scripted 10 s replay used by the verification gate and the R7 renders. */
export const RENDER_TIMESTAMPS = {
  heroClash: 0.95,
  heavySmash: 3.29,
  closeupGripFoot: 3.85,
  cameraPillarAvoid: 8.45,
  verificationHud: 7.98,
} as const;
