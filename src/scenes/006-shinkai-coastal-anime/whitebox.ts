import * as THREE from 'three/webgpu';
import { MaterialLibrary } from '@/assets/anime6r/materials';
import { tags } from '@/assets/anime6r/kit';
import type { Brief } from './layout';

function addBox(
  parent: THREE.Object3D,
  name: string,
  mat: THREE.Material,
  x0: number,
  x1: number,
  y0: number,
  y1: number,
  z0: number,
  z1: number,
  opts: { surface?: string; castShadow?: boolean; receiveShadow?: boolean } = {},
): THREE.Mesh {
  const w = Math.max(Math.abs(x1 - x0), 0.02);
  const h = Math.max(Math.abs(y1 - y0), 0.02);
  const d = Math.max(Math.abs(z1 - z0), 0.02);
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
  mesh.name = name;
  mesh.position.set((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
  mesh.castShadow = opts.castShadow ?? true;
  mesh.receiveShadow = opts.receiveShadow ?? true;
  if (opts.surface) tags(mesh).surface = opts.surface;
  parent.add(mesh);
  return mesh;
}

/** R1 Whitebox & Physical Scale — exact metric bounding volumes from brief.json. */
export function buildWhitebox(brief: Brief, lib: MaterialLibrary): THREE.Group {
  const root = new THREE.Group();
  root.name = 'anime006:whitebox';

  // 1. Ocean plane extending far to horizon (0% void rays)
  const oceanGrp = new THREE.Group();
  oceanGrp.name = brief.ocean.id;
  const seaMesh = new THREE.Mesh(
    new THREE.PlaneGeometry(brief.ocean.extent * 2, brief.ocean.extent * 2),
    lib.whitebox('ocean'),
  );
  seaMesh.rotation.x = -Math.PI / 2;
  seaMesh.position.set(0, brief.ocean.seaLevelY, 0);
  seaMesh.receiveShadow = true;
  tags(seaMesh).surface = 'ocean';
  oceanGrp.add(seaMesh);
  tags(oceanGrp).invId = brief.ocean.id;
  tags(oceanGrp).inv = { ocean: 1 };
  root.add(oceanGrp);

  // 2. Seaside Boardwalk, Upper Foreground Terrace, Mid Terrace & Hillside Plinths
  const bw = brief.boardwalk;
  const bwGrp = new THREE.Group();
  bwGrp.name = bw.id;
  addBox(bwGrp, 'bw_lower', lib.whitebox('boardwalk'), bw.lowerX[0], bw.lowerX[1], bw.seawallBottomY, bw.lowerY, bw.lowerZ[1], bw.lowerZ[0], { surface: 'boardwalk' });
  addBox(bwGrp, 'bw_upper', lib.whitebox('terrace'), bw.upperX[0], 15.0, bw.seawallBottomY, bw.upperY, bw.upperZ[1], bw.upperZ[0], { surface: 'upperTerrace' });
  addBox(bwGrp, 'bw_mid', lib.whitebox('terrace'), bw.midTerraceX[0], 15.0, bw.seawallBottomY, bw.midTerraceY, bw.midTerraceZ[1], bw.midTerraceZ[0], { surface: 'midTerrace' });
  // Stepped hillside plinths for upper coastal houses (guarantees flush ground contact)
  addBox(bwGrp, 'hill_plinth_1', lib.whitebox('terrace'), 13.8, 36.0, 0, 8.2, -13.0, 6.0, { surface: 'hillside' });
  addBox(bwGrp, 'hill_plinth_2', lib.whitebox('terrace'), 13.8, 36.0, 0, 7.6, -29.0, -13.0, { surface: 'hillside' });
  addBox(bwGrp, 'hill_plinth_3', lib.whitebox('terrace'), 13.8, 36.0, 0, 6.8, -56.0, -29.0, { surface: 'hillside' });
  // Rear coastal hill backdrop closing right & back horizon
  addBox(bwGrp, 'hill_back_slope', lib.whitebox('headland'), 26.0, 95.0, 0, 22.0, -70.0, 35.0, { surface: 'hillside' });
  tags(bwGrp).invId = bw.id;
  tags(bwGrp).inv = { boardwalk: 1 };
  root.add(bwGrp);

  // 3. Distant Curving Coastal Headland enclosing the far bay
  const hlGrp = new THREE.Group();
  hlGrp.name = brief.headland.id;
  const [hx, , hz] = brief.headland.center;
  const r = brief.headland.arcRadius;
  const segs = 14;
  for (let i = 0; i < segs; i++) {
    const t = i / (segs - 1);
    const ang = -0.18 * Math.PI + t * 0.88 * Math.PI;
    const cx = hx + Math.cos(ang) * r;
    const cz = hz - Math.sin(ang) * r * 0.55;
    const h = brief.headland.peakHeight * (0.45 + 0.55 * Math.sin(t * Math.PI));
    const m = new THREE.Mesh(new THREE.BoxGeometry(28, h, 24), lib.whitebox('headland'));
    m.position.set(cx, h * 0.5 - 1.0, cz);
    m.rotation.y = -ang * 0.6;
    hlGrp.add(m);
  }
  tags(hlGrp).invId = brief.headland.id;
  tags(hlGrp).inv = { headland: 1 };
  root.add(hlGrp);

  // 4. Stepped Coastal Buildings (exact stepped floor massing)
  for (const b of brief.buildings) {
    const g = new THREE.Group();
    g.name = b.id;
    g.position.set(b.pos[0], b.pos[1], b.pos[2]);
    const [w, totalH, d] = b.dims;
    const floorH = totalH / b.stories;
    const solids: THREE.Box3[] = [];
    for (let f = 0; f < b.stories; f++) {
      const step = f * b.stepBackPerFloor;
      const x0 = -w / 2 + step;
      const x1 = w / 2;
      const y0 = f * floorH;
      const y1 = (f + 1) * floorH;
      const surf = f === b.stories - 1 ? 'bldg_roof' : f === 0 ? 'bldg_balcony' : undefined;
      addBox(g, `${b.id}_f${f}`, lib.whitebox('building'), x0, x1, y0, y1, -d / 2, d / 2, { surface: surf });
      solids.push(new THREE.Box3(new THREE.Vector3(x0, y0, -d / 2), new THREE.Vector3(x1, y1, d / 2)));
    }
    tags(g).invId = b.id;
    tags(g).inv = { buildings: 1 };
    tags(g).grounded = true;
    tags(g).solids = solids;
    root.add(g);
  }

  // 5. Metal Railings (whitebox thin bars)
  for (const rl of brief.railings) {
    const g = new THREE.Group();
    g.name = rl.id;
    const p0 = new THREE.Vector3(...rl.start);
    const p1 = new THREE.Vector3(...rl.end);
    const mid = p0.clone().add(p1).multiplyScalar(0.5);
    const len = p0.distanceTo(p1);
    const ang = Math.atan2(p1.x - p0.x, p1.z - p0.z);
    g.position.set(mid.x, p0.y, mid.z);
    g.rotation.y = ang;
    addBox(g, `${rl.id}_wb`, lib.whitebox('railing'), -0.04, 0.04, 0, rl.height, -len / 2, len / 2);
    tags(g).invId = rl.id;
    tags(g).inv = { railings: 1 };
    tags(g).grounded = true;
    tags(g).solids = [new THREE.Box3(new THREE.Vector3(-0.04, 0, -len / 2), new THREE.Vector3(0.04, rl.height, len / 2))];
    root.add(g);
  }

  // 6. Utility Poles
  for (const p of brief.poles) {
    const g = new THREE.Group();
    g.name = p.id;
    g.position.set(p.pos[0], p.pos[1], p.pos[2]);
    const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.17, p.height, 12), lib.whitebox('pole'));
    shaft.position.y = p.height / 2;
    shaft.castShadow = true;
    g.add(shaft);
    for (let c = 0; c < p.crossarms; c++) {
      const cy = p.height - 0.8 - c * 1.15;
      addBox(g, `${p.id}_arm${c}`, lib.whitebox('pole'), -0.95, 0.95, cy - 0.06, cy + 0.06, -0.06, 0.06);
    }
    tags(g).invId = p.id;
    tags(g).inv = { poles: 1 };
    tags(g).grounded = true;
    tags(g).solids = [new THREE.Box3(new THREE.Vector3(-0.18, 0, -0.18), new THREE.Vector3(0.18, p.height, 0.18))];
    root.add(g);
  }

  // 7. AC Units & Terrace Props
  for (const ap of brief.acProps) {
    const g = new THREE.Group();
    g.name = ap.id;
    g.position.set(ap.pos[0], ap.pos[1], ap.pos[2]);
    g.rotation.y = ap.rotY;
    const dims: [number, number, number] =
      ap.kind === 'acPair' ? [1.75, 0.92, 0.45] : ap.kind === 'metalSteps' ? [1.15, 0.95, 1.3] : [0.85, 0.82, 0.42];
    addBox(g, `${ap.id}_wb`, lib.whitebox('ac'), -dims[0] / 2, dims[0] / 2, 0, dims[1], -dims[2] / 2, dims[2] / 2);
    tags(g).invId = ap.id;
    tags(g).inv = { acProps: 1 };
    tags(g).grounded = true;
    tags(g).solids = [
      new THREE.Box3(new THREE.Vector3(-dims[0] / 2, 0, -dims[2] / 2), new THREE.Vector3(dims[0] / 2, dims[1], dims[2] / 2)),
    ];
    root.add(g);
  }

  // 8. Foliage Volume Massing (whitebox puffs)
  for (const fl of brief.foliage) {
    const g = new THREE.Group();
    g.name = fl.id;
    g.position.set(fl.pos[0], fl.pos[1], fl.pos[2]);
    const mesh = new THREE.Mesh(new THREE.SphereGeometry(1, 14, 10), lib.whitebox('foliage'));
    mesh.scale.set(fl.radius[0], fl.radius[1], fl.radius[2]);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    g.add(mesh);
    tags(g).invId = fl.id;
    tags(g).inv = { foliage: 1 };
    root.add(g);
  }

  return root;
}
