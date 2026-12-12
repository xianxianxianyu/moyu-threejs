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
  scene.environmentIntensity = 0.78;

  const root = buildLawScene();
  scene.add(root);

  // Build semantic Anime Cel, Hand-Painted Weathering, Botanical Sprig & Water materials
  const matTable: Record<KoenjiSemanticMaterialId, THREE.Material> = {
    ballast_bed: createKoenjiCelMaterial({
      name: 'cel_koenji_ballast_bed',
      baseHex: 0x3b5652,
      secondaryHex: 0x2c4442,
      washAmount: 0.14,
      roughness: 0.78,
      rigs,
    }),
    platform_concrete: createKoenjiCelMaterial({
      name: 'cel_koenji_platform_concrete',
      baseHex: 0x9aa298,
      map: textures.platformDeckTex,
      mapMode: 'replace',
      mapMix: 0.88,
      washAmount: 0.08,
      roughness: 0.72,
      rigs,
    }),
    platform_curb_mossy: createKoenjiCelMaterial({
      name: 'cel_koenji_platform_curb_mossy',
      baseHex: 0x5c9c3c,
      secondaryHex: 0x82c448,
      verticalGradientY: [0.95, 1.25],
      washAmount: 0.14,
      roughness: 0.74,
      foliageMode: true,
      rigs,
    }),
    tactile_yellow: createKoenjiCelMaterial({
      name: 'cel_koenji_tactile_yellow',
      baseHex: 0xbfb83a,
      secondaryHex: 0x90b23c,
      washAmount: 0.16,
      roughness: 0.64,
      rigs,
    }),
    pillar_concrete: createKoenjiCelMaterial({
      name: 'cel_koenji_pillar_concrete',
      baseHex: 0xb5bcb2,
      map: textures.weatheredConcreteTex,
      mapMode: 'replace',
      mapMix: 0.82,
      washAmount: 0.08,
      roughness: 0.72,
      rigs,
    }),
    pillar_hazard_stripe: createKoenjiCelMaterial({
      name: 'cel_koenji_pillar_hazard_stripe',
      baseHex: 0xf2efe8,
      map: textures.hazardStripeTex,
      mapMode: 'replace',
      mapMix: 0.94,
      roughness: 0.66,
      rigs,
    }),
    sign_pillar_vertical: createKoenjiCelMaterial({
      name: 'cel_koenji_sign_pillar_vertical',
      baseHex: 0xf4f1e8,
      map: textures.verticalPillarSignTex,
      mapMode: 'replace',
      mapMix: 0.95,
      roughness: 0.56,
      rigs,
    }),
    sign_hanging_koenji: createKoenjiCelMaterial({
      name: 'cel_koenji_sign_hanging',
      baseHex: 0xf4f1e8,
      map: textures.hangingSignTex,
      mapMode: 'replace',
      mapMix: 0.95,
      roughness: 0.52,
      receiveCastCelShadow: false,
      rigs,
    }),
    sign_hanging_frame: createKoenjiCelMaterial({
      name: 'cel_koenji_sign_frame',
      baseHex: 0x707e8a,
      secondaryHex: 0x5c6a62,
      washAmount: 0.12,
      roughness: 0.58,
      rigs,
    }),
    truss_steel: createKoenjiCelMaterial({
      name: 'cel_koenji_truss_steel',
      baseHex: 0x6c7c88,
      secondaryHex: 0x8694a0,
      verticalGradientY: [1.5, 5.1],
      washAmount: 0.12,
      roughness: 0.58,
      receiveCastCelShadow: false,
      rigs,
    }),
    cable_tray_steel: createKoenjiCelMaterial({
      name: 'cel_koenji_cable_tray_steel',
      baseHex: 0x5a6976,
      secondaryHex: 0x6e7b84,
      washAmount: 0.1,
      roughness: 0.6,
      receiveCastCelShadow: false,
      rigs,
    }),
    rail_steel_rusted: createKoenjiCelMaterial({
      name: 'cel_koenji_rail_steel_rusted',
      baseHex: 0x8e7260,
      secondaryHex: 0x765c4c,
      washAmount: 0.12,
      roughness: 0.42,
      metalness: 0.92,
      rigs,
    }),
    sleeper_concrete: createKoenjiCelMaterial({
      name: 'cel_koenji_sleeper_concrete',
      baseHex: 0x486660,
      secondaryHex: 0x3b584e,
      washAmount: 0.14,
      roughness: 0.76,
      rigs,
    }),
    track_balise_yellow: createKoenjiCelMaterial({
      name: 'cel_koenji_track_balise',
      baseHex: 0xd4b236,
      secondaryHex: 0x9aa63e,
      washAmount: 0.14,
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
      baseHex: 0x788272,
      map: textures.weatheredConcreteTex,
      mapMode: 'multiply',
      mapMix: 0.65,
      secondaryHex: 0x65804e,
      verticalGradientY: [1.14, 2.02],
      washAmount: 0.12,
      roughness: 0.68,
      rigs,
    }),
    recycle_bin_label: createKoenjiCelMaterial({
      name: 'cel_koenji_recycle_label',
      baseHex: 0x929888,
      map: textures.recycleLabelTex,
      mapMode: 'replace',
      mapMix: 0.94,
      roughness: 0.62,
      rigs,
    }),
    dark_cavity_interior: createKoenjiCelMaterial({
      name: 'cel_koenji_dark_cavity',
      baseHex: 0x262f38,
      roughness: 0.78,
      enableHighlightBand: false,
      rigs,
    }),
    vending_ruined_body: createKoenjiCelMaterial({
      name: 'cel_koenji_vending_ruined',
      baseHex: 0xbcc2b8,
      map: textures.vendingRuinedTex,
      mapMode: 'replace',
      mapMix: 0.88,
      washAmount: 0.08,
      roughness: 0.6,
      rigs,
    }),
    vending_shelf_white: createKoenjiCelMaterial({
      name: 'cel_koenji_vending_shelf',
      baseHex: 0xc2c8be,
      secondaryHex: 0x9ba696,
      washAmount: 0.12,
      roughness: 0.62,
      rigs,
    }),
    vending_can_accent: createKoenjiCelMaterial({
      name: 'cel_koenji_vending_can_orange',
      baseHex: 0xc25a3c,
      roughness: 0.48,
      rigs,
    }),
    vending_can_blue: createKoenjiCelMaterial({
      name: 'cel_koenji_vending_can_blue',
      baseHex: 0x3b78a4,
      roughness: 0.48,
      rigs,
    }),
    train_weathered_body: createKoenjiCelMaterial({
      name: 'cel_koenji_train_weathered',
      baseHex: 0x9ba298,
      map: textures.trainWeatheredTex,
      mapMode: 'replace',
      mapMix: 0.9,
      washAmount: 0.08,
      roughness: 0.6,
      rigs,
    }),
    train_cab_dark: createKoenjiCelMaterial({
      name: 'cel_koenji_train_cab_glass',
      baseHex: 0x26343f,
      secondaryHex: 0x3a5062,
      verticalGradientY: [2.1, 3.1],
      roughness: 0.4,
      rigs,
    }),
    train_roof_slate: createKoenjiCelMaterial({
      name: 'cel_koenji_train_roof',
      baseHex: 0x556268,
      secondaryHex: 0x628c48,
      verticalGradientY: [2.6, 3.6],
      washAmount: 0.16,
      roughness: 0.68,
      rigs,
    }),
    tree_bark: createKoenjiCelMaterial({
      name: 'cel_koenji_tree_bark',
      baseHex: 0x685342,
      secondaryHex: 0x526444,
      verticalGradientY: [1.3, 4.9],
      washAmount: 0.15,
      roughness: 0.78,
      rigs,
    }),
    foliage_sprig_canopy_sun: createKoenjiCelMaterial({
      name: 'cel_koenji_sprig_canopy_sun',
      baseHex: 0x3b9e36,
      secondaryHex: 0x8ad83a,
      verticalGradientY: [3.9, 6.4],
      map: textures.leafSprigTex,
      mapMode: 'multiply',
      mapMix: 0.34,
      washAmount: 0.12,
      roughness: 0.72,
      foliageMode: true,
      receiveCastCelShadow: false,
      rigs,
    }),
    foliage_sprig_canopy_deep: createKoenjiCelMaterial({
      name: 'cel_koenji_sprig_canopy_deep',
      baseHex: 0x267e3a,
      secondaryHex: 0x66c23c,
      verticalGradientY: [3.2, 6.1],
      map: textures.leafSprigTex,
      mapMode: 'multiply',
      mapMix: 0.34,
      washAmount: 0.12,
      roughness: 0.74,
      foliageMode: true,
      receiveCastCelShadow: false,
      rigs,
    }),
    foliage_sprig_hedge: createKoenjiCelMaterial({
      name: 'cel_koenji_sprig_hedge',
      baseHex: 0x288438,
      secondaryHex: 0x76ce3c,
      verticalGradientY: [0.8, 3.4],
      map: textures.leafSprigTex,
      mapMode: 'multiply',
      mapMix: 0.34,
      washAmount: 0.14,
      roughness: 0.74,
      foliageMode: true,
      receiveCastCelShadow: false,
      rigs,
    }),
    foliage_ivy_vine: createKoenjiCelMaterial({
      name: 'cel_koenji_ivy_vine',
      baseHex: 0x46aa36,
      secondaryHex: 0x9ae23e,
      verticalGradientY: [1.0, 3.9],
      map: textures.ivyLeafTex,
      mapMode: 'multiply',
      mapMix: 0.36,
      washAmount: 0.12,
      roughness: 0.7,
      foliageMode: true,
      receiveCastCelShadow: false,
      rigs,
    }),
    foliage_meadow_grass: createKoenjiCelMaterial({
      name: 'cel_koenji_meadow_grass',
      baseHex: 0x399232,
      secondaryHex: 0x86d23c,
      verticalGradientY: [0.0, 1.55],
      map: textures.fernFrondTex,
      mapMode: 'multiply',
      mapMix: 0.32,
      washAmount: 0.12,
      roughness: 0.72,
      foliageMode: true,
      rigs,
    }),
    wildflower_white: createKoenjiCelMaterial({
      name: 'cel_koenji_wildflower_white',
      baseHex: 0xe6e4da,
      roughness: 0.58,
      rigs,
    }),
    wildflower_yellow: createKoenjiCelMaterial({
      name: 'cel_koenji_wildflower_yellow',
      baseHex: 0xe4c638,
      roughness: 0.58,
      rigs,
    }),
    lily_pad_green: createKoenjiCelMaterial({
      name: 'cel_koenji_lily_pads',
      baseHex: 0x54bc46,
      secondaryHex: 0x88d64c,
      washAmount: 0.12,
      roughness: 0.62,
      foliageMode: true,
      rigs,
    }),
    lotus_bloom_white: createKoenjiCelMaterial({
      name: 'cel_koenji_lotus_white',
      baseHex: 0xebe2e4,
      secondaryHex: 0xe2a8ba,
      washAmount: 0.12,
      roughness: 0.56,
      rigs,
    }),
    retaining_wall_concrete: createKoenjiCelMaterial({
      name: 'cel_koenji_retaining_wall',
      baseHex: 0x929a90,
      map: textures.weatheredConcreteTex,
      mapMode: 'replace',
      mapMix: 0.78,
      secondaryHex: 0x628254,
      verticalGradientY: [0.15, 1.5],
      washAmount: 0.1,
      roughness: 0.76,
      rigs,
    }),
    tokyo_building_warm: createKoenjiCelMaterial({
      name: 'cel_koenji_tokyo_bldg_warm',
      baseHex: 0xaec6d8,
      map: textures.tokyoBuildingTexA,
      mapMode: 'replace',
      mapMix: 0.9,
      roughness: 0.68,
      enableHighlightBand: false,
      receiveCastCelShadow: false,
      rigs,
    }),
    tokyo_building_cool: createKoenjiCelMaterial({
      name: 'cel_koenji_tokyo_bldg_cool',
      baseHex: 0xa2bed4,
      map: textures.tokyoBuildingTexB,
      mapMode: 'replace',
      mapMix: 0.9,
      roughness: 0.68,
      enableHighlightBand: false,
      receiveCastCelShadow: false,
      rigs,
    }),
    catenary_wire_dark: createKoenjiCelMaterial({
      name: 'cel_koenji_catenary_wire',
      baseHex: 0x2a3644,
      roughness: 0.52,
      receiveCastCelShadow: false,
      rigs,
    }),
    distant_haze_structure: createKoenjiCelMaterial({
      name: 'cel_koenji_distant_haze',
      baseHex: 0xa2c4dc,
      secondaryHex: 0xc2def0,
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
