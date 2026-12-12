/**
 * Q2 · Dynamic contract instance for `018-wukong-combat-arena` (Great Sage Wukong vs Stone Vanguard Guardian).
 *
 * One source of truth, two consumers: `SimulationKernel` (Axis 2) and `eval/dynamic/` (Axis 3).
 * Pillar / brazier coordinates here are the exact placements the arena renderer reads.
 */
import type {
  ActionClipSpec,
  ActionPoseKey,
  DynamicSceneContract,
  FsmDefinition,
  FsmFlagName,
  FsmStateSpec,
  FsmTransitionSpec,
  HumanoidSkeletonSpec,
  PropCylinderCollider,
  SecondaryChainSpec,
  StaticCylinderCollider,
  StlFormulaSpec,
  Vec3T,
} from '../dynamicContract';

// ---------------------------------------------------------------------------
// Authoring helpers
// ---------------------------------------------------------------------------

type PoseOverrides = Partial<Omit<ActionPoseKey, 't'>>;

function poseFactory(base: Omit<ActionPoseKey, 't'>) {
  return (t: number, o: PoseOverrides = {}): ActionPoseKey => ({ ...base, ...o, t });
}

const NO_FLAGS: Readonly<Record<FsmFlagName, boolean>> = {
  locksHitbox: false,
  invulnerable: false,
  interruptible: false,
  canMove: false,
  attacking: false,
  hitstun: false,
  staggered: false,
  parrying: false,
};

function st(
  id: string,
  clipId: string,
  flags: Partial<Record<FsmFlagName, boolean>>,
  gripMode: FsmStateSpec['gripMode'],
  durationS?: number,
  interruptKind?: FsmStateSpec['interruptKind'],
): FsmStateSpec {
  return { id, clipId, flags: { ...NO_FLAGS, ...flags }, gripMode, durationS, interruptKind };
}

function tr(from: readonly string[], event: string, to: string, priority = 1, guardName?: string): FsmTransitionSpec[] {
  return from.map((f) => ({ from: f, to, event, priority, guardName }));
}

// ---------------------------------------------------------------------------
// Arena colliders
// ---------------------------------------------------------------------------

export const ARENA_RADIUS_M = 16.0;
export const PILLAR_RING_RADIUS_M = 5.6;
export const BRAZIER_RING_RADIUS_M = 4.3;

const pillars: StaticCylinderCollider[] = [0, 1, 2, 3, 4, 5].map((k) => {
  const a = (k * Math.PI) / 3;
  return {
    kind: 'staticCylinder',
    id: `pillar-${k}`,
    center: [Number((Math.cos(a) * PILLAR_RING_RADIUS_M).toFixed(4)), 0, Number((Math.sin(a) * PILLAR_RING_RADIUS_M).toFixed(4))],
    radius: 0.62,
    height: 7.6,
    cameraRadius: 0.98,
  };
});

const braziers: PropCylinderCollider[] = [30, 150, 210, 330].map((deg, k) => {
  const a = (deg * Math.PI) / 180;
  return {
    kind: 'propCylinder',
    id: `brazier-${k}`,
    center: [Number((Math.cos(a) * BRAZIER_RING_RADIUS_M).toFixed(4)), 0, Number((Math.sin(a) * BRAZIER_RING_RADIUS_M).toFixed(4))],
    radius: 0.36,
    height: 1.05,
    mass: 55,
    frictionDecel: 5.2,
    sleepSpeed: 0.02,
    restitution: 0.25,
  };
});

// ---------------------------------------------------------------------------
// Great Sage Wukong (017 GLB joint layout, verbatim from wukong-great-sage.glb)
// ---------------------------------------------------------------------------

const WUKONG_SKELETON: HumanoidSkeletonSpec = {
  hipsRestY: 0.945,
  spineOffset: [0, 0.085, 0],
  chestOffset: [0, 0.2, 0],
  neckOffset: [0, 0.215, 0],
  headOffset: [0, 0.052, 0],
  shoulderOffsetL: [0.184, 0.168, -0.004],
  upperArmOffsetL: [0.038, -0.022, 0],
  upperArmLen: 0.285,
  forearmLen: 0.255,
  socketOffsetL: [-0.033, -0.07, 0.002],
  gripAxisLocal: [0.0606, 0.2425, -0.9683],
  hipOffsetL: [0.106, -0.04, 0],
  thighLen: 0.425,
  shinLen: 0.395,
  ankleHeight: 0.085,
  chestTargetY: 1.3,
};

const wk = poseFactory({
  hipDrop: 0.1,
  hipsYaw: 0.06,
  hipsPitch: 0.02,
  hipsRoll: 0,
  chestYaw: -0.06,
  chestPitch: 0.06,
  grip: [-0.08, -0.16, 0.12],
  weaponYaw: 0.3,
  weaponPitch: 0.45,
  twoHand: 1,
  freeHand: [0.24, -0.18, 0.22],
  stanceHalfWidth: 0.15,
  stanceStagger: 0.11,
  airborne: 0,
});

const WUKONG_CLIPS: ActionClipSpec[] = [
  {
    id: 'wk-idle',
    loop: true,
    durationS: 1.8,
    keys: [wk(0, { hipDrop: 0.12 }), wk(0.5, { hipDrop: 0.135, chestPitch: 0.085, weaponPitch: 0.42 }), wk(1, { hipDrop: 0.12 })],
  },
  {
    id: 'wk-move',
    loop: true,
    durationS: 0.7,
    keys: [
      wk(0, { hipDrop: 0.18, chestPitch: 0.14, hipsRoll: 0.03, stanceHalfWidth: 0.13, stanceStagger: 0.06 }),
      wk(0.5, { hipDrop: 0.19, chestPitch: 0.15, hipsRoll: -0.03, stanceHalfWidth: 0.13, stanceStagger: 0.06 }),
      wk(1, { hipDrop: 0.18, chestPitch: 0.14, hipsRoll: 0.03, stanceHalfWidth: 0.13, stanceStagger: 0.06 }),
    ],
  },
  {
    id: 'wk-light-1',
    loop: false,
    durationS: 0.52,
    keys: [
      wk(0),
      wk(0.22, { hipDrop: 0.14, hipsYaw: -0.2, chestYaw: -0.5, grip: [-0.3, 0.02, 0.1], weaponYaw: -1.75, weaponPitch: 0.3, twoHand: 0, freeHand: [0.3, -0.05, 0.25] }),
      wk(0.5, { hipDrop: 0.15, hipsYaw: 0.05, chestYaw: 0.05, grip: [-0.12, -0.02, 0.4], weaponYaw: -0.15, weaponPitch: 0.05, twoHand: 0, freeHand: [0.3, -0.1, 0.2] }),
      wk(0.72, { hipDrop: 0.14, hipsYaw: 0.22, chestYaw: 0.5, grip: [0.1, -0.04, 0.32], weaponYaw: 1.35, weaponPitch: -0.1, twoHand: 0, freeHand: [0.3, -0.15, 0.1] }),
      wk(1),
    ],
    hitWindow: [0.36, 0.74],
    rootMotion: { window: [0.15, 0.55], velocity: [0, 0, 1.4] },
    comboOpenT: 0.55,
    damage: 30,
    staggerDamage: 18,
    knockbackImpulse: 120,
    staminaCost: 10,
  },
  {
    id: 'wk-light-2',
    loop: false,
    durationS: 0.52,
    keys: [
      wk(0),
      wk(0.22, { hipDrop: 0.14, hipsYaw: 0.15, chestYaw: 0.45, grip: [0.05, 0.04, 0.22], weaponYaw: 1.55, weaponPitch: 0.25, twoHand: 0, freeHand: [0.3, -0.15, 0.15] }),
      wk(0.5, { hipDrop: 0.15, hipsYaw: 0, chestYaw: 0, grip: [-0.1, 0, 0.4], weaponYaw: 0.1, weaponPitch: 0.05, twoHand: 0, freeHand: [0.3, -0.1, 0.22] }),
      wk(0.72, { hipDrop: 0.14, hipsYaw: -0.18, chestYaw: -0.45, grip: [-0.3, -0.02, 0.22], weaponYaw: -1.4, weaponPitch: -0.05, twoHand: 0, freeHand: [0.28, -0.08, 0.25] }),
      wk(1),
    ],
    hitWindow: [0.36, 0.74],
    rootMotion: { window: [0.15, 0.55], velocity: [0, 0, 1.4] },
    comboOpenT: 0.55,
    damage: 30,
    staggerDamage: 18,
    knockbackImpulse: 120,
    staminaCost: 10,
  },
  {
    id: 'wk-light-3',
    loop: false,
    durationS: 0.72,
    keys: [
      wk(0),
      wk(0.3, { hipDrop: 0.08, chestPitch: -0.15, grip: [-0.08, 0.08, 0.15], weaponYaw: 0.05, weaponPitch: 1.45 }),
      wk(0.55, { hipDrop: 0.17, chestPitch: 0.3, grip: [-0.06, -0.05, 0.0], weaponYaw: 0, weaponPitch: -0.2 }),
      wk(0.75, { hipDrop: 0.17, chestPitch: 0.3, grip: [-0.06, -0.05, 0.0], weaponYaw: 0, weaponPitch: -0.28 }),
      wk(1),
    ],
    hitWindow: [0.42, 0.68],
    rootMotion: { window: [0.3, 0.6], velocity: [0, 0, 1.8] },
    comboOpenT: 0.6,
    damage: 45,
    staggerDamage: 28,
    knockbackImpulse: 200,
    staminaCost: 12,
  },
  {
    id: 'wk-heavy-smash',
    loop: false,
    durationS: 1.1,
    keys: [
      wk(0),
      wk(0.35, { hipDrop: 0.2, chestPitch: -0.2, grip: [-0.06, 0.12, 0.08], weaponYaw: 0, weaponPitch: 1.5 }),
      wk(0.45, { hipDrop: -0.02, chestPitch: -0.25, grip: [-0.06, 0.12, 0.08], weaponYaw: 0, weaponPitch: 1.35, airborne: 1 }),
      wk(0.58, { hipDrop: 0.22, chestPitch: 0.42, grip: [-0.05, -0.03, -0.02], weaponYaw: 0, weaponPitch: -0.74 }),
      wk(0.78, { hipDrop: 0.22, chestPitch: 0.4, grip: [-0.05, -0.03, -0.02], weaponYaw: 0, weaponPitch: -0.74 }),
      wk(1),
    ],
    hitWindow: [0.5, 0.62],
    rootMotion: { window: [0.3, 0.58], velocity: [0, 0, 2.4] },
    impactT: 0.58,
    impactRadius: 2.6,
    impactImpulse: 900,
    heavy: true,
    damage: 80,
    staggerDamage: 60,
    knockbackImpulse: 300,
    staminaCost: 30,
  },
  {
    id: 'wk-dodge',
    loop: false,
    durationS: 0.5,
    keys: [
      wk(0),
      wk(0.15, { hipDrop: 0.3, chestPitch: 0.55, grip: [-0.1, -0.1, 0.18], weaponYaw: 0.6, weaponPitch: 0.2, stanceHalfWidth: 0.1, stanceStagger: 0.05, airborne: 1 }),
      wk(0.7, { hipDrop: 0.28, chestPitch: 0.45, grip: [-0.1, -0.1, 0.18], weaponYaw: 0.6, weaponPitch: 0.2, stanceHalfWidth: 0.1, stanceStagger: 0.05, airborne: 1 }),
      wk(0.85, { hipDrop: 0.18, chestPitch: 0.2, airborne: 0 }),
      wk(1),
    ],
    rootMotion: { window: [0.04, 0.7], velocity: [0, 0, 6.8] },
    staminaCost: 18,
  },
  {
    id: 'wk-parry',
    loop: false,
    durationS: 0.45,
    keys: [
      wk(0),
      wk(0.2, { hipDrop: 0.14, chestYaw: -0.15, grip: [-0.2, 0.1, 0.22], weaponYaw: 1.4, weaponPitch: 0.12 }),
      wk(0.7, { hipDrop: 0.15, chestYaw: -0.15, grip: [-0.2, 0.1, 0.22], weaponYaw: 1.4, weaponPitch: 0.14 }),
      wk(1),
    ],
    parryWindow: [0.1, 0.65],
  },
  {
    id: 'wk-hitstun',
    loop: false,
    durationS: 0.4,
    keys: [
      wk(0),
      wk(0.3, { hipDrop: 0.14, hipsPitch: -0.1, chestPitch: -0.28, grip: [-0.18, -0.25, 0.12], weaponYaw: -0.4, weaponPitch: -0.3, twoHand: 0 }),
      wk(1),
    ],
  },
  {
    id: 'wk-knockback',
    loop: false,
    durationS: 0.9,
    keys: [
      wk(0),
      wk(0.1, { hipDrop: 0.05, chestPitch: -0.45, grip: [-0.25, -0.15, 0.0], weaponYaw: -0.9, weaponPitch: -0.2, twoHand: 0, freeHand: [0.35, 0.05, -0.05], airborne: 1 }),
      wk(0.5, { hipDrop: 0.1, chestPitch: -0.3, grip: [-0.25, -0.15, 0.02], weaponYaw: -0.9, weaponPitch: -0.2, twoHand: 0, freeHand: [0.35, 0.0, 0.0], airborne: 1 }),
      wk(0.62, { hipDrop: 0.28, chestPitch: 0.35, grip: [-0.2, -0.2, 0.15], weaponYaw: -0.5, weaponPitch: -0.25, twoHand: 0, freeHand: [0.3, -0.2, 0.2], stanceHalfWidth: 0.2 }),
      wk(1),
    ],
  },
];

const WUKONG_FSM: FsmDefinition = {
  id: 'wukong-combat',
  initialState: 'IDLE',
  events: ['move', 'stop', 'light', 'heavy', 'dodge', 'parry', 'timeout', 'hit', 'heavyHit'],
  guards: ['hasStamina', 'comboWindow'],
  forbiddenFlagPairs: [
    ['attacking', 'hitstun'],
    ['staggered', 'invulnerable'],
    ['attacking', 'invulnerable'],
    ['parrying', 'attacking'],
    ['locksHitbox', 'hitstun'],
    ['canMove', 'hitstun'],
  ],
  gripRequiredFlags: ['attacking', 'parrying'],
  states: [
    st('IDLE', 'wk-idle', { canMove: true, interruptible: true }, 'twoHand'),
    st('MOVE', 'wk-move', { canMove: true, interruptible: true }, 'twoHand'),
    st('LIGHT_1', 'wk-light-1', { attacking: true, locksHitbox: true, interruptible: true }, 'oneHand', 0.52),
    st('LIGHT_2', 'wk-light-2', { attacking: true, locksHitbox: true, interruptible: true }, 'oneHand', 0.52),
    st('LIGHT_3', 'wk-light-3', { attacking: true, locksHitbox: true, interruptible: true }, 'twoHand', 0.72),
    st('HEAVY_SMASH', 'wk-heavy-smash', { attacking: true, locksHitbox: true }, 'twoHand', 1.1),
    st('DODGE', 'wk-dodge', { invulnerable: true }, 'twoHand', 0.5, 'dodge'),
    st('PARRY', 'wk-parry', { parrying: true, interruptible: true }, 'twoHand', 0.45),
    st('HITSTUN', 'wk-hitstun', { hitstun: true }, 'oneHand', 0.4, 'hitstun'),
    st('KNOCKBACK', 'wk-knockback', { hitstun: true }, 'oneHand', 0.9, 'hitstun'),
  ],
  transitions: [
    ...tr(['IDLE'], 'move', 'MOVE'),
    ...tr(['MOVE'], 'stop', 'IDLE'),
    ...tr(['IDLE', 'MOVE'], 'light', 'LIGHT_1', 2, 'hasStamina'),
    ...tr(['LIGHT_1'], 'light', 'LIGHT_2', 2, 'comboWindow'),
    ...tr(['LIGHT_2'], 'light', 'LIGHT_3', 2, 'comboWindow'),
    ...tr(['IDLE', 'MOVE'], 'heavy', 'HEAVY_SMASH', 2, 'hasStamina'),
    ...tr(['LIGHT_3'], 'heavy', 'HEAVY_SMASH', 2, 'comboWindow'),
    ...tr(['IDLE', 'MOVE', 'LIGHT_1', 'LIGHT_2', 'LIGHT_3', 'PARRY'], 'dodge', 'DODGE', 3, 'hasStamina'),
    ...tr(['IDLE', 'MOVE'], 'parry', 'PARRY', 2),
    ...tr(['LIGHT_1', 'LIGHT_2', 'LIGHT_3', 'HEAVY_SMASH', 'DODGE', 'PARRY', 'HITSTUN', 'KNOCKBACK'], 'timeout', 'IDLE', 1),
    ...tr(['IDLE', 'MOVE', 'LIGHT_1', 'LIGHT_2', 'LIGHT_3', 'PARRY'], 'hit', 'HITSTUN', 5),
    ...tr(['IDLE', 'MOVE', 'LIGHT_1', 'LIGHT_2', 'LIGHT_3', 'PARRY', 'HEAVY_SMASH', 'HITSTUN'], 'heavyHit', 'KNOCKBACK', 6),
  ],
};

const WUKONG_CHAINS: SecondaryChainSpec[] = [
  {
    id: 'imperialCape',
    kind: 'cape',
    parentBone: 'Chest',
    restPoints: [
      [0, 0.204, -0.134],
      [0, -0.044, -0.1661],
      [0, -0.292, -0.2103],
      [0, -0.54, -0.2607],
      [0, -0.788, -0.3155],
      [0, -1.036, -0.3703],
    ],
    nodeNames: ['Cape_Seg_0', 'Cape_Seg_1', 'Cape_Seg_2', 'Cape_Seg_3', 'Cape_Seg_4'],
    shapeStiffness: 0.1,
    damping: 0.955,
    gravityScale: 1.0,
    collider: { center: [0, -0.45, 0.02], radius: 0.27 },
  },
  ...(['L', 'R'] as const).map((side): SecondaryChainSpec => {
    const s = side === 'L' ? 1 : -1;
    const pts: Vec3T[] = [
      [0.04, 0.338, -0.054],
      [0.1176, 0.4798, -0.129],
      [0.2147, 0.5667, -0.2256],
      [0.3255, 0.5968, -0.3402],
      [0.4442, 0.5682, -0.4692],
      [0.5629, 0.5396, -0.5982],
    ];
    return {
      id: `phoenixPlume${side}`,
      kind: 'plume',
      parentBone: 'Head',
      restPoints: pts.map((p) => [p[0] * s, p[1], p[2]] as Vec3T),
      nodeNames: [0, 1, 2, 3, 4].map((i) => `PLUME_${side}_${i}`),
      shapeStiffness: 0.3,
      damping: 0.93,
      gravityScale: 0.25,
    };
  }),
];

// ---------------------------------------------------------------------------
// Stone Vanguard Guardian (石先锋 · 青铜镇狱傀儡), ~2.7 m procedural rig
// ---------------------------------------------------------------------------

const BOSS_SKELETON: HumanoidSkeletonSpec = {
  hipsRestY: 1.32,
  spineOffset: [0, 0.16, 0],
  chestOffset: [0, 0.36, 0],
  neckOffset: [0, 0.4, 0],
  headOffset: [0, 0.1, 0],
  shoulderOffsetL: [0.42, 0.28, 0],
  upperArmOffsetL: [0.1, -0.04, 0],
  upperArmLen: 0.52,
  forearmLen: 0.48,
  socketOffsetL: [-0.04, -0.15, 0.01],
  gripAxisLocal: [0, 0.12, -0.9928],
  hipOffsetL: [0.22, -0.06, 0],
  thighLen: 0.56,
  shinLen: 0.54,
  ankleHeight: 0.16,
  chestTargetY: 1.95,
};

const bs = poseFactory({
  hipDrop: 0.12,
  hipsYaw: 0,
  hipsPitch: 0.02,
  hipsRoll: 0,
  chestYaw: 0,
  chestPitch: 0.1,
  grip: [-0.45, -0.4, 0.35],
  weaponYaw: -0.25,
  weaponPitch: -0.75,
  twoHand: 0,
  freeHand: [0.55, -0.45, 0.2],
  stanceHalfWidth: 0.3,
  stanceStagger: 0.16,
  airborne: 0,
});

const BOSS_CLIPS: ActionClipSpec[] = [
  {
    id: 'bs-idle',
    loop: true,
    durationS: 2.2,
    keys: [bs(0), bs(0.5, { hipDrop: 0.14, chestPitch: 0.13 }), bs(1)],
  },
  {
    id: 'bs-stalk',
    loop: true,
    durationS: 1.2,
    keys: [
      bs(0, { hipDrop: 0.15, chestPitch: 0.16, hipsRoll: 0.035 }),
      bs(0.5, { hipDrop: 0.16, chestPitch: 0.17, hipsRoll: -0.035 }),
      bs(1, { hipDrop: 0.15, chestPitch: 0.16, hipsRoll: 0.035 }),
    ],
  },
  {
    id: 'bs-windup-slam',
    loop: false,
    durationS: 0.75,
    keys: [
      bs(0),
      bs(0.6, { hipDrop: 0.08, chestPitch: -0.22, grip: [-0.18, 0.4, 0.22], weaponYaw: 0, weaponPitch: 1.25, twoHand: 1 }),
      bs(1, { hipDrop: 0.08, chestPitch: -0.28, grip: [-0.18, 0.42, 0.2], weaponYaw: 0, weaponPitch: 1.35, twoHand: 1 }),
    ],
  },
  {
    id: 'bs-overhead-slam',
    loop: false,
    durationS: 0.9,
    keys: [
      bs(0, { hipDrop: 0.08, chestPitch: -0.28, grip: [-0.18, 0.42, 0.2], weaponYaw: 0, weaponPitch: 1.35, twoHand: 1 }),
      bs(0.22, { hipDrop: 0.3, chestPitch: 0.4, grip: [-0.12, -0.3, 0.5], weaponYaw: 0, weaponPitch: -0.62, twoHand: 1 }),
      bs(0.55, { hipDrop: 0.3, chestPitch: 0.38, grip: [-0.12, -0.3, 0.5], weaponYaw: 0, weaponPitch: -0.62, twoHand: 1 }),
      bs(1),
    ],
    hitWindow: [0.12, 0.26],
    impactT: 0.22,
    impactRadius: 2.8,
    impactImpulse: 620,
    heavy: true,
    damage: 22,
    knockbackImpulse: 500,
  },
  {
    id: 'bs-sweep',
    loop: false,
    durationS: 0.95,
    keys: [
      bs(0),
      bs(0.35, { hipDrop: 0.16, hipsYaw: -0.25, chestYaw: -0.6, grip: [-0.55, 0, 0.05], weaponYaw: -1.9, weaponPitch: 0, freeHand: [0.5, -0.3, 0.3] }),
      bs(0.55, { hipDrop: 0.2, hipsYaw: 0, chestYaw: 0, grip: [-0.3, -0.15, 0.65], weaponYaw: -0.2, weaponPitch: -0.1, freeHand: [0.5, -0.35, 0.25] }),
      bs(0.72, { hipDrop: 0.2, hipsYaw: 0.25, chestYaw: 0.55, grip: [0.1, -0.15, 0.5], weaponYaw: 1.3, weaponPitch: -0.15, freeHand: [0.45, -0.4, 0.05] }),
      bs(1),
    ],
    hitWindow: [0.42, 0.72],
    damage: 15,
    knockbackImpulse: 220,
  },
  {
    id: 'bs-recover',
    loop: false,
    durationS: 0.7,
    keys: [bs(0, { hipDrop: 0.18, chestPitch: 0.25 }), bs(0.5, { hipDrop: 0.2, chestPitch: 0.28 }), bs(1)],
  },
  {
    id: 'bs-staggered',
    loop: false,
    durationS: 1.6,
    keys: [
      bs(0),
      bs(0.15, { hipDrop: 0.25, hipsPitch: -0.12, chestPitch: -0.35, grip: [-0.55, -0.55, 0.15], weaponYaw: -0.6, weaponPitch: -0.45, freeHand: [0.65, -0.2, -0.1] }),
      bs(0.8, { hipDrop: 0.4, hipsPitch: -0.05, chestPitch: 0.15, grip: [-0.55, -0.55, 0.2], weaponYaw: -0.6, weaponPitch: -0.4, freeHand: [0.6, -0.5, 0.25] }),
      bs(1),
    ],
  },
];

const BOSS_FSM: FsmDefinition = {
  id: 'stone-vanguard',
  initialState: 'IDLE',
  events: ['timeout', 'slam', 'sweep', 'parried', 'staggerBreak'],
  guards: ['inRange'],
  forbiddenFlagPairs: [
    ['attacking', 'hitstun'],
    ['staggered', 'invulnerable'],
    ['attacking', 'staggered'],
    ['locksHitbox', 'staggered'],
  ],
  gripRequiredFlags: ['attacking'],
  states: [
    st('IDLE', 'bs-idle', { canMove: true, interruptible: true }, 'oneHand', 0.6),
    st('STALK', 'bs-stalk', { canMove: true, interruptible: true }, 'oneHand'),
    st('WINDUP_SLAM', 'bs-windup-slam', { interruptible: true }, 'twoHand', 0.75),
    st('OVERHEAD_SLAM', 'bs-overhead-slam', { attacking: true, locksHitbox: true }, 'twoHand', 0.9),
    st('SWEEP_STRIKE', 'bs-sweep', { attacking: true, locksHitbox: true }, 'oneHand', 0.95),
    st('RECOVER', 'bs-recover', { interruptible: true }, 'oneHand', 0.7),
    st('STAGGERED', 'bs-staggered', { staggered: true }, 'oneHand', 1.6, 'stagger'),
  ],
  transitions: [
    ...tr(['IDLE'], 'timeout', 'STALK'),
    ...tr(['STALK'], 'slam', 'WINDUP_SLAM', 2, 'inRange'),
    ...tr(['STALK'], 'sweep', 'SWEEP_STRIKE', 2, 'inRange'),
    ...tr(['WINDUP_SLAM'], 'timeout', 'OVERHEAD_SLAM'),
    ...tr(['OVERHEAD_SLAM', 'SWEEP_STRIKE'], 'timeout', 'RECOVER'),
    ...tr(['RECOVER'], 'timeout', 'STALK'),
    ...tr(['OVERHEAD_SLAM', 'SWEEP_STRIKE'], 'parried', 'STAGGERED', 6),
    ...tr(['IDLE', 'STALK', 'WINDUP_SLAM', 'RECOVER'], 'staggerBreak', 'STAGGERED', 5),
    ...tr(['STAGGERED'], 'timeout', 'IDLE'),
  ],
};

const BOSS_CHAINS: SecondaryChainSpec[] = [
  {
    id: 'bronzeTassel',
    kind: 'tassel',
    parentBone: 'Hips',
    restPoints: [
      [0, -0.02, 0.4],
      [0, -0.2, 0.43],
      [0, -0.38, 0.45],
      [0, -0.56, 0.46],
      [0, -0.74, 0.47],
    ],
    nodeNames: ['Boss_Tassel_0', 'Boss_Tassel_1', 'Boss_Tassel_2', 'Boss_Tassel_3'],
    shapeStiffness: 0.14,
    damping: 0.95,
    gravityScale: 1,
    collider: { center: [0, -0.3, 0], radius: 0.38 },
  },
];

// ---------------------------------------------------------------------------
// STL rule catalog (Axis 3 evaluates on the recorded 120 Hz trace)
// ---------------------------------------------------------------------------

const T_END = 10;
const atom = (signal: string, cmp: '<=' | '>=', bound: number): StlFormulaSpec => ({ op: 'atom', signal, cmp, bound });
const G = (arg: StlFormulaSpec, a = 0, b = T_END): StlFormulaSpec => ({ op: 'always', a, b, arg });
const F = (arg: StlFormulaSpec, a: number, b: number): StlFormulaSpec => ({ op: 'eventually', a, b, arg });
const IMPLIES = (lhs: StlFormulaSpec, rhs: StlFormulaSpec): StlFormulaSpec => ({ op: 'implies', lhs, rhs });
const AND = (...args: StlFormulaSpec[]): StlFormulaSpec => ({ op: 'and', args });

const LIMITS = {
  footContactHeightM: 0.025,
  maxFootSkateSpeedMS: 0.08,
  maxPenetrationM: 0.002,
  maxGroundPenetrationM: 0.002,
  maxGripErrorM: 0.005,
  energyCapJ: 20000,
  propSettleS: 2.5,
} as const;

const CAMERA = {
  fovYDeg: 48,
  rCam: 0.35,
  zNear: 0.1,
  minClearanceM: 0.25,
  maxOcclusionRecoveryS: 0.3,
  maxAngularJerkRadS3: 260,
  losAnticipationM: 0.55,
  wallRadiusM: 17.4,
  toric: {
    pivotWeight: 0.55,
    shoulderYawRad: 0.6,
    pitchRad: -0.2,
    baseArmM: 3.7,
    armPerSeparation: 0.7,
    minArmM: 3.0,
    maxArmM: 8.0,
  },
  freeArmM: 4.2,
} as const;

const feet = ['f0.footL', 'f0.footR', 'f1.footL', 'f1.footR'];

export const WUKONG_COMBAT_ARENA_CONTRACT: DynamicSceneContract = {
  schema: 'moyu-dynamic-contract/v1',
  sceneId: '018-wukong-combat-arena',
  fixedDt: 1 / 120,
  maxSubstepsPerFrame: 8,
  physicsSubsteps: 4,
  seed: 0x018a11ce,
  gravity: 9.81,
  arena: { kind: 'arenaBoundary', id: 'courtyard', center: [0, 0, 0], radius: ARENA_RADIUS_M, height: 4 },
  pillars,
  props: braziers,
  fighters: [
    {
      id: 'great-sage',
      label: 'Great Sage Wukong',
      fsm: WUKONG_FSM,
      collider: { kind: 'fighterCapsule', id: 'great-sage-capsule', radius: 0.32, height: 1.85, mass: 75 },
      skeleton: WUKONG_SKELETON,
      weapon: { id: 'jingubang', length: 2.1, radius: 0.045, gripPrimaryY: -0.25, gripSecondaryY: 0.05, strikeRangeY: [-0.85, 1.05] },
      clips: WUKONG_CLIPS,
      secondaryChains: WUKONG_CHAINS,
      spawn: { position: [0, 0, 2.4], yaw: Math.PI },
      maxHp: 400,
      maxStamina: 100,
      staminaRegenPerS: 28,
      staggerThreshold: 1e9,
      moveSpeedMS: 3.0,
      accelMS2: 20,
      turnRateRadS: 9,
      elbowPoleL: [0.5, -0.4, -0.75],
    },
    {
      id: 'stone-vanguard',
      label: 'Stone Vanguard Guardian',
      fsm: BOSS_FSM,
      collider: { kind: 'fighterCapsule', id: 'stone-vanguard-capsule', radius: 0.62, height: 2.75, mass: 900 },
      skeleton: BOSS_SKELETON,
      weapon: { id: 'bronze-cleaver-maul', length: 2.1, radius: 0.1, gripPrimaryY: -0.55, gripSecondaryY: -0.9, strikeRangeY: [0.1, 1.05] },
      clips: BOSS_CLIPS,
      secondaryChains: BOSS_CHAINS,
      spawn: { position: [0, 0, -1.2], yaw: 0 },
      maxHp: 1600,
      maxStamina: 100,
      staminaRegenPerS: 20,
      staggerThreshold: 100,
      moveSpeedMS: 1.7,
      accelMS2: 6,
      turnRateRadS: 2.4,
      elbowPoleL: [0.6, -0.3, -0.7],
    },
  ],
  directors: [
    {
      preferredRangeM: 1.9,
      attackRangeM: 2.4,
      decisionIntervalS: 0.55,
      actionWeights: [
        { event: 'combo', weight: 5 },
        { event: 'heavy', weight: 2 },
      ],
      strafeChance: 0.2,
      dodgeChance: 0.85,
      parryChance: 0.65,
    },
    {
      preferredRangeM: 2.3,
      attackRangeM: 2.9,
      decisionIntervalS: 1.3,
      actionWeights: [
        { event: 'slam', weight: 1 },
        { event: 'sweep', weight: 1.2 },
      ],
      strafeChance: 0,
      dodgeChance: 0,
      parryChance: 0,
    },
  ],
  limits: LIMITS,
  camera: CAMERA,
  stlRules: [
    {
      id: 'zero_tunneling',
      domain: 2,
      description: 'No fighter or brazier sweeps through a pillar or the arena wall between consecutive ticks.',
      formula: G(atom('sweptPenetrationM', '<=', LIMITS.maxPenetrationM)),
    },
    {
      id: 'max_penetration_2mm',
      domain: 2,
      description: 'Capsule/cylinder penetration stays within 2 mm.',
      formula: G(atom('maxPenetrationM', '<=', LIMITS.maxPenetrationM)),
    },
    {
      id: 'energy_non_divergence',
      domain: 2,
      description: 'Total kinetic energy stays under the cap, and braziers sleep 2.5 s after their last impact.',
      formula: AND(
        G(atom('totalEnergyJ', '<=', LIMITS.energyCapJ)),
        G(IMPLIES(atom('propImpactAgeS', '>=', LIMITS.propSettleS), atom('propMaxSpeedMS', '<=', 0.02))),
      ),
    },
    {
      id: 'foot_skating_bound',
      domain: 3,
      description: 'A foot within 25 mm of the ground moves at most 0.08 m/s horizontally.',
      formula: G(AND(...feet.map((f) => IMPLIES(atom(`${f}.h`, '<=', LIMITS.footContactHeightM), atom(`${f}.v`, '<=', LIMITS.maxFootSkateSpeedMS))))),
    },
    {
      id: 'ground_penetration_zero',
      domain: 3,
      description: 'No foot sole sinks more than 2 mm below the flagstones.',
      formula: G(atom('minFootY', '>=', -LIMITS.maxGroundPenetrationM)),
    },
    {
      id: 'hand_staff_grip_closure',
      domain: 3,
      description: 'While a grip is active, the hand socket stays within 5 mm of its weapon grip anchor.',
      formula: G(IMPLIES(atom('gripActive', '>=', 0.5), atom('gripErrM', '<=', LIMITS.maxGripErrorM))),
    },
    {
      id: 'camera_wall_clearance',
      domain: 4,
      description: 'Camera keeps zNear + 0.15 m from pillars, the courtyard wall and the ground.',
      formula: G(atom('camClearanceM', '>=', CAMERA.minClearanceM)),
    },
    {
      id: 'camera_los_recovery_300ms',
      domain: 4,
      description: 'If a pillar blocks the line of sight to either fighter, it clears within 0.30 s.',
      formula: G(IMPLIES(atom('losClearanceM', '<=', 0), F(atom('losClearanceM', '>=', 0), 0, CAMERA.maxOcclusionRecoveryS))),
    },
    {
      id: 'camera_angular_jerk_bound',
      domain: 4,
      description: 'Camera orientation angular jerk stays under the contract bound.',
      formula: G(atom('camAngularJerk', '<=', CAMERA.maxAngularJerkRadS3)),
    },
  ],
};
