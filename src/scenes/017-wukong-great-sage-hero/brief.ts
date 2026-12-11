import type { CharacterPoseSpec, Vec3Tuple } from '@/assets/characters/contract/characterRig';

export type LightingEnvId = 'shrine-studio' | 'thunderclap-dawn';
export type StanceId = 'hero-idle' | 'shoulder-staff' | 'smash-stance' | 'portrait-gaze';
export type HeroCameraId = 'hero' | 'macro-face' | 'macro-armor' | 'exploded' | 'rear-plumes';

export interface HeroCameraSpec {
  readonly id: HeroCameraId;
  readonly label: string;
  readonly pos: Vec3Tuple;
  readonly target: Vec3Tuple;
  readonly fov: number;
  readonly explodeHint?: number;
  readonly stanceHint?: StanceId;
}

export interface GreatSageStanceSpec extends CharacterPoseSpec {
  readonly id: StanceId;
  readonly shortLabel: string;
  readonly subtitle: string;
  /** Local translation offset of Wave 1 Jingubang inside `WEAPON_SOCKET` (metres). */
  readonly weaponPos: Vec3Tuple;
  /** Local Euler XYZ rotation of Wave 1 Jingubang inside `WEAPON_SOCKET` (radians). */
  readonly weaponEuler: Vec3Tuple;
  /** Fiery Golden Eyes emissive intensity boost (`1.45` normal, `2.55` energized smash). */
  readonly eyeEmissiveGain: number;
}

export const LIGHTING_ENV_ORDER: readonly LightingEnvId[] = ['shrine-studio', 'thunderclap-dawn'];

export const LIGHTING_ENV_LABELS: Readonly<Record<LightingEnvId, string>> = {
  'shrine-studio': 'Shrine Studio',
  'thunderclap-dawn': 'Thunderclap Dawn',
};

export const STANCE_ORDER: readonly StanceId[] = [
  'hero-idle',
  'shoulder-staff',
  'smash-stance',
  'portrait-gaze',
];

export const HERO_CAMERA_ORDER: readonly HeroCameraId[] = [
  'hero',
  'macro-face',
  'macro-armor',
  'exploded',
  'rear-plumes',
];

/**
 * 5 Curated 85mm–135mm Cameras (`FOV 28°–34°`, zero wide-angle distortion):
 * Character grounded on lotus pedestal deck at `y = 0.000m`, eyes at `y ≈ 1.68m`,
 * crown top at `y ≈ 1.92m`, twin 1.35m phoenix plumes soaring to `y ≈ 2.92m`.
 */
export const HERO_CAMERAS: Readonly<Record<HeroCameraId, HeroCameraSpec>> = {
  hero: {
    id: 'hero',
    label: '1 · 85mm Full-Body Hero',
    pos: [-0.46, 1.24, 4.10],
    target: [-0.02, 1.12, 0.0],
    fov: 33,
  },
  'macro-face': {
    id: 'macro-face',
    label: '2 · 25cm Face, Fiery Eyes & Crown Macro',
    pos: [-0.20, 1.68, 0.76],
    target: [0.0, 1.66, 0.04],
    fov: 28,
  },
  'macro-armor': {
    id: 'macro-armor',
    label: '3 · Pauldron Scales, Silk & Jingubang Macro',
    pos: [-0.78, 1.28, 1.26],
    target: [-0.10, 1.18, 0.04],
    fov: 28,
  },
  exploded: {
    id: 'exploded',
    label: '4 · 3D Armor Exploded View',
    pos: [1.52, 1.54, 3.85],
    target: [0.02, 1.14, 0.04],
    fov: 34,
    explodeHint: 0.75,
  },
  'rear-plumes': {
    id: 'rear-plumes',
    label: '5 · Rear Cape & Phoenix Plumes 3/4',
    pos: [1.40, 1.62, -3.75],
    target: [0.0, 1.26, -0.08],
    fov: 34,
  },
};

/**
 * 4 Smoothly Blended Iconic Black Myth: Wukong Stances:
 * All bone rotations are local Euler XYZ radians in Three.js (+X = Left, +Y = Up, +Z = Front).
 */
export const GREAT_SAGE_STANCES: Readonly<Record<StanceId, GreatSageStanceSpec>> = {
  'hero-idle': {
    id: 'hero-idle',
    label: '1 · Hero Idle (大圣矗立)',
    shortLabel: 'Hero Idle',
    subtitle: 'Dynamic contrapposto warrior stance · Jingubang gripped diagonally across body',
    rootOffsetM: [0, -0.022, 0],
    boneEulerRad: {
      // Dynamic heroic contrapposto matching official Game Science Gold Suozi reference!
      Hips: [0.04, 0.24, -0.04],
      Spine: [0.04, -0.08, 0.03],
      Chest: [0.06, -0.14, 0.03],
      Neck: [-0.04, 0.14, -0.02],
      Head: [-0.02, 0.12, -0.02],
      // Right arm extended slightly out & back, gripping Jingubang DIAGONALLY passing cleanly BEHIND torso (exact ref-01 silhouette!)
      Shoulder_R: [0.02, 0.08, -0.14],
      UpperArm_R: [-0.08, 0.16, -0.34],
      Forearm_R: [-0.36, -0.18, 0.14],
      Hand_R: [0.10, 0.14, 0.06],
      // Left arm poised outward in athletic coiled warrior readiness!
      Shoulder_L: [0.02, -0.04, 0.08],
      UpperArm_L: [0.12, -0.16, 0.26],
      Forearm_L: [-0.48, 0.18, -0.12],
      Hand_L: [0.08, -0.10, -0.14],
      // Confident grounded contrapposto warrior stride (right foot subtly forward, left planted back!)
      UpperLeg_L: [0.14, 0.16, 0.10],
      LowerLeg_L: [0.12, 0, -0.06],
      Foot_L: [-0.26, 0, -0.04],
      UpperLeg_R: [-0.20, -0.10, -0.06],
      LowerLeg_R: [0.24, 0, 0.04],
      Foot_R: [-0.08, 0, 0.02],
    },
    // Iconic diagonal sweep matching left ref: bottom-right extends cleanly forward-down; upper dragon end sweeps cleanly BEHIND back & emerges heroically behind left shoulder!
    weaponPos: [0.00, 0.34, -0.16],
    weaponEuler: [-0.22, 0.08, -0.62],
    eyeEmissiveGain: 1.55,
  },
  'shoulder-staff': {
    id: 'shoulder-staff',
    label: '2 · Shoulder-Staff (大圣扛棒)',
    shortLabel: 'Shoulder-Staff',
    subtitle: 'Iconic arrogant Great Sage stance · Jingubang slung diagonally across right shoulder',
    rootOffsetM: [0, -0.020, 0],
    boneEulerRad: {
      Hips: [0.03, -0.22, 0.04],
      Spine: [-0.02, 0.10, -0.04],
      Chest: [-0.03, 0.16, -0.04],
      Neck: [0.02, -0.08, 0.02],
      Head: [0.02, -0.14, 0.05],
      // Right arm lifted high & forearm hooked arrogantly over Jingubang resting diagonally across back of right shoulder!
      Shoulder_R: [-0.10, 0.04, -0.24],
      UpperArm_R: [-0.46, 0.16, -1.12],
      Forearm_R: [-1.52, -0.24, 0.22],
      Hand_R: [0.18, 0.16, -0.12],
      // Left hand resting confidently on hip/waist belt!
      Shoulder_L: [0.02, 0.0, 0.10],
      UpperArm_L: [0.16, -0.24, 0.44],
      Forearm_L: [-0.98, 0.46, -0.34],
      Hand_L: [0.12, -0.16, -0.24],
      UpperLeg_L: [-0.14, 0.18, 0.10],
      LowerLeg_L: [0.18, 0, -0.08],
      Foot_L: [-0.06, 0, -0.02],
      UpperLeg_R: [0.12, -0.14, -0.08],
      LowerLeg_R: [0.10, 0, 0.06],
      Foot_R: [-0.22, 0, 0.02],
    },
    // Resting genuinely across top/back of right shoulder pauldron at ~55° diagonal (BEHIND shoulder, ZERO chest clip — true arrogant 大圣扛棒!)
    weaponPos: [0.04, -0.18, -0.16],
    weaponEuler: [0.84, 0.24, -0.44],
    eyeEmissiveGain: 1.65,
  },
  'smash-stance': {
    id: 'smash-stance',
    label: '3 · Smash Stance (劈棍蓄力)',
    shortLabel: 'Smash Stance',
    subtitle: 'Low coiled athletic battle stance · Two-handed strike charge & blazing eyes',
    rootOffsetM: [0, -0.145, 0.04],
    boneEulerRad: {
      Hips: [0.14, -0.32, 0.02],
      Spine: [0.12, 0.16, 0.0],
      Chest: [0.10, 0.24, -0.04],
      Neck: [-0.12, -0.08, 0.02],
      Head: [-0.14, -0.10, 0.03],
      // Dynamic diagonal two-handed heavy staff charge across torso!
      Shoulder_R: [-0.10, 0.12, -0.12],
      UpperArm_R: [-1.05, -0.28, -0.42],
      Forearm_R: [-0.88, -0.32, 0.20],
      Hand_R: [0.22, 0.20, 0.12],
      Shoulder_L: [-0.08, -0.18, 0.10],
      UpperArm_L: [-0.72, 0.48, 0.34],
      Forearm_L: [-1.08, 0.42, -0.14],
      Hand_L: [-0.10, -0.20, -0.12],
      // Wide planted warrior crouch (feet counter-angled so boot soles stay flat on pedestal!)
      UpperLeg_L: [-0.52, 0.24, 0.22],
      LowerLeg_L: [0.76, 0, -0.16],
      Foot_L: [-0.38, 0, -0.06],
      UpperLeg_R: [-0.28, -0.24, -0.22],
      LowerLeg_R: [0.64, 0, 0.16],
      Foot_R: [-0.50, 0, 0.06],
    },
    weaponPos: [0.02, 0.08, 0.0],
    weaponEuler: [0.42, 0.18, -0.82],
    eyeEmissiveGain: 2.55,
  },
  'portrait-gaze': {
    id: 'portrait-gaze',
    label: '4 · Portrait Gaze (85mm 特写凝视)',
    shortLabel: 'Portrait Gaze',
    subtitle: 'Heroic 3/4 regal pose tuned for 25cm macaque face, eyes & crown macro',
    rootOffsetM: [0, 0, 0],
    boneEulerRad: {
      Hips: [0, 0.24, 0],
      Spine: [-0.02, 0.04, 0],
      Chest: [-0.02, 0.06, 0],
      Neck: [0.01, -0.12, 0],
      Head: [0.02, -0.16, 0.02],
      Shoulder_R: [0, 0, -0.06],
      UpperArm_R: [-0.12, 0.04, -0.18],
      Forearm_R: [-0.34, -0.12, 0.12],
      Hand_R: [0.14, 0.10, 0.10],
      Shoulder_L: [0, 0, 0.06],
      UpperArm_L: [0.06, -0.04, 0.14],
      Forearm_L: [-0.24, 0.10, -0.06],
      Hand_L: [0.04, 0, -0.06],
      UpperLeg_L: [-0.04, 0.10, 0.06],
      LowerLeg_L: [0.06, 0, -0.04],
      Foot_L: [-0.02, 0, -0.02],
      UpperLeg_R: [0.04, -0.08, -0.06],
      LowerLeg_R: [0.04, 0, 0.04],
      Foot_R: [-0.08, 0, 0.02],
    },
    weaponPos: [0.0, 0.19, 0.0],
    weaponEuler: [0.20, 0.0, -0.14],
    eyeEmissiveGain: 1.75,
  },
};
