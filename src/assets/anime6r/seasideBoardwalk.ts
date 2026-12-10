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
 * stepped foreground concrete terrace with layered retaining block courses, crisp organic
 * rainwater puddles, coastal bollards, and inland stepped hillside plinths.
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
  // Weathered seawall coping cap along seaward edge (-X) with subtle drainage bevel
  p.bx('terrace_concrete', lx0 - 0.24, lx0 + 0.22, ly - 0.15, ly + 0.018, lzFar, lzFront, 0.025);
  // Subtle worn coastal painted curb trim rail along inner coping edge
  p.bx('seawall_concrete', lx0 + 0.18, lx0 + 0.25, ly - 0.06, ly + 0.012, lzFar, lzFront, 0.008);
  // Horizontal concrete block reveal ledges on seaward seawall face
  for (let by = 0.25; by < ly - 0.25; by += 0.56) {
    p.bx('seawall_concrete', lx0 - 0.22, lx0 - 0.13, by, by + 0.065, lzFar, lzFront, 0.01);
  }

  // 2. Lower boardwalk timber deck — plank strips along Z with subtle micro-elevation & width variety
  //    so sunlight breaks organically across individual timber boards instead of a flat plastic sheet.
  const deckStartX = lx0 + 0.23;
  const deckEndX = lx1 - 0.02;
  const deckW = deckEndX - deckStartX;
  const plankWeights = [0.96, 1.04, 0.98, 1.06, 0.95, 1.03, 1.01, 0.97];
  const weightSum = plankWeights.reduce((a, b) => a + b, 0);
  let curX = deckStartX;
  for (let i = 0; i < plankWeights.length; i++) {
    const stripW = (deckW * plankWeights[i]) / weightSum;
    const px0 = curX + 0.009;
    const px1 = curX + stripW - 0.009;
    // Subtle 1-3 mm board top relief catches glancing sunlit highlights along seams
    const yJitter = ((i * 37) % 5 - 2) * 0.0012;
    p.bx('boardwalk_plank', px0, px1, ly - 0.10, ly + yJitter, lzFar, lzFront, 0.010);
    curX += stripW;
  }
  // Recessed dark timber sleeper shadow deck underneath seams so plank gaps read cleanly
  p.bx('seawall_concrete', deckStartX, deckEndX, ly - 0.11, ly - 0.014, lzFar, lzFront);

  // 3. Stepped Foreground Upper Concrete Terrace (lower-right hero slab in Image #3!)
  const [ux0] = opts.upperX;
  const [uzFront, uzFar] = opts.upperZ;
  const uy = opts.upperY;
  // Core concrete slab extending inland under foreground building
  p.bx('terrace_concrete', ux0, 15.2, opts.seawallBottomY, uy - 0.13, uzFar, uzFront, 0.02);
  // Crisp layered weathered concrete retaining block courses along exposed vertical wall (x = ux0)
  // matching the deep horizontal masonry strata on the right foreground wall of Image #3
  for (let cy = ly + 0.02; cy < uy - 0.16; cy += 0.32) {
    const stepOut = ((Math.round(cy * 10) % 2) === 0) ? 0.015 : 0.0;
    p.bx('seawall_concrete', ux0 - 0.065 - stepOut, ux0 + 0.08, cy, cy + 0.275, uzFar, uzFront, 0.016);
  }
  // Sunlit overhanging concrete cap lip on the foreground upper terrace
  p.bx('terrace_concrete', ux0 - 0.11, 15.2, uy - 0.145, uy, uzFar - 0.04, uzFront + 0.06, 0.024);
  // Subtle weathered concrete curb strip along the front coping edge
  p.bx('seawall_concrete', ux0 - 0.115, ux0 + 0.14, uy - 0.148, uy - 0.085, uzFar - 0.04, uzFront + 0.06, 0.012);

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

  // 6. Crisp Organic Rainwater Puddle Pools (lower boardwalk & foreground upper terrace)
  //    Multi-harmonic organic footprint with exact radial UVs (0.5, 0.5 at center -> radius 0.5 at rim)
  //    paired with wet-puddle-deck's high-contrast FBM razor-sharp meniscus boundary & thin damp rim!
  const addPuddle = (
    cx: number,
    y: number,
    cz: number,
    rx: number,
    rz: number,
    seed: number,
    rotY = 0,
    minX = -Infinity,
    maxX = Infinity,
  ) => {
    const segs = 48;
    const rings = 2;
    const positions: number[] = [];
    const normals: number[] = [];
    const uvs: number[] = [];
    const indices: number[] = [];
    const cosR = Math.cos(rotY);
    const sinR = Math.sin(rotY);
    const py = y + 0.006;

    // Center vertex
    positions.push(cx, py, cz);
    normals.push(0, 1, 0);
    uvs.push(0.5, 0.5);

    for (let rIdx = 1; rIdx <= rings; rIdx++) {
      const rFrac = rIdx / rings;
      for (let i = 0; i <= segs; i++) {
        const a = (i / segs) * Math.PI * 2;
        const wobble =
          1.0 +
          0.26 * Math.sin(a * 2 + seed) +
          0.19 * Math.cos(a * 3 - seed * 1.7) +
          0.13 * Math.sin(a * 5 + seed * 2.3) +
          0.07 * Math.cos(a * 7 - seed * 0.9);
        const lx = Math.cos(a) * rx * wobble * rFrac;
        const lz = Math.sin(a) * rz * wobble * rFrac;
        const wx = THREE.MathUtils.clamp(cx + lx * cosR - lz * sinR, minX, maxX);
        const wz = cz + lx * sinR + lz * cosR;
        positions.push(wx, py, wz);
        normals.push(0, 1, 0);
        uvs.push(0.5 + Math.cos(a) * 0.5 * rFrac, 0.5 + Math.sin(a) * 0.5 * rFrac);
      }
    }

    const stride = segs + 1;
    // Inner fan
    for (let i = 0; i < segs; i++) {
      indices.push(0, 1 + i + 1, 1 + i);
    }
    // Outer ring
    for (let i = 0; i < segs; i++) {
      const a0 = 1 + i;
      const a1 = 1 + i + 1;
      const b0 = 1 + stride + i;
      const b1 = 1 + stride + i + 1;
      indices.push(a0, a1, b1);
      indices.push(a0, b1, b0);
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geo.setIndex(indices);
    p.geo('wet_puddle', geo);
  };

  const bwMinX = lx0 + 0.28;
  const bwMaxX = lx1 - 0.52;
  // Lower boardwalk: natural irregular pools & shallow rivulets receding along promenade
  addPuddle(-0.68, ly, 5.4, 0.72, 1.55, 1.3, 0.12, bwMinX, bwMaxX);
  addPuddle(-0.14, ly, 3.2, 0.48, 0.85, 4.7, -0.18, bwMinX, bwMaxX);
  addPuddle(-0.32, ly, -1.8, 0.78, 2.25, 2.8, 0.06, bwMinX, bwMaxX);
  addPuddle(-0.92, ly, -6.2, 0.46, 1.15, 8.2, -0.14, bwMinX, bwMaxX);
  addPuddle(-0.56, ly, -11.4, 0.74, 2.15, 4.1, 0.08, bwMinX, bwMaxX);
  addPuddle(-0.22, ly, -19.8, 0.80, 2.55, 5.5, -0.05, bwMinX, bwMaxX);
  addPuddle(-0.52, ly, -31.5, 0.76, 2.85, 6.9, 0.04, bwMinX, bwMaxX);

  const upMinX = ux0 + 0.16;
  const upMaxX = 5.95;
  // Foreground upper concrete terrace: crisp horizontal-spreading rainwater puddle cluster
  // matching the gleaming after-rain puddles on the right foreground slab of Image #3!
  addPuddle(2.95, uy, 6.6, 1.15, 0.72, 2.4, 0.08, upMinX, upMaxX);
  addPuddle(4.35, uy, 5.9, 0.82, 0.48, 5.9, -0.12, upMinX, upMaxX);
  addPuddle(2.45, uy, 4.4, 0.96, 0.62, 3.3, 0.14, upMinX, upMaxX);
  addPuddle(3.92, uy, 3.8, 0.64, 0.36, 7.6, -0.08, upMinX, upMaxX);
  addPuddle(3.35, uy, 1.35, 1.05, 0.88, 7.1, 0.10, upMinX, upMaxX);
  addPuddle(2.35, uy, -0.85, 0.62, 0.44, 1.9, -0.15, upMinX, upMaxX);
  addPuddle(2.95, uy, -3.1, 0.92, 1.15, 9.4, 0.06, upMinX, upMaxX);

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
