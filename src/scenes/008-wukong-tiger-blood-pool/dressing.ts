import * as THREE from 'three';
import {
  buildDryGrassTuftGeometry,
  buildWeatheredBlock,
  fbm3,
  normalizeGeometry,
  rng,
  sculptDisplace,
} from '../../assets/wukongTiger';
import { buildTigerMaterial, ensureTigerAttributes } from '../../materials/wukongTiger';
import type { BuiltTigerScene } from './layout';

export interface DressingStats {
  grassTufts: number;
  pebbles: number;
  rubbleSlabs: number;
  totalInstances: number;
}

export interface DressingBuild {
  group: THREE.Group;
  stats: DressingStats;
}

/**
 * R6 Grounded Instanced Micro-Dressing (`InstancedMesh`, zero floating geometry):
 *   - Dry golden canyon grass tufts tucked along left/right sandstone banks, parapet crevices & cliff shelves
 *   - Weathered sandstone scree pebbles & chipped debris scattered on dry ledges and stair corners
 *   - Fallen broken temple stone slabs resting on the outer dry banks
 */
export function createTigerDressing(_built: BuiltTigerScene): DressingBuild {
  const group = new THREE.Group();
  group.name = 'tigerDressing';
  const r = rng(8806);
  const dummy = new THREE.Object3D();

  // 1. Dry golden desert grass tufts (`InstancedMesh`, DoubleSide, swaying via TSL)
  const grassGeo = buildDryGrassTuftGeometry(8811);
  ensureTigerAttributes(grassGeo);
  const grassMat = buildTigerMaterial('wukongTiger/dry-canyon-grass', { side: THREE.DoubleSide }).material;

  const grassAnchors: Array<[number, number, number, number]> = [];
  // Parapet stone cracks & terrace ledges (y = 0.92 m)
  for (let i = 0; i < 42; i++) {
    const side = i % 2 === 0 ? -1 : 1;
    const x = side * r.range(3.2, 11.2);
    const z = r.range(-8.8, -5.85);
    grassAnchors.push([x, 0.91, z, r.range(0.65, 1.25)]);
  }
  // Left rocky bank around the gnarled hero tree & guardian tiger
  for (let i = 0; i < 38; i++) {
    const x = r.range(-15.5, -8.8);
    const z = r.range(-11.5, -3.5);
    const y = 0.92 + Math.max(0, (-x - 9.5) * 0.22);
    grassAnchors.push([x, y, z, r.range(0.75, 1.45)]);
  }
  // Right Bodhisattva cliff outcrop shelf (y = 3.60 m)
  for (let i = 0; i < 26; i++) {
    const x = r.range(6.8, 12.6);
    const z = r.range(-14.6, -10.2);
    grassAnchors.push([x, 3.55, z, r.range(0.7, 1.35)]);
  }

  const grassMesh = new THREE.InstancedMesh(grassGeo, grassMat, grassAnchors.length);
  grassMesh.name = 'dryGrassInstanced';
  grassMesh.castShadow = false;
  grassMesh.receiveShadow = true;
  grassAnchors.forEach(([x, y, z, sc], i) => {
    dummy.position.set(x, y, z);
    dummy.rotation.set(r.range(-0.08, 0.08), r.range(0, Math.PI * 2), r.range(-0.08, 0.08));
    dummy.scale.set(sc, sc * r.range(0.85, 1.2), sc);
    dummy.updateMatrix();
    grassMesh.setMatrixAt(i, dummy.matrix);
  });
  grassMesh.instanceMatrix.needsUpdate = true;
  group.add(grassMesh);

  // 2. Weathered sandstone scree pebbles & gravel clusters on terrace & stair corners
  const pebbleGeo = new THREE.IcosahedronGeometry(0.11, 1);
  sculptDisplace(pebbleGeo, (v) => {
    v.x *= 1.35;
    v.y *= 0.62;
    v.z *= 1.1;
    v.addScaledVector(v.clone().normalize(), 0.028 * fbm3(v.x * 12, v.y * 12, v.z * 12, 2));
  });
  const normPebble = normalizeGeometry(pebbleGeo, 0.42);
  ensureTigerAttributes(normPebble);
  const pebbleMat = buildTigerMaterial('wukongTiger/sandstone-outcrop').material;

  const pebblePositions: Array<[number, number, number, number]> = [];
  // Stair corners & terrace ledges
  for (let i = 0; i < 72; i++) {
    const side = i % 2 === 0 ? -1 : 1;
    const x = side * r.range(2.65, 10.6);
    const z = r.range(-8.4, -5.65);
    pebblePositions.push([x, 0.93, z, r.range(0.55, 1.65)]);
  }
  // Right cliff outcrop & left bank scree
  for (let i = 0; i < 44; i++) {
    const onRight = i < 22;
    const x = onRight ? r.range(7.2, 12.2) : r.range(-13.8, -8.5);
    const z = onRight ? r.range(-14.2, -10.5) : r.range(-9.5, -5.2);
    const y = onRight ? 3.58 : 1.05;
    pebblePositions.push([x, y, z, r.range(0.7, 2.0)]);
  }

  const pebbleMesh = new THREE.InstancedMesh(normPebble, pebbleMat, pebblePositions.length);
  pebbleMesh.name = 'sandstonePebblesInstanced';
  pebbleMesh.castShadow = true;
  pebbleMesh.receiveShadow = true;
  pebblePositions.forEach(([x, y, z, sc], i) => {
    dummy.position.set(x, y, z);
    dummy.rotation.set(r.range(-0.3, 0.3), r.range(0, Math.PI * 2), r.range(-0.3, 0.3));
    dummy.scale.set(sc * r.range(0.8, 1.3), sc * r.range(0.7, 1.1), sc * r.range(0.8, 1.3));
    dummy.updateMatrix();
    pebbleMesh.setMatrixAt(i, dummy.matrix);
  });
  pebbleMesh.instanceMatrix.needsUpdate = true;
  group.add(pebbleMesh);

  // 3. Fallen broken carved stone slabs resting on dry parapet ledges
  const slabGeo = buildWeatheredBlock(0.78, 0.24, 0.56, 8825, 0.035);
  ensureTigerAttributes(slabGeo);
  const slabMat = buildTigerMaterial('wukongTiger/temple-ashlar-stone').material;
  const slabSpecs: Array<[number, number, number, number, number]> = [
    [-7.1, 1.01, -7.2, 0.35, 1.15],
    [-4.6, 1.0, -7.6, -0.52, 0.95],
    [6.4, 1.02, -7.4, 0.78, 1.25],
    [8.2, 1.01, -6.9, -0.25, 1.05],
    [9.8, 3.68, -11.6, 0.42, 1.1],
    [-10.2, 1.04, -6.8, -0.68, 1.2],
  ];
  const slabMesh = new THREE.InstancedMesh(slabGeo, slabMat, slabSpecs.length);
  slabMesh.name = 'fallenStoneSlabsInstanced';
  slabMesh.castShadow = true;
  slabMesh.receiveShadow = true;
  slabSpecs.forEach(([x, y, z, yaw, sc], i) => {
    dummy.position.set(x, y, z);
    dummy.rotation.set(r.range(-0.08, 0.08), yaw, r.range(-0.08, 0.08));
    dummy.scale.setScalar(sc);
    dummy.updateMatrix();
    slabMesh.setMatrixAt(i, dummy.matrix);
  });
  slabMesh.instanceMatrix.needsUpdate = true;
  group.add(slabMesh);

  const stats: DressingStats = {
    grassTufts: grassAnchors.length,
    pebbles: pebblePositions.length,
    rubbleSlabs: slabSpecs.length,
    totalInstances: grassAnchors.length + pebblePositions.length + slabSpecs.length,
  };
  return { group, stats };
}
