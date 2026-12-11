import * as THREE from 'three';
import { MeshBasicNodeMaterial, MeshPhysicalNodeMaterial, MeshStandardNodeMaterial } from 'three/webgpu';
import { clamp, color, float, mix, positionWorld, smoothstep, vec3 } from 'three/tsl';
import {
  aaFactor,
  bumpNormal,
  createBakedContactShadow,
  ensureContactOcclusion,
  lutCellEdge,
  lutFbm,
  lutNoise,
  type BakedContactShadowHandle,
} from '@/runtime';
import { createMuseumPedestalMaterials } from '@/materials/wukong7r/jingubangMaterials';

export interface TempleStageHandle {
  /** Static architecture & carved dark-stone lotus pedestal (ready for Q1 `StaticMergeProxy`). */
  readonly staticRoot: THREE.Group;
  /** Dynamic stage elements (baked contact shadow + subtle drifting incense embers). */
  readonly dynamicRoot: THREE.Group;
  readonly contactShadow: BakedContactShadowHandle;
  update(dt: number, isStatic: boolean): void;
  dispose(): void;
}

/**
 * Carved Dark-Stone Temple Lotus Pedestal (deck flush at exact `y = 0.000m`),
 * moody brutalist shrine gallery cyclorama, Q1 `BakedContactShadow` under Wukong's boots
 * & Jingubang staff base, and subtle drifting warm incense embers (1 draw call).
 */
export async function buildGreatSageTempleStage(): Promise<TempleStageHandle> {
  const staticRoot = new THREE.Group();
  staticRoot.name = 'GreatSage_TempleStage_Static';
  const dynamicRoot = new THREE.Group();
  dynamicRoot.name = 'GreatSage_TempleStage_Dynamic';

  const { obsidianStone, brassInlay } = createMuseumPedestalMaterials();

  // 1. Carved Dark-Stone Temple Lotus Pedestal (top surface at EXACT y = 0.000m!)
  //    Upper octagonal temple dais (`y = -0.14 .. 0.000`, radius `1.08m`)
  const topDaisGeo = new THREE.CylinderGeometry(1.06, 1.14, 0.14, 16);
  ensureContactOcclusion(topDaisGeo);
  const topDais = new THREE.Mesh(topDaisGeo, obsidianStone);
  topDais.name = 'temple_lotus_dais_top';
  topDais.position.set(0, -0.07, 0);
  topDais.receiveShadow = true;
  topDais.castShadow = true;
  staticRoot.add(topDais);

  // Subtle recessed antique-gold brass mandala inlay ring flush on top dais (`y = 0.0008m`)
  const mandalaRingGeo = new THREE.RingGeometry(0.84, 0.875, 48);
  mandalaRingGeo.rotateX(-Math.PI / 2);
  const mandalaRing = new THREE.Mesh(mandalaRingGeo, brassInlay);
  mandalaRing.name = 'temple_lotus_brass_ring';
  mandalaRing.position.set(0, 0.0008, 0);
  mandalaRing.receiveShadow = true;
  staticRoot.add(mandalaRing);

  const innerRingGeo = new THREE.RingGeometry(0.56, 0.578, 48);
  innerRingGeo.rotateX(-Math.PI / 2);
  const innerRing = new THREE.Mesh(innerRingGeo, brassInlay);
  innerRing.name = 'temple_lotus_brass_inner_ring';
  innerRing.position.set(0, 0.0008, 0);
  staticRoot.add(innerRing);

  // 16 Sculpted 3D Carved Stone Lotus Petals wrapping the pedestal rim (`y = -0.26 .. -0.04`)
  const petalCount = 16;
  for (let i = 0; i < petalCount; i++) {
    const ang = (i / petalCount) * Math.PI * 2;
    const petalGeo = new THREE.SphereGeometry(0.22, 10, 8);
    petalGeo.scale(0.88, 0.65, 0.42);
    ensureContactOcclusion(petalGeo);
    const petal = new THREE.Mesh(petalGeo, obsidianStone);
    petal.name = `temple_lotus_petal_${i}`;
    petal.position.set(Math.cos(ang) * 1.12, -0.145, Math.sin(ang) * 1.12);
    petal.rotation.set(0.28, -ang + Math.PI / 2, 0);
    petal.receiveShadow = true;
    petal.castShadow = true;
    staticRoot.add(petal);
  }

  // Lower Stepped Basalt Temple Plinth (`y = -0.34 .. -0.14`, radius `1.42m`)
  const basePlinthGeo = new THREE.CylinderGeometry(1.32, 1.46, 0.20, 16);
  ensureContactOcclusion(basePlinthGeo);
  const basePlinth = new THREE.Mesh(basePlinthGeo, obsidianStone);
  basePlinth.name = 'temple_lotus_dais_base';
  basePlinth.position.set(0, -0.24, 0);
  basePlinth.receiveShadow = true;
  staticRoot.add(basePlinth);

  // 2. Dark Seamless Museum Obsidian Deck (`y = -0.34m`) fading smoothly into pitch-dark shrine atmosphere (ZERO harsh horizon line!)
  const floorMat = new MeshPhysicalNodeMaterial();
  floorMat.name = 'char017/temple-basalt-floor';
  {
    const P = positionWorld;
    const macro = lutFbm(P.mul(0.85), 3).mul(0.5).add(0.5);
    const flagstone = lutCellEdge(P.mul(1.1));
    const grit = lutNoise(P.mul(14.0)).mul(0.5).add(0.5);
    const distFade = smoothstep(1.2, 3.6, P.xz.length());
    const col = mix(color('#050608'), color('#0b0c11'), macro.mul(0.50).add(grit.mul(0.15)))
      .mul(float(1.0).sub(smoothstep(0.08, 0.0, flagstone).mul(0.42)))
      .mul(mix(float(1.0), float(0.02), distFade));
    floorMat.colorNode = col;
    floorMat.roughnessNode = clamp(mix(float(0.46), float(0.92), macro.mul(0.50).add(distFade.mul(0.50))), 0.38, 0.95);
    floorMat.metalness = 0.03;
    floorMat.clearcoat = 0.06;
    floorMat.clearcoatRoughness = 0.48;
    floorMat.normalNode = bumpNormal(macro.mul(0.002).add(grit.mul(0.0005)).mul(aaFactor(140)));
    floorMat.envMapIntensity = 0.14;
  }

  const floorGeo = new THREE.CircleGeometry(42.0, 48);
  floorGeo.rotateX(-Math.PI / 2);
  const floor = new THREE.Mesh(floorGeo, floorMat);
  floor.name = 'temple_basalt_floor';
  floor.position.set(0, -0.34, 0);
  floor.receiveShadow = true;
  staticRoot.add(floor);

  // Subtle dark brushed temple backdrop wall material (used for gentle distant architectural plinth halo)
  const wallMat = new MeshStandardNodeMaterial();
  wallMat.name = 'char017/temple-shadow-wall';
  wallMat.colorNode = color('#07080c');
  wallMat.roughness = 0.92;
  wallMat.metalness = 0.02;
  wallMat.envMapIntensity = 0.10;

  // Guarantee `aOcc` on every static stage mesh before Q1 StaticMergeProxy merges them (0 shader warnings!)
  staticRoot.traverse((o) => {
    if (o instanceof THREE.Mesh) ensureContactOcclusion(o.geometry);
  });

  // 3. Q1 BakedContactShadow seated flush at `y = 0.0018m` under Wukong's boots & Jingubang base!
  const contactShadow = await createBakedContactShadow({
    width: 1.55,
    length: 1.45,
    centerZ: -0.02,
    yOffset: 0.0018,
    opacity: 0.86,
    gamma: 0.82,
    wheels: [
      { id: 'fl', x: -0.14, z: 0.04, width: 0.16, patchLength: 0.24 }, // Boot_R
      { id: 'fr', x: 0.14, z: 0.04, width: 0.16, patchLength: 0.24 },  // Boot_L
      { id: 'rl', x: -0.44, z: 0.28, width: 0.10, patchLength: 0.10 }, // Jingubang tip pocket
    ],
    tirePocketOpacity: 0.90,
  });
  dynamicRoot.add(contactShadow.root);

  // 4. Subtle Drifting Warm Incense Embers (1 InstancedMesh draw call, 48 tiny golden sparks!)
  const EMBER_COUNT = 48;
  const emberGeo = new THREE.OctahedronGeometry(0.0055, 0);
  const emberMat = new MeshBasicNodeMaterial();
  emberMat.name = 'char017/shrine-incense-embers';
  emberMat.colorNode = vec3(3.4, 1.55, 0.35);
  emberMat.transparent = true;
  emberMat.opacity = 0.82;
  emberMat.depthWrite = false;
  emberMat.blending = THREE.AdditiveBlending;

  const embers = new THREE.InstancedMesh(emberGeo, emberMat, EMBER_COUNT);
  embers.name = 'temple_incense_embers';
  embers.frustumCulled = false;

  interface EmberState {
    x0: number;
    z0: number;
    y0: number;
    speed: number;
    phase: number;
    radius: number;
    scale: number;
  }
  const emberStates: EmberState[] = [];
  let seed = 0x17005a9e;
  const rand = () => {
    seed = (seed + 0x6d2b79f5) >>> 0;
    let t = seed;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  for (let i = 0; i < EMBER_COUNT; i++) {
    const a = rand() * Math.PI * 2;
    const rad = 0.65 + rand() * 1.85;
    emberStates.push({
      x0: Math.cos(a) * rad,
      z0: Math.sin(a) * rad - 0.15,
      y0: 0.06 + rand() * 2.55,
      speed: 0.08 + rand() * 0.14,
      phase: rand() * Math.PI * 2,
      radius: 0.08 + rand() * 0.16,
      scale: 0.55 + rand() * 0.95,
    });
  }

  const dummy = new THREE.Object3D();
  let elapsed = 0;

  const syncEmbers = (t: number) => {
    for (let i = 0; i < EMBER_COUNT; i++) {
      const e = emberStates[i];
      const y = ((e.y0 + t * e.speed) % 2.75) + 0.05;
      const x = e.x0 + Math.sin(t * 0.75 + e.phase) * e.radius;
      const z = e.z0 + Math.cos(t * 0.62 + e.phase * 1.3) * e.radius;
      const lifeFade = Math.sin(Math.min(1, y / 2.8) * Math.PI);
      const s = e.scale * (0.4 + 0.6 * lifeFade);
      dummy.position.set(x, y, z);
      dummy.rotation.set(t * 0.8 + e.phase, t * 1.1, 0);
      dummy.scale.set(s, s * 1.4, s);
      dummy.updateMatrix();
      embers.setMatrixAt(i, dummy.matrix);
    }
    embers.instanceMatrix.needsUpdate = true;
  };
  syncEmbers(0);
  dynamicRoot.add(embers);

  return {
    staticRoot,
    dynamicRoot,
    contactShadow,
    update(dt, isStatic) {
      if (!isStatic) {
        elapsed += dt;
        syncEmbers(elapsed);
      }
    },
    dispose() {
      floorMat.dispose();
      wallMat.dispose();
      emberGeo.dispose();
      emberMat.dispose();
      contactShadow.dispose();
    },
  };
}
