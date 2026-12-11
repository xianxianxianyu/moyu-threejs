import * as THREE from 'three';
import { createJaggedSlabGeometry, makeRoleMesh } from './util';

/**
 * Modular L2 Asset: Sculpted Burned-Out Wrecked Sedan Chassis (`wreckedSedan`).
 * Real-world sedan scale: 4.44 m long × 1.80 m wide × 1.38 m tall.
 * Uses an authentic extruded automotive side silhouette (sloped hood, angled windshield,
 * curved fastback cabin roof, decklid trunk, carved wheel-arch cutouts) + hollow dark
 * burned-out cabin + structural A/B/C pillars + recessed grille/lights + 4 tires with rims.
 */
export function createWreckedSedan(seed = 4101): THREE.Group {
  const root = new THREE.Group();
  root.name = 'wreckedSedan';

  // Build lower automotive side silhouette in 2D (x = longitudinal z, y = height) with real wheel arches
  // x in [-2.18 (front), +2.18 (rear)] -> rotated so +Z faces rear (toward hero camera!)
  const bodyShape = new THREE.Shape();
  bodyShape.moveTo(-2.14, 0.28);
  // Front bumper nose & sloped hood
  bodyShape.lineTo(-2.18, 0.60);
  bodyShape.quadraticCurveTo(-2.12, 0.78, -1.86, 0.82);
  bodyShape.lineTo(-0.84, 0.90);
  // Rear beltline across cabin & trunk
  bodyShape.lineTo(1.18, 0.92);
  bodyShape.lineTo(2.04, 0.88);
  bodyShape.quadraticCurveTo(2.18, 0.84, 2.18, 0.56);
  bodyShape.lineTo(2.14, 0.28);
  // Rear wheel arch cutout around x = +1.34
  bodyShape.lineTo(1.74, 0.28);
  bodyShape.absarc(1.34, 0.30, 0.39, 0, Math.PI, false);
  // Rocker sill between wheels
  bodyShape.lineTo(-0.94, 0.26);
  // Front wheel arch cutout around x = -1.34
  bodyShape.absarc(-1.34, 0.30, 0.39, 0, Math.PI, false);
  bodyShape.closePath();

  const bodyGeo = new THREE.ExtrudeGeometry(bodyShape, {
    depth: 1.66,
    bevelEnabled: true,
    bevelThickness: 0.06,
    bevelSize: 0.05,
    bevelSegments: 2,
  });
  bodyGeo.translate(0, 0, -0.83);
  // Rotate +90° around Y so local +X (rear) maps to local +Z, and extrusion depth (Z) maps to X width
  bodyGeo.rotateY(-Math.PI / 2);
  bodyGeo.computeVertexNormals();

  root.add(
    makeRoleMesh(bodyGeo, 'charredVehicle', {
      name: 'sedanBodyShell',
      seed: 0.34,
      occ: 0.78,
    }),
  );

  // Sculpted slightly domed cabin roof & rear fastback crown (catching metallic sky rim light!)
  const roofShape = new THREE.Shape();
  roofShape.moveTo(-0.36, 1.32);
  roofShape.quadraticCurveTo(0.20, 1.40, 0.82, 1.33);
  roofShape.lineTo(0.84, 1.25);
  roofShape.lineTo(-0.38, 1.25);
  roofShape.closePath();
  const roofGeo = new THREE.ExtrudeGeometry(roofShape, {
    depth: 1.34,
    bevelEnabled: true,
    bevelThickness: 0.05,
    bevelSize: 0.04,
    bevelSegments: 2,
  });
  roofGeo.translate(0, 0, -0.67);
  roofGeo.rotateY(-Math.PI / 2);
  roofGeo.computeVertexNormals();
  root.add(
    makeRoleMesh(roofGeo, 'charredVehicle', {
      name: 'sedanCabinRoof',
      seed: 0.56,
    }),
  );

  // Dark burned-out hollow cabin interior recessed inside the shattered window openings
  root.add(
    makeRoleMesh(new THREE.BoxGeometry(1.26, 0.42, 1.56), 'darkInterior', {
      pos: [0, 1.06, 0.18],
      castShadow: false,
      occ: 0.22,
    }),
  );

  // Sloped structural A / B / C window pillars (angled to meet roof crown & beltline cleanly)
  const pillars: Array<{ x: number; y: number; z: number; rx: number; len: number; w: number }> = [
    // Front A-pillars
    { x: -0.68, y: 1.08, z: -0.62, rx: -0.66, len: 0.54, w: 0.075 },
    { x: 0.68, y: 1.08, z: -0.62, rx: -0.66, len: 0.54, w: 0.075 },
    // Center B-pillars
    { x: -0.71, y: 1.09, z: 0.16, rx: 0.0, len: 0.42, w: 0.095 },
    { x: 0.71, y: 1.09, z: 0.16, rx: 0.0, len: 0.42, w: 0.095 },
    // Rear C-pillars (classic sedan rear slope!)
    { x: -0.68, y: 1.09, z: 0.98, rx: 0.72, len: 0.56, w: 0.14 },
    { x: 0.68, y: 1.09, z: 0.98, rx: 0.72, len: 0.56, w: 0.14 },
  ];
  for (const pp of pillars) {
    root.add(
      makeRoleMesh(new THREE.BoxGeometry(0.07, pp.len, pp.w), 'charredVehicle', {
        pos: [pp.x, pp.y, pp.z],
        rot: [pp.rx, 0, pp.x < 0 ? 0.12 : -0.12],
        seed: 0.42,
      }),
    );
  }

  // Front & rear dark bumper fascia + recessed rear license/taillight channel
  root.add(
    makeRoleMesh(createJaggedSlabGeometry(1.78, 0.20, 0.22, seed + 5, 0.08, 4, 1, 1), 'rustedRebar', {
      pos: [0, 0.34, 2.22],
      rot: [0, 0.02, -0.015],
      seed: 0.35,
    }),
  );
  root.add(
    makeRoleMesh(createJaggedSlabGeometry(1.76, 0.20, 0.22, seed + 6, 0.08, 4, 1, 1), 'rustedRebar', {
      pos: [0, 0.34, -2.22],
      rot: [0, -0.02, 0.015],
      seed: 0.38,
    }),
  );
  // Recessed dark rear trunk fascia & front radiator grille
  root.add(
    makeRoleMesh(new THREE.BoxGeometry(1.42, 0.18, 0.08), 'darkInterior', {
      pos: [0, 0.68, 2.18],
      castShadow: false,
    }),
  );
  root.add(
    makeRoleMesh(new THREE.BoxGeometry(1.38, 0.20, 0.08), 'darkInterior', {
      pos: [0, 0.58, -2.18],
      castShadow: false,
    }),
  );

  // 4 charred tires + rusted steel wheel hubs seated inside wheel arches (touching street at y = 0)
  const tireGeo = new THREE.CylinderGeometry(0.32, 0.32, 0.23, 14);
  tireGeo.rotateZ(Math.PI / 2);
  const rimGeo = new THREE.CylinderGeometry(0.18, 0.18, 0.25, 10);
  rimGeo.rotateZ(Math.PI / 2);
  const wheelCoords: Array<[number, number]> = [
    [-0.82, -1.34],
    [0.82, -1.34],
    [-0.82, 1.34],
    [0.82, 1.34],
  ];
  for (const [wx, wz] of wheelCoords) {
    root.add(
      makeRoleMesh(tireGeo, 'utilityCable', {
        pos: [wx, 0.28, wz],
        occ: 0.45,
      }),
    );
    root.add(
      makeRoleMesh(rimGeo, 'rustedRebar', {
        pos: [wx, 0.28, wz],
        occ: 0.6,
      }),
    );
  }

  return root;
}
