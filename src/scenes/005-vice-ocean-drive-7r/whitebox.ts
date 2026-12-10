import * as THREE from 'three/webgpu';
import { positionWorld, fract, abs, max, smoothstep, fwidth, mix, color, float } from 'three/tsl';
import ds from '@/design-system/vice-7r.json';
import {
  buildStreetSection, hotelFacadeGrid, hotelHeights, verticalStackHeight, measureText, FLOORS, Parts, M, tags, stampAsset, DEG,
  MaterialLibrary, StorefrontProbe, GateTags,
} from '@/assets/vice7r';
import type { Builders } from './layout';

/** 1 m world-space grid on neutral grey (R1 ground surfaces). */
function gridMaterial(): THREE.Material {
  const g = ds.modes.whitebox.grid;
  const p = positionWorld.xz;
  const d = abs(fract(p.sub(0.5)).sub(0.5));
  const w = fwidth(p);
  const hw = float(g.widthM / 2);
  const lx = float(1).sub(smoothstep(hw, hw.add(w.x), d.x));
  const lz = float(1).sub(smoothstep(hw, hw.add(w.y), d.y));
  const m = new THREE.MeshStandardNodeMaterial({ roughness: ds.modes.whitebox.roughness, metalness: 0 });
  // fade lines out once a texel spans more than ~0.25 m so distant ground does not moire into solid grey
  const fade = float(1).sub(smoothstep(0.08, 0.25, max(w.x, w.y)));
  m.colorNode = mix(color(ds.modes.whitebox.albedo), color(g.line), max(lx, lz).mul(fade));
  m.name = 'whitebox:grid';
  return m;
}

const SLOT = 'concrete' as const; // any slot: whitebox mode maps every slot to #888

/** R1 greybox massing: same footprints, heights, anchors, solids and probes as the R2 assets, zero detail. */
export function whiteboxBuilders(lib: MaterialLibrary): Builders {
  const grid = gridMaterial();
  const box = (p: Parts, x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, m?: THREE.Matrix4) => p.bx(SLOT, x0, x1, y0, y1, z0, z1, 0, m);
  const finish = (p: Parts, id: string, kind: string, extra: (t: GateTags) => void = () => {}) => {
    const g = p.build(lib, id);
    extra(tags(g));
    stampAsset(g, `whitebox.${kind}`, '1.0.0');
    return g;
  };
  return {
    street(s) {
      const g = buildStreetSection(s, lib, 1);
      g.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh && tags(m).surface && tags(m).surface !== 'curb') m.material = grid; });
      return g;
    },
    hotel(h) {
      const p = new Parts();
      const { W, R, zA, zB, endPier, bays } = hotelFacadeGrid(h);
      const { roofY, parapetY } = hotelHeights(h.storeys ?? 3);
      const D = h.depth, ib = FLOORS.interiorBack;
      const front = R > 0 ? -R : -ib;
      box(p, -D, front, 0, parapetY, -W / 2, W / 2);
      box(p, Math.min(front, -ib), -ib, 0, FLOORS.ground, zA, zB);
      box(p, front, 0, FLOORS.ground, parapetY, zA, zB);
      const piers: [number, number][] = [[zA, zA + endPier], [zB - endPier, zB]];
      for (let i = 0; i < bays.length - 1; i++) piers.push([bays[i].z1, bays[i + 1].z0]);
      for (const [z0, z1] of piers) box(p, -ib, 0, 0, FLOORS.ground, z0, z1);
      const probes: StorefrontProbe[] = bays.map((b, i) => ({ id: `${h.id}/bay${i}`, origin: [0.5, 2.55, (b.z0 + b.z1) / 2], dir: [-1, 0, 0], glassOffset: 0.5 + FLOORS.glassSetback }));
      let top = parapetY;
      if (R > 0) {
        const cz = h.roundedCorner === 'north' ? -W / 2 + R : W / 2 - R;
        const t0 = h.roundedCorner === 'north' ? Math.PI / 2 : 0;
        p.cy(SLOT, R, FLOORS.ground, parapetY, -R, cz, { t0, tl: Math.PI / 2, seg: 24 });
        p.cy(SLOT, 1.6, 0, FLOORS.ground, -R, cz, { t0, tl: Math.PI / 2, seg: 24 });
        const th = t0 + Math.PI / 4;
        probes.push({ id: `${h.id}/corner`, origin: [-R + (R + 0.5) * Math.sin(th), 2.55, cz + (R + 0.5) * Math.cos(th)], dir: [-Math.sin(th), 0, -Math.cos(th)], glassOffset: 0.5 + FLOORS.glassSetback });
        if (h.tower) { p.cy(SLOT, R - 1.0, roofY, h.tower.topY, -R, cz, { seg: 24 }); top = h.tower.spireY; p.cy(SLOT, 0.05, h.tower.topY, h.tower.spireY, -R, cz, { seg: 6 }); }
      }
      const steps = h.parapetSteps ?? 0;
      const zMid = h.pylon?.zLocal ?? (zA + zB) / 2;
      for (let k = 1; k <= steps; k++) {
        const hw = (Math.min(7, (zB - zA) * 0.4) / 2) * (1 - 0.3 * (k - 1));
        box(p, -0.6, 0.05, parapetY + 0.75 * (k - 1), parapetY + 0.75 * k, zMid - hw, zMid + hw);
      }
      const g = finish(p, h.id, 'hotel', (t) => {
        t.grounded = true;
        t.solids = [new THREE.Box3(new THREE.Vector3(-D, 0, -W / 2), new THREE.Vector3(0, parapetY, W / 2))];
        t.focal = new THREE.Box3(new THREE.Vector3(-0.6, 0, -W / 2), new THREE.Vector3(0.6, Math.max(top, parapetY + 0.75 * steps), W / 2));
        t.storefronts = h.lod === 'backdrop' ? [] : probes;
        t.rounded = R > 0 ? 1 : 0;
      });
      const slug = h.id.replace(/^h\d+_/, '');
      const sign = (id: string, b: THREE.Box3, focal = false) => {
        const sp = new Parts();
        box(sp, b.min.x, b.max.x, b.min.y, b.max.y, b.min.z, b.max.z);
        const sg = finish(sp, id, 'neonSign', (t) => { t.invId = id; t.inv = { neonSign: 1 }; t.solids = [b.clone()]; if (focal) t.focal = b.clone(); });
        g.add(sg);
      };
      if (h.canopy) sign(`canopy_${slug}`, new THREE.Box3(new THREE.Vector3(0, 3.55, zMid - h.canopy.widthM / 2), new THREE.Vector3(h.canopy.projectM, 4.6, zMid + h.canopy.widthM / 2)));
      if (h.pylon) sign(`pylon_${slug}`, new THREE.Box3(new THREE.Vector3(0, 4.7, zMid - 0.45), new THREE.Vector3(1.75, h.pylon.topY, zMid + 0.45)), true);
      if (h.blade) {
        const bp = piers.length > 2 ? piers[piers.length - 1] : piers[0];
        const zc = (bp[0] + bp[1]) / 2, y0 = FLOORS.ground + 0.5 - 0.16;
        sign(`blade_${slug}`, new THREE.Box3(new THREE.Vector3(0, y0, zc - 0.32), new THREE.Vector3(1.15, FLOORS.ground + 0.5 + verticalStackHeight(h.blade.text, 0.5) + 1.08, zc + 0.32)));
      }
      if (h.parapetText) {
        const w = measureText(h.parapetText.text, 0.85);
        const zc = (zA + zB) / 2 + 1.0;
        sign(`parapet_${slug}`, new THREE.Box3(new THREE.Vector3(-0.4, parapetY + 0.1, zc - w / 2 - 0.2), new THREE.Vector3(-0.1, parapetY + 1.15, zc + w / 2 + 0.2)));
      }
      return g;
    },
    car(c) {
      const p = new Parts();
      const L = c.dims.length / 2, Wd = c.dims.width / 2;
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) p.cy(SLOT, 0.33, -0.11, 0.11, 0, 0, { seg: 16, m: M(sx * 1.36, 0.33, sz * 0.76, Math.PI / 2, 0, 0) });
      box(p, -L, L, 0.24, 0.86, -Wd, Wd);
      box(p, -1.0, 0.6, 0.86, c.dims.height, -Wd + 0.2, Wd - 0.2);
      return finish(p, c.id, 'car', (t) => { t.grounded = true; t.solids = [new THREE.Box3(new THREE.Vector3(-L, 0, -Wd), new THREE.Vector3(L, c.dims.height, Wd))]; });
    },
    terrace(tp) {
      const group = new THREE.Group();
      group.name = tp.id;
      const tables: THREE.Matrix4[] = [], chairs: THREE.Matrix4[] = [], lamps: THREE.Matrix4[] = [], umbs: THREE.Matrix4[] = [];
      const solids: THREE.Box3[] = [];
      for (const x of tp.rowsX) for (const z of tp.tablesZ) {
        tables.push(M(x, 0, z));
        lamps.push(M(x, 0, z));
        for (const s of [-1, 1]) chairs.push(M(x, 0, z + s * tp.chairOffsetZ));
        solids.push(new THREE.Box3(new THREE.Vector3(x - 0.34, 0, z - tp.chairOffsetZ - 0.3), new THREE.Vector3(x + 0.34, 0.9, z + tp.chairOffsetZ + 0.3)));
        if (Math.abs(x - tp.umbrellaRowX) < 1e-6) { umbs.push(M(x, 0, z)); solids.push(new THREE.Box3(new THREE.Vector3(x - 1.35, 1.9, z - 1.35), new THREE.Vector3(x + 1.35, 2.62, z + 1.35))); }
      }
      const inst = (p: Parts, name: string, ms: THREE.Matrix4[], grounded: boolean) => {
        const g = p.build(lib, `${tp.id}:${name}`, ms);
        tags(g).grounded = grounded;
        group.add(g);
      };
      inst(new Parts().cy(SLOT, 0.3, 0, 0.74, 0, 0, { seg: 16 }), 'tables', tables, true);
      inst(new Parts().bx(SLOT, -0.22, 0.22, 0, 0.84, -0.25, 0.25), 'chairs', chairs, true);
      inst(new Parts().cy(SLOT, 0.05, 0.74, 0.9, 0.08, -0.06, { seg: 8 }), 'lamps', lamps, false);
      inst(new Parts().cy(SLOT, 0.03, 0, 2.0, 0, 0, { seg: 8 }).cy(SLOT, 1.35, 2.0, 2.55, 0, 0, { rTop: 0.05, seg: 8 }), 'umbrellas', umbs, true);
      for (const pl of tp.planters) {
        const g = new Parts().bx(SLOT, -tp.planterDims.x / 2, tp.planterDims.x / 2, 0, tp.planterDims.y, -tp.planterDims.z / 2, tp.planterDims.z / 2).build(lib, `${tp.id}:planter`);
        g.position.set(pl.x, 0, pl.z);
        tags(g).grounded = true;
        group.add(g);
        solids.push(new THREE.Box3(new THREE.Vector3(pl.x - tp.planterDims.x / 2, 0, pl.z - tp.planterDims.z / 2), new THREE.Vector3(pl.x + tp.planterDims.x / 2, tp.planterDims.y, pl.z + tp.planterDims.z / 2)));
      }
      const mb = new Parts().bx(SLOT, -0.275, 0.275, 0, 1.0, -0.31, 0.31).build(lib, `${tp.id}:menuBoard`);
      mb.position.set(tp.menuBoard.x, 0, tp.menuBoard.z);
      tags(mb).grounded = true;
      group.add(mb);
      solids.push(new THREE.Box3(new THREE.Vector3(tp.menuBoard.x - 0.28, 0, tp.menuBoard.z - 0.32), new THREE.Vector3(tp.menuBoard.x + 0.28, 1.0, tp.menuBoard.z + 0.32)));
      const t = tags(group);
      t.solids = solids;
      t.inv = { terrace: 1, bistroTable: tables.length, bistroChair: chairs.length, marketUmbrella: umbs.length, tableLamp: lamps.length, planter: tp.planters.length, menuBoard: 1 };
      const fb = new THREE.Box3();
      for (const s of solids) fb.union(s);
      t.focal = fb;
      stampAsset(group, 'whitebox.terrace', '1.0.0');
      return group;
    },
    palm(pp) {
      const p = new Parts();
      const dir = new THREE.Vector3(Math.sin(pp.leanAz * DEG), 0, -Math.cos(pp.leanAz * DEG));
      const crownY = pp.height - 1.2;
      const top = new THREE.Vector3(0, crownY, 0).addScaledVector(dir, pp.lean);
      // sheared (not rotated) column keeps the base ring flat on the lawn
      const shear = new THREE.Matrix4().set(1, top.x / crownY, 0, 0, 0, 1, 0, 0, 0, top.z / crownY, 1, 0, 0, 0, 0, 1);
      p.geo(SLOT, new THREE.CylinderGeometry(0.17, 0.25, crownY, 10).translate(0, crownY / 2, 0), shear);
      p.geo(SLOT, new THREE.SphereGeometry(1, 16, 10), M(top.x, crownY, top.z, 0, 0, 0, 4.2, 1.2, 4.2));
      const g = finish(p, pp.id, 'palm', (t) => { t.grounded = true; t.solids = [new THREE.Box3(new THREE.Vector3(-0.4, 0, -0.4), new THREE.Vector3(0.4, 2.5, 0.4))]; });
      g.traverse((o) => { tags(o).palm = true; });
      return g;
    },
    streetLight(id, height, arm) {
      const p = new Parts();
      p.cy(SLOT, 0.13, 0, height, 0, 0, { rTop: 0.07, seg: 8 });
      box(p, 0, arm + 0.4, height - 0.55, height - 0.35, -0.08, 0.08);
      return finish(p, id, 'streetLight', (t) => { t.grounded = true; t.solids = [new THREE.Box3(new THREE.Vector3(-0.27, 0, -0.27), new THREE.Vector3(0.27, height, 0.27))]; });
    },
    prop(id, _kind, d) {
      const p = new Parts();
      box(p, -d.x / 2, d.x / 2, 0, d.y, -d.z / 2, d.z / 2);
      return finish(p, id, 'prop', (t) => { t.grounded = true; t.solids = [new THREE.Box3(new THREE.Vector3(-d.x / 2, 0, -d.z / 2), new THREE.Vector3(d.x / 2, d.y, d.z / 2))]; });
    },
    seawall(sp) {
      const p = new Parts();
      const solids: THREE.Box3[] = [];
      let z = sp.z0;
      const runs: [number, number][] = [];
      for (const o of [...sp.openings].sort((a, b) => a.z - b.z)) { runs.push([z, o.z - o.widthM / 2]); z = o.z + o.widthM / 2; }
      runs.push([z, sp.z1]);
      for (const [a, b] of runs) { box(p, -sp.thickness / 2, sp.thickness / 2, 0, sp.height, a, b); solids.push(new THREE.Box3(new THREE.Vector3(-sp.thickness / 2, 0, a), new THREE.Vector3(sp.thickness / 2, sp.height, b))); }
      return finish(p, sp.id, 'seawall', (t) => { t.grounded = true; t.solids = solids; });
    },
    tower(ts) {
      const p = new Parts();
      box(p, -ts.w / 2, ts.w / 2, 0, ts.h, -ts.d / 2, ts.d / 2);
      return finish(p, ts.id, 'tower', (t) => { t.grounded = true; });
    },
  };
}
