import * as THREE from 'three';
import { MeshStandardNodeMaterial, MeshBasicNodeMaterial, PMREMGenerator, type WebGPURenderer } from 'three/webgpu';
import { abs, color, float, fract, fwidth, max, min, mix, normalWorld, positionWorld, step, vec3 } from 'three/tsl';
import { SkyMesh } from 'three/addons/objects/SkyMesh.js';
import { BRIEF, ELEMENT as E, type BambooInstance, type BoulderInstance, type LanternInstance, type PineInstance, type Vec3, type ViewName } from './brief';
import ds from '../../design-system/wukong-7r.json';
import { prism, rng } from '../../assets/wukong7r/util';
import { createKeepersShrine, SHRINE_ALCOVE_LIGHT } from '../../assets/wukong7r/keepersShrine';
import { createBronzeCenser, createCenserPlinth, CENSER_EMBER_Y, CENSER_INCENSE_TIPS } from '../../assets/wukong7r/bronzeCenser';
import { createStoneLantern, LANTERN_FLAME_Y } from '../../assets/wukong7r/stoneLantern';
import { createStoneStairway } from '../../assets/wukong7r/stoneStairway';
import { createGnarledPine } from '../../assets/wukong7r/gnarledPine';
import { createBambooGrove, sampleCulmBases } from '../../assets/wukong7r/bambooGrove';
import { createCliffBoulder, createDistantRidges, createMountainTerrain, makeGround } from '../../assets/wukong7r/mountainTerrain';
import { createIncenseBundle, createOfferingCup, createStoneTablet } from '../../assets/wukong7r/offerings';
import { LAYER } from './optimize';

export type Round = 'r1' | 'r2' | 'r3' | 'r5' | 'r6' | 'r7';
export type RenderMode = 'beauty' | 'silhouette' | 'idmask' | 'depthmask';
const ROUND_NUMBER: Record<Round, number> = { r1: 1, r2: 2, r3: 3, r5: 5, r6: 6, r7: 7 };
/** Rounds are cumulative: a feature introduced in round n stays on in every later round. */
export const atLeast = (round: Round, n: number) => ROUND_NUMBER[round] >= n;
export type ContactMode = 'flush' | 'rooted';

const L = BRIEF.layout;
// every pine stands on a 1.1 m root ledge carved into the cliff
const pinePads = (E.pine.instances as PineInstance[]).map((p) => ({ x: p.pos[0], z: p.pos[2], r: 1.1 }));
export const ground = makeGround(L.stairway, L.terrace, L.plaza.halfWidth, pinePads);

export interface BuiltScene {
  root: THREE.Group;
  /** Every placed brief element instance (shrine, censer, lanterns, pines, …). */
  placed: THREE.Object3D[];
  /** World-space anchors for the R3 warm focal lights. */
  anchors: { lanterns: THREE.Vector3[]; censer: THREE.Vector3; alcove: THREE.Vector3; altar: THREE.Vector3; curtain: THREE.Vector3; censerTop: THREE.Vector3; incenseTips: THREE.Vector3[] };
}

// ---------------------------------------------------------------------------
// R1 greybox material: #888 with an anti-aliased 1 m world grid on every face
// ---------------------------------------------------------------------------
function gridMaterial(): THREE.Material {
  const m = new MeshStandardNodeMaterial({ roughness: 0.9, metalness: 0 });
  const p = positionWorld;
  const fw = max(fwidth(p), vec3(1e-4));
  const g = abs(fract(p.sub(0.5)).sub(0.5)).div(fw).add(step(0.95, abs(normalWorld)).mul(1e4));
  const line = float(1).sub(min(min(g.x, g.y), g.z).clamp(0, 1));
  // fade lines once a pixel spans > ~0.25 m so distant ridges do not alias into dark moire
  const fade = float(1).sub(max(max(fw.x, fw.y), fw.z).smoothstep(0.08, 0.25));
  m.colorNode = mix(color(0x888888), color(0x555555), line.mul(0.85).mul(fade));
  m.name = 'R1/greybox-grid';
  return m;
}

function greyBox(w: number, h: number, d: number): THREE.Mesh {
  return new THREE.Mesh(new THREE.BoxGeometry(w, h, d).translate(0, h / 2, 0));
}
function boxContacts(w: number, d: number): THREE.Vector3[] {
  const c = [new THREE.Vector3()];
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) c.push(new THREE.Vector3(sx * w * 0.45, 0, sz * d * 0.45));
  return c;
}
function proxy(mesh: THREE.Object3D, id: string, realDims: [number, number, number], contacts: THREE.Vector3[]): THREE.Group {
  const g = mesh instanceof THREE.Group ? mesh : new THREE.Group().add(mesh);
  g.userData.asset = { id: `greybox/${id}`, version: 0, realDims };
  g.userData.contactPoints = contacts;
  return g;
}

/** y that seats `contacts` (rotated by rotY) at or below the rendered terrain surface, minus `embed`. */
function seatY(contacts: THREE.Vector3[], x: number, z: number, rotY: number, embed: number): number {
  const c = Math.cos(rotY), s = Math.sin(rotY);
  let y = Infinity;
  for (const p of contacts) {
    const wx = x + p.x * c + p.z * s, wz = z - p.x * s + p.z * c;
    y = Math.min(y, ground.surface(wx, wz) - p.y);
  }
  return y - embed;
}

// ---------------------------------------------------------------------------
// Scene assembly (one placement table, two fidelity levels)
// ---------------------------------------------------------------------------
export function buildScene(round: Round): BuiltScene {
  const grey = round === 'r1';
  const root = new THREE.Group();
  root.name = `004-wukong-shrine-7r/${round}`;
  const placed: THREE.Object3D[] = [];
  const focal = new Set(BRIEF.focalSet);

  const place = (obj: THREE.Object3D, name: string, briefId: string, pos: THREE.Vector3, rotY: number, contact: ContactMode) => {
    obj.name = name;
    obj.position.copy(pos);
    obj.rotation.y = rotY;
    Object.assign(obj.userData, { briefId, contact, placedName: name, focal: focal.has(name) || focal.has(briefId) });
    root.add(obj);
    placed.push(obj);
    return obj;
  };
  const v3 = (a: Vec3) => new THREE.Vector3(a[0], a[1], a[2]);

  // environment: terrain, ridges, stairway (supports)
  const terrain = createMountainTerrain(ground);
  root.add(terrain);
  root.add(createDistantRidges());
  const stair = createStoneStairway(L.stairway, L.footPedestals, L.terrace);
  place(stair, 'stairway', 'stairway', new THREE.Vector3(), 0, 'rooted');
  terrain.userData.briefId = 'terrain';
  root.children[1].userData.briefId = 'ridges';

  // hero props
  const shrineE = E.shrine, plinthE = E.censerPlinth, censerE = E.censer;
  const dims = (e: { dims?: Vec3 | null }) => e.dims!;
  place(grey ? proxy(greyBox(...dims(shrineE)), 'shrine', dims(shrineE), boxContacts(dims(shrineE)[0], dims(shrineE)[2])) : createKeepersShrine(), 'shrine', 'shrine', v3(shrineE.pos!), shrineE.rotY ?? 0, 'flush');
  place(grey ? proxy(new THREE.Mesh(prism(6, 0.5, 0.45, 0)), 'censerPlinth', dims(plinthE), boxContacts(0.8, 0.7)) : createCenserPlinth(), 'censerPlinth', 'censerPlinth', v3(plinthE.pos!), 0, 'flush');
  place(grey ? proxy(greyBox(...dims(censerE)), 'censer', dims(censerE), boxContacts(dims(censerE)[0], dims(censerE)[2])) : createBronzeCenser(), 'censer', 'censer', v3(censerE.pos!), 0, 'flush');
  const lanterns: THREE.Vector3[] = [];
  for (const inst of E.lantern.instances as LanternInstance[]) {
    const d = dims(E.lantern);
    const pos = v3(inst.pos);
    place(grey ? proxy(greyBox(...d), 'lantern', d, boxContacts(d[0], d[2])) : createStoneLantern(), inst.name, 'lantern', pos, 0, 'flush');
    lanterns.push(pos.clone().add(new THREE.Vector3(0, LANTERN_FLAME_Y, 0)));
  }

  // narrative offering props (R6+), flush on the terrace pavers
  if (atLeast(round, 6)) {
    const offerings: [string, () => THREE.Group][] = [['offeringCup', createOfferingCup], ['incenseBundle', createIncenseBundle], ['stoneTablet', createStoneTablet]];
    for (const [id, make] of offerings) {
      const e = E[id], d = dims(e);
      place(grey ? proxy(greyBox(...d), id, d, boxContacts(d[0], d[2])) : make(), id, id, v3(e.pos!), e.rotY ?? 0, 'flush');
    }
  }

  // pines (rooted on terrain)
  for (const inst of E.pine.instances as PineInstance[]) {
    const H = inst.height;
    let obj: THREE.Group;
    if (grey) {
      const g = new THREE.Group();
      const top = new THREE.Vector3(inst.lean[0] * H, H * 0.86, inst.lean[1] * H);
      const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.028 * H * 0.5, 0.028 * H, top.length(), 10).translate(0, top.length() / 2, 0));
      trunk.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), top.clone().normalize());
      const crown = new THREE.Mesh(new THREE.BoxGeometry(0.6 * H, 0.35 * H, 0.55 * H));
      crown.position.set(top.x * 0.8, H * 0.7, top.z * 0.8);
      g.add(trunk, crown);
      obj = proxy(g, 'pine', [0.6 * H, H, 0.55 * H], [new THREE.Vector3()]);
      obj.userData.clipBoxes = [new THREE.Box3(new THREE.Vector3(-0.04 * H, 0, -0.04 * H), new THREE.Vector3(0.04 * H, 2.5, 0.04 * H))];
    } else obj = createGnarledPine({ height: H, lean: inst.lean, seed: inst.seed });
    obj.userData.briefHeight = H;
    const rotY = 0;
    const y = seatY(obj.userData.contactPoints, inst.pos[0], inst.pos[2], rotY, 0.12);
    place(obj, inst.name, 'pine', new THREE.Vector3(inst.pos[0], y, inst.pos[2]), rotY, 'rooted');
  }

  // bamboo groves (world-space, rooted per culm)
  for (const inst of E.bambooGrove.instances as BambooInstance[]) {
    let obj: THREE.Group;
    if (grey) {
      const bases = sampleCulmBases(inst).map((b) => b.setY(ground.surface(b.x, b.z) - 0.08));
      const g = new THREE.Group();
      const h = (inst.height[0] + inst.height[1]) / 2;
      for (const b of bases) { const m = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.045, h, 8).translate(0, h / 2, 0)); m.position.copy(b); g.add(m); }
      obj = proxy(g, 'bambooGrove', [0, h, 0], bases.map((b) => b.clone()));
      obj.userData.clipBoxes = bases.map((b) => new THREE.Box3(b.clone().add(new THREE.Vector3(-0.06, 0, -0.06)), b.clone().add(new THREE.Vector3(0.06, 2, 0.06))));
      obj.userData.culmBases = bases.map((b) => [b.x, b.z]);
    } else obj = createBambooGrove(inst, ground);
    place(obj, inst.name, 'bambooGrove', new THREE.Vector3(), 0, 'rooted');
  }

  // cliff boulders (rooted on terrain)
  for (const inst of E.cliffBoulders.instances as BoulderInstance[]) {
    const base = dims(E.cliffBoulders);
    const r = rng(inst.seed);
    const d: [number, number, number] = [base[0] * inst.scale * r.range(0.8, 1.1), base[1] * inst.scale * r.range(0.75, 1.0), base[2] * inst.scale * r.range(0.8, 1.1)];
    let obj: THREE.Group;
    if (grey) {
      const m = new THREE.Mesh(new THREE.BoxGeometry(d[0], d[1], d[2]));
      const contacts: THREE.Vector3[] = [];
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) contacts.push(new THREE.Vector3(sx * d[0] * 0.5, -d[1] * 0.5, sz * d[2] * 0.5));
      obj = proxy(m, 'cliffBoulder', d, contacts);
      obj.userData.embedMax = 14.0;
      obj.userData.clipBoxes = [new THREE.Box3(new THREE.Vector3(-d[0] * 0.35, -d[1] * 0.35, -d[2] * 0.35), new THREE.Vector3(d[0] * 0.35, d[1] * 0.35, d[2] * 0.35))];
    } else obj = createCliffBoulder(inst.seed, d);
    const rotY = r.range(0, Math.PI * 2);
    const y = seatY(obj.userData.contactPoints, inst.pos[0], inst.pos[2], rotY, 0.15);
    place(obj, inst.name, 'cliffBoulders', new THREE.Vector3(inst.pos[0], y, inst.pos[2]), rotY, 'rooted');
  }

  root.updateMatrixWorld(true);
  if (grey) {
    const gm = gridMaterial();
    root.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      m.material = gm;
      m.castShadow = m.receiveShadow = !o.userData.distant;
    });
  }
  const shrine = placed.find((o) => o.name === 'shrine')!;
  const censer = placed.find((o) => o.name === 'censer')!;
  return {
    root,
    placed,
    anchors: {
      lanterns,
      censer: censer.position.clone().add(new THREE.Vector3(0, CENSER_EMBER_Y + 0.12, 0)),
      alcove: shrine.localToWorld(SHRINE_ALCOVE_LIGHT.clone()),
      // warm bounce off the lit offering table and terrace between the alcove and the censer
      altar: shrine.localToWorld(new THREE.Vector3(0, 1.0, 2.2)),
      curtain: shrine.localToWorld(new THREE.Vector3(0, 1.95, 0.5)),
      censerTop: censer.position.clone().add(new THREE.Vector3(0, CENSER_EMBER_Y + 0.02, 0)),
      incenseTips: CENSER_INCENSE_TIPS.map((p) => censer.position.clone().add(p)),
    },
  };
}

// ---------------------------------------------------------------------------
// Material passes
// ---------------------------------------------------------------------------
/** R3: uniform neutral matte override (#9a9a9a, roughness 0.78) on everything except emissive flame cores. */
export function applyNeutralOverride(root: THREE.Object3D) {
  const o = ds.lighting.neutralOverride;
  const mk = (side: THREE.Side) => { const m = new MeshStandardNodeMaterial({ color: o.color, roughness: o.roughness, metalness: o.metalness }); m.side = side; m.name = `R3/neutral-${side}`; return m; };
  const front = mk(THREE.FrontSide), dbl = mk(THREE.DoubleSide);
  root.traverse((obj) => {
    const m = obj as THREE.Mesh;
    if (!m.isMesh || obj.userData.emissiveCore || obj.userData.isSky) return;
    m.material = (m.material as THREE.Material).side === THREE.DoubleSide ? dbl : front;
  });
}

/** Silhouette pass: placed assets solid black, terrain/stair/ridges light grey, sky white. */
export function applySilhouette(built: BuiltScene, scene: THREE.Scene) {
  const black = new MeshBasicNodeMaterial({ color: 0x000000, side: THREE.DoubleSide });
  const env = new MeshBasicNodeMaterial({ color: 0xc4c4c4, side: THREE.DoubleSide });
  const assets = new Set<THREE.Object3D>();
  for (const o of built.placed) if (o.userData.briefId !== 'stairway' && o.userData.briefId !== 'cliffBoulders') o.traverse((c) => assets.add(c));
  built.root.traverse((obj) => {
    const m = obj as THREE.Mesh;
    if (m.isMesh) m.material = assets.has(obj) ? black : env;
  });
  scene.background = new THREE.Color(0xffffff);
}

// ---------------------------------------------------------------------------
// Lighting
// ---------------------------------------------------------------------------
type SkySpec = typeof ds.lighting.sky | typeof ds.lighting.dawn.sky;
function configureSky(sky: SkyMesh, S: SkySpec) {
  sky.turbidity.value = S.turbidity;
  sky.rayleigh.value = S.rayleigh;
  sky.mieCoefficient.value = S.mieCoefficient;
  sky.mieDirectionalG.value = S.mieDirectionalG;
  sky.sunPosition.value.setFromSphericalCoords(1, THREE.MathUtils.degToRad(90 - S.sunElevationDeg), THREE.MathUtils.degToRad(S.sunAzimuthDeg));
}
/**
 * PMREM environment from the sky. The Preetham model's lower hemisphere is a warm haze; real ground
 * under the sky is dark and rough, so the IBL gets a ground disc (otherwise every down-facing surface glows).
 */
function bakeEnv(renderer: WebGPURenderer, sky: SkyMesh, S: SkySpec): THREE.Texture {
  const groundDisc = new THREE.Mesh(new THREE.CircleGeometry(1500, 48).rotateX(-Math.PI / 2), new MeshBasicNodeMaterial({ color: S.iblGround }));
  groundDisc.position.y = -2;
  const parent = sky.parent;
  const envScene = new THREE.Scene();
  envScene.add(sky, groundDisc);
  sky.showSunDisc.value = 0;
  const env = new PMREMGenerator(renderer).fromScene(envScene, 0.02).texture;
  envScene.remove(sky);
  parent?.add(sky);
  return env;
}

/** Preetham twilight sky (design-system `lighting.sky`) and its PMREM-filtered environment. */
export function createTwilightSky(renderer: WebGPURenderer): { sky: SkyMesh; env: THREE.Texture } {
  const sky = new SkyMesh();
  sky.scale.setScalar(1800);
  sky.cloudCoverage.value = 0.35;
  configureSky(sky, ds.lighting.sky);
  sky.userData.isSky = true;
  sky.material.allowOverride = false;
  sky.material.fog = false;
  return { sky, env: bakeEnv(renderer, sky, ds.lighting.sky) };
}

export type Mood = 'twilight' | 'dawn';
/** Handles on the live lights so the showcase can flicker them and switch the lighting mood. */
export interface LightRig {
  sky: SkyMesh | null;
  key: THREE.DirectionalLight | null;
  hemi: THREE.HemisphereLight | null;
  lanterns: THREE.PointLight[];
  warm: { light: THREE.PointLight; base: number }[];
  setMood(mood: Mood): void;
}

export async function setupLighting(round: Round, mode: RenderMode, scene: THREE.Scene, renderer: WebGPURenderer, built: BuiltScene): Promise<LightRig> {
  const rig: LightRig = { sky: null, key: null, hemi: null, lanterns: [], warm: [], setMood: () => {} };
  renderer.toneMapping = THREE.AgXToneMapping;
  renderer.toneMappingExposure = atLeast(round, 5) ? ds.lighting.materialExposure : ds.lighting.exposure;
  if (mode !== 'beauty') { renderer.toneMapping = THREE.NoToneMapping; return rig; }

  const target = new THREE.Vector3(0, 2, -5);
  const addShadowedDir = (col: THREE.ColorRepresentation, intensity: number, from: THREE.Vector3, bounds: number, mapSize: number) => {
    const d = new THREE.DirectionalLight(col, intensity);
    d.position.copy(target).addScaledVector(from.clone().normalize(), 60);
    d.target.position.copy(target);
    d.castShadow = true;
    d.shadow.mapSize.set(mapSize, mapSize);
    Object.assign(d.shadow.camera, { left: -bounds, right: bounds, top: bounds, bottom: -bounds, near: 1, far: 140 });
    d.shadow.bias = ds.lighting.moon.shadowBias;
    d.shadow.normalBias = ds.lighting.moon.shadowNormalBias;
    scene.add(d, d.target);
    return d;
  };

  if (round === 'r1' || round === 'r2') {
    // L0 blockout: neutral overcast + soft key so silhouettes and colour fields read
    scene.background = new THREE.Color(round === 'r1' ? 0xb4b8bc : ds.palette.dominant60.skyHorizon);
    scene.add(new THREE.HemisphereLight(0xe6ebf0, 0x5a554e, 1.7));
    addShadowedDir(0xffffff, 1.6, new THREE.Vector3(-0.3, 1.0, 0.4), 26, 2048);
    return rig;
  }

  // R3+: SkyMesh (Preetham twilight) → PMREM environment, moon key, hemi fill, warm focal lights
  const { sky, env } = createTwilightSky(renderer);
  scene.environment = env;
  scene.environmentIntensity = ds.lighting.sky.envIntensity;
  scene.add(sky);
  scene.background = null;
  rig.sky = sky;

  const M = ds.lighting.moon;
  rig.key = addShadowedDir(M.color, M.intensity, new THREE.Vector3(...M.dirFrom), M.shadowBounds, M.shadowMapSize);
  const Hm = ds.lighting.hemi;
  rig.hemi = new THREE.HemisphereLight(Hm.sky, Hm.ground, Hm.intensity);
  scene.add(rig.hemi);

  // R6+: cube shadows only render their own casters (see optimize.ts LAYER)
  const layered = atLeast(round, 6);
  const point = (cfg: { color: string; intensity: number; distance: number; decay: number }, at: THREE.Vector3, shadowLayer: number | null) => {
    const l = new THREE.PointLight(cfg.color, cfg.intensity, cfg.distance, cfg.decay);
    l.position.copy(at);
    if (shadowLayer !== null) {
      l.castShadow = true; l.shadow.mapSize.set(512, 512); l.shadow.bias = -0.002; l.shadow.camera.near = 0.05;
      if (layered) l.shadow.camera.layers.set(shadowLayer);
    }
    scene.add(l);
    rig.warm.push({ light: l, base: cfg.intensity });
    return l;
  };
  for (const p of built.anchors.lanterns) rig.lanterns.push(point(ds.lighting.lanternFire, p, null));
  point(ds.lighting.censerEmber, built.anchors.censer, LAYER.censerShadow); // shadowed: the belly must block ember light from the legs and plinth
  point(ds.lighting.alcove, built.anchors.alcove, LAYER.alcoveShadow);
  if (atLeast(round, 5)) point(ds.lighting.altarBounce, built.anchors.altar, null);
  // R6+: a little warm bounce under the silk swag so the 回纹 brocade catches the altar glow
  if (atLeast(round, 6)) point(ds.lighting.curtainBounce, built.anchors.curtain, null);

  const exposure = renderer.toneMappingExposure;
  rig.setMood = (mood) => {
    const D = ds.lighting.dawn;
    const dawn = mood === 'dawn';
    const S = dawn ? D.sky : ds.lighting.sky;
    configureSky(sky, S);
    scene.environment?.dispose(); // the showcase toggles moods repeatedly; free the previous PMREM
    scene.environment = bakeEnv(renderer, sky, S);
    scene.environmentIntensity = S.envIntensity;
    const key = dawn ? D.sun : M;
    rig.key!.color.set(key.color);
    rig.key!.intensity = key.intensity;
    rig.key!.position.copy(target).addScaledVector(new THREE.Vector3(...key.dirFrom).normalize(), 60);
    const h = dawn ? D.hemi : Hm;
    rig.hemi!.color.set(h.sky); rig.hemi!.groundColor.set(h.ground); rig.hemi!.intensity = h.intensity;
    for (const w of rig.warm) w.base = (w.light.userData.base0 ??= w.base) * (dawn ? D.warmLightScale : 1);
    renderer.toneMappingExposure = dawn ? D.exposure : exposure;
  };
  return rig;
}

// ---------------------------------------------------------------------------
// Cameras
// ---------------------------------------------------------------------------
export function applyView(camera: THREE.PerspectiveCamera, view: ViewName): THREE.Vector3 {
  const c = BRIEF.cameras[view];
  camera.position.set(c.pos[0], c.pos[1], c.pos[2]);
  camera.fov = c.fov;
  camera.updateProjectionMatrix();
  const target = new THREE.Vector3(c.target[0], c.target[1], c.target[2]);
  camera.lookAt(target);
  camera.updateMatrixWorld(true);
  return target;
}

