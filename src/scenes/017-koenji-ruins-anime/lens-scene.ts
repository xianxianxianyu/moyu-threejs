/**
 * Browser WebGPU / WebGL2 `Lens` & Showcase Scene Builder for `017-koenji-ruins-anime`.
 *
 * Consumed directly by `scripts/verify-lens.ts` (`buildLensScene(datum)`) AND the standalone
 * offline showcase (`showcase.ts`), guaranteeing 100% geometric & optical parity across
 * `Law`, `Lens`, and `Showcase`.
 */
import * as THREE from 'three';
import {
  createKoenjiCanalWaterMaterial,
  createKoenjiCelMaterial,
  createKoenjiPuddleMaterial,
  createKoenjiSunUniforms,
  sunDirectionFromAzEl,
  type KoenjiSunRigUniforms,
} from '@/styles/anime-ghibli/ops/koenjiOvergrownCel';
import { buildLawScene, type KoenjiSemanticMaterialId } from './law-scene';
import { createKoenjiTexturePack, type KoenjiTexturePack } from './signageTextures';

export interface KoenjiDatumLike {
  readonly sun: {
    readonly azimuthDeg: number;
    readonly elevationDeg: number;
  };
}

export interface KoenjiLensBuildOptions {
  /** Optional live `DirtyPlanarReflector` texture for interactive showcase orbit mirror updates. */
  readonly planarReflectionTex?: THREE.Texture | null;
}

export interface BuiltKoenjiLensScene {
  readonly scene: THREE.Scene;
  readonly root: THREE.Group;
  readonly rigs: KoenjiSunRigUniforms;
  readonly textures: KoenjiTexturePack;
  readonly sunLight: THREE.DirectionalLight;
  readonly setSunAzimuthDeg: (azimuthDeg: number, elevationDegOverride?: number) => void;
  readonly setMood: (mood: 'day' | 'golden') => void;
}

export function buildLensScene(
  datum: KoenjiDatumLike,
  opts: KoenjiLensBuildOptions = {},
): BuiltKoenjiLensScene {
  const rigs = createKoenjiSunUniforms(datum.sun.azimuthDeg, datum.sun.elevationDeg);
  const textures = createKoenjiTexturePack();

  const scene = new THREE.Scene();
  scene.background = textures.skyDayEquirectTex;
  scene.environment = textures.skyDayEquirectTex;
  scene.environmentIntensity = 0.75;

  const root = buildLawScene();
  scene.add(root);

  // Build semantic Anime Cel & Water materials backed by `koenjiOvergrownCel.ts`
  const matTable: Record<KoenjiSemanticMaterialId, THREE.Material> = {
    ballast_bed: createKoenjiCelMaterial({
      name: 'cel_koenji_ballast_bed',
      baseHex: 0x45605c,
      secondaryHex: 0x354c4a,
      washAmount: 0.14,
      roughness: 0.78,
      rigs,
    }),
    platform_concrete: createKoenjiCelMaterial({
      name: 'cel_koenji_platform_concrete',
      baseHex: 0x9ea49e,
      secondaryHex: 0x869185,
      washAmount: 0.16,
      roughness: 0.72,
      rigs,
    }),
    platform_curb_mossy: createKoenjiCelMaterial({
      name: 'cel_koenji_platform_curb_mossy',
      baseHex: 0x6ea844,
      secondaryHex: 0x87c64c,
      verticalGradientY: [0.98, 1.14],
      washAmount: 0.14,
      roughness: 0.74,
      foliageMode: true,
      rigs,
    }),
    tactile_yellow: createKoenjiCelMaterial({
      name: 'cel_koenji_tactile_yellow',
      baseHex: 0xc2bd3c,
      secondaryHex: 0x9ab63e,
      washAmount: 0.16,
      roughness: 0.64,
      rigs,
    }),
    pillar_concrete: createKoenjiCelMaterial({
      name: 'cel_koenji_pillar_concrete',
      baseHex: 0xbac0b8,
      secondaryHex: 0xd0d2c8,
      verticalGradientY: [1.15, 3.55],
      washAmount: 0.12,
      roughness: 0.72,
      rigs,
    }),
    pillar_hazard_stripe: createKoenjiCelMaterial({
      name: 'cel_koenji_pillar_hazard_stripe',
      baseHex: 0xf4f2ec,
      map: textures.hazardStripeTex,
      roughness: 0.66,
      rigs,
    }),
    sign_pillar_vertical: createKoenjiCelMaterial({
      name: 'cel_koenji_sign_pillar_vertical',
      baseHex: 0xf6f4ee,
      map: textures.verticalPillarSignTex,
      roughness: 0.56,
      rigs,
    }),
    sign_hanging_koenji: createKoenjiCelMaterial({
      name: 'cel_koenji_sign_hanging',
      baseHex: 0xf6f4ee,
      map: textures.hangingSignTex,
      roughness: 0.52,
      receiveCastCelShadow: false,
      rigs,
    }),
    sign_hanging_frame: createKoenjiCelMaterial({
      name: 'cel_koenji_sign_frame',
      baseHex: 0x7b8894,
      roughness: 0.58,
      rigs,
    }),
    truss_steel: createKoenjiCelMaterial({
      name: 'cel_koenji_truss_steel',
      baseHex: 0x6f7e8a,
      secondaryHex: 0x8896a2,
      verticalGradientY: [1.5, 5.1],
      washAmount: 0.12,
      roughness: 0.58,
      receiveCastCelShadow: false,
      rigs,
    }),
    cable_tray_steel: createKoenjiCelMaterial({
      name: 'cel_koenji_cable_tray_steel',
      baseHex: 0x5c6b78,
      washAmount: 0.1,
      roughness: 0.6,
      receiveCastCelShadow: false,
      rigs,
    }),
    rail_steel: createKoenjiCelMaterial({
      name: 'cel_koenji_rail_steel',
      baseHex: 0xaab8c2,
      roughness: 0.36,
      metalness: 0.94,
      rigs,
    }),
    sleeper_concrete: createKoenjiCelMaterial({
      name: 'cel_koenji_sleeper_concrete',
      baseHex: 0x6f8580,
      washAmount: 0.12,
      roughness: 0.76,
      rigs,
    }),
    track_balise_yellow: createKoenjiCelMaterial({
      name: 'cel_koenji_track_balise',
      baseHex: 0xdcb838,
      roughness: 0.58,
      rigs,
    }),
    canal_water: createKoenjiCanalWaterMaterial({
      name: 'cel_koenji_canal_water',
      rigs,
      planarReflectionTex: opts.planarReflectionTex ?? null,
    }),
    platform_puddle: createKoenjiPuddleMaterial({
      name: 'cel_koenji_platform_puddle',
      rigs,
      planarReflectionTex: opts.planarReflectionTex ?? null,
    }),
    recycle_bin_body: createKoenjiCelMaterial({
      name: 'cel_koenji_recycle_bin',
      baseHex: 0x82887b,
      secondaryHex: 0x6f8458,
      verticalGradientY: [1.15, 2.05],
      washAmount: 0.12,
      roughness: 0.68,
      rigs,
    }),
    recycle_bin_label: createKoenjiCelMaterial({
      name: 'cel_koenji_recycle_label',
      baseHex: 0xf2f0ea,
      map: textures.recycleLabelTex,
      roughness: 0.62,
      rigs,
    }),
    dark_cavity_interior: createKoenjiCelMaterial({
      name: 'cel_koenji_dark_cavity',
      baseHex: 0x303842,
      roughness: 0.78,
      enableHighlightBand: false,
      rigs,
    }),
    vending_cabinet_white: createKoenjiCelMaterial({
      name: 'cel_koenji_vending_white',
      baseHex: 0xcfd3cb,
      secondaryHex: 0xb6beb0,
      verticalGradientY: [1.5, 2.9],
      washAmount: 0.12,
      roughness: 0.58,
      rigs,
    }),
    vending_lower_blue: createKoenjiCelMaterial({
      name: 'cel_koenji_vending_blue',
      baseHex: 0x3b78a4,
      washAmount: 0.1,
      roughness: 0.56,
      rigs,
    }),
    vending_can_accent: createKoenjiCelMaterial({
      name: 'cel_koenji_vending_can',
      baseHex: 0xc85c3e,
      roughness: 0.48,
      rigs,
    }),
    train_body_silver: createKoenjiCelMaterial({
      name: 'cel_koenji_train_silver',
      baseHex: 0x9ba29b,
      secondaryHex: 0x6e8858,
      verticalGradientY: [1.1, 2.5],
      washAmount: 0.16,
      roughness: 0.58,
      rigs,
    }),
    train_stripe_orange: createKoenjiCelMaterial({
      name: 'cel_koenji_train_chuo_orange',
      baseHex: 0xb26d45,
      secondaryHex: 0x7b8a4c,
      washAmount: 0.14,
      roughness: 0.56,
      rigs,
    }),
    train_cab_dark: createKoenjiCelMaterial({
      name: 'cel_koenji_train_cab_glass',
      baseHex: 0x26343f,
      secondaryHex: 0x384d5e,
      verticalGradientY: [2.1, 3.1],
      roughness: 0.38,
      rigs,
    }),
    train_roof_slate: createKoenjiCelMaterial({
      name: 'cel_koenji_train_roof',
      baseHex: 0x546066,
      secondaryHex: 0x658e4a,
      washAmount: 0.16,
      roughness: 0.68,
      rigs,
    }),
    tree_bark: createKoenjiCelMaterial({
      name: 'cel_koenji_tree_bark',
      baseHex: 0x6c5846,
      secondaryHex: 0x566446,
      verticalGradientY: [1.3, 4.8],
      washAmount: 0.14,
      roughness: 0.78,
      rigs,
    }),
    foliage_canopy_bright: createKoenjiCelMaterial({
      name: 'cel_koenji_foliage_bright',
      baseHex: 0x3b9e36,
      secondaryHex: 0x86d838,
      verticalGradientY: [4.2, 6.4],
      washAmount: 0.14,
      roughness: 0.72,
      foliageMode: true,
      receiveCastCelShadow: false,
      rigs,
    }),
    foliage_canopy_mid: createKoenjiCelMaterial({
      name: 'cel_koenji_foliage_mid',
      baseHex: 0x267e38,
      secondaryHex: 0x62be3c,
      verticalGradientY: [3.6, 6.2],
      washAmount: 0.14,
      roughness: 0.74,
      foliageMode: true,
      receiveCastCelShadow: false,
      rigs,
    }),
    foliage_bush_hedge: createKoenjiCelMaterial({
      name: 'cel_koenji_bush_hedge',
      baseHex: 0x298238,
      secondaryHex: 0x72cc3a,
      verticalGradientY: [1.3, 3.3],
      washAmount: 0.15,
      roughness: 0.74,
      foliageMode: true,
      rigs,
    }),
    foliage_moss_cushion: createKoenjiCelMaterial({
      name: 'cel_koenji_moss_cushion',
      baseHex: 0x4b9630,
      secondaryHex: 0x7ac63a,
      washAmount: 0.16,
      roughness: 0.76,
      foliageMode: true,
      rigs,
    }),
    foliage_ivy_bright: createKoenjiCelMaterial({
      name: 'cel_koenji_ivy_bright',
      baseHex: 0x44a834,
      secondaryHex: 0x94de3e,
      washAmount: 0.14,
      roughness: 0.7,
      foliageMode: true,
      rigs,
    }),
    foliage_grass_reed: createKoenjiCelMaterial({
      name: 'cel_koenji_grass_reed',
      baseHex: 0x379030,
      secondaryHex: 0x82ce3c,
      verticalGradientY: [0.0, 1.55],
      washAmount: 0.12,
      roughness: 0.72,
      foliageMode: true,
      rigs,
    }),
    lily_pad_green: createKoenjiCelMaterial({
      name: 'cel_koenji_lily_pads',
      baseHex: 0x5ec44a,
      secondaryHex: 0x8cd84e,
      washAmount: 0.12,
      roughness: 0.62,
      foliageMode: true,
      rigs,
    }),
    lotus_bloom_pink: createKoenjiCelMaterial({
      name: 'cel_koenji_lotus_pink',
      baseHex: 0xe6a6b8,
      roughness: 0.58,
      rigs,
    }),
    retaining_wall_concrete: createKoenjiCelMaterial({
      name: 'cel_koenji_retaining_wall',
      baseHex: 0x8d968d,
      secondaryHex: 0x628056,
      verticalGradientY: [0.2, 1.45],
      washAmount: 0.14,
      roughness: 0.76,
      rigs,
    }),
    catenary_wire_dark: createKoenjiCelMaterial({
      name: 'cel_koenji_catenary_wire',
      baseHex: 0x3b4856,
      roughness: 0.52,
      receiveCastCelShadow: false,
      rigs,
    }),
    distant_haze_structure: createKoenjiCelMaterial({
      name: 'cel_koenji_distant_haze',
      baseHex: 0xa6c6dc,
      secondaryHex: 0xc2ddf0,
      verticalGradientY: [1.5, 8.5],
      roughness: 0.72,
      receiveCastCelShadow: false,
      rigs,
    }),
  };

  root.traverse((obj) => {
    if (obj instanceof THREE.Mesh) {
      const matId = obj.userData?.koenjiMat as KoenjiSemanticMaterialId | undefined;
      if (matId && matTable[matId]) {
        obj.material = matTable[matId];
      }
    }
  });

  // Physical studio lighting rig for Clay AOV & dynamic shadow baking
  const hemi = new THREE.HemisphereLight(0xc8e4ff, 0x62785c, 1.05);
  const sunLight = new THREE.DirectionalLight(0xfff4dc, 2.25);
  sunLight.castShadow = true;
  sunLight.shadow.mapSize.set(2048, 2048);
  sunLight.shadow.camera.near = 1.0;
  sunLight.shadow.camera.far = 90.0;
  sunLight.shadow.camera.left = -22;
  sunLight.shadow.camera.right = 22;
  sunLight.shadow.camera.top = 22;
  sunLight.shadow.camera.bottom = -22;
  sunLight.shadow.bias = -0.0004;
  sunLight.target.position.set(-0.8, 1.8, -8.0);
  scene.add(hemi, sunLight.target, sunLight);

  let currentAzimuthDeg = datum.sun.azimuthDeg;
  let currentElevationDeg = datum.sun.elevationDeg;

  const setSunAzimuthDeg = (azimuthDeg: number, elevationDegOverride?: number): void => {
    currentAzimuthDeg = azimuthDeg;
    if (elevationDegOverride !== undefined) currentElevationDeg = elevationDegOverride;
    const dir = sunDirectionFromAzEl(currentAzimuthDeg, currentElevationDeg);
    rigs.sunDir.value.copy(dir);
    sunLight.position.copy(sunLight.target.position).addScaledVector(dir, 36);
    sunLight.updateMatrixWorld(true);
    sunLight.target.updateMatrixWorld(true);
    sunLight.shadow.needsUpdate = true;
  };
  setSunAzimuthDeg(datum.sun.azimuthDeg, datum.sun.elevationDeg);

  const setMood = (mood: 'day' | 'golden'): void => {
    const isGolden = mood === 'golden';
    rigs.moodMix.value = isGolden ? 1 : 0;
    const skyTex = isGolden ? textures.skyGoldenEquirectTex : textures.skyDayEquirectTex;
    scene.background = skyTex;
    scene.environment = skyTex;
    if (isGolden) {
      setSunAzimuthDeg(datum.sun.azimuthDeg + 78, 24);
    } else {
      setSunAzimuthDeg(datum.sun.azimuthDeg, datum.sun.elevationDeg);
    }
  };

  return {
    scene,
    root,
    rigs,
    textures,
    sunLight,
    setSunAzimuthDeg,
    setMood,
  };
}

export default buildLensScene;
