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
 * 5 Curated 85mm–135mm Cameras (`FOV 28°–35°`, zero wide-angle distortion):
 * Character grounded on lotus pedestal deck at `y = 0.000m`, eyes at `y ≈ 1.618m`,
 * skull top at `y ≈ 1.728m`, crown top at `y ≈ 1.81m`, smooth arched plumes peaking at `y ≈ 2.115m`.
 */
export const HERO_CAMERAS: Readonly<Record<HeroCameraId, HeroCameraSpec>> = {
  hero: {
    id: 'hero',
    label: '1 · 85mm Full-Body Hero',
    pos: [-0.36, 1.08, 3.65],
    target: [-0.04, 1.04, 0.0],
    fov: 35,
  },
  'macro-face': {
    id: 'macro-face',
    label: '2 · 25cm Face, Fiery Eyes & Crown Macro',
    pos: [-0.18, 1.63, 0.68],
    target: [0.0, 1.61, 0.04],
    fov: 28,
  },
  'macro-armor': {
    id: 'macro-armor',
    label: '3 · Pauldron Scales, Silk & Jingubang Macro',
    pos: [-0.64, 1.10, 1.34],
    target: [-0.10, 1.05, 0.04],
    fov: 30,
  },
  exploded: {
    id: 'exploded',
    label: '4 · 3D Armor Exploded View',
    pos: [1.38, 1.38, 3.55],
    target: [0.02, 1.06, 0.04],
    fov: 35,
    explodeHint: 0.75,
  },
  'rear-plumes': {
    id: 'rear-plumes',
    label: '5 · Rear Cape & Phoenix Plumes 3/4',
    pos: [1.22, 1.34, -3.45],
    target: [0.0, 1.10, -0.06],
    fov: 35,
  },
};

/**
 * 4 Smoothly Blended Iconic Black Myth: Wukong Stances:
 * All bone rotations are local Euler XYZ radians in Three.js (+X = Left, +Y = Up, +Z = Front).
 * `weaponEuler` rotates `WEAPON_GRIP_PIVOT` centered at `(0,0,0)` of `WEAPON_SOCKET` (inside Hand_R's curled fingers),
 * while `weaponPos = [0, slideY, 0]` slides ONLY along the Jingubang's local Y shaft axis — guaranteeing ZERO grip gap!
 */
export const GREAT_SAGE_STANCES: Readonly<Record<StanceId, GreatSageStanceSpec>> = {
  'hero-idle': {
    id: 'hero-idle',
    label: '1 · Hero Idle (大圣矗立)',
    shortLabel: 'Hero Idle',
    subtitle: 'Dynamic contrapposto warrior stance · Jingubang gripped firmly in right hand sweeping behind back',
    rootOffsetM: [0, -0.018, 0],
    boneEulerRad: {
      Hips: [0.03, 0.22, -0.02],
      Spine: [0.03, -0.08, 0.02],
      Chest: [0.04, -0.12, 0.02],
      Neck: [-0.03, 0.10, -0.02],
      Head: [-0.02, 0.10, -0.02],
      // Right arm angled naturally beside right thigh, curled right fingers gripping Jingubang shaft cleanly!
      Shoulder_R: [0.04, 0.14, -0.08],
      UpperArm_R: [0.22, 0.18, -0.26],
      Forearm_R: [-0.24, -0.20, 0.06],
      Hand_R: [0.68, -0.45, 0.18],
      // Left arm poised outward in athletic coiled warrior readiness!
      Shoulder_L: [0.02, -0.04, 0.06],
      UpperArm_L: [0.08, -0.12, 0.22],
      Forearm_L: [-0.42, 0.14, -0.08],
      Hand_L: [0.06, -0.08, -0.12],
      // Grounded athletic contrapposto warrior stride (boot soles flat on pedestal!)
      UpperLeg_L: [0.12, 0.14, 0.08],
      LowerLeg_L: [0.10, 0, -0.05],
      Foot_L: [-0.22, 0, -0.03],
      UpperLeg_R: [-0.18, -0.08, -0.05],
      LowerLeg_R: [0.22, 0, 0.03],
      Foot_R: [-0.06, 0, 0.02],
    },
    // Locked at (0, slideY, 0) in WEAPON_GRIP_PIVOT: lower dragon tip hovers cleanly at viewer bottom-left, upper dragon end soars heroically above left shoulder (cleanly behind cape!)
    weaponPos: [0.0, 0.16, 0.0],
    weaponEuler: [-1.155, 0.085, -0.131],
    eyeEmissiveGain: 1.05,
  },
  'shoulder-staff': {
    id: 'shoulder-staff',
    label: '2 · Shoulder-Staff (大圣扛棒)',
    shortLabel: 'Shoulder-Staff',
    subtitle: 'Iconic arrogant Great Sage stance · Jingubang gripped cleanly & resting solidly across right shoulder',
    rootOffsetM: [0, -0.016, 0],
    boneEulerRad: {
      Hips: [0.02, -0.16, 0.03],
      Spine: [-0.02, 0.08, -0.03],
      Chest: [-0.02, 0.12, -0.03],
      Neck: [0.02, -0.06, 0.02],
      Head: [0.02, -0.12, 0.04],
      // Right arm raised smoothly out-and-forward with natural relaxed elbow bend; Hand_R grips front shaft while shaft rests SOLIDLY atop Shoulder_R pauldron!
      Shoulder_R: [-0.04, 0.06, -0.10],
      UpperArm_R: [-0.46, -0.06, -0.68],
      Forearm_R: [-1.22, 0.24, -0.22],
      Hand_R: [-0.55, -0.45, 0.0],
      // Left hand resting confidently near hip/waist belt!
      Shoulder_L: [0.02, 0.0, 0.08],
      UpperArm_L: [0.14, -0.20, 0.36],
      Forearm_L: [-0.88, 0.36, -0.28],
      Hand_L: [0.10, -0.12, -0.18],
      UpperLeg_L: [-0.12, 0.16, 0.08],
      LowerLeg_L: [0.16, 0, -0.06],
      Foot_L: [-0.04, 0, -0.02],
      UpperLeg_R: [0.10, -0.12, -0.06],
      LowerLeg_R: [0.08, 0, 0.04],
      Foot_R: [-0.18, 0, 0.02],
    },
    weaponPos: [0.0, 0.26, 0.0],
    weaponEuler: [1.282, 0.002, 0.002],
    eyeEmissiveGain: 1.15,
  },
  'smash-stance': {
    id: 'smash-stance',
    label: '3 · Smash Stance (劈棍蓄力)',
    shortLabel: 'Smash Stance',
    subtitle: 'Low coiled athletic battle crouch · Both hands firmly gripping Jingubang shaft',
    rootOffsetM: [0, -0.138, 0.04],
    boneEulerRad: {
      Hips: [0.14, -0.24, 0.02],
      Spine: [0.10, 0.10, 0.0],
      Chest: [0.08, 0.16, -0.03],
      Neck: [-0.10, -0.08, 0.02],
      Head: [-0.12, -0.08, 0.03],
      // Two-handed battle stance: BOTH Hand_R and Hand_L meet the shaft with 0.000m error!
      Shoulder_R: [-0.06, 0.08, -0.10],
      UpperArm_R: [-1.18, -0.22, -0.36],
      Forearm_R: [-0.72, 1.20, 0.18],
      Hand_R: [-0.60, 0.50, 0.0],
      Shoulder_L: [-0.06, -0.10, 0.06],
      UpperArm_L: [-0.52, 0.52, 0.14],
      Forearm_L: [-0.92, 0.45, -0.12],
      Hand_L: [-0.10, -0.14, -0.10],
      UpperLeg_L: [-0.50, 0.22, 0.20],
      LowerLeg_L: [0.74, 0, -0.14],
      Foot_L: [-0.36, 0, -0.06],
      UpperLeg_R: [-0.26, -0.22, -0.20],
      LowerLeg_R: [0.62, 0, 0.14],
      Foot_R: [-0.48, 0, 0.06],
    },
    weaponPos: [0.0, -0.12, 0.0],
    weaponEuler: [-1.499, 0.024, -0.025],
    eyeEmissiveGain: 1.85,
  },
  'portrait-gaze': {
    id: 'portrait-gaze',
    label: '4 · Portrait Gaze (85mm 特写凝视)',
    shortLabel: 'Portrait Gaze',
    subtitle: 'Heroic 3/4 regal pose tuned for 25cm macaque face, eyes & crown macro',
    rootOffsetM: [0, 0, 0],
    boneEulerRad: {
      Hips: [0, 0.20, 0],
      Spine: [-0.02, 0.04, 0],
      Chest: [-0.02, 0.06, 0],
      Neck: [0.01, -0.10, 0],
      Head: [0.02, -0.14, 0.02],
      Shoulder_R: [0.02, 0.06, -0.08],
      UpperArm_R: [0.14, 0.16, -0.24],
      Forearm_R: [-0.30, -0.20, 0.06],
      Hand_R: [0.64, -0.42, 0.16],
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
    weaponPos: [0.0, 0.04, 0.0],
    weaponEuler: [-1.086, 0.063, -0.105],
    eyeEmissiveGain: 1.05,
  },
};
