import * as THREE from 'three';
import { createJaggedSlabGeometry, makeRoleMesh } from './util';

/**
 * Modular L2 Asset: Hollow Charred Burned-Out Urban Sedan Wreck (`wreckedSedan`).
 * Real-world sedan scale: 4.46 m long × 1.80 m wide × 1.38 m tall.
 *
 * Authentic battle-wrecked construction (ZERO solid plastic cabin box!):
 * - Hollow open cabin tub with thin door shells & completely open shattered window bays
 * - Visible interior charred dashboard, steering wheel rim, and twin skeletal front seat frames
 * - Slender slightly bent metallic A/B/C pillars supporting a dented thin steel roof sheet
 * - Buckled slightly-ajar front hood revealing charred dark engine block & radiator frame
 * - Recessed dark front grille, empty circular headlight sockets, bent hanging steel bumpers
 * - Four charred deflated tires with spoked rusted steel rims nestled inside carved wheel arches
 * - Integrated low rubble/brick debris banking the lower sill & tires into the streetbed
 */
export function createWreckedSedan(seed = 4101): THREE.Group {
  const root = new THREE.Group();
  root.name = 'wreckedSedan';

  // Build left & right sculpted body side fender/door panels with real wheel-arch cutouts
  // leaving the cabin center & engine bay genuinely HOLLOW!
  const makeSidePanel = (sideX: number) => {
    const s = new THREE.Shape();
    s.moveTo(-2.14, 0.28);
    s.lineTo(-2.18, 0.62);
    s.quadraticCurveTo(-2.10, 0.79, -1.84, 0.83);
    s.lineTo(-0.82, 0.90);
    s.lineTo(1.18, 0.91);
    s.lineTo(2.04, 0.87);
    s.quadraticCurveTo(2.18, 0.82, 2.18, 0.54);
    s.lineTo(2.14, 0.28);
    // Rear wheel arch cutout
    s.lineTo(1.74, 0.28);
    s.absarc(1.34, 0.30, 0.40, 0, Math.PI, false);
    // Rocker sill
    s.lineTo(-0.94, 0.26);
    // Front wheel arch cutout
    s.absarc(-1.34, 0.30, 0.40, 0, Math.PI, false);
    s.closePath();

    const geo = new THREE.ExtrudeGeometry(s, {
      depth: 0.16,
      bevelEnabled: true,
      bevelThickness: 0.025,
      bevelSize: 0.02,
      bevelSegments: 2,
    });
    geo.translate(0, 0, -0.08);
    geo.rotateY(-Math.PI / 2);
    geo.computeVertexNormals();
    return makeRoleMesh(geo, 'charredVehicle', {
      pos: [sideX, 0, 0],
      seed: sideX < 0 ? 0.31 : 0.46,
      occ: 0.78,
    });
  };

  root.add(makeSidePanel(-0.78));
  root.add(makeSidePanel(0.78));

  // Floor pan & rusted undercarriage belly connecting left & right sides (keeps interior hollow above y=0.36!)
  root.add(
    makeRoleMesh(new THREE.BoxGeometry(1.48, 0.14, 4.18), 'rustedRebar', {
      pos: [0, 0.32, 0],
      occ: 0.42,
    }),
  );

  // Rear trunk decklid & rear panel (+Z facing hero camera!) — dented, recessed rear tail fascia
  root.add(
    makeRoleMesh(createJaggedSlabGeometry(1.52, 0.11, 1.02, seed + 1, 0.07, 4, 1, 3), 'charredVehicle', {
      pos: [0, 0.86, 1.56],
      rot: [-0.04, 0, 0.015],
      seed: 0.58,
    }),
  );
  root.add(
    makeRoleMesh(new THREE.BoxGeometry(1.54, 0.56, 0.14), 'charredVehicle', {
      pos: [0, 0.58, 2.09],
      seed: 0.52,
    }),
  );
  // Recessed dark rear taillight & license plate channel
  root.add(
    makeRoleMesh(new THREE.BoxGeometry(1.44, 0.18, 0.07), 'darkInterior', {
      pos: [0, 0.69, 2.15],
      castShadow: false,
    }),
  );
  // Rear interior bulkhead separating trunk from hollow cabin
  root.add(
    makeRoleMesh(new THREE.BoxGeometry(1.46, 0.54, 0.14), 'darkInterior', {
      pos: [0, 0.62, 1.04],
      castShadow: false,
      occ: 0.35,
    }),
  );

  // Front engine bay: dark charred engine block + front radiator support + BUCKLED SLIGHTLY-AJAR HOOD!
  root.add(
    makeRoleMesh(createJaggedSlabGeometry(0.86, 0.46, 0.96, seed + 2, 0.14, 3, 2, 3), 'rustedRebar', {
      pos: [0, 0.58, -1.42],
      occ: 0.38,
    }),
  );
  root.add(
    makeRoleMesh(new THREE.BoxGeometry(1.52, 0.52, 0.14), 'charredVehicle', {
      pos: [0, 0.56, -2.08],
      seed: 0.36,
    }),
  );
  // Recessed dark front radiator grille & empty circular headlight sockets
  root.add(
    makeRoleMesh(new THREE.BoxGeometry(0.96, 0.22, 0.08), 'darkInterior', {
      pos: [0, 0.56, -2.14],
      castShadow: false,
    }),
  );
  const socketGeo = new THREE.CylinderGeometry(0.10, 0.10, 0.10, 10);
  socketGeo.rotateX(Math.PI / 2);
  root.add(makeRoleMesh(socketGeo, 'darkInterior', { pos: [-0.62, 0.60, -2.14], castShadow: false }));
  root.add(makeRoleMesh(socketGeo, 'darkInterior', { pos: [0.62, 0.60, -2.14], castShadow: false }));

  // Buckled, partially-ajar front hood propped up slightly at the nose!
  const hoodGeo = createJaggedSlabGeometry(1.48, 0.08, 1.34, seed + 3, 0.12, 5, 1, 5);
  root.add(
    makeRoleMesh(hoodGeo, 'charredVehicle', {
      pos: [0.02, 0.94, -1.44],
      rot: [-0.14, 0.03, -0.04],
      name: 'buckledHood',
      seed: 0.62,
    }),
  );

  // ---------------------------------------------------------------------------
  // HOLLOW INTERIOR CABIN DETAILS (visible right through shattered open windows!)
  // ---------------------------------------------------------------------------
  // Charred dashboard console
  root.add(
    makeRoleMesh(new THREE.BoxGeometry(1.42, 0.32, 0.36), 'darkInterior', {
      pos: [0, 0.78, -0.66],
      castShadow: false,
      occ: 0.32,
    }),
  );
  // Steering column & circular charred steering wheel rim
  const wheelRimGeo = new THREE.TorusGeometry(0.17, 0.022, 6, 14);
  root.add(
    makeRoleMesh(wheelRimGeo, 'rustedRebar', {
      pos: [-0.36, 0.88, -0.42],
      rot: [0.42, 0, 0],
      castShadow: false,
    }),
  );
  // Twin skeletal charred front seat frames (hollow silhouettes visible through rear/side glass!)
  for (const sx of [-0.36, 0.36]) {
    root.add(
      makeRoleMesh(new THREE.BoxGeometry(0.46, 0.14, 0.44), 'darkInterior', {
        pos: [sx, 0.50, 0.06],
        castShadow: false,
      }),
    );
    root.add(
      makeRoleMesh(new THREE.BoxGeometry(0.44, 0.54, 0.10), 'rustedRebar', {
        pos: [sx, 0.80, 0.24],
        rot: [0.16, 0, (sx < 0 ? 0.04 : -0.06)],
        castShadow: false,
      }),
    );
  }
  // Rear bench backrest frame
  root.add(
    makeRoleMesh(new THREE.BoxGeometry(1.32, 0.42, 0.14), 'darkInterior', {
      pos: [0, 0.76, 0.88],
      rot: [0.18, 0, 0],
      castShadow: false,
    }),
  );

  // Thin dented steel roof panel (truly thin 5.5 cm shell hovering over hollow cabin!)
  const roofGeo = createJaggedSlabGeometry(1.34, 0.055, 1.46, seed + 4, 0.14, 5, 1, 5);
  root.add(
    makeRoleMesh(roofGeo, 'charredVehicle', {
      pos: [0, 1.35, 0.14],
      rot: [0.02, 0, 0.025],
      name: 'dentedSedanRoof',
      seed: 0.68,
    }),
  );

  // Slender structural metallic A / B / C window pillars framing the completely OPEN blown-out windows!
  const pillars: Array<{ x: number; y: number; z: number; rx: number; rz: number; len: number; w: number }> = [
    // Slender sloped A-pillars
    { x: -0.71, y: 1.12, z: -0.66, rx: -0.68, rz: -0.14, len: 0.62, w: 0.06 },
    { x: 0.71, y: 1.12, z: -0.66, rx: -0.68, rz: 0.14, len: 0.62, w: 0.06 },
    // Slender center B-pillars
    { x: -0.72, y: 1.13, z: 0.14, rx: 0.0, rz: -0.14, len: 0.48, w: 0.075 },
    { x: 0.72, y: 1.13, z: 0.14, rx: 0.0, rz: 0.14, len: 0.48, w: 0.075 },
    // Sloped C-pillars
    { x: -0.70, y: 1.12, z: 0.96, rx: 0.72, rz: -0.14, len: 0.64, w: 0.11 },
    { x: 0.70, y: 1.12, z: 0.96, rx: 0.72, rz: 0.14, len: 0.64, w: 0.11 },
  ];
  for (const pp of pillars) {
    root.add(
      makeRoleMesh(new THREE.BoxGeometry(0.055, pp.len, pp.w), 'charredVehicle', {
        pos: [pp.x, pp.y, pp.z],
        rot: [pp.rx, 0, pp.rz],
        seed: 0.42,
      }),
    );
  }
  // Thin top roof side drip rails connecting A-B-C pillars
  root.add(makeRoleMesh(new THREE.BoxGeometry(0.06, 0.05, 1.48), 'charredVehicle', { pos: [-0.67, 1.34, 0.14] }));
  root.add(makeRoleMesh(new THREE.BoxGeometry(0.06, 0.05, 1.48), 'charredVehicle', { pos: [0.67, 1.34, 0.14] }));

  // Bent hanging rusted front & rear steel bumpers (partially detached on one side!)
  root.add(
    makeRoleMesh(createJaggedSlabGeometry(1.80, 0.16, 0.20, seed + 5, 0.14, 5, 1, 1), 'rustedRebar', {
      pos: [0.04, 0.30, 2.22],
      rot: [0.05, 0.06, -0.07],
      seed: 0.35,
    }),
  );
  root.add(
    makeRoleMesh(createJaggedSlabGeometry(1.78, 0.16, 0.20, seed + 6, 0.14, 5, 1, 1), 'rustedRebar', {
      pos: [-0.03, 0.29, -2.22],
      rot: [-0.04, -0.05, 0.06],
      seed: 0.38,
    }),
  );

  // 4 charred deflated tires + rusted spoked steel rims nestled inside wheel arches
  const tireGeo = new THREE.CylinderGeometry(0.30, 0.31, 0.22, 14);
  tireGeo.rotateZ(Math.PI / 2);
  const rimGeo = new THREE.CylinderGeometry(0.19, 0.19, 0.24, 10);
  rimGeo.rotateZ(Math.PI / 2);
  const hubGeo = new THREE.CylinderGeometry(0.06, 0.06, 0.26, 8);
  hubGeo.rotateZ(Math.PI / 2);

  const wheelCoords: Array<[number, number, number]> = [
    [-0.81, -1.34, 0.08],
    [0.81, -1.34, -0.06],
    [-0.81, 1.34, -0.04],
    [0.81, 1.34, 0.05],
  ];
  for (const [wx, wz, camber] of wheelCoords) {
    root.add(
      makeRoleMesh(tireGeo, 'utilityCable', {
        pos: [wx, 0.25, wz],
        rot: [0, 0, camber],
        occ: 0.42,
      }),
    );
    root.add(
      makeRoleMesh(rimGeo, 'rustedRebar', {
        pos: [wx, 0.25, wz],
        rot: [0, 0, camber],
        occ: 0.58,
      }),
    );
    root.add(
      makeRoleMesh(hubGeo, 'charredVehicle', {
        pos: [wx, 0.25, wz],
        rot: [0, 0, camber],
      }),
    );
  }

  // Banked granular masonry rubble chunks partially burying the lower sill & tires
  const burySpecs: Array<[number, number, number, number, number, number]> = [
    [0.95, 0.10, 1.65, 0.42, 0.18, 0.34],
    [0.98, 0.09, 0.45, 0.38, 0.16, 0.32],
    [0.92, 0.11, -0.95, 0.44, 0.19, 0.36],
    [-0.95, 0.09, 1.10, 0.36, 0.16, 0.30],
    [0.25, 0.08, 2.38, 0.46, 0.15, 0.32],
  ];
  burySpecs.forEach(([bx, by, bz, sx, sy, sz], i) => {
    root.add(
      makeRoleMesh(createJaggedSlabGeometry(sx, sy, sz, seed + 40 + i, 0.28, 3, 2, 3), i % 2 === 0 ? 'rubbleChunk' : 'brickMasonry', {
        pos: [bx, by, bz],
        rot: [0.12, i * 1.1, -0.08],
        occ: 0.65,
      }),
    );
  });

  return root;
}
