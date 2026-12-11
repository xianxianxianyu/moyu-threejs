import * as THREE from 'three';
import { MeshPhysicalNodeMaterial, MeshStandardNodeMaterial } from 'three/webgpu';
import { clamp, color, float, mix, positionWorld } from 'three/tsl';
import { lutFbm, lutNoise } from '@/runtime';
import {
  createClothSilkSheenMaterial,
  createHairFurAnisotropicMaterial,
  createHumanSkinSSSMaterial,
  createThreeLayerEye,
  type ClothPresetId,
  type ClothSilkSheenHandle,
  type HairFurMaterialHandle,
  type HairFurPresetId,
  type HumanSkinMaterialHandle,
  type IrisPresetId,
  type ThreeLayerEyeHandle,
} from '@/styles/photoreal-ornate/ops';
import type { ActiveLightVectors } from './lighting';

export interface OpticsBenchHandle {
  readonly root: THREE.Group;
  readonly eyeSpecimen: ThreeLayerEyeHandle;
  readonly skinSpecimen: HumanSkinMaterialHandle;
  readonly hairSpecimen: HairFurMaterialHandle;
  readonly clothHero: ClothSilkSheenHandle;
  readonly clothHemp: ClothSilkSheenHandle;
  readonly clothVelvet: ClothSilkSheenHandle;
  readonly windChainNodes: THREE.Group[];
  setIrisPreset(id: IrisPresetId): void;
  setHairPreset(id: HairFurPresetId): void;
  setClothPreset(id: ClothPresetId): void;
  syncLights(v: ActiveLightVectors): void;
  dispose(): void;
}

/**
 * Build a sculpted thin-edged organic SSS calibration specimen (smooth rounded dermal core +
 * sweeping thin ear-helix fin) so backlit red-orange subsurface glow & 1024² skin pores are unmistakable!
 */
function buildSssEarCalibrationGeometry(): THREE.BufferGeometry {
  const uSegs = 56;
  const vSegs = 40;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let j = 0; j <= vSegs; j++) {
    const v = j / vSegs;
    const phi = v * Math.PI; // 0 = top pole, PI = bottom pole
    const sinP = Math.sin(phi);
    const cosP = Math.cos(phi);

    for (let i = 0; i <= uSegs; i++) {
      const u = i / uSegs;
      const theta = u * Math.PI * 2;
      const cosT = Math.cos(theta);

      // Sculpt a crisp museum SSS calibration bust/ear-wing profile: smooth central dermal dome +
      // sweeping sculpted thin ear-helix cartilage rim + concave concha bowl so backlit SSS glows fiery crimson-amber!
      let x = sinP * Math.cos(theta) * 0.056;
      let y = cosP * 0.082;
      let z = sinP * Math.sin(theta) * 0.048;

      // Sweeping translucent outer ear-helix wings on both flanks (+X/-X) with subtle concha concavity!
      const wingAlign = Math.pow(Math.abs(cosT), 2.8) * Math.pow(sinP, 1.15);
      const helixCurl = Math.sin(phi * 2.4) * 0.012 + Math.cos(phi * 4.5) * 0.004;
      const conchaDip = Math.exp(-Math.pow((phi - Math.PI * 0.52) / 0.42, 2.0)) * Math.pow(Math.max(0, Math.sin(theta)), 2.2) * 0.018;
      x += Math.sign(cosT) * wingAlign * (0.044 + helixCurl);
      z = z * (1.0 - wingAlign * 0.72) - wingAlign * 0.014 - conchaDip;

      positions.push(x, y, z);
      uvs.push(u, 1.0 - v);
    }
  }

  const stride = uSegs + 1;
  for (let j = 0; j < vSegs; j++) {
    for (let i = 0; i < uSegs; i++) {
      const a = j * stride + i;
      const b = a + 1;
      const c = a + stride;
      const d = c + 1;
      indices.push(a, c, b, b, c, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Build a sculpted multi-fold hanging textile banner geometry (`width x height`) with deep organic
 * S-curve drapery pleats that showcase Charlie grazing sheen & brocade weave anisotropy dramatically!
 */
function buildDrapedClothSwatchGeometry(width: number, height: number, phaseOffset: number): THREE.BufferGeometry {
  const uSegs = 28;
  const vSegs = 32;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let j = 0; j <= vSegs; j++) {
    const vt = j / vSegs; // 0 = top bar, 1 = bottom hem
    const y = (0.5 - vt) * height;
    const drapeAmp = Math.sin(Math.min(1, vt * 1.15) * Math.PI * 0.5);
    for (let i = 0; i <= uSegs; i++) {
      const ut = i / uSegs;
      const xBase = (ut - 0.5) * width;
      // Organic vertical pleats + gentle diagonal swirl
      const pleat =
        Math.sin(ut * Math.PI * 4.5 + vt * 1.6 + phaseOffset) * 0.012 * drapeAmp +
        Math.cos(ut * Math.PI * 8.0 - vt * 2.2) * 0.0038 * drapeAmp;
      const bow = Math.sin(vt * Math.PI) * 0.008;
      // Subtle inward gather at top rod
      const gather = 0.88 + 0.12 * vt;
      positions.push(xBase * gather, y, pleat + bow);
      uvs.push(ut * 0.9, vt * 1.1);
    }
  }

  const stride = uSegs + 1;
  for (let j = 0; j < vSegs; j++) {
    for (let i = 0; i < uSegs; i++) {
      const a = j * stride + i;
      const b = a + 1;
      const c = a + stride;
      const d = c + 1;
      indices.push(a, c, b, b, c, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Build a cambered flowing hair/fur ribbon lock hanging downward (`uv.y = 1` root at top -> `uv.y = 0` feathered tip at bottom).
 */
function buildHairLockGeometry(length: number, width: number, curveZ: number, waveAmp: number, phase: number): THREE.BufferGeometry {
  const segs = 12;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i <= segs; i++) {
    const t = i / segs; // 0 = root (top), 1 = feathered tip (bottom)
    const y = -t * length;
    const z = Math.sin(t * Math.PI * 0.85) * curveZ + Math.sin(t * Math.PI * 2.1 + phase) * waveAmp * t;
    const xWave = Math.cos(t * Math.PI * 1.7 + phase) * waveAmp * 0.7 * t;
    const hw = width * 0.5 * (0.85 + 0.25 * Math.sin(t * Math.PI * 0.75) - 0.35 * t);
    const camber = hw * 0.28;
    const vUv = 1.0 - t; // 1.0 at root, 0.0 at feathered tip!

    positions.push(
      xWave - hw, y, z,
      xWave, y, z + camber,
      xWave + hw, y, z,
    );
    uvs.push(0.0, vUv, 0.5, vUv, 1.0, vUv);
  }

  for (let i = 0; i < segs; i++) {
    const r0 = i * 3;
    const r1 = (i + 1) * 3;
    indices.push(r0, r1, r0 + 1, r0 + 1, r1, r1 + 1);
    indices.push(r0 + 1, r1 + 1, r0 + 2, r0 + 2, r1 + 1, r1 + 2);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Mode 2: **4-Specimen Floating Museum Calibration Bench** (`016-character-optics-lab`):
 * Showcases ALL 4 reusable Q3 character optical operators side-by-side in one unobstructed museum frame:
 *   1. Backlit SSS Organic Ear/Bust Calibration Form (`humanSkinSSS`)
 *   2. Macro 4× 3-Layer Biological Eye Specimen (`eyeCorneaOptics` + live Look-At!)
 *   3. Layered Anisotropic Hair / Fur Card Cascade (`hairFurAnisotropic` + live secondary wind chain!)
 *   4. Tiered Draped Textile Swatches (`clothSilkSheen`: Imperial Silk + Coarse Hemp + Velvet Cape!)
 */
export function buildFourSpecimenOpticsBench(
  initLights: ActiveLightVectors,
  opts: {
    irisPreset?: IrisPresetId;
    hairPreset?: HairFurPresetId;
    clothPreset?: ClothPresetId;
  } = {},
): OpticsBenchHandle {
  const root = new THREE.Group();
  root.name = 'FourSpecimenOpticsBench';
  const disposables: Array<{ dispose(): void }> = [];

  // Shared dark museum obsidian rail & brushed antique brass display hardware
  const obsidianMat = new MeshPhysicalNodeMaterial();
  obsidianMat.name = 'char016/bench-obsidian';
  {
    const g = lutFbm(positionWorld.mul(12.0), 2).mul(0.5).add(0.5);
    obsidianMat.colorNode = mix(color('#090b0f'), color('#161a22'), g);
    obsidianMat.roughnessNode = clamp(mix(float(0.24), float(0.44), g), 0.2, 0.5);
    obsidianMat.metalness = 0.08;
    obsidianMat.clearcoat = 0.35;
    obsidianMat.clearcoatRoughness = 0.22;
  }
  const brassMat = new MeshStandardNodeMaterial();
  brassMat.name = 'char016/bench-brass';
  {
    const n = lutNoise(positionWorld.mul(80.0)).mul(0.5).add(0.5);
    brassMat.colorNode = mix(color('#8c6b2d'), color('#dab668'), n);
    brassMat.roughnessNode = mix(float(0.22), float(0.36), n);
    brassMat.metalness = 0.94;
    brassMat.envMapIntensity = 1.2;
  }
  disposables.push(obsidianMat, brassMat);

  // Sleek 1.36m architectural obsidian calibration base rail resting flush at Y = 0.000m
  const railGeo = new THREE.BoxGeometry(1.36, 0.036, 0.26);
  const rail = new THREE.Mesh(railGeo, obsidianMat);
  rail.position.set(0, 0.018, 0);
  rail.castShadow = true;
  rail.receiveShadow = true;
  root.add(rail);
  disposables.push(railGeo);

  const trimGeo = new THREE.BoxGeometry(1.368, 0.006, 0.268);
  const trim = new THREE.Mesh(trimGeo, brassMat);
  trim.position.set(0, 0.036, 0);
  root.add(trim);
  disposables.push(trimGeo);

  // Helper: brass display stem + obsidian puck at station x
  const mountXs = [-0.465, -0.155, 0.155, 0.465];
  const puckGeo = new THREE.CylinderGeometry(0.082, 0.092, 0.016, 40);
  const stemGeo = new THREE.CylinderGeometry(0.006, 0.008, 0.11, 16);
  disposables.push(puckGeo, stemGeo);

  for (const mx of mountXs) {
    const puck = new THREE.Mesh(puckGeo, obsidianMat);
    puck.position.set(mx, 0.044, 0);
    puck.castShadow = true;
    puck.receiveShadow = true;
    root.add(puck);

    const stem = new THREE.Mesh(stemGeo, brassMat);
    stem.position.set(mx, 0.098, 0);
    stem.castShadow = true;
    root.add(stem);
  }

  // ---------------------------------------------------------------------------
  // SPECIMEN 1 (x = -0.465): Backlit SSS Ear / Organic Dermal Calibration Form
  // ---------------------------------------------------------------------------
  const skinSpecimen = createHumanSkinSSSMaterial({
    baseTintHex: '#c8886c',
    sssStrength: 1.18,
    backlightPower: 1.38,
    oiliness: 0.82,
    poreTile: 7.5,
    poreNormalStrength: 0.78,
    useHeadUvZones: false,
    thinnessBoost: 0.85,
    keyLightDir: initLights.keyDir,
    rimLightDir: initLights.rimDir,
  });
  skinSpecimen.uniforms.setLights({
    keyDir: initLights.keyDir,
    keyColor: initLights.keyColor,
    rimDir: initLights.rimDir,
    rimColor: initLights.rimColor,
  });
  const sssGeo = buildSssEarCalibrationGeometry();
  const sssMesh = new THREE.Mesh(sssGeo, skinSpecimen.material);
  sssMesh.name = 'Bench_SkinSSS_Specimen';
  sssMesh.position.set(mountXs[0], 0.215, 0.0);
  sssMesh.rotation.y = 0.56;
  sssMesh.rotation.x = -0.08;
  sssMesh.castShadow = true;
  sssMesh.receiveShadow = true;
  root.add(sssMesh);
  disposables.push(sssGeo, skinSpecimen.material);

  // ---------------------------------------------------------------------------
  // SPECIMEN 2 (x = -0.155): Macro 4× 3-Layer Biological Eye in Brass Caliper
  // ---------------------------------------------------------------------------
  const eyeSpecimen = createThreeLayerEye({
    name: 'Bench_MacroEye',
    radius: 0.062,
    preset: opts.irisPreset ?? 'human-hazel',
    includeTearMeniscus: true,
    eyelidShadowStrength: 0.18,
  });
  eyeSpecimen.root.position.set(mountXs[1], 0.215, 0.0);
  root.add(eyeSpecimen.root);

  // Decorative satin-brass museum caliper cradle framing the macro eyeball
  const ringGeo = new THREE.TorusGeometry(0.072, 0.0038, 12, 48, Math.PI * 1.35);
  const caliper = new THREE.Mesh(ringGeo, brassMat);
  caliper.position.set(mountXs[1], 0.215, 0.0);
  caliper.rotation.z = Math.PI * 0.825;
  root.add(caliper);
  disposables.push(ringGeo);

  // ---------------------------------------------------------------------------
  // SPECIMEN 3 (x = +0.155): Layered Anisotropic Hair / Fur Card Cascade Swatch
  // ---------------------------------------------------------------------------
  const hairSpecimen = createHairFurAnisotropicMaterial({
    preset: opts.hairPreset ?? 'human-silk',
    alphaTest: 0.34,
    keyLightDir: initLights.keyDir,
    rimLightDir: initLights.rimDir,
  });
  hairSpecimen.uniforms.setLights({
    keyDir: initLights.keyDir,
    rimDir: initLights.rimDir,
    rimColor: initLights.rimColor,
  });
  disposables.push(hairSpecimen.material);

  const hairMount = new THREE.Group();
  hairMount.name = 'Bench_HairCascade_Root';
  hairMount.position.set(mountXs[2], 0.308, 0.0);
  root.add(hairMount);

  const barGeo = new THREE.CylinderGeometry(0.006, 0.006, 0.145, 16);
  barGeo.rotateZ(Math.PI / 2);
  const hairBar = new THREE.Mesh(barGeo, brassMat);
  hairMount.add(hairBar);
  disposables.push(barGeo);

  // Build 11 layered overlapping cambered locks hanging from brass bar + 2 articulated wind segments!
  const windChainNodes: THREE.Group[] = [];
  const windTop = new THREE.Group();
  windTop.name = 'Bench_HairWind_Seg0';
  hairMount.add(windTop);
  const windMid = new THREE.Group();
  windMid.name = 'Bench_HairWind_Seg1';
  windMid.position.set(0, -0.06, 0);
  windTop.add(windMid);
  windChainNodes.push(windTop, windMid);

  for (let k = 0; k < 11; k++) {
    const t = (k / 10) * 2 - 1; // [-1, 1]
    const isOuterFlyaway = k % 2 === 1;
    const len = 0.195 + (1 - Math.abs(t)) * 0.032 + (isOuterFlyaway ? 0.014 : 0.0);
    const w = isOuterFlyaway ? 0.042 : 0.056;
    const zCurve = isOuterFlyaway ? 0.022 : 0.012;
    const g = buildHairLockGeometry(len, w, zCurve, isOuterFlyaway ? 0.012 : 0.006, k * 1.15);
    disposables.push(g);
    const m = new THREE.Mesh(g, hairSpecimen.material);
    m.position.set(t * 0.046, 0.0, (isOuterFlyaway ? 0.010 : -0.004) + Math.abs(t) * -0.006);
    m.rotation.y = t * 0.24;
    m.castShadow = true;
    m.receiveShadow = true;
    windTop.add(m);
  }

  // ---------------------------------------------------------------------------
  // SPECIMEN 4 (x = +0.465): 3 Draped Cloth Swatches (Imperial Silk + Hemp + Velvet!)
  // ---------------------------------------------------------------------------
  const clothHero = createClothSilkSheenMaterial({
    preset: opts.clothPreset ?? 'imperial-silk',
    uvScale: 0.72,
    keyLightDir: initLights.keyDir,
    rimLightDir: initLights.rimDir,
  });
  const clothHemp = createClothSilkSheenMaterial({
    preset: 'coarse-hemp',
    uvScale: 0.72,
    keyLightDir: initLights.keyDir,
    rimLightDir: initLights.rimDir,
  });
  const clothVelvet = createClothSilkSheenMaterial({
    preset: 'velvet-cape',
    uvScale: 0.72,
    keyLightDir: initLights.keyDir,
    rimLightDir: initLights.rimDir,
  });
  disposables.push(clothHero.material, clothHemp.material, clothVelvet.material);

  const clothRack = new THREE.Group();
  clothRack.position.set(mountXs[3], 0.308, 0.0);
  root.add(clothRack);

  const clothBarGeo = new THREE.CylinderGeometry(0.0055, 0.0055, 0.24, 16);
  clothBarGeo.rotateZ(Math.PI / 2);
  const clothBar = new THREE.Mesh(clothBarGeo, brassMat);
  clothRack.add(clothBar);
  disposables.push(clothBarGeo);

  const swatches: Array<{ mat: MeshPhysicalNodeMaterial; x: number; z: number; phase: number }> = [
    { mat: clothHero.material, x: -0.072, z: 0.012, phase: 0.0 },
    { mat: clothHemp.material, x: 0.0, z: 0.0, phase: 1.4 },
    { mat: clothVelvet.material, x: 0.072, z: -0.010, phase: 2.8 },
  ];
  for (const sw of swatches) {
    sw.mat.side = THREE.DoubleSide;
    const g = buildDrapedClothSwatchGeometry(0.088, 0.205, sw.phase);
    disposables.push(g);
    const m = new THREE.Mesh(g, sw.mat);
    m.position.set(sw.x, -0.104, sw.z);
    m.castShadow = true;
    m.receiveShadow = true;
    clothRack.add(m);
  }

  const syncLights = (v: ActiveLightVectors): void => {
    skinSpecimen.uniforms.setLights({
      keyDir: v.keyDir,
      keyColor: v.keyColor,
      rimDir: v.rimDir,
      rimColor: v.rimColor,
    });
    hairSpecimen.uniforms.setLights({
      keyDir: v.keyDir,
      rimDir: v.rimDir,
      rimColor: v.rimColor,
    });
    clothHero.uniforms.setLights({ keyDir: v.keyDir, rimDir: v.rimDir, rimColor: v.rimColor });
    clothHemp.uniforms.setLights({ keyDir: v.keyDir, rimDir: v.rimDir, rimColor: v.rimColor });
    clothVelvet.uniforms.setLights({ keyDir: v.keyDir, rimDir: v.rimDir, rimColor: v.rimColor });
  };
  syncLights(initLights);

  return {
    root,
    eyeSpecimen,
    skinSpecimen,
    hairSpecimen,
    clothHero,
    clothHemp,
    clothVelvet,
    windChainNodes,
    setIrisPreset(id) {
      eyeSpecimen.setPreset(id);
    },
    setHairPreset(id) {
      hairSpecimen.uniforms.applyPreset(id);
    },
    setClothPreset(id) {
      clothHero.uniforms.applyPreset(id);
    },
    syncLights,
    dispose() {
      eyeSpecimen.dispose();
      for (const d of disposables) d.dispose();
    },
  };
}
