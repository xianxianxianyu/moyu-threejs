import * as THREE from 'three';
import {
  MeshBasicNodeMaterial,
  MeshStandardNodeMaterial,
  PMREMGenerator,
  type WebGPURenderer,
} from 'three/webgpu';
import { SkyMesh } from 'three/addons/objects/SkyMesh.js';
import {
  DirtyPlanarReflector,
  bakeOcc,
  buildStaticMergeProxy,
  createStaticShadowBaker,
  enableCameraLayers,
  type StaticMergeProxyStats,
  type StaticShadowBakerHandle,
} from '@/runtime';
import {
  buildPurpleCloudMaterials,
  purpleCloudSunDir,
  purpleCloudSunIntensity,
  purpleCloudWarmGlow,
  type PurpleCloudRecipeId,
} from '@/materials/wukongPurpleCloud/recipes';
import {
  createHeroAncientAutumnTree,
  createHillsideAutumnTree,
} from '@/assets/wukongPurpleCloud/ancientAutumnTree';
import { createDaoistPavilion } from '@/assets/wukongPurpleCloud/daoistPavilion';
import { createCourtyardTerrain, terrainHeight } from '@/assets/wukongPurpleCloud/courtyardTerrain';
import {
  createBronzeIncenseBrazier,
  createDaoistStoneLantern,
  createDryStoneWall,
  createTimberBalustrade,
  createWeatheredBoulder,
} from '@/assets/wukongPurpleCloud/courtyardProps';
import { getAutumnSprigAtlas } from '@/styles/photoreal-ornate/ops/autumnSubsurfaceFoliage';
import { createCourtyardDressing, type DressingStats } from './dressing';
import {
  createPurpleCloudAtmosphere,
  type PurpleCloudAtmosphere,
  type PurpleCloudMood,
} from './atmosphere';
import briefJson from './brief.json';
import ds from '@/design-system/wukong-purple-cloud.json';

export type Round = 'r1' | 'r2' | 'r3' | 'r5' | 'r6' | 'r7';
export interface CameraSpec {
  pos: [number, number, number];
  target: [number, number, number];
  fov: number;
}

export const BRIEF = briefJson;
export const LAYER = { main: 0, sunCaster: 1, reflect: 2 } as const;

const roundNum = (r: Round) => Number(r.slice(1));

export interface BuiltPurpleCloudScene {
  root: THREE.Group;
  placed: THREE.Object3D[];
  puddlePlaneY: number;
  puddleCenter: THREE.Vector3;
  pavilionWorldMatrix: THREE.Matrix4;
  roofLeafSpots: Array<{ pos: THREE.Vector3; normal: THREE.Vector3 }>;
  lanternWorldPos: THREE.Vector3[];
  brazierWorldPos: THREE.Vector3;
  verandaBouncePos: THREE.Vector3;
  materials: Record<PurpleCloudRecipeId, THREE.Material> | null;
  dressing: DressingStats | null;
  mergeStats: StaticMergeProxyStats | null;
  proxyGroup: THREE.Group | null;
}

export interface PurpleCloudLightRig {
  sky: SkyMesh;
  sun: THREE.DirectionalLight;
  hemi: THREE.HemisphereLight;
  warmLights: Array<{ light: THREE.PointLight; base: number }>;
  setMood(mood: PurpleCloudMood): void;
}

function makeWhiteboxMaterial(): THREE.Material {
  return new MeshStandardNodeMaterial({ color: '#c4bfb5', roughness: 0.85, metalness: 0 });
}

function createWhiteboxElement(id: string, dims: [number, number, number]): THREE.Group {
  const g = new THREE.Group();
  g.name = id;
  const mat = makeWhiteboxMaterial();
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(dims[0], dims[1], dims[2]).translate(0, dims[1] / 2, 0), mat);
  mesh.name = `${id}/whitebox`;
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  g.add(mesh);
  g.userData.asset = { id, version: 1, realDims: dims };
  g.userData.contactPoints = [new THREE.Vector3(0, 0, 0)];
  return g;
}

function seatOnTerrain(
  obj: THREE.Object3D,
  x: number,
  z: number,
  rotY: number,
  contact: 'flush' | 'rooted',
  embed = 0,
): void {
  const pts = (obj.userData.contactPoints as THREE.Vector3[] | undefined) ?? [new THREE.Vector3(0, 0, 0)];
  const c = Math.cos(rotY);
  const s = Math.sin(rotY);
  let y = Infinity;
  for (const pt of pts) {
    const wx = x + pt.x * c + pt.z * s;
    const wz = z - pt.x * s + pt.z * c;
    const ty = terrainHeight(wx, wz) - pt.y;
    if (contact === 'rooted') {
      y = Math.min(y, ty);
    } else {
      // Flush props sit cleanly on the center/lowest contact support within 0.02 m
      y = Math.min(y, ty);
    }
  }
  if (!Number.isFinite(y)) y = terrainHeight(x, z);
  obj.position.set(x, y - embed, z);
  obj.rotation.y = rotY;
}

/**
 * Build the Purple Cloud Mountain Courtyard scene graph at round `r1`..`r7`.
 */
export function buildPurpleCloudScene(
  round: Round,
  opts: { reflectionTexture?: THREE.Texture | null } = {},
): BuiltPurpleCloudScene {
  const rN = roundNum(round);
  const isWhitebox = rN === 1;
  const root = new THREE.Group();
  root.name = 'purpleCloudRoot';
  const placed: THREE.Object3D[] = [];

  // 1. Continuous mountain courtyard terrain, flagstones, spring mirror & distant cliff waterfall
  const terrain = createCourtyardTerrain();
  root.add(terrain.group);

  const register = (obj: THREE.Object3D, briefId: string, contact: 'flush' | 'rooted') => {
    obj.userData.briefId = briefId;
    obj.userData.contact = contact;
    root.add(obj);
    placed.push(obj);
  };

  let roofLeafSpots: Array<{ pos: THREE.Vector3; normal: THREE.Vector3 }> = [];
  let pavilionObj: THREE.Object3D;
  const lanternWorldPos: THREE.Vector3[] = [];
  let brazierWorldPos = new THREE.Vector3(2.25, 1.1, 0.75);
  let verandaBouncePos = new THREE.Vector3(5.6, 2.4, -1.8);

  // 2. Hero Ancient Autumn Tree (left-center, sprawling golden backlit canopy!)
  const treeSpec = BRIEF.elements.find((e) => e.id === 'heroAncientAutumnTree')!;
  if (isWhitebox) {
    const wb = createWhiteboxElement(treeSpec.id, [3.2, 9.6, 3.2]);
    seatOnTerrain(wb, treeSpec.pos[0], treeSpec.pos[2], treeSpec.rotY, 'rooted', 0.15);
    register(wb, treeSpec.id, 'rooted');
  } else {
    const heroTree = createHeroAncientAutumnTree({ seed: 9011, scale: 1.0 });
    seatOnTerrain(heroTree.group, treeSpec.pos[0], treeSpec.pos[2], treeSpec.rotY, 'rooted', 0.12);
    register(heroTree.group, treeSpec.id, 'rooted');
  }

  // 3. Right-flank Ornate Grey-Tiled Daoist Courtyard Pavilion
  const pavSpec = BRIEF.elements.find((e) => e.id === 'daoistPavilion')!;
  if (isWhitebox) {
    pavilionObj = createWhiteboxElement(pavSpec.id, pavSpec.dims as [number, number, number]);
    seatOnTerrain(pavilionObj, pavSpec.pos[0], pavSpec.pos[2], pavSpec.rotY, 'flush', 0.0);
    register(pavilionObj, pavSpec.id, 'flush');
  } else {
    const pav = createDaoistPavilion();
    pavilionObj = pav.group;
    seatOnTerrain(pavilionObj, pavSpec.pos[0], pavSpec.pos[2], pavSpec.rotY, 'flush', 0.0);
    register(pavilionObj, pavSpec.id, 'flush');
    roofLeafSpots = pav.roofLeafSpots;
    pavilionObj.updateMatrixWorld(true);
    for (const lp of pav.lanternPositions) {
      lanternWorldPos.push(lp.clone().applyMatrix4(pavilionObj.matrixWorld));
    }
    verandaBouncePos = new THREE.Vector3(0.0, 2.25, 1.35).applyMatrix4(pavilionObj.matrixWorld);
  }
  pavilionObj.updateMatrixWorld(true);

  // 4. Antique Bronze Tripod Incense Brazier
  const brazSpec = BRIEF.elements.find((e) => e.id === 'bronzeIncenseBrazier')!;
  if (isWhitebox) {
    const wb = createWhiteboxElement(brazSpec.id, brazSpec.dims as [number, number, number]);
    seatOnTerrain(wb, brazSpec.pos[0], brazSpec.pos[2], brazSpec.rotY, 'flush', 0);
    register(wb, brazSpec.id, 'flush');
  } else {
    const br = createBronzeIncenseBrazier();
    seatOnTerrain(br.group, brazSpec.pos[0], brazSpec.pos[2], brazSpec.rotY, 'flush', 0);
    register(br.group, brazSpec.id, 'flush');
    br.group.updateMatrixWorld(true);
    brazierWorldPos = br.emberLocalPos.clone().applyMatrix4(br.group.matrixWorld);
  }

  // 5. Flanking Carved Daoist Stone Courtyard Lanterns
  for (const lid of ['stoneLanternLeft', 'stoneLanternRight'] as const) {
    const lSpec = BRIEF.elements.find((e) => e.id === lid)!;
    if (isWhitebox) {
      const wb = createWhiteboxElement(lid, lSpec.dims as [number, number, number]);
      seatOnTerrain(wb, lSpec.pos[0], lSpec.pos[2], lSpec.rotY, 'flush', 0);
      register(wb, lid, 'flush');
    } else {
      const ln = createDaoistStoneLantern();
      seatOnTerrain(ln.group, lSpec.pos[0], lSpec.pos[2], lSpec.rotY, 'flush', 0);
      register(ln.group, lid, 'flush');
      ln.group.updateMatrixWorld(true);
      lanternWorldPos.push(ln.flameLocalPos.clone().applyMatrix4(ln.group.matrixWorld));
    }
  }

  // 6. Left Ravine Timber Balustrade
  const balSpec = BRIEF.elements.find((e) => e.id === 'timberBalustradeLeft')!;
  if (isWhitebox) {
    const wb = createWhiteboxElement(balSpec.id, balSpec.dims as [number, number, number]);
    seatOnTerrain(wb, balSpec.pos[0], balSpec.pos[2], balSpec.rotY, 'rooted', 0.05);
    register(wb, balSpec.id, 'rooted');
  } else {
    const bal = createTimberBalustrade(5.2, 3);
    seatOnTerrain(bal, balSpec.pos[0], balSpec.pos[2], balSpec.rotY, 'rooted', 0.04);
    register(bal, balSpec.id, 'rooted');
  }

  // 7. Dry-Laid Mountain Cobblestone Retaining Wall behind courtyard
  const wallSpec = BRIEF.elements.find((e) => e.id === 'dryStoneWallBack')!;
  if (isWhitebox) {
    const wb = createWhiteboxElement(wallSpec.id, wallSpec.dims as [number, number, number]);
    seatOnTerrain(wb, wallSpec.pos[0], wallSpec.pos[2], wallSpec.rotY, 'rooted', 0.08);
    register(wb, wallSpec.id, 'rooted');
  } else {
    const wall = createDryStoneWall(7.4, 1.28, 9088);
    seatOnTerrain(wall, wallSpec.pos[0], wallSpec.pos[2], wallSpec.rotY, 'rooted', 0.10);
    register(wall, wallSpec.id, 'rooted');
  }

  // 8. Mossy Weathered Granite Boulder Outcrops around Hero Tree Roots & Gorge Rim
  const boulderSpec = BRIEF.elements.find((e) => e.id === 'rootBoulderCluster')!;
  const boulderGroup = new THREE.Group();
  boulderGroup.name = boulderSpec.id;
  const boulderLayout: Array<[number, number, number, number, number, number, number]> = [
    // [x, z, rx, ry, rz, rotY, seed]
    [-5.85, -1.65, 1.35, 0.92, 1.12, 0.4, 9101],
    [-4.85, -0.75, 0.95, 0.64, 0.82, 1.2, 9102],
    [-6.65, -3.45, 1.65, 1.18, 1.38, -0.5, 9103],
    [-2.85, -4.65, 1.15, 0.72, 0.94, 0.8, 9104],
    [-8.6, 1.95, 1.45, 0.96, 1.18, 2.1, 9105],
    [9.4, 0.65, 1.55, 1.05, 1.25, -1.1, 9106],
    [11.2, -5.8, 2.25, 1.65, 1.85, 0.3, 9107],
    [-10.4, -7.8, 2.65, 1.95, 2.15, 1.6, 9108],
  ];
  for (const [bx, bz, rx, ry, rz, bry, bSeed] of boulderLayout) {
    const bObj = isWhitebox
      ? createWhiteboxElement(`b_${bSeed}`, [rx * 1.8, ry * 1.4, rz * 1.8])
      : createWeatheredBoulder(rx, ry, rz, bSeed);
    seatOnTerrain(bObj, bx, bz, bry, 'rooted', ry * 0.28);
    boulderGroup.add(bObj);
  }
  boulderGroup.userData.contactPoints = [new THREE.Vector3(0, 0, 0)];
  boulderGroup.userData.embedMax = 0.8;
  register(boulderGroup, boulderSpec.id, 'rooted');

  // 9. Secondary Hillside Crimson Maple & Golden-Olive Mountain Trees (flanking gorge & cliff slopes!)
  const groveSpec = BRIEF.elements.find((e) => e.id === 'hillsideMapleGrove')!;
  const groveGroup = new THREE.Group();
  groveGroup.name = groveSpec.id;
  const hillsideSpecs: Array<[number, number, number, number, number, boolean]> = [
    // [x, z, height, spread, seed, crimson]
    [-11.8, -8.5, 7.6, 4.4, 9201, true],   // Crimson maple framing lower-left waterfall gorge!
    [-15.2, -5.8, 8.4, 4.8, 9202, false],  // Golden autumn tree on left cliff verge
    [-9.6, -13.4, 8.8, 5.0, 9203, true],   // Deep russet maple behind stone wall
    [-2.5, -14.8, 9.2, 5.2, 9204, false],  // Tall golden-olive valley tree (scene_purple_cloud.jpg!)
    [1.8, -16.8, 8.8, 5.0, 9209, true],    // Mid-valley crimson maple screening cliff behind stone wall!
    [-5.8, -19.5, 10.2, 5.6, 9210, false], // Layered misty golden autumn slope tree
    [4.6, -21.5, 10.6, 5.8, 9211, false],  // Distant golden valley ridge tree behind pavilion/wall notch
    [-0.4, -24.5, 11.0, 6.2, 9212, true],  // Far misty crimson ridge crown adding deep valley horizon!
    [12.8, -10.5, 9.5, 5.4, 9205, true],   // Fiery crimson maple crowning cliff above pavilion roof!
    [14.2, -3.2, 8.2, 4.6, 9206, false],   // Golden tree framing right side behind pavilion
    [-14.8, -1.6, 7.2, 4.2, 9207, true],   // Moved back so golden afternoon sun pours onto foreground courtyard!
    [14.2, 8.8, 7.5, 4.4, 9208, false],    // Right-back-side courtyard autumn framing tree (clear of overview camera!)
  ];
  for (const [tx, tz, th, tsp, tSeed, isCrim] of hillsideSpecs) {
    const tObj = isWhitebox
      ? createWhiteboxElement(`ht_${tSeed}`, [2.2, th, 2.2])
      : createHillsideAutumnTree({ height: th, spread: tsp, seed: tSeed, crimson: isCrim });
    seatOnTerrain(tObj, tx, tz, (tSeed % 628) / 100, 'rooted', 0.25);
    groveGroup.add(tObj);
  }
  groveGroup.userData.contactPoints = [new THREE.Vector3(0, 0, 0)];
  groveGroup.userData.embedMax = 0.8;
  register(groveGroup, groveSpec.id, 'rooted');

  root.updateMatrixWorld(true);

  // ---- Material Binding per Round ----
  let materials: Record<PurpleCloudRecipeId, THREE.Material> | null = null;
  let dressing: DressingStats | null = null;

  if (isWhitebox) {
    const wm = makeWhiteboxMaterial();
    root.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh) m.material = wm;
    });
  } else if (rN === 3) {
    // R3: Neutral clay override (#9a9a9a, roughness 0.78) while preserving alpha-tested canopy cutouts
    // so R3 validates the true lacy sunlit tree-shadow value structure!
    const oSpec = ds.lighting.neutralOverride;
    const clayFront = new MeshStandardNodeMaterial({ color: oSpec.color, roughness: oSpec.roughness, metalness: 0 });
    const clayDouble = new MeshStandardNodeMaterial({
      color: oSpec.color,
      roughness: oSpec.roughness,
      metalness: 0,
      side: THREE.DoubleSide,
    });
    const atlas = getAutumnSprigAtlas();
    const clayFoliage = new MeshStandardNodeMaterial({
      color: oSpec.color,
      roughness: oSpec.roughness,
      metalness: 0,
      side: THREE.DoubleSide,
      map: atlas.texture,
      alphaTest: 0.42,
    });
    root.traverse((obj) => {
      const m = obj as THREE.Mesh;
      if (!m.isMesh || obj.userData.emissiveCore) return;
      if (obj.userData.isFoliageCluster) {
        m.material = clayFoliage;
      } else {
        m.material = (m.material as THREE.Material).side === THREE.DoubleSide ? clayDouble : clayFront;
      }
    });
  } else if (rN >= 5) {
    // R5–R7: Bind all Q1/Q3/Q4 procedural TSL PBR recipes + Q1 CPU contact occlusion skirts (`bakeOcc`)!
    materials = buildPurpleCloudMaterials({ reflectionTexture: opts.reflectionTexture });
    root.traverse((obj) => {
      const m = obj as THREE.Mesh;
      if (!m.isMesh) return;
      const role = obj.userData.role as PurpleCloudRecipeId | undefined;
      if (role && materials![role]) {
        m.material = materials![role];
      }
    });

    // Bake Q1 CPU contact occlusion skirts (`aOcc`) grounding tree roots, pavilion plinth, stone wall & terrain!
    root.traverse((obj) => {
      const m = obj as THREE.Mesh;
      if (!m.isMesh || m instanceof THREE.InstancedMesh) return;
      const role = obj.userData.role as PurpleCloudRecipeId | undefined;
      if (role === 'courtyardEarth') {
        bakeOcc(m, (w) => {
          let o = 1.0;
          // Darken contact skirt around hero tree roots (-4.3, -2.6)
          const dTree = Math.hypot(w.x + 4.3, w.z + 2.6);
          o *= 0.42 + 0.58 * THREE.MathUtils.smoothstep(dTree, 0.6, 2.9);
          // Darken contact skirt around Daoist pavilion foundation apron
          const px = w.x - 6.4;
          const pz = w.z + 3.2;
          const c = Math.cos(0.46);
          const s = Math.sin(0.46);
          const lx = Math.abs(px * c - pz * s);
          const lz = Math.abs(px * s + pz * c);
          const dPav = Math.hypot(Math.max(0, lx - 4.8), Math.max(0, lz - 2.8));
          o *= 0.45 + 0.55 * THREE.MathUtils.smoothstep(dPav, 0.0, 1.35);
          // Darken under brazier & lanterns
          for (const [cx, cz, cr] of [
            [1.55, 2.05, 0.95],
            [-2.75, 3.25, 0.78],
            [6.95, 2.35, 0.78],
          ]) {
            const d = Math.hypot(w.x - cx, w.z - cz);
            o *= 0.48 + 0.52 * THREE.MathUtils.smoothstep(d, 0.25, cr);
          }
          return o;
        });
      } else if (role === 'ancientBark' || role === 'flagstone' || role === 'stoneCarved' || role === 'plasterWall') {
        bakeOcc(m, (w) => {
          const aboveGround = Math.max(0, w.y - terrainHeight(w.x, w.z));
          return 0.52 + 0.48 * THREE.MathUtils.smoothstep(aboveGround, 0.0, 0.65);
        });
      }
    });
  }

  // ---- R6/R7 Grounded Instanced Micro-Dressing ----
  if (rN >= 6 && materials) {
    const dressed = createCourtyardDressing(materials, pavilionObj.matrixWorld, roofLeafSpots);
    root.add(dressed.group);
    dressing = dressed.stats;
  }

  // ---- R7 Lossless StaticMergeProxy (spatial chunking preserves frustum culling, 0 geometry loss) ----
  let mergeStats: StaticMergeProxyStats | null = null;
  let proxyGroup: THREE.Group | null = null;
  if (rN >= 7) {
    root.updateMatrixWorld(true);
    const merged = buildStaticMergeProxy(root, {
      keepAttributes: ['position', 'normal', 'uv', 'aGrain', 'aSeed', 'aOcc'],
      getChunkKey: (mesh, _layerMask, worldBounds) => {
        if (mesh.userData.role === 'mountainCliff' || mesh.userData.role === 'waterfallFlow') return 'distant';
        const c = worldBounds.getCenter(new THREE.Vector3());
        const cx = Math.floor(c.x / 20);
        const cz = Math.floor(c.z / 20);
        return `c_${cx}_${cz}`;
      },
      getLayerMask: (mesh) => {
        const role = mesh.userData.role as PurpleCloudRecipeId | undefined;
        let mask = 1 << LAYER.main;
        if (mesh.castShadow) mask |= 1 << LAYER.sunCaster;
        if (role !== 'pebbleRock' && role !== 'fallenLeaves' && !mesh.userData.reflective) {
          mask |= 1 << LAYER.reflect;
        }
        return mask;
      },
      shouldSkip: (mesh) => Boolean(mesh.userData.fx),
    });
    proxyGroup = merged.root;
    mergeStats = merged.stats;
  }

  return {
    root,
    placed,
    puddlePlaneY: terrain.puddlePlaneY,
    puddleCenter: terrain.puddleCenter,
    pavilionWorldMatrix: pavilionObj.matrixWorld.clone(),
    roofLeafSpots,
    lanternWorldPos,
    brazierWorldPos,
    verandaBouncePos,
    materials,
    dressing,
    mergeStats,
    proxyGroup,
  };
}

// ---------------------------------------------------------------------------
// Lighting Rig (Preetham Sky -> PMREM IBL + Directional Sun + Practical Warm Lights)
// ---------------------------------------------------------------------------

type SkySpec = typeof ds.lighting.crimsonDusk.sky;

function configureSky(sky: SkyMesh, S: SkySpec) {
  sky.turbidity.value = S.turbidity;
  sky.rayleigh.value = S.rayleigh;
  sky.mieCoefficient.value = S.mieCoefficient;
  sky.mieDirectionalG.value = S.mieDirectionalG;
  sky.sunPosition.value.setFromSphericalCoords(
    1,
    THREE.MathUtils.degToRad(90 - S.sunElevationDeg),
    THREE.MathUtils.degToRad(S.sunAzimuthDeg),
  );
}

function bakeSkyEnv(renderer: WebGPURenderer, sky: SkyMesh, S: SkySpec): THREE.Texture {
  const groundDisc = new THREE.Mesh(
    new THREE.CircleGeometry(1500, 48).rotateX(-Math.PI / 2),
    new MeshBasicNodeMaterial({ color: S.iblGround }),
  );
  groundDisc.position.y = -2;
  const parent = sky.parent;
  const envScene = new THREE.Scene();
  envScene.add(sky, groundDisc);
  sky.showSunDisc.value = 0;
  const pmrem = new PMREMGenerator(renderer);
  const env = pmrem.fromScene(envScene, 0.025).texture;
  envScene.remove(sky);
  parent?.add(sky);
  pmrem.dispose();
  return env;
}

export async function setupPurpleCloudLighting(
  round: Round,
  scene: THREE.Scene,
  renderer: WebGPURenderer,
  built: BuiltPurpleCloudScene,
  initialMood: PurpleCloudMood = 'goldenSun',
): Promise<PurpleCloudLightRig> {
  const rN = roundNum(round);
  renderer.toneMapping = THREE.AgXToneMapping;
  const m0 = ds.lighting[initialMood];
  renderer.toneMappingExposure = rN <= 2 ? 1.05 : m0.exposure;

  const sky = new SkyMesh();
  sky.name = 'purpleCloudSky';
  sky.scale.setScalar(1800);
  sky.cloudCoverage.value = 0.28;
  sky.userData.isSky = true;
  sky.material.allowOverride = false;
  sky.material.fog = false;
  sky.layers.enable(LAYER.reflect);
  configureSky(sky, m0.sky);
  scene.add(sky);

  const envCache = new Map<PurpleCloudMood, THREE.Texture>();
  const getEnv = (mood: PurpleCloudMood) => {
    let tex = envCache.get(mood);
    if (!tex) {
      configureSky(sky, ds.lighting[mood].sky);
      tex = bakeSkyEnv(renderer, sky, ds.lighting[mood].sky);
      envCache.set(mood, tex);
    }
    return tex;
  };
  scene.environment = getEnv(initialMood);
  scene.environmentIntensity = m0.sky.envIntensity;

  // Primary Directional Morning Autumn Sun casting crisp 4096x4096 lacy tree-canopy shadows across the courtyard!
  const sunTarget = new THREE.Vector3(1.0, 1.2, -0.5);
  const sunCfg = ds.lighting.goldenSun.sun;
  const sunDir = new THREE.Vector3(...(m0.sun.dirFrom as [number, number, number])).normalize();
  const sun = new THREE.DirectionalLight(m0.sun.color, m0.sun.intensity);
  sun.name = 'autumnSunKey';
  sun.position.copy(sunTarget).addScaledVector(sunDir, 58);
  sun.target.position.copy(sunTarget);
  sun.castShadow = true;
  sun.shadow.mapSize.set(sunCfg.shadowMapSize, sunCfg.shadowMapSize);
  const b = sunCfg.shadowBounds;
  Object.assign(sun.shadow.camera, { left: -b, right: b, top: b, bottom: -b, near: 4, far: 130 });
  sun.shadow.bias = sunCfg.shadowBias;
  sun.shadow.normalBias = sunCfg.shadowNormalBias;
  scene.add(sun, sun.target);

  // Sync Q3 autumnSubsurfaceFoliage reactive sun uniforms
  purpleCloudSunDir.value.copy(sunDir);
  purpleCloudSunIntensity.value = m0.foliageSunScale;
  purpleCloudWarmGlow.value = m0.warmLightScale;

  // Hemisphere sky/earth bounce preventing crushed dead shadows under the pavilion veranda
  const hemi = new THREE.HemisphereLight(m0.hemi.sky, m0.hemi.ground, m0.hemi.intensity);
  hemi.name = 'autumnSkyHemi';
  scene.add(hemi);

  // Physically decaying practical courtyard lights (warm pavilion veranda bounce, brazier embers, stone lanterns)
  const warmLights: Array<{ light: THREE.PointLight; base: number }> = [];
  const addPractical = (
    name: string,
    pos: THREE.Vector3,
    cfg: { color: string; intensity: number; distance: number; decay: number },
  ) => {
    const l = new THREE.PointLight(cfg.color, cfg.intensity * m0.warmLightScale, cfg.distance, cfg.decay);
    l.name = name;
    l.position.copy(pos);
    l.castShadow = false; // Zero shadow-pass bloat; key directional sun carries crisp 4096 shadow map!
    scene.add(l);
    warmLights.push({ light: l, base: cfg.intensity });
  };

  if (rN >= 3) {
    addPractical('verandaBounce', built.verandaBouncePos, ds.lighting.goldenSun.verandaBounce);
    addPractical('brazierEmberLight', built.brazierWorldPos, ds.lighting.goldenSun.brazierEmber);
    built.lanternWorldPos.forEach((lp, idx) => {
      addPractical(`lanternLight_${idx}`, lp, ds.lighting.goldenSun.lanternFire);
    });
  }

  const setMood = (mood: PurpleCloudMood) => {
    const spec = ds.lighting[mood];
    configureSky(sky, spec.sky);
    scene.environment = getEnv(mood);
    scene.environmentIntensity = spec.sky.envIntensity;
    renderer.toneMappingExposure = rN <= 2 ? 1.05 : spec.exposure;

    const nextDir = new THREE.Vector3(...(spec.sun.dirFrom as [number, number, number])).normalize();
    sun.color.set(spec.sun.color);
    sun.intensity = spec.sun.intensity;
    sun.position.copy(sunTarget).addScaledVector(nextDir, 58);

    hemi.color.set(spec.hemi.sky);
    hemi.groundColor.set(spec.hemi.ground);
    hemi.intensity = spec.hemi.intensity;

    for (const w of warmLights) {
      w.light.intensity = w.base * spec.warmLightScale;
    }

    purpleCloudSunDir.value.copy(nextDir);
    purpleCloudSunIntensity.value = spec.foliageSunScale;
    purpleCloudWarmGlow.value = spec.warmLightScale;
  };

  return { sky, sun, hemi, warmLights, setMood };
}

export interface FullPurpleCloudRuntime {
  scene: THREE.Scene;
  built: BuiltPurpleCloudScene;
  rig: PurpleCloudLightRig;
  atmosphere: PurpleCloudAtmosphere | null;
  shadows: StaticShadowBakerHandle | null;
  reflector: DirtyPlanarReflector | null;
}

/**
 * Full runtime assembly helper (wires DirtyPlanarReflector + StaticShadowBaker + StaticMergeProxy + Atmosphere).
 */
export async function assemblePurpleCloudRuntime(
  round: Round,
  renderer: WebGPURenderer,
  camera: THREE.PerspectiveCamera,
  initialMood: PurpleCloudMood = 'goldenSun',
): Promise<FullPurpleCloudRuntime> {
  const rN = roundNum(round);
  const scene = new THREE.Scene();

  // Wire Q1 DirtyPlanarReflector for the shallow courtyard spring basin (R5+)
  let reflector: DirtyPlanarReflector | null = null;
  if (rN >= 5) {
    reflector = new DirtyPlanarReflector(camera, {
      planeY: terrainHeight(-5.2, 3.6) + 0.055,
      resolutionScale: 0.35,
      dirtyCache: true,
      idleRefreshFrames: 0,
      motionStride: 1,
      skyDomeName: 'purpleCloudSky',
    });
  }

  const built = buildPurpleCloudScene(round, {
    reflectionTexture: reflector ? reflector.texture : null,
  });

  if (rN >= 7 && built.proxyGroup) {
    // R7 renders lossless StaticMergeProxy (original scene graph preserved untouched in `built.root` for gates!)
    scene.add(built.proxyGroup);
    enableCameraLayers(camera, [LAYER.main]);
  } else {
    scene.add(built.root);
  }

  const rig = await setupPurpleCloudLighting(round, scene, renderer, built, initialMood);
  const atmosphere = rN >= 6 ? createPurpleCloudAtmosphere(scene, initialMood) : null;

  if (reflector) {
    const activeRoot = rN >= 7 && built.proxyGroup ? built.proxyGroup : built.root;
    reflector.collectReceivers(activeRoot);
    if (rN >= 7) {
      reflector.reflectorNode.reflector.getVirtualCamera(camera).layers.set(LAYER.reflect);
    }
  }

  // Wire Q1 StaticShadowBaker from R3+ (0 shadow passes/frame in steady state!)
  let shadows: StaticShadowBakerHandle | null = null;
  if (rN >= 3) {
    shadows = createStaticShadowBaker(scene, {
      layerForLight: rN >= 7 ? () => LAYER.sunCaster : undefined,
    });
  }

  return { scene, built, rig, atmosphere, shadows, reflector };
}
