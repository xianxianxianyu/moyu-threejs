import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import {
  computeMeshOrientedBox,
  computeObbPenetrationM,
  extractWorldTriangles,
  intersectRayTriangle,
  measureMeshOrthoAndBevelProfile,
  measureSolidThickness,
  measureStructuralCreaseEdges,
  type OrientedBox,
  type OrthoBevelStats,
  type WorldTriangle,
} from '../eval/static/geometryMath';
import { buildLawSelfTestFixtures } from '../eval/static/lawFixtures';
import {
  evaluateOmnidirectionalHorizonClosure,
  evaluateSceneSourceCameraInvariance,
  type HorizonMeshEntry,
} from '../eval/static/lawChecks';
import { loadSceneForLaw } from '../eval/static/sceneLoader';
import {
  buildHardcodedWorldCoordFault,
  collectSceneImportedStyleSources,
  scanStyleSourceForHardcodedWorldCoords,
  type StyleSourceInput,
} from '../eval/static/styleSourceAudit';
import {
  isAttachmentKind,
  type AttachmentKind,
  type DatumGaugeSpec,
  type DatumSpec,
  type Fault,
  type LawGaugeAudit,
  type LawHorizonClosureAudit,
  type LawMeshAudit,
  type LawReport,
  type LawStyleSourceAudit,
  type Vec3Tuple,
} from '../eval/static/types';

export interface EvaluateSceneLawOptions {
  readonly sceneDir?: string;
  readonly styleSources?: readonly StyleSourceInput[];
  readonly sceneSources?: readonly StyleSourceInput[];
}

const ROOT = process.cwd();

const SOLID_MIN_THICKNESS_M = 0.008; // 8 mm minimum solid thickness
const REST_EMBED_BAND_M: readonly [number, number] = [-0.002, 0.015]; // [-2mm gap, +15mm seated embed]
const ANCHOR_EMBED_BAND_M: readonly [number, number] = [0.002, 0.1]; // [2mm, 100mm] structural embed
const MAX_SOLID_PENETRATION_M = 0.1; // > 100mm deep collision ban
const MAX_MACRO_VISIBLE_SHARE = 0.9; // > 90% featureless macro slab ban

// Per-Object Ortho Box Ban thresholds
const ORTHO_BAN_MIN_HERO_HIT_SHARE = 0.012; // >= 1.2% hero camera hit share
const ORTHO_BAN_MIN_SURFACE_AREA_M2 = 2.0; // OR >= 2.0 m^2 surface area
const ORTHO_BAN_MAX_TRIAD_SHARE = 0.9; // > 0.90 orthogonal triad area share
const ORTHO_BAN_MIN_BEVEL_M_PER_M2 = 0.35; // < 0.35 m/m^2 closed [8deg, 82deg] bevel creases

// Sub-horizon closure band in world pitch degrees
const SUB_HORIZON_PITCH_MIN_DEG = -15.0;
const SUB_HORIZON_PITCH_MAX_DEG = -0.4;

interface MeshRecord {
  readonly mesh: THREE.Mesh;
  readonly name: string;
  readonly materialName: string;
  readonly attachment: AttachmentKind;
  readonly declaredParent: string | null;
  readonly isSolid: boolean;
  readonly obb: OrientedBox;
  readonly worldPos: Vec3Tuple;
  readonly triangles: WorldTriangle[];
  readonly orthoBevel: OrthoBevelStats;
  readonly hasNonFinite: boolean;
  readonly invalidIndexCount: number;
  readonly degenerateCount: number;
  readonly negDet: boolean;
  readonly missingRequiredUv: boolean;
}

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

function isThreeMesh(v: unknown): v is THREE.Mesh {
  return (
    v instanceof THREE.Mesh ||
    (typeof v === 'object' && v !== null && (v as { isMesh?: unknown }).isMesh === true)
  );
}

function isThreeTexture(v: unknown): boolean {
  return (
    v instanceof THREE.Texture ||
    (typeof v === 'object' && v !== null && (v as { isTexture?: unknown }).isTexture === true)
  );
}

function getMaterialSummary(mesh: THREE.Mesh): { name: string; requiresUv: boolean; doubleSided: boolean } {
  const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
  const names: string[] = [];
  let requiresUv = false;
  let doubleSided = false;
  for (const m of mats) {
    if (!m) continue;
    names.push(m.name || m.type || 'unnamed_material');
    if (m.side === THREE.DoubleSide) doubleSided = true;
    const rec = m as unknown as Record<string, unknown>;
    for (const texKey of ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'aoMap', 'emissiveMap', 'alphaMap']) {
      if (isThreeTexture(rec[texKey])) {
        requiresUv = true;
      }
    }
  }
  return {
    name: names.join('+') || 'default_material',
    requiresUv,
    doubleSided,
  };
}

function resolveAttachment(mesh: THREE.Mesh): AttachmentKind {
  const raw = mesh.userData?.attachment ?? mesh.userData?.surfaceKind;
  if (isAttachmentKind(raw)) return raw;
  return 'rest';
}

function isSolidAttachment(kind: AttachmentKind): boolean {
  return kind === 'ground' || kind === 'rest' || kind === 'anchor';
}

/**
 * Exclude ground/ballast/terrain/floor foundation slabs and thin continuous tracks/rails/wires
 * from `PER_OBJECT_ORTHO_BOX_BAN` per specification.
 */
function isExemptGroundOrContinuousTrack(rec: MeshRecord): boolean {
  if (rec.attachment === 'ground') return true;
  const role = rec.mesh.userData?.surfaceRole;
  if (role === 'terrain' || role === 'floor' || role === 'ballast' || role === 'track') {
    return true;
  }
  if (/(?:^|_)(?:terrain|ballast|ground_slab|floor_slab|subgrade)(?:_|$)/i.test(rec.name)) {
    return true;
  }
  const dims = [
    rec.obb.halfExtents[0] * 2,
    rec.obb.halfExtents[1] * 2,
    rec.obb.halfExtents[2] * 2,
  ].sort((a, b) => a - b);
  const [_minD, midD, maxD] = dims;
  if (maxD >= 4.0 && midD <= 0.25 && maxD / Math.max(midD, 1e-4) >= 20) {
    return true;
  }
  return false;
}

function pointToTriangleDistSq(
  p: THREE.Vector3,
  a: THREE.Vector3,
  b: THREE.Vector3,
  c: THREE.Vector3,
): number {
  const abx = b.x - a.x;
  const aby = b.y - a.y;
  const abz = b.z - a.z;
  const acx = c.x - a.x;
  const acy = c.y - a.y;
  const acz = c.z - a.z;
  const apx = p.x - a.x;
  const apy = p.y - a.y;
  const apz = p.z - a.z;
  const d1 = abx * apx + aby * apy + abz * apz;
  const d2 = acx * apx + acy * apy + acz * apz;
  if (d1 <= 0 && d2 <= 0) return apx * apx + apy * apy + apz * apz;

  const bpx = p.x - b.x;
  const bpy = p.y - b.y;
  const bpz = p.z - b.z;
  const d3 = abx * bpx + aby * bpy + abz * bpz;
  const d4 = acx * bpx + acy * bpy + acz * bpz;
  if (d3 >= 0 && d4 <= d3) return bpx * bpx + bpy * bpy + bpz * bpz;

  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) {
    const v = d1 / (d1 - d3);
    const dx = apx - v * abx;
    const dy = apy - v * aby;
    const dz = apz - v * abz;
    return dx * dx + dy * dy + dz * dz;
  }

  const cpx = p.x - c.x;
  const cpy = p.y - c.y;
  const cpz = p.z - c.z;
  const d5 = abx * cpx + aby * cpy + abz * cpz;
  const d6 = acx * cpx + acy * cpy + acz * cpz;
  if (d6 >= 0 && d5 <= d6) return cpx * cpx + cpy * cpy + cpz * cpz;

  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) {
    const w = d2 / (d2 - d6);
    const dx = apx - w * acx;
    const dy = apy - w * acy;
    const dz = apz - w * acz;
    return dx * dx + dy * dy + dz * dz;
  }

  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) {
    const w = (d4 - d3) / (d4 - d3 + (d5 - d6));
    const dx = bpx - w * (c.x - b.x);
    const dy = bpy - w * (c.y - b.y);
    const dz = bpz - w * (c.z - b.z);
    return dx * dx + dy * dy + dz * dz;
  }

  const denom = 1 / (va + vb + vc);
  const v = vb * denom;
  const w = vc * denom;
  const dx = apx - abx * v - acx * w;
  const dy = apy - aby * v - acy * w;
  const dz = apz - abz * v - acz * w;
  return dx * dx + dy * dy + dz * dz;
}

/**
 * Triangle-level surface proximity check for non-solid open sheets (`foliage-card`, `decal`,
 * `water-plane`) seated inside the outer OBB of a concave compound solid mesh.
 */
function isOpenSheetNearSolidTriangles(
  sheet: MeshRecord,
  solid: MeshRecord,
  maxGapM = 0.08,
): boolean {
  const sa = sheet.obb.worldAabb;
  const expMinX = sa.min.x - maxGapM;
  const expMinY = sa.min.y - maxGapM;
  const expMinZ = sa.min.z - maxGapM;
  const expMaxX = sa.max.x + maxGapM;
  const expMaxY = sa.max.y + maxGapM;
  const expMaxZ = sa.max.z + maxGapM;

  const nearSolidTris: WorldTriangle[] = [];
  for (const t of solid.triangles) {
    const tMinX = Math.min(t.a.x, t.b.x, t.c.x);
    const tMaxX = Math.max(t.a.x, t.b.x, t.c.x);
    if (tMaxX < expMinX || tMinX > expMaxX) continue;
    const tMinY = Math.min(t.a.y, t.b.y, t.c.y);
    const tMaxY = Math.max(t.a.y, t.b.y, t.c.y);
    if (tMaxY < expMinY || tMinY > expMaxY) continue;
    const tMinZ = Math.min(t.a.z, t.b.z, t.c.z);
    const tMaxZ = Math.max(t.a.z, t.b.z, t.c.z);
    if (tMaxZ < expMinZ || tMinZ > expMaxZ) continue;
    nearSolidTris.push(t);
  }
  if (nearSolidTris.length === 0) return false;

  const tris = sheet.triangles;
  if (tris.length === 0) return false;
  const maxSamples = 48;
  const stride = tris.length <= 16 ? 1 : Math.max(1, Math.floor(tris.length / maxSamples));
  const maxGapSq = maxGapM * maxGapM;
  const centroid = new THREE.Vector3();

  for (let i = 0; i < tris.length; i += stride) {
    const st = tris[i]!;
    centroid.set(
      (st.a.x + st.b.x + st.c.x) / 3,
      (st.a.y + st.b.y + st.c.y) / 3,
      (st.a.z + st.b.z + st.c.z) / 3,
    );
    const pts = [st.a, st.b, st.c, centroid];
    for (const p of pts) {
      for (const ct of nearSolidTris) {
        if (pointToTriangleDistSq(p, ct.a, ct.b, ct.c) <= maxGapSq) {
          return true;
        }
      }
    }
  }
  return false;
}

/** Measure vertical support surface Y of candidate support `sup` directly beneath `child`'s XZ footprint. */
function measureSupportTopY(child: MeshRecord, sup: MeshRecord): number | null {
  const ca = child.obb.worldAabb;
  const sa = sup.obb.worldAabb;
  const ox0 = Math.max(ca.min.x, sa.min.x);
  const ox1 = Math.min(ca.max.x, sa.max.x);
  const oz0 = Math.max(ca.min.z, sa.min.z);
  const oz1 = Math.min(ca.max.z, sa.max.z);
  if (ox1 - ox0 < 0.004 || oz1 - oz0 < 0.004) return null;

  const down = new THREE.Vector3(0, -1, 0);
  const probeY = Math.max(ca.min.y + 0.25, sa.max.y + 0.25);
  let bestTopY = -Infinity;
  const origin = new THREE.Vector3();

  for (let ix = 0; ix < 3; ix++) {
    const px = ox0 + ((ox1 - ox0) * (ix + 0.5)) / 3;
    for (let iz = 0; iz < 3; iz++) {
      const pz = oz0 + ((oz1 - oz0) * (iz + 0.5)) / 3;
      origin.set(px, probeY, pz);
      for (const tri of sup.triangles) {
        if (tri.normal.y < 0.35) continue;
        const t = intersectRayTriangle(origin, down, tri);
        if (t !== null) {
          const hitY = probeY - t;
          if (hitY <= ca.max.y + 0.02 && hitY > bestTopY) {
            bestTopY = hitY;
          }
        }
      }
    }
  }

  return Number.isFinite(bestTopY) ? bestTopY : sa.max.y;
}

function measureGauge(root: THREE.Object3D, id: string, spec: DatumGaugeSpec): {
  audit: LawGaugeAudit;
  fault?: Fault;
} {
  const resolved = spec.targets.map((tName) => root.getObjectByName(tName));
  if (resolved.some((o) => !o)) {
    const missing = spec.targets.filter((_, idx) => !resolved[idx]).join(', ');
    const audit: LawGaugeAudit = {
      id,
      measure: spec.measure,
      targets: spec.targets,
      measuredM: 0,
      bandM: spec.bandM,
      deltaMm: 0,
      pass: false,
    };
    return {
      audit,
      fault: {
        stage: 'LAW',
        rule: 'DATUM_SCALE_GAUGE',
        status: 'FAIL',
        mesh: `${id}(${spec.targets.join(',')})`,
        measured: 'MISSING_TARGET',
        expectedBand: spec.bandM,
        physicalCause: `Datum gauge "${id}" target object(s) missing from scene graph: ${missing}.`,
        owner: 'LAYOUT',
      },
    };
  }

  const boxes = resolved.map((o) => new THREE.Box3().setFromObject(o!));
  const b0 = boxes[0];
  const b1 = boxes[1] ?? boxes[0];
  const s0 = new THREE.Vector3();
  const c0 = new THREE.Vector3();
  const c1 = new THREE.Vector3();
  b0.getSize(s0);
  b0.getCenter(c0);
  b1.getCenter(c1);

  let measuredM = 0;
  switch (spec.measure) {
    case 'span-x':
      measuredM = s0.x;
      break;
    case 'span-y':
      measuredM = s0.y;
      break;
    case 'span-z':
      measuredM = s0.z;
      break;
    case 'min-span-xz':
      measuredM = Math.min(s0.x, s0.z);
      break;
    case 'max-span-xz':
      measuredM = Math.max(s0.x, s0.z);
      break;
    case 'inner-gap-x':
      measuredM = Math.max(b1.min.x - b0.max.x, b0.min.x - b1.max.x);
      break;
    case 'inner-gap-z':
      measuredM = Math.max(b1.min.z - b0.max.z, b0.min.z - b1.max.z);
      break;
    case 'center-dist-x':
      measuredM = Math.abs(c1.x - c0.x);
      break;
    case 'center-dist-z':
      measuredM = Math.abs(c1.z - c0.z);
      break;
    case 'center-dist-xz':
      measuredM = Math.hypot(c1.x - c0.x, c1.z - c0.z);
      break;
    case 'vertical-clearance':
      measuredM = b0.min.y - b1.max.y;
      break;
    case 'top-offset-y':
      measuredM = b0.max.y - b1.max.y;
      break;
    default: {
      const _exhaustive: never = spec.measure;
      throw new Error(`Unhandled gauge measure ${String(_exhaustive)}`);
    }
  }

  const [lo, hi] = spec.bandM;
  const pass = measuredM >= lo - 1e-6 && measuredM <= hi + 1e-6;
  const rawDeltaM = measuredM < lo ? measuredM - lo : measuredM > hi ? measuredM - hi : 0;
  const deltaMm = round1(rawDeltaM * 1000);
  const measuredRounded = round3(measuredM);

  const audit: LawGaugeAudit = {
    id,
    measure: spec.measure,
    targets: spec.targets,
    measuredM: measuredRounded,
    bandM: spec.bandM,
    deltaMm,
    pass,
  };

  if (pass) return { audit };

  const sign = deltaMm > 0 ? '+' : '';
  return {
    audit,
    fault: {
      stage: 'LAW',
      rule: 'DATUM_SCALE_GAUGE',
      status: 'FAIL',
      mesh: `${id}(${spec.targets.join(',')})`,
      worldPos: [round3(c0.x), round3(c0.y), round3(c0.z)],
      measured: measuredRounded,
      expectedBand: spec.bandM,
      physicalCause: `Gauge "${id}" (${spec.measure}) measured ${measuredRounded.toFixed(3)}m vs [${lo.toFixed(3)}, ${hi.toFixed(3)}]m (${sign}${deltaMm.toFixed(1)} mm out of tolerance).`,
      owner: 'LAYOUT',
    },
  };
}

export function evaluateSceneLaw(
  root: THREE.Object3D,
  datum: DatumSpec,
  options?: EvaluateSceneLawOptions,
): LawReport {
  const t0 = performance.now();
  root.updateMatrixWorld(true);

  const rawMeshes: THREE.Mesh[] = [];
  root.traverse((obj) => {
    if (isThreeMesh(obj) && obj.visible) {
      rawMeshes.push(obj);
    }
  });

  const faults: Fault[] = [];
  const records: MeshRecord[] = [];
  const recordByName = new Map<string, MeshRecord>();

  if (rawMeshes.length === 0) {
    faults.push({
      stage: 'LAW',
      rule: 'EMPTY_SCENE_GRAPH',
      status: 'FAIL',
      mesh: '<scene>',
      measured: 0,
      expectedBand: '>= 1 visible mesh',
      physicalCause: 'Scene contains zero visible Three.js meshes.',
      owner: 'GEOMETRY',
    });
  }

  // Pass 1: Extract every visible mesh (100% coverage, zero exclusions) + Check 1 (Topology) & Check 2 (Solid Thickness)
  const thicknessByMesh = new Map<string, number>();

  rawMeshes.forEach((mesh, idx) => {
    const name = mesh.name || `unnamed_mesh_${idx}`;
    const matInfo = getMaterialSummary(mesh);
    const attachment = resolveAttachment(mesh);
    const declaredParent =
      typeof mesh.userData?.supportParent === 'string' ? mesh.userData.supportParent : null;
    const isSolid = isSolidAttachment(attachment);
    const obb = computeMeshOrientedBox(mesh);
    const extracted = extractWorldTriangles(mesh);
    const det = mesh.matrixWorld.determinant();
    const negDet = Number.isFinite(det) && det < -1e-9;
    const missingRequiredUv = matInfo.requiresUv && !mesh.geometry.getAttribute('uv');
    const worldPos: Vec3Tuple = [
      round3(obb.center.x),
      round3(obb.center.y),
      round3(obb.center.z),
    ];
    const hasNonFinite = extracted.hasNonFinite || !Number.isFinite(det) || Math.abs(det) < 1e-11;
    const orthoBevel: OrthoBevelStats =
      isSolid && !hasNonFinite && extracted.triangles.length > 0
        ? measureMeshOrthoAndBevelProfile(obb, extracted.triangles)
        : {
            surfaceAreaM2: extracted.triangles.reduce((acc, t) => acc + t.area, 0),
            orthoTriadAreaShare: 0,
            bevelCreaseLenM: 0,
            bevelCreaseMPerM2: 0,
          };

    const rec: MeshRecord = {
      mesh,
      name,
      materialName: matInfo.name,
      attachment,
      declaredParent,
      isSolid,
      obb,
      worldPos,
      triangles: extracted.triangles,
      orthoBevel,
      hasNonFinite,
      invalidIndexCount: extracted.invalidIndexCount,
      degenerateCount: extracted.degenerateCount,
      negDet,
      missingRequiredUv,
    };
    records.push(rec);
    recordByName.set(name, rec);

    // Check 1: Topology & Data Integrity
    if (
      rec.hasNonFinite ||
      rec.invalidIndexCount > 0 ||
      rec.degenerateCount > 0 ||
      rec.triangles.length === 0 ||
      rec.negDet ||
      rec.missingRequiredUv
    ) {
      const reasons: string[] = [];
      if (rec.hasNonFinite) reasons.push('non-finite NaN/Inf vertex or matrix');
      if (rec.invalidIndexCount > 0) reasons.push(`${rec.invalidIndexCount} invalid triangle indices`);
      if (rec.degenerateCount > 0) reasons.push(`${rec.degenerateCount} zero-area degenerate triangles`);
      if (rec.triangles.length === 0) reasons.push('0 valid triangles');
      if (rec.negDet) reasons.push(`negative transform determinant (${det.toFixed(3)}) flips triangle winding`);
      if (rec.missingRequiredUv) reasons.push('missing UV attribute on textured material');

      faults.push({
        stage: 'LAW',
        rule: 'TOPOLOGY_INTEGRITY',
        status: 'FAIL',
        mesh: name,
        material: matInfo.name,
        worldPos,
        measured: reasons.join('; '),
        expectedBand: 'finite vertices/matrices, 0 degenerate tris, det > 0, valid UVs',
        physicalCause: `Mesh "${name}" violates geometric topology integrity: ${reasons.join('; ')}.`,
        owner: 'GEOMETRY',
      });
    }

    // Check 2: Solid Minimum Thickness (>= 8mm) & Single-Sided Paper Wall Ban
    if (isSolid && !rec.hasNonFinite && rec.triangles.length > 0) {
      const thick = measureSolidThickness(obb, rec.triangles);
      const minMm = round1(thick.minThicknessM * 1000);
      thicknessByMesh.set(name, minMm);

      if (thick.isPaperOpenShell || thick.minThicknessM < SOLID_MIN_THICKNESS_M - 1e-5) {
        const cause = thick.isPaperOpenShell
          ? `Open single-sided paper shell (open boundary edge share ${(thick.openEdgeShare * 100).toFixed(1)}%, opposing back-wall hit share ${(thick.opposingHitShare * 100).toFixed(1)}%) masquerading as solid "${attachment}" geometry.`
          : `Solid mesh "${name}" minimum oriented thickness is ${minMm.toFixed(1)} mm (< 8.0 mm physical solid floor).`;

        faults.push({
          stage: 'LAW',
          rule: 'SOLID_MIN_THICKNESS',
          status: 'FAIL',
          mesh: name,
          material: matInfo.name,
          worldPos,
          measured: thick.isPaperOpenShell ? 0 : round3(thick.minThicknessM),
          expectedBand: [SOLID_MIN_THICKNESS_M, 100],
          physicalCause: cause,
          owner: 'GEOMETRY',
        });
      }
    } else {
      thicknessByMesh.set(name, 0);
    }
  });

  // Check 2b: Calibrated Camera Outward Normal Winding (zero visible backfaces on solids) + Check 5: 3-Scale Density
  const heroSpec = datum.cameras.hero;
  const heroFar = heroSpec.far ?? 250;
  const heroCam = new THREE.PerspectiveCamera(
    heroSpec.fov,
    16 / 9,
    heroSpec.near ?? 0.2,
    heroFar,
  );
  heroCam.position.set(heroSpec.pos[0], heroSpec.pos[1], heroSpec.pos[2]);
  heroCam.lookAt(heroSpec.target[0], heroSpec.target[1], heroSpec.target[2]);
  heroCam.updateMatrixWorld(true);
  heroCam.updateProjectionMatrix();

  const projScreenMat = new THREE.Matrix4().multiplyMatrices(
    heroCam.projectionMatrix,
    heroCam.matrixWorldInverse,
  );
  const heroFrustum = new THREE.Frustum().setFromProjectionMatrix(projScreenMat);

  // Fast pure-Node pinhole ray grid across hero camera (40 x 24 = 960 rays) against solid triangles
  // (evaluating solid geometry directly so transparent `foliage-card` quads cannot dilute or shield solid meshes!)
  const gridW = 40;
  const gridH = 24;
  const totalHeroGridRays = gridW * gridH;
  const rayOrigin = heroCam.position.clone();
  const rayDir = new THREE.Vector3();
  const ndcPt = new THREE.Vector3();
  const testRay = new THREE.Ray();

  const backfaceHitsByMesh = new Map<string, number>();
  const frontHitsByMesh = new Map<string, number>();
  let macroVisibleAreaWeight = 0;
  let mesoVisibleAreaWeight = 0;
  let microVisibleAreaWeight = 0;

  const frustumSolidRecords = records.filter(
    (r) => r.isSolid && !r.hasNonFinite && heroFrustum.intersectsBox(r.obb.worldAabb),
  );

  for (let gy = 0; gy < gridH; gy++) {
    const ny = 1 - ((gy + 0.5) / gridH) * 2;
    for (let gx = 0; gx < gridW; gx++) {
      const nx = ((gx + 0.5) / gridW) * 2 - 1;
      ndcPt.set(nx, ny, 0.5).unproject(heroCam);
      rayDir.subVectors(ndcPt, rayOrigin).normalize();
      testRay.set(rayOrigin, rayDir);

      let closestT = Infinity;
      let hitRec: MeshRecord | null = null;
      let hitTri: WorldTriangle | null = null;

      for (const rec of frustumSolidRecords) {
        if (!testRay.intersectsBox(rec.obb.worldAabb)) continue;
        for (const tri of rec.triangles) {
          const t = intersectRayTriangle(rayOrigin, rayDir, tri);
          if (t !== null && t < closestT) {
            closestT = t;
            hitRec = rec;
            hitTri = tri;
          }
        }
      }

      if (hitRec && hitTri) {
        const dot = hitTri.normal.dot(rayDir);
        if (dot > 1e-4) {
          backfaceHitsByMesh.set(hitRec.name, (backfaceHitsByMesh.get(hitRec.name) ?? 0) + 1);
        } else {
          frontHitsByMesh.set(hitRec.name, (frontHitsByMesh.get(hitRec.name) ?? 0) + 1);
        }

        // Characteristic physical edge scale of hit triangle (min edge length catches thin bevels/rails cleanly)
        const e0 = hitTri.a.distanceTo(hitTri.b);
        const e1 = hitTri.b.distanceTo(hitTri.c);
        const e2 = hitTri.c.distanceTo(hitTri.a);
        const charScaleM = Math.min(e0, e1, e2);
        if (charScaleM > 2.0) macroVisibleAreaWeight += 1;
        else if (charScaleM >= 0.1) mesoVisibleAreaWeight += 1;
        else if (charScaleM >= 0.005) microVisibleAreaWeight += 1;
      }
    }
  }

  for (const [mName, bfHits] of backfaceHitsByMesh.entries()) {
    const ffHits = frontHitsByMesh.get(mName) ?? 0;
    if (bfHits >= 2 && bfHits > ffHits * 0.1) {
      const rec = recordByName.get(mName)!;
      faults.push({
        stage: 'LAW',
        rule: 'VISIBLE_BACKFACE',
        status: 'FAIL',
        mesh: mName,
        material: rec.materialName,
        worldPos: rec.worldPos,
        measured: bfHits,
        expectedBand: [0, 0],
        physicalCause: `Mesh "${mName}" exposes ${bfHits} inward-facing backface ray hits from hero camera (inverted winding or open shell).`,
        owner: 'GEOMETRY',
      });
    }
  }

  // Check 2c: PER_OBJECT_ORTHO_BOX_BAN (per-mesh un-beveled orthogonal box detector, immune to foliage-card dilution!)
  for (const rec of records) {
    if (!rec.isSolid || rec.hasNonFinite || rec.triangles.length === 0) continue;
    if (isExemptGroundOrContinuousTrack(rec)) continue;

    const heroHits = (frontHitsByMesh.get(rec.name) ?? 0) + (backfaceHitsByMesh.get(rec.name) ?? 0);
    const heroHitShare = heroHits / totalHeroGridRays;
    const { surfaceAreaM2, orthoTriadAreaShare, bevelCreaseMPerM2 } = rec.orthoBevel;

    if (
      heroHitShare >= ORTHO_BAN_MIN_HERO_HIT_SHARE ||
      surfaceAreaM2 >= ORTHO_BAN_MIN_SURFACE_AREA_M2
    ) {
      if (
        orthoTriadAreaShare > ORTHO_BAN_MAX_TRIAD_SHARE &&
        bevelCreaseMPerM2 < ORTHO_BAN_MIN_BEVEL_M_PER_M2
      ) {
        const triadRounded = round3(orthoTriadAreaShare);
        const bevelRounded = round3(bevelCreaseMPerM2);
        const areaRounded = round3(surfaceAreaM2);
        const screenSharePct = round3(heroHitShare * 100);
        faults.push({
          stage: 'LAW',
          rule: 'PER_OBJECT_ORTHO_BOX_BAN',
          status: 'FAIL',
          mesh: rec.name,
          material: rec.materialName,
          worldPos: rec.worldPos,
          screenSharePct,
          measured: {
            orthoTriadAreaShare: triadRounded,
            bevelCreaseMPerM2: bevelRounded,
            surfaceAreaM2: areaRounded,
          },
          expectedBand: `orthoTriadAreaShare <= ${ORTHO_BAN_MAX_TRIAD_SHARE} OR bevelCreaseMPerM2 >= ${ORTHO_BAN_MIN_BEVEL_M_PER_M2}`,
          physicalCause: `Solid mesh "${rec.name}" (${areaRounded.toFixed(2)} m^2, ${screenSharePct.toFixed(1)}% hero share) is an un-beveled orthogonal box (orthoTriadAreaShare=${triadRounded} > ${ORTHO_BAN_MAX_TRIAD_SHARE}, bevelCreaseMPerM2=${bevelRounded} < ${ORTHO_BAN_MIN_BEVEL_M_PER_M2} m/m^2); model real bevels, profiles, or chamfers.`,
          owner: 'GEOMETRY',
        });
      }
    }
  }

  // Check 5: 3-Scale Geometric Density (strictly across solid frustum meshes; foliage-card open edges excluded!)
  let totalMesoCreases = 0;
  let totalMicroCreases = 0;
  for (const rec of frustumSolidRecords) {
    const creases = measureStructuralCreaseEdges(rec.triangles);
    totalMesoCreases += creases.mesoCreases;
    totalMicroCreases += creases.microCreases;
  }

  const totalRayHits = macroVisibleAreaWeight + mesoVisibleAreaWeight + microVisibleAreaWeight;
  const macroShare = totalRayHits > 0 ? round3(macroVisibleAreaWeight / totalRayHits) : 1;
  const mesoShare = totalRayHits > 0 ? round3(mesoVisibleAreaWeight / totalRayHits) : 0;
  const microShare = totalRayHits > 0 ? round3(microVisibleAreaWeight / totalRayHits) : 0;

  if (
    records.length > 0 &&
    (macroShare > MAX_MACRO_VISIBLE_SHARE || totalMesoCreases === 0 || totalMicroCreases === 0)
  ) {
    faults.push({
      stage: 'LAW',
      rule: 'GEOMETRIC_DENSITY_3SCALE',
      status: 'FAIL',
      mesh: 'hero_frustum',
      measured: {
        macroShare,
        mesoShare,
        microShare,
        mesoCreaseEdges: totalMesoCreases,
        microCreaseEdges: totalMicroCreases,
      },
      expectedBand: 'macroShare <= 0.90 with meso (0.1-2m) & micro (5-100mm) closed solid structural creases > 0',
      physicalCause: `Hero view is dominated by featureless macro slabs (macroShare=${(macroShare * 100).toFixed(1)}%, mesoCreases=${totalMesoCreases}, microCreases=${totalMicroCreases}); add real meso structural framing and micro bevels/trim on solid geometry.`,
      owner: 'GEOMETRY',
    });
  }

  // Check 6: FRUSTUM_HORIZON_CLOSURE (hero camera) + OMNIDIRECTIONAL_HORIZON_CLOSURE (oblique_45 + 360deg roam)
  const checkHorizon = datum.horizonClosure !== false;
  let horizonTotalRays = 0;
  let horizonMissedRays = 0;
  let horizonRecords: HorizonMeshEntry[] = [];

  if (checkHorizon && records.length > 0) {
    // Sort largest solid/water meshes first so ground slabs & horizon skirts early-exit in 1-2 ray tests!
    horizonRecords = records
      .filter((r) => !r.hasNonFinite && (r.isSolid || r.attachment === 'water-plane'))
      .sort((a, b) => b.orthoBevel.surfaceAreaM2 - a.orthoBevel.surfaceAreaM2);

    const hCols = 48;
    const hRows = 64;
    for (let gy = 0; gy < hRows; gy++) {
      const ny = 1 - ((gy + 0.5) / hRows) * 2;
      for (let gx = 0; gx < hCols; gx++) {
        const nx = ((gx + 0.5) / hCols) * 2 - 1;
        ndcPt.set(nx, ny, 0.5).unproject(heroCam);
        rayDir.subVectors(ndcPt, rayOrigin).normalize();

        const pitchDeg = (Math.asin(Math.max(-1, Math.min(1, rayDir.y))) * 180) / Math.PI;
        if (pitchDeg < SUB_HORIZON_PITCH_MIN_DEG || pitchDeg > SUB_HORIZON_PITCH_MAX_DEG) {
          continue;
        }

        horizonTotalRays++;
        testRay.set(rayOrigin, rayDir);
        let hitSolidOrWater = false;

        for (const rec of horizonRecords) {
          if (!testRay.intersectsBox(rec.obb.worldAabb)) continue;
          for (const tri of rec.triangles) {
            const t = intersectRayTriangle(rayOrigin, rayDir, tri);
            if (t !== null && t <= heroFar) {
              hitSolidOrWater = true;
              break;
            }
          }
          if (hitSolidOrWater) break;
        }

        if (!hitSolidOrWater) {
          horizonMissedRays++;
        }
      }
    }

    if (horizonMissedRays > 0) {
      const rawShare = horizonTotalRays > 0 ? horizonMissedRays / horizonTotalRays : 1;
      const subHorizonVoidShare = Math.max(0.001, round3(rawShare));
      faults.push({
        stage: 'LAW',
        rule: 'FRUSTUM_HORIZON_CLOSURE',
        status: 'FAIL',
        mesh: '<scene-horizon>',
        measured: {
          subHorizonVoidShare,
          missedRays: horizonMissedRays,
          totalRays: horizonTotalRays,
        },
        expectedBand: { maxVoidShare: 0 },
        physicalCause: `Hero camera sub-horizon band (pitch [${SUB_HORIZON_PITCH_MIN_DEG}deg, ${SUB_HORIZON_PITCH_MAX_DEG}deg]) leaks ${horizonMissedRays}/${horizonTotalRays} rays (${(rawShare * 100).toFixed(1)}%) to infinite void; extend ground skirt or distant horizon backdrop geometry.`,
        owner: 'LAYOUT',
      });
    }
  }

  let horizonAudit: LawHorizonClosureAudit = {
    checked: checkHorizon,
    totalRays: horizonTotalRays,
    missedRays: horizonMissedRays,
    subHorizonVoidShare:
      horizonMissedRays > 0 && horizonTotalRays > 0
        ? Math.max(0.001, round3(horizonMissedRays / horizonTotalRays))
        : 0,
    pass: !checkHorizon || horizonMissedRays === 0,
  };

  if (checkHorizon && records.length > 0) {
    const omni = evaluateOmnidirectionalHorizonClosure({
      root,
      datum,
      horizonRecords,
      heroTotalRays: horizonTotalRays,
      heroMissedRays: horizonMissedRays,
    });
    horizonAudit = omni.audit;
    faults.push(...omni.faults);
  }

  // Check 3: Controlled Attachment Graph + >100mm Deep Collision Ban
  const solidRecords = records.filter((r) => r.isSolid);
  const deepCollisionReported = new Set<string>();

  for (let i = 0; i < solidRecords.length; i++) {
    const a = solidRecords[i];
    for (let j = i + 1; j < solidRecords.length; j++) {
      const b = solidRecords[j];
      if (!a.obb.worldAabb.intersectsBox(b.obb.worldAabb)) continue;
      const penM = computeObbPenetrationM(a.obb, b.obb);
      if (penM > MAX_SOLID_PENETRATION_M + 1e-4) {
        const volA = a.obb.halfExtents[0] * a.obb.halfExtents[1] * a.obb.halfExtents[2];
        const volB = b.obb.halfExtents[0] * b.obb.halfExtents[1] * b.obb.halfExtents[2];
        const primary =
          a.attachment === 'ground' ? b : b.attachment === 'ground' ? a : volA <= volB ? a : b;
        const secondary = primary === a ? b : a;
        const pairKey = [a.name, b.name].sort().join('|');
        if (!deepCollisionReported.has(pairKey)) {
          deepCollisionReported.add(pairKey);
          faults.push({
            stage: 'LAW',
            rule: 'ATTACHMENT_DEEP_COLLISION',
            status: 'FAIL',
            mesh: primary.name,
            material: primary.materialName,
            worldPos: primary.worldPos,
            measured: round3(penM),
            expectedBand: [0, MAX_SOLID_PENETRATION_M],
            physicalCause: `Mesh "${primary.name}" deeply interpenetrates "${secondary.name}" by ${(penM * 1000).toFixed(1)} mm (> 100.0 mm maximum structural embed).`,
            owner: 'LAYOUT',
          });
        }
      }
    }
  }

  // Resolve valid attachment edges for BFS grounding from "ground" roots
  const validNeighbors = new Map<string, Set<string>>();
  const chosenParent = new Map<string, string | null>();
  const chosenEmbedM = new Map<string, number>();

  for (const r of records) {
    validNeighbors.set(r.name, new Set());
    chosenParent.set(r.name, null);
    chosenEmbedM.set(r.name, 0);
  }

  const addGraphEdge = (u: string, v: string): void => {
    validNeighbors.get(u)?.add(v);
    validNeighbors.get(v)?.add(u);
  };

  for (const rec of records) {
    if (rec.attachment === 'ground') {
      chosenParent.set(rec.name, '<root>');
      chosenEmbedM.set(rec.name, 0);
      continue;
    }

    const candidates = rec.declaredParent
      ? records.filter((cand) => cand.name === rec.declaredParent && cand.name !== rec.name)
      : solidRecords.filter((cand) => cand.name !== rec.name);

    if (rec.attachment === 'rest') {
      let bestCand: MeshRecord | null = null;
      let bestEmbed = Infinity;
      let bestValidCand: MeshRecord | null = null;
      let bestValidEmbed = 0;

      for (const cand of candidates) {
        const topY = measureSupportTopY(rec, cand);
        if (topY === null) continue;
        const embedM = topY - rec.obb.worldAabb.min.y;
        if (embedM >= REST_EMBED_BAND_M[0] - 1e-4 && embedM <= REST_EMBED_BAND_M[1] + 1e-4) {
          addGraphEdge(rec.name, cand.name);
          if (!bestValidCand || Math.abs(embedM) < Math.abs(bestValidEmbed)) {
            bestValidCand = cand;
            bestValidEmbed = embedM;
          }
        }
        if (Math.abs(embedM) < Math.abs(bestEmbed)) {
          bestCand = cand;
          bestEmbed = embedM;
        }
      }

      if (bestValidCand) {
        chosenParent.set(rec.name, bestValidCand.name);
        chosenEmbedM.set(rec.name, bestValidEmbed);
      } else {
        chosenParent.set(rec.name, bestCand?.name ?? null);
        chosenEmbedM.set(rec.name, Number.isFinite(bestEmbed) ? bestEmbed : -999);
        const measuredVal = Number.isFinite(bestEmbed) ? round3(bestEmbed) : 'NO_SUPPORT_UNDER_FOOTPRINT';
        const deltaDesc = Number.isFinite(bestEmbed)
          ? bestEmbed < REST_EMBED_BAND_M[0]
            ? `floats ${(-bestEmbed * 1000).toFixed(1)} mm above "${bestCand!.name}"`
            : `sinks ${(bestEmbed * 1000).toFixed(1)} mm into "${bestCand!.name}"`
          : 'has no supporting surface beneath its XZ footprint';
        faults.push({
          stage: 'LAW',
          rule: 'ATTACHMENT_REST_EMBED',
          status: 'FAIL',
          mesh: rec.name,
          material: rec.materialName,
          worldPos: rec.worldPos,
          measured: measuredVal,
          expectedBand: REST_EMBED_BAND_M,
          physicalCause: `Rest mesh "${rec.name}" ${deltaDesc} (allowed rest embed band [-2.0, +15.0] mm).`,
          owner: 'LAYOUT',
        });
      }
    } else if (rec.attachment === 'anchor') {
      const allSolidPeers = solidRecords.filter((cand) => cand.name !== rec.name);
      let bestValidCand: MeshRecord | null = null;
      let bestValidPen = 0;
      let closestCand: MeshRecord | null = null;
      let closestPen = -Infinity;

      for (const cand of allSolidPeers) {
        const penM = computeObbPenetrationM(rec.obb, cand.obb);
        if (penM >= ANCHOR_EMBED_BAND_M[0] - 1e-4 && penM <= ANCHOR_EMBED_BAND_M[1] + 1e-4) {
          addGraphEdge(rec.name, cand.name);
          if (!bestValidCand || cand.name === rec.declaredParent) {
            bestValidCand = cand;
            bestValidPen = penM;
          }
        }
        if (penM > closestPen) {
          closestPen = penM;
          closestCand = cand;
        }
      }

      if (bestValidCand) {
        chosenParent.set(rec.name, bestValidCand.name);
        chosenEmbedM.set(rec.name, bestValidPen);
      } else {
        chosenParent.set(rec.name, closestCand?.name ?? null);
        chosenEmbedM.set(rec.name, Number.isFinite(closestPen) ? closestPen : 0);
        if (closestPen <= MAX_SOLID_PENETRATION_M + 1e-4) {
          faults.push({
            stage: 'LAW',
            rule: 'ATTACHMENT_ANCHOR_EMBED',
            status: 'FAIL',
            mesh: rec.name,
            material: rec.materialName,
            worldPos: rec.worldPos,
            measured: Number.isFinite(closestPen) ? round3(closestPen) : 0,
            expectedBand: ANCHOR_EMBED_BAND_M,
            physicalCause:
              closestPen < 0
                ? `Anchor mesh "${rec.name}" is detached in space (${(-closestPen * 1000).toFixed(1)} mm air gap to nearest solid "${closestCand?.name ?? 'none'}"; expected [2.0, 100.0] mm structural embed).`
                : `Anchor mesh "${rec.name}" has insufficient structural embed (${(closestPen * 1000).toFixed(1)} mm; expected [2.0, 100.0] mm).`,
            owner: 'LAYOUT',
          });
        }
      }
    } else {
      // foliage-card | water-plane | decal must touch or sit within 50mm of a solid host;
      // when nested inside a concave compound solid's OBB (penM > 0.25), verify triangle-level proximity.
      let hostCand: MeshRecord | null = null;
      let hostPen = -Infinity;
      for (const cand of solidRecords) {
        const penM = computeObbPenetrationM(rec.obb, cand.obb);
        if (
          (penM >= -0.05 && penM <= 0.25) ||
          (penM > 0.25 && isOpenSheetNearSolidTriangles(rec, cand, 0.08))
        ) {
          addGraphEdge(rec.name, cand.name);
          if (!hostCand || cand.name === rec.declaredParent) {
            hostCand = cand;
            hostPen = penM;
          }
        }
      }
      chosenParent.set(rec.name, hostCand?.name ?? null);
      chosenEmbedM.set(rec.name, Number.isFinite(hostPen) ? hostPen : 0);
    }
  }

  // BFS reachability from all "ground" roots -> catches any floating islands!
  const groundedSet = new Set<string>();
  const queue: string[] = [];
  for (const rec of records) {
    if (rec.attachment === 'ground') {
      groundedSet.add(rec.name);
      queue.push(rec.name);
    }
  }
  while (queue.length > 0) {
    const curr = queue.shift()!;
    for (const nxt of validNeighbors.get(curr) ?? []) {
      if (!groundedSet.has(nxt)) {
        groundedSet.add(nxt);
        queue.push(nxt);
      }
    }
  }

  for (const rec of records) {
    if (!groundedSet.has(rec.name)) {
      faults.push({
        stage: 'LAW',
        rule: 'ATTACHMENT_UNGROUNDED_ISLAND',
        status: 'FAIL',
        mesh: rec.name,
        material: rec.materialName,
        worldPos: rec.worldPos,
        measured: 'DISCONNECTED_FROM_GROUND',
        expectedBand: 'connected path to "ground" root component',
        physicalCause: `Mesh "${rec.name}" (${rec.attachment}) has no valid structural attachment path to any "ground" root node (floating island).`,
        owner: 'LAYOUT',
      });
    }
  }

  // Check 4: Datum Physical Scale Gauges
  const gaugeAudits: LawGaugeAudit[] = [];
  for (const [gid, gspec] of Object.entries(datum.gauges)) {
    const { audit, fault } = measureGauge(root, gid, gspec);
    gaugeAudits.push(audit);
    if (fault) faults.push(fault);
  }

  // Check 7: NO_HARDCODED_WORLD_COORDS_IN_STYLE_OPS (shift-invariance of imported src/styles/ Q3 operators)
  const mergedStyleSources = new Map<string, string>();
  if (options?.sceneDir) {
    for (const s of collectSceneImportedStyleSources(options.sceneDir)) {
      mergedStyleSources.set(s.filePath, s.sourceText);
    }
  }
  if (options?.styleSources) {
    for (const s of options.styleSources) {
      mergedStyleSources.set(s.filePath, s.sourceText);
    }
  }

  const styleOpAudits: LawStyleSourceAudit[] = [];
  for (const [filePath, sourceText] of mergedStyleSources.entries()) {
    const scanRes = scanStyleSourceForHardcodedWorldCoords(sourceText, filePath);
    styleOpAudits.push({
      filePath,
      hardcodedCoordHits: scanRes.hits.length,
      pass: scanRes.pass,
    });
    if (!scanRes.pass) {
      faults.push(buildHardcodedWorldCoordFault(scanRes));
    }
  }

  // Check 8: NO_CAMERA_DEPENDENT_SCENE_BAKING (world-space camera-invariance of scene geometry subdivision & Contact AO)
  const sceneSourceEval = evaluateSceneSourceCameraInvariance({
    sceneDir: options?.sceneDir,
    sceneSources: options?.sceneSources,
  });
  faults.push(...sceneSourceEval.faults);

  const meshAudits: LawMeshAudit[] = records.map((rec) => ({
    mesh: rec.name,
    material: rec.materialName,
    attachment: rec.attachment,
    supportParent: chosenParent.get(rec.name) ?? null,
    grounded: groundedSet.has(rec.name),
    triangles: rec.triangles.length,
    surfaceAreaM2: round3(rec.orthoBevel.surfaceAreaM2),
    orthoTriadAreaShare: round3(rec.orthoBevel.orthoTriadAreaShare),
    bevelCreaseMPerM2: round3(rec.orthoBevel.bevelCreaseMPerM2),
    minThicknessMm: thicknessByMesh.get(rec.name) ?? 0,
    embedMm: round1((chosenEmbedM.get(rec.name) ?? 0) * 1000),
    worldPos: rec.worldPos,
  }));

  const durationMs = Math.round((performance.now() - t0) * 10) / 10;
  return {
    sceneId: datum.sceneId,
    stage: 'LAW',
    status: faults.length === 0 ? 'PASS' : 'FAIL',
    durationMs,
    coverage: {
      totalMeshes: rawMeshes.length,
      checkedMeshes: meshAudits.length,
    },
    scaleDensity: {
      macroShare,
      mesoShare,
      microShare,
      mesoCreaseEdges: totalMesoCreases,
      microCreaseEdges: totalMicroCreases,
    },
    horizonClosure: horizonAudit,
    styleOps: styleOpAudits,
    sceneSources: sceneSourceEval.audits,
    gauges: gaugeAudits,
    meshes: meshAudits,
    faults,
  };
}

export function runLawSelfTests(): { pass: boolean; summaryLines: string[] } {
  const fixtures = buildLawSelfTestFixtures();
  const lines: string[] = [];
  let allOk = true;
  const t0 = performance.now();

  for (const fx of fixtures) {
    const group = fx.build();
    const report = evaluateSceneLaw(group, fx.datum, {
      styleSources: fx.styleSources,
      sceneSources: fx.sceneSources,
    });
    const coverageFull =
      report.coverage.totalMeshes > 0 &&
      report.coverage.checkedMeshes === report.coverage.totalMeshes;

    if (fx.expectPass) {
      const ok = report.status === 'PASS' && report.faults.length === 0 && coverageFull;
      if (!ok) allOk = false;
      lines.push(
        `  [${ok ? 'PASS' : 'FAIL'}] ${fx.id}: status=${report.status}, coverage=${report.coverage.checkedMeshes}/${report.coverage.totalMeshes}, gauges=${report.gauges.filter((g) => g.pass).length}/${report.gauges.length}, horizonVoid=${report.horizonClosure.missedRays}/${report.horizonClosure.totalRays}, macro=${(report.scaleDensity.macroShare * 100).toFixed(1)}% (${report.durationMs}ms)`,
      );
      if (!ok) {
        for (const f of report.faults) {
          lines.push(`      unexpected fault: ${f.rule} on ${f.mesh} (${f.physicalCause})`);
        }
      }
    } else {
      const matchingFault = report.faults.find(
        (f) =>
          f.rule === fx.expectedRule &&
          f.mesh === fx.expectedMesh &&
          f.owner === fx.expectedOwner,
      );
      const ok = report.status === 'FAIL' && coverageFull && Boolean(matchingFault);
      if (!ok) allOk = false;
      lines.push(
        `  [${ok ? 'PASS' : 'FAIL'}] ${fx.id}: caught expected ${fx.expectedRule} on "${fx.expectedMesh}" -> owner=${matchingFault?.owner ?? 'MISSING'} (${report.durationMs}ms)`,
      );
      if (!ok) {
        lines.push(
          `      expected: rule=${fx.expectedRule}, mesh=${fx.expectedMesh}, owner=${fx.expectedOwner}`,
        );
        lines.push(`      actual faults: ${JSON.stringify(report.faults)}`);
      }
    }
  }

  const totalMs = Math.round((performance.now() - t0) * 10) / 10;
  lines.unshift(`Law Calibration Self-Test (${fixtures.length} fixtures in ${totalMs}ms):`);
  return { pass: allOk, summaryLines: lines };
}

function printHelp(): void {
  console.log(`Usage:
  npx tsx scripts/verify-law.ts --scene <scene-id-or-dir> [--out <report.json>]
  npx tsx scripts/verify-law.ts --self-test
`);
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  if (argv.includes('--help') || argv.includes('-h')) {
    printHelp();
    return;
  }

  if (argv.includes('--self-test')) {
    const res = runLawSelfTests();
    for (const line of res.summaryLines) console.log(line);
    if (!res.pass) process.exit(1);
    console.log('PASS: verify-law self-test 100% true-positive / true-negative separation.');
    return;
  }

  const sceneIdx = argv.indexOf('--scene');
  if (sceneIdx < 0 || !argv[sceneIdx + 1]) {
    console.error('ERROR: Missing --scene <scene-id-or-dir> or --self-test.');
    printHelp();
    process.exit(1);
  }
  const sceneArg = argv[sceneIdx + 1];
  const outIdx = argv.indexOf('--out');
  const outPath = outIdx >= 0 && argv[outIdx + 1] ? path.resolve(ROOT, argv[outIdx + 1]) : null;

  const loaded = await loadSceneForLaw(ROOT, sceneArg);
  const report = evaluateSceneLaw(loaded.root, loaded.datum, { sceneDir: loaded.sceneDir });

  if (outPath) {
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  }

  console.log(
    `[LAW] ${report.sceneId}: ${report.status} | coverage=${report.coverage.checkedMeshes}/${report.coverage.totalMeshes} | ` +
      `gauges=${report.gauges.filter((g) => g.pass).length}/${report.gauges.length} | ` +
      `styleOps=${report.styleOps.filter((s) => s.pass).length}/${report.styleOps.length} | ` +
      `sceneSrc=${(report.sceneSources ?? []).filter((s) => s.pass).length}/${(report.sceneSources ?? []).length} | ` +
      `horizonVoid=${report.horizonClosure.missedRays}/${report.horizonClosure.totalRays} ` +
      `(ob45=${report.horizonClosure.oblique45MissedRays ?? 0}/${report.horizonClosure.oblique45TotalRays ?? 0}, ` +
      `360=${report.horizonClosure.roam360MissedRays ?? 0}/${report.horizonClosure.roam360TotalRays ?? 0}) | ` +
      `macro=${(report.scaleDensity.macroShare * 100).toFixed(1)}% mesoCreases=${report.scaleDensity.mesoCreaseEdges} microCreases=${report.scaleDensity.microCreaseEdges} | ` +
      `${report.durationMs}ms`,
  );

  for (const f of report.faults) {
    console.error(`  - [${f.rule}] mesh="${f.mesh}" owner=${f.owner}: ${f.physicalCause}`);
  }

  if (report.status !== 'PASS') {
    process.exit(1);
  }
}

const isDirectRun =
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isDirectRun) {
  main().catch((err) => {
    console.error(`ERROR: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  });
}
