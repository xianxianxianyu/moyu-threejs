/**
 * Pure-Node & Browser Shared Solid 3D Scene Graph for `017-koenji-ruins-anime`
 * (JR Koenji Station `JC 07 高円寺` — Post-Apocalyptic Flooded Overgrown Ruins, Anime Track).
 *
 * Strictly adheres to Architecture v3.0 `Law` invariants (`scripts/verify-law.ts`):
 * - 100% closed `>= 8 mm` solid manifold architecture, train, props, trunks, and canopy masses
 * - Controlled `"ground" | "rest" | "anchor" | "foliage-card" | "water-plane"` attachment graph
 *   with `0` floating islands and `0` deep collisions `> 100 mm`
 * - Exact metric compliance across all 6 `datum.json` physical gauges:
 *   1. `rail_gauge` (`inner-gap-x` = `1.067 m` JR narrow gauge)
 *   2. `platform_height` (`top-offset-y` = `1.100 m` above `track_ballast_bed`)
 *   3. `safety_rail_height` (`top-offset-y` = `1.100 m` above `platform_deck`)
 *   4. `tactile_tile_width` (`min-span-xz` = `0.300 m`)
 *   5. `canopy_clearance` (`vertical-clearance` = `3.350 m` under `canopy_beam_01`)
 *   6. `column_bay_spacing` (`center-dist-xz` = `6.500 m` between `canopy_col_01` & `canopy_col_02`)
 */
import * as THREE from 'three';
import {
  create3DFernRosetteGeometry,
  create3DGrassClumpGeometry,
  create3DIvySprayGeometry,
  create3DLeafBouquetGeometry,
  createGhibliCanopyLobeGeometry,
  createLilyPadClusterGeometry,
  createSolidPrismGeometry,
  createTaperedCylPrismGeometry,
  createWaterSheetGeometry,
  orientMeshBetweenPoints,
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
  | 'rail_steel'
  | 'sleeper_concrete'
  | 'track_balise_yellow'
  | 'canal_water'
  | 'platform_puddle'
  | 'recycle_bin_body'
  | 'recycle_bin_label'
  | 'dark_cavity_interior'
  | 'vending_cabinet_white'
  | 'vending_lower_blue'
  | 'vending_can_accent'
  | 'train_body_silver'
  | 'train_stripe_orange'
  | 'train_cab_dark'
  | 'train_roof_slate'
  | 'tree_bark'
  | 'foliage_canopy_bright'
  | 'foliage_canopy_mid'
  | 'foliage_bush_hedge'
  | 'foliage_moss_cushion'
  | 'foliage_ivy_bright'
  | 'foliage_grass_reed'
  | 'lily_pad_green'
  | 'lotus_bloom_pink'
  | 'retaining_wall_concrete'
  | 'catenary_wire_dark'
  | 'distant_haze_structure';

type AttachmentTag = 'ground' | 'rest' | 'anchor' | 'foliage-card' | 'water-plane' | 'decal';

const FALLBACK_COLORS: Record<KoenjiSemanticMaterialId, number> = {
  ballast_bed: 0x4b5c58,
  platform_concrete: 0x9aa09a,
  platform_curb_mossy: 0x679447,
  tactile_yellow: 0xc8b838,
  pillar_concrete: 0xbec0b8,
  pillar_hazard_stripe: 0xc26252,
  sign_pillar_vertical: 0xe2dfd4,
  sign_hanging_koenji: 0xe6e3d8,
  sign_hanging_frame: 0x7d8790,
  truss_steel: 0x808c96,
  cable_tray_steel: 0x6f7c86,
  rail_steel: 0xb8c2ca,
  sleeper_concrete: 0x7c8682,
  track_balise_yellow: 0xd8b434,
  canal_water: 0x26a69c,
  platform_puddle: 0x4b82bd,
  recycle_bin_body: 0x83877a,
  recycle_bin_label: 0x9aa08e,
  dark_cavity_interior: 0x283038,
  vending_cabinet_white: 0xd4d6cf,
  vending_lower_blue: 0x3b739c,
  vending_can_accent: 0xc86442,
  train_body_silver: 0xb8bec2,
  train_stripe_orange: 0xc96235,
  train_cab_dark: 0x2c3844,
  train_roof_slate: 0x667078,
  tree_bark: 0x685443,
  foliage_canopy_bright: 0x8ad446,
  foliage_canopy_mid: 0x49ab4c,
  foliage_bush_hedge: 0x56b648,
  foliage_moss_cushion: 0x6fb840,
  foliage_ivy_bright: 0x86d244,
  foliage_grass_reed: 0x64b844,
  lily_pad_green: 0x5ec24e,
  lotus_bloom_pink: 0xe6a4b4,
  retaining_wall_concrete: 0x969c94,
  catenary_wire_dark: 0x384450,
  distant_haze_structure: 0xa6c4d8,
};

export function buildLawScene(): THREE.Group {
  const root = new THREE.Group();
  root.name = 'koenji_ruins_anime_root';

  const nodeMatCache = new Map<KoenjiSemanticMaterialId, THREE.MeshStandardMaterial>();
  const getMat = (id: KoenjiSemanticMaterialId): THREE.MeshStandardMaterial => {
    let m = nodeMatCache.get(id);
    if (!m) {
      const isMetal = id === 'rail_steel';
      const isWater = id === 'canal_water' || id === 'platform_puddle';
      m = new THREE.MeshStandardMaterial({
        name: `koenji_${id}`,
        color: FALLBACK_COLORS[id],
        roughness: isWater ? 0.08 : isMetal ? 0.34 : 0.7,
        metalness: isMetal ? 0.94 : 0.0,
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
    attachment: AttachmentTag;
    supportParent?: string;
    castShadow?: boolean;
    receiveShadow?: boolean;
  }): THREE.Mesh => {
    const mesh = new THREE.Mesh(opts.geometry, getMat(opts.matId));
    mesh.name = opts.name;
    if (opts.pos) mesh.position.set(opts.pos[0], opts.pos[1], opts.pos[2]);
    if (opts.rot) mesh.rotation.set(opts.rot[0], opts.rot[1], opts.rot[2]);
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
    uvMode?: 'triplanar' | 'front-z' | 'front-x' | 'wrap-y';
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

  // ============================================================================
  // 1. GROUND FOUNDATION & ISLAND PLATFORM (`platform_height` = 1.100m exact)
  // ============================================================================
  // Root ground slab: top surface strictly at Y = 0.000m (Y: -0.600 .. 0.000)
  addBox({
    name: 'track_ballast_bed',
    size: [26.0, 0.6, 56.0],
    pos: [0.5, -0.3, -15.0],
    chamfer: 0.03,
    matId: 'ballast_bed',
    attachment: 'ground',
  });

  // Island platform concrete deck: Y in [-0.045, +1.100] -> 45mm embed into ballast, top = +1.100m!
  // Spans X in [-3.55, +0.85] (4.40m wide), Z in [-38.0, +9.0] (47.0m long)
  addBox({
    name: 'platform_deck',
    size: [4.4, 1.145, 47.0],
    pos: [-1.35, 0.5275, -14.5],
    chamfer: 0.025,
    matId: 'platform_concrete',
    attachment: 'anchor',
    supportParent: 'track_ballast_bed',
  });

  // Moss-covered right trackside platform coping curb segments (overhanging +X edge by 70mm, 50mm embed)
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

  // Square concrete fence-post anchor sockets with steel pin stubs along right mossy edge (matches hero-01 & ref-02!)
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
      matId: 'truss_steel',
      attachment: 'anchor',
      supportParent: pName,
    });
  });

  // Broken dislodged concrete slab chunks resting along the mossy right platform edge (hero-01 / ref-02 detail)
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
  // Y: [1.094, 1.114] -> 6mm seated "rest" on platform_deck (top 1.100m)
  addBox({
    name: 'tactile_strip',
    size: [0.3, 0.02, 41.0],
    pos: [0.18, 1.104, -14.0],
    chamfer: 0.004,
    matId: 'tactile_yellow',
    attachment: 'rest',
    supportParent: 'platform_deck',
  });

  // Micro tactile braille blisters / tile ribs along foreground & midground tactile strip
  for (let i = 0; i < 14; i++) {
    const tz = 4.6 - i * 0.85;
    addBox({
      name: `tactile_rib_${String(i + 1).padStart(2, '0')}`,
      size: [0.24, 0.012, 0.045],
      pos: [0.18, 1.116, tz],
      chamfer: 0.003,
      matId: 'tactile_yellow',
      attachment: 'rest',
      supportParent: 'tactile_strip',
    });
  }

  // Left trackside yellow tactile warning strip
  addBox({
    name: 'tactile_strip_left',
    size: [0.3, 0.02, 39.0],
    pos: [-3.18, 1.104, -14.5],
    chamfer: 0.004,
    matId: 'tactile_yellow',
    attachment: 'rest',
    supportParent: 'platform_deck',
  });

  // Center concrete walkway expansion kerf trim strips framing the wet puddle channel
  addBox({
    name: 'walkway_slab_trim_r',
    size: [0.14, 0.016, 36.0],
    pos: [-0.14, 1.102, -13.0],
    chamfer: 0.003,
    matId: 'platform_concrete',
    attachment: 'rest',
    supportParent: 'platform_deck',
  });
  addBox({
    name: 'walkway_slab_trim_l',
    size: [0.14, 0.016, 36.0],
    pos: [-1.58, 1.102, -13.0],
    chamfer: 0.003,
    matId: 'platform_concrete',
    attachment: 'rest',
    supportParent: 'platform_deck',
  });

  // Mirror-reflective rainwater puddles on the platform walkway (`attachment = "water-plane"`)
  // Broken up by weathered damp concrete stepping slabs so it reads as cracked wet concrete after rain!
  addMesh({
    name: 'platform_puddle_fore',
    geometry: createWaterSheetGeometry(1.32, 9.8),
    matId: 'platform_puddle',
    pos: [-0.84, 1.104, 1.1],
    attachment: 'water-plane',
    supportParent: 'platform_deck',
  });
  addBox({
    name: 'walkway_dry_bridge_slab_01',
    size: [1.18, 0.018, 0.85],
    pos: [-0.88, 1.103, -4.15],
    chamfer: 0.004,
    matId: 'platform_concrete',
    attachment: 'rest',
    supportParent: 'platform_deck',
  });
  addMesh({
    name: 'platform_puddle_mid',
    geometry: createWaterSheetGeometry(1.28, 14.5),
    matId: 'platform_puddle',
    pos: [-0.88, 1.104, -12.2],
    attachment: 'water-plane',
    supportParent: 'platform_deck',
  });

  // ============================================================================
  // 2. SIX STATION PILLAR BAYS & OPEN-WEB STEEL CANOPY TRUSSES (`6.50m` bay, `3.35m` clearance)
  // ============================================================================
  // Right canal concrete retaining wall (needed first as anchor support for right truss masts!)
  // X = +3.55m, Y in [-0.045, +1.360] -> 45mm embed into track_ballast_bed
  addBox({
    name: 'canal_retaining_wall_r',
    size: [0.34, 1.405, 48.0],
    pos: [3.55, 0.6575, -14.5],
    chamfer: 0.02,
    matId: 'retaining_wall_concrete',
    attachment: 'anchor',
    supportParent: 'track_ballast_bed',
  });
  addBox({
    name: 'canal_wall_coping_r',
    size: [0.42, 0.11, 48.0],
    pos: [3.55, 1.405, -14.5],
    chamfer: 0.016,
    matId: 'retaining_wall_concrete',
    attachment: 'anchor',
    supportParent: 'canal_retaining_wall_r',
  });

  // Raised right earth embankment behind the retaining wall (extended to X=+13.6 to anchor distant horizon building)
  addBox({
    name: 'right_embankment_earth',
    size: [9.8, 1.38, 48.0],
    pos: [8.58, 0.645, -14.5],
    chamfer: 0.03,
    matId: 'foliage_moss_cushion',
    attachment: 'anchor',
    supportParent: 'track_ballast_bed',
  });

  const bayZs = [2.9, -3.6, -10.1, -16.6, -23.1, -29.6] as const;

  bayZs.forEach((zBay, bIdx) => {
    const tag = `0${bIdx + 1}`;

    // Left column concrete plinth: Y in [1.060, 1.220] (40mm embed into platform_deck)
    addBox({
      name: `col_plinth_${tag}`,
      size: [0.56, 0.16, 0.56],
      pos: [-2.85, 1.14, zBay],
      chamfer: 0.016,
      matId: 'pillar_concrete',
      attachment: 'anchor',
      supportParent: 'platform_deck',
    });

    // Main concrete column shaft (`canopy_col_01`, `canopy_col_02`, ... exact 6.500m spacing!)
    // Y in [1.180, 3.560] (40mm embed into col_plinth)
    addBox({
      name: `canopy_col_${tag}`,
      size: [0.42, 2.38, 0.42],
      pos: [-2.85, 2.37, zBay],
      chamfer: 0.02,
      matId: 'pillar_concrete',
      attachment: 'anchor',
      supportParent: `col_plinth_${tag}`,
    });

    // Red/white diagonal hazard-striped upper column capital: Y in [3.520, 4.485]
    // (40mm embed into canopy_col, 35mm embed into canopy_beam at Y=4.450..4.610)
    addBox({
      name: `col_hazard_cap_${tag}`,
      size: [0.43, 0.965, 0.43],
      pos: [-2.85, 4.0025, zBay],
      chamfer: 0.018,
      uvMode: 'wrap-y',
      matId: 'pillar_hazard_stripe',
      attachment: 'anchor',
      supportParent: `canopy_col_${tag}`,
    });

    // Vertical JR station pillar sign plaque (`JC 07 こうえんじ 高円寺`) mounted on +Z camera-facing side
    // Column +Z face is zBay + 0.210; plaque depth 0.032 at zBay + 0.212 -> Z in [zBay+0.196, zBay+0.228] (14mm embed!)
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

    // Right-side steel truss/catenary support mast rising from canal_wall_coping_r (top Y = 1.460)
    // Y in [1.420, 5.140] (40mm embed into coping!)
    addBox({
      name: `truss_mast_r_${tag}`,
      size: [0.26, 3.72, 0.26],
      pos: [3.55, 3.28, zBay],
      chamfer: 0.016,
      matId: 'truss_steel',
      attachment: 'anchor',
      supportParent: 'canal_wall_coping_r',
    });

    // Lower transverse truss chord (`canopy_beam_01` bottom Y = 4.450 -> exact 3.350m clearance above platform_deck 1.100!)
    // X in [-2.68, +3.46] -> overlaps col_hazard_cap (-3.065..-2.635) by 45mm and truss_mast_r (3.42..3.68) by 40mm!
    addBox({
      name: `canopy_beam_${tag}`,
      size: [6.14, 0.16, 0.18],
      pos: [0.39, 4.53, zBay],
      chamfer: 0.004,
      matId: 'truss_steel',
      attachment: 'anchor',
      supportParent: `col_hazard_cap_${tag}`,
    });

    // Upper transverse truss chord: Y in [4.970, 5.120], overlaps truss_mast_r by 40mm
    // + left short vertical end-post connecting col_hazard_cap -> truss_top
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

    // Open-web vertical & diagonal Warren steel lattice struts (real 3D skylight lattice matching hero-01!)
    const webXs = [-2.05, -1.2, -0.35, 0.5, 1.35, 2.2, 2.95];
    webXs.forEach((wx, wIdx) => {
      addBox({
        name: `truss_web_v_${tag}_${wIdx + 1}`,
        size: [0.065, 0.42, 0.065],
        pos: [wx, 4.79, zBay],
        chamfer: 0.006,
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
          chamfer: 0.005,
          matId: 'truss_steel',
          attachment: 'anchor',
          supportParent: `canopy_beam_${tag}`,
        });
      }
    });
  });

  // Bay-segmented longitudinal girders & twin perforated ladder cable trays (Z span = 6.38m -> 30mm overlap per chord!)
  for (let b = 0; b < bayZs.length - 1; b++) {
    const z0 = bayZs[b];
    const z1 = bayZs[b + 1];
    const zMid = 0.5 * (z0 + z1);
    const spanLen = Math.abs(z0 - z1) - 0.18 + 0.06; // 6.38m -> 30mm anchor overlap at each end!
    const parentBeam = `canopy_beam_0${b + 1}`;
    const bTag = `b${b + 1}`;

    // Left longitudinal I-girder (X = -2.42m, clear of column caps while anchored 30mm into transverse beams)
    addBox({
      name: `long_girder_l_${bTag}`,
      size: [0.16, 0.15, spanLen],
      pos: [-2.42, 4.53, zMid],
      chamfer: 0.012,
      matId: 'truss_steel',
      attachment: 'anchor',
      supportParent: parentBeam,
    });

    // Center-right longitudinal I-girder sweeping from upper-right-center of hero-01 to vanishing point!
    addBox({
      name: `long_girder_c_${bTag}`,
      size: [0.15, 0.15, spanLen],
      pos: [-0.36, 4.53, zMid],
      chamfer: 0.012,
      matId: 'truss_steel',
      attachment: 'anchor',
      supportParent: parentBeam,
    });

    // Twin Perforated Steel Ladder Cable Tray (X = -1.78m & -1.26m side channels at Y = 4.41m + 3D ladder rungs!)
    addBox({
      name: `cable_tray_rail_l_${bTag}`,
      size: [0.048, 0.1, spanLen],
      pos: [-1.78, 4.42, zMid],
      chamfer: 0.006,
      matId: 'cable_tray_steel',
      attachment: 'anchor',
      supportParent: parentBeam,
    });
    addBox({
      name: `cable_tray_rail_r_${bTag}`,
      size: [0.048, 0.1, spanLen],
      pos: [-1.26, 4.42, zMid],
      chamfer: 0.006,
      matId: 'cable_tray_steel',
      attachment: 'anchor',
      supportParent: parentBeam,
    });

    if (b <= 3) {
      const rungCount = b <= 1 ? 11 : 7;
      for (let r = 0; r < rungCount; r++) {
        const rz = z0 - 0.45 - (r * (spanLen - 0.9)) / Math.max(1, rungCount - 1);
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

  // ============================================================================
  // 3. FOREGROUND TILTED OVERHEAD HANGING STATION SIGN (`JC 07 高円寺 Kōenji`)
  // ============================================================================
  // Extending forward from Bay 1 (`z = 2.90m`) so the foreground ladder tray & girders pass right overhead in hero-01!
  addBox({
    name: 'fore_girder_ext_l',
    size: [0.15, 0.15, 3.6],
    pos: [-2.42, 4.53, 4.76],
    chamfer: 0.012,
    matId: 'truss_steel',
    attachment: 'anchor',
    supportParent: 'canopy_beam_01',
  });
  addBox({
    name: 'fore_tray_ext_l',
    size: [0.048, 0.1, 3.6],
    pos: [-1.78, 4.42, 4.76],
    chamfer: 0.006,
    matId: 'cable_tray_steel',
    attachment: 'anchor',
    supportParent: 'canopy_beam_01',
  });
  addBox({
    name: 'fore_tray_ext_r',
    size: [0.048, 0.1, 3.6],
    pos: [-1.26, 4.42, 4.76],
    chamfer: 0.006,
    matId: 'cable_tray_steel',
    attachment: 'anchor',
    supportParent: 'canopy_beam_01',
  });
  for (let r = 0; r < 6; r++) {
    addBox({
      name: `fore_tray_rung_0${r + 1}`,
      size: [0.56, 0.028, 0.046],
      pos: [-1.52, 4.395, 3.25 + r * 0.52],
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
    chamfer: 0.012,
    matId: 'truss_steel',
    attachment: 'anchor',
    supportParent: 'canopy_beam_01',
  });

  // Two steel hanger rods dropping down to the tilted `JC 07 高円寺` lightbox (closer foreground Z=2.12m matching hero-01!)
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
    matId: 'truss_steel',
    attachment: 'anchor',
    supportParent: 'sign_mount_crossbar_01',
  });
  addBox({
    name: 'sign_hanger_rod_r',
    size: [0.036, 0.82, 0.036],
    pos: [-1.72, 4.04, 1.83],
    chamfer: 0.004,
    matId: 'truss_steel',
    attachment: 'anchor',
    supportParent: 'sign_mount_crossbar_01',
  });

  // Hero Hanging Station Sign Lightbox (`JC 07 高円寺 こうえんじ Kōenji`, bold foreground perspective matching hero-01!)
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

  // Second distant tilted hanging sign under Bay 3 (Z = -10.1m, visible down the platform corridor in hero-01!)
  addBox({
    name: 'sign_hanger_mid_01',
    size: [0.04, 0.55, 0.04],
    pos: [-1.95, 4.24, -10.1],
    chamfer: 0.005,
    matId: 'truss_steel',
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
  // 4. LEFT PLATFORM PROPS (`リサイクル` RECYCLING BIN, 2 RUINED VENDING MACHINES, BENCHES)
  // ============================================================================
  // Multi-part Japanese Station Recycling Bin (`リサイクル`) at X = -2.02m, Z = -0.15m (real recessed cavity!)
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
    matId: 'recycle_bin_body',
    attachment: 'anchor',
    supportParent: 'recycle_bin_base',
  });
  addBox({
    name: 'recycle_bin_side_r',
    size: [0.065, 0.88, 0.6],
    pos: [-1.775, 1.59, -0.15],
    chamfer: 0.008,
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
  // Upper front fascia bearing the `リサイクル` badge (leaving lower front open as a real 3D recessed cavity!)
  addBox({
    name: 'recycle_bin_fascia',
    size: [0.46, 0.34, 0.055],
    pos: [-2.02, 1.84, 0.12],
    chamfer: 0.008,
    uvMode: 'front-z',
    matId: 'recycle_bin_label',
    attachment: 'anchor',
    supportParent: 'recycle_bin_side_l',
  });
  addBox({
    name: 'recycle_bin_top_hood',
    size: [0.58, 0.1, 0.62],
    pos: [-2.02, 2.05, -0.15],
    chamfer: 0.014,
    matId: 'foliage_moss_cushion',
    attachment: 'anchor',
    supportParent: 'recycle_bin_side_l',
  });
  // Discarded drink bottle inside the recessed lower bin cavity (matches hero-01 foreground bin!)
  addBox({
    name: 'recycle_bin_can_01',
    size: [0.075, 0.075, 0.18],
    pos: [-1.98, 1.224, -0.02],
    rot: [0.1, 0.35, 0.2],
    chamfer: 0.016,
    matId: 'vending_cabinet_white',
    attachment: 'rest',
    supportParent: 'recycle_bin_base',
  });

  // Two Overgrown Ruined Station Vending Machines right behind the recycling bin (Z = -1.45m and -2.78m)
  // Recessed +Z side cheek so the open 3D shelves & colorful bottles/cans read clearly in 3/4 hero perspective!
  const vendingZs = [-1.45, -2.78] as const;
  vendingZs.forEach((vz, vIdx) => {
    const vTag = `0${vIdx + 1}`;
    addBox({
      name: `vending_base_${vTag}`,
      size: [0.68, 0.68, 1.16],
      pos: [-2.06, 1.435, vz],
      chamfer: 0.012,
      matId: vIdx === 0 ? 'vending_lower_blue' : 'recycle_bin_body',
      attachment: 'rest',
      supportParent: 'platform_deck',
    });
    // Dark recessed interior backplate
    addBox({
      name: `vending_back_${vTag}`,
      size: [0.16, 1.18, 1.14],
      pos: [-2.32, 2.33, vz],
      chamfer: 0.01,
      matId: 'dark_cavity_interior',
      attachment: 'anchor',
      supportParent: `vending_base_${vTag}`,
    });
    // Open-sided corner posts on +Z so the 3 internal display shelves & bottles read clearly from hero camera!
    addBox({
      name: `vending_wall_f_${vTag}`,
      size: [0.14, 1.18, 0.09],
      pos: [-2.31, 2.33, vz + 0.53],
      chamfer: 0.008,
      matId: 'vending_cabinet_white',
      attachment: 'anchor',
      supportParent: `vending_base_${vTag}`,
    });
    addBox({
      name: `vending_mullion_f_${vTag}`,
      size: [0.085, 1.18, 0.085],
      pos: [-1.77, 2.33, vz + 0.53],
      chamfer: 0.006,
      matId: 'vending_cabinet_white',
      attachment: 'anchor',
      supportParent: `vending_base_${vTag}`,
    });
    addBox({
      name: `vending_wall_b_${vTag}`,
      size: [0.64, 1.18, 0.09],
      pos: [-2.06, 2.33, vz - 0.53],
      chamfer: 0.008,
      matId: 'vending_cabinet_white',
      attachment: 'anchor',
      supportParent: `vending_base_${vTag}`,
    });
    addBox({
      name: `vending_top_${vTag}`,
      size: [0.68, 0.12, 1.16],
      pos: [-2.06, 2.94, vz],
      chamfer: 0.012,
      matId: 'vending_cabinet_white',
      attachment: 'anchor',
      supportParent: `vending_wall_b_${vTag}`,
    });
    // Three internal horizontal product display shelves + colorful 3D drink cans visible in hero view!
    for (let s = 0; s < 3; s++) {
      const sy = 1.98 + s * 0.31;
      const shelfName = `vending_shelf_${vTag}_${s + 1}`;
      addBox({
        name: shelfName,
        size: [0.48, 0.034, 0.98],
        pos: [-2.03, sy, vz],
        chamfer: 0.004,
        matId: 'vending_cabinet_white',
        attachment: 'anchor',
        supportParent: `vending_back_${vTag}`,
      });
      for (let c = 0; c < 4; c++) {
        addBox({
          name: `vending_can_${vTag}_${s + 1}_${c + 1}`,
          size: [0.066, 0.135, 0.066],
          pos: [-1.88, sy + 0.08, vz - 0.36 + c * 0.24],
          chamfer: 0.012,
          matId: (c + s) % 3 === 0 ? 'vending_can_accent' : (c + s) % 3 === 1 ? 'vending_lower_blue' : 'tactile_yellow',
          attachment: 'rest',
          supportParent: shelfName,
        });
      }
    }
  });

  // Mid-platform weathered wooden bench & tilted timetable board further down the corridor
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
  // 26 concrete sleepers seated 8mm into track_ballast_bed (Y: -0.008 .. +0.144)
  for (let i = 0; i < 26; i++) {
    const sz = 5.6 - i * 1.4;
    addBox({
      name: `sleeper_${String(i + 1).padStart(2, '0')}`,
      size: [2.16, 0.152, 0.24],
      pos: [2.05, 0.068, sz],
      chamfer: 0.014,
      matId: 'sleeper_concrete',
      attachment: 'rest',
      supportParent: 'track_ballast_bed',
    });
  }

  // JR Narrow-Gauge Submerged Steel Rails: inner gap = 1.067m centered at X = +2.050m!
  // rail_inner_l: X in [1.4515, 1.5165], rail_inner_r: X in [2.5835, 2.6485] -> 2.5835 - 1.5165 = 1.0670m!
  // Y in [0.132, 0.277] -> 12mm anchored into sleepers (top 0.144m)
  addBox({
    name: 'rail_inner_l',
    size: [0.065, 0.145, 38.0],
    pos: [1.484, 0.2045, -12.0],
    chamfer: 0.008,
    matId: 'rail_steel',
    attachment: 'anchor',
    supportParent: 'sleeper_06',
  });
  addBox({
    name: 'rail_inner_r',
    size: [0.065, 0.145, 38.0],
    pos: [2.616, 0.2045, -12.0],
    chamfer: 0.008,
    matId: 'rail_steel',
    attachment: 'anchor',
    supportParent: 'sleeper_06',
  });

  // Yellow ATS Track Transponder Balise mounted between the submerged rails (hero-01, ref-02 & ref-04!)
  addBox({
    name: 'track_balise_yellow',
    size: [0.46, 0.085, 0.56],
    pos: [2.05, 0.172, -1.4],
    chamfer: 0.012,
    matId: 'track_balise_yellow',
    attachment: 'anchor',
    supportParent: 'sleeper_06',
  });

  // Clear Turquoise-Emerald Flooded Canal Water Surface (`attachment = "water-plane"`, Y = 0.34m)
  addMesh({
    name: 'flooded_canal_water',
    geometry: createWaterSheetGeometry(2.62, 43.0),
    matId: 'canal_water',
    pos: [2.14, 0.34, -13.5],
    attachment: 'water-plane',
    supportParent: 'platform_deck',
  });

  // Platform Safety Handrail Assembly along mid-platform right edge (Z in [-11.8, -6.8], X = +0.58m)
  // Matches the weathered safety barrier/posts standing mid-platform right in hero-01!
  const safetyPostZs = [-6.9, -9.3, -11.7] as const;
  safetyPostZs.forEach((pz, idx) => {
    addBox({
      name: `safety_post_0${idx + 1}`,
      size: [0.065, 1.105, 0.065],
      pos: [0.58, 1.6125, pz],
      chamfer: 0.008,
      matId: 'truss_steel',
      attachment: 'anchor',
      supportParent: 'platform_deck',
    });
  });

  // `safety_handrail_top`: max.y = 2.200m -> exact 1.100m above platform_deck (1.100m)!
  // Y in [2.140, 2.200] (25mm embed into safety_post tops at 2.165m)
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
  // Weathered tilted safety gate panel attached to safety_post_01 (matches tilted sign/gate silhouette in hero-01!)
  addBox({
    name: 'safety_gate_panel_tilted',
    size: [0.08, 0.42, 0.85],
    pos: [0.64, 1.96, -7.45],
    rot: [0.08, 0.05, -0.18],
    chamfer: 0.008,
    matId: 'vending_cabinet_white',
    attachment: 'anchor',
    supportParent: 'safety_post_01',
  });

  // ============================================================================
  // 6. LEFT TRACK & ABANDONED MOSS-DRAPED JR CHUO LINE TRAIN CAR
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
    matId: 'rail_steel',
    attachment: 'anchor',
    supportParent: 'sleeper_left_03',
  });
  addBox({
    name: 'rail_left_track_b',
    size: [0.065, 0.145, 32.0],
    pos: [-4.613, 0.202, -11.0],
    chamfer: 0.008,
    matId: 'rail_steel',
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

  // Abandoned JR Chuo Line Commuter Train Car (X = -5.18m, Z in [-4.2, -20.6])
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
  // Train chassis underframe: Y in [0.83, 1.16] (40mm embed into bogies)
  addBox({
    name: 'train_underframe',
    size: [2.84, 0.33, 16.4],
    pos: [-5.18, 0.995, -12.4],
    chamfer: 0.02,
    matId: 'dark_cavity_interior',
    attachment: 'anchor',
    supportParent: 'train_bogie_front',
  });
  // Front coupler / cowcatcher skirt (40mm anchored into train_underframe front -4.20)
  addBox({
    name: 'train_front_skirt',
    size: [2.56, 0.36, 0.38],
    pos: [-5.18, 0.88, -4.05],
    chamfer: 0.018,
    matId: 'train_body_silver',
    attachment: 'anchor',
    supportParent: 'train_underframe',
  });
  // Lower stainless body shell: Y in [1.12, 2.15] (40mm embed into underframe)
  addBox({
    name: 'train_lower_body',
    size: [2.88, 1.03, 16.4],
    pos: [-5.18, 1.635, -12.4],
    chamfer: 0.024,
    matId: 'train_body_silver',
    attachment: 'anchor',
    supportParent: 'train_underframe',
  });
  // Weathered lower cab trim & Chuo side belt stripe (authentic mottled ruin look matching hero-01!)
  addBox({
    name: 'train_orange_stripe_front',
    size: [2.74, 0.14, 0.04],
    pos: [-5.18, 1.98, -4.198],
    chamfer: 0.005,
    matId: 'train_roof_slate',
    attachment: 'anchor',
    supportParent: 'train_lower_body',
  });
  addBox({
    name: 'train_orange_stripe_side',
    size: [0.04, 0.24, 16.1],
    pos: [-3.738, 1.88, -12.4],
    chamfer: 0.005,
    matId: 'train_stripe_orange',
    attachment: 'anchor',
    supportParent: 'train_lower_body',
  });

  // Recessed dark glazed cab & passenger window core (inset by 120mm so exterior mullions frame real 3D window depth!)
  // X in [-6.48, -3.88] (width 2.60), Y in [2.11, 3.12], Z in [-20.46, -4.34] (length 16.12)
  addBox({
    name: 'train_window_core',
    size: [2.6, 1.01, 16.12],
    pos: [-5.18, 2.615, -12.4],
    chamfer: 0.018,
    matId: 'train_cab_dark',
    attachment: 'anchor',
    supportParent: 'train_lower_body',
  });
  // Real 3D 4-pillar cab front windshield mullions standing proud at Z = -4.28m (matches 3-pane cab window in hero-01!)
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
  // Platform-facing (+X) side window mullions
  for (let w = 0; w < 6; w++) {
    addBox({
      name: `train_side_mullion_0${w + 1}`,
      size: [0.16, 1.02, 0.22],
      pos: [-3.83, 2.615, -5.8 - w * 2.5],
      chamfer: 0.01,
      matId: 'train_body_silver',
      attachment: 'anchor',
      supportParent: 'train_lower_body',
    });
  }
  // Upper train roof header & arched roof crown: Y in [3.08, 3.60]
  addBox({
    name: 'train_roof_shell',
    size: [2.88, 0.52, 16.44],
    pos: [-5.18, 3.34, -12.4],
    chamfer: 0.08,
    matId: 'train_roof_slate',
    attachment: 'anchor',
    supportParent: 'train_window_core',
  });
  // Rooftop HVAC units
  addBox({
    name: 'train_ac_pod_01',
    size: [1.65, 0.26, 2.45],
    pos: [-5.18, 3.71, -7.4],
    chamfer: 0.03,
    matId: 'vending_cabinet_white',
    attachment: 'anchor',
    supportParent: 'train_roof_shell',
  });
  addBox({
    name: 'train_ac_pod_02',
    size: [1.65, 0.26, 2.45],
    pos: [-5.18, 3.71, -14.8],
    chamfer: 0.03,
    matId: 'vending_cabinet_white',
    attachment: 'anchor',
    supportParent: 'train_roof_shell',
  });
  // Lush moss cushion crowning the train cab brow (clear of train_ac_pod_01 at Z <= -6.175, 45mm embed into roof 3.60)
  addBox({
    name: 'train_roof_moss_brow',
    size: [2.72, 0.13, 1.85],
    pos: [-5.18, 3.62, -5.12],
    chamfer: 0.032,
    matId: 'foliage_moss_cushion',
    attachment: 'anchor',
    supportParent: 'train_roof_shell',
  });

  // Opposite left viaduct retaining parapet & cross-platform canopy (visible on left of hero-01 & ref-03!)
  addBox({
    name: 'left_viaduct_wall',
    size: [0.42, 2.6, 44.0],
    pos: [-7.85, 1.255, -14.0],
    chamfer: 0.022,
    matId: 'retaining_wall_concrete',
    attachment: 'anchor',
    supportParent: 'track_ballast_bed',
  });
  for (let c = 0; c < 4; c++) {
    const cz = 1.5 - c * 7.5;
    addBox({
      name: `left_opp_col_0${c + 1}`,
      size: [0.38, 2.65, 0.38],
      pos: [-7.85, 3.84, cz],
      chamfer: 0.018,
      matId: 'pillar_concrete',
      attachment: 'anchor',
      supportParent: 'left_viaduct_wall',
    });
  }
  addBox({
    name: 'left_opp_canopy_beam',
    size: [1.85, 0.24, 28.0],
    pos: [-7.45, 5.24, -10.0],
    chamfer: 0.02,
    matId: 'pillar_concrete',
    attachment: 'anchor',
    supportParent: 'left_opp_col_01',
  });

  // ============================================================================
  // 7. RIGHT EMBANKMENT HERO LEANING GNARLED TREE, SHRUBBERY HEDGE & CATENARY WIRES
  // ============================================================================
  // Hero Gnarled Deciduous Tree rooted at (3.95, 1.33, -5.3), leaning dramatically over the flooded canal!
  const addLimbSegment = (
    name: string,
    p0: [number, number, number],
    p1: [number, number, number],
    r0: number,
    r1: number,
    parentName: string,
    seed: number,
  ): THREE.Mesh => {
    const len = Math.hypot(p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]);
    const geom = createTaperedCylPrismGeometry({
      radiusBottom: r0,
      radiusTop: r1,
      length: len,
      radialSegments: 10,
      heightSegments: 3,
      barkFluteAmp: 0.08,
      seed,
    });
    const m = addMesh({
      name,
      geometry: geom,
      matId: 'tree_bark',
      attachment: 'anchor',
      supportParent: parentName,
    });
    orientMeshBetweenPoints(m, p0, p1);
    return m;
  };

  // Root collar anchored 50mm into right_embankment_earth, right beside the canal parapet (hero-01 leaning tree!)
  addBox({
    name: 'hero_tree_root_collar',
    size: [0.78, 0.28, 0.78],
    pos: [4.08, 1.425, -6.65],
    chamfer: 0.07,
    matId: 'tree_bark',
    attachment: 'anchor',
    supportParent: 'right_embankment_earth',
  });

  // Seamless Y-forked gnarled tree trunk: lower trunk -> sculpted fork knuckle -> twin spreading limbs (ZERO air gaps!)
  addLimbSegment('hero_tree_trunk_01', [4.02, 1.64, -6.65], [3.38, 2.9, -6.52], 0.28, 0.23, 'hero_tree_root_collar', 41);
  addBox({
    name: 'hero_tree_fork_knuckle',
    size: [0.5, 0.3, 0.48],
    pos: [3.31, 3.05, -6.5],
    rot: [0.05, 0.12, 0.32],
    chamfer: 0.07,
    matId: 'tree_bark',
    attachment: 'anchor',
    supportParent: 'hero_tree_trunk_01',
  });
  addLimbSegment('hero_tree_trunk_02', [3.15, 3.21, -6.48], [2.42, 4.38, -6.38], 0.2, 0.16, 'hero_tree_fork_knuckle', 42);
  addLimbSegment('hero_tree_trunk_03', [2.44, 4.34, -6.38], [1.72, 5.42, -6.28], 0.15, 0.115, 'hero_tree_trunk_02', 43);

  // Forked primary branches socketed seamlessly into the fork knuckle & upper limbs (~50mm embed!)
  addLimbSegment('hero_tree_branch_fore', [2.36, 4.44, -6.22], [1.98, 5.14, -4.96], 0.12, 0.085, 'hero_tree_trunk_02', 44);
  addLimbSegment('hero_tree_branch_right', [3.55, 3.25, -6.42], [4.38, 4.48, -5.58], 0.135, 0.095, 'hero_tree_fork_knuckle', 45);
  addLimbSegment('hero_tree_branch_back', [1.86, 5.22, -6.46], [2.14, 5.88, -7.88], 0.11, 0.08, 'hero_tree_trunk_03', 46);

  // Sculpted Ghibli Cel Core Canopy Lobes + Surface-Mounted Ragged 3D Leaf Bouquets (`penM in [0.02, 0.22]m`)!
  const heroCanopySpecs: ReadonlyArray<{
    name: string;
    pos: [number, number, number];
    radii: [number, number, number];
    parent: string;
    mat: KoenjiSemanticMaterialId;
    seed: number;
  }> = [
    {
      name: 'hero_canopy_crown_main',
      pos: [0.91, 6.13, -6.22],
      radii: [0.96, 0.68, 0.92],
      parent: 'hero_tree_trunk_03',
      mat: 'foliage_canopy_bright',
      seed: 201,
    },
    {
      name: 'hero_canopy_crown_fore',
      pos: [1.94, 5.8, -4.46],
      radii: [0.92, 0.66, 0.72],
      parent: 'hero_tree_branch_fore',
      mat: 'foliage_canopy_bright',
      seed: 202,
    },
    {
      name: 'hero_canopy_crown_right',
      pos: [4.56, 5.12, -5.42],
      radii: [0.96, 0.7, 0.9],
      parent: 'hero_tree_branch_right',
      mat: 'foliage_canopy_mid',
      seed: 203,
    },
    {
      name: 'hero_canopy_crown_back',
      pos: [2.22, 6.56, -8.46],
      radii: [0.96, 0.7, 0.88],
      parent: 'hero_tree_branch_back',
      mat: 'foliage_canopy_mid',
      seed: 204,
    },
  ];
  for (const c of heroCanopySpecs) {
    const coreGeom = createGhibliCanopyLobeGeometry({
      rx: c.radii[0],
      ry: c.radii[1],
      rz: c.radii[2],
      detail: 2,
      puffAmp: 0.14,
      seed: c.seed,
    });
    addMesh({
      name: c.name,
      geometry: coreGeom,
      matId: c.mat,
      pos: c.pos,
      attachment: 'anchor',
      supportParent: c.parent,
    });

    // Camera-facing (+Z) finely-detailed leafy fringe bouquet seated by exact bounding-box 100mm surface embed!
    const cloakGeom = create3DLeafBouquetGeometry({
      rx: c.radii[0] * 1.18,
      ry: c.radii[1] * 1.18,
      rz: 0.38,
      leafCount: 74,
      leafSize: 0.27,
      seed: c.seed + 700,
    });
    const coreMaxZ = coreGeom.boundingBox ? coreGeom.boundingBox.max.z : c.radii[2];
    const cloakMinZ = cloakGeom.boundingBox ? cloakGeom.boundingBox.min.z : -0.5;
    addMesh({
      name: `${c.name}_leaf_cloak`,
      geometry: cloakGeom,
      matId: c.mat,
      pos: [c.pos[0] - 0.08, c.pos[1] + 0.04, c.pos[2] + coreMaxZ - cloakMinZ - 0.1],
      attachment: 'foliage-card',
      supportParent: c.name,
    });
  }

  // Additional lower overhanging leafy bough bouquets filling the upper-right sky & canal overhang with fine Ghibli leaves!
  addMesh({
    name: 'hero_bough_bouquet_canal_01',
    geometry: create3DLeafBouquetGeometry({ rx: 1.25, ry: 0.78, rz: 0.38, leafCount: 72, leafSize: 0.26, seed: 911 }),
    matId: 'foliage_canopy_bright',
    pos: [1.55, 5.38, -3.55],
    attachment: 'foliage-card',
    supportParent: 'hero_canopy_crown_fore',
  });
  addMesh({
    name: 'hero_bough_bouquet_canal_02',
    geometry: create3DLeafBouquetGeometry({ rx: 0.38, ry: 0.95, rz: 0.95, leafCount: 70, leafSize: 0.26, seed: 912 }),
    matId: 'foliage_canopy_mid',
    pos: [2.42, 4.15, -6.22],
    attachment: 'foliage-card',
    supportParent: 'hero_tree_trunk_02',
  });
  addMesh({
    name: 'hero_bough_bouquet_upper_right',
    geometry: create3DLeafBouquetGeometry({ rx: 1.35, ry: 0.42, rz: 1.15, leafCount: 76, leafSize: 0.28, seed: 913 }),
    matId: 'foliage_canopy_bright',
    pos: [4.25, 6.02, -5.25],
    attachment: 'foliage-card',
    supportParent: 'hero_canopy_crown_right',
  });
  // Foreground upper-right overhanging tree bough framing Bay 1-2 sky corner (matches hero-01 top-right canopy!)
  addMesh({
    name: 'fore_upper_right_bough_01',
    geometry: create3DLeafBouquetGeometry({ rx: 1.55, ry: 0.95, rz: 1.55, leafCount: 84, leafSize: 0.28, seed: 918 }),
    matId: 'foliage_canopy_bright',
    pos: [2.35, 5.15, -2.15],
    attachment: 'foliage-card',
    supportParent: 'canopy_beam_02',
  });

  // Secondary background leaning tree along right embankment (centered in Bay 3-4 at Z = -13.35m!)
  addBox({
    name: 'mid_tree_root_02',
    size: [0.72, 0.26, 0.72],
    pos: [4.22, 1.415, -13.35],
    chamfer: 0.06,
    matId: 'tree_bark',
    attachment: 'anchor',
    supportParent: 'right_embankment_earth',
  });
  addLimbSegment('mid_tree_trunk_02', [4.18, 1.59, -13.35], [2.98, 4.78, -13.2], 0.23, 0.15, 'mid_tree_root_02', 51);
  const midCanopyGeom = createGhibliCanopyLobeGeometry({ rx: 1.42, ry: 0.88, rz: 1.35, detail: 2, puffAmp: 0.14, seed: 215 });
  addMesh({
    name: 'mid_tree_canopy_02',
    geometry: midCanopyGeom,
    matId: 'foliage_canopy_mid',
    pos: [2.82, 5.58, -13.18],
    attachment: 'anchor',
    supportParent: 'mid_tree_trunk_02',
  });
  const midCloakGeom = create3DLeafBouquetGeometry({ rx: 1.65, ry: 1.05, rz: 0.45, leafCount: 48, leafSize: 0.42, seed: 925 });
  const midCoreMaxZ = midCanopyGeom.boundingBox ? midCanopyGeom.boundingBox.max.z : 1.35;
  const midCloakMinZ = midCloakGeom.boundingBox ? midCloakGeom.boundingBox.min.z : -0.6;
  addMesh({
    name: 'mid_tree_canopy_02_leaf_cloak',
    geometry: midCloakGeom,
    matId: 'foliage_canopy_mid',
    pos: [2.72, 5.58, -13.18 + midCoreMaxZ - midCloakMinZ - 0.1],
    attachment: 'foliage-card',
    supportParent: 'mid_tree_canopy_02',
  });

  // Dense Sunlit Shrubbery Hedge along the right embankment (`hero-01` continuous leafy green wall on the right!)
  const hedgeSpecs: ReadonlyArray<[number, number, number, number, number]> = [
    // [x, z, rx, ry, rz]
    [4.95, 3.6, 1.02, 1.05, 1.25],
    [4.88, 0.5, 1.0, 1.12, 1.25],
    [5.05, -2.6, 1.05, 1.18, 1.25],
    [5.85, -8.5, 1.08, 1.15, 1.25],
    [5.85, -11.9, 1.06, 1.12, 1.22],
    [5.25, -18.6, 1.12, 1.15, 1.4],
    [5.25, -22.5, 1.1, 1.12, 1.4],
  ];
  hedgeSpecs.forEach(([hx, hz, rx, ry, rz], idx) => {
    const bName = `right_hedge_bush_${String(idx + 1).padStart(2, '0')}`;
    const bushGeom = createGhibliCanopyLobeGeometry({
      rx,
      ry,
      rz,
      detail: 2,
      puffAmp: 0.14,
      seed: 300 + idx * 13,
    });
    const localMinY = bushGeom.boundingBox ? bushGeom.boundingBox.min.y : -ry;
    const by = 1.335 - localMinY - 0.045; // Exact 45.0 mm structural embed on every seed!
    addMesh({
      name: bName,
      geometry: bushGeom,
      matId: idx % 2 === 0 ? 'foliage_bush_hedge' : 'foliage_canopy_bright',
      pos: [hx, by, hz],
      attachment: 'anchor',
      supportParent: 'right_embankment_earth',
    });

    // Canal-facing (-X) continuous fine-leaf 3D bouquet wall seated on the front flank of each bush!
    addMesh({
      name: `${bName}_leaf_cloak`,
      geometry: create3DLeafBouquetGeometry({
        rx: 0.38,
        ry: ry * 1.28,
        rz: rz * 1.52,
        leafCount: 78,
        leafSize: 0.25,
        seed: 1300 + idx * 17,
      }),
      matId: idx % 2 === 0 ? 'foliage_canopy_bright' : 'foliage_bush_hedge',
      pos: [hx - rx - 0.16, by + 0.08, hz],
      attachment: 'foliage-card',
      supportParent: bName,
    });
  });

  // Extra bridge leaf-bouquet shrubs seated cleanly on top of right_embankment_earth (`topY = 1.335`) & train/viaduct!
  addMesh({
    name: 'right_hedge_bridge_behind_tree',
    geometry: create3DLeafBouquetGeometry({ rx: 1.25, ry: 1.15, rz: 1.85, leafCount: 82, leafSize: 0.26, seed: 1391 }),
    matId: 'foliage_bush_hedge',
    pos: [5.15, 2.28, -5.55],
    attachment: 'foliage-card',
    supportParent: 'right_embankment_earth',
  });
  addMesh({
    name: 'train_roof_foliage_bouquet_01',
    geometry: create3DLeafBouquetGeometry({ rx: 1.35, ry: 0.42, rz: 1.25, leafCount: 40, leafSize: 0.26, seed: 1401 }),
    matId: 'foliage_ivy_bright',
    pos: [-5.18, 3.74, -4.95],
    attachment: 'foliage-card',
    supportParent: 'train_roof_moss_brow',
  });
  addMesh({
    name: 'left_viaduct_foliage_bouquet_01',
    geometry: create3DLeafBouquetGeometry({ rx: 1.15, ry: 1.35, rz: 2.8, leafCount: 54, leafSize: 0.38, seed: 1402 }),
    matId: 'foliage_canopy_mid',
    pos: [-7.25, 3.35, -2.5],
    attachment: 'foliage-card',
    supportParent: 'left_viaduct_wall',
  });
  addMesh({
    name: 'left_viaduct_foliage_bouquet_02',
    geometry: create3DLeafBouquetGeometry({ rx: 1.15, ry: 1.35, rz: 3.2, leafCount: 54, leafSize: 0.38, seed: 1403 }),
    matId: 'foliage_bush_hedge',
    pos: [-7.25, 3.45, -10.5],
    attachment: 'foliage-card',
    supportParent: 'left_viaduct_wall',
  });

  // Catenary cantilever cross-arms & sagging overhead catenary wires along the right canal!
  for (let b = 0; b < 3; b++) {
    const z0 = bayZs[b * 2]; // 2.9, -10.1, -23.1
    const mastName = `truss_mast_r_0${b * 2 + 1}`;
    // Horizontal catenary arm jutting left over the canal track at Y = 4.22m
    addBox({
      name: `catenary_arm_r_0${b + 1}`,
      size: [1.75, 0.075, 0.075],
      pos: [2.58, 4.22, z0],
      chamfer: 0.008,
      matId: 'truss_steel',
      attachment: 'anchor',
      supportParent: mastName,
    });
  }
  // Sweeping upper-right catenary power lines (hero-01 top-right corner sky wires!)
  addBox({
    name: 'catenary_mast_ext_01',
    size: [0.16, 1.55, 0.16],
    pos: [3.55, 5.86, 2.9],
    chamfer: 0.012,
    matId: 'truss_steel',
    attachment: 'anchor',
    supportParent: 'truss_mast_r_01',
  });
  addBox({
    name: 'catenary_mast_ext_02',
    size: [0.16, 1.55, 0.16],
    pos: [3.55, 5.86, -3.6],
    chamfer: 0.012,
    matId: 'truss_steel',
    attachment: 'anchor',
    supportParent: 'truss_mast_r_02',
  });
  addLimbSegment('catenary_sky_wire_01', [4.8, 6.45, 7.2], [3.55, 6.32, 2.86], 0.014, 0.014, 'catenary_mast_ext_01', 91);
  addLimbSegment('catenary_sky_wire_02', [4.8, 6.08, 7.2], [3.55, 5.96, 2.86], 0.014, 0.014, 'catenary_mast_ext_01', 92);
  addLimbSegment('catenary_sky_wire_03', [3.55, 6.32, 2.94], [3.55, 6.18, -3.64], 0.014, 0.014, 'catenary_mast_ext_01', 93);
  addLimbSegment('catenary_contact_wire_01', [2.05, 4.21, 2.94], [2.05, 4.19, -10.14], 0.014, 0.014, 'catenary_arm_r_01', 94);

  // ============================================================================
  // 8. LUSH FOREGROUND/MIDGROUND 3D OVERGROWTH (IVY SPRAYS, GRASS TUFTS, REEDS, LILY PADS)
  // ============================================================================
  // Climbing & hanging 3D ivy sprays wrapping foreground left column (`canopy_col_01`), hanging sign, vending machines & trusses!
  const ivySprays: ReadonlyArray<{
    name: string;
    pos: [number, number, number];
    span: [number, number, number];
    leafSize: number;
    count: number;
    parent: string;
    seed: number;
  }> = [
    // Bottom-left foreground ivy climbing canopy_col_01 right below vertical `こうえんじ` sign!
    {
      name: 'ivy_fore_pillar_lower',
      pos: [-2.64, 1.68, 3.1],
      span: [0.56, 1.12, 0.36],
      leafSize: 0.145,
      count: 32,
      parent: 'canopy_col_01',
      seed: 401,
    },
    {
      name: 'ivy_fore_pillar_upper',
      pos: [-2.65, 3.45, 3.08],
      span: [0.42, 0.72, 0.32],
      leafSize: 0.11,
      count: 14,
      parent: 'col_hazard_cap_01',
      seed: 402,
    },
    // Ivy draping over the tilted `JC 07 高円寺` hanging station sign (updated to Z ~ 2.07m)!
    {
      name: 'ivy_hanging_sign_left',
      pos: [-2.42, 3.74, 2.24],
      span: [0.48, 0.62, 0.26],
      leafSize: 0.11,
      count: 18,
      parent: 'station_sign_hanging_hero',
      seed: 403,
    },
    {
      name: 'ivy_hanging_sign_mid',
      pos: [-1.92, 3.62, 2.22],
      span: [0.36, 0.42, 0.16],
      leafSize: 0.095,
      count: 14,
      parent: 'station_sign_hanging_hero',
      seed: 404,
    },
    // Ivy cascading over the ruined vending machines
    {
      name: 'ivy_vending_cascade_01',
      pos: [-1.82, 2.72, -1.35],
      span: [0.34, 0.68, 0.44],
      leafSize: 0.1,
      count: 15,
      parent: 'vending_top_01',
      seed: 405,
    },
    // Hanging tree vine curtains over the flooded canal from the hero leaning tree!
    {
      name: 'ivy_hero_tree_drape_01',
      pos: [2.22, 4.82, -4.48],
      span: [0.85, 1.25, 0.75],
      leafSize: 0.13,
      count: 24,
      parent: 'hero_canopy_crown_fore',
      seed: 406,
    },
    {
      name: 'ivy_hero_tree_drape_02',
      pos: [1.35, 5.35, -6.32],
      span: [0.85, 1.5, 0.85],
      leafSize: 0.13,
      count: 24,
      parent: 'hero_canopy_crown_main',
      seed: 407,
    },
    // Overhead cable tray trailing vine sprays
    {
      name: 'ivy_cable_tray_01',
      pos: [-1.52, 4.18, -1.2],
      span: [0.42, 0.65, 0.52],
      leafSize: 0.1,
      count: 14,
      parent: 'cable_tray_rail_l_b1',
      seed: 408,
    },
  ];
  for (const iv of ivySprays) {
    addMesh({
      name: iv.name,
      geometry: create3DIvySprayGeometry({
        leafCount: iv.count,
        spanX: iv.span[0],
        dropY: iv.span[1],
        spanZ: iv.span[2],
        leafSize: iv.leafSize,
        seed: iv.seed,
      }),
      matId: 'foliage_ivy_bright',
      pos: iv.pos,
      attachment: 'foliage-card',
      supportParent: iv.parent,
    });
  }

  // Mossy green carpet pads broken organically across left & right platform slabs (no rigid ruler-straight stripes!)
  const mossPads: ReadonlyArray<[string, [number, number, number], [number, number, number]]> = [
    ['platform_moss_pad_l1', [1.18, 0.022, 3.4], [-2.25, 1.106, 3.1]],
    ['platform_moss_pad_l2', [0.95, 0.022, 3.2], [-2.38, 1.106, -0.8]],
    ['platform_moss_pad_l3', [1.1, 0.022, 4.6], [-2.3, 1.106, -5.8]],
    ['platform_moss_pad_c1', [0.52, 0.018, 1.2], [-1.35, 1.104, 3.4]],
    ['platform_moss_pad_r1', [0.54, 0.022, 4.5], [0.52, 1.106, 2.6]],
    ['platform_moss_pad_r2', [0.48, 0.022, 5.2], [0.55, 1.106, -2.8]],
    ['platform_moss_pad_r3', [0.52, 0.022, 6.4], [0.52, 1.106, -9.4]],
  ];
  for (const [mName, mSize, mPos] of mossPads) {
    addBox({
      name: mName,
      size: mSize,
      pos: mPos,
      chamfer: 0.005,
      matId: 'foliage_moss_cushion',
      attachment: 'rest',
      supportParent: 'platform_deck',
    });
  }

  // Close-foreground broad-leaf fern/hosta rosettes framing the bottom-left, bottom-right & wet walkway edges (hero-01!)
  const fernSpots: ReadonlyArray<[string, number, number, number, number, number, string]> = [
    ['fern_fore_corner_l1', -2.42, 1.105, 3.35, 0.56, 0.44, 'platform_deck'],
    ['fern_fore_corner_l2', -2.02, 1.105, 2.85, 0.46, 0.36, 'platform_deck'],
    ['fern_fore_bin_base', -1.72, 1.105, 0.55, 0.38, 0.28, 'platform_deck'],
    ['fern_fore_corner_r1', 0.36, 1.105, 3.45, 0.52, 0.4, 'platform_deck'],
    ['fern_fore_tactile_r2', -0.02, 1.105, 2.35, 0.4, 0.3, 'platform_deck'],
    ['fern_mid_tactile_r3', 0.34, 1.105, 0.95, 0.42, 0.32, 'platform_deck'],
    ['fern_mid_tactile_r4', 0.12, 1.105, -1.35, 0.38, 0.28, 'platform_deck'],
    ['fern_mid_tactile_r5', 0.38, 1.105, -3.45, 0.44, 0.32, 'platform_deck'],
  ];
  fernSpots.forEach(([fName, fx, fy, fz, fSpread, fH, fParent], idx) => {
    addMesh({
      name: fName,
      geometry: create3DFernRosetteGeometry({
        frondCount: 10,
        spread: fSpread,
        height: fH,
        seed: 1600 + idx * 23,
      }),
      matId: idx % 2 === 0 ? 'foliage_ivy_bright' : 'foliage_grass_reed',
      pos: [fx, fy, fz],
      attachment: 'foliage-card',
      supportParent: fParent,
    });
  });

  // 3D Opaque Polygonal Grass & Fern Clumps along platform edges and right canal reeds!
  const grassSpots: ReadonlyArray<[string, number, number, number, number, number, string]> = [
    ['grass_fore_left_01', -2.35, 1.1, 3.8, 0.44, 15, 'platform_deck'],
    ['grass_fore_left_02', -1.82, 1.1, 2.7, 0.36, 13, 'platform_deck'],
    ['grass_fore_left_03', -2.15, 1.1, 1.3, 0.34, 12, 'platform_deck'],
    ['grass_tactile_r_01', 0.38, 1.1, 3.6, 0.38, 14, 'platform_deck'],
    ['grass_tactile_r_02', 0.02, 1.1, 2.1, 0.32, 12, 'platform_deck'],
    ['grass_tactile_r_03', 0.42, 1.1, 0.4, 0.42, 14, 'platform_deck'],
    ['grass_tactile_r_04', 0.25, 1.1, -1.9, 0.38, 13, 'platform_deck'],
    ['grass_tactile_r_05', 0.44, 1.1, -4.4, 0.4, 13, 'platform_deck'],
    ['grass_tactile_r_06', -0.05, 1.1, -6.2, 0.34, 11, 'platform_deck'],
    // Emergent aquatic reed clumps rooted on canal sleepers & right retaining wall base!
    ['canal_reeds_r_01', 3.22, 0.0, 2.8, 0.78, 16, 'track_ballast_bed'],
    ['canal_reeds_r_02', 3.18, 0.0, 0.2, 0.82, 16, 'track_ballast_bed'],
    ['canal_reeds_r_03', 3.2, 0.0, -2.8, 0.76, 15, 'track_ballast_bed'],
    ['canal_reeds_r_04', 3.15, 0.0, -6.6, 0.74, 14, 'track_ballast_bed'],
    ['canal_reeds_l_01', 1.02, 0.0, 1.8, 0.62, 13, 'track_ballast_bed'],
    ['canal_reeds_l_02', 1.05, 0.0, -3.2, 0.64, 13, 'track_ballast_bed'],
  ];
  grassSpots.forEach(([gName, gx, gy, gz, gh, blades, parent], idx) => {
    addMesh({
      name: gName,
      geometry: create3DGrassClumpGeometry({
        bladeCount: blades,
        radius: 0.2,
        height: gh,
        bladeWidth: 0.042,
        splay: 0.24,
        seed: 500 + idx * 19,
      }),
      matId: 'foliage_grass_reed',
      pos: [gx, gy, gz],
      attachment: 'foliage-card',
      supportParent: parent,
    });
  });

  // Floating Notched Green Lily Pads along the right flooded canal (touching platform_deck wall at X=+0.85m!)
  const lilyClusters: ReadonlyArray<{ name: string; zCenter: number }> = [
    { name: 'canal_lily_pads_fore', zCenter: 2.8 },
    { name: 'canal_lily_pads_mid1', zCenter: 0.0 },
    { name: 'canal_lily_pads_mid2', zCenter: -2.8 },
    { name: 'canal_lily_pads_far', zCenter: -7.0 },
  ];
  lilyClusters.forEach((lc, idx) => {
    addMesh({
      name: lc.name,
      geometry: createLilyPadClusterGeometry({
        pads: [
          { dx: -1.08, dz: -0.35, radius: 0.14, notchAngle: 0.8 + idx },
          { dx: -0.52, dz: -0.45, radius: 0.13, notchAngle: 0.4 + idx },
          { dx: -0.25, dz: 0.18, radius: 0.15, notchAngle: 2.1 + idx },
          { dx: 0.35, dz: -0.22, radius: 0.14, notchAngle: 3.7 + idx },
          { dx: 0.68, dz: 0.35, radius: 0.12, notchAngle: 1.2 + idx },
          { dx: 0.95, dz: -0.55, radius: 0.16, notchAngle: 4.8 + idx },
        ],
      }),
      matId: 'lily_pad_green',
      pos: [2.05, 0.345, lc.zCenter],
      attachment: 'foliage-card',
      supportParent: 'platform_deck',
    });
  });

  // ============================================================================
  // 9. DISTANT MISTY BUILDING & STATION OVERPASS CLOSING THE FAR HORIZON
  // ============================================================================
  // Pale hazy city apartment block peeking subtly above the far-right hedge horizon (hero-01 upper-right edge!)
  addBox({
    name: 'distant_city_building_r',
    size: [3.2, 6.8, 7.2],
    pos: [12.1, 4.68, -21.5],
    chamfer: 0.04,
    matId: 'distant_haze_structure',
    attachment: 'anchor',
    supportParent: 'right_embankment_earth',
  });

  // Distant station concourse bridge & misty horizon foliage closing the -Z vanishing point cleanly without open void!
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
    size: [0.65, 3.48, 0.65],
    pos: [3.55, 3.16, -36.5],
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
    matId: 'distant_haze_structure',
    attachment: 'anchor',
    supportParent: 'distant_overpass_pier_l',
  });
  // Distant station end-concourse stairs & glazed concourse facade closing the -Z corridor horizon cleanly (zero snowball spheres!)
  addBox({
    name: 'distant_concourse_stair_core',
    size: [3.2, 2.75, 1.8],
    pos: [-1.15, 2.43, -36.5],
    chamfer: 0.03,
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
  const horizonTreeR = createGhibliCanopyLobeGeometry({ rx: 1.85, ry: 1.55, rz: 1.2, detail: 2, puffAmp: 0.14, seed: 1912 });
  const hMinYR = horizonTreeR.boundingBox ? horizonTreeR.boundingBox.min.y : -1.55;
  addMesh({
    name: 'distant_horizon_treeline_r',
    geometry: horizonTreeR,
    matId: 'foliage_canopy_mid',
    pos: [5.85, 1.335 - hMinYR - 0.045, -36.6],
    attachment: 'anchor',
    supportParent: 'right_embankment_earth',
  });

  root.updateMatrixWorld(true);
  return root;
}

export default buildLawScene;
