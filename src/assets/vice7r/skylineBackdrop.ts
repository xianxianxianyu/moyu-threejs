import * as THREE from 'three/webgpu';
import { Parts, rng, tags, stampAsset } from './kit';
import { MaterialLibrary, Slot } from './materials';

export const SKYLINE_VERSION = '2.0.0';

/** `body` overrides the distant-skyline slot for nearer mid-rise massing; aviation lights only on >= 60 m towers. */
export interface TowerSpec { id: string; w: number; d: number; h: number; tiers: number; body?: Slot }

/** Distant Miami high-rise: stacked setback tiers, lit window bands, crown and aviation light. Origin at ground centre. */
export function buildSkylineTower(ts: TowerSpec, seed: number, lib: MaterialLibrary): THREE.Group {
  const rand = rng(seed);
  const body: Slot = ts.body ?? 'skyline';
  const p = new Parts();
  let y = 0, w = ts.w, d = ts.d;
  const fr = ts.tiers === 1 ? [1] : ts.tiers === 2 ? [0.72, 0.28] : [0.55, 0.3, 0.15];
  for (let k = 0; k < fr.length; k++) {
    const h = ts.h * fr[k];
    p.bx(body, -w / 2, w / 2, y, y + h, -d / 2, d / 2, 0.6);
    for (let f = y + 6; f < y + h - 4; f += 3.2) {
      if (rand() < 0.22) {
        const span = 0.3 + rand() * 0.6;
        p.bx('skyline_emit', -w / 2 - 0.05, -w / 2 + span * w, f, f + 1.4, -d / 2 - 0.05, d / 2 + 0.05);
      }
    }
    y += h;
    w *= 0.78; d *= 0.78;
  }
  p.bx(body, -w * 0.3, w * 0.3, y, y + 3, -d * 0.3, d * 0.3);
  if (ts.h >= 60) {
    p.cy('pole_paint', 0.4, y + 3, y + 3 + ts.h * 0.08, 0, 0, { rTop: 0.1, seg: 6 });
    p.geo('aviation_red', new THREE.SphereGeometry(0.9, 8, 6), new THREE.Matrix4().makeTranslation(0, y + 3 + ts.h * 0.08, 0));
  }
  const group = p.build(lib, ts.id);
  const t = tags(group);
  t.grounded = true;
  stampAsset(group, 'skylineBackdrop', SKYLINE_VERSION);
  return group;
}
