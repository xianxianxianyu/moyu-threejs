import * as THREE from 'three';
import {
  createCatenaryCable,
  createFracturedWallGeometry,
  createJaggedSlabGeometry,
  createRebarCluster,
  makeRng,
  makeRoleMesh,
  type BattlefieldRole,
} from './util';

/**
 * Helper: Build a thick masonry wall with real 3D recessed blown-out doorway/window cavities.
 */
function addPiercedFacadeWall(
  parent: THREE.Group,
  opts: {
    length: number;
    height: number;
    thickness: number;
    openings: Array<{ cx: number; bottomY: number; w: number; h: number }>;
    role: BattlefieldRole;
    lintelRole?: BattlefieldRole;
    topProfile?: (u: number) => number;
    seed: number;
    pos: [number, number, number];
    rotY?: number;
  },
): void {
  const wallGrp = new THREE.Group();
  wallGrp.position.set(...opts.pos);
  if (opts.rotY) wallGrp.rotation.y = opts.rotY;

  const { length, height, thickness, openings, role, seed } = opts;
  const lintelRole = opts.lintelRole ?? 'concreteCoping';
  const sorted = [...openings].sort((a, b) => a.cx - b.cx);

  let cursor = -length * 0.5;
  const maxOpenTop = sorted.reduce((m, o) => Math.max(m, o.bottomY + o.h), 0);
  const splitY = Math.min(height - 0.6, maxOpenTop + 0.22);

  for (let i = 0; i < sorted.length; i++) {
    const o = sorted[i];
    const leftEdge = o.cx - o.w * 0.5;
    const rightEdge = o.cx + o.w * 0.5;

    const pierW = leftEdge - cursor;
    if (pierW > 0.12) {
      const pierGeo = createJaggedSlabGeometry(pierW, splitY + 0.35, thickness, seed + i * 17, 0.045, 3, 4, 2);
      wallGrp.add(
        makeRoleMesh(pierGeo, role, {
          pos: [cursor + pierW * 0.5, (splitY - 0.35) * 0.5, 0],
          seed: 0.25 + i * 0.11,
        }),
      );
    }

    if (o.bottomY > 0.15) {
      const apronGeo = createJaggedSlabGeometry(o.w + 0.08, o.bottomY + 0.3, thickness, seed + 40 + i, 0.05, 2, 2, 2);
      wallGrp.add(
        makeRoleMesh(apronGeo, role, {
          pos: [o.cx, (o.bottomY - 0.3) * 0.5, 0],
          seed: 0.4 + i * 0.08,
        }),
      );
      const sillGeo = createJaggedSlabGeometry(o.w + 0.24, 0.14, thickness + 0.16, seed + 60 + i, 0.06, 3, 1, 2);
      wallGrp.add(
        makeRoleMesh(sillGeo, lintelRole, {
          pos: [o.cx, o.bottomY + 0.05, 0.04],
          seed: 0.65,
        }),
      );
    }

    const lintelH = Math.max(0.24, splitY - (o.bottomY + o.h));
    const lintelGeo = createJaggedSlabGeometry(o.w + 0.36, lintelH + 0.08, thickness + 0.12, seed + 80 + i, 0.07, 4, 1, 2);
    wallGrp.add(
      makeRoleMesh(lintelGeo, lintelRole, {
        pos: [o.cx, o.bottomY + o.h + lintelH * 0.5, 0.03],
        seed: 0.52,
      }),
    );

    const recessDepth = 1.65;
    wallGrp.add(
      makeRoleMesh(new THREE.BoxGeometry(o.w + 0.55, o.h + 0.55, 0.25), 'darkInterior', {
        pos: [o.cx, o.bottomY + o.h * 0.5, -recessDepth],
        castShadow: false,
        receiveShadow: true,
        occ: 0.25,
      }),
    );
    const jambGeo = new THREE.BoxGeometry(0.16, o.h + 0.3, recessDepth);
    wallGrp.add(
      makeRoleMesh(jambGeo, 'darkInterior', {
        pos: [leftEdge + 0.04, o.bottomY + o.h * 0.5, -recessDepth * 0.5],
        castShadow: false,
        occ: 0.3,
      }),
    );
    wallGrp.add(
      makeRoleMesh(jambGeo, 'darkInterior', {
        pos: [rightEdge - 0.04, o.bottomY + o.h * 0.5, -recessDepth * 0.5],
        castShadow: false,
        occ: 0.3,
      }),
    );

    cursor = rightEdge;
  }

  const endPierW = length * 0.5 - cursor;
  if (endPierW > 0.12) {
    const endGeo = createJaggedSlabGeometry(endPierW, splitY + 0.35, thickness, seed + 199, 0.05, 3, 4, 2);
    wallGrp.add(
      makeRoleMesh(endGeo, role, {
        pos: [cursor + endPierW * 0.5, (splitY - 0.35) * 0.5, 0],
        seed: 0.72,
      }),
    );
  }

  const upperH = Math.max(1.2, height - splitY);
  const upperGeo = createFracturedWallGeometry(
    length,
    upperH,
    thickness,
    seed + 300,
    opts.topProfile ?? ((u) => (u > 0.2 && u < 0.8 ? 0.92 : 0.72)),
    18,
    5,
  );
  wallGrp.add(
    makeRoleMesh(upperGeo, role, {
      pos: [0, splitY - 0.04, 0],
      seed: 0.44,
    }),
  );

  parent.add(wallGrp);
}

/**
 * Modular L2 Asset: Right Midground Hero Blasted 3-Story Corner Block (`ruinedBlockR1`).
 * Includes the stepped ruined masonry wing & shattered upper concrete rubble terraces extending
 * behind the right foreground cover wall (`z = +5.2..+12.8`) so there is ZERO pitch-black void!
 */
export function createBlastedCornerBlock(): THREE.Group {
  const root = new THREE.Group();
  root.name = 'blastedCornerBlock';
  const rng = makeRng(2101);

  // 1. Massive heavily spalled foreground corner pilaster (z = +4.78, x = 0.42)
  const cornerPierGeo = createJaggedSlabGeometry(1.18, 6.2, 1.32, 2102, 0.13, 4, 8, 4);
  root.add(
    makeRoleMesh(cornerPierGeo, 'concreteCore', {
      pos: [0.42, 2.85, 4.78],
      name: 'heroCornerPilaster',
      seed: 0.35,
      occ: 0.85,
    }),
  );
  // Exposed damaged brickwork core peeking from chipped corner masonry
  const brickCoreGeo = createJaggedSlabGeometry(0.36, 2.9, 0.62, 2103, 0.15, 3, 5, 3);
  root.add(
    makeRoleMesh(brickCoreGeo, 'brickMasonry', {
      pos: [0.16, 2.20, 4.28],
      seed: 0.54,
    }),
  );

  // 2. Right flank (facing +Z toward foreground cover wall) — stepped weathered ochre-concrete 3-story wall
  // Uses weathered ochre-concrete tones instead of crushed dark slate so it catches bounced sky & haze light!
  const rightFlankGeo = createFracturedWallGeometry(
    8.6,
    9.2,
    0.58,
    2104,
    (u) => (u < 0.24 ? 0.56 : u < 0.52 ? 0.80 : 0.96),
    16,
    6,
  );
  rightFlankGeo.translate(0, -0.3, 0);
  root.add(
    makeRoleMesh(rightFlankGeo, 'stuccoOchre', {
      pos: [4.65, 0, 5.15],
      name: 'cornerRightFlankWall',
      seed: 0.28,
    }),
  );

  // Projecting horizontal concrete floor-slab stringcourse beam running along +Z flank (signature detail in ref!)
  root.add(
    makeRoleMesh(createJaggedSlabGeometry(5.6, 0.28, 0.48, 2105, 0.10, 8, 2, 2), 'concreteCoping', {
      pos: [3.05, 4.65, 5.38],
      name: 'flankStringcourseBeam',
      seed: 0.66,
    }),
  );
  // Secondary lower battered ledge + exposed brick cavity on right flank (eliminates dark vertical void!)
  root.add(
    makeRoleMesh(createJaggedSlabGeometry(4.2, 0.24, 0.42, 2195, 0.12, 6, 1, 2), 'concreteCoping', {
      pos: [2.85, 2.85, 5.36],
      seed: 0.54,
    }),
  );
  root.add(
    makeRoleMesh(createJaggedSlabGeometry(1.85, 1.45, 0.22, 2196, 0.14, 4, 3, 2), 'brickMasonry', {
      pos: [2.45, 3.65, 5.42],
      seed: 0.41,
    }),
  );

  // 2B. RUINED MASONRY WING BEHIND FOREGROUND COVER WALL (closes upper-right dark void completely!)
  // Stepped battered courtyard wall + shattered 2nd/3rd story concrete rubble shelves rising into the backlit haze
  const wingWallGeo = createFracturedWallGeometry(
    8.2,
    8.6,
    0.64,
    2197,
    (u) => (u < 0.22 ? 0.94 : u < 0.56 ? 0.72 : 0.48),
    16,
    6,
  );
  wingWallGeo.rotateY(Math.PI / 2);
  wingWallGeo.translate(0, -0.3, 0);
  root.add(
    makeRoleMesh(wingWallGeo, 'stuccoOchre', {
      pos: [4.25, 0, 9.15],
      name: 'rightRearRuinedWing',
      seed: 0.52,
    }),
  );
  // Shattered 2nd-floor concrete terrace shelf & broken masonry chunks jutting into the right side behind cover wall
  root.add(
    makeRoleMesh(createJaggedSlabGeometry(3.8, 0.34, 4.4, 2198, 0.16, 4, 1, 4), 'concreteCore', {
      pos: [2.65, 3.55, 7.6],
      rot: [0.05, -0.06, 0.10],
      seed: 0.62,
    }),
  );
  root.add(
    makeRoleMesh(createJaggedSlabGeometry(2.8, 0.32, 3.6, 2199, 0.16, 4, 1, 4), 'concreteCoping', {
      pos: [3.2, 6.25, 8.2],
      rot: [-0.04, 0.08, 0.08],
      seed: 0.48,
    }),
  );
  // Recessed dark blown-out window bay on the right rear ruined wing + window sill
  root.add(
    makeRoleMesh(new THREE.BoxGeometry(0.45, 1.95, 1.45), 'darkInterior', {
      pos: [3.95, 4.85, 8.6],
      castShadow: false,
      occ: 0.28,
    }),
  );
  root.add(
    makeRoleMesh(createJaggedSlabGeometry(0.55, 0.16, 1.75, 2200, 0.08, 2, 1, 3), 'concreteCoping', {
      pos: [3.85, 3.82, 8.6],
      seed: 0.55,
    }),
  );
  // Protruding rebar & broken rubble chunks crowning the right-rear shattered shelf
  const wingRebar = createRebarCluster(7, 2201, {
    spreadX: 0.45,
    spreadY: 0.3,
    spreadZ: 2.2,
    dir: new THREE.Vector3(-0.75, 0.55, 0.15),
    lengthRange: [0.45, 1.15],
    radius: 0.015,
  });
  wingRebar.position.set(1.2, 3.72, 7.4);
  root.add(wingRebar);

  // 3. Street-facing ground floor: rear pier + blown-out shadowed garage recess + concrete lintel
  const rearPierGeo = createJaggedSlabGeometry(0.68, 4.4, 2.95, 2106, 0.10, 3, 6, 5);
  root.add(
    makeRoleMesh(rearPierGeo, 'stuccoSlate', {
      pos: [0.32, 1.95, -4.05],
      seed: 0.44,
    }),
  );

  const garageLintelGeo = createJaggedSlabGeometry(0.86, 0.44, 7.25, 2107, 0.12, 3, 2, 12);
  root.add(
    makeRoleMesh(garageLintelGeo, 'concreteCore', {
      pos: [0.36, 3.68, 0.85],
      rot: [0.02, 0, -0.02],
      name: 'blastedGarageLintel',
      seed: 0.58,
    }),
  );

  // Deep recessed interior room behind the blown-out garage opening
  root.add(
    makeRoleMesh(new THREE.BoxGeometry(0.35, 4.5, 9.8), 'darkInterior', {
      pos: [4.2, 2.0, 0.2],
      castShadow: false,
      occ: 0.22,
    }),
  );
  root.add(
    makeRoleMesh(new THREE.BoxGeometry(4.2, 0.35, 9.8), 'darkInterior', {
      pos: [2.1, 3.62, 0.2],
      castShadow: false,
      occ: 0.24,
    }),
  );
  root.add(
    makeRoleMesh(new THREE.BoxGeometry(4.2, 4.5, 0.35), 'darkInterior', {
      pos: [2.1, 2.0, -4.5],
      castShadow: false,
      occ: 0.22,
    }),
  );
  root.add(
    makeRoleMesh(createJaggedSlabGeometry(0.55, 3.9, 0.55, 2108, 0.08, 2, 4, 2), 'concreteCore', {
      pos: [2.35, 1.85, 1.2],
      seed: 0.19,
      occ: 0.42,
    }),
  );

  // 4. Five sagging dark electrical cables draped across the blown-out opening beneath the lintel
  root.add(createCatenaryCable([0.08, 3.55, 4.25], [0.12, 3.45, 1.85], 0.52, 0.015));
  root.add(createCatenaryCable([0.15, 3.50, 3.95], [0.14, 3.42, 0.65], 0.78, 0.013));
  root.add(createCatenaryCable([0.10, 3.48, 2.15], [0.16, 3.40, -1.35], 0.66, 0.014));
  root.add(createCatenaryCable([0.18, 3.44, 0.25], [0.12, 3.38, -2.55], 0.58, 0.012));
  root.add(createCatenaryCable([0.05, 3.52, 4.10], [0.22, 2.45, 4.30], 0.18, 0.012));

  // 5. Shattered stepped 2nd-floor concrete deck & collapsed upper masonry crest
  const upperStreetWallGeo = createFracturedWallGeometry(
    10.4,
    5.4,
    0.58,
    2109,
    (u) => {
      if (u < 0.24) return 0.88;
      if (u < 0.46) return 0.44;
      if (u < 0.74) return 0.34;
      return 0.62;
    },
    22,
    6,
  );
  upperStreetWallGeo.rotateY(Math.PI / 2);
  root.add(
    makeRoleMesh(upperStreetWallGeo, 'concreteCore', {
      pos: [0.35, 3.62, -0.2],
      name: 'blastedUpperParapet',
      seed: 0.42,
    }),
  );

  const deckSlabs: Array<{ p: [number, number, number]; s: [number, number, number]; r: [number, number, number]; role: BattlefieldRole }> = [
    { p: [0.55, 3.94, 3.1], s: [1.85, 0.30, 2.35], r: [0.12, 0.08, 0.22], role: 'concreteCore' },
    { p: [0.72, 4.22, 1.4], s: [2.1, 0.34, 2.6], r: [-0.14, -0.1, 0.28], role: 'concreteCore' },
    { p: [0.48, 3.98, -0.8], s: [1.65, 0.28, 2.15], r: [0.16, 0.14, 0.24], role: 'concreteCoping' },
    { p: [1.35, 4.78, 3.55], s: [2.4, 0.48, 2.2], r: [0.06, -0.05, 0.16], role: 'concreteCore' },
    { p: [1.9, 5.25, 2.2], s: [2.8, 0.55, 2.6], r: [-0.08, 0.12, 0.12], role: 'stuccoSlate' },
  ];
  deckSlabs.forEach((sl, idx) => {
    const g = createJaggedSlabGeometry(sl.s[0], sl.s[1], sl.s[2], 2120 + idx, 0.24, 4, 2, 4);
    root.add(makeRoleMesh(g, sl.role, { pos: sl.p, rot: sl.r, seed: 0.2 + idx * 0.13 }));
  });

  // Scattered masonry rubble chunks heaped along the shattered 2nd-floor lip
  for (let i = 0; i < 24; i++) {
    const lz = -2.4 + rng() * 7.2;
    const lx = 0.02 + rng() * 1.4;
    const ly = 3.88 + rng() * 1.25 + (lz > 2.2 ? 0.5 : 0);
    const sx = 0.22 + rng() * 0.48;
    const sy = 0.14 + rng() * 0.30;
    const sz = 0.22 + rng() * 0.48;
    const g = createJaggedSlabGeometry(sx, sy, sz, 2140 + i, 0.28, 3, 2, 3);
    root.add(
      makeRoleMesh(g, i % 4 === 0 ? 'brickMasonry' : 'rubbleChunk', {
        pos: [lx, ly, lz],
        rot: [(rng() - 0.5) * 0.7, rng() * Math.PI, (rng() - 0.5) * 0.7],
        seed: rng(),
      }),
    );
  }

  // 6. Protruding bent steel rebar clusters emerging from the shattered 2nd-floor slabs & corner parapet
  const rebar1 = createRebarCluster(10, 2180, {
    spreadX: 0.35,
    spreadY: 0.45,
    spreadZ: 2.8,
    dir: new THREE.Vector3(-0.78, 0.52, 0.22),
    lengthRange: [0.55, 1.35],
    radius: 0.017,
  });
  rebar1.position.set(0.15, 4.18, 2.55);
  root.add(rebar1);

  const rebar2 = createRebarCluster(9, 2181, {
    spreadX: 0.4,
    spreadY: 0.42,
    spreadZ: 2.6,
    dir: new THREE.Vector3(-0.82, 0.48, -0.18),
    lengthRange: [0.5, 1.25],
    radius: 0.016,
  });
  rebar2.position.set(0.18, 4.02, -0.15);
  root.add(rebar2);

  const rebar3 = createRebarCluster(7, 2182, {
    spreadX: 0.55,
    spreadY: 0.3,
    spreadZ: 1.8,
    dir: new THREE.Vector3(-0.35, 0.92, 0.15),
    lengthRange: [0.65, 1.45],
    radius: 0.018,
  });
  rebar3.position.set(1.15, 5.45, 3.85);
  root.add(rebar3);

  // 7. Flat-slab stepped 3rd-story rear superstructure
  root.add(
    makeRoleMesh(createJaggedSlabGeometry(6.8, 4.4, 6.2, 2190, 0.06, 4, 2, 4), 'stuccoOchre', {
      pos: [5.4, 6.4, 1.5],
      seed: 0.31,
    }),
  );
  root.add(
    makeRoleMesh(new THREE.BoxGeometry(5.2, 5.0, 10.6), 'stuccoSlate', {
      pos: [6.4, 2.3, 0.1],
      seed: 0.28,
    }),
  );

  return root;
}

/**
 * Modular L2 Asset: Right Mid-Far Sunlit Ochre Ruined Block + Tall Stepped Blasted 4-Story Tower (`ruinedBlockR2`).
 */
export function createSunlitRuinedBlock(): THREE.Group {
  const root = new THREE.Group();
  root.name = 'sunlitRuinedBlock';

  addPiercedFacadeWall(root, {
    length: 13.6,
    height: 6.1,
    thickness: 0.56,
    openings: [
      { cx: -4.2, bottomY: 0.0, w: 1.55, h: 2.95 },
      { cx: -1.1, bottomY: 0.95, w: 1.35, h: 1.85 },
      { cx: 2.1, bottomY: 0.0, w: 1.65, h: 3.1 },
      { cx: 4.85, bottomY: 1.05, w: 1.25, h: 1.75 },
    ],
    role: 'stuccoOchre',
    lintelRole: 'concreteCoping',
    topProfile: (u) => (u < 0.22 ? 0.78 : u < 0.72 ? 0.94 : 0.76),
    seed: 2210,
    pos: [0.28, 0, 0],
    rotY: -Math.PI / 2,
  });

  root.add(
    makeRoleMesh(createJaggedSlabGeometry(6.8, 5.5, 13.0, 2215, 0.05, 4, 2, 6), 'stuccoOchre', {
      pos: [4.2, 2.6, 0],
      seed: 0.62,
    }),
  );

  const roofRebar = createRebarCluster(9, 2219, {
    spreadX: 0.35,
    spreadY: 0.25,
    spreadZ: 8.5,
    dir: new THREE.Vector3(-0.25, 0.95, 0.1),
    lengthRange: [0.45, 1.15],
    radius: 0.015,
  });
  roofRebar.position.set(0.35, 5.65, 0.4);
  root.add(roofRebar);

  // Tall 4-Story Stepped Blasted Ruined Tower rising behind the ochre block
  const towerGrp = new THREE.Group();
  towerGrp.position.set(3.2, 0, -2.4);

  const towerFrontGeo = createFracturedWallGeometry(
    10.0,
    14.4,
    0.62,
    2230,
    (u) => (u < 0.22 ? 0.56 : u < 0.48 ? 0.78 : 0.97),
    18,
    8,
  );
  towerFrontGeo.rotateY(Math.PI / 2);
  towerGrp.add(
    makeRoleMesh(towerFrontGeo, 'stuccoOchre', {
      pos: [-1.4, -0.2, 0],
      name: 'ruinedTowerFront',
      seed: 0.71,
    }),
  );

  for (let fl = 0; fl < 3; fl++) {
    const fy = 6.2 + fl * 3.1;
    const spanZ = 8.4 - fl * 1.3;
    const slabGeo = createJaggedSlabGeometry(5.6, 0.34, spanZ, 2240 + fl, 0.14, 4, 1, 6);
    towerGrp.add(
      makeRoleMesh(slabGeo, 'concreteCore', {
        pos: [1.4, fy, 0.6 + fl * 0.5],
        seed: 0.35 + fl * 0.15,
      }),
    );
    towerGrp.add(
      makeRoleMesh(new THREE.BoxGeometry(0.35, 2.35, spanZ * 0.72), 'darkInterior', {
        pos: [-0.85, fy + 1.35, 0.7 + fl * 0.45],
        castShadow: false,
        occ: 0.24,
      }),
    );
  }

  towerGrp.add(
    makeRoleMesh(createJaggedSlabGeometry(5.8, 14.2, 8.8, 2250, 0.05, 4, 4, 4), 'stuccoSlate', {
      pos: [2.2, 6.9, 1.0],
      seed: 0.48,
    }),
  );

  const towerRebar = createRebarCluster(12, 2255, {
    spreadX: 0.5,
    spreadY: 3.4,
    spreadZ: 2.2,
    dir: new THREE.Vector3(-0.72, 0.58, -0.35),
    lengthRange: [0.65, 1.45],
    radius: 0.02,
  });
  towerRebar.position.set(-1.35, 10.6, -2.4);
  towerGrp.add(towerRebar);

  root.add(towerGrp);
  return root;
}

/**
 * Modular L2 Asset: Gritty War-Damaged Left Foreground Mediterranean Facade (`ruinedFacadeL1`).
 * Breaks up boxy silhouettes completely with:
 * - Jagged blasted roof parapet + protruding rebar rods
 * - Exposed recessed brick spall patches across plaster walls
 * - Dark rusted wrought-iron Juliet balcony railings & vertical window grilles
 * - Asymmetrical broken shutters & shattered window mullions
 * - Weathered metal AC condenser box on steel brackets, rusted vertical drainpipe & junction box
 */
export function createLeftShadowFacade(): THREE.Group {
  const root = new THREE.Group();
  root.name = 'leftShadowFacade';

  addPiercedFacadeWall(root, {
    length: 18.0,
    height: 10.4,
    thickness: 0.58,
    openings: [
      { cx: -6.2, bottomY: 0.0, w: 1.75, h: 3.25 },
      { cx: -2.4, bottomY: 0.0, w: 1.85, h: 3.35 },
      { cx: 1.6, bottomY: 0.0, w: 1.75, h: 3.25 },
      { cx: 5.8, bottomY: 0.0, w: 1.85, h: 3.35 },
    ],
    role: 'stuccoSlate',
    lintelRole: 'concreteCoping',
    // Jagged blasted roofline blowout across middle-front bays!
    topProfile: (u) => {
      if (u < 0.18) return 0.94;
      if (u < 0.42) return 0.62;
      if (u < 0.68) return 0.86;
      return 0.72;
    },
    seed: 2301,
    pos: [-0.28, 0, 0],
    rotY: Math.PI / 2,
  });

  // Organic spalled plaster revealing underlying 1024px brickCoreTex is handled seamlessly in shader
  // (zero pasted-on protruding rectangular brick slabs on the street face!)

  // Second-floor windows with broken mullions, rusted wrought-iron Juliet balconies & asymmetrical damaged shutters
  for (let i = 0; i < 4; i++) {
    const wz = -6.2 + i * 4.0;
    // Deep recessed dark window cavity
    root.add(
      makeRoleMesh(new THREE.BoxGeometry(0.45, 2.25, 1.45), 'darkInterior', {
        pos: [-0.15, 5.55, wz],
        castShadow: false,
        occ: 0.22,
      }),
    );
    // Cracked concrete sill & chipped header lintel
    root.add(
      makeRoleMesh(createJaggedSlabGeometry(0.46, 0.16, 1.88, 2310 + i, 0.10, 2, 1, 4), 'concreteCoping', {
        pos: [0.08, 4.38, wz],
        seed: 0.55,
      }),
    );
    root.add(
      makeRoleMesh(createJaggedSlabGeometry(0.46, 0.18, 1.96, 2320 + i, 0.12, 2, 1, 4), 'concreteCoping', {
        pos: [0.08, 6.72, wz],
        seed: 0.58,
      }),
    );

    // Shattered vertical & horizontal window mullions inside opening
    root.add(
      makeRoleMesh(new THREE.BoxGeometry(0.06, 2.15, 0.06), 'charredTimber', {
        pos: [0.02, 5.55, wz + (i % 2 === 0 ? 0.08 : -0.14)],
        rot: [0.05 * (i - 1.5), 0, 0],
      }),
    );
    root.add(
      makeRoleMesh(new THREE.BoxGeometry(0.06, 0.06, 1.38), 'charredTimber', {
        pos: [0.02, 5.45, wz],
        rot: [i === 2 ? 0.14 : -0.04, 0, 0],
      }),
    );

    // Rusted wrought-iron Juliet balcony guardrail across lower window half (breaks boxy flatness!)
    const railBaseY = 4.46;
    const railH = 0.86;
    const railOutX = 0.34;
    // Top & bottom horizontal iron bars
    root.add(makeRoleMesh(new THREE.BoxGeometry(0.04, 0.04, 1.72), 'rustedRebar', { pos: [railOutX, railBaseY + railH, wz] }));
    root.add(makeRoleMesh(new THREE.BoxGeometry(0.04, 0.04, 1.72), 'rustedRebar', { pos: [railOutX, railBaseY + 0.08, wz] }));
    // Side return brackets anchored into wall
    root.add(makeRoleMesh(new THREE.BoxGeometry(0.36, 0.04, 0.04), 'rustedRebar', { pos: [0.16, railBaseY + railH, wz - 0.84] }));
    root.add(makeRoleMesh(new THREE.BoxGeometry(0.36, 0.04, 0.04), 'rustedRebar', { pos: [0.16, railBaseY + railH, wz + 0.84] }));
    // 7 slender vertical iron balusters (one bent/damaged on bay 1!)
    for (let b = 0; b < 7; b++) {
      const bz = wz - 0.72 + b * 0.24;
      const bent = i === 1 && b === 4 ? 0.18 : 0;
      root.add(
        makeRoleMesh(new THREE.CylinderGeometry(0.014, 0.014, railH, 5), 'rustedRebar', {
          pos: [railOutX, railBaseY + railH * 0.5, bz],
          rot: [bent, 0, bent * 0.6],
        }),
      );
    }

    // Asymmetrical battle-damaged wooden shutters (one missing on bay 1, crooked/splintered on others!)
    if (i !== 1) {
      root.add(
        makeRoleMesh(createJaggedSlabGeometry(0.07, 2.08, 0.54, 2370 + i, 0.08, 1, 4, 2), 'charredTimber', {
          pos: [0.14, 5.52, wz - 0.98],
          rot: [0.04 * (i - 1), 0.32 + i * 0.08, 0.04],
          seed: 0.35 + i * 0.1,
        }),
      );
    }
    if (i !== 2) {
      root.add(
        makeRoleMesh(createJaggedSlabGeometry(0.07, 1.98, 0.54, 2380 + i, 0.10, 1, 4, 2), 'charredTimber', {
          pos: [0.14, 5.46, wz + 0.98],
          rot: [-0.05, -0.42 - i * 0.05, -0.06],
          seed: 0.65 - i * 0.1,
        }),
      );
    }
  }

  // Ground-floor rusted window/door security iron bars & crooked corrugated tin awning over bay 2
  for (let b = 0; b < 5; b++) {
    root.add(
      makeRoleMesh(new THREE.CylinderGeometry(0.015, 0.015, 2.8, 5), 'rustedRebar', {
        pos: [0.06, 1.65, 1.15 + b * 0.22],
        rot: [0, 0, b === 3 ? 0.12 : 0],
      }),
    );
  }

  // Chipped broken horizontal 2nd-floor cornice sections (segmented & chipped instead of pristine ruler strip!)
  root.add(
    makeRoleMesh(createJaggedSlabGeometry(0.54, 0.26, 8.6, 2335, 0.09, 2, 1, 10), 'concreteCoping', {
      pos: [0.12, 3.92, -4.6],
      seed: 0.45,
    }),
  );
  root.add(
    makeRoleMesh(createJaggedSlabGeometry(0.54, 0.26, 7.8, 2337, 0.11, 2, 1, 10), 'concreteCoping', {
      pos: [0.12, 3.90, 4.9],
      rot: [0.015, 0, 0],
      seed: 0.52,
    }),
  );
  root.add(
    makeRoleMesh(createJaggedSlabGeometry(0.60, 0.30, 11.4, 2336, 0.12, 2, 1, 12), 'concreteCoping', {
      pos: [0.16, 7.85, -3.1],
      seed: 0.48,
    }),
  );

  // Exterior weathered AC condenser unit on steel L-brackets + vertical rusted rainwater drainpipe + wall clamps
  root.add(
    makeRoleMesh(createJaggedSlabGeometry(0.44, 0.64, 0.82, 2390, 0.06, 2, 2, 2), 'corrugatedTin', {
      pos: [0.28, 3.45, 3.65],
      rot: [0.04, 0.03, -0.05],
      seed: 0.4,
    }),
  );
  root.add(makeRoleMesh(new THREE.BoxGeometry(0.46, 0.05, 0.05), 'rustedRebar', { pos: [0.22, 3.12, 3.35] }));
  root.add(makeRoleMesh(new THREE.BoxGeometry(0.46, 0.05, 0.05), 'rustedRebar', { pos: [0.22, 3.12, 3.95] }));
  // Rusted rainwater drainpipe running vertically between bays
  root.add(
    makeRoleMesh(new THREE.CylinderGeometry(0.055, 0.055, 8.4, 7), 'rustedRebar', {
      pos: [0.14, 4.1, -0.45],
    }),
  );
  for (const cy of [1.8, 4.2, 6.8]) {
    root.add(makeRoleMesh(new THREE.BoxGeometry(0.18, 0.06, 0.16), 'rustedRebar', { pos: [0.08, cy, -0.45] }));
  }
  // Electrical junction box + hanging snapped wall wire
  root.add(makeRoleMesh(new THREE.BoxGeometry(0.18, 0.42, 0.32), 'corrugatedTin', { pos: [0.10, 2.25, 3.55] }));
  root.add(createCatenaryCable([0.14, 3.85, 3.60], [0.14, 1.35, 2.95], 0.28, 0.012, 8));

  // Protruding rebar along the jagged blasted upper parapet
  const leftParapetRebar = createRebarCluster(9, 2395, {
    spreadX: 0.3,
    spreadY: 0.4,
    spreadZ: 6.5,
    dir: new THREE.Vector3(0.35, 0.88, 0.1),
    lengthRange: [0.45, 1.15],
    radius: 0.015,
  });
  leftParapetRebar.position.set(-0.22, 7.65, 0.6);
  root.add(leftParapetRebar);

  // Solid rear apartment volume behind facade
  root.add(
    makeRoleMesh(createJaggedSlabGeometry(7.6, 9.2, 17.6, 2340, 0.05, 4, 2, 6), 'stuccoSlate', {
      pos: [-4.4, 4.3, 0],
      seed: 0.33,
    }),
  );

  return root;
}

/**
 * Modular L2 Asset: Left-Background Burning Ruined Apartment Block (`burningBlockL2`).
 */
export function createBurningApartmentBlock(): THREE.Group {
  const root = new THREE.Group();
  root.name = 'burningApartmentBlock';

  const facadeGeo = createFracturedWallGeometry(
    15.6,
    9.6,
    0.72,
    2401,
    (u) => {
      if (u < 0.56) return 0.96;
      if (u < 0.76) return 0.72;
      return 0.50;
    },
    22,
    6,
  );
  facadeGeo.translate(0, -0.3, 0);
  root.add(
    makeRoleMesh(facadeGeo, 'stuccoSlate', {
      pos: [0, 0, 4.1],
      name: 'burningBlockFacade',
      seed: 0.25,
    }),
  );

  root.add(
    makeRoleMesh(createJaggedSlabGeometry(9.6, 0.26, 0.38, 2402, 0.06, 10, 1, 2), 'concreteCoping', {
      pos: [-2.9, 8.65, 4.46],
      seed: 0.72,
    }),
  );
  root.add(
    makeRoleMesh(createJaggedSlabGeometry(11.6, 0.22, 0.32, 2403, 0.07, 10, 1, 2), 'concreteCoping', {
      pos: [-1.9, 5.15, 4.42],
      seed: 0.68,
    }),
  );

  for (let row = 0; row < 2; row++) {
    const wy = row === 0 ? 2.65 : 6.55;
    for (let col = 0; col < 5; col++) {
      const wx = -6.2 + col * 2.45;
      if (row === 1 && col === 4) continue;
      root.add(
        makeRoleMesh(new THREE.BoxGeometry(1.28, 1.95, 0.55), 'darkInterior', {
          pos: [wx, wy, 4.28],
          castShadow: false,
          occ: 0.18,
        }),
      );
      root.add(
        makeRoleMesh(new THREE.BoxGeometry(1.48, 0.14, 0.24), 'concreteCoping', {
          pos: [wx, wy - 1.02, 4.52],
          seed: 0.5,
        }),
      );
    }
  }

  root.add(
    makeRoleMesh(createJaggedSlabGeometry(9.6, 9.1, 7.6, 2410, 0.04, 4, 2, 4), 'stuccoSlate', {
      pos: [-2.8, 4.3, 0.1],
      seed: 0.22,
    }),
  );
  root.add(
    makeRoleMesh(createJaggedSlabGeometry(5.6, 5.4, 7.2, 2411, 0.06, 4, 2, 4), 'stuccoSlate', {
      pos: [4.6, 2.5, 0.1],
      seed: 0.28,
    }),
  );

  const breachRebar = createRebarCluster(10, 2415, {
    spreadX: 3.0,
    spreadY: 1.4,
    spreadZ: 0.6,
    dir: new THREE.Vector3(0.45, 0.85, 0.22),
    lengthRange: [0.6, 1.45],
    radius: 0.02,
  });
  breachRebar.position.set(4.4, 6.4, 4.0);
  root.add(breachRebar);

  // Subtle smoldering ember beds tucked BEHIND the parapet wall (z = 2.6..3.2 instead of sitting on front lip!)
  const emberSpots: Array<[number, number, number, number]> = [
    [-5.4, 8.75, 2.8, 3.6],
    [-1.6, 8.65, 2.7, 2.6],
    [2.8, 6.85, 2.9, 2.2],
  ];
  emberSpots.forEach(([ex, ey, ez, ew], idx) => {
    const eGeo = createJaggedSlabGeometry(ew, 0.36, 0.95, 2430 + idx, 0.24, 4, 2, 2);
    root.add(
      makeRoleMesh(eGeo, 'emberCoals', {
        pos: [ex, ey, ez],
        castShadow: false,
        receiveShadow: false,
        seed: 0.5 + idx * 0.1,
      }),
    );
  });

  return root;
}

/**
 * Modular L2 Asset: 360° Distant Ruined City Skyline Perimeter (`distantRuinsPerimeter`).
 */
export function createDistantRuinsPerimeter(): THREE.Group {
  const root = new THREE.Group();
  root.name = 'distantRuinsPerimeter';

  const makeRuinedCityBlock = (
    pos: [number, number, number],
    w: number,
    h: number,
    d: number,
    rotY: number,
    role: BattlefieldRole,
    seed: number,
    stepSide: 'left' | 'right' | 'center' = 'right',
  ) => {
    const b = new THREE.Group();
    b.position.set(...pos);
    b.rotation.y = rotY;

    const lowerH = h * 0.66;
    b.add(
      makeRoleMesh(createJaggedSlabGeometry(w, lowerH, d, seed, 0.035, 3, 2, 3), role, {
        pos: [0, lowerH * 0.5, 0],
        castShadow: false,
        receiveShadow: true,
        seed: (seed % 17) / 17,
      }),
    );
    const upperW = w * 0.58;
    const upperH = h * 0.34;
    const upperX = stepSide === 'left' ? -w * 0.21 : stepSide === 'right' ? w * 0.21 : 0;
    b.add(
      makeRoleMesh(createJaggedSlabGeometry(upperW, upperH, d * 0.94, seed + 1, 0.05, 3, 2, 3), role, {
        pos: [upperX, lowerH + upperH * 0.5, 0],
        castShadow: false,
        receiveShadow: true,
        seed: ((seed + 5) % 17) / 17,
      }),
    );
    b.add(
      makeRoleMesh(new THREE.BoxGeometry(upperW + 0.35, 0.28, d * 0.98), 'concreteCoping', {
        pos: [upperX, h - 0.14, 0],
        castShadow: false,
        receiveShadow: true,
      }),
    );
    const cols = Math.max(2, Math.floor(w / 3.4));
    for (let r = 0; r < 2; r++) {
      const wy = lowerH * (0.35 + r * 0.42);
      for (let c = 0; c < cols; c++) {
        const wx = -w * 0.38 + (c / Math.max(1, cols - 1)) * (w * 0.76);
        b.add(
          makeRoleMesh(new THREE.BoxGeometry(1.15, 1.55, 0.25), 'darkInterior', {
            pos: [wx, wy, d * 0.5 + 0.04],
            castShadow: false,
            receiveShadow: false,
          }),
        );
      }
    }

    root.add(b);
  };

  makeRuinedCityBlock([2.8, -0.3, -40.5], 14.0, 9.5, 8.5, 0.10, 'stuccoOchre', 3001, 'right');
  makeRuinedCityBlock([-15.5, -0.3, -43.0], 16.0, 11.2, 9.0, -0.06, 'stuccoSlate', 3002, 'left');
  makeRuinedCityBlock([17.5, -0.3, -34.0], 15.0, 14.5, 9.5, -0.15, 'stuccoOchre', 3003, 'right');
  makeRuinedCityBlock([-26.5, -0.3, -24.0], 14.0, 12.6, 12.0, 0.18, 'stuccoSlate', 3004, 'left');
  makeRuinedCityBlock([-4.0, -0.3, -58.0], 24.0, 13.5, 11.0, 0.04, 'stuccoSlate', 3005, 'center');
  makeRuinedCityBlock([24.0, -0.3, -52.0], 20.0, 17.5, 11.5, -0.12, 'stuccoOchre', 3006, 'right');
  makeRuinedCityBlock([-33.0, -0.3, -46.0], 20.0, 14.0, 11.0, 0.12, 'stuccoSlate', 3007, 'left');

  makeRuinedCityBlock([-22.5, -0.3, 2.0], 14.0, 11.8, 22.0, 0.02, 'stuccoSlate', 3008, 'left');
  makeRuinedCityBlock([22.0, -0.3, -12.0], 14.0, 13.0, 18.0, -0.05, 'stuccoOchre', 3009, 'right');
  makeRuinedCityBlock([21.0, -0.3, 10.5], 13.5, 10.8, 16.0, 0.06, 'stuccoSlate', 3010, 'right');

  makeRuinedCityBlock([-12.5, -0.3, 25.0], 12.0, 10.6, 14.0, -0.05, 'stuccoSlate', 3011, 'left');
  makeRuinedCityBlock([11.0, -0.3, 26.0], 13.0, 10.2, 15.0, 0.07, 'stuccoOchre', 3012, 'right');
  makeRuinedCityBlock([-1.5, -0.3, 42.0], 28.0, 13.0, 10.0, 0.03, 'stuccoSlate', 3013, 'center');

  return root;
}
