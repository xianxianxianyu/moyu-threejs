import * as THREE from 'three/webgpu';
import { Parts, M, rng, tags, stampAsset, flipFaces, LightAnchor, StorefrontProbe } from './kit';
import { MaterialLibrary, Slot } from './materials';
import { buildPylon, buildCanopy, buildBlade, buildParapetLetters } from './neonSign';

export const HOTEL_VERSION = '2.0.0';

export const FLOORS = { ground: 4.2, upper: 3.3, parapet: 0.7, glassSetback: 0.35, interiorBack: 3.4, reveal: 0.3, eyebrow: 0.55 };

export interface HotelParams {
  id: string;
  name: string;
  width: number;
  depth: number;
  body: Slot;
  accent: Slot;
  storeys?: number;
  lod?: 'hero' | 'backdrop';
  roundedCorner?: 'north' | 'south';
  cornerRadius?: number;
  tower?: { topY: number; spireY: number };
  pylon?: { text: string; topY: number; neon: Slot; flute: Slot; zLocal: number };
  canopy?: { text: string; neon: Slot; widthM: number; projectM: number };
  blade?: { text: string; neon: Slot };
  parapetText?: { text: string; neon: Slot };
  portholes?: boolean;
  glassBlock?: boolean;
  /** segments per rounded glass-block edge (default 2; R7 uses 1: 2 cm bevels on 20 cm blocks read the same) */
  glassBlockSegments?: number;
  parapetSteps?: number;
  penthouse?: boolean;
  seed: number;
}

export interface Bay { z0: number; z1: number; kind: 'cafe' | 'lobby' | 'shop' }

/** Shared facade grid (also used by the R1 whitebox so both rounds agree on bay positions). */
export function hotelFacadeGrid(p: Pick<HotelParams, 'width' | 'roundedCorner' | 'cornerRadius' | 'canopy' | 'pylon'>) {
  const W = p.width, R = p.roundedCorner ? (p.cornerRadius ?? 3.6) : 0;
  const zA = -W / 2 + (p.roundedCorner === 'north' ? R : 0);
  const zB = W / 2 - (p.roundedCorner === 'south' ? R : 0);
  const endPier = 1.2, pier = 0.5;
  const L = zB - zA;
  const n = Math.max(1, Math.round((L - 2 * endPier + pier) / 4.1));
  const bayW = (L - 2 * endPier - (n - 1) * pier) / n;
  const entryZ = p.pylon?.zLocal ?? (p.canopy ? 0 : null);
  const bays: Bay[] = [];
  for (let i = 0; i < n; i++) {
    const z0 = zA + endPier + i * (bayW + pier);
    bays.push({ z0, z1: z0 + bayW, kind: i % 2 === 0 ? 'cafe' : 'shop' });
  }
  if (entryZ !== null) {
    let best = 0;
    bays.forEach((b, i) => { if (Math.abs((b.z0 + b.z1) / 2 - entryZ) < Math.abs((bays[best].z0 + bays[best].z1) / 2 - entryZ)) best = i; });
    bays[best].kind = 'lobby';
  }
  return { W, R, zA, zB, endPier, pier, bays };
}

export function hotelHeights(storeys = 3) {
  const roofY = FLOORS.ground + FLOORS.upper * (storeys - 1);
  return { roofY, parapetY: roofY + FLOORS.parapet };
}

/** 3-storey Streamline Moderne / Art Deco hotel. Local frame: facade plane x = 0 facing +x, body x in [-depth, 0], z centred. */
export function buildArtDecoHotel(hp: HotelParams, lib: MaterialLibrary): THREE.Group {
  const rand = rng(hp.seed);
  const p = new Parts();
  const hero = (hp.lod ?? 'hero') === 'hero';
  const storeys = hp.storeys ?? 3;
  const { roofY, parapetY } = hotelHeights(storeys);
  const { W, R, zA, zB, endPier, bays } = hotelFacadeGrid(hp);
  const D = hp.depth, gs = FLOORS.glassSetback, ib = FLOORS.interiorBack;
  const body = hp.body, accent = hp.accent, trim: Slot = 'trim_white';
  const lights: LightAnchor[] = [];
  const storefronts: StorefrontProbe[] = [];
  let rounded = 0;
  const pylonZ = hp.pylon?.zLocal;

  // ------------------------------------------------------------ core volumes
  const coreFrontX = R > 0 ? -R : -ib;
  p.bx(body, -D, coreFrontX, 0, roofY, -W / 2, W / 2);               // rear core, full width
  p.bx(body, Math.min(coreFrontX, -ib), -ib + 0.0001, 0, FLOORS.ground, zA, zB); // ground rear core behind shops
  if (R > 0) p.bx(body, -R, -ib, 0, FLOORS.ground, zA, zB);
  p.bx(body, coreFrontX, -gs, FLOORS.ground, roofY, zA, zB);          // upper front core behind windows
  p.bx('roof', -D + 0.3, -0.36, roofY, roofY + 0.02, -W / 2 + 0.3, W / 2 - 0.3);
  // parapet walls on sides and back
  p.bx(body, -D, -gs, roofY, parapetY, -W / 2, -W / 2 + 0.3);
  p.bx(body, -D, -gs, roofY, parapetY, W / 2 - 0.3, W / 2);
  p.bx(body, -D, -D + 0.3, roofY, parapetY, -W / 2, W / 2);
  p.bx(trim, -D - 0.05, -gs, parapetY, parapetY + 0.1, -W / 2 - 0.05, -W / 2 + 0.35, 0.03);
  p.bx(trim, -D - 0.05, -gs, parapetY, parapetY + 0.1, W / 2 - 0.35, W / 2 + 0.05, 0.03);

  // ------------------------------------------------------------ ground floor storefronts
  const gfTop = 3.3;
  // end piers (bullnosed at free facade corners) and inter piers
  const pierBoxes: [number, number][] = [[zA, zA + endPier], [zB - endPier, zB]];
  for (let i = 0; i < bays.length - 1; i++) pierBoxes.push([bays[i].z1, bays[i + 1].z0]);
  const bladePier = pierBoxes.length > 2 ? pierBoxes[pierBoxes.length - 1] : pierBoxes[0];
  // facade z positions where projecting signs interrupt the eyebrows
  const signZ = [pylonZ, hp.blade ? (bladePier[0] + bladePier[1]) / 2 : undefined].filter((z): z is number => z !== undefined).sort((a, b) => a - b);
  pierBoxes.forEach(([z0, z1], i) => {
    const free = i < 2 && ((i === 0 && !(hp.roundedCorner === 'north')) || (i === 1 && !(hp.roundedCorner === 'south')));
    p.bx(body, -0.5, 0, 0, FLOORS.ground, z0, z1, free ? 0.14 : 0.02);
    if (free) rounded++;
    p.bx('interior_wall', -ib, -0.5, 0, FLOORS.ground, z0 + (i < 2 ? 0 : 0.05), z1 - (i < 2 ? 0 : 0.05));
  });
  p.bx(body, -0.5, 0, gfTop, FLOORS.ground, zA, zB, 0.02);             // sign / transom band
  p.bx(accent, 0, 0.05, gfTop + 0.55, gfTop + 0.62, zA + 0.1, zB - 0.1); // racing stripe on band
  p.bx(trim, 0, 0.12, FLOORS.ground - 0.06, FLOORS.ground + 0.1, zA, zB, 0.03); // belt course
  p.bx(accent, -0.5, 0.03, 0, 0.32, zA, zB, 0.02);                     // base course / plinth
  for (const b of bays) {
    const zc = (b.z0 + b.z1) / 2, bw = b.z1 - b.z0;
    p.bx('terrazzo', -ib, -gs, 0, 0.02, b.z0, b.z1);
    p.bx('interior_wall', -ib, -gs, 3.6, FLOORS.ground - 0.001, b.z0, b.z1);
    p.bx('interior_wall', -ib, -ib + 0.04, 0, 3.6, b.z0, b.z1);
    p.bx('emit_interior', -2.7, -1.0, 3.56, 3.6, b.z0 + 0.4, b.z1 - 0.4);
    // storefront frame
    p.bx('window_frame', -gs - 0.04, -gs + 0.04, gfTop - 0.08, gfTop, b.z0, b.z1);
    p.bx('window_frame', -gs - 0.04, -gs + 0.04, 0, 0.06, b.z0, b.z1);
    if (b.kind === 'cafe') {
      // open cafe: folding glass doors stacked at both jambs
      for (const s of [0, 1]) {
        const za = s === 0 ? b.z0 : b.z1 - 0.42;
        for (let k = 0; k < 3; k++) {
          const x = -gs - 0.05 - k * 0.07;
          p.bx('window_frame', x - 0.02, x + 0.02, 0.06, gfTop - 0.08, za, za + 0.42);
          p.bx('glass', x - 0.005, x + 0.005, 0.12, gfTop - 0.14, za + 0.04, za + 0.38);
        }
      }
    } else {
      p.bx(accent, -gs - 0.15, -gs, 0.06, 0.45, b.z0, b.z1, 0.02);  // bulkhead
      p.bx('glass', -gs - 0.01, -gs + 0.01, 0.45, gfTop - 0.08, b.z0, b.z1);
      p.bx('window_frame', -gs - 0.03, -gs + 0.03, 2.62, 2.68, b.z0, b.z1);
      const mull = Math.max(1, Math.round(bw / 1.2));
      for (let k = 1; k < mull; k++) {
        const z = b.z0 + (k * bw) / mull;
        p.bx('window_frame', -gs - 0.03, -gs + 0.03, 0.45, gfTop - 0.08, z - 0.03, z + 0.03);
      }
      if (b.kind === 'lobby') {
        p.bx('chrome', -gs + 0.02, -gs + 0.05, 1.0, 1.05, zc - 0.7, zc - 0.1, 0.01);
        p.bx('chrome', -gs + 0.02, -gs + 0.05, 1.0, 1.05, zc + 0.1, zc + 0.7, 0.01);
      }
    }
    if (hero) {
      if (b.kind === 'cafe') {
        p.bx('wood_bar', -2.9, -2.35, 0, 1.05, b.z0 + 0.5, b.z1 - 0.5, 0.03);
        p.bx('terrazzo', -2.95, -2.25, 1.05, 1.1, b.z0 + 0.45, b.z1 - 0.45, 0.02);
        p.bx('wood_bar', -ib + 0.04, -3.1, 1.2, 2.4, b.z0 + 0.6, b.z1 - 0.6);
        for (let k = 0; k < 3; k++) p.bx('trim_white', -ib + 0.04, -3.05, 1.55 + k * 0.38, 1.58 + k * 0.38, b.z0 + 0.6, b.z1 - 0.6);
        const nB = Math.floor((bw - 1.4) / 0.18);
        for (let k = 0; k < nB; k++) if (rand() < 0.7) p.cy('interior_dark', 0.035, 1.58 + Math.floor(rand() * 3) * 0.38, 1.58 + Math.floor(rand() * 3) * 0.38 + 0.26, -3.2, b.z0 + 0.7 + k * 0.18, { seg: 8 });
        for (let k = 0; k < 3; k++) {
          const z = b.z0 + 0.8 + (k * (bw - 1.6)) / 2;
          p.cy('iron', 0.006, 2.85, 3.6, -2.6, z, { seg: 4 });
          p.geo('table_lamp', new THREE.SphereGeometry(0.11, 12, 8), M(-2.6, 2.78, z));
          p.cy('chrome', 0.02, 0, 0.75, -2.05, z, { seg: 8 });
          p.cy('car_trim', 0.17, 0.75, 0.8, -2.05, z, { seg: 16 });
        }
        // doorway silhouette on back wall
        p.bx('interior_dark', -ib + 0.04, -ib + 0.06, 0.02, 2.2, b.z1 - 0.55 - 0.9 > b.z0 ? b.z1 - 1.45 : b.z0, b.z1 - 0.55);
      } else if (b.kind === 'lobby') {
        p.bx('wood_bar', -2.6, -2.0, 0, 1.08, zc - 1.0, zc + 1.0, 0.05);
        p.bx('chrome', -ib + 0.04, -ib + 0.07, 0.02, 2.4, zc - 0.65, zc - 0.03);
        p.bx('chrome', -ib + 0.04, -ib + 0.07, 0.02, 2.4, zc + 0.03, zc + 0.65);
        for (const s of [-1, 1]) {
          p.cy('planter', 0.25, 0, 0.5, -1.2, zc + s * (bw / 2 - 0.45), { seg: 16 });
          p.geo('foliage', new THREE.IcosahedronGeometry(0.45, 1), M(-1.2, 0.95, zc + s * (bw / 2 - 0.45), 0, 0, 0, 1, 1.3, 1));
        }
      } else {
        for (const x of [-2.8, -1.6]) p.bx('wood_bar', x - 0.3, x + 0.3, 0, 1.4, b.z0 + 0.6, b.z1 - 0.6, 0.02);
        for (const x of [-2.8, -1.6]) for (let k = 0; k < 2; k++) p.bx('trim_white', x - 0.32, x + 0.32, 0.5 + k * 0.45, 0.53 + k * 0.45, b.z0 + 0.6, b.z1 - 0.6);
      }
    } else {
      p.bx('interior_dark', -2.2, -2.15, 0.02, 2.4, b.z0 + 0.4, b.z1 - 0.4);
    }
    // probe off-centre (30% across the bay) so it threads between storefront mullions
    storefronts.push({ id: `${hp.id}/bay${storefronts.length}`, origin: [0.5, 2.55, b.z0 + bw * 0.3], dir: [-1, 0, 0], glassOffset: 0.5 + gs });
    if (b.kind !== 'shop' || hero) lights.push({ kind: 'interior', pos: [-1.9, 3.05, zc] });
  }

  // ------------------------------------------------------------ upper floors (straight facade)
  const lit = (): boolean => rand() < 0.38;
  for (let f = 1; f < storeys; f++) {
    const yf = FLOORS.ground + (f - 1) * FLOORS.upper;
    const sill = yf + 0.85, head = yf + 2.55;
    p.bx(body, -gs, 0, yf, sill, zA, zB);
    p.bx(body, -gs, 0, head, yf + FLOORS.upper, zA, zB);
    p.bx(trim, 0, 0.07, sill - 0.06, sill, zA + 0.05, zB - 0.05, 0.02);
    pierBoxes.forEach(([z0, z1], i) => {
      const free = i < 2 && ((i === 0 && hp.roundedCorner !== 'north') || (i === 1 && hp.roundedCorner !== 'south'));
      p.bx(body, -gs, 0, sill, head, z0, z1, free ? 0.14 : 0);
    });
    for (const b of bays) {
      const bw = b.z1 - b.z0;
      const xg = -FLOORS.reveal;
      p.bx('glass', xg - 0.01, xg + 0.01, sill, head, b.z0, b.z1);
      p.bx(lit() ? 'emit_window' : 'interior_dark', -gs - 0.001, -gs + 0.01, sill + 0.05, head - 0.05, b.z0 + 0.05, b.z1 - 0.05);
      if (hero) {
        p.bx('window_frame', xg - 0.03, xg + 0.03, sill, sill + 0.06, b.z0, b.z1);
        p.bx('window_frame', xg - 0.03, xg + 0.03, head - 0.06, head, b.z0, b.z1);
        p.bx('window_frame', xg - 0.03, xg + 0.03, sill + 1.25, sill + 1.29, b.z0, b.z1);
        const mull = Math.max(2, Math.round(bw / 0.95));
        for (let k = 0; k <= mull; k++) {
          const z = b.z0 + (k * bw) / mull;
          p.bx('window_frame', xg - 0.03, xg + 0.03, sill, head, Math.max(b.z0, z - 0.03), Math.min(b.z1, z + 0.03));
        }
      }
    }
    // eyebrow sun ledge with drip edge, continuous across the straight facade
    const ey0 = head + 0.04;
    const ez0 = hp.roundedCorner === 'north' ? zA : zA + 0.25, ez1 = hp.roundedCorner === 'south' ? zB : zB - 0.25;
    const segs: [number, number][] = [];
    let zs = ez0;
    for (const z of signZ) { segs.push([zs, z - 0.45]); zs = z + 0.45; }
    segs.push([zs, ez1]);
    for (const [z0, z1] of segs) {
      p.bx(trim, -0.02, FLOORS.eyebrow, ey0, ey0 + 0.11, z0, z1, 0.04);
      p.bx(trim, FLOORS.eyebrow - 0.05, FLOORS.eyebrow, ey0 - 0.06, ey0 + 0.02, z0 + 0.02, z1 - 0.02, 0.015);
      p.bx(accent, 0, FLOORS.eyebrow - 0.06, ey0 - 0.005, ey0 + 0.001, z0 + 0.05, z1 - 0.05);
    }
    rounded++;
  }
  // parapet, cornice, speed lines
  p.bx(body, -gs, 0, roofY, parapetY, zA, zB);
  p.bx(trim, -0.4, 0.09, parapetY, parapetY + 0.1, zA - (R > 0 && hp.roundedCorner === 'north' ? 0 : 0.05), zB + (R > 0 && hp.roundedCorner === 'south' ? 0 : 0.05), 0.04);
  for (let k = 0; k < 3; k++) p.bx(accent, 0, 0.04, roofY + 0.14 + k * 0.16, roofY + 0.2 + k * 0.16, zA + 0.15, zB - 0.15, 0.015);

  // ------------------------------------------------------------ feature strips: glass block + portholes in end piers
  const pierA: [number, number] = pierBoxes[0], pierB: [number, number] = pierBoxes[1];
  if (hp.glassBlock) {
    const [z0, z1] = hp.roundedCorner === 'south' ? pierA : pierB;
    const zc = (z0 + z1) / 2, cols = 3, cell = 0.2;
    p.bx(trim, 0, 0.08, FLOORS.ground + 0.25, roofY - 0.3, zc - 0.4, zc + 0.4, 0.03);
    for (let y = FLOORS.ground + 0.35; y + cell < roofY - 0.4; y += cell) {
      for (let c = 0; c < cols; c++) {
        const z = zc - (cols * cell) / 2 + c * cell;
        p.bx('glass_block', 0.08, 0.13, y + 0.01, y + cell - 0.01, z + 0.01, z + cell - 0.01, 0.02, undefined, hp.glassBlockSegments);
      }
    }
  }
  if (hp.portholes) {
    const [z0, z1] = hp.roundedCorner === 'north' ? pierB : pierA;
    const zc = (z0 + z1) / 2;
    for (let f = 1; f < storeys; f++) {
      const yc = FLOORS.ground + (f - 1) * FLOORS.upper + 1.7;
      p.geo(trim, new THREE.TorusGeometry(0.34, 0.06, 10, 28), M(0.02, yc, zc, 0, Math.PI / 2, 0));
      p.geo('glass', new THREE.CircleGeometry(0.33, 24), M(-0.12, yc, zc, 0, Math.PI / 2, 0));
      p.geo(lit() ? 'emit_window' : 'interior_dark', new THREE.CircleGeometry(0.34, 24), M(-0.16, yc, zc, 0, Math.PI / 2, 0));
      p.geo(body, flipFaces(new THREE.CylinderGeometry(0.34, 0.34, 0.16, 24, 1, true)), M(-0.08, yc, zc, 0, 0, Math.PI / 2));
      rounded++;
    }
  }

  // ------------------------------------------------------------ stepped deco parapet + fins
  const steps = hp.parapetSteps ?? 0;
  const zMid = pylonZ ?? (zA + zB) / 2;
  let crownTop = parapetY;
  if (steps > 0) {
    const Wc = Math.min(7, (zB - zA) * 0.4);
    for (let k = 1; k <= steps; k++) {
      const hw = (Wc / 2) * (1 - 0.3 * (k - 1));
      const y0 = parapetY + 0.75 * (k - 1), y1 = parapetY + 0.75 * k;
      p.bx(body, -0.6, 0.05, y0, y1, zMid - hw, zMid + hw, 0.03);
      p.bx(trim, -0.65, 0.11, y1, y1 + 0.09, zMid - hw - 0.05, zMid + hw + 0.05, 0.03);
      crownTop = y1 + 0.09;
    }
    const finZ = pylonZ !== undefined ? [-1.3, 1.3] : [-0.9, 0, 0.9];
    for (const dz of finZ) p.bx(accent, 0, 0.32, FLOORS.ground + FLOORS.upper + 0.5, crownTop - 0.15, zMid + dz - 0.08, zMid + dz + 0.08, 0.05);
    rounded++;
  }

  // ------------------------------------------------------------ Streamline Moderne rounded corner (+ tower)
  if (R > 0) {
    const cz = hp.roundedCorner === 'north' ? -W / 2 + R : W / 2 - R;
    const t0 = hp.roundedCorner === 'north' ? Math.PI / 2 : 0, tl = Math.PI / 2;
    const C = M(-R, 0, cz);
    const sector = (slot: Slot, r: number, y0: number, y1: number, seg = 24) => p.cy(slot, r, y0, y1, 0, 0, { t0, tl, seg, m: C });
    const shell = (slot: Slot, r: number, y0: number, y1: number, inward = false) => {
      const g = new THREE.CylinderGeometry(r, r, y1 - y0, 32, 1, true, t0, tl);
      p.geo(slot, inward ? flipFaces(g) : g, C.clone().multiply(M(0, (y0 + y1) / 2, 0)));
    };
    const mullions = (r: number, y0: number, y1: number, n: number) => {
      for (let k = 0; k <= n; k++) {
        const th = t0 + (k * tl) / n;
        p.bx('window_frame', -0.03, 0.03, y0, y1, -0.04, 0.04, 0, C.clone().multiply(M(r * Math.sin(th), 0, r * Math.cos(th), 0, th, 0)));
      }
    };
    // ground floor: curved glass lobby/cafe with inner core and real interior depth
    sector(accent, R - gs + 0.05, 0, 0.32);
    shell('glass', R - gs, 0.32, gfTop);
    mullions(R - gs, 0.32, gfTop, 6);
    sector(body, R, gfTop, FLOORS.ground);
    sector('interior_wall', R - gs, 3.6, gfTop + 0.001);
    sector('terrazzo', R - gs, 0.0, 0.02);
    sector('interior_wall', 1.6, 0.0, 3.6);
    p.geo('emit_interior', new THREE.RingGeometry(1.8, R - gs - 0.4, 16, 1, t0 - Math.PI / 2, tl).rotateX(Math.PI / 2), C.clone().multiply(M(0, 3.58, 0, 0, Math.PI, 0)));
    p.geo(trim, new THREE.CylinderGeometry(R + 0.12, R + 0.12, 0.16, 32, 1, true, t0, tl), C.clone().multiply(M(0, FLOORS.ground + 0.02, 0)));
    const thMid = t0 + tl * 0.42; // between ground-floor mullions (every tl/6)
    storefronts.push({ id: `${hp.id}/corner`, origin: [-R + (R + 0.5) * Math.sin(thMid), 2.55, cz + (R + 0.5) * Math.cos(thMid)], dir: [-Math.sin(thMid), 0, -Math.cos(thMid)], glassOffset: 0.5 + gs });
    lights.push({ kind: 'interior', pos: [-R + 2.4 * Math.sin(thMid), 3.0, cz + 2.4 * Math.cos(thMid)] });
    // upper floors: ribbon windows wrapping the curve, eyebrows following it
    sector(body, R - gs, FLOORS.ground, roofY);
    for (let f = 1; f < storeys; f++) {
      const yf = FLOORS.ground + (f - 1) * FLOORS.upper, sill = yf + 0.85, head = yf + 2.55;
      sector(body, R, yf, sill);
      sector(body, R, head, yf + FLOORS.upper);
      shell('glass', R - FLOORS.reveal, sill, head);
      shell(lit() ? 'emit_window' : 'interior_dark', R - gs + 0.01, sill + 0.05, head - 0.05);
      mullions(R - FLOORS.reveal, sill, head, 7);
      sector(trim, R + FLOORS.eyebrow, head + 0.04, head + 0.15, 32);
      shell(trim, R + FLOORS.eyebrow - 0.02, head - 0.02, head + 0.06);
      rounded++;
    }
    // curved parapet with speed lines
    shell(body, R, roofY, parapetY);
    shell(body, R - 0.3, roofY, parapetY, true);
    p.geo(trim, new THREE.RingGeometry(R - 0.4, R + 0.09, 32, 1, t0 - Math.PI / 2, tl).rotateX(-Math.PI / 2), C.clone().multiply(M(0, parapetY + 0.1, 0, 0, Math.PI, 0)));
    for (let k = 0; k < 3; k++) shell(accent, R + 0.03, roofY + 0.14 + k * 0.16, roofY + 0.2 + k * 0.16);
    sector('roof', R - 0.3, roofY, roofY + 0.02);
    rounded += 3;
    if (hp.tower) {
      const rt = R - 1.0;
      const T = C;
      p.cy(body, rt, roofY, hp.tower.topY, 0, 0, { seg: 40, m: T });
      for (let k = 0; k < 3; k++) {
        const y = roofY + 1.0 + k * ((hp.tower.topY - roofY - 1.4) / 2.6);
        p.cy(trim, rt + 0.45, y, y + 0.1, 0, 0, { seg: 40, m: T });
        p.geo('glass', new THREE.CylinderGeometry(rt + 0.02, rt + 0.02, 0.6, 40, 1, true), T.clone().multiply(M(0, y - 0.45, 0)));
      }
      for (let k = 0; k < 4; k++) {
        const th = t0 + (k + 0.5) * (tl / 4);
        p.bx(accent, -0.08, 0.08, roofY + 0.2, hp.tower.topY + 0.6, rt - 0.1, rt + 0.35, 0.04, T.clone().multiply(M(0, 0, 0, 0, th, 0)));
      }
      p.cy(trim, rt + 0.15, hp.tower.topY, hp.tower.topY + 0.25, 0, 0, { seg: 40, m: T });
      p.cy(trim, rt * 0.6, hp.tower.topY + 0.25, hp.tower.topY + 0.7, 0, 0, { seg: 32, m: T });
      p.cy(trim, rt * 0.3, hp.tower.topY + 0.7, hp.tower.topY + 1.1, 0, 0, { seg: 24, m: T });
      p.cy('chrome', 0.02, hp.tower.topY + 1.1, hp.tower.spireY, 0, 0, { rTop: 0.005, seg: 8, m: T });
      p.geo('aviation_red', new THREE.SphereGeometry(0.07, 12, 8), T.clone().multiply(M(0, hp.tower.spireY, 0)));
      crownTop = Math.max(crownTop, hp.tower.spireY);
      rounded += 2;
    }
  }

  // ------------------------------------------------------------ rooftop penthouse + mechanicals
  if (hp.penthouse) {
    const px0 = -D * 0.6, px1 = -D * 0.3, pz = (zA + zB) / 2 + (rand() - 0.5) * 3;
    p.bx(body, px0, px1, roofY, roofY + 2.6, pz - 3, pz + 3, 0.08);
    p.bx(trim, px0 - 0.1, px1 + 0.1, roofY + 2.6, roofY + 2.72, pz - 3.1, pz + 3.1, 0.04);
    p.bx('interior_dark', px1, px1 + 0.02, roofY, roofY + 2.1, pz - 0.5, pz + 0.5);
    rounded++;
  }
  if (hero) {
    for (let k = 0; k < 3; k++) {
      const x = -D * (0.15 + 0.2 * rand()) - 3, z = -W / 2 + 1.5 + rand() * (W - 3);
      p.bx('meter_grey', x - 0.6, x + 0.6, roofY, roofY + 0.9, z - 0.5, z + 0.5, 0.04);
      p.cy('iron', 0.35, roofY + 0.9, roofY + 0.95, x, z, { seg: 16 });
    }
  }

  const group = p.build(lib, hp.id);
  const t = tags(group);
  t.solids = [new THREE.Box3(new THREE.Vector3(-D, 0, -W / 2), new THREE.Vector3(0, parapetY, W / 2))];
  t.focal = new THREE.Box3(new THREE.Vector3(-0.6, 0, -W / 2), new THREE.Vector3(0.6, Math.max(parapetY, crownTop), W / 2));
  t.storefronts = hero ? storefronts : [];
  t.lights = hero ? lights : [];
  t.grounded = true;
  t.rounded = rounded;

  // ------------------------------------------------------------ signage (separate inventory items, children of the hotel)
  const addSign = (sp: Parts, id: string, solids: THREE.Box3[], sl: LightAnchor[], m: THREE.Matrix4) => {
    const g = sp.build(lib, id);
    g.applyMatrix4(m);
    const st = tags(g);
    st.invId = id;
    st.inv = { neonSign: 1 };
    st.solids = solids;
    st.lights = sl;
    group.add(g);
    stampAsset(g, 'neonSign', '2.0.0');
    return g;
  };
  const slug = hp.id.replace(/^h\d+_/, '');
  if (hp.canopy) {
    const c = buildCanopy({ text: hp.canopy.text, neon: hp.canopy.neon, width: hp.canopy.widthM, project: hp.canopy.projectM, trim, accent });
    addSign(c.parts, `canopy_${slug}`, c.solids, c.lights, M(0, 0, pylonZ ?? zMid));
  }
  if (hp.pylon) {
    const py = buildPylon({ text: hp.pylon.text, y0: 4.0, topY: hp.pylon.topY, neon: hp.pylon.neon, flute: hp.pylon.flute });
    const g = addSign(py.parts, `pylon_${slug}`, py.solids, py.lights, M(0, 0, hp.pylon.zLocal));
    tags(g).focal = py.box.clone();
  }
  if (hp.blade) {
    const b = buildBlade({ text: hp.blade.text, neon: hp.blade.neon, y0: FLOORS.ground + 0.5, trim });
    const [z0, z1] = bladePier;
    addSign(b.parts, `blade_${slug}`, b.solids, b.lights, M(0, 0, (z0 + z1) / 2));
  }
  if (hp.parapetText) {
    const pt = buildParapetLetters(hp.parapetText.text, hp.parapetText.neon, parapetY + 0.1, 0.85);
    addSign(pt.parts, `parapet_${slug}`, pt.solids, pt.lights, M(0, 0, (zA + zB) / 2 + 1.0));
  }
  stampAsset(group, hero ? 'artDecoHotel' : 'artDecoHotel.backdrop', HOTEL_VERSION);
  return group;
}
