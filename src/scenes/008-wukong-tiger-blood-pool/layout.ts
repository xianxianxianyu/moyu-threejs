import * as THREE from 'three';
import {
  createCliffBodhisattva,
  createColossalBuddhaComplex,
  createGnarledDesertTree,
  createGuardianTigerStatue,
  createSandstoneCanyonAndPool,
  createTempleBraziers,
  createTempleWineJars,
  createWaterlineFigurines,
  groundSurface,
} from '../../assets/wukongTiger';

export type Round = 'r1' | 'r2' | 'r3' | 'r4' | 'r5' | 'r6' | 'r7';

export interface CameraSpec {
  label?: string;
  pos: [number, number, number];
  target: [number, number, number];
  fov: number;
}

export interface BuiltTigerScene {
  root: THREE.Group;
  placed: THREE.Object3D[];
  bloodPoolMesh: THREE.Mesh;
  altarAnchor: THREE.Vector3;
  emberAnchors: THREE.Vector3[];
  stairTops: number[];
}

export { groundSurface };

/**
 * R2–R7 Modular Scene Assembler for `008-wukong-tiger-blood-pool` (黄风岭 · 卧虎寺巨佛血池).
 * Places every modular L2 asset at its exact `brief.json` coordinates & real-world scale.
 */
export function buildTigerScene(): BuiltTigerScene {
  const root = new THREE.Group();
  root.name = 'tigerBloodPoolRoot';
  const placed: THREE.Object3D[] = [];

  const register = (obj: THREE.Object3D) => {
    root.add(obj);
    placed.push(obj);
  };

  // 1. Sunken Blood Pool Basin + 360° Stratified Sandstone Canyon + Distant Pagodas
  const canyon = createSandstoneCanyonAndPool();
  register(canyon.bloodPoolGroup);
  register(canyon.canyonGroup);
  register(canyon.pagodasGroup);

  // 2. Hero Centerpiece: Colossal Headless Seated Buddha + Central Stairway + Front Waterline Parapet
  const buddha = createColossalBuddhaComplex();
  register(buddha.buddhaGroup);
  register(buddha.stairGroup);
  register(buddha.parapetGroup);

  // 3. Waterline Votive Figurines, Guardian Tiger Statues & Upper-Right Standing Cliff Bodhisattva
  const figurines = createWaterlineFigurines();
  register(figurines);

  const tigerLeft = createGuardianTigerStatue('guardianTigerLeft', 1.05, 11);
  tigerLeft.position.set(-8.2, 0.0, -5.2);
  register(tigerLeft);

  const tigerRight = createGuardianTigerStatue('guardianTigerRight', -1.12, 29);
  tigerRight.position.set(10.4, 0.0, -6.2);
  register(tigerRight);

  const bodhisattva = createCliffBodhisattva();
  bodhisattva.position.set(8.6, 3.6, -12.6);
  bodhisattva.rotation.y = -0.34;
  register(bodhisattva);

  // 4. Skeletal Twisted Leafless Desert Trees (iconic silhouettes matching `steam_1.jpg`)
  const treeLeft = createGnarledDesertTree({
    id: 'gnarledTreeLeft',
    seed: 108,
    scale: 1.18,
    lean: [0.95, 0.28],
    archetype: 'sprawl',
    detail: 'hero',
  });
  treeLeft.position.set(-11.2, 0.85, -8.0);
  register(treeLeft);

  const treeRight = createGnarledDesertTree({
    id: 'gnarledTreeRight',
    seed: 214,
    scale: 0.98,
    lean: [-0.28, 0.12],
    archetype: 'lacy',
    detail: 'hero',
  });
  treeRight.position.set(11.6, 4.9, -13.6);
  register(treeRight);

  const treeFarRight = createGnarledDesertTree({
    id: 'gnarledTreeFarRight',
    seed: 319,
    scale: 0.82,
    lean: [-0.55, 0.2],
    archetype: 'lacy',
    detail: 'bg',
  });
  treeFarRight.position.set(17.8, 3.5, -8.8);
  register(treeFarRight);

  const treeFarLeft = createGnarledDesertTree({
    id: 'gnarledTreeFarLeft',
    seed: 427,
    scale: 0.94,
    lean: [0.55, 0.18],
    archetype: 'sprawl',
    detail: 'bg',
  });
  treeFarLeft.position.set(-16.8, 4.8, -15.5);
  register(treeFarLeft);

  // 5. Offering Braziers & Woven Wine/Blood Jars
  const braziers = createTempleBraziers();
  register(braziers.group);

  const wineJars = createTempleWineJars();
  register(wineJars);

  root.updateMatrixWorld(true);

  return {
    root,
    placed,
    bloodPoolMesh: canyon.bloodPoolMesh,
    altarAnchor: buddha.altarAnchor,
    emberAnchors: braziers.emberAnchors,
    stairTops: buddha.stairTops,
  };
}
