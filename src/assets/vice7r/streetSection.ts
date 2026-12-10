import * as THREE from 'three/webgpu';
import { Parts, M, rng, tags, stampAsset } from './kit';
import { MaterialLibrary, Slot } from './materials';

export const STREET_VERSION = '2.0.0';

/** Manhole centres on the carriageway (x, z); also the R6 steam vents. */
export const MANHOLES: [number, number][] = [[3.9, -18], [7.2, 9], [4.2, 31]];
/** Gutter grate z positions on the west gutter. */
export const GUTTER_GRATES = [12, -26, 38];

export interface StreetSections {
  westLot: { x: number[]; topY: number };
  westSidewalk: { x: number[]; topY: number };
  carriageway: { x: number[]; profile: number[][]; markings: { parkingLineX: number; centerDoubleYellowX: number }; curbHeightM: number; gutterWidthM: number };
  eastSidewalk: { x: number[]; topY: number };
  lawn: { x: number[]; topY: number; path: { x: number[] } };
  beach: { x: number[]; topY: number };
  ocean: { x: number[]; topY: number };
  crossStreet: { z: number[]; topY: number };
  streetZ: number[];
  farGroundY: number;
}

/** Crowned carriageway height at x (piecewise-linear cross-section profile). */
export function roadY(profile: number[][], x: number): number {
  if (x <= profile[0][0]) return profile[0][1];
  for (let i = 0; i < profile.length - 1; i++) {
    const [x0, y0] = profile[i], [x1, y1] = profile[i + 1];
    if (x <= x1) return y0 + ((x - x0) / (x1 - x0)) * (y1 - y0);
  }
  return profile[profile.length - 1][1];
}

/** Analytic walkable-surface height used for placement (the gates re-measure it by raycast). */
export function surfaceHeight(s: StreetSections, x: number, z: number): number {
  const cw = s.carriageway;
  if (x < cw.x[0]) return z > s.crossStreet.z[0] && z < s.crossStreet.z[1] ? s.crossStreet.topY : s.westSidewalk.topY;
  if (x <= cw.x[1]) return roadY(cw.profile, x);
  if (x < s.lawn.x[0]) return s.eastSidewalk.topY;
  if (x < s.beach.x[0]) return s.lawn.topY;
  if (x < s.ocean.x[0]) return s.beach.topY;
  return s.ocean.topY;
}

function blob(rand: () => number, rx: number, rz: number): THREE.Shape {
  const shape = new THREE.Shape();
  const n = 18, ph = rand() * 6;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    const k = 0.75 + 0.25 * Math.sin(a * 3 + ph) * Math.cos(a * 2 - ph);
    const x = Math.cos(a) * rx * k, y = Math.sin(a) * rz * k;
    if (i === 0) shape.moveTo(x, y); else shape.lineTo(x, y);
  }
  shape.closePath();
  return shape;
}

/** Ocean Drive cross-section: west lot/sidewalk, chamfered curbs, crowned road + gutters, markings, puddles, grates, east sidewalk, park lawn, beach, ocean. */
export function buildStreetSection(s: StreetSections, lib: MaterialLibrary, seed: number): THREE.Group {
  const rand = rng(seed);
  const group = new THREE.Group();
  group.name = 'street_section';
  const [Z0, Z1] = s.streetZ;
  const cw = s.carriageway, prof = cw.profile, curbW = 0.15, ch = cw.curbHeightM;
  const [csz0, csz1] = s.crossStreet.z;
  const surfaces = new Map<string, Parts>();
  const on = (id: string) => { let p = surfaces.get(id); if (!p) surfaces.set(id, (p = new Parts())); return p; };
  const slab = (id: string, slot: Slot, x0: number, x1: number, z0: number, z1: number, top: number) => on(id).bx(slot, x0, x1, top - 0.35, top, z0, z1);
  /** Flat geometry in the x/z plane (y = 0) draped onto the road crown with a small lift. */
  const drape = (g: THREE.BufferGeometry, lift: number) => {
    const pos = g.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) pos.setY(i, roadY(prof, pos.getX(i)) + lift);
    g.computeVertexNormals();
    return g;
  };
  const flat = (w: number, d: number, segX = 1) => new THREE.PlaneGeometry(w, d, segX, 1).rotateX(-Math.PI / 2);

  // far ground + west lot / sidewalk (split by the cross street)
  on('far').geo('ground_far', flat(8000, 8000), M(0, s.farGroundY, 0));
  slab('westSidewalk', 'concrete', s.westLot.x[0], -curbW, csz1, Z1, s.westSidewalk.topY);
  slab('westSidewalk', 'concrete', s.westLot.x[0], -curbW, Z0, csz0, s.westSidewalk.topY);
  on('crossStreet').bx('asphalt', s.westLot.x[0], cw.x[0], s.crossStreet.topY - 0.3, s.crossStreet.topY, csz0, csz1);

  // carriageway strips following the crown profile
  for (let i = 0; i < prof.length - 1; i++) {
    const [x0, y0] = prof[i], [x1, y1] = prof[i + 1];
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([x0, y0, Z1, x1, y1, Z1, x1, y1, Z0, x0, y0, Z0], 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 1, 0, 1, 1, 0, 1], 2));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    g.computeVertexNormals();
    on('road').geo(i === 0 || i === prof.length - 2 ? 'gutter' : 'asphalt', g);
  }

  // chamfered curbs
  const curb = (pts: [number, number][]) => { const sh = new THREE.Shape(); pts.forEach(([x, y], i) => (i ? sh.lineTo(x, y) : sh.moveTo(x, y))); sh.closePath(); return sh; };
  const westCurb = curb([[-curbW, -0.05], [0, -0.05], [0, ch - 0.03], [-0.03, ch], [-curbW, ch]]);
  const eastX = cw.x[1];
  const eastCurb = curb([[eastX + curbW, -0.05], [eastX + curbW, ch], [eastX + 0.03, ch], [eastX, ch - 0.03], [eastX, -0.05]]);
  const alongZ = (sh: THREE.Shape, z0: number, z1: number) => on('curb').geo('curb', new THREE.ExtrudeGeometry(sh, { depth: z1 - z0, bevelEnabled: false }), M(0, 0, z0));
  alongZ(westCurb, Z0, csz0);
  alongZ(westCurb, csz1, Z1);
  alongZ(eastCurb, Z0, Z1);
  const crossTop = s.crossStreet.topY;
  const southEdge = curb([[csz1, crossTop - 0.05], [csz1, crossTop + ch - 0.03], [csz1 + 0.03, crossTop + ch], [csz1 + curbW, crossTop + ch], [csz1 + curbW, crossTop - 0.05]]);
  const northEdge = curb([[csz0, crossTop - 0.05], [csz0 - curbW, crossTop - 0.05], [csz0 - curbW, crossTop + ch], [csz0 - 0.03, crossTop + ch], [csz0, crossTop + ch - 0.03]]);
  for (const sh of [southEdge, northEdge]) on('curb').geo('curb', new THREE.ExtrudeGeometry(sh, { depth: -curbW - s.westLot.x[0], bevelEnabled: false }), M(-curbW, 0, 0, 0, -Math.PI / 2, 0));

  // markings: parking line, double yellow centre, zebra crosswalk south of the cross street
  const lift = 0.005;
  const gapZ0 = csz0 - 1, gapZ1 = csz1 + 4.6;
  const line = (slot: Slot, xa: number, xb: number, za: number, zb: number) => on('road').geo(slot, drape(flat(xb - xa, zb - za).translate((xa + xb) / 2, 0, (za + zb) / 2), lift));
  for (const [za, zb] of [[Z0, gapZ0], [gapZ1, Z1]]) {
    line('paint_white', cw.markings.parkingLineX - 0.06, cw.markings.parkingLineX + 0.06, za, zb);
    const cx = cw.markings.centerDoubleYellowX;
    line('paint_yellow', cx - 0.2, cx - 0.08, za, zb);
    line('paint_yellow', cx + 0.08, cx + 0.2, za, zb);
  }
  for (let x = 0.7; x < eastX - 0.6; x += 0.9) {
    on('road').geo('paint_white', drape(new THREE.PlaneGeometry(0.45, 3.0, 3, 1).rotateX(-Math.PI / 2).translate(x + 0.225, 0, csz1 + 2.6), lift));
  }

  // rain puddles: kept inside one crown segment each so the draped blob stays planar
  const roadPuddles: [number, number, number, number][] = [];
  for (let i = 0; i < 16; i++) {
    const inParking = i % 3 !== 2;
    const z = -40 + rand() * 80;
    const rx = inParking ? 0.35 + rand() * 0.45 : 0.4 + rand() * 0.6;
    const x = inParking ? 0.5 + rx + rand() * (1.8 - 2 * rx) : 2.5 + rx + rand() * (3.2 - 2 * rx);
    roadPuddles.push([x, z, rx, 0.8 + rand() * 1.8]);
  }
  for (const [x, z, rx, rz] of roadPuddles) {
    on('road').geo('puddle', drape(new THREE.ShapeGeometry(blob(rand, rx, rz), 2).rotateX(-Math.PI / 2).translate(x, 0, z), lift + 0.001));
  }
  for (let i = 0; i < 8; i++) {
    const west = i < 5;
    const x = west ? -5.6 + rand() * 1.0 : 9.6 + rand() * 2.4;
    const z = -30 + rand() * 60;
    on(west ? 'westSidewalk' : 'eastSidewalk').geo('puddle', new THREE.ShapeGeometry(blob(rand, 0.3 + rand() * 0.3, 0.5 + rand() * 0.8), 2).rotateX(-Math.PI / 2).translate(x, s.westSidewalk.topY + 0.004, z));
  }

  // manholes, gutter grates, curb inlets
  for (const [x, z] of MANHOLES) {
    on('road').geo('iron', drape(new THREE.CircleGeometry(0.42, 28).rotateX(-Math.PI / 2).translate(x, 0, z), 0.006));
  }
  for (const z of GUTTER_GRATES) {
    on('road').geo('iron', drape(flat(0.4, 0.9, 2).translate(0.23, 0, z), 0.006));
    on('curb').bx('interior_dark', -0.02, 0.002, 0.02, ch - 0.05, z - 0.6, z + 0.6);
  }

  // east sidewalk, park lawn + path, beach, ocean
  slab('eastSidewalk', 'concrete', eastX + curbW, s.lawn.x[0], Z0, Z1, s.eastSidewalk.topY);
  slab('lawn', 'lawn', s.lawn.x[0], s.lawn.x[1], Z0, Z1, s.lawn.topY);
  slab('path', 'path', s.lawn.path.x[0], s.lawn.path.x[1], Z0, Z1, s.lawn.topY + 0.006);
  slab('beach', 'sand', s.beach.x[0], s.beach.x[1], Z0, Z1, s.beach.topY);
  on('ocean').geo('ocean', flat(s.ocean.x[1] - s.ocean.x[0], 6000).translate((s.ocean.x[0] + s.ocean.x[1]) / 2, s.ocean.topY, 0));

  for (const [id, parts] of surfaces) {
    const g = parts.build(lib, `street:${id}`);
    for (const m of g.children) {
      tags(m).surface = id;
      m.castShadow = id === 'curb';
      m.receiveShadow = true;
    }
    group.add(g);
  }
  stampAsset(group, 'streetSection', STREET_VERSION);
  return group;
}
