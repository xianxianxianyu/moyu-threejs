/**
 * Browser WebGPU / WebGL2 `Lens v2` & Standalone Showcase Scene Builder for `017-koenji-ruins-anime`.
 *
 * Consumed directly by `scripts/verify-lens.ts` (`buildLensScene(datum, { renderer })`) AND the
 * standalone offline showcase (`showcase.ts`), guaranteeing 100% geometric & optical parity across
 * `Law`, `Lens v2`, and `Showcase`:
 * - `createPhysicalSkyPMREM(renderer, { preset: 'anime-cerulean' })` live HDR sky + cumulus + PMREM IBL
 * - `bakeAutoContactOcclusion(root)` 3D spatial OBB concave contact seams combined with intra-kit AO
 * - `DirtyPlanarReflector` live mirror reflections on rainwater puddles & Beer-Lambert flooded canal
 * - `AdaptivePostStack` (`GTAO` + selective warm-sun `Bloom` + Shinkai tonal grade + `SMAA`) exposed
 *   via `renderBeauty(renderer, scene, camera)` (`postHook = true`) and `onRelight(az, el)`!
 */
import * as THREE from 'three';
import type { WebGPURenderer } from 'three/webgpu';
import {
  AdaptivePostStack,
  bakeAutoContactOcclusion,
  createPhysicalSkyPMREM,
  DirtyPlanarReflector,
  type AdaptivePostStackOptions,
  type AutoContactOcclusionStats,
  type PhysicalSkyPMREMHandle,
} from '@/runtime';
import {
  createKoenjiCanalWaterMaterial,
  createKoenjiCelMaterial,
  createKoenjiPuddleMaterial,
  createKoenjiSunUniforms,
  createKoenjiTrainGlassMaterial,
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
  readonly cameras?: {
    readonly hero?: {
      readonly pos: readonly number[];
      readonly target: readonly number[];
      readonly fov: number;
      readonly near?: number;
      readonly far?: number;
    };
  };
}

export interface KoenjiLensBuildOptions {
  /** Active `WebGPURenderer` (passed automatically by `verify-lens.ts` and `showcase.ts`). */
  readonly renderer?: WebGPURenderer;
  /** Optional external `DirtyPlanarReflector` texture (supplied by `showcase.ts` after `StaticMergeProxy`). */
  readonly planarReflectionTex?: THREE.Texture | null;
}

export const KOENJI_ADAPTIVE_POST_OPTIONS: AdaptivePostStackOptions = {
  enabled: true,
  toggleMode: 'bypass',
  ao: {
    enabled: true,
    resolutionScale: 0.5,
    samples: 8,
    radius: 0.10,
    strength: 0.62,
    thickness: 0.22,
    scale: 1.28,
    litOnly: true,
  },
  bloom: {
    enabled: true,
    resolutionScale: 0.35,
    strength: 0.18,
    radius: 0.46,
    threshold: 0.72,
  },
  grade: {
    mode: 'weighted',
    shadowTint: '#3d6ec4',
    highlightTint: '#ffebb8',
    amount: 0.12,
    shadowBoost: 1.18,
    highlightBoost: 1.14,
    lumaRange: [0.04, 0.84],
    saturation: 1.10,
    contrast: 1.03,
  },
  vignette: {
    shape: 'widescreen',
    inner: 0.62,
    outer: 1.45,
    scale: 1.12,
    strength: 0.08,
  },
  aa: 'smaa',
};

export interface BuiltKoenjiLensScene {
  readonly scene: THREE.Scene;
  readonly root: THREE.Group;
  readonly rigs: KoenjiSunRigUniforms;
  readonly textures: KoenjiTexturePack;
  readonly skyPmrem: PhysicalSkyPMREMHandle | null;
  readonly contactAoStats: AutoContactOcclusionStats;
  readonly sunLight: THREE.DirectionalLight;
  readonly toneMappingExposure: number;
  readonly setSunAzimuthDeg: (azimuthDeg: number, elevationDegOverride?: number) => void;
  readonly onRelight: (
    sunAzimuthDeg: number,
    sunElevationDeg: number,
    renderer?: WebGPURenderer,
  ) => void;
  readonly renderBeauty: (
    renderer: WebGPURenderer,
    scene: THREE.Scene,
    camera: THREE.Camera,
  ) => void;
  readonly setMood: (mood: 'day' | 'golden') => void;
  readonly dispose: () => void;
}

/**
 * Guarantee uniform vertex attribute schema (`aAutoOcc`, `aPartColor`, `aTexWeight`) across 100% of
 * scene meshes while folding pre-baked intra-kit occlusion (`aIntraOcc`) into world `aAutoOcc`.
 */
function finalizeKoenjiVertexAttributes(root: THREE.Object3D): void {
  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    const geom = obj.geometry;
    const pos = geom.getAttribute('position');
    if (!pos) return;
    const vCount = pos.count;

    let autoAttr = geom.getAttribute('aAutoOcc') as THREE.BufferAttribute | undefined;
    if (!autoAttr || autoAttr.count !== vCount) {
      const arr = new Float32Array(vCount);
      arr.fill(1.0);
      autoAttr = new THREE.BufferAttribute(arr, 1);
      geom.setAttribute('aAutoOcc', autoAttr);
    }

    const intraAttr = geom.getAttribute('aIntraOcc') as THREE.BufferAttribute | undefined;
    if (intraAttr && intraAttr.count === vCount) {
      const autoArr = autoAttr.array as Float32Array;
      for (let i = 0; i < vCount; i++) {
        const intra = intraAttr.getX(i);
        autoArr[i] = Math.min(autoArr[i], autoArr[i] * (0.28 + 0.72 * intra));
      }
      autoAttr.needsUpdate = true;
    }

    const partAttr = geom.getAttribute('aPartColor');
    if (!partAttr || partAttr.count !== vCount) {
      const arr = new Float32Array(vCount * 3);
      arr.fill(1.0);
      geom.setAttribute('aPartColor', new THREE.BufferAttribute(arr, 3));
    }

    const texWAttr = geom.getAttribute('aTexWeight');
    if (!texWAttr || texWAttr.count !== vCount) {
      const arr = new Float32Array(vCount);
      arr.fill(1.0);
      geom.setAttribute('aTexWeight', new THREE.BufferAttribute(arr, 1));
    }
  });
}

export async function buildLensScene(
  datum: KoenjiDatumLike,
  opts: KoenjiLensBuildOptions = {},
): Promise<BuiltKoenjiLensScene> {
  const rigs = createKoenjiSunUniforms(datum.sun.azimuthDeg, datum.sun.elevationDeg);
  const textures = createKoenjiTexturePack();

  const scene = new THREE.Scene();

  // Mount Q1 `PhysicalSkyPMREM` (`'anime-cerulean'`: vibrant Shinkai cerulean zenith, cumulus towers & HDR PMREM IBL)
  let skyPmrem: PhysicalSkyPMREMHandle | null = null;
  if (opts.renderer) {
    skyPmrem = createPhysicalSkyPMREM(opts.renderer, {
      preset: 'anime-cerulean',
      scene,
      sunAzimuthDeg: datum.sun.azimuthDeg,
      sunElevationDeg: datum.sun.elevationDeg,
      width: 1024,
      environmentIntensity: 1.05,
      backgroundIntensity: 1.0,
      applyBackground: true,
    });
  } else {
    scene.background = textures.skyDayEquirectTex;
    scene.environment = textures.skyDayEquirectTex;
    scene.environmentIntensity = 0.95;
  }

  const root = await buildLawScene();
  scene.add(root);

  // Internal `DirtyPlanarReflector` used automatically during `verify-lens.ts` (`renderBeauty`)
  // when an external showcase reflector texture is not supplied.
  // Keep a persistent `internalMirrorCam` synced to the active render camera so `ReflectorBaseNode`'s
  // WeakMap<Camera, RenderTarget> always updates the exact RenderTarget backing `internalReflector.texture`!
  let internalReflector: DirtyPlanarReflector | null = null;
  let internalMirrorCam: THREE.PerspectiveCamera | null = null;
  if (!opts.planarReflectionTex && opts.renderer) {
    const heroSpec = datum.cameras?.hero;
    internalMirrorCam = new THREE.PerspectiveCamera(
      heroSpec?.fov ?? 45,
      16 / 9,
      heroSpec?.near ?? 0.2,
      heroSpec?.far ?? 220,
    );
    if (heroSpec) {
      internalMirrorCam.position.set(heroSpec.pos[0], heroSpec.pos[1], heroSpec.pos[2]);
      internalMirrorCam.lookAt(heroSpec.target[0], heroSpec.target[1], heroSpec.target[2]);
      internalMirrorCam.updateMatrixWorld(true);
    }
    internalReflector = new DirtyPlanarReflector(internalMirrorCam, {
      planeY: 1.104,
      resolutionScale: 0.5,
      dirtyCache: true,
      idleRefreshFrames: 0,
      motionStride: 1,
    });
  }
  const activePlanarTex = opts.planarReflectionTex ?? internalReflector?.texture ?? null;

  // Build semantic Makoto Shinkai Anime Cel, Wet Skirt, Mirror Puddle, Beer-Lambert Canal & Train Glass materials
  const matTable: Record<KoenjiSemanticMaterialId, THREE.Material> = {
    ballast_bed: createKoenjiCelMaterial({
      name: 'cel_koenji_ballast_bed',
      baseHex: 0x3b5652,
      secondaryHex: 0x2c4442,
      washAmount: 0.14,
      roughness: 0.76,
      rigs,
    }),
    platform_concrete: createKoenjiCelMaterial({
      name: 'cel_koenji_platform_concrete',
      baseHex: 0x9aa298,
      map: textures.platformDeckTex,
      mapMode: 'replace',
      mapMix: 0.88,
      washAmount: 0.08,
      enableWetSkirt: true,
      roughness: 0.68,
      rigs,
    }),
    platform_curb_mossy: createKoenjiCelMaterial({
      name: 'cel_koenji_platform_curb_mossy',
      baseHex: 0x5c9c3c,
      secondaryHex: 0x82c448,
      verticalGradientY: [0.85, 1.25],
      washAmount: 0.14,
      roughness: 0.72,
      contactAoStrength: 0.88,
      enableFragmentSeamAo: true,
      foliageMode: true,
      rigs,
    }),
    tactile_yellow: createKoenjiCelMaterial({
      name: 'cel_koenji_tactile_yellow',
      baseHex: 0xc2ba3c,
      secondaryHex: 0x92b43e,
      washAmount: 0.10,
      roughness: 0.64,
      contactAoStrength: 0.0,
      enableFragmentSeamAo: true,
      rigs,
    }),
    pillar_kit_compound: createKoenjiCelMaterial({
      name: 'cel_koenji_pillar_kit',
      baseHex: 0xb2b8b0,
      useVertexPartPalette: true,
      map: textures.weatheredConcreteTex,
      mapMode: 'replace',
      mapMix: 0.80,
      washAmount: 0.08,
      roughness: 0.70,
      rigs,
    }),
    pillar_hazard_stripe: createKoenjiCelMaterial({
      name: 'cel_koenji_pillar_hazard_stripe',
      baseHex: 0xf0ede6,
      map: textures.hazardStripeTex,
      mapMode: 'replace',
      mapMix: 0.94,
      roughness: 0.64,
      rigs,
    }),
    sign_pillar_vertical: createKoenjiCelMaterial({
      name: 'cel_koenji_sign_pillar_vertical',
      baseHex: 0xf4f1e8,
      map: textures.verticalPillarSignTex,
      mapMode: 'replace',
      mapMix: 0.95,
      roughness: 0.56,
      contactAoStrength: 0.0,
      enableFragmentSeamAo: true,
      enableHighlightBand: false,
      rigs,
    }),
    sign_hanging_kit_compound: createKoenjiCelMaterial({
      name: 'cel_koenji_sign_hanging_kit',
      baseHex: 0xf2efe6,
      useVertexPartPalette: true,
      map: textures.hangingSignTex,
      mapMode: 'replace',
      mapMix: 0.95,
      roughness: 0.54,
      receiveCastCelShadow: true,
      rigs,
    }),
    truss_kit_compound: createKoenjiCelMaterial({
      name: 'cel_koenji_truss_kit',
      baseHex: 0x6e7e8a,
      useVertexPartPalette: true,
      roughness: 0.58,
      contactAoStrength: 0.0,
      enableFragmentSeamAo: true,
      terminatorThreshold: -0.40,
      enableHighlightBand: false,
      receiveCastCelShadow: false,
      rigs,
    }),
    cable_tray_kit_compound: createKoenjiCelMaterial({
      name: 'cel_koenji_cable_tray_kit',
      baseHex: 0x5a6a76,
      useVertexPartPalette: true,
      washAmount: 0.08,
      roughness: 0.60,
      receiveCastCelShadow: false,
      rigs,
    }),
    rail_steel_rusted: createKoenjiCelMaterial({
      name: 'cel_koenji_rail_steel_rusted',
      baseHex: 0x9c7f6c,
      secondaryHex: 0x866856,
      washAmount: 0.10,
      roughness: 0.40,
      metalness: 0.94,
      rigs,
    }),
    sleeper_concrete: createKoenjiCelMaterial({
      name: 'cel_koenji_sleeper_concrete',
      baseHex: 0x486660,
      secondaryHex: 0x3b584e,
      washAmount: 0.14,
      roughness: 0.74,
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
      planarReflectionTex: activePlanarTex,
    }),
    platform_puddle: createKoenjiPuddleMaterial({
      name: 'cel_koenji_platform_puddle',
      rigs,
      planarReflectionTex: activePlanarTex,
    }),
    recycle_bin_kit_compound: createKoenjiCelMaterial({
      name: 'cel_koenji_recycle_bin_kit',
      baseHex: 0x768072,
      useVertexPartPalette: true,
      map: textures.recycleLabelTex,
      mapMode: 'replace',
      mapMix: 0.85,
      secondaryHex: 0x62824c,
      verticalGradientY: [1.10, 2.10],
      washAmount: 0.12,
      roughness: 0.66,
      rigs,
    }),
    vending_kit_compound: createKoenjiCelMaterial({
      name: 'cel_koenji_vending_kit',
      baseHex: 0xbac0b6,
      useVertexPartPalette: true,
      map: textures.vendingRuinedTex,
      mapMode: 'replace',
      mapMix: 0.86,
      washAmount: 0.08,
      roughness: 0.60,
      rigs,
    }),
    fractured_slabs_kit_compound: createKoenjiCelMaterial({
      name: 'cel_koenji_fractured_slabs_kit',
      baseHex: 0x8e968c,
      useVertexPartPalette: true,
      washAmount: 0.12,
      roughness: 0.70,
      rigs,
    }),
    screen_door_kit_compound: createKoenjiCelMaterial({
      name: 'cel_koenji_screen_door_kit',
      baseHex: 0xa6aea2,
      useVertexPartPalette: true,
      secondaryHex: 0x6a8656,
      verticalGradientY: [1.10, 1.65],
      washAmount: 0.10,
      roughness: 0.60,
      rigs,
    }),
    bench_kit_compound: createKoenjiCelMaterial({
      name: 'cel_koenji_bench_kit',
      baseHex: 0x7c5c42,
      useVertexPartPalette: true,
      washAmount: 0.10,
      roughness: 0.68,
      rigs,
    }),
    catenary_mast_kit_compound: createKoenjiCelMaterial({
      name: 'cel_koenji_catenary_mast_kit',
      baseHex: 0x6a7a86,
      useVertexPartPalette: true,
      washAmount: 0.08,
      roughness: 0.58,
      receiveCastCelShadow: false,
      rigs,
    }),
    e233_running_gear_compound: createKoenjiCelMaterial({
      name: 'cel_koenji_e233_gear',
      baseHex: 0x3a4046,
      useVertexPartPalette: true,
      washAmount: 0.10,
      roughness: 0.68,
      rigs,
    }),
    e233_carbody_compound: createKoenjiCelMaterial({
      name: 'cel_koenji_e233_carbody',
      baseHex: 0x9ea69c,
      useVertexPartPalette: true,
      map: textures.trainWeatheredTex,
      mapMode: 'replace',
      mapMix: 0.85,
      washAmount: 0.08,
      roughness: 0.60,
      rigs,
    }),
    e233_glass_transmissive: createKoenjiTrainGlassMaterial({
      name: 'cel_koenji_e233_glass',
      rigs,
    }),
    tree_bark_kit_compound: createKoenjiCelMaterial({
      name: 'cel_koenji_tree_bark_kit',
      baseHex: 0x665240,
      useVertexPartPalette: true,
      secondaryHex: 0x526444,
      verticalGradientY: [0.9, 5.2],
      washAmount: 0.14,
      roughness: 0.76,
      rigs,
    }),
    vine_woody_kit_compound: createKoenjiCelMaterial({
      name: 'cel_koenji_vine_woody_kit',
      baseHex: 0x4d6236,
      useVertexPartPalette: true,
      washAmount: 0.12,
      roughness: 0.72,
      rigs,
    }),
    foliage_sprig_canopy_sun: createKoenjiCelMaterial({
      name: 'cel_koenji_sprig_canopy_sun',
      baseHex: 0x3da236,
      secondaryHex: 0x92de3c,
      verticalGradientY: [3.8, 6.4],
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
      baseHex: 0x22763c,
      secondaryHex: 0x66c23c,
      verticalGradientY: [3.0, 6.0],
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
      secondaryHex: 0x7ad03c,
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
      baseHex: 0x46ac36,
      secondaryHex: 0x9ee63e,
      verticalGradientY: [1.0, 4.0],
      map: textures.ivyLeafTex,
      mapMode: 'multiply',
      mapMix: 0.36,
      washAmount: 0.12,
      roughness: 0.70,
      foliageMode: true,
      receiveCastCelShadow: false,
      rigs,
    }),
    foliage_meadow_grass: createKoenjiCelMaterial({
      name: 'cel_koenji_meadow_grass',
      baseHex: 0x399232,
      secondaryHex: 0x8ad63c,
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
      contactAoStrength: 0.0,
      enableFragmentSeamAo: false,
      rigs,
    }),
    wildflower_yellow: createKoenjiCelMaterial({
      name: 'cel_koenji_wildflower_yellow',
      baseHex: 0xe4c638,
      roughness: 0.58,
      contactAoStrength: 0.0,
      enableFragmentSeamAo: false,
      rigs,
    }),
    lily_pad_green: createKoenjiCelMaterial({
      name: 'cel_koenji_lily_pads',
      baseHex: 0x54bc46,
      secondaryHex: 0x88d64c,
      washAmount: 0.12,
      roughness: 0.62,
      contactAoStrength: 0.0,
      enableFragmentSeamAo: false,
      foliageMode: true,
      rigs,
    }),
    lotus_bloom_white: createKoenjiCelMaterial({
      name: 'cel_koenji_lotus_white',
      baseHex: 0xebe2e4,
      secondaryHex: 0xe2a8ba,
      washAmount: 0.12,
      roughness: 0.56,
      contactAoStrength: 0.0,
      enableFragmentSeamAo: false,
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
      washAmount: 0.10,
      roughness: 0.74,
      rigs,
    }),
    tokyo_building_warm: createKoenjiCelMaterial({
      name: 'cel_koenji_tokyo_bldg_warm',
      baseHex: 0xaec6d8,
      map: textures.tokyoBuildingTexA,
      mapMode: 'replace',
      mapMix: 0.90,
      roughness: 0.68,
      enableHighlightBand: true,
      receiveCastCelShadow: false,
      rigs,
    }),
    tokyo_building_cool: createKoenjiCelMaterial({
      name: 'cel_koenji_tokyo_bldg_cool',
      baseHex: 0xa2bed4,
      map: textures.tokyoBuildingTexB,
      mapMode: 'replace',
      mapMix: 0.90,
      roughness: 0.68,
      enableHighlightBand: true,
      receiveCastCelShadow: false,
      rigs,
    }),
    catenary_wire_dark: createKoenjiCelMaterial({
      name: 'cel_koenji_catenary_wire',
      baseHex: 0x3e4c5c,
      roughness: 0.52,
      receiveCastCelShadow: false,
      rigs,
    }),
    distant_haze_structure: createKoenjiCelMaterial({
      name: 'cel_koenji_distant_haze',
      baseHex: 0xa2c4dc,
      secondaryHex: 0xc2def0,
      verticalGradientY: [1.2, 9.5],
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

  // Bake tight spatial OBB 3D concave Contact AO across 100% of static solids (`~10ms`, sun-independent!)
  // Tight 9.5cm radius concentrates darkening inside 1-3px concave seams while leaving 7-16px clean!
  const contactAoStats = bakeAutoContactOcclusion(root, {
    radius: 0.095,
    seamRadius: 0.028,
    minOcclusion: 0.20,
    junctionStrength: 0.68,
    embedTolerance: 0.105,
    writeAOcc: false,
    writeVertexColor: false,
    wireMaterialAoNode: false,
    cloneSharedGeometries: true,
  });
  finalizeKoenjiVertexAttributes(root);

  if (internalReflector) {
    internalReflector.collectReceivers(root);
  }

  // Lowered Hemisphere fill (`0.42`) + crisp warm Directional sun (`2.85`) for high-contrast shadows
  const hemi = new THREE.HemisphereLight(0x8ec8ff, 0x2a444e, 0.42);
  const sunLight = new THREE.DirectionalLight(0xfff2d6, 2.85);
  sunLight.castShadow = true;
  sunLight.shadow.mapSize.set(2048, 2048);
  sunLight.shadow.camera.near = 1.0;
  sunLight.shadow.camera.far = 96.0;
  sunLight.shadow.camera.left = -24;
  sunLight.shadow.camera.right = 24;
  sunLight.shadow.camera.top = 24;
  sunLight.shadow.camera.bottom = -24;
  sunLight.shadow.bias = -0.0004;
  sunLight.target.position.set(-0.8, 1.8, -10.0);
  scene.add(hemi, sunLight.target, sunLight);

  let currentAzimuthDeg = datum.sun.azimuthDeg;
  let currentElevationDeg = datum.sun.elevationDeg;

  const setSunAzimuthDeg = (azimuthDeg: number, elevationDegOverride?: number): void => {
    currentAzimuthDeg = azimuthDeg;
    if (elevationDegOverride !== undefined) currentElevationDeg = elevationDegOverride;
    const dir = sunDirectionFromAzEl(currentAzimuthDeg, currentElevationDeg);
    rigs.sunDir.value.copy(dir);
    sunLight.position.copy(sunLight.target.position).addScaledVector(dir, 38);
    sunLight.updateMatrixWorld(true);
    sunLight.target.updateMatrixWorld(true);
    sunLight.shadow.needsUpdate = true;
  };
  setSunAzimuthDeg(datum.sun.azimuthDeg, datum.sun.elevationDeg);

  const onRelight = (sunAzimuthDeg: number, sunElevationDeg: number): void => {
    setSunAzimuthDeg(sunAzimuthDeg, sunElevationDeg);
    skyPmrem?.updateSun(sunAzimuthDeg, sunElevationDeg);
    internalReflector?.invalidate();
  };

  // Cached per-camera `AdaptivePostStack` so `verify-lens.ts` evaluates live `GTAO` + `Bloom` + `SMAA` (`postHook=true`)!
  const postCache = new WeakMap<THREE.Camera, AdaptivePostStack>();
  const renderBeauty = (
    renderer: WebGPURenderer,
    targetScene: THREE.Scene,
    camera: THREE.Camera,
  ): void => {
    if (internalReflector && internalMirrorCam) {
      if (camera instanceof THREE.PerspectiveCamera) {
        internalMirrorCam.fov = camera.fov;
        internalMirrorCam.aspect = camera.aspect;
        internalMirrorCam.near = camera.near;
        internalMirrorCam.far = camera.far;
        internalMirrorCam.updateProjectionMatrix();
      }
      internalMirrorCam.position.copy(camera.position);
      internalMirrorCam.quaternion.copy(camera.quaternion);
      internalMirrorCam.scale.copy(camera.scale);
      internalMirrorCam.updateMatrixWorld(true);
      internalReflector.update(renderer, targetScene, internalMirrorCam);
    }
    let stack = postCache.get(camera);
    if (!stack) {
      stack = new AdaptivePostStack(renderer, targetScene, camera, KOENJI_ADAPTIVE_POST_OPTIONS);
      postCache.set(camera, stack);
    }
    stack.render();
  };

  const setMood = (mood: 'day' | 'golden'): void => {
    const isGolden = mood === 'golden';
    rigs.moodMix.value = isGolden ? 1 : 0;
    if (skyPmrem) {
      if (isGolden) {
        skyPmrem.setPreset('golden-hour', datum.sun.azimuthDeg + 90, 26);
        setSunAzimuthDeg(datum.sun.azimuthDeg + 90, 26);
      } else {
        skyPmrem.setPreset('anime-cerulean', datum.sun.azimuthDeg, datum.sun.elevationDeg);
        setSunAzimuthDeg(datum.sun.azimuthDeg, datum.sun.elevationDeg);
      }
    } else {
      const skyTex = isGolden ? textures.skyGoldenEquirectTex : textures.skyDayEquirectTex;
      scene.background = skyTex;
      scene.environment = skyTex;
      if (isGolden) setSunAzimuthDeg(datum.sun.azimuthDeg + 90, 26);
      else setSunAzimuthDeg(datum.sun.azimuthDeg, datum.sun.elevationDeg);
    }
    internalReflector?.invalidate();
  };

  const dispose = (): void => {
    skyPmrem?.dispose();
    textures.dispose();
    for (const m of Object.values(matTable)) {
      m.dispose();
    }
  };

  return {
    scene,
    root,
    rigs,
    textures,
    skyPmrem,
    contactAoStats,
    sunLight,
    toneMappingExposure: 1.0,
    setSunAzimuthDeg,
    onRelight,
    renderBeauty,
    setMood,
    dispose,
  };
}

export default buildLensScene;
