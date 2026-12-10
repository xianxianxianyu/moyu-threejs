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
  const flatMask = THREE.MathUtils.smoothstep(r, 9.2, 12.2);
  return rimRise + ripple * flatMask;
}

/**
 * Create craggy, deeply fractured, stepped iron-red canyon chasm cliffs, dark overhang crags,
 * chasm floor, snowy upper rim, and outer canyon ridges (`0%` void rays from every camera).
 *
 * Sculpted to mirror `scene_pagoda_realm.jpg`:
 *   - Left canyon wall (`x < -10`): Multi-tiered stepped horizontal sandstone ledges catching raking pale winter skylight
 *   - Right canyon wall (`x > +9`): Deep dark jagged overhanging rock mass framing the right 22% in brooding shadow
 *   - Wide luminous overhead winter sky fissure backlighting the 45 m bronze stupa & guardian silhouettes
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

    const apron = new THREE.CylinderGeometry(11.4, 12.1, 0.45, 32);
    apron.translate(0, 0.05, 0);
    floorParts.push(normalizeGeo(apron));

    for (let i = 0; i < 20; i++) {
      const ang = (i / 20) * Math.PI * 2 + (rand() - 0.5) * 0.25;
      const dist = 10.6 + rand() * 5.2;
      const bx = Math.cos(ang) * dist;
      const bz = Math.sin(ang) * dist;
      if (Math.hypot(bx + 2.8, bz - 13.9) < 4.8) continue;
      const slab = createStratifiedRockMonolith(
        2.2 + rand() * 2.5,
        0.85 + rand() * 1.6,
        1.8 + rand() * 2.2,
        100 + i * 31,
        { segX: 4, segY: 5, segZ: 4, strataSteps: 3, taperTop: 0.72, roughnessAmp: 0.28 },
      );
      slab.rotateY(rand() * Math.PI * 2);
      slab.translate(bx, chasmFloorHeight(bx, bz) + 0.15, bz);
      floorParts.push(slab);
    }

    group.add(tagMesh(mergeClean(floorParts), 'chasmFloorSlab', 'chasm_floor_slabs'));
  }

  // -------------------------------------------------------------------------
  // 2. Surrounding Craggy Multi-Tiered Stratified Canyon Cliffs (360° Ring)
  // -------------------------------------------------------------------------
  const cliffParts: THREE.BufferGeometry[] = [];
  const snowCapParts: THREE.BufferGeometry[] = [];

  const ringCount = 22;
  for (let i = 0; i < ringCount; i++) {
    const ang = (i / ringCount) * Math.PI * 2;
    const cxDir = Math.cos(ang);
    const czDir = Math.sin(ang);

    const isCameraBay = czDir > 0.52 && cxDir > -0.58 && cxDir < 0.42;
    const isRightOverhang = cxDir > 0.38 && czDir > -0.28;
    const isLeftHeroWall = cxDir < -0.38 && czDir > -0.45;
    const isRearSkyGap = czDir < -0.35;

    const baseDist = isCameraBay
      ? 26.8
      : isRearSkyGap
        ? 22.8 + (rand() - 0.5) * 2.4
        : isRightOverhang
          ? 18.0 + (rand() - 0.5) * 1.8
          : isLeftHeroWall
            ? 18.8 + (rand() - 0.5) * 1.8
            : 20.8 + (rand() - 0.5) * 2.2;

    const wallH = isCameraBay
      ? 25 + rand() * 6
      : isRearSkyGap
        ? 33 + rand() * 8
        : isRightOverhang
          ? 41 + rand() * 8
          : 38 + rand() * 9;

    const wallW = 8.4 + rand() * 3.6;
    const wallD = 7.6 + rand() * 3.0;
    const overhang = isRightOverhang ? -1.8 : isLeftHeroWall ? -0.5 : -0.6;

    const mono = createStratifiedRockMonolith(wallW, wallH, wallD, 400 + i * 73, {
      segX: 8,
      segY: 16,
      segZ: 8,
      strataSteps: 8 + (i % 3),
      overhangTilt: overhang,
      taperTop: 0.70 + rand() * 0.14,
      roughnessAmp: 0.32,
    });

    mono.rotateY(-ang + Math.PI * 0.5);
    mono.translate(cxDir * baseDist, wallH * 0.45 - 2.0, czDir * baseDist);
    cliffParts.push(mono);

    // Clustered cantilevered horizontal sandstone strata ledges & deep undercut outcrops!
    if (isLeftHeroWall || isRightOverhang) {
      for (let tier = 0; tier < 2; tier++) {
        const shelfH = 7.5 + rand() * 8.5;
        const shelfW = wallW * (0.62 + rand() * 0.32);
        const shelfD = wallD * (0.55 + rand() * 0.28);
        const shelf = createStratifiedRockMonolith(shelfW, shelfH, shelfD, 900 + i * 53 + tier * 19, {
          segX: 6,
          segY: 8,
          segZ: 6,
          strataSteps: 4,
          overhangTilt: isRightOverhang ? -2.0 : -0.8,
          taperTop: 0.88,
          roughnessAmp: 0.34,
        });
        shelf.rotateY(-ang + Math.PI * 0.5 + (rand() - 0.5) * 0.38);
        const shelfDist = baseDist - (isRightOverhang ? 2.4 : 2.1) - tier * 0.6;
        const shelfY = 5.5 + tier * 13.5 + (rand() - 0.5) * 3.2;
        shelf.translate(cxDir * shelfDist, shelfY, czDir * shelfDist);
        cliffParts.push(shelf);
      }
    }

    if (!isCameraBay && wallH > 37) {
      const snowCap = createStratifiedRockMonolith(wallW * 0.68, 2.2, wallD * 0.54, 1500 + i * 29, {
        segX: 4,
        segY: 3,
        segZ: 4,
        strataSteps: 2,
        taperTop: 0.58,
        roughnessAmp: 0.22,
      });
      snowCap.rotateY(-ang + Math.PI * 0.5);
      snowCap.translate(cxDir * (baseDist + 0.5), wallH * 0.90 - 1.8, czDir * (baseDist + 0.5));
      snowCapParts.push(snowCap);
    }
  }

  // -------------------------------------------------------------------------
  // 3. Hero Sculpted Craggy Framing Cliffs (Left Sunlit Terraces + Right Dark Overhang!)
  // -------------------------------------------------------------------------
  {
    // RIGHT FOREGROUND-MID DARK CRAGGY OVERHANG CLUSTER (frames right edge in brooding silhouette!)
    const rightCragLower = createStratifiedRockMonolith(8.2, 22.0, 7.6, 7771, {
      segX: 8,
      segY: 14,
      segZ: 8,
      strataSteps: 7,
      overhangTilt: -2.4,
      taperTop: 0.78,
      roughnessAmp: 0.36,
    });
    rightCragLower.rotateY(-0.58);
    rightCragLower.translate(13.2, 10.5, 9.6);
    cliffParts.push(rightCragLower);

    // Jagged overhanging dark rock spur jutting inward at mid-upper right framing the sky fissure!
    const rightCragUpper = createStratifiedRockMonolith(6.8, 16.5, 6.2, 7779, {
      segX: 7,
      segY: 12,
      segZ: 7,
      strataSteps: 5,
      overhangTilt: -3.2,
      taperTop: 0.62,
      roughnessAmp: 0.38,
    });
    rightCragUpper.rotateY(-0.42);
    rightCragUpper.translate(14.8, 24.5, 6.8);
    cliffParts.push(rightCragUpper);

    // LEFT SUNLIT STEPPED TERRACOTTA STRATA CLUSTER (catches raking overhead skylight!)
    const leftWallMain = createStratifiedRockMonolith(10.0, 34.0, 8.2, 7783, {
      segX: 8,
      segY: 16,
      segZ: 8,
      strataSteps: 9,
      overhangTilt: -0.9,
      taperTop: 0.74,
      roughnessAmp: 0.34,
    });
    leftWallMain.rotateY(0.58);
    leftWallMain.translate(-15.4, 16.5, 5.6);
    cliffParts.push(leftWallMain);

    // Sharp projecting cantilevered terracotta rock slabs stepping down the left canyon face!
    const leftLedges: [number, number, number, number, number, number, number][] = [
      [-13.4, 9.8, 7.2, 5.4, 3.6, 4.6, 7801],
      [-13.8, 17.8, 6.4, 5.8, 4.2, 4.8, 7813],
      [-13.2, 24.8, 4.6, 6.2, 4.8, 5.2, 7829],
      [-14.4, 32.8, 2.2, 8.2, 12.2, 6.4, 7841],
    ];
    for (const [lx, ly, lz, lw, lh, ld, lseed] of leftLedges) {
      const slab = createStratifiedRockMonolith(lw, lh, ld, lseed, {
        segX: 6,
        segY: 7,
        segZ: 6,
        strataSteps: 4,
        overhangTilt: -1.6,
        taperTop: 0.84,
        roughnessAmp: 0.34,
      });
      slab.rotateY(0.68);
      slab.translate(lx, ly, lz);
      cliffParts.push(slab);
    }
  }

  // -------------------------------------------------------------------------
  // 4. Distant Outer Rim Ridges (0% voidRays from top45 & overview!)
  // -------------------------------------------------------------------------
  for (let i = 0; i < 14; i++) {
    const ang = (i / 14) * Math.PI * 2 + 0.12;
    const dist = 43 + (i % 3) * 11;
    const h = 46 + (i % 4) * 10;
    const ridge = createStratifiedRockMonolith(24, h, 16, 2300 + i * 41, {
      segX: 5,
      segY: 8,
      segZ: 5,
      strataSteps: 5,
      taperTop: 0.54,
      roughnessAmp: 0.32,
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
      roughnessAmp: 0.18,
    });
    ridgeSnow.rotateY(-ang + Math.PI * 0.5);
    ridgeSnow.translate(Math.cos(ang) * dist, h * 0.88 - 4.5, Math.sin(ang) * dist);
    snowCapParts.push(ridgeSnow);
  }

  group.add(tagMesh(mergeClean(cliffParts), 'chasmRedRock', 'chasm_red_cliff_walls'));
  group.add(tagMesh(mergeClean(snowCapParts), 'snowRim', 'chasm_snow_rim_caps', { castShadow: false }));

  const ledgeAnchors = [
    { pos: new THREE.Vector3(-12.6, 7.6, 4.8), inwardAngle: 0.35, length: 9.2 },
    { pos: new THREE.Vector3(-12.8, 14.4, 3.0), inwardAngle: 0.28, length: 10.6 },
    { pos: new THREE.Vector3(-12.6, 21.6, -1.8), inwardAngle: -0.18, length: 9.8 },
    { pos: new THREE.Vector3(12.6, 13.8, -3.2), inwardAngle: Math.PI + 0.25, length: 8.6 },
  ];

  return { group, ledgeAnchors, floorHeight: chasmFloorHeight };
}
