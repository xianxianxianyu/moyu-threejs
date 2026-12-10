import * as THREE from 'three';
import {
  PurpleCloudParts,
  lathe,
  rbox,
  rng,
  roofGeometry,
  roofLine,
  roofPoint,
  T,
  tagAsset,
  taperedTube,
  type RoofFace,
  type RoofOpts,
} from './util';

export interface DaoistPavilionResult {
  group: THREE.Group;
  /** Local-space positions of warm Daoist eaves lanterns & interior sanctuary lights. */
  lanternPositions: THREE.Vector3[];
  /** Local-space positions on the grey tiled roof slope for scattering fallen golden autumn leaves. */
  roofLeafSpots: Array<{ pos: THREE.Vector3; normal: THREE.Vector3 }>;
}

/** 拱 arm with rounded 卷杀 lower ends. */
function armGeo(len: number, h: number, w: number): THREE.BufferGeometry {
  const s = new THREE.Shape();
  const r = Math.min(h * 0.7, len * 0.22);
  s.moveTo(-len / 2, h);
  s.lineTo(len / 2, h);
  s.lineTo(len / 2, h - r * 0.35);
  s.quadraticCurveTo(len / 2 - r * 0.1, 0, len / 2 - r, 0);
  s.lineTo(-len / 2 + r, 0);
  s.quadraticCurveTo(-len / 2 + r * 0.1, 0, -len / 2, h - r * 0.35);
  s.closePath();
  const g = new THREE.ExtrudeGeometry(s, { depth: w, bevelEnabled: false, curveSegments: 4 });
  g.translate(0, 0, -w / 2);
  return g;
}

/** 斗 block: square cap with tapered bottom. */
function douGeo(size: number, h: number): THREE.BufferGeometry {
  return new THREE.CylinderGeometry(size * 0.7071, size * 0.5, h, 4, 1)
    .rotateY(Math.PI / 4)
    .translate(0, h / 2, 0);
}

/** Ornate 2-tier Daoist 斗拱 (dougong) bracket set projecting outward along `yaw`. */
function addBracketSet(p: PurpleCloudParts, x: number, y0: number, z: number, yaw: number) {
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  const M = (lx: number, ly: number, lz: number, ry = 0) =>
    T(x + lx * c + lz * s, y0 + ly, z - lx * s + lz * c, 0, yaw + ry, 0);

  p.add('darkPavilionTimber', douGeo(0.24, 0.14), M(0, 0, 0));
  p.add('darkPavilionTimber', armGeo(0.62, 0.10, 0.10), M(0, 0.11, 0));
  p.add('darkPavilionTimber', armGeo(0.56, 0.10, 0.10), M(0, 0.11, 0.09, Math.PI / 2));
  for (const [lx, lz] of [[-0.24, 0], [0.24, 0], [0, 0.24]]) {
    p.add('darkPavilionTimber', douGeo(0.13, 0.08), M(lx, 0.20, lz));
  }
  p.add('darkPavilionTimber', armGeo(0.68, 0.10, 0.10), M(0, 0.27, 0.06, Math.PI / 2));
  p.add('darkPavilionTimber', armGeo(0.76, 0.10, 0.10), M(0, 0.29, 0.30));
  for (const lx of [-0.30, 0, 0.30]) {
    p.add('darkPavilionTimber', douGeo(0.12, 0.08), M(lx, 0.38, 0.30));
  }
  p.add('darkPavilionTimber', armGeo(0.42, 0.09, 0.09), M(0, 0.40, 0.04, Math.PI / 2));
}

/** Traditional Chinese Daoist carved lattice window/door panel (格子门窗). */
function addLatticePanel(
  p: PurpleCloudParts,
  w: number,
  h: number,
  m: THREE.Matrix4,
  nx = 4,
  ny = 7,
) {
  const f = 0.065;
  const bar = 0.022;
  const d = 0.055;
  const add = (g: THREE.BufferGeometry, lx: number, ly: number) =>
    p.add('darkPavilionTimber', g, new THREE.Matrix4().multiplyMatrices(m, T(lx, ly, 0)));

  add(new THREE.BoxGeometry(w, f, d), 0, f / 2);
  add(new THREE.BoxGeometry(w, f, d), 0, h - f / 2);
  add(new THREE.BoxGeometry(f, h, d), -w / 2 + f / 2, h / 2);
  add(new THREE.BoxGeometry(f, h, d), w / 2 - f / 2, h / 2);
  // Lower wainscot kick-panel (裙板)
  add(new THREE.BoxGeometry(w - 2 * f, h * 0.32, d * 0.65), 0, h * 0.17);
  add(new THREE.BoxGeometry(w - 2 * f, f * 0.8, d), 0, h * 0.34);
  // Upper open muntin lattice bars
  const latH = h * 0.60;
  const latBot = h * 0.36;
  for (let i = 1; i <= nx; i++) {
    add(new THREE.BoxGeometry(bar, latH, d * 0.6), -w / 2 + (w * i) / (nx + 1), latBot + latH / 2);
  }
  for (let j = 1; j <= ny; j++) {
    add(new THREE.BoxGeometry(w - 2 * f, bar, d * 0.6), 0, latBot + (latH * j) / (ny + 1));
  }
}

/**
 * Traditional Grey-Tiled Daoist Courtyard Pavilion (紫云观古廊亭) — modeled on `steam_2.jpg`.
 *
 * Dimensions: ~10.4 W × 6.5 H × 6.0 D (1 unit = 1 m, origin = bottom-center of plinth, front faces +Z).
 * Features:
 * - Stepped weathered granite stone foundation terrace (`台基`) with central carved steps & cheek stones;
 * - Deep recessed shaded timber veranda (`廊檐`, 1.95 m deep) with 4 cylindrical dark pillars on stone bases,
 *   open framed side-courtyard doorway letting sunlit autumn valley glimpse through on the far right;
 * - Carved lattice window panels, heavy tie beams (`额枋`), hanging fretwork (`挂落`), exposed rows of
 *   slanted dark timber rafters (`椽子`), and ornate 2-tier `斗拱` bracket sets;
 * - Sweeping curved charcoal-grey tiled roof (`歇山/庑殿` profile with upturned `飞檐` eaves), dense
 *   cylindrical `筒瓦` tile ribs, carved round `瓦当` eave medallions, `滴水` drip tabs, hip ridges with
 *   guardian figures (`走兽`), and central ridge (`正脊`) with `鸱吻` finials;
 * - Hanging warm timber-framed Daoist eaves lanterns.
 */
export function createDaoistPavilion(): DaoistPavilionResult {
  const p = new PurpleCloudParts();
  const r = rng(9042);

  const BASE_H = 0.62;
  const PLAT_W = 9.2;
  const PLAT_D = 5.2;
  const COL_Y_TOP = 3.55;
  const COL_H = COL_Y_TOP - BASE_H;
  const FRONT_Z = 2.15;
  const WALL_Z = 0.20; // Recessed 1.95 m behind front pillars for authentic deep shadowed veranda!
  const BACK_Z = -2.15;
  const COL_XS = [-4.05, -1.45, 1.45, 4.05];

  // ---- 1. Multi-tier weathered granite stone platform (台基) & courtyard steps ----
  p.add('flagstone', rbox(PLAT_W + 0.36, 0.24, PLAT_D + 0.36, 0.03), T(0, -0.02, 0));
  p.add('flagstone', rbox(PLAT_W + 0.14, 0.22, PLAT_D + 0.14, 0.025), T(0, 0.22, 0));
  p.add('flagstone', rbox(PLAT_W, 0.18, PLAT_D, 0.025), T(0, 0.44, 0));

  // Flagstone veranda paving slabs on top of platform
  for (let ix = -4; ix <= 4; ix++) {
    for (let iz = -2; iz <= 2; iz++) {
      p.add('flagstone', rbox(0.96, 0.04, 0.96, 0.012), T(ix * 1.0, BASE_H - 0.02, iz * 1.0));
    }
  }

  // Central carved stone courtyard steps (3 risers descending into +Z courtyard)
  const stepW = 2.8;
  for (let s = 0; s < 3; s++) {
    const sy = (2 - s) * 0.20;
    const sz = PLAT_D / 2 + 0.26 + s * 0.38;
    p.add('stoneCarved', rbox(stepW, 0.20, 0.40, 0.018), T(0, sy, sz));
  }
  // Flanking sloped cheek stones (垂带石)
  for (const sx of [-1, 1]) {
    p.add('stoneCarved', rbox(0.24, 0.56, 1.32, 0.02), T(sx * (stepW / 2 + 0.14), 0.0, PLAT_D / 2 + 0.58));
  }

  // ---- 2. Stone column plinths (柱础) & massive dark timber pillars (廊柱) ----
  const addColumn = (cx: number, cz: number) => {
    // Carved lotus-drum stone plinth base
    p.add(
      'stoneCarved',
      lathe(
        [
          [0.0, 0],
          [0.24, 0],
          [0.25, 0.06],
          [0.22, 0.12],
          [0.19, 0.18],
          [0.0, 0.18],
        ],
        20,
      ),
      T(cx, BASE_H, cz),
    );
    // Slightly entasis-tapered dark timber pillar
    p.add(
      'darkPavilionTimber',
      lathe(
        [
          [0.0, 0.18],
          [0.155, 0.18],
          [0.152, COL_H * 0.5],
          [0.140, COL_H],
          [0.0, COL_H],
        ],
        20,
      ),
      T(cx, BASE_H, cz),
    );
  };

  for (const cx of COL_XS) {
    addColumn(cx, FRONT_Z);
    addColumn(cx, BACK_Z);
  }
  // Recessed inner veranda wall columns
  for (const cx of [-4.05, -1.45, 1.45]) {
    addColumn(cx, WALL_Z);
  }

  // ---- 3. Recessed shadowed veranda walls, open archway peek & carved lattice bays ----
  // Left & center bay recessed timber+plaster hall wall (at WALL_Z = 0.20 -> 1.95 m deep veranda!)
  const lowerWallH = 0.85;
  // Left bay: plaster lower wall + carved lattice window above
  p.add('plasterWall', rbox(2.45, lowerWallH, 0.22, 0.015), T(-2.75, BASE_H, WALL_Z));
  addLatticePanel(p, 2.35, COL_H - lowerWallH - 0.22, T(-2.75, BASE_H + lowerWallH, WALL_Z), 5, 5);

  // Center bay: dark timber threshold + double-leaf open Daoist doorway revealing deep shadowed sanctuary interior!
  p.add('darkPavilionTimber', rbox(2.75, 0.12, 0.18, 0.012), T(0, BASE_H, WALL_Z));
  for (const sx of [-1, 1]) {
    // Side narrow lattice panels flanking central open portal
    addLatticePanel(p, 0.56, COL_H - 0.22, T(sx * 1.12, BASE_H, WALL_Z), 2, 7);
    // Inward-swung open double doors
    const hinge = T(sx * 0.80, BASE_H + 0.10, WALL_Z - 0.06, 0, -sx * 1.48, 0);
    const doorW = 0.74;
    const doorH = 2.38;
    const leaf = new THREE.Matrix4().multiplyMatrices(hinge, T(-sx * (doorW / 2), 0, 0));
    addLatticePanel(p, doorW, doorH, leaf, 3, 6);
  }

  // Right bay (x = 1.45..4.05): OPEN framed pass-through courtyard corridor letting sunlit mountain light
  // peek through the doorway opening on the far right — directly honoring steam_2.jpg!
  p.add('plasterWall', rbox(0.75, COL_H - 0.15, 0.22, 0.015), T(1.85, BASE_H, WALL_Z));
  p.add('darkPavilionTimber', rbox(1.55, 0.14, 0.18, 0.01), T(3.15, BASE_H + 2.48, WALL_Z));

  // Back sanctuary wall (solid on left/center so sanctuary interior is deeply shaded; open doorway on right!)
  p.add('plasterWall', rbox(6.2, COL_H - 0.1, 0.24, 0.015), T(-1.1, BASE_H, BACK_Z));
  // Left gable end wall (plaster + timber frame)
  p.add('plasterWall', rbox(0.24, COL_H - 0.1, PLAT_D - 0.9, 0.015), T(-4.05, BASE_H, 0));
  // Right gable end wall with wide framed doorway opening matching steam_2.jpg far-right light slit
  p.add('plasterWall', rbox(0.24, COL_H - 0.1, 1.5, 0.015), T(4.05, BASE_H, 1.35));
  p.add('plasterWall', rbox(0.24, COL_H - 0.1, 1.5, 0.015), T(4.05, BASE_H, -1.35));
  p.add('plasterWall', rbox(0.24, 0.75, 1.4, 0.015), T(4.05, BASE_H + COL_H - 0.85, 0));

  // Veranda timber ceiling soffit & cross-beams
  p.add('darkPavilionTimber', new THREE.BoxGeometry(PLAT_W - 0.6, 0.10, PLAT_D - 0.6), T(0, COL_Y_TOP - 0.06, 0));
  for (const cx of COL_XS) {
    p.add('darkPavilionTimber', rbox(0.22, 0.24, PLAT_D - 0.3, 0.015), T(cx, COL_Y_TOP - 0.28, 0));
  }

  // ---- 4. Heavy tie beams (额枋), hanging fretwork (挂落) & 斗拱 bracket sets ----
  for (const sz of [FRONT_Z, BACK_Z]) {
    p.add('darkPavilionTimber', rbox(PLAT_W - 0.4, 0.26, 0.20, 0.018), T(0, COL_Y_TOP - 0.26, sz));
    p.add('darkPavilionTimber', rbox(PLAT_W - 0.3, 0.16, 0.22, 0.015), T(0, COL_Y_TOP - 0.48, sz));
  }
  for (const sx of [-4.05, 4.05]) {
    p.add('darkPavilionTimber', rbox(0.20, 0.26, PLAT_D - 0.4, 0.018), T(sx, COL_Y_TOP - 0.26, 0));
  }
  // Ornate carved hanging fretwork rail under front veranda bays
  for (const bx of [-2.75, 0, 2.75]) {
    p.add('darkPavilionTimber', rbox(2.32, 0.12, 0.06, 0.01), T(bx, COL_Y_TOP - 0.66, FRONT_Z));
    for (let k = -4; k <= 4; k++) {
      p.add('darkPavilionTimber', new THREE.BoxGeometry(0.032, 0.18, 0.045), T(bx + k * 0.25, COL_Y_TOP - 0.57, FRONT_Z));
    }
  }

  // 2-tier 斗拱 bracket sets along front, back & side eaves
  const frontBracketXs = [-4.05, -2.75, -1.45, 0.0, 1.45, 2.75, 4.05];
  for (const bx of frontBracketXs) {
    addBracketSet(p, bx, COL_Y_TOP, FRONT_Z, 0);
    addBracketSet(p, bx, COL_Y_TOP, BACK_Z, Math.PI);
  }
  for (const bz of [-2.15, -0.72, 0.72, 2.15]) {
    addBracketSet(p, 4.05, COL_Y_TOP, bz, Math.PI / 2);
    addBracketSet(p, -4.05, COL_Y_TOP, bz, -Math.PI / 2);
  }

  // Eave purlins (檐檩) & exposed dark timber rafters (椽子) projecting under the sweeping eaves!
  const PURLIN_Y = COL_Y_TOP + 0.46;
  const PURLIN_OUT = 0.34;
  p.add('darkPavilionTimber', new THREE.BoxGeometry(PLAT_W + 0.4, 0.14, 0.14), T(0, PURLIN_Y, FRONT_Z + PURLIN_OUT));
  p.add('darkPavilionTimber', new THREE.BoxGeometry(PLAT_W + 0.4, 0.14, 0.14), T(0, PURLIN_Y, BACK_Z - PURLIN_OUT));
  p.add('darkPavilionTimber', new THREE.BoxGeometry(0.14, 0.14, PLAT_D + 0.4), T(4.05 + PURLIN_OUT, PURLIN_Y, 0));
  p.add('darkPavilionTimber', new THREE.BoxGeometry(0.14, 0.14, PLAT_D + 0.4), T(-4.05 - PURLIN_OUT, PURLIN_Y, 0));

  // Exposed slanted rafters (椽子) visible from below under the front & side overhangs (signature steam_2.jpg craft!)
  const rafterGeo = new THREE.BoxGeometry(0.062, 0.068, 1.45);
  for (let i = -24; i <= 24; i++) {
    const rx = i * 0.205;
    p.add('darkPavilionTimber', rafterGeo, T(rx, PURLIN_Y + 0.06, FRONT_Z + 0.62, 0.24, 0, 0));
    p.add('darkPavilionTimber', rafterGeo, T(rx, PURLIN_Y + 0.06, BACK_Z - 0.62, -0.24, 0, 0));
  }
  const sideRafterGeo = new THREE.BoxGeometry(1.35, 0.068, 0.062);
  for (let j = -14; j <= 14; j++) {
    const rz = j * 0.205;
    p.add('darkPavilionTimber', sideRafterGeo, T(4.05 + 0.56, PURLIN_Y + 0.06, rz, 0, 0, -0.24));
    p.add('darkPavilionTimber', sideRafterGeo, T(-4.05 - 0.56, PURLIN_Y + 0.06, rz, 0, 0, 0.24));
  }

  // ---- 5. Sweeping curved grey-tiled roof (举折 + 起翘飞檐 + 筒瓦 + 瓦当 + 垂脊走兽 + 正脊鸱吻) ----
  const RW = 5.35;
  const RD = 3.45;
  const RIDGE = 2.65;
  const ro: RoofOpts = {
    baseY: PURLIN_Y + 0.08,
    height: 2.05,
    power: 1.85,
    lift: 0.42,
    flare: 0.14,
    thickness: 0.14,
  };
  const v2 = (x: number, z: number) => new THREE.Vector2(x, z);
  const front: RoofFace = { P0: v2(-RW, RD), P1: v2(RW, RD), Q0: v2(-RIDGE, 0), Q1: v2(RIDGE, 0) };
  const back: RoofFace = { P0: v2(RW, -RD), P1: v2(-RW, -RD), Q0: v2(RIDGE, 0), Q1: v2(-RIDGE, 0) };
  const right: RoofFace = { P0: v2(RW, RD), P1: v2(RW, -RD), Q0: v2(RIDGE, 0), Q1: v2(RIDGE, 0) };
  const left: RoofFace = { P0: v2(-RW, -RD), P1: v2(-RW, RD), Q0: v2(-RIDGE, 0), Q1: v2(-RIDGE, 0) };
  const faces = [front, back, right, left];

  for (const g of roofGeometry(faces, ro, 36, 18)) {
    p.add('daoistRoofTile', g);
  }

  // Dense cylindrical 筒瓦 ribs, carved round 瓦当 medallions, and 滴水 drip tabs!
  const yAxis = new THREE.Vector3(0, 1, 0);
  const zAxis = new THREE.Vector3(0, 0, 1);
  const q = new THREE.Quaternion();
  const one = new THREE.Vector3(1, 1, 1);
  const wadang = new THREE.CylinderGeometry(0.068, 0.068, 0.032, 14);
  const wadangRing = new THREE.TorusGeometry(0.044, 0.008, 6, 14);
  const drip = new THREE.CylinderGeometry(0.075, 0.075, 0.018, 3, 1)
    .rotateX(Math.PI / 2)
    .rotateZ(Math.PI);

  const roofLeafSpots: Array<{ pos: THREE.Vector3; normal: THREE.Vector3 }> = [];

  for (const f of faces) {
    const n = f === front || f === back ? 36 : 22;
    for (let i = 1; i < n; i++) {
      const a = -1 + (2 * i) / n;
      const topLimit = 0.96 - 0.35 * Math.pow(Math.abs(a), 6);
      const line = roofLine(f, ro, a, 0, topLimit, 0.048, 12);
      p.add('daoistRoofTile', taperedTube(new THREE.CatmullRomCurve3(line), 14, 6, () => 0.046));

      // Circular 瓦当 eave-cap at bottom of every cylindrical tile row
      const down = line[0].clone().sub(line[1]).normalize();
      q.setFromUnitVectors(yAxis, down);
      p.add('daoistRoofTile', wadang, new THREE.Matrix4().compose(line[0].clone().addScaledVector(down, 0.012), q, one));
      q.setFromUnitVectors(zAxis, down);
      p.add('daoistRoofTile', wadangRing, new THREE.Matrix4().compose(line[0].clone().addScaledVector(down, 0.030), q, one));

      if (i < n - 1) {
        const e = roofPoint(f, ro, a + 1 / n, 0, new THREE.Vector3());
        const out = new THREE.Vector3(down.x, 0, down.z).normalize();
        p.add(
          'daoistRoofTile',
          drip,
          T(e.x + out.x * 0.02, e.y - 0.055, e.z + out.z * 0.02, 0.22, Math.atan2(out.x, out.z), 0),
        );
      }

      // Record roof surface spots on front & left slopes for resting fallen autumn leaves
      if ((f === front || f === left) && i % 2 === 0) {
        for (let k = 0; k < 4; k++) {
          const idx = Math.min(line.length - 2, Math.floor(r.range(1, line.length - 2)));
          const pt = line[idx].clone().add(new THREE.Vector3(r.range(-0.08, 0.08), 0.055, r.range(-0.08, 0.08)));
          const segDir = line[idx + 1].clone().sub(line[idx]).normalize();
          const nrm = new THREE.Vector3(-segDir.z, 0.85, segDir.x).normalize();
          roofLeafSpots.push({ pos: pt, normal: nrm });
        }
      }
    }

    // Sweeping corner hip ridge (垂脊) with upturned 角翘 & guardian beasts (走兽)
    const hip = roofLine(f, ro, 1, 0, 1, 0.085, 16).reverse();
    const tip = hip[hip.length - 1].clone();
    const dir = new THREE.Vector3(tip.x, 0, tip.z).normalize();
    hip.push(tip.clone().addScaledVector(dir, 0.06).add(new THREE.Vector3(0, 0.15, 0)));
    hip.push(tip.clone().addScaledVector(dir, 0.12).add(new THREE.Vector3(0, 0.32, 0)));
    const hipCurve = new THREE.CatmullRomCurve3(hip);
    p.add('daoistRoofTile', taperedTube(hipCurve, 28, 8, (t) => 0.095 - 0.045 * Math.pow(t, 3)));
    for (const u of [0.64, 0.72, 0.80, 0.87]) {
      const at = hipCurve.getPointAt(u);
      p.add(
        'daoistRoofTile',
        lathe(
          [
            [0, 0],
            [0.042, 0],
            [0.036, 0.06],
            [0.022, 0.11],
            [0, 0.12],
          ],
          10,
        ),
        T(at.x, at.y + 0.07, at.z),
      );
    }
  }

  // Central main ridge (正脊) + upturned dragon-fish finials (鸱吻) at both ridge ends
  const ridgeY = ro.baseY + ro.height + 0.06;
  p.add('daoistRoofTile', rbox(RIDGE * 2 + 0.25, 0.24, 0.18, 0.025), T(0, ridgeY, 0));
  for (const sx of [-1, 1]) {
    const chiwen = new THREE.CatmullRomCurve3([
      new THREE.Vector3(sx * RIDGE, ridgeY + 0.08, 0),
      new THREE.Vector3(sx * (RIDGE + 0.14), ridgeY + 0.36, 0),
      new THREE.Vector3(sx * (RIDGE + 0.05), ridgeY + 0.62, 0),
      new THREE.Vector3(sx * (RIDGE - 0.10), ridgeY + 0.56, 0),
    ]);
    p.add('daoistRoofTile', taperedTube(chiwen, 16, 8, (t) => 0.11 * (1 - 0.55 * t)));
  }

  // ---- 6. Warm hanging Daoist timber-framed veranda lanterns ----
  const lanternPositions: THREE.Vector3[] = [];
  for (const lx of [-1.45, 1.45]) {
    const ly = COL_Y_TOP - 0.76;
    const lz = FRONT_Z - 0.22;
    p.add('antiqueBronze', new THREE.CylinderGeometry(0.012, 0.012, 0.32, 6), T(lx, ly + 0.36, lz));
    p.add('darkPavilionTimber', rbox(0.28, 0.05, 0.28, 0.01), T(lx, ly + 0.18, lz));
    p.add('darkPavilionTimber', rbox(0.26, 0.05, 0.26, 0.01), T(lx, ly - 0.18, lz));
    for (const cx of [-0.11, 0.11]) {
      for (const cz of [-0.11, 0.11]) {
        p.add('darkPavilionTimber', new THREE.BoxGeometry(0.022, 0.36, 0.022), T(lx + cx, ly, lz + cz));
      }
    }
    p.add('lanternGlow', new THREE.CylinderGeometry(0.085, 0.075, 0.30, 8), T(lx, ly, lz));
    lanternPositions.push(new THREE.Vector3(lx, ly, lz));
  }

  const group = p.build('daoistPavilion');
  const box = new THREE.Box3().setFromObject(group);
  const size = box.getSize(new THREE.Vector3());
  const contacts = [
    new THREE.Vector3(-PLAT_W * 0.45, 0, PLAT_D * 0.45),
    new THREE.Vector3(PLAT_W * 0.45, 0, PLAT_D * 0.45),
    new THREE.Vector3(-PLAT_W * 0.45, 0, -PLAT_D * 0.45),
    new THREE.Vector3(PLAT_W * 0.45, 0, -PLAT_D * 0.45),
    new THREE.Vector3(0, 0, 0),
  ];
  group.userData.clipBoxes = [new THREE.Box3(new THREE.Vector3(-4.5, 0, -2.5), new THREE.Vector3(4.5, 4.0, 2.5))];
  group.userData.verandaDepth = FRONT_Z - WALL_Z;
  tagAsset(group, { id: 'daoistPavilion', version: 1, realDims: [size.x, size.y, size.z] }, contacts);

  return { group, lanternPositions, roofLeafSpots };
}
