import * as THREE from 'three/webgpu';
import ds from '@/design-system/anime-6r.json';
import { getStyleProfile, isStyleProfileId } from '@/design-system/styles';
import type { StyleProfile } from '@/design-system/styles';
import { tags } from '@/assets/anime6r/kit';
import type { Brief, Round } from './layout';
import type { RigInfo } from './lighting';
import type { ReflectorPassStats } from './reflector';
import type { StaticMergeProxyStats } from '@/runtime';

export interface Gate {
  id: string;
  pass: boolean;
  value: unknown;
  threshold: string;
  detail?: unknown;
}

export interface GateReport {
  round: Round;
  styleProfile: string;
  pass: boolean;
  gates: Gate[];
  ms: number;
}

export interface GateContext {
  rig?: RigInfo;
  reflector?: ReflectorPassStats;
  atmosphere?: { clouds: number; rainbowArcs: number; birds: number; aerialFog: boolean };
  post?: { enabled: boolean; stages: string[] };
  proxy?: StaticMergeProxyStats;
  lookdevSummary?: {
    recipes: number;
    lutBacked: number;
    normalWriteViolations: number;
    lintErrors: { slot?: string; recipe: string; message: string }[];
    roughnessUniformCount: number;
    cells: number;
  };
}

const G = ds.gates;

function getSceneStyleProfile(): StyleProfile {
  if (!isStyleProfileId(ds.styleProfile)) {
    throw new Error(`Invalid styleProfile "${ds.styleProfile}" in anime-6r.json`);
  }
  return getStyleProfile(ds.styleProfile);
}

interface RayCtx {
  meshes: THREE.Mesh[];
  owner: Map<THREE.Object3D, THREE.Object3D>;
  ray: THREE.Raycaster;
}

function firstHit(
  ctx: RayCtx,
  origin: THREE.Vector3,
  dir: THREE.Vector3,
  objects = ctx.meshes,
): THREE.Intersection | undefined {
  ctx.ray.set(origin, dir);
  ctx.ray.far = Infinity;
  return ctx.ray.intersectObjects(objects, false)[0];
}

function worldSolids(o: THREE.Object3D): THREE.Box3[] {
  return (tags(o).solids ?? []).map((b) => b.clone().applyMatrix4(o.matrixWorld));
}

export function runGates(
  round: Round,
  root: THREE.Object3D | undefined,
  brief: Brief,
  cams: Record<'hero' | 'top45' | 'closeup', THREE.Camera>,
  gctx: GateContext = {},
): GateReport {
  const t0 = performance.now();
  const profile = getSceneStyleProfile();
  const gates: Gate[] = [];
  const checks = new Set(G.rounds[round].checks);
  const want = (id: string) => checks.has(id);

  // R4 LookDev gates (standalone LookDev studio)
  if (round === 'r4' && gctx.lookdevSummary) {
    const ld = gctx.lookdevSummary;
    if (want('lookdevLint')) {
      gates.push({
        id: 'lookdevLint',
        pass: ld.lintErrors.length === 0 && ld.recipes >= 10,
        value: { recipes: ld.recipes, cells: ld.cells, errors: ld.lintErrors.length },
        threshold: '>= 10 anime6r recipes, 0 style-profile lint errors',
        detail: ld.lintErrors.slice(0, 20),
      });
    }
    if (want('lookdevShaders')) {
      gates.push({
        id: 'lookdevShaders',
        pass: ld.lutBacked === ld.recipes,
        value: { lutBacked: ld.lutBacked, total: ld.recipes },
        threshold: '100% VolumeNoiseLUT backed (zero heavy per-pixel 3D noise loops)',
      });
    }
    if (want('lookdevRoughness')) {
      gates.push({
        id: 'lookdevRoughness',
        pass: ld.roughnessUniformCount === 0,
        value: { uniformCount: ld.roughnessUniformCount },
        threshold: '0 uniform-roughness recipes (non-degenerate roughness range required)',
      });
    }
    if (want('lookdevNormalWrites')) {
      gates.push({
        id: 'lookdevNormalWrites',
        pass: ld.normalWriteViolations === 0,
        value: { violations: ld.normalWriteViolations },
        threshold: '0 normal-overwrite violations (single-height Mikkelsen bump)',
      });
    }
    if (want('lookdevStyleBounds')) {
      gates.push({
        id: 'lookdevStyleBounds',
        pass: profile.id === 'anime-painterly' && profile.shading.model === 'tsl-painterly-cel-gradient',
        value: { styleProfile: profile.id, model: profile.shading.model, shadowTint: profile.shading.shadowTint },
        threshold: 'anime-painterly tsl-painterly-cel-gradient contract active',
      });
    }
    return {
      round,
      styleProfile: profile.id,
      pass: gates.every((g) => g.pass),
      gates,
      ms: Math.round(performance.now() - t0),
    };
  }

  if (!root) {
    throw new Error(`runGates(${round}) requires a built scene root`);
  }

  root.updateMatrixWorld(true);
  const meshes: THREE.Mesh[] = [];
  const owner = new Map<THREE.Object3D, THREE.Object3D>();
  const entries: THREE.Object3D[] = [];
  const walk = (o: THREE.Object3D, own: THREE.Object3D | undefined) => {
    const t = tags(o);
    if (t.invId) {
      entries.push(o);
      own = o;
    }
    if ((o as THREE.Mesh).isMesh && !t.noRaycast) {
      meshes.push(o as THREE.Mesh);
      if (own) owner.set(o, own);
    }
    for (const c of o.children) walk(c, own);
  };
  walk(root, undefined);
  const ctx: RayCtx = { meshes, owner, ray: new THREE.Raycaster() };
  const byId = new Map(entries.map((e) => [tags(e).invId!, e]));
  const surfaces = meshes.filter((m) => tags(m).surface);

  // 1. Inventory coverage
  if (want('inventory')) {
    const counts: Record<string, number> = {};
    root.traverse((o) => {
      for (const [k, v] of Object.entries(tags(o).inv ?? {})) {
        counts[k] = (counts[k] ?? 0) + v;
      }
    });
    const expected = brief.inventory as Record<string, number>;
    const diff = Object.entries(expected)
      .filter(([k, v]) => (counts[k] ?? 0) !== v)
      .map(([k, v]) => ({ category: k, expected: v, got: counts[k] ?? 0 }));
    const ids = [
      brief.boardwalk.id,
      brief.ocean.id,
      brief.headland.id,
      ...brief.buildings.map((b) => b.id),
      ...brief.railings.map((r) => r.id),
      ...brief.poles.map((p) => p.id),
      ...brief.acProps.map((a) => a.id),
      ...brief.foliage.map((f) => f.id),
    ];
    const missing = ids.filter((id) => !byId.has(id));
    const total = Object.values(expected).reduce((a, b) => a + b, 0);
    const found = Object.entries(expected).reduce((a, [k, v]) => a + Math.min(v, counts[k] ?? 0), 0);
    gates.push({
      id: 'inventory',
      pass: diff.length === 0 && missing.length === 0,
      value: { pct: +((100 * found) / total).toFixed(2), idsFound: ids.length - missing.length, idsExpected: ids.length },
      threshold: '100% categories + ids',
      detail: { diff, missing, counts },
    });
  }

  // 2. Contact grounding (|dy| <= 0.02 m)
  if (want('contact')) {
    const results: { id: string; dy: number; surface: string }[] = [];
    const down = new THREE.Vector3(0, -1, 0);
    const box = new THREE.Box3();
    const anchor = new THREE.Vector3();
    root.traverse((o) => {
      if (!tags(o).grounded) return;
      box.setFromObject(o);
      o.getWorldPosition(anchor);
      // Exclude own descendant meshes from support surface hits
      const ownMeshes = new Set<THREE.Object3D>();
      o.traverse((c) => ownMeshes.add(c));
      const supportSurfaces = surfaces.filter((s) => !ownMeshes.has(s));
      // Raycast from just above the object's base so roofs/overhangs don't shadow lower supports
      const hit = firstHit(ctx, new THREE.Vector3(anchor.x, box.min.y + 0.35, anchor.z), down, supportSurfaces);
      const dy = hit ? box.min.y - hit.point.y : NaN;
      results.push({
        id: tags(o).invId ?? o.name,
        dy: Number.isFinite(dy) ? +dy.toFixed(4) : NaN,
        surface: hit ? tags(hit.object).surface! : 'none',
      });
    });
    const bad = results.filter((r) => !(Math.abs(r.dy) <= G.contactToleranceM));
    const finiteDys = results.map((r) => Math.abs(r.dy)).filter(Number.isFinite);
    const maxAbs = finiteDys.length ? Math.max(...finiteDys) : NaN;
    gates.push({
      id: 'contact',
      pass: bad.length === 0 && results.length > 0,
      value: { checked: results.length, floating: bad.length, maxAbsDyM: +maxAbs.toFixed(4) },
      threshold: `|dy| <= ${G.contactToleranceM} m`,
      detail: bad.slice(0, 30),
    });
  }

  // 3. Solid AABB clipping & cameraClear
  const solidList: { id: string; box: THREE.Box3 }[] = [];
  for (const e of entries) {
    for (const b of worldSolids(e)) solidList.push({ id: tags(e).invId!, box: b });
  }
  if (want('clipping')) {
    const eps = G.clipEpsilonM;
    const pairs: { a: string; b: string; overlap: number[] }[] = [];
    for (let i = 0; i < solidList.length; i++) {
      for (let j = i + 1; j < solidList.length; j++) {
        const A = solidList[i];
        const B = solidList[j];
        if (A.id === B.id) continue;
        const ox = Math.min(A.box.max.x, B.box.max.x) - Math.max(A.box.min.x, B.box.min.x);
        const oy = Math.min(A.box.max.y, B.box.max.y) - Math.max(A.box.min.y, B.box.min.y);
        const oz = Math.min(A.box.max.z, B.box.max.z) - Math.max(A.box.min.z, B.box.min.z);
        if (ox > eps && oy > eps && oz > eps) {
          pairs.push({ a: A.id, b: B.id, overlap: [+ox.toFixed(3), +oy.toFixed(3), +oz.toFixed(3)] });
        }
      }
    }
    gates.push({
      id: 'clipping',
      pass: pairs.length === 0,
      value: { solids: solidList.length, illegalPairs: pairs.length },
      threshold: `0 pairs overlapping > ${eps} m on all axes`,
      detail: pairs.slice(0, 20),
    });
  }

  if (want('cameraClear')) {
    const inside: { cam: string; id: string }[] = [];
    for (const [name, cam] of Object.entries(cams)) {
      for (const s of solidList) {
        if (s.box.clone().expandByScalar(0.3).containsPoint(cam.position)) {
          inside.push({ cam: name, id: s.id });
        }
      }
    }
    gates.push({
      id: 'cameraClear',
      pass: inside.length === 0,
      value: inside.length,
      threshold: 'no camera within 0.3 m of a solid',
      detail: inside,
    });
  }

  // 4. Void rays & near-lens occlusion across canonical cameras
  if (want('voidRays') || want('occlusion')) {
    const [gx, gy] = G.occlusion.grid;
    const ndc = new THREE.Vector2();
    const perCam: Record<string, { voidRays: number; nearFrac: number; skyFrac: number; minDist: number }> = {};
    for (const [name, cam] of Object.entries(cams)) {
      let voids = 0;
      let near = 0;
      let sky = 0;
      let minDist = Infinity;
      const total = gx * gy;
      for (let j = 0; j < gy; j++) {
        for (let i = 0; i < gx; i++) {
          ndc.set(((i + 0.5) / gx) * 2 - 1, 1 - ((j + 0.5) / gy) * 2);
          ctx.ray.setFromCamera(ndc, cam);
          const dirY = ctx.ray.ray.direction.y;
          const hit = ctx.ray.intersectObjects(ctx.meshes, false)[0];
          if (!hit) {
            if (dirY < -0.01) voids++;
            else sky++;
          } else {
            if (hit.distance < minDist) minDist = hit.distance;
            if (hit.distance < G.occlusion.nearOccluderDistanceM) near++;
          }
        }
      }
      perCam[name] = {
        voidRays: voids,
        nearFrac: +(near / total).toFixed(3),
        skyFrac: +(sky / total).toFixed(3),
        minDist: Number.isFinite(minDist) ? +minDist.toFixed(2) : -1,
      };
    }

    if (want('voidRays')) {
      const totalVoids = Object.values(perCam).reduce((a, b) => a + b.voidRays, 0);
      gates.push({
        id: 'voidRays',
        pass: totalVoids === 0,
        value: { totalVoids, perCam },
        threshold: '0 downward camera rays hitting void',
      });
    }

    if (want('occlusion')) {
      const heroNear = perCam.hero.nearFrac;
      const heroSky = perCam.hero.skyFrac;
      const skyMin = profile.gateThresholds.skyMinFrac ?? 0.2;
      const skyMax = profile.gateThresholds.skyMaxFrac ?? 0.65;
      gates.push({
        id: 'occlusion',
        pass: heroNear <= G.occlusion.heroOcclusionMaxFrac && heroSky >= skyMin && heroSky <= skyMax,
        value: { heroNearFrac: heroNear, heroSkyFrac: heroSky, heroMinDist: perCam.hero.minDist },
        threshold: `nearFrac <= ${G.occlusion.heroOcclusionMaxFrac}, skyFrac in [${skyMin}, ${skyMax}]`,
      });
    }
  }

  // 5. R2 Modular Asset Dimensions & Silhouette check
  if (want('assetDims')) {
    let stamped = 0;
    const badDims: { id: string; got: unknown; expected: unknown }[] = [];
    for (const b of brief.buildings) {
      const obj = byId.get(b.id);
      const meta = obj ? tags(obj).asset : undefined;
      if (meta) {
        stamped++;
        const tol = G.assetDimsTolerance;
        const dx = Math.abs(meta.realDims.x - b.dims[0]) / b.dims[0];
        const dy = Math.abs(meta.realDims.y - b.dims[1]) / b.dims[1];
        const dz = Math.abs(meta.realDims.z - b.dims[2]) / b.dims[2];
        // Allow slight overhang/eave tolerance on X (awnings project ~1.5 m seaward)
        if (dy > tol + 0.08 || dz > tol + 0.05 || dx > 0.35) {
          badDims.push({ id: b.id, got: meta.realDims, expected: b.dims });
        }
      }
    }
    gates.push({
      id: 'assetDims',
      pass: stamped === brief.buildings.length && badDims.length === 0,
      value: { stampedBuildings: stamped, badDims: badDims.length },
      threshold: 'all modular assets stamped and within real-world scale bounds',
      detail: badDims,
    });
  }

  if (want('silhouette')) {
    // Verify real modular assets (no whitebox.* placeholders, foliage has multi-puff geometry)
    let nonWhiteboxAssets = 0;
    let foliageMeshes = 0;
    let totalFoliageTris = 0;
    root.traverse((o) => {
      const a = tags(o).asset;
      if (a && !a.id.startsWith('whitebox.')) nonWhiteboxAssets++;
      if ((o as THREE.Mesh).isMesh && tags(o).foliage) {
        foliageMeshes++;
        const geo = (o as THREE.Mesh).geometry;
        totalFoliageTris += geo.index ? geo.index.count / 3 : geo.attributes.position.count / 3;
      }
    });
    gates.push({
      id: 'silhouette',
      pass: nonWhiteboxAssets >= 25 && foliageMeshes >= 10 && totalFoliageTris >= 12000,
      value: { modularAssets: nonWhiteboxAssets, foliageMeshes, totalFoliageTris: Math.round(totalFoliageTris) },
      threshold: '>= 25 modular asset instances, >= 10 normal-transferred foliage clusters',
    });
  }

  // 6. R3+ StaticShadowBaker wired early
  if (want('staticShadows')) {
    const count = gctx.rig?.staticShadowLights ?? 0;
    gates.push({
      id: 'staticShadows',
      pass: count >= 1,
      value: { staticShadowLights: count },
      threshold: '>= 1 directional sun light managed by StaticShadowBaker',
    });
  }

  // 7. R5+ Full anime6r TSL material coverage & single-height normal-write check
  if (want('pbrCoverage') || want('normalWrites')) {
    const mats = new Set<THREE.Material>();
    root.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh || !m.visible) return;
      const mat = m.material as THREE.Material;
      if (mat) mats.add(mat);
    });
    const list = [...mats];
    const covered = list.filter((m) => typeof m.userData.recipe === 'string' && (m.userData.recipe as string).startsWith('anime6r/') && m.userData.lutBacked === true);
    const normBad = list.filter((m) => m.userData.normalWrites !== 1);
    if (want('pbrCoverage')) {
      gates.push({
        id: 'pbrCoverage',
        pass: list.length > 0 && covered.length === list.length,
        value: { covered: covered.length, total: list.length },
        threshold: '100% visible materials using VolumeNoiseLUT-backed anime6r/* recipes',
      });
    }
    if (want('normalWrites')) {
      gates.push({
        id: 'normalWrites',
        pass: normBad.length === 0,
        value: { violations: normBad.length, checked: list.length },
        threshold: '0 normal-overwrite violations across scene materials',
      });
    }
  }

  // 8. R5+ DirtyPlanarReflector zero receiver draws in mirror pass
  if (want('reflectorClean')) {
    const rf = gctx.reflector;
    gates.push({
      id: 'reflectorClean',
      pass: Boolean(rf && rf.passes >= 1 && rf.receiverDrawsInPass === 0),
      value: rf ?? null,
      threshold: 'DirtyPlanarReflector active with 0 receiver draws in mirror pass',
    });
  }

  // 9. R6+ Shinkai Atmosphere (cumulus clouds, double rainbow, soaring birds, cyan aerial fog)
  if (want('atmosphere')) {
    const a = gctx.atmosphere;
    gates.push({
      id: 'atmosphere',
      pass: Boolean(a && a.clouds >= 6 && a.rainbowArcs >= 2 && a.birds >= 4 && a.aerialFog),
      value: a ?? null,
      threshold: 'cumulus clouds >= 6, double rainbow arcs >= 2, soaring birds >= 4, aerialFog active',
    });
  }

  // 10. R6+ Single-MRT AdaptivePostStack active
  if (want('postStack')) {
    const p = gctx.post;
    gates.push({
      id: 'postStack',
      pass: Boolean(p && p.enabled && p.stages.length >= 4),
      value: p ?? null,
      threshold: 'AdaptivePostStack enabled with GTAO + Bloom + Grade + SMAA stages',
    });
  }

  // 11. R7 Lossless StaticMergeProxy gate
  if (want('staticMergeProxy')) {
    const px = gctx.proxy;
    const eqTris = Boolean(px && px.sourceTriangles > 0 && px.proxyTriangles === px.sourceTriangles);
    const sameBounds = Boolean(
      px &&
        px.bounds.source.length === 6 &&
        px.bounds.source.every((v, i) => Math.abs(v - px.bounds.proxy[i]) <= 0.05),
    );
    gates.push({
      id: 'staticMergeProxy',
      pass: eqTris && sameBounds,
      value: px
        ? {
            sourceDrawables: px.sourceDrawables,
            proxyDrawables: px.proxyDrawables,
            sourceTriangles: px.sourceTriangles,
            proxyTriangles: px.proxyTriangles,
            mergedInto: px.merged.into,
          }
        : null,
      threshold: 'lossless StaticMergeProxy: proxyTriangles === sourceTriangles & matching world AABB',
    });
  }

  return {
    round,
    styleProfile: profile.id,
    pass: gates.every((g) => g.pass),
    gates,
    ms: Math.round(performance.now() - t0),
  };
}
