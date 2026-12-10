import * as THREE from 'three/webgpu';
import { Parts, M, mulberry32, stampAsset } from './kit';
import type { MaterialLibrary, Slot } from './materials';

export interface DistantCoastlineOptions {
  id: string;
  center: [number, number, number];
  arcRadius: number;
  peakHeight: number;
  villageCount: number;
}

/** Unit pitched gable roof prism (width=1 along X, height=1 along Y [0..1], depth=1 along Z). */
function makeUnitGableRoof(): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(-0.5, 0);
  shape.lineTo(0.5, 0);
  shape.lineTo(0, 1);
  shape.closePath();
  const geo = new THREE.ExtrudeGeometry(shape, { depth: 1, bevelEnabled: false, steps: 1 });
  geo.translate(0, 0, -0.5);
  geo.computeVertexNormals();
  return geo;
}

/** Unit sculpted organic coastal tree-grove canopy cluster (irregular multi-lobed botanical silhouette). */
function makeCanopyUnitGeo(seed: number): THREE.BufferGeometry {
  const geo = new THREE.IcosahedronGeometry(1, 2);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const vx = pos.getX(i);
    const vy = pos.getY(i);
    const vz = pos.getZ(i);
    const lobe =
      1.0 +
      0.22 * Math.sin(vx * 3.1 + seed) * Math.cos(vz * 2.7 - seed * 0.7) +
      0.14 * Math.cos(vy * 3.8 + vx * 2.2 + seed * 1.3);
    // Slightly flatten bottom so tree groves seat softly into the hillside
    const yScale = vy < 0 ? 0.55 : 0.82;
    pos.setXYZ(i, vx * lobe, vy * yScale * lobe, vz * lobe);
  }
  geo.computeVertexNormals();
  return geo;
}

/** Helper to create a clean InstancedMesh with exact bounds for lossless StaticMergeProxy parity. */
function makeInstancedBatch(
  name: string,
  geo: THREE.BufferGeometry,
  mat: THREE.Material,
  matrices: THREE.Matrix4[],
  receiveShadow = true,
): THREE.InstancedMesh | null {
  if (matrices.length === 0) return null;
  const inst = new THREE.InstancedMesh(geo, mat, matrices.length);
  inst.name = name;
  inst.castShadow = false;
  inst.receiveShadow = receiveShadow;
  for (let i = 0; i < matrices.length; i++) {
    inst.setMatrixAt(i, matrices[i]);
  }
  inst.instanceMatrix.needsUpdate = true;
  inst.computeBoundingBox();
  inst.computeBoundingSphere();
  return inst;
}

/**
 * Curving distant Makoto Shinkai coastal bay headland & dense hillside village:
 * - Sculpted multi-ridge headland terrain curving gracefully to the far left horizon (0% void rays)
 * - Continuous sunlit waterfront harbor quay & breakwater promenade along the bay shoreline
 * - 108+ tightly seated, varied-scale coastal hillside houses & low apartment blocks with
 *   pitched gable/flat roofs, warm sunlit cream/apricot facades, terracotta/slate roofs & crisp
 *   horizontal window ribbon strips — cleanly instanced for minimal draw-call cost
 * - Dense layered coastal forest belts hugging the ridge crest & weaving between hillside house tiers.
 */
export function createDistantCoastline(
  lib: MaterialLibrary,
  opts: DistantCoastlineOptions,
): THREE.Group {
  const root = new THREE.Group();
  root.name = opts.id;
  const p = new Parts();
  const rand = mulberry32(6006);

  const [cx, , cz] = opts.center;
  const R = opts.arcRadius;

  // Sweep headland cleanly from behind right buildings across the visible curving bay to the far left horizon
  const sampleHeadland = (t: number, radialOffset: number) => {
    const ang = -0.20 * Math.PI + t * 1.02 * Math.PI;
    const r = R + radialOffset;
    const x = cx + Math.cos(ang) * r;
    const z = cz - Math.sin(ang) * r * 0.56;

    const tc = THREE.MathUtils.clamp(t, 0, 1);
    const arcEnv = Math.pow(Math.sin(tc * Math.PI), 0.62);
    const u = THREE.MathUtils.clamp((radialOffset + 22) / 78, 0, 1);
    const crossEnv = Math.sin(u * Math.PI);

    // Sculpted coastal ridge profile: gentle terraced lower slope for village + taller organic backdrop ridge
    const undul =
      1.0 +
      0.16 * Math.sin(tc * 13.0 + 0.5) +
      0.12 * Math.cos(tc * 23.0 + u * 4.2) +
      0.07 * Math.sin(tc * 37.0 - u * 6.0);
    // Subtle terraced benching on the lower village slope (u in [0.06..0.38])
    const terraceShelf = u > 0.04 && u < 0.42 ? -0.35 * Math.sin(u * Math.PI * 10) : 0;
    const backRidgeBoost = u > 0.36 ? 1.0 + 0.24 * Math.sin(((u - 0.36) / 0.64) * Math.PI) : 1.0;

    const y = -1.6 + opts.peakHeight * arcEnv * Math.pow(crossEnv, 0.82) * undul * backRidgeBoost + terraceShelf * arcEnv;
    return { x, y, z, ang };
  };

  // 1. Continuous high-resolution curving coastal hillside terrain mesh
  const segU = 72;
  const segV = 24;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  for (let j = 0; j <= segV; j++) {
    const v = j / segV;
    const radOff = -22 + v * 78;
    for (let i = 0; i <= segU; i++) {
      const u = i / segU;
      const pt = sampleHeadland(u, radOff);
      positions.push(pt.x, pt.y, pt.z);
      uvs.push(u, v);
    }
  }
  for (let j = 0; j < segV; j++) {
    for (let i = 0; i < segU; i++) {
      const a = j * (segU + 1) + i;
      const b = a + 1;
      const c = a + (segU + 1);
      const d = c + 1;
      indices.push(a, c, b, b, c, d);
    }
  }
  const ridgeGeo = new THREE.BufferGeometry();
  ridgeGeo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  ridgeGeo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  ridgeGeo.setIndex(indices);
  ridgeGeo.computeVertexNormals();
  p.geo('headland_hill', ridgeGeo);

  // 2. Crisp continuous sunlit waterfront harbor quay / coastal seawall promenade along the bay shoreline
  const quayCount = 28;
  for (let i = 0; i < quayCount; i++) {
    const t = 0.22 + (i / (quayCount - 1)) * 0.72;
    const pt = sampleHeadland(t, -20.8);
    const nextPt = sampleHeadland(Math.min(0.99, t + 0.026), -20.8);
    const tangentAng = Math.atan2(nextPt.x - pt.x, nextPt.z - pt.z);
    const segLen = Math.hypot(nextPt.x - pt.x, nextPt.z - pt.z) * 0.58 + 1.4;
    const quayMat = M(pt.x, 0, pt.z, 0, tangentAng, 0);
    // Lower sea-edge concrete wall + crisp bright sunlit promenade cap
    p.bx('seawall_concrete', -1.8, 1.8, -0.7, 0.95, -segLen, segLen, 0.04, quayMat);
    p.bx('headland_village', -1.95, 1.95, 0.95, 1.42, -segLen, segLen, 0.04, quayMat);
  }

  // Build static terrain + quay shell first
  const terrainBuilt = p.build(lib, `${opts.id}:terrain`);
  terrainBuilt.traverse((c) => {
    if ((c as THREE.Mesh).isMesh) {
      c.castShadow = false;
      c.receiveShadow = true;
    }
  });
  root.add(terrainBuilt);

  // 3. Instanced dense terraced coastal hillside town (108+ tightly seated varied coastal buildings!)
  const wallBins: Record<'headland_village' | 'plaster_cream' | 'plaster_apricot', THREE.Matrix4[]> = {
    headland_village: [],
    plaster_cream: [],
    plaster_apricot: [],
  };
  const gableRoofBins: Record<'plaster_terracotta' | 'awning_slate', THREE.Matrix4[]> = {
    plaster_terracotta: [],
    awning_slate: [],
  };
  const flatCapMatrices: THREE.Matrix4[] = [];
  const windowBandMatrices: THREE.Matrix4[] = [];

  const totalHouses = Math.max(opts.villageCount * 3, 108);
  const wallKeys = ['headland_village', 'plaster_cream', 'plaster_apricot', 'headland_village'] as const;
  const roofKeys = ['plaster_terracotta', 'awning_slate', 'plaster_terracotta'] as const;

  // Neighborhood cluster centers weighted strongly across the visible curving bay (t in [0.54..0.94])
  // plus continuation across the mid-bay (t in [0.24..0.54]) for top45 coverage
  const bayClusters = [
    0.30, 0.42, 0.52,
    0.58, 0.63, 0.68, 0.72, 0.76, 0.80, 0.84, 0.88, 0.92,
  ];

  const dummy = new THREE.Object3D();

  for (let v = 0; v < totalHouses; v++) {
    const anchor = bayClusters[v % bayClusters.length];
    const spread = anchor >= 0.55 ? 0.042 : 0.065;
    const t = THREE.MathUtils.clamp(anchor + (rand() - 0.5) * spread, 0.22, 0.945);

    // 5 tight stepped hillside tiers ascending gently from harbor quay into coastal foothills
    const tier = v % 5;
    const radOff = -18.2 + tier * 4.3 + (rand() - 0.5) * 1.6;
    const pt = sampleHeadland(t, radOff);
    if (pt.y < 0.75) continue;

    // Face seaward toward the bay center
    const nextPt = sampleHeadland(Math.min(0.99, t + 0.015), radOff);
    const shoreYaw = Math.atan2(nextPt.x - pt.x, nextPt.z - pt.z) - Math.PI / 2;
    const rotY = shoreYaw + (rand() - 0.5) * 0.24;

    // Mix of low-rise coastal apartment blocks (wider horizontal silhouettes) & snug hillside pitched-roof villas
    const isApartment = v % 3 === 0 || (tier === 0 && v % 2 === 0);
    const w = isApartment ? 6.2 + rand() * 4.4 : 3.6 + rand() * 2.8;
    const h = isApartment ? 3.2 + rand() * 2.3 : 2.3 + rand() * 1.7;
    const d = isApartment ? 3.6 + rand() * 1.8 : 2.9 + rand() * 1.7;

    // Seat building deeply (-1.35 m) into the hillside slope so zero corners ever float!
    const embed = 1.35;
    const bodyH = h + embed;
    const baseY = pt.y - embed;

    // House facade body (unit cube scaled by [w, bodyH, d])
    dummy.position.set(pt.x, baseY + bodyH * 0.5, pt.z);
    dummy.rotation.set(0, rotY, 0);
    dummy.scale.set(w, bodyH, d);
    dummy.updateMatrix();
    const wSlot = wallKeys[(v + tier) % wallKeys.length];
    wallBins[wSlot].push(dummy.matrix.clone());

    // Roof silhouette: pitched gable roofs on ~66% of houses, crisp flat coastal terrace parapet on ~34%
    const topY = baseY + bodyH;
    if (!isApartment || v % 6 === 0) {
      const roofH = 1.15 + rand() * 0.95;
      dummy.position.set(pt.x, topY - 0.05, pt.z);
      dummy.rotation.set(0, rotY + (v % 4 === 0 ? Math.PI / 2 : 0), 0);
      const rw = v % 4 === 0 ? d + 0.56 : w + 0.56;
      const rd = v % 4 === 0 ? w + 0.56 : d + 0.56;
      dummy.scale.set(rw, roofH, rd);
      dummy.updateMatrix();
      const rSlot = roofKeys[(v + tier * 2) % roofKeys.length];
      gableRoofBins[rSlot].push(dummy.matrix.clone());
    } else {
      dummy.position.set(pt.x, topY + 0.18, pt.z);
      dummy.rotation.set(0, rotY, 0);
      dummy.scale.set(w + 0.38, 0.38, d + 0.38);
      dummy.updateMatrix();
      flatCapMatrices.push(dummy.matrix.clone());
    }

    // Crisp dark horizontal window ribbon strip along the bay-facing (+Z local) facade (1 or 2 stories!)
    const stories = isApartment && h > 3.6 ? 2 : 1;
    const fwdX = Math.sin(rotY);
    const fwdZ = Math.cos(rotY);
    for (let st = 0; st < stories; st++) {
      const wy = topY - 0.72 - st * 1.55;
      if (wy < pt.y + 0.40) continue;
      dummy.position.set(pt.x + fwdX * (d * 0.5 + 0.06), wy, pt.z + fwdZ * (d * 0.5 + 0.06));
      dummy.rotation.set(0, rotY, 0);
      dummy.scale.set(w * 0.76, 0.62, 0.16);
      dummy.updateMatrix();
      windowBandMatrices.push(dummy.matrix.clone());
    }
  }

  // Emit compact instanced batches for the hillside village
  const unitBox = new THREE.BoxGeometry(1, 1, 1);
  const unitGable = makeUnitGableRoof();

  for (const [slot, mats] of Object.entries(wallBins) as Array<[Slot, THREE.Matrix4[]]>) {
    const batch = makeInstancedBatch(`${opts.id}:houses_${slot}`, unitBox, lib.get(slot), mats, true);
    if (batch) root.add(batch);
  }
  for (const [slot, mats] of Object.entries(gableRoofBins) as Array<[Slot, THREE.Matrix4[]]>) {
    const batch = makeInstancedBatch(`${opts.id}:roofs_${slot}`, unitGable, lib.get(slot), mats, true);
    if (batch) root.add(batch);
  }
  const capBatch = makeInstancedBatch(`${opts.id}:roof_caps`, unitBox, lib.get('terrace_concrete'), flatCapMatrices, true);
  if (capBatch) root.add(capBatch);
  const winBatch = makeInstancedBatch(`${opts.id}:house_windows`, unitBox, lib.get('window_frame'), windowBandMatrices, false);
  if (winBatch) root.add(winBatch);

  // 4. Dense layered coastal forest belts seated deeply into the ridge crest & weaving between hillside house tiers!
  const forestHillMats: THREE.Matrix4[] = [];
  const forestEmeraldMats: THREE.Matrix4[] = [];
  const forestSunlitMats: THREE.Matrix4[] = [];

  const totalGroves = 164;
  for (let i = 0; i < totalGroves; i++) {
    const band = i % 4;
    // Band 0: weaving between lower/mid house tiers; Band 1: upper village green fringe;
    // Band 2 & 3: lush dense forest crest wrapping the coastal headland mountain ridge!
    const t =
      band <= 1
        ? 0.24 + (i / (totalGroves - 1)) * 0.70 + (rand() - 0.5) * 0.025
        : 0.10 + (i / (totalGroves - 1)) * 0.84 + (rand() - 0.5) * 0.02;
    const radOff =
      band === 0
        ? -14.0 + rand() * 12.5
        : band === 1
          ? 1.5 + rand() * 8.5
          : band === 2
            ? 10.0 + rand() * 12.0
            : 21.0 + rand() * 14.0;

    const pt = sampleHeadland(THREE.MathUtils.clamp(t, 0.06, 0.95), radOff);
    if (pt.y < 1.6) continue;

    // Compact mounded botanical tree-grove proportions (no wide flat hovering discs!)
    const isInterHouseGrove = band === 0;
    const sx = isInterHouseGrove ? 2.4 + rand() * 2.1 : 3.4 + rand() * 3.4;
    const sy = isInterHouseGrove ? 1.8 + rand() * 1.3 : 2.6 + rand() * 2.2;
    const sz = isInterHouseGrove ? 2.4 + rand() * 2.0 : 3.2 + rand() * 3.2;

    // Seat canopy deeply INTO the terrain slope (-sy * 0.32) so zero canopies ever float above the ridge!
    dummy.position.set(pt.x, pt.y - sy * 0.32, pt.z);
    dummy.rotation.set((rand() - 0.5) * 0.12, rand() * Math.PI * 2, (rand() - 0.5) * 0.12);
    dummy.scale.set(sx, sy, sz);
    dummy.updateMatrix();

    if (band === 3 || (band === 2 && i % 3 === 0)) {
      forestHillMats.push(dummy.matrix.clone());
    } else if (band === 0 && i % 4 === 0) {
      forestSunlitMats.push(dummy.matrix.clone());
    } else {
      forestEmeraldMats.push(dummy.matrix.clone());
    }
  }

  const canopyA = makeCanopyUnitGeo(1.7);
  const canopyB = makeCanopyUnitGeo(4.3);
  const canopyC = makeCanopyUnitGeo(7.9);

  const hillForest = makeInstancedBatch(`${opts.id}:forest_ridge`, canopyA, lib.get('headland_hill'), forestHillMats, true);
  if (hillForest) root.add(hillForest);
  const emeraldForest = makeInstancedBatch(`${opts.id}:forest_emerald`, canopyB, lib.get('foliage_emerald'), forestEmeraldMats, true);
  if (emeraldForest) root.add(emeraldForest);
  const sunlitForest = makeInstancedBatch(`${opts.id}:forest_sunlit`, canopyC, lib.get('foliage_sunlit'), forestSunlitMats, true);
  if (sunlitForest) root.add(sunlitForest);

  stampAsset(root, 'anime6r/distantCoastline', '1.0.0');
  return root;
}
