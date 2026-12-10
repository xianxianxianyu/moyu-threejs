import * as THREE from 'three';
import { ensureMaterialAttributes } from '@/materials/wukong7r/attributes';
import {
  PurpleCloudParts,
  blockoutMaterial,
  fbm2,
  rbox,
  rng,
  smoothstep,
  T,
  tagAsset,
} from './util';

/**
 * Analytic heightfield for Purple Cloud Mountain Courtyard (`009-wukong-purple-cloud-autumn`).
 * 1 unit = 1 m.
 * - Open courtyard center (`x in [-7, 10], z in [-7, 10]`): gentle dry packed earth around y = 0.0 m;
 * - Daoist pavilion pad (`x ~ 6.4, z ~ -3.2`): leveled at y = 0.06 m for flush stone plinth contact;
 * - Hero ancient tree root mound (`x ~ -4.3, z ~ -2.6`): subtle mossy earth rise (+0.40 m);
 * - Left-back gorge (`x < -10, z < -8`): dips into shadowy waterfall ravine (-4.5 m);
 * - 360° mountain cliff amphitheater beyond r > 22 m: towering Purple Cloud Mountain peaks (+22..+62 m)
 *   guaranteeing 0% void rays from hero, closeup, top45, and overview while leaving a dramatic pale sky
 *   gap behind the upper-left golden hero canopy!
 */
export function terrainHeight(x: number, z: number): number {
  // Subtle micro-undulation across the open courtyard
  const micro = fbm2(x * 0.085, z * 0.085, 3, 17) * 0.14;

  // Flat courtyard core mask (0 inside courtyard, 1 outside)
  const dxCourt = Math.max(0, Math.abs(x - 1.2) - 8.2);
  const dzCourt = Math.max(0, Math.abs(z - 1.2) - 7.8);
  const courtDist = Math.hypot(dxCourt, dzCourt);
  const outsideCourt = smoothstep(0.0, 14.0, courtDist);

  // Subtle natural earth mound under hero ancient tree trunk at (-4.3, -2.6)
  const treeDist = Math.hypot(x + 4.3, z + 2.6);
  const treeMound = 0.38 * Math.exp(-(treeDist * treeDist) / 9.5);

  // Shallow spring basin depression on left-foreground courtyard verge (-5.4, 3.6)
  const basinDist = Math.hypot((x + 5.2) / 2.2, (z - 3.6) / 1.45);
  const basinDip = -0.14 * Math.exp(-(basinDist * basinDist) * 1.4);

  // Left-back waterfall ravine cut (between tree and distant mountain cliffs)
  const gorgeDist = Math.hypot((x + 15.5) / 8.5, (z + 18.0) / 10.5);
  const gorgeCut = -5.2 * Math.exp(-(gorgeDist * gorgeDist));

  // Dramatic layered Purple Cloud Mountain ridges rising smoothly behind the courtyard
  // Uses smooth quadratic blending instead of hard Math.max creases so zero flat jagged cutouts appear behind the stone wall!
  const rightCliff =
    smoothstep(14.0, 56.0, -z + x * 0.40) *
    (20.0 + 24.0 * (0.5 + fbm2(x * 0.022, z * 0.022, 4, 31)));

  const backCliff =
    smoothstep(16.0, 62.0, -z - 4.0) *
    (15.0 + 28.0 * (0.5 + fbm2(x * 0.020 + 5, z * 0.020, 4, 47)));

  const leftRidge =
    smoothstep(18.0, 62.0, -x - 6.0) *
    (11.0 + 17.0 * (0.5 + fbm2(x * 0.024, z * 0.024 + 3, 4, 61)));

  const rightFlank =
    smoothstep(16.0, 60.0, x - 6.0) *
    (13.0 + 19.0 * (0.5 + fbm2(x * 0.024, z * 0.024, 3, 73)));

  const southPerimeter =
    smoothstep(18.0, 64.0, z - 6.0) *
    (8.0 + 15.0 * (0.5 + fbm2(x * 0.022, z * 0.022, 3, 89)));

  // Soft-max combination eliminates sharp angular cliff intersections in the midground valley notch
  const ridgeSum = Math.sqrt(
    rightCliff * rightCliff +
      backCliff * backCliff +
      leftRidge * leftRidge +
      rightFlank * rightFlank +
      southPerimeter * southPerimeter,
  );

  // Combine courtyard + sculpted mountain amphitheater
  let h =
    micro * (0.35 + 0.65 * outsideCourt) +
    treeMound +
    basinDip +
    gorgeCut * smoothstep(2.0, 9.0, courtDist) +
    ridgeSum * 0.92;

  // Level the Daoist pavilion foundation footprint cleanly so the stone platform sits flush (|dy| <= 0.01 m)
  // Pavilion center at (6.4, -3.2) rotated -0.46 rad
  const px = x - 6.4;
  const pz = z + 3.2;
  const c = Math.cos(0.46);
  const s = Math.sin(0.46);
  const lx = px * c - pz * s;
  const lz = px * s + pz * c;
  const padDist = Math.hypot(Math.max(0, Math.abs(lx) - 5.2), Math.max(0, Math.abs(lz) - 3.3));
  const padBlend = 1 - smoothstep(0.0, 3.2, padDist);
  h = h * (1 - padBlend) + 0.04 * padBlend;

  return h;
}

export interface CourtyardTerrainResult {
  group: THREE.Group;
  puddlePlaneY: number;
  puddleCenter: THREE.Vector3;
}

/**
 * Build continuous Purple Cloud Mountain courtyard terrain + embedded granite flagstones +
 * shallow spring water mirror + distant layered mountain cliffs & cascading gorge waterfall.
 */
export function createCourtyardTerrain(): CourtyardTerrainResult {
  const group = new THREE.Group();
  group.name = 'courtyardTerrain';

  // ---- 1. Near/midground dry ochre courtyard earth terrain (76 m × 76 m high-res mesh) ----
  const nearGeo = new THREE.PlaneGeometry(76, 76, 152, 152);
  nearGeo.rotateX(-Math.PI / 2);
  const nPos = nearGeo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < nPos.count; i++) {
    const x = nPos.getX(i);
    const z = nPos.getZ(i);
    nPos.setY(i, terrainHeight(x, z));
  }
  nearGeo.computeVertexNormals();
  ensureMaterialAttributes(nearGeo, new THREE.Vector3(1, 0, 0));
  const nearMesh = new THREE.Mesh(nearGeo, blockoutMaterial('courtyardEarth'));
  nearMesh.name = 'courtyardTerrain/courtyardEarth';
  nearMesh.userData.role = 'courtyardEarth';
  nearMesh.receiveShadow = true;
  nearMesh.castShadow = false;
  group.add(nearMesh);

  // ---- 2. Outer towering Purple Cloud Mountain cliff amphitheater (280 m × 280 m smooth layered ridges) ----
  const farGeo = new THREE.PlaneGeometry(280, 280, 144, 144);
  farGeo.rotateX(-Math.PI / 2);
  const fPos = farGeo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < fPos.count; i++) {
    const x = fPos.getX(i);
    const z = fPos.getZ(i);
    let y = terrainHeight(x, z);
    // Keep inner courtyard zone tucked cleanly underneath nearMesh to avoid z-fighting or sharp cliff edges
    const inner = Math.max(Math.abs(x), Math.abs(z));
    if (inner < 36) {
      y -= 0.55 * (1 - smoothstep(28, 36, inner));
    } else {
      const r = Math.hypot(x, z);
      const ridgeBoost =
        smoothstep(38, 128, r) * (22 + 36 * (0.5 + fbm2(x * 0.014, z * 0.014, 4, 103)));
      // Carve a warm pale morning sky window at upper-left behind the golden hero tree crown
      const ang = Math.atan2(z, x);
      const skyWindow = Math.exp(-Math.pow((ang + 2.30) / 0.38, 2)) * smoothstep(38, 112, r);
      y += ridgeBoost * (1 - 0.64 * skyWindow);
    }
    fPos.setY(i, y);
  }
  farGeo.computeVertexNormals();
  ensureMaterialAttributes(farGeo, new THREE.Vector3(0, 1, 0));
  const farMesh = new THREE.Mesh(farGeo, blockoutMaterial('mountainCliff'));
  farMesh.name = 'courtyardTerrain/mountainCliff';
  farMesh.userData.role = 'mountainCliff';
  farMesh.receiveShadow = true;
  farMesh.castShadow = false;
  group.add(farMesh);

  // ---- 3. Embedded irregular weathered granite flagstones across courtyard path & pavilion apron ----
  const p = new PurpleCloudParts();
  const r = rng(9077);
  const addFlagstone = (x: number, z: number, w: number, d: number, yaw: number) => {
    const y = terrainHeight(x, z);
    const h = 0.08;
    // Deeply embedded almost flush with dry packed earth so lacy tree shadows sweep cleanly across!
    p.add('flagstone', rbox(w, h, d, 0.03), T(x, y - h * 0.74, z, r.range(-0.02, 0.02), yaw, r.range(-0.02, 0.02)));
  };

  // Subtle worn stone apron right before the Daoist pavilion steps (leaves main ochre courtyard open like steam_2.jpg!)
  const pathPts: Array<[number, number, number, number, number]> = [
    [2.6, 3.6, 1.35, 0.82, -0.18],
    [3.4, 2.3, 1.48, 0.88, -0.38],
    [4.1, 1.1, 1.62, 0.96, -0.44],
    [4.7, 0.1, 1.75, 1.05, -0.46],
    [5.5, 1.5, 1.25, 0.82, -0.48],
    [1.8, 1.8, 1.08, 0.72, 0.14],
    [-1.4, 5.4, 1.02, 0.68, -0.24],
    [0.5, 4.4, 1.12, 0.74, 0.22],
  ];
  for (const [fx, fz, fw, fd, fyaw] of pathPts) {
    addFlagstone(fx, fz, fw, fd, fyaw);
  }

  // Carved stone rim edging the shallow mountain-spring seepage basin at (-5.2, 3.6)
  const basinCenter = new THREE.Vector3(-5.2, terrainHeight(-5.2, 3.6), 3.6);
  const puddlePlaneY = basinCenter.y + 0.055;
  for (let i = 0; i < 14; i++) {
    const ang = (i / 14) * Math.PI * 2;
    const rx = 2.05 + r.range(-0.14, 0.14);
    const rz = 1.32 + r.range(-0.12, 0.12);
    const sx = basinCenter.x + Math.cos(ang) * rx;
    const sz = basinCenter.z + Math.sin(ang) * rz;
    const sy = terrainHeight(sx, sz);
    p.add('stoneCarved', rbox(r.range(0.55, 0.88), 0.18, r.range(0.32, 0.46), 0.03), T(sx, sy - 0.06, sz, 0, -ang + Math.PI / 2, 0));
  }

  const stoneGroup = p.build('courtyardFlagstones');
  group.add(stoneGroup);

  // ---- 4. Shallow mountain-spring rainwater mirror (wired to DirtyPlanarReflector in R5/R7!) ----
  const puddleGeo = new THREE.CircleGeometry(1.98, 36);
  puddleGeo.rotateX(-Math.PI / 2);
  puddleGeo.scale(1.02, 1, 0.66);
  ensureMaterialAttributes(puddleGeo, new THREE.Vector3(1, 0, 0));
  const puddleMesh = new THREE.Mesh(puddleGeo, blockoutMaterial('courtyardPuddle'));
  puddleMesh.name = 'courtyardTerrain/courtyardPuddle';
  puddleMesh.userData.role = 'courtyardPuddle';
  puddleMesh.userData.reflective = true;
  puddleMesh.position.set(basinCenter.x, puddlePlaneY, basinCenter.z);
  puddleMesh.receiveShadow = true;
  puddleMesh.castShadow = false;
  group.add(puddleMesh);

  // ---- 5. Distant silver cliffside waterfall (matching steam_2.jpg bottom-left & scene_purple_cloud.jpg!) ----
  const wfGroup = new THREE.Group();
  wfGroup.name = 'courtyardWaterfall';
  // Lower gorge cascade peeking under the hero tree's left bough (steam_2.jpg lower-left silver water!)
  const wfLowerGeo = new THREE.PlaneGeometry(4.4, 9.8, 8, 16);
  const wfLower = new THREE.Mesh(wfLowerGeo, blockoutMaterial('waterfallFlow', true));
  wfLower.name = 'courtyardWaterfall/lower';
  wfLower.userData.role = 'waterfallFlow';
  wfLower.position.set(-12.4, 1.35, -11.8);
  wfLower.rotation.y = 0.56;
  wfLower.castShadow = false;
  wfLower.receiveShadow = false;
  wfGroup.add(wfLower);

  // High distant mountain cliff cascade visible in the misty valley notch (scene_purple_cloud.jpg!)
  const wfUpperGeo = new THREE.PlaneGeometry(4.6, 26.0, 8, 20);
  const wfUpper = new THREE.Mesh(wfUpperGeo, blockoutMaterial('waterfallFlow', true));
  wfUpper.name = 'courtyardWaterfall/upper';
  wfUpper.userData.role = 'waterfallFlow';
  wfUpper.position.set(-18.5, 16.5, -42.0);
  wfUpper.rotation.y = 0.34;
  wfUpper.castShadow = false;
  wfUpper.receiveShadow = false;
  wfGroup.add(wfUpper);

  group.add(wfGroup);

  tagAsset(group, { id: 'courtyardTerrain', version: 1, realDims: [280, 68, 280] }, [new THREE.Vector3(0, 0, 0)]);
  return { group, puddlePlaneY, puddleCenter: new THREE.Vector3(basinCenter.x, puddlePlaneY, basinCenter.z) };
}
