import * as THREE from 'three';
import {
  MeshBasicNodeMaterial,
  MeshStandardNodeMaterial,
  PMREMGenerator,
  type WebGPURenderer,
} from 'three/webgpu';
import {
  clamp,
  float,
  length,
  mix,
  positionWorld,
  smoothstep,
  uniform,
  vec3,
} from 'three/tsl';
import {
  bumpNormal,
  createStaticShadowBaker,
  lod,
  lutFbm,
  lutNoise,
  type StaticShadowBakerHandle,
} from '@/runtime';
import {
  createPlantainFan,
  type PlantainFanAsset,
} from '@/assets/wukong7r/plantainFan';

export type StudioMood = 'moonlit' | 'ember';

export interface CameraPreset {
  id: string;
  label: string;
  pos: [number, number, number];
  target: [number, number, number];
  fov: number;
}

export const CAMERA_PRESETS: ReadonlyArray<CameraPreset> = [
  {
    id: 'hero',
    label: '1. Full Hero Diagonal',
    pos: [0.02, 0.02, 1.38],
    target: [0.01, -0.01, 0.0],
    fov: 38,
  },
  {
    id: 'membrane',
    label: '2. Iridescent Membrane & Silver Filigree Macro',
    pos: [0.16, 0.25, 0.56],
    target: [0.09, 0.21, 0.0],
    fov: 34,
  },
  {
    id: 'throat',
    label: '3. Lotus Throat & Jade Charms Macro',
    pos: [-0.14, -0.02, 0.52],
    target: [-0.02, -0.02, 0.0],
    fov: 34,
  },
  {
    id: 'backlit',
    label: '4. Backlit Rim View',
    pos: [-0.82, 0.14, -0.96],
    target: [0.03, 0.06, 0.0],
    fov: 38,
  },
];

export interface PlantainFanStudio {
  scene: THREE.Scene;
  fan: PlantainFanAsset;
  turntable: THREE.Group;
  shadows: StaticShadowBakerHandle;
  setMood(mood: StudioMood): void;
  update(timeSec: number, dtSec: number, spinning: boolean): void;
  dispose(): void;
}

/**
 * Generates an in-memory procedural studio PMREM light-card environment (zero external HDRI/network).
 * Crisp overhead & grazing silver/champagne studio softboxes give chased antique silver
 * museum-grade specular rolloff from every 360° orbit angle.
 */
function buildStudioEnvironment(renderer: WebGPURenderer, mood: StudioMood): THREE.Texture {
  const pmrem = new PMREMGenerator(renderer);
  const envScene = new THREE.Scene();
  envScene.background = new THREE.Color(mood === 'moonlit' ? '#13161b' : '#1b130f');

  const addLightCard = (
    color: string,
    intensity: number,
    pos: [number, number, number],
    size: [number, number],
  ) => {
    const mat = new MeshBasicNodeMaterial({
      color: new THREE.Color(color).multiplyScalar(intensity),
      side: THREE.DoubleSide,
    });
    const card = new THREE.Mesh(new THREE.PlaneGeometry(size[0], size[1]), mat);
    card.position.set(...pos);
    card.lookAt(0, 0, 0);
    envScene.add(card);
  };

  if (mood === 'moonlit') {
    // Cool museum gallery light cards: razor-crisp silver key strip, icy rim, warm bronze lower bounce
    addLightCard('#eef4ff', 4.6, [3.2, 4.0, 3.6], [3.2, 1.8]);
    addLightCard('#b9d6ff', 3.4, [-4.2, 2.2, 2.4], [2.4, 3.2]);
    addLightCard('#fff3e4', 2.8, [2.6, 1.4, -4.0], [3.4, 2.2]);
    addLightCard('#c4e0ff', 3.8, [-2.4, 3.0, -3.5], [2.2, 2.6]);
    addLightCard('#6a5844', 1.4, [0.0, -4.5, 1.0], [6.0, 6.0]);
    addLightCard('#dbe8f8', 2.4, [0.0, 5.5, 0.5], [4.5, 2.0]);
  } else {
    // Flaming Mountains / Warm Ember Backlight gallery cards
    addLightCard('#ffdcb8', 4.8, [3.0, 3.6, 3.4], [3.0, 1.8]);
    addLightCard('#ff8838', 5.4, [-2.5, 1.8, -3.8], [3.6, 3.0]);
    addLightCard('#ffbb70', 4.2, [2.8, 2.4, -3.4], [2.8, 2.4]);
    addLightCard('#7e9ec8', 2.4, [-4.2, 2.0, 2.6], [2.4, 3.0]);
    addLightCard('#7a3e1c', 1.8, [0.0, -4.5, 0.5], [6.0, 6.0]);
    addLightCard('#ffe7cc', 2.2, [0.0, 5.5, 0.5], [4.0, 2.0]);
  }

  const rt = pmrem.fromScene(envScene, 0.04);
  envScene.traverse((o) => {
    if ((o as THREE.Mesh).isMesh) {
      const m = o as THREE.Mesh;
      m.geometry.dispose();
      (m.material as THREE.Material).dispose();
    }
  });
  pmrem.dispose();
  return rt.texture;
}

/**
 * Builds the 360° Museum Turntable Studio Scene for 芭蕉扇 (Plantain Fan).
 */
export function buildPlantainFanStudio(renderer: WebGPURenderer): PlantainFanStudio {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#141312');

  const emberUniform = uniform(0);

  // ---- 1. Hero Prop: 芭蕉扇 mounted on centered 360° turntable pivot ----
  const displayTiltZ = -0.42; // ~-24° clockwise matching official hero composition
  const fan = createPlantainFan({ displayTiltZ });
  fan.root.rotation.z = displayTiltZ;

  const turntable = new THREE.Group();
  turntable.name = 'museumTurntable';
  turntable.add(fan.root);
  scene.add(turntable);

  // ---- 2. Sculpted Dark Museum Studio Backdrop Cyclorama & Obsidian Pedestal Ring ----
  const studioMat = new MeshStandardNodeMaterial();
  studioMat.name = 'wukong7r/museum-obsidian-backdrop';
  studioMat.side = THREE.BackSide;
  {
    const P = positionWorld;
    const nMacro = lutFbm(P.mul(0.85), 3);
    const nFine = lutNoise(P.mul(6.5)).mul(lod(6.5));
    const distCenter = length(vec3(P.x.mul(0.95), P.y.mul(1.15).sub(0.05), 0));
    // Deep dramatic obsidian-charcoal museum gallery vignette (matches official 芭蕉扇 mood!)
    const halo = float(1).sub(smoothstep(0.15, 2.35, distCenter));
    const coolDark = vec3(0.014, 0.015, 0.017);
    const coolGlow = vec3(0.068, 0.060, 0.052);
    const emberDark = vec3(0.022, 0.011, 0.008);
    const emberGlow = vec3(0.195, 0.075, 0.032);

    const baseBg = mix(coolDark, emberDark, emberUniform);
    const haloBg = mix(coolGlow, emberGlow, emberUniform);
    const col = mix(baseBg, haloBg, clamp(halo.mul(0.86).add(nMacro.mul(0.14)), 0, 1))
      .mul(float(0.92).add(nFine.mul(0.08)));

    studioMat.colorNode = col;
    studioMat.emissiveNode = col.mul(0.28);
    studioMat.roughnessNode = clamp(float(0.90).add(nMacro.mul(0.06)), 0.82, 0.96);
    studioMat.metalnessNode = float(0.01);
    studioMat.normalNode = bumpNormal(nMacro.mul(0.002).add(nFine.mul(0.0005)), 1.0);
  }

  const studioDome = new THREE.Mesh(new THREE.SphereGeometry(4.6, 36, 24), studioMat);
  studioDome.name = 'museumStudioDome';
  studioDome.receiveShadow = true;
  scene.add(studioDome);

  // Curved rear shadow-catcher gallery wall (BackSide at r=2.05 centered at origin so 360° backlit cameras NEVER clip it!)
  const wallMat = new MeshStandardNodeMaterial();
  wallMat.name = 'wukong7r/studio-shadow-wall';
  wallMat.side = THREE.BackSide;
  {
    const P = positionWorld;
    const grain = lutFbm(P.mul(2.0), 3);
    const coolWall = vec3(0.038, 0.034, 0.030);
    const emberWall = vec3(0.135, 0.058, 0.028);
    const fade = float(1).sub(smoothstep(0.15, 2.0, length(vec3(P.x, P.y, 0))));
    const base = mix(coolWall, emberWall, emberUniform).mul(float(0.45).add(fade.mul(0.75))).mul(float(0.90).add(grain.mul(0.14)));
    wallMat.colorNode = base;
    wallMat.roughnessNode = clamp(float(0.94).add(grain.mul(0.04)), 0.88, 0.99);
    wallMat.metalnessNode = float(0.0);
    wallMat.normalNode = bumpNormal(grain.mul(0.0012), 1.0);
  }
  const shadowWall = new THREE.Mesh(
    new THREE.CylinderGeometry(2.05, 2.05, 3.6, 36, 1, true, Math.PI * 0.65, Math.PI * 0.70),
    wallMat,
  );
  shadowWall.name = 'studioShadowBackdrop';
  shadowWall.receiveShadow = true;
  scene.add(shadowWall);

  // Dark brushed obsidian museum plinth placed cleanly below hero framing
  const plinthMat = new MeshStandardNodeMaterial();
  plinthMat.name = 'wukong7r/obsidian-plinth';
  {
    const P = positionWorld;
    const grain = lutFbm(P.mul(9.0), 3);
    const fine = lutNoise(P.mul(42.0)).mul(lod(42));
    plinthMat.colorNode = vec3(0.030, 0.031, 0.034).mul(float(0.88).add(grain.mul(0.20)));
    plinthMat.roughnessNode = clamp(float(0.32).add(grain.mul(0.14)), 0.18, 0.52);
    plinthMat.metalnessNode = float(0.18);
    plinthMat.normalNode = bumpNormal(grain.mul(0.0004).add(fine.mul(0.0001)), 1.0);
  }
  const plinth = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.48, 0.05, 48), plinthMat);
  plinth.name = 'museumObsidianPlinth';
  plinth.position.set(0, -0.78, 0);
  plinth.receiveShadow = true;
  scene.add(plinth);

  // Ultra-subtle museum atmospheric dust flecks (faint, tiny, far enough not to clutter macro views)
  const moteCount = 32;
  const moteGeo = new THREE.IcosahedronGeometry(0.0009, 0);
  const moteMat = new MeshStandardNodeMaterial();
  moteMat.name = 'wukong7r/museum-dust-motes';
  moteMat.colorNode = mix(vec3(0.38, 0.42, 0.48), vec3(0.85, 0.52, 0.28), emberUniform);
  moteMat.emissiveNode = mix(vec3(0.10, 0.13, 0.17), vec3(0.42, 0.18, 0.06), emberUniform);
  moteMat.roughnessNode = float(0.5);
  moteMat.metalnessNode = float(0.0);
  const motes = new THREE.InstancedMesh(moteGeo, moteMat, moteCount);
  motes.name = 'museumDustMotes';
  const moteSeeds: { x: number; y: number; z: number; s: number; phase: number }[] = [];
  const moteDummy = new THREE.Object3D();
  for (let i = 0; i < moteCount; i++) {
    const a = i * 2.3999632;
    const r = 0.34 + ((i * 37) % 100) * 0.006;
    const x = Math.cos(a) * r;
    const z = Math.sin(a) * r - 0.22;
    const y = -0.42 + ((i * 53) % 100) * 0.009;
    const s = 0.5 + ((i * 17) % 10) * 0.08;
    moteSeeds.push({ x, y, z, s, phase: a });
    moteDummy.position.set(x, y, z);
    moteDummy.scale.setScalar(s);
    moteDummy.updateMatrix();
    motes.setMatrixAt(i, moteDummy.matrix);
  }
  motes.instanceMatrix.needsUpdate = true;
  scene.add(motes);

  // ---- 3. Studio Lighting Rig + Q1 StaticShadowBaker ----
  const hemi = new THREE.HemisphereLight('#c4d4e8', '#302822', 0.65);
  scene.add(hemi);

  // Grazing silver key light (front-right high) — casts atmospheric shadow onto curved gallery wall
  const keyLight = new THREE.DirectionalLight('#f4f8ff', 2.9);
  keyLight.name = 'studioKeyLight';
  keyLight.position.set(1.35, 1.45, 1.85);
  keyLight.castShadow = true;
  keyLight.shadow.mapSize.set(2048, 2048);
  keyLight.shadow.camera.near = 0.4;
  keyLight.shadow.camera.far = 5.5;
  keyLight.shadow.camera.left = -0.75;
  keyLight.shadow.camera.right = 0.75;
  keyLight.shadow.camera.top = 0.75;
  keyLight.shadow.camera.bottom = -0.75;
  keyLight.shadow.bias = -0.0005;
  keyLight.shadow.normalBias = 0.008;
  keyLight.shadow.radius = 5.5;
  scene.add(keyLight);

  // Dramatic angled backlight — fires through translucent crystal membrane & triggers iridescent rim glow
  const backLight = new THREE.DirectionalLight('#b4dcff', 2.6);
  backLight.name = 'studioBackLight';
  backLight.position.set(-1.15, 0.75, -1.65);
  scene.add(backLight);

  // Grazing silver rim light (left-side edge catchlight for filigree scrolls & vine tendril)
  const rimLight = new THREE.DirectionalLight('#dcebff', 1.85);
  rimLight.name = 'studioRimLight';
  rimLight.position.set(-1.65, 0.55, 0.85);
  scene.add(rimLight);

  // Subtle lower warm-amber bounce accent (illuminates lotus-pod throat underside & silk tassel)
  const bounceLight = new THREE.PointLight('#d8b48c', 1.1, 3.2, 1.6);
  bounceLight.name = 'studioLowerBounce';
  bounceLight.position.set(0.35, -0.58, 0.75);
  scene.add(bounceLight);

  // Freeze static shadow map via Q1 StaticShadowBaker (0 shadow passes/frame steady state)
  const shadows = createStaticShadowBaker(scene);

  // Pre-build both procedural studio PMREM environments once at startup (instant mood switching!)
  const envMoonlit = buildStudioEnvironment(renderer, 'moonlit');
  const envEmber = buildStudioEnvironment(renderer, 'ember');

  const setMood = (mood: StudioMood) => {
    const isEmber = mood === 'ember';
    emberUniform.value = isEmber ? 1 : 0;
    fan.materials.emberMood.value = isEmber ? 1 : 0;
    scene.environment = isEmber ? envEmber : envMoonlit;
    scene.environmentIntensity = isEmber ? 1.28 : 1.18;
    scene.background = new THREE.Color(isEmber ? '#19100c' : '#141312');

    if (!isEmber) {
      // Cool Moonlit Gallery
      hemi.color.set('#c4d4e8');
      hemi.groundColor.set('#2a221c');
      hemi.intensity = 0.58;
      keyLight.color.set('#f4f8ff');
      keyLight.intensity = 3.25;
      keyLight.position.set(0.32, 0.42, 2.25);
      backLight.color.set('#b4dcff');
      backLight.intensity = 2.85;
      rimLight.color.set('#dcebff');
      rimLight.intensity = 2.15;
      bounceLight.color.set('#d8b48c');
      bounceLight.intensity = 0.95;
    } else {
      // Warm Ember Backlight (Flaming Mountains mood)
      hemi.color.set('#ffc896');
      hemi.groundColor.set('#2a1812');
      hemi.intensity = 0.72;
      keyLight.color.set('#ffe4c4');
      keyLight.intensity = 2.65;
      keyLight.position.set(0.38, 0.45, 2.15);
      backLight.color.set('#ff8234');
      backLight.intensity = 4.40;
      rimLight.color.set('#ffbb6e');
      rimLight.intensity = 2.35;
      bounceLight.color.set('#ff7a30');
      bounceLight.intensity = 1.85;
    }
    shadows.rebakeKey();
  };

  // Initialize default Cool Moonlit Gallery mood
  setMood('moonlit');

  const update = (timeSec: number, dtSec: number, spinning: boolean) => {
    fan.materials.time.value = timeSec;
    if (spinning) {
      turntable.rotation.y += dtSec * 0.24;
    }
    // Gentle museum dust drift & microscopic charm breath
    if (dtSec > 0) {
      fan.charmsGroup.rotation.z = Math.sin(timeSec * 1.15) * 0.008;
      for (let i = 0; i < moteCount; i++) {
        const s = moteSeeds[i];
        moteDummy.position.set(
          s.x + Math.sin(timeSec * 0.35 + s.phase) * 0.018,
          s.y + Math.cos(timeSec * 0.28 + s.phase * 1.3) * 0.022,
          s.z + Math.sin(timeSec * 0.24 + s.phase * 0.7) * 0.015,
        );
        moteDummy.scale.setScalar(s.s);
        moteDummy.updateMatrix();
        motes.setMatrixAt(i, moteDummy.matrix);
      }
      motes.instanceMatrix.needsUpdate = true;
    }
  };

  return {
    scene,
    fan,
    turntable,
    shadows,
    setMood,
    update,
    dispose() {
      fan.dispose();
      studioDome.geometry.dispose();
      studioMat.dispose();
      shadowWall.geometry.dispose();
      wallMat.dispose();
      plinth.geometry.dispose();
      plinthMat.dispose();
      moteGeo.dispose();
      moteMat.dispose();
      envMoonlit.dispose();
      envEmber.dispose();
    },
  };
}
