import * as THREE from 'three';
import {
  clamp,
  color,
  dot,
  float,
  max,
  min,
  mix,
  normalWorld,
  positionWorld,
  smoothstep,
  uniform,
  vec3,
} from 'three/tsl';

function hexVec3(hex: number): Node<'vec3'> {
  const c = new THREE.Color(hex);
  return vec3(c.r, c.g, c.b);
}
import { MeshBasicNodeMaterial, MeshStandardNodeMaterial, type Node } from 'three/webgpu';
import { bumpNormal, getVolumeNoiseLUT, lutCellDist, lutFbm } from '@/runtime';
import { buildPositiveStationBayGroup, createStationBayDatum } from './lawFixtures';
import type { DatumSpec, LensId, OpticalClass } from './types';

export interface BuiltLensScene {
  readonly scene: THREE.Scene;
  readonly root: THREE.Object3D;
  readonly datum: DatumSpec;
  readonly setSunAzimuthDeg: (azimuthDeg: number) => void;
}

export interface LensFixtureMeta {
  readonly id: string;
  readonly lens: LensId;
  readonly expectPass: boolean;
  readonly expectedRules?: ReadonlyArray<{ rule: string; mesh: string; owner: 'GEOMETRY' | 'LAYOUT' | 'MATERIAL' | 'LIGHT' }>;
}

export const LENS_SELF_TEST_FIXTURES: readonly LensFixtureMeta[] = [
  {
    id: 'pos_photoreal_station',
    lens: 'photoreal',
    expectPass: true,
  },
  {
    id: 'pos_anime_station',
    lens: 'anime',
    expectPass: true,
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

/** Analytic proximity Contact AO factor in [0.28, 1.0] around grounded & overhead station seams (applied solely to `aoNode` + direct cavity occlusion). */
function buildStationContactAoNode(): Node<'float'> {
  const p = positionWorld;
  const dPlatY = p.y.sub(1.1).abs();
  const dBallastY = p.y.abs();
  const dCanopyY = p.y.sub(4.64).abs();
  const dBackWall = p.x.add(4.46).abs();
  const dRiser = p.x.add(0.4).abs();
  const dCol1 = p.x.add(2.35).mul(p.x.add(2.35)).add(p.z.add(3.1).mul(p.z.add(3.1))).sqrt().sub(0.16).max(0);
  const dCol2 = p.x.add(2.35).mul(p.x.add(2.35)).add(p.z.sub(3.1).mul(p.z.sub(3.1))).sqrt().sub(0.16).max(0);
  const dBeamZ = min(p.z.add(3.1).abs().sub(0.13).max(0), p.z.sub(3.1).abs().sub(0.13).max(0));
  const dPilasters = min(
    min(p.z.add(4.4).abs(), p.z.add(1.2).abs()),
    min(p.z.sub(1.8).abs(), p.z.sub(4.6).abs()),
  ).sub(0.17).max(0);
  const dBench = p.x.add(3.15).abs().sub(0.29).max(0).add(p.z.add(0.55).abs().sub(0.92).max(0));
  const dPlanter = p.x.add(3.35).abs().sub(0.44).max(0).add(p.z.sub(1.65).abs().sub(0.62).max(0));

  const platHoriz = min(dBackWall, min(dCol1, min(dCol2, min(dBench, dPlanter))));
  const platCorner = smoothstep(0.0, 0.34, dPlatY.add(platHoriz));
  const ballastCorner = smoothstep(0.0, 0.36, dBallastY.add(dRiser));
  const canopyCorner = smoothstep(0.0, 0.34, dCanopyY.add(min(dBackWall, dBeamZ)));
  const pilasterCorner = smoothstep(0.0, 0.26, dBackWall.add(dPilasters));
  const rawAo = min(min(platCorner, ballastCorner), min(canopyCorner, pilasterCorner));
  return mix(float(0.22), float(1.0), rawAo);
}

function makePhotorealDielectricMaterial(opts: {
  name: string;
  hexA: number;
  hexB: number;
  roughLo: number;
  roughHi: number;
  freq: number;
  bumpAmp: number;
  aoNode: Node<'float'>;
}): MeshStandardNodeMaterial {
  const mat = new MeshStandardNodeMaterial({ name: opts.name });
  const p = positionWorld.mul(opts.freq);
  const nMacro = clamp(lutFbm(p.mul(0.4), 3).mul(0.5).add(0.5), 0, 1);
  const nMicro = clamp(lutFbm(p.mul(2.4), 3).mul(0.5).add(0.5), 0, 1);
  const nFineGrain = clamp(lutFbm(positionWorld.mul(16.0), 2).mul(0.5).add(0.5), 0, 1);
  const cell = clamp(lutCellDist(p.mul(1.5)), 0, 1);
  const blend = clamp(nMacro.mul(0.5).add(nMicro.mul(0.35)).add(cell.mul(0.15)), 0, 1);
  const roughContrast = smoothstep(0.22, 0.78, clamp(nMicro.mul(0.6).add(cell.mul(0.4)), 0, 1));

  mat.colorNode = mix(color(opts.hexA), color(opts.hexB), blend);
  mat.roughnessNode = mix(float(opts.roughLo), float(opts.roughHi), roughContrast);
  mat.metalnessNode = float(0.0);
  mat.aoNode = opts.aoNode;
  const heightField = nMacro.mul(0.014).add(nMicro.mul(0.008)).add(nFineGrain.mul(0.0045));
  mat.normalNode = bumpNormal(heightField, opts.bumpAmp);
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
  const p = positionWorld.mul(2.4);
  const brush = clamp(lutFbm(vec3(p.x.mul(3.0), p.y.mul(0.8), p.z.mul(3.0)), 3).mul(0.5).add(0.5), 0, 1);
  const fineBrush = clamp(lutFbm(positionWorld.mul(18.0), 2).mul(0.5).add(0.5), 0, 1);
  const wear = clamp(lutCellDist(p.mul(1.6)), 0, 1);
  const mixVal = smoothstep(0.24, 0.76, clamp(brush.mul(0.6).add(wear.mul(0.4)), 0, 1));

  mat.colorNode = mix(color(opts.hexA), color(opts.hexB), mixVal);
  mat.roughnessNode = mix(float(opts.roughLo), float(opts.roughHi), mixVal);
  mat.metalnessNode = float(0.92);
  mat.aoNode = opts.aoNode;
  mat.normalNode = bumpNormal(brush.mul(0.004).add(fineBrush.mul(0.0025)), 0.55);
  mat.userData.opticalClass = 'metal' satisfies OpticalClass;
  return mat;
}

function createProceduralSkyEquirectTexture(): THREE.DataTexture {
  const w = 64;
  const h = 32;
  const data = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) {
    const v = 1 - y / (h - 1); // 1 = zenith, 0 = nadir
    for (let x = 0; x < w; x++) {
      const o = (y * w + x) * 4;
      if (v >= 0.48) {
        const t = (v - 0.48) / 0.52;
        // Warm horizon -> clear azure sky zenith so raw steel reflects physical sky light!
        data[o] = Math.round(225 * (1 - t) + 125 * t);
        data[o + 1] = Math.round(220 * (1 - t) + 168 * t);
        data[o + 2] = Math.round(212 * (1 - t) + 232 * t);
      } else {
        const t = v / 0.48;
        // Warm concrete/earth ground bounce
        data[o] = Math.round(92 + 78 * t);
        data[o + 1] = Math.round(86 + 74 * t);
        data[o + 2] = Math.round(78 + 70 * t);
      }
      data[o + 3] = 255;
    }
  }
  const tex = new THREE.DataTexture(data, w, h, THREE.RGBAFormat);
  tex.mapping = THREE.EquirectangularReflectionMapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

function attachPhotorealLighting(scene: THREE.Scene, datum: DatumSpec): (azimuthDeg: number) => void {
  scene.background = new THREE.Color(0x9cb9d8);
  scene.environment = createProceduralSkyEquirectTexture();
  scene.environmentIntensity = 0.85;

  const hemi = new THREE.HemisphereLight(0xc2dcf8, 0x7a6c5d, 1.15);
  scene.add(hemi);

  const fill = new THREE.DirectionalLight(0x9cbbe8, 0.52);
  fill.position.set(-8, 9, -6);
  scene.add(fill);

  const sun = new THREE.DirectionalLight(0xfff1d8, 1.95);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.camera.near = 1;
  sun.shadow.camera.far = 48;
  sun.shadow.camera.left = -11;
  sun.shadow.camera.right = 11;
  sun.shadow.camera.top = 11;
  sun.shadow.camera.bottom = -11;
  sun.shadow.bias = -0.0005;
  sun.target.position.set(-1.2, 1.5, 0);
  scene.add(sun.target);
  scene.add(sun);

  const setSunAzimuthDeg = (azimuthDeg: number): void => {
    const dir = sunDirectionVector(azimuthDeg, datum.sun.elevationDeg);
    sun.position.copy(sun.target.position).addScaledVector(dir, 20);
    sun.updateMatrixWorld(true);
    sun.target.updateMatrixWorld(true);
    sun.shadow.needsUpdate = true;
  };
  setSunAzimuthDeg(datum.sun.azimuthDeg);
  return setSunAzimuthDeg;
}

function buildPhotorealStationBase(sceneId: string): BuiltLensScene {
  getVolumeNoiseLUT();
  const baseDatum = createStationBayDatum(sceneId, 'photoreal');
  const datum: DatumSpec = {
    ...baseDatum,
    sun: { azimuthDeg: 58, elevationDeg: 34 },
  };
  const scene = new THREE.Scene();
  const root = buildPositiveStationBayGroup();
  scene.add(root);

  const ao = buildStationContactAoNode();

  const concreteDeck = makePhotorealDielectricMaterial({
    name: 'pbr_concrete_deck',
    hexA: 0x6c6a66,
    hexB: 0xa29f98,
    roughLo: 0.46,
    roughHi: 0.88,
    freq: 0.95,
    bumpAmp: 0.65,
    aoNode: ao,
  });
  const ballastGravel = makePhotorealDielectricMaterial({
    name: 'pbr_ballast_gravel',
    hexA: 0x45413c,
    hexB: 0x767067,
    roughLo: 0.54,
    roughHi: 0.94,
    freq: 1.9,
    bumpAmp: 0.95,
    aoNode: ao,
  });
  const retainingWall = makePhotorealDielectricMaterial({
    name: 'pbr_architectural_wall',
    hexA: 0x7e7970,
    hexB: 0xb4aea2,
    roughLo: 0.48,
    roughHi: 0.86,
    freq: 0.85,
    bumpAmp: 0.6,
    aoNode: ao,
  });
  const tactileYellow = makePhotorealDielectricMaterial({
    name: 'pbr_tactile_tile',
    hexA: 0xa8821c,
    hexB: 0xd4aa32,
    roughLo: 0.42,
    roughHi: 0.76,
    freq: 2.2,
    bumpAmp: 0.55,
    aoNode: ao,
  });
  const warmTimber = makePhotorealDielectricMaterial({
    name: 'pbr_bench_timber',
    hexA: 0x69472a,
    hexB: 0x9c6d43,
    roughLo: 0.4,
    roughHi: 0.78,
    freq: 1.8,
    bumpAmp: 0.5,
    aoNode: ao,
  });
  const foliageLeaf = makePhotorealDielectricMaterial({
    name: 'pbr_foliage_shrub',
    hexA: 0x2e582c,
    hexB: 0x5c8c46,
    roughLo: 0.42,
    roughHi: 0.86,
    freq: 2.6,
    bumpAmp: 0.85,
    aoNode: ao,
  });
  const jrSignEnamel = makePhotorealDielectricMaterial({
    name: 'pbr_jr_sign_green',
    hexA: 0x246239,
    hexB: 0x3b8a54,
    roughLo: 0.28,
    roughHi: 0.56,
    freq: 1.5,
    bumpAmp: 0.3,
    aoNode: ao,
  });
  const paintedRoof = makePhotorealDielectricMaterial({
    name: 'pbr_canopy_roof',
    hexA: 0x535960,
    hexB: 0x7e868e,
    roughLo: 0.44,
    roughHi: 0.82,
    freq: 0.9,
    bumpAmp: 0.5,
    aoNode: ao,
  });
  const brushedSteel = makePhotorealMetalMaterial({
    name: 'pbr_brushed_steel',
    hexA: 0xbac0c6,
    hexB: 0xd4dade,
    roughLo: 0.22,
    roughHi: 0.58,
    aoNode: ao,
  });

  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    const n = obj.name;
    if (n === 'track_ballast_bed') obj.material = ballastGravel;
    else if (n === 'platform_deck' || n === 'platform_coping_edge' || n.startsWith('sleeper_') || n === 'station_planter') {
      obj.material = concreteDeck;
    } else if (n === 'tactile_strip') obj.material = tactileYellow;
    else if (n === 'station_back_wall' || n.startsWith('wall_pilaster_')) obj.material = retainingWall;
    else if (n === 'platform_bench') obj.material = warmTimber;
    else if (n === 'station_foliage_cluster') obj.material = foliageLeaf;
    else if (n === 'station_sign_board') obj.material = jrSignEnamel;
    else if (n === 'platform_canopy' || n.startsWith('canopy_beam_') || n.startsWith('col_flange_')) {
      obj.material = paintedRoof;
    } else {
      obj.material = brushedSteel;
    }
  });

  const setSunAzimuthDeg = attachPhotorealLighting(scene, datum);
  return { scene, root, datum, setSunAzimuthDeg };
}

function buildAnimeStationBase(sceneId: string): BuiltLensScene {
  getVolumeNoiseLUT();
  const baseDatum = createStationBayDatum(sceneId, 'anime');
  const datum: DatumSpec = {
    ...baseDatum,
    sun: { azimuthDeg: 58, elevationDeg: 34 },
  };
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x63a4e8);
  const root = buildPositiveStationBayGroup();
  scene.add(root);

  const sunVec = sunDirectionVector(datum.sun.azimuthDeg, datum.sun.elevationDeg);
  const sunDirUniform = uniform(sunVec.clone());

  // Analytic crisp ray-projected overhead canopy shadow for authentic Shinkai cel shadow bands on platform & wall
  const buildCelMaterial = (name: string, baseHex: number, roughVal = 0.72): MeshBasicNodeMaterial => {
    const mat = new MeshBasicNodeMaterial({ name });
    const baseCol = hexVec3(baseHex);
    const nrm = normalWorld.normalize();
    const ndotl = dot(nrm, sunDirUniform);

    // Ray-project world point along sunDirUniform up to canopy deck plane Y = 4.68m
    const p = positionWorld;
    const tToCanopy = float(4.68).sub(p.y).div(max(sunDirUniform.y, float(0.15)));
    const hitX = p.x.add(sunDirUniform.x.mul(tToCanopy));
    const hitZ = p.z.add(sunDirUniform.z.mul(tToCanopy));
    const insideCanopyX = smoothstep(-4.76, -4.68, hitX).mul(float(1).sub(smoothstep(-0.46, -0.38, hitX)));
    const insideCanopyZ = smoothstep(-5.7, -5.6, hitZ).mul(float(1).sub(smoothstep(5.6, 5.7, hitZ)));
    const belowCanopy = float(1).sub(smoothstep(4.45, 4.55, p.y));
    const canopyShadowMask = insideCanopyX.mul(insideCanopyZ).mul(belowCanopy);

    // Ray-project platform ledge shadow onto ballast track bed (x <= -0.26 at Y = 1.10m)
    const tToPlat = float(1.1).sub(p.y).div(max(sunDirUniform.y, float(0.15)));
    const platHitX = p.x.add(sunDirUniform.x.mul(tToPlat));
    const onBallast = float(1).sub(smoothstep(0.2, 0.3, p.y));
    const ledgeShadowMask = smoothstep(-4.8, -4.6, platHitX)
      .mul(float(1).sub(smoothstep(-0.32, -0.24, platHitX)))
      .mul(onBallast);

    const castOcclusion = clamp(max(canopyShadowMask, ledgeShadowMask), 0, 1);
    const litStep = smoothstep(0.08, 0.14, ndotl).mul(float(1).sub(castOcclusion));
    const rimHighlightStep = smoothstep(0.68, 0.74, ndotl).mul(float(1).sub(castOcclusion));

    // Cool cobalt-violet sky shadow vs warm golden sunlight key
    const coolShadowTint = vec3(0.42, 0.56, 0.88);
    const warmKeyTint = vec3(1.14, 1.01, 0.82);
    const warmHighTint = vec3(1.28, 1.14, 0.92);
    const celIrradiance = mix(coolShadowTint, mix(warmKeyTint, warmHighTint, rimHighlightStep), litStep);

    mat.colorNode = clamp(baseCol.mul(celIrradiance), 0, 1);
    // Expose pure unlit hand-painted base color & micro-surface channels for exact AOV extraction
    mat.userData.albedoNode = baseCol;
    mat.userData.roughnessNode = float(roughVal);
    mat.userData.metalnessNode = float(0.0);
    mat.userData.opticalClass = 'dielectric' satisfies OpticalClass;
    return mat;
  };

  const celPlatform = buildCelMaterial('cel_platform_concrete', 0xcac6bc, 0.72);
  const celBallast = buildCelMaterial('cel_ballast_earth', 0x7c756c, 0.8);
  const celWall = buildCelMaterial('cel_retaining_wall', 0xd8d0c0, 0.74);
  const celTactile = buildCelMaterial('cel_tactile_yellow', 0xf0c238, 0.65);
  const celBench = buildCelMaterial('cel_timber_bench', 0xb57a4a, 0.68);
  const celFoliage = buildCelMaterial('cel_lush_foliage', 0x4ca852, 0.75);
  const celSign = buildCelMaterial('cel_jr_sign', 0x2d9b58, 0.55);
  const celCanopy = buildCelMaterial('cel_canopy_slate', 0x75869c, 0.68);
  const celSteel = buildCelMaterial('cel_painted_steel', 0xc9d4e2, 0.52);

  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    const n = obj.name;
    if (n === 'track_ballast_bed') obj.material = celBallast;
    else if (n === 'platform_deck' || n === 'platform_coping_edge' || n.startsWith('sleeper_') || n === 'station_planter') {
      obj.material = celPlatform;
    } else if (n === 'tactile_strip') obj.material = celTactile;
    else if (n === 'station_back_wall' || n.startsWith('wall_pilaster_')) obj.material = celWall;
    else if (n === 'platform_bench') obj.material = celBench;
    else if (n === 'station_foliage_cluster') obj.material = celFoliage;
    else if (n === 'station_sign_board') obj.material = celSign;
    else if (n === 'platform_canopy' || n.startsWith('canopy_beam_') || n.startsWith('col_flange_')) {
      obj.material = celCanopy;
    } else {
      obj.material = celSteel;
    }
  });

  // Also add subtle directional light so Clay AOV renders crisp architectural lighting & shadows!
  const clayHemi = new THREE.HemisphereLight(0xcbe0ff, 0x72685e, 1.0);
  const claySun = new THREE.DirectionalLight(0xfff4e0, 2.2);
  claySun.castShadow = true;
  claySun.shadow.mapSize.set(2048, 2048);
  claySun.shadow.camera.near = 1;
  claySun.shadow.camera.far = 48;
  claySun.shadow.camera.left = -11;
  claySun.shadow.camera.right = 11;
  claySun.shadow.camera.top = 11;
  claySun.shadow.camera.bottom = -11;
  claySun.shadow.bias = -0.0005;
  claySun.target.position.set(-1.2, 1.5, 0);
  scene.add(clayHemi, claySun.target, claySun);

  const setSunAzimuthDeg = (azimuthDeg: number): void => {
    const dir = sunDirectionVector(azimuthDeg, datum.sun.elevationDeg);
    sunDirUniform.value.copy(dir);
    claySun.position.copy(claySun.target.position).addScaledVector(dir, 20);
    claySun.updateMatrixWorld(true);
    claySun.target.updateMatrixWorld(true);
    claySun.shadow.needsUpdate = true;
  };
  setSunAzimuthDeg(datum.sun.azimuthDeg);

  return { scene, root, datum, setSunAzimuthDeg };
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
        crushedWall.colorNode = color(0x0c0c0c); // ~18 sRGB < 35 sRGB physical dielectric floor!
        wall.material = crushedWall;
      }
      const col = built.root.getObjectByName('canopy_col_01');
      if (col instanceof THREE.Mesh && col.material instanceof MeshStandardNodeMaterial) {
        const midMetal = col.material.clone();
        midMetal.name = 'illegal_midgray_metal_05';
        midMetal.metalnessNode = float(0.5); // 100% inside forbidden [0.12, 0.85] band!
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
        // Paint an illegal frozen dark cast-shadow band across 30% of the platform deck (-2.8 <= x <= -1.2, -3.5 <= z <= 3.5)
        const p = positionWorld;
        const inBandX = smoothstep(-2.9, -2.75, p.x).mul(float(1).sub(smoothstep(-1.25, -1.1, p.x)));
        const inBandZ = smoothstep(-3.6, -3.4, p.z).mul(float(1).sub(smoothstep(3.4, 3.6, p.z)));
        const fakeShadowFactor = mix(float(1.0), float(0.09), inBandX.mul(inBandZ));
        const origCol = (deck.material.colorNode as Node<'vec3'>) ?? color(0x888680);
        bakedShadowMat.colorNode = origCol.mul(fakeShadowFactor);
        deck.material = bakedShadowMat;
      }
      return built;
    }

    default:
      throw new Error(`Unknown Lens calibration fixture "${fixtureId}"`);
  }
}
