import * as THREE from 'three';
import { Parts, prism, lathe, taperedTube, tagAsset, T } from './util';

/** Carved hexagonal stone plinth for the censer (0.45 m). Origin = base bottom centre. */
export const PLINTH_DIMS: [number, number, number] = [1.0, 0.45, 0.866];
export function createCenserPlinth(): THREE.Group {
  const p = new Parts();
  p.add('stone', prism(6, 0.5, 0.11, 0.02));
  p.add('stone', prism(6, 0.42, 0.23, 0.012), T(0, 0.11, 0));
  const apothem = 0.42 * Math.cos(Math.PI / 6);
  for (let i = 0; i < 6; i++) {
    const a = Math.PI / 6 + (i / 6) * Math.PI * 2;
    const yaw = Math.PI / 2 - a;
    const cx = Math.cos(a) * (apothem + 0.004), cz = Math.sin(a) * (apothem + 0.004);
    // carved panel frame (壸门) on each face
    for (const [w, h, dy] of [[0.3, 0.025, 0.1], [0.3, 0.025, -0.07], [0.025, 0.17, 0]] as const) {
      if (w < 0.1) for (const sx of [-0.1375, 0.1375]) p.add('stoneCarved', new THREE.BoxGeometry(w, h, 0.016), T(cx + Math.cos(a - Math.PI / 2) * sx, 0.225 + dy + 0.0, cz + Math.sin(a - Math.PI / 2) * sx, 0, yaw, 0));
      else p.add('stoneCarved', new THREE.BoxGeometry(w, h, 0.016), T(cx, 0.225 + dy, cz, 0, yaw, 0));
    }
  }
  p.add('stone', prism(6, 0.5, 0.11, 0.02), T(0, 0.34, 0));
  const root = p.build('censerPlinth');
  const contacts = [new THREE.Vector3()];
  for (let i = 0; i < 6; i++) { const a = (i / 6) * Math.PI * 2; contacts.push(new THREE.Vector3(Math.cos(a) * 0.42, 0, Math.sin(a) * 0.42)); }
  return tagAsset(root, { id: 'censerPlinth', version: 1, realDims: PLINTH_DIMS }, contacts);
}

/**
 * 鼎式香炉 — tripod bronze censer, 0.85 m to the top of the 双耳 handles.
 * Lathe belly with relief bands and 乳钉 bosses, 3 cabriole legs welded into the
 * belly underside, upright flared ears, ash bed with ember core and 3 incense sticks.
 * Origin = plane of the three foot pads.
 */
export const CENSER_DIMS: [number, number, number] = [0.72, 0.85, 0.62];
export const CENSER_EMBER_Y = 0.6;
/** Glowing tips of the three incense sticks (local, censer origin). */
export const CENSER_INCENSE_TIPS = [0, 1, 2].map((i) => { const a = (i / 3) * Math.PI * 2 + 0.4; return new THREE.Vector3(Math.cos(a) * 0.075, 0.835, Math.sin(a) * 0.075); });
export function createBronzeCenser(): THREE.Group {
  const p = new Parts();
  p.add('bronze', lathe([
    [0.0, 0.2], [0.12, 0.208], [0.2, 0.24], [0.26, 0.29], [0.293, 0.36], [0.3, 0.42], [0.285, 0.5], [0.25, 0.555],
    [0.222, 0.585], [0.228, 0.605], [0.262, 0.625], [0.265, 0.65], [0.238, 0.655], [0.218, 0.62], [0.212, 0.575], [0.0, 0.57],
  ], 40));
  // relief bands + bosses
  for (const [y, r] of [[0.345, 0.291], [0.495, 0.287]] as const) p.add('bronze', new THREE.TorusGeometry(r, 0.009, 6, 48), T(0, y, 0, Math.PI / 2));
  for (let i = 0; i < 18; i++) {
    const a = (i / 18) * Math.PI * 2;
    p.add('bronze', new THREE.SphereGeometry(0.012, 8, 6), T(Math.cos(a) * 0.298, 0.42, Math.sin(a) * 0.298));
  }
  // cabriole legs: foot pad → outward knee → welded into belly underside
  const feet: THREE.Vector3[] = [];
  for (let i = 0; i < 3; i++) {
    const a = Math.PI / 2 + (i / 3) * Math.PI * 2;
    const c = Math.cos(a), s = Math.sin(a);
    const at = (r: number, y: number) => new THREE.Vector3(c * r, y, s * r);
    const leg = new THREE.CatmullRomCurve3([at(0.2, 0.025), at(0.215, 0.07), at(0.238, 0.13), at(0.215, 0.2), at(0.16, 0.27)]);
    p.add('bronze', taperedTube(leg, 16, 10, (t) => 0.03 + 0.012 * Math.sin(t * Math.PI) + 0.01 * t));
    p.add('bronze', lathe([[0.0, 0], [0.044, 0], [0.05, 0.012], [0.038, 0.03], [0.0, 0.032]], 14), T(c * 0.2, 0, s * 0.2));
    feet.push(at(0.2, 0));
  }
  // 双耳 upright handles, flaring outward
  for (const sx of [-1, 1]) {
    const pts = [[0.245, 0.62, -0.08], [0.27, 0.72, -0.086], [0.318, 0.815, -0.08], [0.33, 0.833, 0], [0.318, 0.815, 0.08], [0.27, 0.72, 0.086], [0.245, 0.62, 0.08]]
      .map(([x, y, z]) => new THREE.Vector3(sx * x, y, z));
    p.add('bronze', taperedTube(new THREE.CatmullRomCurve3(pts), 28, 8, () => 0.017));
  }
  // ash bed, ember core, incense sticks
  p.add('ash', lathe([[0.215, 0.585], [0.14, 0.592], [0.06, 0.598], [0.0, 0.6]], 24));
  p.add('ember', lathe([[0.065, 0.596], [0.03, 0.606], [0.0, 0.608]], 12));
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2 + 0.4;
    const base = new THREE.Vector3(Math.cos(a) * 0.035, 0.57, Math.sin(a) * 0.035);
    const top = CENSER_INCENSE_TIPS[i];
    p.add('incense', taperedTube(new THREE.LineCurve3(base, top), 2, 5, () => 0.0035));
    p.add('ember', new THREE.SphereGeometry(0.006, 6, 4), T(top.x, top.y, top.z));
    // charred, ash-grey burnt tip just below the glowing ember
    p.add('ash', taperedTube(new THREE.LineCurve3(top.clone().lerp(base, 0.06), top), 2, 6, () => 0.0042));
  }
  const root = p.build('bronzeCenser');
  return tagAsset(root, { id: 'bronzeCenser', version: 2, realDims: CENSER_DIMS }, feet);
}
