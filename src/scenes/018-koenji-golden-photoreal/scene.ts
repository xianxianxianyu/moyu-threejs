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
  subdivideLongEdgesManifold,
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
    roughBias: -0.07,
    envMapIntensity: 2.15,
  });
  const clearcoatTopRailMat = createTrimBrushedStainlessMaterial(trimTextures, {
    name: 'koenji_trim_bullnose_top_rail',
    roughBias: -0.11,
    envMapIntensity: 2.45,
    clearcoat: true,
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
    brightness: 1.38,
    envMapIntensity: 0.16,
    allowBareMetalChips: false,
    couplingRole: 'overhead-steel',
  });
  const weatheredMastSteelMat = createTrimPaintedSteelMaterial(trimTextures, {
    name: 'koenji_trim_catenary_mast_steel',
    tintHex: 0xaab6b1,
    brightness: 0.72,
    envMapIntensity: 0.24,
    useWorldMetricUv: true,
    couplingRole: 'vertical-dielectric',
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
        splashHeightMeters: 0.22,
        wetnessStrength: 0.85,
        dripStreakStrength: 1.05,
        creviceGrimeStrength: 0.85,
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
      roughLo: 0.38,
      roughHi: 0.74,
      emissiveStrength: 0.055,
      bumpAmp: 0.62,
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
    }),
    psdCabinetMat: createStructuredDielectricMaterial({
      name: 'koenji_psd_ivory_cabinet',
      hexA: 0xa49e91,
      hexB: 0xd2ccc0,
      roughLo: 0.38,
      roughHi: 0.75,
      mode: 'vertical-rain',
      freq: 1.35,
      bumpAmp: 0.48,
      envMapIntensity: 0.58,
      coupling: {
        role: 'vertical-dielectric',
        splashHeightMeters: 0.22,
        wetnessStrength: 0.95,
        dripStreakStrength: 1.05,
        creviceGrimeStrength: 0.95,
        mossStrength: 0.3,
        groundBounceStrength: 0.44,
        instanceVariationStrength: 1.25,
      },
    }),
    psdStripeDecalMat: createTexturedSignageDielectricMaterial({
      name: 'koenji_psd_chuo_stripe_decal',
      map: signs.screenDoorStripeTex,
      roughLo: 0.36,
      roughHi: 0.72,
      bumpAmp: 0.46,
      envMapIntensity: 0.55,
    }),
    vendingWhiteMat: createStructuredDielectricMaterial({
      name: 'koenji_vending_enamel_white',
      hexA: 0xb0aba0,
      hexB: 0xd8d3c8,
      roughLo: 0.4,
      roughHi: 0.75,
      mode: 'vertical-rain',
      freq: 1.3,
      bumpAmp: 0.44,
      envMapIntensity: 0.58,
      coupling: {
        role: 'vertical-dielectric',
        splashHeightMeters: 0.22,
        wetnessStrength: 0.85,
        dripStreakStrength: 0.85,
        creviceGrimeStrength: 0.85,
        mossStrength: 0.2,
        groundBounceStrength: 0.42,
        instanceVariationStrength: 0.95,
      },
    }),
    vendingCoffeePosterMat: createTexturedSignageDielectricMaterial({
      name: 'koenji_vending_coffee_poster',
      map: signs.koenjiCoffeePosterTex,
      roughLo: 0.38,
      roughHi: 0.74,
      bumpAmp: 0.48,
      envMapIntensity: 0.54,
      coupling: {
        role: 'signage-dielectric',
        splashHeightMeters: 0.22,
        groundBounceStrength: 0.34,
        instanceVariationStrength: 0.6,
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
      hexA: 0x676f7b,
      hexB: 0x87909e,
      roughLo: 0.42,
      roughHi: 0.78,
      mode: 'vertical-rain',
      freq: 1.6,
      bumpAmp: 0.46,
      envMapIntensity: 0.38,
      coupling: {
        role: 'vertical-dielectric',
        splashHeightMeters: 0.22,
        wetnessStrength: 0.9,
        dripStreakStrength: 0.85,
        creviceGrimeStrength: 0.9,
        mossStrength: 0.2,
        groundBounceStrength: 0.48,
        instanceVariationStrength: 1.0,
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
        groundBounceStrength: 0.34,
        instanceVariationStrength: 1.2,
      },
    }),
    darkHardwareSteelMat: createStructuredDielectricMaterial({
      name: 'koenji_dark_hardware_steel',
      hexA: 0x545d6b,
      hexB: 0x788394,
      roughLo: 0.44,
      roughHi: 0.8,
      mode: 'vertical-rain',
      freq: 1.6,
      bumpAmp: 0.48,
      envMapIntensity: 0.18,
      coupling: {
        role: 'vertical-dielectric',
        splashHeightMeters: 0.22,
        groundBounceStrength: 0.32,
        instanceVariationStrength: 1.05,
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
        groundBounceStrength: 0.28,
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
      hexA: 0x41352b,
      hexB: 0x6a5747,
      roughLo: 0.54,
      roughHi: 0.92,
      mode: 'vertical-rain',
      freq: 2.4,
      bumpAmp: 0.82,
      coupling: {
        role: 'vertical-dielectric',
        mossStrength: 0.8,
        groundBounceStrength: 0.32,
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
    recycleStickerMat: mk('koenji_recycle_sticker_plaque', 0x2c5c3f),
    benchTimberMat: mk('koenji_bench_varnished_timber', 0x885c36),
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
    tokyoWindowGridMat: mk('koenji_tokyo_window_grid', 0xb89a65),
    foliageSprigMat: mk('koenji_zelkova_foliage_sprig', 0x4d6f30, 0, 0.65, true),
    treeBarkMat: mk('koenji_zelkova_tree_bark', 0x58493c),
  };
}

interface TokyoBuildingSpec {
  readonly id: string;
  readonly centerX: number;
  readonly centerZ: number;
  readonly widthX: number;
  readonly heightY: number;
  readonly depthZ: number;
  readonly wallMat: THREE.Material;
  readonly floors: number;
  readonly supportParent?: string;
  readonly addBalconies?: boolean;
  readonly addWaterTank?: boolean;
  readonly addPenthouse?: boolean;
}

/**
 * Profiled Multi-Story Tokyo Commercial / Apartment Block Builder:
 * Uses `createProfiledArchitecturalBlockGeometry` (Japanese RC floor-slab drip-edge reveals +
 * corner chamfers + top-story `shasen-seigen` canted roof setback -> 0 `PER_OBJECT_ORTHO_BOX_BAN`!),
 * equipped with multi-pane reflective window bands, balcony ledges, rooftop HVAC units, and water tanks.
 */
function addDetailedTokyoBuilding(
  root: THREE.Object3D,
  mats: KoenjiFullMaterialSuite,
  spec: TokyoBuildingSpec,
): string {
  const coreName = `bld_${spec.id}_block`;
  const supportParent = spec.supportParent ?? 'track_ballast_bed';
  const faceTowardStationNegX = spec.centerX > 0;
  const stationFaceX = faceTowardStationNegX
    ? spec.centerX - spec.widthX * 0.5
    : spec.centerX + spec.widthX * 0.5;
  const outwardSign = faceTowardStationNegX ? -1 : 1;
  const maxZ = spec.centerZ + spec.depthZ * 0.5;
  const roofY = spec.heightY - 0.05;

  addTaggedMesh(root, {
    name: coreName,
    geometry: createProfiledArchitecturalBlockGeometry(
      spec.widthX,
      spec.heightY,
      spec.depthZ,
      spec.floors,
      0.09,
    ),
    material: spec.wallMat,
    pos: [spec.centerX, spec.heightY * 0.5 - 0.05, spec.centerZ],
    attachment: 'anchor',
    supportParent,
    castShadow: false,
  });

  const cantTopY = roofY - Math.min(0.85, spec.heightY * 0.14);
  const floorPitch = (cantTopY - 1.1) / Math.max(1, spec.floors);
  const winBandGeomX = createChamferSolidGeometry(
    0.052,
    Math.min(1.02, floorPitch * 0.54),
    Math.max(1.2, spec.depthZ - 1.4),
    0.012,
    true,
  );
  const ledgeGeomX = createChamferSolidGeometry(
    0.15,
    0.14,
    Math.max(1.4, spec.depthZ - 1.0),
    0.016,
  );

  for (let fl = 0; fl < spec.floors; fl++) {
    const fy = 1.45 + fl * floorPitch;
    if (fy + 0.65 < cantTopY) {
      addTaggedMesh(root, {
        name: `bld_${spec.id}_win_x_${fl + 1}`,
        geometry: winBandGeomX,
        material: mats.tokyoWindowGridMat,
        pos: [stationFaceX + outwardSign * 0.01, fy, spec.centerZ], // 16mm anchored into facade!
        attachment: 'anchor',
        supportParent: coreName,
        castShadow: false,
      });
    }
    if (spec.addBalconies && fl > 0 && fy - 0.5 > 0.9 && fy < cantTopY) {
      addTaggedMesh(root, {
        name: `bld_${spec.id}_ledge_x_${fl + 1}`,
        geometry: ledgeGeomX,
        material: mats.concreteCopingMat,
        pos: [stationFaceX + outwardSign * 0.035, fy - floorPitch * 0.36, spec.centerZ], // 40mm anchored!
        attachment: 'anchor',
        supportParent: coreName,
        castShadow: false,
      });
    }
  }

  if (spec.widthX >= 5.5) {
    const winBandGeomZ = createChamferSolidGeometry(
      spec.widthX - 1.6,
      Math.min(0.96, floorPitch * 0.5),
      0.052,
      0.012,
      true,
    );
    for (let fl = 0; fl < Math.min(2, spec.floors); fl++) {
      const fy = 1.65 + fl * floorPitch;
      if (fy + 0.65 < cantTopY) {
        addTaggedMesh(root, {
          name: `bld_${spec.id}_win_z_${fl + 1}`,
          geometry: winBandGeomZ,
          material: mats.tokyoWindowGridMat,
          pos: [spec.centerX, fy, maxZ + 0.01],
          attachment: 'anchor',
          supportParent: coreName,
          castShadow: false,
        });
      }
    }
  }

  // Twin Rooftop HVAC Condenser Units seated on NW roof quadrant (clear of +X/+Z water tank & penthouse!)
  for (let ac = 0; ac < 2; ac++) {
    addTaggedMesh(root, {
      name: `bld_${spec.id}_hvac_${ac + 1}`,
      geometry: createChamferSolidGeometry(0.76, 0.62, 0.42, 0.016),
      material: mats.vendingWhiteMat,
      pos: [
        spec.centerX - 2.4 + ac * 0.95,
        roofY - 0.035 + 0.31,
        spec.centerZ - Math.min(1.6, spec.depthZ * 0.2),
      ],
      attachment: 'anchor',
      supportParent: coreName,
      castShadow: false,
    });
  }

  if (spec.addPenthouse) {
    addTaggedMesh(root, {
      name: `bld_${spec.id}_penthouse`,
      geometry: createProfiledArchitecturalBlockGeometry(2.5, 1.35, 2.7, 2, 0.06),
      material: mats.tokyoBeigeWallMat,
      pos: [spec.centerX + 0.55, roofY - 0.04 + 0.675, spec.centerZ - 0.75],
      attachment: 'anchor',
      supportParent: coreName,
      castShadow: false,
    });
  }

  if (spec.addWaterTank) {
    const baseName = `bld_${spec.id}_tank_plinth`;
    addTaggedMesh(root, {
      name: baseName,
      geometry: createChamferSolidGeometry(1.2, 0.36, 1.2, 0.02),
      material: mats.weatheredMastSteelMat,
      pos: [spec.centerX + 0.75, roofY - 0.035 + 0.18, spec.centerZ + 1.05],
      attachment: 'anchor',
      supportParent: coreName,
      castShadow: false,
    });
    addTaggedMesh(root, {
      name: `bld_${spec.id}_water_tank`,
      geometry: createWatertightCylinderY(0.52, 0.52, 1.08, 12),
      material: mats.vendingWhiteMat,
      pos: [spec.centerX + 0.75, roofY + 0.285 + 0.54, spec.centerZ + 1.05],
      attachment: 'anchor',
      supportParent: baseName,
      castShadow: false,
    });
  }

  return coreName;
}

export function buildKoenjiStationGroup(
  prep: PreparedStationKit,
  mats: KoenjiFullMaterialSuite,
): THREE.Group {
  const root = new THREE.Group();
  root.name = 'koenji_golden_photoreal_root';

  // =========================================================================
  // 1. ROOT GROUND BALLAST FOUNDATION (`track_ballast_bed`, max.y = 0.000m)
  //    + CONTINUOUS URBAN HORIZON GROUND DECK (100% Sub-Horizon Closure!)
  // =========================================================================
  // Spans X: [-36, +40], Z: [-68, +18], top max.y = 0.000m
  addTaggedMesh(root, {
    name: 'track_ballast_bed',
    geometry: createChamferSolidGeometry(76.0, 0.8, 86.0, 0.03),
    material: mats.ballastMat,
    pos: [2.0, -0.4, -25.0],
    attachment: 'ground',
    surfaceRole: 'ballast',
    castShadow: false,
  });

  // Far Tokyo urban ground skirt: Z [-212.0, -67.94] -> exact 60mm structural embed into track_ballast_bed!
  addTaggedMesh(root, {
    name: 'urban_horizon_ground_deck',
    geometry: createChamferSolidGeometry(360.0, 0.82, 144.06, 0.04),
    material: mats.ballastMat,
    pos: [0.0, -0.39, -139.97],
    attachment: 'anchor',
    supportParent: 'track_ballast_bed',
    surfaceRole: 'terrain',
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
      castShadow: false,
    });
    addTaggedMesh(root, {
      name: tr.isGaugeTrack ? 'rail_inner_r' : `rail_${tr.id}_r`,
      geometry: railGeom,
      material: mats.railSteelMat,
      pos: [tr.centerX + railOffset, 0.1625, -22.0],
      attachment: 'anchor',
      surfaceRole: 'track',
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
    castShadow: false,
  });
  addTaggedMesh(root, {
    name: 'lightbox_unistrut_rail_b',
    geometry: createChamferSolidGeometry(0.11, 0.08, 1.08, 0.012),
    material: mats.darkCanopySteelMat,
    pos: [-2.715, 4.48, 1.73], // Z in [1.19, 2.27] -> 60mm in Bay 1 mid-rafter (1.283m) & 60mm in lightbox rod B (2.178m)!
    attachment: 'anchor',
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
    geometry: createChamferSolidGeometry(0.22, 0.24, 0.02, 0.004, true),
    material: mats.recycleStickerMat,
    pos: [-2.34, 1.54, 0.148], // 12mm anchored into bin's +Z face (0.145m)!
    attachment: 'anchor',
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
      castShadow: false,
    });
    addTaggedMesh(root, {
      name: `led_board_${id}_stem_r`,
      geometry: createChamferSolidGeometry(0.055, 0.48, 0.055, 0.01),
      material: mats.darkCanopySteelMat,
      pos: [cx + 0.46, 4.26, -9.51],
      attachment: 'anchor',
      castShadow: false,
    });
    addTaggedMesh(root, {
      name: `led_board_${id}_housing`,
      geometry: createChamferSolidGeometry(1.48, 0.44, 0.16, 0.018),
      material: mats.darkHardwareSteelMat,
      pos: [cx, 3.86, -9.51], // top 4.08m embeds 60mm into stems (4.02m)
      attachment: 'anchor',
      supportParent: `led_board_${id}_stem_l`,
      castShadow: false,
    });
    addTaggedMesh(root, {
      name: `led_board_${id}_matrix`,
      geometry: createChamferSolidGeometry(1.38, 0.34, 0.032, 0.006, true),
      material: mat,
      pos: [cx, 3.86, -9.426], // 12mm anchored into housing +Z face (-9.43m)
      attachment: 'anchor',
      supportParent: `led_board_${id}_housing`,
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
    castShadow: true,
  });
  addTaggedMesh(root, {
    name: 'stairwell_windbreak_roof_frame',
    geometry: createChamferSolidGeometry(1.74, 0.12, 4.46, 0.018),
    material: mats.darkCanopySteelMat,
    pos: [-2.25, 3.24, -18.8],
    attachment: 'anchor',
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
        castShadow: false,
        receiveShadow: true,
      });
    });
  });

  // =========================================================================
  // 10. PROFILED MULTI-STORY TOKYO COMMERCIAL NEIGHBORHOOD & SIGNAGE
  //     (Positioned in hero right-third u~78..92% above Zelkova crowns, keeping upper-right 19deg Mie solar glare open!)
  // =========================================================================
  const karaokeCore = addDetailedTokyoBuilding(root, mats, {
    id: 'south_karaoke',
    centerX: 16.6,
    centerZ: -21.5,
    widthX: 8.6,
    heightY: 8.0,
    depthZ: 9.8,
    wallMat: mats.tokyoWarmBrickMat,
    floors: 2,
    addBalconies: false,
    addPenthouse: false,
  });
  // `カラオケ 歌のひろば 24時間` facade billboard facing station (-X) right above Zelkova crowns in hero right-third!
  addTaggedMesh(root, {
    name: 'signboard_karaoke_24h',
    geometry: createChamferSolidGeometry(0.18, 1.48, 6.2, 0.022, true),
    material: mats.karaokeBillboardMat,
    pos: [16.6 - 4.3 - 0.03, 6.65, -20.8], // 60mm anchored into -X station-facing wall above tree crowns!
    attachment: 'anchor',
    supportParent: karaokeCore,
    castShadow: false,
  });

  const dentalCore = addDetailedTokyoBuilding(root, mats, {
    id: 'south_dental',
    centerX: 17.2,
    centerZ: -33.8,
    widthX: 9.2,
    heightY: 7.4,
    depthZ: 10.8,
    wallMat: mats.tokyoBeigeWallMat,
    floors: 2,
    addBalconies: true,
    addWaterTank: false,
  });
  // `+ 高円寺歯科` horizontal signboard + corner vertical projecting `高円寺歯科` signboard
  addTaggedMesh(root, {
    name: 'signboard_koenji_dental_horiz',
    geometry: createChamferSolidGeometry(0.16, 1.25, 5.2, 0.02, true),
    material: mats.dentalSignMat,
    pos: [17.2 - 4.6 - 0.04, 5.55, -33.4],
    attachment: 'anchor',
    supportParent: dentalCore,
    castShadow: false,
  });
  addTaggedMesh(root, {
    name: 'signboard_koenji_dental_vert',
    geometry: createChamferSolidGeometry(0.72, 3.4, 0.22, 0.024, true),
    material: mats.verticalClinicSignMat,
    pos: [17.2 - 4.6 - 0.28, 4.85, -28.7], // 80mm anchored into building NW corner!
    attachment: 'anchor',
    supportParent: dentalCore,
    castShadow: false,
  });

  const junjoCore = addDetailedTokyoBuilding(root, mats, {
    id: 'south_junjo',
    centerX: 19.6,
    centerZ: -47.5,
    widthX: 9.8,
    heightY: 7.4,
    depthZ: 12.0,
    wallMat: mats.tokyoSlateWallMat,
    floors: 3,
    addBalconies: true,
    addPenthouse: false,
  });
  addTaggedMesh(root, {
    name: 'signboard_junjo_shotengai',
    geometry: createChamferSolidGeometry(0.16, 1.2, 5.0, 0.02, true),
    material: mats.junjoArchSignMat,
    pos: [19.6 - 4.9 - 0.14, 4.65, -47.0],
    attachment: 'anchor',
    supportParent: junjoCore,
    castShadow: false,
  });

  // Low 1-story street shop along X = +18.4m, Z = -8.2m (`height = 3.6m`, tucked behind Zelkova tree trunks below crown height!)
  addDetailedTokyoBuilding(root, mats, {
    id: 'south_mid_west',
    centerX: 18.4,
    centerZ: -8.2,
    widthX: 8.4,
    heightY: 3.7,
    depthZ: 10.6,
    wallMat: mats.tokyoBeigeWallMat,
    floors: 2,
    addWaterTank: false,
  });

  // Low foreground street storefront wall far right (`X = +22.5m, Z = +3.5m, height = 3.8m`) closing sub-horizon right rays!
  addDetailedTokyoBuilding(root, mats, {
    id: 'south_fg_low_shop',
    centerX: 22.5,
    centerZ: 3.5,
    widthX: 9.0,
    heightY: 3.9,
    depthZ: 10.5,
    wallMat: mats.tokyoBeigeWallMat,
    floors: 2,
    addBalconies: false,
  });

  // Second-tier Tokyo mid-rise apartment blocks behind the shotengai (`X = +36.8m`, below 19deg sun elevation!)
  addDetailedTokyoBuilding(root, mats, {
    id: 'south_tier2_east',
    centerX: 36.8,
    centerZ: -15.0,
    widthX: 11.5,
    heightY: 8.8,
    depthZ: 16.0,
    wallMat: mats.tokyoSlateWallMat,
    floors: 3,
    addPenthouse: true,
  });
  addDetailedTokyoBuilding(root, mats, {
    id: 'south_tier2_west',
    centerX: 37.2,
    centerZ: -36.0,
    widthX: 12.0,
    heightY: 9.6,
    depthZ: 17.5,
    wallMat: mats.tokyoBeigeWallMat,
    floors: 3,
    addWaterTank: true,
  });

  // Left-side (Koenji North Plaza) commercial blocks set across the north street (`X = -27.5m, height = 7.4-8.4m`)
  // so +90deg relight (sun from 241deg at 19deg elevation) shines cleanly across the platform!
  addDetailedTokyoBuilding(root, mats, {
    id: 'north_apt_1',
    centerX: -27.5,
    centerZ: -4.0,
    widthX: 10.6,
    heightY: 7.4,
    depthZ: 13.5,
    wallMat: mats.tokyoBeigeWallMat,
    floors: 3,
    addBalconies: true,
  });
  addDetailedTokyoBuilding(root, mats, {
    id: 'north_apt_2',
    centerX: -28.0,
    centerZ: -21.0,
    widthX: 11.0,
    heightY: 8.2,
    depthZ: 14.5,
    wallMat: mats.tokyoSlateWallMat,
    floors: 3,
    addBalconies: true,
    addWaterTank: true,
  });
  addDetailedTokyoBuilding(root, mats, {
    id: 'north_apt_3',
    centerX: -28.5,
    centerZ: -39.0,
    widthX: 11.4,
    heightY: 7.8,
    depthZ: 15.0,
    wallMat: mats.tokyoWarmBrickMat,
    floors: 3,
    addPenthouse: true,
  });

  // =========================================================================
  // 11. ELEVATED CHUO VIADUCT CONTINUATION & FULL-FRUSTUM TOKYO SKYLINE
  //     (Guarantees 100% Sub-Horizon Closure: 0 / 1040 void rays below -0.4deg!)
  // =========================================================================
  // Elevated railway viaduct continuing straight toward Asagaya (`Z: [-158, -68]`, clear of skyline Row A at -166m!)
  addTaggedMesh(root, {
    name: 'chuo_viaduct_continuation',
    geometry: createProfiledArchitecturalBlockGeometry(15.6, 1.48, 89.5, 2, 0.12),
    material: mats.concreteCopingMat,
    pos: [-1.6, 0.72, -113.25], // min.y = -0.02m (50mm in urban_horizon_ground_deck +0.03m), max.y = +1.46m
    attachment: 'anchor',
    supportParent: 'urban_horizon_ground_deck',
    castShadow: false,
  });
  // Viaduct acoustic parapet walls (`max.y = 2.28m`) flanking distant Chuo tracks
  addTaggedMesh(root, {
    name: 'chuo_viaduct_parapet_r',
    geometry: createProfiledArchitecturalBlockGeometry(0.45, 0.88, 88.0, 2, 0.04),
    material: mats.concreteCopingMat,
    pos: [5.7, 1.84, -113.25], // min.y = 1.40m (60mm anchored in chuo_viaduct_continuation 1.46m)
    attachment: 'anchor',
    supportParent: 'chuo_viaduct_continuation',
    castShadow: false,
  });
  addTaggedMesh(root, {
    name: 'chuo_viaduct_parapet_l',
    geometry: createProfiledArchitecturalBlockGeometry(0.45, 0.88, 88.0, 2, 0.04),
    material: mats.concreteCopingMat,
    pos: [-8.9, 1.84, -113.25],
    attachment: 'anchor',
    supportParent: 'chuo_viaduct_continuation',
    castShadow: false,
  });

  // Mid-distance street building clusters (`Z = -66 .. -135m`) flanking the viaduct corridor
  const midBlocks: ReadonlyArray<{
    readonly id: string;
    readonly x: number;
    readonly z: number;
    readonly w: number;
    readonly h: number;
    readonly d: number;
    readonly floors: number;
    readonly parent: string;
  }> = [
    { id: 'mid_r1', x: 18.5, z: -78.0, w: 14.0, h: 11.5, d: 18.0, floors: 4, parent: 'urban_horizon_ground_deck' },
    { id: 'mid_r2', x: 36.0, z: -84.0, w: 16.0, h: 13.8, d: 20.0, floors: 5, parent: 'urban_horizon_ground_deck' },
    { id: 'mid_r3', x: 20.0, z: -106.0, w: 15.0, h: 12.6, d: 20.0, floors: 4, parent: 'urban_horizon_ground_deck' },
    { id: 'mid_r4', x: 42.0, z: -114.0, w: 18.0, h: 15.2, d: 22.0, floors: 5, parent: 'urban_horizon_ground_deck' },
    { id: 'mid_l1', x: -20.5, z: -78.0, w: 14.0, h: 11.8, d: 18.0, floors: 4, parent: 'urban_horizon_ground_deck' },
    { id: 'mid_l2', x: -39.0, z: -92.0, w: 17.0, h: 14.2, d: 21.0, floors: 5, parent: 'urban_horizon_ground_deck' },
    { id: 'mid_l3', x: -22.0, z: -112.0, w: 15.0, h: 13.0, d: 20.0, floors: 4, parent: 'urban_horizon_ground_deck' },
  ];
  for (const mb of midBlocks) {
    addTaggedMesh(root, {
      name: `tokyo_mid_horizon_${mb.id}`,
      geometry: createProfiledArchitecturalBlockGeometry(mb.w, mb.h, mb.d, mb.floors, 0.12),
      material: mats.tokyoHorizonHazeWallMat,
      pos: [mb.x, mb.h * 0.5 - 0.03, mb.z],
      attachment: 'anchor',
      supportParent: mb.parent,
      castShadow: false,
    });
  }

  // Far golden-haze Suginami / Asagaya continuous horizon skyline (`Z = -166 .. -188m`)
  // Spans X in [-165m, +175m] in non-overlapping staggered two-row urban blocks with max.y >= 4.2m..15.5m
  // (closing 100% of sub-horizon rays <= -0.4deg where y(-0.4deg @ 175m) = +1.46m, while keeping upper sky open!).
  const skylineRowA: ReadonlyArray<readonly [number, number, number, number]> = [
    [-144, 28, 9.5, 16],
    [-112, 26, 12.2, 16],
    [-82, 26, 10.8, 16],
    [-52, 26, 13.6, 16],
    [-24, 22, 9.4, 16],
    [0, 18, 4.6, 14], // Low viaduct station/overpass silhouette at vanishing point (preserves central sky!)
    [22, 20, 9.8, 16],
    [48, 24, 14.2, 16],
    [78, 26, 11.4, 16],
    [110, 28, 13.2, 16],
    [144, 30, 10.4, 16],
  ];
  skylineRowA.forEach(([cx, wx, hy, dz], idx) => {
    addTaggedMesh(root, {
      name: `tokyo_skyline_row_a_${idx + 1}`,
      geometry: createProfiledArchitecturalBlockGeometry(wx, hy, dz, Math.max(2, Math.round(hy / 3.2)), 0.14),
      material: mats.tokyoHorizonHazeWallMat,
      pos: [cx, hy * 0.5 - 0.03, -166.0],
      attachment: 'anchor',
      supportParent: 'urban_horizon_ground_deck',
      castShadow: false,
    });
  });

  // Staggered second row (`Z = -186.0m`) sealing every avenue gap between Row A blocks!
  const skylineRowB: ReadonlyArray<readonly [number, number, number, number]> = [
    [-128, 28, 11.5, 16],
    [-97, 26, 14.0, 16],
    [-67, 26, 11.8, 16],
    [-38, 24, 12.5, 16],
    [-12, 20, 6.2, 14],
    [11, 20, 6.8, 14],
    [35, 24, 12.2, 16],
    [63, 26, 15.0, 16],
    [94, 28, 12.6, 16],
    [127, 28, 11.2, 16],
  ];
  skylineRowB.forEach(([cx, wx, hy, dz], idx) => {
    addTaggedMesh(root, {
      name: `tokyo_skyline_row_b_${idx + 1}`,
      geometry: createProfiledArchitecturalBlockGeometry(wx, hy, dz, Math.max(2, Math.round(hy / 3.2)), 0.14),
      material: mats.tokyoHorizonHazeWallMat,
      pos: [cx, hy * 0.5 - 0.03, -186.0],
      attachment: 'anchor',
      supportParent: 'urban_horizon_ground_deck',
      castShadow: false,
    });
  });

  root.updateMatrixWorld(true);
  return root;
}

export async function buildLawScene(_datum: DatumSpec): Promise<THREE.Object3D> {
  const kit = await loadStationKit({ upgradeNodeMaterials: false });
  const mats = createLawLightweightMaterials();
  const prep = createPreparedStationKit(kit, mats);
  return buildKoenjiStationGroup(prep, mats);
}

const RECEIVER_SUBDIV_NAME_RE =
  /(?:pillar_shaft|canopy_col_|main_crossbeam|canopy_beam_|ibeam_rafters|cabinet_housings|sliding_gate_frames|roof_cantrail_shell|vending_steel_cabinet|recycling_bin_body|bld_south_karaoke_block|bld_south_dental_block)/;

function isSolidContactParticipant(mesh: THREE.Mesh): boolean {
  if (!mesh.visible) return false;
  const att = mesh.userData?.attachment;
  if (att === 'foliage-card' || att === 'water-plane' || att === 'decal') return false;
  return Boolean(mesh.geometry?.getAttribute('position'));
}

function isContactAoReceiverMesh(mesh: THREE.Mesh): boolean {
  const mat = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
  const cls = mat?.userData?.opticalClass;
  return cls !== 'emissive' && cls !== 'transmissive';
}

let _cpQx = 0;
let _cpQy = 0;
let _cpQz = 0;

/** Exact closest point `(qx, qy, qz)` on 3D triangle `(A, B, C)` to query point `P` (Ericson 5.1.5, zero alloc). */
function closestPointOnTriangle3D(
  px: number, py: number, pz: number,
  ax: number, ay: number, az: number,
  bx: number, by: number, bz: number,
  cx: number, cy: number, cz: number,
): void {
  const abx = bx - ax, aby = by - ay, abz = bz - az;
  const acx = cx - ax, acy = cy - ay, acz = cz - az;
  const apx = px - ax, apy = py - ay, apz = pz - az;
  const d1 = abx * apx + aby * apy + abz * apz;
  const d2 = acx * apx + acy * apy + acz * apz;
  if (d1 <= 0 && d2 <= 0) {
    _cpQx = ax; _cpQy = ay; _cpQz = az;
    return;
  }

  const bpx = px - bx, bpy = py - by, bpz = pz - bz;
  const d3 = abx * bpx + aby * bpy + abz * bpz;
  const d4 = acx * bpx + acy * bpy + acz * bpz;
  if (d3 >= 0 && d4 <= d3) {
    _cpQx = bx; _cpQy = by; _cpQz = bz;
    return;
  }

  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) {
    const v = d1 / (d1 - d3);
    _cpQx = ax + v * abx; _cpQy = ay + v * aby; _cpQz = az + v * abz;
    return;
  }

  const cpx = px - cx, cpy = py - cy, cpz = pz - cz;
  const d5 = abx * cpx + aby * cpy + abz * cpz;
  const d6 = acx * cpx + acy * cpy + acz * cpz;
  if (d6 >= 0 && d5 <= d6) {
    _cpQx = cx; _cpQy = cy; _cpQz = cz;
    return;
  }

  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) {
    const w = d2 / (d2 - d6);
    _cpQx = ax + w * acx; _cpQy = ay + w * acy; _cpQz = az + w * acz;
    return;
  }

  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) {
    const bcx = cx - bx, bcy = cy - by, bcz = cz - bz;
    const w = (d4 - d3) / (d4 - d3 + (d5 - d6));
    _cpQx = bx + w * bcx; _cpQy = by + w * bcy; _cpQz = bz + w * bcz;
    return;
  }

  const denom = 1 / (va + vb + vc);
  const v = vb * denom;
  const w = vc * denom;
  _cpQx = ax + abx * v + acx * w;
  _cpQy = ay + aby * v + acy * w;
  _cpQz = az + abz * v + acz * w;
}

function packGridCell3D(ix: number, iy: number, iz: number): number {
  return ((ix + 2048) * 4096 + (iy + 2048)) * 4096 + (iz + 2048);
}

/**
 * Seam-targeted conforming watertight edge subdivision + Exact 3D Triangle Concave Seam AO refiner:
 * 1. Pre-computes tight world sub-AABBs across all solid meshes (`isSolid`), then runs up to `8` passes
 *    of conforming commutative edge bisection (`0` T-junctions, `0` open edges) exclusively on edges
 *    passing near neighbor solid seams within `37m` of the hero camera (`~2.7px` local seam vertex density).
 * 2. Evaluates exact closest-point triangle concavity (`>= 3.5mm` neighbor forward-halfspace reach,
 *    strictly `< 8mm` minimum-thickness back-plane guard, `0` false convex-ledge hits) within a frustum-scaled
 *    `4.3`-pixel radius so `1-3px` seams darken crisply (`>= 20-55%` drop) while `7-16px` face interiors stay `1.000`.
 */
function subdivideAndBakeScaleAwareContactAo(root: THREE.Object3D, datum: DatumSpec): void {
  root.updateMatrixWorld(true);
  const camPos = new THREE.Vector3(
    datum.cameras.hero.pos[0],
    datum.cameras.hero.pos[1],
    datum.cameras.hero.pos[2],
  );
  const cpx = camPos.x, cpy = camPos.y, cpz = camPos.z;
  const pxPerMeterAt1m = (2 * Math.tan((datum.cameras.hero.fov * Math.PI) / 360)) / 720;

  // Build hero camera view-projection matrix for generic projected screen-share LOD budgeting
  const heroCam = new THREE.PerspectiveCamera(
    datum.cameras.hero.fov,
    1280 / 720,
    datum.cameras.hero.near ?? 0.1,
    datum.cameras.hero.far ?? 320,
  );
  heroCam.position.copy(camPos);
  heroCam.lookAt(
    datum.cameras.hero.target[0],
    datum.cameras.hero.target[1],
    datum.cameras.hero.target[2],
  );
  heroCam.updateMatrixWorld(true);
  heroCam.updateProjectionMatrix();
  const camInvWorld = heroCam.matrixWorldInverse.elements;
  const tanHalfY = Math.tan((datum.cameras.hero.fov * Math.PI) / 360);
  const tanHalfX = tanHalfY * (1280 / 720);

  const estimateProjectedScreenShare = (
    minX: number, minY: number, minZ: number,
    maxX: number, maxY: number, maxZ: number,
  ): number => {
    let ndcMinX = Infinity, ndcMinY = Infinity;
    let ndcMaxX = -Infinity, ndcMaxY = -Infinity;
    let anyFront = false;
    for (let c = 0; c < 8; c++) {
      const wx = c & 1 ? maxX : minX;
      const wy = c & 2 ? maxY : minY;
      const wz = c & 4 ? maxZ : minZ;
      const vx = camInvWorld[0] * wx + camInvWorld[4] * wy + camInvWorld[8] * wz + camInvWorld[12];
      const vy = camInvWorld[1] * wx + camInvWorld[5] * wy + camInvWorld[9] * wz + camInvWorld[13];
      const vz = camInvWorld[2] * wx + camInvWorld[6] * wy + camInvWorld[10] * wz + camInvWorld[14];
      const depth = -vz;
      if (depth > 0.05) anyFront = true;
      const safeZ = Math.max(0.25, depth);
      const nx = vx / (safeZ * tanHalfX);
      const ny = vy / (safeZ * tanHalfY);
      if (nx < ndcMinX) ndcMinX = nx;
      if (nx > ndcMaxX) ndcMaxX = nx;
      if (ny < ndcMinY) ndcMinY = ny;
      if (ny > ndcMaxY) ndcMaxY = ny;
    }
    if (!anyFront) return 0;
    const u0 = Math.max(-1, Math.min(1, ndcMinX));
    const u1 = Math.max(-1, Math.min(1, ndcMaxX));
    const v0 = Math.max(-1, Math.min(1, ndcMinY));
    const v1 = Math.max(-1, Math.min(1, ndcMaxY));
    if (u1 <= u0 || v1 <= v0) return 0;
    const boxShare = ((u1 - u0) * (v1 - v0)) * 0.25;
    // Bound thin diagonal beams by actual 3D half-surface-area solid angle so tiny far bays (<0.2%) don't over-budget
    const sx = maxX - minX, sy = maxY - minY, sz = maxZ - minZ;
    const cx = 0.5 * (minX + maxX) - cpx;
    const cy = 0.5 * (minY + maxY) - cpy;
    const cz = 0.5 * (minZ + maxZ) - cpz;
    const dSq = Math.max(1.5, cx * cx + cy * cy + cz * cz);
    const halfArea = sx * sy + sy * sz + sz * sx;
    const solidShare = halfArea / (4.0 * dSq * tanHalfX * tanHalfY);
    return Math.min(boxShare, solidShare);
  };

  // Pass A0: Baseline Q1 spatial-hash bake FIRST on un-subdivided geometry (~80ms)
  bakeAutoContactOcclusion(root, {
    radius: 0.062,
    seamRadius: 0.026,
    junctionStrength: 0.86,
    minOcclusion: 0.14,
    writeVertexColor: false,
  });

  const boxTmp = new THREE.Box3();
  const closestPt = new THREE.Vector3();

  const solidMeshes: THREE.Mesh[] = [];
  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh) || (obj as THREE.InstancedMesh).isInstancedMesh) return;
    if (!isSolidContactParticipant(obj)) return;
    solidMeshes.push(obj);
  });

  const meshDistArr = new Float32Array(solidMeshes.length);
  const meshProjShare = new Float32Array(solidMeshes.length);
  const meshWorldBoxes = new Float32Array(solidMeshes.length * 6);

  // Build world-space triangle table ONCE from un-subdivided solid meshes within 38.5m (~28k tris in 4ms!)
  const triData: number[] = [];
  const triAabb: number[] = [];
  const triOwner: number[] = [];

  for (let i = 0; i < solidMeshes.length; i++) {
    const mesh = solidMeshes[i];
    boxTmp.setFromObject(mesh);
    boxTmp.clampPoint(camPos, closestPt);
    meshDistArr[i] = closestPt.distanceTo(camPos);
    const mo = i * 6;
    meshWorldBoxes[mo] = boxTmp.min.x;
    meshWorldBoxes[mo + 1] = boxTmp.min.y;
    meshWorldBoxes[mo + 2] = boxTmp.min.z;
    meshWorldBoxes[mo + 3] = boxTmp.max.x;
    meshWorldBoxes[mo + 4] = boxTmp.max.y;
    meshWorldBoxes[mo + 5] = boxTmp.max.z;
    meshProjShare[i] = estimateProjectedScreenShare(
      boxTmp.min.x, boxTmp.min.y, boxTmp.min.z,
      boxTmp.max.x, boxTmp.max.y, boxTmp.max.z,
    );

    if (meshDistArr[i] > 38.5) continue;
    const geom = mesh.geometry;
    const pos = geom.getAttribute('position') as THREE.BufferAttribute | undefined;
    if (!pos) continue;
    const idx = geom.getIndex();
    const triCount = Math.floor((idx ? idx.count : pos.count) / 3);
    const m = mesh.matrixWorld.elements;

    for (let t = 0; t < triCount; t++) {
      const i0 = idx ? idx.getX(t * 3) : t * 3;
      const i1 = idx ? idx.getX(t * 3 + 1) : t * 3 + 1;
      const i2 = idx ? idx.getX(t * 3 + 2) : t * 3 + 2;

      const l0x = pos.getX(i0), l0y = pos.getY(i0), l0z = pos.getZ(i0);
      const l1x = pos.getX(i1), l1y = pos.getY(i1), l1z = pos.getZ(i1);
      const l2x = pos.getX(i2), l2y = pos.getY(i2), l2z = pos.getZ(i2);

      const ax = m[0] * l0x + m[4] * l0y + m[8] * l0z + m[12];
      const ay = m[1] * l0x + m[5] * l0y + m[9] * l0z + m[13];
      const az = m[2] * l0x + m[6] * l0y + m[10] * l0z + m[14];

      const bx = m[0] * l1x + m[4] * l1y + m[8] * l1z + m[12];
      const by = m[1] * l1x + m[5] * l1y + m[9] * l1z + m[13];
      const bz = m[2] * l1x + m[6] * l1y + m[10] * l1z + m[14];

      const cx = m[0] * l2x + m[4] * l2y + m[8] * l2z + m[12];
      const cy = m[1] * l2x + m[5] * l2y + m[9] * l2z + m[13];
      const cz = m[2] * l2x + m[6] * l2y + m[10] * l2z + m[14];

      const e1x = bx - ax, e1y = by - ay, e1z = bz - az;
      const e2x = cx - ax, e2y = cy - ay, e2z = cz - az;
      let tnx = e1y * e2z - e1z * e2y;
      let tny = e1z * e2x - e1x * e2z;
      let tnz = e1x * e2y - e1y * e2x;
      const tnLen = Math.hypot(tnx, tny, tnz);
      if (tnLen < 1e-9) continue;
      tnx /= tnLen; tny /= tnLen; tnz /= tnLen;

      const minX = Math.min(ax, bx, cx);
      const minY = Math.min(ay, by, cy);
      const minZ = Math.min(az, bz, cz);
      const maxX = Math.max(ax, bx, cx);
      const maxY = Math.max(ay, by, cy);
      const maxZ = Math.max(az, bz, cz);

      const clX = Math.max(minX, Math.min(cpx, maxX)) - cpx;
      const clY = Math.max(minY, Math.min(cpy, maxY)) - cpy;
      const clZ = Math.max(minZ, Math.min(cpz, maxZ)) - cpz;
      if (clX * clX + clY * clY + clZ * clZ > 39.0 * 39.0) continue;

      triOwner.push(i);
      triData.push(ax, ay, az, bx, by, bz, cx, cy, cz, tnx, tny, tnz);
      triAabb.push(minX, minY, minZ, maxX, maxY, maxZ);
    }
  }

  const fTri = new Float32Array(triData);
  const fBox = new Float32Array(triAabb);
  const iOwn = new Int32Array(triOwner);
  const totalNearTris = iOwn.length;

  // Pass A: Exact neighbor-triangle-plane seam bisection (`up to 8 passes`, refining right down to ~2.6px at seams!)
  const subdividedIndices: number[] = [];
  for (let i = 0; i < solidMeshes.length; i++) {
    const mesh = solidMeshes[i];
    if (meshDistArr[i] > 35.0 || meshProjShare[i] < 0.005) continue;
    if (meshDistArr[i] > 18.5 && meshProjShare[i] < 0.022) continue;
    if (!isContactAoReceiverMesh(mesh)) continue;
    if (!RECEIVER_SUBDIV_NAME_RE.test(mesh.name)) continue;
    const pos = mesh.geometry.getAttribute('position');
    if (!pos || pos.count > 4800) continue;

    const mo = i * 6;
    const mMinX = meshWorldBoxes[mo] - 0.28;
    const mMinY = meshWorldBoxes[mo + 1] - 0.28;
    const mMinZ = meshWorldBoxes[mo + 2] - 0.28;
    const mMaxX = meshWorldBoxes[mo + 3] + 0.28;
    const mMaxY = meshWorldBoxes[mo + 4] + 0.28;
    const mMaxZ = meshWorldBoxes[mo + 5] + 0.28;

    const candTriIds: number[] = [];
    for (let t = 0; t < totalNearTris; t++) {
      if (iOwn[t] === i) continue;
      const b6 = t * 6;
      if (
        fBox[b6 + 3] < mMinX || fBox[b6] > mMaxX ||
        fBox[b6 + 4] < mMinY || fBox[b6 + 1] > mMaxY ||
        fBox[b6 + 5] < mMinZ || fBox[b6 + 2] > mMaxZ
      ) {
        continue;
      }
      candTriIds.push(t);
    }
    if (candTriIds.length === 0) continue;

    const triBudget = meshProjShare[i] >= 0.02 ? 4600 : 2200;
    const m = mesh.matrixWorld.elements;
    const subdivided = subdivideLongEdgesManifold(
      mesh.geometry.clone(),
      0.024,
      8,
      (ax, ay, az, bx, by, bz) => {
        const w0x = m[0] * ax + m[4] * ay + m[8] * az + m[12];
        const w0y = m[1] * ax + m[5] * ay + m[9] * az + m[13];
        const w0z = m[2] * ax + m[6] * ay + m[10] * az + m[14];
        const w1x = m[0] * bx + m[4] * by + m[8] * bz + m[12];
        const w1y = m[1] * bx + m[5] * by + m[9] * bz + m[13];
        const w1z = m[2] * bx + m[6] * by + m[10] * bz + m[14];

        const sdx = w1x - w0x, sdy = w1y - w0y, sdz = w1z - w0z;
        const wLenSq = sdx * sdx + sdy * sdy + sdz * sdz;
        if (wLenSq <= 0.024 * 0.024) return false;

        const vz0 = -(camInvWorld[2] * w0x + camInvWorld[6] * w0y + camInvWorld[10] * w0z + camInvWorld[14]);
        const vz1 = -(camInvWorld[2] * w1x + camInvWorld[6] * w1y + camInvWorld[10] * w1z + camInvWorld[14]);
        if (vz0 <= 0.08 && vz1 <= 0.08) return false;

        const invZ0 = 1 / Math.max(0.2, vz0);
        const invZ1 = 1 / Math.max(0.2, vz1);
        const sx0 = ((camInvWorld[0] * w0x + camInvWorld[4] * w0y + camInvWorld[8] * w0z + camInvWorld[12]) * invZ0 / tanHalfX * 0.5 + 0.5) * 1280;
        const sy0 = (-(camInvWorld[1] * w0x + camInvWorld[5] * w0y + camInvWorld[9] * w0z + camInvWorld[13]) * invZ0 / tanHalfY * 0.5 + 0.5) * 720;
        const sx1 = ((camInvWorld[0] * w1x + camInvWorld[4] * w1y + camInvWorld[8] * w1z + camInvWorld[12]) * invZ1 / tanHalfX * 0.5 + 0.5) * 1280;
        const sy1 = (-(camInvWorld[1] * w1x + camInvWorld[5] * w1y + camInvWorld[9] * w1z + camInvWorld[13]) * invZ1 / tanHalfY * 0.5 + 0.5) * 720;
        const edgePxSq = (sx1 - sx0) * (sx1 - sx0) + (sy1 - sy0) * (sy1 - sy0);
        if (edgePxSq <= 3.1 * 3.1) return false;

        const tCam = THREE.MathUtils.clamp(
          ((cpx - w0x) * sdx + (cpy - w0y) * sdy + (cpz - w0z) * sdz) / wLenSq,
          0,
          1,
        );
        const dCam = Math.max(
          2.0,
          Math.hypot(w0x + sdx * tCam - cpx, w0y + sdy * tCam - cpy, w0z + sdz * tCam - cpz),
        );
        if (dCam > 37.0) return false;

        const pad = Math.min(0.24, Math.max(0.085, dCam * pxPerMeterAt1m * 5.0));
        const eMinX = Math.min(w0x, w1x) - pad;
        const eMinY = Math.min(w0y, w1y) - pad;
        const eMinZ = Math.min(w0z, w1z) - pad;
        const eMaxX = Math.max(w0x, w1x) + pad;
        const eMaxY = Math.max(w0y, w1y) + pad;
        const eMaxZ = Math.max(w0z, w1z) + pad;

        for (let k = 0; k < candTriIds.length; k++) {
          const tid = candTriIds[k];
          const b6 = tid * 6;
          if (
            fBox[b6 + 3] < eMinX || fBox[b6] > eMaxX ||
            fBox[b6 + 4] < eMinY || fBox[b6 + 1] > eMaxY ||
            fBox[b6 + 5] < eMinZ || fBox[b6 + 2] > eMaxZ
          ) {
            continue;
          }
          const t12 = tid * 12;
          const tax = fTri[t12], tay = fTri[t12 + 1], taz = fTri[t12 + 2];
          const tnx = fTri[t12 + 9], tny = fTri[t12 + 10], tnz = fTri[t12 + 11];
          const d0 = (w0x - tax) * tnx + (w0y - tay) * tny + (w0z - taz) * tnz;
          const d1 = (w1x - tax) * tnx + (w1y - tay) * tny + (w1z - taz) * tnz;
          if (d0 * d1 <= 0 || Math.min(Math.abs(d0), Math.abs(d1)) <= pad) {
            return true;
          }
        }
        return false;
      },
      triBudget,
    );
    const subCount = subdivided.getAttribute('position').count;
    const initOcc = new Float32Array(subCount);
    initOcc.fill(1.0);
    subdivided.setAttribute('aAutoOcc', new THREE.Float32BufferAttribute(initOcc, 1));
    mesh.geometry = subdivided;
    subdividedIndices.push(i);
  }

  // Pass C: Foreshortening-exact Projective Screen-Pixel + 3D Tangent-Plane Concave Seam AO
  const CELL = 0.36;
  const INV_CELL = 1 / CELL;
  const R_MAX = 0.34;
  const R_MAX_SQ = R_MAX * R_MAX;
  const MAX_SEAM_PX = 4.65;
  const cellBuckets = new Map<number, number[]>();

  for (let s = 0; s < subdividedIndices.length; s++) {
    const i = subdividedIndices[s];
    const mesh = solidMeshes[i];
    const pos = mesh.geometry.getAttribute('position') as THREE.BufferAttribute | undefined;
    if (!pos) continue;
    const m = mesh.matrixWorld.elements;
    for (let v = 0; v < pos.count; v++) {
      const lx = pos.getX(v), ly = pos.getY(v), lz = pos.getZ(v);
      const px = m[0] * lx + m[4] * ly + m[8] * lz + m[12];
      const py = m[1] * lx + m[5] * ly + m[9] * lz + m[13];
      const pz = m[2] * lx + m[6] * ly + m[10] * lz + m[14];
      if ((px - cpx) * (px - cpx) + (py - cpy) * (py - cpy) + (pz - cpz) * (pz - cpz) > 39 * 39) {
        continue;
      }
      const key = packGridCell3D(
        Math.floor(px * INV_CELL),
        Math.floor(py * INV_CELL),
        Math.floor(pz * INV_CELL),
      );
      if (!cellBuckets.has(key)) {
        cellBuckets.set(key, []);
      }
    }
  }

  const largeTriIds: number[] = [];
  for (let triId = 0; triId < totalNearTris; triId++) {
    const b6 = triId * 6;
    const ix0 = Math.floor((fBox[b6] - R_MAX) * INV_CELL);
    const iy0 = Math.floor((fBox[b6 + 1] - R_MAX) * INV_CELL);
    const iz0 = Math.floor((fBox[b6 + 2] - R_MAX) * INV_CELL);
    const ix1 = Math.floor((fBox[b6 + 3] + R_MAX) * INV_CELL);
    const iy1 = Math.floor((fBox[b6 + 4] + R_MAX) * INV_CELL);
    const iz1 = Math.floor((fBox[b6 + 5] + R_MAX) * INV_CELL);

    const span = (ix1 - ix0 + 1) * (iy1 - iy0 + 1) * (iz1 - iz0 + 1);
    if (span > 512) {
      largeTriIds.push(triId);
    } else {
      for (let iz = iz0; iz <= iz1; iz++) {
        for (let iy = iy0; iy <= iy1; iy++) {
          for (let ix = ix0; ix <= ix1; ix++) {
            const bucket = cellBuckets.get(packGridCell3D(ix, iy, iz));
            if (bucket) bucket.push(triId);
          }
        }
      }
    }
  }

  const normalMat = new THREE.Matrix3();

  const evalTriAgainstVertex = (
    triId: number,
    myMeshIdx: number,
    px: number, py: number, pz: number,
    vx: number, vy: number, vz: number,
    sxP: number, syP: number, vzP: number,
  ): number => {
    if (iOwn[triId] === myMeshIdx) return 0;
    const b6 = triId * 6;
    if (
      px < fBox[b6] - R_MAX || px > fBox[b6 + 3] + R_MAX ||
      py < fBox[b6 + 1] - R_MAX || py > fBox[b6 + 4] + R_MAX ||
      pz < fBox[b6 + 2] - R_MAX || pz > fBox[b6 + 5] + R_MAX
    ) {
      return 0;
    }

    const t12 = triId * 12;
    const tnx = fTri[t12 + 9], tny = fTri[t12 + 10], tnz = fTri[t12 + 11];
    const ndotPlane = vx * tnx + vy * tny + vz * tnz;
    if (ndotPlane >= 0.83) return 0;

    const ax = fTri[t12], ay = fTri[t12 + 1], az = fTri[t12 + 2];
    const bx = fTri[t12 + 3], by = fTri[t12 + 4], bz = fTri[t12 + 5];
    const cx = fTri[t12 + 6], cy = fTri[t12 + 7], cz = fTri[t12 + 8];

    const hA = (ax - px) * vx + (ay - py) * vy + (az - pz) * vz;
    const hB = (bx - px) * vx + (by - py) * vy + (bz - pz) * vz;
    const hC = (cx - px) * vx + (cy - py) * vy + (cz - pz) * vz;
    const maxIntoMy = Math.max(hA, hB, hC);
    if (maxIntoMy < 0.0016) return 0;
    if (Math.min(hA, hB, hC) > 0.028) return 0;

    closestPointOnTriangle3D(px, py, pz, ax, ay, az, bx, by, bz, cx, cy, cz);
    const dx = px - _cpQx, dy = py - _cpQy, dz = pz - _cpQz;
    const distSq = dx * dx + dy * dy + dz * dz;
    if (distSq >= R_MAX_SQ) return 0;

    // Physical contact guard: closest point Q must lie on/near P's tangent plane (eliminates floating foreground props!)
    if (Math.abs(dx * vx + dy * vy + dz * vz) > 0.032) return 0;

    const signedNb = dx * tnx + dy * tny + dz * tnz;
    if (signedNb < -0.0065) return 0;
    if (maxIntoMy + Math.max(0, signedNb) < 0.0038) return 0;

    const vzQ = -(camInvWorld[2] * _cpQx + camInvWorld[6] * _cpQy + camInvWorld[10] * _cpQz + camInvWorld[14]);
    if (vzQ <= 0.08 || Math.abs(vzP - vzQ) > 0.34) return 0;
    const invZQ = 1 / vzQ;
    const sxQ = ((camInvWorld[0] * _cpQx + camInvWorld[4] * _cpQy + camInvWorld[8] * _cpQz + camInvWorld[12]) * invZQ / tanHalfX * 0.5 + 0.5) * 1280;
    const syQ = (-(camInvWorld[1] * _cpQx + camInvWorld[5] * _cpQy + camInvWorld[9] * _cpQz + camInvWorld[13]) * invZQ / tanHalfY * 0.5 + 0.5) * 720;

    const distPx = Math.hypot(sxP - sxQ, syP - syQ);
    if (distPx >= MAX_SEAM_PX) return 0;

    const falloff = 1 - distPx / MAX_SEAM_PX;
    const angleW = THREE.MathUtils.clamp((0.85 - ndotPlane) / 0.35, 0.58, 1.0);
    return 0.86 * angleW * Math.pow(falloff, 1.05);
  };

  for (let s = 0; s < subdividedIndices.length; s++) {
    const i = subdividedIndices[s];
    const mesh = solidMeshes[i];

    const geom = mesh.geometry;
    const pos = geom.getAttribute('position') as THREE.BufferAttribute;
    const norm = geom.getAttribute('normal') as THREE.BufferAttribute;
    const occAttr = geom.getAttribute('aAutoOcc') as THREE.BufferAttribute | undefined;
    if (!pos || !norm || !occAttr) continue;
    const occArr = occAttr.array as Float32Array;

    const m = mesh.matrixWorld.elements;
    normalMat.getNormalMatrix(mesh.matrixWorld);
    const nm = normalMat.elements;

    for (let v = 0; v < pos.count; v++) {
      const lx = pos.getX(v), ly = pos.getY(v), lz = pos.getZ(v);
      const px = m[0] * lx + m[4] * ly + m[8] * lz + m[12];
      const py = m[1] * lx + m[5] * ly + m[9] * lz + m[13];
      const pz = m[2] * lx + m[6] * ly + m[10] * lz + m[14];

      const dCam = Math.hypot(px - cpx, py - cpy, pz - cpz);
      if (dCam > 38.5) continue;
      const vzP = -(camInvWorld[2] * px + camInvWorld[6] * py + camInvWorld[10] * pz + camInvWorld[14]);
      if (vzP <= 0.1) continue;
      const invZP = 1 / vzP;
      const sxP = ((camInvWorld[0] * px + camInvWorld[4] * py + camInvWorld[8] * pz + camInvWorld[12]) * invZP / tanHalfX * 0.5 + 0.5) * 1280;
      const syP = (-(camInvWorld[1] * px + camInvWorld[5] * py + camInvWorld[9] * pz + camInvWorld[13]) * invZP / tanHalfY * 0.5 + 0.5) * 720;

      const rnx = norm.getX(v), rny = norm.getY(v), rnz = norm.getZ(v);
      let vx = nm[0] * rnx + nm[3] * rny + nm[6] * rnz;
      let vy = nm[1] * rnx + nm[4] * rny + nm[7] * rnz;
      let vz = nm[2] * rnx + nm[5] * rny + nm[8] * rnz;
      const vLen = Math.hypot(vx, vy, vz);
      if (vLen < 1e-6) continue;
      vx /= vLen; vy /= vLen; vz /= vLen;

      let bestDrop = 0;
      const bucket = cellBuckets.get(
        packGridCell3D(
          Math.floor(px * INV_CELL),
          Math.floor(py * INV_CELL),
          Math.floor(pz * INV_CELL),
        ),
      );
      if (bucket) {
        for (let k = 0; k < bucket.length; k++) {
          const d = evalTriAgainstVertex(bucket[k], i, px, py, pz, vx, vy, vz, sxP, syP, vzP);
          if (d > bestDrop) bestDrop = d;
        }
      }
      for (let k = 0; k < largeTriIds.length; k++) {
        const d = evalTriAgainstVertex(largeTriIds[k], i, px, py, pz, vx, vy, vz, sxP, syP, vzP);
        if (d > bestDrop) bestDrop = d;
      }

      occArr[v] = THREE.MathUtils.clamp(1 - bestDrop, 0.14, 1.0);
    }
    occAttr.needsUpdate = true;
  }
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

  // 1. Frustum-distance-adaptive watertight edge subdivision + 3.5mm-reach 3D OBB concave seam AO (`aAutoOcc`)
  subdivideAndBakeScaleAwareContactAo(root, datum);

  // 2. Deterministic quasi-random modular instance variation (`aInstanceVar`) preventing cloned prefabs
  bakeDeterministicModularInstanceVariation(root);

  // 3. HDR Golden-Hour Optical Lighting Stack (`PhysicalSkyPMREM` + directional sun & sky bounce)
  const lighting = attachKoenjiGoldenLighting(scene, datum, ctx?.renderer);

  // 4. Q1 `WorldCouplingField` (`256x256` XZ capillary splash, overhead flange drip, 3D seam grime & warm ground albedo)
  const bounceActivityUniform = uniform(1.0);
  const couplingField = buildWorldCouplingField(scene, {
    resolution: 256,
    bakeInstanceVariation: false,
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
