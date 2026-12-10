import * as THREE from 'three';
import { MeshBasicNodeMaterial, PMREMGenerator, type WebGPURenderer } from 'three/webgpu';
import {
  clamp,
  dot,
  float,
  mix,
  normalLocal,
  smoothstep,
  uniform,
  vec3,
} from 'three/tsl';
import { createWindTamer, WIND_TAMER_RADIUS, type WindTamerRig } from '@/assets/wukong7r/windTamer';
import {
  createWindTamerMaterials,
  type WindTamerMaterialSet,
} from '@/materials/wukong7r/windTamerMaterials';

export type WindTamerMood = 'silver' | 'shrine';

export interface CameraPresetSpec {
  id: 'hero' | 'equator' | 'portal' | 'chain';
  label: string;
  pos: [number, number, number];
  target: [number, number, number];
  fov: number;
}

export const ORB_CENTER_Y = 0.45;
export const STAGE_FLOOR_Y = -0.24;

export const WIND_TAMER_PRESETS: ReadonlyArray<CameraPresetSpec> = [
  {
    id: 'hero',
    label: '1. Hero Hanging Orb',
    pos: [0.0, ORB_CENTER_Y + 0.06, 1.12],
    target: [0.0, ORB_CENTER_Y + 0.045, 0.0],
    fov: 38,
  },
  {
    id: 'equator',
    label: '2. Equatorial 回纹 & Filigree Macro',
    pos: [0.22, ORB_CENTER_Y + 0.01, 0.44],
    target: [0.03, ORB_CENTER_Y, 0.04],
    fov: 34,
  },
  {
    id: 'portal',
    label: '3. Lower Portal & Inner Core Macro',
    pos: [0.07, ORB_CENTER_Y - 0.21, 0.47],
    target: [0.01, ORB_CENTER_Y - 0.08, 0.02],
    fov: 35,
  },
  {
    id: 'chain',
    label: '4. Top Chain & Seal Medallion',
    pos: [-0.25, ORB_CENTER_Y + 0.30, 0.50],
    target: [-0.03, ORB_CENTER_Y + 0.17, 0.0],
    fov: 36,
  },
];

export const WIND_TAMER_MOOD_LABELS: Readonly<Record<WindTamerMood, string>> = {
  silver: 'Museum Silver Rim',
  shrine: 'Amber Shrine Glow',
};

export interface WindTamerSceneHandle {
  scene: THREE.Scene;
  rig: WindTamerRig;
  mats: WindTamerMaterialSet;
  lightsCount: number;
  setMood(mood: WindTamerMood): void;
  update(time: number, dt: number, spinEnabled: boolean, isStatic: boolean): void;
  dispose(): void;
}

const hexVec = (s: string) => {
  const c = new THREE.Color(s);
  return vec3(c.r, c.g, c.b);
};

/**
 * Generates a high-contrast procedural dark-museum studio PMREM environment map
 * with crisp grazing silver softbox strips and deep negative fill so burnished
 * antique silver filigree gleams without any external HDRI fetches.
 */
function buildMuseumStudioPMREM(renderer: WebGPURenderer): THREE.RenderTarget {
  const pmrem = new PMREMGenerator(renderer);
  const envScene = new THREE.Scene();
  envScene.background = new THREE.Color('#090a0d');

  const panelGeo = new THREE.PlaneGeometry(1, 1);
  const addStrip = (
    pos: [number, number, number],
    scale: [number, number],
    colorHex: string,
    intensity: number,
  ) => {
    const col = new THREE.Color(colorHex).multiplyScalar(intensity);
    const mat = new MeshBasicNodeMaterial({ color: col, side: THREE.DoubleSide });
    const mesh = new THREE.Mesh(panelGeo, mat);
    mesh.position.set(...pos);
    mesh.scale.set(scale[0], scale[1], 1);
    mesh.lookAt(0, 0, 0);
    envScene.add(mesh);
  };

  // Overhead-left studio key softbox (gives blazing mirror-silver sheen on upper seal medallion!)
  addStrip([-3.2, 4.4, 3.6], [3.2, 2.0], '#f2f6fc', 3.8);
  // Crisp vertical left-back grazing rim strip (silver edge sparkle on filigree & chain)
  addStrip([-4.8, 1.5, -2.4], [1.2, 5.2], '#f5f9ff', 5.2);
  // Crisp right-front specular kicker strip (sharp highlight glint on right-side equatorial 回纹!)
  addStrip([4.4, 0.7, 2.5], [1.3, 4.0], '#f8fbff', 4.6);
  // Subtle warm-bronze right-back accent strip (echoes warm metallic glint on upper-right medallion!)
  addStrip([3.8, 2.6, -3.4], [1.8, 3.0], '#d4b48c', 2.4);
  // Soft cool overhead fill card for top lotus cap & chain beads
  addStrip([0.0, 5.5, 0.6], [2.4, 2.4], '#c8d4e4', 1.4);
  // Minimal dark studio floor bounce (keeps oxidized silver contrast dramatic!)
  addStrip([0.0, -4.5, 1.2], [4.5, 4.5], '#2a2622', 0.45);

  const envRT = pmrem.fromScene(envScene, 0.025);
  panelGeo.dispose();
  envScene.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.isMesh && m.material instanceof THREE.Material) m.material.dispose();
  });
  pmrem.dispose();
  return envRT;
}

/**
 * Builds the 360° Museum Turntable scene for 定风珠 (Wind Tamer):
 * - Procedural studio PMREM IBL
 * - Smoky warm-charcoal museum cyclorama dome (matches reference studio atmosphere)
 * - Honed obsidian shadow-catching stage floor
 * - Crisp museum grazing rim rig + inner core point light (`Museum Silver Rim` ↔ `Amber Shrine Glow`)
 * - Subtle orbiting wind-gold dust motes (instanced, zero per-frame allocations)
 */
export function buildWindTamerScene(renderer: WebGPURenderer): WindTamerSceneHandle {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#0c0d10');

  const envRT = buildMuseumStudioPMREM(renderer);
  scene.environment = envRT.texture;
  scene.environmentIntensity = 1.2;

  const mats = createWindTamerMaterials();
  const rig = createWindTamer(mats, WIND_TAMER_RADIUS);
  rig.root.position.set(0, ORB_CENTER_Y, 0);
  scene.add(rig.root);

  // ---------------------------------------------------------------------------
  // 1. SMOKY CHARCOAL MUSEUM CYCLORAMA BACKDROP DOME (mood-reactive)
  // ---------------------------------------------------------------------------
  const bgMoodU = uniform(0);
  // normalLocal points outward from center toward each dome vertex (back wall behind orb is z < 0)
  const domeDir = normalLocal.normalize();
  // Soft atmospheric warm-charcoal studio spotlight behind upper-left (echoes reference studio vignette!)
  const leftSpot = smoothstep(-0.25, 0.92, dot(domeDir, vec3(-0.46, 0.16, -0.87)));
  const horizBand = smoothstep(0.95, 0.05, domeDir.y.abs());
  const glowAmt = clamp(leftSpot.mul(0.82).add(horizBand.mul(0.14)), 0, 1);

  const silverDark = hexVec('#060709');
  const silverMid = hexVec('#221f1c');
  const shrineDark = hexVec('#090605');
  const shrineMid = hexVec('#3e2311');

  const bgMat = new MeshBasicNodeMaterial();
  bgMat.name = 'wukong7r/windTamerBackdrop';
  bgMat.side = THREE.BackSide;
  bgMat.depthWrite = false;
  bgMat.colorNode = mix(
    mix(silverDark, silverMid, glowAmt),
    mix(shrineDark, shrineMid, glowAmt),
    bgMoodU,
  );
  const backdropDome = new THREE.Mesh(new THREE.SphereGeometry(14, 48, 28), bgMat);
  backdropDome.name = 'studioBackdropDome';
  scene.add(backdropDome);

  // ---------------------------------------------------------------------------
  // 2. HONED OBSIDIAN MUSEUM PEDESTAL / SHADOW-CATCHER STAGE (recessed cleanly below hanging orb)
  // ---------------------------------------------------------------------------
  const stageGeo = new THREE.CylinderGeometry(2.8, 3.0, 0.12, 64);
  const stageMesh = new THREE.Mesh(stageGeo, mats.museumStage);
  stageMesh.name = 'museumStageFloor';
  stageMesh.position.y = STAGE_FLOOR_Y - 0.06;
  stageMesh.receiveShadow = true;
  scene.add(stageMesh);

  // Subtle recessed oxidized-silver trim ring on the museum pedestal below
  const stageTrim = new THREE.Mesh(
    new THREE.TorusGeometry(0.46, 0.0032, 10, 64),
    mats.burnishedSilver,
  );
  stageTrim.rotation.x = Math.PI / 2;
  stageTrim.position.y = STAGE_FLOOR_Y + 0.002;
  stageTrim.receiveShadow = true;
  scene.add(stageTrim);

  // ---------------------------------------------------------------------------
  // 3. MUSEUM GRAZING RIM LIGHTING RIG (StaticShadowBaker freezes keyLight)
  // ---------------------------------------------------------------------------
  const keyLight = new THREE.DirectionalLight('#f2f6fc', 3.4);
  keyLight.name = 'keyLight';
  keyLight.position.set(-1.35, 1.85, 1.55);
  keyLight.castShadow = true;
  keyLight.shadow.mapSize.set(2048, 2048);
  keyLight.shadow.camera.near = 0.4;
  keyLight.shadow.camera.far = 6.0;
  keyLight.shadow.camera.left = -0.75;
  keyLight.shadow.camera.right = 0.75;
  keyLight.shadow.camera.top = 0.95;
  keyLight.shadow.camera.bottom = -0.75;
  keyLight.shadow.bias = -0.0005;
  keyLight.shadow.normalBias = 0.008;
  keyLight.target.position.set(0, ORB_CENTER_Y, 0);
  scene.add(keyLight, keyLight.target);

  // Grazing right-front silver kicker (lights up right-side equatorial 回纹 and seal edges!)
  const kickerLight = new THREE.DirectionalLight('#eef4ff', 2.8);
  kickerLight.name = 'kickerLight';
  kickerLight.position.set(1.7, 0.65, 1.15);
  kickerLight.target.position.set(0, ORB_CENTER_Y, 0);
  scene.add(kickerLight, kickerLight.target);

  // Sharp left-back rim light (silhouettes the filigree & twisted chain links against dark studio!)
  const rimLight = new THREE.DirectionalLight('#dce8ff', 3.2);
  rimLight.name = 'rimLight';
  rimLight.position.set(-1.55, 0.95, -1.45);
  rimLight.target.position.set(0, ORB_CENTER_Y, 0);
  scene.add(rimLight, rimLight.target);

  // Subtle low fill so underside filigree keeps tactile oxidized depth
  const fillLight = new THREE.HemisphereLight('#8b96a8', '#24211e', 0.45);
  fillLight.name = 'studioHemi';
  scene.add(fillLight);

  // Inner suspended Wind Core point light (shines outward through pierced filigree & lower portals!)
  const coreLight = new THREE.PointLight('#e4eaf2', 0.95, 1.4, 2.0);
  coreLight.name = 'windCoreLight';
  coreLight.position.set(0, ORB_CENTER_Y, 0);
  scene.add(coreLight);

  // ---------------------------------------------------------------------------
  // 4. ORBITING WIND-GOLD SHRINE MOTES (invisible in pure Silver museum mood, glowing sparks in Shrine mood)
  // ---------------------------------------------------------------------------
  const MOTE_COUNT = 44;
  const moteGeo = new THREE.SphereGeometry(0.0024, 6, 4);
  const moteMat = new MeshBasicNodeMaterial();
  moteMat.name = 'wukong7r/windTamerMotes';
  moteMat.transparent = true;
  moteMat.depthWrite = false;
  moteMat.blending = THREE.AdditiveBlending;
  const moteMoodU = uniform(0);
  moteMat.colorNode = mix(hexVec('#000000'), hexVec('#ffc45e'), moteMoodU);
  moteMat.opacityNode = mix(float(0.0), float(0.85), moteMoodU);
  const motes = new THREE.InstancedMesh(moteGeo, moteMat, MOTE_COUNT);
  motes.name = 'windMotes';
  scene.add(motes);

  // Precompute deterministic orbital parameters for each mote
  const moteParams: Array<{ r: number; y0: number; a0: number; spd: number; bob: number; s: number }> = [];
  for (let i = 0; i < MOTE_COUNT; i++) {
    const h1 = Math.sin(i * 127.1 + 31.7) * 43758.5453;
    const h2 = Math.sin(i * 269.5 + 17.3) * 43758.5453;
    const h3 = Math.sin(i * 419.2 + 53.1) * 43758.5453;
    const f1 = h1 - Math.floor(h1);
    const f2 = h2 - Math.floor(h2);
    const f3 = h3 - Math.floor(h3);
    moteParams.push({
      r: 0.30 + f1 * 0.36,
      y0: ORB_CENTER_Y + (f2 - 0.5) * 0.52,
      a0: f3 * Math.PI * 2,
      spd: 0.22 + f1 * 0.32,
      bob: 0.025 + f2 * 0.04,
      s: 0.55 + f3 * 0.95,
    });
  }
  const moteDummy = new THREE.Object3D();

  const updateMotes = (t: number) => {
    for (let i = 0; i < MOTE_COUNT; i++) {
      const mp = moteParams[i];
      const ang = mp.a0 + t * mp.spd;
      moteDummy.position.set(
        Math.cos(ang) * mp.r,
        mp.y0 + Math.sin(t * 1.1 + mp.a0) * mp.bob,
        Math.sin(ang) * mp.r,
      );
      moteDummy.scale.setScalar(mp.s * (0.8 + 0.25 * Math.sin(t * 2.4 + i)));
      moteDummy.rotation.set(ang * 0.5, ang, 0);
      moteDummy.updateMatrix();
      motes.setMatrixAt(i, moteDummy.matrix);
    }
    motes.instanceMatrix.needsUpdate = true;
  };
  updateMotes(0);

  let spinAngle = 0;

  const setMood = (mood: WindTamerMood) => {
    const isShrine = mood === 'shrine';
    mats.uniforms.shrineMood.value = isShrine ? 1 : 0;
    bgMoodU.value = isShrine ? 1 : 0;
    moteMoodU.value = isShrine ? 1 : 0;

    if (isShrine) {
      scene.environmentIntensity = 0.85;
      keyLight.color.set('#ffcf8a');
      keyLight.intensity = 3.6;
      kickerLight.color.set('#ffaa4c');
      kickerLight.intensity = 3.0;
      rimLight.color.set('#7fa2d8');
      rimLight.intensity = 2.6;
      fillLight.color.set('#7a6a58');
      fillLight.groundColor.set('#26160b');
      fillLight.intensity = 0.45;
      coreLight.color.set('#ff9e2c');
      coreLight.intensity = 5.2;
      motes.visible = true;
    } else {
      scene.environmentIntensity = 0.92;
      keyLight.color.set('#f4f8ff');
      keyLight.intensity = 3.8;
      kickerLight.color.set('#edf3ff');
      kickerLight.intensity = 3.1;
      rimLight.color.set('#dce8ff');
      rimLight.intensity = 3.6;
      fillLight.color.set('#768294');
      fillLight.groundColor.set('#181614');
      fillLight.intensity = 0.22;
      coreLight.color.set('#e8eef6');
      coreLight.intensity = 0.65;
      motes.visible = false;
    }
  };
  setMood('silver');

  const update = (time: number, dt: number, spinEnabled: boolean, isStatic: boolean) => {
    mats.uniforms.time.value = isStatic ? 0 : time;

    if (!isStatic) {
      if (spinEnabled) {
        spinAngle += dt * 0.36;
        rig.orbGroup.rotation.y = spinAngle;
      }
      // Subtle authentic Tang gimbal gyroscopic precession + gentle wind-core life
      rig.outerGimbal.rotation.x = Math.sin(time * 0.55) * 0.14;
      rig.innerGimbal.rotation.z = Math.cos(time * 0.43) * 0.16;
      rig.windCore.rotation.y = time * 0.25;
      updateMotes(time);
    } else {
      rig.orbGroup.rotation.y = 0;
      rig.outerGimbal.rotation.x = 0;
      rig.innerGimbal.rotation.z = 0;
      rig.windCore.rotation.y = 0;
    }
  };

  let lightsCount = 0;
  scene.traverse((o) => {
    if ((o as THREE.Light).isLight) lightsCount++;
  });

  return {
    scene,
    rig,
    mats,
    lightsCount,
    setMood,
    update,
    dispose() {
      envRT.dispose();
    },
  };
}
