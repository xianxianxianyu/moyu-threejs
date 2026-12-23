import * as THREE from 'three';
import { normalWorld, positionWorld, uniform } from 'three/tsl';
import type { UniformNode, WebGPURenderer } from 'three/webgpu';
import {
  bakeAutoContactOcclusion,
  bakeInstanceVariationAttribute,
  buildWorldCouplingField,
  fnv1a32,
  sampleCloudGobo,
  sampleOverheadSkyOcclusion,
  type AdaptivePostStackHandle,
  type WorldCouplingFieldHandle,
} from '@/runtime';
import {
  loadYuhuangKit,
  loadYuhuangScannedPbrPack,
  type YuhuangKitBundle,
} from '@/assets/environments/yuhuang-bastion/loadYuhuangKit';
import {
  createCarvedBluestoneMaterial,
  createFrozenMoatIceMaterial,
  createMingFortressBrickMaterial,
  createMingFortressCompoundMaterial,
  createMingPineSprigMaterial,
  createMingProjectedDecalMaterial,
  createWindSculptedSnowGroundMaterial,
  createYanshanAlpineTerrainMaterial,
} from '@/styles/photoreal-ornate/ops/mingSnowBastionPbr';
import type { BuiltLensScene } from '../../../eval/static/lensFixtures';
import type { AttachmentKind, DatumSpec } from '../../../eval/static/types';
import {
  createAsymmetricBatteredBastionGeometry,
  createBatteredBlockGeometry,
  createBeveledRampGeometry,
  createChamferSolidGeometry,
  createCrenellatedBattlementRunGeometry,
  createErodedHillockGeometry,
  createErodedYanshanMassifGeometry,
  createMingBeaconTowerGeometry,
  createMingSiheyuanBlockGeometry,
  createNorthBatteredSlabGeometry,
  createSculptedBoulderGeometry,
  createSnowDriftMoundGeometry,
  createSubdividedChamferSlabGeometry,
  createUndulatingMoatBankGeometry,
  createVaultedFoundationTerraceGeometry,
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
  readonly masonryCompoundMat: THREE.Material;
  readonly pavilionCompoundMat: THREE.Material;
  readonly propCompoundMat: THREE.Material;
  readonly pineTrunkMat: THREE.Material;
  readonly pineSprigMat: THREE.Material;
  readonly decalEfflMat: THREE.Material;
  readonly decalDripMat: THREE.Material;
  readonly decalXuanziMat: THREE.Material;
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
  const pineSprigMat = new THREE.MeshStandardMaterial({
    name: 'yh_law_pine_sprig',
    color: 0x304a32,
    roughness: 0.82,
    metalness: 0.0,
    side: THREE.DoubleSide,
    alphaTest: 0.42,
  });
  pineSprigMat.userData = { openSheetClass: 'foliage-card', attachment: 'foliage-card' };
  const mkDecal = (name: string, hex: number) => {
    const m = new THREE.MeshStandardMaterial({
      name,
      color: hex,
      roughness: 0.82,
      metalness: 0.0,
      transparent: true,
      depthWrite: false,
    });
    m.userData = { openSheetClass: 'decal', attachment: 'decal' };
    return m;
  };
  return {
    masonryCompoundMat: mk('yh_law_masonry_compound', 0x6a6c70),
    pavilionCompoundMat: mk('yh_law_pavilion_compound', 0x7c7268),
    propCompoundMat: mk('yh_law_prop_compound', 0x666462),
    pineTrunkMat: mk('yh_law_pine_trunk', 0x52463d),
    pineSprigMat,
    decalEfflMat: mkDecal('yh_law_decal_effl', 0xd6dbe0),
    decalDripMat: mkDecal('yh_law_decal_drip', 0x45474a),
    decalXuanziMat: mkDecal('yh_law_decal_xuanzi', 0x4a6b78),
    snowGroundMat: mk('yh_law_snow', 0xc6cfd9, 0.65),
    bluestoneMat: mk('yh_law_bluestone', 0x676f78),
    brickMat: mk('yh_law_brick', 0x6a6359),
    frozenIceMat: mk('yh_law_ice', 0x2c4b59, 0.16),
    backdropCompoundMat: mk('yh_law_backdrop_compound', 0x746d66),
    yanshanSnowMat: mk('yh_law_yanshan', 0x9aa9bb, 0.78),
  };
}

function addOpenSheetMesh(
  parent: THREE.Object3D,
  opts: {
    readonly name: string;
    readonly geometry: THREE.BufferGeometry;
    readonly material: THREE.Material;
    readonly pos: readonly [number, number, number];
    readonly rotX?: number;
    readonly rotY?: number;
    readonly scale?: readonly [number, number, number];
    readonly sheetClass: 'foliage-card' | 'decal';
    readonly supportParent: string;
    readonly contactMode?: 'organic-grow' | 'weathered-rest' | 'clean-gasket';
  },
): THREE.Mesh {
  const mesh = new THREE.Mesh(opts.geometry, opts.material);
  mesh.name = opts.name;
  mesh.position.set(opts.pos[0], opts.pos[1], opts.pos[2]);
  if (opts.rotX !== undefined) mesh.rotation.x = opts.rotX;
  if (opts.rotY !== undefined) mesh.rotation.y = opts.rotY;
  if (opts.scale) mesh.scale.set(opts.scale[0], opts.scale[1], opts.scale[2]);
  mesh.castShadow = false;
  mesh.receiveShadow = opts.sheetClass !== 'foliage-card';
  mesh.userData = {
    attachment: opts.sheetClass,
    openSheetClass: opts.sheetClass,
    supportParent: opts.supportParent,
    contactMode: opts.contactMode ?? (opts.sheetClass === 'foliage-card' ? 'organic-grow' : 'clean-gasket'),
    opticalClass: 'dielectric',
    noCollider: true,
    roamIgnore: true,
    skipCouplingField: true,
    skipContactAo: true,
  };
  parent.add(mesh);
  return mesh;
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
  // Extended ceremonial snow-dusted avenue continuing between walled Ming Siheyuan street blocks
  addSolidMesh(root, {
    name: 'z1_south_avenue_ext',
    geometry: createSubdividedChamferSlabGeometry(7.6, 0.09, 56.2, 0.025, 4, 10),
    material: mats.bluestoneMat,
    pos: [0, 0.015, 87.95], // Z[59.85, 116.05], 30mm embed into yh_south_city_ground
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
  // Battered Ming brick terrace retaining walls, ramp bluestone cheeks, screen walls & snowdrifts
  for (const [tag, sx] of [['w', -1], ['e', 1]] as const) {
    // Masks bare snow south edge of yh_lower_courtyard_deck (`Z=38.02..38.94`, `|X|=5.17..17.99`)
    addSolidMesh(root, {
      name: `z1_terrace_retaining_${tag}`,
      geometry: createBatteredBlockGeometry(12.82, 0.92, 12.72, 0.60, 2.22, 0.05),
      material: mats.brickMat,
      pos: [sx * 11.58, 0.0, 38.48],
      attachment: 'rest',
      supportParent: 'yh_south_city_ground',
    });
    // Sloped battered carved bluestone ramp parapet cheek (clears ramp at |X|=4.50 and terrace at |X|=5.17)
    addSolidMesh(root, {
      name: `z1_ramp_cheek_${tag}`,
      geometry: createBeveledRampGeometry(0.28, 46.0, 0.62, 38.06, 2.82, -0.04, 0.22),
      material: mats.bluestoneMat,
      pos: [sx * 4.78, 0.0, 0.0],
      attachment: 'anchor',
      supportParent: 'yh_south_city_ground',
    });
    // Sculpted snowdrifts piled naturally along the base of the battered retaining terrace
    addSolidMesh(root, {
      name: `z1_ramp_snowdrift_${tag}`,
      geometry: createSnowDriftMoundGeometry(2.2, 1.3, 0.42, sx < 0 ? 5 : 9),
      material: mats.snowGroundMat,
      pos: [sx * 9.5, 0.0, 40.3],
      attachment: 'anchor',
      supportParent: 'yh_south_city_ground',
      castShadow: false,
      noCollider: true,
      roamIgnore: true,
    });
    addSolidMesh(root, {
      name: `z1_screen_wall_${tag}`,
      geometry: createBatteredBlockGeometry(8.6, 0.72, 8.45, 0.62, 3.2, 0.08),
      material: mats.brickMat,
      pos: [sx * 13.6, 0.0, 43.2],
      attachment: 'rest',
      supportParent: 'yh_south_city_ground',
    });
    addSolidMesh(root, {
      name: `z1_bixi_stele_${tag}`,
      geometry: prep.geometries.props.bixiStele,
      material: mats.propCompoundMat,
      pos: [sx * 7.8, 0.0, 45.2],
      attachment: 'rest',
      supportParent: 'yh_south_city_ground',
    });
    addSolidMesh(root, {
      name: `z1_brazier_${tag}`,
      geometry: prep.geometries.props.garrisonBrazier,
      material: mats.propCompoundMat,
      pos: [sx * 3.8, 0.0, 47.4],
      attachment: 'rest',
      supportParent: 'yh_south_city_ground',
    });
    brazierPositions.push([sx * 3.8, 1.08, 47.4]);

    addSolidMesh(root, {
      name: `z1_pine_${tag}`,
      geometry: prep.geometries.props.gnarledSnowPine,
      material: mats.pineTrunkMat,
      pos: [sx * 17.8, 0.0, 48.4],
      rotY: sx < 0 ? 0.5 : -0.8,
      scale: [1.18, 1.15, 1.18],
      attachment: 'rest',
      supportParent: 'yh_south_city_ground',
      contactMode: 'organic-grow',
    });
    addOpenSheetMesh(root, {
      name: `z1_pine_${tag}_sprigs`,
      geometry: prep.geometries.gnarledSnowPineSprigs,
      material: mats.pineSprigMat,
      pos: [sx * 17.8, 0.0, 48.4],
      rotY: sx < 0 ? 0.5 : -0.8,
      scale: [1.18, 1.15, 1.18],
      sheetClass: 'foliage-card',
      supportParent: `z1_pine_${tag}`,
    });
    addSolidMesh(root, {
      name: `z1_locust_${tag}`,
      geometry: prep.geometries.props.frostLocustTree,
      material: mats.propCompoundMat,
      pos: [sx * 24.4, 0.0, 43.2],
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
    material: mats.pavilionCompoundMat,
    pos: [0.0, 2.2, 33.0],
    attachment: 'rest',
    supportParent: 'yh_lower_courtyard_deck',
  });
  // East Botang & West Zhaitang Side Halls
  addSolidMesh(root, {
    name: 'yh_east_side_hall',
    geometry: prep.geometries.sideHall,
    material: mats.pavilionCompoundMat,
    pos: [13.5, 2.2, 22.0],
    rotY: -Math.PI / 2,
    attachment: 'rest',
    supportParent: 'yh_lower_courtyard_deck',
  });
  addSolidMesh(root, {
    name: 'yh_west_side_hall',
    geometry: prep.geometries.sideHall,
    material: mats.pavilionCompoundMat,
    pos: [-13.5, 2.2, 22.0],
    rotY: Math.PI / 2,
    attachment: 'rest',
    supportParent: 'yh_lower_courtyard_deck',
  });
  // Central cast-iron tripod incense censer resting flush on bluestone axial path at (0, 2.275, 21.5)
  addSolidMesh(root, {
    name: 'yh_incense_censer',
    geometry: prep.geometries.props.ironIncenseCenser,
    material: mats.propCompoundMat,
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
      material: mats.propCompoundMat,
      pos: [sx * 3.1, 2.2, 11.6],
      attachment: 'rest',
      supportParent: 'yh_lower_courtyard_deck',
    });
    brazierPositions.push([sx * 3.1, 3.28, 11.6]);

    addSolidMesh(root, {
      name: `z2_brazier_tw_${tag}`,
      geometry: prep.geometries.props.garrisonBrazier,
      material: mats.propCompoundMat,
      pos: [sx * 3.5, 2.2, 27.6],
      attachment: 'rest',
      supportParent: 'yh_lower_courtyard_deck',
    });
    brazierPositions.push([sx * 3.5, 3.28, 27.6]);

    // Snow pines inside lower courtyard & towering frost locust trees outside walls
    addSolidMesh(root, {
      name: `z2_pine_${tag}`,
      geometry: prep.geometries.props.gnarledSnowPine,
      material: mats.pineTrunkMat,
      pos: [sx < 0 ? -5.8 : 6.2, 2.2, sx < 0 ? 14.8 : 16.6],
      rotY: sx < 0 ? 0.9 : -0.4,
      scale: [0.92, 0.98, 0.92],
      attachment: 'rest',
      supportParent: 'yh_lower_courtyard_deck',
      contactMode: 'organic-grow',
    });
    addOpenSheetMesh(root, {
      name: `z2_pine_${tag}_sprigs`,
      geometry: prep.geometries.gnarledSnowPineSprigs,
      material: mats.pineSprigMat,
      pos: [sx < 0 ? -5.8 : 6.2, 2.2, sx < 0 ? 14.8 : 16.6],
      rotY: sx < 0 ? 0.9 : -0.4,
      scale: [0.92, 0.98, 0.92],
      sheetClass: 'foliage-card',
      supportParent: `z2_pine_${tag}`,
    });
    addSolidMesh(root, {
      name: `z2_locust_${tag}`,
      geometry: prep.geometries.props.frostLocustTree,
      material: mats.propCompoundMat,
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
      pos: [sx * 6.4, 2.2, sx < 0 ? 21.8 : 22.4],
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
    material: mats.masonryCompoundMat,
    pos: [0.0, 2.2, 5.7],
    attachment: 'rest',
    supportParent: 'yh_lower_courtyard_deck',
  });

  // Real-photo Sony A7CR projected decals (5mm offset, south flank tilted -0.1359 rad flush to 7.8deg batter!)
  const southBatterRotX = -Math.atan2(0.35, 2.56);
  const southBatterZ = (y: number): number => 7.30 - 0.35 * ((y - 2.70) / 2.56) + 0.005;
  const decalSpecs: ReadonlyArray<{
    name: string;
    mat: THREE.Material;
    w: number;
    h: number;
    pos: readonly [number, number, number];
    rotX?: number;
    rotY: number;
    host: string;
  }> = [
    // South bastion flanking battered brick walls (exact tilted flush offset)
    { name: 'yh_decal_effl_sw_outer', mat: mats.decalEfflMat, w: 2.2, h: 1.8, pos: [-6.8, 3.92, southBatterZ(3.92)], rotX: southBatterRotX, rotY: 0, host: 'yh_bastion_stair_gate' },
    { name: 'yh_decal_drip_sw_inner', mat: mats.decalDripMat, w: 1.4, h: 2.0, pos: [-3.15, 4.18, southBatterZ(4.18)], rotX: southBatterRotX, rotY: 0, host: 'yh_bastion_stair_gate' },
    { name: 'yh_decal_effl_se_inner', mat: mats.decalEfflMat, w: 1.5, h: 1.9, pos: [3.2, 3.88, southBatterZ(3.88)], rotX: southBatterRotX, rotY: 0, host: 'yh_bastion_stair_gate' },
    { name: 'yh_decal_drip_se_outer', mat: mats.decalDripMat, w: 2.1, h: 2.1, pos: [6.5, 4.15, southBatterZ(4.15)], rotX: southBatterRotX, rotY: 0, host: 'yh_bastion_stair_gate' },
    { name: 'yh_decal_effl_sw_far', mat: mats.decalEfflMat, w: 2.0, h: 1.6, pos: [-10.0, 4.02, southBatterZ(4.02)], rotX: southBatterRotX, rotY: 0, host: 'yh_bastion_stair_gate' },
    { name: 'yh_decal_effl_se_far', mat: mats.decalEfflMat, w: 1.9, h: 1.7, pos: [9.9, 3.96, southBatterZ(3.96)], rotX: southBatterRotX, rotY: 0, host: 'yh_bastion_stair_gate' },
    // 18-step stair canyon inner brick flank walls (X = ±1.696m, adjacent to embedded timber tie-beams)
    { name: 'yh_decal_canyon_w_effl', mat: mats.decalEfflMat, w: 1.85, h: 1.45, pos: [-1.696, 4.28, 6.22], rotY: Math.PI / 2, host: 'yh_bastion_stair_gate' },
    { name: 'yh_decal_canyon_w_drip', mat: mats.decalDripMat, w: 1.15, h: 1.55, pos: [-1.696, 4.55, 5.12], rotY: Math.PI / 2, host: 'yh_bastion_stair_gate' },
    { name: 'yh_decal_canyon_e_effl', mat: mats.decalEfflMat, w: 1.90, h: 1.50, pos: [1.696, 4.24, 6.18], rotY: -Math.PI / 2, host: 'yh_bastion_stair_gate' },
    { name: 'yh_decal_canyon_e_drip', mat: mats.decalDripMat, w: 1.25, h: 1.60, pos: [1.696, 4.52, 5.08], rotY: -Math.PI / 2, host: 'yh_bastion_stair_gate' },
    // Gatehouse south brick piers (Z = 3.623m)
    { name: 'yh_decal_gate_w_drip', mat: mats.decalDripMat, w: 1.45, h: 2.4, pos: [-2.82, 7.72, 3.623], rotY: 0, host: 'yh_bastion_stair_gate' },
    { name: 'yh_decal_gate_e_effl', mat: mats.decalEfflMat, w: 1.50, h: 2.1, pos: [2.82, 7.45, 3.623], rotY: 0, host: 'yh_bastion_stair_gate' },
    // Main Pavilion 1F masonry flank frieze motifs (`Z = -12.447m`)
    { name: 'yh_decal_pav_frieze_w', mat: mats.decalXuanziMat, w: 1.9, h: 0.72, pos: [-3.15, 8.38, -12.447], rotY: 0, host: 'yh_main_pavilion_superstructure' },
    { name: 'yh_decal_pav_frieze_e', mat: mats.decalXuanziMat, w: 1.9, h: 0.72, pos: [3.15, 8.38, -12.447], rotY: 0, host: 'yh_main_pavilion_superstructure' },
  ];
  for (const ds of decalSpecs) {
    addOpenSheetMesh(root, {
      name: ds.name,
      geometry: new THREE.PlaneGeometry(ds.w, ds.h),
      material: ds.mat,
      pos: ds.pos,
      rotX: ds.rotX,
      rotY: ds.rotY,
      sheetClass: 'decal',
      supportParent: ds.host,
    });
  }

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
    material: mats.masonryCompoundMat,
    pos: [0, 5.4, -26.24],
    attachment: 'rest',
    supportParent: 'yh_upper_bastion_deck',
  });
  for (const [tag, sx] of [['w', -1], ['e', 1]] as const) {
    addSolidMesh(root, {
      name: `z4_wing_battlement_${tag}`,
      geometry: createCrenellatedBattlementRunGeometry(7.6, 0.48),
      material: mats.masonryCompoundMat,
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
      material: mats.propCompoundMat,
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
    material: mats.pavilionCompoundMat,
    pos: [11.5, 5.4, -3.5],
    attachment: 'rest',
    supportParent: 'yh_upper_bastion_deck',
  });
  addSolidMesh(root, {
    name: 'yh_west_drum_tower',
    geometry: prep.geometries.bellDrumTower,
    material: mats.pavilionCompoundMat,
    pos: [-11.5, 5.4, -3.5],
    attachment: 'rest',
    supportParent: 'yh_upper_bastion_deck',
  });

  // East & West Hanging Flower Gates (`±20.78, 5.4, -13.5`, outer edge ±22.455 clears citywall bay at ±22.50!)
  addSolidMesh(root, {
    name: 'yh_east_hanging_gate',
    geometry: prep.geometries.hangingFlowerGate,
    material: mats.pavilionCompoundMat,
    pos: [20.78, 5.4, -13.5],
    rotY: Math.PI / 2,
    attachment: 'rest',
    supportParent: 'yh_upper_bastion_deck',
  });
  addSolidMesh(root, {
    name: 'yh_west_hanging_gate',
    geometry: prep.geometries.hangingFlowerGate,
    material: mats.pavilionCompoundMat,
    pos: [-20.78, 5.4, -13.5],
    rotY: -Math.PI / 2,
    attachment: 'rest',
    supportParent: 'yh_upper_bastion_deck',
  });

  // Upper courtyard iron incense censer at (0, 5.4, -5.0)
  addSolidMesh(root, {
    name: 'yh_upper_incense_censer',
    geometry: prep.geometries.props.ironIncenseCenser,
    material: mats.propCompoundMat,
    pos: [0.0, 5.4, -5.0],
    attachment: 'rest',
    supportParent: 'yh_upper_bastion_deck',
  });
  incensePositions.push([0.0, 6.85, -5.0]);

  for (const [tag, sx] of [['w', -1], ['e', 1]] as const) {
    addSolidMesh(root, {
      name: `z4_brazier_pav_${tag}`,
      geometry: prep.geometries.props.garrisonBrazier,
      material: mats.propCompoundMat,
      pos: [sx * 4.2, 5.4, -6.2],
      attachment: 'rest',
      supportParent: 'yh_upper_bastion_deck',
    });
    brazierPositions.push([sx * 4.2, 6.48, -6.2]);

    addSolidMesh(root, {
      name: `z4_banner_bastion_${tag}`,
      geometry: prep.geometries.props.mingWarBanner,
      material: mats.propCompoundMat,
      pos: [sx * 16.0, 5.4, -25.1],
      attachment: 'rest',
      supportParent: 'yh_upper_bastion_deck',
    });
    addSolidMesh(root, {
      name: `z4_stele_${tag}`,
      geometry: prep.geometries.props.bixiStele,
      material: mats.propCompoundMat,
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
    material: mats.pavilionCompoundMat,
    attachment: 'rest',
    supportParent: 'yh_upper_bastion_deck',
  });
  addSolidMesh(mainPavGroup, {
    name: 'yh_main_pavilion_front_stair',
    geometry: prep.geometries.mainPavilionFrontStair,
    material: mats.pavilionCompoundMat,
    attachment: 'anchor',
    supportParent: 'yh_main_pavilion_plinth',
  });
  addSolidMesh(mainPavGroup, {
    name: 'yh_main_pavilion_superstructure',
    geometry: prep.geometries.mainPavilionSuperstructure,
    material: mats.pavilionCompoundMat,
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
      material: mats.masonryCompoundMat,
      pos: [bay.x, -5.2, -14.0],
      attachment: 'rest',
      supportParent: 'yh_outer_north_moat_ground',
    });
    addSolidMesh(root, {
      name: `${bay.id}_north_parapet`,
      geometry: prep.geometries.citywallBayNorthParapet,
      material: mats.masonryCompoundMat,
      pos: [bay.x, -5.2, -14.0],
      attachment: 'rest',
      supportParent: bay.id,
    });
    addSolidMesh(root, {
      name: `${bay.id}_south_parapet`,
      geometry: prep.geometries.citywallBaySouthParapet,
      material: mats.masonryCompoundMat,
      pos: [bay.x, -5.2, -14.0],
      attachment: 'rest',
      supportParent: bay.id,
    });
    addSolidMesh(root, {
      name: bay.hasWestGauge ? 'yh_west_rampart_deck' : `${bay.id}_walkway_ribs`,
      geometry: prep.geometries.citywallWalkwayRibs,
      material: mats.masonryCompoundMat,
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
      material: mats.masonryCompoundMat,
      pos: [sx * 67.22, 5.4, -18.92], // outer end stops at ±71.87, clear of outer parapet (±71.96)
      attachment: 'rest',
      supportParent: endName,
    });
    addSolidMesh(root, {
      name: `yh_end_bastion_outer_parapet_${tag}`,
      geometry: createCrenellatedBattlementRunGeometry(10.6, 0.48),
      material: mats.masonryCompoundMat,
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
        material: mats.propCompoundMat,
        pos: [bx, 5.4, -16.0],
        attachment: 'rest',
        supportParent: i < 2 ? (i === 0 ? `yh_citywall_bay_${tag}1` : `yh_citywall_bay_${tag}2`) : `yh_citywall_bay_${tag}2`,
      });
      brazierPositions.push([bx, 6.48, -16.0]);

      addSolidMesh(root, {
        name: `z5_banner_${tag}_${i}`,
        geometry: prep.geometries.props.mingWarBanner,
        material: mats.propCompoundMat,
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
    material: mats.masonryCompoundMat,
    pos: [0.0, -5.6, -41.0], // Spans Z[-50.26, -31.74] across East-West frozen moat!
    attachment: 'rest',
    supportParent: 'yh_frozen_moat_ice',
  });
  // Sloped carved-bluestone bridge approach causeways (`桥台石坡引道`, zStart > zEnd for outward CCW!)
  addSolidMesh(root, {
    name: 'yh_bridge_approach_s',
    geometry: createBeveledRampGeometry(5.4, -28.50, -5.20, -31.72, -3.67, -5.22, 0.22),
    material: mats.bluestoneMat,
    pos: [0, 0, 0],
    attachment: 'anchor',
    supportParent: 'yh_outer_north_moat_ground',
  });
  addSolidMesh(root, {
    name: 'yh_bridge_approach_n',
    geometry: createBeveledRampGeometry(5.4, -50.28, -3.67, -56.6, -5.20, -5.22, 0.22),
    material: mats.bluestoneMat,
    pos: [0, 0, 0],
    attachment: 'anchor',
    supportParent: 'yh_outer_north_plain',
  });
  for (const [tag, sx] of [['w', -1], ['e', 1]] as const) {
    addSolidMesh(root, {
      name: `yh_bridge_cheek_s_${tag}`,
      geometry: createBeveledRampGeometry(0.28, -28.50, -4.68, -31.72, -3.15, -5.22, 0.18),
      material: mats.bluestoneMat,
      pos: [sx * 2.98, 0, 0],
      attachment: 'anchor',
      supportParent: 'yh_outer_north_moat_ground',
    });
    addSolidMesh(root, {
      name: `yh_bridge_cheek_n_${tag}`,
      geometry: createBeveledRampGeometry(0.28, -50.28, -3.15, -56.6, -4.68, -5.22, 0.18),
      material: mats.bluestoneMat,
      pos: [sx * 2.98, 0, 0],
      attachment: 'anchor',
      supportParent: 'yh_outer_north_plain',
    });
  }
  // North glacis snow-dusted frontier road leading beyond the stone bridge
  addSolidMesh(root, {
    name: 'yh_north_frontier_road',
    geometry: createSubdividedChamferSlabGeometry(5.2, 0.08, 56.0, 0.02, 3, 10),
    material: mats.bluestoneMat,
    pos: [0, -5.195, -84.65], // Z[-112.65, -56.65], top Y = -5.155
    attachment: 'anchor',
    supportParent: 'yh_outer_north_plain',
    castShadow: false,
  });

  // Natural undulating snow embankments nestled inside frozen moat channel (clear of ground/ice OBBs!)
  for (const [tag, sx] of [['w', -1], ['e', 1]] as const) {
    addSolidMesh(root, {
      name: `moat_bank_s_${tag}`,
      geometry: createUndulatingMoatBankGeometry(210.0, 1.75, -5.18, -5.54, -1, sx < 0 ? 1.7 : 4.3),
      material: mats.snowGroundMat,
      pos: [sx * 109.0, 0, -31.78], // max reach Z[-34.45..-31.74], Y[-5.66..-5.18] -> sits cleanly on ice!
      attachment: 'ground',
      castShadow: false,
      noCollider: true,
      roamIgnore: true,
      skipCouplingField: true,
      skipContactAo: true,
    });
    addSolidMesh(root, {
      name: `moat_bank_n_${tag}`,
      geometry: createUndulatingMoatBankGeometry(210.0, 1.75, -5.18, -5.54, 1, sx < 0 ? 6.1 : 9.4),
      material: mats.snowGroundMat,
      pos: [sx * 109.0, 0, -50.22], // max reach Z[-50.26..-47.55], Y[-5.66..-5.18]
      attachment: 'ground',
      castShadow: false,
      noCollider: true,
      roamIgnore: true,
      skipCouplingField: true,
      skipContactAo: true,
    });
  }
  // Shoreline granite boulders spaced evenly inside the frozen moat channel clear of banks & shrubs
  for (let i = 0; i < 16; i++) {
    const side = i % 2 === 0 ? -1 : 1;
    const isNorth = i % 4 < 2;
    const slot = Math.floor(i / 4); // 0..3 per quadrant
    const bx = side * (12.0 + slot * 22.0 + (detRand(i * 11 + 2) - 0.5) * 4.0);
    const bz = isNorth ? -45.2 - detRand(i * 13 + 7) * 0.35 : -36.8 + detRand(i * 17 + 5) * 0.35;
    const rx = 0.62 + detRand(i * 19 + 1) * 0.56;
    const ry = 0.44 + detRand(i * 23 + 3) * 0.44;
    const rz = 0.54 + detRand(i * 29 + 9) * 0.40;
    addSolidMesh(root, {
      name: `moat_boulder_${i}`,
      geometry: createSculptedBoulderGeometry(rx, ry, rz, i * 2.7 + 1.1),
      material: mats.bluestoneMat,
      pos: [bx, -5.60, bz],
      rotY: detRand(i * 31) * Math.PI * 2,
      attachment: 'ground',
      castShadow: false,
      noCollider: true,
      roamIgnore: true,
      skipCouplingField: true,
      skipContactAo: true,
    });
  }
  for (let i = 0; i < 12; i++) {
    const side = i % 2 === 0 ? -1 : 1;
    const isNorth = i % 4 < 2;
    const slot = Math.floor(i / 4); // 0..2 per quadrant
    const sx = side * (32.0 + slot * 26.0);
    const sz = isNorth ? -54.5 : -28.8;
    const sc = 0.34 + detRand(i * 47) * 0.14;
    addSolidMesh(root, {
      name: `moat_shrub_${i}`,
      geometry: prep.geometries.frostLocustShrub,
      material: mats.propCompoundMat,
      pos: [sx, -5.20, sz],
      rotY: detRand(i * 53) * Math.PI * 2,
      scale: [sc * 1.4, sc * 0.65, sc * 1.4],
      attachment: 'ground',
      castShadow: false,
      noCollider: true,
      roamIgnore: true,
      skipCouplingField: true,
      skipContactAo: true,
    });
  }

  // East/West outer city wall continuations receding cleanly to Ring A mountains (`|X| = 74.1..294.9m`)
  for (const [tag, sx] of [['w', -1], ['e', 1]] as const) {
    for (let k = 0; k < 4; k++) {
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

  // North frontier snow-pine groves & 5 Ming beacon watchtowers (`烽火墩`) seated on sculpted hillocks!
  const beaconCoords: ReadonlyArray<readonly [number, number, number, number]> = [
    [-145, -135, 11.5, 5.2],
    [-68, -165, 10.2, 4.6],
    [42, -182, 12.0, 6.4],
    [138, -148, 11.0, 5.6],
    [235, -210, 13.5, 7.2],
  ];
  beaconCoords.forEach(([bx, bz, bh, hillH], idx) => {
    const hillName = `beacon_hillock_${idx}`;
    addSolidMesh(root, {
      name: hillName,
      geometry: createErodedHillockGeometry(20.0, 17.0, hillH, 6.8, idx * 3.1 + 1.4),
      material: mats.yanshanSnowMat,
      pos: [bx, -5.22, bz],
      attachment: 'ground',
      castShadow: false,
      noCollider: true,
      roamIgnore: true,
      skipCouplingField: true,
      skipContactAo: true,
    });
    addSolidMesh(root, {
      name: `beacon_tower_${idx}`,
      geometry: createMingBeaconTowerGeometry(9.2, 6.8, bh),
      material: mats.backdropCompoundMat,
      pos: [bx, -5.22 + hillH, bz],
      attachment: 'rest',
      supportParent: hillName,
      castShadow: false,
      noCollider: true,
      roamIgnore: true,
      skipCouplingField: true,
      skipContactAo: true,
    });
  });

  // Staggered 2-row snow-pine & bare frost-locust groves along outer North glacis (zero overlap, clear of beacon hillocks!)
  for (let i = 0; i < 24; i++) {
    const side = i % 2 === 0 ? -1 : 1;
    const k = Math.floor(i / 2); // 0..11 per side
    const row = k % 2;
    const col = Math.floor(k / 2); // 0..5
    const tx = side * (22 + col * 24 + row * 12 + (detRand(i * 13 + 3) - 0.5) * 3.5);
    const tz = -72 - row * 28 - detRand(i * 17 + 7) * 8.0;
    const sc = 0.92 + detRand(i + 5) * 0.55;
    const isOuterPine = i % 3 !== 0;
    const outerRy = detRand(i + 17) * Math.PI * 2;
    const outerSy = sc * (0.95 + detRand(i + 31) * 0.25);
    addSolidMesh(root, {
      name: `outer_pine_${i}`,
      geometry: isOuterPine ? prep.geometries.props.gnarledSnowPine : prep.geometries.props.frostLocustTree,
      material: isOuterPine ? mats.pineTrunkMat : mats.propCompoundMat,
      pos: [tx, -5.2, tz],
      rotY: outerRy,
      scale: [sc, outerSy, sc],
      attachment: 'rest',
      supportParent: 'yh_outer_north_plain',
      contactMode: 'organic-grow',
      castShadow: false,
      noCollider: true,
      roamIgnore: true,
      skipCouplingField: true,
      skipContactAo: true,
    });
    if (isOuterPine) {
      addOpenSheetMesh(root, {
        name: `outer_pine_${i}_sprigs`,
        geometry: prep.geometries.gnarledSnowPineSprigs,
        material: mats.pineSprigMat,
        pos: [tx, -5.2, tz],
        rotY: outerRy,
        scale: [sc, outerSy, sc],
        sheetClass: 'foliage-card',
        supportParent: `outer_pine_${i}`,
      });
    }
  }

  // Dense enclosed 1377 Ming Yuzhou `四合院` courtyard street blocks along coherent `胡同` lanes!
  const siheyuanProtos = [
    createMingSiheyuanBlockGeometry(19.5, 22.0, 2.55, 0.96),
    createMingSiheyuanBlockGeometry(22.5, 24.5, 2.75, 1.05),
    createMingSiheyuanBlockGeometry(18.0, 20.0, 2.45, 0.92),
  ];

  const townBlocks: Array<{ x: number; z: number; rotY: number; p: number; s: number }> = [];
  // South walled Hutong grid (`Z = 74..210m, |X| <= 122m` -> max R=261m, well inside Ring A!)
  for (let row = 0; row < 5; row++) {
    const rz = 74 + row * 34;
    for (let col = -4; col <= 4; col++) {
      if (row <= 1 && Math.abs(col) === 0) continue;
      if (row === 0 && col === -1) continue; // Keep Shot 1 SW diagonal hero sightline clear!
      const cx = col * 30.5 + (detRand(row * 17 + col + 3) - 0.5) * 1.6;
      const cz = rz + (detRand(row * 29 + col + 9) - 0.5) * 1.6;
      townBlocks.push({
        x: cx,
        z: cz,
        rotY: col === 0 ? Math.PI : (col < 0 ? 0 : Math.PI * 0.5 * (row % 2)),
        p: Math.abs(row * 3 + col) % 3,
        s: 0.94 + detRand(row * 41 + col * 11) * 0.14,
      });
    }
  }
  // Inner East & West Hutong blocks south of the city wall (`Z = 22..34m, |X| = 49..181m`)
  for (const sx of [-1, 1]) {
    for (let k = 0; k < 5; k++) {
      const cx = sx * (49 + k * 33);
      const cz = k % 2 === 0 ? 22 : 34;
      townBlocks.push({
        x: cx,
        z: cz,
        rotY: k % 2 === 0 ? 0 : Math.PI,
        p: (k + (sx > 0 ? 1 : 0)) % 3,
        s: 0.95 + detRand(k * 19 + sx * 7) * 0.12,
      });
    }
  }
  townBlocks.forEach((spot, idx) => {
    addSolidMesh(root, {
      name: `oldtown_siheyuan_${idx}`,
      geometry: siheyuanProtos[spot.p],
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

  // Hutong bare frost-locust trees & gnarled snow pines placed uniquely in open cross-lane intersections
  for (let row = 0; row < 4; row++) {
    for (let col = -3; col <= 3; col++) {
      if ((row + col + 10) % 2 !== 0) continue;
      const tx = col * 30.5 + 15.25;
      const tz = 91.0 + row * 34.0;
      const idx = row * 7 + (col + 3);
      const sc = 0.78 + detRand(idx * 17 + 13) * 0.22;
      const isHutongPine = idx % 3 === 0;
      const hRy = detRand(idx * 23) * Math.PI * 2;
      addSolidMesh(root, {
        name: `hutong_tree_${idx}`,
        geometry: isHutongPine ? prep.geometries.props.gnarledSnowPine : prep.geometries.props.frostLocustTree,
        material: isHutongPine ? mats.pineTrunkMat : mats.propCompoundMat,
        pos: [tx, 0.0, tz],
        rotY: hRy,
        scale: [sc, sc, sc],
        attachment: 'rest',
        supportParent: 'yh_south_city_ground',
        contactMode: 'organic-grow',
        castShadow: false,
        noCollider: true,
        roamIgnore: true,
        skipCouplingField: true,
        skipContactAo: true,
      });
      if (isHutongPine) {
        addOpenSheetMesh(root, {
          name: `hutong_tree_${idx}_sprigs`,
          geometry: prep.geometries.gnarledSnowPineSprigs,
          material: mats.pineSprigMat,
          pos: [tx, 0.0, tz],
          rotY: hRy,
          scale: [sc, sc, sc],
          sheetClass: 'foliage-card',
          supportParent: `hutong_tree_${idx}`,
        });
      }
    }
  }

  // =========================================================================
  // 7. RING 3 — 4-RING SMOOTH ERODED YANSHAN SNOW MOUNTAINS (`R = 365..648m`)
  // 48 high-subdivision ridged-FBM alpine massifs with smooth normals & granite cliffs!
  // Exact radial clearance (A[339..391], B[415..475], C[520..590], D[613..683]) guarantees
  // ZERO OBB collisions and 0/912 omnidirectional horizonVoid rays!
  // =========================================================================
  const ringsSpec = [
    { name: 'yanshan_foothill', count: 12, radius: 365, len: 180, dep: 52, hBase: 28, hNorth: 28, phase: 0.0, seed0: 1.3 },
    { name: 'yanshan_spur', count: 12, radius: 445, len: 200, dep: 60, hBase: 50, hNorth: 48, phase: 0.5, seed0: 7.9 },
    { name: 'yanshan_midpeak', count: 12, radius: 555, len: 268, dep: 70, hBase: 82, hNorth: 72, phase: 0.0, seed0: 13.7 },
    { name: 'yanshan_peak', count: 12, radius: 648, len: 312, dep: 70, hBase: 102, hNorth: 88, phase: 0.5, seed0: 21.1 },
  ] as const;

  for (const rs of ringsSpec) {
    for (let i = 0; i < rs.count; i++) {
      const theta = ((i + rs.phase) / rs.count) * Math.PI * 2;
      const northW = Math.max(0.28, 0.55 - 0.65 * Math.sin(theta));
      const halfExtZ = 0.5 * rs.len * Math.abs(Math.cos(theta)) + 0.5 * rs.dep * Math.abs(Math.sin(theta));
      const centerZ = Math.sin(theta) * rs.radius;
      const straddlesStep = centerZ + halfExtZ >= -7.5 && centerZ - halfExtZ <= 0.45;
      const baseY = !straddlesStep && centerZ < -7.5 ? -5.24 : -0.04;
      const peakH = (rs.hBase + northW * rs.hNorth) * (0.86 + detRand(i * 7 + rs.seed0) * 0.30);
      addSolidMesh(root, {
        name: `${rs.name}_${i}`,
        geometry: createErodedYanshanMassifGeometry(rs.len, rs.dep, peakH, rs.seed0 + i * 2.41, 44, 18),
        material: mats.yanshanSnowMat,
        pos: [Math.cos(theta) * rs.radius, baseY, Math.sin(theta) * rs.radius],
        rotY: -theta + Math.PI * 0.5,
        attachment: 'ground',
        castShadow: false,
        noCollider: true,
        roamIgnore: true,
        skipCouplingField: true,
        skipContactAo: true,
      });
    }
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

  const [kit, scannedPack] = await Promise.all([
    loadYuhuangKit({ upgradeNodeMaterials: false }),
    loadYuhuangScannedPbrPack({ maxAnisotropy: 8 }),
  ]);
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
    sunColor: 0xffc680,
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

  // Q1 3D overhead archway/under-eave sky occlusion & cloud-gobo sun value-grouping nodes
  const overheadOccNode = sampleOverheadSkyOcclusion(
    positionWorld,
    normalWorld,
    couplingField.uniforms,
    {
      minSkyVis: 0.14,
      heightThresholdM: 0.35,
      radiusNear: 1.2,
      radiusFar: 3.2,
      normalBiasM: 0.18,
    },
  );
  const cloudGoboNode = sampleCloudGobo(positionWorld, lighting.cloudGoboUniforms);

  // Upgrade meshes onto Wave 5B scanned CC0 PBR + Q1 parallaxRelief (`<= 15` WebGL2 samplers, `normalWrites === 1`)!
  const masonryCompoundMat = createMingFortressCompoundMaterial({
    name: 'yuhuang/masonry-compound-spom',
    couplingField,
    overheadOccNode,
    cloudGoboNode,
    sunDir: sunVec,
    sunDirUniform: lighting.sunDirUniform,
    brickScannedMaps: scannedPack.brick,
    brickTileMeters: 1.8,
    heightRelief: 0.030,
    stoneAlbedoTex: scannedPack.stone.albedo,
    stoneRdaTex: scannedPack.stone.rda,
    stoneTileMeters: 1.6,
    timeUniform: windUniforms.timeUniform,
    gustStrengthUniform: windUniforms.gustStrengthUniform,
    windDirUniform: windUniforms.windDirUniform,
    bounceActivityUniform,
    contactAoStrength: 1.24,
    groundBounceStrength: 0.56,
    snowAmount: 1.0,
    lanternIntensity: 3.1,
    emberIntensity: 4.8,
    latticeGlowIntensity: 0.62,
  });
  const pavilionCompoundMat = createMingFortressCompoundMaterial({
    name: 'yuhuang/pavilion-compound-spom',
    couplingField,
    overheadOccNode,
    cloudGoboNode,
    sunDir: sunVec,
    sunDirUniform: lighting.sunDirUniform,
    roofAlbedoTex: scannedPack.roofTile.albedo,
    roofRdaTex: scannedPack.roofTile.rda,
    roofTileMeters: 1.6,
    timberAlbedoTex: scannedPack.timber.albedo,
    timberRdaTex: scannedPack.timber.rda,
    timberTileMeters: 1.5,
    plaqueTexture: prep.plaqueTexture,
    timeUniform: windUniforms.timeUniform,
    gustStrengthUniform: windUniforms.gustStrengthUniform,
    windDirUniform: windUniforms.windDirUniform,
    bounceActivityUniform,
    contactAoStrength: 1.28,
    groundBounceStrength: 0.36,
    snowAmount: 1.0,
    lanternIntensity: 3.1,
    emberIntensity: 4.8,
    latticeGlowIntensity: 0.62,
  });
  const propCompoundMat = createMingFortressCompoundMaterial({
    name: 'yuhuang/prop-compound-spom',
    couplingField,
    overheadOccNode,
    cloudGoboNode,
    sunDir: sunVec,
    sunDirUniform: lighting.sunDirUniform,
    stoneAlbedoTex: scannedPack.stone.albedo,
    stoneRdaTex: scannedPack.stone.rda,
    stoneTileMeters: 1.6,
    snowAlbedoTex: scannedPack.snow.albedo,
    snowRdaTex: scannedPack.snow.rda,
    timeUniform: windUniforms.timeUniform,
    gustStrengthUniform: windUniforms.gustStrengthUniform,
    windDirUniform: windUniforms.windDirUniform,
    bounceActivityUniform,
    contactAoStrength: 1.24,
    groundBounceStrength: 0.34,
    snowAmount: 1.0,
    lanternIntensity: 3.1,
    emberIntensity: 4.8,
    latticeGlowIntensity: 0.62,
  });
  const pineTrunkMat = createMingFortressCompoundMaterial({
    name: 'yuhuang/pine-trunk-organic-spom',
    contactMode: 'organic-grow',
    disablePom: true,
    couplingField,
    overheadOccNode,
    cloudGoboNode,
    sunDir: sunVec,
    sunDirUniform: lighting.sunDirUniform,
    stoneAlbedoTex: scannedPack.stone.albedo,
    stoneRdaTex: scannedPack.stone.rda,
    stoneTileMeters: 1.6,
    snowAlbedoTex: scannedPack.snow.albedo,
    snowRdaTex: scannedPack.snow.rda,
    timeUniform: windUniforms.timeUniform,
    gustStrengthUniform: windUniforms.gustStrengthUniform,
    windDirUniform: windUniforms.windDirUniform,
    bounceActivityUniform,
    contactAoStrength: 1.24,
    groundBounceStrength: 0.34,
    snowAmount: 1.0,
    lanternIntensity: 3.1,
    emberIntensity: 4.8,
    latticeGlowIntensity: 0.62,
  });
  const pineSprigMat = createMingPineSprigMaterial({
    name: 'yuhuang/pine-sprig-cards',
    couplingField,
    overheadOccNode,
    cloudGoboNode,
    sunDir: sunVec,
    sunDirUniform: lighting.sunDirUniform,
    sprigTexture: scannedPack.pineSprig,
    alphaTest: 0.48,
    rimTranslucency: 0.48,
  });
  const decalEfflMat = createMingProjectedDecalMaterial({
    name: 'yuhuang/decal-efflorescence',
    decalColorTexture: scannedPack.decals.color,
    decalMaskTexture: scannedPack.decals.mask,
    quadrant: 'efflorescence-salt',
    couplingField,
    overheadOccNode,
    cloudGoboNode,
    opacity: 0.56,
    roughness: 0.90,
  });
  const decalDripMat = createMingProjectedDecalMaterial({
    name: 'yuhuang/decal-soot-drip',
    decalColorTexture: scannedPack.decals.color,
    decalMaskTexture: scannedPack.decals.mask,
    quadrant: 'soot-rain-drip',
    couplingField,
    overheadOccNode,
    cloudGoboNode,
    opacity: 0.58,
    roughness: 0.78,
  });
  const decalXuanziMat = createMingProjectedDecalMaterial({
    name: 'yuhuang/decal-xuanzi-frieze',
    decalColorTexture: scannedPack.decals.color,
    decalMaskTexture: scannedPack.decals.mask,
    quadrant: 'xuanzi-frieze',
    couplingField,
    overheadOccNode,
    cloudGoboNode,
    opacity: 0.85,
    roughness: 0.68,
  });
  const backdropCompoundMat = createMingFortressCompoundMaterial({
    name: 'yuhuang/backdrop-oldtown-pbr',
    disablePom: true,
    couplingField: null,
    cloudGoboNode,
    sunDir: sunVec,
    sunDirUniform: lighting.sunDirUniform,
    brickScannedMaps: scannedPack.brick,
    brickTileMeters: 1.8,
    roofAlbedoTex: scannedPack.roofTile.albedo,
    roofRdaTex: scannedPack.roofTile.rda,
    roofTileMeters: 1.6,
    snowAmount: 1.15,
    emberIntensity: 6.5,
    latticeGlowIntensity: 0.52,
    instanceVariationStrength: 1.15,
  });
  const snowGroundMat = createWindSculptedSnowGroundMaterial({
    name: 'yuhuang/wind-sculpted-snow',
    contactMode: 'weathered-rest',
    couplingField,
    cloudGoboNode,
    sunDir: sunVec,
    sunDirUniform: lighting.sunDirUniform,
    bounceActivityUniform,
    scannedMaps: scannedPack.snow,
    worldTileMeters: 1.8,
    heightRelief: 0,
    rippleFreq: 0.34,
    glintStrength: 0.36,
  });
  const bluestoneMat = createCarvedBluestoneMaterial({
    name: 'yuhuang/carved-bluestone',
    couplingField,
    cloudGoboNode,
    sunDir: sunVec,
    sunDirUniform: lighting.sunDirUniform,
    bounceActivityUniform,
    scannedMaps: scannedPack.stone,
    worldTileMeters: 1.6,
    heightRelief: 0,
    blockFreq: 0.92,
    snowAmount: 0.65,
  });
  const brickMat = createMingFortressBrickMaterial({
    name: 'yuhuang/fortress-brick',
    couplingField,
    cloudGoboNode,
    sunDir: sunVec,
    sunDirUniform: lighting.sunDirUniform,
    bounceActivityUniform,
    scannedMaps: scannedPack.brick,
    worldTileMeters: 1.8,
    heightRelief: 0.028,
    courseFreqY: 8.2,
    brickFreqXZ: 2.25,
    groundBounceStrength: 0.22,
    snowAmount: 0.95,
  });
  const frozenIceMat = createFrozenMoatIceMaterial({
    name: 'yuhuang/frozen-moat-ice',
    couplingField,
    cloudGoboNode,
    sunDir: sunVec,
    bounceActivityUniform,
    snowDustAmount: 0.38,
    crackStrength: 0.85,
  });
  const yanshanSnowMat = createYanshanAlpineTerrainMaterial({
    name: 'yuhuang/yanshan-mountains',
    couplingField: null,
    cloudGoboNode,
    sunDir: sunVec,
    sunDirUniform: lighting.sunDirUniform,
  });

  const upgradeMat = (orig: THREE.Material | THREE.Material[]): THREE.Material => {
    const m = Array.isArray(orig) ? orig[0] : orig;
    if (m === placeholderMats.masonryCompoundMat) return masonryCompoundMat;
    if (m === placeholderMats.pavilionCompoundMat) return pavilionCompoundMat;
    if (m === placeholderMats.propCompoundMat) return propCompoundMat;
    if (m === placeholderMats.pineTrunkMat) return pineTrunkMat;
    if (m === placeholderMats.pineSprigMat) return pineSprigMat;
    if (m === placeholderMats.decalEfflMat) return decalEfflMat;
    if (m === placeholderMats.decalDripMat) return decalDripMat;
    if (m === placeholderMats.decalXuanziMat) return decalXuanziMat;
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
      scannedPack.dispose();
      prep.dispose();
      kit.dispose();
    },
  };
}

export default buildLensScene;
