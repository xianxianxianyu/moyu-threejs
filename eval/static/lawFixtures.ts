import * as THREE from 'three';
import { createChamferBoxGeometry } from './geometryMath';
import type { StyleSourceInput } from './styleSourceAudit';
import type { AttachmentKind, DatumSpec } from './types';

export interface LawFixtureCase {
  readonly id: string;
  readonly expectPass: boolean;
  readonly expectedRule?: string;
  readonly expectedMesh?: string;
  readonly expectedOwner?: 'GEOMETRY' | 'LAYOUT' | 'MATERIAL' | 'LIGHT';
  readonly datum: DatumSpec;
  readonly styleSources?: readonly StyleSourceInput[];
  readonly sceneSources?: readonly StyleSourceInput[];
  readonly build: () => THREE.Group;
}

export function createStationBayDatum(
  sceneId = 'calibration-jr-station-bay',
  lens: 'photoreal' | 'anime' = 'photoreal',
): DatumSpec {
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

/** Build crossed botanical leaf-sprig cards (`attachment: 'foliage-card'`) with open boundary edges. */
export function createCrossedFoliageCardClusterGeometry(
  radiusX: number,
  radiusY: number,
  radiusZ: number,
  cardCount = 36,
): THREE.BufferGeometry {
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];

  for (let i = 0; i < cardCount; i++) {
    const t = (i + 0.5) / cardCount;
    const az = i * 2.39996323; // Golden angle
    const r = Math.sqrt(t);
    const cx = Math.cos(az) * r * radiusX * 0.72;
    const cz = Math.sin(az) * r * radiusZ * 0.72;
    const cy = (1 - t * 0.55) * radiusY * 0.65 - radiusY * 0.2;

    const yaw = az + 0.7;
    const hw = 0.12;
    const hh = 0.1;
    const dx = Math.cos(yaw) * hw;
    const dz = Math.sin(yaw) * hw;

    const p0: [number, number, number] = [cx - dx, cy - hh, cz - dz];
    const p1: [number, number, number] = [cx + dx, cy - hh, cz + dz];
    const p2: [number, number, number] = [cx + dx * 0.85, cy + hh, cz + dz * 0.85];
    const p3: [number, number, number] = [cx - dx * 0.85, cy + hh, cz - dz * 0.85];

    const nx = -Math.sin(yaw) * 0.35;
    const ny = 0.87;
    const nz = Math.cos(yaw) * 0.35;
    const nLen = Math.hypot(nx, ny, nz);
    const fnx = nx / nLen;
    const fny = ny / nLen;
    const fnz = nz / nLen;

    for (const [a, b, c, uva, uvb, uvc] of [
      [p0, p1, p2, [0, 0], [1, 0], [1, 1]] as const,
      [p0, p2, p3, [0, 0], [1, 1], [0, 1]] as const,
    ]) {
      for (const [pt, uvPt] of [
        [a, uva],
        [b, uvb],
        [c, uvc],
      ] as const) {
        positions.push(pt[0], pt[1], pt[2]);
        normals.push(fnx, fny, fnz);
        uvs.push(uvPt[0], uvPt[1]);
      }
    }
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geom.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geom.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geom.computeBoundingBox();
  geom.computeBoundingSphere();
  return geom;
}

/**
 * Positive Multi-Scale Mini JR Station Bay (v2 — Full Horizon Closure + Beveled Solids + Puddle + Foliage Cards):
 * - Grounded ballast foundation (top at Y = 0.000m) + distant urban ground skirt & horizon viaduct backdrop
 * - Concrete platform deck (top at Y = +1.100m, embedded 40mm into ballast) + rainwater puddle (`water-plane`)
 * - 8 pre-stressed concrete sleepers seated 8mm into ballast + 2 JR 1.067m narrow-gauge steel rails anchored 12mm into sleepers
 * - 0.300m yellow tactile warning strip
 * - 2 steel column base flanges + 2 H-columns spaced 6.20m + cantilevered transverse beams (3.36m clearance) + roof deck
 * - Hanging JR station sign board anchored 30mm into canopy beam
 * - 1.10m safety handrail assembly, back retaining wall with pilasters, passenger bench, planter box & crossed foliage cards
 */
export function buildPositiveStationBayGroup(): THREE.Group {
  const root = new THREE.Group();
  root.name = 'jr_station_bay_root';

  // 1. Root ground slab (Y: -0.10 .. 0.00, X: -5.2 .. +4.4, Z: -6.5 .. +6.5 -> 50mm embedded in 360deg ground skirt)
  addSolidPart(root, {
    name: 'track_ballast_bed',
    size: [9.6, 0.1, 13.0],
    pos: [-0.4, -0.05, 0],
    chamfer: 0.025,
    attachment: 'ground',
    colorHex: 0x5c5852,
    roughness: 0.88,
  });

  // 1b. Continuous 360deg omnidirectional ground skirt + distant stepped viaduct + perimeter horizon walls
  addSolidPart(root, {
    name: 'urban_ground_skirt',
    size: [196.0, 0.6, 196.0],
    pos: [-2.0, -0.35, -2.0], // Y: [-0.65, -0.05], X: [-100, +96], Z: [-100, +96]
    chamfer: 0.04,
    attachment: 'ground',
    colorHex: 0x55514b,
    roughness: 0.9,
  });
  addSolidPart(root, {
    name: 'horizon_viaduct_backdrop',
    size: [61.6, 5.4, 1.2],
    pos: [-8.0, 2.6, -45.8], // Y: [-0.10, +5.30] -> 50mm anchored into urban_ground_skirt (top -0.05m)
    chamfer: 0.06,
    attachment: 'anchor',
    supportParent: 'urban_ground_skirt',
    colorHex: 0x9b968c,
    roughness: 0.8,
  });
  addSolidPart(root, {
    name: 'horizon_ring_north',
    size: [196.0, 6.5, 1.2],
    pos: [-2.0, 3.15, -99.4],
    chamfer: 0.08,
    attachment: 'anchor',
    supportParent: 'urban_ground_skirt',
    colorHex: 0x8f8a80,
    roughness: 0.82,
  });
  addSolidPart(root, {
    name: 'horizon_ring_south',
    size: [196.0, 6.5, 1.2],
    pos: [-2.0, 3.15, 95.4],
    chamfer: 0.08,
    attachment: 'anchor',
    supportParent: 'urban_ground_skirt',
    colorHex: 0x8f8a80,
    roughness: 0.82,
  });
  addSolidPart(root, {
    name: 'horizon_ring_west',
    size: [1.2, 6.5, 193.6],
    pos: [-99.4, 3.15, -2.0],
    chamfer: 0.08,
    attachment: 'anchor',
    supportParent: 'urban_ground_skirt',
    colorHex: 0x8f8a80,
    roughness: 0.82,
  });
  addSolidPart(root, {
    name: 'horizon_ring_east',
    size: [1.2, 6.5, 193.6],
    pos: [95.4, 3.15, -2.0],
    chamfer: 0.08,
    attachment: 'anchor',
    supportParent: 'urban_ground_skirt',
    colorHex: 0x8f8a80,
    roughness: 0.82,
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

  // 2b. Foreground rainwater puddle sheet (`water-plane`, transmissive in Lens) resting on platform_deck
  const puddleGeom = createChamferBoxGeometry(1.28, 0.008, 2.25, 0.003);
  const puddleMat = new THREE.MeshPhysicalMaterial({
    name: 'mat_platform_rain_puddle',
    color: 0x1e2c3a,
    roughness: 0.06,
    metalness: 0.0,
    transparent: true,
    opacity: 0.55,
  });
  const puddleMesh = new THREE.Mesh(puddleGeom, puddleMat);
  puddleMesh.name = 'platform_rain_puddle';
  puddleMesh.position.set(-1.68, 1.104, 1.45);
  puddleMesh.userData.attachment = 'water-plane' satisfies AttachmentKind;
  puddleMesh.userData.supportParent = 'platform_deck';
  root.add(puddleMesh);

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

  // 8. Hanging JR Koenji Station Sign Board (Y: 3.98 .. 4.49 -> 30mm anchored into canopy_beam_01 underside 4.46)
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

  // 12. Foreground concrete planter (`0.5%..1.9%` screen share -> tests full-scale >=0.5% concave contact AO!)
  //     + crossed botanical `foliage-card` sprigs (proving open foliage-card edges never dilute solid crease checks)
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
  const foliageGeom = createCrossedFoliageCardClusterGeometry(0.54, 0.55, 0.65, 36);
  const foliageMat = new THREE.MeshStandardMaterial({
    name: 'mat_station_foliage_cards',
    color: 0x3b6e38,
    roughness: 0.72,
    side: THREE.DoubleSide,
  });
  const foliageMesh = new THREE.Mesh(foliageGeom, foliageMat);
  foliageMesh.name = 'station_foliage_cards';
  foliageMesh.position.set(-3.35, 1.72, 1.65);
  foliageMesh.userData.attachment = 'foliage-card' satisfies AttachmentKind;
  foliageMesh.userData.supportParent = 'station_planter';
  root.add(foliageMesh);

  root.updateMatrixWorld(true);
  return root;
}

export function buildLawSelfTestFixtures(): readonly LawFixtureCase[] {
  const baseDatum = createStationBayDatum();

  // 1. Positive fixture (horizonClosure: true by default!)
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
        rightRail.position.x = 2.334;
      }
      g.updateMatrixWorld(true);
      return g;
    },
  };

  // 6. Negative 5: Hollow single-box whitebox EVEN WITH foliage-card quads attached
  //    (proves `foliage-card` open boundary edges can NEVER rescue `GEOMETRIC_DENSITY_3SCALE`!)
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
      horizonClosure: false,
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

      // Attach 40 foliage-card quads with 160 open micro/meso boundary edges -> MUST NOT count as solid creases!
      const fakeFoliage = new THREE.Mesh(
        createCrossedFoliageCardClusterGeometry(1.2, 1.0, 1.2, 40),
        new THREE.MeshStandardMaterial({ name: 'mat_foliage', side: THREE.DoubleSide }),
      );
      fakeFoliage.name = 'decoy_foliage_cards';
      fakeFoliage.position.set(0.8, 1.6, 0.5);
      fakeFoliage.userData.attachment = 'foliage-card';
      g.add(fakeFoliage);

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

  // 8. NEW Negative 7 (Rule 1): Per-Object Un-Beveled Orthogonal Box Ban (`PER_OBJECT_ORTHO_BOX_BAN`)
  const negOrthoBoxCanopy: LawFixtureCase = {
    id: 'neg_unbeveled_ortho_box_canopy',
    expectPass: false,
    expectedRule: 'PER_OBJECT_ORTHO_BOX_BAN',
    expectedMesh: 'platform_canopy',
    expectedOwner: 'GEOMETRY',
    datum: { ...baseDatum, sceneId: 'neg_unbeveled_ortho_box_canopy' },
    build: () => {
      const g = buildPositiveStationBayGroup();
      const canopy = g.getObjectByName('platform_canopy');
      if (canopy instanceof THREE.Mesh) {
        canopy.geometry = new THREE.BoxGeometry(4.35, 0.16, 11.4);
      }
      g.updateMatrixWorld(true);
      return g;
    },
  };

  // 9. NEW Negative 8 (Rule 2): Sub-Horizon Void Leak (`FRUSTUM_HORIZON_CLOSURE`)
  const negHorizonVoidLeak: LawFixtureCase = {
    id: 'neg_sub_horizon_void_leak',
    expectPass: false,
    expectedRule: 'FRUSTUM_HORIZON_CLOSURE',
    expectedMesh: '<scene-horizon>',
    expectedOwner: 'LAYOUT',
    datum: { ...baseDatum, sceneId: 'neg_sub_horizon_void_leak' },
    build: () => {
      const g = buildPositiveStationBayGroup();
      for (const name of [
        'urban_ground_skirt',
        'horizon_viaduct_backdrop',
        'horizon_ring_north',
        'horizon_ring_south',
        'horizon_ring_west',
        'horizon_ring_east',
      ]) {
        const obj = g.getObjectByName(name);
        if (obj) g.remove(obj);
      }
      g.updateMatrixWorld(true);
      return g;
    },
  };

  // 10. NEW Positive (Law v3): Shift-invariant Q3 style op using frequency tiling, normal vectors & WorldCouplingField uniforms
  const posShiftInvariantStyleOp: LawFixtureCase = {
    id: 'pos_style_op_world_coupling_field',
    expectPass: true,
    datum: { ...baseDatum, sceneId: 'pos_style_op_world_coupling_field' },
    styleSources: [
      {
        filePath: 'src/styles/photoreal-gritty/ops/shiftInvariantCouplingPbr.ts',
        sourceText: `
          import { cameraPosition, clamp, dot, float, mix, normalWorld, positionWorld, smoothstep, texture, uniform, vec2, vec3 } from 'three/tsl';
          import { lutFbm } from '@/runtime';

          export function createShiftInvariantCoupledConcrete(couplingTex: THREE.DataTexture) {
            const p = positionWorld;
            const uMinXZ = uniform(vec2(-24.0, -48.0));
            const uSizeXZ = uniform(vec2(48.0, 96.0));
            const fieldUv = clamp(p.xz.sub(uMinXZ).div(uSizeXZ), 0.0, 1.0);
            const couplingSample = texture(couplingTex, fieldUv);

            const tileNoise = lutFbm(p.mul(1.85), 3).mul(0.5).add(0.5);
            const streak = lutFbm(vec3(p.x.mul(6.4), p.y.mul(0.6), p.z.mul(6.4)), 3);
            const slopeMask = clamp(dot(normalWorld, vec3(0.0, 1.0, 0.0)), 0.0, 1.0);
            const upAlign = smoothstep(0.35, 0.85, normalWorld.y);
            const viewDir = cameraPosition.sub(p).normalize();
            const fresnel = float(1.0).sub(clamp(dot(normalWorld, viewDir), 0.0, 1.0));
            return mix(tileNoise, couplingSample.r, slopeMask.mul(upAlign)).add(streak.mul(0.05)).add(fresnel.mul(0.1));
          }
        `,
      },
    ],
    build: () => buildPositiveStationBayGroup(),
  };

  // 11. NEW Negative 9 (Law v3): Hardcoded scene world XYZ coordinate offsets in Q3 style op (`NO_HARDCODED_WORLD_COORDS_IN_STYLE_OPS`)
  const negHardcodedWorldOffsetsStyleOp: LawFixtureCase = {
    id: 'neg_style_op_hardcoded_world_offsets',
    expectPass: false,
    expectedRule: 'NO_HARDCODED_WORLD_COORDS_IN_STYLE_OPS',
    expectedMesh: 'src/styles/anime-ghibli/ops/fakeContactOffsets.ts',
    expectedOwner: 'MATERIAL',
    datum: { ...baseDatum, sceneId: 'neg_style_op_hardcoded_world_offsets' },
    styleSources: [
      {
        filePath: 'src/styles/anime-ghibli/ops/fakeContactOffsets.ts',
        sourceText: `
          import { float, max, min, positionWorld, smoothstep } from 'three/tsl';

          export function paintFakeStationContactLines() {
            const p = positionWorld;
            const dCol = max(p.x.add(2.85).abs().sub(0.26), float(0.0));
            const dVend = max(p.z.add(2.06).abs().sub(1.16), float(0.0));
            const dDeck = p.y.sub(1.099).abs();
            return smoothstep(0.0, 0.045, dDeck.add(min(dCol, dVend)));
          }
        `,
      },
    ],
    build: () => buildPositiveStationBayGroup(),
  };

  // 12. NEW Negative 10 (Law v3): Scene-specific coordinate bay table in Q3 style op (`NO_HARDCODED_WORLD_COORDS_IN_STYLE_OPS`)
  const negCoordTableStyleOp: LawFixtureCase = {
    id: 'neg_style_op_coordinate_bay_table',
    expectPass: false,
    expectedRule: 'NO_HARDCODED_WORLD_COORDS_IN_STYLE_OPS',
    expectedMesh: 'src/styles/photoreal-gritty/ops/fakeBayTablePbr.ts',
    expectedOwner: 'MATERIAL',
    datum: { ...baseDatum, sceneId: 'neg_style_op_coordinate_bay_table' },
    styleSources: [
      {
        filePath: 'src/styles/photoreal-gritty/ops/fakeBayTablePbr.ts',
        sourceText: `
          import { abs, min, positionWorld, smoothstep } from 'three/tsl';

          export function buildBayTableCreviceAo(opts: { readonly canopyBayZs: readonly number[] }) {
            const p = positionWorld;
            let dBayZ = abs(p.z.sub(opts.canopyBayZs[0] ?? 0));
            for (let i = 1; i < opts.canopyBayZs.length; i++) {
              dBayZ = min(dBayZ, abs(p.z.sub(opts.canopyBayZs[i])));
            }
            const laneGate = smoothstep(-2.1, -1.75, p.x);
            return dBayZ.mul(laneGate);
          }
        `,
      },
    ],
    build: () => buildPositiveStationBayGroup(),
  };

  // 13. NEW Positive (Law v4): World-space camera-invariant baking + showcase camera setup (zero false positives)
  const posWorldSpaceCameraInvariant: LawFixtureCase = {
    id: 'pos_world_space_camera_invariant_baking',
    expectPass: true,
    datum: { ...baseDatum, sceneId: 'pos_world_space_camera_invariant_baking' },
    sceneSources: [
      {
        filePath: 'src/scenes/test-good-baking/scene.ts',
        sourceText: `
          import * as THREE from 'three';
          import { bakeAutoContactOcclusion } from '@/runtime';

          export function bakeWorldSpaceContactAo(root: THREE.Object3D): void {
            bakeAutoContactOcclusion(root, {
              radius: 0.14,
              seamRadius: 0.045,
              minOcclusion: 0.16,
            });
          }

          export function buildScene(datum: { cameras: { hero: { pos: number[]; target: number[]; fov: number } } }) {
            const root = new THREE.Group();
            bakeWorldSpaceContactAo(root);
            const cam = new THREE.PerspectiveCamera(datum.cameras.hero.fov, 16 / 9, 0.2, 220);
            cam.position.set(datum.cameras.hero.pos[0], datum.cameras.hero.pos[1], datum.cameras.hero.pos[2]);
            return { root, cam };
          }
        `,
      },
    ],
    build: () => buildPositiveStationBayGroup(),
  };

  // 14. NEW Negative 11 (Law v4): Hero-only skirt exposing floating rectangular island in oblique_45 / 360deg roam
  const negFloatingIslandOblique360: LawFixtureCase = {
    id: 'neg_floating_island_oblique_360',
    expectPass: false,
    expectedRule: 'OMNIDIRECTIONAL_HORIZON_CLOSURE',
    expectedMesh: '<scene-horizon-360>',
    expectedOwner: 'LAYOUT',
    datum: { ...baseDatum, sceneId: 'neg_floating_island_oblique_360' },
    build: () => {
      const g = buildPositiveStationBayGroup();
      for (const name of [
        'urban_ground_skirt',
        'horizon_ring_north',
        'horizon_ring_south',
        'horizon_ring_west',
        'horizon_ring_east',
      ]) {
        const obj = g.getObjectByName(name);
        if (obj) g.remove(obj);
      }
      // Hero-narrow skirt ONLY covering -Z frustum while leaving +X, -X, +Z open to void under oblique_45 / 360deg roam!
      addSolidPart(g, {
        name: 'urban_ground_skirt',
        size: [62.0, 0.52, 40.0],
        pos: [-8.0, -0.31, -26.45],
        chamfer: 0.04,
        attachment: 'ground',
        colorHex: 0x55514b,
        roughness: 0.9,
      });
      g.updateMatrixWorld(true);
      return g;
    },
  };

  // 15. NEW Negative 12 (Law v4): Camera-dependent geometry subdivision & vertex AO baking (`NO_CAMERA_DEPENDENT_SCENE_BAKING`)
  const negCameraDependentSceneBaking: LawFixtureCase = {
    id: 'neg_camera_dependent_scene_baking',
    expectPass: false,
    expectedRule: 'NO_CAMERA_DEPENDENT_SCENE_BAKING',
    expectedMesh: 'src/scenes/test-bad-baking/scene.ts',
    expectedOwner: 'GEOMETRY',
    datum: { ...baseDatum, sceneId: 'neg_camera_dependent_scene_baking' },
    sceneSources: [
      {
        filePath: 'src/scenes/test-bad-baking/scene.ts',
        sourceText: `
          import * as THREE from 'three';

          function subdivideAndBakeScaleAwareContactAo(root: THREE.Object3D, datum: any): void {
            const heroCam = new THREE.PerspectiveCamera(datum.cameras.hero.fov, 16 / 9, 0.1, 220);
            const camInvWorld = heroCam.matrixWorldInverse.elements;
            const cpx = heroCam.position.x;
            root.traverse((obj) => {
              if (!(obj instanceof THREE.Mesh)) return;
              const dCam = Math.hypot(obj.position.x - cpx, obj.position.y, obj.position.z);
              if (dCam > 37.0) return;
              const vCount = obj.geometry.getAttribute('position').count;
              const occ = new Float32Array(vCount).fill(1.0);
              const edgePxSq = (camInvWorld[0] * 1280) ** 2;
              if (edgePxSq > 9.0) occ[0] = 0.25;
              obj.geometry.setAttribute('aAutoOcc', new THREE.Float32BufferAttribute(occ, 1));
            });
          }
        `,
      },
    ],
    build: () => buildPositiveStationBayGroup(),
  };

  return [
    positive,
    posShiftInvariantStyleOp,
    posWorldSpaceCameraInvariant,
    negPaperWall,
    negFloatingSign,
    negDeepCollision,
    negWrongRailGauge,
    negHollowWhitebox,
    negNanVertex,
    negOrthoBoxCanopy,
    negHorizonVoidLeak,
    negFloatingIslandOblique360,
    negHardcodedWorldOffsetsStyleOp,
    negCoordTableStyleOp,
    negCameraDependentSceneBaking,
  ];
}
