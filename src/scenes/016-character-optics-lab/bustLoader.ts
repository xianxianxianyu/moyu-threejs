import * as THREE from 'three';
import { MeshPhysicalNodeMaterial, MeshStandardNodeMaterial } from 'three/webgpu';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { clamp, color, float, mix, positionLocal, positionWorld, smoothstep, uv, vec3 } from 'three/tsl';
import {
  aaFactor,
  bumpNormal,
  contactOccNode,
  ensureContactOcclusion,
  loadOfflineArrayBuffer,
  lutFbm,
  lutNoise,
  surfaceCurvature,
} from '@/runtime';
import {
  createClothSilkSheenMaterial,
  createHairFurAnisotropicMaterial,
  createHumanSkinSSSMaterial,
  createThreeLayerEye,
  getOrBakeReliefMaps,
  reliefCavityGoldPolish,
  type ClothPresetId,
  type ClothSilkSheenHandle,
  type HairFurMaterialHandle,
  type HairFurPresetId,
  type HumanSkinMaterialHandle,
  type IrisPresetId,
  type ThreeLayerEyeHandle,
} from '@/styles/photoreal-ornate/ops';
import {
  assertCharacterRigManifest,
  DEFAULT_EYE_LOOK_LIMITS,
  type CharacterRigManifest,
} from '@/assets/characters/contract/characterRig';
import opticsBustGlbUrl from '@/assets/characters/reference-head/optics-bust.glb?url';
import mapColUrl from '@/assets/characters/reference-head/Map-COL.jpg?url';
import normalMapUrl from '@/assets/characters/reference-head/Infinite-Level_02_Tangent_SmoothUV.jpg?url';
import bustMetaRaw from '@/assets/characters/reference-head/optics-bust.meta.json';
import type { ActiveLightVectors } from './lighting';

interface BustMetaJson {
  readonly bustHeightM: number;
  readonly plinthHeightM: number;
  readonly totalHeightM: number;
  readonly eyeRadiusM: number;
  readonly landmarks: {
    readonly eyeR: readonly [number, number, number];
    readonly eyeL: readonly [number, number, number];
    readonly headPivot: readonly [number, number, number];
    readonly earR: readonly [number, number, number];
    readonly earL: readonly [number, number, number];
  };
}

export interface LoadedPortraitBustHandle {
  readonly root: THREE.Group;
  readonly headPivot: THREE.Group;
  readonly eyeL: ThreeLayerEyeHandle;
  readonly eyeR: ThreeLayerEyeHandle;
  readonly skin: HumanSkinMaterialHandle;
  readonly hairPrimary: HairFurMaterialHandle;
  readonly hairLashes: HairFurMaterialHandle;
  readonly cloth: ClothSilkSheenHandle;
  readonly rigManifest: CharacterRigManifest;
  setIrisPreset(id: IrisPresetId): void;
  setHairPreset(id: HairFurPresetId): void;
  setClothPreset(id: ClothPresetId): void;
  syncLights(v: ActiveLightVectors): void;
  dispose(): void;
}

/**
 * Decode an offline Vite-inlined JPEG/PNG data URI (or dev URL) into a `THREE.DataTexture`
 * (`flipY = true`, zero external requests, 100% WebGPU + WebGL2 parity).
 */
async function decodeOfflineImageToDataTexture(
  url: string,
  colorSpace: THREE.ColorSpace,
  name: string,
): Promise<THREE.DataTexture> {
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.decoding = 'async';
    el.onload = () => resolve(el);
    el.onerror = (e) => reject(new Error(`decodeOfflineImageToDataTexture(${name}): ${String(e)}`));
    el.src = url;
  });

  const w = img.naturalWidth || img.width;
  const h = img.naturalHeight || img.height;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error(`Canvas 2D context unavailable for ${name}`);
  ctx.drawImage(img, 0, 0, w, h);
  const rgba = new Uint8Array(ctx.getImageData(0, 0, w, h).data);

  const tex = new THREE.DataTexture(rgba, w, h, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.name = name;
  tex.colorSpace = colorSpace;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = 8;
  tex.flipY = true;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Build a museum-grade Ornate Wukong Gold Armor material reusing our proven Q3 `reliefCavityGoldPolish`
 * (`dragonCloud` for the upper sculpted pauldron dome & medallion, `dragonScale` for the lower tiered lames!).
 */
function createWukongGoldArmorMaterial(kind: 'dragonCloud' | 'dragonScale'): MeshPhysicalNodeMaterial {
  const bundle = getOrBakeReliefMaps(kind);
  const mat = new MeshPhysicalNodeMaterial();
  mat.name = `char016/wukong-gold-${kind}`;

  const res = reliefCavityGoldPolish({
    P: positionLocal,
    occ: contactOccNode(),
    curvature: surfaceCurvature(),
    bundle,
    uvRepeat: kind === 'dragonCloud' ? [1.25, 1.0] : [1.35, 0.7],
    reliefDepth: kind === 'dragonCloud' ? 0.0044 : 0.0038,
    hammerFreq: 68,
    hammerDepth: 0.00035,
    geoCurvatureWeight: 0.45,
    cavityRoughness: 0.84,
    ridgeRoughness: 0.21,
    ridgeMetalness: 0.96,
  });

  mat.colorNode = res.albedo;
  mat.roughnessNode = res.roughness;
  mat.metalnessNode = res.metalness;
  mat.normalNode = bumpNormal(res.height);
  mat.clearcoat = 0.16;
  mat.clearcoatRoughness = 0.24;
  mat.envMapIntensity = 1.22;
  return mat;
}

/**
 * Load `optics-bust.glb` offline (zero Draco/WASM, zero external requests) and bind all 5
 * Q3 photorealistic character optical materials + 3-Layer Biological Eyes (`Eye_L`, `Eye_R`).
 */
export async function loadPortraitOpticsBust(
  initLights: ActiveLightVectors,
  opts: {
    irisPreset?: IrisPresetId;
    hairPreset?: HairFurPresetId;
    clothPreset?: ClothPresetId;
  } = {},
): Promise<LoadedPortraitBustHandle> {
  const meta = bustMetaRaw as unknown as BustMetaJson;
  const [glbBuf, skinAlbedoTex, skinNormalTex] = await Promise.all([
    loadOfflineArrayBuffer(opticsBustGlbUrl),
    decodeOfflineImageToDataTexture(mapColUrl, THREE.SRGBColorSpace, 'char016/lee-perry-smith-albedo'),
    decodeOfflineImageToDataTexture(normalMapUrl, THREE.NoColorSpace, 'char016/lee-perry-smith-normal'),
  ]);

  const loader = new GLTFLoader();
  const gltf = await new Promise<{ scene: THREE.Group }>((resolve, reject) => {
    loader.parse(glbBuf, '', resolve, reject);
  });

  // 1. Create all Q3 character materials
  const skin = createHumanSkinSSSMaterial({
    albedoTex: skinAlbedoTex,
    normalTex: skinNormalTex,
    sssStrength: 0.82,
    backlightPower: 0.92,
    oiliness: 0.72,
    poreTile: 16.0,
    poreNormalStrength: 0.40,
    scanNormalStrength: 0.82,
    useHeadUvZones: true,
    keyLightDir: initLights.keyDir,
    rimLightDir: initLights.rimDir,
  });
  skin.uniforms.setLights({
    keyDir: initLights.keyDir,
    keyColor: initLights.keyColor,
    rimDir: initLights.rimDir,
    rimColor: initLights.rimColor,
  });

  const hairPrimary = createHairFurAnisotropicMaterial({
    preset: opts.hairPreset ?? 'human-silk',
    alphaTest: 0.28,
    keyLightDir: initLights.keyDir,
    rimLightDir: initLights.rimDir,
  });
  hairPrimary.uniforms.setLights({
    keyDir: initLights.keyDir,
    rimDir: initLights.rimDir,
    rimColor: initLights.rimColor,
  });

  // Soft feathered hair-base scalp under-cap (tucked inside hair locks with wide soft feather!)
  const scalpCapMat = new MeshPhysicalNodeMaterial();
  scalpCapMat.name = 'char016/hair-scalp-cap';
  {
    const P = positionWorld;
    const fine = lutNoise(P.mul(160.0)).mul(0.5).add(0.5);
    const edgeFeather = smoothstep(0.0, 0.46, float(1.0).sub(uv().y));
    scalpCapMat.colorNode = mix(color('#100906'), color('#22140c'), fine);
    scalpCapMat.roughness = 0.68;
    scalpCapMat.metalness = 0.0;
    scalpCapMat.opacityNode = clamp(edgeFeather.mul(0.76), 0.0, 0.78);
    scalpCapMat.transparent = true;
    scalpCapMat.depthWrite = false;
    scalpCapMat.envMapIntensity = 0.25;
  }

  // Smooth solid 3D curved warm dark-brown eyebrow hairs (ZERO grey polygons, ZERO stippling!)
  const hairBrowsMat = new MeshPhysicalNodeMaterial();
  hairBrowsMat.name = 'char016/hair-brows-3d';
  hairBrowsMat.colorNode = mix(color('#1c100a'), color('#3d2518'), uv().y);
  hairBrowsMat.roughness = 0.48;
  hairBrowsMat.metalness = 0.0;
  hairBrowsMat.envMapIntensity = 0.32;

  // Smooth solid 3D curved tapering eyelashes (ZERO alpha-test pixel dots at 20cm macro!)
  const hairLashes = createHairFurAnisotropicMaterial({
    preset: 'human-silk',
    alphaTest: 0.01,
    darkenFactor: 0.52,
    keyLightDir: initLights.keyDir,
    rimLightDir: initLights.rimDir,
  });
  const lashSolidMat = new MeshPhysicalNodeMaterial();
  lashSolidMat.name = 'char016/hair-lashes-3d';
  lashSolidMat.colorNode = mix(color('#120a07'), color('#291910'), uv().y);
  lashSolidMat.roughness = 0.38;
  lashSolidMat.metalness = 0.02;
  lashSolidMat.envMapIntensity = 0.55;

  // Smooth inward-rolled pink-flesh almond eyelid margin collar + medial tear caruncle!
  const eyelidMarginMat = new MeshPhysicalNodeMaterial();
  eyelidMarginMat.name = 'char016/eyelid-margin-mucosa';
  {
    // Blender glTF flips v -> uv().y = 1.0 at inner wet pink waterline & caruncle, 0.0 at outer warm eyelid skin lip
    const waterlineBlend = smoothstep(0.08, 0.78, float(1.0).sub(uv().y));
    const wetPink = color('#9e4e44');
    const lidFlesh = color('#b5755d');
    eyelidMarginMat.colorNode = mix(wetPink, lidFlesh, waterlineBlend);
    eyelidMarginMat.roughnessNode = mix(float(0.14), float(0.36), waterlineBlend);
    eyelidMarginMat.clearcoatNode = mix(float(0.85), float(0.24), waterlineBlend);
    eyelidMarginMat.clearcoatRoughnessNode = mix(float(0.08), float(0.28), waterlineBlend);
    eyelidMarginMat.metalness = 0.0;
    eyelidMarginMat.ior = 1.38;
    eyelidMarginMat.envMapIntensity = 0.85;
  }

  const cloth = createClothSilkSheenMaterial({
    preset: opts.clothPreset ?? 'imperial-silk',
    uvScale: 1.0,
    keyLightDir: initLights.keyDir,
    rimLightDir: initLights.rimDir,
  });
  cloth.uniforms.setLights({
    keyDir: initLights.keyDir,
    rimDir: initLights.rimDir,
    rimColor: initLights.rimColor,
  });

  const armorMainMat = createWukongGoldArmorMaterial('dragonCloud');
  const armorLamesMat = createWukongGoldArmorMaterial('dragonScale');

  // Dark Brushed Obsidian Museum Plinth + Satin Antique Brass Inlay Ring
  const obsidianMat = new MeshPhysicalNodeMaterial();
  obsidianMat.name = 'char016/plinth-obsidian';
  {
    const P = positionWorld;
    const vein = lutFbm(P.mul(14.0), 3).mul(0.5).add(0.5);
    const grit = lutNoise(P.mul(65.0)).mul(0.5).add(0.5);
    obsidianMat.colorNode = mix(color('#090b0f'), color('#161922'), vein.mul(0.75).add(grit.mul(0.25)));
    obsidianMat.roughnessNode = clamp(mix(float(0.24), float(0.46), vein), 0.20, 0.52);
    obsidianMat.metalness = 0.08;
    obsidianMat.clearcoat = 0.35;
    obsidianMat.clearcoatRoughness = 0.24;
    obsidianMat.normalNode = bumpNormal(grit.sub(0.5).mul(0.0005).mul(aaFactor(160)));
    obsidianMat.envMapIntensity = 0.78;
  }

  const brassMat = new MeshStandardNodeMaterial();
  brassMat.name = 'char016/plinth-brass';
  {
    const brush = lutNoise(vec3(positionWorld.x.mul(120.0), positionWorld.y.mul(18.0), positionWorld.z.mul(120.0)))
      .mul(0.5)
      .add(0.5);
    brassMat.colorNode = mix(color('#8c6b2e'), color('#d6b262'), brush);
    brassMat.roughnessNode = mix(float(0.24), float(0.36), brush);
    brassMat.metalness = 0.94;
    brassMat.envMapIntensity = 1.15;
  }

  // 2. Assemble clean rig hierarchy: root -> plinth + headPivot (supports subtle living breath/look-at!)
  const root = new THREE.Group();
  root.name = 'CharacterOpticsBust_Root';

  const headPivot = new THREE.Group();
  headPivot.name = 'Head';
  headPivot.position.set(0, 0, 0);
  root.add(headPivot);

  const meshes: THREE.Mesh[] = [];
  gltf.scene.traverse((obj) => {
    if (obj instanceof THREE.Mesh) meshes.push(obj);
  });

  for (const m of meshes) {
    m.castShadow = true;
    m.receiveShadow = true;
    if (m.name === 'Head_Skin') {
      m.material = skin.material;
      headPivot.add(m);
    } else if (m.name === 'Hair_Scalp') {
      m.material = hairPrimary.material;
      m.castShadow = true;
      headPivot.add(m);
    } else if (m.name === 'Hair_Scalp_Cap') {
      m.material = scalpCapMat;
      m.castShadow = false;
      m.renderOrder = 1;
      headPivot.add(m);
    } else if (m.name === 'Hair_Brows') {
      m.material = hairBrowsMat;
      m.castShadow = false;
      m.renderOrder = 2;
      headPivot.add(m);
    } else if (m.name === 'Hair_Lashes') {
      m.material = lashSolidMat;
      m.castShadow = false;
      headPivot.add(m);
    } else if (m.name === 'Eyelid_Margins') {
      m.material = eyelidMarginMat;
      m.castShadow = true;
      m.receiveShadow = true;
      headPivot.add(m);
    } else if (m.name === 'Cloth_Silk_Collar') {
      m.material = cloth.material;
      root.add(m);
    } else if (m.name === 'Armor_Gold_Pauldron') {
      ensureContactOcclusion(m.geometry);
      m.material = armorMainMat;
      root.add(m);
    } else if (m.name === 'Armor_Gold_Lames') {
      ensureContactOcclusion(m.geometry);
      m.material = armorLamesMat;
      root.add(m);
    } else if (m.name === 'Plinth_Obsidian') {
      m.material = obsidianMat;
      root.add(m);
    } else if (m.name === 'Plinth_Brass_Ring') {
      m.material = brassMat;
      root.add(m);
    } else {
      root.add(m);
    }
  }

  // 3. Seat two procedural 3-Layer Biological Eyeballs (`Eye_L`, `Eye_R`) to exact 0.1mm socket landmarks!
  const eyeRadius = meta.eyeRadiusM;
  const eyeL = createThreeLayerEye({
    name: 'Eye_L',
    radius: eyeRadius,
    preset: opts.irisPreset ?? 'human-hazel',
    includeTearMeniscus: true,
    eyelidShadowStrength: 0.78,
  });
  eyeL.root.position.set(...meta.landmarks.eyeL);
  headPivot.add(eyeL.root);

  const eyeR = createThreeLayerEye({
    name: 'Eye_R',
    radius: eyeRadius,
    preset: opts.irisPreset ?? 'human-hazel',
    includeTearMeniscus: true,
    eyelidShadowStrength: 0.78,
  });
  eyeR.root.position.set(...meta.landmarks.eyeR);
  headPivot.add(eyeR.root);

  // 4. Construct & validate Q2 CharacterRigManifest
  const rigManifest: CharacterRigManifest = {
    schema: 'moyu-character-rig/v1',
    characterId: 'optics-lab-portrait-bust',
    license: 'CC-BY-3.0',
    heightM: meta.totalHeightM,
    eyeRadiusM: eyeRadius,
    bones: {
      Head: 'Head',
      Eye_L: 'Eye_L_Ball',
      Eye_R: 'Eye_R_Ball',
    },
    eyeLimits: DEFAULT_EYE_LOOK_LIMITS,
    windChains: [],
    armorClusters: [
      {
        id: 'pauldronMain',
        nodeName: 'Armor_Gold_Pauldron',
        label: 'Wukong Ornate Gold Pauldron',
        slot: 'pauldron_l',
        explodeOffsetM: [0.09, 0.04, 0.02],
      },
      {
        id: 'pauldronLames',
        nodeName: 'Armor_Gold_Lames',
        label: 'Dragon-Scale Shoulder Lames',
        slot: 'pauldron_l',
        explodeOffsetM: [0.12, -0.02, 0.03],
      },
    ],
    poses: [
      {
        id: 'portraitNeutral',
        label: 'Portrait Neutral',
        boneEulerRad: { Head: [0, 0, 0] },
      },
    ],
  };
  assertCharacterRigManifest(rigManifest);

  const syncLights = (v: ActiveLightVectors): void => {
    skin.uniforms.setLights({
      keyDir: v.keyDir,
      keyColor: v.keyColor,
      rimDir: v.rimDir,
      rimColor: v.rimColor,
    });
    hairPrimary.uniforms.setLights({
      keyDir: v.keyDir,
      rimDir: v.rimDir,
      rimColor: v.rimColor,
    });
    hairLashes.uniforms.setLights({
      keyDir: v.keyDir,
      rimDir: v.rimDir,
      rimColor: v.rimColor,
    });
    cloth.uniforms.setLights({
      keyDir: v.keyDir,
      rimDir: v.rimDir,
      rimColor: v.rimColor,
    });
  };

  return {
    root,
    headPivot,
    eyeL,
    eyeR,
    skin,
    hairPrimary,
    hairLashes,
    cloth,
    rigManifest,
    setIrisPreset(id) {
      eyeL.setPreset(id);
      eyeR.setPreset(id);
    },
    setHairPreset(id) {
      hairPrimary.uniforms.applyPreset(id);
    },
    setClothPreset(id) {
      cloth.uniforms.applyPreset(id);
    },
    syncLights,
    dispose() {
      skinAlbedoTex.dispose();
      skinNormalTex.dispose();
      skin.material.dispose();
      hairPrimary.material.dispose();
      hairLashes.material.dispose();
      scalpCapMat.dispose();
      hairBrowsMat.dispose();
      lashSolidMat.dispose();
      eyelidMarginMat.dispose();
      cloth.material.dispose();
      armorMainMat.dispose();
      armorLamesMat.dispose();
      obsidianMat.dispose();
      brassMat.dispose();
      eyeL.dispose();
      eyeR.dispose();
    },
  };
}
