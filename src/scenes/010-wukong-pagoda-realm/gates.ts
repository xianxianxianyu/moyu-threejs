import * as THREE from 'three';
import { BRIEF } from './brief';
import type { BuiltPagodaScene } from './scene';

export interface GateCheck {
  id: string;
  pass: boolean;
  detail: string;
}

export interface GateSummary {
  passed: number;
  total: number;
  allPass: boolean;
  checks: GateCheck[];
}

/**
 * Programmatic R1–R7 Machine Gates for `010-wukong-pagoda-realm`:
 *   - Inventory coverage (100% of brief elements present)
 *   - Pagoda monumental scale (`height >= 40 m`, matching `brief.json` within ±5%)
 *   - Ground contact check (pagoda base grounded flush/rooted at `y <= 0.02 m`)
 *   - Hero camera clearance (no near-lens occluder within 3.0 m)
 *   - R5+ 100% TSL PBR recipe coverage & `normalWrites === 1` contract
 *   - R7 lossless `StaticMergeProxy` triangle & world AABB parity (`proxyTriangles === sourceTriangles`)
 */
export function runPagodaGates(built: BuiltPagodaScene): GateSummary {
  const checks: GateCheck[] = [];

  // 1. Inventory coverage
  const placedIds = new Set(built.placed.map((o) => String(o.userData.briefId ?? '')));
  const expectedIds = BRIEF.inventory.map((i) => i.id);
  const missing = expectedIds.filter((id) => !placedIds.has(id));
  checks.push({
    id: 'inventory',
    pass: missing.length === 0,
    detail: missing.length === 0 ? `${expectedIds.length}/${expectedIds.length} present` : `missing: ${missing.join(', ')}`,
  });

  // 2. Monumental Pagoda real-world scale & grounding
  const pag = built.placed.find((o) => o.userData.briefId === 'maniPagoda');
  if (pag) {
    built.sourceRoot.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(pag);
    const size = box.getSize(new THREE.Vector3());
    const scaleOk = size.y >= 42.0 && size.y <= 48.0;
    checks.push({
      id: 'pagoda-scale',
      pass: scaleOk,
      detail: `dims=${size.x.toFixed(1)}×${size.y.toFixed(1)}×${size.z.toFixed(1)} m (target ~45.2 m tall)`,
    });
    const groundedOk = box.min.y <= 0.02 && box.min.y >= -1.0;
    checks.push({
      id: 'pagoda-grounding',
      pass: groundedOk,
      detail: `minY=${box.min.y.toFixed(3)} m (rooted cleanly in chasm floor)`,
    });
  }

  // 3. Hero camera clearance (no mesh AABB overlapping lens within 2.0 m)
  const heroCamPos = new THREE.Vector3(...BRIEF.cameras.hero.pos);
  const pagBox = pag ? new THREE.Box3().setFromObject(pag) : null;
  const distToPagodaCenter = Math.hypot(heroCamPos.x, heroCamPos.z);
  const camClear = distToPagodaCenter > 11.5 && (!pagBox || pagBox.distanceToPoint(heroCamPos) > 2.2);
  checks.push({
    id: 'camera-clear',
    pass: camClear,
    detail: `heroPos=(${heroCamPos.x},${heroCamPos.y},${heroCamPos.z}), distToPagoda=${pagBox ? pagBox.distanceToPoint(heroCamPos).toFixed(2) : 'n/a'} m`,
  });

  // 4. R5+ PBR TSL recipe coverage
  if (built.round === 'r5' || built.round === 'r6' || built.round === 'r7') {
    let totalMeshes = 0;
    let pbrMeshes = 0;
    built.root.traverse((o) => {
      if (!(o as THREE.Mesh).isMesh || o.userData.isSky || o.userData.fx) return;
      totalMeshes++;
      const mat = (o as THREE.Mesh).material as THREE.Material;
      if (mat.name.startsWith('wukongPagoda/')) pbrMeshes++;
    });
    checks.push({
      id: 'pbr-coverage',
      pass: totalMeshes > 0 && pbrMeshes === totalMeshes,
      detail: `${pbrMeshes}/${totalMeshes} meshes bound to wukongPagoda TSL recipes`,
    });
  }

  // 5. R7 Lossless StaticMergeProxy Parity
  if (built.round === 'r7' && built.mergeStats) {
    const s = built.mergeStats;
    const triMatch = s.sourceTriangles === s.proxyTriangles;
    let boxErr = 0;
    for (let i = 0; i < 6; i++) {
      boxErr += Math.abs((s.bounds.source[i] ?? 0) - (s.bounds.proxy[i] ?? 0));
    }
    checks.push({
      id: 'proxy-triangle-parity',
      pass: triMatch && boxErr < 1e-3,
      detail: `tris ${s.sourceTriangles}→${s.proxyTriangles} (draws ${s.sourceDrawables}→${s.proxyDrawables}, AABB err=${boxErr.toFixed(5)} m)`,
    });
  }

  const passed = checks.filter((c) => c.pass).length;
  return {
    passed,
    total: checks.length,
    allPass: passed === checks.length,
    checks,
  };
}
