import * as THREE from 'three';
import { bakeOcc } from '@/runtime';
import {
  createBlastedCornerBlock,
  createBurningApartmentBlock,
  createConcreteBarrierCluster,
  createDistantRuinsPerimeter,
  createForegroundCoverWall,
  createLeftShadowFacade,
  createRubbleDebrisField,
  createRubbleStreetbed,
  createStreetlampUtilityLine,
  createSunlitRuinedBlock,
  createWreckedSedan,
  streetHeight,
  type BattlefieldRole,
} from '@/assets/battlefield11r';
import {
  createBattlefieldMaterials,
  type BuiltBattlefieldMaterial,
} from '@/materials/battlefield11r/recipes';
import { BRIEF } from './brief';

export type RoundId = 'r1' | 'r2' | 'r3' | 'r4' | 'r5' | 'r6' | 'r7';

export interface PlacedItem {
  id: string;
  asset: string;
  contact: 'flush' | 'rooted';
  object: THREE.Object3D;
}

export interface BuiltBattlefieldScene {
  root: THREE.Group;
  placed: PlacedItem[];
  materials?: Record<BattlefieldRole, BuiltBattlefieldMaterial>;
}

export function ground(x: number, z: number): number {
  return streetHeight(x, z);
}

/**
 * Build the `011-battlefield-urban-ruins` scene graph for any round (`r1` whitebox -> `r2..r7` modular assets).
 */
export function buildScene(round: RoundId = 'r7'): BuiltBattlefieldScene {
  const root = new THREE.Group();
  root.name = 'battlefield011Root';
  const placed: PlacedItem[] = [];

  const register = (
    id: string,
    asset: string,
    contact: 'flush' | 'rooted',
    obj: THREE.Object3D,
  ) => {
    obj.userData.briefId = id;
    obj.userData.asset = asset;
    obj.userData.contact = contact;
    root.add(obj);
    placed.push({ id, asset, contact, object: obj });
  };

  if (round === 'r1') {
    // R1 Whitebox & Scale verification using exact brief metric volumes positioned cleanly on street sides
    const wbMat = new THREE.MeshStandardMaterial({ color: '#b5b2ac', roughness: 0.85, metalness: 0 });
    const gndMat = new THREE.MeshStandardMaterial({ color: '#8d877e', roughness: 0.9, metalness: 0 });

    const street = createRubbleStreetbed();
    street.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) (o as THREE.Mesh).material = gndMat;
    });
    register('streetTerrain', 'rubbleStreetbed', 'rooted', street);

    // Explicit side-offset anchor adjustment for whitebox so buildings sit behind their street faces
    const wbCenters: Record<string, [number, number, number]> = {
      fgCoverWall: [3.22, 0, 10.6],
      ruinedBlockR1: [7.8, 0, 2.2],
      ruinedBlockR2: [9.0, 0, -11.4],
      ruinedFacadeL1: [-9.8, 0, 7.2],
      burningBlockL2: [-7.4, 0, -25.2],
    };

    for (const item of BRIEF.inventory) {
      if (item.id === 'streetTerrain') continue;
      if (item.id === 'rubbleDebris' || item.id === 'utilityLineL' || item.id === 'distantRuinsRing') {
        const g = new THREE.Group();
        const m = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.3, 0.4), wbMat);
        m.position.set(0, ground(0, -15) + 0.15, -15);
        g.add(m);
        register(item.id, item.asset, item.contact, g);
        continue;
      }
      const [w, h, d] = item.dims;
      const box = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), wbMat);
      const p = wbCenters[item.id] ?? item.pos;
      const gy = ground(p[0], p[2]);
      box.position.set(p[0], gy + h * 0.5, p[2]);
      box.castShadow = true;
      box.receiveShadow = true;
      register(item.id, item.asset, item.contact, box);
    }
    return { root, placed };
  }

  // R2–R7: Assemble real parametric L2 modular battlefield assets
  const terrain = createRubbleStreetbed();
  register('streetTerrain', 'rubbleStreetbed', 'rooted', terrain);

  const debris = createRubbleDebrisField();
  register('rubbleDebris', 'rubbleDebrisField', 'rooted', debris);

  // Right Foreground Cover Wall angling into frame from lower-right
  const coverWall = createForegroundCoverWall();
  coverWall.position.set(3.05, ground(3.05, 10.6), 10.6);
  coverWall.rotation.y = -Math.PI / 2 - 0.14;
  register('fgCoverWall', 'foregroundCoverWall', 'rooted', coverWall);

  // Right Midground Hero Blasted 3-Story Corner Block
  const blockR1 = createBlastedCornerBlock();
  blockR1.position.set(3.18, ground(3.18, 2.2) - 0.15, 2.2);
  register('ruinedBlockR1', 'blastedCornerBlock', 'rooted', blockR1);

  // Right Mid-Far Sunlit Ochre Ruined Block + 4-Story Stepped Blasted Tower
  const blockR2 = createSunlitRuinedBlock();
  blockR2.position.set(3.32, ground(3.32, -11.4) - 0.12, -11.4);
  register('ruinedBlockR2', 'sunlitRuinedBlock', 'rooted', blockR2);

  // Left Foreground Shadowed Mediterranean Facade (shifted left to open corridor view like hero-ref.jpg!)
  const facadeL1 = createLeftShadowFacade();
  facadeL1.position.set(-5.48, ground(-5.48, 7.2) - 0.15, 7.2);
  register('ruinedFacadeL1', 'leftShadowFacade', 'rooted', facadeL1);

  // Left-Background Burning Apartment Block
  const burnL2 = createBurningApartmentBlock();
  burnL2.position.set(-7.4, ground(-7.4, -25.2) - 0.12, -25.2);
  burnL2.rotation.y = 0.22;
  register('burningBlockL2', 'burningApartmentBlock', 'rooted', burnL2);

  // Three Sculpted Burned-Out Wrecked Sedans parked along the left curb
  const car1 = createWreckedSedan(4101);
  car1.position.set(-3.42, ground(-3.42, 2.2) - 0.03, 2.2);
  car1.rotation.set(0.02, 0.10, -0.02);
  register('wreckedCar1', 'wreckedSedan', 'flush', car1);

  const car2 = createWreckedSedan(4117);
  car2.position.set(-3.65, ground(-3.65, -5.0) - 0.03, -5.0);
  car2.rotation.set(-0.015, -0.08, 0.02);
  register('wreckedCar2', 'wreckedSedan', 'flush', car2);

  const car3 = createWreckedSedan(4133);
  car3.position.set(-3.15, ground(-3.15, -13.6) - 0.03, -13.6);
  car3.rotation.set(0.01, 0.34, -0.015);
  register('wreckedCar3', 'wreckedSedan', 'flush', car3);

  // Mid-Street Precast Concrete Jersey Barriers + Tangled Rebar + Sandbag Cover
  const barrier1 = createConcreteBarrierCluster(5101);
  barrier1.position.set(-0.55, ground(-0.55, -2.5) - 0.04, -2.5);
  barrier1.rotation.set(0.04, 0.22, -0.03);
  register('jerseyBarrierMain', 'concreteBarrierCluster', 'rooted', barrier1);

  const barrier2 = createConcreteBarrierCluster(5129);
  barrier2.position.set(1.38, ground(1.38, -10.8) - 0.04, -10.8);
  barrier2.rotation.set(-0.02, -0.35, 0.02);
  register('jerseyBarrierMid', 'concreteBarrierCluster', 'rooted', barrier2);

  // Left Utility Streetlamp Poles & Sagging Overhead Power Wires
  const utility = createStreetlampUtilityLine();
  register('utilityLineL', 'streetlampUtilityLine', 'rooted', utility);

  // Full 360° Distant Ruined City Skyline Perimeter
  const distant = createDistantRuinsPerimeter();
  register('distantRuinsRing', 'distantRuinsPerimeter', 'rooted', distant);

  return { root, placed };
}

/** R3 Neutral Clay Override (#9a9a9a, roughness 0.78, metalness 0) for lighting/value study. */
export function applyClayOverride(built: BuiltBattlefieldScene): void {
  const clay = new THREE.MeshStandardMaterial({
    color: '#9a9a9a',
    roughness: 0.78,
    metalness: 0.0,
  });
  built.root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.isMesh || (o as THREE.InstancedMesh).isInstancedMesh) {
      m.material = clay;
    }
  });
}

/**
 * R5–R7 Material Integration:
 * Binds all 15 VolumeNoiseLUT + Q3 `photoreal-gritty` TSL recipes by `userData.role`
 * and bakes Q1 CPU contact-occlusion skirts (`bakeOcc`) along all building bases, curbs, and ground joints.
 */
export function integrateMaterials(built: BuiltBattlefieldScene): {
  recipeCount: number;
  boundMeshes: number;
  normalWritesMax: number;
} {
  const mats = createBattlefieldMaterials();
  built.materials = mats;

  let boundMeshes = 0;
  let normalWritesMax = 0;
  for (const entry of Object.values(mats)) {
    normalWritesMax = Math.max(normalWritesMax, entry.normalWrites);
  }

  built.root.updateMatrixWorld(true);
  built.root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh && !(o as THREE.InstancedMesh).isInstancedMesh) return;
    const role = (mesh.userData.role as BattlefieldRole | undefined) ?? 'concreteCore';
    const builtMat = mats[role] ?? mats.concreteCore;
    mesh.material = builtMat.material;
    boundMeshes++;

    if (!(o as THREE.InstancedMesh).isInstancedMesh && role !== 'streetRubbleBed' && role !== 'emberCoals') {
      bakeOcc(mesh, (wp) => {
        const dy = Math.max(0, wp.y - streetHeight(wp.x, wp.z));
        return 0.62 + 0.38 * THREE.MathUtils.smoothstep(dy, 0.0, 0.90);
      });
    }
  });

  return {
    recipeCount: Object.keys(mats).length,
    boundMeshes,
    normalWritesMax,
  };
}
