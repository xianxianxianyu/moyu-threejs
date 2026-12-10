/**
 * 005 Vice Ocean Drive, R7 standalone interactive showcase (built into one self-contained HTML file by
 * vite.vice-7r-showcase.config.ts). Same R7 world, materials, render proxy, blue-hour rig and cinematic post as the
 * gated stills, with live motion (ANIMATE = 1), damped orbit controls and eased camera presets.
 */
import * as THREE from 'three/webgpu';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import ds from '@/design-system/vice-7r.json';
import assetManifest from '@/assets/manifest.json';
import materialManifest from '@/materials/manifest.json';
import { MaterialLibrary, surfaceHeight, tags } from '@/assets/vice7r';
import type { StreetSections } from '@/assets/vice7r';
import { ANIMATE } from '@/materials/vice7r/recipes';
import { buildWorld, brief } from '../layout';
import { blueHourRig, dirFrom, profileSpec } from '../lighting';
import { RoadReflector } from '../reflector';
import { CinematicPost } from '../post';
import { buildRenderProxy, applyShadowPolicy, applyEnvBoost, enableProxyLayers } from '../optimize';
import {
  effectiveDprForQuality,
  getVolumeNoiseLUT,
  nextQualityPreset,
  QUALITY_PRESET_LABELS,
  type QualityPreset,
} from '@/runtime';

interface Preset { id: string; label: string; pos: [number, number, number]; target: [number, number, number]; fov: number }

const C = brief.cameras;
const PRESETS: Preset[] = [
  { id: 'hero', label: 'Ocean Drive Hero', pos: C.hero.pos as Preset['pos'], target: C.hero.target as Preset['target'], fov: C.hero.fov },
  { id: 'closeup', label: 'Convertible & Neon Closeup', pos: C.closeup.pos as Preset['pos'], target: C.closeup.target as Preset['target'], fov: C.closeup.fov },
  { id: 'cafe', label: 'Café Terrace', pos: [-2.6, 1.6, 28.0], target: [-3.4, 1.1, 17.0], fov: 55 },
  { id: 'aerial', label: 'Aerial 45°', pos: C.top45.pos as Preset['pos'], target: C.top45.target as Preset['target'], fov: C.top45.fov },
  { id: 'beach', label: 'Beach Dusk Wide', pos: [74, 3.2, 40], target: [-4, 8, 4], fov: 46 },
];
const EYE_CLEARANCE_M = 1.1;
/** Orbit pivots sit on this street line (x, m) along each preset's view ray, so orbiting circles Ocean Drive, not a facade. */
const PIVOT_X = 3;
const FACADE_CLEARANCE_M = 0.6;

/** Same view direction as the preset target, pivot moved onto the street where the ray crosses x = PIVOT_X. */
function pivotOf(p: Preset): Preset['target'] {
  const [px, py, pz] = p.pos, [tx, ty, tz] = p.target;
  if (!(px > PIVOT_X && tx < PIVOT_X)) return p.target;
  const k = (px - PIVOT_X) / (px - tx);
  return [PIVOT_X, py + (ty - py) * k, pz + (tz - pz) * k];
}
const TRANSITION_S = 1.8;

export interface ShowcaseState {
  ready: boolean; error?: string; backend: string; quality: QualityPreset; dpr: number;
  canvasWidth: number; canvasHeight: number; lutBakeMs: number;
  fps: number; frames: number; loadMs: number;
  preset: string; transitioning: boolean; post: boolean; hud: boolean; drawCalls: number; triangles: number;
  reflectPasses: number;
  /** lowest eye height above the walkable surface seen so far (ground-clamp evidence) */
  minClearanceM: number;
  setQuality(mode: QualityPreset): void;
  setPost(on: boolean): void;
  jumpPreset(id: string): void;
}
declare global { interface Window { __SHOWCASE__?: ShowcaseState } }

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

function fillCatalog() {
  const assets = Object.entries(assetManifest as unknown as Record<string, { status?: string; version?: string }>).filter(([k]) => k.startsWith('vice7r/'));
  const mats = Object.entries(materialManifest as Record<string, { lookdev?: { status?: string } }>).filter(([k]) => k.startsWith('vice7r/'));
  const pal = ds.palette as unknown as Record<string, unknown>;
  const swatches = ['dominantCool', 'secondaryPastel', 'accentLight'].reduce((n, k) => n + Object.keys(pal[k] as object).length, 0);
  const inv = brief.inventory;
  $('ds').innerHTML = `
    <li><b>L0 · Tokens</b>: ${swatches} palette swatches (60/30/10 cool · pastel · accent light), ${Object.keys(ds.pbrClassBounds).length} PBR class bounds, AgX blue-hour exposure ${profileSpec('blueHourV4').exposure}</li>
    <li><b>L1 · Materials</b>: ${mats.length} procedural vice7r recipes over ${Object.keys(ds.materials).length} slots, <span class="ok">${mats.filter(([, m]) => m.lookdev?.status === 'verified').length}/${mats.length} LookDev-verified</span>, world-space, no bitmap textures</li>
    <li><b>L2 · Assets</b>: <span class="ok">${assets.filter(([, a]) => a.status === 'promoted').length}/${assets.length} promoted</span>
      <ul class="assets">${assets.map(([k, a]) => `<li>${k.slice(7)} <span class="ok">${a.status}</span> v${a.version}</li>`).join('')}</ul></li>
    <li><b>L3 · Scene</b>: ${inv.hotel} Art Deco hotels, ${inv.backdropBuilding} backdrop blocks, ${inv.neonSign} neon signs, ${inv.palm} palms, ${inv.car} classic cars, ${inv.bistroTable} café tables, ${inv.streetLight} streetlights, ${inv.skylineTower} skyline towers; wet planar reflections, aerial fog, GTAO + emissive bloom</li>`;
}

async function main() {
  const t0 = performance.now();
  const q = new URLSearchParams(location.search);
  const initQuality = (['native', 'balanced', 'perf'].includes(q.get('quality') ?? '')
    ? q.get('quality')
    : 'native') as QualityPreset;
  const lutBakeMs = getVolumeNoiseLUT().bakeMs;

  const renderer = new THREE.WebGPURenderer({ antialias: true, forceWebGL: q.get('backend') === 'webgl' });
  renderer.setPixelRatio(effectiveDprForQuality(initQuality));
  renderer.setSize(window.innerWidth, window.innerHeight);
  document.body.prepend(renderer.domElement);
  await renderer.init();
  const backend = 'isWebGLBackend' in renderer.backend && renderer.backend.isWebGLBackend ? 'WebGL2' : 'WebGPU';
  $('backend').textContent = backend;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;

  const p0 = PRESETS[0];
  const camera = new THREE.PerspectiveCamera(p0.fov, window.innerWidth / window.innerHeight, 0.3, 12000);
  camera.position.set(...p0.pos);
  enableProxyLayers(camera);
  const scene = new THREE.Scene();
  const reflector = new RoadReflector(camera, { dirtyCache: true });
  const bh = profileSpec('blueHourV4');
  const lib = new MaterialLibrary('pbr', { reflection: reflector.source, sunDir: dirFrom(ds.lighting.blueHourV2.sun.azimuthDeg, ds.lighting.blueHourV2.sun.elevationDeg), stage: 7 });
  const world = buildWorld('r7', lib);
  const proxy = buildRenderProxy(world);
  scene.add(proxy.root);
  reflector.collectReceivers(proxy.root);
  blueHourRig(scene, renderer, world, 'blueHourV4');
  renderer.toneMapping = THREE.AgXToneMapping;
  renderer.toneMappingExposure = bh.exposure;
  applyShadowPolicy(scene);
  applyEnvBoost(scene);
  ANIMATE.value = 1;
  const post = new CinematicPost(renderer, scene, camera, { ao: true, aoSamples: 8, bloomScale: 0.35 });

  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.07;
  controls.minDistance = 2;
  controls.maxDistance = 420;
  // street-level presets look up at the pylon (polar > 90°); the eye-height clamp below keeps the camera above ground
  controls.maxPolarAngle = Math.PI * 0.78;
  controls.target.set(...pivotOf(p0));
  controls.update();

  // eased preset flights: position, target and fov interpolate together (smootherstep)
  let flight: { from: Preset; to: Preset; t: number } | undefined;
  const presetBtns = new Map<string, HTMLButtonElement>();
  const jumpPreset = (id: string) => {
    const p = PRESETS.find((x) => x.id === id);
    if (!p) return;
    flight = undefined;
    state.transitioning = false;
    state.preset = p.id;
    camera.position.set(...p.pos);
    camera.fov = p.fov;
    camera.updateProjectionMatrix();
    controls.target.set(...pivotOf(p));
    controls.update();
    camera.updateMatrixWorld(true);
    reflector.invalidate();
    for (const [pid, b] of presetBtns) b.classList.toggle('active', pid === p.id);
  };
  const postBtn = $<HTMLButtonElement>('post');
  const setPost = (on: boolean) => {
    state.post = on;
    postBtn.textContent = `Cinematic Post: ${state.post ? 'On' : 'Off'}`;
    postBtn.classList.toggle('active', state.post);
  };
  const qualityBtn = document.getElementById('quality') as HTMLButtonElement | null;
  const syncQualityUi = () => {
    state.dpr = renderer.getPixelRatio();
    state.canvasWidth = renderer.domElement.width;
    state.canvasHeight = renderer.domElement.height;
    if (qualityBtn) {
      qualityBtn.textContent = `Quality: ${QUALITY_PRESET_LABELS[state.quality]}`;
      qualityBtn.classList.toggle('active', state.quality === 'native');
    }
  };
  const setQuality = (mode: QualityPreset) => {
    state.quality = mode;
    renderer.setPixelRatio(effectiveDprForQuality(mode));
    renderer.setSize(window.innerWidth, window.innerHeight);
    reflector.invalidate();
    syncQualityUi();
  };
  const state: ShowcaseState = {
    ready: false, backend, quality: initQuality, dpr: renderer.getPixelRatio(),
    canvasWidth: renderer.domElement.width, canvasHeight: renderer.domElement.height, lutBakeMs,
    fps: 0, frames: 0, loadMs: 0, preset: 'hero', transitioning: false, post: true, hud: true,
    drawCalls: 0, triangles: 0, reflectPasses: 0, minClearanceM: Infinity,
    setQuality, setPost, jumpPreset,
  };
  window.__SHOWCASE__ = state;
  syncQualityUi();

  const fly = (to: Preset) => {
    flight = { from: { id: 'from', label: '', pos: camera.position.toArray() as Preset['pos'], target: controls.target.toArray() as Preset['target'], fov: camera.fov }, to: { ...to, target: pivotOf(to) }, t: 0 };
    state.preset = to.id;
    state.transitioning = true;
    for (const [id, b] of presetBtns) b.classList.toggle('active', id === to.id);
  };
  for (const p of PRESETS) {
    const b = document.createElement('button');
    b.textContent = p.label;
    b.dataset.preset = p.id;
    b.onclick = () => fly(p);
    if (p === p0) b.classList.add('active');
    $('presets').appendChild(b);
    presetBtns.set(p.id, b);
  }
  controls.addEventListener('start', () => { flight = undefined; state.transitioning = false; });

  postBtn.onclick = () => setPost(!state.post);
  if (qualityBtn) qualityBtn.onclick = () => setQuality(nextQualityPreset(state.quality));
  const setHud = (on: boolean) => {
    state.hud = on;
    $('hud').classList.toggle('hidden', !on);
    $('show').style.display = on ? 'none' : 'block';
  };
  $('hide').onclick = () => setHud(false);
  $('show').onclick = () => setHud(true);
  if (q.get('hud') === '0') setHud(false);
  const initView = q.get('view');
  if (initView && PRESETS.some((p) => p.id === initView)) jumpPreset(initView);
  window.addEventListener('keydown', (e) => { if (e.key === 'h' || e.key === 'H') setHud(!state.hud); });
  fillCatalog();

  window.addEventListener('resize', () => {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
    reflector.invalidate();
    syncQualityUi();
  });

  await renderer.compileAsync(scene, camera);
  const S = brief.sections as StreetSections;
  // facade clamp: below the roofline of the hotel row / backdrop / rear blocks, stay east of the west facade line
  const blocks = new THREE.Box3();
  for (const o of world.children) if (['hotel', 'backdropBuilding', 'rearBlock'].some((k) => k in (tags(o).inv ?? {}))) blocks.union(new THREE.Box3().setFromObject(o));
  const roofY = blocks.max.y + 2, facadeX = brief.sections.westFacadeX + FACADE_CLEARANCE_M;
  let last = performance.now();
  let fpsFrames = 0, fpsT = 0;
  const v = new THREE.Vector3();
  renderer.setAnimationLoop((now: number) => {
    const dt = Math.min(Math.max(now - last, 0) / 1000, 0.1);
    last = now;
    if (flight) {
      flight.t = Math.min(1, flight.t + dt / TRANSITION_S);
      const k = flight.t * flight.t * flight.t * (flight.t * (flight.t * 6 - 15) + 10);
      camera.position.fromArray(flight.from.pos).lerp(v.fromArray(flight.to.pos), k);
      controls.target.fromArray(flight.from.target).lerp(v.fromArray(flight.to.target), k);
      camera.fov = THREE.MathUtils.lerp(flight.from.fov, flight.to.fov, k);
      camera.updateProjectionMatrix();
      if (flight.t >= 1) { flight = undefined; state.transitioning = false; }
    }
    controls.update(dt);
    // eye-height ground clamp: the orbit never dips under the street, sidewalk, lawn or beach
    const floor = surfaceHeight(S, camera.position.x, camera.position.z) + EYE_CLEARANCE_M;
    if (camera.position.y < floor) camera.position.y = floor;
    if (camera.position.y < roofY && camera.position.x < facadeX) camera.position.x = facadeX;
    state.minClearanceM = Math.min(state.minClearanceM, camera.position.y - floor + EYE_CLEARANCE_M);
    reflector.update(renderer, scene, camera);
    if (state.post) post.render(); else renderer.render(scene, camera);
    state.drawCalls = renderer.info.render.drawCalls;
    state.triangles = renderer.info.render.triangles;
    state.reflectPasses = reflector.stats.passes;
    state.frames++;
    fpsFrames++;
    fpsT += dt;
    if (fpsT >= 0.5) {
      state.fps = Math.round(fpsFrames / fpsT);
      $('fps').textContent = `${state.fps} fps`;
      fpsFrames = 0;
      fpsT = 0;
    }
    if (!state.ready && state.frames >= 3) {
      state.ready = true;
      state.loadMs = Math.round(performance.now() - t0);
      $('loading').classList.add('done');
    }
  });
}

main().catch((e: unknown) => {
  if (window.__SHOWCASE__) window.__SHOWCASE__.error = e instanceof Error ? (e.stack ?? e.message) : String(e);
  $('loading').textContent = 'Failed to start the renderer.';
  console.error(e);
});
