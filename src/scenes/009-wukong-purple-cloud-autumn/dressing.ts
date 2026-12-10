import * as THREE from 'three';
import { createFallenLeafGeometry } from '@/styles/photoreal-ornate/ops/autumnSubsurfaceFoliage';
import { terrainHeight } from '@/assets/wukongPurpleCloud/courtyardTerrain';
import { rng } from '@/assets/wukongPurpleCloud/util';
import type { PurpleCloudRecipeId } from '@/materials/wukongPurpleCloud/recipes';

export interface DressingStats {
  fallenLeaves: number;
  roofLeaves: number;
  pebbles: number;
  ferns: number;
}

export interface DressingResult {
  group: THREE.Group;
  stats: DressingStats;
}

/** Simple fern/grass tuft geometry (6 arched slender blades, 24 tris). */
function createFernTuftGeometry(): THREE.BufferGeometry {
  const pos: number[] = [];
  const uvs: number[] = [];
  const idx: number[] = [];
  let vOff = 0;

  for (let b = 0; b < 6; b++) {
    const a = (b / 6) * Math.PI * 2 + (b % 2) * 0.25;
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    const px = -sa;
    const pz = ca;
    const len = 0.34 + (b % 3) * 0.08;
    const h = 0.28 + (b % 2) * 0.11;
    const w0 = 0.036;
    const w1 = 0.022;

    pos.push(
      px * -w0, 0, pz * -w0,
      px * w0, 0, pz * w0,
      ca * len * 0.52 + px * -w1, h * 0.68, sa * len * 0.52 + pz * -w1,
      ca * len * 0.52 + px * w1, h * 0.68, sa * len * 0.52 + pz * w1,
      ca * len, h * 0.85, sa * len,
    );
    uvs.push(0, 0, 1, 0, 0, 0.55, 1, 0.55, 0.5, 1);
    idx.push(vOff, vOff + 1, vOff + 3, vOff, vOff + 3, vOff + 2, vOff + 2, vOff + 3, vOff + 4);
    vOff += 5;
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  return geo;
}

/**
 * R6 Grounded Instanced Micro-Dressing:
 * - Dense carpet of curled fallen golden & crimson autumn leaves across the sunlit courtyard earth,
 *   plus leaves resting naturally on the Daoist pavilion's grey tiled roof slopes (steam_2.jpg!);
 * - Scattered angular mountain pebbles & gravel edging the right foreground & rock outcrops;
 * - Dried golden-olive mountain ferns & grass tufts tucked beside boulders, walls & tree roots.
 */
export function createCourtyardDressing(
  materials: Record<PurpleCloudRecipeId, THREE.Material>,
  pavilionWorldMatrix: THREE.Matrix4,
  roofLeafSpots: Array<{ pos: THREE.Vector3; normal: THREE.Vector3 }>,
): DressingResult {
  const group = new THREE.Group();
  group.name = 'courtyardDressing';
  const r = rng(9066);
  const dummy = new THREE.Object3D();

  // ---- 1. Ground + Roof Fallen Autumn Leaves (InstancedMesh) ----
  const leafGeo = createFallenLeafGeometry(0.145, 0.09);
  const groundLeafMatrices: THREE.Matrix4[] = [];

  // Exclude interior pavilion footprint so leaves collect around steps & courtyard, not inside hall
  const isInsidePavilion = (x: number, z: number): boolean => {
    const px = x - 6.4;
    const pz = z + 3.2;
    const c = Math.cos(0.46);
    const s = Math.sin(0.46);
    const lx = px * c - pz * s;
    const lz = px * s + pz * c;
    return Math.abs(lx) < 4.75 && Math.abs(lz) < 2.75;
  };

  // Dense wind-swept carpet concentrated underneath the hero tree canopy & across foreground courtyard
  const targetGroundLeaves = 3600;
  let attempts = 0;
  while (groundLeafMatrices.length < targetGroundLeaves && attempts < targetGroundLeaves * 4) {
    attempts++;
    // Bias 65% around hero tree drip-line & foreground sunlit earth, 35% broader courtyard scatter
    let x: number;
    let z: number;
    if (r.next() < 0.65) {
      const ang = r.range(0, Math.PI * 2);
      const rad = Math.pow(r.next(), 0.72) * 9.8;
      x = -2.2 + Math.cos(ang) * rad;
      z = 1.4 + Math.sin(ang) * rad * 0.85;
    } else {
      x = r.range(-10.5, 9.5);
      z = r.range(-7.5, 11.2);
    }
    if (isInsidePavilion(x, z)) continue;
    // Skip deep spring basin center
    if (Math.hypot((x + 5.2) / 1.9, (z - 3.6) / 1.25) < 0.92) continue;

    const y = terrainHeight(x, z);
    const hx = terrainHeight(x + 0.2, z) - terrainHeight(x - 0.2, z);
    const hz = terrainHeight(x, z + 0.2) - terrainHeight(x, z - 0.2);
    dummy.position.set(x, y + 0.012 + r.range(0, 0.012), z);
    dummy.rotation.set(
      Math.atan2(hz, 0.4) + r.range(-0.18, 0.18),
      r.range(0, Math.PI * 2),
      -Math.atan2(hx, 0.4) + r.range(-0.18, 0.18),
    );
    const sc = r.range(0.75, 1.65);
    dummy.scale.set(sc, sc, sc);
    dummy.updateMatrix();
    groundLeafMatrices.push(dummy.matrix.clone());
  }

  // Scatter resting golden leaves right onto the sunlit grey roof tiles of the Daoist pavilion!
  const roofMatrices: THREE.Matrix4[] = [];
  const wPos = new THREE.Vector3();
  const wNrm = new THREE.Vector3();
  const normalMat = new THREE.Matrix3().getNormalMatrix(pavilionWorldMatrix);
  const yAxis = new THREE.Vector3(0, 1, 0);
  const qAlign = new THREE.Quaternion();
  const qYaw = new THREE.Quaternion();

  for (const spot of roofLeafSpots) {
    wPos.copy(spot.pos).applyMatrix4(pavilionWorldMatrix);
    wNrm.copy(spot.normal).applyMatrix3(normalMat).normalize();
    dummy.position.copy(wPos);
    qAlign.setFromUnitVectors(yAxis, wNrm);
    qYaw.setFromAxisAngle(yAxis, r.range(0, Math.PI * 2));
    dummy.quaternion.copy(qAlign).multiply(qYaw);
    const sc = r.range(0.95, 1.65);
    dummy.scale.set(sc, sc, sc);
    dummy.updateMatrix();
    roofMatrices.push(dummy.matrix.clone());
  }

  const totalLeaves = groundLeafMatrices.length + roofMatrices.length;
  const leafInst = new THREE.InstancedMesh(leafGeo, materials.fallenLeaves, totalLeaves);
  leafInst.name = 'dressing/fallenLeaves';
  leafInst.userData.role = 'fallenLeaves';
  leafInst.castShadow = false;
  leafInst.receiveShadow = true;
  let li = 0;
  for (const m of groundLeafMatrices) leafInst.setMatrixAt(li++, m);
  for (const m of roofMatrices) leafInst.setMatrixAt(li++, m);
  leafInst.instanceMatrix.needsUpdate = true;
  leafInst.computeBoundingBox();
  leafInst.computeBoundingSphere();
  group.add(leafInst);

  // ---- 2. Scattered Angular Courtyard Pebbles & Gravel (strong foreground-right detail matching steam_2.jpg!) ----
  const pebbleGeo = new THREE.DodecahedronGeometry(0.065, 0);
  const pPos = pebbleGeo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < pPos.count; i++) {
    pPos.setY(i, pPos.getY(i) * 0.56);
  }
  pebbleGeo.computeVertexNormals();

  const pebbleMatrices: THREE.Matrix4[] = [];
  const targetPebbles = 1450;
  attempts = 0;
  while (pebbleMatrices.length < targetPebbles && attempts < targetPebbles * 4) {
    attempts++;
    let x: number;
    let z: number;
    // Concentrate extra gravel/angular cobbles along foreground-right & courtyard verges like steam_2.jpg
    if (r.next() < 0.52) {
      x = r.range(0.8, 7.8);
      z = r.range(1.6, 10.2);
    } else {
      x = r.range(-8.8, 8.8);
      z = r.range(-6.5, 10.6);
    }
    if (isInsidePavilion(x, z)) continue;
    const y = terrainHeight(x, z);
    const sx = r.range(0.55, 2.35);
    const sy = r.range(0.45, 1.35);
    const sz = r.range(0.55, 2.25);
    dummy.position.set(x, y + 0.01 * sy, z);
    dummy.rotation.set(r.range(-0.3, 0.3), r.range(0, Math.PI * 2), r.range(-0.3, 0.3));
    dummy.scale.set(sx, sy, sz);
    dummy.updateMatrix();
    pebbleMatrices.push(dummy.matrix.clone());
  }

  const pebbleInst = new THREE.InstancedMesh(pebbleGeo, materials.pebbleRock, pebbleMatrices.length);
  pebbleInst.name = 'dressing/pebbles';
  pebbleInst.userData.role = 'pebbleRock';
  pebbleInst.castShadow = true;
  pebbleInst.receiveShadow = true;
  for (let i = 0; i < pebbleMatrices.length; i++) pebbleInst.setMatrixAt(i, pebbleMatrices[i]);
  pebbleInst.instanceMatrix.needsUpdate = true;
  pebbleInst.computeBoundingBox();
  pebbleInst.computeBoundingSphere();
  group.add(pebbleInst);

  // ---- 3. Autumn Mountain Fern & Golden-Olive Grass Tufts ----
  const fernGeo = createFernTuftGeometry();
  const fernAnchors: Array<[number, number, number]> = [
    [-5.4, -1.8, 2.6], // Around hero tree roots & mossy boulders
    [-7.6, -0.4, 2.4], // Along left timber balustrade
    [-5.2, 3.6, 2.6],  // Rim of shallow spring water basin
    [-0.5, -7.2, 3.2], // Base of dry-laid stone wall
    [7.2, 2.6, 2.2],   // Right courtyard stone lantern verge
    [-2.4, -6.2, 2.8], // Back-left rocky verge
  ];
  const fernMatrices: THREE.Matrix4[] = [];
  for (const [cx, cz, rad] of fernAnchors) {
    for (let k = 0; k < 36; k++) {
      const a = r.range(0, Math.PI * 2);
      const d = r.range(0.4, rad);
      const x = cx + Math.cos(a) * d;
      const z = cz + Math.sin(a) * d;
      if (isInsidePavilion(x, z)) continue;
      if (Math.hypot((x + 5.2) / 1.9, (z - 3.6) / 1.2) < 0.95) continue;
      const y = terrainHeight(x, z);
      dummy.position.set(x, y - 0.02, z);
      dummy.rotation.set(r.range(-0.1, 0.1), r.range(0, Math.PI * 2), r.range(-0.1, 0.1));
      const sc = r.range(0.7, 1.55);
      dummy.scale.set(sc, sc * r.range(0.85, 1.25), sc);
      dummy.updateMatrix();
      fernMatrices.push(dummy.matrix.clone());
    }
  }

  const fernInst = new THREE.InstancedMesh(fernGeo, materials.fernFoliage, fernMatrices.length);
  fernInst.name = 'dressing/ferns';
  fernInst.userData.role = 'fernFoliage';
  fernInst.castShadow = false;
  fernInst.receiveShadow = true;
  for (let i = 0; i < fernMatrices.length; i++) fernInst.setMatrixAt(i, fernMatrices[i]);
  fernInst.instanceMatrix.needsUpdate = true;
  fernInst.computeBoundingBox();
  fernInst.computeBoundingSphere();
  group.add(fernInst);

  return {
    group,
    stats: {
      fallenLeaves: groundLeafMatrices.length,
      roofLeaves: roofMatrices.length,
      pebbles: pebbleMatrices.length,
      ferns: fernMatrices.length,
    },
  };
}
