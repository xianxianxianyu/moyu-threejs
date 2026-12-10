import * as THREE from 'three';
import {
  MeshBasicNodeMaterial,
  MeshPhysicalNodeMaterial,
  MeshStandardNodeMaterial,
  PMREMGenerator,
  type WebGPURenderer,
} from 'three/webgpu';
import {
  clamp,
  float,
  length,
  mix,
  positionLocal,
  positionWorld,
  smoothstep,
  vec3,
} from 'three/tsl';
import {
  bumpNormal,
  contactOccNode,
  createStaticShadowBaker,
  ensureContactOcclusion,
  lod,
  lutFbm,
  type StaticShadowBakerHandle,
} from '@/runtime';
import { createMedicineGourd, type MedicineGourdParts } from '@/assets/wukong7r/medicineGourd';
import {
  applyMedicineGourdMaterials,
  createMedicineGourdMaterials,
} from '@/materials/wukong7r/medicineGourdMaterials';

export type PropMood = 'studio' | 'candlelit';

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

export const PROP_CAMERAS: CameraPreset[] = [
  {
    id: 'hero',
    label: '1. Full Hero Silhouette',
    cam: { pos: [0.06, 0.24, 0.685], target: [0.014, 0.178, 0.0], fov: 35 },
  },
  {
    id: 'porcelain',
    label: '2. Cobalt Porcelain & Gold Scroll Macro',
    cam: { pos: [-0.075, 0.118, 0.285], target: [-0.008, 0.098, 0.02], fov: 31 },
  },
  {
    id: 'ebony',
    label: '3. Ebony Cloud Relief & Jade Stopper Macro',
    cam: { pos: [0.065, 0.345, 0.265], target: [0.0, 0.285, 0.0], fov: 31 },
  },
  {
    id: 'waist',
    label: '4. Waist Brass Rim & Crimson Cord',
    cam: { pos: [0.275, 0.205, 0.195], target: [0.035, 0.170, 0.015], fov: 32 },
  },
];

export interface MedicineGourdSceneHandle {
  scene: THREE.Scene;
  gourd: MedicineGourdParts;
  turntable: THREE.Group;
  shadows: StaticShadowBakerHandle;
  atlasBakeMs: number;
  setMood(mood: PropMood): void;
  update(elapsedSec: number, dtSec: number, spin: boolean, isStatic: boolean): void;
}

function hex(code: string) {
  const c = new THREE.Color(code);
  return vec3(c.r, c.g, c.b);
}

/**
 * Procedural dark-slate museum studio PMREM environment with large curved overhead & side softbox strips.
 * Designed specifically to sweep crisp specular streaks across glossy cobalt porcelain and gilded gold scrollwork.
 */
function buildStudioEnvironment(renderer: WebGPURenderer, mood: PropMood): THREE.Texture {
  const pmrem = new PMREMGenerator(renderer);
  const envScene = new THREE.Scene();

  const isStudio = mood === 'studio';
  envScene.background = new THREE.Color(isStudio ? 0x161a24 : 0x130c08);

  const addSoftbox = (
    w: number,
    h: number,
    colorHex: number,
    intensity: number,
    pos: [number, number, number],
  ) => {
    const col = new THREE.Color(colorHex).multiplyScalar(intensity);
    const mat = new MeshBasicNodeMaterial({ color: col, side: THREE.DoubleSide });
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat);
    mesh.position.set(pos[0], pos[1], pos[2]);
    mesh.lookAt(0, 0, 0);
    envScene.add(mesh);
  };

  if (isStudio) {
    // Tall curved studio key softbox upper-front-left (sweeps clean highlight streak across cobalt glaze & ebony)
    addSoftbox(14, 24, 0xfff8ee, 3.6, [-16, 18, 20]);
    // Overhead top-dome museum gallery diffuser
    addSoftbox(22, 16, 0xf2f5ff, 2.2, [2, 28, 8]);
    // Warm golden right-rear rim strip (ignites brass waist flange, gold lotus edges & jade flutes)
    addSoftbox(10, 22, 0xffd79e, 3.0, [22, 10, -14]);
    // Cool museum fill bounce on right-front
    addSoftbox(18, 16, 0x8eaad6, 1.05, [20, 4, 16]);
    // Subtle dark slate floor bounce card
    addSoftbox(36, 36, 0x262a34, 0.7, [0, -24, 0]);
  } else {
    // Candlelit Apothecary: rich warm flame softbox strips + deep shadowy amber interior + subtle moon kicker
    addSoftbox(12, 20, 0xffa852, 4.4, [15, 9, 18]);
    addSoftbox(9, 14, 0xff7c2e, 2.8, [-18, 6, 14]);
    addSoftbox(14, 18, 0x5c7eb8, 1.65, [-16, 20, -18]); // cool blue-moon rim separating dark ebony!
    addSoftbox(16, 12, 0xd89c5a, 1.1, [0, 26, 2]);
    addSoftbox(34, 34, 0x26170d, 0.6, [0, -24, 0]);
  }

  const rt = pmrem.fromScene(envScene, 0.025);
  pmrem.dispose();
  return rt.texture;
}

/** Build the carved dark museum slate & brass-inlaid turntable plinth resting cleanly under y = 0. */
function buildMuseumPlinth(): THREE.Group {
  const group = new THREE.Group();
  group.name = 'museumTurntablePlinth';

  // Main beveled dark slate cylinder (top face sits cleanly at y = 0.0)
  const plinthPts = [
    new THREE.Vector2(0.0, -0.055),
    new THREE.Vector2(0.245, -0.055),
    new THREE.Vector2(0.245, -0.036),
    new THREE.Vector2(0.228, -0.028),
    new THREE.Vector2(0.218, -0.008),
    new THREE.Vector2(0.210, 0.0),
    new THREE.Vector2(0.0, 0.0),
  ];
  const plinthGeo = ensureContactOcclusion(new THREE.LatheGeometry(plinthPts, 96));
  const P = positionWorld;
  const occ = contactOccNode();
  const slateGrain = lutFbm(P.mul(18.0), 3).mul(0.5).add(0.5);
  const slateFine = lutFbm(P.mul(62.0), 2).mul(0.5).add(0.5).mul(lod(62));
  const radDist = length(vec3(positionLocal.x, float(0), positionLocal.z));
  const centerShadow = smoothstep(0.035, 0.145, radDist);

  const slateMat = new MeshPhysicalNodeMaterial();
  slateMat.name = 'wukong7r/museum-dark-slate';
  slateMat.colorNode = mix(hex('#171a22'), hex('#292d38'), clamp(slateGrain.mul(0.7).add(slateFine.mul(0.3)), 0, 1))
    .mul(mix(float(0.56), float(1.0), centerShadow))
    .mul(mix(float(0.7), float(1.0), occ));
  slateMat.roughnessNode = clamp(mix(float(0.36), float(0.62), slateGrain.mul(0.6).add(slateFine.mul(0.4))), 0, 1);
  slateMat.metalnessNode = float(0.0);
  slateMat.clearcoatNode = float(0.24);
  slateMat.clearcoatRoughnessNode = float(0.28);
  slateMat.normalNode = bumpNormal(slateGrain.mul(0.00028).add(slateFine.mul(0.00008)), 1.0);

  const plinthMesh = new THREE.Mesh(plinthGeo, slateMat);
  plinthMesh.name = 'darkSlatePlinth';
  plinthMesh.receiveShadow = true;
  plinthMesh.castShadow = true;
  group.add(plinthMesh);

  // Fine recessed antique brass museum ring inlaid around the turntable bevel
  const inlayRingGeo = ensureContactOcclusion(new THREE.TorusGeometry(0.194, 0.0018, 12, 96));
  const brassMat = new MeshStandardNodeMaterial();
  brassMat.name = 'wukong7r/plinth-brass-inlay';
  brassMat.colorNode = hex('#b89144').mul(mix(float(0.86), float(1.12), slateGrain));
  brassMat.roughnessNode = clamp(mix(float(0.26), float(0.42), slateGrain), 0, 1);
  brassMat.metalnessNode = float(0.88);
  const inlayMesh = new THREE.Mesh(inlayRingGeo, brassMat);
  inlayMesh.rotation.x = Math.PI / 2;
  inlayMesh.position.y = -0.0005;
  inlayMesh.receiveShadow = true;
  group.add(inlayMesh);

  // Subtle carved lower museum plinth foot collar grounding the slate turntable cleanly against the infinite cyclorama
  const baseSkirtGeo = ensureContactOcclusion(new THREE.CylinderGeometry(0.246, 0.268, 0.018, 96));
  const baseSkirtMat = new MeshStandardNodeMaterial();
  baseSkirtMat.name = 'wukong7r/plinth-base-collar';
  baseSkirtMat.colorNode = hex('#0e1118');
  baseSkirtMat.roughnessNode = float(0.86);
  baseSkirtMat.metalnessNode = float(0.0);
  const baseSkirt = new THREE.Mesh(baseSkirtGeo, baseSkirtMat);
  baseSkirt.position.y = -0.064;
  baseSkirt.receiveShadow = true;
  group.add(baseSkirt);

  return group;
}

/** Build subtle floating warm apothecary incense motes (visible mainly in Candlelit Apothecary mood). */
function buildApothecaryMotes(): {
  points: THREE.Points;
  update: (t: number) => void;
  setIntensity: (v: number) => void;
} {
  const count = 36;
  const basePos = new Float32Array(count * 3);
  const currPos = new Float32Array(count * 3);
  const phases = new Float32Array(count);

  for (let i = 0; i < count; i++) {
    const a = (i / count) * Math.PI * 2 + (i % 5) * 0.4;
    const r = 0.16 + ((i * 37) % 100) / 100 * 0.24;
    const y = 0.03 + ((i * 53) % 100) / 100 * 0.36;
    basePos[i * 3] = Math.cos(a) * r;
    basePos[i * 3 + 1] = y;
    basePos[i * 3 + 2] = Math.sin(a) * r;
    currPos[i * 3] = basePos[i * 3];
    currPos[i * 3 + 1] = y;
    currPos[i * 3 + 2] = basePos[i * 3 + 2];
    phases[i] = i * 1.37;
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(currPos, 3));
  const mat = new THREE.PointsMaterial({
    color: new THREE.Color(0xffc778),
    size: 0.0045,
    transparent: true,
    opacity: 0.0,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });

  const points = new THREE.Points(geo, mat);
  points.name = 'apothecaryEmberMotes';
  points.userData.fx = 'apothecary-motes';

  return {
    points,
    update(t: number) {
      const attr = geo.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < count; i++) {
        const ph = phases[i];
        const bx = basePos[i * 3];
        const by = basePos[i * 3 + 1];
        const bz = basePos[i * 3 + 2];
        const driftY = ((by + t * 0.012) % 0.38) + 0.02;
        attr.setXYZ(i, bx + Math.sin(t * 0.6 + ph) * 0.012, driftY, bz + Math.cos(t * 0.5 + ph) * 0.012);
      }
      attr.needsUpdate = true;
    },
    setIntensity(v: number) {
      mat.opacity = v;
      points.visible = v > 0.01;
    },
  };
}

/**
 * Assemble the complete 360° Museum Turntable Showcase scene for the Medicine Sage Gourd (`药师青花葫芦`).
 * Wires Q1 `StaticShadowBaker`, dual PMREM studio/candlelit IBL, and Q3 `porcelainGlazeGilt` hero prop.
 */
export function buildMedicineGourdScene(renderer: WebGPURenderer): MedicineGourdSceneHandle {
  const scene = new THREE.Scene();

  // Soft curved studio cyclorama sphere with seamless infinity gallery vignette behind the hero prop
  const backdropGeo = new THREE.SphereGeometry(4.5, 48, 32);
  const backdropMat = new MeshBasicNodeMaterial({ side: THREE.BackSide });
  const bgElev = clamp(positionLocal.y.mul(0.28).add(0.36), 0, 1);
  const bgStudioColor = mix(hex('#0a0c12'), hex('#1d2332'), bgElev);
  const bgCandleColor = mix(hex('#0a0605'), hex('#24140c'), bgElev);
  backdropMat.colorNode = bgStudioColor;
  const backdrop = new THREE.Mesh(backdropGeo, backdropMat);
  backdrop.name = 'museumStudioCyclorama';
  scene.add(backdrop);

  // Museum turntable plinth + Hero Medicine Sage Gourd
  const plinth = buildMuseumPlinth();
  scene.add(plinth);

  const turntable = new THREE.Group();
  turntable.name = 'heroTurntableGroup';
  const gourd = createMedicineGourd();
  const matSet = createMedicineGourdMaterials();
  applyMedicineGourdMaterials(gourd, matSet);
  // Orient canonical hero 3/4 view so lotus blossom, bold white clouds, brass rim, and crimson cord face the camera cleanly
  gourd.root.rotation.y = 0.22;
  turntable.add(gourd.root);
  scene.add(turntable);

  // Subtle apothecary dust motes for Candlelit Apothecary mood
  const motes = buildApothecaryMotes();
  scene.add(motes.points);

  // Calibrated museum 3-point + overhead porcelain key lighting
  const hemi = new THREE.HemisphereLight(0xdce6f8, 0x26201a, 0.55);
  scene.add(hemi);

  const keyLight = new THREE.DirectionalLight(0xfff5e6, 2.7);
  keyLight.name = 'studioKeyLight';
  keyLight.position.set(-0.65, 1.05, 0.82);
  keyLight.castShadow = true;
  keyLight.shadow.mapSize.set(1024, 1024);
  keyLight.shadow.camera.near = 0.2;
  keyLight.shadow.camera.far = 3.2;
  keyLight.shadow.camera.left = -0.34;
  keyLight.shadow.camera.right = 0.34;
  keyLight.shadow.camera.top = 0.44;
  keyLight.shadow.camera.bottom = -0.24;
  keyLight.shadow.bias = -0.0004;
  keyLight.shadow.normalBias = 0.006;
  scene.add(keyLight);

  const rimLight = new THREE.DirectionalLight(0xffd79e, 1.95);
  rimLight.name = 'studioWarmRimLight';
  rimLight.position.set(0.85, 0.52, -0.68);
  scene.add(rimLight);

  const fillLight = new THREE.DirectionalLight(0x9ab8e8, 0.85);
  fillLight.name = 'studioCoolFillLight';
  fillLight.position.set(0.72, 0.32, 0.65);
  scene.add(fillLight);

  // Warm apothecary candle point light (low in studio, luminous & flickering in Candlelit Apothecary mood)
  const candleLight = new THREE.PointLight(0xff9640, 0.0, 2.4, 1.8);
  candleLight.name = 'apothecaryCandleLight';
  candleLight.position.set(0.36, 0.24, 0.34);
  scene.add(candleLight);

  // Pre-bake both procedural PMREM IBL environments at startup (zero external HDRI!)
  const envStudio = buildStudioEnvironment(renderer, 'studio');
  const envCandle = buildStudioEnvironment(renderer, 'candlelit');

  // Q1 StaticShadowBaker: freeze static shadow maps (0 shadow passes/frame in steady state; rebakes on mood toggle)
  const shadows = createStaticShadowBaker(scene);

  let currentMood: PropMood = 'studio';
  let candleBaseIntensity = 0.0;

  const setMood = (mood: PropMood) => {
    currentMood = mood;
    if (mood === 'studio') {
      scene.environment = envStudio;
      scene.environmentIntensity = 1.05;
      scene.background = new THREE.Color(0x161a24);
      backdropMat.colorNode = bgStudioColor;
      backdropMat.needsUpdate = true;
      hemi.color.setHex(0xdce6f8);
      hemi.groundColor.setHex(0x28231e);
      hemi.intensity = 0.55;
      keyLight.color.setHex(0xfff6e9);
      keyLight.intensity = 2.75;
      keyLight.position.set(-0.65, 1.05, 0.82);
      rimLight.color.setHex(0xffd79e);
      rimLight.intensity = 1.95;
      rimLight.position.set(0.85, 0.52, -0.68);
      fillLight.color.setHex(0x9ab8e8);
      fillLight.intensity = 0.88;
      fillLight.position.set(0.72, 0.32, 0.65);
      candleBaseIntensity = 0.0;
      candleLight.intensity = 0.0;
      motes.setIntensity(0.0);
    } else {
      scene.environment = envCandle;
      scene.environmentIntensity = 0.94;
      scene.background = new THREE.Color(0x120b07);
      backdropMat.colorNode = bgCandleColor;
      backdropMat.needsUpdate = true;
      hemi.color.setHex(0x88a4d6);
      hemi.groundColor.setHex(0x2e170a);
      hemi.intensity = 0.50;
      keyLight.color.setHex(0xffb56b);
      keyLight.intensity = 2.45;
      keyLight.position.set(0.72, 0.78, 0.72);
      rimLight.color.setHex(0x7ba4e6); // cool moonlight counter-rim separating dark ebony & preserving cobalt porcelain blue!
      rimLight.intensity = 2.05;
      rimLight.position.set(-0.78, 0.68, -0.52);
      fillLight.color.setHex(0x6e94d8); // cool apothecary window fill so cobalt glaze stays rich blue!
      fillLight.intensity = 0.92;
      fillLight.position.set(-0.68, 0.28, 0.72);
      candleBaseIntensity = 1.65;
      candleLight.intensity = candleBaseIntensity;
      motes.setIntensity(0.55);
    }
    shadows.rebakeAll();
  };

  setMood('studio');

  return {
    scene,
    gourd,
    turntable,
    shadows,
    atlasBakeMs: matSet.atlasBakeMs,
    setMood,
    update(elapsedSec: number, dtSec: number, spin: boolean, isStatic: boolean) {
      if (spin && !isStatic) {
        turntable.rotation.y += dtSec * 0.28;
      }
      if (currentMood === 'candlelit') {
        if (isStatic) {
          candleLight.intensity = candleBaseIntensity;
        } else {
          const flicker = 1 + 0.08 * Math.sin(elapsedSec * 8.4) * Math.sin(elapsedSec * 4.7 + 1.1);
          candleLight.intensity = candleBaseIntensity * flicker;
          motes.update(elapsedSec);
        }
      }
    },
  };
}
