import * as THREE from 'three';
import { MeshStandardNodeMaterial } from 'three/webgpu';
import {
  abs,
  color,
  float,
  fract,
  fwidth,
  max,
  min,
  mix,
  normalWorld,
  positionWorld,
  step,
  vec3,
} from 'three/tsl';
import { bakeOcc } from '@/runtime';
import {
  createAlpineMountains,
  createCourtyardBronzeCenser,
  createCourtyardTerrain,
  createFrostedWinterTree,
  createHangingBronzeLantern,
  createLotusGuardianPedestal,
  createMahaviraHall,
  createMountainGatePortico,
  createSixTierPagoda,
  createSnowBoulder,
  createSnowCourtyardWall,
  createSnowGnarledPine,
  createStoneTempleLantern,
  makeThunderclapGround,
  type ThunderclapRole,
} from '@/assets/wukongThunderclap';
import { buildThunderclapMaterial } from '@/materials/wukongThunderclap/recipes';
import { BRIEF, type Round } from './brief';

export const ground = makeThunderclapGround();

export interface BuiltThunderclapScene {
  root: THREE.Group;
  placed: THREE.Object3D[];
  anchors: {
    gateLanterns: THREE.Vector3[];
    courtyardLanterns: THREE.Vector3[];
    hallSanctuary: THREE.Vector3;
    censerTop: THREE.Vector3;
    pagodaSpire: THREE.Vector3;
  };
}

function gridMaterial(): THREE.Material {
  const m = new MeshStandardNodeMaterial({ roughness: 0.9, metalness: 0 });
  const p = positionWorld;
  const fw = max(fwidth(p), vec3(1e-4));
  const g = abs(fract(p.sub(0.5)).sub(0.5)).div(fw).add(step(0.95, abs(normalWorld)).mul(1e4));
  const line = float(1).sub(min(min(g.x, g.y), g.z).clamp(0, 1));
  const fade = float(1).sub(max(max(fw.x, fw.y), fw.z).smoothstep(0.08, 0.25));
  m.colorNode = mix(color(0x888d94), color(0x525861), line.mul(0.85).mul(fade));
  m.name = 'R1/greybox-grid';
  return m;
}

function greyProxy(id: string, dims: [number, number, number], originTop = false): THREE.Group {
  const g = new THREE.Group();
  const geo = new THREE.BoxGeometry(dims[0], dims[1], dims[2]);
  geo.translate(0, originTop ? -dims[1] / 2 : dims[1] / 2, 0);
  const mesh = new THREE.Mesh(geo, gridMaterial());
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  g.add(mesh);
  g.userData.asset = { id: `greybox/${id}`, version: 0, realDims: dims };
  g.userData.contactPoints = [new THREE.Vector3(0, 0, 0)];
  return g;
}

function seatY(x: number, z: number, embed = 0.08): number {
  return ground.surface(x, z) - embed;
}

/**
 * Builds the `007-wukong-thunderclap-snow` scene graph for any pipeline round (`r1`..`r7`).
 * One placement contract (`brief.json`), two geometry fidelities (R1 greybox vs R2+ modular assets).
 */
export function buildScene(round: Round): BuiltThunderclapScene {
  const grey = round === 'r1';
  const root = new THREE.Group();
  root.name = `007-wukong-thunderclap-snow/${round}`;
  const placed: THREE.Object3D[] = [];
  const focal = new Set(BRIEF.focalSet);

  const place = (
    obj: THREE.Object3D,
    id: string,
    pos: [number, number, number],
    rotY: number,
    contact: 'flush' | 'rooted',
  ) => {
    obj.name = id;
    obj.position.set(pos[0], pos[1], pos[2]);
    obj.rotation.y = rotY;
    Object.assign(obj.userData, {
      briefId: id,
      placedName: id,
      contact,
      focal: focal.has(id),
    });
    root.add(obj);
    placed.push(obj);
    return obj;
  };

  // 1. Terrain & 360° Zero-Void Alpine Mountains (always present from R1 so voidRays === 0%)
  const terrain = createCourtyardTerrain(ground);
  place(terrain, 'terrain', [0, 0, 0], 0, 'rooted');

  const mountains = createAlpineMountains();
  place(mountains, 'alpinePeaks', [0, 0, 0], 0, 'rooted');

  // 2. Foreground Framing — Monumental Mountain Gate Portico & Hanging Bronze Eaves Lanterns
  const gatePos: [number, number, number] = [0, 0, 12.6];
  place(
    grey ? greyProxy('mountainGate', [13.6, 8.4, 6.8]) : createMountainGatePortico(),
    'mountainGate',
    gatePos,
    0,
    'flush',
  );

  // Twin hanging ornate bronze hexagonal eaves lanterns framing upper-left & upper-right corners
  const glPosL: [number, number, number] = [-3.22, 5.25, 10.65];
  const glPosR: [number, number, number] = [3.22, 5.25, 10.65];
  place(
    grey ? greyProxy('gateLanternL', [0.68, 1.38, 0.68], true) : createHangingBronzeLantern(),
    'gateLanternL',
    glPosL,
    0.22,
    'flush',
  );
  place(
    grey ? greyProxy('gateLanternR', [0.68, 1.38, 0.68], true) : createHangingBronzeLantern(),
    'gateLanternR',
    glPosR,
    -0.22,
    'flush',
  );

  // 3. Twin Carved Stone Lotus-Bud Guardian Pedestals flanking the central axis
  place(
    grey ? greyProxy('lotusPedestalL', [2.05, 3.35, 2.05]) : createLotusGuardianPedestal(),
    'lotusPedestalL',
    [-4.65, 0, 7.3],
    0,
    'flush',
  );
  place(
    grey ? greyProxy('lotusPedestalR', [2.05, 3.35, 2.05]) : createLotusGuardianPedestal(),
    'lotusPedestalR',
    [4.65, 0, 7.3],
    0,
    'flush',
  );

  // 4. Central Midground Hero — Double-Eave Snow-Laden Mahavira Temple Hall
  place(
    grey ? greyProxy('mahaviraHall', [18.8, 10.6, 12.0]) : createMahaviraHall(),
    'mahaviraHall',
    [0, 1.65, -23.0],
    0,
    'flush',
  );

  // 5. Crowning Central Landmark — Towering 6-Tier Snow-Capped Buddhist Pagoda (mountain-stepped y = 8.2!)
  place(
    grey ? greyProxy('sixTierPagoda', [11.6, 30.8, 11.6]) : createSixTierPagoda(),
    'sixTierPagoda',
    [0, 8.2, -49.0],
    0,
    'flush',
  );

  // 6. Hero Left Gnarled Snow-Laden Ancient Pine + Courtyard Pines
  const pines: Array<{
    id: string;
    x: number;
    z: number;
    h: number;
    lean: [number, number];
    seed: number;
    heroReach?: boolean;
  }> = [
    // Iconic reaching pine on left framing upper-left corner of Hero shot WITHOUT overlapping pagoda
    { id: 'heroPineL', x: -8.2, z: 2.6, h: 11.2, lean: [0.36, 0.14], seed: 301, heroReach: true },
    { id: 'courtyardPineL2', x: -12.4, z: -10.0, h: 10.2, lean: [0.2, 0.1], seed: 302 },
    { id: 'courtyardPineR1', x: 10.6, z: -3.5, h: 9.6, lean: [-0.16, 0.08], seed: 303 },
    { id: 'courtyardPineR2', x: 13.2, z: -17.5, h: 10.5, lean: [-0.18, 0.1], seed: 304 },
  ];
  for (const pn of pines) {
    const obj = grey
      ? greyProxy(pn.id, [pn.h * 0.65, pn.h, pn.h * 0.55])
      : createSnowGnarledPine({ height: pn.h, lean: pn.lean, seed: pn.seed, heroReach: pn.heroReach });
    place(obj, pn.id, [pn.x, seatY(pn.x, pn.z, 0.18), pn.z], 0, 'rooted');
  }

  // 7. Frosted Winter Deciduous Trees flanking right & far-left courtyard (matching `scene_thunderclap.jpg`)
  const winterTrees: Array<{ id: string; x: number; z: number; h: number; seed: number }> = [
    { id: 'winterTreeR1', x: 7.6, z: 1.4, h: 8.8, seed: 401 },
    { id: 'winterTreeR2', x: 8.8, z: -11.5, h: 9.6, seed: 402 },
    { id: 'winterTreeL1', x: -9.6, z: -17.5, h: 9.0, seed: 403 },
  ];
  for (const wt of winterTrees) {
    const obj = grey
      ? greyProxy(wt.id, [wt.h * 0.55, wt.h, wt.h * 0.55])
      : createFrostedWinterTree({ height: wt.h, seed: wt.seed });
    place(obj, wt.id, [wt.x, seatY(wt.x, wt.z, 0.15), wt.z], 0, 'rooted');
  }

  // 8. Courtyard Carved Stone Temple Lanterns & Central Tripod Bronze Incense Censer
  place(
    grey ? greyProxy('courtyardLanternL', [1.05, 2.65, 1.05]) : createStoneTempleLantern(),
    'courtyardLanternL',
    [-3.8, -0.65, -9.8],
    0.2,
    'flush',
  );
  place(
    grey ? greyProxy('courtyardLanternR', [1.05, 2.65, 1.05]) : createStoneTempleLantern(),
    'courtyardLanternR',
    [3.8, -0.65, -9.8],
    -0.2,
    'flush',
  );
  place(
    grey ? greyProxy('incenseCenser', [1.55, 2.05, 1.55]) : createCourtyardBronzeCenser(),
    'incenseCenser',
    [0, -0.65, -7.8],
    0,
    'flush',
  );

  // 9. Snow-Capped Courtyard Perimeter Walls enclosing left & right precinct wings
  place(
    grey ? greyProxy('courtyardWallL', [1.4, 3.8, 25.0]) : createSnowCourtyardWall(),
    'courtyardWallL',
    [-12.0, -0.65, -3.5],
    0,
    'rooted',
  );
  place(
    grey ? greyProxy('courtyardWallR', [1.4, 3.8, 25.0]) : createSnowCourtyardWall(),
    'courtyardWallR',
    [12.0, -0.65, -3.5],
    0,
    'rooted',
  );

  // 10. Grounded Snow-Capped Granite Courtyard Boulders framing banks (R2+)
  if (!grey) {
    const boulders: Array<[number, number, number, number]> = [
      [-6.8, 4.4, 1.05, 501],
      [6.8, 4.1, 1.15, 502],
      [-6.4, -5.6, 1.35, 503],
      [6.4, -6.2, 1.25, 504],
      [-10.2, 6.4, 1.75, 505],
      [10.2, 6.2, 1.65, 506],
      [-14.5, -26.0, 2.6, 507],
      [14.8, -26.5, 2.8, 508],
    ];
    for (const [bx, bz, scale, seed] of boulders) {
      const b = createSnowBoulder(scale, seed);
      b.position.set(bx, seatY(bx, bz, 0.35), bz);
      b.userData.briefId = 'boulder';
      root.add(b);
    }
  }

  // R1 greybox grid material override across terrain & mountains too
  if (grey) {
    const gm = gridMaterial();
    root.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) {
        (o as THREE.Mesh).material = gm;
      }
    });
  }

  return {
    root,
    placed,
    anchors: {
      gateLanterns: [
        new THREE.Vector3(glPosL[0], glPosL[1] - 0.94, glPosL[2]),
        new THREE.Vector3(glPosR[0], glPosR[1] - 0.94, glPosR[2]),
      ],
      courtyardLanterns: [
        new THREE.Vector3(-3.8, -0.65 + 1.65, -9.8),
        new THREE.Vector3(3.8, -0.65 + 1.65, -9.8),
      ],
      hallSanctuary: new THREE.Vector3(0, 1.65 + 2.55, -20.3),
      censerTop: new THREE.Vector3(0, -0.65 + 1.68, -7.8),
      pagodaSpire: new THREE.Vector3(0, 8.2 + 30.8, -49.0),
    },
  };
}

/** R3 Neutral Clay Override (`#9a9a9a`, roughness `0.78`, metalness `0`). */
export function applyClayOverride(root: THREE.Object3D): void {
  const clay = new MeshStandardNodeMaterial({ color: 0x9a9a9a, roughness: 0.78, metalness: 0 });
  clay.name = 'R3/neutral-clay';
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh || m.userData.emissiveCore || m.userData.fx) return;
    m.material = clay;
  });
}

/**
 * R5+ Material Integration & Q1 Contact Occlusion Baking (`bakeOcc`):
 * Replaces every L0 palette material with its verified `VolumeNoiseLUT`-backed `wukongThunderclap/*`
 * TSL recipe AND bakes deterministic world-space vertex contact occlusion (`aOcc`) around columns,
 * pedestals, walls, stairs, lanterns, censer, and terrain skirts!
 */
export function integrateMaterials(built: BuiltThunderclapScene): {
  meshCount: number;
  recipeCount: number;
  normalWriteViolations: number;
} {
  built.root.updateMatrixWorld(true);

  // Contact occlusion footprints (world XZ circles/boxes where masonry/trunks meet ground)
  const contacts: Array<{ x: number; z: number; r: number }> = [
    { x: -4.05, z: 11.4, r: 1.05 },
    { x: 4.05, z: 11.4, r: 1.05 },
    { x: -4.05, z: 16.6, r: 1.05 },
    { x: 4.05, z: 16.6, r: 1.05 },
    { x: -4.65, z: 7.3, r: 1.55 },
    { x: 4.65, z: 7.3, r: 1.55 },
    { x: 0, z: -7.8, r: 1.25 },
    { x: -3.8, z: -9.8, r: 0.85 },
    { x: 3.8, z: -9.8, r: 0.85 },
    { x: -8.2, z: 2.6, r: 1.45 },
    { x: 7.6, z: 1.4, r: 1.1 },
  ];

  const usedRecipes = new Set<string>();
  let meshCount = 0;
  let normalWriteViolations = 0;

  built.root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh || m.userData.fx) return;
    const role = m.userData.role as ThunderclapRole | undefined;
    if (!role) return;

    const doubleSide = (m.material as THREE.Material).side === THREE.DoubleSide;
    const builtMat = buildThunderclapMaterial(role, { doubleSide });
    m.material = builtMat.material;
    usedRecipes.add(builtMat.meta.id);
    meshCount++;
    if (builtMat.normalWrites > 1) normalWriteViolations++;

    // Bake Q1 world-space contact occlusion skirt (`aOcc`) onto terrain, masonry, columns & trees
    if (role !== 'flame' && role !== 'altarWarm' && role !== 'pineNeedle' && role !== 'alpineRock') {
      const nAttr = m.geometry.attributes.normal as THREE.BufferAttribute | undefined;
      const nMat = new THREE.Matrix3().getNormalMatrix(m.matrixWorld);
      const wn = new THREE.Vector3();
      bakeOcc(m, (wp, idx) => {
        if (nAttr) {
          wn.fromBufferAttribute(nAttr, idx).applyMatrix3(nMat).normalize();
        } else {
          wn.set(0, 1, 0);
        }
        const gY = ground.surface(wp.x, wp.z);
        const hAboveGround = Math.max(0, wp.y - gY);
        let occVal = 1.0;

        // Ground skirt darkening on vertical/sloped architectural & trunk bases
        if (wn.y < 0.72 && hAboveGround < 0.65) {
          occVal = Math.min(occVal, 0.45 + 0.55 * (hAboveGround / 0.65));
        }
        // Horizontal ground contact rings around columns, lotus pedestals, censer & lanterns
        if (wn.y > 0.65) {
          for (const c of contacts) {
            const d = Math.hypot(wp.x - c.x, wp.z - c.z);
            if (d < c.r) {
              const t = d / c.r;
              occVal = Math.min(occVal, 0.42 + 0.58 * t * t);
            }
          }
        }
        // Subtle underside eaves occlusion
        if (wn.y < -0.25) {
          occVal = Math.min(occVal, 0.52);
        }
        return occVal;
      });
    }
  });

  return { meshCount, recipeCount: usedRecipes.size, normalWriteViolations };
}
