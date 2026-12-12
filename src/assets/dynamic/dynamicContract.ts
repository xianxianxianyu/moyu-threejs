/**
 * Q2 · Universal Dynamic Contract (`moyu-dynamic-contract/v1`).
 *
 * Renderer-independent, strongly typed schema shared by two consumers:
 *   - Axis 2 (`src/runtime/SimulationKernel.ts`) reads it to drive Domains ①–④.
 *   - Axis 3 (`eval/dynamic/`) reads the SAME object to model-check the FSMs and derive STL bounds.
 *
 * Zero `three` imports. Units: metres, seconds, kilograms, radians. Body frame: +X = character left,
 * +Y = up, +Z = character forward (matches the Great Sage GLB convention).
 */

export type Vec3T = readonly [number, number, number];

// ---------------------------------------------------------------------------
// Domain ① · Finite-state machine
// ---------------------------------------------------------------------------

/** Boolean state flags that the model checker and the kernel reason about. */
export type FsmFlagName =
  | 'locksHitbox'
  | 'invulnerable'
  | 'interruptible'
  | 'canMove'
  | 'attacking'
  | 'hitstun'
  | 'staggered'
  | 'parrying';

export const FSM_FLAG_NAMES: readonly FsmFlagName[] = [
  'locksHitbox',
  'invulnerable',
  'interruptible',
  'canMove',
  'attacking',
  'hitstun',
  'staggered',
  'parrying',
];

export type GripMode = 'none' | 'oneHand' | 'twoHand';

/** Interrupt class of a state. Transitions INTO these states must release hitbox locks and keep a valid grip (P4). */
export type InterruptKind = 'hitstun' | 'dodge' | 'stagger';

export interface FsmStateSpec {
  readonly id: string;
  readonly flags: Readonly<Record<FsmFlagName, boolean>>;
  readonly gripMode: GripMode;
  /** Clip length. When set, the kernel emits a `timeout` event at `stateTime >= durationS`. */
  readonly durationS?: number;
  readonly interruptKind?: InterruptKind;
  /** Action clip that Domain ① samples into the pose intent while in this state. */
  readonly clipId: string;
  /** Explicit terminal state (allowed to have no exits only if it can still recover to `initialState`). */
  readonly terminal?: boolean;
}

export interface FsmTransitionSpec {
  readonly from: string;
  readonly to: string;
  readonly event: string;
  /** Named guard (finite abstraction of continuous data). The checker treats each guard as a free Boolean. */
  readonly guardName?: string;
  /** Higher wins when several transitions match the same `(from, event)`. */
  readonly priority: number;
}

export interface FsmDefinition {
  readonly id: string;
  readonly states: readonly FsmStateSpec[];
  readonly initialState: string;
  readonly transitions: readonly FsmTransitionSpec[];
  /** Event alphabet. Every transition event must be listed here. */
  readonly events: readonly string[];
  /** Guard alphabet. Every transition guard must be listed here. */
  readonly guards: readonly string[];
  /** Mutex invariants: no state may set both flags of a pair. */
  readonly forbiddenFlagPairs: readonly (readonly [FsmFlagName, FsmFlagName])[];
  /** States whose flags are listed here must keep `gripMode !== 'none'` (weapon in hand while attacking). */
  readonly gripRequiredFlags: readonly FsmFlagName[];
}

// ---------------------------------------------------------------------------
// Domain ② · Collider proxies
// ---------------------------------------------------------------------------

/** Arena boundary: bodies stay INSIDE a vertical cylinder of `radius` centred at `center`. */
export interface ArenaBoundaryCollider {
  readonly kind: 'arenaBoundary';
  readonly id: string;
  readonly center: Vec3T;
  readonly radius: number;
  readonly height: number;
}

/** Static vertical cylinder (pillar). Bodies stay OUTSIDE. `cameraRadius` covers plinth/capital overhang for Domain ④. */
export interface StaticCylinderCollider {
  readonly kind: 'staticCylinder';
  readonly id: string;
  readonly center: Vec3T;
  readonly radius: number;
  readonly height: number;
  readonly cameraRadius: number;
}

/** Dynamic upright fighter capsule sliding on the ground plane `y = 0`. */
export interface FighterCapsuleCollider {
  readonly kind: 'fighterCapsule';
  readonly id: string;
  readonly radius: number;
  readonly height: number;
  readonly mass: number;
}

/** Dynamic interactive prop (bronze brazier). Collides as an upright cylinder; tilts on a damped spring. */
export interface PropCylinderCollider {
  readonly kind: 'propCylinder';
  readonly id: string;
  readonly center: Vec3T;
  readonly radius: number;
  readonly height: number;
  readonly mass: number;
  /** Coulomb ground friction deceleration (m/s²). */
  readonly frictionDecel: number;
  /** Speed below which the prop is put to sleep (m/s). */
  readonly sleepSpeed: number;
  readonly restitution: number;
}

export type ColliderProxy =
  | ArenaBoundaryCollider
  | StaticCylinderCollider
  | FighterCapsuleCollider
  | PropCylinderCollider;

// ---------------------------------------------------------------------------
// Domain ③ · Skeleton, action clips, secondary chains
// ---------------------------------------------------------------------------

/**
 * Rigid humanoid joint layout (all rest rotations identity, limbs hang along local -Y).
 * Left-side offsets are given; right side mirrors X.
 */
export interface HumanoidSkeletonSpec {
  readonly hipsRestY: number;
  readonly spineOffset: Vec3T;
  readonly chestOffset: Vec3T;
  readonly neckOffset: Vec3T;
  readonly headOffset: Vec3T;
  readonly shoulderOffsetL: Vec3T;
  readonly upperArmOffsetL: Vec3T;
  readonly upperArmLen: number;
  readonly forearmLen: number;
  /** Grip socket in the LEFT hand frame (right hand mirrors X). */
  readonly socketOffsetL: Vec3T;
  /** Fist-hole axis in hand frame: the weapon shaft passes through the closed fingers along this axis. */
  readonly gripAxisLocal: Vec3T;
  readonly hipOffsetL: Vec3T;
  readonly thighLen: number;
  readonly shinLen: number;
  /** Ankle joint height above the flat sole (sole touches the ground when ankleY = ankleHeight). */
  readonly ankleHeight: number;
  /** Chest-point height used as LOS / framing target (m above ground at rest). */
  readonly chestTargetY: number;
}

/** Weapon held by a fighter. Local +Y is the shaft axis; the striking end is +Y. */
export interface WeaponSpec {
  readonly id: string;
  readonly length: number;
  readonly radius: number;
  /** Local shaft coordinate (m) of the primary (right) hand grip. */
  readonly gripPrimaryY: number;
  /** Local shaft coordinate (m) of the secondary (left) hand grip for two-hand clips. */
  readonly gripSecondaryY: number;
  /** Local shaft range `[y0, y1]` that counts as the striking segment. */
  readonly strikeRangeY: readonly [number, number];
}

export interface ActionPoseKey {
  /** Normalized clip time in [0, 1]. */
  readonly t: number;
  readonly hipDrop: number;
  readonly hipsYaw: number;
  readonly hipsPitch: number;
  readonly hipsRoll: number;
  readonly chestYaw: number;
  readonly chestPitch: number;
  /** Primary-hand grip anchor in chest frame (m). */
  readonly grip: Vec3T;
  /** Weapon shaft direction in body frame: yaw about +Y from +Z, pitch up from the horizontal. */
  readonly weaponYaw: number;
  readonly weaponPitch: number;
  /** 1 = secondary hand closes on the shaft, 0 = free guard hand. */
  readonly twoHand: 0 | 1;
  /** Free secondary-hand target in chest frame when `twoHand = 0`. */
  readonly freeHand: Vec3T;
  /** Half stance width and forward stagger used by the foot planner (m). */
  readonly stanceHalfWidth: number;
  readonly stanceStagger: number;
  /** 1 = both feet tucked off the ground (dodge hop / knockback flight). */
  readonly airborne: 0 | 1;
}

export interface ActionClipSpec {
  readonly id: string;
  readonly loop: boolean;
  /** Seconds; must equal the owning FSM state's `durationS` for non-looping clips. */
  readonly durationS: number;
  readonly keys: readonly ActionPoseKey[];
  /** Normalized `[t0, t1]` window where the weapon strike segment is live. */
  readonly hitWindow?: readonly [number, number];
  /** Normalized `[t0, t1]` window and body-frame velocity (m/s, +Z forward, +X left) of authored root motion. */
  readonly rootMotion?: { readonly window: readonly [number, number]; readonly velocity: Vec3T };
  /** Normalized time of a ground impact (shockwave origin = weapon striking tip). */
  readonly impactT?: number;
  readonly impactRadius?: number;
  readonly impactImpulse?: number;
  readonly damage?: number;
  readonly staggerDamage?: number;
  readonly knockbackImpulse?: number;
  /** True when a connecting strike sends the target into its `heavyHit` reaction. */
  readonly heavy?: boolean;
  /** Normalized time after which a buffered follow-up may chain (combo window guard). */
  readonly comboOpenT?: number;
  /** Normalized `[t0, t1]` parry-active window. */
  readonly parryWindow?: readonly [number, number];
  readonly staminaCost?: number;
}

/** Secondary PBD chain (cape, plume, tassel). Positions are relative to the parent bone frame at rest. */
export interface SecondaryChainSpec {
  readonly id: string;
  readonly kind: 'cape' | 'plume' | 'tassel';
  /** Index into `HUMANOID_BONE_ORDER`. */
  readonly parentBone: HumanoidBoneName;
  /** Rest-pose joint positions in parent-bone frame: [anchor, j1, j2, ..., tip]. */
  readonly restPoints: readonly Vec3T[];
  /** Node names the presentation layer re-orients (one per segment, i.e. restPoints.length - 1). */
  readonly nodeNames: readonly string[];
  /** Rest-shape attraction per tick in [0, 1]. */
  readonly shapeStiffness: number;
  /** Verlet velocity retention per tick in [0, 1]. */
  readonly damping: number;
  readonly gravityScale: number;
  /** Optional collision sphere in parent-bone frame keeping cloth off the body. */
  readonly collider?: { readonly center: Vec3T; readonly radius: number };
}

export const HUMANOID_BONE_ORDER = [
  'Hips',
  'Spine',
  'Chest',
  'Neck',
  'Head',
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
  'UpperLeg_R',
  'LowerLeg_R',
  'Foot_R',
] as const;

export type HumanoidBoneName = (typeof HUMANOID_BONE_ORDER)[number];

/** Parent index per bone (`-1` = character root). */
export const HUMANOID_BONE_PARENT: readonly number[] = [-1, 0, 1, 2, 3, 2, 5, 6, 7, 2, 9, 10, 11, 0, 13, 14, 0, 16, 17];

export interface MotionLimits {
  /** A foot is "near ground" below this sole height (m). */
  readonly footContactHeightM: number;
  /** Max horizontal foot speed while near ground (m/s). */
  readonly maxFootSkateSpeedMS: number;
  /** Max ground / capsule penetration (m). */
  readonly maxPenetrationM: number;
  /** Max allowed foot sole height below ground (m, positive number). */
  readonly maxGroundPenetrationM: number;
  /** Max hand socket to weapon grip anchor error while gripping (m). */
  readonly maxGripErrorM: number;
  /** Total kinetic energy cap of the closed arena system (J). */
  readonly energyCapJ: number;
  /** Props must be asleep (speed <= sleepSpeed) this long after their last impact (s). */
  readonly propSettleS: number;
}

// ---------------------------------------------------------------------------
// Domain ④ · Camera safety
// ---------------------------------------------------------------------------

export interface ToricFramingSpec {
  /** Weight toward the primary target (0 = secondary, 1 = primary) for the camera pivot. */
  readonly pivotWeight: number;
  /** Extra yaw (rad) so the camera sits over the primary's shoulder instead of directly behind. */
  readonly shoulderYawRad: number;
  readonly pitchRad: number;
  readonly baseArmM: number;
  readonly armPerSeparation: number;
  readonly minArmM: number;
  readonly maxArmM: number;
}

export interface CameraSafetyContract {
  readonly fovYDeg: number;
  /** Spring-arm sphere radius used for the sweep (m). */
  readonly rCam: number;
  readonly zNear: number;
  /** Required obstacle clearance: `zNear + 0.15` (m). */
  readonly minClearanceM: number;
  /** Max occlusion recovery window (s). */
  readonly maxOcclusionRecoveryS: number;
  /** Max angular jerk of the camera orientation (rad/s³). */
  readonly maxAngularJerkRadS3: number;
  /** LOS anticipation margin added to pillar radii when choosing the camera yaw (m). */
  readonly losAnticipationM: number;
  /** Courtyard wall radius the camera must stay inside (m). */
  readonly wallRadiusM: number;
  readonly toric: ToricFramingSpec;
  readonly freeArmM: number;
}

// ---------------------------------------------------------------------------
// STL formulas (Axis 3 reads; builders never threshold in Q4)
// ---------------------------------------------------------------------------

export type StlCmp = '<=' | '>=';

export type StlFormulaSpec =
  | { readonly op: 'atom'; readonly signal: string; readonly cmp: StlCmp; readonly bound: number }
  | { readonly op: 'not'; readonly arg: StlFormulaSpec }
  | { readonly op: 'and'; readonly args: readonly StlFormulaSpec[] }
  | { readonly op: 'or'; readonly args: readonly StlFormulaSpec[] }
  | { readonly op: 'implies'; readonly lhs: StlFormulaSpec; readonly rhs: StlFormulaSpec }
  | { readonly op: 'always'; readonly a: number; readonly b: number; readonly arg: StlFormulaSpec }
  | { readonly op: 'eventually'; readonly a: number; readonly b: number; readonly arg: StlFormulaSpec };

export interface StlRuleSpec {
  readonly id: string;
  readonly domain: 2 | 3 | 4;
  readonly description: string;
  readonly formula: StlFormulaSpec;
}

// ---------------------------------------------------------------------------
// Fighters, AI and the bundled scene contract
// ---------------------------------------------------------------------------

export interface FighterSpec {
  readonly id: string;
  readonly label: string;
  readonly fsm: FsmDefinition;
  readonly collider: FighterCapsuleCollider;
  readonly skeleton: HumanoidSkeletonSpec;
  readonly weapon: WeaponSpec;
  readonly clips: readonly ActionClipSpec[];
  readonly secondaryChains: readonly SecondaryChainSpec[];
  readonly spawn: { readonly position: Vec3T; readonly yaw: number };
  readonly maxHp: number;
  readonly maxStamina: number;
  readonly staminaRegenPerS: number;
  readonly staggerThreshold: number;
  readonly moveSpeedMS: number;
  readonly accelMS2: number;
  readonly turnRateRadS: number;
  /** Elbow pole hint in body frame for the LEFT arm (right mirrors X). */
  readonly elbowPoleL: Vec3T;
}

/** Deterministic duel director profile (Domain ① policy, PRNG-driven). */
export interface DuelDirectorProfile {
  readonly preferredRangeM: number;
  readonly attackRangeM: number;
  readonly decisionIntervalS: number;
  /** Ordered action event weights. */
  readonly actionWeights: readonly { readonly event: string; readonly weight: number }[];
  readonly strafeChance: number;
  readonly dodgeChance: number;
  readonly parryChance: number;
}

export interface DynamicSceneContract {
  readonly schema: 'moyu-dynamic-contract/v1';
  readonly sceneId: string;
  readonly fixedDt: number;
  readonly maxSubstepsPerFrame: number;
  readonly physicsSubsteps: number;
  readonly seed: number;
  readonly gravity: number;
  readonly arena: ArenaBoundaryCollider;
  readonly pillars: readonly StaticCylinderCollider[];
  readonly props: readonly PropCylinderCollider[];
  readonly fighters: readonly [FighterSpec, FighterSpec];
  readonly directors: readonly [DuelDirectorProfile, DuelDirectorProfile];
  readonly limits: MotionLimits;
  readonly camera: CameraSafetyContract;
  readonly stlRules: readonly StlRuleSpec[];
}

// ---------------------------------------------------------------------------
// Boundary validation (parse external/authored data once; trust types afterwards)
// ---------------------------------------------------------------------------

export function assertDynamicSceneContract(c: DynamicSceneContract): void {
  const errs: string[] = [];
  const fin = (v: number, what: string) => {
    if (!Number.isFinite(v)) errs.push(`${what} is not finite`);
  };
  if (c.schema !== 'moyu-dynamic-contract/v1') errs.push(`schema ${String(c.schema)}`);
  if (!(c.fixedDt > 0 && c.fixedDt <= 1 / 60)) errs.push(`fixedDt ${c.fixedDt} outside (0, 1/60]`);
  fin(c.arena.radius, 'arena.radius');
  for (const p of c.pillars) {
    const r = Math.hypot(p.center[0] - c.arena.center[0], p.center[2] - c.arena.center[2]);
    if (r + p.radius >= c.arena.radius) errs.push(`pillar ${p.id} intersects arena boundary`);
    if (p.cameraRadius < p.radius) errs.push(`pillar ${p.id} cameraRadius < radius`);
  }
  for (const pr of c.props) {
    for (const p of c.pillars) {
      const d = Math.hypot(pr.center[0] - p.center[0], pr.center[2] - p.center[2]);
      if (d < pr.radius + p.radius) errs.push(`prop ${pr.id} spawns inside pillar ${p.id}`);
    }
  }
  if (Math.abs(c.camera.minClearanceM - (c.camera.zNear + 0.15)) > 1e-9) {
    errs.push('camera.minClearanceM must equal zNear + 0.15');
  }
  if (c.camera.rCam < c.camera.minClearanceM) errs.push('camera.rCam must cover minClearanceM');
  for (const f of c.fighters) {
    const clipIds = new Set(f.clips.map((k) => k.id));
    for (const s of f.fsm.states) {
      if (!clipIds.has(s.clipId)) errs.push(`${f.id}: state ${s.id} references missing clip ${s.clipId}`);
      const clip = f.clips.find((k) => k.id === s.clipId);
      if (clip && !clip.loop && s.durationS !== undefined && Math.abs(clip.durationS - s.durationS) > 1e-9) {
        errs.push(`${f.id}: state ${s.id} duration ${s.durationS} != clip ${clip.id} ${clip.durationS}`);
      }
    }
    for (const k of f.clips) {
      if (k.keys.length < 2) errs.push(`${f.id}: clip ${k.id} needs >= 2 keys`);
      for (let i = 1; i < k.keys.length; i++) {
        if (!(k.keys[i].t > k.keys[i - 1].t)) errs.push(`${f.id}: clip ${k.id} key times not increasing`);
      }
      if (k.keys[0].t !== 0 || k.keys[k.keys.length - 1].t !== 1) errs.push(`${f.id}: clip ${k.id} keys must span [0,1]`);
    }
    if (Math.abs(f.weapon.gripPrimaryY - f.weapon.gripSecondaryY) < 0.2) errs.push(`${f.id}: two-hand grip spacing < 0.2 m`);
  }
  if (errs.length > 0) throw new Error(`DynamicSceneContract(${c.sceneId}) invalid:\n  - ${errs.join('\n  - ')}`);
}
