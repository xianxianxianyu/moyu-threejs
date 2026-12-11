/**
 * Q2 Universal Character Rig Contract (`src/assets/characters/contract/characterRig.ts`):
 *
 * Standardized humanoid bone contract, biological eye-tracking limits, secondary wind chains
 * (`cape`, `plume`, `hair`, `sash`), armor rigid-cluster exploded-view specifications, and
 * preset poses shared across ALL photorealistic & mythic characters in `moyu-threejs`
 * (from `016-character-optics-lab` portrait busts through Phase B full-body Great Sage Wukong).
 */

export type Vec3Tuple = readonly [number, number, number];

export const STANDARD_HUMANOID_BONES = [
  'Hips',
  'Spine',
  'Spine1',
  'Chest',
  'Neck',
  'Head',
  'Eye_L',
  'Eye_R',
  'Jaw',
  'Shoulder_L',
  'UpperArm_L',
  'Forearm_L',
  'Hand_L',
  'Shoulder_R',
  'UpperArm_R',
  'Forearm_R',
  'Hand_R',
  'UpperLeg_L',
  'LowerLeg_L',
  'Foot_L',
  'Toe_L',
  'UpperLeg_R',
  'LowerLeg_R',
  'Foot_R',
  'Toe_R',
] as const;

export type HumanoidBoneId = (typeof STANDARD_HUMANOID_BONES)[number];

export type SecondaryWindChainKind = 'cape' | 'plume' | 'hair' | 'sash';

export interface SecondaryWindChainSpec {
  /** Stable logical chain identifier (e.g. `phoenixPlumeL`, `imperialCape`, `waistSash`). */
  readonly id: string;
  /** Physical textile / feather / hair chain archetype. */
  readonly kind: SecondaryWindChainKind;
  /** Ordered root-to-tip scene node or bone names forming this articulated chain. */
  readonly nodeNames: readonly string[];
  /** Angular spring stiffness (rad/s^2). */
  readonly stiffness: number;
  /** Angular damping ratio coefficient (higher = less oscillation). */
  readonly damping: number;
  /** Gravity sag bias in radians per segment. */
  readonly gravity: number;
  /** Wind force coupling gain (e.g. `1.4` for 1.2m phoenix plumes, `0.9` for heavy silk capes). */
  readonly windSensitivity: number;
  /** Hard angular deflection clamp per joint in radians. */
  readonly maxAngleRad: number;
  /** Travelling wave frequency multiplier (Hz) for coherent organic flutter. */
  readonly flutterHz?: number;
}

export type ArmorClusterSlot =
  | 'crown'
  | 'pauldron_l'
  | 'pauldron_r'
  | 'cuirass'
  | 'bracer_l'
  | 'bracer_r'
  | 'tasset'
  | 'greave_l'
  | 'greave_r'
  | 'weapon'
  | 'cloth';

export interface ArmorExplodeClusterSpec {
  /** Stable logical cluster ID. */
  readonly id: string;
  /** Exact GLB node name of this rigid armor / costume sub-assembly. */
  readonly nodeName: string;
  /** Human-readable museum inspection label. */
  readonly label: string;
  /** Anatomical armor slot classification. */
  readonly slot: ArmorClusterSlot;
  /** Local translation vector in metres applied at `explodeFactor = 1.0`. */
  readonly explodeOffsetM: Vec3Tuple;
}

export interface CharacterEyeLimits {
  /** Maximum biological horizontal eye yaw in degrees (default `24`). */
  readonly maxYawDeg: number;
  /** Maximum biological vertical eye pitch in degrees (default `16`). */
  readonly maxPitchDeg: number;
  /** Fraction of horizontal gaze shared subtly by the head/neck (default `0.28`). */
  readonly headYawShare: number;
  /** Fraction of vertical gaze shared subtly by the head/neck (default `0.20`). */
  readonly headPitchShare: number;
}

export const DEFAULT_EYE_LOOK_LIMITS: CharacterEyeLimits = {
  maxYawDeg: 24,
  maxPitchDeg: 16,
  headYawShare: 0.28,
  headPitchShare: 0.20,
} as const;

export interface CharacterPoseSpec {
  /** Stable pose preset identifier (e.g. `portraitNeutral`, `battleStance`, `inspectRest`). */
  readonly id: string;
  /** Human-readable HUD label. */
  readonly label: string;
  /** Local Euler XYZ offsets in radians keyed by standardized `HumanoidBoneId`. */
  readonly boneEulerRad: Readonly<Partial<Record<HumanoidBoneId, Vec3Tuple>>>;
  /** Optional root vertical/planar offset in metres. */
  readonly rootOffsetM?: Vec3Tuple;
}

export interface CharacterRigManifest {
  readonly schema: 'moyu-character-rig/v1';
  readonly characterId: string;
  readonly license: 'MIT' | 'CC0' | 'CC-BY-3.0' | 'CC-BY-4.0';
  /** Character or bust standing height in metres (`1 unit = 1 m`, grounded at `minY = 0`). */
  readonly heightM: number;
  /** Biological eyeball radius in metres (typically `0.0120`–`0.0135` m for adult humans). */
  readonly eyeRadiusM: number;
  /** Mapping from standardized `HumanoidBoneId` to actual GLB / scene node names. */
  readonly bones: Readonly<Partial<Record<HumanoidBoneId, string>>>;
  /** Biological eye/head Look-At limits. */
  readonly eyeLimits?: CharacterEyeLimits;
  /** Secondary spring-damper wind chains (`cape`, `plume`, `hair`, `sash`). */
  readonly windChains: readonly SecondaryWindChainSpec[];
  /** Rigid armor/costume sub-assemblies supporting exploded inspection views. */
  readonly armorClusters: readonly ArmorExplodeClusterSpec[];
  /** Curated character poses. */
  readonly poses: readonly CharacterPoseSpec[];
}

/** Runtime boundary guard validating a `CharacterRigManifest`. */
export function assertCharacterRigManifest(raw: unknown): asserts raw is CharacterRigManifest {
  if (!raw || typeof raw !== 'object') {
    throw new Error('CharacterRigManifest: manifest must be an object.');
  }
  const m = raw as Partial<CharacterRigManifest>;
  if (m.schema !== 'moyu-character-rig/v1') {
    throw new Error(`CharacterRigManifest: unsupported schema "${String(m.schema)}".`);
  }
  if (typeof m.characterId !== 'string' || !m.characterId) {
    throw new Error('CharacterRigManifest: missing characterId.');
  }
  if (typeof m.heightM !== 'number' || m.heightM <= 0) {
    throw new Error(`CharacterRigManifest[${m.characterId}]: invalid heightM.`);
  }
  if (!m.bones || typeof m.bones !== 'object') {
    throw new Error(`CharacterRigManifest[${m.characterId}]: missing bones map.`);
  }
  if (!Array.isArray(m.windChains)) {
    throw new Error(`CharacterRigManifest[${m.characterId}]: windChains must be an array.`);
  }
  if (!Array.isArray(m.armorClusters)) {
    throw new Error(`CharacterRigManifest[${m.characterId}]: armorClusters must be an array.`);
  }
  if (!Array.isArray(m.poses)) {
    throw new Error(`CharacterRigManifest[${m.characterId}]: poses must be an array.`);
  }
}
