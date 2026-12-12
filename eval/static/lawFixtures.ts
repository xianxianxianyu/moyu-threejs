import * as THREE from 'three';
import { createChamferBoxGeometry } from './geometryMath';
import type { AttachmentKind, DatumSpec } from './types';

export interface LawFixtureCase {
  readonly id: string;
  readonly expectPass: boolean;
  readonly expectedRule?: string;
  readonly expectedMesh?: string;
  readonly expectedOwner?: 'GEOMETRY' | 'LAYOUT' | 'MATERIAL' | 'LIGHT';
  readonly datum: DatumSpec;
  readonly build: () => THREE.Group;
}

export function createStationBayDatum(sceneId = 'calibration-jr-station-bay', lens: 'photoreal' | 'anime' = 'photoreal'): DatumSpec {
  return {
    sceneId,
    title: 'JR Chuo Line Mini Station Bay Calibration Datum',
    lens,
    units: 'meters',
    heroReference: 'refs/hero.png',
    references: ['refs/hero.png'],
    sun: {
      azimuthDeg: 132,
      elevationDeg: 32,
    },
    cameras: {
      hero: {
        pos: [2.85, 2.55, 6.4],
        target: [-1.45, 2.05, -1.5],
        fov: 46,
        near: 0.2,
        far: 120,
      },
      oblique_45: {
        pos: [7.8, 7.6, 8.8],
        target: [-0.8, 1.8, 0.0],
        fov: 44,
        near: 0.2,
        far: 160,
      },
      ortho_top: {
        pos: [-0.4, 18.0, 0.0],
        target: [-0.4, 0.0, 0.0],
        orthoHalfHeight: 7.4,
        near: 0.5,
        far: 60,
      },
    },
    gauges: {
      rail_gauge: {
        measure: 'inner-gap-x',
        targets: ['rail_inner_l', 'rail_inner_r'],
        bandM: [1.046, 1.088],
        nominalM: 1.067,
      },
      platform_height: {
        measure: 'top-offset-y',
        targets: ['platform_deck', 'track_ballast_bed'],
        bandM: [1.05, 1.15],
        nominalM: 1.1,
      },
      safety_rail_height: {
        measure: 'top-offset-y',
        targets: ['safety_handrail_top', 'platform_deck'],
        bandM: [1.05, 1.15],
        nominalM: 1.1,
      },
      tactile_tile_width: {
        measure: 'min-span-xz',
        targets: ['tactile_strip'],
        bandM: [0.285, 0.315],
        nominalM: 0.3,
      },
      canopy_clearance: {
        measure: 'vertical-clearance',
        targets: ['canopy_beam_01', 'platform_deck'],
        bandM: [3.0, 3.8],
        nominalM: 3.36,
      },
      column_bay_spacing: {
        measure: 'center-dist-xz',
        targets: ['canopy_col_01', 'canopy_col_02'],
        bandM: [5.5, 7.5],
        nominalM: 6.2,
      },
    },
  };
}

function addSolidPart(
  parent: THREE.Object3D,
  spec: {
    name: string;
    size: [number, number, number];
    pos: [number, number, number];
    chamfer?: number;
    attachment: AttachmentKind;
    supportParent?: string;
    colorHex?: number;
    roughness?: number;
    metalness?: number;
  },
): THREE.Mesh {
  const geom = createChamferBoxGeometry(spec.size[0], spec.size[1], spec.size[2], spec.chamfer ?? 0.015);
  const mat = new THREE.MeshStandardMaterial({
    name: `mat_${spec.name}`,
    color: spec.colorHex ?? 0x9c9a95,
    roughness: spec.roughness ?? 0.72,
    metalness: spec.metalness ?? 0.0,
  });
  const mesh = new THREE.Mesh(geom, mat);
  mesh.name = spec.name;
  mesh.position.set(spec.pos[0], spec.pos[1], spec.pos[2]);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  mesh.userData.attachment = spec.attachment;
  if (spec.supportParent) {
    mesh.userData.supportParent = spec.supportParent;
  }
  parent.add(mesh);
  return mesh;
}

/**
 * Positive Multi-Scale Mini JR Station Bay:
 * - Grounded ballast foundation (top at Y = 0.000m)
 * - Concrete platform deck (top at Y = +1.100m, embedded 40mm into ballast)
 * - 8 pre-stressed concrete sleepers seated 8mm into ballast + 2 JR 1.067m narrow-gauge steel rails anchored 12mm into sleepers
 * - 0.300m yellow tactile warning strip + individual micro tactile ribs
 * - 2 steel column base flanges + 2 H-columns spaced 6.20m + cantilevered transverse beams (3.36m clearance) + roof deck + facia trim
 * - Hanging JR station sign board anchored 30mm into canopy beam
 * - 1.10m safety handrail assembly, back retaining wall with pilasters, passenger bench, planter box & foliage crown
 */
export function buildPositiveStationBayGroup(): THREE.Group {
  const root = new THREE.Group();
  root.name = 'jr_station_bay_root';

  // 1. Root ground slab (Y: -0.60 .. 0.00)
  addSolidPart(root, {
    name: 'track_ballast_bed',
    size: [9.6, 0.6, 13.0],
    pos: [-0.4, -0.3, 0],
    chamfer: 0.03,
    attachment: 'ground',
    colorHex: 0x5c5852,
    roughness: 0.88,
  });

  // 2. Elevated platform deck (Y: -0.04 .. +1.10 -> 40mm embed into ballast, top +1.10m)
  addSolidPart(root, {
    name: 'platform_deck',
    size: [4.4, 1.14, 12.0],
    pos: [-2.6, 0.53, 0],
    chamfer: 0.028,
    attachment: 'anchor',
    supportParent: 'track_ballast_bed',
    colorHex: 0x9d9b96,
    roughness: 0.74,
  });

  // Platform coping curb trim along trackside lip (60mm anchored into platform_deck +X edge, overhanging 140mm)
  addSolidPart(root, {
    name: 'platform_coping_edge',
    size: [0.2, 0.14, 11.9],
    pos: [-0.36, 1.03, 0],
    chamfer: 0.018,
    attachment: 'anchor',
    supportParent: 'platform_deck',
    colorHex: 0xb7b5ae,
    roughness: 0.68,
  });

  // 3. Tactile warning tile strip (0.300m wide, Y: 1.096 .. 1.116 -> 4mm seated in platform_deck)
  addSolidPart(root, {
    name: 'tactile_strip',
    size: [0.3, 0.02, 11.0],
    pos: [-0.9, 1.106, 0],
    chamfer: 0.004,
    attachment: 'rest',
    supportParent: 'platform_deck',
    colorHex: 0xd4a92a,
    roughness: 0.62,
  });

  // 4. Concrete sleepers seated 8mm into track_ballast_bed (Y: -0.008 .. +0.152)
  const sleeperZs = [-4.9, -3.5, -2.1, -0.7, 0.7, 2.1, 3.5, 4.9];
  sleeperZs.forEach((z, idx) => {
    addSolidPart(root, {
      name: `sleeper_0${idx + 1}`,
      size: [2.1, 0.16, 0.24],
      pos: [1.4, 0.072, z],
      chamfer: 0.014,
      attachment: 'rest',
      supportParent: 'track_ballast_bed',
      colorHex: 0x85837d,
      roughness: 0.82,
    });
  });

  // 5. JR Narrow-Gauge Rails: inner gap = 1.067m centered at X = +1.400m
  // Left rail X: [0.8015, 0.8665], Right rail X: [1.9335, 1.9985] -> 1.9335 - 0.8665 = 1.0670m
  // Y: [0.140, 0.285] -> 12mm anchored into sleepers (top 0.152m)
  addSolidPart(root, {
    name: 'rail_inner_l',
    size: [0.065, 0.145, 11.6],
    pos: [0.834, 0.2125, 0],
    chamfer: 0.008,
    attachment: 'anchor',
    supportParent: 'sleeper_04',
    colorHex: 0xc8ccd0,
    roughness: 0.34,
    metalness: 0.92,
  });
  addSolidPart(root, {
    name: 'rail_inner_r',
    size: [0.065, 0.145, 11.6],
    pos: [1.966, 0.2125, 0],
    chamfer: 0.008,
    attachment: 'anchor',
    supportParent: 'sleeper_04',
    colorHex: 0xc8ccd0,
    roughness: 0.34,
    metalness: 0.92,
  });

  // 6. Embedded column base flanges + H-columns (Z = -3.10m and +3.10m -> 6.20m bay spacing)
  const colZs: readonly [number, number] = [-3.1, 3.1];
  colZs.forEach((z, idx) => {
    const tag = `0${idx + 1}`;
    addSolidPart(root, {
      name: `col_flange_${tag}`,
      size: [0.54, 0.09, 0.54],
      pos: [-2.35, 1.115, z],
      chamfer: 0.014,
      attachment: 'anchor',
      supportParent: 'platform_deck',
      colorHex: 0x4b5258,
      roughness: 0.52,
    });
    addSolidPart(root, {
      name: `canopy_col_${tag}`,
      size: [0.28, 3.37, 0.28],
      pos: [-2.35, 2.815, z],
      chamfer: 0.02,
      attachment: 'anchor',
      supportParent: `col_flange_${tag}`,
      colorHex: 0xd0d4d8,
      roughness: 0.38,
      metalness: 0.9,
    });
    addSolidPart(root, {
      name: `canopy_beam_${tag}`,
      size: [3.95, 0.22, 0.26],
      pos: [-2.55, 4.57, z],
      chamfer: 0.018,
      attachment: 'anchor',
      supportParent: `canopy_col_${tag}`,
      colorHex: 0x505860,
      roughness: 0.48,
    });
  });

  // 7. Cantilevered canopy roof deck (Y: 4.64 .. 4.80 -> 40mm anchored onto canopy beams)
  addSolidPart(root, {
    name: 'platform_canopy',
    size: [4.35, 0.16, 11.4],
    pos: [-2.58, 4.72, 0],
    chamfer: 0.022,
    attachment: 'anchor',
    supportParent: 'canopy_beam_01',
    colorHex: 0x6f757b,
    roughness: 0.64,
  });

  // 8. Hanging JR Koenji Station Sign Board (Y: 3.98 .. 4.49 -> 30mm anchored into canopy_beam_01 underside 4.46, clear of column)
  addSolidPart(root, {
    name: 'station_sign_board',
    size: [1.55, 0.51, 0.12],
    pos: [-1.3, 4.235, -3.1],
    chamfer: 0.014,
    attachment: 'anchor',
    supportParent: 'canopy_beam_01',
    colorHex: 0x2d7a47,
    roughness: 0.42,
  });

  // 9. Back architectural retaining wall + vertical pilasters
  addSolidPart(root, {
    name: 'station_back_wall',
    size: [0.32, 3.62, 11.6],
    pos: [-4.62, 2.87, 0],
    chamfer: 0.022,
    attachment: 'anchor',
    supportParent: 'platform_deck',
    colorHex: 0xb8b2a6,
    roughness: 0.78,
  });
  for (const pz of [-4.4, -1.2, 1.8, 4.6]) {
    addSolidPart(root, {
      name: `wall_pilaster_${pz < 0 ? 'n' : 'p'}${Math.round(Math.abs(pz) * 10)}`,
      size: [0.14, 3.55, 0.34],
      pos: [-4.43, 2.845, pz],
      chamfer: 0.016,
      attachment: 'anchor',
      supportParent: 'station_back_wall',
      colorHex: 0xa6a095,
      roughness: 0.76,
    });
  }

  // 10. Safety handrail assembly at platform end (top at Y = +2.200m -> 1.100m above platform_deck +1.100m)
  const postXs = [-4.2, -2.7, -1.25];
  postXs.forEach((px, idx) => {
    addSolidPart(root, {
      name: `safety_post_0${idx + 1}`,
      size: [0.06, 1.09, 0.06],
      pos: [px, 1.615, -5.55],
      chamfer: 0.008,
      attachment: 'anchor',
      supportParent: 'platform_deck',
      colorHex: 0xcad0d6,
      roughness: 0.35,
      metalness: 0.92,
    });
  });
  addSolidPart(root, {
    name: 'safety_handrail_top',
    size: [3.15, 0.06, 0.06],
    pos: [-2.72, 2.17, -5.55],
    chamfer: 0.01,
    attachment: 'anchor',
    supportParent: 'safety_post_02',
    colorHex: 0xd4dae0,
    roughness: 0.32,
    metalness: 0.94,
  });

  // 11. Passenger bench resting flush on platform_deck (Y: 1.100 .. 1.560 -> 0mm gap/embed)
  addSolidPart(root, {
    name: 'platform_bench',
    size: [0.58, 0.46, 1.85],
    pos: [-3.15, 1.33, -0.55],
    chamfer: 0.018,
    attachment: 'rest',
    supportParent: 'platform_deck',
    colorHex: 0x8e643d,
    roughness: 0.66,
  });

  // 12. Concrete planter + foliage shrub mass (for rich multi-material photoreal & anime evaluation)
  addSolidPart(root, {
    name: 'station_planter',
    size: [0.88, 0.56, 1.25],
    pos: [-3.35, 1.38, 1.65],
    chamfer: 0.022,
    attachment: 'rest',
    supportParent: 'platform_deck',
    colorHex: 0x8b8882,
    roughness: 0.8,
  });
  addSolidPart(root, {
    name: 'station_foliage_cluster',
    size: [1.05, 0.95, 1.35],
    pos: [-3.32, 2.08, 1.65],
    chamfer: 0.16,
    attachment: 'anchor',
    supportParent: 'station_planter',
    colorHex: 0x3b6e38,
    roughness: 0.76,
  });

  root.updateMatrixWorld(true);
  return root;
}

export function buildLawSelfTestFixtures(): readonly LawFixtureCase[] {
  const baseDatum = createStationBayDatum();

  // 1. Positive fixture
  const positive: LawFixtureCase = {
    id: 'pos_jr_station_bay',
    expectPass: true,
    datum: baseDatum,
    build: () => buildPositiveStationBayGroup(),
  };

  // 2. Negative 1: Paper-thin <8mm wall (3mm thick back wall)
  const negPaperWall: LawFixtureCase = {
    id: 'neg_paper_thin_wall',
    expectPass: false,
    expectedRule: 'SOLID_MIN_THICKNESS',
    expectedMesh: 'station_back_wall',
    expectedOwner: 'GEOMETRY',
    datum: { ...baseDatum, sceneId: 'neg_paper_thin_wall' },
    build: () => {
      const g = buildPositiveStationBayGroup();
      const wall = g.getObjectByName('station_back_wall');
      if (wall instanceof THREE.Mesh) {
        wall.geometry = new THREE.BoxGeometry(0.003, 3.62, 11.6);
      }
      g.updateMatrixWorld(true);
      return g;
    },
  };

  // 3. Negative 2: Floating sign island (disconnected in mid-air 380mm below canopy beam)
  const negFloatingSign: LawFixtureCase = {
    id: 'neg_floating_sign_island',
    expectPass: false,
    expectedRule: 'ATTACHMENT_UNGROUNDED_ISLAND',
    expectedMesh: 'station_sign_board',
    expectedOwner: 'LAYOUT',
    datum: { ...baseDatum, sceneId: 'neg_floating_sign_island' },
    build: () => {
      const g = buildPositiveStationBayGroup();
      const sign = g.getObjectByName('station_sign_board');
      if (sign instanceof THREE.Mesh) {
        sign.position.y = 3.62;
      }
      g.updateMatrixWorld(true);
      return g;
    },
  };

  // 4. Negative 3: >100mm illegal deep collision (bench plunged 240mm into platform deck)
  const negDeepCollision: LawFixtureCase = {
    id: 'neg_deep_collision_100mm',
    expectPass: false,
    expectedRule: 'ATTACHMENT_DEEP_COLLISION',
    expectedMesh: 'platform_bench',
    expectedOwner: 'LAYOUT',
    datum: { ...baseDatum, sceneId: 'neg_deep_collision_100mm' },
    build: () => {
      const g = buildPositiveStationBayGroup();
      const bench = g.getObjectByName('platform_bench');
      if (bench instanceof THREE.Mesh) {
        bench.userData.attachment = 'anchor';
        bench.position.y = 1.09; // bottom at 1.09 - 0.23 = 0.86 -> 240mm inside platform_deck (top 1.10)!
      }
      g.updateMatrixWorld(true);
      return g;
    },
  };

  // 5. Negative 4: Wrong rail gauge (1.435m standard gauge instead of 1.067m JR narrow gauge)
  const negWrongRailGauge: LawFixtureCase = {
    id: 'neg_wrong_rail_gauge_1435',
    expectPass: false,
    expectedRule: 'DATUM_SCALE_GAUGE',
    expectedMesh: 'rail_gauge(rail_inner_l,rail_inner_r)',
    expectedOwner: 'LAYOUT',
    datum: { ...baseDatum, sceneId: 'neg_wrong_rail_gauge_1435' },
    build: () => {
      const g = buildPositiveStationBayGroup();
      const rightRail = g.getObjectByName('rail_inner_r');
      if (rightRail instanceof THREE.Mesh) {
        // Left rail inner face is at X = 0.8665; setting right rail center to 2.334 puts inner face at 2.3015 -> 1.4350m!
        rightRail.position.x = 2.334;
      }
      g.updateMatrixWorld(true);
      return g;
    },
  };

  // 6. Negative 5: Hollow single-box whitebox (>90% featureless macro slabs, 0 meso/micro bevels)
  const negHollowWhitebox: LawFixtureCase = {
    id: 'neg_hollow_single_box_whitebox',
    expectPass: false,
    expectedRule: 'GEOMETRIC_DENSITY_3SCALE',
    expectedMesh: 'hero_frustum',
    expectedOwner: 'GEOMETRY',
    datum: {
      ...baseDatum,
      sceneId: 'neg_hollow_single_box_whitebox',
      gauges: {},
    },
    build: () => {
      const g = new THREE.Group();
      const ground = new THREE.Mesh(
        new THREE.BoxGeometry(16, 0.8, 16),
        new THREE.MeshStandardMaterial({ name: 'mat_ground' }),
      );
      ground.name = 'macro_ground_slab';
      ground.position.set(0, -0.4, 0);
      ground.userData.attachment = 'ground';
      g.add(ground);

      const box = new THREE.Mesh(
        new THREE.BoxGeometry(5.5, 3.6, 9.5),
        new THREE.MeshStandardMaterial({ name: 'mat_whitebox' }),
      );
      box.name = 'hollow_station_whitebox';
      box.position.set(-1.8, 1.8, -1.0);
      box.userData.attachment = 'rest';
      g.add(box);
      g.updateMatrixWorld(true);
      return g;
    },
  };

  // 7. Negative 6: NaN vertex position corruption
  const negNanVertex: LawFixtureCase = {
    id: 'neg_nan_vertex',
    expectPass: false,
    expectedRule: 'TOPOLOGY_INTEGRITY',
    expectedMesh: 'canopy_col_01',
    expectedOwner: 'GEOMETRY',
    datum: { ...baseDatum, sceneId: 'neg_nan_vertex' },
    build: () => {
      const g = buildPositiveStationBayGroup();
      const col = g.getObjectByName('canopy_col_01');
      if (col instanceof THREE.Mesh) {
        const cloned = col.geometry.clone();
        const pos = cloned.getAttribute('position');
        pos.setXYZ(0, Number.NaN, 1, 0);
        col.geometry = cloned;
      }
      g.updateMatrixWorld(true);
      return g;
    },
  };

  return [
    positive,
    negPaperWall,
    negFloatingSign,
    negDeepCollision,
    negWrongRailGauge,
    negHollowWhitebox,
    negNanVertex,
  ];
}
