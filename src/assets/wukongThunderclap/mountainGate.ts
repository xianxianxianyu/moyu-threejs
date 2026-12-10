import * as THREE from 'three';
import {
  Parts,
  T,
  lathe,
  prism,
  rbox,
  roofGeometry,
  roofSnowPillowGeometry,
  tagAsset,
  taperedTube,
  type RoofFace,
  type RoofOpts,
} from './util';

/**
 * Monumental Wooden Mountain Gate Portico (山门殿门廊):
 * Frames the Hero camera with massive dark weathered timber columns on carved stone drum plinths,
 * heavy overhead lintel beams + carved bracket sets (斗拱), overhanging curved Chinese tiled roof eaves
 * loaded with snow pillows, and flanking sculpted granite guard walls / dragon newels.
 * Origin: center of portico floor at y = 0.
 */
export function createMountainGatePortico(): THREE.Group {
  const p = new Parts();
  const halfSpanX = 4.05;
  const frontZ = -1.2; // courtyard side (world z ~ 11.4 -> frames hero left/right edges!)
  const backZ = 4.0; // rear side behind camera (world z ~ 16.6)
  const colH = 5.45;
  const colR = 0.48;

  // 1. Massive circular weathered timber portico columns + carved granite drum bases (柱础)
  const colCoords: [number, number][] = [
    [-halfSpanX, frontZ],
    [halfSpanX, frontZ],
    [-halfSpanX, backZ],
    [halfSpanX, backZ],
    [-halfSpanX - 1.9, frontZ + 0.5],
    [halfSpanX + 1.9, frontZ + 0.5],
  ];

  for (const [cx, cz] of colCoords) {
    // Stepped square granite base pad
    p.add('graniteDark', rbox(1.36, 0.24, 1.36, 0.03), T(cx, 0, cz));
    // Carved lotus drum plinth (柱础)
    const drum = lathe(
      [
        [0.64, 0],
        [0.62, 0.14],
        [0.56, 0.28],
        [0.59, 0.36],
        [0.51, 0.44],
      ],
      20,
    );
    p.add('graniteCarved', drum, T(cx, 0.24, cz));
    // Massive tapering timber shaft with slight entasis
    const shaft = lathe(
      [
        [colR, 0],
        [colR * 1.02, colH * 0.22],
        [colR * 0.96, colH * 0.72],
        [colR * 0.91, colH],
      ],
      20,
    );
    p.add('timberDark', shaft, T(cx, 0.66, cz));
    // Capital collar ring + bronze strapping band
    p.add('bronzeAged', new THREE.CylinderGeometry(colR * 1.04, colR * 1.04, 0.12, 20), T(cx, 0.95, cz));
    p.add('timberAged', rbox(1.12, 0.24, 1.12, 0.025), T(cx, colH + 0.52, cz));
  }

  // 2. Heavy overhead lintel beams (额枋 / 普拍枋) & side tie-beams
  const beamY = colH - 0.15;
  p.add('timberDark', rbox(halfSpanX * 2 + 4.4, 0.54, 0.68, 0.03), T(0, beamY, frontZ));
  p.add('timberAged', rbox(halfSpanX * 2 + 4.0, 0.32, 0.52, 0.02), T(0, beamY - 0.44, frontZ));
  p.add('timberDark', rbox(halfSpanX * 2 + 4.4, 0.54, 0.68, 0.03), T(0, beamY, backZ));
  // Longitudinal side eaves beams connecting front & rear columns
  for (const sx of [-1, 1]) {
    p.add('timberDark', rbox(0.62, 0.56, backZ - frontZ + 2.4, 0.03), T(sx * halfSpanX, beamY, (frontZ + backZ) * 0.5));
    // Dark wooden ceiling rafters / purlins spanning the portico
    for (let rz = frontZ - 0.8; rz <= backZ + 0.6; rz += 0.85) {
      p.add('timberDark', rbox(halfSpanX * 2 + 3.6, 0.18, 0.18, 0.015), T(0, beamY + 0.58, rz));
    }
  }

  // 3. Carved bracket clusters (斗拱) along front & rear lintels
  for (const bz of [frontZ, backZ]) {
    for (let i = -5; i <= 5; i++) {
      const bx = i * 1.18;
      p.add('timberAged', rbox(0.32, 0.22, 0.78, 0.02), T(bx, beamY + 0.46, bz - 0.12));
      p.add('timberDark', rbox(0.46, 0.18, 1.15, 0.02), T(bx, beamY + 0.68, bz - 0.22));
      p.add('timberAged', rbox(0.24, 0.16, 1.48, 0.018), T(bx, beamY + 0.84, bz - 0.3));
    }
  }

  // 4. Sweeping overhanging curved Chinese gate roof (歇山顶) with thick snow pillows
  const rw = halfSpanX + 3.1;
  const rdFront = frontZ - 2.35; // projects deeply forward for dramatic shadow & lantern hang
  const rdBack = backZ + 2.1;
  const ridgeX = halfSpanX + 0.8;
  const ridgeZ = (frontZ + backZ) * 0.5;
  const roofOpts: RoofOpts = {
    baseY: beamY + 0.78,
    height: 2.35,
    power: 1.55,
    lift: 0.58,
    flare: 0.42,
    thickness: 0.24,
    center: new THREE.Vector2(0, ridgeZ),
  };
  const faces: RoofFace[] = [
    // Front courtyard-facing slope
    {
      P0: new THREE.Vector2(-rw, rdFront),
      P1: new THREE.Vector2(rw, rdFront),
      Q0: new THREE.Vector2(-ridgeX, ridgeZ),
      Q1: new THREE.Vector2(ridgeX, ridgeZ),
    },
    // Rear slope
    {
      P0: new THREE.Vector2(rw, rdBack),
      P1: new THREE.Vector2(-rw, rdBack),
      Q0: new THREE.Vector2(ridgeX, ridgeZ),
      Q1: new THREE.Vector2(-ridgeX, ridgeZ),
    },
    // Left hip
    {
      P0: new THREE.Vector2(-rw, rdBack),
      P1: new THREE.Vector2(-rw, rdFront),
      Q0: new THREE.Vector2(-ridgeX, ridgeZ),
      Q1: new THREE.Vector2(-ridgeX, ridgeZ),
    },
    // Right hip
    {
      P0: new THREE.Vector2(rw, rdFront),
      P1: new THREE.Vector2(rw, rdBack),
      Q0: new THREE.Vector2(ridgeX, ridgeZ),
      Q1: new THREE.Vector2(ridgeX, ridgeZ),
    },
  ];
  const rg = roofGeometry(faces, roofOpts, 18, 10);
  for (const g of rg.tops) p.add('roofSlate', g);
  for (const g of rg.undersides) p.add('timberDark', g);
  for (const g of rg.edges) p.add('timberAged', g);
  // Sculpted snow blanket pillows on top of gate roof
  for (const sg of roofSnowPillowGeometry(faces, roofOpts, 0.22, 0.08, 16, 8)) {
    p.add('roofSnow', sg);
  }
  // Main roof ridge beam & end finials (鸱吻)
  p.add('roofSlate', rbox(ridgeX * 2 + 0.3, 0.34, 0.36, 0.04), T(0, roofOpts.baseY + roofOpts.height - 0.05, ridgeZ));
  for (const sx of [-1, 1]) {
    p.add('bronzeAged', rbox(0.32, 0.65, 0.34, 0.04), T(sx * ridgeX, roofOpts.baseY + roofOpts.height + 0.15, ridgeZ));
  }

  // 5. Flanking carved granite gate wing walls & sculpted stone guardian pillar bases
  for (const sx of [-1, 1]) {
    // Low stone plinth wall wrapping the outer gate side
    p.add('graniteDark', rbox(1.5, 1.35, 3.8, 0.03), T(sx * (halfSpanX + 0.65), 0, frontZ + 0.8));
    // Carved stone gate flank pier with beveled cap & sculpted lotus finial (cleanly flanking outer edge)
    const nx = sx * (halfSpanX + 0.35);
    const nz = frontZ - 1.15;
    p.add('graniteDark', rbox(0.86, 1.55, 0.86, 0.03), T(nx, 0, nz));
    p.add('graniteCarved', rbox(1.02, 0.2, 1.02, 0.025), T(nx, 1.54, nz));
    const scrollFinial = lathe(
      [
        [0.34, 0],
        [0.38, 0.14],
        [0.26, 0.34],
        [0.31, 0.52],
        [0.18, 0.74],
        [0.03, 0.92],
      ],
      14,
    );
    p.add('graniteCarved', scrollFinial, T(nx, 1.74, nz));
  }

  const root = p.build('mountainGatePortico');
  const box = new THREE.Box3().setFromObject(root);
  const size = box.getSize(new THREE.Vector3());
  const contacts: THREE.Vector3[] = colCoords.map(([cx, cz]) => new THREE.Vector3(cx, 0, cz));
  return tagAsset(root, { id: 'mountainGatePortico', version: 1, realDims: [size.x, size.y, size.z] }, contacts);
}

/**
 * Hanging Ornate Bronze Hexagonal Temple Eaves Lantern (挂檐六角青铜宫灯):
 * Origin at top hanging mount (y = 0); hangs downward to y = -1.38 m.
 * Placed at upper-left and upper-right corners of the gate portico eaves.
 */
export function createHangingBronzeLantern(): THREE.Group {
  const p = new Parts();

  // Suspension forged bronze rod + chain links from eaves beam down to canopy
  p.add('bronzeAged', new THREE.CylinderGeometry(0.022, 0.022, 0.38, 10), T(0, -0.19, 0));
  for (let i = 0; i < 3; i++) {
    p.add('bronzeAged', new THREE.TorusGeometry(0.035, 0.011, 8, 14), T(0, -0.08 - i * 0.09, 0, 0, (i % 2) * Math.PI * 0.5, 0));
  }

  // Ornate top lotus finial
  const finial = lathe(
    [
      [0.01, 0],
      [0.06, -0.05],
      [0.04, -0.1],
      [0.11, -0.16],
      [0.09, -0.2],
    ],
    14,
  );
  p.add('bronzeGold', finial, T(0, -0.34, 0));

  // Sweeping hexagonal upturned canopy roof
  const roofY = -0.7;
  const rOut = 0.34;
  const rTop = 0.09;
  const hexFaces: RoofFace[] = [];
  for (let i = 0; i < 6; i++) {
    const a0 = (i / 6) * Math.PI * 2 + Math.PI / 6;
    const a1 = ((i + 1) / 6) * Math.PI * 2 + Math.PI / 6;
    hexFaces.push({
      P0: new THREE.Vector2(Math.cos(a0) * rOut, Math.sin(a0) * rOut),
      P1: new THREE.Vector2(Math.cos(a1) * rOut, Math.sin(a1) * rOut),
      Q0: new THREE.Vector2(Math.cos(a0) * rTop, Math.sin(a0) * rTop),
      Q1: new THREE.Vector2(Math.cos(a1) * rTop, Math.sin(a1) * rTop),
    });
  }
  const ro: RoofOpts = { baseY: roofY, height: 0.22, power: 1.5, lift: 0.08, flare: 0.05, thickness: 0.03 };
  const rg = roofGeometry(hexFaces, ro, 6, 4);
  for (const g of [...rg.tops, ...rg.undersides, ...rg.edges]) p.add('bronzeAged', g);

  // Hexagonal openwork lantern cage: 6 curved corner bronze ribs + top/bottom collars
  p.add('bronzeAged', prism(6, 0.24, 0.06, 0.008, Math.PI / 6), T(0, -0.76, 0));
  p.add('bronzeAged', prism(6, 0.21, 0.07, 0.008, Math.PI / 6), T(0, -1.16, 0));
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2 + Math.PI / 6;
    const rib = new THREE.CatmullRomCurve3([
      new THREE.Vector3(Math.cos(a) * 0.22, -0.73, Math.sin(a) * 0.22),
      new THREE.Vector3(Math.cos(a) * 0.245, -0.94, Math.sin(a) * 0.245),
      new THREE.Vector3(Math.cos(a) * 0.19, -1.14, Math.sin(a) * 0.19),
    ]);
    p.add('bronzeAged', taperedTube(rib, 8, 6, () => 0.018));
    // Hanging eave bell-scroll tip on each corner
    p.add('bronzeGold', new THREE.OctahedronGeometry(0.025, 0), T(Math.cos(a) * 0.36, -0.66, Math.sin(a) * 0.36));
  }

  // Warm recessed amber candle flame core glowing softly inside the bronze cage
  const core = lathe(
    [
      [0.01, 0],
      [0.085, 0.05],
      [0.095, 0.16],
      [0.065, 0.28],
      [0.01, 0.33],
    ],
    12,
  );
  p.add('flame', core, T(0, -1.1, 0));

  // Sculpted lower bronze lotus pendant & tassel
  const pendant = lathe(
    [
      [0.18, 0],
      [0.14, -0.05],
      [0.07, -0.11],
      [0.035, -0.17],
      [0.05, -0.21],
      [0.008, -0.26],
    ],
    14,
  );
  p.add('bronzeAged', pendant, T(0, -1.15, 0));

  const root = p.build('hangingBronzeLantern');
  const box = new THREE.Box3().setFromObject(root);
  const size = box.getSize(new THREE.Vector3());
  return tagAsset(root, { id: 'hangingBronzeLantern', version: 1, realDims: [size.x, size.y, size.z] }, [
    new THREE.Vector3(0, 0, 0),
  ]);
}

/**
 * Carved Stone Lotus-Bud Guardian Pedestal (石雕莲花宝珠柱础座):
 * Directly matches the twin monumental dark granite plinths topped with lotus-bud flame jewels
 * flanking the foreground courtyard axis in `scene_thunderclap.jpg`.
 * Origin: center bottom at y = 0.
 */
export function createLotusGuardianPedestal(): THREE.Group {
  const p = new Parts();

  // 1. Stepped square ashlar granite masonry plinth (h = 1.68 m)
  p.add('graniteDark', rbox(2.06, 0.28, 2.06, 0.028), T(0, 0, 0));
  p.add('graniteCarved', rbox(1.88, 0.16, 1.88, 0.024), T(0, 0.28, 0));
  // Main stone block courses (4 distinct dressed ashlar tiers with mortar inset)
  for (let row = 0; row < 4; row++) {
    const ry = 0.44 + row * 0.26;
    const inset = row === 1 || row === 2 ? 0.04 : 0;
    p.add('graniteDark', rbox(1.78 - inset, 0.245, 1.78 - inset, 0.022), T(0, ry, 0));
  }
  // Carved recessed relief border panels on all 4 faces
  for (let side = 0; side < 4; side++) {
    const a = (side * Math.PI) / 2;
    const px = Math.sin(a) * 0.89;
    const pz = Math.cos(a) * 0.89;
    p.add('graniteCarved', rbox(1.36, 0.72, 0.08, 0.02), T(px, 0.62, pz, 0, a, 0));
  }
  // Projecting molded cornice cap (须弥座顶盖)
  p.add('graniteCarved', rbox(1.94, 0.12, 1.94, 0.025), T(0, 1.48, 0));
  p.add('graniteDark', rbox(2.08, 0.14, 2.08, 0.028), T(0, 1.6, 0));
  // Wind-caught snow rim resting on the flat plinth top shelf around the lotus collar
  p.add('snowDrift', rbox(1.96, 0.06, 1.96, 0.03), T(0, 1.72, 0));

  // 2. Carved lotus-petal collar base (仰莲座)
  const collarY = 1.74;
  p.add('graniteDark', prism(8, 0.62, 0.14, 0.02, Math.PI / 8), T(0, collarY, 0));
  // 12 sculpted overlapping upward-curling granite lotus petals
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    const petal = lathe(
      [
        [0.02, 0],
        [0.14, 0.08],
        [0.16, 0.2],
        [0.1, 0.34],
        [0.01, 0.42],
      ],
      10,
    );
    p.add(
      'graniteCarved',
      petal,
      T(Math.cos(a) * 0.44, collarY + 0.06, Math.sin(a) * 0.44, Math.sin(a) * 0.18, -a, -Math.cos(a) * 0.18, 0.85, 1.0, 0.62),
    );
  }

  // 3. Iconic sculpted stone lotus-bud / flame-jewel finial (宝珠 / 莲花苞)
  // Full-bodied rounded base tapering upward into a pointed sacred bud silhouette
  const bud = lathe(
    [
      [0.44, 0.0],
      [0.48, 0.18],
      [0.52, 0.42],
      [0.51, 0.68],
      [0.45, 0.94],
      [0.34, 1.18],
      [0.2, 1.38],
      [0.08, 1.5],
      [0.01, 1.56],
    ],
    24,
  );
  p.add('graniteDark', bud, T(0, collarY + 0.08, 0));

  // Subtle vertical carved flute ribs around the lotus bud for tactile chisel relief
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    const ribCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(Math.cos(a) * 0.47, collarY + 0.25, Math.sin(a) * 0.47),
      new THREE.Vector3(Math.cos(a) * 0.52, collarY + 0.65, Math.sin(a) * 0.52),
      new THREE.Vector3(Math.cos(a) * 0.36, collarY + 1.15, Math.sin(a) * 0.36),
      new THREE.Vector3(Math.cos(a) * 0.12, collarY + 1.48, Math.sin(a) * 0.12),
    ]);
    p.add('graniteCarved', taperedTube(ribCurve, 10, 6, (t) => 0.032 * (1 - 0.55 * t)));
  }

  const root = p.build('lotusGuardianPedestal');
  const box = new THREE.Box3().setFromObject(root);
  const size = box.getSize(new THREE.Vector3());
  const contacts = [
    new THREE.Vector3(0, 0, 0),
    new THREE.Vector3(-0.95, 0, -0.95),
    new THREE.Vector3(0.95, 0, -0.95),
    new THREE.Vector3(-0.95, 0, 0.95),
    new THREE.Vector3(0.95, 0, 0.95),
  ];
  return tagAsset(root, { id: 'lotusGuardianPedestal', version: 1, realDims: [size.x, size.y, size.z] }, contacts);
}
