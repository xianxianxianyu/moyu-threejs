import * as THREE from 'three';
import {
  buildWeatheredBlock,
  clamp,
  fbm3,
  makeRoleMesh,
  mergeGeos,
  noise3,
  normalizeGeometry,
  sculptDisplace,
  smoothstep,
  tagAsset,
  xform,
} from './util';

/**
 * Analytic ground/basin surface height `groundSurface(x, z)` for Scene 008.
 */
export function groundSurface(x: number, z: number): number {
  if (x > -11.5 && x < 12.2 && z > -5.5 && z < 16.5) {
    return 0.0;
  }
  if (Math.abs(x) >= 2.6 && Math.abs(x) <= 11.8 && z >= -9.8 && z <= -5.6) {
    return 0.92;
  }
  const dOutcrop = Math.hypot((x - 9.8) / 4.2, (z + 12.8) / 3.8);
  if (dOutcrop < 1.25) {
    return Math.max(0.0, 3.65 * (1 - smoothstep(0.62, 1.25, dOutcrop)));
  }
  const dLeftBank = Math.hypot((x + 12.0) / 5.5, (z + 8.0) / 5.2);
  if (dLeftBank < 1.35) {
    return 0.85 + 2.4 * smoothstep(0.2, 1.2, -(x + 9.5) / 7.5);
  }
  const r = Math.hypot(x * 0.85, (z - 1.5) * 0.82);
  const rim = smoothstep(14.0, 48.0, r) * 20.0;
  return Math.max(-0.35, rim + fbm3(x * 0.05, 0, z * 0.05, 2) * 1.4);
}

/**
 * Build an organic sculpted stratified sandstone canyon crag/butte (from a radial tapered cylinder,
 * NEVER a flat-walled box!) with horizontal sedimentary shelf overhangs, vertical wind-carved gullies,
 * and jagged eroded mesa crests — looks authentically geological from BOTH `hero` AND `top45`!
 */
function buildStratifiedCrag(
  rx: number,
  h: number,
  rz: number,
  seedVal: number,
  taperTop = 0.62,
  segR = 28,
  segH = 18,
): THREE.BufferGeometry {
  const g = new THREE.CylinderGeometry(1, 1, h, segR, segH, false);
  const hh = h * 0.5;
  sculptDisplace(g, (v) => {
    const yn = clamp((v.y + hh) / h, 0, 1);
    const ang = Math.atan2(v.z, v.x);
    const rOrig = Math.hypot(v.x, v.z);

    // Organic craggy rock planform (3–5 irregular buttress ribs, zero flat box sides!)
    const rib = 1.0
      + 0.22 * Math.sin(ang * 3.0 + seedVal * 1.7)
      + 0.14 * Math.cos(ang * 5.0 - seedVal * 2.3)
      + 0.08 * Math.sin(ang * 7.0 + seedVal * 0.9);
    const taper = THREE.MathUtils.lerp(1.16, taperTop, Math.pow(yn, 1.05));

    // Stepped horizontal sedimentary sandstone erosion shelves
    const strataStep = Math.sin(v.y * 1.05 + noise3(Math.cos(ang) * 1.8 + seedVal, v.y * 0.18, Math.sin(ang) * 1.8) * 1.9) * 0.085
      + Math.sin(v.y * 2.6 + seedVal) * 0.032;
    const cragNoise = fbm3(v.x * 1.4 + seedVal * 3.1, v.y * 0.12, v.z * 1.4 + seedVal * 1.7, 3) * 0.24;

    const rMul = rOrig * rib * (taper + strataStep + cragNoise);
    v.x = Math.cos(ang) * rMul * rx;
    v.z = Math.sin(ang) * rMul * rz;

    // Jagged rocky crest & terraced top mesa
    if (yn > 0.78) {
      const topT = smoothstep(0.78, 1.0, yn);
      v.y += fbm3(v.x * 0.14 + seedVal * 4.2, 1.5, v.z * 0.14, 3) * (h * 0.16) * topT;
    }
    if (yn < 0.06) v.y -= 1.0;
  });
  return normalizeGeometry(g, (seedVal * 0.31) % 1);
}

export interface CanyonBuild {
  bloodPoolGroup: THREE.Group;
  canyonGroup: THREE.Group;
  pagodasGroup: THREE.Group;
  bloodPoolMesh: THREE.Mesh;
}

/**
 * Full 360° Yellow Wind Ridge Stratified Sandstone Canyon + Sunken Blood Pool Basin + Distant Pagodas.
 */
export function createSandstoneCanyonAndPool(): CanyonBuild {
  // 1. Sunken Blood Pool water plane & submerged dark bed
  const poolGeo = new THREE.PlaneGeometry(44, 38, 1, 1);
  xform(poolGeo, [0, 0.0, 5.5], [-Math.PI / 2, 0, 0]);
  const bloodPoolMesh = makeRoleMesh(normalizeGeometry(poolGeo, 0.1), 'bloodPool', 'bloodPoolSurface', '#220403', {
    castShadow: false,
    receiveShadow: true,
  });

  const floorGeo = new THREE.PlaneGeometry(46, 40, 16, 14);
  sculptDisplace(floorGeo, (v) => {
    v.z += fbm3(v.x * 0.25, v.y * 0.25, 1.2, 2) * 0.06;
  });
  xform(floorGeo, [0, -0.35, 5.5], [-Math.PI / 2, 0, 0]);
  const bloodFloorMesh = makeRoleMesh(normalizeGeometry(floorGeo, 0.2), 'bloodFloor', 'bloodPoolFloor', '#120202', {
    castShadow: false,
    receiveShadow: false,
  });

  const bloodPoolGroup = new THREE.Group();
  bloodPoolGroup.add(bloodPoolMesh);
  bloodPoolGroup.add(bloodFloorMesh);
  tagAsset(bloodPoolGroup, 'bloodPool', 'flush', [38, 0.35, 30]);

  // 2. Organic Sculpted Stratified Sandstone Canyon Cliffs & Outcrops
  const heroCliffGeos: THREE.BufferGeometry[] = [];
  const outcropGeos: THREE.BufferGeometry[] = [];
  const farRidgeGeos: THREE.BufferGeometry[] = [];
  const sandBankGeos: THREE.BufferGeometry[] = [];

  // A. Towering Sheer Left-Rear Canyon Cliff Buttresses rising behind-left of Buddha (steam_1.jpg upper-left!)
  {
    const cliffL1 = buildStratifiedCrag(12.5, 34, 9.5, 1.4, 0.68, 30, 22);
    xform(cliffL1, [-11.5, 15.5, -24.5], [0, 0.25, 0]);
    heroCliffGeos.push(cliffL1);

    const cliffL2 = buildStratifiedCrag(11.0, 29, 9.5, 2.7, 0.64, 26, 18);
    xform(cliffL2, [-23.0, 13.0, -15.0], [0, 0.6, 0]);
    heroCliffGeos.push(cliffL2);

    const cliffCenterLeft = buildStratifiedCrag(8.5, 27, 8.0, 3.3, 0.72, 24, 18);
    xform(cliffCenterLeft, [-3.0, 12.2, -26.5], [0, 0.12, 0]);
    heroCliffGeos.push(cliffCenterLeft);
  }

  // B. Right Stratified Sandstone Outcrop supporting Standing Bodhisattva & Lacy Cliff Tree (steam_1.jpg right!)
  {
    // Lower stratified rock pedestal shelf (`top ~ 3.6 m` at `[8.6, 3.6, -12.6]`)
    const rightShelf = buildStratifiedCrag(5.4, 4.4, 4.8, 5.1, 0.86, 22, 12);
    xform(rightShelf, [9.2, 1.42, -12.8], [0, -0.2, 0]);
    outcropGeos.push(rightShelf);

    // Leveled weathered rock capstone at exact `y = 3.60 m` so Bodhisattva pedestal sits flush
    const capSlab = buildWeatheredBlock(3.1, 0.55, 2.8, 5.8, 0.045);
    xform(capSlab, [8.6, 3.325, -12.6], [0, -0.15, 0]);
    outcropGeos.push(capSlab);

    // Secondary jagged stratified crag directly behind-right of Bodhisattva supporting lacy cliff tree (`y ~ 5.0 m`)
    const treeCrag = buildStratifiedCrag(5.6, 6.8, 4.9, 6.4, 0.76, 22, 14);
    xform(treeCrag, [12.4, 2.25, -13.8], [0, -0.35, 0]);
    outcropGeos.push(treeCrag);

    // Stepped jagged rocky ridge continuing forward along far-right flank of blood pool
    const rightFlank1 = buildStratifiedCrag(7.5, 11.5, 8.5, 7.2, 0.66, 22, 14);
    xform(rightFlank1, [19.8, 4.8, -8.5], [0, -0.25, 0]);
    heroCliffGeos.push(rightFlank1);

    const rightFlank2 = buildStratifiedCrag(8.2, 9.5, 8.8, 7.9, 0.68, 20, 12);
    xform(rightFlank2, [21.5, 3.8, 1.5], [0, -0.15, 0]);
    heroCliffGeos.push(rightFlank2);

    // Tall sandstone crag massif on far upper-right edge framing the bright sunlit desert sky gap!
    const farRightSpire = buildStratifiedCrag(11.5, 25, 9.5, 8.5, 0.54, 24, 18);
    xform(farRightSpire, [25.0, 11.5, -24.5], [0, -0.45, 0]);
    heroCliffGeos.push(farRightSpire);
  }

  // C. Left Rocky Terrace Bank supporting Colossal Gnarled Left Tree & Left Flank
  {
    const leftBank = buildStratifiedCrag(6.8, 3.1, 7.6, 9.3, 0.86, 22, 10);
    xform(leftBank, [-13.4, 0.55, -8.5], [0, 0.18, 0]);
    outcropGeos.push(leftBank);

    const leftOuterCrag = buildStratifiedCrag(9.2, 14.5, 11.0, 10.6, 0.65, 22, 14);
    xform(leftOuterCrag, [-23.0, 6.2, -2.0], [0, 0.22, 0]);
    heroCliffGeos.push(leftOuterCrag);
  }

  // D. 360° Surrounding Canyon Amphitheater Mesas (0% void rays from every angle including top45!)
  const ringSpecs: Array<[number, number, number, number, number, number, number]> = [
    // [x, y, z, rx, h, rz, yaw]
    [-25, 7.2, 13, 11, 17, 11, 0.35],
    [25, 7.2, 12, 11, 17, 11, -0.3],
    [-16, 5.8, 27, 13, 15, 9, 0.15],
    [16, 5.8, 27, 13, 15, 9, -0.15],
    [0, 5.0, 31, 16, 13, 9, 0.0],
    // Distant atmospheric canyon ridges visible through sunlit upper-right-center canyon gap!
    [12, 9.5, -56, 18, 20, 11, -0.18],
    [-19, 16.0, -54, 20, 34, 12, 0.24],
    [36, 14.5, -48, 18, 31, 12, -0.35],
    [-38, 14.0, -34, 16, 30, 14, 0.5],
    [4, 12.5, -84, 38, 25, 14, 0.05],
    [-55, 11.0, 20, 20, 26, 32, 0.2],
    [55, 11.0, 20, 20, 26, 32, -0.2],
    [0, 9.0, 62, 58, 22, 16, 0.0],
  ];
  ringSpecs.forEach(([x, y, z, rx, h, rz, yaw], i) => {
    const m = buildStratifiedCrag(rx, h, rz, 20 + i * 2.9, 0.62, 18, 12);
    xform(m, [x, y, z], [0, yaw, 0]);
    farRidgeGeos.push(m);
  });

  // E. Wide desert floor skirt (`y = -0.45`, radius 150 m) — hard 0% void guarantee
  {
    const floorSkirt = new THREE.CircleGeometry(150, 32);
    xform(floorSkirt, [0, -0.45, -10], [-Math.PI / 2, 0, 0]);
    farRidgeGeos.push(normalizeGeometry(floorSkirt, 0.99));
  }

  // F. Windblown Ochre Desert Sand Drifts piled against parapet corners, stair base & rocky terraces
  const sandDriftSpecs: Array<[number, number, number, number, number, number]> = [
    [-8.6, 0.94, -7.8, 3.8, 0.55, 3.0],
    [7.4, 0.94, -8.3, 4.1, 0.58, 3.2],
    [-3.1, 0.93, -6.55, 1.45, 0.2, 1.05],
    [3.2, 0.93, -6.45, 1.5, 0.22, 1.1],
    [10.2, 3.62, -11.4, 3.0, 0.48, 2.2],
    [-11.8, 1.35, -5.8, 3.6, 0.52, 3.0],
  ];
  sandDriftSpecs.forEach(([x, y, z, sx, sy, sz], i) => {
    const mound = new THREE.SphereGeometry(1, 14, 10);
    sculptDisplace(mound, (v) => {
      v.x *= sx;
      v.y *= sy;
      v.z *= sz;
      if (v.y < 0) v.y *= 0.2;
      v.y += fbm3(v.x * 1.1 + i * 4, 0.5, v.z * 1.1, 2) * (sy * 0.25);
    });
    xform(mound, [x, y, z]);
    sandBankGeos.push(normalizeGeometry(mound, (i * 0.19) % 1));
  });

  const canyonGroup = new THREE.Group();
  canyonGroup.add(makeRoleMesh(mergeGeos(heroCliffGeos), 'sandstoneCliff', 'sandstoneHeroCliffs', '#7a5f42'));
  canyonGroup.add(makeRoleMesh(mergeGeos(outcropGeos), 'sandstoneOutcrop', 'sandstoneOutcrops', '#6e553b'));
  canyonGroup.add(makeRoleMesh(mergeGeos(farRidgeGeos), 'sandstoneFar', 'sandstoneFarRidges', '#876c4e', { castShadow: false }));
  canyonGroup.add(makeRoleMesh(mergeGeos(sandBankGeos), 'desertSand', 'ochreSandDrifts', '#99794f'));
  tagAsset(canyonGroup, 'sandstoneCanyon', 'rooted', [180, 42, 180]);

  // 3. Distant Crouching Tiger Temple Pagoda Silhouettes (`temple_wide.jpg`)
  const pagodaGeos: THREE.BufferGeometry[] = [];
  const buildPagoda = (cx: number, cy: number, cz: number, tiers: number, scale: number) => {
    const base = new THREE.CylinderGeometry(1.7 * scale, 2.1 * scale, 3.2 * scale, 8);
    xform(base, [cx, cy + 1.6 * scale, cz]);
    pagodaGeos.push(normalizeGeometry(base, 0.3));

    let curY = cy + 3.0 * scale;
    for (let t = 0; t < tiers; t++) {
      const k = 1 - (t / tiers) * 0.52;
      const coreH = 1.45 * scale * (1 - t * 0.03);
      const core = new THREE.CylinderGeometry(1.15 * scale * k, 1.3 * scale * k, coreH, 8);
      xform(core, [cx, curY + coreH * 0.5, cz]);
      pagodaGeos.push(normalizeGeometry(core, (t * 0.13) % 1));

      const eave = new THREE.ConeGeometry(2.15 * scale * k, 0.68 * scale * k, 8);
      xform(eave, [cx, curY + coreH + 0.18 * scale * k, cz]);
      pagodaGeos.push(normalizeGeometry(eave, (t * 0.17) % 1));

      curY += coreH + 0.25 * scale * k;
    }
    const spire = new THREE.ConeGeometry(0.22 * scale, 2.6 * scale, 6);
    xform(spire, [cx, curY + 1.3 * scale, cz]);
    pagodaGeos.push(normalizeGeometry(spire, 0.8));
  };

  buildPagoda(10.5, 13.0, -56.0, 9, 0.72);
  buildPagoda(16.2, 14.5, -62.0, 7, 0.54);

  const pagodasGroup = new THREE.Group();
  pagodasGroup.add(
    makeRoleMesh(mergeGeos(pagodaGeos), 'sandstoneFar', 'distantTemplePagodasMesh', '#705841', {
      castShadow: false,
      receiveShadow: false,
    }),
  );
  tagAsset(pagodasGroup, 'distantPagodas', 'rooted', [18.0, 24.0, 14.0]);

  return { bloodPoolGroup, canyonGroup, pagodasGroup, bloodPoolMesh };
}
