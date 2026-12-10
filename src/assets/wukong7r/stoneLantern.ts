import * as THREE from 'three';
import { Parts, prism, lathe, taperedTube, roofGeometry, roofLine, tagAsset, T, type RoofFace, type RoofOpts } from './util';

/**
 * 石灯笼 — hexagonal carved stone lantern (1.72 m).
 * Stepped hex base → octagonal pillar with bands → lotus platform (中台) →
 * open hollow 6-pillar firebox (火袋) with flame core → swept hex roof → 宝珠 finial.
 * Local origin = centre of base bottom.
 */
export const LANTERN_DIMS: [number, number, number] = [0.71, 1.72, 0.62];
export const LANTERN_FLAME_Y = 1.0; // firebox flame core centre (local)

export function createStoneLantern(): THREE.Group {
  const p = new Parts();
  // stepped base
  p.add('stone', prism(6, 0.33, 0.12, 0.018));
  p.add('stone', prism(6, 0.27, 0.09, 0.015, Math.PI / 6), T(0, 0.12, 0));
  // octagonal pillar + carved bands
  p.add('stone', prism(8, 0.095, 0.52, 0.008, Math.PI / 8), T(0, 0.21, 0));
  for (const y of [0.29, 0.63]) p.add('stoneCarved', prism(8, 0.112, 0.035, 0.008, Math.PI / 8), T(0, y, 0));
  // lotus platform: flared bowl + petals + hex deck
  p.add('stoneCarved', lathe([[0.09, 0.72], [0.12, 0.75], [0.19, 0.8], [0.245, 0.845], [0.255, 0.86], [0.0, 0.86]], 24));
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    const petal = new THREE.SphereGeometry(1, 10, 6, 0, Math.PI * 2, 0, Math.PI / 2);
    p.add('stoneCarved', petal, T(Math.cos(a) * 0.17, 0.785, Math.sin(a) * 0.17, 0.9, -a + Math.PI / 2, 0, 0.055, 0.1, 0.03));
  }
  p.add('stone', prism(6, 0.27, 0.05, 0.012), T(0, 0.86, 0));
  // firebox: 6 corner posts, sills and lintels, open on every face
  const fbBottom = 0.91, fbTop = 1.25, rPost = 0.205;
  const corners: THREE.Vector2[] = [];
  for (let i = 0; i < 6; i++) { const a = (i / 6) * Math.PI * 2; corners.push(new THREE.Vector2(Math.cos(a), Math.sin(a))); }
  for (const c of corners) p.add('stone', prism(6, 0.032, fbTop - fbBottom, 0.006), T(c.x * rPost, fbBottom, c.y * rPost));
  for (let i = 0; i < 6; i++) {
    const a0 = corners[i], a1 = corners[(i + 1) % 6];
    const mx = (a0.x + a1.x) / 2 * rPost, mz = (a0.y + a1.y) / 2 * rPost;
    const yaw = -Math.atan2(a1.y - a0.y, a1.x - a0.x);
    p.add('stone', new THREE.BoxGeometry(rPost, 0.035, 0.03), T(mx, fbTop - 0.018, mz, 0, yaw, 0));
    p.add('stone', new THREE.BoxGeometry(rPost, 0.025, 0.03), T(mx, fbBottom + 0.012, mz, 0, yaw, 0));
    // cusped window arch under lintel (火袋 窗)
    const arch = new THREE.TorusGeometry(0.06, 0.008, 4, 10, Math.PI);
    p.add('stoneCarved', arch, T(mx * 0.98, fbTop - 0.1, mz * 0.98, 0, yaw, 0));
  }
  // oil dish + flame core (emissive)
  p.add('stoneDark', lathe([[0.0, 0.935], [0.06, 0.935], [0.065, 0.955], [0.0, 0.95]], 12));
  p.add('flame', lathe([[0.0, 0.95], [0.03, 0.975], [0.035, 1.0], [0.022, 1.04], [0.0, 1.085]], 12));
  // roof cap + swept hex roof
  p.add('stone', prism(6, 0.25, 0.03, 0.008), T(0, fbTop, 0));
  const R = 0.29;
  const ro: RoofOpts = { baseY: fbTop + 0.065, height: 0.235, power: 1.7, lift: 0.05, flare: 0.022, thickness: 0.035 };
  const apex = new THREE.Vector2(0, 0);
  const faces: RoofFace[] = [];
  for (let i = 0; i < 6; i++) faces.push({ P0: corners[i].clone().multiplyScalar(R), P1: corners[(i + 1) % 6].clone().multiplyScalar(R), Q0: apex, Q1: apex });
  for (const g of roofGeometry(faces, ro, 12, 10)) p.add('roofTile', g);
  for (const f of faces) {
    for (const a of [-0.55, 0, 0.55]) p.add('roofTile', taperedTube(new THREE.CatmullRomCurve3(roofLine(f, ro, a, 0, 0.8, 0.012, 8)), 10, 5, () => 0.011));
    const hip = roofLine(f, ro, 1, 0, 0.97, 0.018, 10).reverse();
    const tip = hip[hip.length - 1].clone();
    const dir = new THREE.Vector3(tip.x, 0, tip.z).normalize();
    hip.push(tip.clone().addScaledVector(dir, 0.035).add(new THREE.Vector3(0, 0.035, 0)));
    p.add('roofTile', taperedTube(new THREE.CatmullRomCurve3(hip), 16, 6, (t) => 0.022 - 0.008 * t));
  }
  // 宝珠 finial
  const fy = ro.baseY + ro.height - 0.02;
  p.add('stoneCarved', lathe([[0.045, fy], [0.04, fy + 0.03], [0.072, fy + 0.045], [0.04, fy + 0.06], [0.06, fy + 0.09], [0.066, fy + 0.11], [0.05, fy + 0.135], [0.018, fy + 0.155], [0.0, LANTERN_DIMS[1]]], 16));

  const root = p.build('stoneLantern');
  const contacts = [new THREE.Vector3(0, 0, 0), ...corners.map((c) => new THREE.Vector3(c.x * 0.28, 0, c.y * 0.28))];
  return tagAsset(root, { id: 'stoneLantern', version: 1, realDims: LANTERN_DIMS }, contacts);
}
