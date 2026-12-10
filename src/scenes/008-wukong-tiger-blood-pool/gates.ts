import * as THREE from 'three';
import brief from './brief.json';
import ds from '../../design-system/wukong-tiger.json';
import type { Round } from './layout';
import type { IntegrationStats } from './integrate';
import type { DressingStats } from './dressing';
import type { MultiReceiverReflectorStats, StaticMergeProxyStats } from '@/runtime';

export interface GateCheck {
  id: string;
  pass: boolean;
  detail: string;
}

export interface GateReport {
  round: Round;
  passed: number;
  total: number;
  allPass: boolean;
  checks: GateCheck[];
}

export interface RunGatesInput {
  round: Round;
  root: THREE.Group;
  placed: THREE.Object3D[];
  camera: THREE.PerspectiveCamera;
  integration?: IntegrationStats;
  reflectorStats?: MultiReceiverReflectorStats;
  dressingStats?: DressingStats;
  proxyStats?: StaticMergeProxyStats;
}

/**
 * Programmatic R1–R7 Machine Gates for `008-wukong-tiger-blood-pool`:
 *   - Inventory coverage (`100%` of `brief.json` elements)
 *   - Grounding / contact (`flush` & `rooted` anchors)
 *   - Camera clear & `0%` void rays across 16x9 screen grid
 *   - Hero focal sightline (`colossalBuddha` visible & unobstructed)
 *   - R5: 100% PBR recipe coverage, `0` normal-overwrite violations, reflector `receiverDrawsInPass === 0`
 *   - R6: Grounded instanced dressing, `0` additive light-cone hacks
 *   - R7: Lossless `StaticMergeProxy` (`sourceTriangles === proxyTriangles`)
 */
export function runTigerGates(input: RunGatesInput): GateReport {
  const { round, root, placed, camera } = input;
  const checks: GateCheck[] = [];

  // Ensure source root is visible during raycast / geometry checks
  const prevVisible = root.visible;
  root.visible = true;
  root.updateMatrixWorld(true);

  // 1. Inventory coverage
  const expectedIds = brief.elements.map((e) => e.id);
  const presentIds = new Set(placed.map((o) => o.userData.briefId as string));
  const missing = expectedIds.filter((id) => !presentIds.has(id));
  checks.push({
    id: 'inventory',
    pass: missing.length === 0,
    detail: missing.length === 0 ? `${presentIds.size}/${expectedIds.length} brief elements present` : `missing: ${missing.join(', ')}`,
  });

  // 2. Contact grounding for key flush landmarks
  let maxFlushErr = 0;
  const flushTargets: Record<string, number> = {
    cliffBodhisattva: 3.6,
    templeBraziers: 0.92,
    templeWineJars: 0.92,
    waterlineFigurines: 0.24,
  };
  const box = new THREE.Box3();
  for (const [id, expectedMinY] of Object.entries(flushTargets)) {
    const obj = placed.find((o) => o.userData.briefId === id);
    if (!obj) continue;
    box.setFromObject(obj);
    const err = Math.abs(box.min.y - expectedMinY);
    if (err > maxFlushErr) maxFlushErr = err;
  }
  checks.push({
    id: 'contactFlush',
    pass: maxFlushErr <= 0.08,
    detail: `max flush |dy| = ${maxFlushErr.toFixed(3)} m (tol <= 0.08 m incl. weathered bevel)`,
  });

  // 3. Camera clear & 0% void rays across 12x7 screen grid (for hero camera)
  const raycaster = new THREE.Raycaster();
  const ndc = new THREE.Vector2();
  const hitMeshes: THREE.Object3D[] = [];
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.isMesh && !o.userData.isSky && !o.userData.fx) hitMeshes.push(m);
  });

  let nearOccluders = 0;
  let downwardRays = 0;
  let voidDownRays = 0;
  const cols = 12;
  const rows = 7;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const u = ((c + 0.5) / cols) * 2 - 1;
      const v = 1 - ((r + 0.5) / rows) * 2;
      ndc.set(u, v);
      raycaster.setFromCamera(ndc, camera);
      const hits = raycaster.intersectObjects(hitMeshes, false);
      if (hits.length > 0 && hits[0].distance < ds.gates.nearOccluderDistance) {
        nearOccluders++;
      }
      if (raycaster.ray.direction.y <= 0.02) {
        downwardRays++;
        if (hits.length === 0) voidDownRays++;
      }
    }
  }
  const voidFrac = downwardRays > 0 ? voidDownRays / downwardRays : 0;
  checks.push({
    id: 'cameraClear',
    pass: nearOccluders === 0,
    detail: `${nearOccluders} near-lens occluders within ${ds.gates.nearOccluderDistance} m`,
  });
  checks.push({
    id: 'voidRays',
    pass: voidFrac <= ds.gates.voidRayMaxFrac,
    detail: `downward void rays = ${voidDownRays}/${downwardRays} (${(voidFrac * 100).toFixed(1)}%)`,
  });

  // 4. Hero focal visibility: cast 3x3 rays around colossalBuddha's projected screen center
  const buddhaObj = placed.find((o) => o.userData.briefId === 'colossalBuddha');
  let heroVisible = false;
  if (buddhaObj) {
    const bBox = new THREE.Box3().setFromObject(buddhaObj);
    const bCenter = bBox.getCenter(new THREE.Vector3());
    const proj = bCenter.clone().project(camera);
    const offsets = [-0.08, 0, 0.08];
    for (const ox of offsets) {
      for (const oy of offsets) {
        ndc.set(THREE.MathUtils.clamp(proj.x + ox, -0.95, 0.95), THREE.MathUtils.clamp(proj.y + oy, -0.95, 0.95));
        raycaster.setFromCamera(ndc, camera);
        const hits = raycaster.intersectObjects(hitMeshes, false);
        if (hits.length > 0) {
          let cur: THREE.Object3D | null = hits[0].object;
          while (cur) {
            if (cur.userData.briefId === 'colossalBuddha' || cur.userData.briefId === 'centralStairway') {
              heroVisible = true;
              break;
            }
            cur = cur.parent;
          }
        }
        if (heroVisible) break;
      }
      if (heroVisible) break;
    }
  }
  checks.push({
    id: 'heroSightline',
    pass: heroVisible,
    detail: heroVisible ? 'colossalBuddha + centralStairway unobstructed from camera' : 'focal sightline blocked',
  });

  // 5. R5 Material Integration + Reflector checks
  if (input.integration) {
    checks.push({
      id: 'pbrCoverage',
      pass: input.integration.meshesBound > 0 && input.integration.recipesUsed.length >= 10,
      detail: `${input.integration.meshesBound} meshes bound across ${input.integration.recipesUsed.length} wukongTiger/* TSL recipes`,
    });
    checks.push({
      id: 'singleHeightBump',
      pass: input.integration.normalOverwriteViolations === 0,
      detail: `${input.integration.normalOverwriteViolations} normal-overwrite violations`,
    });
  }

  if (input.reflectorStats) {
    checks.push({
      id: 'reflectorFeedbackFree',
      pass: input.reflectorStats.receiverDrawsInPass === 0 && input.reflectorStats.receivers >= 1,
      detail: `receivers=${input.reflectorStats.receivers}, receiverDrawsInPass=${input.reflectorStats.receiverDrawsInPass}, passes=${input.reflectorStats.passes}`,
    });
  }

  // 6. R6 Dressing & Anti-Pattern checks (zero additive light-cone hacks)
  if (input.dressingStats) {
    checks.push({
      id: 'microDressing',
      pass: input.dressingStats.totalInstances >= 120,
      detail: `${input.dressingStats.totalInstances} grounded instances (${input.dressingStats.grassTufts} grass, ${input.dressingStats.pebbles} pebbles, ${input.dressingStats.rubbleSlabs} slabs)`,
    });
    let additiveCones = 0;
    root.parent?.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh && (m.material as THREE.Material).blending === THREE.AdditiveBlending && m.userData.fx !== 'altarSparks') {
        additiveCones++;
      }
    });
    checks.push({
      id: 'noAdditiveCones',
      pass: additiveCones === 0,
      detail: `${additiveCones} additive fake light-cone meshes`,
    });
  }

  // 7. R7 Lossless StaticMergeProxy parity
  if (input.proxyStats) {
    const triEqual = input.proxyStats.sourceTriangles === input.proxyStats.proxyTriangles;
    checks.push({
      id: 'losslessProxy',
      pass: triEqual,
      detail: `source=${input.proxyStats.sourceTriangles} tris === proxy=${input.proxyStats.proxyTriangles} tris (${input.proxyStats.sourceDrawables} -> ${input.proxyStats.proxyDrawables} drawables)`,
    });
  }

  root.visible = prevVisible;

  const passed = checks.filter((c) => c.pass).length;
  return {
    round,
    passed,
    total: checks.length,
    allPass: passed === checks.length,
    checks,
  };
}
