import * as THREE from 'three';
import {
  abs,
  cameraPosition,
  clamp,
  color,
  dot,
  emissive,
  exp,
  float,
  fract,
  max,
  min,
  mix,
  mrt,
  normalView,
  normalWorld,
  output,
  pass,
  perspectiveDepthToViewZ,
  positionWorld,
  renderOutput,
  screenUV,
  sin,
  smoothstep,
  uniform,
  vec2,
  vec3,
  vec4,
} from 'three/tsl';
import { ao as gtaoPass } from 'three/addons/tsl/display/GTAONode.js';
import { bloom as bloomPass } from 'three/addons/tsl/display/BloomNode.js';
import { smaa as smaaPass } from 'three/addons/tsl/display/SMAANode.js';
import {
  MeshBasicNodeMaterial,
  MeshPhysicalNodeMaterial,
  MeshStandardNodeMaterial,
  RenderPipeline,
  type Node,
  type WebGPURenderer,
} from 'three/webgpu';
import {
  bumpNormal,
  getVolumeNoiseLUT,
  lutCellDist,
  lutFbm,
} from '@/runtime';
import {
  buildPositiveStationBayGroup,
  createCrossedFoliageCardClusterGeometry,
  createStationBayDatum,
} from './lawFixtures';
import type { ContactMode, DatumSpec, LensId, OpticalClass } from './types';

function hexVec3(hex: number): Node<'vec3'> {
  const c = new THREE.Color(hex);
  return vec3(c.r, c.g, c.b);
}

export interface BuiltLensScene {
  readonly scene: THREE.Scene;
  readonly root: THREE.Object3D;
  readonly datum: DatumSpec;
  readonly setSunAzimuthDeg: (azimuthDeg: number) => void;
  readonly onRelight?: (
    sunAzimuthDeg: number,
    sunElevationDeg: number,
    renderer: WebGPURenderer,
  ) => void | Promise<void>;
  readonly renderBeauty?: (
    renderer: WebGPURenderer,
    scene: THREE.Scene,
    camera: THREE.Camera,
  ) => void | Promise<void>;
  readonly toneMappingExposure?: number;
  readonly dispose?: () => void;
}

export interface LensFixtureMeta {
  readonly id: string;
  readonly lens: LensId;
  readonly expectPass: boolean;
  readonly clayHierarchy?: boolean;
  readonly expectRenderBeautyHook?: boolean;
  readonly expectedRules?: ReadonlyArray<{
    rule: string;
    mesh: string;
    owner: 'GEOMETRY' | 'LAYOUT' | 'MATERIAL' | 'LIGHT';
  }>;
}

export const LENS_SELF_TEST_FIXTURES: readonly LensFixtureMeta[] = [
  {
    id: 'pos_photoreal_station',
    lens: 'photoreal',
    expectPass: true,
    expectRenderBeautyHook: true,
  },
  {
    id: 'pos_anime_station',
    lens: 'anime',
    expectPass: true,
    expectRenderBeautyHook: true,
  },
  {
    id: 'neg_anti_cab_plastic_floor',
    lens: 'photoreal',
    expectPass: false,
    expectedRules: [
      { rule: 'SURFACE_ROUGHNESS_VARIANCE', mesh: 'platform_deck', owner: 'MATERIAL' },
    ],
  },
  {
    id: 'neg_photoreal_albedo_and_midmetal',
    lens: 'photoreal',
    expectPass: false,
    expectedRules: [
      { rule: 'ALBEDO_PHYSICAL_BAND', mesh: 'station_back_wall', owner: 'MATERIAL' },
      { rule: 'METALLIC_POLARIZATION', mesh: 'canopy_col_01', owner: 'MATERIAL' },
    ],
  },
  {
    id: 'neg_anime_noisy_microbump',
    lens: 'anime',
    expectPass: false,
    expectedRules: [
      { rule: 'MICRO_NORMAL_HF_BOUND', mesh: 'station_back_wall', owner: 'MATERIAL' },
    ],
  },
  {
    id: 'neg_relight_baked_shadow',
    lens: 'photoreal',
    expectPass: false,
    expectedRules: [
      { rule: 'RELIGHT_BAKED_SHADOW_FREEZE', mesh: 'platform_deck', owner: 'LIGHT' },
    ],
  },
  // NEW Rule 3A Negative: Washed-out flat lighting & missing warm-key/cool-shadow hue separation
  {
    id: 'neg_washed_out_key_shadow',
    lens: 'photoreal',
    expectPass: false,
    expectedRules: [
      { rule: 'KEY_SHADOW_CONTRAST_AND_CONTACT_SEAM', mesh: 'platform_coping_edge', owner: 'LIGHT' },
    ],
  },
  // NEW Rule 3B Negative: Foreground prop (`station_planter`, 0.5%..1.9% screen share) missing 3D concave contact AO
  {
    id: 'neg_missing_fg_prop_contact_ao',
    lens: 'photoreal',
    expectPass: false,
    expectedRules: [
      { rule: 'KEY_SHADOW_CONTRAST_AND_CONTACT_SEAM', mesh: 'station_planter', owner: 'LIGHT' },
    ],
  },
  // NEW Rule 4A Negative: Flat cardboard/sticker `transmissive` water puddle (`opticalClass === 'transmissive'`)
  {
    id: 'neg_flat_transmissive_cardboard',
    lens: 'photoreal',
    expectPass: false,
    expectedRules: [
      { rule: 'TRANSMISSIVE_AND_GRAZING_OPTICS', mesh: 'platform_rain_puddle', owner: 'MATERIAL' },
    ],
  },
  // NEW Rule 4B Negative: Dead-Lambertian chalk column (`roughness <= 0.45`, zero grazing Fresnel/specular lobe)
  {
    id: 'neg_dead_grazing_chalk_metal',
    lens: 'photoreal',
    expectPass: false,
    expectedRules: [
      { rule: 'TRANSMISSIVE_AND_GRAZING_OPTICS', mesh: 'rail_inner_l', owner: 'MATERIAL' },
    ],
  },
  // NEW Rule 5 Negative: Pure isotropic 3D Perlin cloud noise pretending to be surface craft
  {
    id: 'neg_isotropic_perlin_cloud_craft',
    lens: 'photoreal',
    expectPass: false,
    expectedRules: [
      { rule: 'STRUCTURED_CRAFT_OVER_ISOTROPIC_NOISE', mesh: 'station_back_wall', owner: 'MATERIAL' },
    ],
  },
  // v3 Rule 6A Negative: Cloned modular instances in Photoreal (`INSTANCE_VARIATION`)
  {
    id: 'neg_photoreal_cloned_instances',
    lens: 'photoreal',
    expectPass: false,
    expectedRules: [
      { rule: 'INSTANCE_VARIATION', mesh: 'sleeper', owner: 'MATERIAL' },
    ],
  },
  // v3 Rule 6B Negative: Cloned modular instances in Anime (`INSTANCE_VARIATION`)
  {
    id: 'neg_anime_cloned_instances',
    lens: 'anime',
    expectPass: false,
    expectedRules: [
      { rule: 'INSTANCE_VARIATION', mesh: 'sleeper', owner: 'MATERIAL' },
    ],
  },
  // v3 Rule 7A Negative: Missing 2-body inter-object radiometric bounce / color bleed (`CROSS_BOUNDARY_COUPLING`)
  {
    id: 'neg_photoreal_missing_bounce_coupling',
    lens: 'photoreal',
    expectPass: false,
    expectedRules: [
      { rule: 'CROSS_BOUNDARY_COUPLING', mesh: 'platform_canopy', owner: 'LIGHT' },
    ],
  },
  // v3 Rule 7B Negative: Raw 1px aliased silhouette step cutout in Photoreal (`CROSS_BOUNDARY_COUPLING`)
  {
    id: 'neg_photoreal_hard_1px_silhouette',
    lens: 'photoreal',
    expectPass: false,
    expectedRules: [
      { rule: 'CROSS_BOUNDARY_COUPLING', mesh: 'horizon_viaduct_backdrop', owner: 'LIGHT' },
    ],
  },
  // v3 Rule 7C Negative: Dead-flat vector plastic cel faces in Anime (`CROSS_BOUNDARY_COUPLING`)
  {
    id: 'neg_anime_flat_vector_faces',
    lens: 'anime',
    expectPass: false,
    expectedRules: [
      { rule: 'CROSS_BOUNDARY_COUPLING', mesh: 'station_back_wall', owner: 'MATERIAL' },
    ],
  },
  // v3 Rule 7D Negative: Raw 1px salt-and-pepper static noise without 4px brushstroke coherence in Anime (`CROSS_BOUNDARY_COUPLING`)
  {
    id: 'neg_anime_1px_noisy_static',
    lens: 'anime',
    expectPass: false,
    expectedRules: [
      { rule: 'CROSS_BOUNDARY_COUPLING', mesh: 'station_back_wall', owner: 'MATERIAL' },
    ],
  },
  // v3 Rule 7E Negative: Razor 1px bare-polygon silhouette edge without painterly dissolution / light-wrap in Anime (`CROSS_BOUNDARY_COUPLING`)
  {
    id: 'neg_anime_hard_1px_silhouette',
    lens: 'anime',
    expectPass: false,
    expectedRules: [
      { rule: 'CROSS_BOUNDARY_COUPLING', mesh: 'platform_canopy', owner: 'LIGHT' },
    ],
  },
  // v4 Rule 8A Negative: Black moat crushing unlit seam albedo within [-3px, +3px] (`BOUNDARY_COLOR_CONTINUITY`)
  {
    id: 'neg_boundary_black_moat_albedo',
    lens: 'photoreal',
    expectPass: false,
    expectedRules: [
      { rule: 'BOUNDARY_COLOR_CONTINUITY', mesh: 'station_back_wall', owner: 'MATERIAL' },
    ],
  },
  // v4 Rule 8B Negative: Hidden colorNode * 0.13 black moat collapsing beauty seam chroma/shading (`BOUNDARY_COLOR_CONTINUITY`)
  {
    id: 'neg_boundary_black_moat_chroma',
    lens: 'photoreal',
    expectPass: false,
    expectedRules: [
      { rule: 'BOUNDARY_COLOR_CONTINUITY', mesh: 'station_back_wall', owner: 'LIGHT' },
    ],
  },
  // v4 Rule 8C Negative: Unblended bright lime-green organic-grow grass sticking out of grey concrete (`BOUNDARY_COLOR_CONTINUITY`)
  {
    id: 'neg_boundary_organic_grass_jump',
    lens: 'anime',
    expectPass: false,
    expectedRules: [
      { rule: 'BOUNDARY_COLOR_CONTINUITY', mesh: 'unblended_platform_grass', owner: 'MATERIAL' },
    ],
  },
  // v4 Rule 8D Negative: seamClear 0-11cm bounce suppression gap starving [2px..6px] (`BOUNDARY_COLOR_CONTINUITY`)
  {
    id: 'neg_boundary_seam_clear_bounce_gap',
    lens: 'photoreal',
    expectPass: false,
    expectedRules: [
      { rule: 'BOUNDARY_COLOR_CONTINUITY', mesh: 'station_back_wall', owner: 'LIGHT' },
    ],
  },
  // v5 Gate 2 Positive: Neutral #808080 clay hierarchy with Near/Mid/Far depth separation & occluded canopy ceiling
  {
    id: 'pos_v5_clay_hierarchy_depth_planes',
    lens: 'photoreal',
    clayHierarchy: true,
    expectPass: true,
  },
  // v5 Gate 2 Negative: Flat uniform ambient lighting collapsing Near/Mid/Far depth planes (`DEPTH_PLANE_VALUE_SEPARATION`)
  {
    id: 'neg_v5_clay_flat_uniform_lighting',
    lens: 'photoreal',
    clayHierarchy: true,
    expectPass: false,
    expectedRules: [
      { rule: 'DEPTH_PLANE_VALUE_SEPARATION', mesh: '<depth_planes>', owner: 'LIGHT' },
    ],
  },
  // v5 Gate 2 Negative: Unoccluded glowing tunnel/canopy ceiling in --clay-hierarchy mode (`CAVITY_AND_UNDEREAVE_OCCLUSION`)
  {
    id: 'neg_v5_clay_glowing_tunnel_ceiling',
    lens: 'photoreal',
    clayHierarchy: true,
    expectPass: false,
    expectedRules: [
      { rule: 'CAVITY_AND_UNDEREAVE_OCCLUSION', mesh: 'platform_canopy', owner: 'LIGHT' },
    ],
  },
  // v5 Beauty Negative: Unoccluded glowing tunnel/canopy ceiling in full Beauty mode (`CAVITY_AND_UNDEREAVE_OCCLUSION`)
  {
    id: 'neg_v5_beauty_glowing_tunnel_ceiling',
    lens: 'photoreal',
    expectPass: false,
    expectedRules: [
      { rule: 'CAVITY_AND_UNDEREAVE_OCCLUSION', mesh: 'platform_canopy', owner: 'LIGHT' },
    ],
  },
  // v5 Full Positive: Crisp multi-scale textured surface passing all v1-v5 rules
  {
    id: 'pos_v5_crisp_textured_surface',
    lens: 'photoreal',
    expectPass: true,
    expectRenderBeautyHook: true,
  },
  // v5 Full Negative: Dead-smooth Gaussian plastic surface (`MULTI_SCALE_DETAIL_SPECTRUM` HF RMS)
  {
    id: 'neg_v5_smooth_gaussian_plastic',
    lens: 'photoreal',
    expectPass: false,
    expectedRules: [
      { rule: 'MULTI_SCALE_DETAIL_SPECTRUM', mesh: 'station_back_wall', owner: 'MATERIAL' },
    ],
  },
  // v5 Full Negative: Unvaried periodic brick/tile grid wallpaper (`MULTI_SCALE_DETAIL_SPECTRUM` autocorrelation peak)
  {
    id: 'neg_v5_periodic_brick_grid',
    lens: 'photoreal',
    expectPass: false,
    expectedRules: [
      { rule: 'MULTI_SCALE_DETAIL_SPECTRUM', mesh: 'station_back_wall', owner: 'MATERIAL' },
    ],
  },
];

export function sunDirectionVector(azimuthDeg: number, elevationDeg: number): THREE.Vector3 {
  const az = (azimuthDeg * Math.PI) / 180;
  const el = (elevationDeg * Math.PI) / 180;
  return new THREE.Vector3(
    Math.cos(el) * Math.sin(az),
    Math.sin(el),
    Math.cos(el) * Math.cos(az),
  ).normalize();
}

/**
 * Crisp physical proximity Contact AO factor in [0.14, 1.0] (6-10cm cavity falloff) around all grounded &
 * overhead station concave seams, including foreground props (`station_planter`, `platform_bench`),
 * sleepers, rails, tactile strip, coping overhang, columns, hanging sign, and horizon wall.
 */
function buildStationContactAoNode(): Node<'float'> {
  const p = positionWorld;
  const dPlatY = abs(p.y.sub(1.1));
  const dCopingBottomY = abs(p.y.sub(0.96));
  const dBallastY = abs(p.y);
  const dSkirtY = abs(p.y.add(0.05));
  const dCanopyY = abs(p.y.sub(4.64));
  const dBeamBottomY = abs(p.y.sub(4.46));
  const dBackWall = abs(p.x.add(4.46));
  const dRiser = abs(p.x.add(0.4));
  const dHorizonZ = abs(p.z.add(45.2));
  const dBallastEdgeX = abs(abs(p.x.add(0.4)).sub(4.8)).add(max(abs(p.z).sub(6.5), float(0)));
  const dBallastEdgeZ = abs(abs(p.z).sub(6.5)).add(max(abs(p.x.add(0.4)).sub(4.8), float(0)));
  const dBallastSkirtEdge = min(dBallastEdgeX, dBallastEdgeZ);
  const dCol1 = p.x.add(2.35).mul(p.x.add(2.35)).add(p.z.add(3.1).mul(p.z.add(3.1))).sqrt().sub(0.145).max(0);
  const dCol2 = p.x.add(2.35).mul(p.x.add(2.35)).add(p.z.sub(3.1).mul(p.z.sub(3.1))).sqrt().sub(0.145).max(0);
  const dFlange1 = abs(p.x.add(2.35)).sub(0.27).max(0).add(abs(p.z.add(3.1)).sub(0.27).max(0));
  const dFlange2 = abs(p.x.add(2.35)).sub(0.27).max(0).add(abs(p.z.sub(3.1)).sub(0.27).max(0));
  const dBeamZ = min(abs(p.z.add(3.1)).sub(0.13).max(0), abs(p.z.sub(3.1)).sub(0.13).max(0));
  const dSignSeam = abs(p.x.add(1.3)).sub(0.78).max(0).add(abs(p.z.add(3.1)).sub(0.07).max(0));
  const dBench = abs(p.x.add(3.15)).sub(0.29).max(0).add(abs(p.z.add(0.55)).sub(0.925).max(0));
  const dPlanter = abs(p.x.add(3.35)).sub(0.44).max(0).add(abs(p.z.sub(1.65)).sub(0.625).max(0));
  // Tactile strip & coping-to-deck perimeter V-grooves (only right at the seam lines, keeping interiors un-darkened!)
  const dTactileEdge = abs(abs(p.x.add(0.9)).sub(0.15)).add(abs(p.z).sub(5.5).max(0));
  const dCopingDeckGroove = abs(p.x.add(0.46)).add(abs(p.z).sub(5.95).max(0));
  // Vertical 2D corner crease lines `(X = -4.46, Z = pz +- 0.17)` where pilasters meet station_back_wall
  const dWallEndPilaster = dBackWall.add(
    min(
      min(abs(abs(p.z.add(4.4)).sub(0.17)), abs(abs(p.z.add(1.2)).sub(0.17))),
      min(abs(abs(p.z.sub(1.8)).sub(0.17)), abs(abs(p.z.sub(4.6)).sub(0.17))),
    ),
  );
  const dRails = min(abs(p.x.sub(0.834)).sub(0.033).max(0), abs(p.x.sub(1.966)).sub(0.033).max(0));

  // Periodic sleeper perimeter seam every 1.40m (only at the +-0.12m sleeper walls, keeping sleeper top interior clean!)
  const slPhase = fract(p.z.add(0.7).div(1.4));
  const slDistCenter = min(slPhase, float(1).sub(slPhase)).mul(1.4);
  const dSleeperPerim = abs(slDistCenter.sub(0.12)).add(abs(p.x.sub(1.4)).sub(1.05).max(0));

  const platHoriz = min(
    min(min(dBackWall, dCopingDeckGroove), min(dCol1, dCol2)),
    min(min(dFlange1, dFlange2), min(dBench, min(dPlanter, dTactileEdge))),
  );
  const platCorner = smoothstep(0.0, 0.085, dPlatY.add(platHoriz));
  // Column-to-base-flange top junction at Y = 1.160m (where canopy_col_01/02 meet col_flange_01/02!)
  const colFlangeTopCorner = smoothstep(0.0, 0.08, abs(p.y.sub(1.16)).add(min(dCol1, dCol2)));
  const copingLipCorner = smoothstep(0.0, 0.075, dCopingBottomY.add(dRiser));
  const ballastCorner = smoothstep(0.0, 0.095, dBallastY.add(min(dRiser, dSleeperPerim)));
  const railSleeperCorner = smoothstep(0.0, 0.065, abs(p.y.sub(0.152)).add(dRails).add(slDistCenter.sub(0.12).max(0)));
  const canopyCorner = smoothstep(0.0, 0.22, dCanopyY.add(min(dBackWall, dBeamZ)));
  const beamSignCorner = smoothstep(0.0, 0.08, dBeamBottomY.add(min(min(dCol1, dCol2), dSignSeam)));
  const pilasterCorner = smoothstep(0.0, 0.075, dWallEndPilaster);
  const horizonCorner = min(
    smoothstep(0.0, 0.35, dSkirtY.add(dHorizonZ)),
    smoothstep(0.0, 0.11, dSkirtY.add(dBallastSkirtEdge)),
  );

  const rawAo = min(
    min(
      min(min(platCorner, colFlangeTopCorner), copingLipCorner),
      min(ballastCorner, railSleeperCorner),
    ),
    min(min(canopyCorner, beamSignCorner), min(pilasterCorner, horizonCorner)),
  );
  return mix(float(0.14), float(1.0), rawAo);
}

/**
 * Structured Photoreal Dielectric Craft Material:
 * Combines directional architectural grout / plank / form-tie seam grooves (high 8x8 structure tensor
 * anisotropy >= 0.65) AND bevel/orientation wear coupling (`|dRough_edge| >= 0.08`) with multi-scale LUT breakup.
 */
function makeStructuredPhotorealDielectricMaterial(opts: {
  name: string;
  hexA: number;
  hexB: number;
  groutHex: number;
  roughLo: number;
  roughHi: number;
  gridAxis: 'xz-tiles' | 'yz-courses' | 'z-streaks' | 'x-ribs';
  pitchA: number;
  pitchB?: number;
  freq: number;
  bumpAmp: number;
  aoNode: Node<'float'>;
  bounceIrradianceNode?: Node<'vec3'>;
}): MeshStandardNodeMaterial {
  const mat = new MeshStandardNodeMaterial({ name: opts.name });
  const wp = positionWorld;
  const p = wp.mul(opts.freq);

  const nMacro = clamp(lutFbm(p.mul(0.4), 3).mul(0.5).add(0.5), 0, 1);
  const nMicro = clamp(lutFbm(p.mul(2.1), 3).mul(0.5).add(0.5), 0, 1);
  const cell = clamp(lutCellDist(p.mul(1.4)), 0, 1);

  // Structured architectural joints / directional streaks
  let grooveMask: Node<'float'>;
  let directionalGrain: Node<'float'>;
  if (opts.gridAxis === 'xz-tiles') {
    const fx = fract(wp.x.div(opts.pitchA));
    const fz = fract(wp.z.div(opts.pitchB ?? opts.pitchA));
    const gx = min(fx, float(1).sub(fx));
    const gz = min(fz, float(1).sub(fz));
    grooveMask = float(1).sub(smoothstep(0.014, 0.048, min(gx, gz)));
    directionalGrain = clamp(lutFbm(vec3(wp.x.mul(2.2), wp.y.mul(2.2), wp.z.mul(14.0)), 3).mul(0.5).add(0.5), 0, 1);
  } else if (opts.gridAxis === 'yz-courses') {
    const fy = fract(wp.y.div(opts.pitchA));
    const fz = fract(wp.z.div(opts.pitchB ?? 1.45));
    const gy = min(fy, float(1).sub(fy));
    const gz = min(fz, float(1).sub(fz));
    grooveMask = float(1).sub(smoothstep(0.016, 0.055, min(gy, gz.mul(1.6))));
    // Vertical rainwater runoff streaks along Y
    directionalGrain = clamp(lutFbm(vec3(wp.x.mul(12.0), wp.y.mul(1.4), wp.z.mul(13.5)), 3).mul(0.5).add(0.5), 0, 1);
  } else if (opts.gridAxis === 'x-ribs') {
    const fx = fract(wp.x.div(opts.pitchA));
    const gx = min(fx, float(1).sub(fx));
    grooveMask = float(1).sub(smoothstep(0.04, 0.16, gx));
    directionalGrain = clamp(lutFbm(vec3(wp.x.mul(16.0), wp.y.mul(2.5), wp.z.mul(2.0)), 3).mul(0.5).add(0.5), 0, 1);
  } else {
    const fx = fract(wp.x.div(opts.pitchA));
    const gx = min(fx, float(1).sub(fx));
    grooveMask = float(1).sub(smoothstep(0.025, 0.09, gx));
    directionalGrain = clamp(lutFbm(vec3(wp.x.mul(15.0), wp.y.mul(8.0), wp.z.mul(1.6)), 3).mul(0.5).add(0.5), 0, 1);
  }

  // Bevel / angled-chamfer curvature wear mask: 45deg chamfers have max(|nx|,|ny|,|nz|) ~ 0.707 (< 0.92 on flat faces!)
  const nrm = normalWorld.normalize();
  const maxAxisN = max(abs(nrm.x), max(abs(nrm.y), abs(nrm.z)));
  const bevelWearMask = float(1).sub(smoothstep(0.74, 0.95, maxAxisN));

  const baseBlend = clamp(nMacro.mul(0.36).add(directionalGrain.mul(0.46)).add(cell.mul(0.18)), 0, 1);
  const faceCol = mix(color(opts.hexA), color(opts.hexB), baseBlend);
  const antiTileBreakup = smoothstep(0.22, 0.78, clamp(nMacro.mul(0.55).add(nMicro.mul(0.45)), 0, 1));
  const weatheredGroove = grooveMask.mul(mix(float(0.14), float(0.42), antiTileBreakup));
  const groovedCol = mix(faceCol, color(opts.groutHex), weatheredGroove);
  const wornAlbedo = clamp(groovedCol.mul(mix(float(1.0), float(1.16), bevelWearMask)), 0.02, 0.8);

  // Chromatic multi-bounce cavity shading in <6cm tight crevices (preserves clean `albedoNode` and colored groove chroma!)
  const cavityDirectShade = mix(vec3(0.62, 0.56, 0.46), vec3(1.0, 1.0, 1.0), smoothstep(0.18, 0.72, opts.aoNode));
  mat.colorNode = wornAlbedo.mul(cavityDirectShade);
  mat.userData.albedoNode = wornAlbedo;

  const roughContrast = smoothstep(
    0.18,
    0.82,
    clamp(directionalGrain.mul(0.62).add(nMicro.mul(0.22)).add(cell.mul(0.16)), 0, 1),
  );
  const baseRough = mix(float(opts.roughLo), float(opts.roughHi), roughContrast);
  const craftedRough = clamp(
    baseRough.add(weatheredGroove.mul(0.22)).sub(bevelWearMask.mul(0.14)),
    0.14,
    0.95,
  );
  mat.roughnessNode = craftedRough;
  mat.userData.roughnessNode = craftedRough;
  mat.metalnessNode = float(0.0);
  mat.aoNode = opts.aoNode;

  const heightField = directionalGrain
    .mul(0.0085)
    .add(nMacro.mul(0.006))
    .sub(grooveMask.mul(0.012));
  mat.normalNode = bumpNormal(heightField, opts.bumpAmp);
  if (opts.bounceIrradianceNode) {
    mat.emissiveNode = wornAlbedo.mul(opts.bounceIrradianceNode);
  }
  mat.userData.opticalClass = 'dielectric' satisfies OpticalClass;
  return mat;
}

function makePhotorealMetalMaterial(opts: {
  name: string;
  hexA: number;
  hexB: number;
  roughLo: number;
  roughHi: number;
  aoNode: Node<'float'>;
}): MeshStandardNodeMaterial {
  const mat = new MeshStandardNodeMaterial({ name: opts.name });
  const wp = positionWorld;
  // Strong anisotropic brushed stainless grain + bevel edge polish
  const brush = clamp(
    lutFbm(vec3(wp.x.mul(18.0), wp.y.mul(2.2), wp.z.mul(18.0)), 3).mul(0.5).add(0.5),
    0,
    1,
  );
  const fineBrush = clamp(
    lutFbm(vec3(wp.x.mul(34.0), wp.y.mul(3.0), wp.z.mul(34.0)), 2).mul(0.5).add(0.5),
    0,
    1,
  );
  const wear = clamp(lutCellDist(wp.mul(3.2)), 0, 1);

  const nrm = normalWorld.normalize();
  const maxAxisN = max(abs(nrm.x), max(abs(nrm.y), abs(nrm.z)));
  const bevelPolish = float(1).sub(smoothstep(0.74, 0.95, maxAxisN));

  const mixVal = smoothstep(0.2, 0.8, clamp(brush.mul(0.68).add(wear.mul(0.32)), 0, 1));
  const rawAlbedo = mix(color(opts.hexA), color(opts.hexB), clamp(mixVal.add(bevelPolish.mul(0.25)), 0, 1));
  const cavityDirectShade = mix(float(0.55), float(1.0), smoothstep(0.18, 0.72, opts.aoNode));

  mat.colorNode = rawAlbedo.mul(cavityDirectShade);
  mat.userData.albedoNode = rawAlbedo;

  const craftedRough = clamp(
    mix(float(opts.roughLo), float(opts.roughHi), mixVal).sub(bevelPolish.mul(0.11)),
    0.08,
    0.62,
  );
  mat.roughnessNode = craftedRough;
  mat.userData.roughnessNode = craftedRough;
  mat.metalnessNode = float(0.93);
  mat.aoNode = opts.aoNode;
  mat.normalNode = bumpNormal(brush.mul(0.005).add(fineBrush.mul(0.003)), 0.58);
  mat.userData.opticalClass = 'metal' satisfies OpticalClass;
  return mat;
}

type Vec3UniformNode = Node<'vec3'> & { value: THREE.Vector3 };

function makePhotorealPuddleMaterial(sunDirUniform: Vec3UniformNode): MeshBasicNodeMaterial {
  // Analytic Fresnel + rippled HDR environment, back-wall/pilaster & canopy reflection puddle (`opticalClass = 'transmissive'`)
  const mat = new MeshBasicNodeMaterial({
    name: 'pbr_rainwater_puddle_transmissive',
    transparent: false,
  });
  const wp = positionWorld;
  const rippleA = sin(wp.x.mul(22.0).add(wp.z.mul(15.0))).mul(0.075);
  const rippleB = sin(wp.z.mul(31.0).sub(wp.x.mul(13.0))).mul(0.055);
  const nWater = vec3(rippleA, float(1.0), rippleB).normalize();

  const viewDir = cameraPosition.sub(wp).normalize();
  const ndotv = clamp(dot(nWater, viewDir), 0.02, 1.0);
  const fresnel = float(0.06).add(float(0.94).mul(float(1.0).sub(ndotv).pow(3.2)));

  // Reflect vector into station_back_wall (`X = -4.46, Y <= 4.68`) & overhead canopy (`Y = 4.64`) vs open HDR golden sky!
  const refl = viewDir.negate().sub(nWater.mul(dot(viewDir.negate(), nWater).mul(2.0))).normalize();
  const tWall = float(-4.46).sub(wp.x).div(min(refl.x, float(-0.08)));
  const wallHitY = wp.y.add(refl.y.mul(tWall));
  const wallHitZ = wp.z.add(refl.z.mul(tWall));
  const hitBackWall = float(1)
    .sub(smoothstep(2.9, 3.6, wallHitY))
    .mul(smoothstep(-5.8, -5.2, wallHitZ))
    .mul(float(1).sub(smoothstep(5.2, 5.8, wallHitZ)));

  const tCanopy = float(4.64).sub(wp.y).div(max(refl.y, float(0.08)));
  const canHitX = wp.x.add(refl.x.mul(tCanopy));
  const canHitZ = wp.z.add(refl.z.mul(tCanopy));
  const hitCanopy = smoothstep(-4.8, -4.2, canHitX)
    .mul(float(1).sub(smoothstep(-0.9, -0.35, canHitX)))
    .mul(smoothstep(-5.6, -4.8, canHitZ))
    .mul(float(1).sub(smoothstep(4.8, 5.6, canHitZ)));

  const archOcclusion = clamp(max(hitBackWall, hitCanopy), 0, 1);
  const rippleCrestHighlight = smoothstep(0.03, 0.072, rippleA.add(rippleB));
  const sunGlint = clamp(dot(refl, sunDirUniform), 0, 1).pow(16.0).mul(3.4);
  const skyHorizon = mix(vec3(1.65, 1.28, 0.86), vec3(0.55, 0.88, 1.45), clamp(refl.y.mul(1.5), 0, 1));
  const darkArchRefl = vec3(0.045, 0.055, 0.075);
  const envRefl = mix(skyHorizon, darkArchRefl, archOcclusion.mul(0.92))
    .add(vec3(0.95, 0.85, 0.68).mul(rippleCrestHighlight.mul(0.55)))
    .add(vec3(1.6, 1.25, 0.82).mul(sunGlint));

  const wetConcreteBed = vec3(0.035, 0.04, 0.048);
  mat.colorNode = mix(wetConcreteBed, envRefl, clamp(fresnel.mul(1.4), 0.22, 0.98));
  mat.userData.albedoNode = vec3(0.12, 0.14, 0.16);
  mat.userData.roughnessNode = float(0.06);
  mat.userData.metalnessNode = float(0.0);
  mat.userData.opticalClass = 'transmissive' satisfies OpticalClass;
  return mat;
}

/**
 * Bake a linear HDR (`HalfFloatType`) Rayleigh + Mie physical sky equirectangular `DataTexture`
 * aligned with `sunDir`, providing true HDR solar specular highlights and warm-key / cool-sky separation.
 */
function writeHdrPhysicalSkyPixels(
  outHalf: Uint16Array,
  width: number,
  height: number,
  sunDir: THREE.Vector3,
): void {
  for (let y = 0; y < height; y++) {
    const uvY = 1 - (y + 0.5) / height;
    const elev = (uvY - 0.5) * Math.PI;
    const cosEl = Math.cos(elev);
    const sinEl = Math.sin(elev);

    for (let x = 0; x < width; x++) {
      const uvX = (x + 0.5) / width;
      const phi = (uvX - 0.5) * Math.PI * 2;
      const dx = cosEl * Math.cos(phi);
      const dy = sinEl;
      const dz = cosEl * Math.sin(phi);
      const o = (y * width + x) * 4;

      let r: number;
      let g: number;
      let b: number;

      if (dy >= -0.02) {
        const h = Math.max(0, Math.min(1, (dy + 0.02) / 1.02));
        const horizonGlow = Math.pow(1 - h, 2.2);
        const specularHorizonBand = Math.pow(1 - h, 6.0);
        // Deep cobalt sky dome (low diffuse shadow fill) + bright HDR horizon specular band (`~6.8` linear at horizon)
        r = 0.14 * h + 0.45 * (1 - h) + 1.95 * horizonGlow + 5.8 * specularHorizonBand;
        g = 0.3 * h + 0.55 * (1 - h) + 1.82 * horizonGlow + 5.5 * specularHorizonBand;
        b = 0.78 * h + 0.78 * (1 - h) + 1.58 * horizonGlow + 4.9 * specularHorizonBand;

        const mu = Math.max(0, dx * sunDir.x + dy * sunDir.y + dz * sunDir.z);
        const aureole = Math.pow(mu, 14.0) * 2.8;
        const corona = Math.pow(mu, 140.0) * 9.0;
        const disc = Math.pow(mu, 900.0) * 20.0;
        r += (aureole + corona + disc) * 1.28;
        g += (aureole + corona + disc) * 1.05;
        b += (aureole + corona + disc) * 0.72;
      } else {
        const gT = Math.max(0, Math.min(1, (dy + 1) / 0.98));
        r = 0.08 + 0.18 * gT;
        g = 0.1 + 0.2 * gT;
        b = 0.16 + 0.26 * gT;
      }

      outHalf[o] = THREE.DataUtils.toHalfFloat(r);
      outHalf[o + 1] = THREE.DataUtils.toHalfFloat(g);
      outHalf[o + 2] = THREE.DataUtils.toHalfFloat(b);
      outHalf[o + 3] = THREE.DataUtils.toHalfFloat(1.0);
    }
  }
}

function attachPhotorealLighting(
  scene: THREE.Scene,
  datum: DatumSpec,
  sunDirUniform: Vec3UniformNode,
): {
  setSunAzimuthDeg: (azimuthDeg: number) => void;
  onRelight: (azimuthDeg: number, elevationDeg: number) => void;
  sun: THREE.DirectionalLight;
  hemi: THREE.HemisphereLight;
  fill: THREE.DirectionalLight;
} {
  const skyW = 128;
  const skyH = 64;
  const skyHalf = new Uint16Array(skyW * skyH * 4);
  const initDir = sunDirectionVector(datum.sun.azimuthDeg, datum.sun.elevationDeg);
  writeHdrPhysicalSkyPixels(skyHalf, skyW, skyH, initDir);

  const skyTex = new THREE.DataTexture(
    skyHalf,
    skyW,
    skyH,
    THREE.RGBAFormat,
    THREE.HalfFloatType,
  );
  skyTex.mapping = THREE.EquirectangularReflectionMapping;
  skyTex.colorSpace = THREE.LinearSRGBColorSpace;
  skyTex.magFilter = THREE.LinearFilter;
  skyTex.minFilter = THREE.LinearFilter;
  skyTex.wrapS = THREE.RepeatWrapping;
  skyTex.wrapT = THREE.ClampToEdgeWrapping;
  skyTex.flipY = true;
  skyTex.needsUpdate = true;

  scene.background = skyTex;
  scene.environment = skyTex;
  scene.environmentIntensity = 1.12;

  // Cool sky dome bounce vs warm sunlit key for >= 2.8x key/shadow ratio and distinct warm-cool ΔHue >= 6deg
  const hemi = new THREE.HemisphereLight(0x5296f5, 0x22201d, 0.16);
  scene.add(hemi);

  const fill = new THREE.DirectionalLight(0x4f92f2, 0.12);
  fill.position.set(-8, 9, -6);
  scene.add(fill);

  const sun = new THREE.DirectionalLight(0xffd48a, 5.5);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.camera.near = 1;
  sun.shadow.camera.far = 60;
  sun.shadow.camera.left = -14;
  sun.shadow.camera.right = 14;
  sun.shadow.camera.top = 14;
  sun.shadow.camera.bottom = -14;
  sun.shadow.bias = -0.0004;
  sun.target.position.set(-1.2, 1.5, 0);
  scene.add(sun.target);
  scene.add(sun);

  const updateSunAndSky = (azimuthDeg: number, elevationDeg: number): void => {
    const dir = sunDirectionVector(azimuthDeg, elevationDeg);
    sunDirUniform.value.copy(dir);
    sun.position.copy(sun.target.position).addScaledVector(dir, 24);
    sun.updateMatrixWorld(true);
    sun.target.updateMatrixWorld(true);
    sun.shadow.needsUpdate = true;

    const fillDir = sunDirectionVector(azimuthDeg + 165, 42);
    fill.position.set(fillDir.x * 16, fillDir.y * 16, fillDir.z * 16);
    fill.updateMatrixWorld(true);

    writeHdrPhysicalSkyPixels(skyHalf, skyW, skyH, dir);
    skyTex.needsUpdate = true;
  };

  const setSunAzimuthDeg = (azimuthDeg: number): void => {
    updateSunAndSky(azimuthDeg, datum.sun.elevationDeg);
  };
  setSunAzimuthDeg(datum.sun.azimuthDeg);

  return {
    setSunAzimuthDeg,
    onRelight: updateSunAndSky,
    sun,
    hemi,
    fill,
  };
}

/**
 * Physical 2-body radiometric warm ground & wall indirect bounce node (live-coupled to `sunDirUniform`
 * so `+90deg` sun azimuth relight updates bounce energy dynamically, starting monotonically at `0cm`
 * without `seamClear` holes while preserving tight `1-3px` `contactAoDrop >= 0.16`).
 */
function buildStationRadiometricBounceNode(
  sunDirUniform: Vec3UniformNode,
  aoNode: Node<'float'>,
  useSeamClearHole = false,
): Node<'vec3'> {
  const p = positionWorld;
  const nrm = normalWorld.normalize();
  const seamGate = useSeamClearHole
    ? smoothstep(0.32, 0.76, aoNode).mul(smoothstep(1.13, 1.21, p.y))
    : mix(float(0.76), float(1.0), smoothstep(0.14, 0.75, aoNode));

  // 1. Sunlit horizontal `platform_deck` (`Y = 1.10m`, interior `X < -0.75m` away from trackside vertical risers)
  //    bouncing warm golden irradiance onto seated props & back wall (`nrm.y < 0.55`), starting monotonically at 0cm!
  const floorSunLit = clamp(sunDirUniform.y, 0.0, 1.0);
  const nonFloorFace = clamp(float(1.0).sub(max(nrm.y, float(0.0))), 0.0, 1.0);

  const hAboveDeck = max(p.y.sub(1.1), float(0.0));
  const onDeckInterior = smoothstep(-4.9, -4.5, p.x).mul(float(1.0).sub(smoothstep(-1.1, -0.75, p.x)));
  const deckBounceProfile = exp(hAboveDeck.negate().div(0.16))
    .mul(onDeckInterior)
    .mul(0.38);

  // 2. Sunlit `+X`-facing `station_back_wall` (`X = -4.46m`) bouncing warm light onto `platform_canopy` soffit (`nrm.y < -0.3`)
  const wallSunLit = clamp(sunDirUniform.x.mul(0.6).add(sunDirUniform.y.mul(0.5)), 0.0, 1.0);
  const distFromBackWall = max(p.x.add(4.46), float(0.0));
  const downwardSoffit = clamp(nrm.y.negate(), 0.0, 1.0);
  const wallToCanopyProfile = exp(distFromBackWall.negate().div(0.22))
    .mul(downwardSoffit)
    .mul(wallSunLit);

  const totalBounceFactor = deckBounceProfile
    .mul(floorSunLit)
    .mul(nonFloorFace)
    .add(wallToCanopyProfile)
    .mul(seamGate);

  // Warm golden-amber bounce radiance (`R > G >> B`) matching sunlit concrete/wall reflectance
  return vec3(0.68, 0.34, 0.05).mul(totalBounceFactor);
}

interface PhotorealStationBuildOptions {
  readonly enableInstanceVariation?: boolean;
  readonly enableRadiometricBounce?: boolean;
  readonly enableSilhouetteHalation?: boolean;
  readonly useSeamClearHole?: boolean;
}

function createPhotorealCouplingPipeline(
  renderer: WebGPURenderer,
  targetScene: THREE.Scene,
  camera: THREE.Camera,
  enableSilhouetteHalation: boolean,
): RenderPipeline {
  const persp = camera instanceof THREE.PerspectiveCamera ? camera : null;
  const nearVal = persp?.near ?? 0.2;
  const farVal = persp?.far ?? 120;

  const scenePass = pass(targetScene, camera);
  scenePass.setMRT(mrt({ output, normal: normalView, glow: vec4(emissive, 1) }));
  const colorTex = scenePass.getTextureNode('output');
  const depthTex = scenePass.getTextureNode('depth');
  const normalTex = scenePass.getTextureNode('normal');
  const glowTex = scenePass.getTextureNode('glow');

  const aoPass = gtaoPass(depthTex, normalTex, camera);
  aoPass.resolutionScale = 0.5;
  aoPass.radius.value = 0.36;
  aoPass.samples.value = 8;
  const occ = mix(float(1), aoPass.getTextureNode().r, 0.42);

  let hdr = colorTex.rgb.sub(glowTex.rgb).max(0).mul(occ).add(glowTex.rgb);

  if (enableSilhouetteHalation) {
    const baseUv = (colorTex.uvNode ?? screenUV).xy;
    const baseDepthUv = (depthTex.uvNode ?? screenUV).xy;
    const zCenter = perspectiveDepthToViewZ(depthTex.sample(baseDepthUv).r, float(nearVal), float(farVal)).negate();

    const px = 1 / 1280;
    const py = 1 / 720;
    const offsets: ReadonlyArray<readonly [number, number, number]> = [
      [1.5 * px, 0, 0.095],
      [-1.5 * px, 0, 0.095],
      [0, 1.5 * py, 0.095],
      [0, -1.5 * py, 0.095],
      [3.0 * px, 0, 0.048],
      [-3.0 * px, 0, 0.048],
      [0, 3.0 * py, 0.048],
      [0, -3.0 * py, 0.048],
    ];
    let accumCol: Node<'vec3'> = vec3(0, 0, 0);
    let accumW: Node<'float'> = float(0);
    for (const [ox, oy, baseW] of offsets) {
      const off = vec2(ox, oy);
      const tapC = colorTex.sample(clamp(baseUv.add(off), 0.001, 0.999)).rgb;
      const tapZ = perspectiveDepthToViewZ(
        depthTex.sample(clamp(baseDepthUv.add(off), 0.001, 0.999)).r,
        float(nearVal),
        float(farVal),
      ).negate();
      // Strictly zero weight on coplanar surfaces & <= 0.15m concave contact seams; active only across >= 1.5m depth silhouettes!
      const silGate = smoothstep(1.35, 2.4, abs(tapZ.sub(zCenter)));
      const w = silGate.mul(baseW);
      accumCol = accumCol.add(tapC.mul(w));
      accumW = accumW.add(w);
    }
    const clampedW = clamp(accumW, 0, 0.46);
    hdr = hdr.mul(float(1).sub(clampedW)).add(accumCol.mul(clampedW.div(max(accumW, float(1e-4)))));
  }

  const bl = bloomPass(glowTex, 0.16, 0.35, 0.88);
  bl.setResolutionScale(0.35);
  hdr = hdr.add(bl.rgb);

  // Subtle cool-shadow / warm-highlight split-tone grade + AgX
  const Y = dot(hdr, vec3(0.2126, 0.7152, 0.0722));
  const tGrade = smoothstep(0.03, 0.68, Y);
  const shTint = mix(vec3(1, 1, 1), hexVec3(0x9ec4f8).mul(1.04), 0.14);
  const hiTint = mix(vec3(1, 1, 1), hexVec3(0xfff0d4).mul(1.04), 0.14);
  hdr = hdr.mul(mix(shTint, hiTint, tGrade));

  const ldr = renderOutput(vec4(hdr, 1));
  const pipeline = new RenderPipeline(renderer);
  pipeline.outputColorTransform = false;
  pipeline.outputNode = smaaPass(ldr);
  return pipeline;
}

function buildPhotorealStationBase(
  sceneId: string,
  buildOpts: PhotorealStationBuildOptions = {},
): BuiltLensScene & {
  lights: ReturnType<typeof attachPhotorealLighting>;
  aoNode: Node<'float'>;
} {
  const enableInstanceVariation = buildOpts.enableInstanceVariation ?? true;
  const enableRadiometricBounce = buildOpts.enableRadiometricBounce ?? true;
  const enableSilhouetteHalation = buildOpts.enableSilhouetteHalation ?? true;
  const useSeamClearHole = buildOpts.useSeamClearHole ?? false;

  getVolumeNoiseLUT();
  const baseDatum = createStationBayDatum(sceneId, 'photoreal');
  const datum: DatumSpec = {
    ...baseDatum,
    sun: { azimuthDeg: 156, elevationDeg: 36 },
  };
  const scene = new THREE.Scene();
  const root = buildPositiveStationBayGroup();
  scene.add(root);

  const sunDirUniform = uniform(sunDirectionVector(datum.sun.azimuthDeg, datum.sun.elevationDeg));
  const ao = buildStationContactAoNode();
  const bounceNode = enableRadiometricBounce
    ? buildStationRadiometricBounceNode(sunDirUniform, ao, useSeamClearHole)
    : undefined;

  const concreteDeck = makeStructuredPhotorealDielectricMaterial({
    name: 'pbr_concrete_tile_deck',
    hexA: 0x6a6761,
    hexB: 0x9e9a92,
    groutHex: 0x54514b,
    roughLo: 0.34,
    roughHi: 0.84,
    gridAxis: 'xz-tiles',
    pitchA: 0.45,
    pitchB: 0.45,
    freq: 0.95,
    bumpAmp: 0.68,
    aoNode: ao,
    bounceIrradianceNode: bounceNode,
  });

  // Per-instance weathered sleeper family (`sleeper_01..08`) vs cloned uniform sleeper material
  const sleeperPalette: ReadonlyArray<{
    hexA: number;
    hexB: number;
    grout: number;
    rLo: number;
    rHi: number;
  }> = [
    { hexA: 0x5a534b, hexB: 0x897e70, grout: 0x453f38, rLo: 0.46, rHi: 0.88 },
    { hexA: 0x707274, hexB: 0xa6a9ac, grout: 0x56585a, rLo: 0.30, rHi: 0.72 },
    { hexA: 0x675b4c, hexB: 0x9c8b74, grout: 0x4f4539, rLo: 0.52, rHi: 0.91 },
    { hexA: 0x5d6266, hexB: 0x8f969c, grout: 0x484c50, rLo: 0.35, rHi: 0.76 },
    { hexA: 0x776b5c, hexB: 0xb0a08a, grout: 0x5b5145, rLo: 0.42, rHi: 0.84 },
    { hexA: 0x625e59, hexB: 0x96918a, grout: 0x4c4945, rLo: 0.38, rHi: 0.80 },
    { hexA: 0x6d6153, hexB: 0xa2917d, grout: 0x534a3f, rLo: 0.48, rHi: 0.88 },
    { hexA: 0x5f6468, hexB: 0x92999e, grout: 0x4a4e52, rLo: 0.33, rHi: 0.75 },
  ];
  const clonedSleeperMat = new MeshStandardNodeMaterial({ name: 'pbr_cloned_sleeper_uniform' });
  clonedSleeperMat.colorNode = hexVec3(0x84827c).mul(mix(float(0.52), float(1.0), smoothstep(0.18, 0.72, ao)));
  clonedSleeperMat.userData.albedoNode = hexVec3(0x84827c);
  clonedSleeperMat.roughnessNode = float(0.66);
  clonedSleeperMat.userData.roughnessNode = float(0.66);
  clonedSleeperMat.metalnessNode = float(0.0);
  clonedSleeperMat.aoNode = ao;
  clonedSleeperMat.userData.opticalClass = 'dielectric' satisfies OpticalClass;

  const sleeperMaterials = sleeperPalette.map((sp, idx) =>
    makeStructuredPhotorealDielectricMaterial({
      name: `pbr_weathered_sleeper_0${idx + 1}`,
      hexA: sp.hexA,
      hexB: sp.hexB,
      groutHex: sp.grout,
      roughLo: sp.rLo,
      roughHi: sp.rHi,
      gridAxis: 'x-ribs',
      pitchA: 0.35,
      freq: 1.15,
      bumpAmp: 0.65,
      aoNode: ao,
      bounceIrradianceNode: bounceNode,
    }),
  );

  const ballastGravel = makeStructuredPhotorealDielectricMaterial({
    name: 'pbr_ballast_furrow_gravel',
    hexA: 0x46423d,
    hexB: 0x767067,
    groutHex: 0x383530,
    roughLo: 0.52,
    roughHi: 0.92,
    gridAxis: 'z-streaks',
    pitchA: 1.15,
    freq: 1.85,
    bumpAmp: 0.92,
    aoNode: ao,
    bounceIrradianceNode: bounceNode,
  });
  const retainingWall = makeStructuredPhotorealDielectricMaterial({
    name: 'pbr_formwork_retaining_wall',
    hexA: 0x7e7970,
    hexB: 0xb2aca0,
    groutHex: 0x615d55,
    roughLo: 0.46,
    roughHi: 0.86,
    gridAxis: 'yz-courses',
    pitchA: 0.46,
    pitchB: 1.45,
    freq: 0.85,
    bumpAmp: 0.62,
    aoNode: ao,
    bounceIrradianceNode: bounceNode,
  });
  const tactileYellow = makeStructuredPhotorealDielectricMaterial({
    name: 'pbr_tactile_rib_tile',
    hexA: 0xa8821c,
    hexB: 0xd4aa32,
    groutHex: 0x7e5f14,
    roughLo: 0.28,
    roughHi: 0.68,
    gridAxis: 'xz-tiles',
    pitchA: 0.3,
    pitchB: 0.3,
    freq: 2.2,
    bumpAmp: 0.58,
    aoNode: ao,
    bounceIrradianceNode: bounceNode,
  });
  const warmTimber = makeStructuredPhotorealDielectricMaterial({
    name: 'pbr_bench_plank_timber',
    hexA: 0x69472a,
    hexB: 0x9c6d43,
    groutHex: 0x4b311b,
    roughLo: 0.32,
    roughHi: 0.74,
    gridAxis: 'z-streaks',
    pitchA: 0.14,
    freq: 1.8,
    bumpAmp: 0.52,
    aoNode: ao,
    bounceIrradianceNode: bounceNode,
  });
  const foliageLeaf = makeStructuredPhotorealDielectricMaterial({
    name: 'pbr_foliage_leaf_cards',
    hexA: 0x2e5c2c,
    hexB: 0x5c8e46,
    groutHex: 0x244822,
    roughLo: 0.36,
    roughHi: 0.82,
    gridAxis: 'x-ribs',
    pitchA: 0.08,
    freq: 2.6,
    bumpAmp: 0.68,
    aoNode: ao,
    bounceIrradianceNode: bounceNode,
  });
  {
    const baseRootMix = smoothstep(1.58, 1.88, positionWorld.y);
    const planterSoilAlb = color(0x7c7870);
    const origAlb = (foliageLeaf.userData.albedoNode as Node<'vec3'>) ?? color(0x457539);
    const blendedAlb = mix(planterSoilAlb, origAlb, baseRootMix);
    foliageLeaf.colorNode = blendedAlb.mul(mix(vec3(0.55, 0.5, 0.42), vec3(1, 1, 1), smoothstep(0.18, 0.72, ao)));
    foliageLeaf.userData.albedoNode = blendedAlb;
  }
  const jrSignEnamel = makeStructuredPhotorealDielectricMaterial({
    name: 'pbr_jr_sign_green_enamel',
    hexA: 0x246239,
    hexB: 0x3b8a54,
    groutHex: 0x1b4b2b,
    roughLo: 0.18,
    roughHi: 0.44,
    gridAxis: 'yz-courses',
    pitchA: 0.24,
    pitchB: 0.75,
    freq: 1.5,
    bumpAmp: 0.28,
    aoNode: ao,
    bounceIrradianceNode: bounceNode,
  });
  const paintedRoof = makeStructuredPhotorealDielectricMaterial({
    name: 'pbr_corrugated_canopy_roof',
    hexA: 0x535960,
    hexB: 0x7e868e,
    groutHex: 0x3f444a,
    roughLo: 0.38,
    roughHi: 0.8,
    gridAxis: 'x-ribs',
    pitchA: 0.22,
    freq: 0.9,
    bumpAmp: 0.54,
    aoNode: ao,
    bounceIrradianceNode: bounceNode,
  });
  const brushedSteel = makePhotorealMetalMaterial({
    name: 'pbr_brushed_steel',
    hexA: 0xaab2ba,
    hexB: 0xc2cad2,
    roughLo: 0.08,
    roughHi: 0.3,
    aoNode: ao,
  });
  const puddleWater = makePhotorealPuddleMaterial(sunDirUniform);

  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    const n = obj.name;
    if (n === 'platform_rain_puddle') obj.material = puddleWater;
    else if (n === 'track_ballast_bed' || n === 'urban_ground_skirt') obj.material = ballastGravel;
    else if (n.startsWith('sleeper_')) {
      const idx = Math.max(0, Math.min(7, (Number.parseInt(n.slice(8), 10) || 1) - 1));
      obj.material = enableInstanceVariation ? sleeperMaterials[idx] : clonedSleeperMat;
    } else if (
      n === 'platform_deck' ||
      n === 'platform_coping_edge' ||
      n === 'station_planter'
    ) {
      obj.material = concreteDeck;
    } else if (n === 'tactile_strip') obj.material = tactileYellow;
    else if (
      n === 'station_back_wall' ||
      n.startsWith('wall_pilaster_') ||
      n === 'horizon_viaduct_backdrop' ||
      n.startsWith('horizon_ring_')
    ) {
      obj.material = retainingWall;
    } else if (n === 'platform_bench') obj.material = warmTimber;
    else if (n === 'station_foliage_cards') {
      obj.material = foliageLeaf;
      obj.userData.contactMode = 'organic-grow' satisfies ContactMode;
    }
    else if (n === 'station_sign_board') obj.material = jrSignEnamel;
    else if (
      n === 'platform_canopy' ||
      n.startsWith('canopy_beam_') ||
      n.startsWith('col_flange_')
    ) {
      obj.material = paintedRoof;
    } else {
      obj.material = brushedSteel;
    }
  });

  const lights = attachPhotorealLighting(scene, datum, sunDirUniform);

  const postByCamera = new WeakMap<THREE.Camera, RenderPipeline>();
  const renderBeauty = (
    renderer: WebGPURenderer,
    targetScene: THREE.Scene,
    camera: THREE.Camera,
  ): void => {
    let pipe = postByCamera.get(camera);
    if (!pipe) {
      pipe = createPhotorealCouplingPipeline(
        renderer,
        targetScene,
        camera,
        enableSilhouetteHalation,
      );
      postByCamera.set(camera, pipe);
    }
    pipe.render();
  };

  return {
    scene,
    root,
    datum,
    lights,
    aoNode: ao,
    setSunAzimuthDeg: lights.setSunAzimuthDeg,
    onRelight: (az, el) => lights.onRelight(az, el),
    renderBeauty,
  };
}

interface AnimeStationBuildOptions {
  readonly enableInstanceVariation?: boolean;
  readonly enablePainterlyBrushwork?: boolean;
  readonly enableSilhouetteDissolve?: boolean;
  readonly injectWall1pxStatic?: boolean;
}

function createAnimePainterlyCouplingPipeline(
  renderer: WebGPURenderer,
  targetScene: THREE.Scene,
  camera: THREE.Camera,
  opts: {
    readonly enablePainterlyBrushwork: boolean;
    readonly enableSilhouetteDissolve: boolean;
  },
): RenderPipeline {
  const persp = camera instanceof THREE.PerspectiveCamera ? camera : null;
  const nearVal = persp?.near ?? 0.2;
  const farVal = persp?.far ?? 120;

  const scenePass = pass(targetScene, camera);
  const colorTex = scenePass.getTextureNode('output');
  const depthTex = scenePass.getTextureNode('depth');

  const baseUv = (colorTex.uvNode ?? screenUV).xy;
  const baseDepthUv = (depthTex.uvNode ?? screenUV).xy;
  const zCenter = perspectiveDepthToViewZ(
    depthTex.sample(baseDepthUv).r,
    float(nearVal),
    float(farVal),
  ).negate();

  let painted = colorTex.sample(baseUv).rgb;

  // 1. Painterly silhouette edge dissolution & sunlit sky/highlight light-wrap (`[1.5, 7.5]` px transition)
  if (opts.enableSilhouetteDissolve) {
    const px = 1 / 1280;
    const py = 1 / 720;
    const taps: ReadonlyArray<readonly [number, number, number]> = [
      [1.75 * px, 0, 0.16],
      [-1.75 * px, 0, 0.16],
      [0, 1.75 * py, 0.16],
      [0, -1.75 * py, 0.16],
      [3.5 * px, 0, 0.085],
      [-3.5 * px, 0, 0.085],
      [0, 3.5 * py, 0.085],
      [0, -3.5 * py, 0.085],
    ];
    let silSum: Node<'vec3'> = vec3(0, 0, 0);
    let silWeight: Node<'float'> = float(0);
    for (const [ox, oy, wBase] of taps) {
      const off = vec2(ox, oy);
      const tapC = colorTex.sample(clamp(baseUv.add(off), 0.001, 0.999)).rgb;
      const tapZ = perspectiveDepthToViewZ(
        depthTex.sample(clamp(baseDepthUv.add(off), 0.001, 0.999)).r,
        float(nearVal),
        float(farVal),
      ).negate();
      const depthEdge = smoothstep(0.45, 1.2, abs(tapZ.sub(zCenter)));
      const tapLuma = dot(tapC, vec3(0.2126, 0.7152, 0.0722));
      // Sunlit sky & bright foliage light-wrap bleeds gently onto darker foreground silhouettes
      const wrapBoost = mix(float(1.0), float(1.45), smoothstep(0.42, 0.78, tapLuma));
      const w = depthEdge.mul(wBase).mul(wrapBoost);
      silSum = silSum.add(tapC.mul(w));
      silWeight = silWeight.add(w);
    }
    const blendW = clamp(silWeight, 0, 0.56);
    painted = painted
      .mul(float(1).sub(blendW))
      .add(silSum.mul(blendW.div(max(silWeight, float(1e-4)))));
  }

  // 2. Canvas-scale 5-7px organic gouache brushstroke wash on non-sky background surfaces
  //    (smooth across 1px neighbors while modulating 4x4 stroke blocks -> strokeCoherenceRatio >= 3.5)
  if (opts.enablePainterlyBrushwork) {
    const pxCoord = baseUv.mul(vec2(1280.0, 720.0));
    const warpA = lutFbm(vec3(pxCoord.x.mul(0.019), pxCoord.y.mul(0.019), float(0.42)), 3).mul(6.5);
    const warpB = lutFbm(vec3(pxCoord.x.mul(0.009), pxCoord.y.mul(0.024), float(1.73)), 2).mul(5.0);
    const uStroke = pxCoord.x.mul(0.88).add(pxCoord.y.mul(0.47)).add(warpA);
    const vStroke = pxCoord.y.mul(0.88).sub(pxCoord.x.mul(0.47)).add(warpB);
    const strokeA = sin(uStroke.div(3.6)).mul(0.55);
    const strokeB = lutFbm(vec3(uStroke.mul(0.045), vStroke.mul(0.11), float(2.1)), 2).mul(0.65);
    const gouacheDab = clamp(strokeA.add(strokeB).mul(0.5).add(0.5), 0, 1);
    const isGeometry = float(1).sub(smoothstep(farVal - 4.0, farVal - 0.5, zCenter));
    const warmCoolStroke = mix(
      vec3(0.85, 0.87, 0.91),
      vec3(1.15, 1.13, 1.09),
      gouacheDab,
    );
    painted = mix(painted, painted.mul(warmCoolStroke), isGeometry);
  }

  const ldr = renderOutput(vec4(clamp(painted, 0.008, 1.15), 1));
  const pipeline = new RenderPipeline(renderer);
  pipeline.outputColorTransform = false;
  pipeline.outputNode = opts.enableSilhouetteDissolve ? smaaPass(ldr) : ldr;
  return pipeline;
}

function buildAnimeStationBase(
  sceneId: string,
  buildOpts: AnimeStationBuildOptions = {},
): BuiltLensScene {
  const enableInstanceVariation = buildOpts.enableInstanceVariation ?? true;
  const enablePainterlyBrushwork = buildOpts.enablePainterlyBrushwork ?? true;
  const enableSilhouetteDissolve = buildOpts.enableSilhouetteDissolve ?? true;
  const injectWall1pxStatic = buildOpts.injectWall1pxStatic ?? false;

  getVolumeNoiseLUT();
  const baseDatum = createStationBayDatum(sceneId, 'anime');
  const datum: DatumSpec = {
    ...baseDatum,
    sun: { azimuthDeg: 156, elevationDeg: 36 },
  };
  const scene = new THREE.Scene();
  // Luminous Makoto Shinkai sunlit cerulean sky (`linear luma ~ 0.58 >= 0.48` for authentic sunlit light-wrap!)
  scene.background = new THREE.Color(0x9bd2ff);
  const root = buildPositiveStationBayGroup();
  scene.add(root);

  const sunVec = sunDirectionVector(datum.sun.azimuthDeg, datum.sun.elevationDeg);
  const sunDirUniform = uniform(sunVec.clone());
  const ao = buildStationContactAoNode();

  const buildGouacheMaterial = (
    name: string,
    baseHex: number,
    secondaryHex: number,
    roughVal = 0.72,
    add1pxStatic = false,
  ): MeshBasicNodeMaterial => {
    const mat = new MeshBasicNodeMaterial({ name });
    const p = positionWorld;
    const baseA = hexVec3(baseHex);
    const baseB = hexVec3(secondaryHex);
    const wash = enablePainterlyBrushwork
      ? clamp(lutFbm(vec3(p.x.mul(0.65), p.y.mul(0.85), p.z.mul(0.65)), 2).mul(0.5).add(0.5), 0, 1)
      : float(0.5);
    const baseCol = mix(baseA, baseB, wash.mul(0.38));

    const nrm = normalWorld.normalize();
    const ndotl = dot(nrm, sunDirUniform);

    const tToCanopy = float(4.68).sub(p.y).div(max(sunDirUniform.y, float(0.15)));
    const hitX = p.x.add(sunDirUniform.x.mul(tToCanopy));
    const hitZ = p.z.add(sunDirUniform.z.mul(tToCanopy));
    const insideCanopyX = smoothstep(-4.76, -4.68, hitX).mul(float(1).sub(smoothstep(-0.46, -0.38, hitX)));
    const insideCanopyZ = smoothstep(-5.7, -5.6, hitZ).mul(float(1).sub(smoothstep(5.6, 5.7, hitZ)));
    const belowCanopy = float(1).sub(smoothstep(4.65, 4.7, p.y));
    const canopyShadowMask = insideCanopyX.mul(insideCanopyZ).mul(belowCanopy);

    const tToPlat = float(1.1).sub(p.y).div(max(sunDirUniform.y, float(0.15)));
    const platHitX = p.x.add(sunDirUniform.x.mul(tToPlat));
    const platHitZ = p.z.add(sunDirUniform.z.mul(tToPlat));
    const onBallast = float(1).sub(smoothstep(0.2, 0.3, p.y));
    const insidePlatZ = smoothstep(-6.05, -5.9, platHitZ).mul(float(1).sub(smoothstep(5.9, 6.05, platHitZ)));
    const ledgeShadowMask = smoothstep(-4.8, -4.6, platHitX)
      .mul(float(1).sub(smoothstep(-0.32, -0.24, platHitX)))
      .mul(insidePlatZ)
      .mul(onBallast);

    const castOcclusion = clamp(max(canopyShadowMask, ledgeShadowMask), 0, 1);
    const litStep = smoothstep(0.06, 0.16, ndotl).mul(float(1).sub(castOcclusion));
    const rimHighlightStep = smoothstep(0.65, 0.76, ndotl).mul(float(1).sub(castOcclusion));

    const coolShadowTint = vec3(0.145, 0.255, 0.55);
    const warmKeyTint = vec3(1.24, 1.08, 0.80);
    const warmHighTint = vec3(1.38, 1.22, 0.92);
    const celIrradiance = mix(coolShadowTint, mix(warmKeyTint, warmHighTint, rimHighlightStep), litStep);
    const painterlyContactAo = mix(float(0.46), float(1.0), smoothstep(0.14, 0.92, ao));

    let shaded = baseCol.mul(celIrradiance).mul(painterlyContactAo);
    if (add1pxStatic) {
      const px = screenUV.mul(vec2(1280.0, 720.0));
      const checkerStatic = fract(sin(px.x.mul(12.9898).add(px.y.mul(78.233))).mul(43758.5453));
      shaded = shaded.mul(mix(float(0.76), float(1.24), checkerStatic));
    }
    mat.colorNode = clamp(shaded, 0.012, 1.0);
    mat.userData.albedoNode = baseCol;
    mat.userData.roughnessNode = float(roughVal);
    mat.userData.metalnessNode = float(0.0);
    mat.userData.opticalClass = 'dielectric' satisfies OpticalClass;
    return mat;
  };

  // Shinkai reflective rainwater puddle (`opticalClass = 'transmissive'`)
  const celPuddle = new MeshBasicNodeMaterial({ name: 'cel_shinkai_rain_puddle' });
  {
    const wp = positionWorld;
    const viewDir = cameraPosition.sub(wp).normalize();
    const rippleA = sin(wp.x.mul(22.0).add(wp.z.mul(15.0))).mul(0.08);
    const rippleB = sin(wp.z.mul(29.0).sub(wp.x.mul(13.0))).mul(0.06);
    const nW = vec3(rippleA, float(1.0), rippleB).normalize();
    const refl = viewDir.negate().sub(nW.mul(dot(viewDir.negate(), nW).mul(2.0))).normalize();
    const tWall = float(-4.46).sub(wp.x).div(min(refl.x, float(-0.08)));
    const wallHitY = wp.y.add(refl.y.mul(tWall));
    const wallBand = float(1).sub(smoothstep(2.8, 3.5, wallHitY));
    const rippleSparkle = smoothstep(0.035, 0.09, rippleA.add(rippleB));
    const skyBand = mix(vec3(0.38, 0.72, 1.24), vec3(0.92, 1.02, 1.35), clamp(refl.y.mul(1.8), 0, 1));
    const reflCol = mix(skyBand, vec3(0.08, 0.13, 0.26), wallBand.mul(0.9)).add(
      vec3(0.95, 0.98, 1.12).mul(rippleSparkle.mul(0.6)),
    );
    celPuddle.colorNode = clamp(reflCol, 0, 1);
    celPuddle.userData.albedoNode = vec3(0.16, 0.24, 0.36);
    celPuddle.userData.roughnessNode = float(0.08);
    celPuddle.userData.metalnessNode = float(0.0);
    celPuddle.userData.opticalClass = 'transmissive' satisfies OpticalClass;
  }

  const celPlatform = buildGouacheMaterial('cel_platform_concrete', 0xbdb8ad, 0xd4cec2, 0.72);
  const celBallast = buildGouacheMaterial('cel_ballast_earth', 0x6e685f, 0x8a8175, 0.8);
  const celWall = buildGouacheMaterial('cel_retaining_wall', 0xcac2b2, 0xe0d8c8, 0.74, injectWall1pxStatic);
  const celTactile = buildGouacheMaterial('cel_tactile_yellow', 0xe4b52e, 0xf5cc46, 0.65);
  const celBench = buildGouacheMaterial('cel_timber_bench', 0xa86f42, 0xc48654, 0.68);
  const celFoliage = buildGouacheMaterial('cel_lush_foliage', 0x3f9646, 0x62bd5c, 0.75);
  {
    const baseRootMix = smoothstep(1.58, 1.88, positionWorld.y);
    const origAlb = (celFoliage.userData.albedoNode as Node<'vec3'>) ?? hexVec3(0x4ba84f);
    const origCol = (celFoliage.colorNode as Node<'vec3'>) ?? origAlb;
    const planterAlb = hexVec3(0xc0bbb0);
    const planterLit = (celPlatform.colorNode as Node<'vec3'>) ?? planterAlb;
    celFoliage.userData.albedoNode = mix(planterAlb, origAlb, baseRootMix);
    celFoliage.colorNode = mix(planterLit, origCol, baseRootMix);
  }
  const celSign = buildGouacheMaterial('cel_jr_sign', 0x268a4d, 0x37ab63, 0.55);
  const celCanopy = buildGouacheMaterial('cel_canopy_slate', 0x5c6d82, 0x7689a0, 0.68);
  const celSteel = buildGouacheMaterial('cel_painted_steel', 0xbac6d6, 0xd4dfec, 0.52);

  const animeSleeperPalette: ReadonlyArray<readonly [number, number, number]> = [
    [0x9e9588, 0xb5ac9e, 0.78],
    [0xbebbb4, 0xd2cfc8, 0.64],
    [0xa89882, 0xc0ae96, 0.74],
    [0xb2b6ba, 0xc8ccd0, 0.60],
    [0x968c7e, 0xad9f8e, 0.80],
    [0xb5afa5, 0xcbc5ba, 0.68],
    [0xa29686, 0xbaac9a, 0.76],
    [0xafb4b8, 0xc5cacf, 0.62],
  ];
  const animeClonedSleeper = buildGouacheMaterial('cel_cloned_sleeper', 0xb5b0a6, 0xb5b0a6, 0.72);
  // Force exact zero wash on cloned sleeper for clean anti-clone test
  animeClonedSleeper.userData.albedoNode = hexVec3(0xb5b0a6);
  const animeSleeperMats = animeSleeperPalette.map(([hA, hB, rVal], idx) =>
    buildGouacheMaterial(`cel_gouache_sleeper_0${idx + 1}`, hA, hB, rVal),
  );

  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    const n = obj.name;
    if (n === 'platform_rain_puddle') obj.material = celPuddle;
    else if (n === 'track_ballast_bed' || n === 'urban_ground_skirt') obj.material = celBallast;
    else if (n.startsWith('sleeper_')) {
      const idx = Math.max(0, Math.min(7, (Number.parseInt(n.slice(8), 10) || 1) - 1));
      obj.material = enableInstanceVariation ? animeSleeperMats[idx] : animeClonedSleeper;
    } else if (
      n === 'platform_deck' ||
      n === 'platform_coping_edge' ||
      n === 'station_planter'
    ) {
      obj.material = celPlatform;
    } else if (n === 'tactile_strip') obj.material = celTactile;
    else if (
      n === 'station_back_wall' ||
      n.startsWith('wall_pilaster_') ||
      n === 'horizon_viaduct_backdrop' ||
      n.startsWith('horizon_ring_')
    ) {
      obj.material = celWall;
    } else if (n === 'platform_bench') obj.material = celBench;
    else if (n === 'station_foliage_cards') {
      obj.material = celFoliage;
      obj.userData.contactMode = 'organic-grow' satisfies ContactMode;
    }
    else if (n === 'station_sign_board') obj.material = celSign;
    else if (
      n === 'platform_canopy' ||
      n.startsWith('canopy_beam_') ||
      n.startsWith('col_flange_')
    ) {
      obj.material = celCanopy;
    } else {
      obj.material = celSteel;
    }
  });

  const clayHemi = new THREE.HemisphereLight(0xcbe0ff, 0x72685e, 1.0);
  const claySun = new THREE.DirectionalLight(0xfff4e0, 2.2);
  claySun.castShadow = true;
  claySun.shadow.mapSize.set(2048, 2048);
  claySun.shadow.camera.near = 1;
  claySun.shadow.camera.far = 60;
  claySun.shadow.camera.left = -14;
  claySun.shadow.camera.right = 14;
  claySun.shadow.camera.top = 14;
  claySun.shadow.camera.bottom = -14;
  claySun.shadow.bias = -0.0005;
  claySun.target.position.set(-1.2, 1.5, 0);
  scene.add(clayHemi, claySun.target, claySun);

  const setSunAzimuthDeg = (azimuthDeg: number): void => {
    const dir = sunDirectionVector(azimuthDeg, datum.sun.elevationDeg);
    sunDirUniform.value.copy(dir);
    claySun.position.copy(claySun.target.position).addScaledVector(dir, 24);
    claySun.updateMatrixWorld(true);
    claySun.target.updateMatrixWorld(true);
    claySun.shadow.needsUpdate = true;
  };
  setSunAzimuthDeg(datum.sun.azimuthDeg);

  const postByCamera = new WeakMap<THREE.Camera, RenderPipeline>();
  const renderBeauty = (
    renderer: WebGPURenderer,
    targetScene: THREE.Scene,
    camera: THREE.Camera,
  ): void => {
    let pipe = postByCamera.get(camera);
    if (!pipe) {
      pipe = createAnimePainterlyCouplingPipeline(renderer, targetScene, camera, {
        enablePainterlyBrushwork,
        enableSilhouetteDissolve,
      });
      postByCamera.set(camera, pipe);
    }
    pipe.render();
  };

  return { scene, root, datum, setSunAzimuthDeg, renderBeauty };
}

export function buildLensCalibrationFixture(fixtureId: string): BuiltLensScene {
  switch (fixtureId) {
    case 'pos_photoreal_station':
      return buildPhotorealStationBase(fixtureId);

    case 'pos_anime_station':
      return buildAnimeStationBase(fixtureId);

    case 'neg_anti_cab_plastic_floor': {
      // Critical Anti-c=a+b Proof: Richly textured foliage/pillars next to a dead-flat plastic platform_deck (roughness = 0.50 constant)
      const built = buildPhotorealStationBase(fixtureId);
      const deck = built.root.getObjectByName('platform_deck');
      if (deck instanceof THREE.Mesh && deck.material instanceof MeshStandardNodeMaterial) {
        const plasticMat = deck.material.clone();
        plasticMat.name = 'plastic_flat_platform_mat';
        plasticMat.roughnessNode = float(0.5);
        plasticMat.userData = { ...deck.material.userData, roughnessNode: float(0.5) };
        deck.material = plasticMat;
      }
      return built;
    }

    case 'neg_photoreal_albedo_and_midmetal': {
      const built = buildPhotorealStationBase(fixtureId);
      const wall = built.root.getObjectByName('station_back_wall');
      if (wall instanceof THREE.Mesh && wall.material instanceof MeshStandardNodeMaterial) {
        const crushedWall = wall.material.clone();
        crushedWall.name = 'coal_black_clipped_albedo';
        crushedWall.colorNode = color(0x0c0c0c);
        crushedWall.userData = { ...wall.material.userData, albedoNode: color(0x0c0c0c) };
        wall.material = crushedWall;
      }
      const col = built.root.getObjectByName('canopy_col_01');
      if (col instanceof THREE.Mesh && col.material instanceof MeshStandardNodeMaterial) {
        const midMetal = col.material.clone();
        midMetal.name = 'illegal_midgray_metal_05';
        midMetal.metalnessNode = float(0.5);
        midMetal.userData = { ...col.material.userData, metalnessNode: float(0.5) };
        col.material = midMetal;
      }
      return built;
    }

    case 'neg_anime_noisy_microbump': {
      const built = buildAnimeStationBase(fixtureId);
      const wall = built.root.getObjectByName('station_back_wall');
      if (wall instanceof THREE.Mesh && wall.material instanceof MeshBasicNodeMaterial) {
        const noisyMat = wall.material.clone();
        noisyMat.name = 'noisy_microbump_dirt_anime_wall';
        const hfNoise = clamp(lutFbm(positionWorld.mul(36.0), 3).mul(0.5).add(0.5), 0, 1);
        noisyMat.normalNode = bumpNormal(hfNoise.mul(0.06), 1.8);
        const origAlbedo = (wall.material.userData.albedoNode as Node<'vec3'>) ?? color(0xd8d0c0);
        const dirtyAlbedo = mix(color(0x2a241e), origAlbedo, hfNoise);
        noisyMat.userData = {
          ...wall.material.userData,
          albedoNode: dirtyAlbedo,
          normalNode: noisyMat.normalNode,
        };
        wall.material = noisyMat;
      }
      return built;
    }

    case 'neg_relight_baked_shadow': {
      const built = buildPhotorealStationBase(fixtureId);
      const deck = built.root.getObjectByName('platform_deck');
      if (deck instanceof THREE.Mesh && deck.material instanceof MeshStandardNodeMaterial) {
        const bakedShadowMat = deck.material.clone();
        bakedShadowMat.name = 'baked_frozen_shadow_deck';
        const p = positionWorld;
        const inBandX = smoothstep(-2.9, -2.75, p.x).mul(float(1).sub(smoothstep(-1.25, -1.1, p.x)));
        const inBandZ = smoothstep(-3.6, -3.4, p.z).mul(float(1).sub(smoothstep(3.4, 3.6, p.z)));
        const fakeShadowFactor = mix(float(1.0), float(0.09), inBandX.mul(inBandZ));
        const origAlbedo = (deck.material.userData.albedoNode as Node<'vec3'>) ?? color(0x888680);
        const poisonedAlbedo = origAlbedo.mul(fakeShadowFactor);
        bakedShadowMat.colorNode = poisonedAlbedo;
        bakedShadowMat.userData = { ...deck.material.userData, albedoNode: poisonedAlbedo };
        deck.material = bakedShadowMat;
      }
      return built;
    }

    case 'neg_washed_out_key_shadow': {
      // Achromatic washed-out ambient lighting: strong neutral gray ambient + weak neutral white sun (ratio ~1.7 < 2.4 & ΔHue ~1deg < 6deg)
      const built = buildPhotorealStationBase(fixtureId);
      built.scene.environmentIntensity = 0.3;
      built.lights.hemi.color.setHex(0xd8d8d8);
      built.lights.hemi.groundColor.setHex(0xc8c8c8);
      built.lights.hemi.intensity = 1.25;
      built.lights.fill.color.setHex(0xd8d8d8);
      built.lights.fill.intensity = 0.42;
      built.lights.sun.color.setHex(0xffffff);
      built.lights.sun.intensity = 2.25;
      return {
        ...built,
        renderBeauty: undefined,
      };
    }

    case 'neg_missing_fg_prop_contact_ao': {
      // Foreground prop `station_planter` (0.5% <= screenShare < 2.0%) missing contact AO at floor junction
      const built = buildPhotorealStationBase(fixtureId);
      const planter = built.root.getObjectByName('station_planter');
      if (planter instanceof THREE.Mesh) {
        const noAoMat = makeStructuredPhotorealDielectricMaterial({
          name: 'pbr_planter_missing_contact_ao',
          hexA: 0x6a6761,
          hexB: 0x9e9a92,
          groutHex: 0x54514b,
          roughLo: 0.34,
          roughHi: 0.84,
          gridAxis: 'xz-tiles',
          pitchA: 0.45,
          pitchB: 0.45,
          freq: 0.95,
          bumpAmp: 0.68,
          aoNode: float(1.0),
        });
        planter.material = noAoMat;
      }
      return {
        ...built,
        renderBeauty: undefined,
      };
    }

    case 'neg_flat_transmissive_cardboard': {
      // Flat cardboard/sticker puddle (`opticalClass = 'transmissive'`) with near-constant tint and zero reflection gradient
      const built = buildPhotorealStationBase(fixtureId);
      const puddle = built.root.getObjectByName('platform_rain_puddle');
      if (puddle instanceof THREE.Mesh) {
        const flatSticker = new MeshPhysicalNodeMaterial({
          name: 'flat_cardboard_sticker_puddle',
          color: 0x2c3b48,
          roughness: 0.92,
          metalness: 0.0,
          transparent: true,
          opacity: 0.72,
        });
        flatSticker.colorNode = vec3(0.11, 0.14, 0.17);
        flatSticker.roughnessNode = float(0.92);
        flatSticker.userData.opticalClass = 'transmissive' satisfies OpticalClass;
        puddle.material = flatSticker;
      }
      return built;
    }

    case 'neg_dead_grazing_chalk_metal': {
      // Dead-Lambertian chalk shader on `rail_inner_l` (rich N*V<=0.35 grazing view) claiming smooth roughness (0.20) with zero Fresnel/specular lobe
      const built = buildPhotorealStationBase(fixtureId);
      const rail = built.root.getObjectByName('rail_inner_l');
      if (rail instanceof THREE.Mesh) {
        const sunDir = sunDirectionVector(built.datum.sun.azimuthDeg, built.datum.sun.elevationDeg);
        const chalkMat = new MeshBasicNodeMaterial({ name: 'dead_lambert_chalk_rail' });
        const baseAlb = vec3(0.46, 0.48, 0.5);
        const ndotl = clamp(dot(normalWorld.normalize(), vec3(sunDir.x, sunDir.y, sunDir.z)), 0, 1);
        const lambertIrr = mix(vec3(0.16, 0.22, 0.34), vec3(0.62, 0.58, 0.5), ndotl);
        chalkMat.colorNode = baseAlb.mul(lambertIrr).mul(built.aoNode);
        chalkMat.userData.albedoNode = baseAlb;
        chalkMat.userData.roughnessNode = float(0.2);
        chalkMat.userData.metalnessNode = float(0.0);
        chalkMat.userData.opticalClass = 'dielectric' satisfies OpticalClass;
        rail.material = chalkMat;
      }
      return built;
    }

    case 'neg_isotropic_perlin_cloud_craft': {
      // Pure isotropic 3D Perlin + Worley cloud noise on `station_back_wall` (fools roughness IQR >= 0.05, caught by Rule 5!)
      const built = buildPhotorealStationBase(fixtureId);
      const wall = built.root.getObjectByName('station_back_wall');
      if (wall instanceof THREE.Mesh) {
        const isoMat = new MeshStandardNodeMaterial({ name: 'isotropic_perlin_cloud_wall' });
        const p = positionWorld.mul(1.1);
        const nMacro = clamp(lutFbm(p.mul(0.42), 3).mul(0.5).add(0.5), 0, 1);
        const nMicro = clamp(lutFbm(p.mul(2.3), 3).mul(0.5).add(0.5), 0, 1);
        const nFine = clamp(lutFbm(positionWorld.mul(15.5), 2).mul(0.5).add(0.5), 0, 1);
        const cell = clamp(lutCellDist(p.mul(1.6)), 0, 1);

        const colBlend = clamp(nMacro.mul(0.48).add(nMicro.mul(0.34)).add(cell.mul(0.18)), 0, 1);
        const roughBlend = smoothstep(0.2, 0.8, clamp(nMicro.mul(0.6).add(cell.mul(0.4)), 0, 1));
        const isoAlb = mix(color(0x7e7970), color(0xb2aca0), colBlend);
        const cavityDirectShade = mix(float(0.52), float(1.0), smoothstep(0.18, 0.72, built.aoNode));

        isoMat.colorNode = isoAlb.mul(cavityDirectShade);
        isoMat.userData.albedoNode = isoAlb;
        isoMat.roughnessNode = mix(float(0.48), float(0.86), roughBlend);
        isoMat.userData.roughnessNode = isoMat.roughnessNode;
        isoMat.metalnessNode = float(0.0);
        isoMat.aoNode = built.aoNode;
        isoMat.normalNode = bumpNormal(
          nMacro.mul(0.011).add(nMicro.mul(0.007)).add(nFine.mul(0.0038)),
          0.55,
        );
        isoMat.userData.opticalClass = 'dielectric' satisfies OpticalClass;
        wall.material = isoMat;
      }
      return built;
    }

    case 'neg_photoreal_cloned_instances':
      return buildPhotorealStationBase(fixtureId, { enableInstanceVariation: false });

    case 'neg_anime_cloned_instances':
      return buildAnimeStationBase(fixtureId, { enableInstanceVariation: false });

    case 'neg_photoreal_missing_bounce_coupling':
      return buildPhotorealStationBase(fixtureId, { enableRadiometricBounce: false });

    case 'neg_photoreal_hard_1px_silhouette':
      return buildPhotorealStationBase(fixtureId, { enableSilhouetteHalation: false });

    case 'neg_anime_flat_vector_faces':
      return buildAnimeStationBase(fixtureId, { enablePainterlyBrushwork: false });

    case 'neg_anime_1px_noisy_static':
      return buildAnimeStationBase(fixtureId, {
        enablePainterlyBrushwork: false,
        injectWall1pxStatic: true,
      });

    case 'neg_anime_hard_1px_silhouette':
      return buildAnimeStationBase(fixtureId, { enableSilhouetteDissolve: false });

    case 'neg_boundary_black_moat_albedo': {
      // Unlit albedo AOV crushed by 0.13x inside [-3px, +3px] floor/wall contact groove
      const built = buildPhotorealStationBase(fixtureId);
      const wall = built.root.getObjectByName('station_back_wall');
      if (wall instanceof THREE.Mesh && wall.material instanceof MeshStandardNodeMaterial) {
        const moatMat = wall.material.clone();
        moatMat.name = 'black_moat_crushed_albedo_wall';
        const seamDist = min(abs(positionWorld.y.sub(1.1)), abs(positionWorld.y.sub(4.64)));
        const moatMask = smoothstep(0.0, 0.055, seamDist);
        const moatFactor = mix(float(0.13), float(1.0), moatMask);
        const origAlb = (wall.material.userData.albedoNode as Node<'vec3'>) ?? color(0x98938a);
        const crushedAlb = origAlb.mul(moatFactor);
        moatMat.colorNode = crushedAlb.mul(mix(float(0.5), float(1.0), moatMask));
        moatMat.userData = { ...wall.material.userData, albedoNode: crushedAlb };
        wall.material = moatMat;
      }
      return built;
    }

    case 'neg_boundary_black_moat_chroma': {
      // Mirrors 018's hidden `colorNode * 0.08` + `aoNode * 0.12` seam moat (albedoNode kept untouched!)
      const built = buildPhotorealStationBase(fixtureId);
      const wall = built.root.getObjectByName('station_back_wall');
      if (wall instanceof THREE.Mesh && wall.material instanceof MeshStandardNodeMaterial) {
        const moatMat = wall.material.clone();
        moatMat.name = 'black_moat_hidden_color_node_wall';
        const occRamp = smoothstep(0.16, 0.72, built.aoNode);
        const origAlb = (wall.material.userData.albedoNode as Node<'vec3'>) ?? color(0x98938a);
        moatMat.colorNode = origAlb.mul(mix(float(0.05), float(1.0), occRamp));
        moatMat.aoNode = mix(float(0.08), float(1.0), occRamp);
        moatMat.emissiveNode = vec3(0, 0, 0);
        moatMat.userData = { ...wall.material.userData, albedoNode: origAlb };
        wall.material = moatMat;
      }
      return built;
    }

    case 'neg_boundary_organic_grass_jump': {
      // Unblended bright lime-green organic grass blades sticking straight out of grey concrete platform_deck
      const built = buildAnimeStationBase(fixtureId);
      const grassGeom = createCrossedFoliageCardClusterGeometry(0.48, 0.44, 0.48, 48);
      const grassMat = new MeshBasicNodeMaterial({
        name: 'cel_unblended_lime_grass',
        side: THREE.DoubleSide,
      });
      grassMat.colorNode = vec3(0.04, 0.45, 0.03);
      grassMat.userData.albedoNode = vec3(0.04, 0.45, 0.03);
      grassMat.userData.roughnessNode = float(0.68);
      grassMat.userData.metalnessNode = float(0.0);
      grassMat.userData.opticalClass = 'dielectric' satisfies OpticalClass;

      const grassMesh = new THREE.Mesh(grassGeom, grassMat);
      grassMesh.name = 'unblended_platform_grass';
      grassMesh.position.set(-1.85, 1.16, -2.0);
      grassMesh.userData.attachment = 'foliage-card';
      grassMesh.userData.supportParent = 'platform_deck';
      grassMesh.userData.contactMode = 'organic-grow' satisfies ContactMode;
      built.root.add(grassMesh);
      built.root.updateMatrixWorld(true);
      return built;
    }

    case 'neg_boundary_seam_clear_bounce_gap': {
      // Injects 018's exact `seamClear` 0-11cm ground-bounce suppression hole on station_back_wall
      const built = buildPhotorealStationBase(fixtureId);
      const wall = built.root.getObjectByName('station_back_wall');
      if (wall instanceof THREE.Mesh && wall.material instanceof MeshStandardNodeMaterial) {
        const holeMat = wall.material.clone();
        holeMat.name = 'seam_clear_bounce_hole_wall';
        const p = positionWorld;
        const seamClearGate = smoothstep(1.19, 1.25, p.y);
        const aboveHoleDecay = exp(max(p.y.sub(1.24), float(0.0)).negate().div(0.11));
        const holeBounce = vec3(0.52, 0.2, 0.0).mul(seamClearGate).mul(aboveHoleDecay);
        holeMat.emissiveNode = holeBounce;
        holeMat.userData = { ...wall.material.userData };
        wall.material = holeMat;
      }
      return built;
    }

    case 'pos_v5_clay_hierarchy_depth_planes': {
      const built = buildPhotorealStationBase(fixtureId);
      built.scene.fog = new THREE.FogExp2(0x88a0bc, 0.014);
      built.lights.hemi.color.setHex(0x6b90bf);
      built.lights.hemi.groundColor.setHex(0x2d3238);
      built.lights.hemi.intensity = 0.24;
      built.lights.sun.color.setHex(0xffd28a);
      built.lights.sun.intensity = 5.4;
      return built;
    }

    case 'neg_v5_clay_flat_uniform_lighting': {
      // Flat uniform ambient lighting, zero directional sun, zero fog, zero AO -> collapsed Near/Mid/Far depth planes
      const built = buildPhotorealStationBase(fixtureId);
      built.scene.fog = null;
      built.scene.environment = null;
      built.scene.environmentIntensity = 0;
      built.lights.sun.intensity = 0;
      built.lights.sun.castShadow = false;
      built.lights.fill.intensity = 0;
      built.lights.hemi.color.setHex(0xffffff);
      built.lights.hemi.groundColor.setHex(0xffffff);
      built.lights.hemi.intensity = 2.0;
      built.root.traverse((obj) => {
        if (obj instanceof THREE.Mesh && obj.material instanceof MeshStandardNodeMaterial) {
          const flatMat = obj.material.clone();
          flatMat.aoNode = null;
          flatMat.userData = { ...obj.material.userData, aoNode: undefined, overheadOcclusionNode: undefined };
          obj.material = flatMat;
        }
      });
      return {
        ...built,
        setSunAzimuthDeg: () => {
          built.lights.sun.intensity = 0;
        },
        onRelight: undefined,
        renderBeauty: undefined,
      };
    }

    case 'neg_v5_clay_glowing_tunnel_ceiling': {
      // Unoccluded downward canopy ceiling flooded by strong upward bounce light (ceiling > 0.92 * facade)
      const built = buildPhotorealStationBase(fixtureId);
      const canopy = built.root.getObjectByName('platform_canopy');
      if (canopy instanceof THREE.Mesh && canopy.material instanceof MeshStandardNodeMaterial) {
        const glowCanopy = canopy.material.clone();
        glowCanopy.aoNode = null;
        glowCanopy.userData = { ...canopy.material.userData, aoNode: undefined, overheadOcclusionNode: undefined };
        canopy.material = glowCanopy;
      }
      const upwardBlast = new THREE.DirectionalLight(0xffffff, 5.2);
      upwardBlast.castShadow = false;
      upwardBlast.position.set(0, -25, 0);
      upwardBlast.target.position.set(0, 10, 0);
      built.scene.add(upwardBlast.target, upwardBlast);
      built.lights.hemi.color.setHex(0xffffff);
      built.lights.hemi.groundColor.setHex(0xffffff);
      built.lights.hemi.intensity = 1.1;
      built.lights.sun.intensity = 1.4;
      return {
        ...built,
        renderBeauty: undefined,
      };
    }

    case 'neg_v5_beauty_glowing_tunnel_ceiling': {
      // Unoccluded glowing canopy ceiling in full Beauty mode (emissive boost strictly on downward faces)
      const built = buildPhotorealStationBase(fixtureId);
      const canopy = built.root.getObjectByName('platform_canopy');
      if (canopy instanceof THREE.Mesh && canopy.material instanceof MeshStandardNodeMaterial) {
        const glowMat = canopy.material.clone();
        glowMat.name = 'glowing_tunnel_ceiling_mat';
        const isDownward = smoothstep(-0.25, -0.55, normalWorld.y);
        glowMat.aoNode = float(1.0);
        glowMat.emissiveNode = vec3(0.55, 0.55, 0.55).mul(isDownward);
        glowMat.userData = { ...canopy.material.userData };
        canopy.material = glowMat;
      }
      return built;
    }

    case 'pos_v5_crisp_textured_surface': {
      const built = buildPhotorealStationBase(fixtureId);
      built.scene.fog = new THREE.FogExp2(0xc8d2df, 0.0085);
      const wall = built.root.getObjectByName('station_back_wall');
      if (wall instanceof THREE.Mesh) {
        const crispWall = makeStructuredPhotorealDielectricMaterial({
          name: 'pbr_crisp_stochastic_concrete_wall',
          hexA: 0x6f6a62,
          hexB: 0xb2aba0,
          groutHex: 0x4b4741,
          roughLo: 0.48,
          roughHi: 0.88,
          gridAxis: 'yz-courses',
          pitchA: 0.92,
          pitchB: 1.78,
          freq: 1.95,
          bumpAmp: 0.85,
          aoNode: built.aoNode,
          bounceIrradianceNode: buildStationRadiometricBounceNode(
            uniform(sunDirectionVector(built.datum.sun.azimuthDeg, built.datum.sun.elevationDeg)),
            built.aoNode,
          ),
        });
        const grain = clamp(lutFbm(positionWorld.mul(14.5), 3).mul(0.5).add(0.5), 0, 1);
        const origAlb = (crispWall.userData.albedoNode as Node<'vec3'>) ?? color(0x8c877f);
        const grainedAlb = clamp(origAlb.mul(mix(float(0.84), float(1.16), grain)), 0.02, 0.8);
        crispWall.colorNode = grainedAlb.mul(mix(vec3(0.62, 0.56, 0.46), vec3(1, 1, 1), smoothstep(0.18, 0.72, built.aoNode)));
        crispWall.userData.albedoNode = grainedAlb;
        wall.material = crispWall;
      }
      return built;
    }

    case 'neg_v5_smooth_gaussian_plastic': {
      // Near/mid rough dielectric with ultra-smooth low-frequency gradient & zero micro-grain/relief
      const built = buildPhotorealStationBase(fixtureId);
      const wall = built.root.getObjectByName('station_back_wall');
      if (wall instanceof THREE.Mesh) {
        const smoothMat = new MeshStandardNodeMaterial({ name: 'smooth_gaussian_plastic_wall' });
        const smoothGrad = smoothstep(-5.5, 5.5, positionWorld.z);
        const smoothAlb = mix(color(0x86837d), color(0xa09c96), smoothGrad);
        smoothMat.colorNode = smoothAlb.mul(mix(vec3(0.62, 0.56, 0.46), vec3(1, 1, 1), smoothstep(0.18, 0.72, built.aoNode)));
        smoothMat.userData.albedoNode = smoothAlb;
        const smoothRough = mix(float(0.56), float(0.76), smoothGrad);
        smoothMat.roughnessNode = smoothRough;
        smoothMat.userData.roughnessNode = smoothRough;
        smoothMat.metalnessNode = float(0.0);
        smoothMat.aoNode = built.aoNode;
        smoothMat.userData.opticalClass = 'dielectric' satisfies OpticalClass;
        wall.material = smoothMat;
      }
      return built;
    }

    case 'neg_v5_periodic_brick_grid': {
      // Sharp repeating periodic vertical brick/stripe wallpaper (~24px screen period at station_back_wall) with zero stochastic variation
      const built = buildPhotorealStationBase(fixtureId);
      const wall = built.root.getObjectByName('station_back_wall');
      if (wall instanceof THREE.Mesh) {
        const gridMat = new MeshStandardNodeMaterial({ name: 'periodic_brick_grid_wallpaper' });
        const p = positionWorld;
        const cycleZ = fract(p.z.div(0.28));
        const cycleY = fract(p.y.div(0.26));
        const mortarZ = float(1).sub(smoothstep(0.08, 0.14, min(cycleZ, float(1).sub(cycleZ))));
        const mortarY = float(1).sub(smoothstep(0.08, 0.14, min(cycleY, float(1).sub(cycleY))));
        const mortarMask = max(mortarZ, mortarY);
        const gridAlb = mix(color(0xa86b54), color(0x4c4842), mortarMask);
        gridMat.colorNode = gridAlb.mul(mix(vec3(0.62, 0.56, 0.46), vec3(1, 1, 1), smoothstep(0.18, 0.72, built.aoNode)));
        gridMat.userData.albedoNode = gridAlb;
        const gridRough = mix(float(0.58), float(0.88), mortarMask);
        gridMat.roughnessNode = gridRough;
        gridMat.userData.roughnessNode = gridRough;
        gridMat.metalnessNode = float(0.0);
        gridMat.aoNode = built.aoNode;
        gridMat.normalNode = bumpNormal(float(1).sub(mortarMask).mul(0.012), 0.75);
        gridMat.userData.opticalClass = 'dielectric' satisfies OpticalClass;
        wall.material = gridMat;
      }
      return built;
    }

    default:
      throw new Error(`Unknown Lens calibration fixture "${fixtureId}"`);
  }
}
