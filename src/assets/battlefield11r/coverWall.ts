import * as THREE from 'three';
import {
  createFracturedWallGeometry,
  createJaggedSlabGeometry,
  createRebarCluster,
  makeRng,
  makeRoleMesh,
} from './util';

/**
 * Helper: Build a real 3D hollow 2-cell concrete cinderblock fragment (390mm × 190mm × 190mm).
 */
function createCinderblockFragment(seed: number): THREE.Group {
  const g = new THREE.Group();
  const s = new THREE.Shape();
  s.moveTo(-0.20, -0.10);
  s.lineTo(0.20, -0.10);
  s.lineTo(0.20, 0.10);
  s.lineTo(-0.20, 0.10);
  s.closePath();

  const holeL = new THREE.Path();
  holeL.moveTo(-0.15, -0.06);
  holeL.lineTo(-0.03, -0.06);
  holeL.lineTo(-0.03, 0.06);
  holeL.lineTo(-0.15, 0.06);
  holeL.closePath();
  s.holes.push(holeL);

  const holeR = new THREE.Path();
  holeR.moveTo(0.03, -0.06);
  holeR.lineTo(0.15, -0.06);
  holeR.lineTo(0.15, 0.06);
  holeR.lineTo(0.03, 0.06);
  holeR.closePath();
  s.holes.push(holeR);

  const geo = new THREE.ExtrudeGeometry(s, {
    depth: 0.18,
    bevelEnabled: true,
    bevelThickness: 0.008,
    bevelSize: 0.008,
    bevelSegments: 1,
  });
  geo.center();
  geo.rotateX(Math.PI / 2);
  g.add(makeRoleMesh(geo, 'concreteCore', { seed: (seed % 11) / 11, occ: 0.82 }));
  return g;
}

/**
 * Modular L2 Asset: Right Foreground Compound Cover Wall (`fgCoverWall`).
 * Crafted directly against `hero-ref.jpg`:
 * - Dry pitted concrete/stucco compound wall angling into lower-right foreground
 * - Real 3D chipped/notched top coping cap segments exposing dark aggregate & rebar stubs
 * - Recessed shrapnel spall craters revealing damaged underlying brickwork
 * - Dense granular brick clusters, hollow cinderblocks, flat fractured slabs & crushed dust talus
 *   banking its base seamlessly into the streetbed (ZERO smooth low-poly boulder wedges!)
 */
export function createForegroundCoverWall(): THREE.Group {
  const root = new THREE.Group();
  root.name = 'foregroundCoverWall';
  const rng = makeRng(1155);

  const wallLen = 6.4;
  const wallH = 1.62;
  const wallT = 0.42;

  // Main compound wall body with realistic chipped notch depressions along upper lip
  const mainWallGeo = createFracturedWallGeometry(
    wallLen,
    wallH,
    wallT,
    1121,
    (u) => {
      if (u < 0.11) return 0.84 + u * 1.2;
      // Realistic blast chip notch mid-wall (u ~ 0.42) and near-foreground edge (u ~ 0.78)
      if (Math.abs(u - 0.42) < 0.055) return 0.90;
      if (Math.abs(u - 0.78) < 0.04) return 0.92;
      return 0.99;
    },
    24,
    6,
  );
  mainWallGeo.translate(0, -0.18, 0);
  root.add(
    makeRoleMesh(mainWallGeo, 'stuccoOchre', {
      name: 'coverWallBody',
      seed: 0.34,
      occ: 0.92,
    }),
  );

  // Segmented chipped concrete coping caps leaving real broken notches along the top edge!
  root.add(
    makeRoleMesh(createJaggedSlabGeometry(2.15, 0.10, 0.50, 1122, 0.10, 8, 1, 2), 'concreteCoping', {
      pos: [-1.42, 1.44, 0],
      name: 'coverWallCopingA',
      seed: 0.61,
    }),
  );
  root.add(
    makeRoleMesh(createJaggedSlabGeometry(1.92, 0.10, 0.50, 1128, 0.11, 8, 1, 2), 'concreteCoping', {
      pos: [0.92, 1.44, 0],
      name: 'coverWallCopingB',
      seed: 0.52,
    }),
  );
  root.add(
    makeRoleMesh(createJaggedSlabGeometry(1.22, 0.10, 0.50, 1129, 0.12, 6, 1, 2), 'concreteCoping', {
      pos: [2.58, 1.44, 0],
      name: 'coverWallCopingC',
      seed: 0.68,
    }),
  );

  // Subtle recessed dark blast-scorch spall pocks along the foreground wall (exposed brickwork flows
  // organically via the 1024px `spalledConcreteRebar` shader — zero pasted-on brick sticker slabs!)

  // Chipped far-left end corner concrete pilaster revealing rough aggregate & broken cap
  const cornerPilasterGeo = createJaggedSlabGeometry(0.56, 1.64, 0.54, 1123, 0.16, 4, 6, 4);
  root.add(
    makeRoleMesh(cornerPilasterGeo, 'concreteCore', {
      pos: [-3.12, 0.62, 0.02],
      name: 'coverWallSpalledCorner',
      seed: 0.48,
      occ: 0.82,
    }),
  );

  const brokenCapChunk = createJaggedSlabGeometry(0.42, 0.12, 0.44, 1124, 0.26, 3, 2, 3);
  root.add(
    makeRoleMesh(brokenCapChunk, 'concreteCore', {
      pos: [-2.78, 1.38, -0.02],
      rot: [0.08, 0.15, 0.24],
      seed: 0.72,
    }),
  );

  // Bent steel rebar stubs sticking out of chipped corner & mid-wall coping notch
  const cornerRebar = createRebarCluster(5, 1125, {
    spreadX: 0.22,
    spreadY: 0.24,
    spreadZ: 0.22,
    dir: new THREE.Vector3(-0.75, 0.55, 0.15),
    lengthRange: [0.22, 0.50],
    radius: 0.012,
  });
  cornerRebar.position.set(-3.26, 1.24, 0.0);
  root.add(cornerRebar);

  const notchRebar = createRebarCluster(3, 1126, {
    spreadX: 0.24,
    spreadY: 0.08,
    spreadZ: 0.14,
    dir: new THREE.Vector3(0.25, 0.72, 0.45),
    lengthRange: [0.18, 0.34],
    radius: 0.011,
  });
  notchRebar.position.set(-0.22, 1.38, 0.04);
  root.add(notchRebar);

  // Granular crushed-concrete, brick-cluster & hollow-cinderblock talus hugging the wall foot (+Z side)
  // Replaces smooth oversized boulder wedges with crisp low-profile multi-scale masonry debris!
  for (let i = 0; i < 26; i++) {
    const lx = -2.85 + rng() * 5.75;
    const lz = 0.26 + Math.pow(rng(), 1.35) * 0.92;
    const sx = 0.14 + rng() * 0.32;
    const sy = 0.06 + rng() * 0.12;
    const sz = 0.12 + rng() * 0.28;
    const role = i % 3 === 0 ? 'brickMasonry' : i % 3 === 1 ? 'concreteCore' : 'rubbleChunk';
    const g = createJaggedSlabGeometry(sx, sy, sz, 1140 + i, 0.28, 3, 1, 3);
    root.add(
      makeRoleMesh(g, role, {
        pos: [lx, sy * 0.35 + (1 - lz) * 0.14, lz],
        rot: [(rng() - 0.5) * 0.36, rng() * Math.PI * 2, (rng() - 0.5) * 0.36],
        seed: rng(),
        occ: 0.68,
      }),
    );
  }

  // Two real hollow 2-cell cinderblocks tumbled right at the foreground wall base!
  const cb1 = createCinderblockFragment(1191);
  cb1.position.set(1.25, 0.14, 0.66);
  cb1.rotation.set(0.18, 0.62, -0.14);
  root.add(cb1);

  const cb2 = createCinderblockFragment(1192);
  cb2.position.set(-0.85, 0.12, 0.58);
  cb2.rotation.set(-0.12, -0.85, 0.22);
  root.add(cb2);

  return root;
}
