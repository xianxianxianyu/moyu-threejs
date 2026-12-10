import * as THREE from 'three/webgpu';
import { Parts, stampAsset, tags } from './kit';
import type { MaterialLibrary } from './materials';

export interface SeasideBoardwalkOptions {
  id: string;
  lowerX: [number, number];
  lowerY: number;
  lowerZ: [number, number];
  upperX: [number, number];
  upperY: number;
  upperZ: [number, number];
  midTerraceX: [number, number];
  midTerraceY: number;
  midTerraceZ: [number, number];
  seawallBottomY: number;
  bollardZ: number[];
}

/**
 * Elevated sunlit waterfront boardwalk promenade, weathered concrete seawall embankment,
 * stepped foreground concrete terrace with retaining blocks, wet rainwater puddles,
 * bollards, and inland stepped hillside plinths.
 */
export function createSeasideBoardwalk(
  lib: MaterialLibrary,
  opts: SeasideBoardwalkOptions,
): THREE.Group {
  const root = new THREE.Group();
  root.name = opts.id;
  const p = new Parts();

  const [lx0, lx1] = opts.lowerX;
  const [lzFront, lzFar] = opts.lowerZ;
  const ly = opts.lowerY;

  // 1. Concrete seawall substructure descending below sea level
  p.bx('seawall_concrete', lx0 - 0.16, lx1 + 0.1, opts.seawallBottomY, ly - 0.10, lzFar, lzFront, 0.03);
  // Concrete seawall coping cap along seaward edge (-X)
  p.bx('terrace_concrete', lx0 - 0.22, lx0 + 0.22, ly - 0.14, ly + 0.015, lzFar, lzFront, 0.025);
  // Horizontal concrete block reveal ledges on seaward seawall face
  for (let by = 0.25; by < ly - 0.25; by += 0.58) {
    p.bx('seawall_concrete', lx0 - 0.21, lx0 - 0.13, by, by + 0.06, lzFar, lzFront);
  }

  // 2. Lower boardwalk timber deck with subtle plank strips along Z (for crisp perspective lines!)
  const deckW = lx1 - (lx0 + 0.22);
  const numPlankStrips = 8;
  const stripW = deckW / numPlankStrips;
  for (let i = 0; i < numPlankStrips; i++) {
    const px0 = lx0 + 0.22 + i * stripW + 0.012;
    const px1 = lx0 + 0.22 + (i + 1) * stripW - 0.012;
    p.bx('boardwalk_plank', px0, px1, ly - 0.10, ly, lzFar, lzFront, 0.012);
  }

  // 3. Stepped Foreground Upper Concrete Terrace (lower-right hero slab in Image #3!)
  const [ux0] = opts.upperX;
  const [uzFront, uzFar] = opts.upperZ;
  const uy = opts.upperY;
  // Core concrete slab extending inland under foreground building
  p.bx('terrace_concrete', ux0, 15.2, opts.seawallBottomY, uy - 0.12, uzFar, uzFront, 0.02);
  // Weathered block courses along the exposed boardwalk-facing vertical wall (x = ux0)
  for (let cy = ly + 0.04; cy < uy - 0.15; cy += 0.36) {
    p.bx('seawall_concrete', ux0 - 0.06, ux0 + 0.08, cy, cy + 0.30, uzFar, uzFront, 0.015);
  }
  // Sunlit overhanging concrete cap lip on the foreground upper terrace
  p.bx('terrace_concrete', ux0 - 0.10, 15.2, uy - 0.14, uy, uzFar - 0.04, uzFront + 0.06, 0.025);

  // 4. Mid-Terrace continuation along receding buildings (z = -14 .. -54)
  const [mx0] = opts.midTerraceX;
  const [mzFront, mzFar] = opts.midTerraceZ;
  const my = opts.midTerraceY;
  p.bx('seawall_concrete', mx0, 15.2, opts.seawallBottomY, my - 0.12, mzFar, mzFront, 0.02);
  p.bx('terrace_concrete', mx0 - 0.08, 15.2, my - 0.12, my, mzFar, mzFront, 0.02);

  // 5. Stepped hillside plinths supporting upper hillside buildings + sculpted coastal green hillside ridge
  p.bx('seawall_concrete', 13.8, 36.0, opts.seawallBottomY, 8.2, -13.0, 6.0, 0.04);
  p.bx('seawall_concrete', 13.8, 36.0, opts.seawallBottomY, 7.6, -29.0, -13.0, 0.04);
  p.bx('seawall_concrete', 13.8, 36.0, opts.seawallBottomY, 6.8, -56.0, -29.0, 0.04);
  // Sculpted organic coastal hill rising smoothly behind upper terrace houses (no sharp box wall in top45!)
  const hillGeo = new THREE.PlaneGeometry(78, 125, 22, 28);
  hillGeo.rotateX(-Math.PI / 2);
  const hPos = hillGeo.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < hPos.count; i++) {
    const gx = hPos.getX(i); // -39 .. +39
    const gz = hPos.getZ(i); // -62.5 .. +62.5
    const u = THREE.MathUtils.clamp((gx + 39) / 78, 0, 1);
    const v = 1 - Math.abs(gz) / 68;
    const ridge = Math.pow(Math.sin(u * Math.PI), 0.7) * Math.max(0.15, v);
    const wave =
      Math.sin(gz * 0.09 + gx * 0.06) * 2.4 +
      Math.cos(gz * 0.17 - gx * 0.11) * 1.3;
    const y = -1.5 + ridge * (23.5 + wave);
    hPos.setY(i, y);
  }
  hillGeo.computeVertexNormals();
  hillGeo.translate(58, 0, -24);
  p.geo('headland_hill', hillGeo);

  // 6. Feathered organic wet rainwater puddle patches on lower boardwalk & foreground upper terrace
  // Radial UVs (center=(0.5,0.5), outer rim radius=0.5) let wet-puddle-deck feather edges smoothly via lutFbm!
  const addPuddle = (cx: number, y: number, cz: number, rx: number, rz: number, seed: number) => {
    const segs = 36;
    const positions: number[] = [];
    const normals: number[] = [];
    const uvs: number[] = [];
    const indices: number[] = [];

    // Center vertex
    positions.push(cx, y + 0.008, cz);
    normals.push(0, 1, 0);
    uvs.push(0.5, 0.5);

    for (let i = 0; i <= segs; i++) {
      const a = (i / segs) * Math.PI * 2;
      const wobble =
        1.0 +
        0.24 * Math.sin(a * 2 + seed) +
        0.17 * Math.cos(a * 3 - seed * 1.7) +
        0.11 * Math.sin(a * 5 + seed * 2.3);
      const px = cx + Math.cos(a) * rx * wobble;
      const pz = cz + Math.sin(a) * rz * wobble;
      positions.push(px, y + 0.008, pz);
      normals.push(0, 1, 0);
      uvs.push(0.5 + Math.cos(a) * 0.5, 0.5 + Math.sin(a) * 0.5);
    }
    for (let i = 1; i <= segs; i++) {
      indices.push(0, i + 1, i);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geo.setIndex(indices);
    p.geo('wet_puddle', geo);
  };
  // Lower boardwalk organic puddles receding along promenade
  addPuddle(-0.55, ly, 4.4, 0.92, 2.35, 1.2);
  addPuddle(-0.18, ly, -1.6, 0.85, 2.75, 2.8);
  addPuddle(-0.62, ly, -9.2, 0.78, 2.55, 4.1);
  addPuddle(-0.28, ly, -18.5, 0.86, 2.90, 5.5);
  addPuddle(-0.48, ly, -30.0, 0.82, 3.25, 6.9);
  // Foreground upper terrace rainwater puddles (right foreground of Image #3!)
  addPuddle(2.85, uy, 4.9, 1.22, 1.95, 3.3);
  addPuddle(3.65, uy, 1.5, 0.98, 1.55, 7.1);
  addPuddle(2.75, uy, -2.5, 0.88, 1.75, 9.4);

  // 7. Seaside bollards & concrete piers along boardwalk inner edge
  for (const bz of opts.bollardZ) {
    p.bx('seawall_concrete', lx1 - 0.46, lx1 - 0.10, ly, ly + 0.62, bz - 0.16, bz + 0.16, 0.025);
    p.bx('terrace_concrete', lx1 - 0.49, lx1 - 0.07, ly + 0.58, ly + 0.68, bz - 0.19, bz + 0.19, 0.02);
    // Dark recessed marine reflector strip on bollard
    p.bx('window_frame', lx1 - 0.47, lx1 - 0.43, ly + 0.40, ly + 0.48, bz - 0.11, bz + 0.11);
  }

  const built = p.build(lib, opts.id);
  root.add(built);

  // Exact top walkable surface colliders for deterministic contact grounding gate
  const addSurf = (name: string, x0: number, x1: number, y: number, z0: number, z1: number, surfaceTag: string) => {
    const m = new THREE.Mesh(
      new THREE.BoxGeometry(x1 - x0, 0.04, z1 - z0),
      lib.get('terrace_concrete'),
    );
    m.position.set((x0 + x1) / 2, y - 0.02, (z0 + z1) / 2);
    m.visible = false; // invisible raycast-only collider matching exact visual deck height
    m.name = `${opts.id}:surf_${name}`;
    tags(m).surface = surfaceTag;
    root.add(m);
  };
  addSurf('lower', lx0 - 0.25, lx1 + 0.05, ly, lzFar, lzFront, 'boardwalk');
  addSurf('upper', ux0 - 0.1, 15.2, uy, uzFar, uzFront, 'upperTerrace');
  addSurf('mid', mx0 - 0.1, 15.2, my, mzFar, mzFront, 'midTerrace');
  addSurf('hill1', 13.8, 36.0, 8.2, -13.0, 6.0, 'hillside');
  addSurf('hill2', 13.8, 36.0, 7.6, -29.0, -13.0, 'hillside');
  addSurf('hill3', 13.8, 36.0, 6.8, -56.0, -29.0, 'hillside');

  stampAsset(root, 'anime6r/seasideBoardwalk', '1.0.0');
  return root;
}
