import * as THREE from 'three';
import {
  extractWorldTriangles,
  intersectRayTriangle,
  type WorldTriangle,
} from './geometryMath';
import {
  YUHUANG_ROAM_CONTRACT,
  type ParapetProbeSpec,
  type RoamCapsuleParams,
  type RoamEdgeSpec,
  type RoamWaypointSpec,
  type SceneRoamContract,
  type Vec3Tuple,
} from '../../src/scenes/019-yuhuang-snow-bastion/roamContract';

export type RoamRule = 'WAYPOINT_REACHABILITY' | 'CLIFF_PARAPET_SAFETY';
export type RoamSubReason =
  | 'DISCONNECTED_GRAPH'
  | 'MISSING_WAYPOINT'
  | 'MISSING_FLOOR_OR_DROP'
  | 'STEP_TOO_HIGH'
  | 'SLOPE_TOO_STEEP'
  | 'LOW_HEADROOM'
  | 'OBSTACLE_BLOCKED'
  | 'ARRIVAL_HEIGHT_MISMATCH'
  | 'UNPROTECTED_CLIFF_DROP';

export interface RoamFault {
  readonly rule: RoamRule;
  readonly subReason: RoamSubReason;
  readonly targetId: string;
  readonly worldPos: Vec3Tuple;
  readonly measured: number | string;
  readonly expected: string;
  readonly cause: string;
}

export interface RoamEdgeAudit {
  readonly edgeId: string;
  readonly from: string;
  readonly to: string;
  readonly substeps: number;
  readonly maxStepDeltaM: number;
  readonly maxSlopeDeg: number;
  readonly minHeadroomM: number;
  readonly minRadialClearanceM: number;
  readonly pass: boolean;
}

export interface RoamParapetAudit {
  readonly id: string;
  readonly origin: Vec3Tuple;
  readonly dir: Vec3Tuple;
  readonly blockedByParapet: boolean;
  readonly barrierDistM: number | null;
  readonly maxDropWithinMarchM: number;
  readonly pass: boolean;
}

export interface RoamReport {
  readonly sceneId: string;
  readonly status: 'PASS' | 'FAIL';
  readonly durationMs: number;
  readonly capsule: RoamCapsuleParams;
  readonly totalTriangles: number;
  readonly waypointsChecked: number;
  readonly edgesChecked: number;
  readonly parapetProbesChecked: number;
  readonly edgeAudits: readonly RoamEdgeAudit[];
  readonly parapetAudits: readonly RoamParapetAudit[];
  readonly faults: readonly RoamFault[];
}

export interface RoamVerificationContract {
  readonly sceneId: string;
  readonly capsule?: Partial<RoamCapsuleParams>;
  readonly waypoints: readonly RoamWaypointSpec[];
  readonly edges: readonly RoamEdgeSpec[];
  readonly parapetProbes: readonly ParapetProbeSpec[];
}

export interface RoamSelfTestFixture {
  readonly id: string;
  readonly expectPass: boolean;
  readonly expectedRule?: RoamRule;
  readonly expectedSubReason?: RoamSubReason;
  readonly contract: SceneRoamContract;
  readonly build: () => THREE.Group;
}

export const DEFAULT_ROAM_CAPSULE: RoamCapsuleParams = {
  radius: 0.32,
  height: 1.72,
  maxStepHeight: 0.34,
  maxSlopeDeg: 46,
  minHeadroom: 1.85,
  maxUnsafeDrop: 1.5,
  minParapetHeight: 0.75,
  substepM: 0.2,
};

interface MeshTriBucket {
  readonly name: string;
  readonly aabb: THREE.Box3;
  readonly triangles: readonly WorldTriangle[];
}

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

function isThreeMesh(v: unknown): v is THREE.Mesh {
  return (
    v instanceof THREE.Mesh ||
    (typeof v === 'object' && v !== null && (v as { isMesh?: unknown }).isMesh === true)
  );
}

function collectMeshBuckets(root: THREE.Object3D): { buckets: MeshTriBucket[]; totalTriangles: number } {
  root.updateMatrixWorld(true);
  const buckets: MeshTriBucket[] = [];
  let totalTriangles = 0;

  root.traverse((obj) => {
    if (!isThreeMesh(obj) || !obj.visible) return;
    if (obj.userData?.roamIgnore === true || obj.userData?.attachment === 'foliage-card' || obj.userData?.attachment === 'decal') {
      return;
    }
    const extracted = extractWorldTriangles(obj);
    if (extracted.triangles.length === 0) return;
    const aabb = new THREE.Box3().setFromObject(obj);
    buckets.push({
      name: obj.name || 'unnamed_mesh',
      aabb,
      triangles: extracted.triangles,
    });
    totalTriangles += extracted.triangles.length;
  });

  return { buckets, totalTriangles };
}

interface RayHit {
  readonly t: number;
  readonly point: THREE.Vector3;
  readonly normal: THREE.Vector3;
  readonly mesh: string;
}

const _ray = new THREE.Ray();

function castClosest(
  origin: THREE.Vector3,
  dir: THREE.Vector3,
  maxDist: number,
  buckets: readonly MeshTriBucket[],
  predicate?: (tri: WorldTriangle) => boolean,
): RayHit | null {
  _ray.set(origin, dir);
  let bestT = maxDist;
  let bestTri: WorldTriangle | null = null;
  let bestMesh = '';

  for (const b of buckets) {
    if (!_ray.intersectsBox(b.aabb)) continue;
    for (const tri of b.triangles) {
      if (predicate && !predicate(tri)) continue;
      const t = intersectRayTriangle(origin, dir, tri);
      if (t !== null && t <= bestT) {
        bestT = t;
        bestTri = tri;
        bestMesh = b.name;
      }
    }
  }

  if (!bestTri) return null;
  return {
    t: bestT,
    point: new THREE.Vector3().copy(origin).addScaledVector(dir, bestT),
    normal: bestTri.normal,
    mesh: bestMesh,
  };
}

const DOWN = new THREE.Vector3(0, -1, 0);
const UP = new THREE.Vector3(0, 1, 0);
const RADIAL_DIRS: readonly THREE.Vector3[] = Array.from({ length: 8 }, (_, i) => {
  const a = (i * Math.PI) / 4;
  return new THREE.Vector3(Math.cos(a), 0, Math.sin(a));
});
const HEADROOM_OFFSETS: readonly [number, number][] = [
  [0, 0],
  [0.16, 0],
  [-0.16, 0],
  [0, 0.16],
  [0, -0.16],
];

function snapFloorXZ(
  x: number,
  z: number,
  probeTopY: number,
  maxDropDist: number,
  buckets: readonly MeshTriBucket[],
): RayHit | null {
  return castClosest(
    new THREE.Vector3(x, probeTopY, z),
    DOWN,
    maxDropDist,
    buckets,
    (tri) => tri.normal.y > 0.1,
  );
}

function checkGraphConnectivity(
  waypoints: readonly RoamWaypointSpec[],
  edges: readonly RoamEdgeSpec[],
  faults: RoamFault[],
): void {
  if (waypoints.length === 0) return;
  const wpMap = new Map(waypoints.map((w) => [w.id, w]));
  const adj = new Map<string, Set<string>>();
  for (const w of waypoints) adj.set(w.id, new Set());

  for (const e of edges) {
    if (!wpMap.has(e.from) || !wpMap.has(e.to)) {
      faults.push({
        rule: 'WAYPOINT_REACHABILITY',
        subReason: 'MISSING_WAYPOINT',
        targetId: `${e.from}->${e.to}`,
        worldPos: [0, 0, 0],
        measured: !wpMap.has(e.from) ? e.from : e.to,
        expected: 'declared waypoint id',
        cause: `Edge "${e.from}->${e.to}" references an undeclared waypoint.`,
      });
      continue;
    }
    adj.get(e.from)!.add(e.to);
    if (e.bidirectional) adj.get(e.to)!.add(e.from);
  }

  const visited = new Set<string>([waypoints[0].id]);
  const queue: string[] = [waypoints[0].id];
  while (queue.length > 0) {
    const curr = queue.shift()!;
    for (const nxt of adj.get(curr) ?? []) {
      if (!visited.has(nxt)) {
        visited.add(nxt);
        queue.push(nxt);
      }
    }
  }

  for (const w of waypoints) {
    if (!visited.has(w.id)) {
      faults.push({
        rule: 'WAYPOINT_REACHABILITY',
        subReason: 'DISCONNECTED_GRAPH',
        targetId: w.id,
        worldPos: w.pos,
        measured: 'UNREACHABLE',
        expected: `connected path from "${waypoints[0].id}"`,
        cause: `Waypoint "${w.id}" is disconnected from root spawn waypoint "${waypoints[0].id}".`,
      });
    }
  }
}

export function evaluateSceneRoam(
  root: THREE.Object3D,
  contract: RoamVerificationContract,
): RoamReport {
  const t0 = performance.now();
  const cap: RoamCapsuleParams = { ...DEFAULT_ROAM_CAPSULE, ...contract.capsule };
  const { buckets, totalTriangles } = collectMeshBuckets(root);
  const faults: RoamFault[] = [];
  const edgeAudits: RoamEdgeAudit[] = [];
  const parapetAudits: RoamParapetAudit[] = [];

  checkGraphConnectivity(contract.waypoints, contract.edges, faults);
  const wpMap = new Map(contract.waypoints.map((w) => [w.id, w]));

  // Check 1: WAYPOINT_REACHABILITY
  for (const edge of contract.edges) {
    const wpFrom = wpMap.get(edge.from);
    const wpTo = wpMap.get(edge.to);
    if (!wpFrom || !wpTo) continue;

    const edgeId = `${edge.from}->${edge.to}`;
    const dx = wpTo.pos[0] - wpFrom.pos[0];
    const dz = wpTo.pos[2] - wpFrom.pos[2];
    const horizDist = Math.hypot(dx, dz);
    const substeps = Math.max(1, Math.ceil(horizDist / cap.substepM));
    const stepDir = horizDist > 1e-6
      ? new THREE.Vector3(dx / horizDist, 0, dz / horizDist)
      : new THREE.Vector3(0, 0, -1);

    let maxStepDeltaM = 0;
    let maxSlopeDeg = 0;
    let minHeadroomM = Infinity;
    let minRadialClearanceM = Infinity;
    let edgeFailed = false;

    const startSnap = snapFloorXZ(
      wpFrom.pos[0],
      wpFrom.pos[2],
      wpFrom.pos[1] + cap.maxStepHeight + 0.12,
      cap.maxStepHeight + 0.12 + cap.maxUnsafeDrop,
      buckets,
    );
    if (!startSnap) {
      faults.push({
        rule: 'WAYPOINT_REACHABILITY',
        subReason: 'MISSING_FLOOR_OR_DROP',
        targetId: edgeId,
        worldPos: wpFrom.pos,
        measured: 'NO_START_FLOOR',
        expected: `floor near y=${wpFrom.pos[1].toFixed(2)}m`,
        cause: `No walkable floor found beneath start waypoint "${edge.from}" at (${wpFrom.pos.join(', ')}).`,
      });
      edgeAudits.push({
        edgeId,
        from: edge.from,
        to: edge.to,
        substeps: 0,
        maxStepDeltaM: 0,
        maxSlopeDeg: 0,
        minHeadroomM: 0,
        minRadialClearanceM: 0,
        pass: false,
      });
      continue;
    }

    let prevX = wpFrom.pos[0];
    let prevZ = wpFrom.pos[2];
    let currY = startSnap.point.y;

    for (let s = 1; s <= substeps; s++) {
      const frac = s / substeps;
      const x = wpFrom.pos[0] + dx * frac;
      const z = wpFrom.pos[2] + dz * frac;
      const segLen = Math.hypot(x - prevX, z - prevZ);

      // 1a. Shin-level forward step / wall collision ray (distinguishes STEP_TOO_HIGH vs OBSTACLE_BLOCKED!)
      if (segLen > 1e-5) {
        const shinOrigin = new THREE.Vector3(prevX, currY + cap.maxStepHeight + 0.04, prevZ);
        const shinHit = castClosest(shinOrigin, stepDir, segLen + 0.01, buckets);
        if (shinHit) {
          const probePt = new THREE.Vector3().copy(shinHit.point).addScaledVector(stepDir, 0.08);
          const ledgeSnap = snapFloorXZ(
            probePt.x,
            probePt.z,
            currY + cap.height + 0.25,
            cap.height + 0.5,
            buckets,
          );
          const chestBlocked = castClosest(
            new THREE.Vector3(prevX, currY + 1.25, prevZ),
            stepDir,
            segLen + 0.12,
            buckets,
          );
          const ledgeTopY = ledgeSnap ? ledgeSnap.point.y : Infinity;
          const isUnclimbableStep =
            ledgeSnap !== null &&
            ledgeTopY > currY + cap.maxStepHeight + 1e-4 &&
            ledgeTopY <= currY + 1.2 &&
            chestBlocked === null;

          if (isUnclimbableStep) {
            const rise = ledgeTopY - currY;
            maxStepDeltaM = Math.max(maxStepDeltaM, rise);
            faults.push({
              rule: 'WAYPOINT_REACHABILITY',
              subReason: 'STEP_TOO_HIGH',
              targetId: edgeId,
              worldPos: [round3(shinHit.point.x), round3(currY), round3(shinHit.point.z)],
              measured: round3(rise),
              expected: `<= ${cap.maxStepHeight.toFixed(2)}m step rise`,
              cause: `Edge "${edgeId}" hits unclimbable riser of ${rise.toFixed(3)}m on "${shinHit.mesh}" (> ${cap.maxStepHeight.toFixed(2)}m).`,
            });
          } else {
            faults.push({
              rule: 'WAYPOINT_REACHABILITY',
              subReason: 'OBSTACLE_BLOCKED',
              targetId: edgeId,
              worldPos: [round3(shinHit.point.x), round3(shinHit.point.y), round3(shinHit.point.z)],
              measured: round3(shinHit.t),
              expected: 'unobstructed capsule corridor',
              cause: `Edge "${edgeId}" blocked by solid obstacle "${shinHit.mesh}" at shin height (${(currY + cap.maxStepHeight + 0.04).toFixed(2)}m).`,
            });
          }
          edgeFailed = true;
          break;
        }
      }

      // 1b. Downward floor snap
      const snapTopY = currY + cap.maxStepHeight + 0.12;
      const snapMaxDist = cap.maxStepHeight + 0.12 + cap.maxUnsafeDrop;
      const floorHit = snapFloorXZ(x, z, snapTopY, snapMaxDist, buckets);
      if (!floorHit) {
        faults.push({
          rule: 'WAYPOINT_REACHABILITY',
          subReason: 'MISSING_FLOOR_OR_DROP',
          targetId: edgeId,
          worldPos: [round3(x), round3(currY), round3(z)],
          measured: `drop > ${cap.maxUnsafeDrop.toFixed(2)}m`,
          expected: `walkable floor within [${(currY - cap.maxUnsafeDrop).toFixed(2)}, ${(currY + cap.maxStepHeight).toFixed(2)}]m`,
          cause: `Edge "${edgeId}" lost walkable floor support or exceeds maxUnsafeDrop (${cap.maxUnsafeDrop.toFixed(2)}m).`,
        });
        edgeFailed = true;
        break;
      }

      const nextY = floorHit.point.y;
      const stepDelta = nextY - currY;
      maxStepDeltaM = Math.max(maxStepDeltaM, Math.abs(stepDelta));

      if (stepDelta > cap.maxStepHeight + 1e-4) {
        faults.push({
          rule: 'WAYPOINT_REACHABILITY',
          subReason: 'STEP_TOO_HIGH',
          targetId: edgeId,
          worldPos: [round3(x), round3(currY), round3(z)],
          measured: round3(stepDelta),
          expected: `<= ${cap.maxStepHeight.toFixed(2)}m step rise`,
          cause: `Edge "${edgeId}" step rise ${stepDelta.toFixed(3)}m onto "${floorHit.mesh}" exceeds maxStepHeight (${cap.maxStepHeight.toFixed(2)}m).`,
        });
        edgeFailed = true;
        break;
      }

      if (stepDelta < -(cap.maxUnsafeDrop + 1e-4)) {
        faults.push({
          rule: 'WAYPOINT_REACHABILITY',
          subReason: 'MISSING_FLOOR_OR_DROP',
          targetId: edgeId,
          worldPos: [round3(x), round3(nextY), round3(z)],
          measured: round3(-stepDelta),
          expected: `<= ${cap.maxUnsafeDrop.toFixed(2)}m drop`,
          cause: `Edge "${edgeId}" drops ${(-stepDelta).toFixed(3)}m exceeding maxUnsafeDrop (${cap.maxUnsafeDrop.toFixed(2)}m).`,
        });
        edgeFailed = true;
        break;
      }

      const slopeDeg = (Math.acos(Math.max(-1, Math.min(1, floorHit.normal.y))) * 180) / Math.PI;
      maxSlopeDeg = Math.max(maxSlopeDeg, slopeDeg);
      if (slopeDeg > cap.maxSlopeDeg + 1e-3) {
        faults.push({
          rule: 'WAYPOINT_REACHABILITY',
          subReason: 'SLOPE_TOO_STEEP',
          targetId: edgeId,
          worldPos: [round3(x), round3(nextY), round3(z)],
          measured: round3(slopeDeg),
          expected: `<= ${cap.maxSlopeDeg.toFixed(1)} deg`,
          cause: `Edge "${edgeId}" slope ${slopeDeg.toFixed(1)}° on "${floorHit.mesh}" exceeds maxSlopeDeg (${cap.maxSlopeDeg.toFixed(1)}°).`,
        });
        edgeFailed = true;
        break;
      }

      // 1c. Overhead headroom check (>= minHeadroom)
      // Start above maxStepHeight so offset rays never start inside an adjacent climbable stair tread,
      // and exclude upward-facing floor/step triangles.
      const headroomProbeY = nextY + cap.maxStepHeight + 0.04;
      let lowestHitY = Infinity;
      let hitCeilMesh = '';
      for (const [ox, oz] of HEADROOM_OFFSETS) {
        const upHit = castClosest(
          new THREE.Vector3(x + ox, headroomProbeY, z + oz),
          UP,
          Math.max(0.1, cap.minHeadroom - cap.maxStepHeight + 0.5),
          buckets,
          (tri) => tri.normal.y < 0.05,
        );
        if (upHit && upHit.point.y < lowestHitY) {
          lowestHitY = upHit.point.y;
          hitCeilMesh = upHit.mesh;
        }
      }
      if (Number.isFinite(lowestHitY)) {
        const headroomM = lowestHitY - nextY;
        minHeadroomM = Math.min(minHeadroomM, headroomM);
        if (headroomM < cap.minHeadroom - 1e-4) {
          faults.push({
            rule: 'WAYPOINT_REACHABILITY',
            subReason: 'LOW_HEADROOM',
            targetId: edgeId,
            worldPos: [round3(x), round3(nextY), round3(z)],
            measured: round3(headroomM),
            expected: `>= ${cap.minHeadroom.toFixed(2)}m headroom`,
            cause: `Edge "${edgeId}" overhead clearance under "${hitCeilMesh}" is ${headroomM.toFixed(3)}m (< ${cap.minHeadroom.toFixed(2)}m).`,
          });
          edgeFailed = true;
          break;
        }
      }

      // 1d. Horizontal radial & segment obstacle clearance at waist (0.55m) and chest (1.25m)
      const highY = Math.max(currY, nextY);
      let blockedObstacle: RayHit | null = null;
      let blockedHeightOffset = 0.55;

      for (const hOff of [0.55, 1.25]) {
        if (segLen > 1e-5) {
          const segHit = castClosest(
            new THREE.Vector3(prevX, highY + hOff, prevZ),
            stepDir,
            segLen,
            buckets,
          );
          if (segHit) {
            blockedObstacle = segHit;
            blockedHeightOffset = hOff;
            minRadialClearanceM = Math.min(minRadialClearanceM, 0);
            break;
          }
        }
        const cOrigin = new THREE.Vector3(x, nextY + hOff, z);
        for (const rDir of RADIAL_DIRS) {
          const rHit = castClosest(cOrigin, rDir, cap.radius + 0.25, buckets);
          if (rHit) {
            minRadialClearanceM = Math.min(minRadialClearanceM, rHit.t);
            if (rHit.t < cap.radius - 1e-4) {
              blockedObstacle = rHit;
              blockedHeightOffset = hOff;
              break;
            }
          }
        }
        if (blockedObstacle) break;
      }

      if (blockedObstacle) {
        faults.push({
          rule: 'WAYPOINT_REACHABILITY',
          subReason: 'OBSTACLE_BLOCKED',
          targetId: edgeId,
          worldPos: [round3(blockedObstacle.point.x), round3(nextY + blockedHeightOffset), round3(blockedObstacle.point.z)],
          measured: round3(blockedObstacle.t),
          expected: `>= ${cap.radius.toFixed(2)}m capsule clearance`,
          cause: `Edge "${edgeId}" blocked by "${blockedObstacle.mesh}" at +${blockedHeightOffset.toFixed(2)}m height (clearance ${blockedObstacle.t.toFixed(3)}m < radius ${cap.radius.toFixed(2)}m).`,
        });
        edgeFailed = true;
        break;
      }

      prevX = x;
      prevZ = z;
      currY = nextY;
    }

    if (!edgeFailed) {
      const arrivalDelta = Math.abs(currY - wpTo.pos[1]);
      if (arrivalDelta > cap.maxStepHeight + 0.25) {
        faults.push({
          rule: 'WAYPOINT_REACHABILITY',
          subReason: 'ARRIVAL_HEIGHT_MISMATCH',
          targetId: edgeId,
          worldPos: [round3(wpTo.pos[0]), round3(currY), round3(wpTo.pos[2])],
          measured: round3(currY),
          expected: `${wpTo.pos[1].toFixed(2)}m ± ${(cap.maxStepHeight + 0.25).toFixed(2)}m`,
          cause: `Edge "${edgeId}" arrived at Y=${currY.toFixed(3)}m instead of target waypoint Y=${wpTo.pos[1].toFixed(3)}m.`,
        });
        edgeFailed = true;
      }
    }

    edgeAudits.push({
      edgeId,
      from: edge.from,
      to: edge.to,
      substeps,
      maxStepDeltaM: round3(maxStepDeltaM),
      maxSlopeDeg: round3(maxSlopeDeg),
      minHeadroomM: Number.isFinite(minHeadroomM) ? round3(minHeadroomM) : -1,
      minRadialClearanceM: Number.isFinite(minRadialClearanceM) ? round3(minRadialClearanceM) : cap.radius + 0.25,
      pass: !edgeFailed,
    });
  }

  // Check 2: CLIFF_PARAPET_SAFETY
  for (const probe of contract.parapetProbes) {
    const dir = new THREE.Vector3(probe.dir[0], 0, probe.dir[2]).normalize();
    const deckSnap = snapFloorXZ(
      probe.origin[0],
      probe.origin[2],
      probe.origin[1] + 0.5,
      2.5,
      buckets,
    );
    const startDeckY = deckSnap ? deckSnap.point.y : probe.origin[1];
    const minH = probe.minParapetHeightM || cap.minParapetHeight;
    const barrierHeights = [minH, minH + 0.15, minH + 0.3, minH + 0.4];

    let blockedByParapet = false;
    let barrierDistM: number | null = null;

    for (const hOff of barrierHeights) {
      const hit = castClosest(
        new THREE.Vector3(probe.origin[0], startDeckY + hOff, probe.origin[2]),
        dir,
        probe.marchDistM,
        buckets,
      );
      if (hit) {
        blockedByParapet = true;
        if (barrierDistM === null || hit.t < barrierDistM) {
          barrierDistM = hit.t;
        }
      }
    }

    const stopDist = blockedByParapet && barrierDistM !== null
      ? Math.max(0, barrierDistM - cap.radius)
      : probe.marchDistM;

    const marchSteps = Math.max(1, Math.ceil(stopDist / cap.substepM));
    let maxDrop = 0;
    let unsafeDropPos: Vec3Tuple | null = null;

    for (let i = 0; i <= marchSteps; i++) {
      const d = (stopDist * i) / marchSteps;
      const px = probe.origin[0] + dir.x * d;
      const pz = probe.origin[2] + dir.z * d;
      const gHit = snapFloorXZ(px, pz, startDeckY + 0.35, 30.0, buckets);
      const drop = gHit ? startDeckY - gHit.point.y : 30.0;
      if (drop > maxDrop) {
        maxDrop = drop;
      }
      if (drop > cap.maxUnsafeDrop + 1e-4 && unsafeDropPos === null) {
        unsafeDropPos = [round3(px), round3(startDeckY), round3(pz)];
      }
    }

    const pass = unsafeDropPos === null;
    if (!pass && unsafeDropPos) {
      faults.push({
        rule: 'CLIFF_PARAPET_SAFETY',
        subReason: 'UNPROTECTED_CLIFF_DROP',
        targetId: probe.id,
        worldPos: unsafeDropPos,
        measured: round3(maxDrop),
        expected: `parapet >= ${minH.toFixed(2)}m OR drop <= ${cap.maxUnsafeDrop.toFixed(2)}m`,
        cause: `Probe "${probe.id}" (${probe.label}) detected unprotected ${maxDrop.toFixed(2)}m drop within ${probe.marchDistM.toFixed(1)}m (parapet >= ${minH.toFixed(2)}m missing).`,
      });
    }

    parapetAudits.push({
      id: probe.id,
      origin: probe.origin,
      dir: probe.dir,
      blockedByParapet,
      barrierDistM: barrierDistM !== null ? round3(barrierDistM) : null,
      maxDropWithinMarchM: round3(maxDrop),
      pass,
    });
  }

  return {
    sceneId: contract.sceneId,
    status: faults.length === 0 ? 'PASS' : 'FAIL',
    durationMs: Math.round((performance.now() - t0) * 10) / 10,
    capsule: cap,
    totalTriangles,
    waypointsChecked: contract.waypoints.length,
    edgesChecked: edgeAudits.length,
    parapetProbesChecked: parapetAudits.length,
    edgeAudits,
    parapetAudits,
    faults,
  };
}

function addBox(
  group: THREE.Group,
  name: string,
  cx: number,
  minY: number,
  cz: number,
  sx: number,
  sy: number,
  sz: number,
): THREE.Mesh {
  const geom = new THREE.BoxGeometry(sx, sy, sz);
  const mesh = new THREE.Mesh(geom);
  mesh.name = name;
  mesh.position.set(cx, minY + sy * 0.5, cz);
  group.add(mesh);
  return mesh;
}

function addRamp(
  group: THREE.Group,
  name: string,
  xCenter: number,
  width: number,
  zStart: number,
  yStart: number,
  zEnd: number,
  yEnd: number,
  thickness = 0.5,
): THREE.Mesh {
  const hw = width * 0.5;
  const s0 = yStart - thickness;
  const s1 = yEnd - thickness;
  // Build closed prism sloping linearly from (zStart, yStart) to (zEnd, yEnd)
  const verts = [
    [xCenter - hw, yStart, zStart], // 0
    [xCenter + hw, yStart, zStart], // 1
    [xCenter + hw, yEnd, zEnd],     // 2
    [xCenter - hw, yEnd, zEnd],     // 3
    [xCenter - hw, s0, zStart],     // 4
    [xCenter + hw, s0, zStart],     // 5
    [xCenter + hw, s1, zEnd],       // 6
    [xCenter - hw, s1, zEnd],       // 7
  ];
  const positions: number[] = [];
  const pushTri = (i0: number, i1: number, i2: number): void => {
    const a = verts[i0];
    const b = verts[i1];
    const c = verts[i2];
    positions.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
  };
  const pushQuad = (a: number, b: number, c: number, d: number): void => {
    pushTri(a, b, c);
    pushTri(a, c, d);
  };
  // Winding assumes zEnd < zStart (ramps heading -Z)
  if (zEnd < zStart) {
    pushQuad(0, 1, 2, 3); // top (+Y)
    pushQuad(7, 6, 5, 4); // bottom (-Y)
    pushQuad(4, 5, 1, 0); // start (+Z)
    pushQuad(6, 7, 3, 2); // end (-Z)
    pushQuad(7, 4, 0, 3); // left (-X)
    pushQuad(5, 6, 2, 1); // right (+X)
  } else {
    pushQuad(3, 2, 1, 0);
    pushQuad(4, 5, 6, 7);
    pushQuad(0, 1, 5, 4);
    pushQuad(2, 3, 7, 6);
    pushQuad(3, 0, 4, 7);
    pushQuad(1, 2, 6, 5);
  }
  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geom.computeVertexNormals();
  const mesh = new THREE.Mesh(geom);
  mesh.name = name;
  group.add(mesh);
  return mesh;
}

interface FixtureMutation {
  readonly blockGateDoorway?: boolean;
  readonly highStep55cm?: boolean;
  readonly lowTunnel150cm?: boolean;
  readonly omitNorthParapet?: boolean;
}

function buildYuhuangBastionFixture(mut: FixtureMutation = {}): THREE.Group {
  const g = new THREE.Group();
  g.name = 'yuhuang_roam_fixture';

  // Outer moat ground (Y = -5.2m) & ice (Y = -5.6m)
  addBox(g, 'yh_outer_north_moat_ground', 0, -6.2, -43.0, 160.0, 1.0, 34.0);
  addBox(g, 'yh_moat_ice', 0, -5.8, -38.0, 140.0, 0.2, 16.0);

  // Zone 1: South forecourt (Y = 0.0m, Z = 44..54) + ramp (Z = 44 -> 36, Y = 0 -> 2.2m)
  addBox(g, 'z1_forecourt_slab', 0, -1.0, 49.0, 56.0, 1.0, 10.0);
  addRamp(g, 'z1_approach_ramp', 0, 9.0, 44.0, 0.0, 36.0, 2.2, 0.8);

  // Zone 2: Lower courtyard (Y = 2.2m, Z = 10..36)
  addBox(g, 'yh_lower_courtyard_deck', 0, 0.0, 23.0, 36.0, 2.2, 26.0);
  // Tianwang Hall at (0, 2.2, 33.0), footprint 13.2x8.2, open doorway X in [-1.8, +1.8], headroom 3.2m
  addBox(g, 'tianwang_west_wing', -4.2, 2.2, 33.0, 4.8, 5.2, 8.2);
  addBox(g, 'tianwang_east_wing', 4.2, 2.2, 33.0, 4.8, 5.2, 8.2);
  addBox(g, 'tianwang_lintel', 0, 5.4, 33.0, 3.6, 2.0, 8.2);
  // Side halls East/West
  addBox(g, 'side_hall_west', -13.5, 2.2, 22.0, 6.8, 4.6, 11.6);
  addBox(g, 'side_hall_east', 13.5, 2.2, 22.0, 6.8, 4.6, 11.6);
  // Central cast-iron incense censer at (0, 2.2, 22.0)
  addBox(g, 'yh_incense_censer', 0, 2.2, 22.0, 1.8, 2.1, 1.8);

  // Zone 3: 18-step stone stairway (Z = 10.0 -> 3.52, Y = 2.2 -> 5.4, rise = 0.1778m, tread = 0.36m, width = 3.4m)
  const stepCount = 18;
  const rise = 3.2 / stepCount;
  const tread = 0.36;
  if (mut.highStep55cm) {
    // Inject a single unclimbable 0.55m jump at bottom step (Z = 9.64) while keeping rest of stair valid
    addBox(g, 'z3_step_blocked_55cm', 0, 2.2, 9.64, 3.4, 0.55, 0.72);
    for (let i = 3; i < stepCount; i++) {
      const zC = 10.0 - (i + 0.5) * tread;
      addBox(g, `z3_step_${i}`, 0, 2.2, zC, 3.4, (i + 1) * rise, tread);
    }
  } else {
    for (let i = 0; i < stepCount; i++) {
      const zC = 10.0 - (i + 0.5) * tread;
      addBox(g, `z3_step_${i}`, 0, 2.2, zC, 3.4, (i + 1) * rise, tread);
    }
  }
  // Balustrades flanking stairway
  addBox(g, 'z3_balustrade_w', -2.0, 2.2, 6.76, 0.6, 4.2, 6.48);
  addBox(g, 'z3_balustrade_e', 2.0, 2.2, 6.76, 0.6, 4.2, 6.48);
  // Gatehouse tunnel (Z = 3.52 -> 0.5, floor Y = 5.4, clear width = 3.4m, headroom 3.2m or 1.5m mutated)
  addBox(g, 'z3_tunnel_floor', 0, 2.2, 2.01, 4.8, 3.2, 3.02);
  addBox(g, 'z3_tunnel_wall_w', -2.1, 5.4, 2.01, 0.8, 4.2, 3.02);
  addBox(g, 'z3_tunnel_wall_e', 2.1, 5.4, 2.01, 0.8, 4.2, 3.02);
  const soffitY = mut.lowTunnel150cm ? 5.4 + 1.5 : 5.4 + 3.2;
  addBox(g, 'z3_tunnel_arch_roof', 0, soffitY, 2.01, 5.0, 1.4, 3.02);
  if (mut.blockGateDoorway) {
    addBox(g, 'z3_blocked_gate_slab', 0, 5.4, 2.0, 3.4, 2.6, 0.6);
  }

  // Zone 4: Upper city-wall bastion deck (X = -22..+22, Z = -26..+0.5, top Y = 5.4)
  addBox(g, 'yh_upper_bastion_deck', 0, -5.2, -12.75, 44.0, 10.6, 26.5);
  // Upper bastion North battlement (Z = -25.5..-26.0, H = 1.35m)
  addBox(g, 'bastion_north_battlement', 0, 5.4, -25.75, 44.0, 1.35, 0.5);
  // Upper bastion South inner parapets flanking stair gate
  addBox(g, 'bastion_south_parapet_w', -12.2, 5.4, 0.25, 19.6, 0.95, 0.5);
  addBox(g, 'bastion_south_parapet_e', 12.2, 5.4, 0.25, 19.6, 0.95, 0.5);
  // Bell & Drum towers at (±11.5, 5.4, -3.5), plinth 5.4x5.4
  addBox(g, 'yh_west_drum_tower', -11.5, 5.4, -3.5, 5.4, 9.8, 5.4);
  addBox(g, 'yh_east_bell_tower', 11.5, 5.4, -3.5, 5.4, 9.8, 5.4);

  // Main Pavilion plinth (19.6 x 14.2 x 0.90m, top Y = 6.30m) at (0, 5.4, -15.5)
  addBox(g, 'yh_main_pavilion_plinth', 0, 5.4, -15.5, 19.6, 0.9, 14.2);
  // Pavilion front 5-step stair (Z = -7.2 -> -8.4, rise = 0.18m x 5, width = 4.2m)
  for (let i = 0; i < 5; i++) {
    const zC = -7.2 - (i + 0.5) * 0.24;
    addBox(g, `pav_front_step_${i}`, 0, 5.4, zC, 4.2, (i + 1) * 0.18, 0.24);
  }
  // 1F Sanctuary core (X in [-6.2, +6.2], Z in [-20.0, -11.0]) leaving wide 360° veranda
  addBox(g, 'pav_core_1f', 0, 6.3, -15.5, 12.4, 3.5, 9.0);
  // Outer-East veranda timber stair (X = 8.45..9.60, Z = -12.0 -> -18.5, Y = 6.30 -> 9.80)
  const eSteps = 18;
  const eRise = 3.5 / eSteps;
  const eTread = 6.5 / eSteps;
  for (let i = 0; i < eSteps; i++) {
    const zC = -12.0 - (i + 0.5) * eTread;
    const yBase = 6.3 + i * eRise;
    addBox(g, `pav_east_stair_step_${i}`, 9.025, yBase, zC, 1.15, eRise, eTread);
  }
  // 2F exterior balcony slab (Y = 9.80, X in [-9.6, 9.6], Z in [-21.6, -9.4]) cut around East stairwell X in [8.45, 9.60], Z in [-18.5, -12.0]
  addBox(g, 'pav_balcony_2f_main', -0.575, 9.5, -15.5, 18.05, 0.3, 12.2);
  addBox(g, 'pav_balcony_2f_east_north_landing', 9.025, 9.5, -20.05, 1.15, 0.3, 3.1);
  addBox(g, 'pav_balcony_2f_east_south_pad', 9.025, 9.5, -10.7, 1.15, 0.3, 2.6);
  // 2F Sanctuary core (X in [-7.4, +7.4], Z in [-19.4, -11.6])
  addBox(g, 'pav_core_2f', 0, 9.8, -15.5, 14.8, 3.8, 7.8);
  // 2F carved wood balustrades (height = 1.05m above Y=9.80)
  addBox(g, 'pav_balcony_rail_south', 0, 9.8, -9.5, 19.2, 1.05, 0.2);
  addBox(g, 'pav_balcony_rail_north', 0, 9.8, -21.5, 19.2, 1.05, 0.2);
  addBox(g, 'pav_balcony_rail_west', -9.5, 9.8, -15.5, 0.2, 1.05, 12.2);
  addBox(g, 'pav_balcony_rail_east_n', 9.5, 9.8, -20.05, 0.2, 1.05, 3.1);

  // Zone 4 <-> Zone 5 Hanging-flower gates at (±21.5, 5.4, -13.5), clear doorway Z in [-14.7, -12.3], headroom 3.0m
  for (const side of [-1, 1]) {
    const tag = side < 0 ? 'w' : 'e';
    const xPos = side * 21.5;
    addBox(g, `hfg_wall_north_${tag}`, xPos, 5.4, -20.35, 1.2, 4.2, 11.3);
    addBox(g, `hfg_wall_south_${tag}`, xPos, 5.4, -6.4, 1.2, 4.2, 11.8);
    addBox(g, `hfg_lintel_${tag}`, xPos, 8.4, -13.5, 1.4, 1.2, 2.8);
  }

  // Zone 5: 140m Ming North City Wall East & West ramparts (X = -82..-22 and +22..+82, Z = -19..-9, deck Y = +5.4)
  for (const side of [-1, 1]) {
    const tag = side < 0 ? 'w' : 'e';
    addBox(g, `rampart_deck_${tag}`, side * 52.0, -5.2, -14.0, 60.0, 10.6, 10.0);
    if (!(mut.omitNorthParapet && side > 0)) {
      addBox(g, `rampart_north_battlement_${tag}`, side * 52.0, 5.4, -18.75, 60.0, 1.35, 0.5);
    }
    addBox(g, `rampart_south_parapet_${tag}`, side * 52.0, 5.4, -9.25, 60.0, 0.95, 0.5);
  }

  g.updateMatrixWorld(true);
  return g;
}

export function buildRoamSelfTestFixtures(): RoamSelfTestFixture[] {
  return [
    {
      id: 'pos_yuhuang_multi_tier_bastion',
      expectPass: true,
      contract: YUHUANG_ROAM_CONTRACT,
      build: () => buildYuhuangBastionFixture(),
    },
    {
      id: 'neg_blocked_gate_doorway',
      expectPass: false,
      expectedRule: 'WAYPOINT_REACHABILITY',
      expectedSubReason: 'OBSTACLE_BLOCKED',
      contract: YUHUANG_ROAM_CONTRACT,
      build: () => buildYuhuangBastionFixture({ blockGateDoorway: true }),
    },
    {
      id: 'neg_unclimbable_55cm_step',
      expectPass: false,
      expectedRule: 'WAYPOINT_REACHABILITY',
      expectedSubReason: 'STEP_TOO_HIGH',
      contract: YUHUANG_ROAM_CONTRACT,
      build: () => buildYuhuangBastionFixture({ highStep55cm: true }),
    },
    {
      id: 'neg_low_150cm_tunnel_headroom',
      expectPass: false,
      expectedRule: 'WAYPOINT_REACHABILITY',
      expectedSubReason: 'LOW_HEADROOM',
      contract: YUHUANG_ROAM_CONTRACT,
      build: () => buildYuhuangBastionFixture({ lowTunnel150cm: true }),
    },
    {
      id: 'neg_missing_north_parapet_cliff_drop',
      expectPass: false,
      expectedRule: 'CLIFF_PARAPET_SAFETY',
      expectedSubReason: 'UNPROTECTED_CLIFF_DROP',
      contract: YUHUANG_ROAM_CONTRACT,
      build: () => buildYuhuangBastionFixture({ omitNorthParapet: true }),
    },
  ];
}
