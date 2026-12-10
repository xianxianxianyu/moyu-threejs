import * as THREE from 'three';
import {
  MeshBasicNodeMaterial,
  MeshStandardNodeMaterial,
  PMREMGenerator,
  type WebGPURenderer,
} from 'three/webgpu';
import {
  clamp,
  dot,
  float,
  length,
  mix,
  normalLocal,
  positionLocal,
  smoothstep,
  uniform,
  vec3,
} from 'three/tsl';
import {
  createStaticShadowBaker,
  ensureContactOcclusion,
  getVolumeNoiseLUT,
  type StaticShadowBakerHandle,
} from '@/runtime';
import { createRuyiJingubang } from '@/assets/wukong7r/jingubang';
import {
  createJingubangMaterials,
  createMuseumPedestalMaterials,
} from '@/materials/wukong7r/jingubangMaterials';

export type PropMood = 'gallery' | 'torchlight';

export interface CameraSpec {
  pos: [number, number, number];
  target: [number, number, number];
  fov: number;
}

export interface CameraPreset {
  id: string;
  label: string;
  cam: CameraSpec;
}

/**
 * Staff center sits at y = 1.30 m, tilted -18.5° around Z (matching Reference Image #1's iconic hero angle).
 * Exact world coordinates of upper ornate assembly:
 *   - Upper end-cap tip (local y = +1.05): (x ≈ +0.333, y ≈ 2.296)
 *   - Coiled dragon sleeve center (local y = +0.83): (x ≈ +0.263, y ≈ 2.087)
 *   - Flared dragon-arch waist center (local y = +0.57): (x ≈ +0.181, y ≈ 1.841)
 *   - Lotus + cloud drum center (local y = +0.46): (x ≈ +0.146, y ≈ 1.736)
 */
export const STAFF_CENTER_Y = 1.30;
export const STAFF_TILT_Z = -0.322; // ~ -18.5 deg (leans top-right like Reference Image #1)

export const PROP_PRESETS: ReadonlyArray<CameraPreset> = [
  {
    id: 'hero',
    label: '1. Full Hero Silhouette',
    cam: { pos: [-1.12, 1.16, 2.98], target: [0.02, 1.24, 0.0], fov: 42 },
  },
  {
    id: 'dragon',
    label: '2. Coiled Dragon Collar Macro',
    cam: { pos: [0.54, 1.97, 0.86], target: [0.22, 1.96, 0.0], fov: 37 },
  },
  {
    id: 'arch',
    label: '3. Flared Arch & Lotus Ring Macro',
    cam: { pos: [-0.28, 1.76, 0.42], target: [0.16, 1.79, 0.0], fov: 32 },
  },
  {
    id: 'endcap',
    label: '4. End-Cap & Cloud Scroll Detail',
    cam: { pos: [0.64, 2.38, 0.46], target: [0.29, 2.15, 0.0], fov: 30 },
  },
];

export interface JingubangShowcaseScene {
  readonly scene: THREE.Scene;
  readonly turntable: THREE.Group;
  readonly staff: THREE.Group;
  readonly shadows: StaticShadowBakerHandle;
  readonly lutBakeMs: number;
  readonly reliefBakeMs: number;
  readonly meshCount: number;
  readonly lightCount: number;
  setMood(mood: PropMood): void;
  update(elapsedSec: number, dt: number, spinning: boolean, isStatic: boolean): void;
  dispose(): void;
}

// ---------------------------------------------------------------------------
// Procedural Museum Studio Softbox PMREM Environment (ZERO external HDRIs!)
// ---------------------------------------------------------------------------

function buildStudioEnvironment(renderer: WebGPURenderer): THREE.Texture {
  const pmrem = new PMREMGenerator(renderer);
  const envScene = new THREE.Scene();
  envScene.background = new THREE.Color('#0c0f15');

  const panel = (
    w: number,
    h: number,
    pos: [number, number, number],
    look: [number, number, number],
    color: string,
    intensity: number,
  ) => {
    const c = new THREE.Color(color).multiplyScalar(intensity);
    const mat = new MeshBasicNodeMaterial({ color: 0x000000, side: THREE.DoubleSide });
    mat.emissiveNode = vec3(c.r, c.g, c.b);
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat);
    mesh.position.set(...pos);
    mesh.lookAt(...look);
    envScene.add(mesh);
  };

  // Warm overhead museum key softbox
  panel(7.5, 4.5, [2.6, 5.8, 3.2], [0, 1.3, 0], '#fff0d6', 3.4);
  // Crisp narrow vertical champagne specular accent strip (sculpts cylindrical gold highlights!)
  panel(1.6, 8.5, [4.6, 2.2, 2.0], [0, 1.3, 0], '#ffe2aa', 4.2);
  // Secondary soft warm fill panel (prevents black dead metallic flanks on front-left)
  panel(5.5, 5.0, [-3.8, 2.4, 3.8], [0, 1.3, 0], '#e8d7bc', 1.55);
  // Cool gallery sapphire-slate rim strip (crisp silhouette edge catch!)
  panel(2.6, 8.0, [-4.5, 3.2, -3.6], [0, 1.3, 0], '#9cc4ff', 3.4);
  // Subtle warm bronze ceiling bounce & muted floor reflection
  panel(8.0, 8.0, [0, -3.5, 0], [0, 1.3, 0], '#4a3a26', 0.65);
  panel(6.0, 6.0, [0, 6.8, -1.5], [0, 1.3, 0], '#d4dce8', 1.1);

  const rt = pmrem.fromScene(envScene, 0.025);
  pmrem.dispose();
  return rt.texture;
}

// ---------------------------------------------------------------------------
// Carved Obsidian-Basalt Pedestal & Sculpted Dark-Bronze Museum Cradle
// ---------------------------------------------------------------------------

function buildMuseumPedestalAndCradle(
  mats: ReturnType<typeof createMuseumPedestalMaterials>,
): { plinth: THREE.Group; cradle: THREE.Group } {
  const plinth = new THREE.Group();
  plinth.name = 'museumPedestal';

  // Stepped dark obsidian-basalt circular plinth (y = 0 -> 0.24 m)
  const plinthGeo = new THREE.LatheGeometry(
    [
      new THREE.Vector2(0.001, 0.0),
      new THREE.Vector2(0.72, 0.0),
      new THREE.Vector2(0.72, 0.045),
      new THREE.Vector2(0.68, 0.065),
      new THREE.Vector2(0.62, 0.068),
      new THREE.Vector2(0.61, 0.185),
      new THREE.Vector2(0.57, 0.215),
      new THREE.Vector2(0.54, 0.238),
      new THREE.Vector2(0.001, 0.240),
    ],
    64,
  );
  ensureContactOcclusion(plinthGeo);
  {
    const pos = plinthGeo.attributes.position as THREE.BufferAttribute;
    const occ = plinthGeo.attributes.aOcc as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) {
      const y = pos.getY(i);
      // Darken base floor contact & step undercuts
      const baseAo = THREE.MathUtils.smoothstep(y, 0.0, 0.06);
      const stepAo = Math.abs(y - 0.066) < 0.015 ? 0.55 : 1.0;
      occ.setX(i, (0.35 + 0.65 * baseAo) * stepAo);
    }
  }
  const plinthMesh = new THREE.Mesh(plinthGeo, mats.obsidianStone);
  plinthMesh.castShadow = true;
  plinthMesh.receiveShadow = true;
  plinth.add(plinthMesh);

  // Brushed antique-gold museum inlay bevel rings around the plinth
  for (const [r, y, tube] of [[0.622, 0.068, 0.0055], [0.562, 0.218, 0.0045]] as const) {
    const ringGeo = new THREE.TorusGeometry(r, tube, 10, 72);
    ringGeo.rotateX(Math.PI / 2);
    ensureContactOcclusion(ringGeo);
    const ring = new THREE.Mesh(ringGeo, mats.brassInlay);
    ring.position.y = y;
    ring.castShadow = true;
    ring.receiveShadow = true;
    plinth.add(ring);
  }

  // Sleek sculpted low-profile matte-bronze museum armature cradle rising from ONE central pedestal column
  // and branching cleanly behind the lower central iron shaft (zero tall spindly wires!)
  const cradle = new THREE.Group();
  cradle.name = 'museumCradle';

  const staffAxis = new THREE.Vector3(-Math.sin(STAFF_TILT_Z), Math.cos(STAFF_TILT_Z), 0);
  const pointOnStaff = (localY: number) =>
    new THREE.Vector3(0, STAFF_CENTER_Y, 0).addScaledVector(staffAxis, localY);

  // Sculpted central dark-bronze riser base anchored behind the lower staff center of gravity
  const riserBase = new THREE.Vector3(-0.08, 0.24, -0.14);
  const footGeo = new THREE.LatheGeometry(
    [
      new THREE.Vector2(0.001, 0.0),
      new THREE.Vector2(0.095, 0.0),
      new THREE.Vector2(0.085, 0.028),
      new THREE.Vector2(0.052, 0.055),
      new THREE.Vector2(0.028, 0.14),
      new THREE.Vector2(0.020, 0.56),
    ],
    24,
  );
  ensureContactOcclusion(footGeo);
  const footMesh = new THREE.Mesh(footGeo, mats.cradleBronze);
  footMesh.position.copy(riserBase);
  footMesh.castShadow = true;
  footMesh.receiveShadow = true;
  cradle.add(footMesh);

  const footTrimGeo = new THREE.TorusGeometry(0.088, 0.004, 8, 32);
  footTrimGeo.rotateX(Math.PI / 2);
  ensureContactOcclusion(footTrimGeo);
  const footTrim = new THREE.Mesh(footTrimGeo, mats.brassInlay);
  footTrim.position.set(riserBase.x, 0.268, riserBase.z);
  cradle.add(footTrim);

  // Twin graceful cantilevered bronze saddle arms branching from the central riser up to the back of the iron shaft
  for (const [localY, branchY] of [[-0.31, 0.68], [0.16, 0.78]] as const) {
    const target = pointOnStaff(localY);
    const start = new THREE.Vector3(riserBase.x, branchY, riserBase.z);
    const mid = start.clone().lerp(target, 0.55);
    mid.z -= 0.04;
    const armCurve = new THREE.CatmullRomCurve3([start, mid, target.clone().add(new THREE.Vector3(0, -0.005, -0.014))]);
    const armGeo = new THREE.TubeGeometry(armCurve, 16, 0.009, 10, false);
    ensureContactOcclusion(armGeo);
    const armMesh = new THREE.Mesh(armGeo, mats.cradleBronze);
    armMesh.castShadow = true;
    armMesh.receiveShadow = true;
    cradle.add(armMesh);

    const yokeGeo = new THREE.TorusGeometry(0.028, 0.0048, 8, 20, Math.PI * 1.12);
    ensureContactOcclusion(yokeGeo);
    const yoke = new THREE.Mesh(yokeGeo, mats.cradleBronze);
    yoke.position.copy(target);
    yoke.rotation.set(Math.PI / 2, 0, STAFF_TILT_Z);
    yoke.rotateZ(Math.PI * 0.94);
    yoke.castShadow = true;
    cradle.add(yoke);
  }

  return { plinth, cradle };
}

// ---------------------------------------------------------------------------
// Atmospheric Obsidian Gallery Studio Dome + Floor + Floating Golden Motes
// ---------------------------------------------------------------------------

function buildGalleryBackdrop(): {
  group: THREE.Group;
  setBackdropMood: (mood: PropMood) => void;
} {
  const group = new THREE.Group();
  group.name = 'galleryBackdrop';

  const uTopCol = uniform(new THREE.Color('#090c12'));
  const uMidCol = uniform(new THREE.Color('#191f2a'));
  const uGlowCol = uniform(new THREE.Color('#2c3342'));
  const uBotCol = uniform(new THREE.Color('#0b0d12'));

  // Studio cyclorama dome with moody vertical gradient + subtle gallery spotlight halo behind staff
  const domeGeo = new THREE.SphereGeometry(16, 40, 24);
  const domeMat = new MeshBasicNodeMaterial({ side: THREE.BackSide, depthWrite: false });
  {
    const dir = positionLocal.normalize();
    const h = clamp(dir.y.mul(0.5).add(0.5), 0, 1);
    const baseGrad = mix(uBotCol, mix(uMidCol, uTopCol, smoothstep(0.42, 0.92, h)), smoothstep(0.08, 0.48, h));
    // Soft gallery backlight halo centered behind the staff (direction around -Z, slight +Y)
    const backDot = clamp(dot(dir, vec3(0.08, 0.16, -0.98)), 0, 1);
    const halo = smoothstep(0.55, 0.995, backDot).pow(2.4);
    // Secondary subtle front-fill ambient bounce so orbiting 360° always has refined museum depth
    const horizBand = smoothstep(0.0, 0.35, float(1).sub(dir.y.abs())).mul(0.24);
    const col = baseGrad.add(uGlowCol.mul(halo.mul(1.15).add(horizBand)));
    domeMat.colorNode = col;
  }
  const dome = new THREE.Mesh(domeGeo, domeMat);
  group.add(dome);

  // Compact shadow-catching floor halo immediately around the obsidian plinth (zero full-screen alpha overdraw!)
  const floorGeo = new THREE.CircleGeometry(2.1, 48);
  floorGeo.rotateX(-Math.PI / 2);
  ensureContactOcclusion(floorGeo);
  const floorMat = new MeshStandardNodeMaterial({ transparent: true, depthWrite: false });
  floorMat.name = 'wukong7r/museum-gallery-floor';
  {
    const dist = length(positionLocal.xz);
    const pool = float(1).sub(smoothstep(0.68, 2.05, dist));
    const centerCol = vec3(0.022, 0.025, 0.032);
    const edgeCol = vec3(0.007, 0.009, 0.013);
    floorMat.colorNode = mix(edgeCol, centerCol, pool);
    floorMat.roughnessNode = mix(float(0.92), float(0.48), pool);
    floorMat.metalnessNode = float(0.06);
    floorMat.opacityNode = pool.pow(1.6);
    floorMat.normalNode = normalLocal;
  }
  const floor = new THREE.Mesh(floorGeo, floorMat);
  floor.receiveShadow = true;
  group.add(floor);

  const setBackdropMood = (mood: PropMood) => {
    if (mood === 'gallery') {
      uTopCol.value.set('#090c12');
      uMidCol.value.set('#181e29');
      uGlowCol.value.set('#2b3446');
      uBotCol.value.set('#0a0c11');
    } else {
      uTopCol.value.set('#0c0806');
      uMidCol.value.set('#1e130c');
      uGlowCol.value.set('#3f2210');
      uBotCol.value.set('#090605');
    }
  };

  return { group, setBackdropMood };
}

/** Subtle drifting golden gallery dust motes / warm temple torch embers (1 InstancedMesh draw call). */
function buildGoldenMotes(): {
  group: THREE.Group;
  update: (t: number, mood: PropMood) => void;
} {
  const group = new THREE.Group();
  group.name = 'goldenMotes';
  const uColor = uniform(new THREE.Color('#ffd990'));
  const uBoost = uniform(1.55);

  const mat = new MeshBasicNodeMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
  mat.colorNode = vec3(0, 0, 0);
  mat.emissiveNode = uColor.mul(uBoost);
  mat.opacityNode = float(0.82);

  const count = 40;
  const geo = new THREE.OctahedronGeometry(0.0045, 0);
  const mesh = new THREE.InstancedMesh(geo, mat, count);
  mesh.frustumCulled = false;
  group.add(mesh);

  interface Mote {
    r: number;
    angle: number;
    baseY: number;
    speedY: number;
    phase: number;
    scale: number;
  }
  const motes: Mote[] = [];
  let seed = 0x51a7c91;
  const rnd = () => {
    seed = (Math.imul(seed ^ (seed >>> 15), 0x2c1b3c6d) + 0x9e3779b9) >>> 0;
    return (seed >>> 0) / 4294967296;
  };

  for (let i = 0; i < count; i++) {
    motes.push({
      r: 0.26 + rnd() * 1.12,
      angle: rnd() * Math.PI * 2,
      baseY: 0.35 + rnd() * 2.15,
      speedY: 0.04 + rnd() * 0.07,
      phase: rnd() * Math.PI * 2,
      scale: 0.65 + rnd() * 1.15,
    });
  }

  const dummy = new THREE.Object3D();
  const update = (t: number, mood: PropMood) => {
    if (mood === 'gallery') {
      uColor.value.set('#ffe2a8');
      uBoost.value = 1.35;
    } else {
      uColor.value.set('#ff8d32');
      uBoost.value = 2.8;
    }
    const speedMult = mood === 'torchlight' ? 2.1 : 1.0;
    for (let i = 0; i < count; i++) {
      const m = motes[i];
      const y = 0.32 + ((m.baseY - 0.32 + t * m.speedY * speedMult) % 2.25);
      const a = m.angle + t * 0.08 * speedMult + Math.sin(t * 0.6 + m.phase) * 0.12;
      const sway = Math.sin(t * 0.9 + m.phase) * 0.05;
      const pulse = m.scale * (0.72 + 0.28 * Math.sin(t * 2.4 + m.phase * 2.0));
      dummy.position.set(Math.cos(a) * (m.r + sway), y, Math.sin(a) * (m.r + sway));
      dummy.rotation.set(t * 0.6 + m.phase, t * 0.9, 0);
      dummy.scale.setScalar(pulse);
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
    }
    mesh.instanceMatrix.needsUpdate = true;
  };
  update(0, 'gallery');

  return { group, update };
}

// ---------------------------------------------------------------------------
// Scene Assembly Entrypoint
// ---------------------------------------------------------------------------

export function buildJingubangShowcaseScene(renderer: WebGPURenderer): JingubangShowcaseScene {
  const lutBakeMs = getVolumeNoiseLUT().bakeMs;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#0a0d13');
  scene.environment = buildStudioEnvironment(renderer);
  scene.environmentIntensity = 1.18;

  // Backdrop dome & museum floor
  const backdrop = buildGalleryBackdrop();
  scene.add(backdrop.group);

  // Pedestal & cradle
  const pedMats = createMuseumPedestalMaterials();
  const { plinth, cradle } = buildMuseumPedestalAndCradle(pedMats);
  scene.add(plinth);

  // Turntable group holds the hero 如意金箍棒 + bronze armature cradle
  const turntable = new THREE.Group();
  turntable.name = 'turntableRig';
  turntable.add(cradle);

  const staffMats = createJingubangMaterials();
  const staff = createRuyiJingubang(staffMats);
  staff.position.set(0, STAFF_CENTER_Y, 0);
  staff.rotation.set(0, 0, STAFF_TILT_Z);
  turntable.add(staff);
  scene.add(turntable);

  // Subtle golden dust motes / torch embers
  const motes = buildGoldenMotes();
  scene.add(motes.group);

  // Dramatic 3-Point + Accent Museum Lighting Rig
  const keyLight = new THREE.DirectionalLight('#ffebd0', 3.6);
  keyLight.position.set(2.3, 3.6, 2.7);
  keyLight.target.position.set(0.05, 1.35, 0);
  keyLight.castShadow = true;
  keyLight.shadow.mapSize.set(2048, 2048);
  keyLight.shadow.camera.near = 0.5;
  keyLight.shadow.camera.far = 11.0;
  keyLight.shadow.camera.left = -1.75;
  keyLight.shadow.camera.right = 1.75;
  keyLight.shadow.camera.top = 1.75;
  keyLight.shadow.camera.bottom = -1.75;
  keyLight.shadow.bias = -0.00035;
  keyLight.shadow.normalBias = 0.008;
  scene.add(keyLight, keyLight.target);

  const rimLight = new THREE.DirectionalLight('#a8ccff', 2.35);
  rimLight.position.set(-2.6, 2.5, -2.4);
  rimLight.target.position.set(0.05, 1.45, 0);
  scene.add(rimLight, rimLight.target);

  const fillLight = new THREE.DirectionalLight('#dfcdb4', 0.85);
  fillLight.position.set(-2.1, 1.0, 2.4);
  fillLight.target.position.set(0, 1.25, 0);
  scene.add(fillLight, fillLight.target);

  const torchAccent = new THREE.PointLight('#ff8f34', 0.0, 7.5, 1.5);
  torchAccent.position.set(1.35, 1.45, 1.25);
  scene.add(torchAccent);

  const hemiLight = new THREE.HemisphereLight('#c4d4ec', '#2e2418', 0.42);
  scene.add(hemiLight);

  // Q1 StaticShadowBaker: single-bake shadows in steady state (0 shadow passes/frame when idle)
  const shadows = createStaticShadowBaker(scene);

  let activeMood: PropMood = 'gallery';
  let torchBaseIntensity = 0;

  const setMood = (mood: PropMood) => {
    activeMood = mood;
    backdrop.setBackdropMood(mood);
    if (mood === 'gallery') {
      scene.environmentIntensity = 1.18;
      keyLight.color.set('#ffebd0');
      keyLight.intensity = 3.6;
      keyLight.position.set(2.3, 3.6, 2.7);

      rimLight.color.set('#a8ccff');
      rimLight.intensity = 2.35;
      rimLight.position.set(-2.6, 2.5, -2.4);

      fillLight.color.set('#dfcdb4');
      fillLight.intensity = 0.85;
      fillLight.position.set(-2.1, 1.0, 2.4);

      torchBaseIntensity = 0.0;
      torchAccent.intensity = 0.0;
      torchAccent.visible = false;

      hemiLight.color.set('#c4d4ec');
      hemiLight.groundColor.set('#2e2418');
      hemiLight.intensity = 0.42;
    } else {
      scene.environmentIntensity = 0.72;
      keyLight.color.set('#ff9e44');
      keyLight.intensity = 4.6;
      keyLight.position.set(2.5, 1.8, 2.1);

      rimLight.color.set('#ff6a28');
      rimLight.intensity = 2.75;
      rimLight.position.set(-2.2, 2.1, -2.0);

      fillLight.color.set('#5a75ad');
      fillLight.intensity = 0.75;
      fillLight.position.set(-2.4, 2.6, 1.8);

      torchBaseIntensity = 6.2;
      torchAccent.visible = true;
      torchAccent.intensity = torchBaseIntensity;

      hemiLight.color.set('#ffaa5a');
      hemiLight.groundColor.set('#2c1208');
      hemiLight.intensity = 0.36;
    }
    shadows.rebakeAll();
  };

  setMood('gallery');

  let meshCount = 0;
  let lightCount = 0;
  scene.traverse((o) => {
    if ((o as THREE.Mesh).isMesh) meshCount++;
    if ((o as THREE.Light).isLight) lightCount++;
  });

  let shadowSpinAccum = 0;
  const update = (elapsedSec: number, dt: number, spinning: boolean, isStatic: boolean) => {
    const t = isStatic ? 0 : elapsedSec;
    motes.update(t, activeMood);

    if (activeMood === 'torchlight') {
      const flicker = isStatic
        ? 1.0
        : 1.0 + 0.09 * Math.sin(t * 11.3) * Math.sin(t * 6.7) + 0.04 * Math.cos(t * 17.1);
      torchAccent.intensity = torchBaseIntensity * flicker;
      keyLight.intensity = 4.6 * (0.94 + 0.06 * flicker);
    }

    if (spinning && !isStatic) {
      const deltaAngle = dt * 0.42;
      turntable.rotation.y += deltaAngle;
      shadowSpinAccum += deltaAngle;
      // Refresh static shadow map smoothly while spinning without stalling GPU
      if (shadowSpinAccum >= 0.03) {
        shadowSpinAccum = 0;
        shadows.rebakeKey();
      }
    }
  };

  const dispose = () => {
    scene.environment?.dispose();
  };

  return {
    scene,
    turntable,
    staff,
    shadows,
    lutBakeMs,
    reliefBakeMs: staffMats.reliefBakeMs,
    meshCount,
    lightCount,
    setMood,
    update,
    dispose,
  };
}
