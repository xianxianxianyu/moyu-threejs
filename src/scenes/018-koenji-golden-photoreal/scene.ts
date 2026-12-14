import * as THREE from 'three';
import { uniform } from 'three/tsl';
import {
  MeshPhysicalNodeMaterial,
  MeshStandardNodeMaterial,
  type Node,
  type WebGPURenderer,
} from 'three/webgpu';
import {
  loadStationKit,
  type StationKitBundle,
  type StationTrimTextures,
} from '@/assets/environments/jr-station/loadStationKit';
import {
  bakeAutoContactOcclusion,
  bakeInstanceVariationAttribute,
  buildWorldCouplingField,
  fnv1a32,
  type AdaptivePostStackHandle,
  type WorldCouplingFieldHandle,
} from '@/runtime';
import type { BuiltLensScene } from '../../../eval/static/lensFixtures';
import type { DatumSpec } from '../../../eval/static/types';
import {
  bindMaterialToStationCouplingField,
  createDeciduousFoliageSprigMaterial,
  createHdrEmissiveFixtureMaterial,
  createReflectiveArchitecturalGlassMaterial,
  createStructuredDielectricMaterial,
  createTexturedSignageDielectricMaterial,
  createTrimBrushedStainlessMaterial,
  createTrimDarkCorrugatedCanopyMaterial,
  createTrimPaintedSteelMaterial,
  createTrimPlatformTileMaterial,
  createTrimRubberGasketMaterial,
  createTrimTactileYellowMaterial,
} from '../../styles/photoreal-gritty/ops/koenjiStationPbr';
import {
  addTaggedMesh,
  createBeveledRailAlongZGeometry,
  createChamferSolidGeometry,
  createDeciduousFoliageBoughGeometry,
  createProfiledArchitecturalBlockGeometry,
  createSaggingCatenaryWireGeometry,
  createSubdividedChamferSlabGeometry,
  createWatertightCylinderY,
} from './geometry';
import { attachKoenjiGoldenLighting, type KoenjiLightingRig } from './lighting';
import { createKoenjiGoldenPost } from './post';
import { getKoenjiSignageTextures } from './signageTextures';
import {
  createPreparedStationKit,
  type KoenjiKitMaterialMap,
  type PreparedStationKit,
} from './stationKitAdapter';

/**
 * Scene 018 — JR Koenji Station (Active Golden-Hour Chuo Line Platform, Photoreal Track).
 *
 * Wave 2 AAA Photoreal Overhaul (`Datum · Law · Lens` v2):
 * 1. Blender 5.3 Modular JR Station GLB Kit (`loadStationKit.ts`) + Baked `1024x1024` Industrial Trim Sheet:
 *    - Full 60.0m (3-car) JR E233-0 Chuo Line Commuter Train with curved cantrail shoulders, ribbed SUS304 skin,
 *      recessed double doors, rubber-gasket reflective windows, dark cabin shell, maroon seats & hanging straps.
 *    - 7 repeatable 6.50m Corrugated Industrial Canopy Truss Bays with 3D corrugated roof deck, rolled I-beams,
 *      open-web Warren lattice trusses with bolted gussets, perforated cable ladder with sagging conduits,
 *      chamfered concrete pillars, and HDR `5.6` linear emissive dual fluorescent tubes.
 *    - 27 gleaming Automatic Platform Screen Door Bays (`1.10m` height) with curved bullnose clearcoated stainless
 *      top caps, recessed sensor pockets, reflective sliding glass gates, Chuo vermilion stripes & green status LEDs.
 *    - Subdivided Concrete Platform Deck + True 3D Embossed JIS Safety-Yellow Tactile Braille Strips mapped to
 *      `station-trim-{albedo,normal,orm}.png`.
 *    - Authentic operational hero props: twin illuminated 3D-can vending machines with `珈琲 BLACK KŌENJI COFFEE`
 *      side panel, dome-hood dual-slot `リサイクル` bins, curved-slat waiting benches, angled `JC 07 高円寺`
 *      backlit lightbox, glowing amber/green LED departure displays (`17:26 高尾 12両 / 17:32 青梅 12両`),
 *      folded black umbrella leaning against the foreground left pillar, and 5 steel catenary masts with
 *      ribbed ceramic porcelain insulators, pole transformers & sagging multi-level overhead catenary wires.
 * 2. Full HDR Optical Stack: `PhysicalSkyPMREM` (`golden-hour`) + `bakeAutoContactOcclusion` + `AdaptivePostStack`
 *    (`0.35m` tight contact GTAO + Selective HDR Emissive Bloom + AgX split-tone grade) wired to `renderBeauty`
 *    and synchronous `onRelight` (+90deg).
 * 3. 100% Sub-Horizon Closure (`FRUSTUM_HORIZON_CLOSURE` = 0 void rays): 13,050 alpha-cutout Japanese Zelkova
 *    street tree leaves + profiled multi-story Tokyo commercial neighborhood (`カラオケ`, `高円寺歯科`,
 *    `純情商店街`) + elevated Chuo viaduct continuation + full-frustum golden-haze Tokyo horizon skyline.
 */

export const KOENJI_CANOPY_BAY_ZS: readonly number[] = [
  3.45, -3.03, -9.51, -15.99, -22.47, -28.95, -35.43,
];
const CANOPY_CENTER_X = -1.8;
const PILLAR_OFFSET_X = -0.86; // Pillar spine at X = -2.66m (exact 1:1 foreground left framing in hero!)

export interface KoenjiFullMaterialSuite extends KoenjiKitMaterialMap {
  readonly ballastMat: THREE.Material;
  readonly sleeperConcreteMat: THREE.Material;
  readonly railSteelMat: THREE.Material;
  readonly tactileYellowLeftMat: THREE.Material;
  readonly concreteCopingMat: THREE.Material;
  readonly boardingMarkerMat: THREE.Material;
  readonly ledDeparture4Mat: THREE.Material;
  readonly ledDeparture3Mat: THREE.Material;
  readonly track4PlacardMat: THREE.Material;
  readonly karaokeBillboardMat: THREE.Material;
  readonly dentalSignMat: THREE.Material;
  readonly verticalClinicSignMat: THREE.Material;
  readonly junjoArchSignMat: THREE.Material;
  readonly tokyoBeigeWallMat: THREE.Material;
  readonly tokyoWarmBrickMat: THREE.Material;
  readonly tokyoSlateWallMat: THREE.Material;
  readonly tokyoHorizonHazeWallMat: THREE.Material;
  readonly tokyoRoofConcreteMat: THREE.Material;
  readonly tokyoAwningGreenMat: THREE.Material;
  readonly tokyoAsphaltGroundMat: THREE.Material;
  readonly rooftopHvacMat: THREE.Material;
  readonly waterTankFrpMat: THREE.Material;
  readonly tokyoWindowGridMat: THREE.Material;
  readonly foliageSprigMat: THREE.Material;
  readonly treeBarkMat: THREE.Material;
}

export function createKoenjiPhotorealMaterials(
  trimTextures: StationTrimTextures,
): KoenjiFullMaterialSuite {
  const signs = getKoenjiSignageTextures();

  const platformTileMat = createTrimPlatformTileMaterial(trimTextures);
  const tactileYellowMat = createTrimTactileYellowMaterial(trimTextures, {
    name: 'koenji_trim_tactile_yellow_right',
    widthX: 0.3,
  });
  const tactileYellowLeftMat = createTrimTactileYellowMaterial(trimTextures, {
    name: 'koenji_trim_tactile_yellow_left',
    widthX: 0.3,
  });

  const brushedStainlessMat = createTrimBrushedStainlessMaterial(trimTextures, {
    name: 'koenji_trim_brushed_stainless',
    roughBias: -0.05,
    envMapIntensity: 2.45,
  });
  const clearcoatTopRailMat = createTrimBrushedStainlessMaterial(trimTextures, {
    name: 'koenji_trim_bullnose_top_rail',
    roughBias: -0.11,
    envMapIntensity: 2.45,
    clearcoat: true,
    rimSheenScale: 0.45,
  });
  const railSteelMat = createTrimBrushedStainlessMaterial(trimTextures, {
    name: 'koenji_trim_rail_steel',
    useWorldMetricUv: true,
    roughBias: -0.02,
    envMapIntensity: 1.75,
  });

  const darkCorrugatedRoofMat = createTrimDarkCorrugatedCanopyMaterial(trimTextures);
  const darkCanopySteelMat = createTrimPaintedSteelMaterial(trimTextures, {
    name: 'koenji_trim_dark_canopy_steel',
    tintHex: 0xd0daea,
    brightness: 1.62,
    envMapIntensity: 0.64,
    allowBareMetalChips: false,
    couplingRole: 'overhead-steel',
    contactAoStrength: 0.6,
  });
  const weatheredMastSteelMat = createTrimPaintedSteelMaterial(trimTextures, {
    name: 'koenji_trim_catenary_mast_steel',
    tintHex: 0xaab6b1,
    brightness: 1.15,
    envMapIntensity: 0.68,
    useWorldMetricUv: true,
    couplingRole: 'vertical-dielectric',
    contactAoStrength: 0.58,
  });
  const rubberGasketMat = createTrimRubberGasketMaterial(trimTextures);

  return {
    platformTileMat,
    tactileYellowMat,
    tactileYellowLeftMat,
    brushedStainlessMat,
    clearcoatTopRailMat,
    railSteelMat,
    darkCorrugatedRoofMat,
    darkCanopySteelMat,
    weatheredMastSteelMat,
    rubberGasketMat,

    ballastMat: createStructuredDielectricMaterial({
      name: 'koenji_railway_ballast',
      hexA: 0x423a32,
      hexB: 0x706354,
      roughLo: 0.56,
      roughHi: 0.92,
      mode: 'horizontal-plank',
      freq: 2.2,
      bumpAmp: 0.85,
      envMapIntensity: 0.3,
      bounceColorHex: 0xd6904a,
      coupling: {
        role: 'floor-slab',
        wetnessStrength: 0.35,
        dripStreakStrength: 0.15,
        creviceGrimeStrength: 0.45,
        mossStrength: 0.28,
        groundBounceStrength: 0.0,
        instanceVariationStrength: 0.35,
      },
    }),
    sleeperConcreteMat: createStructuredDielectricMaterial({
      name: 'koenji_pc_concrete_sleeper',
      hexA: 0x635f58,
      hexB: 0x8f8a80,
      roughLo: 0.48,
      roughHi: 0.86,
      mode: 'horizontal-plank',
      freq: 1.8,
      bumpAmp: 0.65,
      coupling: {
        role: 'vertical-dielectric',
        groundBounceStrength: 0.22,
        instanceVariationStrength: 1.15,
      },
    }),
    concreteCopingMat: createStructuredDielectricMaterial({
      name: 'koenji_concrete_coping',
      hexA: 0x7e7971,
      hexB: 0xb0aaa0,
      roughLo: 0.4,
      roughHi: 0.82,
      mode: 'formwork-concrete',
      coursePitchM: 0.6,
      freq: 1.25,
      bumpAmp: 0.6,
      coupling: {
        role: 'vertical-dielectric',
        groundBounceStrength: 0.32,
        instanceVariationStrength: 1.1,
      },
    }),
    pillarConcreteMat: createStructuredDielectricMaterial({
      name: 'koenji_pillar_painted_concrete',
      hexA: 0x9f998b,
      hexB: 0xcfc9bb,
      roughLo: 0.44,
      roughHi: 0.82,
      mode: 'formwork-concrete',
      coursePitchM: 0.55,
      freq: 1.3,
      bumpAmp: 0.72,
      coupling: {
        role: 'vertical-dielectric',
        contactAoStrength: 0.35,
        splashHeightMeters: 0.22,
        wetnessStrength: 0.38,
        dripStreakStrength: 1.05,
        creviceGrimeStrength: 0.42,
        groundBounceStrength: 0.38,
        instanceVariationStrength: 1.1,
      },
    }),
    pillarHazardMat: createTexturedSignageDielectricMaterial({
      name: 'koenji_pillar_hazard_collar',
      map: signs.hazardChevronTex,
      roughLo: 0.38,
      roughHi: 0.76,
      bumpAmp: 0.58,
    }),
    pillarVerticalSignMat: createTexturedSignageDielectricMaterial({
      name: 'koenji_pillar_vertical_sign',
      map: signs.columnVerticalSignTex,
      roughLo: 0.46,
      roughHi: 0.78,
      emissiveStrength: 0.165,
      bumpAmp: 0.62,
      envMapIntensity: 0.85,
      coupling: { roughMin: 0.46, albedoMinLin: 0.072, contactAoStrength: 0.55 },
    }),
    chuoOrangeMat: createStructuredDielectricMaterial({
      name: 'koenji_chuo_vermilion_enamel',
      hexA: 0xa6311a,
      hexB: 0xd94b28,
      roughLo: 0.34,
      roughHi: 0.7,
      mode: 'horizontal-plank',
      freq: 1.4,
      bumpAmp: 0.38,
      envMapIntensity: 0.6,
      coupling: {
        role: 'vertical-dielectric',
        contactMode: 'clean-gasket',
        groundBounceStrength: 0.32,
        instanceVariationStrength: 0.85,
      },
    }),
    jrGreenMat: createStructuredDielectricMaterial({
      name: 'koenji_jr_east_green_enamel',
      hexA: 0x226837,
      hexB: 0x399252,
      roughLo: 0.38,
      roughHi: 0.72,
      mode: 'vertical-rain',
      freq: 1.3,
      bumpAmp: 0.36,
      coupling: {
        role: 'vertical-dielectric',
        contactMode: 'clean-gasket',
      },
    }),
    psdCabinetMat: createStructuredDielectricMaterial({
      name: 'koenji_psd_ivory_cabinet',
      hexA: 0x989286,
      hexB: 0xc6c0b4,
      roughLo: 0.48,
      roughHi: 0.8,
      mode: 'vertical-rain',
      freq: 1.35,
      bumpAmp: 0.48,
      envMapIntensity: 0.64,
      coupling: {
        role: 'vertical-dielectric',
        contactMode: 'clean-gasket',
        splashHeightMeters: 0.22,
        wetnessStrength: 0.95,
        dripStreakStrength: 1.05,
        creviceGrimeStrength: 0.95,
        mossStrength: 0.3,
        groundBounceStrength: 0.18,
        instanceVariationStrength: 1.25,
        roughMin: 0.46,
      },
    }),
    psdStripeDecalMat: createTexturedSignageDielectricMaterial({
      name: 'koenji_psd_chuo_stripe_decal',
      map: signs.screenDoorStripeTex,
      roughLo: 0.46,
      roughHi: 0.78,
      bumpAmp: 0.46,
      envMapIntensity: 0.55,
      coupling: { roughMin: 0.46 },
    }),
    vendingWhiteMat: createStructuredDielectricMaterial({
      name: 'koenji_vending_enamel_white',
      hexA: 0xa29d92,
      hexB: 0xcac5ba,
      roughLo: 0.48,
      roughHi: 0.8,
      mode: 'vertical-rain',
      freq: 1.3,
      bumpAmp: 0.44,
      envMapIntensity: 0.72,
      coupling: {
        role: 'vertical-dielectric',
        contactMode: 'clean-gasket',
        splashHeightMeters: 0.22,
        wetnessStrength: 0.85,
        dripStreakStrength: 0.85,
        creviceGrimeStrength: 0.85,
        mossStrength: 0.2,
        groundBounceStrength: 0.18,
        instanceVariationStrength: 0.95,
        roughMin: 0.46,
      },
    }),
    vendingCoffeePosterMat: createTexturedSignageDielectricMaterial({
      name: 'koenji_vending_coffee_poster',
      map: signs.koenjiCoffeePosterTex,
      roughLo: 0.46,
      roughHi: 0.78,
      emissiveStrength: 0.04,
      bumpAmp: 0.48,
      envMapIntensity: 0.85,
      coupling: {
        role: 'signage-dielectric',
        contactAoStrength: 0.5,
        splashHeightMeters: 0.22,
        groundBounceStrength: 0.58,
        instanceVariationStrength: 0.6,
        albedoMinLin: 0.075,
        roughMin: 0.46,
      },
    }),
    drinkRedMat: createHdrEmissiveFixtureMaterial({
      name: 'koenji_vending_can_red',
      baseHex: 0xd63826,
      emissiveHex: 0xd63826,
      intensity: 1.35,
    }),
    drinkGreenMat: createHdrEmissiveFixtureMaterial({
      name: 'koenji_vending_can_green',
      baseHex: 0x3ea844,
      emissiveHex: 0x3ea844,
      intensity: 1.3,
    }),
    drinkBlueMat: createHdrEmissiveFixtureMaterial({
      name: 'koenji_vending_can_blue',
      baseHex: 0x2a7cd6,
      emissiveHex: 0x2a7cd6,
      intensity: 1.35,
    }),
    drinkGoldMat: createHdrEmissiveFixtureMaterial({
      name: 'koenji_vending_can_gold',
      baseHex: 0xdca028,
      emissiveHex: 0xdca028,
      intensity: 1.35,
    }),
    recycleCharcoalMat: createStructuredDielectricMaterial({
      name: 'koenji_recycle_bin_charcoal',
      hexA: 0x828b99,
      hexB: 0xa3adbc,
      roughLo: 0.46,
      roughHi: 0.8,
      mode: 'vertical-rain',
      freq: 1.6,
      bumpAmp: 0.46,
      envMapIntensity: 0.62,
      coupling: {
        role: 'vertical-dielectric',
        contactMode: 'weathered-rest',
        contactAoStrength: 0.65,
        splashHeightMeters: 0.22,
        wetnessStrength: 0.9,
        dripStreakStrength: 0.85,
        creviceGrimeStrength: 0.9,
        mossStrength: 0.2,
        groundBounceStrength: 0.44,
        instanceVariationStrength: 1.0,
        albedoMinLin: 0.06,
        roughMin: 0.46,
      },
    }),
    recycleHoodMat: createStructuredDielectricMaterial({
      name: 'koenji_recycle_bin_hood',
      hexA: 0x9b9589,
      hexB: 0xc2bcb0,
      roughLo: 0.46,
      roughHi: 0.78,
      mode: 'vertical-rain',
      freq: 1.3,
      bumpAmp: 0.42,
      envMapIntensity: 0.5,
      coupling: {
        role: 'vertical-dielectric',
        contactMode: 'weathered-rest',
        groundBounceStrength: 0.44,
        instanceVariationStrength: 0.95,
        roughMin: 0.46,
      },
    }),
    recycleStickerMat: createTexturedSignageDielectricMaterial({
      name: 'koenji_recycle_sticker_plaque',
      map: signs.recycleStickerTex,
      roughLo: 0.38,
      roughHi: 0.74,
      bumpAmp: 0.44,
    }),
    benchTimberMat: createStructuredDielectricMaterial({
      name: 'koenji_bench_varnished_timber',
      hexA: 0x6b4627,
      hexB: 0xa67142,
      roughLo: 0.38,
      roughHi: 0.76,
      mode: 'horizontal-plank',
      freq: 2.1,
      bumpAmp: 0.48,
      envMapIntensity: 0.54,
      coupling: {
        role: 'vertical-dielectric',
        contactMode: 'weathered-rest',
        groundBounceStrength: 0.38,
        instanceVariationStrength: 1.2,
      },
    }),
    benchFrameSteelMat: createStructuredDielectricMaterial({
      name: 'koenji_bench_cast_frame_steel',
      hexA: 0x3b4048,
      hexB: 0x565d68,
      roughLo: 0.46,
      roughHi: 0.82,
      mode: 'vertical-rain',
      freq: 1.8,
      bumpAmp: 0.44,
      envMapIntensity: 0.28,
      coupling: {
        role: 'vertical-dielectric',
        contactMode: 'weathered-rest',
        splashHeightMeters: 0.22,
        groundBounceStrength: 0.36,
        instanceVariationStrength: 1.0,
        roughMin: 0.46,
      },
    }),
    darkHardwareSteelMat: createStructuredDielectricMaterial({
      name: 'koenji_dark_hardware_steel',
      hexA: 0x545d6b,
      hexB: 0x788394,
      roughLo: 0.46,
      roughHi: 0.82,
      mode: 'vertical-rain',
      freq: 1.6,
      bumpAmp: 0.48,
      envMapIntensity: 0.24,
      coupling: {
        role: 'vertical-dielectric',
        splashHeightMeters: 0.22,
        groundBounceStrength: 0.32,
        instanceVariationStrength: 1.05,
        roughMin: 0.46,
      },
    }),
    e233RoofPaintMat: createStructuredDielectricMaterial({
      name: 'koenji_e233_roof_insulated_paint',
      hexA: 0x9aa0a8,
      hexB: 0xc2c8d0,
      roughLo: 0.5,
      roughHi: 0.78,
      mode: 'horizontal-plank',
      freq: 1.5,
      bumpAmp: 0.42,
      envMapIntensity: 0.58,
      coupling: {
        role: 'vertical-dielectric',
        contactMode: 'clean-gasket',
        splashHeightMeters: 0.16,
        wetnessStrength: 0.35,
        dripStreakStrength: 0.75,
        creviceGrimeStrength: 0.65,
        mossStrength: 0.0,
        groundBounceStrength: 0.12,
        instanceVariationStrength: 0.85,
        roughMin: 0.48,
      },
    }),
    cabinInteriorMat: createStructuredDielectricMaterial({
      name: 'koenji_e233_cabin_interior',
      hexA: 0x2a2d33,
      hexB: 0x424750,
      roughLo: 0.45,
      roughHi: 0.82,
      mode: 'vertical-rain',
      freq: 1.2,
      bumpAmp: 0.35,
      envMapIntensity: 0.25,
      coupling: { role: 'none' },
    }),
    seatMaroonMat: createStructuredDielectricMaterial({
      name: 'koenji_e233_seat_moquette',
      hexA: 0x4e1e28,
      hexB: 0x78303e,
      roughLo: 0.55,
      roughHi: 0.9,
      mode: 'horizontal-plank',
      freq: 2.4,
      bumpAmp: 0.5,
      envMapIntensity: 0.2,
      coupling: { role: 'none' },
    }),
    ceramicPorcelainMat: createStructuredDielectricMaterial({
      name: 'koenji_ribbed_ceramic_insulator',
      hexA: 0xb6b9bc,
      hexB: 0xd8dcdf,
      roughLo: 0.18,
      roughHi: 0.5,
      mode: 'horizontal-plank',
      freq: 2.5,
      bumpAmp: 0.34,
      envMapIntensity: 0.65,
      coupling: {
        role: 'overhead-steel',
        groundBounceStrength: 0.05,
        instanceVariationStrength: 0.9,
      },
    }),
    umbrellaNavyMat: createStructuredDielectricMaterial({
      name: 'koenji_umbrella_pleated_nylon',
      hexA: 0x242b3b,
      hexB: 0x3b465e,
      roughLo: 0.36,
      roughHi: 0.74,
      mode: 'vertical-rain',
      freq: 2.6,
      bumpAmp: 0.48,
      coupling: {
        role: 'vertical-dielectric',
        splashHeightMeters: 0.22,
        groundBounceStrength: 0.3,
        instanceVariationStrength: 0.7,
      },
    }),

    trainTintedGlassMat: createReflectiveArchitecturalGlassMaterial({
      name: 'koenji_e233_reflective_window_glass',
      tintHex: 0x101a22,
      opacity: 0.52,
      baseRoughness: 0.038,
      pillowAmp: 0.9,
      envMapIntensity: 2.15,
      ssrDepthWrite: true,
    }),
    psdSafetyGlassMat: createReflectiveArchitecturalGlassMaterial({
      name: 'koenji_psd_tempered_gate_glass',
      tintHex: 0x3b525e,
      opacity: 0.36,
      baseRoughness: 0.042,
      pillowAmp: 0.85,
      envMapIntensity: 2.0,
      ssrDepthWrite: true,
    }),
    vendingDisplayGlassMat: createReflectiveArchitecturalGlassMaterial({
      name: 'koenji_vending_showcase_glass',
      tintHex: 0x789eae,
      opacity: 0.18,
      baseRoughness: 0.035,
      pillowAmp: 0.75,
      envMapIntensity: 1.85,
      ssrDepthWrite: false,
    }),

    fluorescentTubeEmissiveMat: createHdrEmissiveFixtureMaterial({
      name: 'koenji_hdr_canopy_fluorescent_tube',
      baseHex: 0xebf7ff,
      emissiveHex: 0xe6f5ff,
      intensity: 4.3,
    }),
    greenStatusLedMat: createHdrEmissiveFixtureMaterial({
      name: 'koenji_psd_green_status_led',
      baseHex: 0x96f7b8,
      emissiveHex: 0x4ae880,
      intensity: 3.4,
    }),
    hangingKoenjiSignMat: createTexturedSignageDielectricMaterial({
      name: 'koenji_hanging_koenji_lightbox_face',
      map: signs.hangingKoenjiSignTex,
      roughLo: 0.28,
      roughHi: 0.62,
      emissiveStrength: 0.94,
      opticalClass: 'emissive',
      bumpAmp: 0.34,
    }),
    boardingMarkerMat: createTexturedSignageDielectricMaterial({
      name: 'koenji_boarding_floor_decal',
      map: signs.boardingMarkerTex,
      roughLo: 0.34,
      roughHi: 0.74,
      bumpAmp: 0.36,
      coupling: { role: 'floor-slab', groundBounceStrength: 0.0 },
    }),
    ledDeparture4Mat: createHdrEmissiveFixtureMaterial({
      name: 'koenji_led_departure_matrix_4',
      map: signs.ledDepartureTex,
      intensity: 2.9,
    }),
    ledDeparture3Mat: createHdrEmissiveFixtureMaterial({
      name: 'koenji_led_departure_matrix_3',
      map: signs.ledTrack3Tex,
      intensity: 2.6,
    }),
    track4PlacardMat: createTexturedSignageDielectricMaterial({
      name: 'koenji_track_4_placard',
      map: signs.track4PlacardTex,
      roughLo: 0.28,
      roughHi: 0.64,
      bumpAmp: 0.3,
    }),
    karaokeBillboardMat: createTexturedSignageDielectricMaterial({
      name: 'koenji_karaoke_billboard',
      map: signs.karaokeSignTex,
      roughLo: 0.28,
      roughHi: 0.66,
      emissiveStrength: 0.14,
      bumpAmp: 0.34,
    }),
    dentalSignMat: createTexturedSignageDielectricMaterial({
      name: 'koenji_dental_clinic_sign',
      map: signs.dentalClinicSignTex,
      roughLo: 0.28,
      roughHi: 0.66,
      bumpAmp: 0.34,
    }),
    verticalClinicSignMat: createTexturedSignageDielectricMaterial({
      name: 'koenji_vertical_clinic_sign',
      map: signs.verticalClinicSignTex,
      roughLo: 0.28,
      roughHi: 0.66,
      emissiveStrength: 0.08,
      bumpAmp: 0.32,
    }),
    junjoArchSignMat: createTexturedSignageDielectricMaterial({
      name: 'koenji_junjo_arch_sign',
      map: signs.junjoArchSignTex,
      roughLo: 0.3,
      roughHi: 0.68,
      bumpAmp: 0.34,
    }),
    tokyoBeigeWallMat: createStructuredDielectricMaterial({
      name: 'koenji_tokyo_concrete_facade',
      hexA: 0x958b7a,
      hexB: 0xc5bba9,
      roughLo: 0.46,
      roughHi: 0.86,
      mode: 'formwork-concrete',
      coursePitchM: 0.9,
      freq: 0.85,
      bumpAmp: 0.64,
      coupling: {
        role: 'vertical-dielectric',
        splashHeightMeters: 0.22,
        groundBounceStrength: 0.02,
        instanceVariationStrength: 1.25,
      },
    }),
    tokyoWarmBrickMat: createStructuredDielectricMaterial({
      name: 'koenji_tokyo_terracotta_tile',
      hexA: 0x846049,
      hexB: 0xb58a6c,
      roughLo: 0.46,
      roughHi: 0.84,
      mode: 'formwork-concrete',
      coursePitchM: 0.45,
      freq: 1.0,
      bumpAmp: 0.66,
      coupling: {
        role: 'vertical-dielectric',
        splashHeightMeters: 0.26,
        wetnessStrength: 0.95,
        creviceGrimeStrength: 1.0,
        groundBounceStrength: 0.06,
        instanceVariationStrength: 1.25,
      },
    }),
    tokyoSlateWallMat: createStructuredDielectricMaterial({
      name: 'koenji_tokyo_midrise_slate',
      hexA: 0x6e7175,
      hexB: 0x9fa3a7,
      roughLo: 0.46,
      roughHi: 0.84,
      mode: 'formwork-concrete',
      coursePitchM: 0.85,
      freq: 0.8,
      bumpAmp: 0.58,
      coupling: {
        role: 'vertical-dielectric',
        splashHeightMeters: 0.22,
        groundBounceStrength: 0.26,
        instanceVariationStrength: 1.25,
      },
    }),
    tokyoHorizonHazeWallMat: createStructuredDielectricMaterial({
      name: 'koenji_tokyo_distant_skyline',
      hexA: 0x8d8272,
      hexB: 0xb8aa96,
      roughLo: 0.48,
      roughHi: 0.86,
      mode: 'formwork-concrete',
      coursePitchM: 1.4,
      freq: 0.55,
      bumpAmp: 0.52,
      coupling: {
        role: 'vertical-dielectric',
        splashHeightMeters: 0.24,
        groundBounceStrength: 0.35,
        instanceVariationStrength: 1.35,
      },
    }),
    tokyoRoofConcreteMat: createStructuredDielectricMaterial({
      name: 'koenji_tokyo_roof_concrete',
      hexA: 0x6e6c67,
      hexB: 0x94918a,
      roughLo: 0.56,
      roughHi: 0.9,
      mode: 'formwork-concrete',
      coursePitchM: 0.9,
      freq: 0.9,
      bumpAmp: 0.62,
      coupling: {
        role: 'vertical-dielectric',
        contactMode: 'weathered-rest',
        groundBounceStrength: 0.16,
        instanceVariationStrength: 1.1,
      },
    }),
    tokyoAwningGreenMat: createStructuredDielectricMaterial({
      name: 'koenji_tokyo_shop_awning_green',
      hexA: 0x1c4a32,
      hexB: 0x2b6e49,
      roughLo: 0.52,
      roughHi: 0.86,
      mode: 'vertical-rain',
      freq: 1.8,
      bumpAmp: 0.44,
      coupling: {
        role: 'vertical-dielectric',
        contactMode: 'weathered-rest',
        groundBounceStrength: 0.24,
        instanceVariationStrength: 0.9,
      },
    }),
    tokyoAsphaltGroundMat: createStructuredDielectricMaterial({
      name: 'koenji_tokyo_asphalt_ground',
      hexA: 0x45413b,
      hexB: 0x625c53,
      roughLo: 0.58,
      roughHi: 0.92,
      mode: 'formwork-concrete',
      coursePitchM: 2.2,
      freq: 0.65,
      bumpAmp: 0.68,
      coupling: {
        role: 'floor-slab',
        contactMode: 'weathered-rest',
        groundBounceStrength: 0.0,
        instanceVariationStrength: 0.45,
      },
    }),
    rooftopHvacMat: createStructuredDielectricMaterial({
      name: 'koenji_rooftop_hvac_steel',
      hexA: 0x868a90,
      hexB: 0xb0b5bc,
      roughLo: 0.42,
      roughHi: 0.78,
      mode: 'horizontal-plank',
      freq: 1.5,
      bumpAmp: 0.48,
      envMapIntensity: 0.34,
      coupling: {
        role: 'vertical-dielectric',
        contactMode: 'weathered-rest',
        groundBounceStrength: 0.22,
        instanceVariationStrength: 0.95,
      },
    }),
    waterTankFrpMat: createStructuredDielectricMaterial({
      name: 'koenji_rooftop_water_tank_frp',
      hexA: 0xb2ad9e,
      hexB: 0xd6d1c4,
      roughLo: 0.36,
      roughHi: 0.74,
      mode: 'horizontal-plank',
      freq: 1.1,
      bumpAmp: 0.38,
      envMapIntensity: 0.48,
      coupling: {
        role: 'vertical-dielectric',
        contactMode: 'weathered-rest',
        groundBounceStrength: 0.26,
        instanceVariationStrength: 0.9,
      },
    }),
    tokyoWindowGridMat: createTexturedSignageDielectricMaterial({
      name: 'koenji_tokyo_window_grid',
      map: signs.tokyoWindowGridTex,
      roughLo: 0.4,
      roughHi: 0.74,
      bumpAmp: 0.46,
      envMapIntensity: 0.75,
    }),
    foliageSprigMat: createDeciduousFoliageSprigMaterial({
      name: 'koenji_zelkova_foliage_sprig',
      leafMap: signs.zelkovaFoliageSprigTex,
    }),
    treeBarkMat: createStructuredDielectricMaterial({
      name: 'koenji_zelkova_tree_bark',
      hexA: 0x4f4236,
      hexB: 0x766452,
      roughLo: 0.54,
      roughHi: 0.92,
      mode: 'vertical-rain',
      freq: 2.4,
      bumpAmp: 0.82,
      coupling: {
        role: 'vertical-dielectric',
        contactMode: 'organic-grow',
        normalBlendHeightMeters: 0.42,
        contactAoStrength: 0.25,
        wetnessStrength: 0.06,
        creviceGrimeStrength: 0.08,
        mossStrength: 0.04,
        dripStreakStrength: 0.1,
        groundBounceStrength: 0.48,
        instanceVariationStrength: 1.0,
      },
    }),
  };
}

function createLawLightweightMaterials(): KoenjiFullMaterialSuite {
  const mk = (
    name: string,
    colorHex: number,
    metalness = 0,
    roughness = 0.7,
    doubleSided = false,
  ): THREE.MeshStandardMaterial =>
    new THREE.MeshStandardMaterial({
      name,
      color: colorHex,
      metalness,
      roughness,
      side: doubleSided ? THREE.DoubleSide : THREE.FrontSide,
    });

  return {
    platformTileMat: mk('koenji_trim_platform_concrete_tile', 0x847e74),
    tactileYellowMat: mk('koenji_trim_tactile_yellow_right', 0xcfa228),
    tactileYellowLeftMat: mk('koenji_trim_tactile_yellow_left', 0xcfa228),
    brushedStainlessMat: mk('koenji_trim_brushed_stainless', 0xd2d7dc, 0.96, 0.26),
    clearcoatTopRailMat: mk('koenji_trim_bullnose_top_rail', 0xe2e8ee, 0.96, 0.14),
    e233RoofPaintMat: mk('koenji_e233_roof_insulated_paint', 0xb2b8c0),
    railSteelMat: mk('koenji_trim_rail_steel', 0xc8ced4, 0.96, 0.32),
    darkCorrugatedRoofMat: mk('koenji_trim_dark_corrugated_canopy', 0x464c54),
    darkCanopySteelMat: mk('koenji_trim_dark_canopy_steel', 0x3e444b),
    weatheredMastSteelMat: mk('koenji_trim_catenary_mast_steel', 0x76807c),
    rubberGasketMat: mk('koenji_trim_epdm_rubber_gasket', 0x26282b),
    ballastMat: mk('koenji_railway_ballast', 0x565048),
    sleeperConcreteMat: mk('koenji_pc_concrete_sleeper', 0x7e7a72),
    concreteCopingMat: mk('koenji_concrete_coping', 0x9e9a92),
    pillarConcreteMat: mk('koenji_pillar_painted_concrete', 0xbdb8aa),
    pillarHazardMat: mk('koenji_pillar_hazard_collar', 0xc4604e),
    pillarVerticalSignMat: mk('koenji_pillar_vertical_sign', 0xd4cfc4),
    chuoOrangeMat: mk('koenji_chuo_vermilion_enamel', 0xc24024),
    jrGreenMat: mk('koenji_jr_east_green_enamel', 0x2d7e45),
    psdCabinetMat: mk('koenji_psd_ivory_cabinet', 0xc2bcb0),
    psdStripeDecalMat: mk('koenji_psd_chuo_stripe_decal', 0xc43c24),
    vendingWhiteMat: mk('koenji_vending_enamel_white', 0xc8c4b8),
    vendingCoffeePosterMat: mk('koenji_vending_coffee_poster', 0x7c2420),
    drinkRedMat: mk('koenji_vending_can_red', 0xd63826),
    drinkGreenMat: mk('koenji_vending_can_green', 0x3ea844),
    drinkBlueMat: mk('koenji_vending_can_blue', 0x2a7cd6),
    drinkGoldMat: mk('koenji_vending_can_gold', 0xdca028),
    recycleCharcoalMat: mk('koenji_recycle_bin_charcoal', 0x34363b),
    recycleHoodMat: mk('koenji_recycle_bin_hood', 0xb6b0a4),
    recycleStickerMat: mk('koenji_recycle_sticker_plaque', 0x2c5c3f),
    benchTimberMat: mk('koenji_bench_varnished_timber', 0x885c36),
    benchFrameSteelMat: mk('koenji_bench_cast_frame_steel', 0x424750),
    darkHardwareSteelMat: mk('koenji_dark_hardware_steel', 0x383a3f),
    cabinInteriorMat: mk('koenji_e233_cabin_interior', 0x32363c),
    seatMaroonMat: mk('koenji_e233_seat_moquette', 0x622632),
    ceramicPorcelainMat: mk('koenji_ribbed_ceramic_insulator', 0xc8cdd1),
    umbrellaNavyMat: mk('koenji_umbrella_pleated_nylon', 0x313a4e),
    trainTintedGlassMat: mk('koenji_e233_reflective_window_glass', 0x142028, 0, 0.04),
    psdSafetyGlassMat: mk('koenji_psd_tempered_gate_glass', 0x48606c, 0, 0.05),
    vendingDisplayGlassMat: mk('koenji_vending_showcase_glass', 0x82a8b8, 0, 0.04),
    fluorescentTubeEmissiveMat: mk('koenji_hdr_canopy_fluorescent_tube', 0xebf7ff),
    greenStatusLedMat: mk('koenji_psd_green_status_led', 0x54e884),
    hangingKoenjiSignMat: mk('koenji_hanging_koenji_lightbox_face', 0xdad5ca),
    boardingMarkerMat: mk('koenji_boarding_floor_decal', 0xa85240),
    ledDeparture4Mat: mk('koenji_led_departure_matrix_4', 0x2c2e30),
    ledDeparture3Mat: mk('koenji_led_departure_matrix_3', 0x2c2e30),
    track4PlacardMat: mk('koenji_track_4_placard', 0xd2cdc2),
    karaokeBillboardMat: mk('koenji_karaoke_billboard', 0xc84b2c),
    dentalSignMat: mk('koenji_dental_clinic_sign', 0xd4d0c7),
    verticalClinicSignMat: mk('koenji_vertical_clinic_sign', 0xd4d0c7),
    junjoArchSignMat: mk('koenji_junjo_arch_sign', 0xcfcac0),
    tokyoBeigeWallMat: mk('koenji_tokyo_concrete_facade', 0xb4aa98),
    tokyoWarmBrickMat: mk('koenji_tokyo_terracotta_tile', 0xa27b61),
    tokyoSlateWallMat: mk('koenji_tokyo_midrise_slate', 0x8d8f91),
    tokyoHorizonHazeWallMat: mk('koenji_tokyo_distant_skyline', 0xa89b88),
    tokyoRoofConcreteMat: mk('koenji_tokyo_roof_concrete', 0x7f7c76),
    tokyoAwningGreenMat: mk('koenji_tokyo_shop_awning_green', 0x245e3d),
    tokyoAsphaltGroundMat: mk('koenji_tokyo_asphalt_ground', 0x524e47),
    rooftopHvacMat: mk('koenji_rooftop_hvac_steel', 0x9ca0a6),
    waterTankFrpMat: mk('koenji_rooftop_water_tank_frp', 0xc7c2b4),
    tokyoWindowGridMat: mk('koenji_tokyo_window_grid', 0xb89a65),
    foliageSprigMat: mk('koenji_zelkova_foliage_sprig', 0x4d6f30, 0, 0.65, true),
    treeBarkMat: mk('koenji_zelkova_tree_bark', 0x58493c),
  };
}

export function buildKoenjiStationGroup(
  prep: PreparedStationKit,
  mats: KoenjiFullMaterialSuite,
): THREE.Group {
  const root = new THREE.Group();
  root.name = 'koenji_golden_photoreal_root';

  // =========================================================================
  // 1. 360-DEGREE RADIAL URBAN GROUND (`urban_tokyo_ground_plane`, max.y = -0.06m)
  //    + RING 1 RAILWAY BALLAST BED (`track_ballast_bed`, max.y = 0.000m)
  // =========================================================================
  addTaggedMesh(root, {
    name: 'urban_tokyo_ground_plane',
    geometry: createWatertightCylinderY(680.0, 680.0, 0.9, 24),
    material: mats.tokyoAsphaltGroundMat,
    pos: [0.0, -0.51, -20.0], // max.y = -0.060m
    attachment: 'ground',
    surfaceRole: 'terrain',
    contactMode: 'weathered-rest',
    skipCouplingField: true,
    skipContactAo: true,
    castShadow: false,
  });

  // Ring 1 crushed-stone track ballast foundation: spans X: [-13.5, +14.5], Z: [-69.0, +23.0], minY = -0.12m (60mm in ground)
  addTaggedMesh(root, {
    name: 'track_ballast_bed',
    geometry: createChamferSolidGeometry(28.0, 0.12, 92.0, 0.025),
    material: mats.ballastMat,
    pos: [0.5, -0.06, -23.0],
    attachment: 'anchor',
    supportParent: 'urban_tokyo_ground_plane',
    surfaceRole: 'ballast',
    contactMode: 'weathered-rest',
    castShadow: false,
  });

  // =========================================================================
  // 2. SUBDIVIDED PLATFORM DECK (`max.y = +1.100m`) + EMBOSSED TACTILE STRIPS
  // =========================================================================
  // 28 x 128 top subdivision so bakeAutoContactOcclusion resolves crisp 0-4cm concave contact seams!
  addTaggedMesh(root, {
    name: 'platform_deck',
    geometry: createSubdividedChamferSlabGeometry(6.24, 1.15, 62.0, 0.025, 28, 128),
    material: mats.platformTileMat,
    pos: [-1.83, 0.525, -20.0], // min.y = -0.050m (50mm in ballast), max.y = +1.100m!
    attachment: 'anchor',
    supportParent: 'track_ballast_bed',
    surfaceRole: 'floor',
    contactMode: 'weathered-rest',
    castShadow: true,
    receiveShadow: true,
  });

  // Right Track 4 Embossed JIS Yellow Tactile Braille Strip (`0.300m` exact width gauge)
  addTaggedMesh(root, {
    name: 'tactile_strip',
    geometry: createSubdividedChamferSlabGeometry(0.3, 0.024, 58.0, 0.006, 2, 116),
    material: mats.tactileYellowMat,
    pos: [0.56, 1.104, -19.5], // min.y = 1.092m (8mm seated rest on platform_deck 1.100m)
    attachment: 'rest',
    supportParent: 'platform_deck',
    contactMode: 'weathered-rest',
    castShadow: false,
    receiveShadow: true,
  });

  // Left Track 3 Embossed JIS Yellow Tactile Braille Strip
  addTaggedMesh(root, {
    name: 'tactile_strip_left',
    geometry: createSubdividedChamferSlabGeometry(0.3, 0.024, 58.0, 0.006, 2, 116),
    material: mats.tactileYellowLeftMat,
    pos: [-4.2, 1.104, -19.5],
    attachment: 'rest',
    supportParent: 'platform_deck',
    contactMode: 'weathered-rest',
    castShadow: false,
    receiveShadow: true,
  });

  // Beveled Commuter Boarding Position Floor Markers (`乗車位置`) along right walkway
  const boardingGeom = createChamferSolidGeometry(0.28, 0.018, 0.42, 0.005, true);
  [1.25, -5.23, -11.71, -18.19, -24.67].forEach((bz, idx) => {
    addTaggedMesh(root, {
      name: `platform_boarding_marker_${idx + 1}`,
      geometry: boardingGeom,
      material: mats.boardingMarkerMat,
      pos: [0.16, 1.102, bz],
      attachment: 'rest',
      supportParent: 'platform_deck',
      contactMode: 'clean-gasket',
      castShadow: false,
      receiveShadow: true,
    });
  });

  // =========================================================================
  // 3. THREE 1.067m NARROW-GAUGE RAILWAY TRACKS (BEVELED RAILS + PC SLEEPERS)
  // =========================================================================
  // In createBeveledRailAlongZGeometry(0.066, 0.145, ...), footHx = 0.033 * 1.38 = 0.04554m.
  // Placing rail centers at trackX +- (0.5335 + 0.04554) = +- 0.57904m gives inner AABB gap = 1.0670m!
  const railOffset = 0.5335 + 0.033 * 1.38;
  const railGeom = createBeveledRailAlongZGeometry(0.066, 0.145, 74.0, 24);
  const sleeperGeom = createChamferSolidGeometry(2.12, 0.16, 0.24, 0.016);

  const tracks: ReadonlyArray<{
    readonly id: string;
    readonly centerX: number;
    readonly isGaugeTrack?: boolean;
  }> = [
    { id: 't4', centerX: 2.85, isGaugeTrack: true },
    { id: 't3', centerX: -6.64 },
    { id: 't5', centerX: 6.45 },
  ];

  for (const tr of tracks) {
    for (let sz = 10.0; sz >= -54.0; sz -= 1.6) {
      addTaggedMesh(root, {
        name: `sleeper_${tr.id}_${Math.round((sz + 60) * 10)}`,
        geometry: sleeperGeom,
        material: mats.sleeperConcreteMat,
        pos: [tr.centerX, 0.045, sz], // min.y = -0.035m (35mm in ballast), max.y = +0.125m
        attachment: 'anchor',
        supportParent: 'track_ballast_bed',
        contactMode: 'weathered-rest',
        castShadow: false,
      });
    }

    addTaggedMesh(root, {
      name: tr.isGaugeTrack ? 'rail_inner_l' : `rail_${tr.id}_l`,
      geometry: railGeom,
      material: mats.railSteelMat,
      pos: [tr.centerX - railOffset, 0.1625, -22.0], // min.y = 0.090m (35mm into sleepers 0.125m), max.y = 0.235m
      attachment: 'anchor',
      surfaceRole: 'track',
      contactMode: 'weathered-rest',
      castShadow: false,
    });
    addTaggedMesh(root, {
      name: tr.isGaugeTrack ? 'rail_inner_r' : `rail_${tr.id}_r`,
      geometry: railGeom,
      material: mats.railSteelMat,
      pos: [tr.centerX + railOffset, 0.1625, -22.0],
      attachment: 'anchor',
      surfaceRole: 'track',
      contactMode: 'weathered-rest',
      castShadow: false,
    });
  }

  // =========================================================================
  // 4. FULL-LENGTH 60.0m JR E233-0 CHUO LINE COMMUTER TRAIN (3 x 20m GLB CARS)
  // =========================================================================
  [1.8, -18.24, -38.28].forEach((cz, idx) => {
    const car = prep.createE233Car(`e233_car_${idx + 1}`);
    car.position.set(-6.64, 0.2, cz); // Wheel treads at Y=0.200m embed 35mm into Track 3 rails (0.235m)!
    root.add(car);
  });

  // =========================================================================
  // 5. 7 REPEATABLE CORRUGATED INDUSTRIAL CANOPY TRUSS BAYS (6.48m spacing)
  // =========================================================================
  KOENJI_CANOPY_BAY_ZS.forEach((bz, idx) => {
    const bay = prep.createCanopyBay({
      prefix: `canopy_bay_${idx + 1}`,
      pillarOffsetX: PILLAR_OFFSET_X,
      cableTrayOffsetX: 0.18,
      colGaugeName: idx === 0 ? 'canopy_col_01' : idx === 1 ? 'canopy_col_02' : undefined,
      beamGaugeName: idx === 0 ? 'canopy_beam_01' : undefined,
      hasVerticalSign: idx <= 3,
    });
    bay.position.set(CANOPY_CENTER_X, 1.096, bz); // Plinth embeds 4mm on platform_deck (1.100m); beam clearance = 3.346m!
    root.add(bay);
  });

  // =========================================================================
  // 6. AUTOMATIC PLATFORM SCREEN DOORS (15 RIGHT BAYS + 12 LEFT BAYS, 1.10m)
  // =========================================================================
  for (let i = 0; i < 15; i++) {
    const pz = 5.07 - i * 3.24; // 10mm clean join across 3.250m bays -> continuous gleaming bullnose rail!
    const psd = prep.createScreenDoorBay({
      prefix: `psd_r_${i + 1}`,
      topCapGaugeName: i === 1 ? 'safety_handrail_top' : undefined,
      withStripeDecal: true,
    });
    psd.position.set(1.12, 1.096, pz);
    root.add(psd);
  }

  for (let i = 0; i < 12; i++) {
    const pz = 1.83 - i * 3.24;
    const psdL = prep.createScreenDoorBay({
      prefix: `psd_l_${i + 1}`,
      withStripeDecal: true,
    });
    psdL.position.set(-4.78, 1.096, pz);
    psdL.rotation.y = Math.PI;
    root.add(psdL);
  }

  // =========================================================================
  // 7. OPERATIONAL HERO PROPS (`jr-props-clean.glb` + LED DEPARTURE MATRIX)
  // =========================================================================
  // 7a. Folded Black Commuter Umbrella leaning against foreground left pillar plinth (`X = -2.66, Z = +3.45`)
  const umbrella = prep.createCleanProp('foldedUmbrella', 'hero_umbrella');
  umbrella.position.set(-2.33, 1.26, 3.55); // Ferrule embeds 8mm on plinth top (1.268m), upper shaft leans 55mm into pillar
  umbrella.rotation.set(0.04, -0.35, 0.08);
  root.add(umbrella);

  // 7b. Hanging Illuminated `JC 07 高円寺 Kōenji` Lightbox suspended by twin slender 110mm Unistrut channels
  //     (revealing the open-web canopy lattice truss behind the sign matching hero-01!)
  addTaggedMesh(root, {
    name: 'lightbox_unistrut_rail_a',
    geometry: createChamferSolidGeometry(0.11, 0.08, 0.56, 0.012),
    material: mats.darkCanopySteelMat,
    pos: [-1.965, 4.48, 1.11], // Z in [0.83, 1.39] -> 60mm in Bay 1 mid-rafter (1.283m) & 60mm in lightbox rod A (0.901m)!
    attachment: 'anchor',
    contactMode: 'clean-gasket',
    castShadow: false,
  });
  addTaggedMesh(root, {
    name: 'lightbox_unistrut_rail_b',
    geometry: createChamferSolidGeometry(0.11, 0.08, 1.08, 0.012),
    material: mats.darkCanopySteelMat,
    pos: [-2.715, 4.48, 1.73], // Z in [1.19, 2.27] -> 60mm in Bay 1 mid-rafter (1.283m) & 60mm in lightbox rod B (2.178m)!
    attachment: 'anchor',
    contactMode: 'clean-gasket',
    castShadow: false,
  });
  const koenjiLightbox = prep.createCleanProp('stationLightbox', 'hero_koenji_lightbox');
  koenjiLightbox.position.set(-2.34, 3.54, 1.54); // Hanger brackets (4.481m) embed 41mm into twin Unistrut rails!
  koenjiLightbox.rotation.y = 1.04;
  root.add(koenjiLightbox);

  // 7c. Foreground Dual-Slot Dome-Hood Recycling Bin (`リサイクル`) + Twin 3D-Can Vending Machines
  const recycleBin1 = prep.createCleanProp('recyclingBin', 'hero_recycle_bin_1');
  recycleBin1.position.set(-2.34, 1.096, -0.18);
  recycleBin1.rotation.y = Math.PI * 0.5; // Dual circular bottle holes face +X walkway
  root.add(recycleBin1);

  // Camera-facing (+Z) green `リサイクル` classification plaque on foreground bin
  addTaggedMesh(root, {
    name: 'hero_recycle_bin_1_front_plaque',
    geometry: createChamferSolidGeometry(0.22, 0.24, 0.036, 0.004, true),
    material: mats.recycleStickerMat,
    pos: [-2.34, 1.54, 0.156], // 29mm anchored relief past bin's +Z face (0.145m)!
    attachment: 'anchor',
    contactMode: 'weathered-rest',
    castShadow: false,
  });

  const vending1 = prep.createCleanProp('vendingMachine', 'hero_vending_1');
  vending1.position.set(-2.3, 1.096, -1.1);
  vending1.rotation.y = Math.PI * 0.5; // 3D illuminated cans face +X walkway; KŌENJI COFFEE poster faces +Z camera!
  root.add(vending1);

  const vending2 = prep.createCleanProp('vendingMachine', 'hero_vending_2');
  vending2.position.set(-2.3, 1.096, -2.18);
  vending2.rotation.y = Math.PI * 0.5;
  root.add(vending2);

  // 7d. Curved-Slat Waiting Benches + Mid-Platform Recycling Bin
  const bench1 = prep.createCleanProp('waitingBench', 'hero_bench_1');
  bench1.position.set(-2.28, 1.096, -5.35);
  bench1.rotation.y = Math.PI * 0.5;
  root.add(bench1);

  const recycleBin2 = prep.createCleanProp('recyclingBin', 'mid_recycle_bin_2');
  recycleBin2.position.set(-2.34, 1.096, -7.15);
  recycleBin2.rotation.y = Math.PI * 0.5;
  root.add(recycleBin2);

  const bench2 = prep.createCleanProp('waitingBench', 'mid_bench_2');
  bench2.position.set(-2.28, 1.096, -12.1);
  bench2.rotation.y = Math.PI * 0.5;
  root.add(bench2);

  // 7e. Transverse Glowing Amber/Green LED Departure Displays (`17:26 高尾 12両 / 17:32 青梅 12両`)
  // Hung directly beneath Bay 3's main steel crossbeam at Z = -9.51m (`min.y = 4.446m`), clear of cable trays & light hoods!
  const addLedBoard = (
    id: string,
    cx: number,
    mat: THREE.Material,
    withTrack4Placard: boolean,
  ): void => {
    addTaggedMesh(root, {
      name: `led_board_${id}_stem_l`,
      geometry: createChamferSolidGeometry(0.055, 0.48, 0.055, 0.01),
      material: mats.darkCanopySteelMat,
      pos: [cx - 0.46, 4.26, -9.51], // top 4.50m embeds 54mm directly into Bay 3 main crossbeam (4.446m)!
      attachment: 'anchor',
      contactMode: 'clean-gasket',
      castShadow: false,
    });
    addTaggedMesh(root, {
      name: `led_board_${id}_stem_r`,
      geometry: createChamferSolidGeometry(0.055, 0.48, 0.055, 0.01),
      material: mats.darkCanopySteelMat,
      pos: [cx + 0.46, 4.26, -9.51],
      attachment: 'anchor',
      contactMode: 'clean-gasket',
      castShadow: false,
    });
    addTaggedMesh(root, {
      name: `led_board_${id}_housing`,
      geometry: createChamferSolidGeometry(1.48, 0.44, 0.16, 0.018),
      material: mats.darkHardwareSteelMat,
      pos: [cx, 3.86, -9.51], // top 4.08m embeds 60mm into stems (4.02m)
      attachment: 'anchor',
      supportParent: `led_board_${id}_stem_l`,
      contactMode: 'clean-gasket',
      castShadow: false,
    });
    addTaggedMesh(root, {
      name: `led_board_${id}_matrix`,
      geometry: createChamferSolidGeometry(1.38, 0.34, 0.032, 0.006, true),
      material: mat,
      pos: [cx, 3.86, -9.426], // 12mm anchored into housing +Z face (-9.43m)
      attachment: 'anchor',
      supportParent: `led_board_${id}_housing`,
      contactMode: 'clean-gasket',
      castShadow: false,
    });
    if (withTrack4Placard) {
      addTaggedMesh(root, {
        name: 'track_4_hanging_placard',
        geometry: createChamferSolidGeometry(0.32, 0.3, 0.036, 0.006, true),
        material: mats.track4PlacardMat,
        pos: [cx + 0.42, 3.51, -9.51], // top 3.66m embeds 20mm into housing bottom (3.64m)
        attachment: 'anchor',
        supportParent: `led_board_${id}_housing`,
        contactMode: 'clean-gasket',
        castShadow: false,
      });
    }
  };
  addLedBoard('track4', -0.78, mats.ledDeparture4Mat, true);
  addLedBoard('track3', -4.18, mats.ledDeparture3Mat, false);

  // Mid-platform stairwell glass windbreak enclosure (`Z = -18.8m`)
  addTaggedMesh(root, {
    name: 'stairwell_windbreak_wainscot',
    geometry: createChamferSolidGeometry(1.68, 0.96, 4.4, 0.022),
    material: mats.psdCabinetMat,
    pos: [-2.25, 1.54, -18.8], // min.y = 1.06m (40mm into platform_deck 1.10m), max.y = 2.02m
    attachment: 'anchor',
    supportParent: 'platform_deck',
    contactMode: 'clean-gasket',
    castShadow: true,
  });
  addTaggedMesh(root, {
    name: 'stairwell_windbreak_roof_frame',
    geometry: createChamferSolidGeometry(1.74, 0.12, 4.46, 0.018),
    material: mats.darkCanopySteelMat,
    pos: [-2.25, 3.24, -18.8],
    attachment: 'anchor',
    contactMode: 'clean-gasket',
    castShadow: false,
  });
  for (const [px, pz, id] of [
    [-3.02, -16.68, 'nw'],
    [-1.48, -16.68, 'ne'],
    [-3.02, -20.92, 'sw'],
    [-1.48, -20.92, 'se'],
  ] as const) {
    addTaggedMesh(root, {
      name: `stairwell_windbreak_post_${id}`,
      geometry: createChamferSolidGeometry(0.08, 1.28, 0.08, 0.012),
      material: mats.brushedStainlessMat,
      pos: [px, 2.6, pz], // [1.96, 3.24] -> 60mm in wainscot (2.02) & 60mm in roof frame (3.18)
      attachment: 'anchor',
      supportParent: 'stairwell_windbreak_wainscot',
      contactMode: 'clean-gasket',
      castShadow: false,
    });
  }
  addTaggedMesh(root, {
    name: 'stairwell_windbreak_front_glass',
    geometry: createChamferSolidGeometry(1.4, 1.18, 0.028, 0.005),
    material: mats.psdSafetyGlassMat,
    pos: [-2.25, 2.59, -16.68],
    attachment: 'anchor',
    supportParent: 'stairwell_windbreak_wainscot',
    contactMode: 'clean-gasket',
    castShadow: false,
  });

  // =========================================================================
  // 8. 5 JR STEEL CATENARY MASTS + POLE TRANSFORMERS + SAGGING OVERHEAD WIRES
  // =========================================================================
  const mastZs = [1.4, -7.8, -17.0, -26.2, -35.4] as const;
  mastZs.forEach((mz, idx) => {
    const mast = prep.createCleanProp('catenaryMast', `catenary_mast_t4_${idx + 1}`);
    mast.position.set(5.05, -0.025, mz); // 25mm anchored in track_ballast_bed
    root.add(mast);
  });

  // 2 Street-side power distribution poles with twin pole transformers against golden sky
  [-2.8, -16.2].forEach((pz, idx) => {
    const utilMast = prep.createCleanProp('catenaryMast', `street_transformer_mast_${idx + 1}`);
    utilMast.position.set(8.05, -0.025, pz);
    root.add(utilMast);
  });

  // Sagging multi-level overhead catenary messenger, contact, and high-voltage feeder cables
  for (let i = 0; i < mastZs.length - 1; i++) {
    const z0 = mastZs[i] - 0.03;
    const z1 = mastZs[i + 1] + 0.03;
    // Messenger cable (`Y = 4.90m`, parabolic sag `0.22m`)
    addTaggedMesh(root, {
      name: `catenary_wire_messenger_${i + 1}`,
      geometry: createSaggingCatenaryWireGeometry([3.32, 4.9, z0], [3.32, 4.9, z1], 0.22, 0.012),
      material: mats.darkHardwareSteelMat,
      pos: [0, 0, 0],
      attachment: 'anchor',
      surfaceRole: 'track',
      contactMode: 'weathered-rest',
      castShadow: false,
    });
    // Contact wire (`Y = 4.46m`, slight tension sag `0.035m` — reaches exact mast Z steady-arm!)
    addTaggedMesh(root, {
      name: `catenary_wire_contact_${i + 1}`,
      geometry: createSaggingCatenaryWireGeometry(
        [3.42, 4.46, mastZs[i] - 0.008],
        [3.42, 4.46, mastZs[i + 1] + 0.008],
        0.035,
        0.011,
      ),
      material: mats.darkHardwareSteelMat,
      pos: [0, 0, 0],
      attachment: 'anchor',
      surfaceRole: 'track',
      contactMode: 'weathered-rest',
      castShadow: false,
    });
    // High-voltage outer feeder line (`X = 4.95m, Y = 5.48m`, sag `0.26m`)
    addTaggedMesh(root, {
      name: `catenary_wire_feeder_${i + 1}`,
      geometry: createSaggingCatenaryWireGeometry([4.95, 5.48, z0], [4.95, 5.48, z1], 0.26, 0.013),
      material: mats.darkHardwareSteelMat,
      pos: [0, 0, 0],
      attachment: 'anchor',
      surfaceRole: 'track',
      contactMode: 'weathered-rest',
      castShadow: false,
    });
  }

  for (const z0 of [-2.8, -16.2]) {
    addTaggedMesh(root, {
      name: `street_distribution_wire_${Math.abs(Math.round(z0))}`,
      geometry: createSaggingCatenaryWireGeometry(
        [7.76, 5.48, z0 - 0.02],
        [7.76, 5.48, z0 - 13.38],
        0.3,
        0.013,
      ),
      material: mats.darkHardwareSteelMat,
      pos: [0, 0, 0],
      attachment: 'anchor',
      surfaceRole: 'track',
      contactMode: 'weathered-rest',
      castShadow: false,
    });
  }
  // Anchor end pole for second street distribution span so its -Z tip at -29.56m is 100% grounded
  const endUtilMast = prep.createCleanProp('catenaryMast', 'street_transformer_mast_3');
  endUtilMast.position.set(8.05, -0.025, -29.6);
  root.add(endUtilMast);

  // =========================================================================
  // 9. 13,050 ALPHA-CUTOUT JAPANESE ZELKOVA STREET TREE LEAVES (`foliage-card`)
  // =========================================================================
  const boughCrownA = createDeciduousFoliageBoughGeometry({
    radiusX: 2.35,
    radiusY: 1.55,
    radiusZ: 2.45,
    sprigCount: 145,
    leafScale: 1.06,
    seed: 301,
  });
  const boughCrownB = createDeciduousFoliageBoughGeometry({
    radiusX: 2.05,
    radiusY: 1.38,
    radiusZ: 2.15,
    sprigCount: 145,
    leafScale: 1.0,
    seed: 607,
  });
  const boughCrownC = createDeciduousFoliageBoughGeometry({
    radiusX: 1.85,
    radiusY: 1.25,
    radiusZ: 1.95,
    sprigCount: 145,
    leafScale: 0.96,
    seed: 919,
  });

  const boughCrownAMinY = -boughCrownA.boundingBox!.min.y;
  const boughCrownBMinY = -boughCrownB.boundingBox!.min.y;
  const boughCrownCMinY = -boughCrownC.boundingBox!.min.y;

  const treeZs = [2.6, -3.6, -9.8, -16.2, -22.8, -29.6] as const;
  treeZs.forEach((tz, idx) => {
    const tx = 10.6 + (idx % 2) * 0.45;
    const trunkName = `zelkova_tree_${idx + 1}_trunk`;
    addTaggedMesh(root, {
      name: trunkName,
      geometry: createWatertightCylinderY(0.24, 0.17, 2.05, 10),
      material: mats.treeBarkMat,
      pos: [tx, 0.975, tz], // min.y = -0.05m (50mm anchored in track_ballast_bed), max.y = 2.00m
      attachment: 'anchor',
      supportParent: 'track_ballast_bed',
      contactMode: 'organic-grow',
      castShadow: false,
    });

    // Two diverging woody primary limbs (60-75mm embed into trunk top 2.00m, tips reach Y = 3.24m)
    const limbLName = `zelkova_tree_${idx + 1}_limb_l`;
    const limbRName = `zelkova_tree_${idx + 1}_limb_r`;
    addTaggedMesh(root, {
      name: limbLName,
      geometry: createWatertightCylinderY(0.11, 0.075, 1.38, 8),
      material: mats.treeBarkMat,
      pos: [tx - 0.34, 2.6, tz + 0.14],
      rot: [0.12, 0, 0.34],
      attachment: 'anchor',
      supportParent: trunkName,
      contactMode: 'organic-grow',
      castShadow: false,
    });
    addTaggedMesh(root, {
      name: limbRName,
      geometry: createWatertightCylinderY(0.105, 0.072, 1.34, 8),
      material: mats.treeBarkMat,
      pos: [tx + 0.33, 2.58, tz - 0.16],
      rot: [-0.14, 0, -0.32],
      attachment: 'anchor',
      supportParent: trunkName,
      contactMode: 'organic-grow',
      castShadow: false,
    });

    // 3 overlapping phyllotactic Zelkova leaf boughs per tree (6 x 3 x 145 x 5 = 13,050 leaves!)
    // Seated at min.y = 3.06..3.10m so crowns frame Y = 3.0..4.9m and reveal Karaoke & Dental signs right above!
    const boughs = [
      { geom: boughCrownA, ox: -0.45, oy: 3.06 + boughCrownAMinY, oz: 0.22, ry: idx * 1.1, host: limbLName },
      { geom: boughCrownB, ox: 0.42, oy: 3.06 + boughCrownBMinY, oz: -0.32, ry: idx * 1.7 + 0.8, host: limbRName },
      { geom: boughCrownC, ox: -0.1, oy: 3.08 + boughCrownCMinY, oz: -0.15, ry: idx * 2.3 + 1.5, host: limbLName },
    ] as const;
    boughs.forEach((b, bIdx) => {
      addTaggedMesh(root, {
        name: `zelkova_tree_${idx + 1}_foliage_${bIdx + 1}`,
        geometry: b.geom,
        material: mats.foliageSprigMat,
        pos: [tx + b.ox, b.oy, tz + b.oz],
        rot: [0, b.ry, 0],
        attachment: 'foliage-card',
        supportParent: b.host,
        contactMode: 'organic-grow',
        castShadow: false,
        receiveShadow: true,
      });
    });
  });

  // =========================================================================
  // 9b. ELEVATED JR OVERPASS CONCOURSE BRIDGE (`jr-overpass-concourse.glb`)
  // =========================================================================
  const overpass = prep.createOverpassConcourse('koenji_overpass');
  overpass.position.set(-0.28, -0.025, -62.6); // Piers [-8.06..-6.90] & [+3.99..+5.15] clear Tracks 3/4/5 cleanly!
  overpass.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    obj.geometry.computeBoundingBox();
    if (obj.geometry.boundingBox && obj.geometry.boundingBox.min.y < 0.05) {
      obj.userData = {
        ...obj.userData,
        attachment: 'anchor',
        supportParent: 'track_ballast_bed',
      };
    }
  });
  root.add(overpass);

  // =========================================================================
  // 10. ROOFED 4-MODULE TOKYO STREET KIT (`jr-tokyo-buildings-kit.glb`) + SIGNAGE
  // =========================================================================
  const placeTokyoBuilding = (
    id:
      | 'building_shopfront_3f'
      | 'building_apartment_4f'
      | 'building_clinic_karaoke_3f'
      | 'building_corner_office_5f',
    prefix: string,
    x: number,
    z: number,
    rotY: number,
    opts?: { readonly skipCoupling?: boolean },
  ): string => {
    const grp = prep.createTokyoBuilding(id, prefix);
    grp.position.set(x, -0.095, z); // 35mm anchored cleanly into urban_tokyo_ground_plane (-0.060m)
    grp.rotation.y = rotY;
    let primaryCoreName = `${prefix}_core`;
    let firstWallFound = false;
    grp.traverse((obj) => {
      if (!(obj instanceof THREE.Mesh)) return;
      obj.geometry.computeBoundingBox();
      const bb = obj.geometry.boundingBox;
      if (bb && bb.min.y < 0.12) {
        obj.userData = {
          ...obj.userData,
          attachment: 'anchor',
          supportParent: 'urban_tokyo_ground_plane',
        };
      }
      if (
        !firstWallFound &&
        (obj.name.includes('stucco') ||
          obj.name.includes('tiled_facade') ||
          obj.name.includes('slate_curtain_wall') ||
          obj.name.includes('concrete_plinth'))
      ) {
        firstWallFound = true;
        primaryCoreName = obj.name;
      }
      if (opts?.skipCoupling) {
        obj.userData = {
          ...obj.userData,
          skipCouplingField: true,
          skipContactAo: true,
        };
      }
    });
    root.add(grp);
    return primaryCoreName;
  };

  // Ring 1 South Commercial Frontage (+X, rotY = -PI/2 so Blender +Z shopfront faces -X toward station!)
  const karaokeCore = placeTokyoBuilding(
    'building_clinic_karaoke_3f',
    'south_karaoke',
    16.8,
    -20.8,
    -Math.PI * 0.5,
  );
  addTaggedMesh(root, {
    name: 'signboard_karaoke_24h',
    geometry: createChamferSolidGeometry(0.12, 1.48, 6.2, 0.02, true),
    material: mats.karaokeBillboardMat,
    pos: [13.02, 7.25, -20.8], // 65mm anchored into facade mullions/stucco without exceeding 100mm embed!
    attachment: 'anchor',
    supportParent: karaokeCore,
    contactMode: 'clean-gasket',
    castShadow: false,
  });

  const dentalCore = placeTokyoBuilding(
    'building_shopfront_3f',
    'south_dental',
    17.4,
    -32.2,
    -Math.PI * 0.5,
  );
  addTaggedMesh(root, {
    name: 'signboard_koenji_dental_horiz',
    geometry: createChamferSolidGeometry(0.12, 1.25, 5.2, 0.02, true),
    material: mats.dentalSignMat,
    pos: [13.82, 6.2, -32.2],
    attachment: 'anchor',
    supportParent: dentalCore,
    contactMode: 'clean-gasket',
    castShadow: false,
  });
  addTaggedMesh(root, {
    name: 'signboard_koenji_dental_vert',
    geometry: createChamferSolidGeometry(0.72, 3.4, 0.22, 0.024, true),
    material: mats.verticalClinicSignMat,
    pos: [13.58, 5.4, -28.25],
    attachment: 'anchor',
    supportParent: dentalCore,
    contactMode: 'clean-gasket',
    castShadow: false,
  });

  const junjoCore = placeTokyoBuilding(
    'building_apartment_4f',
    'south_junjo',
    19.4,
    -46.2,
    -Math.PI * 0.5,
  );
  addTaggedMesh(root, {
    name: 'signboard_junjo_shotengai',
    geometry: createChamferSolidGeometry(0.16, 1.2, 5.0, 0.02, true),
    material: mats.junjoArchSignMat,
    pos: [14.84, 4.75, -46.2],
    attachment: 'anchor',
    supportParent: junjoCore,
    contactMode: 'clean-gasket',
    castShadow: false,
  });

  // Ring 1 South Infill & Tier-2 Office/Apartment Blocks
  placeTokyoBuilding('building_shopfront_3f', 'south_mid_west', 19.6, -7.8, -Math.PI * 0.5);
  placeTokyoBuilding('building_clinic_karaoke_3f', 'south_fg_east', 28.5, 5.5, -Math.PI * 0.5);
  placeTokyoBuilding('building_corner_office_5f', 'south_tier2_1', 35.5, -18.0, -Math.PI * 0.5, {
    skipCoupling: true,
  });
  placeTokyoBuilding('building_apartment_4f', 'south_tier2_2', 35.5, -36.0, -Math.PI * 0.5, {
    skipCoupling: true,
  });
  placeTokyoBuilding('building_corner_office_5f', 'south_tier2_3', 36.0, -56.0, -Math.PI * 0.5, {
    skipCoupling: true,
  });

  // Ring 1 North Street Frontage (-X, rotY = +PI/2 so Blender +Z shopfront faces +X toward station!)
  placeTokyoBuilding('building_apartment_4f', 'north_bld_1', -26.5, 4.0, Math.PI * 0.5);
  placeTokyoBuilding('building_shopfront_3f', 'north_bld_2', -26.0, -10.5, Math.PI * 0.5);
  placeTokyoBuilding('building_clinic_karaoke_3f', 'north_bld_3', -26.5, -24.5, Math.PI * 0.5);
  placeTokyoBuilding('building_apartment_4f', 'north_bld_4', -27.0, -40.0, Math.PI * 0.5);
  placeTokyoBuilding('building_corner_office_5f', 'north_bld_5', -29.0, -58.0, Math.PI * 0.5, {
    skipCoupling: true,
  });
  placeTokyoBuilding('building_corner_office_5f', 'north_bld_6', -28.0, 21.0, Math.PI * 0.5, {
    skipCoupling: true,
  });
  placeTokyoBuilding('building_corner_office_5f', 'north_tier2_1', -44.0, -22.0, Math.PI * 0.5, {
    skipCoupling: true,
  });

  // =========================================================================
  // 11. RING 2 (`50-150m`) VIADUCT +/-Z + 4-SIDED URBAN PERIMETER
  //     + RING 3 (`160-182m`) 360-DEGREE TOKYO SKYLINE HORIZON CLOSURE
  // =========================================================================
  const addViaductSegment = (suffix: string, centerZ: number, lenZ: number): void => {
    const vName = `chuo_viaduct_${suffix}`;
    addTaggedMesh(root, {
      name: vName,
      geometry: createProfiledArchitecturalBlockGeometry(15.6, 1.62, lenZ, 2, 0.12),
      material: mats.concreteCopingMat,
      pos: [-0.5, 0.7, centerZ], // min.y = -0.11m (50mm in urban_tokyo_ground_plane -0.06m), max.y = +1.51m
      attachment: 'anchor',
      supportParent: 'urban_tokyo_ground_plane',
      contactMode: 'weathered-rest',
      skipCouplingField: true,
      skipContactAo: true,
      castShadow: false,
    });
    for (const [side, px] of [
      ['r', 6.8],
      ['l', -7.8],
    ] as const) {
      addTaggedMesh(root, {
        name: `${vName}_parapet_${side}`,
        geometry: createProfiledArchitecturalBlockGeometry(0.45, 0.88, lenZ - 1.5, 2, 0.04),
        material: mats.concreteCopingMat,
        pos: [px, 1.89, centerZ],
        attachment: 'anchor',
        supportParent: vName,
        contactMode: 'weathered-rest',
        skipCouplingField: true,
        skipContactAo: true,
        castShadow: false,
      });
    }
  };
  addViaductSegment('nz', -112.025, 85.95);
  addViaductSegment('pz', 76.525, 106.95);

  // Ring 2 four-sided mid-distance architectural urban fabric (clears oblique_45 [14.5, 13.5, 16.0]!)
  const ring2Blocks: ReadonlyArray<{
    readonly id: string;
    readonly x: number;
    readonly z: number;
    readonly w: number;
    readonly h: number;
    readonly d: number;
    readonly floors: number;
  }> = [
    // -Z Corridor flanks
    { id: 'r2_nz_r1', x: 20.5, z: -80.0, w: 14.0, h: 12.2, d: 18.0, floors: 4 },
    { id: 'r2_nz_r2', x: 40.0, z: -86.0, w: 16.0, h: 14.5, d: 20.0, floors: 5 },
    { id: 'r2_nz_r3', x: 22.0, z: -110.0, w: 15.0, h: 13.2, d: 20.0, floors: 4 },
    { id: 'r2_nz_r4', x: 45.0, z: -116.0, w: 18.0, h: 15.8, d: 22.0, floors: 5 },
    { id: 'r2_nz_l1', x: -21.0, z: -80.0, w: 14.0, h: 12.0, d: 18.0, floors: 4 },
    { id: 'r2_nz_l2', x: -42.0, z: -94.0, w: 17.0, h: 14.4, d: 21.0, floors: 5 },
    { id: 'r2_nz_l3', x: -24.0, z: -114.0, w: 15.0, h: 13.4, d: 20.0, floors: 4 },
    // +Z Behind-camera corridor flanks
    { id: 'r2_pz_r1', x: 22.0, z: 38.0, w: 14.0, h: 11.8, d: 18.0, floors: 4 },
    { id: 'r2_pz_r2', x: 42.0, z: 48.0, w: 16.0, h: 14.0, d: 20.0, floors: 5 },
    { id: 'r2_pz_r3', x: 24.0, z: 76.0, w: 15.0, h: 13.0, d: 22.0, floors: 4 },
    { id: 'r2_pz_r4', x: 26.0, z: 112.0, w: 16.0, h: 13.8, d: 22.0, floors: 4 },
    { id: 'r2_pz_l1', x: -22.0, z: 42.0, w: 14.0, h: 12.0, d: 18.0, floors: 4 },
    { id: 'r2_pz_l2', x: -44.0, z: 54.0, w: 17.0, h: 14.2, d: 21.0, floors: 5 },
    { id: 'r2_pz_l3', x: -24.0, z: 80.0, w: 15.0, h: 13.0, d: 22.0, floors: 4 },
    { id: 'r2_pz_l4', x: -28.0, z: 115.0, w: 16.0, h: 13.6, d: 22.0, floors: 4 },
    // +X & -X outer districts
    { id: 'r2_px_1', x: 64.0, z: 12.0, w: 18.0, h: 14.2, d: 24.0, floors: 5 },
    { id: 'r2_px_2', x: 66.0, z: -28.0, w: 18.0, h: 15.2, d: 24.0, floors: 5 },
    { id: 'r2_px_3', x: 72.0, z: -72.0, w: 20.0, h: 16.0, d: 26.0, floors: 5 },
    { id: 'r2_px_4', x: 68.0, z: 62.0, w: 18.0, h: 14.6, d: 24.0, floors: 5 },
    { id: 'r2_nx_1', x: -64.0, z: 14.0, w: 18.0, h: 13.8, d: 24.0, floors: 4 },
    { id: 'r2_nx_2', x: -66.0, z: -26.0, w: 18.0, h: 14.8, d: 24.0, floors: 5 },
    { id: 'r2_nx_3', x: -72.0, z: -70.0, w: 20.0, h: 15.6, d: 26.0, floors: 5 },
    { id: 'r2_nx_4', x: -68.0, z: 66.0, w: 18.0, h: 14.2, d: 24.0, floors: 5 },
  ];
  for (const mb of ring2Blocks) {
    addTaggedMesh(root, {
      name: `tokyo_mid_horizon_${mb.id}`,
      geometry: createProfiledArchitecturalBlockGeometry(mb.w, mb.h, mb.d, mb.floors, 0.12),
      material: mats.tokyoHorizonHazeWallMat,
      pos: [mb.x, mb.h * 0.5 - 0.11, mb.z],
      attachment: 'anchor',
      supportParent: 'urban_tokyo_ground_plane',
      contactMode: 'weathered-rest',
      skipCouplingField: true,
      skipContactAo: true,
      castShadow: false,
    });
  }

  // Ring 3 (R = 160m & R = 182m) 360-degree continuous staggered golden-haze Tokyo skyline rings
  const ringConfigs: ReadonlyArray<{
    readonly tag: string;
    readonly radius: number;
    readonly count: number;
    readonly offsetPhase: number;
    readonly blockW: number;
    readonly blockD: number;
  }> = [
    { tag: 'skyline_inner', radius: 160.0, count: 24, offsetPhase: 0.0, blockW: 28.0, blockD: 16.0 },
    { tag: 'skyline_outer', radius: 182.0, count: 24, offsetPhase: 0.5, blockW: 30.0, blockD: 16.0 },
  ];
  for (const rc of ringConfigs) {
    for (let i = 0; i < rc.count; i++) {
      const theta = ((i + rc.offsetPhase) / rc.count) * Math.PI * 2;
      const cx = Math.cos(theta) * rc.radius;
      const cz = -20.0 + Math.sin(theta) * rc.radius;
      // Preserve lower viaduct vanishing corridor straight north (-Z) and south (+Z) for open golden sky
      const onViaductAxis = Math.abs(Math.cos(theta)) < 0.14;
      const hy = onViaductAxis
        ? 12.6 + (i % 2) * 1.2
        : 13.4 + ((i * 7 + (rc.tag === 'skyline_outer' ? 3 : 0)) % 9) * 1.05;
      addTaggedMesh(root, {
        name: `tokyo_${rc.tag}_${i + 1}`,
        geometry: createProfiledArchitecturalBlockGeometry(
          rc.blockW,
          hy,
          rc.blockD,
          Math.max(2, Math.round(hy / 3.2)),
          0.14,
        ),
        material: mats.tokyoHorizonHazeWallMat,
        pos: [cx, hy * 0.5 - 0.11, cz],
        rot: [0, -theta + Math.PI * 0.5, 0],
        attachment: 'anchor',
        supportParent: 'urban_tokyo_ground_plane',
        contactMode: 'weathered-rest',
        skipCouplingField: true,
        skipContactAo: true,
        castShadow: false,
      });
    }
  }

  root.updateMatrixWorld(true);
  return root;
}

export async function buildLawScene(_datum: DatumSpec): Promise<THREE.Object3D> {
  const kit = await loadStationKit({ upgradeNodeMaterials: false });
  const mats = createLawLightweightMaterials();
  const prep = createPreparedStationKit(kit, mats);
  return buildKoenjiStationGroup(prep, mats);
}

function normalizeModularFamilyKey(meshName: string): string {
  const withoutPrimChunk = meshName.replace(/__p\d+_\d+$/i, '');
  const normSeg = (seg: string): string =>
    seg
      .replace(/(?:[-_]+p\d+_\d+)$/i, '')
      .replace(
        /(?:(?:[-_.]+(?:bay|inst|idx|copy|clone|part)[-_#]*\d+)|(?:[-_.]+[rlnp]\d+)|(?:[-_.]+#?\d+)|(?:#\d+))+$/i,
        '',
      )
      .replace(/[-_#.]+$/, '');
  if (withoutPrimChunk.includes('__')) {
    return withoutPrimChunk
      .split('__')
      .filter(Boolean)
      .map(normSeg)
      .filter(Boolean)
      .join('__');
  }
  return normSeg(withoutPrimChunk);
}

function hashStringSeed(str: string, salt: number): number {
  const words = new Uint32Array(Math.min(16, str.length) + 1);
  for (let i = 0; i < Math.min(16, str.length); i++) {
    words[i] = str.charCodeAt(i);
  }
  words[words.length - 1] = salt >>> 0;
  return (fnv1a32(words, words.length) >>> 0) / 4294967295;
}

/**
 * Deterministically assign low-discrepancy quasi-random `aInstanceVar` (`[weathering, warmth, roughnessOffset, phaseSeed]`)
 * across every individual mesh instance within repeated modular families (`psd_r__*`, `canopy__*`, `e233_car_*`,
 * `tokyo_mid_horizon_*`, `tokyo_skyline_row_*`, `bld_*`, benches, sleepers) so no modular family ever reads as cloned copies.
 */
function bakeDeterministicModularInstanceVariation(root: THREE.Object3D): number {
  const t0 = performance.now();
  // First shallow-clone shared BufferGeometries via Q1 runtime helper
  bakeInstanceVariationAttribute(root);

  interface MemberEntry {
    readonly mesh: THREE.Mesh;
    readonly cx: number;
    readonly cy: number;
    readonly cz: number;
  }

  const byFamily = new Map<string, MemberEntry[]>();
  const tmpCenter = new THREE.Vector3();

  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh) || (obj as THREE.InstancedMesh).isInstancedMesh) return;
    if (!obj.visible || !obj.geometry?.getAttribute('position')) return;
    if (!obj.geometry.boundingBox) obj.geometry.computeBoundingBox();
    obj.geometry.boundingBox!.getCenter(tmpCenter).applyMatrix4(obj.matrixWorld);
    const key = normalizeModularFamilyKey(obj.name || 'mesh');
    let list = byFamily.get(key);
    if (!list) {
      list = [];
      byFamily.set(key, list);
    }
    list.push({
      mesh: obj,
      cx: tmpCenter.x,
      cy: tmpCenter.y,
      cz: tmpCenter.z,
    });
  });

  const fract01 = (v: number): number => v - Math.floor(v);

  for (const [familyKey, members] of byFamily.entries()) {
    // Near-to-far (-Z descending, then X, then Y) ordering puts visible corridor instances on consecutive Weyl indices
    members.sort((a, b) => b.cz - a.cz || a.cx - b.cx || a.cy - b.cy || a.mesh.name.localeCompare(b.mesh.name));
    const h0 = hashStringSeed(familyKey, 0x13a7f1);
    const h1 = hashStringSeed(familyKey, 0x59c2b3);
    const h2 = hashStringSeed(familyKey, 0x9e3779);
    const h3 = hashStringSeed(familyKey, 0xd1b54a);

    for (let idx = 0; idx < members.length; idx++) {
      const m = members[idx].mesh;
      const u0 = fract01(h0 + idx * 0.61803398875);
      const u1 = fract01(h1 + idx * 0.75487766625);
      const u2 = fract01(h2 + idx * 0.56984029099);
      const u3 = fract01(h3 + idx * 0.38196601125);

      const weathering = 0.08 + u0 * 0.86;
      const warmth = u1 * 2.0 - 1.0;
      const roughnessOffset = u2 * 2.0 - 1.0;
      const phaseSeed = u3;
      m.userData.instanceVar = [weathering, warmth, roughnessOffset, phaseSeed];

      const vCount = m.geometry.getAttribute('position').count;
      let attr = m.geometry.getAttribute('aInstanceVar') as THREE.BufferAttribute | undefined;
      let arr: Float32Array;
      if (!attr || attr.count !== vCount) {
        arr = new Float32Array(vCount * 4);
        attr = new THREE.Float32BufferAttribute(arr, 4);
        m.geometry.setAttribute('aInstanceVar', attr);
      } else {
        arr = attr.array as Float32Array;
      }
      for (let v = 0; v < vCount; v++) {
        const o = v * 4;
        arr[o] = weathering;
        arr[o + 1] = warmth;
        arr[o + 2] = roughnessOffset;
        arr[o + 3] = phaseSeed;
      }
      attr.needsUpdate = true;
    }
  }

  return Math.round((performance.now() - t0) * 100) / 100;
}

function bindKoenjiMaterialSuiteToCouplingField(
  mats: KoenjiFullMaterialSuite,
  field: WorldCouplingFieldHandle,
  bounceActivityNode: Node<'float'>,
): void {
  const seen = new Set<THREE.Material>();
  for (const mat of Object.values(mats) as THREE.Material[]) {
    if (!mat || seen.has(mat)) continue;
    seen.add(mat);
    if (mat instanceof MeshStandardNodeMaterial || mat instanceof MeshPhysicalNodeMaterial) {
      bindMaterialToStationCouplingField(mat, field, bounceActivityNode);
    }
  }
}

export interface KoenjiBuiltScene extends BuiltLensScene {
  readonly lighting: KoenjiLightingRig;
  readonly kit: StationKitBundle;
  readonly couplingField: WorldCouplingFieldHandle;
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
  readonly toneMappingExposure: number;
  readonly dispose: () => void;
}

export async function buildLensScene(
  datum: DatumSpec,
  ctx?: { readonly renderer?: WebGPURenderer },
): Promise<KoenjiBuiltScene> {
  const scene = new THREE.Scene();
  scene.name = 'koenji_golden_photoreal_scene';

  const kit = await loadStationKit({ upgradeNodeMaterials: false });
  const mats = createKoenjiPhotorealMaterials(kit.trimTextures);
  const prep = createPreparedStationKit(kit, mats);
  const root = buildKoenjiStationGroup(prep, mats);
  scene.add(root);

  // 1. Camera-invariant 2-pass 3D world-space contact seam refinement & occlusion bake:
  // Pass 1 refines primary architectural surfaces against their direct seam partners (`~1.2M` tris instead of `9.5M`);
  // Pass 2 evaluates exact 3D OBB contact occlusion across 100% of solid scene meshes.
  root.updateMatrixWorld(true);
  const PRIMARY_SEAM_SURFACE_RE =
    /(?:psd_cabinet_housings|psd_chuo_warning_stripes|psd_floor_guide_track|psd_bullnose_stainless_top_cap|safety_handrail_top|e233_roof_cantrail_shell|e233_cantrail_rain_gutter|e233_chuo_orange_stripes|recycling_bin_body|recycling_bin_plaque|front_plaque|vending_steel_cabinet|vending_base_and_console|canopy_ibeam_rafters|canopy_main_crossbeam|canopy_corrugated_roof_deck|clinic3f_stucco_body|clinic3f_terracotta_bands|clinic3f_mullions_downspout_armature__p(?:0|14|21|26)_|clinic3f_roof_deck|signboard_|platform_deck)/;
  bakeAutoContactOcclusion(root, {
    radius: 0.115,
    seamRadius: 0.052,
    junctionStrength: 0.9,
    minOcclusion: 0.22,
    embedTolerance: 0.048,
    writeVertexColor: false,
    wireMaterialAoNode: false,
    refineContactSeams: true,
    maxSeamEdgeMeters: 0.072,
    seamProximityMeters: 0.12,
    shouldIncludeMesh: (m) => PRIMARY_SEAM_SURFACE_RE.test(m.name),
  });
  bakeAutoContactOcclusion(root, {
    radius: 0.115,
    seamRadius: 0.052,
    junctionStrength: 0.9,
    minOcclusion: 0.22,
    embedTolerance: 0.048,
    writeVertexColor: false,
    wireMaterialAoNode: false,
    refineContactSeams: false,
  });

  // 2. Deterministic quasi-random modular instance variation (`aInstanceVar`) preventing cloned prefabs
  bakeDeterministicModularInstanceVariation(root);

  // 3. HDR Golden-Hour Optical Lighting Stack (`PhysicalSkyPMREM` + directional sun & sky bounce)
  const lighting = attachKoenjiGoldenLighting(scene, datum, ctx?.renderer);

  // 4. Q1 `WorldCouplingField v2` (`256x256` XZ Ring 1 high-density coupling field)
  const bounceActivityUniform = uniform(1.0);
  const couplingField = buildWorldCouplingField(scene, {
    resolution: 256,
    bakeInstanceVariation: false,
    shouldSkipMesh: (m) => Boolean(m.userData.skipCouplingField),
  });
  bindKoenjiMaterialSuiteToCouplingField(mats, couplingField, bounceActivityUniform);

  // Cache CouplingPostStack per camera so verify-lens.ts warmup, beauty, and +90deg relight reuse the pipeline
  const postByCamera = new Map<THREE.Camera, AdaptivePostStackHandle & { dispose?: () => void }>();
  const renderBeauty = (
    renderer: WebGPURenderer,
    targetScene: THREE.Scene,
    camera: THREE.Camera,
  ): void => {
    let post = postByCamera.get(camera);
    if (!post) {
      post = createKoenjiGoldenPost(renderer, targetScene, camera, { enabled: true });
      postByCamera.set(camera, post);
    }
    post.render();
  };

  const syncRelight = (az: number, el: number): void => {
    lighting.setSunAzimuthDeg(az, el);
    const elRad = (Math.max(2, el) * Math.PI) / 180;
    bounceActivityUniform.value = THREE.MathUtils.clamp(Math.sin(elRad) / Math.sin((19 * Math.PI) / 180), 0.35, 1.35);
  };

  scene.updateMatrixWorld(true);

  return {
    scene,
    root,
    datum,
    lighting,
    kit,
    couplingField,
    toneMappingExposure: 1.0,
    setSunAzimuthDeg: (az: number) => syncRelight(az, datum.sun.elevationDeg),
    onRelight: (az: number, el: number) => syncRelight(az, el),
    renderBeauty,
    dispose(): void {
      for (const p of postByCamera.values()) {
        p.dispose?.();
      }
      postByCamera.clear();
      couplingField.dispose();
      lighting.dispose();
      kit.dispose();
    },
  };
}

export default buildLensScene;
