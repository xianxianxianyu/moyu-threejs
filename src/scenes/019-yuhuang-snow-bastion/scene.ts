import * as THREE from 'three';
import { uniform } from 'three/tsl';
import type { UniformNode, WebGPURenderer } from 'three/webgpu';
import {
  bakeAutoContactOcclusion,
  bakeInstanceVariationAttribute,
  buildWorldCouplingField,
  fnv1a32,
  type AdaptivePostStackHandle,
  type WorldCouplingFieldHandle,
} from '@/runtime';
import { loadYuhuangKit, type YuhuangKitBundle } from '@/assets/environments/yuhuang-bastion/loadYuhuangKit';
import {
  createCarvedBluestoneMaterial,
  createFrozenMoatIceMaterial,
  createMingFortressBrickMaterial,
  createMingFortressCompoundMaterial,
  createWindSculptedSnowGroundMaterial,
} from '@/styles/photoreal-ornate/ops/mingSnowBastionPbr';
import type { BuiltLensScene } from '../../../eval/static/lensFixtures';
import type { AttachmentKind, DatumSpec } from '../../../eval/static/types';
import {
  createAsymmetricBatteredBastionGeometry,
  createBatteredBlockGeometry,
  createBeveledRampGeometry,
  createChamferSolidGeometry,
  createCrenellatedBattlementRunGeometry,
  createMingCourtyardHouseGeometry,
  createMountainRidgeMassifGeometry,
  createNorthBatteredSlabGeometry,
  createSnowDriftMoundGeometry,
  createSubdividedChamferSlabGeometry,
  createVaultedFoundationTerraceGeometry,
  stampPartMeta,
} from './geometry';
import { attachYuhuangLighting, type YuhuangLightingRig } from './lighting';
import { createYuhuangPost } from './post';
import { prepareYuhuangKit, type PreparedYuhuangKit } from './yuhuangKitAdapter';

/**
 * Scene 019 — Yuhuang Snow Bastion (1377 Ming Yuzhou City-Wall Fortress & Multi-Tier Temple Complex).
 *
 * 3-Ring Omnidirectional Composition (`总 -> 分 -> 总`, Architecture v4.0):
 * - Ring 1 (`140m × 100m` walkable 5-Zone Fortress Core):
 *     Zone 1: South forecourt (spawn `(0, 0.2, +48.0)` looking `-Z`), smooth `15.4°` bluestone ramp,
 *             screen walls, Bixi steles, glowing braziers, snow pines.
 *     Zone 2: Lower courtyard (`Y = +2.2m`), Tianwang Hall (`0, 2.2, 33.0`), East/West side halls
 *             (`±13.5, 2.2, 22.0`), `3.6m` courtyard walls, incense censer (`0, 2.2, 21.5`), drifts & trees.
 *     Zone 3: 18-step bluestone stair & `过山门` brick arch (`0, 2.2, 5.70`) stitched flush to Upper Bastion.
 *     Zone 4: Projecting Ming brick bastion (`Y = -5.2m -> +5.4m`), Bell/Drum towers (`±11.5, 5.4, -3.5`),
 *             upper incense censer (`0, 5.4, -5.0`), East/West hanging-flower gates (`±21.5, 5.4, -13.5`),
 *             and Triple-Eave Yuhuang Pavilion / Jingbian Watchtower (`0, 5.4, -15.5`).
 *     Zone 5: `140m` Ming North City Wall wings (`yh-citywall-bay.glb` at `±32.5, ±52.5`) + solid
 *             end-bastion watchtowers (`敌台`) closing `X = ±72.5m` with braziers & GPU-wind war banners!
 * - Ring 2 (`60m..220m`) & Ring 3 (`220m..660m`):
 *     Frozen North moat (`Y = -5.6m`) crossed by `yh-stone-moat-bridge.glb` (`0, -5.6, -41.0`),
 *     North snow-pine groves & Ming beacon watchtowers (`烽火墩`), East/West city wall continuations,
 *     56 period-authentic 1377 Ming Yuzhou grey-tiled snow courtyard houses (ZERO modern boxes!),
 *     and continuous 360° sculpted Yanshan Snow Mountains (`燕山余脉雪岭`).
 */

export interface YuhuangWindUniforms {
  readonly timeUniform: UniformNode<'float', number>;
  readonly gustStrengthUniform: UniformNode<'float', number>;
  readonly windDirUniform: UniformNode<'vec3', THREE.Vector3>;
}

interface YuhuangMaterialSuite {
  readonly compoundMat: THREE.Material;
  readonly snowGroundMat: THREE.Material;
  readonly bluestoneMat: THREE.Material;
  readonly brickMat: THREE.Material;
  readonly frozenIceMat: THREE.Material;
  readonly backdropCompoundMat: THREE.Material;
  readonly yanshanSnowMat: THREE.Material;
}

function createLightweightLawMaterials(): YuhuangMaterialSuite {
  const mk = (name: string, hex: number, rough = 0.78) =>
    new THREE.MeshStandardMaterial({ name, color: hex, roughness: rough, metalness: 0.0 });
  return {
    compoundMat: mk('yh_law_compound', 0x7c7268),
    snowGroundMat: mk('yh_law_snow', 0xc6cfd9, 0.65),
    bluestoneMat: mk('yh_law_bluestone', 0x676f78),
    brickMat: mk('yh_law_brick', 0x6a6359),
    frozenIceMat: mk('yh_law_ice', 0x2c4b59, 0.16),
    backdropCompoundMat: mk('yh_law_backdrop_compound', 0x746d66),
    yanshanSnowMat: mk('yh_law_yanshan', 0x9aa9bb, 0.78),
  };
}

function addSolidMesh(
  parent: THREE.Object3D,
  opts: {
    readonly name: string;
    readonly geometry: THREE.BufferGeometry;
    readonly material: THREE.Material;
    readonly pos?: readonly [number, number, number];
    readonly rotY?: number;
    readonly scale?: readonly [number, number, number];
    readonly attachment: AttachmentKind;
    readonly supportParent?: string;
    readonly contactMode?: 'organic-grow' | 'weathered-rest' | 'clean-gasket';
    readonly castShadow?: boolean;
    readonly receiveShadow?: boolean;
    readonly noCollider?: boolean;
    readonly roamIgnore?: boolean;
    readonly skipCouplingField?: boolean;
    readonly skipContactAo?: boolean;
  },
): THREE.Mesh {
  const mesh = new THREE.Mesh(opts.geometry, opts.material);
  mesh.name = opts.name;
  if (opts.pos) mesh.position.set(opts.pos[0], opts.pos[1], opts.pos[2]);
  if (opts.rotY !== undefined) mesh.rotation.y = opts.rotY;
  if (opts.scale) mesh.scale.set(opts.scale[0], opts.scale[1], opts.scale[2]);
  mesh.castShadow = opts.castShadow ?? true;
  mesh.receiveShadow = opts.receiveShadow ?? true;
  mesh.userData = {
    attachment: opts.attachment,
    supportParent: opts.supportParent,
    contactMode: opts.contactMode ?? 'weathered-rest',
    opticalClass: 'dielectric',
    ...(opts.noCollider ? { noCollider: true } : {}),
    ...(opts.roamIgnore ? { roamIgnore: true } : {}),
    ...(opts.skipCouplingField ? { skipCouplingField: true } : {}),
    ...(opts.skipContactAo ? { skipContactAo: true } : {}),
  };
  parent.add(mesh);
  return mesh;
}

interface AssembledWorld {
  readonly root: THREE.Group;
  readonly brazierPositions: Array<readonly [number, number, number]>;
  readonly incensePositions: Array<readonly [number, number, number]>;
}

function detRand(seed: number): number {
  const x = Math.sin(seed * 12.9898 + 78.233) * 43758.5453123;
  return x - Math.floor(x);
}

function buildYuhuangWorldGroup(
  prep: PreparedYuhuangKit,
  mats: YuhuangMaterialSuite,
): AssembledWorld {
  const root = new THREE.Group();
  root.name = 'yuhuang_snow_bastion_root';
  const brazierPositions: Array<readonly [number, number, number]> = [];
  const incensePositions: Array<readonly [number, number, number]> = [];

  // =========================================================================
  // 0. NON-OVERLAPPING GROUND STRATA (Zero deep collisions, 100% continuous!)
  // =========================================================================
  addSolidMesh(root, {
    name: 'yh_outer_north_moat_ground',
    geometry: createChamferSolidGeometry(1440, 1.2, 24.21, 0.08),
    material: mats.snowGroundMat,
    pos: [0, -5.8, -19.555], // X[-720,720], Z[-31.66, -7.45], maxY = -5.200m EXACT
    attachment: 'ground',
    castShadow: false,
    skipCouplingField: true,
    skipContactAo: true,
  });
  addSolidMesh(root, {
    name: 'yh_bastion_foundation_pad',
    geometry: createChamferSolidGeometry(45.04, 1.2, 7.81, 0.06),
    material: mats.snowGroundMat,
    pos: [0, -5.8, -3.545], // X[-22.52,+22.52], Z[-7.45, +0.36], maxY = -5.200m EXACT
    attachment: 'ground',
    castShadow: false,
    skipCouplingField: true,
    skipContactAo: true,
  });
  addSolidMesh(root, {
    name: 'yh_frozen_moat_ice',
    geometry: createChamferSolidGeometry(1440, 0.8, 18.68, 0.06),
    material: mats.frozenIceMat,
    pos: [0, -6.0, -41.0], // Z[-50.34, -31.66], maxY = -5.600m EXACT (clears bridge abutments!)
    attachment: 'ground',
    contactMode: 'clean-gasket',
    castShadow: false,
    skipCouplingField: true,
    skipContactAo: true,
  });
  addSolidMesh(root, {
    name: 'yh_outer_north_plain',
    geometry: createChamferSolidGeometry(1440, 1.2, 669.66, 0.08),
    material: mats.snowGroundMat,
    pos: [0, -5.8, -385.17], // Z[-720.0, -50.34], maxY = -5.200m
    attachment: 'ground',
    castShadow: false,
    skipCouplingField: true,
    skipContactAo: true,
  });
  addSolidMesh(root, {
    name: 'yh_south_city_ground',
    geometry: createChamferSolidGeometry(1440, 6.4, 719.63, 0.08),
    material: mats.snowGroundMat,
    pos: [0, -3.2, 360.185], // Z[+0.37, +720.0], maxY = 0.000m (player spawn sits here!)
    attachment: 'ground',
    castShadow: false,
    skipCouplingField: true,
    skipContactAo: true,
  });
  addSolidMesh(root, {
    name: 'yh_inner_west_ground',
    geometry: createChamferSolidGeometry(697.43, 6.4, 7.8, 0.06),
    material: mats.snowGroundMat,
    pos: [-371.235, -3.2, -3.53], // X[-719.95, -22.52], Z[-7.43, +0.37], maxY = 0.000m
    attachment: 'ground',
    castShadow: false,
    skipCouplingField: true,
    skipContactAo: true,
  });
  addSolidMesh(root, {
    name: 'yh_inner_east_ground',
    geometry: createChamferSolidGeometry(697.43, 6.4, 7.8, 0.06),
    material: mats.snowGroundMat,
    pos: [371.235, -3.2, -3.53], // X[+22.52, +719.95], Z[-7.43, +0.37], maxY = 0.000m
    attachment: 'ground',
    castShadow: false,
    skipCouplingField: true,
    skipContactAo: true,
  });

  // =========================================================================
  // 1. ZONE 1 — SOUTH FORECOURT (`Z = +38..+54m`, `Y = 0.0 -> +2.2m`)
  // =========================================================================
  addSolidMesh(root, {
    name: 'z1_forecourt_bluestone_walk',
    geometry: createSubdividedChamferSlabGeometry(8.4, 0.09, 14.0, 0.025, 4, 8),
    material: mats.bluestoneMat,
    pos: [0, 0.015, 52.8], // 30mm anchor embed into yh_south_city_ground, top Y = +0.060
    attachment: 'anchor',
    supportParent: 'yh_south_city_ground',
    castShadow: false,
  });
  addSolidMesh(root, {
    name: 'z1_approach_ramp',
    geometry: createBeveledRampGeometry(9.0, 46.02, 0.0, 37.98, 2.2, -0.04),
    material: mats.bluestoneMat,
    pos: [0, 0, 0],
    attachment: 'anchor',
    supportParent: 'yh_south_city_ground',
  });
  // Flanking forecourt snow-capped Ming brick screen walls (照壁侧翼)
  for (const [tag, sx] of [['w', -1], ['e', 1]] as const) {
    addSolidMesh(root, {
      name: `z1_screen_wall_${tag}`,
      geometry: createBatteredBlockGeometry(10.5, 0.72, 10.35, 0.62, 3.2, 0.08),
      material: mats.brickMat,
      pos: [sx * 11.4, 0.0, 42.4],
      attachment: 'rest',
      supportParent: 'yh_south_city_ground',
    });
    addSolidMesh(root, {
      name: `z1_bixi_stele_${tag}`,
      geometry: prep.geometries.props.bixiStele,
      material: mats.compoundMat,
      pos: [sx * 7.8, 0.0, 45.2],
      attachment: 'rest',
      supportParent: 'yh_south_city_ground',
    });
    addSolidMesh(root, {
      name: `z1_brazier_${tag}`,
      geometry: prep.geometries.props.garrisonBrazier,
      material: mats.compoundMat,
      pos: [sx * 3.8, 0.0, 47.4],
      attachment: 'rest',
      supportParent: 'yh_south_city_ground',
    });
    brazierPositions.push([sx * 3.8, 1.08, 47.4]);

    addSolidMesh(root, {
      name: `z1_pine_${tag}`,
      geometry: prep.geometries.props.gnarledSnowPine,
      material: mats.compoundMat,
      pos: [sx * 13.8, 0.0, 48.2],
      rotY: sx < 0 ? 0.5 : -0.8,
      scale: [1.18, 1.15, 1.18],
      attachment: 'rest',
      supportParent: 'yh_south_city_ground',
      contactMode: 'weathered-rest',
    });
    addSolidMesh(root, {
      name: `z1_locust_${tag}`,
      geometry: prep.geometries.props.frostLocustTree,
      material: mats.compoundMat,
      pos: [sx * 21.8, 0.0, 43.2],
      rotY: sx < 0 ? 1.2 : -1.4,
      attachment: 'rest',
      supportParent: 'yh_south_city_ground',
      contactMode: 'weathered-rest',
    });
  }

  // =========================================================================
  // 2. ZONE 2 — LOWER COURTYARD (`Z = +0.42..+38.0m`, `X = -18..+18m`, `Y = +2.2m`)
  // Single vaulted foundation terrace keeps orthoTriadAreaShare ~0.45 and grounds all halls/walls!
  // =========================================================================
  addSolidMesh(root, {
    name: 'yh_lower_courtyard_deck',
    geometry: createVaultedFoundationTerraceGeometry(36.0, 37.58, 2.2, 1.25),
    material: mats.snowGroundMat,
    pos: [0, 0.0, 19.21], // X[-18,+18], Z[+0.42,+38.0], Y[0.000,+2.200]
    attachment: 'rest',
    supportParent: 'yh_south_city_ground',
    castShadow: false,
  });
  // Axial bluestone ceremonial walkway with 75mm carved curb rise on Zone 2 courtyard
  addSolidMesh(root, {
    name: 'z2_axial_bluestone_path',
    geometry: createSubdividedChamferSlabGeometry(4.2, 0.13, 18.2, 0.022, 4, 10),
    material: mats.bluestoneMat,
    pos: [0, 2.21, 19.6], // Y[2.145, 2.275], 55mm anchor embed into deck, 75mm curb proud
    attachment: 'anchor',
    supportParent: 'yh_lower_courtyard_deck',
    castShadow: true,
  });

  // Tianwang Hall at (0, 2.2, 33.0) (central bay open for walking through!)
  addSolidMesh(root, {
    name: 'yh_tianwang_hall',
    geometry: prep.geometries.tianwangHall,
    material: mats.compoundMat,
    pos: [0.0, 2.2, 33.0],
    attachment: 'rest',
    supportParent: 'yh_lower_courtyard_deck',
  });
  // East Botang & West Zhaitang Side Halls
  addSolidMesh(root, {
    name: 'yh_east_side_hall',
    geometry: prep.geometries.sideHall,
    material: mats.compoundMat,
    pos: [13.5, 2.2, 22.0],
    rotY: -Math.PI / 2,
    attachment: 'rest',
    supportParent: 'yh_lower_courtyard_deck',
  });
  addSolidMesh(root, {
    name: 'yh_west_side_hall',
    geometry: prep.geometries.sideHall,
    material: mats.compoundMat,
    pos: [-13.5, 2.2, 22.0],
    rotY: Math.PI / 2,
    attachment: 'rest',
    supportParent: 'yh_lower_courtyard_deck',
  });
  // Central cast-iron tripod incense censer resting flush on bluestone axial path at (0, 2.275, 21.5)
  addSolidMesh(root, {
    name: 'yh_incense_censer',
    geometry: prep.geometries.props.ironIncenseCenser,
    material: mats.compoundMat,
    pos: [0.0, 2.275, 21.5],
    attachment: 'rest',
    supportParent: 'z2_axial_bluestone_path',
  });
  incensePositions.push([0.0, 3.725, 21.5]);

  // 3.6m snow-capped grey-brick perimeter courtyard walls enclosing Zone 2 cleanly
  for (const [tag, sx] of [['w', -1], ['e', 1]] as const) {
    // East & West courtyard side walls (clear of bastion wings & side halls)
    addSolidMesh(root, {
      name: `z2_wall_${tag}_main`,
      geometry: createBatteredBlockGeometry(0.68, 25.0, 0.56, 24.85, 3.6, 0.06),
      material: mats.brickMat,
      pos: [sx * 17.6, 2.2, 23.8],
      attachment: 'rest',
      supportParent: 'yh_lower_courtyard_deck',
    });
    // South flank walls connecting Tianwang Hall (`±6.7`) to East/West walls (`±17.2`)
    addSolidMesh(root, {
      name: `z2_wall_${tag}_south`,
      geometry: createBatteredBlockGeometry(10.3, 0.68, 10.15, 0.58, 3.6, 0.06),
      material: mats.brickMat,
      pos: [sx * 11.95, 2.2, 33.4],
      attachment: 'rest',
      supportParent: 'yh_lower_courtyard_deck',
    });
    // North wing stubs joining central bastion (`±12.1`) to East/West walls (`±17.2`)
    addSolidMesh(root, {
      name: `z2_wall_${tag}_north`,
      geometry: createBatteredBlockGeometry(5.1, 0.68, 4.98, 0.58, 3.6, 0.06),
      material: mats.brickMat,
      pos: [sx * 14.7, 2.2, 8.8],
      attachment: 'rest',
      supportParent: 'yh_lower_courtyard_deck',
    });

    // Lower courtyard braziers flanking Tianwang north exit & 18-step stair foot
    addSolidMesh(root, {
      name: `z2_brazier_stair_${tag}`,
      geometry: prep.geometries.props.garrisonBrazier,
      material: mats.compoundMat,
      pos: [sx * 3.1, 2.2, 11.6],
      attachment: 'rest',
      supportParent: 'yh_lower_courtyard_deck',
    });
    brazierPositions.push([sx * 3.1, 3.28, 11.6]);

    addSolidMesh(root, {
      name: `z2_brazier_tw_${tag}`,
      geometry: prep.geometries.props.garrisonBrazier,
      material: mats.compoundMat,
      pos: [sx * 3.5, 2.2, 27.6],
      attachment: 'rest',
      supportParent: 'yh_lower_courtyard_deck',
    });
    brazierPositions.push([sx * 3.5, 3.28, 27.6]);

    // Snow pines inside lower courtyard & towering frost locust trees outside walls
    addSolidMesh(root, {
      name: `z2_pine_${tag}`,
      geometry: prep.geometries.props.gnarledSnowPine,
      material: mats.compoundMat,
      pos: [sx * 5.8, 2.2, 14.8],
      rotY: sx < 0 ? 0.9 : -0.4,
      scale: [0.92, 0.98, 0.92],
      attachment: 'rest',
      supportParent: 'yh_lower_courtyard_deck',
      contactMode: 'weathered-rest',
    });
    addSolidMesh(root, {
      name: `z2_locust_${tag}`,
      geometry: prep.geometries.props.frostLocustTree,
      material: mats.compoundMat,
      pos: [sx * 23.2, 0.0, 26.5],
      rotY: sx < 0 ? -0.6 : 1.1,
      scale: [1.05, 1.08, 1.05],
      attachment: 'rest',
      supportParent: 'yh_south_city_ground',
      contactMode: 'weathered-rest',
    });
    // Wind-sculpted courtyard snow drifts
    addSolidMesh(root, {
      name: `z2_snowdrift_${tag}`,
      geometry: createSnowDriftMoundGeometry(2.6, 1.9, 0.36, sx < 0 ? 3 : 7),
      material: mats.snowGroundMat,
      pos: [sx * 6.4, 2.2, 21.8],
      attachment: 'anchor',
      supportParent: 'yh_lower_courtyard_deck',
      castShadow: false,
      noCollider: true,
      roamIgnore: true,
    });
  }

  // =========================================================================
  // 3. ZONE 3 — 18-STEP STAIR & `过山门` ARCH (`0, 2.2, 5.70`)
  // =========================================================================
  addSolidMesh(root, {
    name: 'yh_bastion_stair_gate',
    geometry: prep.geometries.bastionStairGate,
    material: mats.compoundMat,
    pos: [0.0, 2.2, 5.7],
    attachment: 'rest',
    supportParent: 'yh_lower_courtyard_deck',
  });

  // =========================================================================
  // 4. ZONE 4 — UPPER CITY-WALL BASTION (`X = ±22.5, Z = -26.5..+0.35, Y = -5.2 -> +5.4m`)
  // =========================================================================
  addSolidMesh(root, {
    name: 'yh_upper_bastion_deck',
    geometry: createNorthBatteredSlabGeometry(45.0, 26.85, 10.6, 1.95),
    material: mats.brickMat,
    pos: [0, -5.2, -13.075], // top X[-22.5,+22.5], Z[-26.5,+0.35], Y[-5.200,+5.400], N cliff battered 10deg!
    attachment: 'rest',
    supportParent: 'yh_outer_north_moat_ground',
  });
  // Thin snow-dusted bluestone paving skin across upper plaza (exact Y = +5.400m top kept clear of deep embeds)
  addSolidMesh(root, {
    name: 'z4_plaza_snow_field_n',
    geometry: createSnowDriftMoundGeometry(1.7, 1.1, 0.2, 11),
    material: mats.snowGroundMat,
    pos: [-12.2, 5.4, -23.6],
    attachment: 'anchor',
    supportParent: 'yh_upper_bastion_deck',
    castShadow: false,
    noCollider: true,
    roamIgnore: true,
  });
  addSolidMesh(root, {
    name: 'z4_plaza_snow_field_ne',
    geometry: createSnowDriftMoundGeometry(1.7, 1.1, 0.2, 19),
    material: mats.snowGroundMat,
    pos: [12.2, 5.4, -23.6],
    attachment: 'anchor',
    supportParent: 'yh_upper_bastion_deck',
    castShadow: false,
    noCollider: true,
    roamIgnore: true,
  });

  // Upper Bastion North 1.35m crenellated battlements (`Z = -26.25`) + side wing battlements
  addSolidMesh(root, {
    name: 'z4_north_battlement',
    geometry: createCrenellatedBattlementRunGeometry(44.8, 0.48),
    material: mats.compoundMat,
    pos: [0, 5.4, -26.24],
    attachment: 'rest',
    supportParent: 'yh_upper_bastion_deck',
  });
  for (const [tag, sx] of [['w', -1], ['e', 1]] as const) {
    addSolidMesh(root, {
      name: `z4_wing_battlement_${tag}`,
      geometry: createCrenellatedBattlementRunGeometry(7.6, 0.48),
      material: mats.compoundMat,
      pos: [sx * 22.24, 5.4, -22.2],
      rotY: Math.PI / 2,
      attachment: 'rest',
      supportParent: 'yh_upper_bastion_deck',
    });
    // Closing stubs flanking Hanging Flower Gates (`Z ∈ [-15.90, -11.10]`)
    addSolidMesh(root, {
      name: `z4_gate_stub_n_${tag}`,
      geometry: createBatteredBlockGeometry(0.56, 2.15, 0.50, 2.05, 3.1, 0.05),
      material: mats.brickMat,
      pos: [sx * 22.18, 5.4, -17.15],
      attachment: 'rest',
      supportParent: 'yh_upper_bastion_deck',
    });
    addSolidMesh(root, {
      name: `z4_gate_stub_s_${tag}`,
      geometry: createBatteredBlockGeometry(0.56, 2.15, 0.50, 2.05, 3.1, 0.05),
      material: mats.brickMat,
      pos: [sx * 22.18, 5.4, -9.85],
      attachment: 'rest',
      supportParent: 'yh_upper_bastion_deck',
    });
    // South flank bluestone balustrade guarding the 3.2m drop (`X ∈ [±15.5, ±19.5]`, clear of Bell/Drum!)
    addSolidMesh(root, {
      name: `z4_south_balustrade_${tag}`,
      geometry: prep.geometries.props.bluestoneBalustrade4m,
      material: mats.compoundMat,
      pos: [sx * 17.5, 5.4, 0.12],
      attachment: 'rest',
      supportParent: 'yh_upper_bastion_deck',
    });
    addSolidMesh(root, {
      name: `z4_south_pier_${tag}`,
      geometry: createBatteredBlockGeometry(2.65, 0.52, 2.55, 0.46, 1.05, 0.04),
      material: mats.brickMat,
      pos: [sx * 21.05, 5.4, 0.08],
      attachment: 'rest',
      supportParent: 'yh_upper_bastion_deck',
    });
  }

  // East Bell Tower & West Drum Tower (`bell_drum_spacing_x = 23.000m` EXACT!)
  addSolidMesh(root, {
    name: 'yh_east_bell_tower',
    geometry: prep.geometries.bellDrumTower,
    material: mats.compoundMat,
    pos: [11.5, 5.4, -3.5],
    attachment: 'rest',
    supportParent: 'yh_upper_bastion_deck',
  });
  addSolidMesh(root, {
    name: 'yh_west_drum_tower',
    geometry: prep.geometries.bellDrumTower,
    material: mats.compoundMat,
    pos: [-11.5, 5.4, -3.5],
    attachment: 'rest',
    supportParent: 'yh_upper_bastion_deck',
  });

  // East & West Hanging Flower Gates (`±20.78, 5.4, -13.5`, outer edge ±22.455 clears citywall bay at ±22.50!)
  addSolidMesh(root, {
    name: 'yh_east_hanging_gate',
    geometry: prep.geometries.hangingFlowerGate,
    material: mats.compoundMat,
    pos: [20.78, 5.4, -13.5],
    rotY: Math.PI / 2,
    attachment: 'rest',
    supportParent: 'yh_upper_bastion_deck',
  });
  addSolidMesh(root, {
    name: 'yh_west_hanging_gate',
    geometry: prep.geometries.hangingFlowerGate,
    material: mats.compoundMat,
    pos: [-20.78, 5.4, -13.5],
    rotY: -Math.PI / 2,
    attachment: 'rest',
    supportParent: 'yh_upper_bastion_deck',
  });

  // Upper courtyard iron incense censer at (0, 5.4, -5.0)
  addSolidMesh(root, {
    name: 'yh_upper_incense_censer',
    geometry: prep.geometries.props.ironIncenseCenser,
    material: mats.compoundMat,
    pos: [0.0, 5.4, -5.0],
    attachment: 'rest',
    supportParent: 'yh_upper_bastion_deck',
  });
  incensePositions.push([0.0, 6.85, -5.0]);

  for (const [tag, sx] of [['w', -1], ['e', 1]] as const) {
    addSolidMesh(root, {
      name: `z4_brazier_pav_${tag}`,
      geometry: prep.geometries.props.garrisonBrazier,
      material: mats.compoundMat,
      pos: [sx * 4.2, 5.4, -6.2],
      attachment: 'rest',
      supportParent: 'yh_upper_bastion_deck',
    });
    brazierPositions.push([sx * 4.2, 6.48, -6.2]);

    addSolidMesh(root, {
      name: `z4_banner_bastion_${tag}`,
      geometry: prep.geometries.props.mingWarBanner,
      material: mats.compoundMat,
      pos: [sx * 16.0, 5.4, -25.1],
      attachment: 'rest',
      supportParent: 'yh_upper_bastion_deck',
    });
    addSolidMesh(root, {
      name: `z4_stele_${tag}`,
      geometry: prep.geometries.props.bixiStele,
      material: mats.compoundMat,
      pos: [sx * 14.5, 5.4, -19.2],
      rotY: sx < 0 ? 0.35 : -0.35,
      attachment: 'rest',
      supportParent: 'yh_upper_bastion_deck',
    });
  }

  // Hero Triple-Eave Yuhuang Pavilion / Jingbian Watchtower at `(0, 5.4, -15.5)`
  const mainPavGroup = new THREE.Group();
  mainPavGroup.name = 'yh_main_pavilion';
  mainPavGroup.position.set(0.0, 5.4, -15.5);
  root.add(mainPavGroup);

  addSolidMesh(mainPavGroup, {
    name: 'yh_main_pavilion_plinth',
    geometry: prep.geometries.mainPavilionPlinth,
    material: mats.compoundMat,
    attachment: 'rest',
    supportParent: 'yh_upper_bastion_deck',
  });
  addSolidMesh(mainPavGroup, {
    name: 'yh_main_pavilion_front_stair',
    geometry: prep.geometries.mainPavilionFrontStair,
    material: mats.compoundMat,
    attachment: 'anchor',
    supportParent: 'yh_main_pavilion_plinth',
  });
  addSolidMesh(mainPavGroup, {
    name: 'yh_main_pavilion_superstructure',
    geometry: prep.geometries.mainPavilionSuperstructure,
    material: mats.compoundMat,
    attachment: 'anchor',
    supportParent: 'yh_main_pavilion_plinth',
  });

  // =========================================================================
  // 5. ZONE 5 — 140m MING NORTH CITY WALL WINGS (`X = ±22.5..±72.5m`)
  // =========================================================================
  const wallBays: ReadonlyArray<{ id: string; x: number; hasWestGauge?: boolean }> = [
    { id: 'yh_citywall_bay_w1', x: -32.5, hasWestGauge: true },
    { id: 'yh_citywall_bay_w2', x: -52.5 },
    { id: 'yh_citywall_bay_e1', x: 32.5 },
    { id: 'yh_citywall_bay_e2', x: 52.5 },
  ];
  for (const bay of wallBays) {
    addSolidMesh(root, {
      name: bay.id,
      geometry: prep.geometries.citywallBayBase,
      material: mats.compoundMat,
      pos: [bay.x, -5.2, -14.0],
      attachment: 'rest',
      supportParent: 'yh_outer_north_moat_ground',
    });
    addSolidMesh(root, {
      name: `${bay.id}_north_parapet`,
      geometry: prep.geometries.citywallBayNorthParapet,
      material: mats.compoundMat,
      pos: [bay.x, -5.2, -14.0],
      attachment: 'rest',
      supportParent: bay.id,
    });
    addSolidMesh(root, {
      name: `${bay.id}_south_parapet`,
      geometry: prep.geometries.citywallBaySouthParapet,
      material: mats.compoundMat,
      pos: [bay.x, -5.2, -14.0],
      attachment: 'rest',
      supportParent: bay.id,
    });
    addSolidMesh(root, {
      name: bay.hasWestGauge ? 'yh_west_rampart_deck' : `${bay.id}_walkway_ribs`,
      geometry: prep.geometries.citywallWalkwayRibs,
      material: mats.compoundMat,
      pos: [bay.x, -5.2, -14.0],
      attachment: 'anchor',
      supportParent: bay.id,
      castShadow: false,
    });
  }

  // Solid Ming Brick End-Bastion Watchtower Piers (`敌台`) closing `X ∈ [±62.5, ±72.5]`
  // Inner face stays vertical at `±62.52`, outer/N/S faces batter 8deg outward!
  for (const [tag, sx] of [['w', -1], ['e', 1]] as const) {
    const endName = `yh_end_bastion_${tag}`;
    addSolidMesh(root, {
      name: endName,
      geometry: createAsymmetricBatteredBastionGeometry(9.96, 10.9, 10.6, 1.55, sx, 1.65, 0.8),
      material: mats.brickMat,
      pos: [sx * 67.5, -5.2, -13.76], // top X[±62.52..±72.48], Y[-5.2..+5.4], Z[-19.21..-8.31]
      attachment: 'rest',
      supportParent: 'yh_outer_north_moat_ground',
    });
    addSolidMesh(root, {
      name: `yh_end_bastion_north_parapet_${tag}`,
      geometry: createCrenellatedBattlementRunGeometry(9.3, 0.48),
      material: mats.compoundMat,
      pos: [sx * 67.22, 5.4, -18.92], // outer end stops at ±71.87, clear of outer parapet (±71.96)
      attachment: 'rest',
      supportParent: endName,
    });
    addSolidMesh(root, {
      name: `yh_end_bastion_outer_parapet_${tag}`,
      geometry: createCrenellatedBattlementRunGeometry(10.6, 0.48),
      material: mats.compoundMat,
      pos: [sx * 72.2, 5.4, -13.76],
      rotY: Math.PI / 2,
      attachment: 'rest',
      supportParent: endName,
    });
    addSolidMesh(root, {
      name: `yh_end_bastion_south_parapet_${tag}`,
      geometry: createBatteredBlockGeometry(9.3, 0.46, 9.2, 0.40, 0.96, 0.04),
      material: mats.brickMat,
      pos: [sx * 67.22, 5.4, -8.56],
      attachment: 'rest',
      supportParent: endName,
    });

    // Rampart braziers & GPU-wind-animated Ming frontier war banners
    for (let i = 0; i < 3; i++) {
      const bx = sx * (27.5 + i * 14.5);
      addSolidMesh(root, {
        name: `z5_brazier_${tag}_${i}`,
        geometry: prep.geometries.props.garrisonBrazier,
        material: mats.compoundMat,
        pos: [bx, 5.4, -16.0],
        attachment: 'rest',
        supportParent: i < 2 ? (i === 0 ? `yh_citywall_bay_${tag}1` : `yh_citywall_bay_${tag}2`) : `yh_citywall_bay_${tag}2`,
      });
      brazierPositions.push([bx, 6.48, -16.0]);

      addSolidMesh(root, {
        name: `z5_banner_${tag}_${i}`,
        geometry: prep.geometries.props.mingWarBanner,
        material: mats.compoundMat,
        pos: [sx * (29.8 + i * 14.2), 5.4, -17.3],
        attachment: 'rest',
        supportParent: i === 0 ? `yh_citywall_bay_${tag}1` : `yh_citywall_bay_${tag}2`,
      });
    }
  }

  // =========================================================================
  // 6. RING 2 (`60..220m`) — MOAT BRIDGE, BEACON TOWERS, CITY WALLS & MING OLD TOWN
  // =========================================================================
  addSolidMesh(root, {
    name: 'yh_stone_moat_bridge',
    geometry: prep.geometries.stoneMoatBridge,
    material: mats.compoundMat,
    pos: [0.0, -5.6, -41.0], // Spans Z[-50.26, -31.74] across East-West frozen moat!
    attachment: 'rest',
    supportParent: 'yh_frozen_moat_ice',
  });

  // East/West outer city wall continuations receding into mist (`|X| = 74.1..406m`, 8deg N/S batter!)
  for (const [tag, sx] of [['w', -1], ['e', 1]] as const) {
    for (let k = 0; k < 6; k++) {
      const cx = sx * (101.6 + k * 55.2);
      addSolidMesh(root, {
        name: `outer_wall_ext_${tag}_${k}`,
        geometry: createBatteredBlockGeometry(55.0, 12.6, 55.0, 9.2, 10.4, 0.25),
        material: mats.brickMat,
        pos: [cx, -5.2, -13.8],
        attachment: 'rest',
        supportParent: 'yh_outer_north_moat_ground',
        castShadow: false,
        noCollider: true,
        roamIgnore: true,
        skipCouplingField: true,
        skipContactAo: true,
      });
    }
  }

  // North frontier snow-pine groves & 5 Ming beacon watchtowers (`烽火墩`)
  const beaconCoords: ReadonlyArray<readonly [number, number, number]> = [
    [-145, -135, 11.5],
    [-68, -165, 10.2],
    [42, -182, 12.0],
    [138, -148, 11.0],
    [235, -210, 13.5],
  ];
  beaconCoords.forEach(([bx, bz, bh], idx) => {
    addSolidMesh(root, {
      name: `beacon_tower_${idx}`,
      geometry: createBatteredBlockGeometry(9.2, 9.2, 6.8, 6.8, bh, 0.35),
      material: mats.brickMat,
      pos: [bx, -5.2, bz],
      attachment: 'rest',
      supportParent: 'yh_outer_north_plain',
      castShadow: false,
      noCollider: true,
      roamIgnore: true,
      skipCouplingField: true,
      skipContactAo: true,
    });
  });

  // Scattered snow pines along outer North glacis bank & moat shore
  for (let i = 0; i < 24; i++) {
    const side = i % 2 === 0 ? -1 : 1;
    const tx = side * (16 + ((i * 19) % 165));
    const tz = -58 - ((i * 23) % 72);
    const sc = 0.95 + detRand(i + 5) * 0.85;
    addSolidMesh(root, {
      name: `outer_pine_${i}`,
      geometry: i % 3 === 0 ? prep.geometries.props.frostLocustTree : prep.geometries.props.gnarledSnowPine,
      material: mats.compoundMat,
      pos: [tx, -5.2, tz],
      rotY: detRand(i + 17) * Math.PI * 2,
      scale: [sc, sc * (0.95 + detRand(i + 31) * 0.25), sc],
      attachment: 'rest',
      supportParent: 'yh_outer_north_plain',
      contactMode: 'weathered-rest',
      castShadow: false,
      noCollider: true,
      roamIgnore: true,
      skipCouplingField: true,
      skipContactAo: true,
    });
  }

  // Period-authentic 1377 Ming Yuzhou grey-tiled snow courtyard rooftops (South, East, West!)
  const houseProtoSmall = createMingCourtyardHouseGeometry(10.5, 6.2, 3.6, 2.2, true);
  const houseProtoMed = createMingCourtyardHouseGeometry(14.5, 7.6, 4.1, 2.6, true);
  const houseProtoGate = createMingCourtyardHouseGeometry(18.0, 8.2, 4.6, 2.9, true);
  const houseProtos = [houseProtoSmall, houseProtoMed, houseProtoGate];

  const oldTownSpots: Array<{ x: number; z: number; rotY: number; p: number; s: number }> = [];
  // South & flanking courtyard street grid (`Z = +62..+260m`, keeping axial approach corridor `|X| < 18` open!)
  for (let row = 0; row < 5; row++) {
    const rz = 68 + row * 38;
    for (let col = -4; col <= 4; col++) {
      if (row <= 1 && Math.abs(col) === 0) continue; // Keep South entrance road clear!
      const cx = col * 34 + (detRand(row * 17 + col + 3) - 0.5) * 6;
      const cz = rz + (detRand(row * 29 + col + 9) - 0.5) * 6;
      oldTownSpots.push({
        x: cx,
        z: cz,
        rotY: (col % 2 === 0 ? 0 : Math.PI * 0.5) + (detRand(row + col * 5) - 0.5) * 0.08,
        p: Math.abs(row + col) % 3,
        s: 0.92 + detRand(row * 41 + col * 11) * 0.36,
      });
    }
  }
  // Inner East & West districts south of city wall (`Z = +8..+52m, |X| = 36..170m`)
  for (const sx of [-1, 1]) {
    for (let k = 0; k < 6; k++) {
      const cx = sx * (42 + (k % 3) * 38 + detRand(k * 13 + sx) * 6);
      const cz = 14 + Math.floor(k / 3) * 28;
      oldTownSpots.push({
        x: cx,
        z: cz,
        rotY: k % 2 === 0 ? 0 : Math.PI * 0.5,
        p: (k + (sx > 0 ? 1 : 0)) % 3,
        s: 0.94 + detRand(k * 19 + sx * 7) * 0.28,
      });
    }
  }
  oldTownSpots.forEach((spot, idx) => {
    addSolidMesh(root, {
      name: `oldtown_house_${idx}`,
      geometry: houseProtos[spot.p],
      material: mats.backdropCompoundMat,
      pos: [spot.x, 0.0, spot.z],
      rotY: spot.rotY,
      scale: [spot.s, spot.s, spot.s],
      attachment: 'rest',
      supportParent: 'yh_south_city_ground',
      castShadow: false,
      noCollider: true,
      roamIgnore: true,
      skipCouplingField: true,
      skipContactAo: true,
    });
  });

  // =========================================================================
  // 7. RING 3 (`468..623m`) — 24 STAGGERED YANSHAN SNOW MOUNTAIN RIDGES
  // 12 inner foothills (R=490m) + 12 outer peaks (R=595m): 160% azimuth overlap,
  // 0 OBB collisions between neighboring ridges, layered dusk silhouettes!
  // =========================================================================
  for (let i = 0; i < 12; i++) {
    const thetaIn = (i / 12) * Math.PI * 2;
    const northIn = Math.max(0.28, 0.55 - 0.65 * Math.sin(thetaIn));
    const baseIn = Math.sin(thetaIn) < -0.18 ? -5.24 : -0.04;
    const hIn = (38 + northIn * 56) * (0.86 + detRand(i + 3) * 0.28);
    addSolidMesh(root, {
      name: `yanshan_foothill_${i}`,
      geometry: stampPartMeta(
        createMountainRidgeMassifGeometry(220, 44, hIn, i * 1.7 + 0.5),
        1,
        1.0,
        0.0,
        1.2,
      ),
      material: mats.yanshanSnowMat,
      pos: [Math.cos(thetaIn) * 490, baseIn, Math.sin(thetaIn) * 490],
      rotY: -thetaIn + Math.PI * 0.5,
      attachment: 'ground',
      castShadow: false,
      noCollider: true,
      roamIgnore: true,
      skipCouplingField: true,
      skipContactAo: true,
    });

    const thetaOut = ((i + 0.5) / 12) * Math.PI * 2;
    const northOut = Math.max(0.32, 0.55 - 0.65 * Math.sin(thetaOut));
    const baseOut = Math.sin(thetaOut) < -0.18 ? -5.24 : -0.04;
    const hOut = (62 + northOut * 96) * (0.88 + detRand(i + 41) * 0.26);
    addSolidMesh(root, {
      name: `yanshan_peak_${i}`,
      geometry: stampPartMeta(
        createMountainRidgeMassifGeometry(275, 56, hOut, i * 2.3 + 4.1),
        1,
        1.0,
        0.0,
        1.2,
      ),
      material: mats.yanshanSnowMat,
      pos: [Math.cos(thetaOut) * 595, baseOut, Math.sin(thetaOut) * 595],
      rotY: -thetaOut + Math.PI * 0.5,
      attachment: 'ground',
      castShadow: false,
      noCollider: true,
      roamIgnore: true,
      skipCouplingField: true,
      skipContactAo: true,
    });
  }

  root.updateMatrixWorld(true);
  return { root, brazierPositions, incensePositions };
}

function normalizeModularFamilyKey(meshName: string): string {
  return meshName
    .replace(/_(?:w|e)(?:_\d+)?$/i, '')
    .replace(/_\d+$/i, '')
    .replace(/[-_]+$/, '');
}

function hashSeed(str: string, salt: number): number {
  const words = new Uint32Array(Math.min(16, str.length) + 1);
  for (let i = 0; i < Math.min(16, str.length); i++) words[i] = str.charCodeAt(i);
  words[words.length - 1] = salt >>> 0;
  return (fnv1a32(words, words.length) >>> 0) / 4294967295;
}

function bakeDeterministicYuhuangInstanceVariation(root: THREE.Object3D): void {
  bakeInstanceVariationAttribute(root);
  const byFamily = new Map<string, THREE.Mesh[]>();
  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh) || (obj as THREE.InstancedMesh).isInstancedMesh) return;
    if (!obj.visible || !obj.geometry?.getAttribute('position')) return;
    const key = normalizeModularFamilyKey(obj.name || 'mesh');
    const list = byFamily.get(key) ?? [];
    list.push(obj);
    byFamily.set(key, list);
  });

  const fract01 = (v: number): number => v - Math.floor(v);
  for (const [familyKey, members] of byFamily.entries()) {
    members.sort((a, b) => a.name.localeCompare(b.name));
    const h0 = hashSeed(familyKey, 0x13a7f1);
    const h1 = hashSeed(familyKey, 0x59c2b3);
    const h2 = hashSeed(familyKey, 0x9e3779);
    const h3 = hashSeed(familyKey, 0xd1b54a);

    for (let idx = 0; idx < members.length; idx++) {
      const m = members[idx];
      const u0 = fract01(h0 + idx * 0.61803398875);
      const u1 = fract01(h1 + idx * 0.75487766625);
      const u2 = fract01(h2 + idx * 0.56984029099);
      const u3 = fract01(h3 + idx * 0.38196601125);
      const weathering = 0.08 + u0 * 0.86;
      const warmth = u1 * 2.0 - 1.0;
      const roughOff = u2 * 2.0 - 1.0;
      const phase = u3;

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
        arr[o + 2] = roughOff;
        arr[o + 3] = phase;
      }
      attr.needsUpdate = true;
    }
  }
}

export async function buildLawScene(_datum: DatumSpec): Promise<THREE.Object3D> {
  const kit = await loadYuhuangKit({ upgradeNodeMaterials: false });
  const prep = prepareYuhuangKit(kit);
  const mats = createLightweightLawMaterials();
  return buildYuhuangWorldGroup(prep, mats).root;
}

export interface YuhuangBuiltScene extends BuiltLensScene {
  readonly lighting: YuhuangLightingRig;
  readonly kit: YuhuangKitBundle;
  readonly couplingField: WorldCouplingFieldHandle;
  readonly windUniforms: YuhuangWindUniforms;
  readonly brazierPositions: ReadonlyArray<readonly [number, number, number]>;
  readonly incensePositions: ReadonlyArray<readonly [number, number, number]>;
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
): Promise<YuhuangBuiltScene> {
  const scene = new THREE.Scene();
  scene.name = 'yuhuang_snow_bastion_scene';

  const kit = await loadYuhuangKit({ upgradeNodeMaterials: false });
  const prep = prepareYuhuangKit(kit);

  const placeholderMats = createLightweightLawMaterials();
  const assembled = buildYuhuangWorldGroup(prep, placeholderMats);
  const { root, brazierPositions, incensePositions } = assembled;
  scene.add(root);

  // 1. Camera-invariant 3D world-space contact seam refinement & occlusion bake
  // Single unfiltered pass keeps every solid mesh as both receiver and occluder (backdrop/outer skip via skipContactAo)
  root.updateMatrixWorld(true);
  bakeAutoContactOcclusion(root, {
    radius: 0.60,
    seamRadius: 0.24,
    junctionStrength: 0.74,
    minOcclusion: 0.34,
    embedTolerance: 0.032,
    writeVertexColor: false,
    wireMaterialAoNode: false,
    refineContactSeams: true,
    maxSeamEdgeMeters: 0.28,
    seamProximityMeters: 0.62,
  });

  // 2. Deterministic Weyl `aInstanceVar` variation across all repeated modular families
  bakeDeterministicYuhuangInstanceVariation(root);

  // 3. Dual-temperature Winter Dusk lighting + PhysicalSkyPMREM
  const lighting = attachYuhuangLighting(scene, datum, brazierPositions, ctx?.renderer);

  // 4. WorldCouplingField v2 (baked over Ring 1 fortress core for crisp contact history & bounce)
  const couplingField = buildWorldCouplingField(scene, {
    resolution: 256,
    bakeInstanceVariation: false,
    sunColor: 0xff9c30,
    sunIntensity: 1.65,
    shouldSkipMesh: (m) => Boolean(m.userData.skipCouplingField),
  });

  // 5. Shared GPU wind & relight uniforms wired to `mingSnowBastionPbr.ts`
  const windUniforms: YuhuangWindUniforms = {
    timeUniform: uniform(0.0),
    gustStrengthUniform: uniform(1.0),
    windDirUniform: uniform(new THREE.Vector3(0.72, -0.18, 0.67)),
  };
  const bounceActivityUniform = uniform(1.0);

  const sunRadAz = (datum.sun.azimuthDeg * Math.PI) / 180;
  const sunRadEl = (datum.sun.elevationDeg * Math.PI) / 180;
  const sunVec: readonly [number, number, number] = [
    Math.cos(sunRadEl) * Math.sin(sunRadAz),
    Math.sin(sunRadEl),
    Math.cos(sunRadEl) * Math.cos(sunRadAz),
  ];

  // Upgrade meshes onto `mingSnowBastionPbr.ts` (normalWrites === 1, shift-invariant!)
  const compoundMat = createMingFortressCompoundMaterial({
    name: 'yuhuang/fortress-compound-pbr',
    couplingField,
    sunDir: sunVec,
    masonryAlbedoTex: kit.masonryTrimTextures.albedo,
    masonryOrmTex: kit.masonryTrimTextures.orm,
    plaqueTexture: prep.plaqueTexture,
    timeUniform: windUniforms.timeUniform,
    gustStrengthUniform: windUniforms.gustStrengthUniform,
    windDirUniform: windUniforms.windDirUniform,
    bounceActivityUniform,
    groundBounceStrength: 0.45,
    snowAmount: 1.0,
    lanternIntensity: 3.1,
    emberIntensity: 4.8,
    latticeGlowIntensity: 0.62,
  });
  const backdropCompoundMat = createMingFortressCompoundMaterial({
    name: 'yuhuang/backdrop-oldtown-pbr',
    couplingField: null,
    sunDir: sunVec,
    masonryAlbedoTex: null,
    masonryOrmTex: null,
    plaqueTexture: null,
    snowAmount: 1.15,
    latticeGlowIntensity: 0.52,
    instanceVariationStrength: 1.15,
  });
  const snowGroundMat = createWindSculptedSnowGroundMaterial({
    name: 'yuhuang/wind-sculpted-snow',
    couplingField,
    sunDir: sunVec,
    bounceActivityUniform,
    rippleFreq: 0.34,
    glintStrength: 0.36,
  });
  const bluestoneMat = createCarvedBluestoneMaterial({
    name: 'yuhuang/carved-bluestone',
    couplingField,
    sunDir: sunVec,
    bounceActivityUniform,
    blockFreq: 0.92,
    snowAmount: 0.65,
  });
  const brickMat = createMingFortressBrickMaterial({
    name: 'yuhuang/fortress-brick',
    couplingField,
    sunDir: sunVec,
    bounceActivityUniform,
    courseFreqY: 4.6,
    brickFreqXZ: 2.25,
    groundBounceStrength: 0.36,
    snowAmount: 0.95,
  });
  const frozenIceMat = createFrozenMoatIceMaterial({
    name: 'yuhuang/frozen-moat-ice',
    couplingField,
    sunDir: sunVec,
    bounceActivityUniform,
    snowDustAmount: 0.38,
    crackStrength: 0.85,
  });
  const yanshanSnowMat = createWindSculptedSnowGroundMaterial({
    name: 'yuhuang/yanshan-mountains',
    couplingField: null,
    sunDir: sunVec,
    rippleFreq: 0.045,
    glintStrength: 0.14,
  });

  const upgradeMat = (orig: THREE.Material | THREE.Material[]): THREE.Material => {
    const m = Array.isArray(orig) ? orig[0] : orig;
    if (m === placeholderMats.compoundMat) return compoundMat;
    if (m === placeholderMats.backdropCompoundMat) return backdropCompoundMat;
    if (m === placeholderMats.snowGroundMat) return snowGroundMat;
    if (m === placeholderMats.bluestoneMat) return bluestoneMat;
    if (m === placeholderMats.brickMat) return brickMat;
    if (m === placeholderMats.frozenIceMat) return frozenIceMat;
    if (m === placeholderMats.yanshanSnowMat) return yanshanSnowMat;
    return m;
  };
  root.traverse((obj) => {
    if (obj instanceof THREE.Mesh) {
      obj.material = upgradeMat(obj.material);
    }
  });

  const postByCamera = new Map<THREE.Camera, AdaptivePostStackHandle & { dispose?: () => void }>();
  const renderBeauty = (
    renderer: WebGPURenderer,
    targetScene: THREE.Scene,
    camera: THREE.Camera,
  ): void => {
    let post = postByCamera.get(camera);
    if (!post) {
      post = createYuhuangPost(renderer, targetScene, camera, { enabled: true });
      postByCamera.set(camera, post);
    }
    post.render();
  };

  const syncRelight = (az: number, el: number): void => {
    lighting.setSunAzimuthDeg(az, el);
    const elRad = (Math.max(2, el) * Math.PI) / 180;
    bounceActivityUniform.value = THREE.MathUtils.clamp(
      Math.sin(elRad) / Math.sin((datum.sun.elevationDeg * Math.PI) / 180),
      0.35,
      1.35,
    );
  };

  scene.updateMatrixWorld(true);

  return {
    scene,
    root,
    datum,
    lighting,
    kit,
    couplingField,
    windUniforms,
    brazierPositions,
    incensePositions,
    toneMappingExposure: 1.0,
    setSunAzimuthDeg: (az: number) => syncRelight(az, datum.sun.elevationDeg),
    onRelight: (az: number, el: number) => syncRelight(az, el),
    renderBeauty,
    dispose(): void {
      for (const p of postByCamera.values()) p.dispose?.();
      postByCamera.clear();
      couplingField.dispose();
      lighting.dispose();
      prep.dispose();
      kit.dispose();
    },
  };
}

export default buildLensScene;
