import * as THREE from 'three/webgpu';
import { Parts, rng, tags, stampAsset } from './kit';
import { MaterialLibrary } from './materials';

export const SEAWALL_VERSION = '2.0.0';

/** `bevelSegments`: segments per rounded block edge (default 2; R7 uses 1, a chamfer, since the wall is only seen from >= 15 m). */
export interface SeawallParams { id: string; z0: number; z1: number; height: number; thickness: number; openings: { z: number; widthM: number }[]; seed: number; bevelSegments?: number }

/** Low coral-stone (oolite) wall: two courses of jittered bevelled blocks + capstones, with path openings. Local x across, z along. */
export function buildCoralSeawall(sp: SeawallParams, lib: MaterialLibrary): THREE.Group {
  const rand = rng(sp.seed);
  const seg = sp.bevelSegments ?? 2;
  const p = new Parts();
  const t2 = sp.thickness / 2, capH = 0.1, course = (sp.height - capH) / 2;
  const runs: [number, number][] = [];
  let z = sp.z0;
  for (const o of [...sp.openings].sort((a, b) => a.z - b.z)) { runs.push([z, o.z - o.widthM / 2]); z = o.z + o.widthM / 2; }
  runs.push([z, sp.z1]);
  const solids: THREE.Box3[] = [];
  for (const [a, b] of runs) {
    for (let c = 0; c < 2; c++) {
      let zz = a + (c === 1 ? 0.45 : 0);
      if (c === 1) p.bx('coral_stone', -t2 + 0.02, t2 - 0.02, course, 2 * course, a, zz - 0.012, 0.03, undefined, seg);
      while (zz < b - 0.05) {
        const len = Math.min(0.75 + rand() * 0.5, b - zz);
        const inset = rand() * 0.02;
        p.bx('coral_stone', -t2 + inset, t2 - inset * 0.5, c * course + 0.006, (c + 1) * course - 0.006, zz + 0.006, zz + len - 0.006, 0.035, undefined, seg);
        zz += len;
      }
    }
    p.bx('coral_stone', -t2 + 0.05, t2 - 0.05, 0, 2 * course, a + 0.05, b - 0.05);
    let zc = a;
    while (zc < b - 0.05) {
      const len = Math.min(1.1 + rand() * 0.3, b - zc);
      p.bx('coral_cap', -t2 - 0.04, t2 + 0.04, 2 * course, sp.height, zc + 0.008, zc + len - 0.008, 0.03, undefined, seg);
      zc += len;
    }
    solids.push(new THREE.Box3(new THREE.Vector3(-t2, 0, a), new THREE.Vector3(t2, sp.height, b)));
  }
  const group = p.build(lib, sp.id);
  const t = tags(group);
  t.grounded = true;
  t.solids = solids;
  stampAsset(group, 'coralSeawall', SEAWALL_VERSION);
  return group;
}
