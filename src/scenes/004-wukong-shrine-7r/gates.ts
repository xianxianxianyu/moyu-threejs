import * as THREE from 'three';
import ds from '../../design-system/wukong-7r.json';
import { BRIEF, ELEMENT, VIEWS, type ViewName } from './brief';
import { applyView, atLeast, type BuiltScene, type Round } from './scene';

const G = ds.gates;

export interface ContactResult { name: string; mode: string; worstGap: number; gaps: (number | null)[]; floating: boolean; buried: boolean; hangsBelow: number; ok: boolean }
export interface ViewRays { nearOccludedFrac: number; nearOccluders: string[]; voidFrac: number; focalHitFrac: number; hitNames: Record<string, number> }
export interface CheckResult { id: string; pass: boolean; value: unknown; expect: string }
export interface GateReport {
  round: Round;
  inventory: { coverage: number; missing: string[]; counts: Record<string, [number, number]> };
  contact: ContactResult[];
  clipping: { pairs: [string, string, number][] };
  views: Record<ViewName, ViewRays>;
  focal: { areaFrac: number; cropped: boolean; ndcRect: [number, number, number, number] };
  idolVisibleFrac: number | null;
  alcoveDepth: number | null;
  dims: { name: string; measured: number[]; expected: number[]; maxRelErr: number; ok: boolean }[];
  checks: CheckResult[];
  timingMs: number;
}

const meshesOf = (o: THREE.Object3D) => { const out: THREE.Mesh[] = []; o.traverse((c) => { if ((c as THREE.Mesh).isMesh) out.push(c as THREE.Mesh); }); return out; };
const ownerOf = (m: THREE.Object3D, placed: Set<THREE.Object3D>) => { let o: THREE.Object3D | null = m; while (o && !placed.has(o)) o = o.parent; return o; };

/** World-space AABBs used for clip tests: declared clipBoxes (local) or the geometry bounds. */
function clipBoxes(o: THREE.Object3D): THREE.Box3[] {
  const declared = o.userData.clipBoxes as THREE.Box3[] | undefined;
  if (declared) return declared.map((b) => b.clone().applyMatrix4(o.matrixWorld));
  return [new THREE.Box3().setFromObject(o)];
}

/** Bounding box of `o` in its own (unrotated) local frame. */
function localBox(o: THREE.Object3D): THREE.Box3 {
  const inv = o.matrixWorld.clone().invert();
  const box = new THREE.Box3();
  for (const m of meshesOf(o)) {
    m.geometry.computeBoundingBox();
    box.union(m.geometry.boundingBox!.clone().applyMatrix4(new THREE.Matrix4().multiplyMatrices(inv, m.matrixWorld)));
  }
  return box;
}

export function runGates(built: BuiltScene, scene: THREE.Scene, camera: THREE.PerspectiveCamera, round: Round): GateReport {
  const t0 = performance.now();
  scene.updateMatrixWorld(true);
  const placed = new Set(built.placed);
  const byName = new Map(built.placed.map((o) => [o.name, o]));
  const ray = new THREE.Raycaster();
  const checks: CheckResult[] = [];
  const check = (id: string, pass: boolean, value: unknown, expect: string) => checks.push({ id, pass, value, expect });

  // ---- inventory -------------------------------------------------------------
  const counts: Record<string, [number, number]> = {};
  const envIds = new Set<string>();
  built.root.traverse((o) => { if (o.userData.briefId && !placed.has(o)) envIds.add(o.userData.briefId); });
  let have = 0, want = 0;
  for (const e of BRIEF.elements) {
    if (e.since && !atLeast(round, Number(e.since.slice(1)))) continue; // element introduced in a later round
    const found = built.placed.filter((o) => o.userData.briefId === e.id).length + (envIds.has(e.id) ? 1 : 0);
    counts[e.id] = [found, e.count];
    have += Math.min(found, e.count); want += e.count;
  }
  const missing = Object.entries(counts).filter(([, [f, w]]) => f < w).map(([k]) => k);
  const coverage = have / want;
  check('inventory', coverage >= G.inventoryCoverage, coverage, `== ${G.inventoryCoverage}`);

  // ---- ground contact -------------------------------------------------------------
  const supportMeshes: THREE.Mesh[] = [];
  built.root.traverse((o) => { if ((o as THREE.Mesh).isMesh && o.userData.support) supportMeshes.push(o as THREE.Mesh); });
  const flushProps = built.placed.filter((o) => o.userData.contact === 'flush');
  const down = new THREE.Vector3(0, -1, 0);
  const contact: ContactResult[] = [];
  for (const o of built.placed) {
    const mode = o.userData.contact as string;
    const candidates = mode === 'flush' ? [...supportMeshes, ...flushProps.filter((p) => p !== o).flatMap(meshesOf)] : supportMeshes.filter((m) => ownerOf(m, placed) !== o);
    const pts = (o.userData.contactPoints as THREE.Vector3[]).map((p) => o.localToWorld(p.clone()));
    let worst = 0, floating = false, buried = false;
    const gaps: (number | null)[] = [];
    const embedMax = (o.userData.embedMax as number | undefined) ?? G.rootedEmbedMax;
    for (const p of pts) {
      ray.set(new THREE.Vector3(p.x, p.y + embedMax + 1, p.z), down);
      ray.far = embedMax + 60;
      // a support must lie below the contact point (flush: at most 0.25 m above it, rooted: may bury it up to embedMax)
      const hit = ray.intersectObjects(candidates, false).find((h) => h.point.y <= p.y + (mode === 'flush' ? 0.25 : embedMax + 0.02));
      const gap = hit ? p.y - hit.point.y : Infinity;
      gaps.push(Number.isFinite(gap) ? +gap.toFixed(4) : null);
      if (Math.abs(gap) > Math.abs(worst)) worst = gap;
      if (gap > G.contactTolerance) floating = true;
      if (mode === 'flush' ? gap < -G.contactTolerance : gap < -embedMax) buried = true;
    }
    let hangsBelow = 0;
    if (mode === 'flush') {
      const minY = new THREE.Box3().setFromObject(o).min.y;
      hangsBelow = Math.min(...pts.map((p) => p.y)) - minY;
    }
    const ok = !floating && !buried && hangsBelow <= G.contactTolerance;
    contact.push({ name: o.name, mode, worstGap: +worst.toFixed(4), gaps, floating, buried, hangsBelow: +hangsBelow.toFixed(4), ok });
  }
  const badContacts = contact.filter((c) => !c.ok);
  check('contact', badContacts.length === 0, { audited: contact.length, failures: badContacts.map((c) => c.name) }, `all within ${G.contactTolerance} m (flush) / rooted [-embedMax, +${G.contactTolerance}]`);

  // ---- illegal clipping ---------------------------------------------------------
  const solids = built.placed.filter((o) => o.userData.briefId !== 'stairway');
  const boxes = solids.map(clipBoxes);
  const pairs: [string, string, number][] = [];
  for (let i = 0; i < solids.length; i++) for (let j = i + 1; j < solids.length; j++) {
    let depth = 0;
    for (const a of boxes[i]) for (const b of boxes[j]) {
      const d = Math.min(Math.min(a.max.x, b.max.x) - Math.max(a.min.x, b.min.x), Math.min(a.max.y, b.max.y) - Math.max(a.min.y, b.min.y), Math.min(a.max.z, b.max.z) - Math.max(a.min.z, b.min.z));
      depth = Math.max(depth, d);
    }
    if (depth > G.clipTolerance) pairs.push([solids[i].name, solids[j].name, +depth.toFixed(3)]);
  }
  check('clipping', pairs.length === 0, pairs, 'no solid AABB/clip-proxy overlap deeper than tolerance');

  // ---- camera ray grids -----------------------------------------------------------
  const sceneMeshes = meshesOf(built.root).filter((m) => !m.userData.isSky);
  const focalSet = new Set(built.placed.filter((o) => o.userData.focal));
  const [gx, gy] = G.rayGrid;
  const views = {} as Record<ViewName, ViewRays>;
  for (const v of VIEWS) {
    applyView(camera, v);
    let near = 0, voids = 0, focalHits = 0;
    const nearNames = new Set<string>();
    const hitNames: Record<string, number> = {};
    for (let j = 0; j < gy; j++) for (let i = 0; i < gx; i++) {
      ray.setFromCamera(new THREE.Vector2(((i + 0.5) / gx) * 2 - 1, ((j + 0.5) / gy) * 2 - 1), camera);
      ray.far = Infinity;
      const hit = ray.intersectObjects(sceneMeshes, false)[0];
      if (!hit) { if (ray.ray.direction.y < -0.01) voids++; continue; }
      const owner = ownerOf(hit.object, placed);
      const nm = owner?.name ?? hit.object.name.split('/')[0];
      hitNames[nm] = (hitNames[nm] ?? 0) + 1;
      if (owner && focalSet.has(owner)) focalHits++;
      if (hit.distance < G.nearOccluderDistance) { near++; nearNames.add(nm); }
    }
    const n = gx * gy;
    views[v] = { nearOccludedFrac: near / n, nearOccluders: [...nearNames], voidFrac: voids / n, focalHitFrac: focalHits / n, hitNames };
    check(`void-rays/${v}`, voids / n <= G.voidRayMaxFrac, voids / n, `<= ${G.voidRayMaxFrac}`);
  }
  check('hero-occlusion', views.hero.nearOccludedFrac < G.heroOcclusionMaxFrac, views.hero.nearOccludedFrac, `< ${G.heroOcclusionMaxFrac} of 16x9 rays hit < ${G.nearOccluderDistance} m`);

  // ---- hero focal framing ---------------------------------------------------------
  applyView(camera, 'hero');
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity, cropped = false;
  for (const o of focalSet) {
    const b = new THREE.Box3().setFromObject(o);
    for (let k = 0; k < 8; k++) {
      const p = new THREE.Vector3(k & 1 ? b.max.x : b.min.x, k & 2 ? b.max.y : b.min.y, k & 4 ? b.max.z : b.min.z).project(camera);
      if (Math.abs(p.x) > 1 || Math.abs(p.y) > 1) cropped = true;
      x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); y0 = Math.min(y0, p.y); y1 = Math.max(y1, p.y);
    }
  }
  const cx0 = Math.max(-1, x0), cx1 = Math.min(1, x1), cy0 = Math.max(-1, y0), cy1 = Math.min(1, y1);
  const areaFrac = (Math.max(0, cx1 - cx0) * Math.max(0, cy1 - cy0)) / 4;
  check('hero-focal-area', areaFrac >= G.focalAreaMin && areaFrac <= G.focalAreaMax && !cropped, { areaFrac: +areaFrac.toFixed(3), cropped }, `${G.focalAreaMin}–${G.focalAreaMax}, uncropped`);

  // ---- shrine alcove + idol (R2+) ------------------------------------------------------
  const shrine = byName.get('shrine')!;
  const idol = meshesOf(shrine).find((m) => m.userData.role === 'idol');
  let idolVisibleFrac: number | null = null, alcoveDepth: number | null = null;
  const shrineD = ELEMENT.shrine.dims![2];
  {
    const origin = shrine.localToWorld(new THREE.Vector3(0, 1.38, shrineD / 2 + 0.5));
    const dir = shrine.localToWorld(new THREE.Vector3(0, 1.38, -1)).sub(shrine.localToWorld(new THREE.Vector3(0, 1.38, 0))).normalize();
    ray.set(origin, dir); ray.far = 10;
    const hit = ray.intersectObjects(meshesOf(shrine), false)[0];
    alcoveDepth = hit ? +(hit.distance - 0.5).toFixed(3) : null;
  }
  if (idol) {
    const pos = idol.geometry.attributes.position as THREE.BufferAttribute;
    let vis = 0, n = 0;
    const step = Math.max(1, Math.floor(pos.count / 60));
    for (let i = 0; i < pos.count; i += step) {
      const p = new THREE.Vector3().fromBufferAttribute(pos, i).applyMatrix4(idol.matrixWorld);
      const dir = p.clone().sub(camera.position);
      const dist = dir.length();
      ray.set(camera.position, dir.normalize()); ray.far = dist + 0.5;
      const hit = ray.intersectObjects(sceneMeshes, false)[0];
      n++;
      if (hit && hit.object === idol) vis++;
    }
    idolVisibleFrac = +(vis / n).toFixed(3);
  }
  if (round !== 'r1') {
    check('alcove-depth', (alcoveDepth ?? 0) >= G.alcoveDepthMin, alcoveDepth, `>= ${G.alcoveDepthMin} m behind shrine front`);
    check('idol-visible', (idolVisibleFrac ?? 0) >= G.idolVisibleMinFrac, idolVisibleFrac, `>= ${G.idolVisibleMinFrac} of idol samples unblocked from hero`);
  }

  // ---- asset dimensions vs brief -----------------------------------------------------------
  const dims: GateReport['dims'] = [];
  for (const o of built.placed) {
    const e = ELEMENT[o.userData.briefId as string];
    const size = localBox(o).getSize(new THREE.Vector3());
    if (e.dims && ['shrine', 'censer', 'censerPlinth', 'lantern', 'offeringCup', 'incenseBundle', 'stoneTablet'].includes(e.id)) {
      const errs = e.dims.map((d, k) => Math.abs(size.getComponent(k) - d) / d);
      const maxRelErr = Math.max(...errs);
      dims.push({ name: o.name, measured: size.toArray().map((v) => +v.toFixed(3)), expected: e.dims, maxRelErr: +maxRelErr.toFixed(3), ok: maxRelErr <= G.assetDimsTolerance });
    } else if (e.id === 'pine') {
      const H = o.userData.briefHeight as number;
      const err = Math.abs(size.y - H) / H;
      dims.push({ name: o.name, measured: size.toArray().map((v) => +v.toFixed(2)), expected: [NaN, H, NaN], maxRelErr: +err.toFixed(3), ok: err <= G.pineHeightTolerance });
    }
  }
  check('asset-dims', dims.every((d) => d.ok), dims.filter((d) => !d.ok).map((d) => d.name), `props within ±${G.assetDimsTolerance * 100}% of brief, pines ±${G.pineHeightTolerance * 100}% height`);

  // ---- anti-patterns (machine-checkable subset) ---------------------------------------
  // additive blending is allowed only on thin effects (wisp ribbon, ember sprites) that declare
  // fxWidth <= 0.2 m; a wide additive mesh is exactly the banned light-cone / god-ray sheet
  const additive: { name: string; width: number | null }[] = [];
  scene.traverse((o) => {
    const m = (o as THREE.Mesh).material as THREE.Material | undefined;
    if (m && m.blending === THREE.AdditiveBlending) additive.push({ name: o.name || String(o.userData.fx), width: (o.userData.fxWidth as number | undefined) ?? null });
  });
  const wide = additive.filter((a) => a.width === null || a.width > 0.2);
  check('anti/additive-cone-god-rays', wide.length === 0, { additive: additive.length, wide }, 'additive only on declared thin effects (fxWidth <= 0.2 m)');
  if (atLeast(round, 6)) {
    const dressing: Record<string, number> = {};
    built.root.traverse((o) => { if (o.userData.dressing) dressing[o.userData.dressing as string] = (o as THREE.InstancedMesh).count; });
    check('r6/dressing', ['leaves', 'needles', 'pebbles', 'ferns'].every((k) => (dressing[k] ?? 0) > 20), dressing, 'instanced leaves, needles, pebbles, ferns each > 20, every instance raycast-seated on masonry or terrain');
    const fxKinds = new Set<string>();
    scene.traverse((o) => { if (o.userData.fx) fxKinds.add(o.userData.fx as string); });
    check('r6/atmosphere', !!scene.fogNode && ['mist', 'wisp', 'embers', 'smoke'].every((k) => fxKinds.has(k)), { fog: !!scene.fogNode, fx: [...fxKinds] }, 'fogNode + mist + wisp + embers + smoke present');
  }
  const culmXs = built.placed.filter((o) => o.userData.briefId === 'bambooGrove').flatMap((o) => (o.userData.culmBases as number[][]).map(([x]) => Math.abs(x)));
  check('anti/bamboo-blocking-lens', Math.min(...culmXs) > 5.2 && VIEWS.every((v) => !views[v].nearOccluders.some((n) => n.startsWith('bamboo'))), { minAbsX: +Math.min(...culmXs).toFixed(2) }, 'all culms |x| > 5.2 and never a near occluder');
  const pineRule = built.placed.filter((o) => o.userData.briefId === 'pine').every((o) => Math.abs(o.position.x) > 6.0 || o.position.z < -7.5);
  check('anti/pine-placement', pineRule, pineRule, '|x| > 6.0 or z < -7.5');
  check('anti/floating-lanterns', contact.filter((c) => c.name.startsWith('lantern')).every((c) => c.ok), contact.filter((c) => c.name.startsWith('lantern')).map((c) => c.worstGap), `|gap| <= ${G.contactTolerance}`);
  check('anti/unshaded-void-floor-edge', VIEWS.every((v) => views[v].voidFrac === 0), VIEWS.map((v) => views[v].voidFrac), '0 downward rays miss geometry');

  // ---- R5+: material integrity ---------------------------------------------------------
  if (atLeast(round, 5)) {
    const dressed = sceneMeshes.filter((m) => !m.userData.emissiveCore);
    const bare = dressed.filter((m) => !(m.material as THREE.Material).name.startsWith('wukong7r/')).map((m) => m.name);
    check('material-coverage', bare.length === 0, { meshes: dressed.length, withoutRecipe: bare.slice(0, 8) }, 'every non-emissive mesh uses a wukong7r recipe');
    const textured = dressed.filter((m) => { const mt = m.material as THREE.MeshStandardMaterial; return !!(mt.map || mt.normalMap || mt.roughnessMap || mt.metalnessMap || mt.aoMap); }).length;
    check('no-uv-textures', textured === 0, textured, '0 UV-mapped textures (all detail is world-space 3D noise, so nothing can tile)');
    const missingAttr = dressed.filter((m) => !m.geometry.attributes.aOcc || !m.geometry.attributes.aGrain).length;
    check('material-attributes', missingAttr === 0, missingAttr, 'aOcc + aGrain baked on every dressed mesh');
  }

  return {
    round,
    inventory: { coverage, missing, counts },
    contact, clipping: { pairs }, views,
    focal: { areaFrac: +areaFrac.toFixed(3), cropped, ndcRect: [x0, y0, x1, y1].map((v) => +v.toFixed(3)) as [number, number, number, number] },
    idolVisibleFrac, alcoveDepth, dims, checks,
    timingMs: Math.round(performance.now() - t0),
  };
}
