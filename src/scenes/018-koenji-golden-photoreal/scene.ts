import * as THREE from 'three';
import type { BuiltLensScene } from '../../../eval/static/lensFixtures';
import type { DatumSpec } from '../../../eval/static/types';
import {
  buildKoenjiStationContactAoNode,
  createBrushedRailStainlessMaterial,
  createEmissiveFixtureMaterial,
  createPhotorealDielectricOp,
  createTactileBrailleTileMaterial,
  createTexturedDielectricPanelOp,
  createTintedArchitecturalGlassMaterial,
  createWeatheredPlatformTileMaterial,
} from '../../styles/photoreal-gritty/ops/koenjiStationPbr';
import {
  addTaggedMesh,
  createChamferSolidGeometry,
  createCorrugatedRoofSlabGeometry,
  createIBeamAlongXGeometry,
  createIBeamAlongZGeometry,
  createSignBoxGeometry,
  createWatertightCylinderY,
} from './geometry';
import { attachKoenjiGoldenLighting, type KoenjiLightingRig } from './lighting';
import { getKoenjiSignageTextures } from './signageTextures';

/**
 * Scene 018 — JR Koenji Station (Active Golden-Hour Chuo Line Platform, Photoreal Track).
 *
 * Exports both:
 * - `buildLawScene()` / `buildScene()`: Pure-Node safe `THREE.Group` audited by `scripts/verify-law.ts`
 *   (100% mesh coverage, >= 8 mm closed solids, controlled attachment graph, 6 metric gauges).
 * - `buildLensScene(datum)`: Full GPU `BuiltLensScene` audited by `scripts/verify-lens.ts` against
 *   `eval/lenses/photoreal.json` and rendered by the standalone offline showcase.
 */

export const KOENJI_COLUMN_ZS: readonly number[] = [3.05, -3.45, -9.95, -16.45, -22.95, -29.45];

export interface KoenjiMaterialSuite {
  readonly ballastMat: THREE.Material;
  readonly platformTileMat: THREE.Material;
  readonly concreteCopingMat: THREE.Material;
  readonly tactileYellowMat: THREE.Material;
  readonly sleeperConcreteMat: THREE.Material;
  readonly railSteelMat: THREE.Material;
  readonly brushedStainlessMat: THREE.Material;
  readonly columnCreamMat: THREE.Material;
  readonly columnSageGreenMat: THREE.Material;
  readonly columnHazardMat: THREE.Material;
  readonly darkPaintedSteelMat: THREE.Material;
  readonly midPaintedSteelMat: THREE.Material;
  readonly canopyRoofMat: THREE.Material;
  readonly galvCableTrayMat: THREE.Material;
  readonly whiteEnamelMat: THREE.Material;
  readonly chuoOrangeEnamelMat: THREE.Material;
  readonly jrGreenEnamelMat: THREE.Material;
  readonly darkCharcoalDielectricMat: THREE.Material;
  readonly umbrellaFabricMat: THREE.Material;
  readonly timberBenchMat: THREE.Material;
  readonly tintedGlassMat: THREE.Material;
  readonly clearDoorGlassMat: THREE.Material;
  readonly fluorescentTubeMat: THREE.Material;
  readonly greenStatusLedMat: THREE.Material;
  readonly hangingKoenjiSignMat: THREE.Material;
  readonly columnVerticalSignMat: THREE.Material;
  readonly ledDeparture4Mat: THREE.Material;
  readonly ledDeparture3Mat: THREE.Material;
  readonly vendingWarmFrontMat: THREE.Material;
  readonly vendingCoolFrontMat: THREE.Material;
  readonly coffeePosterMat: THREE.Material;
  readonly recycleStickerMat: THREE.Material;
  readonly psdCabinetGraphicMat: THREE.Material;
  readonly psdStripeGraphicMat: THREE.Material;
  readonly psdPuttyMat: THREE.Material;
  readonly boardingMarkerMat: THREE.Material;
  readonly karaokeBillboardMat: THREE.Material;
  readonly dentalSignMat: THREE.Material;
  readonly junjoArchSignMat: THREE.Material;
  readonly track4PlacardMat: THREE.Material;
  readonly tokyoBeigeWallMat: THREE.Material;
  readonly tokyoWarmBrickMat: THREE.Material;
  readonly tokyoSlateWallMat: THREE.Material;
  readonly tokyoGoldenWindowMat: THREE.Material;
  readonly foliageLushMat: THREE.Material;
  readonly treeBarkMat: THREE.Material;
}

export function createKoenjiPhotorealMaterials(): KoenjiMaterialSuite {
  const signs = getKoenjiSignageTextures();
  const ao = buildKoenjiStationContactAoNode({
    platformTopY: 1.1,
    ballastTopY: 0.0,
    canopyBottomY: 4.45,
    rightScreenDoorX: 1.18,
    leftBarrierX: -4.84,
    centerSpineX: -2.72,
    columnZs: KOENJI_COLUMN_ZS,
  });

  return {
    ballastMat: createPhotorealDielectricOp({
      name: 'koenji_ballast_gravel',
      hexA: 0x3e3a35,
      hexB: 0x6b645b,
      roughLo: 0.58,
      roughHi: 0.95,
      freq: 2.3,
      bumpAmp: 0.92,
      aoNode: ao,
    }),
    platformTileMat: createWeatheredPlatformTileMaterial(ao),
    concreteCopingMat: createPhotorealDielectricOp({
      name: 'koenji_platform_coping',
      hexA: 0x86837c,
      hexB: 0xb6b2a8,
      roughLo: 0.44,
      roughHi: 0.82,
      freq: 1.3,
      bumpAmp: 0.55,
      aoNode: ao,
    }),
    tactileYellowMat: createTactileBrailleTileMaterial(ao),
    sleeperConcreteMat: createPhotorealDielectricOp({
      name: 'koenji_concrete_sleeper',
      hexA: 0x69665f,
      hexB: 0x949087,
      roughLo: 0.52,
      roughHi: 0.88,
      freq: 1.7,
      bumpAmp: 0.62,
      aoNode: ao,
    }),
    railSteelMat: createBrushedRailStainlessMaterial({
      name: 'koenji_rail_steel',
      hexA: 0xb8bec5,
      hexB: 0xd6dce2,
      roughLo: 0.2,
      roughHi: 0.54,
      aoNode: ao,
    }),
    brushedStainlessMat: createBrushedRailStainlessMaterial({
      name: 'koenji_brushed_stainless',
      hexA: 0xc2c8ce,
      hexB: 0xe1e5e9,
      roughLo: 0.16,
      roughHi: 0.48,
      aoNode: ao,
    }),
    columnCreamMat: createPhotorealDielectricOp({
      name: 'koenji_column_painted_concrete',
      hexA: 0xa6a194,
      hexB: 0xd3cec0,
      roughLo: 0.42,
      roughHi: 0.8,
      freq: 1.35,
      bumpAmp: 0.72,
      aoNode: ao,
    }),
    columnSageGreenMat: createPhotorealDielectricOp({
      name: 'koenji_column_sage_trim',
      hexA: 0x4c6e5e,
      hexB: 0x719684,
      roughLo: 0.38,
      roughHi: 0.74,
      freq: 1.3,
      bumpAmp: 0.45,
      aoNode: ao,
    }),
    columnHazardMat: createTexturedDielectricPanelOp({
      name: 'koenji_column_hazard_stripe',
      map: signs.hazardChevronTex,
      roughLo: 0.34,
      roughHi: 0.76,
      bumpAmp: 0.72,
      aoNode: ao,
    }),
    darkPaintedSteelMat: createPhotorealDielectricOp({
      name: 'koenji_canopy_dark_steel',
      hexA: 0x3b4046,
      hexB: 0x626972,
      roughLo: 0.38,
      roughHi: 0.76,
      freq: 1.25,
      bumpAmp: 0.48,
      aoNode: ao,
    }),
    midPaintedSteelMat: createPhotorealDielectricOp({
      name: 'koenji_structural_grey_steel',
      hexA: 0x585e65,
      hexB: 0x868d95,
      roughLo: 0.36,
      roughHi: 0.74,
      freq: 1.35,
      bumpAmp: 0.45,
      aoNode: ao,
    }),
    canopyRoofMat: createPhotorealDielectricOp({
      name: 'koenji_corrugated_roof_deck',
      hexA: 0x464c53,
      hexB: 0x737b84,
      roughLo: 0.42,
      roughHi: 0.82,
      freq: 1.1,
      bumpAmp: 0.55,
      aoNode: ao,
    }),
    galvCableTrayMat: createPhotorealDielectricOp({
      name: 'koenji_galvanized_cable_tray',
      hexA: 0x6a7178,
      hexB: 0x9aa2aa,
      roughLo: 0.34,
      roughHi: 0.7,
      freq: 1.8,
      bumpAmp: 0.42,
      aoNode: ao,
    }),
    whiteEnamelMat: createPhotorealDielectricOp({
      name: 'koenji_offwhite_enamel_cabinet',
      hexA: 0xb2ada2,
      hexB: 0xd8d4c9,
      roughLo: 0.28,
      roughHi: 0.64,
      freq: 1.2,
      bumpAmp: 0.34,
      aoNode: ao,
    }),
    chuoOrangeEnamelMat: createPhotorealDielectricOp({
      name: 'koenji_chuo_vermilion_enamel',
      hexA: 0xa8331c,
      hexB: 0xd84b28,
      roughLo: 0.26,
      roughHi: 0.58,
      freq: 1.5,
      bumpAmp: 0.3,
      aoNode: ao,
    }),
    jrGreenEnamelMat: createPhotorealDielectricOp({
      name: 'koenji_jr_east_green_enamel',
      hexA: 0x226837,
      hexB: 0x399252,
      roughLo: 0.28,
      roughHi: 0.6,
      freq: 1.4,
      bumpAmp: 0.3,
      aoNode: ao,
    }),
    darkCharcoalDielectricMat: createPhotorealDielectricOp({
      name: 'koenji_charcoal_trim_housing',
      hexA: 0x2c2e32,
      hexB: 0x494c52,
      roughLo: 0.36,
      roughHi: 0.74,
      freq: 1.6,
      bumpAmp: 0.4,
      aoNode: ao,
    }),
    umbrellaFabricMat: createPhotorealDielectricOp({
      name: 'koenji_umbrella_navy_nylon',
      hexA: 0x252c3c,
      hexB: 0x3e4962,
      roughLo: 0.38,
      roughHi: 0.74,
      freq: 2.6,
      bumpAmp: 0.45,
      aoNode: ao,
    }),
    timberBenchMat: createPhotorealDielectricOp({
      name: 'koenji_varnished_bench_timber',
      hexA: 0x6b4728,
      hexB: 0xa47144,
      roughLo: 0.32,
      roughHi: 0.7,
      freq: 2.0,
      bumpAmp: 0.46,
      aoNode: ao,
    }),
    tintedGlassMat: createTintedArchitecturalGlassMaterial({
      name: 'koenji_train_tinted_glass',
      tintHex: 0x1c2830,
      opacity: 0.56,
    }),
    clearDoorGlassMat: createTintedArchitecturalGlassMaterial({
      name: 'koenji_psd_safety_glass',
      tintHex: 0x607882,
      opacity: 0.28,
    }),
    fluorescentTubeMat: createEmissiveFixtureMaterial({
      name: 'koenji_cool_fluorescent_tube',
      baseHex: 0xeef6ff,
      emissiveHex: 0xd9ecff,
      intensity: 2.8,
    }),
    greenStatusLedMat: createEmissiveFixtureMaterial({
      name: 'koenji_psd_green_status_led',
      baseHex: 0x98f5b8,
      emissiveHex: 0x52e884,
      intensity: 2.0,
    }),
    hangingKoenjiSignMat: createTexturedDielectricPanelOp({
      name: 'koenji_hanging_sign_lightbox',
      map: signs.hangingKoenjiSignTex,
      roughLo: 0.24,
      roughHi: 0.58,
      emissiveStrength: 0.36,
      bumpAmp: 0.26,
      aoNode: ao,
    }),
    columnVerticalSignMat: createTexturedDielectricPanelOp({
      name: 'koenji_column_vertical_sign',
      map: signs.columnVerticalSignTex,
      roughLo: 0.26,
      roughHi: 0.6,
      emissiveStrength: 0.12,
      bumpAmp: 0.28,
      aoNode: ao,
    }),
    ledDeparture4Mat: createEmissiveFixtureMaterial({
      name: 'koenji_led_departure_matrix_4',
      map: signs.ledDepartureTex,
      intensity: 1.75,
    }),
    ledDeparture3Mat: createEmissiveFixtureMaterial({
      name: 'koenji_led_departure_matrix_3',
      map: signs.ledTrack3Tex,
      intensity: 1.65,
    }),
    vendingWarmFrontMat: createTexturedDielectricPanelOp({
      name: 'koenji_vending_display_warm',
      map: signs.vendingCansWarmTex,
      roughLo: 0.2,
      roughHi: 0.56,
      emissiveStrength: 0.42,
      bumpAmp: 0.26,
      aoNode: ao,
    }),
    vendingCoolFrontMat: createTexturedDielectricPanelOp({
      name: 'koenji_vending_display_cool',
      map: signs.vendingCansCoolTex,
      roughLo: 0.2,
      roughHi: 0.56,
      emissiveStrength: 0.42,
      bumpAmp: 0.26,
      aoNode: ao,
    }),
    coffeePosterMat: createTexturedDielectricPanelOp({
      name: 'koenji_coffee_side_poster',
      map: signs.koenjiCoffeePosterTex,
      roughLo: 0.26,
      roughHi: 0.62,
      bumpAmp: 0.3,
      aoNode: ao,
    }),
    recycleStickerMat: createTexturedDielectricPanelOp({
      name: 'koenji_recycle_bin_panel',
      map: signs.recycleStickerTex,
      roughLo: 0.34,
      roughHi: 0.72,
      bumpAmp: 0.35,
      aoNode: ao,
    }),
    psdCabinetGraphicMat: createTexturedDielectricPanelOp({
      name: 'koenji_psd_cabinet_face',
      map: signs.screenDoorCabinetTex,
      roughLo: 0.26,
      roughHi: 0.64,
      bumpAmp: 0.62,
      aoNode: ao,
    }),
    psdStripeGraphicMat: createTexturedDielectricPanelOp({
      name: 'koenji_psd_chuo_stripe_decal',
      map: signs.screenDoorStripeTex,
      roughLo: 0.24,
      roughHi: 0.58,
      bumpAmp: 0.35,
      aoNode: ao,
    }),
    psdPuttyMat: createPhotorealDielectricOp({
      name: 'koenji_psd_putty_housing',
      hexA: 0xa6a093,
      hexB: 0xd0cabd,
      roughLo: 0.28,
      roughHi: 0.66,
      freq: 1.25,
      bumpAmp: 0.36,
      aoNode: ao,
    }),
    boardingMarkerMat: createTexturedDielectricPanelOp({
      name: 'koenji_boarding_floor_decal',
      map: signs.boardingMarkerTex,
      roughLo: 0.38,
      roughHi: 0.76,
      bumpAmp: 0.35,
      aoNode: ao,
    }),
    karaokeBillboardMat: createTexturedDielectricPanelOp({
      name: 'koenji_karaoke_billboard',
      map: signs.karaokeSignTex,
      roughLo: 0.32,
      roughHi: 0.68,
      emissiveStrength: 0.14,
      bumpAmp: 0.32,
      aoNode: ao,
    }),
    dentalSignMat: createTexturedDielectricPanelOp({
      name: 'koenji_dental_clinic_sign',
      map: signs.dentalClinicSignTex,
      roughLo: 0.32,
      roughHi: 0.68,
      bumpAmp: 0.32,
      aoNode: ao,
    }),
    junjoArchSignMat: createTexturedDielectricPanelOp({
      name: 'koenji_junjo_arch_sign',
      map: signs.junjoArchSignTex,
      roughLo: 0.34,
      roughHi: 0.7,
      bumpAmp: 0.34,
      aoNode: ao,
    }),
    track4PlacardMat: createTexturedDielectricPanelOp({
      name: 'koenji_track_4_placard',
      map: signs.track4PlacardTex,
      roughLo: 0.3,
      roughHi: 0.64,
      bumpAmp: 0.3,
      aoNode: ao,
    }),
    tokyoBeigeWallMat: createPhotorealDielectricOp({
      name: 'koenji_tokyo_concrete_facade',
      hexA: 0x9c9282,
      hexB: 0xc9bfae,
      roughLo: 0.48,
      roughHi: 0.86,
      freq: 0.75,
      bumpAmp: 0.55,
      aoNode: ao,
    }),
    tokyoWarmBrickMat: createPhotorealDielectricOp({
      name: 'koenji_tokyo_terracotta_tile',
      hexA: 0x8b6750,
      hexB: 0xb88f72,
      roughLo: 0.46,
      roughHi: 0.84,
      freq: 0.9,
      bumpAmp: 0.58,
      aoNode: ao,
    }),
    tokyoSlateWallMat: createPhotorealDielectricOp({
      name: 'koenji_tokyo_midrise_slate',
      hexA: 0x76787a,
      hexB: 0xa4a6a8,
      roughLo: 0.46,
      roughHi: 0.84,
      freq: 0.7,
      bumpAmp: 0.52,
      aoNode: ao,
    }),
    tokyoGoldenWindowMat: createPhotorealDielectricOp({
      name: 'koenji_tokyo_sunlit_window',
      hexA: 0x9a7f52,
      hexB: 0xd6b478,
      roughLo: 0.16,
      roughHi: 0.48,
      freq: 1.1,
      bumpAmp: 0.24,
      aoNode: ao,
    }),
    foliageLushMat: createPhotorealDielectricOp({
      name: 'koenji_street_tree_foliage',
      hexA: 0x263f1c,
      hexB: 0x5c7c32,
      roughLo: 0.48,
      roughHi: 0.9,
      freq: 2.8,
      bumpAmp: 1.05,
      aoNode: ao,
    }),
    treeBarkMat: createPhotorealDielectricOp({
      name: 'koenji_street_tree_bark',
      hexA: 0x463a30,
      hexB: 0x6e5c4d,
      roughLo: 0.55,
      roughHi: 0.92,
      freq: 2.4,
      bumpAmp: 0.78,
      aoNode: ao,
    }),
  };
}

function createLawLightweightMaterials(): KoenjiMaterialSuite {
  const mk = (name: string, colorHex: number, metalness = 0, roughness = 0.7): THREE.MeshStandardMaterial =>
    new THREE.MeshStandardMaterial({ name, color: colorHex, metalness, roughness });

  return {
    ballastMat: mk('koenji_ballast_gravel', 0x565048),
    platformTileMat: mk('koenji_platform_concrete_tile', 0x86827a),
    concreteCopingMat: mk('koenji_platform_coping', 0x9e9a92),
    tactileYellowMat: mk('koenji_tactile_braille_yellow', 0xcfa228),
    sleeperConcreteMat: mk('koenji_concrete_sleeper', 0x7e7a72),
    railSteelMat: mk('koenji_rail_steel', 0xc8ced4, 0.93, 0.34),
    brushedStainlessMat: mk('koenji_brushed_stainless', 0xd2d7dc, 0.93, 0.28),
    columnCreamMat: mk('koenji_column_painted_concrete', 0xbdb8aa),
    columnSageGreenMat: mk('koenji_column_sage_trim', 0x5d8270),
    columnHazardMat: mk('koenji_column_hazard_stripe', 0xc4604e),
    darkPaintedSteelMat: mk('koenji_canopy_dark_steel', 0x4e555d),
    midPaintedSteelMat: mk('koenji_structural_grey_steel', 0x6f767e),
    canopyRoofMat: mk('koenji_corrugated_roof_deck', 0x5c636b),
    galvCableTrayMat: mk('koenji_galvanized_cable_tray', 0x838b93),
    whiteEnamelMat: mk('koenji_offwhite_enamel_cabinet', 0xc6c2b6),
    chuoOrangeEnamelMat: mk('koenji_chuo_vermilion_enamel', 0xc24024),
    jrGreenEnamelMat: mk('koenji_jr_east_green_enamel', 0x2d7e45),
    darkCharcoalDielectricMat: mk('koenji_charcoal_trim_housing', 0x3b3d42),
    umbrellaFabricMat: mk('koenji_umbrella_navy_nylon', 0x313a4e),
    timberBenchMat: mk('koenji_varnished_bench_timber', 0x885c36),
    tintedGlassMat: mk('koenji_train_tinted_glass', 0x24323a, 0, 0.1),
    clearDoorGlassMat: mk('koenji_psd_safety_glass', 0x68808a, 0, 0.1),
    fluorescentTubeMat: mk('koenji_cool_fluorescent_tube', 0xe8f4ff),
    greenStatusLedMat: mk('koenji_psd_green_status_led', 0x66ea92),
    hangingKoenjiSignMat: mk('koenji_hanging_sign_lightbox', 0xd6d1c6),
    columnVerticalSignMat: mk('koenji_column_vertical_sign', 0xd4cfc4),
    ledDeparture4Mat: mk('koenji_led_departure_matrix_4', 0x2c2e30),
    ledDeparture3Mat: mk('koenji_led_departure_matrix_3', 0x2c2e30),
    vendingWarmFrontMat: mk('koenji_vending_display_warm', 0xcac6bc),
    vendingCoolFrontMat: mk('koenji_vending_display_cool', 0xbec6ce),
    coffeePosterMat: mk('koenji_coffee_side_poster', 0x7c2420),
    recycleStickerMat: mk('koenji_recycle_bin_panel', 0x3b3835),
    psdCabinetGraphicMat: mk('koenji_psd_cabinet_face', 0xc2bcb0),
    psdStripeGraphicMat: mk('koenji_psd_chuo_stripe_decal', 0xc43c24),
    psdPuttyMat: mk('koenji_psd_putty_housing', 0xbab4a7),
    boardingMarkerMat: mk('koenji_boarding_floor_decal', 0xa85240),
    karaokeBillboardMat: mk('koenji_karaoke_billboard', 0xc84b2c),
    dentalSignMat: mk('koenji_dental_clinic_sign', 0xd4d0c7),
    junjoArchSignMat: mk('koenji_junjo_arch_sign', 0xcfcac0),
    track4PlacardMat: mk('koenji_track_4_placard', 0xd2cdc2),
    tokyoBeigeWallMat: mk('koenji_tokyo_concrete_facade', 0xb4aa98),
    tokyoWarmBrickMat: mk('koenji_tokyo_terracotta_tile', 0xa27b61),
    tokyoSlateWallMat: mk('koenji_tokyo_midrise_slate', 0x8d8f91),
    tokyoGoldenWindowMat: mk('koenji_tokyo_sunlit_window', 0xb89a65),
    foliageLushMat: mk('koenji_street_tree_foliage', 0x527435),
    treeBarkMat: mk('koenji_street_tree_bark', 0x5a4b3e),
  };
}

export function buildKoenjiStationGroup(mats: KoenjiMaterialSuite): THREE.Group {
  const root = new THREE.Group();
  root.name = 'koenji_golden_photoreal_root';

  // =========================================================================
  // 1. ROOT GROUND BALLAST FOUNDATION (`track_ballast_bed`, max.y = 0.000m)
  // =========================================================================
  addTaggedMesh(root, {
    name: 'track_ballast_bed',
    geometry: createChamferSolidGeometry(62.0, 0.8, 66.0, 0.03),
    material: mats.ballastMat,
    pos: [13.5, -0.4, -17.0],
    attachment: 'ground',
  });

  // =========================================================================
  // 2. ELEVATED ISLAND PLATFORM DECK (`platform_deck`, max.y = +1.100m)
  //    Gauge `platform_height`: 1.100 - 0.000 = 1.100m (band [1.05, 1.15])
  // =========================================================================
  addTaggedMesh(root, {
    name: 'platform_deck',
    geometry: createChamferSolidGeometry(6.48, 1.15, 54.0, 0.024),
    material: mats.platformTileMat,
    pos: [-1.82, 0.525, -17.0], // X: [-5.06, +1.42], Y: [-0.050, +1.100], Z: [-44.0, +10.0]
    attachment: 'anchor',
    supportParent: 'track_ballast_bed',
  });

  // Trackside concrete coping edge slabs (overhanging 80mm, embedded 40mm into platform_deck sides)
  addTaggedMesh(root, {
    name: 'platform_coping_right',
    geometry: createChamferSolidGeometry(0.12, 0.14, 53.6, 0.015),
    material: mats.concreteCopingMat,
    pos: [1.44, 1.02, -17.0], // X: [1.38, 1.50] -> 40mm embed in platform_deck (+1.42), Y: [0.95, 1.09]
    attachment: 'anchor',
    supportParent: 'platform_deck',
  });
  addTaggedMesh(root, {
    name: 'platform_coping_left',
    geometry: createChamferSolidGeometry(0.12, 0.14, 53.6, 0.015),
    material: mats.concreteCopingMat,
    pos: [-5.08, 1.02, -17.0], // X: [-5.14, -5.02] -> 40mm embed in platform_deck (-5.06)
    attachment: 'anchor',
    supportParent: 'platform_deck',
  });

  // Yellow Embossed Tactile Braille Strips (`tactile_strip`: exact 0.300m width!)
  // Gauge `tactile_tile_width`: min-span-xz = 0.300m (band [0.285, 0.315])
  addTaggedMesh(root, {
    name: 'tactile_strip',
    geometry: createChamferSolidGeometry(0.3, 0.022, 51.0, 0.004),
    material: mats.tactileYellowMat,
    pos: [0.54, 1.106, -17.0], // Y: [1.095, 1.117] -> 5mm rest embed on platform_deck
    attachment: 'rest',
    supportParent: 'platform_deck',
  });
  addTaggedMesh(root, {
    name: 'tactile_strip_left',
    geometry: createChamferSolidGeometry(0.3, 0.022, 51.0, 0.004),
    material: mats.tactileYellowMat,
    pos: [-4.18, 1.106, -17.0],
    attachment: 'rest',
    supportParent: 'platform_deck',
  });

  // Recessed drainage / sensor channel strip between right tactile strip and screen doors
  addTaggedMesh(root, {
    name: 'platform_drain_strip_r',
    geometry: createChamferSolidGeometry(0.09, 0.018, 50.6, 0.003),
    material: mats.darkPaintedSteelMat,
    pos: [0.86, 1.103, -17.0], // Y: [1.094, 1.112] -> 6mm rest embed
    attachment: 'rest',
    supportParent: 'platform_deck',
  });

  // Red/White Chuo Line 4-Door Boarding Markers on platform floor
  const boardingZs = [1.4, -5.4, -12.2, -19.0];
  boardingZs.forEach((bz, idx) => {
    addTaggedMesh(root, {
      name: `boarding_marker_0${idx + 1}`,
      geometry: createSignBoxGeometry(0.28, 0.014, 0.38),
      material: mats.boardingMarkerMat,
      pos: [0.16, 1.102, bz], // Y: [1.095, 1.109] -> 5mm rest embed
      attachment: 'rest',
      supportParent: 'platform_deck',
    });
  });

  // =========================================================================
  // 3. ADJACENT TRACKS & JR 1.067m NARROW-GAUGE STEEL RAILS
  //    Gauge `rail_gauge`: inner-gap-x(`rail_inner_l`, `rail_inner_r`) = 1.067m
  // =========================================================================
  const sleeperGeom = createChamferSolidGeometry(2.0, 0.16, 0.24, 0.014);
  for (let i = 0; i < 24; i++) {
    const sz = 8.0 - i * 2.15;
    addTaggedMesh(root, {
      name: `sleeper_t4_${String(i + 1).padStart(2, '0')}`,
      geometry: sleeperGeom,
      material: mats.sleeperConcreteMat,
      pos: [2.85, 0.072, sz], // Y: [-0.008, +0.152] -> 8mm rest embed on track_ballast_bed
      attachment: 'rest',
      supportParent: 'track_ballast_bed',
    });
    if (i % 2 === 0) {
      addTaggedMesh(root, {
        name: `sleeper_exp_${String(i + 1).padStart(2, '0')}`,
        geometry: sleeperGeom,
        material: mats.sleeperConcreteMat,
        pos: [6.25, 0.072, sz],
        attachment: 'rest',
        supportParent: 'track_ballast_bed',
      });
      addTaggedMesh(root, {
        name: `sleeper_t3_${String(i + 1).padStart(2, '0')}`,
        geometry: sleeperGeom,
        material: mats.sleeperConcreteMat,
        pos: [-6.55, 0.072, sz],
        attachment: 'rest',
        supportParent: 'track_ballast_bed',
      });
    }
  }

  // Track 4 primary gauge rails (`rail_inner_l` & `rail_inner_r`):
  // Center X = 2.85m, rail width = 0.066m -> inner faces at 2.85 +/- 0.5335 -> centers at 2.2835 & 3.4165!
  // Measured inner gap = (3.4165 - 0.033) - (2.2835 + 0.033) = 3.3835 - 2.3165 = 1.0670m!
  const mainRailGeom = createIBeamAlongZGeometry(0.066, 0.15, 51.0, 0.026, 0.024);
  addTaggedMesh(root, {
    name: 'rail_inner_l',
    geometry: mainRailGeom,
    material: mats.railSteelMat,
    pos: [2.2835, 0.212, -16.8], // Y: [0.137, 0.287] -> 15mm anchored into sleepers (0.152)
    attachment: 'anchor',
    supportParent: 'sleeper_t4_06',
  });
  addTaggedMesh(root, {
    name: 'rail_inner_r',
    geometry: mainRailGeom,
    material: mats.railSteelMat,
    pos: [3.4165, 0.212, -16.8],
    attachment: 'anchor',
    supportParent: 'sleeper_t4_06',
  });

  // Adjacent Express Track rails (X = 6.25 +/- 0.5665) & Track 3 rails (X = -6.55 +/- 0.5665)
  addTaggedMesh(root, {
    name: 'rail_exp_l',
    geometry: mainRailGeom,
    material: mats.railSteelMat,
    pos: [5.6835, 0.212, -16.8],
    attachment: 'anchor',
    supportParent: 'sleeper_exp_05',
  });
  addTaggedMesh(root, {
    name: 'rail_exp_r',
    geometry: mainRailGeom,
    material: mats.railSteelMat,
    pos: [6.8165, 0.212, -16.8],
    attachment: 'anchor',
    supportParent: 'sleeper_exp_05',
  });
  addTaggedMesh(root, {
    name: 'rail_t3_l',
    geometry: mainRailGeom,
    material: mats.railSteelMat,
    pos: [-7.1165, 0.212, -16.8],
    attachment: 'anchor',
    supportParent: 'sleeper_t3_05',
  });
  addTaggedMesh(root, {
    name: 'rail_t3_r',
    geometry: mainRailGeom,
    material: mats.railSteelMat,
    pos: [-5.9835, 0.212, -16.8],
    attachment: 'anchor',
    supportParent: 'sleeper_t3_05',
  });

  // =========================================================================
  // 4. FOREGROUND & BAY CONCRETE COLUMNS (`canopy_col_01`, `canopy_col_02`, ...)
  //    Gauge `column_bay_spacing`: 6.500m center-to-center (band [5.5, 7.5])
  //    Gauge `canopy_clearance`: `canopy_beam_01.min.y` (4.450) - 1.100 = 3.350m
  // =========================================================================
  const colShaftGeom = createChamferSolidGeometry(0.46, 1.86, 0.46, 0.024);
  const colBandGeom = createChamferSolidGeometry(0.47, 0.28, 0.47, 0.018);
  const colHazardGeom = createChamferSolidGeometry(0.465, 0.4, 0.465, 0.036);
  const colCapGeom = createChamferSolidGeometry(0.46, 0.62, 0.46, 0.02);
  const colPlinthGeom = createChamferSolidGeometry(0.62, 0.12, 0.68, 0.016);
  const transverseBeamGeom = createIBeamAlongXGeometry(6.8, 0.26, 0.26, 0.028, 0.026);

  KOENJI_COLUMN_ZS.forEach((cz, idx) => {
    const tag = String(idx + 1).padStart(2, '0');
    const colX = -2.72;

    // Base concrete plinth: Y [1.092, 1.212] (8mm rest embed on platform_deck)
    addTaggedMesh(root, {
      name: `col_plinth_${tag}`,
      geometry: colPlinthGeom,
      material: mats.concreteCopingMat,
      pos: [colX, 1.152, cz],
      attachment: 'rest',
      supportParent: 'platform_deck',
    });

    // Lower sage-green band: Y [1.190, 1.470] (22mm anchored into plinth)
    addTaggedMesh(root, {
      name: `col_green_lo_${tag}`,
      geometry: colBandGeom,
      material: mats.columnSageGreenMat,
      pos: [colX, 1.33, cz],
      attachment: 'anchor',
      supportParent: `col_plinth_${tag}`,
    });

    // Main chamfered painted concrete column (`canopy_col_01`, `canopy_col_02`, ...): Y [1.440, 3.300]
    addTaggedMesh(root, {
      name: `canopy_col_${tag}`,
      geometry: colShaftGeom,
      material: mats.columnCreamMat,
      pos: [colX, 2.37, cz],
      attachment: 'anchor',
      supportParent: `col_green_lo_${tag}`,
    });

    // Upper sage-green band: Y [3.270, 3.550] (visible right above vertical sign in hero-01!)
    addTaggedMesh(root, {
      name: `col_green_hi_${tag}`,
      geometry: colBandGeom,
      material: mats.columnSageGreenMat,
      pos: [colX, 3.41, cz],
      attachment: 'anchor',
      supportParent: `canopy_col_${tag}`,
    });

    // Red/white 45deg hazard chevron collar: Y [3.520, 3.920] (visible at top-left of hero-01!)
    addTaggedMesh(root, {
      name: `col_hazard_top_${tag}`,
      geometry: colHazardGeom,
      material: mats.columnHazardMat,
      pos: [colX, 3.72, cz],
      attachment: 'anchor',
      supportParent: `col_green_hi_${tag}`,
    });

    // Column upper capital connecting hazard band to canopy beam: Y [3.870, 4.490]
    addTaggedMesh(root, {
      name: `col_capital_${tag}`,
      geometry: colCapGeom,
      material: mats.columnCreamMat,
      pos: [colX, 4.18, cz],
      attachment: 'anchor',
      supportParent: `col_hazard_top_${tag}`,
    });

    // Transverse steel canopy I-beam (`canopy_beam_01` .. `06`): Y [4.450, 4.710] -> exact 3.350m clearance!
    addTaggedMesh(root, {
      name: `canopy_beam_${tag}`,
      geometry: transverseBeamGeom,
      material: mats.darkPaintedSteelMat,
      pos: [-1.8, 4.58, cz],
      attachment: 'anchor',
      supportParent: `col_capital_${tag}`,
    });
  });

  // Vertical Illuminated Station Sign `JC 07 こうえんじ 高円寺` on `+X` face of `canopy_col_01` & `canopy_col_03`
  for (const [idx, cz] of [
    [1, KOENJI_COLUMN_ZS[0]],
    [3, KOENJI_COLUMN_ZS[2]],
  ] as const) {
    const tag = String(idx).padStart(2, '0');
    addTaggedMesh(root, {
      name: `col_vertical_sign_${tag}`,
      geometry: createSignBoxGeometry(0.034, 1.44, 0.3),
      material: mats.columnVerticalSignMat,
      pos: [-2.483, 2.42, cz],
      attachment: 'anchor',
      supportParent: `canopy_col_${tag}`,
    });
  }

  // Hero Foreground Dark Folded Umbrella leaning neatly against `col_plinth_01` / `canopy_col_01`!
  addTaggedMesh(root, {
    name: 'hero_umbrella_body',
    geometry: createWatertightCylinderY(0.018, 0.038, 0.72, 10),
    material: mats.umbrellaFabricMat,
    pos: [-2.41, 1.54, 3.22],
    rot: [-0.08, 0.0, 0.14], // Bottom tip rests into col_plinth_01, top leans toward column +X face
    attachment: 'anchor',
    supportParent: 'col_plinth_01',
  });
  addTaggedMesh(root, {
    name: 'hero_umbrella_handle',
    geometry: createChamferSolidGeometry(0.026, 0.16, 0.068, 0.006),
    material: mats.timberBenchMat,
    pos: [-2.46, 1.94, 3.19],
    rot: [-0.08, 0.0, 0.14],
    attachment: 'anchor',
    supportParent: 'hero_umbrella_body',
  });

  // =========================================================================
  // 5. FULL CANOPY ROOF, PURLINS, STEEL LADDER CABLE TRAY & TWIN FLUORESCENTS
  // =========================================================================
  const purlinXs = [-4.95, -3.45, -1.8, -0.25, 1.32];
  const purlinGeom = createIBeamAlongZGeometry(0.14, 0.18, 38.6, 0.022, 0.02);
  purlinXs.forEach((px, idx) => {
    addTaggedMesh(root, {
      name: `canopy_purlin_0${idx + 1}`,
      geometry: purlinGeom,
      material: mats.midPaintedSteelMat,
      pos: [px, 4.77, -13.2], // Y: [4.68, 4.86] -> 30mm anchored into canopy_beam top (4.71)
      attachment: 'anchor',
      supportParent: 'canopy_beam_01',
    });
  });

  // Corrugated steel canopy roof slab above purlins (Y ~ [4.83, 5.04], 30mm anchored onto purlins)
  addTaggedMesh(root, {
    name: 'canopy_roof_deck',
    geometry: createCorrugatedRoofSlabGeometry(6.88, 0.06, 0.018, 39.2, 22, 0.07),
    material: mats.canopyRoofMat,
    pos: [-1.8, 4.87, -13.2],
    attachment: 'anchor',
    supportParent: 'canopy_purlin_03',
  });

  // Outer right & left canopy steel eaves fascia trim girders
  addTaggedMesh(root, {
    name: 'canopy_eaves_fascia_r',
    geometry: createChamferSolidGeometry(0.1, 0.24, 39.2, 0.014),
    material: mats.midPaintedSteelMat,
    pos: [1.56, 4.78, -13.2], // X: [1.51, 1.61] -> 90mm anchored into canopy_beam (+1.60) & roof (+1.64)
    attachment: 'anchor',
    supportParent: 'canopy_beam_01',
  });
  addTaggedMesh(root, {
    name: 'canopy_eaves_fascia_l',
    geometry: createChamferSolidGeometry(0.11, 0.24, 39.2, 0.014),
    material: mats.midPaintedSteelMat,
    pos: [-5.2, 4.78, -13.2],
    attachment: 'anchor',
    supportParent: 'canopy_beam_01',
  });

  // Overhead 3D Galvanized Steel Ladder Cable Tray (prominent in upper-left-center of hero-01!)
  KOENJI_COLUMN_ZS.forEach((cz, idx) => {
    addTaggedMesh(root, {
      name: `cable_tray_hanger_0${idx + 1}`,
      geometry: createChamferSolidGeometry(0.48, 0.16, 0.045, 0.006),
      material: mats.galvCableTrayMat,
      pos: [-1.62, 4.39, cz + 0.18], // Y: [4.31, 4.47], Z touches canopy_beam (+0.13) -> 20mm anchor!
      attachment: 'anchor',
      supportParent: `canopy_beam_0${idx + 1}`,
    });
  });

  const trayRailGeom = createChamferSolidGeometry(0.036, 0.065, 36.4, 0.006);
  addTaggedMesh(root, {
    name: 'cable_tray_rail_l',
    geometry: trayRailGeom,
    material: mats.galvCableTrayMat,
    pos: [-1.82, 4.31, -13.2], // Y: [4.2775, 4.3425] -> 32mm anchored into cable_tray_hanger
    attachment: 'anchor',
    supportParent: 'cable_tray_hanger_01',
  });
  addTaggedMesh(root, {
    name: 'cable_tray_rail_r',
    geometry: trayRailGeom,
    material: mats.galvCableTrayMat,
    pos: [-1.42, 4.31, -13.2],
    attachment: 'anchor',
    supportParent: 'cable_tray_hanger_01',
  });

  const trayRungGeom = createChamferSolidGeometry(0.43, 0.024, 0.036, 0.004);
  for (let r = 0; r < 26; r++) {
    const rz = 4.2 - r * 1.35;
    addTaggedMesh(root, {
      name: `cable_tray_rung_${String(r + 1).padStart(2, '0')}`,
      geometry: trayRungGeom,
      material: mats.galvCableTrayMat,
      pos: [-1.62, 4.3, rz], // X: [-1.835, -1.405] -> 33mm anchored into both side rails!
      attachment: 'anchor',
      supportParent: 'cable_tray_rail_l',
    });
  }

  // Twin Rows of Cool-White Linear Fluorescent Light Fixtures (Right walkway X = -0.25, Left walkway X = -3.45)
  const fluorHousingGeom = createChamferSolidGeometry(0.24, 0.055, 2.45, 0.008);
  const fluorTubeGeom = createChamferSolidGeometry(0.034, 0.032, 2.32, 0.008);
  for (let bay = 0; bay < 5; bay++) {
    const fz = -0.2 - bay * 6.5;
    for (const [sideTag, fx, purlinParent] of [
      ['r', -0.25, 'canopy_purlin_04'],
      ['l', -3.45, 'canopy_purlin_02'],
    ] as const) {
      const hName = `fluor_housing_${sideTag}_0${bay + 1}`;
      // Suspension stem from purlin (Y 4.68) down to housing (Y 4.42)
      const stemName = `fluor_stem_${sideTag}_0${bay + 1}`;
      addTaggedMesh(root, {
        name: stemName,
        geometry: createChamferSolidGeometry(0.05, 0.3, 0.08, 0.006),
        material: mats.midPaintedSteelMat,
        pos: [fx, 4.56, fz], // Y: [4.41, 4.71] -> 30mm anchored into purlin (4.68)
        attachment: 'anchor',
        supportParent: purlinParent,
      });
      addTaggedMesh(root, {
        name: hName,
        geometry: fluorHousingGeom,
        material: mats.whiteEnamelMat,
        pos: [fx, 4.41, fz], // Y: [4.3825, 4.4375] -> 27.5mm anchored into stem
        attachment: 'anchor',
        supportParent: stemName,
      });
      // Twin cool-white glowing fluorescent tubes
      addTaggedMesh(root, {
        name: `fluor_tube_${sideTag}_0${bay + 1}_a`,
        geometry: fluorTubeGeom,
        material: mats.fluorescentTubeMat,
        pos: [fx - 0.055, 4.376, fz], // Y: [4.360, 4.392] -> 9.5mm anchored into housing
        attachment: 'anchor',
        supportParent: hName,
        castShadow: false,
      });
      addTaggedMesh(root, {
        name: `fluor_tube_${sideTag}_0${bay + 1}_b`,
        geometry: fluorTubeGeom,
        material: mats.fluorescentTubeMat,
        pos: [fx + 0.055, 4.376, fz],
        attachment: 'anchor',
        supportParent: hName,
        castShadow: false,
      });
    }
  }

  // =========================================================================
  // 6. OVERHEAD HANGING STATION SIGN (`JC 07 高円寺`) & LED DEPARTURE BOARDS
  // =========================================================================
  // Hero longitudinal illuminated `高円寺` station sign board in upper-left foreground (X = -2.02, Z in [0.95, 3.15])
  for (const [hIdx, hz] of [
    [1, 1.35],
    [2, 2.75],
  ] as const) {
    addTaggedMesh(root, {
      name: `koenji_sign_hanger_0${hIdx}`,
      geometry: createChamferSolidGeometry(0.05, 0.94, 0.05, 0.006),
      material: mats.darkPaintedSteelMat,
      pos: [-1.84, 4.25, hz], // Y: [3.78, 4.72], X=-1.84 touches canopy_purlin_03 (-1.80 +/- 0.07) -> 40mm anchor!
      attachment: 'anchor',
      supportParent: 'canopy_purlin_03',
    });
  }
  addTaggedMesh(root, {
    name: 'koenji_hanging_sign_housing',
    geometry: createChamferSolidGeometry(0.14, 0.72, 2.24, 0.016),
    material: mats.darkCharcoalDielectricMat,
    pos: [-1.84, 3.47, 2.05], // Y: [3.11, 3.83] -> 50mm anchored into sign hangers
    attachment: 'anchor',
    supportParent: 'koenji_sign_hanger_01',
  });
  addTaggedMesh(root, {
    name: 'koenji_hanging_sign_face',
    geometry: createSignBoxGeometry(0.032, 0.66, 2.16),
    material: mats.hangingKoenjiSignMat,
    pos: [-1.766, 3.47, 2.05], // X: [-1.782, -1.750] -> 12mm anchored into housing (+X = -1.770)!
    attachment: 'anchor',
    supportParent: 'koenji_hanging_sign_housing',
  });
  // Underside outrigger lamp arms below `高円寺` sign (matching hero-01!)
  for (const [lIdx, lz] of [
    [1, 1.45],
    [2, 2.65],
  ] as const) {
    addTaggedMesh(root, {
      name: `koenji_sign_lamp_arm_0${lIdx}`,
      geometry: createChamferSolidGeometry(0.34, 0.035, 0.04, 0.005),
      material: mats.midPaintedSteelMat,
      pos: [-1.66, 3.105, lz], // X: [-1.83, -1.49], Y: [3.0875, 3.1225] -> 12.5mm anchored into housing
      attachment: 'anchor',
      supportParent: 'koenji_hanging_sign_housing',
    });
  }

  // Mid-Platform Transverse LED Departure Display (`17:26 高尾 12両 / 17:32 青梅 12両`) at Z = -8.2m
  addTaggedMesh(root, {
    name: 'led_departure_4_hanger',
    geometry: createChamferSolidGeometry(0.95, 0.62, 0.05, 0.008),
    material: mats.darkPaintedSteelMat,
    pos: [-0.75, 4.18, -8.2], // Anchored into canopy_purlin_04 (X = -0.25? Let's span X [-1.85, -0.20] via crossbar!)
    attachment: 'anchor',
    supportParent: 'led_departure_crossbar',
  });
  addTaggedMesh(root, {
    name: 'led_departure_crossbar',
    geometry: createChamferSolidGeometry(3.4, 0.09, 0.09, 0.01),
    material: mats.darkPaintedSteelMat,
    pos: [-1.85, 4.46, -8.2], // Overlaps cable_tray_rail_l/r or let's raise to Y=4.66 to anchor 20mm into canopy_purlins!
    attachment: 'anchor',
    supportParent: 'canopy_purlin_03',
  });
  // Adjust crossbar & hanger cleanly so crossbar anchors 25mm into canopy_purlin_03 & 04 (Y 4.68..4.86)
  const crossbar = root.getObjectByName('led_departure_crossbar')!;
  crossbar.position.set(-1.85, 4.66, -8.2); // Y: [4.615, 4.705] -> 25mm anchored into canopy_purlin_02/03/04!
  const hanger4 = root.getObjectByName('led_departure_4_hanger')!;
  hanger4.position.set(-0.75, 4.33, -8.2); // Y: [4.02, 4.64] -> 25mm anchored into crossbar!

  addTaggedMesh(root, {
    name: 'led_departure_4_housing',
    geometry: createChamferSolidGeometry(1.52, 0.44, 0.16, 0.014),
    material: mats.darkCharcoalDielectricMat,
    pos: [-0.75, 3.83, -8.2], // Y: [3.61, 4.05] -> 30mm anchored into hanger4
    attachment: 'anchor',
    supportParent: 'led_departure_4_hanger',
  });
  addTaggedMesh(root, {
    name: 'led_departure_4_screen',
    geometry: createSignBoxGeometry(1.44, 0.36, 0.032),
    material: mats.ledDeparture4Mat,
    pos: [-0.75, 3.83, -8.114], // Z: [-8.130, -8.098] -> 10mm anchored into housing (+Z = -8.120)
    attachment: 'anchor',
    supportParent: 'led_departure_4_housing',
    castShadow: false,
  });

  // Companion Track 3 LED Departure Board on left walkway (X = -3.15, Z = -8.2m)
  addTaggedMesh(root, {
    name: 'led_departure_3_hanger',
    geometry: createChamferSolidGeometry(0.65, 0.62, 0.05, 0.008),
    material: mats.darkPaintedSteelMat,
    pos: [-3.15, 4.33, -8.2],
    attachment: 'anchor',
    supportParent: 'led_departure_crossbar',
  });
  addTaggedMesh(root, {
    name: 'led_departure_3_housing',
    geometry: createChamferSolidGeometry(1.18, 0.38, 0.15, 0.014),
    material: mats.darkCharcoalDielectricMat,
    pos: [-3.15, 3.86, -8.2],
    attachment: 'anchor',
    supportParent: 'led_departure_3_hanger',
  });
  addTaggedMesh(root, {
    name: 'led_departure_3_screen',
    geometry: createSignBoxGeometry(1.1, 0.31, 0.032),
    material: mats.ledDeparture3Mat,
    pos: [-3.15, 3.86, -8.119],
    attachment: 'anchor',
    supportParent: 'led_departure_3_housing',
    castShadow: false,
  });

  // Track `4` hanging square placard further down platform (Z = -16.45, anchored under canopy_beam_04)
  addTaggedMesh(root, {
    name: 'track_4_placard_box',
    geometry: createSignBoxGeometry(0.42, 0.42, 0.08),
    material: mats.track4PlacardMat,
    pos: [-0.45, 4.26, -16.45], // Y: [4.05, 4.47] -> 20mm anchored into canopy_beam_04 (4.45)
    attachment: 'anchor',
    supportParent: 'canopy_beam_04',
  });

  // =========================================================================
  // 7. LEFT-CENTER OPERATIONAL PROPS: RECYCLING BIN, TWIN VENDING MACHINES,
  //    WOODEN PLATFORM BENCHES & MID-PLATFORM STAIRWELL KIOSK
  // =========================================================================
  // Dark Metallic Recycling Bin (`リサイクル`) at Z = -0.25m, X = -2.24m
  addTaggedMesh(root, {
    name: 'recycle_bin_body',
    geometry: createChamferSolidGeometry(0.56, 0.78, 0.62, 0.018),
    material: mats.darkCharcoalDielectricMat,
    pos: [-2.24, 1.485, -0.25], // Y: [1.095, 1.875] -> 5mm rest embed on platform_deck
    attachment: 'rest',
    supportParent: 'platform_deck',
  });
  addTaggedMesh(root, {
    name: 'recycle_bin_front_panel',
    geometry: createSignBoxGeometry(0.48, 0.7, 0.028),
    material: mats.recycleStickerMat,
    pos: [-2.24, 1.485, 0.064], // Z: [0.050, 0.078] -> 10mm anchored into +Z face (0.060)
    attachment: 'anchor',
    supportParent: 'recycle_bin_body',
  });
  addTaggedMesh(root, {
    name: 'recycle_bin_upper_hood',
    geometry: createChamferSolidGeometry(0.54, 0.24, 0.58, 0.024),
    material: mats.psdPuttyMat,
    pos: [-2.24, 1.975, -0.25], // Y: [1.855, 2.095] -> 20mm anchored into recycle_bin_body
    attachment: 'anchor',
    supportParent: 'recycle_bin_body',
  });
  for (const [rIdx, rz] of [
    [1, -0.12],
    [2, -0.38],
  ] as const) {
    addTaggedMesh(root, {
      name: `recycle_slot_ring_0${rIdx}`,
      geometry: createChamferSolidGeometry(0.032, 0.14, 0.14, 0.025),
      material: mats.brushedStainlessMat,
      pos: [-1.964, 1.98, rz], // X: [-1.980, -1.948] -> 10mm anchored into +X face (-1.970)
      attachment: 'anchor',
      supportParent: 'recycle_bin_upper_hood',
    });
  }

  // Vending Machine 1 (Cream-White + `珈琲 BLACK KŌENJI COFFEE` crimson side poster facing +Z!)
  addTaggedMesh(root, {
    name: 'vending_machine_body_01',
    geometry: createChamferSolidGeometry(0.76, 1.86, 1.06, 0.02),
    material: mats.whiteEnamelMat,
    pos: [-2.22, 2.025, -1.24], // Z: [-1.77, -0.71] (150mm clear of recycle bin!), Y: [1.095, 2.955]
    attachment: 'rest',
    supportParent: 'platform_deck',
  });
  addTaggedMesh(root, {
    name: 'vending_coffee_poster_01',
    geometry: createSignBoxGeometry(0.68, 1.04, 0.03),
    material: mats.coffeePosterMat,
    pos: [-2.22, 2.38, -0.705], // Z: [-0.720, -0.690] -> 10mm anchored into +Z face (-0.710), well above recycle bin!
    attachment: 'anchor',
    supportParent: 'vending_machine_body_01',
  });
  addTaggedMesh(root, {
    name: 'vending_display_front_01',
    geometry: createSignBoxGeometry(0.034, 1.76, 0.98),
    material: mats.vendingWarmFrontMat,
    pos: [-1.833, 2.03, -1.24], // X: [-1.850, -1.816] -> 10mm anchored into +X face (-1.840)
    attachment: 'anchor',
    supportParent: 'vending_machine_body_01',
  });

  // Vending Machine 2 (White/Blue Trim Drink Machine)
  addTaggedMesh(root, {
    name: 'vending_machine_body_02',
    geometry: createChamferSolidGeometry(0.76, 1.86, 1.06, 0.02),
    material: mats.whiteEnamelMat,
    pos: [-2.22, 2.025, -2.42], // Z: [-2.95, -1.89] (120mm clear of vending_01 & 200mm clear of col_plinth_02!)
    attachment: 'rest',
    supportParent: 'platform_deck',
  });
  addTaggedMesh(root, {
    name: 'vending_display_front_02',
    geometry: createSignBoxGeometry(0.034, 1.76, 0.98),
    material: mats.vendingCoolFrontMat,
    pos: [-1.833, 2.03, -2.42],
    attachment: 'anchor',
    supportParent: 'vending_machine_body_02',
  });

  // Curved Wooden/Steel Platform Waiting Benches in Bay 2 (Z = -6.5m) & Bay 3 (Z = -13.2m)
  for (const [bIdx, bz] of [
    [1, -6.5],
    [2, -13.2],
  ] as const) {
    const legA = `bench_leg_${bIdx}a`;
    const legB = `bench_leg_${bIdx}b`;
    addTaggedMesh(root, {
      name: legA,
      geometry: createChamferSolidGeometry(0.54, 0.42, 0.08, 0.012),
      material: mats.darkPaintedSteelMat,
      pos: [-2.25, 1.305, bz + 0.72], // Y: [1.095, 1.515] -> 5mm rest embed on platform_deck
      attachment: 'rest',
      supportParent: 'platform_deck',
    });
    addTaggedMesh(root, {
      name: legB,
      geometry: createChamferSolidGeometry(0.54, 0.42, 0.08, 0.012),
      material: mats.darkPaintedSteelMat,
      pos: [-2.25, 1.305, bz - 0.72],
      attachment: 'rest',
      supportParent: 'platform_deck',
    });
    const seatName = `bench_seat_0${bIdx}`;
    addTaggedMesh(root, {
      name: seatName,
      geometry: createChamferSolidGeometry(0.62, 0.065, 1.88, 0.016),
      material: mats.timberBenchMat,
      pos: [-2.25, 1.525, bz], // Y: [1.4925, 1.5575] -> 22.5mm anchored into legs
      attachment: 'anchor',
      supportParent: legA,
    });
    addTaggedMesh(root, {
      name: `bench_backrest_0${bIdx}`,
      geometry: createChamferSolidGeometry(0.08, 0.44, 1.84, 0.016),
      material: mats.timberBenchMat,
      pos: [-2.5, 1.75, bz], // Y: [1.53, 1.97] -> 27.5mm anchored into seat
      attachment: 'anchor',
      supportParent: seatName,
    });
  }

  // Mid-Platform Glass/Concrete Stairwell Enclosure at Z = -20.2m
  addTaggedMesh(root, {
    name: 'stairwell_parapet_wall',
    geometry: createChamferSolidGeometry(1.65, 1.18, 4.4, 0.022),
    material: mats.columnCreamMat,
    pos: [-2.25, 1.685, -20.2], // Z: [-22.4, -18.0] (clear of col_04 at -16.45 & col_05 at -22.95!)
    attachment: 'rest',
    supportParent: 'platform_deck',
  });
  addTaggedMesh(root, {
    name: 'stairwell_glass_screen',
    geometry: createChamferSolidGeometry(1.58, 1.15, 4.28, 0.016),
    material: mats.clearDoorGlassMat,
    pos: [-2.25, 2.82, -20.2], // Y: [2.245, 3.395] -> 30mm anchored into stairwell_parapet_wall (2.275)
    attachment: 'anchor',
    supportParent: 'stairwell_parapet_wall',
  });

  // =========================================================================
  // 8. RIGHT-SIDE AUTOMATIC PLATFORM SCREEN DOORS (`safety_handrail_top`, 1.10m)
  //    Gauge `safety_rail_height`: 2.200 - 1.100 = 1.100m (band [1.05, 1.15])
  //    Alternating solid Chuo cabinets, clear sliding glass gates, and 9-bar
  //    vertical balustrades casting long diagonal golden floor shadows!
  // =========================================================================
  const psdX = 1.18;

  // Continuous brushed aluminum / satin top handrail cap (`safety_handrail_top`, max.y = +2.200m!)
  addTaggedMesh(root, {
    name: 'safety_handrail_top',
    geometry: createChamferSolidGeometry(0.24, 0.056, 48.8, 0.014),
    material: mats.brushedStainlessMat,
    pos: [psdX, 2.172, -17.2], // Y: [2.144, 2.200] -> exact 1.100m above platform_deck (+1.100m)!
    attachment: 'anchor',
    supportParent: 'psd_cabinet_01',
  });

  // 13 Solid Door-Pocket Cabinets along X = 1.18m (`Z` spaced every 3.80m -> 1.80m cabinet + 2.00m opening)
  // Foreground cab_01 at Z = +3.55 -> openZ = +1.65 (framed sliding glass door) -> cab_02 at -0.25 -> openZ = -2.15 & -5.95 (9-bar balustrades!)
  const psdCabinetCount = 13;
  const psdPitchZ = 3.8;
  const psdStartZ = 3.55;

  const psdCabBodyGeom = createChamferSolidGeometry(0.22, 1.07, 1.8, 0.016);
  const psdCabFaceGeom = createSignBoxGeometry(0.028, 0.78, 1.72);
  const psdCabStripeGeom = createSignBoxGeometry(0.032, 0.14, 1.74);
  const psdCabHandleGeom = createChamferSolidGeometry(0.036, 0.11, 0.1, 0.005);
  const psdLedGeom = createChamferSolidGeometry(0.04, 0.024, 0.28, 0.004);
  const psdGlassGeom = createChamferSolidGeometry(0.05, 0.92, 1.94, 0.008);
  const psdGlassMullionGeom = createChamferSolidGeometry(0.066, 0.92, 0.06, 0.008);
  const psdRailBarHorizGeom = createChamferSolidGeometry(0.09, 0.13, 2.06, 0.012);
  const psdVerticalBarGeom = createChamferSolidGeometry(0.032, 0.75, 0.034, 0.006);

  for (let i = 0; i < psdCabinetCount; i++) {
    const cz = psdStartZ - i * psdPitchZ;
    const tag = String(i + 1).padStart(2, '0');
    const cabName = `psd_cabinet_${tag}`;

    // Cabinet main housing: Y [1.095, 2.165] -> 5mm rest embed on platform_deck & 21mm anchor with safety_handrail_top!
    addTaggedMesh(root, {
      name: cabName,
      geometry: psdCabBodyGeom,
      material: mats.psdPuttyMat,
      pos: [psdX, 1.63, cz],
      attachment: 'rest',
      supportParent: 'platform_deck',
    });

    // Detailed platform-facing (-X) cabinet door panel + separate 3D Chuo orange stripe & latch handles!
    if (i < 8) {
      addTaggedMesh(root, {
        name: `psd_cabinet_face_${tag}`,
        geometry: psdCabFaceGeom,
        material: mats.psdCabinetGraphicMat,
        pos: [psdX - 0.106, 1.52, cz], // Y: [1.13, 1.91], clean off-white cabinet doors
        attachment: 'anchor',
        supportParent: cabName,
      });
      addTaggedMesh(root, {
        name: `psd_cabinet_stripe_${tag}`,
        geometry: psdCabStripeGeom,
        material: mats.psdStripeGraphicMat,
        pos: [psdX - 0.106, 2.01, cz], // Y: [1.94, 2.08], dedicated 3D Chuo stripe with yellow warning & door decals!
        attachment: 'anchor',
        supportParent: cabName,
      });
      addTaggedMesh(root, {
        name: `psd_cabinet_handle_${tag}`,
        geometry: psdCabHandleGeom,
        material: mats.darkCharcoalDielectricMat,
        pos: [psdX - 0.114, 1.56, cz + 0.06], // 3D recessed dual latch block anchored into cabinet face
        attachment: 'anchor',
        supportParent: `psd_cabinet_face_${tag}`,
      });
      addTaggedMesh(root, {
        name: `psd_status_led_${tag}`,
        geometry: psdLedGeom,
        material: mats.greenStatusLedMat,
        pos: [psdX - 0.1, 2.125, cz - 0.55],
        attachment: 'anchor',
        supportParent: cabName,
        castShadow: false,
      });
    }

    // Opening between cabinet `i` and cabinet `i + 1`:
    // i = 0, 3, 6, 9: Clear Sliding Glass Gate with center meeting mullions (lets golden sunlight rectangle hit floor!)
    // i = 1, 2, 4, 5, 7, 8, ...: 9-Bar Vertical Balustrade Grille (casts crisp diagonal comb shadow bars across concrete tiles!)
    if (i < psdCabinetCount - 1) {
      const openZ = cz - psdPitchZ * 0.5;
      if (i % 3 === 0) {
        addTaggedMesh(root, {
          name: `psd_gate_header_${tag}`,
          geometry: psdRailBarHorizGeom,
          material: mats.chuoOrangeEnamelMat,
          pos: [psdX, 2.02, openZ],
          attachment: 'anchor',
          supportParent: cabName,
        });
        addTaggedMesh(root, {
          name: `psd_glass_gate_${tag}`,
          geometry: psdGlassGeom,
          material: mats.clearDoorGlassMat,
          pos: [psdX, 1.57, openZ],
          attachment: 'anchor',
          supportParent: `psd_gate_header_${tag}`,
          castShadow: false,
        });
        addTaggedMesh(root, {
          name: `psd_gate_mullion_${tag}`,
          geometry: psdGlassMullionGeom,
          material: mats.darkCharcoalDielectricMat,
          pos: [psdX, 1.54, openZ], // Y: [1.08, 2.00] -> anchored into platform_deck & psd_gate_header
          attachment: 'anchor',
          supportParent: 'platform_deck',
        });
      } else {
        const topBarName = `psd_grille_top_${tag}`;
        const botBarName = `psd_grille_bot_${tag}`;
        addTaggedMesh(root, {
          name: topBarName,
          geometry: psdRailBarHorizGeom,
          material: mats.chuoOrangeEnamelMat,
          pos: [psdX, 2.02, openZ],
          attachment: 'anchor',
          supportParent: cabName,
        });
        addTaggedMesh(root, {
          name: botBarName,
          geometry: psdRailBarHorizGeom,
          material: mats.psdPuttyMat,
          pos: [psdX, 1.2, openZ],
          attachment: 'anchor',
          supportParent: cabName,
        });
        for (let b = 0; b < 9; b++) {
          const bz = openZ + 0.8 - b * 0.2;
          addTaggedMesh(root, {
            name: `psd_bar_${tag}_${b + 1}`,
            geometry: psdVerticalBarGeom,
            material: mats.psdPuttyMat,
            pos: [psdX, 1.61, bz],
            attachment: 'anchor',
            supportParent: topBarName,
          });
        }
      }
    }
  }

  // Far Platform End Safety Fence across X at Z = -43.2m
  addTaggedMesh(root, {
    name: 'platform_end_fence',
    geometry: createChamferSolidGeometry(6.2, 1.12, 0.14, 0.014),
    material: mats.midPaintedSteelMat,
    pos: [-1.82, 1.655, -43.2],
    attachment: 'rest',
    supportParent: 'platform_deck',
  });

  // =========================================================================
  // 9. LEFT-SIDE PLATFORM BARRIER & ACTIVE JR E233 CHUO LINE COMMUTER TRAIN
  // =========================================================================
  const leftPsdX = -4.84;
  addTaggedMesh(root, {
    name: 'left_psd_top_rail',
    geometry: createChamferSolidGeometry(0.2, 0.055, 42.0, 0.012),
    material: mats.brushedStainlessMat,
    pos: [leftPsdX, 2.172, -14.0],
    attachment: 'anchor',
    supportParent: 'left_psd_cab_01',
  });
  for (let i = 0; i < 10; i++) {
    const lcz = 5.0 - i * 4.2;
    const lTag = String(i + 1).padStart(2, '0');
    const lCab = `left_psd_cab_${lTag}`;
    addTaggedMesh(root, {
      name: lCab,
      geometry: createChamferSolidGeometry(0.18, 1.07, 1.7, 0.014),
      material: mats.psdPuttyMat,
      pos: [leftPsdX, 1.63, lcz],
      attachment: 'rest',
      supportParent: 'platform_deck',
    });
    if (i < 9) {
      const midZ = lcz - 2.1;
      const lTop = `left_psd_rail_${lTag}`;
      addTaggedMesh(root, {
        name: lTop,
        geometry: createChamferSolidGeometry(0.08, 0.14, 2.56, 0.01),
        material: mats.chuoOrangeEnamelMat,
        pos: [leftPsdX, 1.98, midZ],
        attachment: 'anchor',
        supportParent: lCab,
      });
      if (i < 4) {
        for (let b = 0; b < 6; b++) {
          addTaggedMesh(root, {
            name: `left_psd_bar_${lTag}_${b + 1}`,
            geometry: createChamferSolidGeometry(0.03, 0.84, 0.032, 0.005),
            material: mats.psdPuttyMat,
            pos: [leftPsdX, 1.51, midZ + 0.9 - b * 0.36], // Y: [1.09, 1.93] -> anchored into platform_deck & lTop
            attachment: 'anchor',
            supportParent: 'platform_deck',
          });
        }
      }
    }
  }

  // Parked JR E233 Series Chuo Line Rapid Commuter Train on Track 3 (`X = -6.55m`)
  const trainCarSpecs: ReadonlyArray<{ idx: number; zCenter: number }> = [
    { idx: 1, zCenter: -3.8 },
    { idx: 2, zCenter: -24.2 },
  ];
  for (const car of trainCarSpecs) {
    const cTag = `0${car.idx}`;
    const bogieA = `train_bogie_${cTag}a`;
    const bogieB = `train_bogie_${cTag}b`;
    addTaggedMesh(root, {
      name: bogieA,
      geometry: createChamferSolidGeometry(2.1, 0.82, 2.5, 0.02),
      material: mats.darkPaintedSteelMat,
      pos: [-6.55, 0.67, car.zCenter + 6.5], // Y: [0.26, 1.08] -> 27mm anchored onto rail_t3_l/r (0.287)
      attachment: 'anchor',
      supportParent: 'rail_t3_r',
    });
    addTaggedMesh(root, {
      name: bogieB,
      geometry: createChamferSolidGeometry(2.1, 0.82, 2.5, 0.02),
      material: mats.darkPaintedSteelMat,
      pos: [-6.55, 0.67, car.zCenter - 6.5],
      attachment: 'anchor',
      supportParent: 'rail_t3_r',
    });

    // Brushed stainless steel 19.6m car body shell (on far -X Track 3; castShadow=false so +90deg relight tests platform cleanly)
    const bodyName = `train_e233_body_${cTag}`;
    addTaggedMesh(root, {
      name: bodyName,
      geometry: createChamferSolidGeometry(2.78, 2.72, 19.6, 0.085),
      material: mats.brushedStainlessMat,
      pos: [-6.62, 2.41, car.zCenter],
      attachment: 'anchor',
      supportParent: bogieA,
      castShadow: false,
    });

    // Chuo Line vermilion-orange upper & waist livery stripes along +X side (-5.23m)
    addTaggedMesh(root, {
      name: `train_chuo_stripe_hi_${cTag}`,
      geometry: createChamferSolidGeometry(0.032, 0.14, 19.2, 0.006),
      material: mats.chuoOrangeEnamelMat,
      pos: [-5.224, 3.45, car.zCenter],
      attachment: 'anchor',
      supportParent: bodyName,
      castShadow: false,
    });
    addTaggedMesh(root, {
      name: `train_chuo_stripe_mid_${cTag}`,
      geometry: createChamferSolidGeometry(0.032, 0.22, 19.2, 0.006),
      material: mats.chuoOrangeEnamelMat,
      pos: [-5.224, 2.02, car.zCenter],
      attachment: 'anchor',
      supportParent: bodyName,
      castShadow: false,
    });

    // Tinted passenger windows & double sliding doors along +X side
    for (let w = 0; w < 4; w++) {
      const wz = car.zCenter + 6.9 - w * 4.6;
      addTaggedMesh(root, {
        name: `train_window_${cTag}_${w + 1}`,
        geometry: createChamferSolidGeometry(0.036, 0.92, 2.35, 0.008),
        material: mats.tintedGlassMat,
        pos: [-5.222, 2.72, wz],
        attachment: 'anchor',
        supportParent: bodyName,
        castShadow: false,
      });
      if (w < 3) {
        addTaggedMesh(root, {
          name: `train_door_frame_${cTag}_${w + 1}`,
          geometry: createChamferSolidGeometry(0.034, 1.88, 1.32, 0.008),
          material: mats.darkCharcoalDielectricMat,
          pos: [-5.223, 2.24, wz - 2.3],
          attachment: 'anchor',
          supportParent: bodyName,
          castShadow: false,
        });
      }
    }

    // Rooftop HVAC unit pod
    addTaggedMesh(root, {
      name: `train_hvac_${cTag}`,
      geometry: createChamferSolidGeometry(1.75, 0.32, 4.2, 0.04),
      material: mats.whiteEnamelMat,
      pos: [-6.62, 3.9, car.zCenter],
      attachment: 'anchor',
      supportParent: bodyName,
      castShadow: false,
    });
  }

  // =========================================================================
  // 10. VIADUCT CURB, CATENARY PORTAL GANTRIES, DUAL-TRANSFORMER POLE &
  //     GOLDEN-HOUR KOENJI TOKYO NEIGHBORHOOD (`カラオケ`, `高円寺歯科`, TREES)
  // =========================================================================
  // Low viaduct outer concrete curb wall along X = +8.65m (sits below screen door top so Tokyo trees & buildings read cleanly!)
  addTaggedMesh(root, {
    name: 'viaduct_parapet_wall',
    geometry: createChamferSolidGeometry(0.36, 0.62, 54.0, 0.022),
    material: mats.concreteCopingMat,
    pos: [8.65, 0.26, -17.0], // Y: [-0.05, +0.57] -> 50mm anchored into track_ballast_bed
    attachment: 'anchor',
    supportParent: 'track_ballast_bed',
  });

  // 4 Overhead Steel Truss Catenary Gantries + Insulators + Tensioned Catenary Wires
  const gantryZs = [0.2, -13.4, -27.0, -40.6];
  for (let g = 0; g < gantryZs.length; g++) {
    const gz = gantryZs[g];
    const gTag = `0${g + 1}`;
    const mastNear = `catenary_mast_near_${gTag}`;
    const mastFar = `catenary_mast_far_${gTag}`;

    addTaggedMesh(root, {
      name: mastNear,
      geometry: createChamferSolidGeometry(0.2, 6.75, 0.2, 0.016),
      material: mats.midPaintedSteelMat,
      pos: [1.73, 3.325, gz],
      attachment: 'anchor',
      supportParent: 'track_ballast_bed',
    });
    addTaggedMesh(root, {
      name: mastFar,
      geometry: createChamferSolidGeometry(0.22, 6.75, 0.22, 0.016),
      material: mats.midPaintedSteelMat,
      pos: [8.4, 3.325, gz],
      attachment: 'anchor',
      supportParent: 'viaduct_parapet_wall',
    });

    const beamLo = `catenary_crossbeam_lo_${gTag}`;
    const beamHi = `catenary_crossbeam_hi_${gTag}`;
    addTaggedMesh(root, {
      name: beamLo,
      geometry: createChamferSolidGeometry(6.54, 0.15, 0.15, 0.012),
      material: mats.midPaintedSteelMat,
      pos: [5.06, 5.82, gz],
      attachment: 'anchor',
      supportParent: mastNear,
    });
    addTaggedMesh(root, {
      name: beamHi,
      geometry: createChamferSolidGeometry(6.54, 0.14, 0.14, 0.012),
      material: mats.midPaintedSteelMat,
      pos: [5.06, 6.48, gz],
      attachment: 'anchor',
      supportParent: mastNear,
    });

    for (const [wIdx, wx] of [
      [1, 2.85],
      [2, 4.55],
      [3, 6.25],
    ] as const) {
      addTaggedMesh(root, {
        name: `catenary_truss_web_${gTag}_${wIdx}`,
        geometry: createChamferSolidGeometry(0.09, 0.58, 0.09, 0.008),
        material: mats.midPaintedSteelMat,
        pos: [wx, 6.15, gz],
        attachment: 'anchor',
        supportParent: beamLo,
      });
    }

    for (const [insTag, ix] of [
      ['t4', 2.85],
      ['exp', 6.25],
    ] as const) {
      addTaggedMesh(root, {
        name: `catenary_insulator_${gTag}_${insTag}`,
        geometry: createWatertightCylinderY(0.055, 0.055, 0.36, 10),
        material: mats.whiteEnamelMat,
        pos: [ix, 5.59, gz],
        attachment: 'anchor',
        supportParent: beamLo,
      });
    }
  }

  // Tensioned overhead catenary messenger & contact cables sweeping down -Z (>= 20mm solid bars!)
  const wireGeom = createChamferSolidGeometry(0.022, 0.022, 41.6, 0.004);
  for (const [wName, wx, wy, parentIns] of [
    ['catenary_contact_wire_t4', 2.85, 5.42, 'catenary_insulator_01_t4'],
    ['catenary_messenger_wire_t4', 2.85, 5.82, 'catenary_crossbeam_lo_01'],
    ['catenary_contact_wire_exp', 6.25, 5.42, 'catenary_insulator_01_exp'],
    ['catenary_messenger_wire_exp', 6.25, 5.82, 'catenary_crossbeam_lo_01'],
    ['catenary_feeder_wire_outer', 7.95, 6.46, 'catenary_crossbeam_hi_01'],
  ] as const) {
    addTaggedMesh(root, {
      name: wName,
      geometry: wireGeom,
      material: mats.darkPaintedSteelMat,
      pos: [wx, wy, -20.2],
      attachment: 'anchor',
      supportParent: parentIns,
    });
  }

  // Iconic Concrete Utility Pole with Twin Cylindrical Distribution Transformers (X = +6.15m, Z = -6.8m!)
  addTaggedMesh(root, {
    name: 'koenji_utility_pole',
    geometry: createWatertightCylinderY(0.15, 0.1, 7.2, 12),
    material: mats.concreteCopingMat,
    pos: [6.15, 3.55, -6.8],
    attachment: 'anchor',
    supportParent: 'track_ballast_bed',
  });
  addTaggedMesh(root, {
    name: 'utility_transformer_arm',
    geometry: createChamferSolidGeometry(1.42, 0.11, 0.11, 0.01),
    material: mats.midPaintedSteelMat,
    pos: [6.15, 4.95, -6.69],
    attachment: 'anchor',
    supportParent: 'koenji_utility_pole',
  });
  addTaggedMesh(root, {
    name: 'utility_pole_top_crossarm',
    geometry: createChamferSolidGeometry(1.82, 0.09, 0.09, 0.01),
    material: mats.midPaintedSteelMat,
    pos: [6.15, 6.35, -6.7],
    attachment: 'anchor',
    supportParent: 'koenji_utility_pole',
  });
  for (const [tIdx, tx] of [
    [1, 5.68],
    [2, 6.62],
  ] as const) {
    addTaggedMesh(root, {
      name: `utility_transformer_0${tIdx}`,
      geometry: createWatertightCylinderY(0.23, 0.23, 0.86, 12),
      material: mats.midPaintedSteelMat,
      pos: [tx, 4.56, -6.69],
      attachment: 'anchor',
      supportParent: 'utility_transformer_arm',
    });
  }

  // Lush Green Koenji Street Trees along X = +10.8 .. +11.6m (bushy low-to-mid foliage belt below signage, castShadow=false)
  const treeSpecs: ReadonlyArray<{ z: number; x: number; scale: number }> = [
    { z: 3.5, x: 11.2, scale: 0.96 },
    { z: -3.2, x: 11.0, scale: 1.04 },
    { z: -9.5, x: 11.3, scale: 1.0 },
    { z: -15.8, x: 11.1, scale: 1.05 },
    { z: -22.2, x: 11.4, scale: 0.98 },
    { z: -29.0, x: 11.2, scale: 1.04 },
  ];
  treeSpecs.forEach((tr, idx) => {
    const tTag = `0${idx + 1}`;
    const trunkName = `street_tree_trunk_${tTag}`;
    addTaggedMesh(root, {
      name: trunkName,
      geometry: createWatertightCylinderY(0.22, 0.17, 1.25, 10),
      material: mats.treeBarkMat,
      pos: [tr.x, 0.575, tr.z], // Y: [-0.05, 1.20] -> low trunk hidden below screen door line!
      attachment: 'anchor',
      supportParent: 'track_ballast_bed',
      castShadow: false,
    });
    const crownH = 2.05 * tr.scale;
    const crownCenterY = 1.16 + crownH * 0.5;
    const crownTopY = crownCenterY + crownH * 0.5;
    const mainCrown = `street_tree_crown_${tTag}`;
    addTaggedMesh(root, {
      name: mainCrown,
      geometry: createChamferSolidGeometry(2.8 * tr.scale, crownH, 3.6 * tr.scale, 0.72),
      material: mats.foliageLushMat,
      pos: [tr.x, crownCenterY, tr.z],
      attachment: 'anchor',
      supportParent: trunkName,
      castShadow: false,
    });
    const topH = 1.15 * tr.scale;
    addTaggedMesh(root, {
      name: `street_tree_top_${tTag}`,
      geometry: createChamferSolidGeometry(2.1 * tr.scale, topH, 2.6 * tr.scale, 0.48),
      material: mats.foliageLushMat,
      pos: [tr.x + 0.15, crownTopY - 0.04 + topH * 0.5, tr.z - 0.15],
      attachment: 'anchor',
      supportParent: mainCrown,
      castShadow: false,
    });
  });

  // `高円寺 純情商店街` Shopping Street Archway Monument (X = +14.6m, Z = -0.2m, clear of tree crowns!)
  addTaggedMesh(root, {
    name: 'junjo_arch_post_a',
    geometry: createChamferSolidGeometry(0.28, 3.8, 0.28, 0.02),
    material: mats.chuoOrangeEnamelMat,
    pos: [14.6, 1.85, 1.15],
    attachment: 'anchor',
    supportParent: 'track_ballast_bed',
    castShadow: false,
  });
  addTaggedMesh(root, {
    name: 'junjo_arch_post_b',
    geometry: createChamferSolidGeometry(0.28, 3.8, 0.28, 0.02),
    material: mats.chuoOrangeEnamelMat,
    pos: [14.6, 1.85, -1.55],
    attachment: 'anchor',
    supportParent: 'track_ballast_bed',
    castShadow: false,
  });
  addTaggedMesh(root, {
    name: 'junjo_arch_header',
    geometry: createChamferSolidGeometry(0.32, 1.1, 3.1, 0.06),
    material: mats.chuoOrangeEnamelMat,
    pos: [14.6, 4.26, -0.2],
    attachment: 'anchor',
    supportParent: 'junjo_arch_post_a',
    castShadow: false,
  });
  addTaggedMesh(root, {
    name: 'junjo_arch_sign_plaque',
    geometry: createSignBoxGeometry(0.036, 0.84, 2.35),
    material: mats.junjoArchSignMat,
    pos: [14.432, 4.24, -0.2],
    attachment: 'anchor',
    supportParent: 'junjo_arch_header',
    castShadow: false,
  });

  // Elevated-viaduct relative Koenji South-Exit buildings framed inside hero upper-right view (matching hero-01!):
  // Tokyo Building 1: `カラオケ 24時間 / 歌のひろば` Commercial Block (-X face at X = +14.8m, Z = -18.2m -> right in hero view!)
  addTaggedMesh(root, {
    name: 'bld_karaoke_block',
    geometry: createChamferSolidGeometry(6.8, 5.8, 9.6, 0.08),
    material: mats.tokyoWarmBrickMat,
    pos: [18.2, 2.85, -18.2], // X: [14.8, 21.6], Y: [-0.05, 5.75]
    attachment: 'anchor',
    supportParent: 'track_ballast_bed',
    castShadow: false,
  });
  addTaggedMesh(root, {
    name: 'bld_karaoke_billboard',
    geometry: createSignBoxGeometry(0.05, 1.65, 5.6),
    material: mats.karaokeBillboardMat,
    pos: [14.785, 4.65, -18.2],
    attachment: 'anchor',
    supportParent: 'bld_karaoke_block',
    castShadow: false,
  });
  addTaggedMesh(root, {
    name: 'bld_karaoke_penthouse',
    geometry: createChamferSolidGeometry(3.0, 1.25, 3.4, 0.06),
    material: mats.tokyoBeigeWallMat,
    pos: [18.4, 6.335, -18.6], // Y: [5.71, 6.96] -> 40mm anchored onto roof (5.75)
    attachment: 'anchor',
    supportParent: 'bld_karaoke_block',
    castShadow: false,
  });

  // Tokyo Building 2: `+ 高円寺歯科` Clinic & Office Block (-X face at X = +12.95m, Z = -27.4m -> framed cleanly beside Karaoke!)
  addTaggedMesh(root, {
    name: 'bld_dental_block',
    geometry: createChamferSolidGeometry(6.2, 6.2, 7.6, 0.08),
    material: mats.tokyoBeigeWallMat,
    pos: [16.05, 3.05, -27.4], // X: [12.95, 19.15], Z: [-31.2, -23.6] (clear of trees & Karaoke!)
    attachment: 'anchor',
    supportParent: 'track_ballast_bed',
    castShadow: false,
  });
  addTaggedMesh(root, {
    name: 'bld_dental_signboard',
    geometry: createSignBoxGeometry(0.05, 1.55, 4.8),
    material: mats.dentalSignMat,
    pos: [12.935, 4.85, -26.2],
    attachment: 'anchor',
    supportParent: 'bld_dental_block',
    castShadow: false,
  });
  for (let fl = 0; fl < 2; fl++) {
    addTaggedMesh(root, {
      name: `bld_dental_window_band_0${fl + 1}`,
      geometry: createChamferSolidGeometry(0.045, 0.85, 6.6, 0.008),
      material: mats.tokyoGoldenWindowMat,
      pos: [12.938, 2.0 + fl * 1.45, -27.4],
      attachment: 'anchor',
      supportParent: 'bld_dental_block',
      castShadow: false,
    });
  }

  // Tokyo Building 3: Foreground-Right Glazed Golden Office Building (-X face at X = +16.2m, Z = -5.5m)
  addTaggedMesh(root, {
    name: 'bld_office_golden_fg',
    geometry: createChamferSolidGeometry(6.8, 6.4, 8.6, 0.08),
    material: mats.tokyoBeigeWallMat,
    pos: [19.6, 3.15, -5.5], // X: [16.2, 23.0], Y: [-0.05, 6.35]
    attachment: 'anchor',
    supportParent: 'track_ballast_bed',
    castShadow: false,
  });
  for (let fl = 0; fl < 2; fl++) {
    addTaggedMesh(root, {
      name: `bld_office_window_0${fl + 1}`,
      geometry: createChamferSolidGeometry(0.045, 1.05, 7.4, 0.008),
      material: mats.tokyoGoldenWindowMat,
      pos: [16.188, 3.0 + fl * 1.85, -5.5],
      attachment: 'anchor',
      supportParent: 'bld_office_golden_fg',
      castShadow: false,
    });
  }

  // Distant Hazy Golden-Hour Tokyo Skyline Towers (`X = +28..33m`, inside track_ballast_bed max.x = +44.5m!)
  const skylineSpecs: ReadonlyArray<{ name: string; x: number; z: number; w: number; h: number; d: number }> = [
    { name: 'bld_skyline_tower_01', x: 29.5, z: -8.0, w: 7.2, h: 9.8, d: 9.2 },
    { name: 'bld_skyline_tower_02', x: 30.0, z: -22.0, w: 7.2, h: 11.2, d: 9.6 },
    { name: 'bld_skyline_tower_03', x: 26.5, z: -36.5, w: 7.6, h: 9.6, d: 10.2 },
    { name: 'bld_skyline_tower_04', x: 28.0, z: -46.0, w: 7.4, h: 10.8, d: 9.0 },
  ];
  for (const sk of skylineSpecs) {
    addTaggedMesh(root, {
      name: sk.name,
      geometry: createChamferSolidGeometry(sk.w, sk.h, sk.d, 0.09),
      material: mats.tokyoSlateWallMat,
      pos: [sk.x, sk.h * 0.5 - 0.05, sk.z],
      attachment: 'anchor',
      supportParent: 'track_ballast_bed',
      castShadow: false,
    });
  }

  root.updateMatrixWorld(true);
  return root;
}

/** Pure-Node fast Law scene builder (`< 50 ms`, zero browser/canvas dependencies). */
export function buildLawScene(): THREE.Group {
  return buildKoenjiStationGroup(createLawLightweightMaterials());
}

/** Full GPU TSL Photoreal Lens & Showcase scene builder. */
export function buildLensScene(datum: DatumSpec): BuiltLensScene & { lighting: KoenjiLightingRig } {
  const scene = new THREE.Scene();
  scene.name = 'koenji_golden_photoreal_scene';
  const mats = createKoenjiPhotorealMaterials();
  const root = buildKoenjiStationGroup(mats);
  scene.add(root);

  const lighting = attachKoenjiGoldenLighting(scene, datum);
  return {
    scene,
    root,
    datum,
    lighting,
    setSunAzimuthDeg: lighting.setSunAzimuthDeg,
  };
}

export const buildScene = buildLawScene;
export default buildLensScene;
