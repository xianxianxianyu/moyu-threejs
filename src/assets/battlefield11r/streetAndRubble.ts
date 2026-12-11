import * as THREE from 'three';
import {
  BLOCKOUT_COLORS,
  createJaggedSlabGeometry,
  createRubbleChunkGeometry,
  makeRng,
  makeRoleMesh,
  prepareGeometry,
  streetHeight,
} from './util';

/**
 * Helper: Hollow 2-cell concrete cinderblock geometry for instanced war-zone debris.
 */
function createHollowCinderblockGeometry(): THREE.BufferGeometry {
  const s = new THREE.Shape();
  s.moveTo(-0.20, -0.10);
  s.lineTo(0.20, -0.10);
  s.lineTo(0.20, 0.10);
  s.lineTo(-0.20, 0.10);
  s.closePath();

  const h1 = new THREE.Path();
  h1.moveTo(-0.15, -0.06);
  h1.lineTo(-0.028, -0.06);
  h1.lineTo(-0.028, 0.06);
  h1.lineTo(-0.15, 0.06);
  h1.closePath();
  s.holes.push(h1);

  const h2 = new THREE.Path();
  h2.moveTo(0.028, -0.06);
  h2.lineTo(0.15, -0.06);
  h2.lineTo(0.15, 0.06);
  h2.lineTo(0.028, 0.06);
  h2.closePath();
  s.holes.push(h2);

  const geo = new THREE.ExtrudeGeometry(s, {
    depth: 0.18,
    bevelEnabled: true,
    bevelThickness: 0.008,
    bevelSize: 0.008,
    bevelSegments: 1,
  });
  geo.center();
  geo.rotateX(Math.PI / 2);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Modular L2 Asset: Continuous undulating pulverized dust-and-gravel rubble streetbed with banked
 * wall-foot talus mounds and full 360° surrounding urban ground plane.
 */
export function createRubbleStreetbed(): THREE.Group {
  const root = new THREE.Group();
  root.name = 'rubbleStreetbed';

  const width = 52;
  const length = 102;
  const geo = new THREE.PlaneGeometry(width, length, 96, 144);
  geo.rotateX(-Math.PI / 2);
  geo.translate(0, 0, -15);

  const pos = geo.attributes.position as THREE.BufferAttribute;
  const occArr = new Float32Array(pos.count);
  const seedArr = new Float32Array(pos.count);

  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i);
    const y = streetHeight(x, z);
    pos.setY(i, y);

    const nearRightWall = THREE.MathUtils.smoothstep(x, 2.2, 3.6);
    const nearLeftWall = THREE.MathUtils.smoothstep(-x, 3.8, 5.4);
    const wallOcc = 1.0 - Math.max(nearRightWall, nearLeftWall) * 0.36;
    occArr[i] = wallOcc;
    seedArr[i] = (Math.sin(x * 1.7 + z * 2.3) * 0.5 + 0.5) * 0.8 + 0.1;
  }
  geo.setAttribute('aOcc', new THREE.Float32BufferAttribute(occArr, 1));
  geo.setAttribute('aSeed', new THREE.Float32BufferAttribute(seedArr, 1));
  geo.computeVertexNormals();

  root.add(
    makeRoleMesh(geo, 'streetRubbleBed', {
      castShadow: false,
      receiveShadow: true,
      name: 'corridorStreetMesh',
    }),
  );

  const outerGeo = new THREE.PlaneGeometry(240, 240, 12, 12);
  outerGeo.rotateX(-Math.PI / 2);
  outerGeo.translate(0, -0.18, -18);
  prepareGeometry(outerGeo, 0.4, 0.78);
  root.add(
    makeRoleMesh(outerGeo, 'streetRubbleBed', {
      castShadow: false,
      receiveShadow: true,
      name: 'outerGroundApron',
    }),
  );

  return root;
}

/**
 * Modular L2 Asset: Dense Granular Multi-Scale Battlefield Rubble Field (`InstancedMesh` batched).
 * Replaces smooth low-poly boulder wedges with **3,100+ sharply fractured, 1024px micro-textured
 * war-zone debris instances**:
 *  1. Sharply fractured reinforced concrete slabs (thin angular shards, zero smooth boulders!)
 *  2. Hollow 2-cell concrete cinderblock fragments (110 instanced blocks)
 *  3. Broken clay brick & mortar masonry fragments (540 instances)
 *  4. High-density fine pulverized concrete/gravel chips (1,600 instances carpeting the roadbed!)
 *  5. Embedded rebar rods & bent metal rebar stubs jutting out of rubble mounds (160 instances)
 *  6. Crumpled corrugated sheet-metal scraps & splintered timber beams (52 instances)
 */
export function createRubbleDebrisField(): THREE.Group {
  const root = new THREE.Group();
  root.name = 'rubbleDebrisField';
  const rng = makeRng(11042);

  const makeInstanced = (
    geo: THREE.BufferGeometry,
    role: 'rubbleChunk' | 'concreteCore' | 'brickMasonry' | 'rustedRebar' | 'corrugatedTin' | 'charredTimber',
    count: number,
    castShadow: boolean,
    name: string,
  ): THREE.InstancedMesh => {
    prepareGeometry(geo, 0.5, 0.90);
    const mat = new THREE.MeshStandardMaterial({
      color: BLOCKOUT_COLORS[role],
      roughness: role === 'rustedRebar' ? 0.58 : 0.92,
      metalness: role === 'rustedRebar' ? 0.65 : role === 'corrugatedTin' ? 0.42 : 0.0,
    });
    const inst = new THREE.InstancedMesh(geo, mat, count);
    inst.castShadow = castShadow;
    inst.receiveShadow = true;
    inst.userData.role = role;
    inst.name = name;
    return inst;
  };

  const inCarZone = (x: number, z: number): boolean => {
    if (x > -4.6 && x < -2.2 && z > -0.1 && z < 4.3) return true;
    if (x > -4.8 && x < -2.4 && z > -7.2 && z < -2.6) return true;
    if (x > -4.2 && x < -1.8 && z > -16.0 && z < -11.2) return true;
    if (Math.hypot(x - 0.95, z - 13.5) < 1.55) return true;
    return false;
  };

  const dummy = new THREE.Object3D();

  // 1. Sharply fractured angular concrete slabs & chunks (560 instances — lower-profile crisp shards!)
  const slabGeo = createJaggedSlabGeometry(0.38, 0.075, 0.28, 512, 0.30, 4, 1, 4);
  const slabCount = 560;
  const slabs = makeInstanced(slabGeo, 'concreteCore', slabCount, true, 'rubbleBrokenSlabs');
  for (let i = 0; i < slabCount; i++) {
    let x = 0;
    let z = 0;
    const band = rng();
    if (band < 0.48) {
      x = -4.5 + rng() * 7.6;
      z = -6.0 + rng() * 19.6;
    } else if (band < 0.72) {
      x = 1.0 + rng() * 2.2;
      z = -12.0 + rng() * 25.0;
    } else {
      x = -11.2 + rng() * 14.8;
      z = -23.0 + rng() * 14.0;
    }
    if (inCarZone(x, z)) x = 0.2 + rng() * 2.4;
    const sc = 0.42 + Math.pow(rng(), 2.0) * 1.05;
    const gy = streetHeight(x, z);
    dummy.position.set(x, gy + 0.02 * sc, z);
    dummy.rotation.set((rng() - 0.5) * 0.28, rng() * Math.PI * 2, (rng() - 0.5) * 0.28);
    dummy.scale.set(sc * (0.75 + rng() * 0.7), sc * (0.55 + rng() * 0.65), sc * (0.7 + rng() * 0.7));
    dummy.updateMatrix();
    slabs.setMatrixAt(i, dummy.matrix);
  }
  slabs.instanceMatrix.needsUpdate = true;
  root.add(slabs);

  // 2. Real hollow 2-cell concrete cinderblock fragments (110 instances — authentic urban ruin scale cues!)
  const cinderGeo = createHollowCinderblockGeometry();
  const cinderCount = 110;
  const cinders = makeInstanced(cinderGeo, 'concreteCore', cinderCount, true, 'rubbleCinderblocks');
  for (let i = 0; i < cinderCount; i++) {
    let x = -4.2 + rng() * 7.4;
    let z = i < 82 ? -10.0 + rng() * 23.2 : -22.5 + rng() * 13.0;
    if (inCarZone(x, z)) x = 0.6 + rng() * 2.0;
    const sc = 0.85 + rng() * 0.35;
    const gy = streetHeight(x, z);
    dummy.position.set(x, gy + 0.05 * sc, z);
    dummy.rotation.set((rng() - 0.5) * 0.45, rng() * Math.PI * 2, (rng() - 0.5) * 0.45);
    dummy.scale.set(sc, sc, sc);
    dummy.updateMatrix();
    cinders.setMatrixAt(i, dummy.matrix);
  }
  cinders.instanceMatrix.needsUpdate = true;
  root.add(cinders);

  // 3. Broken terracotta clay brick & mortar fragments (540 instances)
  const brickGeo = createJaggedSlabGeometry(0.21, 0.085, 0.11, 777, 0.24, 2, 1, 2);
  const brickCount = 540;
  const bricks = makeInstanced(brickGeo, 'brickMasonry', brickCount, false, 'rubbleBricks');
  for (let i = 0; i < brickCount; i++) {
    let x = i < 400 ? -4.4 + rng() * 7.6 : -11.0 + rng() * 14.5;
    let z = i < 400 ? -14.0 + rng() * 27.6 : -23.0 + rng() * 13.0;
    if (inCarZone(x, z)) x = 1.2 + rng() * 1.9;
    const sc = 0.7 + rng() * 0.85;
    const gy = streetHeight(x, z);
    dummy.position.set(x, gy + 0.022 * sc, z);
    dummy.rotation.set((rng() - 0.5) * 0.52, rng() * Math.PI * 2, (rng() - 0.5) * 0.52);
    dummy.scale.set(sc, sc * (0.7 + rng() * 0.4), sc);
    dummy.updateMatrix();
    bricks.setMatrixAt(i, dummy.matrix);
  }
  bricks.instanceMatrix.needsUpdate = true;
  root.add(bricks);

  // 4. High-density granular crushed concrete & gravel scatter (1,620 fine shards carpeting roadbed!)
  const gravelGeo = createRubbleChunkGeometry(909, 0.40);
  const gravelCount = 1620;
  const gravel = makeInstanced(gravelGeo, 'rubbleChunk', gravelCount, false, 'rubbleGravelCarpet');
  for (let i = 0; i < gravelCount; i++) {
    const isFlank = i >= 1220;
    const x = isFlank ? -11.5 + rng() * 15.0 : -4.6 + rng() * 8.1;
    const z = isFlank ? -23.0 + rng() * 15.0 : -10.0 + rng() * 23.8;
    const u = Math.pow(rng(), 1.85);
    const s = 0.045 + u * 0.165;
    const gy = streetHeight(x, z);
    dummy.position.set(x, gy + s * 0.18, z);
    dummy.rotation.set(rng() * 0.8, rng() * Math.PI * 2, rng() * 0.8);
    dummy.scale.set(s * (0.85 + rng() * 0.85), s * (0.36 + rng() * 0.42), s * (0.8 + rng() * 0.85));
    dummy.updateMatrix();
    gravel.setMatrixAt(i, dummy.matrix);
  }
  gravel.instanceMatrix.needsUpdate = true;
  root.add(gravel);

  // 5. Embedded bent rebar stubs & scattered steel rods poking out of rubble slabs (160 instances)
  const rodGeo = new THREE.CylinderGeometry(0.013, 0.013, 0.92, 4, 1);
  rodGeo.rotateZ(Math.PI / 2);
  const rodCount = 160;
  const rods = makeInstanced(rodGeo, 'rustedRebar', rodCount, true, 'rubbleRebarScraps');
  for (let i = 0; i < rodCount; i++) {
    let x = -4.2 + rng() * 7.6;
    let z = -18.0 + rng() * 31.2;
    if (inCarZone(x, z)) x = 0.4 + rng() * 2.2;
    const gy = streetHeight(x, z);
    const sc = 0.45 + rng() * 1.25;
    // Half lie across rubble, half poke diagonally upward out of broken slabs!
    const pokeUp = i % 2 === 0 ? (0.28 + rng() * 0.55) : (rng() - 0.5) * 0.25;
    dummy.position.set(x, gy + 0.04 + (i % 2 === 0 ? 0.08 : 0.02), z);
    dummy.rotation.set((rng() - 0.5) * 0.30, rng() * Math.PI * 2, pokeUp);
    dummy.scale.set(sc, 1, 1);
    dummy.updateMatrix();
    rods.setMatrixAt(i, dummy.matrix);
  }
  rods.instanceMatrix.needsUpdate = true;
  root.add(rods);

  // 6. Crumpled corrugated sheet-metal scraps half-buried in the street rubble (36 instances)
  const tinGeo = new THREE.PlaneGeometry(0.78, 0.52, 8, 2);
  const tPos = tinGeo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < tPos.count; i++) {
    const px = tPos.getX(i);
    tPos.setZ(i, Math.sin(px * 28) * 0.022 + px * px * 0.08);
  }
  tinGeo.rotateX(-Math.PI / 2);
  tinGeo.computeVertexNormals();
  const tinCount = 36;
  const tins = makeInstanced(tinGeo, 'corrugatedTin', tinCount, true, 'rubbleCorrugatedScraps');
  for (let i = 0; i < tinCount; i++) {
    let x = -4.0 + rng() * 7.2;
    let z = -18.0 + rng() * 30.0;
    if (inCarZone(x, z)) x = 0.8 + rng() * 1.8;
    const gy = streetHeight(x, z);
    const sc = 0.6 + rng() * 0.85;
    dummy.position.set(x, gy + 0.045, z);
    dummy.rotation.set((rng() - 0.5) * 0.28, rng() * Math.PI * 2, (rng() - 0.5) * 0.32);
    dummy.scale.set(sc, 1, sc * (0.75 + rng() * 0.5));
    dummy.updateMatrix();
    tins.setMatrixAt(i, dummy.matrix);
  }
  tins.instanceMatrix.needsUpdate = true;
  root.add(tins);

  // 7. Splintered charred timber debris planks scattered among masonry rubble (64 instances)
  const plankGeo = createJaggedSlabGeometry(0.95, 0.04, 0.14, 1088, 0.18, 4, 1, 1);
  const plankCount = 64;
  const planks = makeInstanced(plankGeo, 'charredTimber', plankCount, false, 'rubbleSplinterPlanks');
  for (let i = 0; i < plankCount; i++) {
    let x = -4.2 + rng() * 7.5;
    let z = -16.0 + rng() * 29.0;
    if (inCarZone(x, z)) x = 0.6 + rng() * 2.0;
    const gy = streetHeight(x, z);
    const sc = 0.55 + rng() * 1.1;
    dummy.position.set(x, gy + 0.025, z);
    dummy.rotation.set((rng() - 0.5) * 0.22, rng() * Math.PI * 2, (rng() - 0.5) * 0.26);
    dummy.scale.set(sc, 1, 0.8 + rng() * 0.5);
    dummy.updateMatrix();
    planks.setMatrixAt(i, dummy.matrix);
  }
  planks.instanceMatrix.needsUpdate = true;
  root.add(planks);

  return root;
}
