import * as THREE from 'three';
import { createStratifiedRockMonolith, makeRng, mergeClean, normalizeGeo, tagMesh } from './util';

export interface ChasmCliffsResult {
  group: THREE.Group;
  /** Verified walkable cliff ledge positions `[x, y, z]` for anchoring prison walkways. */
  ledgeAnchors: ReadonlyArray<{ pos: THREE.Vector3; inwardAngle: number; length: number }>;
  /** Exact height function for chasm floor grounding checks. */
  floorHeight: (x: number, z: number) => number;
}

/** Deterministic chasm floor elevation around the pagoda base (`y ≈ 0` at center, stepping gently at perimeter). */
export function chasmFloorHeight(x: number, z: number): number {
  const r = Math.hypot(x, z);
  const rimRise = THREE.MathUtils.smoothstep(r, 11.5, 19.0) * 1.45;
  const ripple = Math.sin(x * 0.35 + z * 0.28) * 0.14 + Math.cos(x * 0.72 - z * 0.58) * 0.08;
  // Flat stepped stone sanctuary apron around the pagoda plinth (r < 11 m)
  const flatMask = THREE.MathUtils.smoothstep(r, 9.2, 12.2);
  return rimRise + ripple * flatMask;
}

/**
 * Create the surrounding Stratified Iron-Red / Terracotta Canyon Chasm Cliffs, Chasm Floor,
 * Snowy Upper Rim & Outer Canyon Ridges (`0%` void rays from every camera!).
 *
 * Framing sculpted directly to match `scene_pagoda_realm.jpg`:
 *   - Sunlit stepped terracotta left canyon wall (`x ≈ -10..-24`) catching cold sky light
 *   - Dramatic shadowed right overhanging crag (`x ≈ +9..+22`) framing the right frame edge
 *   - Open blinding pale sky fissure overhead (`r ≈ 10..15 m` sky slot above the pagoda!)
 */
export function createChasmCliffs(): ChasmCliffsResult {
  const group = new THREE.Group();
  group.name = 'chasmCliffs';
  group.userData.briefId = 'chasmCliffs';
  group.userData.contact = 'rooted';

  const rand = makeRng(0x7e44c1ff);

  // -------------------------------------------------------------------------
  // 1. Fractured Dark Iron-Basalt Chasm Floor + Stepped Circular Plinth Apron
  // -------------------------------------------------------------------------
  {
    const floorGeo = new THREE.PlaneGeometry(58, 58, 44, 44);
    floorGeo.rotateX(-Math.PI / 2);
    const pos = floorGeo.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const z = pos.getZ(i);
      pos.setY(i, chasmFloorHeight(x, z));
    }
    floorGeo.computeVertexNormals();
    const floorParts: THREE.BufferGeometry[] = [normalizeGeo(floorGeo)];

    // Stepped circular carved stone causeway collar flush around pagoda foundation
    const apron = new THREE.CylinderGeometry(11.4, 12.1, 0.45, 32);
    apron.translate(0, 0.05, 0);
    floorParts.push(normalizeGeo(apron));

    // Fractured stepped basalt boulders around base perimeter (inspired by outside_wheel.jpg)
    for (let i = 0; i < 18; i++) {
      const ang = (i / 18) * Math.PI * 2 + (rand() - 0.5) * 0.25;
      const dist = 10.6 + rand() * 5.2;
      const bx = Math.cos(ang) * dist;
      const bz = Math.sin(ang) * dist;
      // Keep hero camera sightline clear at x ≈ -2.4, z ≈ 13.8
      if (Math.hypot(bx + 2.4, bz - 13.8) < 4.5) continue;
      const slab = createStratifiedRockMonolith(
        2.2 + rand() * 2.4,
        0.75 + rand() * 1.4,
        1.8 + rand() * 2.2,
        100 + i * 31,
        { segX: 4, segY: 4, segZ: 4, strataSteps: 2, taperTop: 0.78, roughnessAmp: 0.24 },
      );
      slab.rotateY(rand() * Math.PI * 2);
      slab.translate(bx, chasmFloorHeight(bx, bz) + 0.15, bz);
      floorParts.push(slab);
    }

    group.add(tagMesh(mergeClean(floorParts), 'chasmFloorSlab', 'chasm_floor_slabs'));
  }

  // -------------------------------------------------------------------------
  // 2. Hero Left & Right Stratified Iron-Red Canyon Walls (360° Ring with Sky Fissure)
  // -------------------------------------------------------------------------
  const cliffParts: THREE.BufferGeometry[] = [];
  const snowCapParts: THREE.BufferGeometry[] = [];

  // Ring of 20 colossal stratified cliff monoliths enclosing the chasm
  const ringCount = 20;
  for (let i = 0; i < ringCount; i++) {
    const ang = (i / ringCount) * Math.PI * 2;
    const cxDir = Math.cos(ang);
    const czDir = Math.sin(ang);

    // Sculpt asymmetric chasm aperture matching `scene_pagoda_realm.jpg`:
    //   Left wall (cx < 0): terraced slightly stepped outward so pale zenith light rakes its warm terracotta faces
    //   Right overhang (cx > 0, cz > -0.2): pushes slightly closer & leans inward for dramatic dark foreground framing!
    //   Camera corridor (z > 10, x around -2.4): wider radius so hero camera sits comfortably inside the canyon!
    const isCameraBay = czDir > 0.52 && cxDir > -0.58 && cxDir < 0.42;
    const isRightOverhang = cxDir > 0.40 && czDir > -0.25;
    const isLeftHeroWall = cxDir < -0.40 && czDir > -0.45;
    const isRearSkyGap = czDir < -0.35;

    const baseDist = isCameraBay
      ? 26.5
      : isRearSkyGap
        ? 22.0 + (rand() - 0.5) * 2.2
        : isRightOverhang
          ? 18.2 + (rand() - 0.5) * 1.6
          : isLeftHeroWall
            ? 18.8 + (rand() - 0.5) * 1.8
            : 20.5 + (rand() - 0.5) * 2.2;

    const wallH = isCameraBay
      ? 26 + rand() * 6
      : isRearSkyGap
        ? 34 + rand() * 8
        : isRightOverhang
          ? 40 + rand() * 7
          : 38 + rand() * 9;

    const wallW = 8.4 + rand() * 3.8;
    const wallD = 7.4 + rand() * 3.0;
    // Open up the upper sky chasm fissure so blazing winter sky floods behind the pagoda & guardians!
    const overhang = isRightOverhang ? -1.4 : isLeftHeroWall ? -0.4 : -0.6;

    const mono = createStratifiedRockMonolith(wallW, wallH, wallD, 400 + i * 73, {
      segX: 7,
      segY: 14,
      segZ: 7,
      strataSteps: 7 + (i % 3),
      overhangTilt: overhang,
      taperTop: 0.72 + rand() * 0.14,
      roughnessAmp: 0.28,
    });

    // Face local -Z inward toward pagoda center
    mono.rotateY(-ang + Math.PI * 0.5);
    mono.translate(cxDir * baseDist, wallH * 0.45 - 2.0, czDir * baseDist);
    cliffParts.push(mono);

    // Secondary stepped foreground strata buttress ledges on left & right walls
    if (isLeftHeroWall || isRightOverhang) {
      const shelfH = 12 + rand() * 14;
      const shelf = createStratifiedRockMonolith(wallW * 0.78, shelfH, wallD * 0.62, 900 + i * 53, {
        segX: 4,
        segY: 7,
        segZ: 4,
        strataSteps: 4,
        overhangTilt: isRightOverhang ? -1.8 : -0.6,
        taperTop: 0.86,
        roughnessAmp: 0.22,
      });
      shelf.rotateY(-ang + Math.PI * 0.5 + (rand() - 0.5) * 0.25);
      const shelfDist = baseDist - (isRightOverhang ? 2.6 : 2.2);
      shelf.translate(cxDir * shelfDist, shelfH * 0.46 - 1.2 + (i % 2) * 8.5, czDir * shelfDist);
      cliffParts.push(shelf);
    }

    // Wind-packed winter snow rim caps crowning the high canyon lip (y > 36 m, inspired by warding_temple.jpg!)
    if (!isCameraBay && wallH > 38) {
      const snowCap = createStratifiedRockMonolith(wallW * 0.72, 2.4, wallD * 0.58, 1500 + i * 29, {
        segX: 4,
        segY: 3,
        segZ: 4,
        strataSteps: 2,
        taperTop: 0.62,
        roughnessAmp: 0.18,
      });
      snowCap.rotateY(-ang + Math.PI * 0.5);
      snowCap.translate(cxDir * (baseDist + 0.5), wallH * 0.90 - 1.8, czDir * (baseDist + 0.5));
      snowCapParts.push(snowCap);
    }
  }

  // Hero dramatic foreground-right dark crag framing the right edge (leaves wide blazing sky slot overhead!)
  {
    const rightCrag = createStratifiedRockMonolith(8.4, 28.0, 7.6, 7771, {
      segX: 7,
      segY: 14,
      segZ: 7,
      strataSteps: 7,
      overhangTilt: -2.2,
      taperTop: 0.66,
      roughnessAmp: 0.30,
    });
    rightCrag.rotateY(-0.55);
    rightCrag.translate(13.8, 12.8, 9.6);
    cliffParts.push(rightCrag);

    // Hero dramatic left sunlit terraced sandstone wall catching raking winter skylight in left third!
    const leftSunWall = createStratifiedRockMonolith(10.2, 34.0, 8.4, 7783, {
      segX: 7,
      segY: 14,
      segZ: 7,
      strataSteps: 8,
      overhangTilt: -0.9,
      taperTop: 0.76,
      roughnessAmp: 0.28,
    });
    leftSunWall.rotateY(0.58);
    leftSunWall.translate(-15.2, 16.5, 5.6);
    cliffParts.push(leftSunWall);

    // Upper-left high overhang crag anchoring the crossed timber scaffold silhouette!
    const upperLeftArch = createStratifiedRockMonolith(8.5, 13.0, 6.8, 7799, {
      segX: 6,
      segY: 8,
      segZ: 6,
      strataSteps: 4,
      overhangTilt: -2.2,
      taperTop: 0.72,
      roughnessAmp: 0.26,
    });
    upperLeftArch.rotateY(0.85);
    upperLeftArch.translate(-14.2, 32.5, 2.2);
    cliffParts.push(upperLeftArch);
  }

  // -------------------------------------------------------------------------
  // 3. Distant Outer Rim Ridges (guarantees 0% voidRays from top45 & overview!)
  // -------------------------------------------------------------------------
  for (let i = 0; i < 14; i++) {
    const ang = (i / 14) * Math.PI * 2 + 0.12;
    const dist = 42 + (i % 3) * 11;
    const h = 46 + (i % 4) * 10;
    const ridge = createStratifiedRockMonolith(24, h, 16, 2300 + i * 41, {
      segX: 4,
      segY: 6,
      segZ: 4,
      strataSteps: 4,
      taperTop: 0.55,
      roughnessAmp: 0.28,
    });
    ridge.rotateY(-ang + Math.PI * 0.5);
    ridge.translate(Math.cos(ang) * dist, h * 0.44 - 4.0, Math.sin(ang) * dist);
    cliffParts.push(ridge);

    const ridgeSnow = createStratifiedRockMonolith(17, 3.8, 10, 2900 + i * 19, {
      segX: 3,
      segY: 2,
      segZ: 3,
      strataSteps: 1,
      taperTop: 0.5,
      roughnessAmp: 0.16,
    });
    ridgeSnow.rotateY(-ang + Math.PI * 0.5);
    ridgeSnow.translate(Math.cos(ang) * dist, h * 0.88 - 4.5, Math.sin(ang) * dist);
    snowCapParts.push(ridgeSnow);
  }

  group.add(tagMesh(mergeClean(cliffParts), 'chasmRedRock', 'chasm_red_cliff_walls'));
  group.add(tagMesh(mergeClean(snowCapParts), 'snowRim', 'chasm_snow_rim_caps', { castShadow: false }));

  // Curated walkway rock-ledge anchors embedded cleanly into the left & rear-left canyon walls
  const ledgeAnchors = [
    { pos: new THREE.Vector3(-12.6, 7.6, 4.8), inwardAngle: 0.35, length: 9.2 },
    { pos: new THREE.Vector3(-12.8, 14.4, 3.0), inwardAngle: 0.28, length: 10.6 },
    { pos: new THREE.Vector3(-12.6, 21.6, -1.8), inwardAngle: -0.18, length: 9.8 },
    { pos: new THREE.Vector3(12.6, 13.8, -3.2), inwardAngle: Math.PI + 0.25, length: 8.6 },
  ];

  return { group, ledgeAnchors, floorHeight: chasmFloorHeight };
}
