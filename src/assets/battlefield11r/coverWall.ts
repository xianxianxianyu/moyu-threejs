import * as THREE from 'three';
import {
  createFracturedWallGeometry,
  createJaggedSlabGeometry,
  createRebarCluster,
  makeRoleMesh,
  streetHeight,
} from './util';

/**
 * Modular L2 Asset: Right Foreground Compound Cover Wall (`fgCoverWall`).
 * Anchored directly on the right foreground of `hero-ref.jpg`:
 * - Weathered concrete/stucco compound wall angled into frame from lower-right
 * - Projecting beveled concrete coping cap (partially chipped near far corner)
 * - Jagged spalled masonry pilaster end with exposed aggregate chunks & bent rebar stubs
 * - Banked gravel/rubble talus apron wedged seamlessly along its base (zero sterile 90° floor seam)
 */
export function createForegroundCoverWall(): THREE.Group {
  const root = new THREE.Group();
  root.name = 'foregroundCoverWall';

  // Local wall runs along local X (length 6.4 m), thickness 0.42 m, height 1.56 m
  // Embedded 0.25 m below y=0 so angled placement on sloped rubble bed never exposes bottom gap
  const wallLen = 6.4;
  const wallH = 1.62;
  const wallT = 0.42;

  const mainWallGeo = createFracturedWallGeometry(
    wallLen,
    wallH,
    wallT,
    1121,
    (u) => {
      // Intact coping along most of wall, chipped slightly downward right at far-left corner (u < 0.14)
      if (u < 0.10) return 0.86 + u * 1.1;
      return 0.99;
    },
    18,
    5,
  );
  // Sink base slightly for slope grounding
  mainWallGeo.translate(0, -0.18, 0);
  root.add(
    makeRoleMesh(mainWallGeo, 'stuccoOchre', {
      name: 'coverWallBody',
      seed: 0.32,
      occ: 0.92,
    }),
  );

  // Projecting beveled concrete coping cap along top edge (leaves chipped gap at far end)
  const capGeo = createJaggedSlabGeometry(5.72, 0.105, 0.50, 1122, 0.08, 12, 1, 2);
  root.add(
    makeRoleMesh(capGeo, 'concreteCoping', {
      pos: [0.34, 1.44, 0],
      name: 'coverWallCoping',
      seed: 0.61,
    }),
  );

  // Chipped far-left end corner concrete pilaster revealing rough aggregate & brick core
  const cornerPilasterGeo = createJaggedSlabGeometry(0.56, 1.64, 0.54, 1123, 0.18, 4, 6, 4);
  root.add(
    makeRoleMesh(cornerPilasterGeo, 'concreteCore', {
      pos: [-3.12, 0.62, 0.02],
      name: 'coverWallSpalledCorner',
      seed: 0.48,
      occ: 0.82,
    }),
  );

  // Exposed masonry chunk & bent rebar stubs sticking from the chipped far corner
  const brokenCapChunk = createJaggedSlabGeometry(0.42, 0.14, 0.46, 1124, 0.28, 3, 2, 3);
  root.add(
    makeRoleMesh(brokenCapChunk, 'concreteCore', {
      pos: [-2.78, 1.38, -0.02],
      rot: [0.08, 0.15, 0.24],
      seed: 0.72,
    }),
  );

  const cornerRebar = createRebarCluster(5, 1125, {
    spreadX: 0.22,
    spreadY: 0.24,
    spreadZ: 0.22,
    dir: new THREE.Vector3(-0.75, 0.55, 0.15),
    lengthRange: [0.22, 0.52],
    radius: 0.012,
  });
  cornerRebar.position.set(-3.26, 1.24, 0.0);
  root.add(cornerRebar);

  // Banked rubble & masonry skirt hugging the street-facing wall base (local +Z side)
  const skirtSpecs: Array<{ x: number; z: number; s: [number, number, number]; rot: [number, number, number]; role: 'rubbleChunk' | 'concreteCore' | 'brickMasonry' }> = [
    { x: -2.4, z: 0.42, s: [0.85, 0.34, 0.58], rot: [0.18, 0.3, -0.14], role: 'rubbleChunk' },
    { x: -1.4, z: 0.48, s: [0.95, 0.28, 0.65], rot: [0.12, -0.22, 0.08], role: 'concreteCore' },
    { x: -0.3, z: 0.44, s: [0.78, 0.30, 0.55], rot: [0.22, 0.45, -0.1], role: 'rubbleChunk' },
    { x: 0.85, z: 0.50, s: [1.05, 0.32, 0.68], rot: [0.15, -0.35, 0.12], role: 'rubbleChunk' },
    { x: 1.95, z: 0.46, s: [0.92, 0.34, 0.60], rot: [0.2, 0.18, -0.08], role: 'concreteCore' },
    { x: -1.9, z: 0.78, s: [0.55, 0.18, 0.42], rot: [0.06, 0.62, 0.14], role: 'brickMasonry' },
    { x: 0.35, z: 0.82, s: [0.62, 0.16, 0.46], rot: [-0.08, -0.5, 0.12], role: 'brickMasonry' },
    { x: 1.45, z: 0.84, s: [0.58, 0.20, 0.44], rot: [0.12, 0.74, -0.09], role: 'rubbleChunk' },
  ];
  skirtSpecs.forEach((sp, idx) => {
    const g = createJaggedSlabGeometry(sp.s[0], sp.s[1], sp.s[2], 1140 + idx, 0.28, 3, 2, 3);
    root.add(
      makeRoleMesh(g, sp.role, {
        pos: [sp.x, sp.s[1] * 0.22, sp.z],
        rot: sp.rot,
        seed: 0.2 + idx * 0.09,
        occ: 0.68,
      }),
    );
  });

  // Expose helper to compute expected ground height at world anchor
  void streetHeight;
  return root;
}
