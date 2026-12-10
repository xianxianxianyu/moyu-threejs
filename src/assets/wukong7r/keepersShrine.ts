import * as THREE from 'three';
import { Parts, rbox, lathe, taperedTube, roofGeometry, roofLine, roofPoint, tagAsset, T, type RoofFace, type RoofOpts, type Role } from './util';

/**
 * 土地庙 Keeper's Shrine — Tang/Song miniature hall, 2.6 W × 4.1 H × 2.2 D.
 * 须弥座 stepped stone base · 4 lacquered columns · back/side timber walls ·
 * deep open alcove (神龛内腔) with stone Keeper idol, offering table, inward-opened
 * weathered doors and lattice side screens · 2-tier 斗拱 on every column and bay ·
 * curved hip roof with 举折 profile, 起翘 corners, 筒瓦 ribs, hip ridges, 正脊 + 鸱吻 ·
 * red offering ribbons. Origin = centre of base bottom, front faces +Z.
 */
export const SHRINE_DIMS: [number, number, number] = [2.6, 4.1, 2.2];
export const SHRINE_ALCOVE_LIGHT = new THREE.Vector3(0, 2.25, 0.2);
export const SHRINE_IDOL_CENTER = new THREE.Vector3(0, 1.38, -0.3);

const BASE_H = 0.8;
const COL_X = 0.92, COL_Z = 0.72, COL_TOP = 2.62;
const OPEN_X = 0.55;

/** Lathe with vertical drapery folds: radius += amp·sin(folds·θ), stronger toward the hem. */
function foldLathe(profile: [number, number][], folds: number, amp: number): THREE.BufferGeometry {
  const g = lathe(profile, 72);
  const pos = g.attributes.position as THREE.BufferAttribute;
  const top = Math.max(...profile.map(([, y]) => y));
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i), r = Math.hypot(x, z);
    if (r < 1e-3) continue;
    const th = Math.atan2(z, x);
    const dr = amp * Math.sin(th * folds + 0.6 * Math.sin(th * 3)) * (1 - 0.6 * (y / top)) * Math.min(1, r / 0.06);
    pos.setXYZ(i, x * (1 + dr / r), y, z * (1 + dr / r));
  }
  g.computeVertexNormals();
  return g;
}

/** Hanging cloth panel facing +Z (base at y = 0) with `folds` vertical pleats. */
function foldPanel(w: number, h: number, folds: number, depth: number): THREE.BufferGeometry {
  const g = new THREE.PlaneGeometry(w, h, folds * 8, 4).translate(0, h / 2, 0);
  const pos = g.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) pos.setZ(i, depth * Math.sin((pos.getX(i) / w) * folds * Math.PI * 2) * (0.4 + 0.6 * (1 - pos.getY(i) / h)));
  g.computeVertexNormals();
  return g;
}

/** 拱 arm with 卷杀 rounded lower ends; length along X, centred, base at y = 0. */
function armGeo(len: number, h: number, w: number): THREE.BufferGeometry {
  const s = new THREE.Shape();
  const r = Math.min(h * 0.7, len * 0.2);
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

/** 斗 block: cap with tapered (欹) bottom. */
function douGeo(size: number, h: number): THREE.BufferGeometry {
  return new THREE.CylinderGeometry(size * 0.7071, size * 0.5, h, 4, 1).rotateY(Math.PI / 4).translate(0, h / 2, 0);
}

/** One 2-tier bracket set at (x, z) on the lintel top, projecting along outward normal angle `yaw`. */
function bracketSet(p: Parts, x: number, z: number, yaw: number) {
  const y0 = COL_TOP;
  const M = (lx: number, ly: number, lz: number, ry = 0) => {
    const c = Math.cos(yaw), s = Math.sin(yaw);
    // local +Z = outward
    return T(x + lx * c + lz * s, y0 + ly, z - lx * s + lz * c, 0, yaw + ry, 0);
  };
  p.add('timber', douGeo(0.16, 0.1), M(0, 0, 0));
  p.add('timber', armGeo(0.42, 0.07, 0.07), M(0, 0.08, 0)); // 泥道拱 along wall
  p.add('timber', armGeo(0.36, 0.07, 0.07), M(0, 0.08, 0.06, Math.PI / 2)); // 华拱 projecting
  for (const [lx, lz] of [[-0.17, 0], [0.17, 0], [0, 0.16]]) p.add('timber', douGeo(0.09, 0.06), M(lx, 0.15, lz));
  p.add('timber', armGeo(0.44, 0.07, 0.07), M(0, 0.19, 0.02, Math.PI / 2)); // 2nd tier 华拱
  p.add('timber', armGeo(0.5, 0.07, 0.07), M(0, 0.21, 0.2)); // 令拱
  for (const lx of [-0.21, 0, 0.21]) p.add('timber', douGeo(0.08, 0.05), M(lx, 0.27, 0.2));
  p.add('timber', armGeo(0.26, 0.06, 0.06), M(0, 0.29, -0.02, Math.PI / 2)); // 耍头
}

function latticePanel(p: Parts, role: Role, w: number, h: number, m: THREE.Matrix4, nx = 3, ny = 7) {
  const f = 0.04, bar = 0.016, d = 0.035;
  const add = (g: THREE.BufferGeometry, x: number, y: number) => p.add(role, g, new THREE.Matrix4().multiplyMatrices(m, T(x, y, 0)));
  add(new THREE.BoxGeometry(w, f, d), 0, f / 2);
  add(new THREE.BoxGeometry(w, f, d), 0, h - f / 2);
  add(new THREE.BoxGeometry(f, h, d), -w / 2 + f / 2, h / 2);
  add(new THREE.BoxGeometry(f, h, d), w / 2 - f / 2, h / 2);
  for (let i = 1; i <= nx; i++) add(new THREE.BoxGeometry(bar, h - 2 * f, d * 0.7), -w / 2 + (w * i) / (nx + 1), h / 2);
  for (let j = 1; j <= ny; j++) add(new THREE.BoxGeometry(w - 2 * f, bar, d * 0.7), 0, (h * j) / (ny + 1));
}

export function createKeepersShrine(): THREE.Group {
  const p = new Parts();

  // ---- 须弥座 base ------------------------------------------------------
  const tiers: [number, number, number, number][] = [[2.2, 0.14, 1.8, 0], [2.1, 0.08, 1.7, 0.14], [1.96, 0.34, 1.56, 0.22], [2.1, 0.08, 1.7, 0.56], [2.2, 0.16, 1.8, 0.64]];
  for (const [w, h, d, y] of tiers) p.add('stone', rbox(w, h, d, 0.025), T(0, y, 0));
  for (let i = -4; i <= 4; i++) p.add('stoneCarved', rbox(0.06, 0.34, 0.03, 0.008), T(i * 0.22, 0.22, 0.78 + 0.01));
  for (const sx of [-1, 1]) for (let i = -3; i <= 3; i++) p.add('stoneCarved', rbox(0.03, 0.34, 0.06, 0.008), T(sx * 0.99, 0.22, i * 0.2));

  // ---- columns, walls, ceiling -----------------------------------------
  for (const cx of [-COL_X, COL_X]) for (const cz of [-COL_Z, COL_Z]) {
    p.add('stoneCarved', lathe([[0.0, 0], [0.135, 0], [0.14, 0.04], [0.115, 0.1], [0.0, 0.1]], 20), T(cx, BASE_H, cz));
    p.add('lacquer', lathe([[0.0, 0.1], [0.088, 0.1], [0.09, 0.8], [0.082, COL_TOP - BASE_H], [0.0, COL_TOP - BASE_H]], 20), T(cx, BASE_H, cz));
  }
  const wallH = COL_TOP - BASE_H;
  p.add('timber', new THREE.BoxGeometry(2 * COL_X, wallH, 0.07), T(0, BASE_H + wallH / 2, -COL_Z));
  for (const sx of [-1, 1]) p.add('timber', new THREE.BoxGeometry(0.07, wallH, 2 * COL_Z), T(sx * COL_X, BASE_H + wallH / 2, 0));
  p.add('timber', new THREE.BoxGeometry(2 * COL_X, 0.06, 2 * COL_Z), T(0, COL_TOP - 0.09, 0)); // alcove ceiling
  // 栱眼壁 infill above lintels, up into the roof slab
  p.add('timber', new THREE.BoxGeometry(2 * COL_X, 0.47, 0.04), T(0, COL_TOP + 0.235, COL_Z));
  p.add('timber', new THREE.BoxGeometry(2 * COL_X, 0.47, 0.04), T(0, COL_TOP + 0.235, -COL_Z));
  for (const sx of [-1, 1]) p.add('timber', new THREE.BoxGeometry(0.04, 0.47, 2 * COL_Z), T(sx * COL_X, COL_TOP + 0.235, 0));

  // ---- lintels (额枋) + hanging lattice (挂落) ---------------------------
  for (const sz of [-1, 1]) p.add('lacquer', rbox(2 * COL_X + 0.2, 0.16, 0.12, 0.015), T(0, COL_TOP - 0.16, sz * COL_Z));
  for (const sx of [-1, 1]) p.add('lacquer', rbox(0.12, 0.16, 2 * COL_Z + 0.2, 0.015), T(sx * COL_X, COL_TOP - 0.16, 0));
  latticePanel(p, 'timber', 2 * OPEN_X + 0.1, 0.13, T(0, COL_TOP - 0.29, COL_Z + 0.01), 9, 1);

  // ---- front: threshold, side lattice screens, inward-opened doors -----
  p.add('timber', rbox(2 * OPEN_X, 0.07, 0.09, 0.01), T(0, BASE_H, COL_Z));
  const screenW = COL_X - OPEN_X - 0.09;
  for (const sx of [-1, 1]) {
    latticePanel(p, 'timber', screenW, wallH - 0.17, T(sx * (OPEN_X + screenW / 2), BASE_H, COL_Z));
    p.add('timber', new THREE.BoxGeometry(0.06, wallH - 0.16, 0.08), T(sx * OPEN_X, BASE_H + (wallH - 0.16) / 2, COL_Z)); // door post
  }
  const doorW = OPEN_X - 0.02, doorH = 1.45;
  for (const sx of [-1, 1]) {
    // leaf built closed (spanning hinge → centre), then swung inward 100°
    const swing = -sx * (Math.PI * 100 / 180);
    const hinge = T(sx * (OPEN_X - 0.03), BASE_H + 0.07, COL_Z - 0.03, 0, swing, 0);
    const leaf = (g: THREE.BufferGeometry, lx: number, ly: number) => p.add('timber', g, new THREE.Matrix4().multiplyMatrices(hinge, T(-sx * lx, ly, 0)));
    leaf(new THREE.BoxGeometry(doorW, 0.05, 0.04), doorW / 2, 0.025);
    leaf(new THREE.BoxGeometry(doorW, 0.05, 0.04), doorW / 2, doorH - 0.025);
    leaf(new THREE.BoxGeometry(doorW, 0.04, 0.04), doorW / 2, doorH * 0.42);
    leaf(new THREE.BoxGeometry(0.05, doorH, 0.04), 0.025, doorH / 2);
    leaf(new THREE.BoxGeometry(0.05, doorH, 0.04), doorW - 0.025, doorH / 2);
    leaf(new THREE.BoxGeometry(doorW - 0.08, doorH * 0.4, 0.02), doorW / 2, doorH * 0.21);
    for (let i = 1; i <= 3; i++) leaf(new THREE.BoxGeometry(0.014, doorH * 0.53, 0.025), (doorW * i) / 4, doorH * 0.71);
    for (let j = 1; j <= 5; j++) leaf(new THREE.BoxGeometry(doorW - 0.08, 0.014, 0.025), doorW / 2, doorH * 0.44 + (doorH * 0.53 * j) / 6);
  }

  // ---- 斗拱 bracket sets -------------------------------------------------
  for (const x of [-COL_X, -0.31, 0.31, COL_X]) { bracketSet(p, x, COL_Z, 0); bracketSet(p, x, -COL_Z, Math.PI); }
  for (const z of [-COL_Z, 0, COL_Z]) { bracketSet(p, COL_X, z, Math.PI / 2); bracketSet(p, -COL_X, z, -Math.PI / 2); }
  const PURLIN_OUT = 0.2, PURLIN_Y = COL_TOP + 0.33;
  for (const sz of [-1, 1]) p.add('timber', new THREE.BoxGeometry(2 * (COL_X + PURLIN_OUT), 0.08, 0.08), T(0, PURLIN_Y, sz * (COL_Z + PURLIN_OUT)));
  for (const sx of [-1, 1]) p.add('timber', new THREE.BoxGeometry(0.08, 0.08, 2 * (COL_Z + PURLIN_OUT)), T(sx * (COL_X + PURLIN_OUT), PURLIN_Y, 0));

  // ---- curved hip roof ---------------------------------------------------
  const RW = 1.2, RD = 1.0, RIDGE = 0.2;
  const ro: RoofOpts = { baseY: PURLIN_Y + 0.13, height: 0.63, power: 1.8, lift: 0.22, flare: 0.06, thickness: 0.09 };
  const v = (x: number, z: number) => new THREE.Vector2(x, z);
  const front: RoofFace = { P0: v(-RW, RD), P1: v(RW, RD), Q0: v(-RIDGE, 0), Q1: v(RIDGE, 0) };
  const back: RoofFace = { P0: v(RW, -RD), P1: v(-RW, -RD), Q0: v(RIDGE, 0), Q1: v(-RIDGE, 0) };
  const right: RoofFace = { P0: v(RW, RD), P1: v(RW, -RD), Q0: v(RIDGE, 0), Q1: v(RIDGE, 0) };
  const left: RoofFace = { P0: v(-RW, -RD), P1: v(-RW, RD), Q0: v(-RIDGE, 0), Q1: v(-RIDGE, 0) };
  const faces = [front, back, right, left];
  for (const g of roofGeometry(faces, ro, 28, 16)) p.add('roofTile', g);
  // 筒瓦 ribs, each capped by a carved 瓦当 disc, with 滴水 drip tiles hanging between them
  const yAxis = new THREE.Vector3(0, 1, 0), zAxis = new THREE.Vector3(0, 0, 1), q = new THREE.Quaternion();
  const one = new THREE.Vector3(1, 1, 1);
  const wadang = new THREE.CylinderGeometry(0.037, 0.037, 0.02, 18);
  const wadangRing = new THREE.TorusGeometry(0.024, 0.0045, 6, 18);
  const wadangBoss = new THREE.SphereGeometry(0.009, 8, 6);
  const drip = new THREE.CylinderGeometry(0.05, 0.05, 0.012, 3, 1).rotateX(Math.PI / 2).rotateZ(Math.PI); // inverted triangle tab
  for (const f of faces) {
    const n = f === front || f === back ? 22 : 18;
    for (let i = 1; i < n; i++) {
      const a = -1 + (2 * i) / n;
      const line = roofLine(f, ro, a, 0, 0.96 - 0.5 * Math.pow(Math.abs(a), 6), 0.026, 12);
      p.add('roofTile', taperedTube(new THREE.CatmullRomCurve3(line), 14, 6, () => 0.027));
      const down = line[0].clone().sub(line[1]).normalize();
      q.setFromUnitVectors(yAxis, down);
      p.add('roofTile', wadang, new THREE.Matrix4().compose(line[0].clone().addScaledVector(down, 0.006), q, one));
      q.setFromUnitVectors(zAxis, down);
      p.add('roofTile', wadangRing, new THREE.Matrix4().compose(line[0].clone().addScaledVector(down, 0.017), q, one));
      p.add('roofTile', wadangBoss, new THREE.Matrix4().compose(line[0].clone().addScaledVector(down, 0.017), q, one));
      if (i < n - 1) {
        const e = roofPoint(f, ro, a + 1 / n, 0, new THREE.Vector3());
        const out = new THREE.Vector3(down.x, 0, down.z).normalize();
        p.add('roofTile', drip, T(e.x + out.x * 0.012, e.y - 0.035, e.z + out.z * 0.012, 0.25, Math.atan2(out.x, out.z), 0));
      }
    }
    // hip ridge (垂脊) with upturned 角翘 tip and three 走兽 guardian figures near the corner
    const hip = roofLine(f, ro, 1, 0, 1, 0.045, 14).reverse();
    const tip = hip[hip.length - 1].clone();
    const dir = new THREE.Vector3(tip.x, 0, tip.z).normalize();
    hip.push(tip.clone().addScaledVector(dir, 0.025).add(new THREE.Vector3(0, 0.07, 0)));
    hip.push(tip.clone().addScaledVector(dir, 0.04).add(new THREE.Vector3(0, 0.16, 0)));
    const hipCurve = new THREE.CatmullRomCurve3(hip);
    p.add('roofTile', taperedTube(hipCurve, 28, 8, (t) => 0.05 - 0.025 * Math.pow(t, 3)));
    for (const u of [0.66, 0.73, 0.8]) {
      const at = hipCurve.getPointAt(u);
      p.add('roofTile', lathe([[0.0, 0], [0.022, 0.0], [0.02, 0.03], [0.012, 0.045], [0.0, 0.05]], 10), T(at.x, at.y + 0.035, at.z));
      p.add('roofTile', new THREE.SphereGeometry(0.014, 8, 6), T(at.x + dir.x * 0.01, at.y + 0.092, at.z + dir.z * 0.01));
    }
    // 角梁 corner beam under the upturned eave
    const under = roofPoint(f, ro, 1, 0.03, new THREE.Vector3(), true);
    const c = f.P1;
    p.add('timber', taperedTube(new THREE.LineCurve3(new THREE.Vector3(Math.sign(c.x) * COL_X, PURLIN_Y - 0.02, Math.sign(c.y) * COL_Z), under.add(new THREE.Vector3(0, -0.03, 0))), 4, 6, () => 0.04));
  }
  // 正脊 main ridge with relief bands, central 宝珠 on a lotus base, 鸱吻 at both ends
  const ridgeY = ro.baseY + ro.height;
  const ridgeLen = 2 * RIDGE + 0.36;
  p.add('roofTile', rbox(ridgeLen, 0.15, 0.12, 0.02), T(0, ridgeY - 0.03, 0));
  for (const sz of [-1, 1]) for (const dy of [0.02, 0.085]) p.add('roofTile', rbox(ridgeLen - 0.06, 0.014, 0.012, 0.004), T(0, ridgeY - 0.03 + dy, sz * 0.064));
  for (let i = -3; i <= 3; i++) for (const sz of [-1, 1]) p.add('roofTile', new THREE.SphereGeometry(0.011, 8, 6), T(i * 0.07, ridgeY + 0.025, sz * 0.066));
  p.add('roofTile', lathe([[0.0, 0], [0.055, 0.0], [0.06, 0.012], [0.03, 0.03], [0.042, 0.055], [0.046, 0.08], [0.034, 0.105], [0.012, 0.125], [0.0, 0.14]], 16), T(0, ridgeY + 0.118, 0));
  const chiwenTop = SHRINE_DIMS[1] - (ridgeY + 0.12);
  const cs = new THREE.Shape();
  const prof: [number, number][] = [[0, 0], [0.12, 0], [0.135, 0.1], [0.11, 0.2], [0.05, 0.26], [-0.04, 0.26], [-0.075, 0.2], [-0.04, 0.16], [0.0, 0.18], [0.035, 0.14], [0.0, 0.06]];
  prof.forEach(([x, y], i) => (i ? cs.lineTo(x, (y * chiwenTop) / 0.26) : cs.moveTo(x, y)));
  cs.closePath();
  const chiwen = new THREE.ExtrudeGeometry(cs, { depth: 0.07, bevelEnabled: true, bevelThickness: 0.012, bevelSize: 0.01, bevelSegments: 2 }).translate(-0.06, 0, -0.035);
  for (const sx of [-1, 1]) p.add('roofTile', chiwen, T(sx * (RIDGE + 0.12), ridgeY + 0.12 - 0.002, 0, 0, sx > 0 ? Math.PI : 0, 0));

  // ---- alcove contents: lotus pedestal, carved Keeper idol, offering table ----
  const iz = SHRINE_IDOL_CENTER.z;
  p.add('stoneCarved', rbox(0.62, 0.22, 0.46, 0.03), T(0, BASE_H, iz));
  for (let i = 0; i < 14; i++) {
    const a = (i / 14) * Math.PI * 2;
    p.add('stoneCarved', new THREE.SphereGeometry(1, 10, 6, 0, Math.PI * 2, 0, Math.PI / 2), T(Math.cos(a) * 0.29, BASE_H + 0.17, iz + Math.sin(a) * 0.21, 0.9, -a + Math.PI / 2, 0, 0.055, 0.08, 0.025));
  }
  const seat = BASE_H + 0.22;
  // robe: lathes with vertical 衣褶 folds
  p.add('idol', foldLathe([[0.0, 0], [0.25, 0], [0.245, 0.08], [0.22, 0.15], [0.0, 0.16]], 18, 0.045), T(0, seat, iz + 0.02, 0, 0, 0, 1, 1, 0.86));
  for (const sx of [-1, 1]) p.add('idol', new THREE.SphereGeometry(1, 16, 12), T(sx * 0.1, seat + 0.1, iz + 0.15, 0, 0, 0, 0.1, 0.075, 0.13)); // knees
  p.add('idol', foldPanel(0.38, 0.17, 9, 0.012), T(0, seat - 0.16, iz + 0.235)); // hem draped over the pedestal front
  p.add('idol', foldLathe([[0.0, 0], [0.2, 0], [0.205, 0.12], [0.19, 0.26], [0.16, 0.34], [0.07, 0.39], [0.0, 0.4]], 12, 0.035), T(0, seat + 0.14, iz - 0.04, 0, 0, 0, 1, 1, 0.72));
  const hy = seat + 0.55;
  // head: face, brow ridge, nose, ears, 幞头 hat with long wings
  p.add('idol', lathe([[0.0, 0], [0.05, 0.005], [0.083, 0.045], [0.088, 0.1], [0.072, 0.15], [0.0, 0.168]], 22), T(0, hy, iz - 0.03, 0, 0, 0, 1, 1.05, 0.95));
  const brow = new THREE.TorusGeometry(0.07, 0.011, 6, 14, Math.PI * 0.55);
  p.add('idol', brow, T(0, hy + 0.108, iz - 0.03, Math.PI / 2, Math.PI * 0.275 - Math.PI / 2, 0));
  p.add('idol', lathe([[0.0, 0], [0.019, 0.004], [0.012, 0.03], [0.0, 0.045]], 10), T(0, hy + 0.07, iz + 0.045, Math.PI / 2, 0, 0));
  for (const sx of [-1, 1]) p.add('idol', new THREE.SphereGeometry(1, 10, 8), T(sx * 0.088, hy + 0.08, iz - 0.035, 0, 0, 0, 0.016, 0.04, 0.025));
  p.add('idol', rbox(0.18, 0.06, 0.16, 0.025), T(0, hy + 0.135, iz - 0.04));
  p.add('idol', lathe([[0.0, 0], [0.085, 0], [0.07, 0.04], [0.0, 0.06]], 16), T(0, hy + 0.19, iz - 0.04, 0, 0, 0, 1, 1, 0.9));
  for (const sx of [-1, 1]) p.add('idol', rbox(0.2, 0.016, 0.026, 0.006), T(sx * 0.17, hy + 0.165, iz - 0.1, 0, 0, sx * 0.12));
  // flowing beard + mustache
  for (let k = -3; k <= 3; k++) {
    const x = k * 0.016;
    const strand = new THREE.CatmullRomCurve3([new THREE.Vector3(x, hy + 0.04, iz + 0.05), new THREE.Vector3(x * 1.2, hy - 0.06, iz + 0.085), new THREE.Vector3(x * 1.35, hy - 0.18, iz + 0.11), new THREE.Vector3(x * 1.1, hy - 0.29 + Math.abs(k) * 0.025, iz + 0.12)]);
    p.add('idol', taperedTube(strand, 12, 6, (t) => 0.017 - 0.013 * t));
  }
  for (const sx of [-1, 1]) p.add('idol', taperedTube(new THREE.CatmullRomCurve3([new THREE.Vector3(sx * 0.008, hy + 0.055, iz + 0.07), new THREE.Vector3(sx * 0.04, hy + 0.045, iz + 0.065), new THREE.Vector3(sx * 0.06, hy + 0.01, iz + 0.05)]), 8, 5, (t) => 0.009 - 0.006 * t));
  // arms with sleeve drapes: right hand grips the staff, left hand rests on the knee
  const arms: [number, THREE.Vector3[]][] = [
    [1, [new THREE.Vector3(0.17, seat + 0.48, iz - 0.05), new THREE.Vector3(0.235, seat + 0.33, iz + 0.02), new THREE.Vector3(0.25, seat + 0.4, iz + 0.11)]],
    [-1, [new THREE.Vector3(-0.17, seat + 0.48, iz - 0.05), new THREE.Vector3(-0.22, seat + 0.31, iz + 0.04), new THREE.Vector3(-0.11, seat + 0.22, iz + 0.2)]],
  ];
  for (const [sx, pts] of arms) {
    p.add('idol', taperedTube(new THREE.CatmullRomCurve3(pts), 14, 10, (t) => 0.066 - 0.022 * t));
    p.add('idol', taperedTube(new THREE.CatmullRomCurve3([pts[1].clone().add(new THREE.Vector3(0, 0.02, 0)), pts[1].clone().add(new THREE.Vector3(sx * 0.01, -0.08, 0.05)), pts[1].clone().add(new THREE.Vector3(0, -0.16, 0.08))]), 8, 10, (t) => 0.05 + 0.025 * t, (_t, a) => 0.25 * Math.cos(2 * a)));
    p.add('idol', new THREE.SphereGeometry(1, 12, 10), T(pts[2].x, pts[2].y, pts[2].z, 0, 0, 0, 0.038, 0.032, 0.045));
  }
  // 龙头拐杖 dragon-head staff with a hanging gourd
  const staff = new THREE.CatmullRomCurve3([new THREE.Vector3(0.27, seat, iz + 0.12), new THREE.Vector3(0.26, seat + 0.45, iz + 0.11), new THREE.Vector3(0.25, seat + 0.86, iz + 0.1), new THREE.Vector3(0.28, seat + 0.935, iz + 0.12), new THREE.Vector3(0.33, seat + 0.925, iz + 0.14), new THREE.Vector3(0.34, seat + 0.865, iz + 0.13), new THREE.Vector3(0.31, seat + 0.835, iz + 0.11)]);
  p.add('idol', taperedTube(staff, 40, 7, (t) => (t < 0.65 ? 0.014 : 0.019 - 0.012 * (t - 0.65) / 0.35)));
  p.add('idol', lathe([[0.0, 0], [0.035, 0.03], [0.02, 0.07], [0.045, 0.11], [0.03, 0.15], [0.0, 0.16]], 12), T(0.33, seat + 0.66, iz + 0.15));
  // offering table + 2 candle flames
  const tz = 0.28;
  p.add('timber', rbox(0.62, 0.035, 0.24, 0.008), T(0, BASE_H + 0.2, tz));
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) p.add('timber', new THREE.BoxGeometry(0.035, 0.2, 0.035), T(sx * 0.27, BASE_H + 0.1, tz + sz * 0.09));
  for (const sx of [-1, 1]) {
    p.add('wax', new THREE.CylinderGeometry(0.018, 0.02, 0.08, 10).translate(0, 0.04, 0), T(sx * 0.2, BASE_H + 0.235, tz));
    p.add('flame', lathe([[0.0, 0], [0.012, 0.015], [0.01, 0.035], [0.0, 0.05]], 8), T(sx * 0.2, BASE_H + 0.315, tz));
  }
  p.add('bronze', lathe([[0.0, 0], [0.05, 0.005], [0.07, 0.04], [0.06, 0.045], [0.0, 0.02]], 14), T(0, BASE_H + 0.235, tz));

  // ---- red offering ribbons: swag + hanging tails ------------------------
  const swag = new THREE.CatmullRomCurve3([-OPEN_X, -0.28, 0, 0.28, OPEN_X].map((x) => new THREE.Vector3(x, COL_TOP - 0.32 - 0.12 * (1 - (x / OPEN_X) ** 2), COL_Z + 0.06)));
  p.add('ribbon', taperedTube(swag, 24, 8, () => 0.03, (t, a) => 0.35 * Math.cos(2 * a) + 0.1 * Math.sin(t * 40)));
  for (const sx of [-1, 1]) {
    const tail = new THREE.CatmullRomCurve3([new THREE.Vector3(sx * (OPEN_X - 0.02), COL_TOP - 0.33, COL_Z + 0.07), new THREE.Vector3(sx * (OPEN_X - 0.04), COL_TOP - 0.6, COL_Z + 0.085), new THREE.Vector3(sx * (OPEN_X - 0.02), COL_TOP - 0.85, COL_Z + 0.075)]);
    p.add('ribbon', taperedTube(tail, 10, 6, (t) => 0.028 - 0.008 * t, (_t, a) => 0.6 * Math.cos(2 * a)));
  }

  const root = p.build('keepersShrine');
  const contacts = [new THREE.Vector3()];
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) contacts.push(new THREE.Vector3(sx * 1.05, 0, sz * 0.85));
  return tagAsset(root, { id: 'keepersShrine', version: 2, realDims: SHRINE_DIMS }, contacts);
}
