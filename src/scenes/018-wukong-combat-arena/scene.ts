/**
 * 018 · Scene assembly + presentation adapter.
 *
 * Builds renderer, lights, arena, the reused 017 Great Sage (+ Wave 1 Jingubang) and the Stone Vanguard boss, then
 * applies α-interpolated kernel snapshots to the scene graph every frame. Presentation is strictly read-only on the
 * simulation: it writes transforms, uniforms and VFX, never kernel state.
 */
import * as THREE from 'three';
import { WebGPURenderer } from 'three/webgpu';
import {
  AutomotiveStudioIBL,
  buildStaticMergeProxy,
  createAdaptivePostStack,
  effectiveDprForQuality,
  getVolumeNoiseLUT,
  type AdaptivePostStackHandle,
  type QualityPreset,
} from '@/runtime';
import { KERNEL_BONE_ORDER, type SimulationKernel } from '@/runtime/SimulationKernel';
import {
  getClothWeaveTextures,
  getHairStrandAtlas,
  getIrisAtlasTextures,
  getOrBakeReliefMaps,
  getSkinMicroPoreTexture,
} from '@/styles/photoreal-ornate/ops';
import type { DynamicSceneContract, SecondaryChainSpec } from '@/assets/dynamic/dynamicContract';
import sunsetHdriUrl from '@/assets/hdri/qwantani_sunset_puresky_1k.hdr?url';
import { loadWukongGreatSage, type LoadedGreatSageHandle } from '../017-wukong-great-sage-hero/greatSageLoader';
import type { ActiveHeroLightVectors } from '../017-wukong-great-sage-hero/lighting';
import { buildCombatArena, type ArenaHandle } from './arena';
import { buildStoneVanguard, type BossGuardianHandle } from './bossGuardian';
import { Afterimage, EmberField, ShockwavePool, SlashTrail, SparkPool } from './combatVfx';
import { CAMERA_PRESETS, LIGHTING, type CameraPresetId } from './brief';

interface RigBinding {
  readonly root: THREE.Object3D;
  readonly bones: THREE.Object3D[];
  readonly hips: THREE.Object3D;
  readonly weapon: THREE.Object3D;
  readonly chains: { spec: SecondaryChainSpec; nodes: THREE.Object3D[]; offsets: THREE.Vector3[] }[];
}

export interface CombatSceneHandle {
  readonly renderer: WebGPURenderer;
  readonly scene: THREE.Scene;
  readonly camera: THREE.PerspectiveCamera;
  readonly post: AdaptivePostStackHandle;
  readonly backend: 'WebGPU' | 'WebGL2';
  readonly hero: LoadedGreatSageHandle;
  readonly boss: BossGuardianHandle;
  readonly arena: ArenaHandle;
  readonly trails: readonly [SlashTrail, SlashTrail];
  readonly sparks: SparkPool;
  readonly shockwaves: ShockwavePool;
  readonly afterimage: Afterimage;
  readonly embers: EmberField;
  readonly triangles: number;
  applyFrame(frame: Float64Array, kernel: SimulationKernel): void;
  setPreset(id: CameraPresetId, frame: Float64Array, kernel: SimulationKernel, orbitYaw: number): void;
  setQuality(q: QualityPreset): void;
  resize(): void;
  /** Max distance (m) between kernel FK sockets/ankles and the actual Three.js world transforms (presentation fidelity). */
  rigFidelity(kernel: SimulationKernel): { gripMm: number; ankleMm: number; soleMinYmm: number };
}

const _q = new THREE.Quaternion();
const _pq = new THREE.Quaternion();
const _v = new THREE.Vector3();
const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _m = new THREE.Matrix4();
const _box = new THREE.Box3();

function bindRig(root: THREE.Object3D, weapon: THREE.Object3D, chains: readonly SecondaryChainSpec[]): RigBinding {
  const bones = KERNEL_BONE_ORDER.map((n) => {
    const o = root.getObjectByName(n);
    if (!o) throw new Error(`rig missing bone ${n}`);
    return o;
  });
  return {
    root,
    bones,
    hips: bones[0],
    weapon,
    chains: chains.map((spec) => ({
      spec,
      nodes: spec.nodeNames.map((nm) => {
        const o = root.getObjectByName(nm);
        if (!o) throw new Error(`rig missing chain node ${nm}`);
        return o;
      }),
      offsets: spec.nodeNames.map((_, i) => {
        const a = spec.restPoints[i], b = spec.restPoints[i + 1];
        return new THREE.Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2]).normalize();
      }),
    })),
  };
}

function applyRig(rig: RigBinding, frame: Float64Array, L: SimulationKernel['layout']['fighters'][number]): void {
  rig.root.position.set(frame[L.rootPos], frame[L.rootPos + 1], frame[L.rootPos + 2]);
  rig.root.quaternion.set(frame[L.rootQuat], frame[L.rootQuat + 1], frame[L.rootQuat + 2], frame[L.rootQuat + 3]);
  rig.hips.position.set(frame[L.hipsPos], frame[L.hipsPos + 1], frame[L.hipsPos + 2]);
  for (let i = 0; i < rig.bones.length; i++) {
    const o = L.boneQuats + i * 4;
    rig.bones[i].quaternion.set(frame[o], frame[o + 1], frame[o + 2], frame[o + 3]);
  }
  rig.weapon.position.set(frame[L.weaponCenter], frame[L.weaponCenter + 1], frame[L.weaponCenter + 2]);
  rig.weapon.quaternion.set(frame[L.weaponQuat], frame[L.weaponQuat + 1], frame[L.weaponQuat + 2], frame[L.weaponQuat + 3]);
  rig.root.updateMatrixWorld(true);
  // Secondary chains: orient each segment node so its rest child direction points at the next PBD particle.
  let base = 0;
  for (const ch of rig.chains) {
    for (let j = 0; j < ch.nodes.length; j++) {
      const node = ch.nodes[j];
      const parent = node.parent as THREE.Object3D;
      parent.matrixWorld.decompose(_a, _pq, _b);
      node.quaternion.identity();
      node.updateMatrixWorld(true);
      _v.setFromMatrixPosition(node.matrixWorld);
      const p = L.chainPoints + (base + j + 1) * 3;
      _a.set(frame[p] - _v.x, frame[p + 1] - _v.y, frame[p + 2] - _v.z);
      const len = _a.length();
      if (len < 1e-6) continue;
      _a.multiplyScalar(1 / len);
      _b.copy(ch.offsets[j]).applyQuaternion(_pq);
      _q.setFromUnitVectors(_b, _a);
      // local = parent⁻¹ · q · parent
      node.quaternion.copy(_pq).invert().multiply(_q).multiply(_pq);
      node.updateMatrixWorld(true);
    }
    base += ch.spec.restPoints.length;
  }
}

export async function createCombatScene(contract: DynamicSceneContract, opts: { forceWebGL: boolean; quality: QualityPreset }): Promise<CombatSceneHandle> {
  const renderer = new WebGPURenderer({ antialias: true, forceWebGL: opts.forceWebGL });
  renderer.setPixelRatio(effectiveDprForQuality(opts.quality));
  renderer.setSize(innerWidth, innerHeight);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.toneMapping = THREE.AgXToneMapping;
  renderer.toneMappingExposure = LIGHTING.exposure;
  (document.getElementById('stage') as HTMLElement).appendChild(renderer.domElement);
  await renderer.init();
  renderer.info.autoReset = false;
  const backend: 'WebGPU' | 'WebGL2' = 'isWebGLBackend' in renderer.backend && renderer.backend.isWebGLBackend ? 'WebGL2' : 'WebGPU';

  getVolumeNoiseLUT();
  getSkinMicroPoreTexture();
  getHairStrandAtlas();
  getClothWeaveTextures();
  getIrisAtlasTextures('wukong-fiery-gold');
  for (const k of ['dragonCloud', 'dragonScale', 'lotusCloud', 'shaftEngraving'] as const) getOrBakeReliefMaps(k);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#06080d');
  scene.fog = new THREE.FogExp2(LIGHTING.fogColor, LIGHTING.fogDensity);
  const camera = new THREE.PerspectiveCamera(contract.camera.fovYDeg, innerWidth / innerHeight, contract.camera.zNear, 420);

  // Image-based ambient (CC0 HDRI, offline) for metal reflections; the sky dome is the visible background.
  const ibl = new AutomotiveStudioIBL(renderer);
  const hdri = await ibl.load('arena018_dusk', sunsetHdriUrl, { groundBounceAttenuation: 0.2 });
  ibl.apply(scene, hdri, { environmentIntensity: LIGHTING.envIntensity, rotationY: LIGHTING.envRotY, asBackground: false });
  scene.background = new THREE.Color('#06080d');

  // Warm brazier/torch key (single dynamic shadow caster, follows the duel), cool moon rim, hemisphere fill.
  const key = new THREE.DirectionalLight(LIGHTING.keyColor, LIGHTING.keyIntensity);
  key.castShadow = true;
  key.shadow.mapSize.set(2048, 2048);
  key.shadow.camera.near = 1;
  key.shadow.camera.far = 40;
  key.shadow.camera.left = -7.5;
  key.shadow.camera.right = 7.5;
  key.shadow.camera.top = 7.5;
  key.shadow.camera.bottom = -7.5;
  key.shadow.bias = -0.0004;
  key.shadow.normalBias = 0.02;
  scene.add(key, key.target);
  const moon = new THREE.DirectionalLight(LIGHTING.moonColor, LIGHTING.moonIntensity);
  scene.add(moon, moon.target);
  const rim = new THREE.SpotLight(LIGHTING.rimColor, LIGHTING.rimIntensity, 26, 0.6, 0.7, 1.4);
  scene.add(rim, rim.target);
  const hemi = new THREE.HemisphereLight(LIGHTING.hemiSky, LIGHTING.hemiGround, LIGHTING.hemiIntensity);
  scene.add(hemi);

  const arena = buildCombatArena(contract);
  const proxy = buildStaticMergeProxy(arena.staticRoot, { keepAttributes: ['position', 'normal', 'uv', 'aOcc'] });
  scene.add(proxy.root);
  scene.add(arena.dynamicRoot);

  const lightVecs: ActiveHeroLightVectors = {
    keyDir: new THREE.Vector3(...LIGHTING.keyOffset).normalize(),
    keyColor: new THREE.Color(LIGHTING.keyColor).multiplyScalar(1.1),
    rimDir: new THREE.Vector3(...LIGHTING.moonOffset).normalize(),
    rimColor: new THREE.Color(LIGHTING.moonColor).multiplyScalar(1.3),
  };
  const hero = await loadWukongGreatSage(lightVecs, 'smash-stance', false);
  scene.add(hero.root);
  scene.attach(hero.jingubang); // Domain ② owns the staff pose; hands close onto it via Domain ③ IK
  hero.jingubang.position.set(0, 0, 0);
  hero.jingubang.quaternion.identity();
  const heroRig = bindRig(hero.root, hero.jingubang, contract.fighters[0].secondaryChains);

  const boss = buildStoneVanguard(contract.fighters[1]);
  scene.add(boss.root, boss.weapon);
  const bossRig = bindRig(boss.root, boss.weapon, contract.fighters[1].secondaryChains);

  const trails: [SlashTrail, SlashTrail] = [new SlashTrail('vfx018/wukong-golden-crescent', '#ffc24a'), new SlashTrail('vfx018/vanguard-ember-arc', '#ff7a26', 22, 0.2)];
  const sparks = new SparkPool();
  const shockwaves = new ShockwavePool();
  const afterimage = new Afterimage(hero.root);
  const embers = new EmberField();
  scene.add(trails[0].mesh, trails[1].mesh, sparks.mesh, shockwaves.group, afterimage.root, embers.mesh);

  const post = createAdaptivePostStack(renderer, scene, camera, {
    enabled: true,
    toggleMode: 'bypass',
    ao: { enabled: true, resolutionScale: 0.5, samples: 8, radius: 0.3, thickness: 0.5, scale: 1.0, strength: 0.5, litOnly: true },
    bloom: { enabled: true, resolutionScale: 0.35, strength: 0.42, radius: 0.42, threshold: 0.92 },
    grade: {
      mode: 'weighted',
      shadowTint: '#c9d6ee',
      highlightTint: '#fff0d6',
      amount: 0.1,
      shadowBoost: 1.04,
      highlightBoost: 1.06,
      lumaRange: [0.03, 0.75],
      saturation: 1.06,
      contrast: 1.06,
    },
    vignette: { strength: 0.3, shape: 'widescreen', inner: 0.5, outer: 1.45, scale: 1.22 },
    aa: 'smaa',
  });

  let tris = hero.totalTriangles + boss.triangles;
  scene.traverse((o) => {
    if (o instanceof THREE.Mesh && !(o instanceof THREE.InstancedMesh)) {
      const g = o.geometry as THREE.BufferGeometry;
      if (o.parent === proxy.root) tris += (g.index ? g.index.count : (g.attributes.position as THREE.BufferAttribute).count) / 3;
    }
  });

  const L = (kernel: SimulationKernel) => kernel.layout;
  let preset: CameraPresetId = 'gameplay';
  let orbit = 0;

  const placeLights = (frame: Float64Array, kernel: SimulationKernel) => {
    const f0 = L(kernel).fighters[0].rootPos, f1 = L(kernel).fighters[1].rootPos;
    const cx = (frame[f0] + frame[f1]) * 0.5, cz = (frame[f0 + 2] + frame[f1 + 2]) * 0.5;
    key.target.position.set(cx, 0.8, cz);
    key.position.set(cx + LIGHTING.keyOffset[0], LIGHTING.keyOffset[1], cz + LIGHTING.keyOffset[2]);
    moon.target.position.set(cx, 1, cz);
    moon.position.set(cx + LIGHTING.moonOffset[0], LIGHTING.moonOffset[1], cz + LIGHTING.moonOffset[2]);
    rim.target.position.set(cx, 1.4, cz);
    rim.position.set(cx - 4.5, 4.2, cz - 6.5);
  };

  const placeCamera = (frame: Float64Array, kernel: SimulationKernel) => {
    const lay = L(kernel);
    if (preset === 'gameplay') {
      camera.position.set(frame[lay.cameraPos], frame[lay.cameraPos + 1], frame[lay.cameraPos + 2]);
      camera.quaternion.set(frame[lay.cameraQuat], frame[lay.cameraQuat + 1], frame[lay.cameraQuat + 2], frame[lay.cameraQuat + 3]);
      if (camera.fov !== contract.camera.fovYDeg) {
        camera.fov = contract.camera.fovYDeg;
        camera.updateProjectionMatrix();
      }
      return;
    }
    const f0 = lay.fighters[0].rootPos, f1 = lay.fighters[1].rootPos;
    const wx = frame[f0], wz = frame[f0 + 2], bx = frame[f1], bz = frame[f1 + 2];
    const cx = (wx + bx) * 0.5, cz = (wz + bz) * 0.5;
    let dx = bx - wx, dz = bz - wz;
    const dl = Math.hypot(dx, dz) || 1;
    dx /= dl;
    dz /= dl;
    const spec = CAMERA_PRESETS[preset];
    if (camera.fov !== spec.fov) {
      camera.fov = spec.fov;
      camera.updateProjectionMatrix();
    }
    const c = Math.cos(orbit), s = Math.sin(orbit);
    // side vector perpendicular to the duel axis, rotated by user orbit
    const sx = (-dz) * c - dx * s, sz = dx * c - dz * s;
    if (preset === 'arena-wide') {
      camera.position.set(cx + sx * 10.5 - dx * 3.0, 6.2, cz + sz * 10.5 - dz * 3.0);
      camera.lookAt(cx, 1.2, cz);
    } else if (preset === 'low-hero') {
      camera.position.set(wx - dx * 2.2 + sx * 1.6, 0.42, wz - dz * 2.2 + sz * 1.6);
      camera.lookAt(cx + dx * 0.4, 1.75, cz + dz * 0.4);
    } else {
      // Grip & foot macro: tele lens from Wukong's open side, framing boots (y=0) up to both fists on the staff.
      camera.position.set(wx + sx * 3.3 + dx * 0.9, 0.85, wz + sz * 3.3 + dz * 0.9);
      camera.lookAt(wx + dx * 0.15, 0.72, wz + dz * 0.15);
    }
  };

  return {
    renderer,
    scene,
    camera,
    post,
    backend,
    hero,
    boss,
    arena,
    trails,
    sparks,
    shockwaves,
    afterimage,
    embers,
    triangles: Math.round(tris),
    applyFrame(frame, kernel) {
      applyRig(heroRig, frame, L(kernel).fighters[0]);
      applyRig(bossRig, frame, L(kernel).fighters[1]);
      const pr = L(kernel).props;
      arena.braziers.forEach((b, i) => {
        const o = pr + i * 4;
        b.root.position.set(frame[o], 0, frame[o + 1]);
        b.root.rotation.set(frame[o + 2], 0, frame[o + 3]);
      });
      placeLights(frame, kernel);
      placeCamera(frame, kernel);
      camera.updateMatrixWorld(true);
      // Billboard flames toward the camera (yaw only).
      for (const b of arena.braziers) {
        const yaw = Math.atan2(camera.position.x - b.root.position.x, camera.position.z - b.root.position.z);
        b.flame.rotation.y = yaw - b.root.rotation.y;
      }
    },
    setPreset(id, frame, kernel, orbitYaw) {
      preset = id;
      orbit = orbitYaw;
      placeCamera(frame, kernel);
      camera.updateMatrixWorld(true);
    },
    setQuality(q) {
      renderer.setPixelRatio(effectiveDprForQuality(q));
      renderer.setSize(innerWidth, innerHeight);
    },
    resize() {
      camera.aspect = innerWidth / innerHeight;
      camera.updateProjectionMatrix();
      renderer.setSize(innerWidth, innerHeight);
    },
    rigFidelity(kernel) {
      // Compare the rendered scene graph against the kernel's own FK outputs on the CURRENT tick (α = 1).
      const frame = new Float64Array(kernel.layout.size);
      kernel.sampleInterpolated(1, frame);
      applyRig(heroRig, frame, kernel.layout.fighters[0]);
      applyRig(bossRig, frame, kernel.layout.fighters[1]);
      const row = new Float64Array(kernel.traceChannels.length);
      kernel.writeTraceRow(row);
      const ch = kernel.traceChannels;
      const g = (n: string) => row[ch.indexOf(n)];
      const sock = hero.root.getObjectByName('WEAPON_SOCKET') as THREE.Object3D;
      sock.getWorldPosition(_v);
      const gripMm = Math.hypot(_v.x - g('f0.anchR.x'), _v.y - g('f0.anchR.y'), _v.z - g('f0.anchR.z')) * 1000;
      let ankleMm = 0;
      let soleMinY = Infinity;
      for (const side of ['L', 'R'] as const) {
        const foot = hero.root.getObjectByName(`Foot_${side}`) as THREE.Object3D;
        foot.getWorldPosition(_v);
        const sy = g(`f0.foot${side}.y`) + contract.fighters[0].skeleton.ankleHeight;
        ankleMm = Math.max(ankleMm, Math.hypot(_v.x - g(`f0.foot${side}.x`), _v.y - sy, _v.z - g(`f0.foot${side}.z`)) * 1000);
        foot.updateMatrixWorld(true);
        foot.traverse((o) => {
          if (o instanceof THREE.Mesh) {
            const geo = o.geometry as THREE.BufferGeometry;
            if (!geo.boundingBox) geo.computeBoundingBox();
            _box.copy(geo.boundingBox as THREE.Box3).applyMatrix4(_m.copy(o.matrixWorld));
            soleMinY = Math.min(soleMinY, _box.min.y);
          }
        });
      }
      return { gripMm, ankleMm, soleMinYmm: soleMinY * 1000 };
    },
  };
}
