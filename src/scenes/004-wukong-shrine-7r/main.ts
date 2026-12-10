import * as THREE from 'three';
import { WebGPURenderer } from 'three/webgpu';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { VIEWS, type ViewName } from './brief';
import { atLeast, applyNeutralOverride, applySilhouette, applyView, buildScene, setupLighting, type RenderMode, type Round } from './scene';
import { applyDepthMask, applyIdMask, applyRecipeMaterials } from './integrate';
import { addLabels, buildLookdev, type Aov, type LookdevInfo, type LookdevLight } from './lookdev';
import { runGates, type GateReport } from './gates';
import { createDressing, type DressingStats } from './dressing';
import { createAtmosphere } from './atmosphere';
import { createPost, type Post } from './post';
import { assignLayers, LAYER, mergeStatic, type MergeStats } from './optimize';

export interface SceneStats { trianglesByGroup: Record<string, number>; sceneTriangles: number; meshes: number; merge: MergeStats | null; dressing: DressingStats | null }
export interface RenderMeta { backend: 'webgl2' | 'webgpu'; round: Round | 'r4'; view: ViewName | 'lookdev'; mode: string; post: boolean; drawCalls: number; triangles: number; stats: SceneStats | null }

declare global {
  interface Window {
    __RENDER_READY__?: boolean; __META__?: RenderMeta; __GATES__?: GateReport; __GATE_ERROR__?: string;
    __LOOKDEV__?: LookdevInfo; __IDMASK__?: { name: string; rgb: [number, number, number] }[];
  }
}

/** Scene triangle count (instances multiplied), grouped by brief element / effect. */
export function sceneStats(root: THREE.Object3D): Omit<SceneStats, 'merge' | 'dressing'> {
  const by: Record<string, number> = {};
  let total = 0, meshes = 0;
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    meshes++;
    const g = m.geometry;
    const tris = ((g.index ? g.index.count : g.attributes.position.count) / 3) * ((m as THREE.InstancedMesh).isInstancedMesh ? (m as THREE.InstancedMesh).count : 1);
    let k: THREE.Object3D | null = o, key = 'other';
    while (k) { if (k.userData.briefId) { key = k.userData.briefId; break; } if (k.userData.dressing) { key = `dressing/${k.userData.dressing}`; break; } k = k.parent; }
    by[key] = (by[key] ?? 0) + Math.round(tris);
    total += tris;
  });
  return { trianglesByGroup: by, sceneTriangles: Math.round(total), meshes };
}

async function main() {
  const q = new URLSearchParams(location.search);
  const round = q.get('round') ?? 'r7';
  const capture = q.has('capture');
  const lookdev = round === 'r4';
  const [cw, ch] = (q.get('size') ?? (lookdev ? '2400x1350' : '1280x720')).split('x').map(Number);
  const [w, h] = capture ? [cw, ch] : [innerWidth, innerHeight];

  const renderer = new WebGPURenderer({ antialias: true, forceWebGL: q.get('backend') === 'webgl' });
  renderer.setPixelRatio(capture ? 1 : devicePixelRatio);
  renderer.setSize(w, h);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.info.autoReset = false; // a post frame is many render() calls; count the whole frame
  document.body.appendChild(renderer.domElement);
  await renderer.init();
  const scene = new THREE.Scene();

  let camera: THREE.Camera;
  let view: ViewName | 'lookdev' = 'lookdev';
  let mode: string;
  let controls: OrbitControls | null = null;
  let post: Post | null = null;
  let stats: SceneStats | null = null;
  if (lookdev) {
    // ---- R4 LookDev lab ----
    const aov = (q.get('aov') as Aov | null) ?? null;
    const light = (q.get('light') ?? 'twilight') as LookdevLight;
    mode = aov ? `aov-${aov}` : `lookdev-${light}`;
    const ortho = new THREE.OrthographicCamera();
    window.__LOOKDEV__ = buildLookdev(renderer, scene, ortho, light, aov, [w, h]);
    if (!aov) addLabels(window.__LOOKDEV__);
    camera = ortho;
  } else {
    // ---- scene rounds ----
    const r = round as Round;
    view = (q.get('view') ?? 'hero') as ViewName;
    const m = (q.get('mode') ?? 'beauty') as RenderMode;
    mode = m;
    const built = buildScene(r);
    scene.add(built.root);
    const mirror = atLeast(r, 5) ? applyRecipeMaterials(built).mirror : null;
    const dressing = atLeast(r, 6) ? createDressing(built).stats : null;
    if (r === 'r3' && m === 'beauty') applyNeutralOverride(built.root);
    if (m === 'silhouette') applySilhouette(built, scene);
    if (m === 'idmask') window.__IDMASK__ = applyIdMask(built, scene);
    if (m === 'depthmask') applyDepthMask(built, scene);
    const rig = await setupLighting(r, m, scene, renderer, built);
    const cinematic = atLeast(r, 6) && m === 'beauty' && q.get('atmo') !== '0';
    const atmo = cinematic ? createAtmosphere(scene, built.anchors.censerTop, built.anchors.incenseTips) : null;
    // R7: the 晨雾金光 Dawn Mist mood (design-system lighting.dawn + atmosphere.dawn), rendered by Gate 7
    if (atmo && q.get('mood') === 'dawn') { rig.setMood('dawn'); atmo.setMood('dawn'); }
    if (cinematic) assignLayers(built, rig.sky, { roofCastsAlcove: !atLeast(r, 7) });
    const persp = new THREE.PerspectiveCamera(35, w / h, 0.1, 2500);
    if (q.has('gates')) {
      try { window.__GATES__ = runGates(built, scene, persp, r); } catch (e) { window.__GATE_ERROR__ = String((e as Error).stack ?? e); }
    }
    stats = { ...sceneStats(built.root), merge: null, dressing };
    if (atLeast(r, 7) && m === 'beauty') stats.merge = mergeStatic(built.root);
    const target = applyView(persp, view);
    if (mirror && cinematic) mirror.reflector.getVirtualCamera(persp).layers.set(LAYER.reflect);
    if (atmo) post = createPost(renderer, scene, persp, q.get('post') !== '0');
    for (const kind of (q.get('hide') ?? '').split(',').filter(Boolean)) scene.traverse((o) => { if (o.userData.fx === kind || o.userData.dressing === kind || o.userData.isSky && kind === 'sky') o.visible = false; });
    camera = persp;
    if (!capture) {
      const c = new OrbitControls(persp, renderer.domElement);
      c.target.copy(target);
      c.update();
      controls = c;
      addEventListener('keydown', (e) => { const v = VIEWS[Number(e.key) - 1]; if (v) c.target.copy(applyView(persp, v)); });
      addEventListener('resize', () => { persp.aspect = innerWidth / innerHeight; persp.updateProjectionMatrix(); renderer.setSize(innerWidth, innerHeight); });
    }
  }

  await renderer.compileAsync(scene, camera);
  let frames = 0;
  renderer.setAnimationLoop(() => {
    controls?.update();
    renderer.info.reset();
    if (post) post.render(); else renderer.render(scene, camera);
    if (++frames === 6) {
      window.__META__ = {
        backend: 'isWebGLBackend' in renderer.backend ? 'webgl2' : 'webgpu',
        round: round as Round | 'r4', view, mode, post: !!post?.enabled,
        drawCalls: renderer.info.render.drawCalls,
        triangles: renderer.info.render.triangles,
        stats,
      };
      window.__RENDER_READY__ = true;
      if (capture) renderer.setAnimationLoop(null);
    }
  });
}

main().catch((e) => console.error('[wukong-7r] bootstrap failed', e));
