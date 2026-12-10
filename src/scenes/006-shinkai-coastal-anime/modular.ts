import * as THREE from 'three/webgpu';
import {
  tags,
  createSeasideBoardwalk,
  createStylizedOcean,
  createDistantCoastline,
  createCoastalTerraceBuilding,
  createMetalRailing,
  createUtilityPole,
  createCatenaryWireSpans,
  createAcUnitAndProps,
  createPainterlyFoliage,
} from '@/assets/anime6r';
import type { MaterialLibrary, Slot, AcPropKind } from '@/assets/anime6r';
import { registerModularBuilder } from './layout';
import type { Brief } from './layout';

/** R2+ Modular World Assembly using the 8 parametric L2 assets under src/assets/anime6r/. */
export function buildModularWorld(brief: Brief, lib: MaterialLibrary): THREE.Group {
  const root = new THREE.Group();
  root.name = 'anime006:modular';

  // 1. Sparkling coastal ocean & shore foam
  const ocean = createStylizedOcean(lib, {
    id: brief.ocean.id,
    seaLevelY: brief.ocean.seaLevelY,
    shoreX: brief.ocean.shoreX,
    extent: brief.ocean.extent,
  });
  tags(ocean).invId = brief.ocean.id;
  tags(ocean).inv = { ocean: 1 };
  root.add(ocean);

  // 2. Seaside boardwalk, seawall, stepped concrete terrace, wet puddles & bollards
  const bw = createSeasideBoardwalk(lib, {
    id: brief.boardwalk.id,
    lowerX: brief.boardwalk.lowerX as [number, number],
    lowerY: brief.boardwalk.lowerY,
    lowerZ: brief.boardwalk.lowerZ as [number, number],
    upperX: brief.boardwalk.upperX as [number, number],
    upperY: brief.boardwalk.upperY,
    upperZ: brief.boardwalk.upperZ as [number, number],
    midTerraceX: brief.boardwalk.midTerraceX as [number, number],
    midTerraceY: brief.boardwalk.midTerraceY,
    midTerraceZ: brief.boardwalk.midTerraceZ as [number, number],
    seawallBottomY: brief.boardwalk.seawallBottomY,
    bollardZ: brief.boardwalk.bollardZ,
  });
  tags(bw).invId = brief.boardwalk.id;
  tags(bw).inv = { boardwalk: 1 };
  root.add(bw);

  // 3. Curving distant coastal bay headland & sunlit hillside village
  const hl = createDistantCoastline(lib, {
    id: brief.headland.id,
    center: brief.headland.center as [number, number, number],
    arcRadius: brief.headland.arcRadius,
    peakHeight: brief.headland.peakHeight,
    villageCount: brief.headland.villageCount,
  });
  tags(hl).invId = brief.headland.id;
  tags(hl).inv = { headland: 1 };
  root.add(hl);

  // 4. Stepped coastal concrete/plaster terrace buildings
  for (const b of brief.buildings) {
    const bldg = createCoastalTerraceBuilding(lib, {
      id: b.id,
      dims: b.dims as [number, number, number],
      stories: b.stories,
      stepBackPerFloor: b.stepBackPerFloor,
      wallSlot: b.wallSlot as Slot,
      upperSlot: b.upperSlot as Slot,
      accentSlot: b.accentSlot as Slot,
      hasAwning: b.hasAwning,
      hasRoofRail: b.hasRoofRail,
    });
    bldg.position.set(b.pos[0], b.pos[1], b.pos[2]);
    tags(bldg).invId = b.id;
    tags(bldg).inv = { buildings: 1 };
    root.add(bldg);
  }

  // 5. Crisp tubular metal railings
  for (const r of brief.railings) {
    const rail = createMetalRailing(lib, {
      id: r.id,
      start: r.start as [number, number, number],
      end: r.end as [number, number, number],
      height: r.height,
      slot: r.slot as Slot,
    });
    tags(rail).invId = r.id;
    tags(rail).inv = { railings: 1 };
    root.add(rail);
  }

  // 6. Towering coastal utility poles + sagging catenary power lines
  const poleAnchors = new Map<string, THREE.Vector3[]>();
  for (const p of brief.poles) {
    const res = createUtilityPole(lib, {
      id: p.id,
      pos: p.pos as [number, number, number],
      height: p.height,
      crossarms: p.crossarms,
      hasTransformer: p.hasTransformer,
      variant: p.variant as 'coastal' | 'mast',
    });
    tags(res.group).invId = p.id;
    tags(res.group).inv = { poles: 1 };
    poleAnchors.set(p.id, res.wireAnchors);
    root.add(res.group);
  }
  const spans: Array<[THREE.Vector3[], THREE.Vector3[]]> = [];
  for (const [aId, bId] of brief.wireSpans) {
    const a = poleAnchors.get(aId);
    const b = poleAnchors.get(bId);
    if (a && b) spans.push([a, b]);
  }
  if (spans.length > 0) {
    root.add(createCatenaryWireSpans(lib, spans, 'catenary_wires'));
  }

  // 7. AC condenser units, metal terrace stairs & utility boxes
  for (const ap of brief.acProps) {
    const prop = createAcUnitAndProps(lib, {
      id: ap.id,
      kind: ap.kind as AcPropKind,
      pos: ap.pos as [number, number, number],
      rotY: ap.rotY,
    });
    tags(prop).invId = ap.id;
    tags(prop).inv = { acProps: 1 };
    root.add(prop);
  }

  // 8. Normal-transferred lush Shinkai painterly foliage clusters
  for (const fl of brief.foliage) {
    const cluster = createPainterlyFoliage(lib, {
      id: fl.id,
      pos: fl.pos as [number, number, number],
      radius: fl.radius as [number, number, number],
      slot: fl.slot as Slot,
      seed: fl.seed,
    });
    tags(cluster).invId = fl.id;
    tags(cluster).inv = { foliage: 1 };
    root.add(cluster);
  }

  return root;
}

export function initModular006(): void {
  registerModularBuilder(buildModularWorld);
}
