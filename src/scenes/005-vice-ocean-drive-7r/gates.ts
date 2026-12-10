import * as THREE from 'three/webgpu';
import ds from '@/design-system/vice-7r.json';
import { tags, slotSpec, VICE7R_ASSET_IDS } from '@/assets/vice7r';
import type { Slot, MaterialLibrary } from '@/assets/vice7r';
import assetManifest from '@/assets/manifest.json';
import { lintVice7r } from '@/design-system/lint-vice7r';
import { RECIPES } from '@/materials/vice7r/recipes';
import type { Brief, Round } from './layout';
import type { ReflectorPassStats } from './reflector';
import type { Lookdev } from './lookdev';
import type { PostInfo } from './post';
import type { ProxyStats } from './optimize';
import { aerialFogFactor } from './lighting';

export interface Gate { id: string; pass: boolean; value: unknown; threshold: string; detail?: unknown }
/** `skyMasks`: 80x45 first-hit grid per camera (1 = ray escapes to sky), consumed by the harness flat-block check. */
export interface GateReport { round: Round; pass: boolean; gates: Gate[]; ms: number; skyMasks?: Record<string, number[]> }
export interface GateContext { lib?: MaterialLibrary; reflector?: ReflectorPassStats; post?: PostInfo; proxy?: ProxyStats }

const G = ds.gates;

interface Ctx {
  meshes: THREE.Mesh[];
  owner: Map<THREE.Object3D, THREE.Object3D>; // mesh -> nearest ancestor carrying invId
  ray: THREE.Raycaster;
}

function entryOf(ctx: Ctx, o: THREE.Object3D): string {
  return tags(ctx.owner.get(o) ?? o).invId ?? o.name;
}

function firstHit(ctx: Ctx, origin: THREE.Vector3, dir: THREE.Vector3, filter?: (m: THREE.Mesh) => boolean, objects = ctx.meshes): THREE.Intersection | undefined {
  ctx.ray.set(origin, dir);
  ctx.ray.far = Infinity;
  for (const h of ctx.ray.intersectObjects(objects, false)) if (!filter || filter(h.object as THREE.Mesh)) return h;
  return undefined;
}

function cameraRays(ctx: Ctx, cam: THREE.Camera, nx: number, ny: number, each: (u: number, v: number, hit: THREE.Intersection | undefined, dirY: number) => void) {
  const ndc = new THREE.Vector2();
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    ndc.set(((i + 0.5) / nx) * 2 - 1, 1 - ((j + 0.5) / ny) * 2);
    ctx.ray.setFromCamera(ndc, cam);
    const dirY = ctx.ray.ray.direction.y;
    const hit = ctx.ray.intersectObjects(ctx.meshes, false)[0];
    each(i / nx, j / ny, hit, dirY);
  }
}

function worldSolids(o: THREE.Object3D): THREE.Box3[] {
  return (tags(o).solids ?? []).map((b) => b.clone().applyMatrix4(o.matrixWorld));
}

function linearLuma(hex: string): [number, THREE.Color] {
  const c = new THREE.Color(hex); // sRGB hex -> linear working space
  return [0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b, c];
}

export function runGates(round: Round, root: THREE.Object3D, brief: Brief, cams: Record<'hero' | 'top45' | 'closeup', THREE.Camera>, gctx: GateContext = {}): GateReport {
  const t0 = performance.now();
  root.updateMatrixWorld(true);
  const meshes: THREE.Mesh[] = [];
  const owner = new Map<THREE.Object3D, THREE.Object3D>();
  const entries: THREE.Object3D[] = [];
  const walk = (o: THREE.Object3D, own: THREE.Object3D | undefined) => {
    const t = tags(o);
    if (t.invId) { entries.push(o); own = o; }
    if ((o as THREE.Mesh).isMesh && !t.noRaycast) { meshes.push(o as THREE.Mesh); if (own) owner.set(o, own); }
    for (const c of o.children) walk(c, own);
  };
  walk(root, undefined);
  const ctx: Ctx = { meshes, owner, ray: new THREE.Raycaster() };
  const gates: Gate[] = [];
  const checks = new Set(G.rounds[round].checks);
  const want = (id: string) => checks.has(id);
  const byId = new Map(entries.map((e) => [tags(e).invId!, e]));
  const surfaces = meshes.filter((m) => tags(m).surface);

  // ---------------------------------------------------------------- inventory
  if (want('inventory')) {
    const counts: Record<string, number> = {};
    root.traverse((o) => { for (const [k, v] of Object.entries(tags(o).inv ?? {})) counts[k] = (counts[k] ?? 0) + v; });
    const stage = Number(round.slice(1));
    const expected = { ...(brief.inventory as Record<string, number>), ...(stage >= 6 ? (brief.inventoryDressing as Record<string, number>) : {}) };
    const diff = Object.entries(expected).filter(([k, v]) => (counts[k] ?? 0) !== v).map(([k, v]) => ({ category: k, expected: v, got: counts[k] ?? 0 }));
    const ids = [
      ...brief.hotels.map((h) => h.id), ...brief.backdropBuildings.map((h) => h.id), ...brief.cars.map((c) => c.id), ...brief.terraces.map((t) => t.id),
      ...brief.palms.map((p) => p.id), ...brief.streetLights.map((l) => l.id), ...brief.props.map((p) => p.id), ...brief.skyline.map((s) => s.id), ...brief.rearBlocks.map((s) => s.id),
      'seawall', 'street_section', 'pylon_coral_almas', 'canopy_coral_almas', 'canopy_strand', 'blade_marlin', 'blade_tides', 'parapet_belmont',
    ];
    const missing = ids.filter((id) => !byId.has(id));
    const total = Object.values(expected).reduce((a, b) => a + b, 0);
    const found = Object.entries(expected).reduce((a, [k, v]) => a + Math.min(v, counts[k] ?? 0), 0);
    gates.push({ id: 'inventory', pass: diff.length === 0 && missing.length === 0, value: { pct: +((100 * found) / total).toFixed(2), idsFound: ids.length - missing.length, idsExpected: ids.length }, threshold: '100% categories + ids', detail: { diff, missing, counts } });
  }

  // ---------------------------------------------------------------- ground contact
  if (want('contact')) {
    const results: { id: string; dy: number; surface: string }[] = [];
    const down = new THREE.Vector3(0, -1, 0);
    const m = new THREE.Matrix4(), b = new THREE.Box3(), anchor = new THREE.Vector3();
    const probe = (label: string, minY: number) => {
      const hit = firstHit(ctx, new THREE.Vector3(anchor.x, 500, anchor.z), down, undefined, surfaces);
      results.push({ id: label, dy: hit ? minY - hit.point.y : NaN, surface: hit ? tags(hit.object).surface! : 'none' });
    };
    root.traverse((o) => {
      if (!tags(o).grounded) return;
      // an instanced set = the per-slot InstancedMeshes built from one Parts; instance i is one physical item
      const set = ((o as THREE.InstancedMesh).isInstancedMesh ? [o] : o.children).filter((c): c is THREE.InstancedMesh => (c as THREE.InstancedMesh).isInstancedMesh);
      if (set.length) {
        const ib = new THREE.Box3();
        for (let i = 0; i < set[0].count; i++) {
          b.makeEmpty();
          for (const im of set) {
            if (!im.geometry.boundingBox) im.geometry.computeBoundingBox();
            im.getMatrixAt(i, m);
            m.premultiply(im.matrixWorld);
            b.union(ib.copy(im.geometry.boundingBox!).applyMatrix4(m));
          }
          anchor.setFromMatrixPosition(m);
          probe(`${entryOf(ctx, set[0])}:${o.name.split(':').pop()}#${i}`, b.min.y);
        }
      } else {
        b.setFromObject(o);
        o.getWorldPosition(anchor);
        probe(tags(o).invId ?? `${entryOf(ctx, o)}:${o.name}`, b.min.y);
      }
    });
    const bad = results.filter((r) => !(Math.abs(r.dy) <= G.contactToleranceM));
    const maxAbs = Math.max(...results.map((r) => Math.abs(r.dy)).filter(Number.isFinite));
    gates.push({ id: 'contact', pass: bad.length === 0, value: { checked: results.length, floating: bad.length, maxAbsDyM: +maxAbs.toFixed(4) }, threshold: `|dy| <= ${G.contactToleranceM} m`, detail: bad.slice(0, 40) });
  }

  // ---------------------------------------------------------------- solid AABB clipping + camera clearance
  const solidList: { id: string; box: THREE.Box3 }[] = [];
  for (const e of entries) for (const box of worldSolids(e)) solidList.push({ id: tags(e).invId!, box });
  if (want('clipping')) {
    const eps = G.clipEpsilonM;
    const pairs: { a: string; b: string; overlap: number[] }[] = [];
    for (let i = 0; i < solidList.length; i++) for (let j = i + 1; j < solidList.length; j++) {
      const A = solidList[i], B = solidList[j];
      if (A.id === B.id) continue;
      const ox = Math.min(A.box.max.x, B.box.max.x) - Math.max(A.box.min.x, B.box.min.x);
      const oy = Math.min(A.box.max.y, B.box.max.y) - Math.max(A.box.min.y, B.box.min.y);
      const oz = Math.min(A.box.max.z, B.box.max.z) - Math.max(A.box.min.z, B.box.min.z);
      if (ox > eps && oy > eps && oz > eps) pairs.push({ a: A.id, b: B.id, overlap: [+ox.toFixed(3), +oy.toFixed(3), +oz.toFixed(3)] });
    }
    gates.push({ id: 'clipping', pass: pairs.length === 0, value: { solids: solidList.length, illegalPairs: pairs.length }, threshold: `0 pairs overlapping > ${eps} m on all axes`, detail: pairs.slice(0, 30) });
  }
  if (want('cameraClear')) {
    const inside: { cam: string; id: string }[] = [];
    for (const [name, cam] of Object.entries(cams)) for (const s of solidList) if (s.box.clone().expandByScalar(0.3).containsPoint(cam.position)) inside.push({ cam: name, id: s.id });
    gates.push({ id: 'cameraClear', pass: inside.length === 0, value: inside.length, threshold: 'no camera within 0.3 m of a solid', detail: inside });
  }

  // ---------------------------------------------------------------- occlusion + void rays (16x9)
  const [gx, gy] = G.occlusion.grid;
  const occl: Record<string, { nearFrac: number; voidRays: number; skyFrac: number; minDist: number; topHits: [string, number][] }> = {};
  for (const [name, cam] of Object.entries(cams)) {
    let near = 0, voids = 0, sky = 0, minDist = Infinity;
    const hits: Record<string, number> = {};
    cameraRays(ctx, cam, gx, gy, (_u, _v, hit, dirY) => {
      if (!hit) { if (dirY < 0) voids++; else sky++; return; }
      minDist = Math.min(minDist, hit.distance);
      if (hit.distance < G.occlusion.nearM) near++;
      const id = entryOf(ctx, hit.object);
      hits[id] = (hits[id] ?? 0) + 1;
    });
    const n = gx * gy;
    occl[name] = { nearFrac: near / n, voidRays: voids, skyFrac: +(sky / n).toFixed(3), minDist: +minDist.toFixed(2), topHits: Object.entries(hits).sort((a, b) => b[1] - a[1]).slice(0, 8) };
  }
  if (want('occlusion')) gates.push({ id: 'occlusion', pass: occl.hero.nearFrac < G.occlusion.nearFracMax, value: { heroNearFrac: occl.hero.nearFrac, target: G.occlusion.nearFracTarget }, threshold: `hero rays hitting < ${G.occlusion.nearM} m: < ${G.occlusion.nearFracMax * 100}%`, detail: occl });
  if (want('voidRays')) {
    const v = Object.fromEntries(Object.entries(occl).map(([k, o]) => [k, o.voidRays]));
    gates.push({ id: 'voidRays', pass: Object.values(v).every((x) => x <= G.occlusion.voidRaysMax), value: v, threshold: '0 downward rays miss geometry (all cameras)' });
  }

  // ---------------------------------------------------------------- hero focal coverage + palm corners (32x18)
  const focalIds = new Set(brief.focal.hero);
  const isFocal = (o: THREE.Object3D) => {
    for (let p: THREE.Object3D | null = o; p; p = p.parent) if (tags(p).invId && focalIds.has(tags(p).invId!)) return true;
    return false;
  };
  const pc = G.palmCornerRegion;
  let focalHits = 0, cornerPalm = 0, palmAny = 0, cornerRays = 0;
  cameraRays(ctx, cams.hero, pc.grid[0], pc.grid[1], (u, v, hit) => {
    const corner = v < pc.fracY && (u < pc.fracX || u >= 1 - pc.fracX);
    if (corner) cornerRays++;
    if (!hit) return;
    if (isFocal(hit.object)) focalHits++;
    if (tags(hit.object).palm) { palmAny++; if (corner) cornerPalm++; }
  });
  const nF = pc.grid[0] * pc.grid[1];
  if (want('focalCoverage')) {
    const cov = focalHits / nF;
    gates.push({ id: 'focalCoverage', pass: cov >= G.focalCoverage[0] && cov <= G.focalCoverage[1], value: +cov.toFixed(3), threshold: `${G.focalCoverage[0]}..${G.focalCoverage[1]} of hero frame (first-hit rays on ${[...focalIds].join(', ')})` });
  }
  if (want('palmCorners')) gates.push({ id: 'palmCorners', pass: cornerPalm <= pc.maxHits, value: { cornerPalmHits: cornerPalm, cornerRays, palmRaysAnywhere: palmAny }, threshold: `0 palm hits in top ${pc.fracY * 100}% x outer ${pc.fracX * 100}% corners` });

  // ---------------------------------------------------------------- pylon fully framed (projected box) + visible
  if (want('pylonUncropped')) {
    const py = byId.get(brief.focal.pylon);
    let detail: unknown = 'pylon missing', pass = false;
    if (py) {
      const fb = (tags(py).focal ?? new THREE.Box3().setFromObject(py)).clone();
      const corners: THREE.Vector3[] = [];
      for (const x of [fb.min.x, fb.max.x]) for (const y of [fb.min.y, fb.max.y]) for (const z of [fb.min.z, fb.max.z]) corners.push(new THREE.Vector3(x, y, z).applyMatrix4(py.matrixWorld));
      const ndc = corners.map((c) => c.clone().project(cams.hero));
      const topNdc = Math.max(...ndc.map((p) => p.y)), minX = Math.min(...ndc.map((p) => p.x)), maxX = Math.max(...ndc.map((p) => p.x)), botNdc = Math.min(...ndc.map((p) => p.y));
      const margin = 1 - topNdc;
      // visibility: sample points on the camera-facing (south, +z) face from crown to base
      const wb = new THREE.Box3().setFromPoints(corners);
      let vis = 0, samples = 0;
      for (let k = 0; k <= 8; k++) {
        const pt = new THREE.Vector3(wb.min.x + (wb.max.x - wb.min.x) * 0.45, wb.max.y - 0.25 - k * ((wb.max.y - wb.min.y - 0.6) / 8), wb.max.z - 0.02);
        const dir = pt.clone().sub(cams.hero.position).normalize();
        const hit = firstHit(ctx, cams.hero.position, dir);
        samples++;
        if (hit && entryOf(ctx, hit.object) === brief.focal.pylon) vis++;
      }
      const topY = wb.max.y - (byId.get('street_section') ? brief.sections.westSidewalk.topY : 0);
      pass = margin >= G.pylonTopMarginNdc && minX > -1 && maxX < 1 && botNdc > -1 && vis / samples >= 0.75;
      detail = { topNdc: +topNdc.toFixed(3), skyMarginPx: Math.round((margin / 2) * 720), ndcX: [+minX.toFixed(3), +maxX.toFixed(3)], bottomNdc: +botNdc.toFixed(3), pylonTopAboveSidewalkM: +topY.toFixed(3), visibleSamples: `${vis}/${samples}` };
    }
    gates.push({ id: 'pylonUncropped', pass, value: detail, threshold: `all 8 corners inside frame, top margin >= ${G.pylonTopMarginNdc} NDC (${(G.pylonTopMarginNdc / 2) * 100}% height), >= 75% face samples visible` });
  }

  // ---------------------------------------------------------------- storefront interior depth
  if (want('storefrontDepth')) {
    const res: { id: string; depthM: number; hit: string }[] = [];
    for (const e of entries) {
      const sf = tags(e).storefronts;
      if (!sf) continue;
      const nm = new THREE.Matrix3().getNormalMatrix(e.matrixWorld);
      for (const p of sf) {
        const o = new THREE.Vector3(...p.origin).applyMatrix4(e.matrixWorld);
        const d = new THREE.Vector3(...p.dir).applyMatrix3(nm).normalize();
        const hit = firstHit(ctx, o, d, (m) => !tags(m).glass);
        res.push({ id: p.id, depthM: hit ? +(hit.distance - p.glassOffset).toFixed(3) : NaN, hit: hit ? hit.object.name : 'none' });
      }
    }
    const min = Math.min(...res.map((r) => r.depthM));
    gates.push({ id: 'storefrontDepth', pass: res.length > 0 && min >= G.storefrontDepthMinM, value: { storefronts: res.length, minDepthM: min, meanDepthM: +(res.reduce((a, r) => a + r.depthM, 0) / res.length).toFixed(3) }, threshold: `>= ${G.storefrontDepthMinM} m behind storefront glass plane`, detail: res });
  }

  // ---------------------------------------------------------------- real-world scale
  if (want('scale')) {
    const tol = G.scaleTolerance;
    const rows: { id: string; axis: string; expected: number; got: number; err: number }[] = [];
    const chk = (id: string, axis: 'x' | 'y' | 'z', expected: number) => {
      const a = tags(byId.get(id) ?? new THREE.Object3D()).asset;
      const got = a ? a.realDims[axis] : NaN;
      rows.push({ id, axis, expected, got, err: +(Math.abs(got - expected) / expected).toFixed(4) });
    };
    for (const h of brief.hotels) chk(h.id, 'z', h.z[1] - h.z[0]);
    for (const c of brief.cars) { chk(c.id, 'x', c.dims.length); chk(c.id, 'z', c.dims.width); chk(c.id, 'y', c.dims.height); }
    for (const p of brief.palms) chk(p.id, 'y', p.height);
    for (const l of brief.streetLights) chk(l.id, 'y', l.height);
    for (const p of brief.props) chk(p.id, 'y', brief.propDims[p.kind as keyof Brief['propDims']].y);
    chk('seawall', 'y', brief.sections.seawall.heightM);
    const py = byId.get(brief.focal.pylon);
    if (py) {
      const top = new THREE.Box3().setFromObject(py).max.y - brief.sections.westSidewalk.topY;
      rows.push({ id: brief.focal.pylon, axis: 'topY', expected: 15.5, got: +top.toFixed(3), err: +(Math.abs(top - 15.5) / 15.5).toFixed(4) });
    }
    const bad = rows.filter((r) => !(r.err <= tol));
    gates.push({ id: 'scale', pass: bad.length === 0, value: { checked: rows.length, outOfTolerance: bad.length, maxErr: Math.max(...rows.map((r) => r.err)) }, threshold: `measured realDims within ${tol * 100}% of brief`, detail: bad.length ? bad : rows.filter((r) => r.err > 0.02) });
  }

  // ---------------------------------------------------------------- asset contract
  if (want('assetMeta')) {
    const used = new Set<string>();
    const lacking: string[] = [];
    for (const e of entries) {
      const a = tags(e).asset;
      if (!a || !a.id || !a.version || !a.realDims) lacking.push(tags(e).invId!);
      else used.add(a.id);
    }
    root.traverse((o) => { const a = tags(o).asset; if (a) used.add(a.id); });
    const missing = VICE7R_ASSET_IDS.filter((id) => !used.has(id));
    gates.push({ id: 'assetMeta', pass: lacking.length === 0 && missing.length === 0, value: { entries: entries.length, lacking: lacking.length, assetIds: [...used].sort() }, threshold: 'every entry stamped {id,version,realDims}; all 10 vice7r assets used', detail: { lacking, missing } });
  }
  if (want('roundedForms')) {
    const per = brief.hotels.map((h) => ({ id: h.id, rounded: tags(byId.get(h.id) ?? new THREE.Object3D()).rounded ?? 0 }));
    const tower = brief.hotels.some((h) => 'roundedCorner' in h.features && 'tower' in h.features && (tags(byId.get(h.id)!).asset?.realDims.y ?? 0) >= 16);
    gates.push({ id: 'roundedForms', pass: per.every((p) => p.rounded >= 3) && tower, value: { perHotel: per, roundedCornerTower: tower }, threshold: '>= 3 rounded features per hotel and >= 1 rounded corner tower >= 16 m' });
  }
  if (want('lawnNotWater')) {
    const [luma, c] = linearLuma(slotSpec('lawn' as Slot).albedo);
    gates.push({ id: 'lawnNotWater', pass: luma >= 0.05 && c.g > c.b && c.g > c.r, value: { linearLuma: +luma.toFixed(3), rgbLinear: [c.r, c.g, c.b].map((x) => +x.toFixed(3)) }, threshold: 'lawn albedo green-dominant, linear luma >= 0.05' });
  }
  if (want('clayOverride')) {
    const bad: string[] = [];
    let clay = 0, emissive = 0, glass = 0;
    root.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      const mat = m.material as THREE.MeshStandardNodeMaterial;
      const slot = mat.name.split(':')[1] as Slot | undefined;
      const cls = slot && slot in ds.materials ? slotSpec(slot).class : undefined;
      if (cls === 'emissive') { emissive++; return; }
      const ok = mat.name.startsWith('clay:') && mat.color.getHexString() === ds.modes.clay.albedo.slice(1) && Math.abs(mat.roughness - ds.modes.clay.roughness) < 1e-6 && mat.metalness === 0;
      if (!ok) bad.push(m.name); else if (cls === 'glass') glass++; else clay++;
    });
    gates.push({ id: 'clayOverride', pass: bad.length === 0, value: { clayMeshes: clay, clearGlassMeshes: glass, emissiveMeshes: emissive, violations: bad.length }, threshold: `all non-emissive meshes ${ds.modes.clay.albedo} r${ds.modes.clay.roughness} m0`, detail: bad.slice(0, 20) });
  }
  // ---------------------------------------------------------------- R6 atmosphere / dressing / post
  if (want('dressing')) {
    const counts: Record<string, number> = {};
    root.traverse((o) => { for (const [k, v] of Object.entries(tags(o).inv ?? {})) if (k in brief.inventoryDressing) counts[k] = (counts[k] ?? 0) + v; });
    const exp = brief.inventoryDressing as Record<string, number>;
    gates.push({ id: 'dressing', pass: Object.entries(exp).every(([k, v]) => counts[k] === v), value: counts, threshold: `fallen leaflets / flyers / tabletop sets / steam wisps == ${JSON.stringify(exp)}` });
  }
  if (want('post')) {
    const p = gctx.post;
    const need = ['gtao', 'bloom(emissive)', 'grade', 'agx+vignette', 'smaa'];
    gates.push({ id: 'post', pass: !!p && p.enabled && need.every((n) => p.stages.includes(n)), value: p ?? 'no post pipeline', threshold: `RenderPipeline active with ${need.join(' -> ')}` });
  }
  if (want('fogDepth')) {
    const f = (G.rounds[round] as { fog?: { nearM: number; nearMax: number; farM: number; farMin: number } }).fog!;
    const profile = Number(round.slice(1)) >= 7 ? 'blueHourV4' : 'blueHourV3';
    const near = aerialFogFactor(f.nearM, 1.0, 1.65, profile), far = aerialFogFactor(f.farM, 1.0, 1.65, profile), tower = aerialFogFactor(600, 80, 1.65, profile);
    gates.push({ id: 'fogDepth', pass: near <= f.nearMax && far >= f.farMin && tower > 0.2, value: { profile, at20m: +near.toFixed(3), at700m: +far.toFixed(3), towerTop600m80m: +tower.toFixed(3) }, threshold: `aerial perspective: <= ${f.nearMax} at ${f.nearM} m (street stays crisp), >= ${f.farMin} at ${f.farM} m, tower tops hazed > 0.2` });
  }
  // ---------------------------------------------------------------- R4/R5 material gates
  if (want('materialLint')) gates.push(lintGate());
  if (want('normalComposition') && gctx.lib) gates.push(normalGate([...gctx.lib.built.entries()].map(([slot, b]) => ({ id: slot, layers: b.layers, normalWrites: b.normalWrites }))));
  if (want('pbrCoverage')) {
    const bad: string[] = [];
    let pbr = 0;
    const recipes = new Set<string>();
    root.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh || tags(m).noRaycast) return;
      const mat = m.material as THREE.Material;
      if (mat.name.startsWith('pbr:') && mat.userData.recipe) { pbr++; recipes.add(mat.userData.recipe as string); } else bad.push(`${m.name} (${mat.name})`);
    });
    gates.push({ id: 'pbrCoverage', pass: bad.length === 0 && recipes.size === RECIPES.size, value: { pbrMeshes: pbr, otherMeshes: bad.length, recipesInScene: recipes.size, recipesInManifest: RECIPES.size }, threshold: '100% of surface meshes on vice7r recipes; every recipe used in the scene', detail: { bad: bad.slice(0, 20), unused: [...RECIPES.keys()].filter((r) => !recipes.has(r)) } });
  }
  if (want('reflector')) {
    const s = gctx.reflector;
    gates.push({ id: 'reflector', pass: !!s && s.receivers > 0 && s.receiverDrawsInPass === 0 && s.receiverDrawsMain > 0 && s.passes > 0, value: s ?? 'no reflector', threshold: 'receivers > 0, 0 receiver draws inside mirror passes, > 0 receiver draws in main passes (callback is live)' });
  }
  if (want('assetManifest')) {
    const entries = assetManifest as unknown as Record<string, { status?: string; realDims?: { x: number; y: number; z: number }; params?: unknown[]; materials?: unknown[] }>;
    const rows = VICE7R_ASSET_IDS.map((id) => {
      const e = entries[`vice7r/${id}`];
      let live: { x: number; y: number; z: number } | undefined;
      root.traverse((o) => { const a = tags(o).asset; if (!live && a && a.id === id) live = a.realDims; });
      const drift = e?.realDims && live ? Math.max(Math.abs(e.realDims.x - live.x), Math.abs(e.realDims.y - live.y), Math.abs(e.realDims.z - live.z)) : NaN;
      return { id, status: e?.status, hasParams: Array.isArray(e?.params) && e.params.length > 0, hasMaterials: Array.isArray(e?.materials) && e.materials.length > 0, realDimsDriftM: +drift.toFixed(3) };
    });
    // promotion is monotonic: a promoted entry still satisfies the candidate contract (R7 promotion itself is gated by the harness)
    const bad = rows.filter((r) => (r.status !== 'candidate' && r.status !== 'promoted') || !r.hasParams || !r.hasMaterials || !(r.realDimsDriftM <= 0.01));
    gates.push({ id: 'assetManifest', pass: bad.length === 0, value: { entries: rows.length - bad.length, expected: rows.length }, threshold: '10 vice7r/* entries, status candidate or promoted, params + materials listed, realDims within 1 cm of live assets', detail: bad });
  }
  if (want('proxyFidelity')) {
    const p = gctx.proxy;
    const sameBounds = !!p && p.bounds.source.every((v, i) => Math.abs(v - p.bounds.proxy[i]) <= 1e-3);
    const accounted = !!p && p.sourceDrawables === p.merged.meshes + p.kept.instanced + p.kept.sprites;
    gates.push({ id: 'proxyFidelity', pass: !!p && accounted && sameBounds && p.sourceTriangles === p.proxyTriangles, value: p ? { sourceDrawables: p.sourceDrawables, proxyDrawables: p.proxyDrawables, merged: p.merged, kept: p.kept, sourceTriangles: p.sourceTriangles, proxyTriangles: p.proxyTriangles, sameBounds } : 'no render proxy', threshold: 'render proxy is a lossless bake of the gated world: every source drawable merged or kept exactly once, equal triangle count, equal world AABB', detail: p?.categories });
  }
  let skyMasks: Record<string, number[]> | undefined;
  if (want('flatBlocks')) {
    skyMasks = {};
    for (const name of ['hero', 'closeup'] as const) {
      const mask: number[] = [];
      cameraRays(ctx, cams[name], 80, 45, (_u, _v, hit) => mask.push(hit ? 0 : 1));
      skyMasks[name] = mask;
    }
  }
  const pass = gates.every((g) => g.pass);
  return { round, pass, gates, ms: Math.round(performance.now() - t0), skyMasks };
}

function lintGate(): Gate {
  const l = lintVice7r();
  return { id: 'materialLint', pass: l.errors.length === 0, value: { recipes: l.recipes, slots: l.slots, errors: l.errors.length }, threshold: 'all recipes + slots inside L0 pbrClassBounds (src/design-system/vice-7r.json)', detail: l.errors };
}

function normalGate(rows: { id: string; layers: string[]; normalWrites: number }[]): Gate {
  const bad = rows.filter((r) => r.normalWrites !== 1 || r.layers.length < 2);
  return { id: 'normalComposition', pass: rows.length > 0 && bad.length === 0, value: { materials: rows.length, violations: bad.length, minLayers: Math.min(...rows.map((r) => r.layers.length)) }, threshold: 'every material: normal written exactly once from the summed layer heights, >= 2 layers', detail: bad };
}

/** R4: LookDev sheet gates computed in-page (roughness variance is measured by the harness on lookdev-rough.png). */
export function runLookdevGates(ld: Lookdev): GateReport {
  const t0 = performance.now();
  const gates: Gate[] = [lintGate(), normalGate(ld.cells.map((c) => ({ id: c.label, layers: c.layers, normalWrites: c.normalWrites })))];
  const recipes = new Set(ld.cells.map((c) => c.recipe));
  let meshes = 0;
  ld.scene.traverse((o) => { if ((o as THREE.Mesh).isMesh) meshes++; });
  gates.push({ id: 'lookdevCoverage', pass: recipes.size === RECIPES.size && meshes === ld.cells.length * 3, value: { recipesShown: recipes.size, recipesInManifest: RECIPES.size, cells: ld.cells.length, meshes }, threshold: 'every vice7r recipe shown on sphere + rounded cube + bevel plate', detail: [...RECIPES.keys()].filter((r) => !recipes.has(r)) });
  const textured = ld.built.filter((b) => b.reflective || b.material.map !== null);
  gates.push({ id: 'proceduralOnly', pass: textured.length === 0, value: { materials: ld.built.length, uvTextured: textured.length }, threshold: '0 UV-tiled bitmap textures (world-space procedural only, so no visible tiling)' });
  return { round: 'r4', pass: gates.every((g) => g.pass), gates, ms: Math.round(performance.now() - t0) };
}
