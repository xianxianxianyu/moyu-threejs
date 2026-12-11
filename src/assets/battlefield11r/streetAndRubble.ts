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
 * Modular L2 Asset: Continuous undulating dust-blanketed rubble streetbed with banked wall-foot
 * talus mounds and full 360° surrounding urban ground plane (zero void rays, zero flat sterile road).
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
 * Modular L2 Asset: Dense Multi-Scale Battlefield Rubble Field (`InstancedMesh` batched).
 * Over 2,400 grounded multi-scale concrete chunks, flat plaster/concrete spall shards,
 * brick masonry fragments, fine gravel scatter, rebar rods, and corrugated tin scraps
 * carpeting the entire street corridor AND left flank square (zero bare dirt patches, zero floaters).
 */
export function createRubbleDebrisField(): THREE.Group {
  const root = new THREE.Group();
  root.name = 'rubbleDebrisField';
  const rng = makeRng(11042);

  const makeInstanced = (
    geo: THREE.BufferGeometry,
    role: 'rubbleChunk' | 'concreteCore' | 'brickMasonry' | 'rustedRebar' | 'corrugatedTin',
    count: number,
    castShadow: boolean,
    name: string,
  ): THREE.InstancedMesh => {
    prepareGeometry(geo, 0.5, 0.90);
    const mat = new THREE.MeshStandardMaterial({
      color: BLOCKOUT_COLORS[role],
      roughness: role === 'rustedRebar' ? 0.58 : 0.9,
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
    if (Math.hypot(x - 1.05, z - 13.4) < 1.55) return true;
    return false;
  };

  const dummy = new THREE.Object3D();

  // 1. Crisp angular broken concrete chunks (540 instances — scaled realistically like hero-ref.jpg!)
  const chunkGeo = createRubbleChunkGeometry(301, 0.52);
  const chunkCount = 540;
  const chunks = makeInstanced(chunkGeo, 'rubbleChunk', chunkCount, true, 'rubbleConcreteChunks');
  for (let i = 0; i < chunkCount; i++) {
    let x = 0;
    let z = 0;
    const band = rng();
    if (band < 0.42) {
      x = -4.6 + rng() * 7.8;
      z = -6.0 + rng() * 19.5;
    } else if (band < 0.68) {
      // Banked wall-foot talus along right cover wall & blasted right block
      x = 1.2 + rng() * 2.3;
      z = -12.0 + rng() * 25.0;
    } else if (band < 0.86) {
      // Mid-far street & left flank square right in front of burningBlockL2 (eliminates bare flank patch!)
      x = -11.5 + rng() * 15.0;
      z = -23.0 + rng() * 14.0;
    } else {
      x = -4.6 + rng() * 8.4;
      z = -26.0 + rng() * 18.0;
    }
    if (inCarZone(x, z)) x = 0.0 + rng() * 2.6;

    const u = Math.pow(rng(), 1.95);
    const s = 0.12 + u * 0.42;
    const sx = s * (0.9 + rng() * 0.8);
    const sy = s * (0.36 + rng() * 0.48);
    const sz = s * (0.85 + rng() * 0.75);
    const gy = streetHeight(x, z);
    dummy.position.set(x, gy + sy * 0.20, z);
    dummy.rotation.set((rng() - 0.5) * 0.48, rng() * Math.PI * 2, (rng() - 0.5) * 0.48);
    dummy.scale.set(sx, sy, sz);
    dummy.updateMatrix();
    chunks.setMatrixAt(i, dummy.matrix);
  }
  chunks.instanceMatrix.needsUpdate = true;
  root.add(chunks);

  // 2. Flat broken concrete/plaster spall slabs (340 instances — crisp sunlit rubble shards)
  const slabGeo = createJaggedSlabGeometry(0.46, 0.095, 0.34, 512, 0.26, 3, 1, 3);
  const slabCount = 340;
  const slabs = makeInstanced(slabGeo, 'concreteCore', slabCount, true, 'rubbleBrokenSlabs');
  for (let i = 0; i < slabCount; i++) {
    let x = i < 240 ? -4.2 + rng() * 7.6 : -11.0 + rng() * 14.5;
    let z = i < 240 ? -12.0 + rng() * 25.0 : -23.0 + rng() * 13.0;
    if (inCarZone(x, z)) x += 3.2;
    const sc = 0.48 + Math.pow(rng(), 1.8) * 1.15;
    const gy = streetHeight(x, z);
    dummy.position.set(x, gy + 0.024 * sc, z);
    dummy.rotation.set((rng() - 0.5) * 0.28, rng() * Math.PI * 2, (rng() - 0.5) * 0.28);
    dummy.scale.set(sc * (0.8 + rng() * 0.65), sc * (0.6 + rng() * 0.65), sc * (0.75 + rng() * 0.65));
    dummy.updateMatrix();
    slabs.setMatrixAt(i, dummy.matrix);
  }
  slabs.instanceMatrix.needsUpdate = true;
  root.add(slabs);

  // 3. Fractured clay brick / cinderblock masonry fragments (420 instances)
  const brickGeo = createJaggedSlabGeometry(0.22, 0.10, 0.14, 777, 0.24, 2, 1, 2);
  const brickCount = 420;
  const bricks = makeInstanced(brickGeo, 'brickMasonry', brickCount, false, 'rubbleBricks');
  for (let i = 0; i < brickCount; i++) {
    let x = i < 310 ? -4.4 + rng() * 7.8 : -11.0 + rng() * 14.5;
    let z = i < 310 ? -14.0 + rng() * 27.5 : -23.0 + rng() * 13.0;
    if (inCarZone(x, z)) x = 1.4 + rng() * 1.8;
    const sc = 0.65 + rng() * 1.05;
    const gy = streetHeight(x, z);
    dummy.position.set(x, gy + 0.026 * sc, z);
    dummy.rotation.set((rng() - 0.5) * 0.55, rng() * Math.PI * 2, (rng() - 0.5) * 0.55);
    dummy.scale.set(sc, sc * (0.65 + rng() * 0.45), sc);
    dummy.updateMatrix();
    bricks.setMatrixAt(i, dummy.matrix);
  }
  bricks.instanceMatrix.needsUpdate = true;
  root.add(bricks);

  // 4. High-density fine concrete/gravel rubble scatter (980 instances carpeting foreground, mid & flank!)
  const gravelGeo = createRubbleChunkGeometry(909, 0.44);
  const gravelCount = 980;
  const gravel = makeInstanced(gravelGeo, 'rubbleChunk', gravelCount, false, 'rubbleGravelCarpet');
  for (let i = 0; i < gravelCount; i++) {
    const isFlank = i >= 720;
    const x = isFlank ? -11.5 + rng() * 15.0 : -4.6 + rng() * 8.2;
    const z = isFlank ? -23.0 + rng() * 15.0 : -10.0 + rng() * 23.8;
    const s = 0.065 + rng() * 0.145;
    const gy = streetHeight(x, z);
    dummy.position.set(x, gy + s * 0.20, z);
    dummy.rotation.set(rng() * 0.8, rng() * Math.PI * 2, rng() * 0.8);
    dummy.scale.set(s * (0.9 + rng() * 0.8), s * (0.42 + rng() * 0.42), s * (0.85 + rng() * 0.8));
    dummy.updateMatrix();
    gravel.setMatrixAt(i, dummy.matrix);
  }
  gravel.instanceMatrix.needsUpdate = true;
  root.add(gravel);

  // 5. Scattered bent rebar scraps & metal rods lying across the rubble bed (110 instances)
  const rodGeo = new THREE.CylinderGeometry(0.014, 0.014, 1.05, 4, 1);
  rodGeo.rotateZ(Math.PI / 2);
  const rodCount = 110;
  const rods = makeInstanced(rodGeo, 'rustedRebar', rodCount, true, 'rubbleRebarScraps');
  for (let i = 0; i < rodCount; i++) {
    let x = -4.2 + rng() * 7.6;
    let z = -18.0 + rng() * 31.0;
    if (inCarZone(x, z)) x = 0.4 + rng() * 2.2;
    const gy = streetHeight(x, z);
    const sc = 0.5 + rng() * 1.35;
    dummy.position.set(x, gy + 0.045 + rng() * 0.06, z);
    dummy.rotation.set((rng() - 0.5) * 0.30, rng() * Math.PI * 2, (rng() - 0.5) * 0.35);
    dummy.scale.set(sc, 1, 1);
    dummy.updateMatrix();
    rods.setMatrixAt(i, dummy.matrix);
  }
  rods.instanceMatrix.needsUpdate = true;
  root.add(rods);

  // 6. Bent corrugated sheet-metal scraps half-buried in the street rubble (32 instances)
  const tinGeo = new THREE.PlaneGeometry(0.85, 0.55, 8, 2);
  const tPos = tinGeo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < tPos.count; i++) {
    const px = tPos.getX(i);
    tPos.setZ(i, Math.sin(px * 26) * 0.02 + px * px * 0.07);
  }
  tinGeo.rotateX(-Math.PI / 2);
  tinGeo.computeVertexNormals();
  const tinCount = 32;
  const tins = makeInstanced(tinGeo, 'corrugatedTin', tinCount, true, 'rubbleCorrugatedScraps');
  for (let i = 0; i < tinCount; i++) {
    let x = -4.0 + rng() * 7.2;
    let z = -18.0 + rng() * 30.0;
    if (inCarZone(x, z)) x = 0.8 + rng() * 1.8;
    const gy = streetHeight(x, z);
    const sc = 0.65 + rng() * 0.9;
    dummy.position.set(x, gy + 0.05, z);
    dummy.rotation.set((rng() - 0.5) * 0.28, rng() * Math.PI * 2, (rng() - 0.5) * 0.32);
    dummy.scale.set(sc, 1, sc * (0.75 + rng() * 0.5));
    dummy.updateMatrix();
    tins.setMatrixAt(i, dummy.matrix);
  }
  tins.instanceMatrix.needsUpdate = true;
  root.add(tins);

  return root;
}
