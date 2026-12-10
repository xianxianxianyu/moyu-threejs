import * as THREE from 'three/webgpu';
import brief from './brief.json';
import {
  buildArtDecoHotel, buildClassicCar, buildCafeTerrace, buildPalm, buildStreetSection, buildStreetLight, buildStreetProp,
  buildCoralSeawall, buildSkylineTower, buildStreetClutter, hotelFacadeGrid, surfaceHeight, roadY, rng, tags, MaterialLibrary, DEG, MANHOLES, GUTTER_GRATES,
} from '@/assets/vice7r';
import type { HotelParams, TerraceParams, PropKind, Slot, StreetSections, TowerSpec, ClutterParams } from '@/assets/vice7r';
import { whiteboxBuilders } from './whitebox';
import { buildSteam } from './atmosphere';

export type Brief = typeof brief;
export type Round = 'r1' | 'r2' | 'r3' | 'r4' | 'r5' | 'r6' | 'r7';
export const roundStage = (r: Round) => Number(r.slice(1));

/** One builder per brief category; R1 swaps in whitebox massing with identical gate tags. */
export interface Builders {
  street(s: StreetSections): THREE.Group;
  hotel(h: HotelParams): THREE.Group;
  car(c: { id: string; variant: 'convertible' | 'coupe'; paint: Slot; lightsOn: boolean; parkingLights?: boolean; dims: { length: number; width: number; height: number } }): THREE.Group;
  terrace(t: TerraceParams): THREE.Group;
  palm(p: { id: string; species: 'coconut' | 'royal'; height: number; leanAz: number; lean: number; seed: number; leafSegments?: number }): THREE.Group;
  streetLight(id: string, height: number, arm: number): THREE.Group;
  prop(id: string, kind: PropKind, dims: { x: number; y: number; z: number }, variant?: string): THREE.Group;
  seawall(p: { id: string; z0: number; z1: number; height: number; thickness: number; openings: { z: number; widthM: number }[]; seed: number; bevelSegments?: number }): THREE.Group;
  tower(t: TowerSpec, seed: number): THREE.Group;
}

function assetBuilders(lib: MaterialLibrary): Builders {
  return {
    street: (s) => buildStreetSection(s, lib, brief.seed),
    hotel: (h) => buildArtDecoHotel(h, lib),
    car: (c) => buildClassicCar(c, lib),
    terrace: (t) => buildCafeTerrace(t, lib),
    palm: (p) => buildPalm(p, lib),
    streetLight: (id, h, arm) => buildStreetLight(id, h, arm, lib),
    prop: (id, kind, _dims, variant) => buildStreetProp(id, kind, lib, variant),
    seawall: (p) => buildCoralSeawall(p, lib),
    tower: (t, seed) => buildSkylineTower(t, seed, lib),
  };
}

const S = brief.sections as StreetSections;

/** Place an object's origin (its contact anchor) on the walkable surface under (x, z). */
function place(o: THREE.Object3D, x: number, z: number, rotY = 0, y?: number): THREE.Object3D {
  o.position.set(x, y ?? surfaceHeight(S, x, z), z);
  o.rotation.y = rotY;
  return o;
}

export function hotelParams(h: Brief['hotels'][number] | Brief['backdropBuildings'][number], i: number, backdrop: boolean): HotelParams {
  const f = 'features' in h ? (h.features as Record<string, unknown>) : {};
  const width = h.z[1] - h.z[0];
  return {
    id: h.id,
    name: 'name' in h ? h.name : h.id,
    width,
    depth: h.depth,
    body: h.body as Slot,
    accent: h.accent as Slot,
    storeys: 'storeys' in h ? h.storeys : 3,
    lod: backdrop ? 'backdrop' : 'hero',
    roundedCorner: ('roundedCorner' in h ? h.roundedCorner : f.roundedCorner) as HotelParams['roundedCorner'],
    cornerRadius: (f.cornerRadiusM as number | undefined) ?? 3.6,
    tower: f.tower as HotelParams['tower'],
    pylon: f.pylon as HotelParams['pylon'],
    canopy: f.canopy as HotelParams['canopy'],
    blade: f.blade as HotelParams['blade'],
    parapetText: f.parapetText as HotelParams['parapetText'],
    portholes: f.portholes as boolean | undefined,
    glassBlock: f.glassBlock as boolean | undefined,
    parapetSteps: f.parapetSteps as number | undefined,
    penthouse: f.penthouse as boolean | undefined,
    seed: brief.seed + i * 101,
  };
}

/** Build the whole Ocean Drive world for a round from the typed brief. */
export function buildWorld(round: Round, lib: MaterialLibrary): THREE.Group {
  const b: Builders = round === 'r1' ? whiteboxBuilders(lib) : assetBuilders(lib);
  const root = new THREE.Group();
  root.name = `vice7r:${round}`;
  const add = (o: THREE.Object3D, id: string, inv?: Record<string, number>) => {
    const t = tags(o);
    t.invId = id;
    if (inv) t.inv = inv;
    root.add(o);
    return o;
  };

  add(b.street(S), 'street_section', { streetSection: 1 });
  // R7: trim subdivisions that are sub-pixel at every camera distance (glass-block and seawall bevels, leaflet blades)
  const r7 = roundStage(round) >= 7;

  const fx = brief.sections.westFacadeX;
  brief.hotels.forEach((h, i) => add(place(b.hotel({ ...hotelParams(h, i, false), glassBlockSegments: r7 ? 1 : undefined }), fx, (h.z[0] + h.z[1]) / 2), h.id, { hotel: 1 }));
  brief.backdropBuildings.forEach((h, i) => add(place(b.hotel(hotelParams(h, i + 10, true)), fx, (h.z[0] + h.z[1]) / 2), h.id, { backdropBuilding: 1 }));

  for (const c of brief.cars) {
    // R7: the hero convertible gets the deep metallic teal base coat (R1-R6 keep the pearl-cream slot)
    const paint = (roundStage(round) >= 7 && 'paintR7' in c ? c.paintR7 : c.paint) as Slot;
    const car = b.car({ id: c.id, variant: c.variant as 'convertible' | 'coupe', paint, lightsOn: c.lightsOn, parkingLights: 'parkingLights' in c ? c.parkingLights : false, dims: c.dims });
    // heading north: local +x -> world -z; roll matches the parking-lane cross slope
    const half = c.dims.width / 2;
    const slope = (roadY(S.carriageway.profile, c.x + half) - roadY(S.carriageway.profile, c.x - half)) / c.dims.width;
    place(car, c.x, c.z, 90 * DEG);
    car.rotation.set(-Math.atan(slope), 90 * DEG, 0, 'YXZ');
    add(car, c.id, { car: 1 });
  }

  brief.terraces.forEach((t, i) => {
    const terrace = b.terrace({
      id: t.id, rowsX: t.rowsX, tablesZ: t.tablesZ, umbrellaRowX: t.umbrellaRowX, planters: t.planters, menuBoard: t.menuBoard,
      seed: brief.seed + 500 + i, chairOffsetZ: brief.furniture.chair.offsetZ, planterDims: brief.furniture.planter,
    });
    terrace.position.set(0, S.westSidewalk.topY, 0);
    add(terrace, t.id);
  });

  brief.palms.forEach((p, i) => add(place(b.palm({ ...p, species: p.species as 'coconut' | 'royal', seed: brief.seed + 900 + i, leafSegments: r7 ? 3 : undefined }), p.x, p.z), p.id, { palm: 1 }));
  for (const l of brief.streetLights) add(place(b.streetLight(l.id, l.height, l.armM), l.x, l.z, Math.PI), l.id, { streetLight: 1 });
  for (const pr of brief.props) {
    const kind = pr.kind as PropKind;
    const dims = brief.propDims[kind];
    add(place(b.prop(pr.id, kind, dims, 'variant' in pr ? pr.variant : undefined), pr.x, pr.z, pr.x > 5 ? Math.PI : 0), pr.id, { [kind]: 1 });
  }

  const sw = brief.sections.seawall;
  add(place(b.seawall({ id: 'seawall', z0: sw.z[0], z1: sw.z[1], height: sw.heightM, thickness: sw.thicknessM, openings: sw.openings, seed: brief.seed + 1300, bevelSegments: r7 ? 1 : undefined }), (sw.x[0] + sw.x[1]) / 2, 0), 'seawall', { seawall: 1 });

  brief.skyline.forEach((t, i) => add(place(b.tower(t, brief.seed + 2000 + i), t.x, t.z, 0, S.farGroundY), t.id, { skylineTower: 1 }));
  // Collins Ave side: low/mid-rise massing behind the hotel row (fills the top45 lot)
  brief.rearBlocks.forEach((t, i) => add(place(b.tower({ ...t, body: t.body as Slot }, brief.seed + 3000 + i), t.x, t.z), t.id, { rearBlock: 1 }));

  if (roundStage(round) >= 6) {
    root.add(buildDressing(lib));
    root.add(buildSteam([...MANHOLES.map(([x, z]): [number, number, number] => [x, roadY(S.carriageway.profile, x), z]), [0.23, 0.01, GUTTER_GRATES[0]]], brief.seed + 4000, roundStage(round) >= 7));
  }
  root.updateMatrixWorld(true);
  return root;
}

export { brief };

/** R6 narrative micro-dressing placements derived from the brief (gutters, piers, news boxes, cafe tables). */
function buildDressing(lib: MaterialLibrary): THREE.Object3D {
  const d = brief.dressing;
  const rand = rng(brief.seed + 4100);
  const leaflets: [number, number, number, number][] = [];
  for (const band of d.leafletBands) {
    for (let i = 0; i < band.n; i++) {
      const x = band.x[0] + rand() * (band.x[1] - band.x[0]), z = band.z[0] + rand() * (band.z[1] - band.z[0]);
      leaflets.push([x, surfaceHeight(S, x, z), z, Math.PI / 2 + (rand() - 0.5) * band.yawJitter]);
    }
  }
  const posters: ClutterParams['posters'] = [];
  const slots = ['poster_coral', 'poster_teal', 'poster_yellow'] as const;
  d.posterHotels.forEach((id, i) => {
    const h = brief.hotels.find((x) => x.id === id)!;
    const grid = hotelFacadeGrid({ width: h.z[1] - h.z[0], roundedCorner: 'roundedCorner' in h.features ? (h.features.roundedCorner as 'north') : undefined, cornerRadius: 3.6 });
    const zc = (h.z[0] + h.z[1]) / 2;
    const piers = [[grid.zA, grid.zA + grid.endPier], ...grid.bays.slice(0, -1).map((b, k) => [b.z1, grid.bays[k + 1].z0])];
    for (const [a, b] of piers.slice(0, 2)) posters.push({ x: brief.sections.westFacadeX, y: S.westSidewalk.topY + 1.55, z: zc + (a + b) / 2, rotY: 0, w: Math.min(0.42, b - a - 0.08), h: 0.6, slot: slots[(i + posters.length) % 3] });
  });
  for (const p of brief.props.filter((x) => x.kind === 'newsBox')) posters.push({ x: p.x, y: S.westSidewalk.topY + 0.76, z: p.z + 0.226, rotY: -Math.PI / 2, w: 0.3, h: 0.4, slot: slots[posters.length % 3] });
  const tabletops: [number, number, number][] = [];
  for (const t of brief.terraces) for (const x of t.rowsX) for (const z of t.tablesZ) tabletops.push([x - 0.05, S.westSidewalk.topY + brief.furniture.table.height, z]);
  const g = buildStreetClutter({ id: 'street_clutter', leaflets, posters, tabletops }, lib);
  tags(g).invId = 'street_clutter';
  return g;
}
