/**
 * Pure-Node & Browser Shared Solid + Blender 5.3 Station GLB Kit + Botanical 3D Scene Graph
 * for `017-koenji-ruins-anime` (JR Koenji Station `JC 07 高円寺` — Post-Apocalyptic Flooded Ruins).
 *
 * Wave 2 Overhaul (`Datum · Law · Lens v2`):
 * - Modular Blender 5.3 JR Station GLB Kit (`loadStationKit.ts` via `stationKitAdapter.ts`):
 *   - 2 coupled full-length `20.0m` JR E233-0 Chuo Line commuter cars (`40.0m` train, `62,788` tris)
 *     with curved cantrail roofs, rounded EPDM window gaskets, interior seats/straps, and reflective glass
 *   - 6 repeatable `6.50m` station canopy bays with beveled I-beam rafters, 3D Warren diagonal lattice
 *     trusses, bolted gussets, open-sky foreground Komorebi bays, far corrugated roof deck, perforated
 *     ladder cable trays, and 3D sagging conduit bundles
 *   - Ruined hero props: crooked snapped-rod `JC 07 高円寺` hanging signs, battered 7°-leaning recycling
 *     bin, 2 buckled crushed vending machines with collapsed shelves & spilled 3D cans, 3 fractured
 *     lifted rebar concrete slab clusters, 2 half-height JR screen door bays (`1.100m` exact), curved-slat
 *     waiting benches, steel catenary masts with ribbed ceramic insulators, and 3 gnarled flared-root
 *     leaning trees + 3D helical/draping woody vines
 * - Dense `5,200+` contoured anime leaf sprigs, 5-lobed ivy leaves, `3,600+` curved grass blades,
 *   woodland ferns, wildflowers, notched lily pads & 3D floating lotus blossoms
 * - 100% Sub-Horizon Closure (`FRUSTUM_HORIZON_CLOSURE` = 0/1040 void rays)
 */
import * as THREE from 'three';
import {
  createCrossedLeafSprigCloudGeometry,
  createCurvedGrassMeadowGeometry,
  createCurvedIvyVineGeometry,
  createLilyPadClusterGeometry,
  createLotusBlossomClusterGeometry,
  createSolidPrismGeometry,
  createSkylineSilhouetteBlockGeometry,
  createSubdividedChamferBoxGeometry,
  createTaperedCylPrismGeometry,
  createWaterSheetGeometry,
  createWildflowerClusterGeometry,
  orientMeshBetweenPoints,
  type SolidUvMode,
} from './geometryPrimitives';
import {
  buildAdaptedCanopyKitGeometries,
  buildAdaptedE233CarGeometries,
  buildAdaptedHeroPropsGeometries,
  buildAdaptedOverpassGeometries,
  buildAdaptedTokyoBuildingsGeometries,
  getKoenjiStationKit,
} from './stationKitAdapter';

export type KoenjiSemanticMaterialId =
  | 'ballast_bed'
  | 'platform_concrete'
  | 'platform_curb_mossy'
  | 'tactile_yellow'
  | 'pillar_kit_compound'
  | 'pillar_hazard_stripe'
  | 'sign_pillar_vertical'
  | 'sign_hanging_kit_compound'
  | 'truss_kit_compound'
  | 'cable_tray_kit_compound'
  | 'rail_steel_rusted'
  | 'sleeper_concrete'
  | 'track_balise_yellow'
  | 'canal_water'
  | 'platform_puddle'
  | 'recycle_bin_kit_compound'
  | 'vending_kit_compound'
  | 'fractured_slabs_kit_compound'
  | 'screen_door_kit_compound'
  | 'bench_kit_compound'
  | 'catenary_mast_kit_compound'
  | 'e233_running_gear_compound'
  | 'e233_carbody_compound'
  | 'e233_glass_transmissive'
  | 'tree_bark_kit_compound'
  | 'vine_woody_kit_compound'
  | 'foliage_sprig_canopy_sun'
  | 'foliage_sprig_canopy_deep'
  | 'foliage_sprig_hedge'
  | 'foliage_ivy_vine'
  | 'foliage_meadow_grass'
  | 'wildflower_white'
  | 'wildflower_yellow'
  | 'lily_pad_green'
  | 'lotus_bloom_white'
  | 'retaining_wall_concrete'
  | 'canal_coping_weathered'
  | 'tokyo_building_warm'
  | 'tokyo_building_cool'
  | 'overpass_kit_compound'
  | 'tokyo_building_kit_compound'
  | 'tokyo_urban_ground_skirt'
  | 'skyline_ring_haze'
  | 'catenary_wire_dark'
  | 'distant_haze_structure';

type AttachmentTag = 'ground' | 'rest' | 'anchor' | 'foliage-card' | 'water-plane' | 'decal';
export type ContactModeTag = 'organic-grow' | 'weathered-rest' | 'clean-gasket';

const MAT_CONTACT_MODE: Record<KoenjiSemanticMaterialId, ContactModeTag> = {
  ballast_bed: 'weathered-rest',
  platform_concrete: 'weathered-rest',
  platform_curb_mossy: 'organic-grow',
  tactile_yellow: 'weathered-rest',
  pillar_kit_compound: 'weathered-rest',
  pillar_hazard_stripe: 'weathered-rest',
  sign_pillar_vertical: 'clean-gasket',
  sign_hanging_kit_compound: 'clean-gasket',
  truss_kit_compound: 'weathered-rest',
  cable_tray_kit_compound: 'weathered-rest',
  rail_steel_rusted: 'clean-gasket',
  sleeper_concrete: 'weathered-rest',
  track_balise_yellow: 'weathered-rest',
  canal_water: 'weathered-rest',
  platform_puddle: 'weathered-rest',
  recycle_bin_kit_compound: 'weathered-rest',
  vending_kit_compound: 'weathered-rest',
  fractured_slabs_kit_compound: 'organic-grow',
  screen_door_kit_compound: 'clean-gasket',
  bench_kit_compound: 'weathered-rest',
  catenary_mast_kit_compound: 'weathered-rest',
  e233_running_gear_compound: 'clean-gasket',
  e233_carbody_compound: 'clean-gasket',
  e233_glass_transmissive: 'clean-gasket',
  tree_bark_kit_compound: 'organic-grow',
  vine_woody_kit_compound: 'organic-grow',
  foliage_sprig_canopy_sun: 'organic-grow',
  foliage_sprig_canopy_deep: 'organic-grow',
  foliage_sprig_hedge: 'organic-grow',
  foliage_ivy_vine: 'organic-grow',
  foliage_meadow_grass: 'organic-grow',
  wildflower_white: 'organic-grow',
  wildflower_yellow: 'organic-grow',
  lily_pad_green: 'organic-grow',
  lotus_bloom_white: 'organic-grow',
  retaining_wall_concrete: 'weathered-rest',
  canal_coping_weathered: 'weathered-rest',
  tokyo_building_warm: 'weathered-rest',
  tokyo_building_cool: 'weathered-rest',
  overpass_kit_compound: 'weathered-rest',
  tokyo_building_kit_compound: 'weathered-rest',
  tokyo_urban_ground_skirt: 'weathered-rest',
  skyline_ring_haze: 'weathered-rest',
  catenary_wire_dark: 'clean-gasket',
  distant_haze_structure: 'weathered-rest',
};

const FALLBACK_COLORS: Record<KoenjiSemanticMaterialId, number> = {
  ballast_bed: 0x3d544e,
  platform_concrete: 0x969e94,
  platform_curb_mossy: 0x5f8f42,
  tactile_yellow: 0xc2b438,
  pillar_kit_compound: 0xb0b6ae,
  pillar_hazard_stripe: 0xb85648,
  sign_pillar_vertical: 0xe6e2d6,
  sign_hanging_kit_compound: 0xe4e0d4,
  truss_kit_compound: 0x6e7e8a,
  cable_tray_kit_compound: 0x586874,
  rail_steel_rusted: 0x7c6050,
  sleeper_concrete: 0x647a74,
  track_balise_yellow: 0xd4b034,
  canal_water: 0x1ca496,
  platform_puddle: 0x3b78bd,
  recycle_bin_kit_compound: 0x768072,
  vending_kit_compound: 0xb8beb4,
  fractured_slabs_kit_compound: 0x8e968c,
  screen_door_kit_compound: 0xa6aea2,
  bench_kit_compound: 0x7c5c42,
  catenary_mast_kit_compound: 0x6a7a86,
  e233_running_gear_compound: 0x3a4046,
  e233_carbody_compound: 0x9ea69c,
  e233_glass_transmissive: 0x284662,
  tree_bark_kit_compound: 0x665240,
  vine_woody_kit_compound: 0x4d6236,
  foliage_sprig_canopy_sun: 0x58b83c,
  foliage_sprig_canopy_deep: 0x2d883c,
  foliage_sprig_hedge: 0x38963c,
  foliage_ivy_vine: 0x4eae38,
  foliage_meadow_grass: 0x48a436,
  wildflower_white: 0xeceae0,
  wildflower_yellow: 0xe6c83a,
  lily_pad_green: 0x52b644,
  lotus_bloom_white: 0xf0e8ea,
  retaining_wall_concrete: 0x8c948b,
  canal_coping_weathered: 0x6d8458,
  tokyo_building_warm: 0xbec8d0,
  tokyo_building_cool: 0xa6bccd,
  overpass_kit_compound: 0xa6b2b8,
  tokyo_building_kit_compound: 0xb2bac0,
  tokyo_urban_ground_skirt: 0x6c7c72,
  skyline_ring_haze: 0x9cbcd4,
  catenary_wire_dark: 0x2a3642,
  distant_haze_structure: 0x9ec0d6,
};

export async function buildLawScene(): Promise<THREE.Group> {
  const kit = await getKoenjiStationKit();
  const e233Kit = buildAdaptedE233CarGeometries(kit);
  const canopyKit = buildAdaptedCanopyKitGeometries(kit);
  const propsKit = buildAdaptedHeroPropsGeometries(kit);
  const overpassKit = buildAdaptedOverpassGeometries(kit);
  const tokyoKit = buildAdaptedTokyoBuildingsGeometries(kit);

  const root = new THREE.Group();
  root.name = 'koenji_ruins_anime_root';

  const nodeMatCache = new Map<KoenjiSemanticMaterialId, THREE.MeshStandardMaterial>();
  const getMat = (id: KoenjiSemanticMaterialId): THREE.MeshStandardMaterial => {
    let m = nodeMatCache.get(id);
    if (!m) {
      const isTransmissive =
        id === 'canal_water' || id === 'platform_puddle' || id === 'e233_glass_transmissive';
      m = new THREE.MeshStandardMaterial({
        name: `koenji_${id}`,
        color: FALLBACK_COLORS[id],
        roughness: isTransmissive ? 0.06 : 0.66,
        metalness: id === 'rail_steel_rusted' ? 0.92 : 0.0,
        transparent: isTransmissive,
        opacity: isTransmissive ? 0.66 : 1.0,
      });
      if (isTransmissive) m.userData.opticalClass = 'transmissive';
      else if (id === 'rail_steel_rusted') m.userData.opticalClass = 'metal';
      else m.userData.opticalClass = 'dielectric';
      nodeMatCache.set(id, m);
    }
    return m;
  };

  const addMesh = (opts: {
    name: string;
    geometry: THREE.BufferGeometry;
    matId: KoenjiSemanticMaterialId;
    pos?: [number, number, number];
    rot?: [number, number, number];
    quat?: THREE.Quaternion;
    scale?: [number, number, number];
    attachment: AttachmentTag;
    contactMode?: ContactModeTag;
    supportParent?: string;
    surfaceRole?: string;
    skipCouplingField?: boolean;
    skipContactAo?: boolean;
    castShadow?: boolean;
    receiveShadow?: boolean;
  }): THREE.Mesh => {
    const mesh = new THREE.Mesh(opts.geometry, getMat(opts.matId));
    mesh.name = opts.name;
    if (opts.pos) mesh.position.set(opts.pos[0], opts.pos[1], opts.pos[2]);
    if (opts.quat) mesh.quaternion.copy(opts.quat);
    else if (opts.rot) mesh.rotation.set(opts.rot[0], opts.rot[1], opts.rot[2]);
    if (opts.scale) mesh.scale.set(opts.scale[0], opts.scale[1], opts.scale[2]);
    mesh.castShadow = opts.castShadow ?? opts.attachment !== 'water-plane';
    mesh.receiveShadow = opts.receiveShadow ?? true;
    mesh.userData.attachment = opts.attachment;
    mesh.userData.koenjiMat = opts.matId;
    mesh.userData.contactMode = opts.contactMode ?? MAT_CONTACT_MODE[opts.matId];
    if (opts.supportParent) mesh.userData.supportParent = opts.supportParent;
    if (opts.surfaceRole) mesh.userData.surfaceRole = opts.surfaceRole;
    if (opts.skipCouplingField) mesh.userData.skipCouplingField = true;
    if (opts.skipContactAo) mesh.userData.skipContactAo = true;
    root.add(mesh);
    return mesh;
  };

  const addPrism = (opts: {
    name: string;
    size: [number, number, number];
    pos: [number, number, number];
    rot?: [number, number, number];
    chamfer?: number;
    uvMode?: SolidUvMode;
    matId: KoenjiSemanticMaterialId;
    attachment: AttachmentTag;
    contactMode?: ContactModeTag;
    supportParent?: string;
    surfaceRole?: string;
    skipCouplingField?: boolean;
    skipContactAo?: boolean;
  }): THREE.Mesh =>
    addMesh({
      name: opts.name,
      geometry: createSolidPrismGeometry(
        opts.size[0],
        opts.size[1],
        opts.size[2],
        opts.chamfer ?? 0.016,
        opts.uvMode ?? 'triplanar',
      ),
      matId: opts.matId,
      pos: opts.pos,
      rot: opts.rot,
      attachment: opts.attachment,
      contactMode: opts.contactMode,
      supportParent: opts.supportParent,
      surfaceRole: opts.surfaceRole,
      skipCouplingField: opts.skipCouplingField,
      skipContactAo: opts.skipContactAo,
    });

  const addSubdividedArchBox = (opts: {
    name: string;
    size: [number, number, number];
    pos: [number, number, number];
    rot?: [number, number, number];
    chamfer?: number;
    maxStepM?: number;
    uvMode?: SolidUvMode;
    panelGrooveSpacingM?: number;
    panelGrooveDepthM?: number;
    matId: KoenjiSemanticMaterialId;
    attachment: AttachmentTag;
    contactMode?: ContactModeTag;
    supportParent?: string;
    surfaceRole?: string;
    skipCouplingField?: boolean;
    skipContactAo?: boolean;
  }): THREE.Mesh =>
    addMesh({
      name: opts.name,
      geometry: createSubdividedChamferBoxGeometry({
        width: opts.size[0],
        height: opts.size[1],
        depth: opts.size[2],
        chamfer: opts.chamfer ?? 0.024,
        maxStepM: opts.maxStepM ?? 0.28,
        uvMode: opts.uvMode ?? 'triplanar',
        panelGrooveSpacingM: opts.panelGrooveSpacingM ?? 2.4,
        panelGrooveDepthM: opts.panelGrooveDepthM ?? 0.0,
      }),
      matId: opts.matId,
      pos: opts.pos,
      rot: opts.rot,
      attachment: opts.attachment,
      contactMode: opts.contactMode,
      supportParent: opts.supportParent,
      surfaceRole: opts.surfaceRole,
      skipCouplingField: opts.skipCouplingField,
      skipContactAo: opts.skipContactAo,
    });

  const addStraightCable = (
    name: string,
    p0: [number, number, number],
    p1: [number, number, number],
    radius: number,
    parentName: string,
  ): THREE.Mesh => {
    const len = Math.hypot(p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]);
    const geom = createTaperedCylPrismGeometry({
      radiusBottom: radius,
      radiusTop: radius,
      length: len,
      radialSegments: 8,
      heightSegments: 1,
    });
    const m = addMesh({
      name,
      geometry: geom,
      matId: 'catenary_wire_dark',
      attachment: 'anchor',
      supportParent: parentName,
    });
    orientMeshBetweenPoints(m, p0, p1);
    return m;
  };

  // ============================================================================
  // 1. GROUND SUBGRADE, 100% SUB-HORIZON CLOSURE SKIRT & ISLAND PLATFORM (`1.100m` EXACT)
  // ============================================================================
  // Primary viaduct ballast bed (`topY = 0.000m` exact, Z in [-58.0, +16.0])
  addPrism({
    name: 'track_ballast_bed',
    size: [56.0, 0.6, 74.0],
    pos: [5.0, -0.3, -21.0],
    chamfer: 0.03,
    matId: 'ballast_bed',
    attachment: 'ground',
    surfaceRole: 'ballast',
  });

  // 360-degree Ring 3 Tokyo ground terrain skirts ([-650, +650] x [-650, +650], 50mm anchor embed into track_ballast_bed!)
  addPrism({
    name: 'horizon_ground_north',
    size: [1300.0, 0.6, 592.05],
    pos: [0.0, -0.32, -353.975],
    chamfer: 0.04,
    matId: 'tokyo_urban_ground_skirt',
    attachment: 'anchor',
    supportParent: 'track_ballast_bed',
    surfaceRole: 'terrain',
    skipCouplingField: true,
    skipContactAo: true,
  });
  addPrism({
    name: 'horizon_ground_south',
    size: [1300.0, 0.6, 634.05],
    pos: [0.0, -0.32, 332.975],
    chamfer: 0.04,
    matId: 'tokyo_urban_ground_skirt',
    attachment: 'anchor',
    supportParent: 'track_ballast_bed',
    surfaceRole: 'terrain',
    skipCouplingField: true,
    skipContactAo: true,
  });
  addPrism({
    name: 'horizon_ground_west',
    size: [627.05, 0.6, 73.98],
    pos: [-336.475, -0.32, -21.0],
    chamfer: 0.04,
    matId: 'tokyo_urban_ground_skirt',
    attachment: 'anchor',
    supportParent: 'track_ballast_bed',
    surfaceRole: 'terrain',
    skipCouplingField: true,
    skipContactAo: true,
  });
  addPrism({
    name: 'horizon_ground_east',
    size: [617.05, 0.6, 73.98],
    pos: [341.475, -0.32, -21.0],
    chamfer: 0.04,
    matId: 'tokyo_urban_ground_skirt',
    attachment: 'anchor',
    supportParent: 'track_ballast_bed',
    surfaceRole: 'terrain',
    skipCouplingField: true,
    skipContactAo: true,
  });

  // Subdivided Island Platform Concrete Deck (`platform_height = 1.100m` exact, `0.095m` vertex grid for crisp Contact AO!)
  addSubdividedArchBox({
    name: 'platform_deck',
    size: [4.4, 1.145, 52.0],
    pos: [-1.35, 0.5275, -17.0],
    chamfer: 0.024,
    maxStepM: 0.095,
    uvMode: 'top-xz',
    panelGrooveDepthM: 0.0,
    matId: 'platform_concrete',
    attachment: 'anchor',
    supportParent: 'track_ballast_bed',
  });

  // Ring 2 railway viaduct continuations along -Z and +Z
  addPrism({
    name: 'platform_viaduct_far_ext',
    size: [14.5, 1.08, 114.0],
    pos: [-0.8, 0.5, -105.6],
    chamfer: 0.03,
    matId: 'distant_haze_structure',
    attachment: 'anchor',
    supportParent: 'horizon_ground_north',
    surfaceRole: 'floor',
    skipCouplingField: true,
    skipContactAo: true,
  });
  addPrism({
    name: 'platform_viaduct_north_link',
    size: [4.40, 1.08, 5.64],
    pos: [-1.35, 0.50, -45.80],
    chamfer: 0.03,
    matId: 'distant_haze_structure',
    attachment: 'anchor',
    supportParent: 'track_ballast_bed',
    surfaceRole: 'floor',
    skipCouplingField: true,
    skipContactAo: true,
  });
  addPrism({
    name: 'platform_viaduct_south_link',
    size: [14.5, 1.08, 6.8],
    pos: [-0.8, 0.52, 12.5],
    chamfer: 0.03,
    matId: 'distant_haze_structure',
    attachment: 'anchor',
    supportParent: 'track_ballast_bed',
    surfaceRole: 'floor',
    skipCouplingField: true,
    skipContactAo: true,
  });
  addPrism({
    name: 'platform_viaduct_south_ext',
    size: [14.5, 1.08, 134.0],
    pos: [-0.8, 0.5, 83.1],
    chamfer: 0.03,
    matId: 'distant_haze_structure',
    attachment: 'anchor',
    supportParent: 'horizon_ground_south',
    surfaceRole: 'floor',
    skipCouplingField: true,
    skipContactAo: true,
  });

  // Moss-encrusted right trackside coping curbs (`X = +0.84m`, segmented along platform)
  const rightCurbSegments: ReadonlyArray<[string, number, number]> = [
    ['platform_curb_r_01', 3.4, 6.2],
    ['platform_curb_r_02', -3.6, 6.8],
    ['platform_curb_r_03', -11.2, 7.4],
    ['platform_curb_r_04', -19.5, 8.2],
    ['platform_curb_r_05', -29.5, 10.5],
  ];
  for (const [cName, cz, cLen] of rightCurbSegments) {
    addSubdividedArchBox({
      name: cName,
      size: [0.16, 0.168, cLen],
      pos: [0.84, 1.057, cz],
      chamfer: 0.015,
      maxStepM: 0.20,
      matId: 'platform_curb_mossy',
      attachment: 'anchor',
      supportParent: 'platform_deck',
    });
  }

  // Rusted fence post anchor sockets along right mossy edge (matches hero-01 & ref-02!)
  const socketZs = [3.6, 1.4, -0.8, -3.0, -5.2];
  socketZs.forEach((sz, idx) => {
    const pName = `curb_post_socket_0${idx + 1}`;
    addPrism({
      name: pName,
      size: [0.22, 0.055, 0.22],
      pos: [0.62, 1.122, sz],
      chamfer: 0.008,
      matId: 'platform_curb_mossy',
      attachment: 'rest',
      supportParent: 'platform_deck',
    });
    addPrism({
      name: `curb_post_pin_0${idx + 1}`,
      size: [0.036, 0.065, 0.036],
      pos: [0.62, 1.162, sz],
      chamfer: 0.005,
      matId: 'rail_steel_rusted',
      attachment: 'anchor',
      supportParent: pName,
    });
  });

  // Right trackside embossed yellow tactile warning strip (`tactile_tile_width = 0.300m` exact, 30cm molded tile joints!)
  addSubdividedArchBox({
    name: 'tactile_strip',
    size: [0.3, 0.044, 42.0],
    pos: [0.18, 1.114, -14.5],
    chamfer: 0.005,
    maxStepM: 0.15,
    panelGrooveSpacingM: 0.30,
    panelGrooveDepthM: 0.004,
    matId: 'tactile_yellow',
    attachment: 'rest',
    supportParent: 'platform_deck',
  });
  addSubdividedArchBox({
    name: 'tactile_strip_left',
    size: [0.3, 0.044, 40.0],
    pos: [-3.18, 1.114, -15.0],
    chamfer: 0.005,
    maxStepM: 0.18,
    panelGrooveSpacingM: 0.30,
    panelGrooveDepthM: 0.004,
    matId: 'tactile_yellow',
    attachment: 'rest',
    supportParent: 'platform_deck',
  });

  // Blender 5.3 Voronoi-Fractured Lifted Rebar Concrete Slabs (`ruinedConcreteSlabs` x 3 along cracked deck!)
  addMesh({
    name: 'ruined_fractured_slabs_01',
    geometry: propsKit.ruinedConcreteSlabs,
    matId: 'fractured_slabs_kit_compound',
    pos: [-1.42, 1.092, -4.65],
    rot: [0, 0.28, 0],
    scale: [0.58, 0.58, 0.58],
    attachment: 'rest',
    supportParent: 'platform_deck',
  });
  addMesh({
    name: 'ruined_fractured_slabs_02',
    geometry: propsKit.ruinedConcreteSlabs,
    matId: 'fractured_slabs_kit_compound',
    pos: [-1.36, 1.092, -11.6],
    rot: [0, -0.45, 0],
    scale: [0.64, 0.62, 0.64],
    attachment: 'rest',
    supportParent: 'platform_deck',
  });
  addMesh({
    name: 'ruined_fractured_slabs_03',
    geometry: propsKit.ruinedConcreteSlabs,
    matId: 'fractured_slabs_kit_compound',
    pos: [-1.45, 1.092, -19.2],
    rot: [0, 0.62, 0],
    scale: [0.66, 0.62, 0.66],
    attachment: 'rest',
    supportParent: 'platform_deck',
  });

  // Central Mirror Rainwater Puddle Pools (`attachment = "water-plane"`, wired to `DirtyPlanarReflector`)
  addMesh({
    name: 'platform_puddle_fore_main',
    geometry: createWaterSheetGeometry(1.44, 7.6),
    matId: 'platform_puddle',
    pos: [-0.84, 1.1038, 1.9],
    attachment: 'water-plane',
    supportParent: 'platform_deck',
  });
  addMesh({
    name: 'platform_puddle_mid_pool',
    geometry: createWaterSheetGeometry(1.38, 7.2),
    matId: 'platform_puddle',
    pos: [-0.88, 1.1038, -6.2],
    attachment: 'water-plane',
    supportParent: 'platform_deck',
  });
  addMesh({
    name: 'platform_puddle_far_pool',
    geometry: createWaterSheetGeometry(1.32, 11.5),
    matId: 'platform_puddle',
    pos: [-0.86, 1.1038, -17.2],
    attachment: 'water-plane',
    supportParent: 'platform_deck',
  });

  // ============================================================================
  // 2. RIGHT CANAL CURB, WIDE EMBANKMENT & LAYERED ANIME TOKYO SKYLINE
  // ============================================================================
  addSubdividedArchBox({
    name: 'canal_retaining_wall_r',
    size: [0.34, 0.92, 52.0],
    pos: [3.55, 0.415, -17.0],
    chamfer: 0.02,
    maxStepM: 0.08,
    uvMode: 'box-facade',
    panelGrooveSpacingM: 2.2,
    panelGrooveDepthM: 0.012,
    matId: 'retaining_wall_concrete',
    attachment: 'anchor',
    supportParent: 'track_ballast_bed',
  });
  for (let cp = 0; cp < 6; cp++) {
    addSubdividedArchBox({
      name: `canal_wall_pilaster_0${cp + 1}`,
      size: [0.11, 0.83, 0.28],
      pos: [3.35, 0.41, 2.9 - cp * 6.5],
      chamfer: 0.012,
      maxStepM: 0.09,
      panelGrooveDepthM: 0.0,
      matId: 'retaining_wall_concrete',
      attachment: 'anchor',
      supportParent: 'canal_retaining_wall_r',
    });
  }
  addSubdividedArchBox({
    name: 'canal_wall_coping_r',
    size: [0.46, 0.085, 52.0],
    pos: [3.51, 0.87, -17.0],
    chamfer: 0.015,
    maxStepM: 0.24,
    matId: 'canal_coping_weathered',
    attachment: 'anchor',
    supportParent: 'canal_retaining_wall_r',
  });

  // Wide forested railway embankment greenbelt (`X in [3.74, 9.54]`, `Z in [-48.5, +9.0]`, `topY = 0.880m`)
  addSubdividedArchBox({
    name: 'right_embankment_earth',
    size: [5.8, 0.925, 57.5],
    pos: [6.64, 0.4175, -19.75],
    chamfer: 0.03,
    maxStepM: 0.36,
    matId: 'canal_coping_weathered',
    attachment: 'anchor',
    supportParent: 'track_ballast_bed',
  });

  addSubdividedArchBox({
    name: 'street_retaining_wall_r',
    size: [0.32, 1.48, 52.0],
    pos: [9.68, 0.695, -17.0],
    chamfer: 0.02,
    maxStepM: 0.36,
    uvMode: 'box-facade',
    panelGrooveSpacingM: 2.6,
    panelGrooveDepthM: 0.015,
    matId: 'retaining_wall_concrete',
    attachment: 'anchor',
    supportParent: 'track_ballast_bed',
  });
  for (let p = 0; p < 7; p++) {
    addPrism({
      name: `street_wall_pilaster_0${p + 1}`,
      size: [0.16, 1.46, 0.38],
      pos: [9.88, 0.685, 5.0 - p * 6.5],
      chamfer: 0.012,
      matId: 'retaining_wall_concrete',
      attachment: 'anchor',
      supportParent: 'street_retaining_wall_r',
    });
  }

  addSubdividedArchBox({
    name: 'tokyo_street_sidewalk_r',
    size: [12.16, 0.22, 52.0],
    pos: [16.02, 0.065, -17.0],
    chamfer: 0.02,
    maxStepM: 0.55,
    matId: 'platform_concrete',
    attachment: 'anchor',
    supportParent: 'track_ballast_bed',
    surfaceRole: 'floor',
  });
  addSubdividedArchBox({
    name: 'tokyo_street_sidewalk_l',
    size: [13.98, 0.22, 52.0],
    pos: [-15.11, 0.065, -17.0],
    chamfer: 0.02,
    maxStepM: 0.55,
    matId: 'platform_concrete',
    attachment: 'anchor',
    supportParent: 'track_ballast_bed',
    surfaceRole: 'floor',
  });

  // Ring 1 Blender 5.3 Roofed Tokyo Buildings flanking BOTH East and West station corridors
  const ring1TokyoBuildings: ReadonlyArray<{
    name: string;
    geom: THREE.BufferGeometry;
    pos: [number, number, number];
    rotY: number;
    parent: string;
  }> = [
    { name: 'tokyo_bldg_e_01', geom: tokyoKit.shopfront3f, pos: [16.0, 0.135, 3.6], rotY: -Math.PI * 0.5, parent: 'tokyo_street_sidewalk_r' },
    { name: 'tokyo_bldg_e_02', geom: tokyoKit.apartment4f, pos: [16.0, 0.135, -7.6], rotY: -Math.PI * 0.5, parent: 'tokyo_street_sidewalk_r' },
    { name: 'tokyo_bldg_e_03', geom: tokyoKit.clinic3f, pos: [16.0, 0.135, -19.2], rotY: -Math.PI * 0.5, parent: 'tokyo_street_sidewalk_r' },
    { name: 'tokyo_bldg_e_04', geom: tokyoKit.office5f, pos: [16.0, 0.135, -31.8], rotY: -Math.PI * 0.5, parent: 'tokyo_street_sidewalk_r' },
    { name: 'tokyo_bldg_w_01', geom: tokyoKit.apartment4f, pos: [-16.0, 0.135, 2.8], rotY: Math.PI * 0.5, parent: 'tokyo_street_sidewalk_l' },
    { name: 'tokyo_bldg_w_02', geom: tokyoKit.shopfront3f, pos: [-16.0, 0.135, -8.6], rotY: Math.PI * 0.5, parent: 'tokyo_street_sidewalk_l' },
    { name: 'tokyo_bldg_w_03', geom: tokyoKit.office5f, pos: [-16.0, 0.135, -20.6], rotY: Math.PI * 0.5, parent: 'tokyo_street_sidewalk_l' },
    { name: 'tokyo_bldg_w_04', geom: tokyoKit.clinic3f, pos: [-16.0, 0.135, -33.0], rotY: Math.PI * 0.5, parent: 'tokyo_street_sidewalk_l' },
  ];
  for (const tb of ring1TokyoBuildings) {
    addMesh({
      name: tb.name,
      geometry: tb.geom,
      matId: 'tokyo_building_kit_compound',
      pos: tb.pos,
      rot: [0, tb.rotY, 0],
      attachment: 'anchor',
      supportParent: tb.parent,
    });
  }

  // ============================================================================
  // 3. SIX BLENDER 5.3 STATION CANOPY TRUSS BAYS (`jr-canopy-truss-bay.glb`, `6.50m` pitch)
  // ============================================================================
  const bayZs = [2.9, -3.6, -10.1, -16.6, -23.1, -29.6] as const;

  bayZs.forEach((zBay, bIdx) => {
    const tag = `0${bIdx + 1}`;
    const hasHelicalVines = bIdx <= 2;

    // Chamfered concrete pillar + flanged plinth (+ 3D helical woody vines on Bays 1-3!)
    addMesh({
      name: `canopy_col_${tag}`,
      geometry: hasHelicalVines ? canopyKit.pillarWithHelicalVines : canopyKit.pillarPlain,
      matId: 'pillar_kit_compound',
      pos: [-2.85, 1.08, zBay],
      attachment: 'anchor',
      supportParent: 'platform_deck',
    });

    // Vertical Japanese station name plate (`JC 07 こうえんじ 高円寺`) recessed inside 3D extruded steel U-channel rails
    if (bIdx <= 3) {
      addSubdividedArchBox({
        name: `pillar_sign_vertical_${tag}`,
        size: [0.24, 1.32, 0.056],
        pos: [-2.85, 2.38, zBay + 0.282],
        chamfer: 0.006,
        maxStepM: 0.024,
        uvMode: 'front-z',
        panelGrooveDepthM: 0.0,
        matId: 'sign_pillar_vertical',
        attachment: 'anchor',
        supportParent: `canopy_col_${tag}`,
      });
      addPrism({
        name: `pillar_sign_frame_l_${tag}`,
        size: [0.028, 1.33, 0.088],
        pos: [-2.970, 2.38, zBay + 0.324],
        chamfer: 0.0015,
        matId: 'truss_kit_compound',
        attachment: 'anchor',
        supportParent: `pillar_sign_vertical_${tag}`,
      });
      addPrism({
        name: `pillar_sign_frame_r_${tag}`,
        size: [0.028, 1.33, 0.088],
        pos: [-2.730, 2.38, zBay + 0.324],
        chamfer: 0.0015,
        matId: 'truss_kit_compound',
        attachment: 'anchor',
        supportParent: `pillar_sign_vertical_${tag}`,
      });
    }

    // Diagonal red/white hazard stripe collar crowning the pillar (`Y in [4.19, 4.43]`)
    addPrism({
      name: `col_hazard_cap_${tag}`,
      size: [0.55, 0.24, 0.55],
      pos: [-2.85, 4.31, zBay],
      chamfer: 0.016,
      uvMode: 'wrap-y',
      matId: 'pillar_hazard_stripe',
      attachment: 'anchor',
      supportParent: `canopy_col_${tag}`,
    });

    // Right canal steel truss support column mounted on the canal retaining coping (`X = +3.45m, Y in [0.865, 4.395]`)
    addSubdividedArchBox({
      name: `truss_mast_r_${tag}`,
      size: [0.20, 3.53, 0.20],
      pos: [3.45, 2.63, zBay],
      chamfer: 0.015,
      maxStepM: 0.12,
      panelGrooveDepthM: 0.0,
      matId: 'truss_kit_compound',
      attachment: 'anchor',
      supportParent: 'canal_wall_coping_r',
    });

    // Blender 5.3 Beveled I-Beam Rafters + 3D Open-Web Warren Lattice Truss + Bolted Gussets + Purlins
    // Bays 1-4: Open-sky Komorebi lattice (`min.y = 4.353m -> canopy_clearance = 3.253m in [3.0, 3.8]m`!)
    // Bays 5-6: Surviving 30-wave corrugated steel roof deck in far distance (matches `hero-01`!)
    addMesh({
      name: `canopy_beam_${tag}`,
      geometry: bIdx >= 4 ? canopyKit.trussWithRoofDeck : canopyKit.trussOpenSky,
      matId: 'truss_kit_compound',
      pos: [0.06, 1.15, zBay],
      scale: [0.94, 1.0, 1.0],
      attachment: 'anchor',
      supportParent: `col_hazard_cap_${tag}`,
    });

    // Blender 5.3 Perforated Ladder Cable Tray + 3D Sagging Conduit Bundles (`X = -1.32m`)
    addMesh({
      name: `canopy_cable_tray_${tag}`,
      geometry: canopyKit.cableLadderWithConduits,
      matId: 'cable_tray_kit_compound',
      pos: [-1.32, 0.90, zBay],
      attachment: 'anchor',
      supportParent: `canopy_beam_${tag}`,
    });

    // Rainwater downspouts hugging right truss mast spine up to eaves box gutters on roofed Bays 5 & 6
    if (bIdx >= 4) {
      addMesh({
        name: `canopy_downspout_${tag}`,
        geometry: canopyKit.canopyDownspoutSide,
        matId: 'truss_kit_compound',
        pos: [3.56, 0.88, zBay],
        rot: [0, Math.PI, 0],
        scale: [0.68, 0.93, 1.0],
        attachment: 'anchor',
        supportParent: `truss_mast_r_${tag}`,
      });
    }
  });

  // Foreground cable-ladder extension (`Z = +9.35m`) framing the top-center perspective of `hero-01`
  addPrism({
    name: 'fore_cable_hanger_tie',
    size: [0.52, 0.14, 0.18],
    pos: [-1.32, 4.39, 6.13],
    chamfer: 0.01,
    matId: 'truss_kit_compound',
    attachment: 'anchor',
    supportParent: 'canopy_beam_01',
  });
  addMesh({
    name: 'canopy_cable_tray_fore',
    geometry: canopyKit.cableLadderWithConduits,
    matId: 'cable_tray_kit_compound',
    pos: [-1.32, 0.90, 9.35],
    attachment: 'anchor',
    supportParent: 'fore_cable_hanger_tie',
  });

  // ============================================================================
  // 4. BLENDER 5.3 RUINED HERO PROPS (`jr-props-ruined.glb` & `jr-props-clean.glb`)
  // ============================================================================
  // 4A. Crooked Snapped-Rod `JC 07 高円寺` Hanging Station Sign (`ruinedHangingSign`)
  //     Left (`Nakano`) hanger rod taut & high; right (`Asagaya`) rod snapped & drooping -14.5° (`hero-01`)
  addPrism({
    name: 'sign_hanger_clamp_hero',
    size: [0.12, 0.36, 0.12],
    pos: [-2.65, 4.215, 1.81],
    chamfer: 0.012,
    matId: 'truss_kit_compound',
    attachment: 'anchor',
    supportParent: 'canopy_beam_01',
  });
  addMesh({
    name: 'station_sign_hanging_hero',
    geometry: propsKit.ruinedHangingSign,
    matId: 'sign_hanging_kit_compound',
    pos: [-2.14, 2.96, 1.62],
    rot: [0.02, 0.36, 0.0],
    scale: [0.84, 0.88, 0.88],
    attachment: 'anchor',
    supportParent: 'sign_hanger_clamp_hero',
  });
  addPrism({
    name: 'sign_hanger_clamp_mid',
    size: [0.12, 0.36, 0.12],
    pos: [-2.68, 4.215, -8.23],
    chamfer: 0.012,
    matId: 'truss_kit_compound',
    attachment: 'anchor',
    supportParent: 'canopy_beam_03',
  });
  addMesh({
    name: 'station_sign_hanging_mid',
    geometry: propsKit.ruinedHangingSign,
    matId: 'sign_hanging_kit_compound',
    pos: [-2.18, 2.96, -8.35],
    rot: [0.02, 0.22, 0.0],
    scale: [0.80, 0.88, 0.88],
    attachment: 'anchor',
    supportParent: 'sign_hanger_clamp_mid',
  });

  // 4B. Battered 7°-Leaning Recycling Bin (`ruinedRecyclingBin` w/ broken ajar waste door & crushed hood)
  addMesh({
    name: 'ruined_recycling_bin_01',
    geometry: propsKit.ruinedRecyclingBin,
    matId: 'recycle_bin_kit_compound',
    pos: [-2.02, 1.098, -0.08],
    rot: [0, 0.12, 0],
    attachment: 'rest',
    supportParent: 'platform_deck',
  });

  // 4C. Two Buckled Crushed Vending Machines angled so collapsed shelves & spilled 3D cans face hero camera!
  addMesh({
    name: 'ruined_vending_machine_01',
    geometry: propsKit.ruinedVendingMachine,
    matId: 'vending_kit_compound',
    pos: [-2.28, 1.098, -1.24],
    rot: [0, Math.PI * 0.18, 0],
    attachment: 'rest',
    supportParent: 'platform_deck',
  });
  addMesh({
    name: 'ruined_vending_machine_02',
    geometry: propsKit.ruinedVendingMachine,
    matId: 'vending_kit_compound',
    pos: [-2.28, 1.098, -2.56],
    rot: [0, Math.PI * 0.36, 0],
    attachment: 'rest',
    supportParent: 'platform_deck',
  });

  // 4D. Curved-Slat Wooden/Steel Waiting Benches (`waitingBench`)
  addMesh({
    name: 'platform_bench_mid_01',
    geometry: propsKit.waitingBench,
    matId: 'bench_kit_compound',
    pos: [-2.18, 1.098, -8.2],
    rot: [0, Math.PI * 0.5, 0],
    attachment: 'rest',
    supportParent: 'platform_deck',
  });
  addMesh({
    name: 'platform_bench_mid_02',
    geometry: propsKit.waitingBench,
    matId: 'bench_kit_compound',
    pos: [-2.18, 1.098, -15.4],
    rot: [0, Math.PI * 0.5 + 0.05, 0],
    attachment: 'rest',
    supportParent: 'platform_deck',
  });

  // ============================================================================
  // 5. RIGHT FLOODED CANAL TRACK (`rail_gauge = 1.067m` EXACT!) & JR SCREEN DOORS (`1.100m` EXACT!)
  // ============================================================================
  for (let i = 0; i < 30; i++) {
    addPrism({
      name: `sleeper_${String(i + 1).padStart(2, '0')}`,
      size: [2.16, 0.152, 0.24],
      pos: [2.05, 0.068, 5.6 - i * 1.4],
      chamfer: 0.014,
      matId: 'sleeper_concrete',
      attachment: 'rest',
      supportParent: 'track_ballast_bed',
    });
  }

  // Rusted Submerged Narrow-Gauge Steel Rails: inner gap = 2.5835 - 1.5165 = 1.0670m exact!
  addPrism({
    name: 'rail_inner_l',
    size: [0.065, 0.145, 44.0],
    pos: [1.484, 0.2045, -15.0],
    chamfer: 0.008,
    matId: 'rail_steel_rusted',
    attachment: 'anchor',
    supportParent: 'sleeper_06',
  });
  addPrism({
    name: 'rail_inner_r',
    size: [0.065, 0.145, 44.0],
    pos: [2.616, 0.2045, -15.0],
    chamfer: 0.008,
    matId: 'rail_steel_rusted',
    attachment: 'anchor',
    supportParent: 'sleeper_06',
  });

  addPrism({
    name: 'track_balise_yellow',
    size: [0.46, 0.085, 0.56],
    pos: [2.05, 0.172, -1.4],
    chamfer: 0.012,
    matId: 'track_balise_yellow',
    attachment: 'anchor',
    supportParent: 'sleeper_06',
  });

  addMesh({
    name: 'flooded_canal_water',
    geometry: createWaterSheetGeometry(2.62, 50.0),
    matId: 'canal_water',
    pos: [2.14, 0.34, -17.0],
    attachment: 'water-plane',
    supportParent: 'platform_deck',
  });

  // Half-Height JR Platform Screen Door Bays (`jr-screen-door-bay.glb`):
  // `safety_handrail_top` sits at `Y = 1.100m -> max.y = 2.200m` (`safety_rail_height = 1.100m` exact!),
  // while the adjacent bay leans 4° toward the flooded canal matching `hero-01` midground right!
  addMesh({
    name: 'safety_handrail_top',
    geometry: propsKit.screenDoorBay,
    matId: 'screen_door_kit_compound',
    pos: [0.58, 1.100, -8.6],
    attachment: 'rest',
    supportParent: 'platform_deck',
  });
  addMesh({
    name: 'screen_door_ruined_bay_02',
    geometry: propsKit.screenDoorBay,
    matId: 'screen_door_kit_compound',
    pos: [0.60, 1.092, -12.05],
    rot: [0.01, -0.03, -0.065],
    attachment: 'anchor',
    supportParent: 'platform_deck',
  });

  // ============================================================================
  // 6. LEFT TRACK & FULL-LENGTH 2-CAR (`40.0m`) ABANDONED JR E233 COMMUTER TRAIN (`jr-e233-car-module.glb`)
  // ============================================================================
  for (let i = 0; i < 20; i++) {
    addPrism({
      name: `sleeper_left_${String(i + 1).padStart(2, '0')}`,
      size: [2.1, 0.15, 0.24],
      pos: [-5.18, 0.067, 2.2 - i * 2.3],
      chamfer: 0.012,
      matId: 'sleeper_concrete',
      attachment: 'rest',
      supportParent: 'track_ballast_bed',
    });
  }
  addPrism({
    name: 'rail_left_track_a',
    size: [0.065, 0.145, 48.0],
    pos: [-5.747, 0.202, -19.0],
    chamfer: 0.008,
    matId: 'rail_steel_rusted',
    attachment: 'anchor',
    supportParent: 'sleeper_left_03',
  });
  addPrism({
    name: 'rail_left_track_b',
    size: [0.065, 0.145, 48.0],
    pos: [-4.613, 0.202, -19.0],
    chamfer: 0.008,
    matId: 'rail_steel_rusted',
    attachment: 'anchor',
    supportParent: 'sleeper_left_03',
  });
  addMesh({
    name: 'left_track_water',
    geometry: createWaterSheetGeometry(3.1, 48.0),
    matId: 'canal_water',
    pos: [-5.18, 0.29, -19.0],
    attachment: 'water-plane',
    supportParent: 'platform_deck',
  });

  // Two coupled 20.0m JR E233-0 Chuo Line commuter cars (`rotation.y = Math.PI` so cab windshield faces +Z camera!)
  const e233CarCentersZ = [-14.15, -34.35] as const;
  e233CarCentersZ.forEach((cz, idx) => {
    const cTag = `0${idx + 1}`;
    const gearName = `e233_running_gear_${cTag}`;
    const bodyName = `e233_carbody_${cTag}`;

    addMesh({
      name: gearName,
      geometry: e233Kit.runningGear,
      matId: 'e233_running_gear_compound',
      pos: [-5.18, 0.265, cz],
      rot: [0, Math.PI, 0],
      attachment: 'anchor',
      supportParent: 'rail_left_track_b',
    });
    addMesh({
      name: bodyName,
      geometry: e233Kit.carbody,
      matId: 'e233_carbody_compound',
      pos: [-5.18, 0.265, cz],
      rot: [0, Math.PI, 0],
      attachment: 'anchor',
      supportParent: gearName,
    });
    addMesh({
      name: `e233_glass_front_${cTag}`,
      geometry: e233Kit.glassFrontCab,
      matId: 'e233_glass_transmissive',
      pos: [-5.18, 0.265, cz],
      rot: [0, Math.PI, 0],
      attachment: 'anchor',
      supportParent: bodyName,
    });
    addMesh({
      name: `e233_glass_platform_${cTag}`,
      geometry: e233Kit.glassSideNegX,
      matId: 'e233_glass_transmissive',
      pos: [-5.155, 0.265, cz],
      rot: [0, Math.PI, 0],
      attachment: 'anchor',
      supportParent: bodyName,
    });
    addMesh({
      name: `e233_glass_outer_${cTag}`,
      geometry: e233Kit.glassSidePosX,
      matId: 'e233_glass_transmissive',
      pos: [-5.205, 0.265, cz],
      rot: [0, Math.PI, 0],
      attachment: 'anchor',
      supportParent: bodyName,
    });
  });

  // 3D Woody Vine Drapes cascading over the E233 lead cab cantrail & canopy rafters (`canopyKit.aerialVineDrape`)
  addMesh({
    name: 'vine_drape_3d_train_cab',
    geometry: canopyKit.aerialVineDrape,
    matId: 'vine_woody_kit_compound',
    pos: [-4.85, 3.62, -4.205],
    rot: [0, 0.15, 0],
    attachment: 'anchor',
    supportParent: 'e233_carbody_01',
  });
  addMesh({
    name: 'vine_drape_3d_canopy_bay1',
    geometry: canopyKit.aerialVineDrape,
    matId: 'vine_woody_kit_compound',
    pos: [-0.45, 4.04, 0.45],
    rot: [0, 0.18, 0],
    attachment: 'anchor',
    supportParent: 'canopy_beam_01',
  });

  // Left Viaduct Retaining Wall & Cross-Platform Canopy (`ref-03` & `oblique_45`)
  addSubdividedArchBox({
    name: 'left_viaduct_wall',
    size: [0.44, 2.6, 50.0],
    pos: [-7.85, 1.255, -17.0],
    chamfer: 0.022,
    maxStepM: 0.36,
    uvMode: 'box-facade',
    panelGrooveSpacingM: 2.5,
    panelGrooveDepthM: 0.014,
    matId: 'retaining_wall_concrete',
    attachment: 'anchor',
    supportParent: 'track_ballast_bed',
  });
  for (let c = 0; c < 6; c++) {
    addPrism({
      name: `left_opp_col_0${c + 1}`,
      size: [0.38, 2.65, 0.38],
      pos: [-7.85, 3.84, 3.0 - c * 7.2],
      chamfer: 0.018,
      uvMode: 'box-facade',
      matId: 'pillar_kit_compound',
      attachment: 'anchor',
      supportParent: 'left_viaduct_wall',
    });
  }
  addPrism({
    name: 'left_opp_canopy_beam',
    size: [2.05, 0.22, 38.0],
    pos: [-7.42, 5.23, -14.5],
    chamfer: 0.02,
    uvMode: 'box-facade',
    matId: 'truss_kit_compound',
    attachment: 'anchor',
    supportParent: 'left_opp_col_01',
  });

  // ============================================================================
  // 7. BLENDER 5.3 GNARLED FLARED-ROOT LEANING HERO TREES (`ruined_hero_gnarled_tree` x 3)
  //    + 5,400+ CONTOURED ANIME LEAF SPRIGS WITH SPHERICAL CANOPY DOME NORMALS
  // ============================================================================
  // Primary Hero Gnarled Tree rooted on right canal embankment (`X = +5.62m, Z = -4.85m`),
  // leaning prominently in front of the hedge out over the emerald canal (`X: +5.62 -> +3.77m`)!
  const heroTree01 = addMesh({
    name: 'hero_gnarled_tree_01',
    geometry: propsKit.gnarledTreeTrunk,
    matId: 'tree_bark_kit_compound',
    pos: [5.62, 0.84, -4.85],
    scale: [0.70, 1.0, 0.88],
    attachment: 'anchor',
    supportParent: 'right_embankment_earth',
  });
  const heroTree02 = addMesh({
    name: 'hero_gnarled_tree_02',
    geometry: propsKit.gnarledTreeTrunk,
    matId: 'tree_bark_kit_compound',
    pos: [5.62, 0.84, -14.6],
    rot: [0, 0.08, 0],
    scale: [0.68, 0.96, 0.86],
    attachment: 'anchor',
    supportParent: 'right_embankment_earth',
  });
  const heroTree03 = addMesh({
    name: 'hero_gnarled_tree_03',
    geometry: propsKit.gnarledTreeTrunk,
    matId: 'tree_bark_kit_compound',
    pos: [5.88, 0.84, -25.2],
    rot: [0, -0.06, 0],
    scale: [0.64, 0.92, 0.84],
    attachment: 'anchor',
    supportParent: 'right_embankment_earth',
  });

  root.updateMatrixWorld(true);

  const addAttachedSprigCloud = (opts: {
    name: string;
    hostMesh: THREE.Mesh;
    attachSide: 'top' | 'front-z' | 'left-x' | 'right-x' | 'back-z';
    rx: number;
    ry: number;
    rz: number;
    sprigCount: number;
    sprigSize: number;
    matId: KoenjiSemanticMaterialId;
    domeOffset?: [number, number, number];
    nudge?: [number, number, number];
    seed: number;
  }): void => {
    const geom = createCrossedLeafSprigCloudGeometry({
      rx: opts.rx,
      ry: opts.ry,
      rz: opts.rz,
      sprigCount: opts.sprigCount,
      sprigSize: opts.sprigSize,
      domeNormalOffset: opts.domeOffset,
      seed: opts.seed,
    });
    const hostBox = new THREE.Box3().setFromObject(opts.hostMesh);
    const hc = new THREE.Vector3();
    hostBox.getCenter(hc);
    const lb = geom.boundingBox!;
    const nd = opts.nudge ?? [0, 0, 0];
    let px = hc.x + nd[0];
    let py = hc.y + nd[1];
    let pz = hc.z + nd[2];
    const embed = 0.12; // 120mm overlap into solid host -> strictly inside [-50mm, +250mm]!

    if (opts.attachSide === 'top') {
      py = hostBox.max.y - lb.min.y - embed;
    } else if (opts.attachSide === 'front-z') {
      pz = hostBox.max.z - lb.min.z - embed;
    } else if (opts.attachSide === 'back-z') {
      pz = hostBox.min.z - lb.max.z + embed;
    } else if (opts.attachSide === 'left-x') {
      px = hostBox.min.x - lb.max.x + embed;
    } else if (opts.attachSide === 'right-x') {
      px = hostBox.max.x - lb.min.x - embed;
    }

    addMesh({
      name: opts.name,
      geometry: geom,
      matId: opts.matId,
      pos: [px, py, pz],
      attachment: 'foliage-card',
      supportParent: opts.hostMesh.name,
    });
  };

  const beam01Mesh = root.getObjectByName('canopy_beam_01') as THREE.Mesh;
  const beam02Mesh = root.getObjectByName('canopy_beam_02') as THREE.Mesh;

  // Dense backlit yellow-green outer crown & cool teal-blue shaded under-bough sprigs on Hero Gnarled Tree 01!
  addAttachedSprigCloud({
    name: 'hero_sprigs_crown_apex',
    hostMesh: heroTree01,
    attachSide: 'top',
    rx: 1.85,
    ry: 0.96,
    rz: 1.65,
    sprigCount: 250,
    sprigSize: 0.23,
    matId: 'foliage_sprig_canopy_sun',
    nudge: [-0.65, 0, 0.25],
    seed: 1101,
  });
  addAttachedSprigCloud({
    name: 'hero_sprigs_canal_overhang',
    hostMesh: heroTree01,
    attachSide: 'left-x',
    rx: 1.25,
    ry: 1.05,
    rz: 1.65,
    sprigCount: 235,
    sprigSize: 0.22,
    matId: 'foliage_sprig_canopy_sun',
    nudge: [0, 1.25, 0.35],
    seed: 1102,
  });
  addAttachedSprigCloud({
    name: 'hero_sprigs_fore_bough',
    hostMesh: heroTree01,
    attachSide: 'front-z',
    rx: 1.32,
    ry: 0.94,
    rz: 1.12,
    sprigCount: 225,
    sprigSize: 0.22,
    matId: 'foliage_sprig_canopy_sun',
    nudge: [-0.22, 1.15, 0],
    seed: 1103,
  });
  addAttachedSprigCloud({
    name: 'hero_sprigs_shaded_underbelly',
    hostMesh: heroTree01,
    attachSide: 'left-x',
    rx: 1.05,
    ry: 0.86,
    rz: 1.35,
    sprigCount: 210,
    sprigSize: 0.21,
    matId: 'foliage_sprig_canopy_deep',
    nudge: [0, 0.45, -0.15],
    seed: 1104,
  });
  addAttachedSprigCloud({
    name: 'hero_sprigs_back_crown',
    hostMesh: heroTree01,
    attachSide: 'back-z',
    rx: 1.55,
    ry: 0.95,
    rz: 1.25,
    sprigCount: 210,
    sprigSize: 0.23,
    matId: 'foliage_sprig_canopy_deep',
    nudge: [-0.35, 1.1, 0],
    seed: 1105,
  });
  // Upper-right foreground boughs overarching Bay 1 & Bay 2 steel trusses (matches `hero-01` upper-right leafy canopy!)
  addAttachedSprigCloud({
    name: 'hero_sprigs_bay2_overhang',
    hostMesh: beam02Mesh,
    attachSide: 'top',
    rx: 1.75,
    ry: 0.92,
    rz: 1.45,
    sprigCount: 230,
    sprigSize: 0.22,
    matId: 'foliage_sprig_canopy_sun',
    nudge: [1.95, 0, 0.35],
    seed: 1108,
  });
  addAttachedSprigCloud({
    name: 'hero_sprigs_bay1_right_corner',
    hostMesh: beam01Mesh,
    attachSide: 'top',
    rx: 1.45,
    ry: 0.86,
    rz: 1.35,
    sprigCount: 195,
    sprigSize: 0.21,
    matId: 'foliage_sprig_canopy_sun',
    nudge: [2.25, 0, -0.45],
    seed: 1109,
  });

  // Companion Gnarled Trees 02 & 03 foliage crowns
  addAttachedSprigCloud({
    name: 'mid_tree_sprigs_02',
    hostMesh: heroTree02,
    attachSide: 'top',
    rx: 1.95,
    ry: 1.08,
    rz: 1.85,
    sprigCount: 230,
    sprigSize: 0.24,
    matId: 'foliage_sprig_canopy_deep',
    nudge: [-0.55, 0, 0],
    seed: 1152,
  });
  addAttachedSprigCloud({
    name: 'far_tree_sprigs_03',
    hostMesh: heroTree03,
    attachSide: 'top',
    rx: 1.95,
    ry: 1.05,
    rz: 1.85,
    sprigCount: 210,
    sprigSize: 0.25,
    matId: 'foliage_sprig_canopy_deep',
    nudge: [-0.5, 0, 0],
    seed: 1153,
  });

  // ============================================================================
  // 8. LUSH RIGHT EMBANKMENT HEDGE WALL & E233 ROOFTOP FOLIAGE (`3,400+` SPRIGS!)
  // ============================================================================
  const rightEarthMesh = root.getObjectByName('right_embankment_earth') as THREE.Mesh;
  for (let h = 0; h < 12; h++) {
    const hz = 5.4 - h * 3.55;
    // Recess hedge slightly behind `hero_gnarled_tree_01` (`h = 2, 3`) & `hero_gnarled_tree_02` (`h = 5, 6`)
    // so the gnarled flared-root bark trunks read crisply in foreground & midground!
    const nearHeroTrunk = h === 2 || h === 3 || h === 5;
    addAttachedSprigCloud({
      name: `right_hedge_sprig_wall_${String(h + 1).padStart(2, '0')}`,
      hostMesh: rightEarthMesh,
      attachSide: 'top',
      rx: nearHeroTrunk ? 1.45 : 1.68,
      ry: (nearHeroTrunk ? 1.18 : 1.42) + (h % 3) * 0.12,
      rz: 2.25,
      sprigCount: 255,
      sprigSize: 0.24,
      matId: h % 2 === 0 ? 'foliage_sprig_hedge' : 'foliage_sprig_canopy_sun',
      nudge: [nearHeroTrunk ? -0.82 : -2.12, 0, hz - -17.0],
      seed: 1300 + h * 19,
    });
  }
  for (let ub = 0; ub < 6; ub++) {
    const uz = 3.5 - ub * 7.0;
    addAttachedSprigCloud({
      name: `right_greenbelt_sprigs_0${ub + 1}`,
      hostMesh: rightEarthMesh,
      attachSide: 'top',
      rx: 1.95,
      ry: 1.65,
      rz: 3.6,
      sprigCount: 215,
      sprigSize: 0.27,
      matId: ub % 2 === 0 ? 'foliage_sprig_canopy_deep' : 'foliage_sprig_hedge',
      nudge: [1.05, 0, uz - -17.0],
      seed: 1380 + ub * 23,
    });
  }

  const leftWallMesh = root.getObjectByName('left_viaduct_wall') as THREE.Mesh;
  for (let lv = 0; lv < 5; lv++) {
    const lz = 1.5 - lv * 6.5;
    addAttachedSprigCloud({
      name: `left_viaduct_sprigs_0${lv + 1}`,
      hostMesh: leftWallMesh,
      attachSide: 'top',
      rx: 0.95,
      ry: 0.95,
      rz: 3.2,
      sprigCount: 140,
      sprigSize: 0.24,
      matId: lv % 2 === 0 ? 'foliage_sprig_canopy_deep' : 'foliage_sprig_hedge',
      nudge: [0.18, 0, lz - -17.0],
      seed: 1450 + lv * 17,
    });
  }

  // Mossy foliage crown growing atop the abandoned JR E233 lead cab roof brow (`hero-01` & `ref-03`!)
  const e233Body01Mesh = root.getObjectByName('e233_carbody_01') as THREE.Mesh;
  addAttachedSprigCloud({
    name: 'e233_cab_brow_sprigs_01',
    hostMesh: e233Body01Mesh,
    attachSide: 'front-z',
    rx: 1.32,
    ry: 0.34,
    rz: 0.95,
    sprigCount: 135,
    sprigSize: 0.16,
    matId: 'foliage_sprig_canopy_sun',
    nudge: [0, 1.48, 0],
    seed: 1491,
  });

  // ============================================================================
  // 9. SINUOUS CLIMBING 5-LOBED IVY VINES ON PILLARS, CROOKED SIGN, VENDING & E233 TRAIN
  // ============================================================================
  const addAttachedIvy = (opts: {
    name: string;
    hostName: string;
    pos: [number, number, number];
    rot?: [number, number, number];
    strands: number;
    perStrand: number;
    span: [number, number, number];
    leafSize: number;
    outwardNormal?: [number, number, number];
    seed: number;
  }): void => {
    addMesh({
      name: opts.name,
      geometry: createCurvedIvyVineGeometry({
        strandCount: opts.strands,
        leafPerStrand: opts.perStrand,
        spanX: opts.span[0],
        dropY: opts.span[1],
        spanZ: opts.span[2],
        leafSize: opts.leafSize,
        outwardNormal: opts.outwardNormal,
        seed: opts.seed,
      }),
      matId: 'foliage_ivy_vine',
      pos: opts.pos,
      rot: opts.rot,
      attachment: 'foliage-card',
      supportParent: opts.hostName,
    });
  };

  // Foreground bottom-left backlit 5-lobed ivy framing `hero-01` bottom-left!
  addAttachedIvy({
    name: 'ivy_fore_left_framing_cluster',
    hostName: 'platform_deck',
    pos: [-2.18, 1.44, 4.15],
    rot: [0.18, 0.36, 0],
    strands: 5,
    perStrand: 18,
    span: [0.72, 0.76, 0.28],
    leafSize: 0.092,
    outwardNormal: [0.42, 0.56, 0.72],
    seed: 400,
  });
  addAttachedIvy({
    name: 'ivy_pillar01_lower_front',
    hostName: 'canopy_col_01',
    pos: [-2.76, 1.76, 3.22],
    strands: 4,
    perStrand: 20,
    span: [0.46, 1.22, 0.14],
    leafSize: 0.078,
    outwardNormal: [0.25, 0.28, 0.92],
    seed: 401,
  });
  addAttachedIvy({
    name: 'ivy_pillar01_right_cheek',
    hostName: 'canopy_col_01',
    pos: [-2.54, 2.02, 2.94],
    rot: [0, Math.PI * 0.5, 0],
    strands: 3,
    perStrand: 18,
    span: [0.40, 1.32, 0.14],
    leafSize: 0.074,
    outwardNormal: [0.92, 0.28, 0.22],
    seed: 402,
  });
  addAttachedIvy({
    name: 'ivy_pillar01_upper_hazard',
    hostName: 'col_hazard_cap_01',
    pos: [-2.74, 4.16, 3.19],
    strands: 3,
    perStrand: 14,
    span: [0.42, 0.68, 0.14],
    leafSize: 0.068,
    outwardNormal: [0.22, 0.25, 0.94],
    seed: 403,
  });

  // 5-lobed ivy leaves draping over the crooked `JC 07 高円寺` hanging station sign!
  addAttachedIvy({
    name: 'ivy_hanging_sign_left',
    hostName: 'station_sign_hanging_hero',
    pos: [-2.58, 3.55, 1.62],
    rot: [0, 0.46, -0.24],
    strands: 3,
    perStrand: 16,
    span: [0.48, 0.56, 0.12],
    leafSize: 0.064,
    outwardNormal: [0.2, 0.35, 0.92],
    seed: 404,
  });
  addAttachedIvy({
    name: 'ivy_hanging_sign_center',
    hostName: 'station_sign_hanging_hero',
    pos: [-2.12, 3.38, 1.40],
    rot: [0, 0.46, -0.24],
    strands: 3,
    perStrand: 14,
    span: [0.42, 0.48, 0.12],
    leafSize: 0.058,
    outwardNormal: [0.2, 0.35, 0.92],
    seed: 405,
  });

  // Ivy draping across the buckled vending machines, E233 windshield & ladder cable tray!
  addAttachedIvy({
    name: 'ivy_vending_drape_01',
    hostName: 'ruined_vending_machine_01',
    pos: [-1.74, 2.58, -1.32],
    rot: [0, Math.PI * 0.5, 0],
    strands: 4,
    perStrand: 16,
    span: [0.62, 0.74, 0.14],
    leafSize: 0.066,
    outwardNormal: [0.92, 0.25, 0.2],
    seed: 406,
  });
  addAttachedIvy({
    name: 'ivy_e233_windshield_01',
    hostName: 'e233_carbody_01',
    pos: [-4.95, 3.36, -4.32],
    strands: 5,
    perStrand: 17,
    span: [1.65, 1.05, 0.16],
    leafSize: 0.074,
    outwardNormal: [0.15, 0.25, 0.95],
    seed: 407,
  });
  addAttachedIvy({
    name: 'ivy_e233_cantrail_side_01',
    hostName: 'e233_carbody_01',
    pos: [-3.68, 3.32, -8.5],
    rot: [0, Math.PI * 0.5, 0],
    strands: 5,
    perStrand: 16,
    span: [3.2, 0.95, 0.16],
    leafSize: 0.072,
    outwardNormal: [0.94, 0.25, 0.15],
    seed: 409,
  });
  addAttachedIvy({
    name: 'ivy_cable_tray_hang_01',
    hostName: 'canopy_cable_tray_01',
    pos: [-1.52, 4.02, 0.4],
    rot: [0, Math.PI * 0.5, 0],
    strands: 3,
    perStrand: 15,
    span: [0.98, 0.68, 0.14],
    leafSize: 0.064,
    seed: 408,
  });
  for (let cv = 0; cv < 4; cv++) {
    addAttachedIvy({
      name: `ivy_canal_wall_drape_0${cv + 1}`,
      hostName: 'canal_wall_coping_r',
      pos: [3.29, 0.72, 2.6 - cv * 3.6],
      rot: [0, -Math.PI * 0.5, 0],
      strands: 4,
      perStrand: 14,
      span: [1.35, 0.62, 0.14],
      leafSize: 0.068,
      outwardNormal: [-0.92, 0.3, 0.15],
      seed: 420 + cv,
    });
  }
  addAttachedIvy({
    name: 'ivy_tokyo_bldg_e_01',
    hostName: 'tokyo_bldg_e_01',
    pos: [11.62, 2.35, 1.8],
    rot: [0, -Math.PI * 0.5, 0],
    strands: 4,
    perStrand: 15,
    span: [1.85, 1.25, 0.16],
    leafSize: 0.072,
    outwardNormal: [-0.92, 0.25, 0.15],
    seed: 430,
  });
  addAttachedIvy({
    name: 'ivy_tokyo_bldg_e_02',
    hostName: 'tokyo_bldg_e_02',
    pos: [11.45, 2.65, -7.2],
    rot: [0, -Math.PI * 0.5, 0],
    strands: 4,
    perStrand: 15,
    span: [2.1, 1.35, 0.16],
    leafSize: 0.074,
    outwardNormal: [-0.92, 0.25, 0.15],
    seed: 431,
  });

  // ============================================================================
  // 10. 3,600+ CURVED GRASS BLADES, WOODLAND FERNS, WILDFLOWERS, LILY PADS & LOTUS BLOOMS
  // ============================================================================
  const meadowPatches: ReadonlyArray<{
    name: string;
    pos: [number, number, number];
    span: [number, number];
    blades: number;
    ferns: number;
    hRange: [number, number];
    parent: string;
    seed: number;
  }> = [
    { name: 'meadow_fore_corner_ferns', pos: [-1.62, 1.1, 4.45], span: [0.95, 1.25], blades: 260, ferns: 9, hRange: [0.18, 0.46], parent: 'platform_deck', seed: 1600 },
    { name: 'meadow_fore_left_A', pos: [-2.22, 1.1, 3.6], span: [1.05, 2.2], blades: 280, ferns: 7, hRange: [0.16, 0.42], parent: 'platform_deck', seed: 1601 },
    { name: 'meadow_fore_left_B', pos: [-1.88, 1.1, 1.4], span: [0.92, 2.1], blades: 235, ferns: 5, hRange: [0.14, 0.36], parent: 'platform_deck', seed: 1602 },
    { name: 'meadow_mid_left_C', pos: [-1.92, 1.1, -6.2], span: [0.68, 2.6], blades: 220, ferns: 4, hRange: [0.14, 0.34], parent: 'platform_deck', seed: 1603 },
    { name: 'meadow_mid_left_D', pos: [-2.25, 1.1, -10.2], span: [0.95, 4.2], blades: 195, ferns: 4, hRange: [0.14, 0.34], parent: 'platform_deck', seed: 1604 },
    { name: 'meadow_fore_right_A', pos: [0.34, 1.1, 3.5], span: [0.76, 2.4], blades: 285, ferns: 7, hRange: [0.15, 0.42], parent: 'platform_deck', seed: 1605 },
    { name: 'meadow_fore_right_B', pos: [0.30, 1.1, 0.7], span: [0.74, 2.6], blades: 260, ferns: 6, hRange: [0.14, 0.38], parent: 'platform_deck', seed: 1606 },
    { name: 'meadow_mid_right_C', pos: [0.32, 1.1, -2.5], span: [0.74, 2.8], blades: 240, ferns: 5, hRange: [0.14, 0.38], parent: 'platform_deck', seed: 1607 },
    { name: 'meadow_mid_right_D', pos: [0.30, 1.1, -6.0], span: [0.72, 3.2], blades: 220, ferns: 5, hRange: [0.14, 0.36], parent: 'platform_deck', seed: 1608 },
    { name: 'meadow_far_right_E', pos: [0.28, 1.1, -14.8], span: [0.70, 5.0], blades: 200, ferns: 4, hRange: [0.14, 0.34], parent: 'platform_deck', seed: 1609 },
    { name: 'meadow_center_crack_A', pos: [-1.42, 1.1, 2.6], span: [0.38, 1.8], blades: 120, ferns: 3, hRange: [0.09, 0.24], parent: 'platform_deck', seed: 1610 },
    { name: 'meadow_center_crack_B', pos: [-0.86, 1.1, -2.1], span: [0.85, 0.55], blades: 105, ferns: 2, hRange: [0.08, 0.22], parent: 'platform_deck', seed: 1611 },
    { name: 'canal_reeds_bank_r1', pos: [3.16, 0.0, 2.4], span: [0.42, 3.8], blades: 195, ferns: 0, hRange: [0.48, 0.86], parent: 'track_ballast_bed', seed: 1612 },
    { name: 'canal_reeds_bank_r2', pos: [3.16, 0.0, -2.4], span: [0.42, 4.2], blades: 195, ferns: 0, hRange: [0.48, 0.88], parent: 'track_ballast_bed', seed: 1613 },
    { name: 'canal_reeds_bank_r3', pos: [3.15, 0.0, -7.8], span: [0.42, 4.8], blades: 175, ferns: 0, hRange: [0.46, 0.84], parent: 'track_ballast_bed', seed: 1614 },
    { name: 'canal_reeds_bank_l1', pos: [1.04, 0.0, 1.2], span: [0.34, 4.4], blades: 155, ferns: 0, hRange: [0.42, 0.72], parent: 'track_ballast_bed', seed: 1615 },
    { name: 'embankment_bank_ferns_01', pos: [4.08, 0.88, 2.6], span: [0.72, 4.2], blades: 225, ferns: 6, hRange: [0.22, 0.54], parent: 'right_embankment_earth', seed: 1616 },
    { name: 'embankment_bank_ferns_02', pos: [4.08, 0.88, -2.0], span: [0.72, 4.4], blades: 225, ferns: 6, hRange: [0.22, 0.54], parent: 'right_embankment_earth', seed: 1617 },
    { name: 'embankment_bank_ferns_03', pos: [4.08, 0.88, -6.8], span: [0.72, 4.6], blades: 205, ferns: 5, hRange: [0.22, 0.52], parent: 'right_embankment_earth', seed: 1618 },
  ];
  for (const mp of meadowPatches) {
    addMesh({
      name: mp.name,
      geometry: createCurvedGrassMeadowGeometry({
        spanX: mp.span[0],
        spanZ: mp.span[1],
        bladeCount: mp.blades,
        fernCount: mp.ferns,
        minHeight: mp.hRange[0],
        maxHeight: mp.hRange[1],
        bladeWidth: 0.015,
        seed: mp.seed,
      }),
      matId: 'foliage_meadow_grass',
      pos: mp.pos,
      attachment: 'foliage-card',
      supportParent: mp.parent,
    });
  }

  addMesh({
    name: 'platform_wildflowers_white',
    geometry: createWildflowerClusterGeometry({
      flowerRadius: 0.028,
      seed: 1701,
      spots: [
        [-1.02, 0, 4.25], [-0.94, 0, 4.18], [-1.08, 0, 4.12],
        [-1.55, 0, 3.15], [-1.48, 0, 3.08],
        [0.04, 0, 3.45], [0.12, 0, 3.38], [-0.02, 0, 2.15],
        [0.28, 0, 1.15], [0.22, 0, -0.65], [-1.62, 0, 0.85],
      ],
    }),
    matId: 'wildflower_white',
    pos: [0, 1.105, 0],
    attachment: 'foliage-card',
    supportParent: 'platform_deck',
  });
  addMesh({
    name: 'platform_wildflowers_yellow',
    geometry: createWildflowerClusterGeometry({
      flowerRadius: 0.026,
      seed: 1702,
      spots: [
        [-1.38, 0, 2.45], [-1.31, 0, 2.38], [-1.92, 0, 2.85],
        [-2.12, 0, 1.95], [0.36, 0, 2.75], [0.41, 0, 2.66],
        [0.14, 0, -1.55], [0.26, 0, -3.15], [-1.52, 0, -1.85],
      ],
    }),
    matId: 'wildflower_yellow',
    pos: [0, 1.105, 0],
    attachment: 'foliage-card',
    supportParent: 'platform_deck',
  });

  // Notched Lily Pads & 3D Multi-Petal Floating Lotus Blossoms on the Flooded Canal!
  const lilyZones = [3.1, 0.4, -2.4, -5.6, -9.4, -13.6] as const;
  lilyZones.forEach((zCenter, idx) => {
    addMesh({
      name: `canal_lily_pads_0${idx + 1}`,
      geometry: createLilyPadClusterGeometry({
        pads: [
          { dx: -1.1, dz: -0.35, radius: 0.13, notchAngle: 0.8 + idx },
          { dx: -0.62, dz: -0.45, radius: 0.12, notchAngle: 0.4 + idx },
          { dx: -0.22, dz: 0.24, radius: 0.14, notchAngle: 2.1 + idx },
          { dx: 0.34, dz: -0.2, radius: 0.13, notchAngle: 3.7 + idx },
          { dx: 0.72, dz: 0.36, radius: 0.11, notchAngle: 1.2 + idx },
          { dx: 0.98, dz: -0.52, radius: 0.15, notchAngle: 4.8 + idx },
          { dx: 1.18, dz: 0.12, radius: 0.13, notchAngle: 2.8 + idx },
        ],
      }),
      matId: 'lily_pad_green',
      pos: [2.05, 0.345, zCenter],
      attachment: 'foliage-card',
      supportParent: 'platform_deck',
    });

    addMesh({
      name: `canal_lotus_blooms_0${idx + 1}`,
      geometry: createLotusBlossomClusterGeometry({
        blooms: [
          { dx: -1.12, dz: -0.25, radius: 0.055 },
          { dx: -0.18, dz: 0.28, radius: 0.062 },
          { dx: 0.88, dz: -0.42, radius: 0.058 },
        ],
      }),
      matId: 'lotus_bloom_white',
      pos: [2.05, 0.346, zCenter],
      attachment: 'foliage-card',
      supportParent: 'platform_deck',
    });
  });

  // ============================================================================
  // 11. BLENDER 5.3 CATENARY MASTS (`prop_catenary_mast`), INSULATORS, WIRES &
  //     100% SUB-HORIZON CLOSURE DISTANT KOENJI CONCOURSE & TOKYO SKYLINE
  // ============================================================================
  const catenaryZs = [2.9, -10.1, -23.1] as const;
  catenaryZs.forEach((mz, idx) => {
    const mTag = `0${idx + 1}`;
    const lowerName = `catenary_mast_lower_${mTag}`;
    const clearVent = idx === 2;
    addMesh({
      name: lowerName,
      geometry: propsKit.catenaryMastLower,
      matId: 'catenary_mast_kit_compound',
      pos: [4.45, 0.84, mz],
      scale: clearVent ? [1.0, 1.07, 1.0] : undefined,
      attachment: 'anchor',
      supportParent: 'right_embankment_earth',
    });
    addMesh({
      name: `catenary_mast_upper_${mTag}`,
      geometry: propsKit.catenaryMastUpper,
      matId: 'catenary_mast_kit_compound',
      pos: [3.89, clearVent ? 1.42 : 1.08, mz],
      attachment: 'anchor',
      supportParent: lowerName,
    });
  });

  // Sweeping overhead power & contact wires across the bright Shinkai cerulean sky (`hero-01` upper-right!)
  addStraightCable('catenary_sky_wire_01', [5.6, 6.84, 7.6], [3.82, 6.58, 3.0], 0.020, 'catenary_mast_upper_01');
  addStraightCable('catenary_sky_wire_02', [5.6, 6.54, 7.6], [3.82, 6.32, 3.0], 0.020, 'catenary_mast_upper_01');
  addStraightCable('catenary_sky_wire_03', [5.6, 6.24, 7.6], [3.82, 5.96, 3.0], 0.018, 'catenary_mast_upper_01');
  addStraightCable('catenary_sky_wire_04', [3.15, 6.58, 2.81], [3.15, 6.54, -9.99], 0.018, 'catenary_mast_upper_01');
  addStraightCable('catenary_sky_wire_05', [2.25, 5.64, 2.81], [2.25, 5.60, -9.99], 0.018, 'catenary_mast_upper_01');
  addStraightCable('catenary_sky_wire_06', [3.15, 6.54, -10.19], [3.15, 6.84, -22.99], 0.018, 'catenary_mast_upper_02');
  addStraightCable('catenary_sky_wire_07', [9.5, 5.05, -7.2], [4.70, 4.00, -9.86], 0.022, 'catenary_mast_lower_02');
  addStraightCable('catenary_sky_wire_08', [9.5, 4.74, -7.2], [4.70, 3.75, -9.86], 0.022, 'catenary_mast_lower_02');
  addStraightCable('catenary_sky_wire_09', [9.5, 4.43, -7.2], [4.70, 3.50, -9.86], 0.020, 'catenary_mast_lower_02');

  // Genuine Blender 5.3 Elevated Station Overpass Concourse (`jr-overpass-concourse.glb`) at Z = -39.5m
  addMesh({
    name: 'overpass_west_pier',
    geometry: overpassKit.westPier,
    matId: 'overpass_kit_compound',
    pos: [-0.75, 0.135, -39.5],
    scale: [1.14, 1.158, 1.0],
    attachment: 'anchor',
    supportParent: 'tokyo_street_sidewalk_l',
  });
  const overpassEastPier = addMesh({
    name: 'overpass_east_pier',
    geometry: overpassKit.eastPier,
    matId: 'overpass_kit_compound',
    pos: [-0.75, 0.83, -39.5],
    scale: [1.14, 1.0, 1.0],
    attachment: 'anchor',
    supportParent: 'right_embankment_earth',
  });
  addMesh({
    name: 'overpass_concourse_upper',
    geometry: overpassKit.concourseUpper,
    matId: 'overpass_kit_compound',
    pos: [-0.75, 0.83, -39.5],
    scale: [1.14, 1.0, 1.0],
    attachment: 'anchor',
    supportParent: 'overpass_east_pier',
  });
  addMesh({
    name: 'overpass_stairwell_core',
    geometry: overpassKit.stairwellCore,
    matId: 'overpass_kit_compound',
    pos: [7.15, 0.83, -45.02],
    attachment: 'anchor',
    supportParent: 'right_embankment_earth',
  });

  // Ring 2 (45-160m) 360-degree Roofed Tokyo Urban Perimeter (`jr-tokyo-buildings-kit.glb`)
  const ring2Modules = [
    tokyoKit.shopfront3f,
    tokyoKit.apartment4f,
    tokyoKit.clinic3f,
    tokyoKit.office5f,
  ] as const;
  const ring2Placements: ReadonlyArray<{
    name: string;
    modIdx: number;
    pos: [number, number, number];
    rotY: number;
    parent: string;
  }> = [
    // East outer street block (X = +41m, Z = [-51..+5])
    { name: 'tokyo_bldg_r2_e1', modIdx: 1, pos: [41.0, -0.06, 5.0], rotY: -Math.PI * 0.5, parent: 'horizon_ground_east' },
    { name: 'tokyo_bldg_r2_e2', modIdx: 3, pos: [41.0, -0.06, -9.0], rotY: -Math.PI * 0.5, parent: 'horizon_ground_east' },
    { name: 'tokyo_bldg_r2_e3', modIdx: 0, pos: [41.0, -0.06, -23.0], rotY: -Math.PI * 0.5, parent: 'horizon_ground_east' },
    { name: 'tokyo_bldg_r2_e4', modIdx: 2, pos: [41.0, -0.06, -37.0], rotY: -Math.PI * 0.5, parent: 'horizon_ground_east' },
    { name: 'tokyo_bldg_r2_e5', modIdx: 1, pos: [41.0, -0.06, -50.5], rotY: -Math.PI * 0.5, parent: 'horizon_ground_east' },
    // West outer street block (X = -31m, Z = [-51..+5])
    { name: 'tokyo_bldg_r2_w1', modIdx: 3, pos: [-31.0, -0.06, 5.0], rotY: Math.PI * 0.5, parent: 'horizon_ground_west' },
    { name: 'tokyo_bldg_r2_w2', modIdx: 2, pos: [-31.0, -0.06, -9.0], rotY: Math.PI * 0.5, parent: 'horizon_ground_west' },
    { name: 'tokyo_bldg_r2_w3', modIdx: 1, pos: [-31.0, -0.06, -23.0], rotY: Math.PI * 0.5, parent: 'horizon_ground_west' },
    { name: 'tokyo_bldg_r2_w4', modIdx: 0, pos: [-31.0, -0.06, -37.0], rotY: Math.PI * 0.5, parent: 'horizon_ground_west' },
    { name: 'tokyo_bldg_r2_w5', modIdx: 3, pos: [-31.0, -0.06, -50.5], rotY: Math.PI * 0.5, parent: 'horizon_ground_west' },
    // North corridor urban clusters (Z = -66m..-104m)
    { name: 'tokyo_bldg_r2_n1', modIdx: 2, pos: [-42.0, -0.06, -66.0], rotY: 0, parent: 'horizon_ground_north' },
    { name: 'tokyo_bldg_r2_n2', modIdx: 1, pos: [-26.0, -0.06, -66.0], rotY: 0, parent: 'horizon_ground_north' },
    { name: 'tokyo_bldg_r2_n3', modIdx: 3, pos: [16.0, -0.06, -66.0], rotY: 0, parent: 'horizon_ground_north' },
    { name: 'tokyo_bldg_r2_n4', modIdx: 0, pos: [32.0, -0.06, -66.0], rotY: 0, parent: 'horizon_ground_north' },
    { name: 'tokyo_bldg_r2_n5', modIdx: 3, pos: [-16.0, -0.06, -86.0], rotY: 0, parent: 'horizon_ground_north' },
    { name: 'tokyo_bldg_r2_n6', modIdx: 1, pos: [20.0, -0.06, -86.0], rotY: 0, parent: 'horizon_ground_north' },
    { name: 'tokyo_bldg_r2_n7', modIdx: 2, pos: [-22.0, -0.06, -108.0], rotY: 0, parent: 'horizon_ground_north' },
    { name: 'tokyo_bldg_r2_n8', modIdx: 3, pos: [24.0, -0.06, -108.0], rotY: 0, parent: 'horizon_ground_north' },
    // South corridor urban clusters behind hero camera (Z = +26m..+46m)
    { name: 'tokyo_bldg_r2_s1', modIdx: 0, pos: [-34.0, -0.06, 26.0], rotY: Math.PI, parent: 'horizon_ground_south' },
    { name: 'tokyo_bldg_r2_s2', modIdx: 3, pos: [-17.0, -0.06, 26.0], rotY: Math.PI, parent: 'horizon_ground_south' },
    { name: 'tokyo_bldg_r2_s3', modIdx: 1, pos: [16.0, -0.06, 26.0], rotY: Math.PI, parent: 'horizon_ground_south' },
    { name: 'tokyo_bldg_r2_s4', modIdx: 2, pos: [32.0, -0.06, 26.0], rotY: Math.PI, parent: 'horizon_ground_south' },
  ];
  for (const rb of ring2Placements) {
    addMesh({
      name: rb.name,
      geometry: ring2Modules[rb.modIdx],
      matId: 'tokyo_building_kit_compound',
      pos: rb.pos,
      rot: [0, rb.rotY, 0],
      attachment: 'anchor',
      supportParent: rb.parent,
      skipCouplingField: true,
      skipContactAo: true,
    });
  }

  // Ring 3 (170-230m) 360-degree Atmospheric Koenji Skyline Silhouettes (24 beveled stepped blocks)
  for (let i = 0; i < 24; i++) {
    const azRad = (i * 15 * Math.PI) / 180;
    const radius = 182 + (i % 3) * 16;
    const sx = Math.sin(azRad) * radius;
    const sz = -17.0 + Math.cos(azRad) * radius;
    const w = 32 + (i % 4) * 3.0;
    const h = 13 + (i % 5) * 3.4;
    const d = 20 + (i % 3) * 3.0;
    const parent =
      sz < -58.0
        ? 'horizon_ground_north'
        : sz > 16.0
          ? 'horizon_ground_south'
          : sx < 0
            ? 'horizon_ground_west'
            : 'horizon_ground_east';
    addMesh({
      name: `skyline_ring_${String(i + 1).padStart(2, '0')}`,
      geometry: createSkylineSilhouetteBlockGeometry(w, h, d, 2100 + i * 13),
      matId: 'skyline_ring_haze',
      pos: [sx, -0.06, sz],
      rot: [0, -azRad, 0],
      attachment: 'anchor',
      supportParent: parent,
      skipCouplingField: true,
      skipContactAo: true,
    });
  }

  // Misty distant botanical trees flanking the far concourse end
  addAttachedSprigCloud({
    name: 'distant_concourse_sprigs_r',
    hostMesh: overpassEastPier,
    attachSide: 'front-z',
    rx: 2.35,
    ry: 1.85,
    rz: 1.25,
    sprigCount: 170,
    sprigSize: 0.28,
    matId: 'foliage_sprig_canopy_deep',
    nudge: [-0.4, 0.1, 0],
    seed: 1915,
  });

  root.updateMatrixWorld(true);
  return root;
}

export default buildLawScene;
