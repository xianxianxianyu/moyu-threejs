/**
 * Q2 Universal Industrial Assembly Contract (`src/assets/vehicles/contract/industrialAssembly.ts`):
 *
 * Reusable Level 2 articulated-vehicle contract binding rigid-cluster GLB node hierarchies
 * (`DOOR_L`, `DOOR_R`, `HOOD`, `ENGINE_DECK`, `WING_ACTIVE`, `ENGINE_V8`, `SUSPENSION_FL..RR`, etc.)
 * to Q1 `ArticulatedRigSolver` springs, 3D raycast hotspots, exploded-view engineering vectors,
 * and active aerodynamics across ANY Level 2 vehicle in `moyu-threejs`.
 */

export type JointKind = 'hinge' | 'slide' | 'aero_flap' | 'steer' | 'spin';

export type Vec3Tuple = readonly [number, number, number];

export interface ArticulatedJointSpec {
  /** Stable logical joint identifier (e.g. `doorL`, `doorR`, `hood`, `engineDeck`, `wingActive`). */
  readonly id: string;
  /** Exact GLB node name of the articulated rigid-cluster pivot inside the vehicle hierarchy. */
  readonly nodeName: string;
  /** Human-readable inspection label shown in HUD and 3D hotspot tooltips. */
  readonly label: string;
  /** Mechanical kinematic joint type. */
  readonly kind: JointKind;
  /** Pivot origin in car-local metres (`-Z` forward, `+Y` up, `+X` right, grounded at `minY = 0`). */
  readonly pivotLocal: Vec3Tuple;
  /** Unit rotation (or slide) axis in joint-local space. */
  readonly axisLocal: Vec3Tuple;
  /** Minimum joint angle in radians (at normalized `value = 0`, closed/stowed). */
  readonly minAngleRad: number;
  /** Maximum joint angle in radians (at normalized `value = 1`, fully open/deployed). */
  readonly maxAngleRad: number;
  /** Local translation offset in metres applied at `explodeFactor = 1.0`. */
  readonly explodeOffsetM: Vec3Tuple;
  /** 3D interactive raycast hotspot pin position in car-local metres. */
  readonly hotspotLocal: Vec3Tuple;
  /** Critically-damped spring stiffness (`rad/s²` natural frequency squared). */
  readonly stiffness: number;
  /** Critically-damped spring damping coefficient (`2 * sqrt(stiffness)` for zero overshoot). */
  readonly damping: number;
  /** Optional safety flag: auto-closes smoothly when vehicle speed exceeds 5 km/h in Drive Mode. */
  readonly closeOnDrive?: boolean;
}

export interface ExplodableClusterSpec {
  /** Exact GLB node name of a non-hinged rigid cluster (e.g. `ENGINE_V8`, `SUSPENSION_FL`). */
  readonly nodeName: string;
  /** Human-readable cluster label. */
  readonly label: string;
  /** Local translation offset in metres applied at `explodeFactor = 1.0`. */
  readonly explodeOffsetM: Vec3Tuple;
}

export interface IndustrialAssemblyManifest {
  readonly schema?: 'moyu-industrial-assembly/v1';
  readonly vehicleId: string;
  readonly rigLevel: 2;
  readonly license: 'MIT' | 'CC0' | 'CC-BY-4.0';
  /** Complete list of movable rigid-cluster node names (budget: `<= 16` clusters for >=60 FPS Retina). */
  readonly rigidClusters: readonly string[];
  /** Interactive articulated joints (doors, hood, engine deck, active wing, etc.). */
  readonly joints: readonly ArticulatedJointSpec[];
  /** Optional auxiliary explodable rigid sub-assemblies (e.g. V8 engine block, 4-corner suspension). */
  readonly explodableClusters?: readonly ExplodableClusterSpec[];
}

/** Runtime validation guard for a loaded `*.joints.json` manifest. */
export function assertIndustrialAssemblyManifest(
  raw: unknown,
): asserts raw is IndustrialAssemblyManifest {
  if (!raw || typeof raw !== 'object') {
    throw new Error('IndustrialAssemblyManifest: manifest must be an object.');
  }
  const m = raw as Partial<IndustrialAssemblyManifest>;
  if (typeof m.vehicleId !== 'string' || !m.vehicleId) {
    throw new Error('IndustrialAssemblyManifest: missing vehicleId.');
  }
  if (m.rigLevel !== 2) {
    throw new Error(`IndustrialAssemblyManifest[${m.vehicleId}]: expected rigLevel === 2.`);
  }
  if (!Array.isArray(m.rigidClusters) || m.rigidClusters.length === 0) {
    throw new Error(`IndustrialAssemblyManifest[${m.vehicleId}]: rigidClusters must be non-empty.`);
  }
  if (!Array.isArray(m.joints) || m.joints.length === 0) {
    throw new Error(`IndustrialAssemblyManifest[${m.vehicleId}]: joints must be non-empty.`);
  }
}
