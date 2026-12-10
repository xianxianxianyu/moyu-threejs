import * as THREE from 'three';
import {
  Parts,
  T,
  lathe,
  rbox,
  roofGeometry,
  roofLine,
  roofSnowPillowGeometry,
  tagAsset,
  taperedTube,
  type RoofFace,
  type RoofOpts,
} from './util';

/**
 * Double-Eave Snow-Laden Mahavira Temple Hall (大雄宝殿 / 天王殿):
 * Modeled directly on `scene_thunderclap.jpg`, `entrance_2.jpg`, and `mahavira_hall.jpg`:
 *  - Stepped granite `须弥座` stone podium with recessed carving and front entrance steps
 *  - Deep recessed front timber colonnade (crimson-umber lacquer pillars, dark lattice doors, warm altar glow inside)
 *  - Sweeping lower curved Chinese eaves roof + projecting central ornate gable porch pediment (抱厦山花)
 *  - Upper double-eave hip-and-gable roof (重檐歇山顶) with upturned flying corners, ridge crests & thick snow pillows
 * Origin: center bottom of stone podium at y = 0.
 */
export function createMahaviraHall(): THREE.Group {
  const p = new Parts();

  const hallW = 15.2;
  const hallD = 9.2;
  const podH = 0.95;

  // 1. Granite Sumeru Podium (须弥座)
  p.add('graniteDark', rbox(hallW + 2.2, 0.34, hallD + 2.2, 0.03), T(0, 0, 0));
  p.add('graniteCarved', rbox(hallW + 1.7, 0.44, hallD + 1.7, 0.025), T(0, 0.34, 0));
  p.add('graniteDark', rbox(hallW + 2.0, 0.18, hallD + 2.0, 0.025), T(0, 0.78, 0));

  // Front podium entrance steps + recessed carved stone central `丹陛` medallion panel (flush with steps)
  for (let s = 0; s < 5; s++) {
    const sy = s * 0.19;
    const sz = hallD * 0.5 + 1.95 - s * 0.28;
    p.add('graniteCarved', rbox(5.4, 0.19, 0.34, 0.015), T(0, sy, sz));
  }
  p.add('graniteDark', rbox(1.45, 0.1, 1.38, 0.02), T(0, 0.42, hallD * 0.5 + 1.35, 0.54, 0, 0));
  p.add('graniteCarved', rbox(1.18, 0.06, 1.12, 0.015), T(0, 0.48, hallD * 0.5 + 1.35, 0.54, 0, 0));
  // Flanking stone stair cheek walls
  for (const sx of [-1, 1]) {
    p.add('graniteCarved', rbox(0.32, 0.85, 1.9, 0.02), T(sx * 2.85, 0, hallD * 0.5 + 1.35));
    p.add('snowDrift', rbox(0.28, 0.08, 1.82, 0.03), T(sx * 2.85, 0.85, hallD * 0.5 + 1.35));
  }

  // 2. Main Ground-Floor Hall Body (recessed behind deep front portico colonnade)
  const wallY = podH;
  const lowerH = 3.85;
  // Recessed interior hall volume (leaves a real 1.85 m deep shaded front colonnade)
  p.add('timberDark', rbox(hallW - 1.2, lowerH, hallD - 2.4, 0.03), T(0, wallY, -0.6));
  // Dark side/back masonry skirt walls + horizontal carved stone waist molding
  p.add('graniteDark', rbox(hallW - 1.0, 1.25, hallD - 2.2, 0.025), T(0, wallY, -0.6));
  p.add('graniteCarved', rbox(hallW - 0.85, 0.14, hallD - 2.05, 0.02), T(0, wallY + 1.22, -0.6));
  // Carved wooden pilasters and horizontal frieze framing the front recessed facade bays
  const facadeZ = hallD * 0.5 - 1.72;
  p.add('timberAged', rbox(hallW - 1.0, 0.26, 0.22, 0.02), T(0, wallY + lowerH - 0.35, facadeZ));
  for (const px of [-6.4, -3.5, -1.5, 1.5, 3.5, 6.4]) {
    p.add('timberAged', rbox(0.24, lowerH - 0.2, 0.22, 0.02), T(px, wallY, facadeZ));
  }

  // Front recessed lattice doors (隔扇门) & glowing warm amber sanctuary threshold inside
  const doorZ = hallD * 0.5 - 1.82;
  // Central open sanctuary doorway recess with warm Buddha altar depth glow
  p.add('timberDark', rbox(2.9, 3.05, 0.28, 0.02), T(0, wallY, doorZ - 0.1));
  p.add('altarWarm', rbox(1.95, 2.35, 0.08, 0.01), T(0, wallY + 0.15, doorZ - 0.32));
  // Carved timber doorway frame & mullion bars silhouetted over the warm glow
  for (const dx of [-0.92, -0.32, 0.32, 0.92]) {
    p.add('lacquerDeep', rbox(0.09, 2.75, 0.14, 0.01), T(dx, wallY + 0.05, doorZ));
  }
  for (const dy of [0.85, 1.65, 2.45]) {
    p.add('lacquerDeep', rbox(2.4, 0.09, 0.14, 0.01), T(0, wallY + dy, doorZ));
  }
  // Flanking lattice windows on left & right bays
  for (const bx of [-4.4, -2.55, 2.55, 4.4]) {
    p.add('timberAged', rbox(1.5, 2.35, 0.16, 0.015), T(bx, wallY + 0.65, doorZ));
    for (let m = -2; m <= 2; m++) {
      p.add('lacquerDeep', rbox(0.055, 2.25, 0.18, 0.008), T(bx + m * 0.28, wallY + 0.7, doorZ + 0.02));
    }
    // Subtle warm sanctuary candlelight peeking through adjacent lattice panels
    if (Math.abs(bx) < 3.0) {
      p.add('altarWarm', rbox(1.1, 1.5, 0.06, 0.01), T(bx, wallY + 0.95, doorZ - 0.08));
    }
  }

  // 3. Front & Perimeter Crimson-Umber Colonnade Pillars (大殿檐柱)
  const colXs = [-6.8, -4.3, -1.85, 1.85, 4.3, 6.8];
  const frontColZ = hallD * 0.5 + 0.12;
  for (const cx of colXs) {
    p.add('graniteCarved', new THREE.CylinderGeometry(0.32, 0.36, 0.24, 14), T(cx, wallY + 0.12, frontColZ));
    p.add('lacquerDeep', new THREE.CylinderGeometry(0.24, 0.27, lowerH - 0.18, 16), T(cx, wallY + 0.22 + (lowerH - 0.18) * 0.5, frontColZ));
    // Rear colonnade pillar
    p.add('lacquerDeep', new THREE.CylinderGeometry(0.24, 0.26, lowerH, 12), T(cx, wallY + lowerH * 0.5, -frontColZ));
  }

  // Lower eaves lintel beams + carved bracket sets (斗拱)
  const lowerEaveY = wallY + lowerH;
  p.add('timberDark', rbox(hallW + 0.4, 0.42, 0.48, 0.02), T(0, lowerEaveY - 0.22, frontColZ));
  p.add('timberDark', rbox(hallW + 0.4, 0.42, 0.48, 0.02), T(0, lowerEaveY - 0.22, -frontColZ));
  for (let i = -7; i <= 7; i++) {
    const bx = i * 1.02;
    p.add('timberAged', rbox(0.24, 0.24, 0.86, 0.015), T(bx, lowerEaveY + 0.04, frontColZ + 0.18));
    p.add('timberDark', rbox(0.34, 0.18, 1.12, 0.015), T(bx, lowerEaveY + 0.24, frontColZ + 0.28));
  }

  // 4. Lower Sweeping Chinese Roof (下檐) with upturned flying corners & thick snow pillows
  const lowW = hallW * 0.5 + 2.15;
  const lowD = hallD * 0.5 + 2.05;
  const upBodyW = hallW * 0.5 - 1.55;
  const upBodyD = hallD * 0.5 - 1.35;
  const lowerRoofOpts: RoofOpts = {
    baseY: lowerEaveY + 0.18,
    height: 1.95,
    power: 1.6,
    lift: 0.62,
    flare: 0.45,
    thickness: 0.22,
  };
  const lowerFaces: RoofFace[] = [
    { P0: new THREE.Vector2(-lowW, lowD), P1: new THREE.Vector2(lowW, lowD), Q0: new THREE.Vector2(-upBodyW, upBodyD), Q1: new THREE.Vector2(upBodyW, upBodyD) },
    { P0: new THREE.Vector2(lowW, -lowD), P1: new THREE.Vector2(-lowW, -lowD), Q0: new THREE.Vector2(upBodyW, -upBodyD), Q1: new THREE.Vector2(-upBodyW, -upBodyD) },
    { P0: new THREE.Vector2(-lowW, -lowD), P1: new THREE.Vector2(-lowW, lowD), Q0: new THREE.Vector2(-upBodyW, -upBodyD), Q1: new THREE.Vector2(-upBodyW, upBodyD) },
    { P0: new THREE.Vector2(lowW, lowD), P1: new THREE.Vector2(lowW, -lowD), Q0: new THREE.Vector2(upBodyW, upBodyD), Q1: new THREE.Vector2(upBodyW, -upBodyD) },
  ];
  const lrg = roofGeometry(lowerFaces, lowerRoofOpts, 18, 9);
  for (const g of lrg.tops) p.add('roofSlate', g);
  for (const g of lrg.undersides) p.add('timberDark', g);
  for (const g of lrg.edges) p.add('timberAged', g);
  for (const sg of roofSnowPillowGeometry(lowerFaces, lowerRoofOpts, 0.2, 0.06, 16, 8)) {
    p.add('roofSnow', sg);
  }
  // Hip corner ridges on lower roof
  for (const f of lowerFaces) {
    const hipCurve = new THREE.CatmullRomCurve3(roofLine(f, lowerRoofOpts, 1, 0, 1, 0.09, 10));
    p.add('roofSlate', taperedTube(hipCurve, 12, 6, (t) => 0.095 - 0.02 * t));
  }

  // 5. Iconic Projecting Front Central Gable Porch Pediment (抱厦山花 — signature silhouette in BOTH hero & entrance_2 refs!)
  const gableBaseY = lowerEaveY + 0.22;
  const gableW = 3.55;
  const gableFrontZ = lowD + 0.55;
  const gableBackZ = upBodyD + 0.2;
  const gableRoofOpts: RoofOpts = {
    baseY: gableBaseY,
    height: 2.35,
    power: 1.45,
    lift: 0.42,
    flare: 0.28,
    thickness: 0.18,
    center: new THREE.Vector2(0, (gableFrontZ + gableBackZ) * 0.5),
  };
  const gableFaces: RoofFace[] = [
    // Left pitched slope of central gable
    {
      P0: new THREE.Vector2(-gableW, gableBackZ),
      P1: new THREE.Vector2(-gableW, gableFrontZ),
      Q0: new THREE.Vector2(0, gableBackZ),
      Q1: new THREE.Vector2(0, gableFrontZ - 0.15),
    },
    // Right pitched slope of central gable
    {
      P0: new THREE.Vector2(gableW, gableFrontZ),
      P1: new THREE.Vector2(gableW, gableBackZ),
      Q0: new THREE.Vector2(0, gableFrontZ - 0.15),
      Q1: new THREE.Vector2(0, gableBackZ),
    },
  ];
  const grg = roofGeometry(gableFaces, gableRoofOpts, 12, 8);
  for (const g of grg.tops) p.add('roofSlate', g);
  for (const g of grg.undersides) p.add('timberDark', g);
  for (const g of grg.edges) p.add('timberAged', g);
  for (const sg of roofSnowPillowGeometry(gableFaces, gableRoofOpts, 0.15, 0.1, 10, 6)) {
    p.add('roofSnow', sg);
  }
  // Ornate carved gable pediment tympanum triangle & central sculpted bronze flame crest (脊饰)
  const tympShape = new THREE.Shape();
  tympShape.moveTo(-gableW * 0.85, 0);
  tympShape.lineTo(gableW * 0.85, 0);
  tympShape.lineTo(0, gableRoofOpts.height - 0.1);
  tympShape.closePath();
  const tympGeo = new THREE.ExtrudeGeometry(tympShape, { depth: 0.32, bevelEnabled: false });
  p.add('timberDark', tympGeo, T(0, gableBaseY + 0.08, gableFrontZ - 0.45));
  // Ornate curved front porch eave crest (matches the intricate dark carving above entrance in both refs!)
  p.add('timberAged', rbox(4.8, 0.34, 0.36, 0.03), T(0, gableBaseY - 0.12, gableFrontZ - 0.15));
  const crestJewel = lathe(
    [
      [0.34, 0],
      [0.42, 0.16],
      [0.3, 0.38],
      [0.18, 0.62],
      [0.02, 0.82],
    ],
    14,
  );
  p.add('bronzeAged', crestJewel, T(0, gableBaseY + 0.12, gableFrontZ + 0.06));
  // Central gable peak finial
  p.add('bronzeGold', new THREE.OctahedronGeometry(0.18, 1), T(0, gableBaseY + gableRoofOpts.height + 0.24, gableFrontZ - 0.15));

  // 6. Upper Clerestory Gallery & Double-Eave Roof (重檐歇山顶)
  const upperWallY = lowerEaveY + 1.85;
  const upperWallH = 1.65;
  p.add('timberDark', rbox(upBodyW * 2, upperWallH, upBodyD * 2, 0.03), T(0, upperWallY, 0));
  // Clerestory bracket belt & horizontal frieze
  for (let i = -5; i <= 5; i++) {
    p.add('timberAged', rbox(0.24, 0.26, 0.72, 0.015), T(i * 1.05, upperWallY + upperWallH - 0.12, upBodyD + 0.12));
  }
  const upEaveW = upBodyW + 2.05;
  const upEaveD = upBodyD + 1.95;
  const ridgeHalfW = upBodyW - 0.9;
  const upperRoofOpts: RoofOpts = {
    baseY: upperWallY + upperWallH - 0.05,
    height: 2.35,
    power: 1.55,
    lift: 0.68,
    flare: 0.48,
    thickness: 0.22,
  };
  const upperFaces: RoofFace[] = [
    { P0: new THREE.Vector2(-upEaveW, upEaveD), P1: new THREE.Vector2(upEaveW, upEaveD), Q0: new THREE.Vector2(-ridgeHalfW, 0), Q1: new THREE.Vector2(ridgeHalfW, 0) },
    { P0: new THREE.Vector2(upEaveW, -upEaveD), P1: new THREE.Vector2(-upEaveW, -upEaveD), Q0: new THREE.Vector2(ridgeHalfW, 0), Q1: new THREE.Vector2(-ridgeHalfW, 0) },
    { P0: new THREE.Vector2(-upEaveW, -upEaveD), P1: new THREE.Vector2(-upEaveW, upEaveD), Q0: new THREE.Vector2(-ridgeHalfW, 0), Q1: new THREE.Vector2(-ridgeHalfW, 0) },
    { P0: new THREE.Vector2(upEaveW, upEaveD), P1: new THREE.Vector2(upEaveW, -upEaveD), Q0: new THREE.Vector2(ridgeHalfW, 0), Q1: new THREE.Vector2(ridgeHalfW, 0) },
  ];
  const urg = roofGeometry(upperFaces, upperRoofOpts, 18, 10);
  for (const g of urg.tops) p.add('roofSlate', g);
  for (const g of urg.undersides) p.add('timberDark', g);
  for (const g of urg.edges) p.add('timberAged', g);
  for (const sg of roofSnowPillowGeometry(upperFaces, upperRoofOpts, 0.24, 0.05, 16, 8)) {
    p.add('roofSnow', sg);
  }
  // Upper hip corner ridges & guardian animal silhouettes (脊兽)
  for (const f of upperFaces) {
    const hipCurve = new THREE.CatmullRomCurve3(roofLine(f, upperRoofOpts, 1, 0, 1, 0.1, 10));
    p.add('roofSlate', taperedTube(hipCurve, 12, 6, (t) => 0.1 - 0.02 * t));
  }
  // Main crown ridge beam + twin dragon-tail `鸱吻` ornaments + central pagoda jewel
  const crownY = upperRoofOpts.baseY + upperRoofOpts.height;
  p.add('roofSlate', rbox(ridgeHalfW * 2 + 0.4, 0.36, 0.38, 0.04), T(0, crownY - 0.06, 0));
  p.add('snowDrift', rbox(ridgeHalfW * 2 - 0.2, 0.1, 0.3, 0.03), T(0, crownY + 0.26, 0));
  for (const sx of [-1, 1]) {
    const chiwen = lathe(
      [
        [0.18, 0],
        [0.24, 0.22],
        [0.19, 0.48],
        [0.26, 0.7],
        [0.11, 0.85],
      ],
      10,
    );
    p.add('bronzeAged', chiwen, T(sx * ridgeHalfW, crownY + 0.12, 0));
  }
  p.add('bronzeGold', lathe([[0.22, 0], [0.28, 0.15], [0.16, 0.42], [0.02, 0.62]], 12), T(0, crownY + 0.22, 0));

  const root = p.build('mahaviraTempleHall');
  const box = new THREE.Box3().setFromObject(root);
  const size = box.getSize(new THREE.Vector3());
  const contacts = [
    new THREE.Vector3(0, 0, 0),
    new THREE.Vector3(-hallW * 0.5, 0, -hallD * 0.5),
    new THREE.Vector3(hallW * 0.5, 0, -hallD * 0.5),
    new THREE.Vector3(-hallW * 0.5, 0, hallD * 0.5),
    new THREE.Vector3(hallW * 0.5, 0, hallD * 0.5),
  ];
  return tagAsset(root, { id: 'mahaviraTempleHall', version: 1, realDims: [size.x, size.y, size.z] }, contacts);
}
