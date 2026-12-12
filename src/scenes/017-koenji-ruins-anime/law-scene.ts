/**
 * Pure-Node & Browser Shared Solid + Botanical 3D Scene Graph for `017-koenji-ruins-anime`
 * (JR Koenji Station `JC 07 高円寺` — Post-Apocalyptic Flooded Overgrown Ruins, Anime Track).
 *
 * Overhauled for Makoto Shinkai / Studio Ghibli film-grade craft:
 * - ZERO low-poly icosahedron bush balls or oversized triangular confetti
 * - Smooth Bishop-frame `CatmullRomCurve3` curved & tapered bark tree trunks + forked branches
 * - `3,800+` crossed contoured 7-point deciduous leaf-cluster sprigs with spherical canopy dome normals
 * - Sinuous 3D climbing ivy vines lined with delicate `4.8-8.2 cm` 5-lobed contoured ivy leaves
 * - ZERO rectangular green turf rugs: organic mossy cracked wet-concrete `platformDeckTex` topped with
 *   `2,500+` slender 3-segment curved grass blades, multi-pinnae fern fronds & white/yellow wildflowers
 * - Notched lily pads + 3D multi-petal white lotus blossoms floating on the flooded `1.067m` rail canal
 * - Complete Tokyo Koenji multi-story apartment neighborhood with balconies & rooftop HVAC penthouses for `oblique_45`
 */
import * as THREE from 'three';
import {
  createCrossedLeafSprigCloudGeometry,
  createCurvedGrassMeadowGeometry,
  createCurvedIvyVineGeometry,
  createCurvedSplineLimbSegment,
  createLilyPadClusterGeometry,
  createLotusBlossomClusterGeometry,
  createSolidPrismGeometry,
  createTaperedCylPrismGeometry,
  createWaterSheetGeometry,
  createWildflowerClusterGeometry,
  orientMeshBetweenPoints,
  type SolidUvMode,
} from './geometryPrimitives';

export type KoenjiSemanticMaterialId =
  | 'ballast_bed'
  | 'platform_concrete'
  | 'platform_curb_mossy'
  | 'tactile_yellow'
  | 'pillar_concrete'
  | 'pillar_hazard_stripe'
  | 'sign_pillar_vertical'
  | 'sign_hanging_koenji'
  | 'sign_hanging_frame'
  | 'truss_steel'
  | 'cable_tray_steel'
  | 'rail_steel_rusted'
  | 'sleeper_concrete'
  | 'track_balise_yellow'
  | 'canal_water'
  | 'platform_puddle'
  | 'recycle_bin_body'
  | 'recycle_bin_label'
  | 'dark_cavity_interior'
  | 'vending_ruined_body'
  | 'vending_shelf_white'
  | 'vending_can_accent'
  | 'vending_can_blue'
  | 'train_weathered_body'
  | 'train_cab_dark'
  | 'train_roof_slate'
  | 'tree_bark'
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
  | 'tokyo_building_warm'
  | 'tokyo_building_cool'
  | 'catenary_wire_dark'
  | 'distant_haze_structure';

type AttachmentTag = 'ground' | 'rest' | 'anchor' | 'foliage-card' | 'water-plane' | 'decal';

const FALLBACK_COLORS: Record<KoenjiSemanticMaterialId, number> = {
  ballast_bed: 0x3f544e,
  platform_concrete: 0x969e94,
  platform_curb_mossy: 0x618f44,
  tactile_yellow: 0xc2b438,
  pillar_concrete: 0xb2b8ae,
  pillar_hazard_stripe: 0xb8584a,
  sign_pillar_vertical: 0xdfdcd0,
  sign_hanging_koenji: 0xe3dfd3,
  sign_hanging_frame: 0x727c84,
  truss_steel: 0x6e7d8a,
  cable_tray_steel: 0x5c6b78,
  rail_steel_rusted: 0x7c6252,
  sleeper_concrete: 0x6b7e78,
  track_balise_yellow: 0xd4b034,
  canal_water: 0x1ea496,
  platform_puddle: 0x3b78bd,
  recycle_bin_body: 0x7c8374,
  recycle_bin_label: 0x8a9280,
  dark_cavity_interior: 0x262e36,
  vending_ruined_body: 0xb8beb4,
  vending_shelf_white: 0xd2d6ce,
  vending_can_accent: 0xc65b3c,
  vending_can_blue: 0x3b78a4,
  train_weathered_body: 0x9aa298,
  train_cab_dark: 0x273540,
  train_roof_slate: 0x566268,
  tree_bark: 0x64503f,
  foliage_sprig_canopy_sun: 0x58b83c,
  foliage_sprig_canopy_deep: 0x2f883c,
  foliage_sprig_hedge: 0x38963c,
  foliage_ivy_vine: 0x4eae38,
  foliage_meadow_grass: 0x48a436,
  wildflower_white: 0xeceae0,
  wildflower_yellow: 0xe6c83a,
  lily_pad_green: 0x52b644,
  lotus_bloom_white: 0xf0e8ea,
  retaining_wall_concrete: 0x8c948b,
  tokyo_building_warm: 0xbec8d0,
  tokyo_building_cool: 0xa6bccd,
  catenary_wire_dark: 0x2a3642,
  distant_haze_structure: 0x9ec0d6,
};

export function buildLawScene(): THREE.Group {
  const root = new THREE.Group();
  root.name = 'koenji_ruins_anime_root';

  const nodeMatCache = new Map<KoenjiSemanticMaterialId, THREE.MeshStandardMaterial>();
  const getMat = (id: KoenjiSemanticMaterialId): THREE.MeshStandardMaterial => {
    let m = nodeMatCache.get(id);
    if (!m) {
      const isWater = id === 'canal_water' || id === 'platform_puddle';
      m = new THREE.MeshStandardMaterial({
        name: `koenji_${id}`,
        color: FALLBACK_COLORS[id],
        roughness: isWater ? 0.08 : 0.68,
        metalness: 0.0,
        transparent: isWater,
        opacity: isWater ? 0.62 : 1.0,
      });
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
    attachment: AttachmentTag;
    supportParent?: string;
    castShadow?: boolean;
    receiveShadow?: boolean;
  }): THREE.Mesh => {
    const mesh = new THREE.Mesh(opts.geometry, getMat(opts.matId));
    mesh.name = opts.name;
    if (opts.pos) mesh.position.set(opts.pos[0], opts.pos[1], opts.pos[2]);
    if (opts.quat) mesh.quaternion.copy(opts.quat);
    else if (opts.rot) mesh.rotation.set(opts.rot[0], opts.rot[1], opts.rot[2]);
    mesh.castShadow = opts.castShadow ?? (opts.attachment !== 'water-plane');
    mesh.receiveShadow = opts.receiveShadow ?? true;
    mesh.userData.attachment = opts.attachment;
    mesh.userData.koenjiMat = opts.matId;
    if (opts.supportParent) {
      mesh.userData.supportParent = opts.supportParent;
    }
    root.add(mesh);
    return mesh;
  };

  const addBox = (opts: {
    name: string;
    size: [number, number, number];
    pos: [number, number, number];
    rot?: [number, number, number];
    chamfer?: number;
    uvMode?: SolidUvMode;
    matId: KoenjiSemanticMaterialId;
    attachment: AttachmentTag;
    supportParent?: string;
  }): THREE.Mesh =>
    addMesh({
      name: opts.name,
      geometry: createSolidPrismGeometry(
        opts.size[0],
        opts.size[1],
        opts.size[2],
        opts.chamfer ?? 0.014,
        opts.uvMode ?? 'triplanar',
      ),
      matId: opts.matId,
      pos: opts.pos,
      rot: opts.rot,
      attachment: opts.attachment,
      supportParent: opts.supportParent,
    });

  const addStraightCable = (
    name: string,
    p0: [number, number, number],
    p1: [number, number, number],
    radius: number,
    parentName: string,
    matId: KoenjiSemanticMaterialId = 'catenary_wire_dark' as KoenjiSemanticMaterialId,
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
      matId,
      attachment: 'anchor',
      supportParent: parentName,
    });
    orientMeshBetweenPoints(m, p0, p1);
    return m;
  };

  // ============================================================================
  // 1. GROUND FOUNDATION & WEATHERED ISLAND PLATFORM (`platform_height` = 1.100m exact)
  // ============================================================================
  addBox({
    name: 'track_ballast_bed',
    size: [40.0, 0.6, 58.0],
    pos: [6.5, -0.3, -15.5],
    chamfer: 0.03,
    matId: 'ballast_bed',
    attachment: 'ground',
  });

  // Island platform concrete deck mapped with organic mossy cracked wet-concrete `platformDeckTex` (`top-xz`)!
  addBox({
    name: 'platform_deck',
    size: [4.4, 1.145, 47.0],
    pos: [-1.35, 0.5275, -14.5],
    chamfer: 0.024,
    uvMode: 'top-xz',
    matId: 'platform_concrete',
    attachment: 'anchor',
    supportParent: 'track_ballast_bed',
  });

  // Weathered moss-encrusted right trackside coping curbs
  const rightCurbSegments: ReadonlyArray<[string, number, number]> = [
    ['platform_curb_r_01', 3.4, 6.2],
    ['platform_curb_r_02', -3.6, 6.8],
    ['platform_curb_r_03', -11.2, 7.4],
    ['platform_curb_r_04', -19.5, 8.2],
    ['platform_curb_r_05', -29.0, 9.5],
  ];
  for (const [cName, cz, cLen] of rightCurbSegments) {
    addBox({
      name: cName,
      size: [0.16, 0.13, cLen],
      pos: [0.84, 1.038, cz],
      chamfer: 0.015,
      matId: 'platform_curb_mossy',
      attachment: 'anchor',
      supportParent: 'platform_deck',
    });
  }

  // Square post anchor sockets + rusted pin stubs along right mossy edge (matches hero-01 & ref-02!)
  const socketZs = [3.6, 1.4, -0.8, -3.0, -5.0];
  socketZs.forEach((sz, idx) => {
    const pName = `curb_post_socket_0${idx + 1}`;
    addBox({
      name: pName,
      size: [0.22, 0.055, 0.22],
      pos: [0.62, 1.122, sz],
      chamfer: 0.008,
      matId: 'platform_curb_mossy',
      attachment: 'rest',
      supportParent: 'platform_deck',
    });
    addBox({
      name: `curb_post_pin_0${idx + 1}`,
      size: [0.036, 0.065, 0.036],
      pos: [0.62, 1.162, sz],
      chamfer: 0.005,
      matId: 'rail_steel_rusted',
      attachment: 'anchor',
      supportParent: pName,
    });
  });

  // Dislodged cracked concrete slab chunks along right edge
  addBox({
    name: 'broken_curb_chunk_01',
    size: [0.28, 0.085, 0.36],
    pos: [0.58, 1.153, 0.3],
    rot: [0.04, 0.38, -0.06],
    chamfer: 0.014,
    matId: 'platform_curb_mossy',
    attachment: 'rest',
    supportParent: 'platform_deck',
  });
  addBox({
    name: 'broken_curb_chunk_02',
    size: [0.32, 0.09, 0.42],
    pos: [0.52, 1.163, -4.1],
    rot: [-0.05, -0.44, 0.05],
    chamfer: 0.015,
    matId: 'platform_curb_mossy',
    attachment: 'rest',
    supportParent: 'platform_deck',
  });

  // Right trackside embossed yellow tactile warning strip (`tactile_tile_width` = 0.300m exact!)
  addBox({
    name: 'tactile_strip',
    size: [0.3, 0.02, 41.0],
    pos: [0.18, 1.104, -14.0],
    chamfer: 0.004,
    matId: 'tactile_yellow',
    attachment: 'rest',
    supportParent: 'platform_deck',
  });
  for (let i = 0; i < 14; i++) {
    addBox({
      name: `tactile_rib_${String(i + 1).padStart(2, '0')}`,
      size: [0.24, 0.012, 0.045],
      pos: [0.18, 1.116, 4.6 - i * 0.85],
      chamfer: 0.003,
      matId: 'tactile_yellow',
      attachment: 'rest',
      supportParent: 'tactile_strip',
    });
  }
  addBox({
    name: 'tactile_strip_left',
    size: [0.3, 0.02, 39.0],
    pos: [-3.18, 1.104, -14.5],
    chamfer: 0.004,
    matId: 'tactile_yellow',
    attachment: 'rest',
    supportParent: 'platform_deck',
  });

  // Organic Mirror-Reflective Rainwater Puddle Pools (`attachment = "water-plane"`) separated by dry concrete islands!
  addMesh({
    name: 'platform_puddle_fore_main',
    geometry: createWaterSheetGeometry(1.42, 7.6),
    matId: 'platform_puddle',
    pos: [-0.82, 1.1035, 1.9],
    attachment: 'water-plane',
    supportParent: 'platform_deck',
  });
  addMesh({
    name: 'platform_puddle_mid_pool',
    geometry: createWaterSheetGeometry(1.36, 7.2),
    matId: 'platform_puddle',
    pos: [-0.88, 1.1035, -6.2],
    attachment: 'water-plane',
    supportParent: 'platform_deck',
  });
  addMesh({
    name: 'platform_puddle_far_pool',
    geometry: createWaterSheetGeometry(1.3, 11.5),
    matId: 'platform_puddle',
    pos: [-0.86, 1.1035, -17.2],
    attachment: 'water-plane',
    supportParent: 'platform_deck',
  });

  // ============================================================================
  // 2. LOW MOSSY RIGHT CANAL CURB, WIDE FORESTED EMBANKMENT & TOKYO NEIGHBORHOOD
  // ============================================================================
  // Low moss-draped concrete canal curb (`topY = 0.79m`, just 45cm above the 0.34m turquoise water!)
  // so lush overhanging bushes, reeds & hero tree roots descend right down to the water's edge like `hero-01`!
  addBox({
    name: 'canal_retaining_wall_r',
    size: [0.34, 0.785, 48.0],
    pos: [3.55, 0.3475, -14.5],
    chamfer: 0.02,
    uvMode: 'box-facade',
    matId: 'retaining_wall_concrete',
    attachment: 'anchor',
    supportParent: 'track_ballast_bed',
  });
  addBox({
    name: 'canal_wall_coping_r',
    size: [0.42, 0.09, 48.0],
    pos: [3.55, 0.745, -14.5],
    chamfer: 0.016,
    matId: 'platform_curb_mossy',
    attachment: 'anchor',
    supportParent: 'canal_retaining_wall_r',
  });

  // Wide forested railway embankment greenbelt (`X in [3.74, 9.54]`, `topY = 0.88m`)
  addBox({
    name: 'right_embankment_earth',
    size: [5.8, 0.925, 48.0],
    pos: [6.64, 0.4175, -14.5],
    chamfer: 0.03,
    matId: 'platform_curb_mossy',
    attachment: 'anchor',
    supportParent: 'track_ballast_bed',
  });

  // Outer urban street retaining wall & concrete pilasters (`X = 9.68m`)
  addBox({
    name: 'street_retaining_wall_r',
    size: [0.32, 1.48, 48.0],
    pos: [9.68, 0.695, -14.5],
    chamfer: 0.02,
    uvMode: 'box-facade',
    matId: 'retaining_wall_concrete',
    attachment: 'anchor',
    supportParent: 'track_ballast_bed',
  });
  for (let p = 0; p < 7; p++) {
    addBox({
      name: `street_wall_pilaster_0${p + 1}`,
      size: [0.16, 1.46, 0.38],
      pos: [9.88, 0.685, 5.0 - p * 6.5],
      chamfer: 0.012,
      matId: 'retaining_wall_concrete',
      attachment: 'anchor',
      supportParent: 'street_retaining_wall_r',
    });
  }

  // Koenji Urban Sidewalk & Atmospheric Multi-Story Tokyo Apartment Buildings (`X = 16.4m`)
  // Opens up vivid Shinkai cerulean sky & clouds in `hero` upper-right while completing `oblique_45`!
  addBox({
    name: 'tokyo_street_sidewalk_r',
    size: [11.8, 0.22, 48.0],
    pos: [15.88, 0.065, -14.5],
    chamfer: 0.02,
    matId: 'platform_concrete',
    attachment: 'anchor',
    supportParent: 'track_ballast_bed',
  });

  const tokyoBuildings: ReadonlyArray<{
    id: string;
    pos: [number, number, number];
    size: [number, number, number];
    warm: boolean;
  }> = [
    { id: '01', pos: [16.6, 3.95, 2.2], size: [6.2, 7.65, 7.8], warm: true },
    { id: '02', pos: [16.9, 4.75, -8.4], size: [6.4, 9.25, 9.0], warm: false },
    { id: '03', pos: [16.5, 4.35, -19.6], size: [6.2, 8.45, 8.8], warm: true },
    { id: '04', pos: [16.8, 3.85, -30.5], size: [6.4, 7.45, 8.6], warm: false },
  ];
  for (const b of tokyoBuildings) {
    const bName = `tokyo_apartment_bldg_${b.id}`;
    addBox({
      name: bName,
      size: b.size,
      pos: b.pos,
      chamfer: 0.04,
      uvMode: 'box-facade',
      matId: b.warm ? 'tokyo_building_warm' : 'tokyo_building_cool',
      attachment: 'anchor',
      supportParent: 'tokyo_street_sidewalk_r',
    });
    const roofY = b.pos[1] + b.size[1] * 0.5;
    // 3D Rooftop parapet frame & mechanical HVAC penthouse so aerial `oblique_45` reads authentic Tokyo roofs!
    addBox({
      name: `tokyo_bldg_roof_cap_${b.id}`,
      size: [b.size[0] + 0.18, 0.28, b.size[2] + 0.18],
      pos: [b.pos[0], roofY + 0.09, b.pos[2]],
      chamfer: 0.02,
      matId: 'retaining_wall_concrete',
      attachment: 'anchor',
      supportParent: bName,
    });
    addBox({
      name: `tokyo_bldg_penthouse_${b.id}`,
      size: [1.85, 1.35, 2.25],
      pos: [b.pos[0] + 0.6, roofY + 0.85, b.pos[2] - 0.8],
      chamfer: 0.03,
      matId: 'pillar_concrete',
      attachment: 'anchor',
      supportParent: `tokyo_bldg_roof_cap_${b.id}`,
    });
    // Projecting 3D concrete balcony ledges facing the station tracks (-X face)
    for (let fl = 0; fl < 3; fl++) {
      const by = 2.4 + fl * 2.1;
      if (by < roofY - 0.8) {
        addBox({
          name: `tokyo_bldg_balcony_${b.id}_${fl + 1}`,
          size: [0.52, 0.82, b.size[2] * 0.68],
          pos: [b.pos[0] - b.size[0] * 0.5 - 0.21, by, b.pos[2]],
          chamfer: 0.018,
          matId: 'pillar_concrete',
          attachment: 'anchor',
          supportParent: bName,
        });
      }
    }
  }

  // ============================================================================
  // 3. SIX STATION PILLAR BAYS & OPEN-WEB STEEL CANOPY TRUSSES (`6.50m` bay, `3.35m` clearance)
  // ============================================================================
  const bayZs = [2.9, -3.6, -10.1, -16.6, -23.1, -29.6] as const;

  bayZs.forEach((zBay, bIdx) => {
    const tag = `0${bIdx + 1}`;

    addBox({
      name: `col_plinth_${tag}`,
      size: [0.56, 0.16, 0.56],
      pos: [-2.85, 1.14, zBay],
      chamfer: 0.016,
      matId: 'retaining_wall_concrete',
      attachment: 'anchor',
      supportParent: 'platform_deck',
    });

    addBox({
      name: `canopy_col_${tag}`,
      size: [0.42, 2.38, 0.42],
      pos: [-2.85, 2.37, zBay],
      chamfer: 0.02,
      uvMode: 'box-facade',
      matId: 'pillar_concrete',
      attachment: 'anchor',
      supportParent: `col_plinth_${tag}`,
    });

    addBox({
      name: `col_hazard_cap_${tag}`,
      size: [0.43, 0.965, 0.43],
      pos: [-2.85, 4.0025, zBay],
      chamfer: 0.016,
      uvMode: 'wrap-y',
      matId: 'pillar_hazard_stripe',
      attachment: 'anchor',
      supportParent: `canopy_col_${tag}`,
    });

    if (bIdx <= 3) {
      addBox({
        name: `pillar_sign_vertical_${tag}`,
        size: [0.31, 1.38, 0.032],
        pos: [-2.85, 2.62, zBay + 0.212],
        chamfer: 0.005,
        uvMode: 'front-z',
        matId: 'sign_pillar_vertical',
        attachment: 'anchor',
        supportParent: `canopy_col_${tag}`,
      });
    }

    addBox({
      name: `truss_mast_r_${tag}`,
      size: [0.26, 4.38, 0.26],
      pos: [3.55, 2.94, zBay],
      chamfer: 0.014,
      matId: 'truss_steel',
      attachment: 'anchor',
      supportParent: 'canal_wall_coping_r',
    });

    addBox({
      name: `canopy_beam_${tag}`,
      size: [6.14, 0.16, 0.18],
      pos: [0.39, 4.53, zBay],
      chamfer: 0.004,
      matId: 'truss_steel',
      attachment: 'anchor',
      supportParent: `col_hazard_cap_${tag}`,
    });

    addBox({
      name: `truss_endpost_l_${tag}`,
      size: [0.18, 0.44, 0.18],
      pos: [-2.85, 4.79, zBay],
      chamfer: 0.006,
      matId: 'truss_steel',
      attachment: 'anchor',
      supportParent: `canopy_beam_${tag}`,
    });

    addBox({
      name: `truss_top_chord_${tag}`,
      size: [6.4, 0.15, 0.18],
      pos: [0.26, 5.045, zBay],
      chamfer: 0.004,
      matId: 'truss_steel',
      attachment: 'anchor',
      supportParent: `truss_mast_r_${tag}`,
    });

    const webXs = [-2.05, -1.2, -0.35, 0.5, 1.35, 2.2, 2.95];
    webXs.forEach((wx, wIdx) => {
      addBox({
        name: `truss_web_v_${tag}_${wIdx + 1}`,
        size: [0.065, 0.42, 0.065],
        pos: [wx, 4.79, zBay],
        chamfer: 0.005,
        matId: 'truss_steel',
        attachment: 'anchor',
        supportParent: `canopy_beam_${tag}`,
      });
      if (bIdx <= 3 && wIdx < webXs.length - 1) {
        const midX = 0.5 * (wx + webXs[wIdx + 1]);
        const tilt = wIdx % 2 === 0 ? 0.88 : -0.88;
        addBox({
          name: `truss_web_d_${tag}_${wIdx + 1}`,
          size: [0.052, 0.62, 0.052],
          pos: [midX, 4.79, zBay],
          rot: [0, 0, tilt],
          chamfer: 0.004,
          matId: 'truss_steel',
          attachment: 'anchor',
          supportParent: `canopy_beam_${tag}`,
        });
      }
    });
  });

  // Bay-segmented longitudinal girders & twin perforated ladder cable trays
  for (let b = 0; b < bayZs.length - 1; b++) {
    const z0 = bayZs[b];
    const z1 = bayZs[b + 1];
    const zMid = 0.5 * (z0 + z1);
    const spanLen = Math.abs(z0 - z1) - 0.18 + 0.06;
    const parentBeam = `canopy_beam_0${b + 1}`;
    const bTag = `b${b + 1}`;

    addBox({
      name: `long_girder_l_${bTag}`,
      size: [0.16, 0.15, spanLen],
      pos: [-2.42, 4.53, zMid],
      chamfer: 0.006,
      matId: 'truss_steel',
      attachment: 'anchor',
      supportParent: parentBeam,
    });
    addBox({
      name: `long_girder_c_${bTag}`,
      size: [0.15, 0.15, spanLen],
      pos: [-0.36, 4.53, zMid],
      chamfer: 0.006,
      matId: 'truss_steel',
      attachment: 'anchor',
      supportParent: parentBeam,
    });
    addBox({
      name: `cable_tray_rail_l_${bTag}`,
      size: [0.048, 0.1, spanLen],
      pos: [-1.78, 4.42, zMid],
      chamfer: 0.005,
      matId: 'cable_tray_steel',
      attachment: 'anchor',
      supportParent: parentBeam,
    });
    addBox({
      name: `cable_tray_rail_r_${bTag}`,
      size: [0.048, 0.1, spanLen],
      pos: [-1.26, 4.42, zMid],
      chamfer: 0.005,
      matId: 'cable_tray_steel',
      attachment: 'anchor',
      supportParent: parentBeam,
    });

    if (b <= 3) {
      const rungCount = b === 0 ? 16 : b === 1 ? 12 : 7;
      for (let r = 0; r < rungCount; r++) {
        const rz = z0 - 0.35 - (r * (spanLen - 0.7)) / Math.max(1, rungCount - 1);
        addBox({
          name: `cable_tray_rung_${bTag}_${String(r + 1).padStart(2, '0')}`,
          size: [0.56, 0.028, 0.046],
          pos: [-1.52, 4.395, rz],
          chamfer: 0.004,
          matId: 'cable_tray_steel',
          attachment: 'anchor',
          supportParent: `cable_tray_rail_l_${bTag}`,
        });
      }
    }
  }

  // Foreground overhead cable-tray & girder extension
  addBox({
    name: 'fore_girder_ext_l',
    size: [0.15, 0.15, 3.6],
    pos: [-2.42, 4.53, 4.76],
    chamfer: 0.006,
    matId: 'truss_steel',
    attachment: 'anchor',
    supportParent: 'canopy_beam_01',
  });
  addBox({
    name: 'fore_tray_ext_l',
    size: [0.048, 0.1, 3.6],
    pos: [-1.78, 4.42, 4.76],
    chamfer: 0.005,
    matId: 'cable_tray_steel',
    attachment: 'anchor',
    supportParent: 'canopy_beam_01',
  });
  addBox({
    name: 'fore_tray_ext_r',
    size: [0.048, 0.1, 3.6],
    pos: [-1.26, 4.42, 4.76],
    chamfer: 0.005,
    matId: 'cable_tray_steel',
    attachment: 'anchor',
    supportParent: 'canopy_beam_01',
  });
  for (let r = 0; r < 9; r++) {
    addBox({
      name: `fore_tray_rung_0${r + 1}`,
      size: [0.56, 0.028, 0.046],
      pos: [-1.52, 4.395, 3.18 + r * 0.36],
      chamfer: 0.004,
      matId: 'cable_tray_steel',
      attachment: 'anchor',
      supportParent: 'fore_tray_ext_l',
    });
  }
  addBox({
    name: 'fore_girder_ext_c',
    size: [0.15, 0.15, 3.6],
    pos: [-0.36, 4.53, 4.76],
    chamfer: 0.006,
    matId: 'truss_steel',
    attachment: 'anchor',
    supportParent: 'canopy_beam_01',
  });

  // Tilted Hero Hanging Station Sign (`JC 07 高円寺 こうえんじ Kōenji`)
  addBox({
    name: 'sign_mount_crossbar_01',
    size: [1.38, 0.085, 0.095],
    pos: [-2.14, 4.43, 2.08],
    rot: [0, 0.54, 0],
    chamfer: 0.006,
    matId: 'truss_steel',
    attachment: 'anchor',
    supportParent: 'long_girder_l_b1',
  });
  addBox({
    name: 'sign_hanger_rod_l',
    size: [0.036, 0.56, 0.036],
    pos: [-2.52, 4.17, 2.31],
    chamfer: 0.004,
    matId: 'rail_steel_rusted',
    attachment: 'anchor',
    supportParent: 'sign_mount_crossbar_01',
  });
  addBox({
    name: 'sign_hanger_rod_r',
    size: [0.036, 0.82, 0.036],
    pos: [-1.72, 4.04, 1.83],
    chamfer: 0.004,
    matId: 'rail_steel_rusted',
    attachment: 'anchor',
    supportParent: 'sign_mount_crossbar_01',
  });
  addBox({
    name: 'station_sign_hanging_hero',
    size: [1.66, 0.58, 0.13],
    pos: [-2.12, 3.53, 2.07],
    rot: [0.03, 0.54, -0.22],
    chamfer: 0.01,
    uvMode: 'front-z',
    matId: 'sign_hanging_koenji',
    attachment: 'anchor',
    supportParent: 'sign_hanger_rod_l',
  });

  addBox({
    name: 'sign_hanger_mid_01',
    size: [0.04, 0.55, 0.04],
    pos: [-1.95, 4.24, -10.1],
    chamfer: 0.005,
    matId: 'rail_steel_rusted',
    attachment: 'anchor',
    supportParent: 'canopy_beam_03',
  });
  addBox({
    name: 'station_sign_hanging_mid',
    size: [1.45, 0.48, 0.12],
    pos: [-1.95, 3.78, -10.1],
    rot: [0.06, 0.18, -0.14],
    chamfer: 0.01,
    uvMode: 'front-z',
    matId: 'sign_hanging_koenji',
    attachment: 'anchor',
    supportParent: 'sign_hanger_mid_01',
  });

  // ============================================================================
  // 4. WEATHERED RECYCLING BIN (`リサイクル`), RUINED VENDING MACHINES & PLATFORM BENCHES
  // ============================================================================
  addBox({
    name: 'recycle_bin_base',
    size: [0.56, 0.08, 0.62],
    pos: [-2.02, 1.135, -0.15],
    chamfer: 0.01,
    matId: 'recycle_bin_body',
    attachment: 'rest',
    supportParent: 'platform_deck',
  });
  addBox({
    name: 'recycle_bin_side_l',
    size: [0.065, 0.88, 0.6],
    pos: [-2.265, 1.59, -0.15],
    chamfer: 0.008,
    uvMode: 'box-facade',
    matId: 'recycle_bin_body',
    attachment: 'anchor',
    supportParent: 'recycle_bin_base',
  });
  addBox({
    name: 'recycle_bin_side_r',
    size: [0.065, 0.88, 0.6],
    pos: [-1.775, 1.59, -0.15],
    chamfer: 0.008,
    uvMode: 'box-facade',
    matId: 'recycle_bin_body',
    attachment: 'anchor',
    supportParent: 'recycle_bin_base',
  });
  addBox({
    name: 'recycle_bin_back',
    size: [0.46, 0.88, 0.08],
    pos: [-2.02, 1.59, -0.41],
    chamfer: 0.008,
    matId: 'dark_cavity_interior',
    attachment: 'anchor',
    supportParent: 'recycle_bin_base',
  });
  addBox({
    name: 'recycle_bin_fascia',
    size: [0.46, 0.36, 0.055],
    pos: [-2.02, 1.83, 0.12],
    chamfer: 0.008,
    uvMode: 'front-z',
    matId: 'recycle_bin_label',
    attachment: 'anchor',
    supportParent: 'recycle_bin_side_l',
  });
  // Slumped rusted lower corner flap & mossy top hood matching hero-01!
  addBox({
    name: 'recycle_bin_top_hood',
    size: [0.58, 0.095, 0.62],
    pos: [-2.02, 2.05, -0.15],
    chamfer: 0.014,
    matId: 'platform_curb_mossy',
    attachment: 'anchor',
    supportParent: 'recycle_bin_side_l',
  });
  addBox({
    name: 'recycle_bin_can_01',
    size: [0.075, 0.075, 0.18],
    pos: [-1.98, 1.224, -0.02],
    rot: [0.1, 0.35, 0.2],
    chamfer: 0.016,
    matId: 'vending_shelf_white',
    attachment: 'rest',
    supportParent: 'recycle_bin_base',
  });

  // Two Shattered / Rusted Overgrown Vending Machines (`vendingRuinedTex` + slumped rusted panel + scattered bottles)
  const vendingZs = [-1.45, -2.78] as const;
  vendingZs.forEach((vz, vIdx) => {
    const vTag = `0${vIdx + 1}`;
    addBox({
      name: `vending_base_${vTag}`,
      size: [0.68, 0.68, 1.16],
      pos: [-2.06, 1.435, vz],
      chamfer: 0.012,
      uvMode: 'front-x',
      matId: 'vending_ruined_body',
      attachment: 'rest',
      supportParent: 'platform_deck',
    });
    addBox({
      name: `vending_back_${vTag}`,
      size: [0.16, 1.18, 1.14],
      pos: [-2.32, 2.33, vz],
      chamfer: 0.01,
      matId: 'dark_cavity_interior',
      attachment: 'anchor',
      supportParent: `vending_base_${vTag}`,
    });
    addBox({
      name: `vending_wall_f_${vTag}`,
      size: [0.16, 1.18, 0.09],
      pos: [-2.3, 2.33, vz + 0.53],
      chamfer: 0.008,
      uvMode: 'box-facade',
      matId: 'vending_ruined_body',
      attachment: 'anchor',
      supportParent: `vending_base_${vTag}`,
    });
    addBox({
      name: `vending_mullion_f_${vTag}`,
      size: [0.085, 1.18, 0.085],
      pos: [-1.77, 2.33, vz + 0.53],
      chamfer: 0.006,
      matId: 'vending_ruined_body',
      attachment: 'anchor',
      supportParent: `vending_base_${vTag}`,
    });
    addBox({
      name: `vending_wall_b_${vTag}`,
      size: [0.64, 1.18, 0.09],
      pos: [-2.06, 2.33, vz - 0.53],
      chamfer: 0.008,
      uvMode: 'box-facade',
      matId: 'vending_ruined_body',
      attachment: 'anchor',
      supportParent: `vending_base_${vTag}`,
    });
    addBox({
      name: `vending_top_${vTag}`,
      size: [0.68, 0.12, 1.16],
      pos: [-2.06, 2.94, vz],
      chamfer: 0.012,
      matId: 'vending_ruined_body',
      attachment: 'anchor',
      supportParent: `vending_wall_b_${vTag}`,
    });
    for (let s = 0; s < 3; s++) {
      const sy = 1.98 + s * 0.31;
      const shelfName = `vending_shelf_${vTag}_${s + 1}`;
      addBox({
        name: shelfName,
        size: [0.48, 0.034, 0.98],
        pos: [-2.03, sy, vz],
        chamfer: 0.004,
        matId: 'vending_shelf_white',
        attachment: 'anchor',
        supportParent: `vending_back_${vTag}`,
      });
      for (let c = 0; c < 4; c++) {
        addBox({
          name: `vending_can_${vTag}_${s + 1}_${c + 1}`,
          size: [0.066, 0.135, 0.066],
          pos: [-1.88, sy + 0.08, vz - 0.36 + c * 0.24],
          chamfer: 0.012,
          matId: (c + s) % 3 === 0 ? 'vending_can_accent' : (c + s) % 3 === 1 ? 'vending_can_blue' : 'tactile_yellow',
          attachment: 'rest',
          supportParent: shelfName,
        });
      }
    }
  });

  addBox({
    name: 'platform_bench_mid_01',
    size: [0.54, 0.44, 1.9],
    pos: [-2.18, 1.315, -8.2],
    chamfer: 0.016,
    matId: 'tree_bark',
    attachment: 'rest',
    supportParent: 'platform_deck',
  });
  addBox({
    name: 'platform_bench_mid_02',
    size: [0.54, 0.44, 1.9],
    pos: [-2.18, 1.315, -15.4],
    chamfer: 0.016,
    matId: 'tree_bark',
    attachment: 'rest',
    supportParent: 'platform_deck',
  });

  // ============================================================================
  // 5. RIGHT FLOODED CANAL TRACK (`rail_gauge` = 1.067m exact!) & SAFETY HANDRAIL (`1.100m` exact!)
  // ============================================================================
  for (let i = 0; i < 26; i++) {
    addBox({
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
  addBox({
    name: 'rail_inner_l',
    size: [0.065, 0.145, 38.0],
    pos: [1.484, 0.2045, -12.0],
    chamfer: 0.008,
    matId: 'rail_steel_rusted',
    attachment: 'anchor',
    supportParent: 'sleeper_06',
  });
  addBox({
    name: 'rail_inner_r',
    size: [0.065, 0.145, 38.0],
    pos: [2.616, 0.2045, -12.0],
    chamfer: 0.008,
    matId: 'rail_steel_rusted',
    attachment: 'anchor',
    supportParent: 'sleeper_06',
  });

  addBox({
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
    geometry: createWaterSheetGeometry(2.62, 43.0),
    matId: 'canal_water',
    pos: [2.14, 0.34, -13.5],
    attachment: 'water-plane',
    supportParent: 'platform_deck',
  });

  // Safety Handrail Assembly (`safety_handrail_top` max.y = 2.200m -> exact 1.100m above platform_deck!)
  const safetyPostZs = [-6.9, -9.3, -11.7] as const;
  safetyPostZs.forEach((pz, idx) => {
    addBox({
      name: `safety_post_0${idx + 1}`,
      size: [0.065, 1.105, 0.065],
      pos: [0.58, 1.6125, pz],
      chamfer: 0.008,
      matId: 'rail_steel_rusted',
      attachment: 'anchor',
      supportParent: 'platform_deck',
    });
  });
  addBox({
    name: 'safety_handrail_top',
    size: [0.065, 0.06, 5.1],
    pos: [0.58, 2.17, -9.3],
    chamfer: 0.008,
    matId: 'truss_steel',
    attachment: 'anchor',
    supportParent: 'safety_post_02',
  });
  addBox({
    name: 'safety_handrail_mid',
    size: [0.052, 0.052, 5.05],
    pos: [0.58, 1.68, -9.3],
    chamfer: 0.006,
    matId: 'truss_steel',
    attachment: 'anchor',
    supportParent: 'safety_post_02',
  });
  addBox({
    name: 'safety_gate_panel_tilted',
    size: [0.08, 0.42, 0.85],
    pos: [0.64, 1.96, -7.45],
    rot: [0.08, 0.05, -0.18],
    chamfer: 0.008,
    uvMode: 'box-facade',
    matId: 'vending_ruined_body',
    attachment: 'anchor',
    supportParent: 'safety_post_01',
  });

  // ============================================================================
  // 6. LEFT TRACK, WEATHERED JR CHUO LINE TRAIN CAR & CROSS-PLATFORM VIADUCT
  // ============================================================================
  for (let i = 0; i < 12; i++) {
    addBox({
      name: `sleeper_left_${String(i + 1).padStart(2, '0')}`,
      size: [2.1, 0.15, 0.24],
      pos: [-5.18, 0.067, 2.2 - i * 2.2],
      chamfer: 0.012,
      matId: 'sleeper_concrete',
      attachment: 'rest',
      supportParent: 'track_ballast_bed',
    });
  }
  addBox({
    name: 'rail_left_track_a',
    size: [0.065, 0.145, 32.0],
    pos: [-5.747, 0.202, -11.0],
    chamfer: 0.008,
    matId: 'rail_steel_rusted',
    attachment: 'anchor',
    supportParent: 'sleeper_left_03',
  });
  addBox({
    name: 'rail_left_track_b',
    size: [0.065, 0.145, 32.0],
    pos: [-4.613, 0.202, -11.0],
    chamfer: 0.008,
    matId: 'rail_steel_rusted',
    attachment: 'anchor',
    supportParent: 'sleeper_left_03',
  });
  addMesh({
    name: 'left_track_water',
    geometry: createWaterSheetGeometry(3.1, 34.0),
    matId: 'canal_water',
    pos: [-5.18, 0.29, -11.0],
    attachment: 'water-plane',
    supportParent: 'platform_deck',
  });

  // Abandoned Moss-Streaked JR Chuo Line Train Car (`trainWeatheredTex`)
  addBox({
    name: 'train_bogie_front',
    size: [2.15, 0.62, 2.3],
    pos: [-5.18, 0.56, -6.2],
    chamfer: 0.02,
    matId: 'dark_cavity_interior',
    attachment: 'anchor',
    supportParent: 'rail_left_track_b',
  });
  addBox({
    name: 'train_bogie_rear',
    size: [2.15, 0.62, 2.3],
    pos: [-5.18, 0.56, -18.0],
    chamfer: 0.02,
    matId: 'dark_cavity_interior',
    attachment: 'anchor',
    supportParent: 'rail_left_track_b',
  });
  addBox({
    name: 'train_underframe',
    size: [2.84, 0.33, 16.4],
    pos: [-5.18, 0.995, -12.4],
    chamfer: 0.02,
    matId: 'dark_cavity_interior',
    attachment: 'anchor',
    supportParent: 'train_bogie_front',
  });
  addBox({
    name: 'train_front_skirt',
    size: [2.56, 0.36, 0.38],
    pos: [-5.18, 0.88, -4.05],
    chamfer: 0.018,
    matId: 'train_roof_slate',
    attachment: 'anchor',
    supportParent: 'train_underframe',
  });
  addBox({
    name: 'train_lower_body',
    size: [2.88, 1.03, 16.4],
    pos: [-5.18, 1.635, -12.4],
    chamfer: 0.024,
    uvMode: 'box-facade',
    matId: 'train_weathered_body',
    attachment: 'anchor',
    supportParent: 'train_underframe',
  });
  addBox({
    name: 'train_window_core',
    size: [2.6, 1.01, 16.12],
    pos: [-5.18, 2.615, -12.4],
    chamfer: 0.018,
    matId: 'train_cab_dark',
    attachment: 'anchor',
    supportParent: 'train_lower_body',
  });
  for (const [mName, mx, mw] of [
    ['train_cab_pillar_l', -6.48, 0.22],
    ['train_cab_mullion_cl', -5.58, 0.11],
    ['train_cab_mullion_cr', -4.78, 0.11],
    ['train_cab_pillar_r', -3.88, 0.22],
  ] as const) {
    addBox({
      name: mName,
      size: [mw, 1.02, 0.18],
      pos: [mx, 2.615, -4.28],
      chamfer: 0.01,
      matId: 'train_roof_slate',
      attachment: 'anchor',
      supportParent: 'train_lower_body',
    });
  }
  for (let w = 0; w < 6; w++) {
    addBox({
      name: `train_side_mullion_0${w + 1}`,
      size: [0.16, 1.02, 0.22],
      pos: [-3.83, 2.615, -5.8 - w * 2.5],
      chamfer: 0.01,
      matId: 'train_roof_slate',
      attachment: 'anchor',
      supportParent: 'train_lower_body',
    });
  }
  addBox({
    name: 'train_roof_shell',
    size: [2.88, 0.52, 16.44],
    pos: [-5.18, 3.34, -12.4],
    chamfer: 0.08,
    uvMode: 'box-facade',
    matId: 'train_roof_slate',
    attachment: 'anchor',
    supportParent: 'train_window_core',
  });
  addBox({
    name: 'train_ac_pod_01',
    size: [1.65, 0.26, 2.45],
    pos: [-5.18, 3.71, -7.4],
    chamfer: 0.03,
    matId: 'vending_ruined_body',
    attachment: 'anchor',
    supportParent: 'train_roof_shell',
  });
  addBox({
    name: 'train_ac_pod_02',
    size: [1.65, 0.26, 2.45],
    pos: [-5.18, 3.71, -14.8],
    chamfer: 0.03,
    matId: 'vending_ruined_body',
    attachment: 'anchor',
    supportParent: 'train_roof_shell',
  });

  // Left Viaduct Retaining Wall & Cross-Platform Canopy (`ref-03` & `oblique_45`)
  addBox({
    name: 'left_viaduct_wall',
    size: [0.44, 2.6, 44.0],
    pos: [-7.85, 1.255, -14.0],
    chamfer: 0.022,
    uvMode: 'box-facade',
    matId: 'retaining_wall_concrete',
    attachment: 'anchor',
    supportParent: 'track_ballast_bed',
  });
  for (let c = 0; c < 5; c++) {
    addBox({
      name: `left_opp_col_0${c + 1}`,
      size: [0.38, 2.65, 0.38],
      pos: [-7.85, 3.84, 3.0 - c * 7.2],
      chamfer: 0.018,
      uvMode: 'box-facade',
      matId: 'pillar_concrete',
      attachment: 'anchor',
      supportParent: 'left_viaduct_wall',
    });
  }
  addBox({
    name: 'left_opp_canopy_beam',
    size: [2.25, 0.22, 32.0],
    pos: [-7.35, 5.23, -11.4],
    chamfer: 0.02,
    uvMode: 'box-facade',
    matId: 'train_roof_slate',
    attachment: 'anchor',
    supportParent: 'left_opp_col_01',
  });

  // ============================================================================
  // 7. SMOOTH CURVED `CatmullRomCurve3` HERO LEANING TREE + 1,950+ CONTOURED LEAF SPRIGS
  //    (ZERO ICOSAHEDRON BALLS!)
  // ============================================================================
  const addSplineSubArc = (
    name: string,
    curve: THREE.CatmullRomCurve3,
    tStart: number,
    tEnd: number,
    rStart: number,
    rEnd: number,
    parentName: string,
    seed: number,
  ): THREE.Mesh => {
    const built = createCurvedSplineLimbSegment({
      curve,
      tStart,
      tEnd,
      radiusStart: rStart,
      radiusEnd: rEnd,
      tubularSegments: 12,
      radialSegments: 12,
      barkFluteAmp: 0.055,
      seed,
    });
    return addMesh({
      name,
      geometry: built.geometry,
      matId: 'tree_bark',
      pos: built.position,
      quat: built.quaternion,
      attachment: 'anchor',
      supportParent: parentName,
    });
  };

  // Sculpted mossy root flare right at the low right canal bank (`topY = 0.88m`, `Z = -4.65m` matching `hero-01`!)
  addBox({
    name: 'hero_tree_root_collar',
    size: [0.86, 0.28, 0.86],
    pos: [3.98, 0.97, -4.65],
    chamfer: 0.08,
    matId: 'tree_bark',
    attachment: 'anchor',
    supportParent: 'right_embankment_earth',
  });

  // Continuous fluid S-curved leaning trunk spline rising from canal bank & arching over the flooded tracks!
  const heroTrunkCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(3.92, 1.21, -4.65),
    new THREE.Vector3(3.38, 2.38, -4.55),
    new THREE.Vector3(2.62, 3.58, -4.42),
    new THREE.Vector3(1.86, 4.62, -4.28),
    new THREE.Vector3(1.22, 5.42, -4.15),
  ]);
  addSplineSubArc('hero_tree_trunk_arc1', heroTrunkCurve, 0.0, 0.346, 0.275, 0.225, 'hero_tree_root_collar', 701);
  addSplineSubArc('hero_tree_trunk_arc2', heroTrunkCurve, 0.348, 0.678, 0.225, 0.168, 'hero_tree_trunk_arc1', 702);
  addSplineSubArc('hero_tree_trunk_arc3', heroTrunkCurve, 0.68, 1.0, 0.168, 0.115, 'hero_tree_trunk_arc2', 703);

  // Curved forked primary branches arching gracefully forward, right, and across the canal!
  const branchForeCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(2.42, 3.88, -4.08),
    new THREE.Vector3(2.12, 4.52, -3.28),
    new THREE.Vector3(1.78, 5.08, -2.42),
  ]);
  addSplineSubArc('hero_tree_branch_fore', branchForeCurve, 0.0, 1.0, 0.125, 0.075, 'hero_tree_trunk_arc2', 704);

  const branchRightCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(3.58, 2.64, -4.32),
    new THREE.Vector3(4.08, 3.52, -3.86),
    new THREE.Vector3(4.58, 4.38, -3.36),
  ]);
  addSplineSubArc('hero_tree_branch_right', branchRightCurve, 0.0, 1.0, 0.135, 0.085, 'hero_tree_trunk_arc1', 705);

  const branchBackCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(1.76, 4.78, -4.44),
    new THREE.Vector3(1.94, 5.34, -5.42),
    new THREE.Vector3(2.14, 5.76, -6.42),
  ]);
  addSplineSubArc('hero_tree_branch_back', branchBackCurve, 0.0, 1.0, 0.11, 0.07, 'hero_tree_trunk_arc3', 706);

  // Dress the curved hero tree boughs with ~1,650 crossed contoured 7-point deciduous leaf sprigs (`foliage-card`)!
  // Each bough cloud sits cleanly on its supporting solid branch (`penM in [-0.03, +0.22]m`) with spherical dome normals!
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
    const embed = 0.11; // Exact 110mm overlap into solid host -> strictly inside [-50mm, +250mm]!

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

  const trunkArc2Mesh = root.getObjectByName('hero_tree_trunk_arc2') as THREE.Mesh;
  const trunkArc3Mesh = root.getObjectByName('hero_tree_trunk_arc3') as THREE.Mesh;
  const branchForeMesh = root.getObjectByName('hero_tree_branch_fore') as THREE.Mesh;
  const branchRightMesh = root.getObjectByName('hero_tree_branch_right') as THREE.Mesh;
  const branchBackMesh = root.getObjectByName('hero_tree_branch_back') as THREE.Mesh;
  const beam01Mesh = root.getObjectByName('canopy_beam_01') as THREE.Mesh;
  const beam02Mesh = root.getObjectByName('canopy_beam_02') as THREE.Mesh;

  addAttachedSprigCloud({
    name: 'hero_sprigs_crown_apex',
    hostMesh: trunkArc3Mesh,
    attachSide: 'top',
    rx: 1.55,
    ry: 0.92,
    rz: 1.35,
    sprigCount: 220,
    sprigSize: 0.23,
    matId: 'foliage_sprig_canopy_sun',
    nudge: [-0.25, 0, 0.1],
    seed: 1101,
  });
  addAttachedSprigCloud({
    name: 'hero_sprigs_canal_overhang',
    hostMesh: trunkArc3Mesh,
    attachSide: 'left-x',
    rx: 0.95,
    ry: 0.88,
    rz: 1.35,
    sprigCount: 195,
    sprigSize: 0.22,
    matId: 'foliage_sprig_canopy_sun',
    nudge: [0, 0.18, 0.15],
    seed: 1102,
  });
  addAttachedSprigCloud({
    name: 'hero_sprigs_fore_crown',
    hostMesh: branchForeMesh,
    attachSide: 'top',
    rx: 1.45,
    ry: 0.86,
    rz: 1.25,
    sprigCount: 210,
    sprigSize: 0.22,
    matId: 'foliage_sprig_canopy_sun',
    nudge: [-0.15, 0, 0.25],
    seed: 1103,
  });
  addAttachedSprigCloud({
    name: 'hero_sprigs_fore_fringe',
    hostMesh: branchForeMesh,
    attachSide: 'front-z',
    rx: 1.35,
    ry: 0.82,
    rz: 0.85,
    sprigCount: 185,
    sprigSize: 0.21,
    matId: 'foliage_sprig_canopy_sun',
    nudge: [-0.1, 0.1, 0],
    seed: 1104,
  });
  addAttachedSprigCloud({
    name: 'hero_sprigs_right_crown',
    hostMesh: branchRightMesh,
    attachSide: 'top',
    rx: 1.45,
    ry: 0.92,
    rz: 1.35,
    sprigCount: 210,
    sprigSize: 0.23,
    matId: 'foliage_sprig_canopy_deep',
    nudge: [0.1, 0, 0.1],
    seed: 1105,
  });
  addAttachedSprigCloud({
    name: 'hero_sprigs_mid_underbough',
    hostMesh: trunkArc2Mesh,
    attachSide: 'front-z',
    rx: 1.15,
    ry: 0.78,
    rz: 0.82,
    sprigCount: 165,
    sprigSize: 0.21,
    matId: 'foliage_sprig_canopy_deep',
    nudge: [-0.15, 0.22, 0],
    seed: 1106,
  });
  addAttachedSprigCloud({
    name: 'hero_sprigs_back_crown',
    hostMesh: branchBackMesh,
    attachSide: 'top',
    rx: 1.42,
    ry: 0.88,
    rz: 1.32,
    sprigCount: 195,
    sprigSize: 0.23,
    matId: 'foliage_sprig_canopy_deep',
    seed: 1107,
  });
  // Upper-right foreground boughs overhanging Bay 1-2 truss (matching hero-01 top-right leafy frame!)
  addAttachedSprigCloud({
    name: 'hero_sprigs_bay2_overhang',
    hostMesh: beam02Mesh,
    attachSide: 'top',
    rx: 1.65,
    ry: 0.88,
    rz: 1.35,
    sprigCount: 215,
    sprigSize: 0.22,
    matId: 'foliage_sprig_canopy_sun',
    nudge: [1.55, 0, 0.35],
    seed: 1108,
  });
  addAttachedSprigCloud({
    name: 'hero_sprigs_bay1_right_corner',
    hostMesh: beam01Mesh,
    attachSide: 'top',
    rx: 1.35,
    ry: 0.82,
    rz: 1.25,
    sprigCount: 175,
    sprigSize: 0.21,
    matId: 'foliage_sprig_canopy_sun',
    nudge: [2.05, 0, -0.45],
    seed: 1109,
  });

  // Secondary & Third Curved Leaning Trees down the right bank (`Z = -13.8m` and `-23.6m`)
  for (const [tIdx, tz] of [
    [2, -13.8],
    [3, -23.6],
  ] as const) {
    const rName = `mid_tree_root_0${tIdx}`;
    addBox({
      name: rName,
      size: [0.72, 0.26, 0.72],
      pos: [4.18, 0.96, tz],
      chamfer: 0.06,
      matId: 'tree_bark',
      attachment: 'anchor',
      supportParent: 'right_embankment_earth',
    });
    const mCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(4.12, 1.18, tz),
      new THREE.Vector3(3.48, 2.86, tz + 0.14),
      new THREE.Vector3(2.74, 4.58, tz + 0.28),
    ]);
    const a1 = addSplineSubArc(`mid_tree_trunk_0${tIdx}_a`, mCurve, 0.0, 0.503, 0.23, 0.17, rName, 720 + tIdx);
    const a2 = addSplineSubArc(`mid_tree_trunk_0${tIdx}_b`, mCurve, 0.497, 1.0, 0.17, 0.115, a1.name, 730 + tIdx);
    addAttachedSprigCloud({
      name: `mid_tree_sprigs_0${tIdx}`,
      hostMesh: a2,
      attachSide: 'top',
      rx: 1.85,
      ry: 1.05,
      rz: 1.75,
      sprigCount: 210,
      sprigSize: 0.24,
      matId: 'foliage_sprig_canopy_deep',
      nudge: [-0.25, 0, 0],
      seed: 1150 + tIdx,
    });
  }

  // ============================================================================
  // 8. CONTINUOUS LUSH RIGHT EMBANKMENT HEDGE WALL (`2,500+` POINTED BOTANICAL SPRIGS!)
  //    Descends right down to the low `0.79m` mossy canal curb & turquoise water!
  // ============================================================================
  const rightEarthMesh = root.getObjectByName('right_embankment_earth') as THREE.Mesh;
  for (let h = 0; h < 12; h++) {
    const hz = 5.4 - h * 3.45;
    addAttachedSprigCloud({
      name: `right_hedge_sprig_wall_${String(h + 1).padStart(2, '0')}`,
      hostMesh: rightEarthMesh,
      attachSide: 'top',
      rx: 1.68,
      ry: 1.38 + (h % 3) * 0.14,
      rz: 2.25,
      sprigCount: 255,
      sprigSize: 0.24,
      matId: h % 2 === 0 ? 'foliage_sprig_hedge' : 'foliage_sprig_canopy_sun',
      nudge: [-2.12, 0, hz - -14.5],
      seed: 1300 + h * 19,
    });
  }
  // Upper embankment greenbelt backdrop trees for `oblique_45` fullness!
  for (let ub = 0; ub < 6; ub++) {
    const uz = 3.5 - ub * 6.8;
    addAttachedSprigCloud({
      name: `right_greenbelt_sprigs_0${ub + 1}`,
      hostMesh: rightEarthMesh,
      attachSide: 'top',
      rx: 1.95,
      ry: 1.62,
      rz: 3.6,
      sprigCount: 210,
      sprigSize: 0.27,
      matId: ub % 2 === 0 ? 'foliage_sprig_canopy_deep' : 'foliage_sprig_hedge',
      nudge: [1.05, 0, uz - -14.5],
      seed: 1380 + ub * 23,
    });
  }

  // Left Viaduct & Ruined Train Roof Lush Botanical Foliage Sprigs
  const leftWallMesh = root.getObjectByName('left_viaduct_wall') as THREE.Mesh;
  for (let lv = 0; lv < 5; lv++) {
    const lz = 1.5 - lv * 6.2;
    addAttachedSprigCloud({
      name: `left_viaduct_sprigs_0${lv + 1}`,
      hostMesh: leftWallMesh,
      attachSide: 'top',
      rx: 0.95,
      ry: 0.95,
      rz: 3.1,
      sprigCount: 135,
      sprigSize: 0.24,
      matId: lv % 2 === 0 ? 'foliage_sprig_canopy_deep' : 'foliage_sprig_hedge',
      nudge: [0.18, 0, lz - -14.0],
      seed: 1450 + lv * 17,
    });
  }
  const trainRoofMesh = root.getObjectByName('train_roof_shell') as THREE.Mesh;
  addAttachedSprigCloud({
    name: 'train_cab_brow_sprigs',
    hostMesh: trainRoofMesh,
    attachSide: 'top',
    rx: 1.38,
    ry: 0.28,
    rz: 1.35,
    sprigCount: 110,
    sprigSize: 0.16,
    matId: 'foliage_sprig_canopy_sun',
    nudge: [0, 0, 7.15], // front cab brow Z ~ -5.25
    seed: 1491,
  });

  // ============================================================================
  // 9. SINUOUS CLIMBING IVY VINES (`4.8-8.2 cm` 5-LOBED CONTOURED LEAVES)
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

  // Lush foreground bottom-left backlit 5-lobed ivy & climbing tendril cluster framing `hero-01` bottom-left!
  addAttachedIvy({
    name: 'ivy_fore_left_framing_cluster',
    hostName: 'platform_deck',
    pos: [-2.18, 1.44, 4.15],
    rot: [0.18, 0.36, 0],
    strands: 5,
    perStrand: 16,
    span: [0.68, 0.72, 0.28],
    leafSize: 0.092,
    outwardNormal: [0.42, 0.56, 0.72],
    seed: 400,
  });

  // Delicate multi-strand ivy climbing foreground pillar `canopy_col_01` (+Z & +X faces!)
  addAttachedIvy({
    name: 'ivy_pillar01_lower_front',
    hostName: 'canopy_col_01',
    pos: [-2.74, 1.72, 3.13],
    strands: 4,
    perStrand: 20,
    span: [0.42, 1.15, 0.14],
    leafSize: 0.076,
    outwardNormal: [0.25, 0.28, 0.92],
    seed: 401,
  });
  addAttachedIvy({
    name: 'ivy_pillar01_right_cheek',
    hostName: 'canopy_col_01',
    pos: [-2.61, 1.98, 2.94],
    rot: [0, Math.PI * 0.5, 0],
    strands: 3,
    perStrand: 18,
    span: [0.36, 1.25, 0.14],
    leafSize: 0.072,
    outwardNormal: [0.92, 0.28, 0.22],
    seed: 402,
  });
  addAttachedIvy({
    name: 'ivy_pillar01_upper_hazard',
    hostName: 'col_hazard_cap_01',
    pos: [-2.72, 3.68, 3.13],
    strands: 3,
    perStrand: 14,
    span: [0.36, 0.68, 0.14],
    leafSize: 0.068,
    outwardNormal: [0.22, 0.25, 0.94],
    seed: 403,
  });

  // Delicate ivy vines draping across the tilted `JC 07 高円寺` hanging station sign!
  addAttachedIvy({
    name: 'ivy_hanging_sign_left',
    hostName: 'station_sign_hanging_hero',
    pos: [-2.42, 3.74, 2.3],
    rot: [0, 0.54, -0.22],
    strands: 3,
    perStrand: 15,
    span: [0.42, 0.54, 0.12],
    leafSize: 0.062,
    outwardNormal: [0.2, 0.35, 0.92],
    seed: 404,
  });
  addAttachedIvy({
    name: 'ivy_hanging_sign_center',
    hostName: 'station_sign_hanging_hero',
    pos: [-1.96, 3.58, 2.08],
    rot: [0, 0.54, -0.22],
    strands: 3,
    perStrand: 13,
    span: [0.36, 0.46, 0.12],
    leafSize: 0.058,
    outwardNormal: [0.2, 0.35, 0.92],
    seed: 405,
  });

  // Ivy vines spilling over the ruined vending machines, train cab windshield & overhead ladder cable tray!
  addAttachedIvy({
    name: 'ivy_vending_drape_01',
    hostName: 'vending_top_01',
    pos: [-1.74, 2.66, -1.32],
    rot: [0, Math.PI * 0.5, 0],
    strands: 3,
    perStrand: 16,
    span: [0.55, 0.68, 0.14],
    leafSize: 0.064,
    outwardNormal: [0.92, 0.25, 0.2],
    seed: 406,
  });
  addAttachedIvy({
    name: 'ivy_train_windshield_01',
    hostName: 'train_roof_shell',
    pos: [-4.85, 3.12, -4.16],
    strands: 4,
    perStrand: 16,
    span: [1.45, 0.92, 0.14],
    leafSize: 0.072,
    outwardNormal: [0.15, 0.25, 0.95],
    seed: 407,
  });
  addAttachedIvy({
    name: 'ivy_cable_tray_hang_01',
    hostName: 'cable_tray_rail_l_b1',
    pos: [-1.74, 4.14, 0.2],
    rot: [0, Math.PI * 0.5, 0],
    strands: 3,
    perStrand: 15,
    span: [0.95, 0.66, 0.14],
    leafSize: 0.064,
    seed: 408,
  });
  // Vines cascading down the low right canal curb toward the turquoise water!
  for (let cv = 0; cv < 4; cv++) {
    addAttachedIvy({
      name: `ivy_canal_wall_drape_0${cv + 1}`,
      hostName: 'canal_wall_coping_r',
      pos: [3.33, 0.62, 2.6 - cv * 3.6],
      rot: [0, -Math.PI * 0.5, 0],
      strands: 4,
      perStrand: 14,
      span: [1.35, 0.62, 0.14],
      leafSize: 0.068,
      outwardNormal: [-0.92, 0.3, 0.15],
      seed: 420 + cv,
    });
  }

  // ============================================================================
  // 10. 2,500+ SLENDER CURVED GRASS BLADES, WOODLAND FERNS & WILDFLOWERS ON PLATFORM & CANAL
  //     (ZERO RECTANGULAR TURF RUGS!)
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
    // Lush foreground bottom-left & bin-base grass/fern meadow
    { name: 'meadow_fore_corner_ferns', pos: [-1.62, 1.1, 4.45], span: [0.95, 1.25], blades: 240, ferns: 8, hRange: [0.18, 0.46], parent: 'platform_deck', seed: 1600 },
    { name: 'meadow_fore_left_A', pos: [-2.22, 1.1, 3.6], span: [1.05, 2.2], blades: 260, ferns: 6, hRange: [0.16, 0.42], parent: 'platform_deck', seed: 1601 },
    { name: 'meadow_fore_left_B', pos: [-1.88, 1.1, 1.4], span: [0.92, 2.1], blades: 220, ferns: 4, hRange: [0.14, 0.36], parent: 'platform_deck', seed: 1602 },
    { name: 'meadow_mid_left_C', pos: [-2.28, 1.1, -3.8], span: [0.95, 3.4], blades: 210, ferns: 4, hRange: [0.14, 0.34], parent: 'platform_deck', seed: 1603 },
    { name: 'meadow_mid_left_D', pos: [-2.25, 1.1, -8.8], span: [0.95, 4.2], blades: 180, ferns: 3, hRange: [0.14, 0.34], parent: 'platform_deck', seed: 1604 },
    // Lush foreground & midground right tactile-curb grass/fern meadow
    { name: 'meadow_fore_right_A', pos: [0.34, 1.1, 3.5], span: [0.76, 2.4], blades: 270, ferns: 6, hRange: [0.15, 0.42], parent: 'platform_deck', seed: 1605 },
    { name: 'meadow_fore_right_B', pos: [0.3, 1.1, 0.7], span: [0.74, 2.6], blades: 250, ferns: 5, hRange: [0.14, 0.38], parent: 'platform_deck', seed: 1606 },
    { name: 'meadow_mid_right_C', pos: [0.32, 1.1, -2.5], span: [0.74, 2.8], blades: 230, ferns: 5, hRange: [0.14, 0.38], parent: 'platform_deck', seed: 1607 },
    { name: 'meadow_mid_right_D', pos: [0.3, 1.1, -6.2], span: [0.72, 3.6], blades: 210, ferns: 4, hRange: [0.14, 0.36], parent: 'platform_deck', seed: 1608 },
    { name: 'meadow_far_right_E', pos: [0.3, 1.1, -11.5], span: [0.72, 5.0], blades: 190, ferns: 3, hRange: [0.14, 0.34], parent: 'platform_deck', seed: 1609 },
    // Center tile-crack weed tufts between puddles!
    { name: 'meadow_center_crack_A', pos: [-1.42, 1.1, 2.6], span: [0.38, 1.8], blades: 110, ferns: 2, hRange: [0.09, 0.24], parent: 'platform_deck', seed: 1610 },
    { name: 'meadow_center_crack_B', pos: [-0.86, 1.1, -2.1], span: [0.85, 0.55], blades: 95, ferns: 2, hRange: [0.08, 0.22], parent: 'platform_deck', seed: 1611 },
    // Emergent tall aquatic reed banks along the right & left flooded canal edges!
    { name: 'canal_reeds_bank_r1', pos: [3.16, 0.0, 2.4], span: [0.42, 3.8], blades: 190, ferns: 0, hRange: [0.48, 0.86], parent: 'track_ballast_bed', seed: 1612 },
    { name: 'canal_reeds_bank_r2', pos: [3.16, 0.0, -2.4], span: [0.42, 4.2], blades: 190, ferns: 0, hRange: [0.48, 0.88], parent: 'track_ballast_bed', seed: 1613 },
    { name: 'canal_reeds_bank_r3', pos: [3.15, 0.0, -7.8], span: [0.42, 4.8], blades: 170, ferns: 0, hRange: [0.46, 0.84], parent: 'track_ballast_bed', seed: 1614 },
    { name: 'canal_reeds_bank_l1', pos: [1.04, 0.0, 1.2], span: [0.34, 4.4], blades: 150, ferns: 0, hRange: [0.42, 0.72], parent: 'track_ballast_bed', seed: 1615 },
    // Dense bank grass & ferns blanketing the lower-right canal embankment edge!
    { name: 'embankment_bank_ferns_01', pos: [4.08, 0.88, 2.6], span: [0.72, 4.2], blades: 220, ferns: 6, hRange: [0.22, 0.54], parent: 'right_embankment_earth', seed: 1616 },
    { name: 'embankment_bank_ferns_02', pos: [4.08, 0.88, -2.0], span: [0.72, 4.4], blades: 220, ferns: 6, hRange: [0.22, 0.54], parent: 'right_embankment_earth', seed: 1617 },
    { name: 'embankment_bank_ferns_03', pos: [4.08, 0.88, -6.8], span: [0.72, 4.6], blades: 200, ferns: 5, hRange: [0.22, 0.52], parent: 'right_embankment_earth', seed: 1618 },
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

  // Delicate 5-petal white & yellow wildflowers dotting foreground platform moss cracks (matches hero-01 bottom center/left!)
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

  // Floating Notched Lily Pads + 3D Multi-Petal White Lotus Blossoms on the Flooded Canal!
  const lilyZones = [3.1, 0.4, -2.4, -5.6, -9.4] as const;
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
          { dx: -1.12, dz: -0.25, radius: 0.055 }, // touches platform_deck X=+0.85 within 50mm!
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
  // 11. CATENARY ARMS, SWEEPING OVERHEAD WIRES & DISTANT CONCOURSE CONTINUATION
  // ============================================================================
  for (let b = 0; b < 3; b++) {
    const z0 = bayZs[b * 2];
    addBox({
      name: `catenary_arm_r_0${b + 1}`,
      size: [1.75, 0.075, 0.075],
      pos: [2.58, 4.22, z0],
      chamfer: 0.006,
      matId: 'truss_steel',
      attachment: 'anchor',
      supportParent: `truss_mast_r_0${b * 2 + 1}`,
    });
  }
  addBox({
    name: 'catenary_mast_ext_01',
    size: [0.16, 1.55, 0.16],
    pos: [3.55, 5.86, 2.9],
    chamfer: 0.01,
    matId: 'truss_steel',
    attachment: 'anchor',
    supportParent: 'truss_mast_r_01',
  });
  addBox({
    name: 'catenary_mast_ext_02',
    size: [0.16, 1.55, 0.16],
    pos: [3.55, 5.86, -3.6],
    chamfer: 0.01,
    matId: 'truss_steel',
    attachment: 'anchor',
    supportParent: 'truss_mast_r_02',
  });
  addStraightCable('catenary_sky_wire_01', [5.6, 6.52, 7.4], [3.6, 6.32, 2.88], 0.018, 'catenary_mast_ext_01', 'catenary_wire_dark');
  addStraightCable('catenary_sky_wire_02', [5.6, 6.12, 7.4], [3.6, 5.96, 2.88], 0.018, 'catenary_mast_ext_01', 'catenary_wire_dark');
  addStraightCable('catenary_sky_wire_03', [5.8, 5.72, 7.4], [3.6, 5.56, 2.88], 0.016, 'catenary_mast_ext_01', 'catenary_wire_dark');
  addStraightCable('catenary_sky_wire_04', [3.55, 6.32, 2.94], [3.55, 6.18, -3.64], 0.016, 'catenary_mast_ext_01', 'catenary_wire_dark');
  addStraightCable('catenary_sky_wire_05', [3.55, 5.96, 2.94], [3.55, 5.84, -3.64], 0.016, 'catenary_mast_ext_01', 'catenary_wire_dark');
  addStraightCable('catenary_contact_wire_01', [2.05, 4.21, 2.94], [2.05, 4.19, -3.55], 0.016, 'catenary_arm_r_01', 'catenary_wire_dark');

  // Distant station end-concourse overpass & misty horizon trees closing -Z corridor
  addBox({
    name: 'distant_overpass_pier_l',
    size: [0.65, 3.84, 0.65],
    pos: [-3.2, 2.98, -36.5],
    chamfer: 0.02,
    matId: 'distant_haze_structure',
    attachment: 'anchor',
    supportParent: 'platform_deck',
  });
  addBox({
    name: 'distant_overpass_pier_r',
    size: [0.46, 4.15, 0.65],
    pos: [3.55, 2.825, -36.5],
    chamfer: 0.02,
    matId: 'distant_haze_structure',
    attachment: 'anchor',
    supportParent: 'canal_wall_coping_r',
  });
  addBox({
    name: 'distant_overpass_bridge',
    size: [9.5, 1.4, 2.4],
    pos: [0.15, 5.55, -36.5],
    chamfer: 0.03,
    uvMode: 'box-facade',
    matId: 'distant_haze_structure',
    attachment: 'anchor',
    supportParent: 'distant_overpass_pier_l',
  });
  addBox({
    name: 'distant_concourse_stair_core',
    size: [3.2, 2.75, 1.8],
    pos: [-1.15, 2.43, -36.5],
    chamfer: 0.03,
    uvMode: 'box-facade',
    matId: 'train_roof_slate',
    attachment: 'anchor',
    supportParent: 'platform_deck',
  });
  addBox({
    name: 'distant_concourse_glass_band',
    size: [6.18, 1.12, 1.6],
    pos: [0.175, 4.34, -36.5],
    chamfer: 0.02,
    matId: 'train_cab_dark',
    attachment: 'anchor',
    supportParent: 'distant_overpass_pier_l',
  });

  // Misty distant botanical trees flanking the far concourse end (no round balls!)
  const farPierR = root.getObjectByName('distant_overpass_pier_r') as THREE.Mesh;
  addAttachedSprigCloud({
    name: 'distant_concourse_sprigs_r',
    hostMesh: farPierR,
    attachSide: 'front-z',
    rx: 2.25,
    ry: 1.75,
    rz: 1.15,
    sprigCount: 160,
    sprigSize: 0.28,
    matId: 'foliage_sprig_canopy_deep',
    nudge: [-0.4, 0.1, 0],
    seed: 1915,
  });

  root.updateMatrixWorld(true);
  return root;
}

export default buildLawScene;
