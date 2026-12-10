import * as THREE from 'three/webgpu';
import { Parts, M, tags, stampAsset, tubeAlong } from './kit';
import { MaterialLibrary } from './materials';

export const STREETLIGHT_VERSION = '2.0.0';

/** Ocean Drive tapered octagonal pole with curved mast arm (+x local), cobra-head luminaire and a banner pair. */
export function buildStreetLight(id: string, height: number, arm: number, lib: MaterialLibrary): THREE.Group {
  const p = new Parts();
  p.cy('pole_paint', 0.26, 0, 0.12, 0, 0, { rTop: 0.24, seg: 8 });
  p.cy('pole_paint', 0.2, 0.12, 0.75, 0, 0, { rTop: 0.17, seg: 8 });
  p.cy('pole_paint', 0.19, 0.75, 0.85, 0, 0, { rTop: 0.13, seg: 8 });
  p.cy('pole_paint', 0.125, 0.85, height - 0.08, 0, 0, { rTop: 0.07, seg: 8 });
  p.cy('pole_paint', 0.085, height - 0.08, height, 0, 0, { rTop: 0.03, seg: 8 });
  const yA = height - 0.55;
  const armPts = [new THREE.Vector3(0.04, yA - 0.35, 0), new THREE.Vector3(0.35, yA + 0.05, 0), new THREE.Vector3(arm * 0.6, yA + 0.22, 0), new THREE.Vector3(arm, yA + 0.12, 0)];
  p.geo('pole_paint', tubeAlong(armPts, 0.045, 8));
  // cobra head + lens
  const hx = arm + 0.22, hy = yA + 0.06;
  p.geo('pole_paint', new THREE.SphereGeometry(1, 20, 12), M(hx, hy, 0, 0, 0, -0.08, 0.42, 0.13, 0.22));
  p.geo('lamp_emit', new THREE.CircleGeometry(1, 20), M(hx + 0.03, hy - 0.06, 0, Math.PI / 2, 0, 0, 0.3, 0.16, 1));
  // drop-glass refractor bowl: glowing luminaire glass visible from street level
  p.geo('lamp_emit', new THREE.SphereGeometry(1, 20, 10, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2), M(hx + 0.03, hy - 0.055, 0, 0, 0, 0, 0.27, 0.11, 0.15));
  // banner brackets + banner toward the road
  for (const y of [5.4, 7.0]) p.geo('pole_paint', tubeAlong([new THREE.Vector3(0.08, y, 0), new THREE.Vector3(0.72, y, 0)], 0.018, 6));
  p.bx('umbrella_coral', 0.12, 0.7, 5.45, 6.95, -0.006, 0.006);
  p.bx('trim_white', 0.12, 0.7, 6.1, 6.35, -0.008, 0.008);
  p.bx('iron', 0.11, 0.135, 0.3, 0.6, -0.08, 0.08);
  const group = p.build(lib, id);
  const t = tags(group);
  t.grounded = true;
  t.solids = [new THREE.Box3(new THREE.Vector3(-0.27, 0, -0.27), new THREE.Vector3(0.27, height, 0.27))];
  t.lights = [{ kind: 'streetLight', pos: [hx, hy - 0.12, 0], dir: [0, -1, 0] }];
  stampAsset(group, 'streetLight', STREETLIGHT_VERSION);
  return group;
}
