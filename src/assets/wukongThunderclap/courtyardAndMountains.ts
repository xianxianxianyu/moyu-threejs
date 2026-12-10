import * as THREE from 'three';
import {
  Parts,
  T,
  fbm2,
  gridSurface,
  lathe,
  noise3,
  prism,
  rbox,
  rng,
  roofGeometry,
  roofSnowPillowGeometry,
  smoothstep,
  tagAsset,
  taperedTube,
  type RoofFace,
  type RoofOpts,
} from './util';

export interface ThunderclapGround {
  surface(x: number, z: number): number;
}

/**
 * Exact analytical ground heightfield for New Thunderclap Temple (小雷音寺):
 *  - Gate Portico Flagstone Terrace: z >= 6.4 -> y = 0.0
 *  - Threshold steps: z = 5.1..6.4 -> transitions cleanly from y = 0.0 to y = -0.65
 *  - Central Snowy Courtyard: z = -12.0..5.1 -> y = -0.65 (+ snow banks on flanks |x| > 3.6)
 *  - Grand Mahavira Hall Stairway: z = -15.6..-12.0 -> rises cleanly from y = -0.65 to y = 1.65
 *  - Mahavira Hall Terrace: z = -31.5..-15.6 -> y = 1.65
 *  - Pagoda Upper Terrace: z <= -36.0 -> y = 3.4
 *  - Flanking snowy mountain foothills rise smoothly beyond |x| > 14.0 into the alpine range
 */
export function makeThunderclapGround(): ThunderclapGround {
  return {
    surface(x: number, z: number): number {
      let y: number;
      if (z >= 6.4) {
        y = 0.0;
      } else if (z >= 5.1) {
        const t = smoothstep(5.1, 6.4, z);
        y = -0.65 + 0.65 * t;
      } else if (z >= -12.0) {
        y = -0.65;
      } else if (z >= -15.6) {
        const t = smoothstep(-12.0, -15.6, z);
        y = -0.65 + 2.3 * t;
      } else if (z >= -31.5) {
        y = 1.65;
      } else if (z >= -38.5) {
        const t = smoothstep(-31.5, -38.5, z);
        y = 1.65 + 6.55 * t;
      } else {
        y = 8.2;
      }

      // Soft wind-sculpted snow drifts along courtyard flanks
      const inCourtyardZ = smoothstep(5.4, 3.6, z) * smoothstep(-12.6, -10.5, z);
      const flank = smoothstep(3.5, 10.6, Math.abs(x));
      const driftWave = (fbm2(x * 0.14, z * 0.14, 3, 11) + 0.5) * 0.92;
      y += inCourtyardZ * flank * (0.26 + driftWave);

      // Smooth alpine valley slopes rising outside precinct walls into foothills
      const outerX = smoothstep(14.5, 52.0, Math.abs(x));
      const outerBack = smoothstep(-57.0, -86.0, z);
      const outerFront = smoothstep(20.5, 48.0, z);
      const ridgeNoise = (fbm2(x * 0.048, z * 0.048, 4, 29) + 0.5) * 9.5;
      y += outerX * (3.2 + ridgeNoise) + outerBack * (4.5 + ridgeNoise * 1.1) - outerFront * 2.0;

      return y;
    },
  };
}

/**
 * Builds the temple valley terrain, individual beveled frost-cracked foreground flagstones,
 * central snowy courtyard causeway, wind-sculpted snow banks, grand retaining terrace wall,
 * perforated lattice stone balustrades (`mahavira_hall.jpg`), and monumental stairs.
 */
export function createCourtyardTerrain(ground: ThunderclapGround): THREE.Group {
  const p = new Parts();
  const r = rng(707);

  // 1. Continuous snowy temple valley mesh (124m × 140m, overlapping seamlessly with mountain skirt)
  const terrainGeo = gridSurface(96, 108, (u, v, out) => {
    const x = (u - 0.5) * 124;
    const z = -82 + v * 136;
    out.set(x, ground.surface(x, z) - 0.04, z);
  });
  p.add('snowDrift', terrainGeo);

  // 2. Hero Foreground Frost-Cracked Granite Flagstones (Gate Portico Terrace z = 6.5..18.2, y = 0.0)
  // Individual beveled stone slabs in staggered ashlar courses so mortar frost seams & diagonal shadows pop!
  const slabRows = 14;
  const rowZ0 = 6.55;
  const rowDepth = 0.84;
  for (let row = 0; row < slabRows; row++) {
    const cz = rowZ0 + (row + 0.5) * rowDepth;
    const offset = (row % 2) * 0.54;
    for (let col = -6; col <= 6; col++) {
      const w = 1.08 + r.range(-0.04, 0.04);
      const d = rowDepth - 0.036;
      const cx = col * 1.12 + offset;
      if (Math.abs(cx) > 7.4) continue;
      const tiltX = r.range(-0.007, 0.007);
      const tiltZ = r.range(-0.007, 0.007);
      const dy = r.range(-0.008, 0.006);
      p.add('graniteFlagstone', rbox(w - 0.034, 0.14, d, 0.018, 2), T(cx, -0.14 + dy, cz, tiltX, 0, tiltZ));
    }
  }
  // Sub-bedding snow-frosted mortar bed right beneath flagstones (frost shows subtly inside mortar gaps!)
  p.add('graniteDark', rbox(15.6, 0.2, 12.6, 0.02), T(0, -0.24, 12.4));

  // Threshold coping ledge & 4 descending granite steps from Gate Terrace (y=0) into Courtyard (y=-0.65)
  p.add('graniteCarved', rbox(12.2, 0.18, 0.65, 0.02), T(0, -0.17, 6.45));
  for (let s = 0; s < 4; s++) {
    const sy = -0.16 * (s + 1);
    const sz = 6.1 - s * 0.34;
    p.add('graniteFlagstone', rbox(7.8, 0.18, 0.38, 0.016), T(0, sy - 0.16, sz));
  }

  // 3. Central Courtyard Flagstone Causeway (partially snow-drifted, matching `entrance_2.jpg`)
  for (let z = 4.6; z >= -11.8; z -= 0.94) {
    for (let col = -3; col <= 3; col++) {
      const cx = col * 1.14 + (Math.round(z) % 2) * 0.45;
      if (Math.abs(cx) > 2.7 && r.next() < 0.38) continue;
      const dy = r.range(-0.014, 0.012);
      p.add(
        'graniteFlagstone',
        rbox(1.06, 0.12, 0.88, 0.018, 1),
        T(cx, -0.74 + dy, z, r.range(-0.012, 0.012), r.range(-0.02, 0.02), r.range(-0.012, 0.012)),
      );
    }
  }

  // Sculpted snow-drift banks hugging the left & right courtyard flanks
  const snowBanks: [number, number, number, number, number, number][] = [
    [-5.8, -0.62, 2.2, 4.6, 0.82, 5.4],
    [6.0, -0.62, 1.8, 4.8, 0.92, 5.8],
    [-6.8, -0.58, -6.5, 5.4, 1.0, 6.4],
    [6.8, -0.58, -6.8, 5.2, 0.9, 6.2],
    [-4.2, -0.64, -10.8, 3.4, 0.52, 2.8],
    [4.2, -0.64, -10.8, 3.4, 0.52, 2.8],
  ];
  for (const [bx, by, bz, sx, sy, sz] of snowBanks) {
    const mound = new THREE.SphereGeometry(1, 14, 8, 0, Math.PI * 2, 0, Math.PI * 0.52);
    const pos = mound.attributes.position as THREE.BufferAttribute;
    const v = new THREE.Vector3();
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i);
      const w = 1 + 0.22 * noise3(v.x * 2.2 + bx, v.y * 2.0, v.z * 2.2 + bz);
      v.set(v.x * sx * w, v.y * sy * w, v.z * sz * w);
      pos.setXYZ(i, v.x, v.y, v.z);
    }
    mound.computeVertexNormals();
    p.add('snowDrift', mound, T(bx, by - 0.12, bz));
  }

  // 4. Grand Mahavira Hall Retaining Stone Terrace Wall & Monumental Stairway (`mahavira_hall.jpg`)
  const terraceZ = -15.4;
  const terraceW = 25.6;
  for (const sx of [-1, 1]) {
    p.add('graniteDark', rbox(9.6, 2.38, 1.4, 0.03), T(sx * 8.0, -0.72, terraceZ));
    p.add('graniteCarved', rbox(9.8, 0.22, 1.62, 0.025), T(sx * 8.0, 1.54, terraceZ));
    // Perforated geometric lattice stone balustrade along retaining terrace
    const railBaseY = 1.72;
    p.add('graniteCarved', rbox(9.4, 0.14, 0.26, 0.015), T(sx * 8.0, railBaseY, terraceZ + 0.52));
    p.add('graniteCarved', rbox(9.4, 0.14, 0.28, 0.015), T(sx * 8.0, railBaseY + 0.88, terraceZ + 0.52));
    p.add('snowDrift', rbox(9.3, 0.07, 0.24, 0.025), T(sx * 8.0, railBaseY + 1.0, terraceZ + 0.52));
    for (let k = 0; k <= 12; k++) {
      const kx = sx * (3.4 + k * 0.74);
      const isPost = k % 4 === 0;
      p.add(
        'graniteCarved',
        rbox(isPost ? 0.24 : 0.09, isPost ? 1.24 : 0.78, isPost ? 0.28 : 0.16, 0.014),
        T(kx, railBaseY + 0.08, terraceZ + 0.52),
      );
      if (isPost) {
        p.add('graniteDark', lathe([[0.12, 0], [0.14, 0.1], [0.08, 0.24], [0.01, 0.3]], 10), T(kx, railBaseY + 1.32, terraceZ + 0.52));
      } else {
        p.add('graniteCarved', rbox(0.7, 0.08, 0.14, 0.01), T(kx - sx * 0.37, railBaseY + 0.48, terraceZ + 0.52));
      }
    }
  }
  // Paved Mahavira Hall Upper Terrace Flagstone Deck (z = -31.8..-15.2, y = 1.65)
  p.add('graniteFlagstone', rbox(terraceW, 0.24, 17.0, 0.03), T(0, 1.42, -23.6));
  // Grand central stairway ascending from Courtyard (-0.65) to Mahavira Terrace (+1.65)
  const steps = 11;
  for (let s = 0; s < steps; s++) {
    const sy = -0.65 + ((s + 1) / steps) * 2.3;
    const sz = -12.0 - s * 0.32;
    p.add('graniteCarved', rbox(6.2, 0.24, 0.38, 0.015), T(0, sy - 0.24, sz));
  }
  for (const sx of [-1, 1]) {
    p.add('graniteCarved', rbox(0.38, 0.95, 4.15, 0.02), T(sx * 3.26, 0.25, -13.6, 0.54, 0, 0));
    p.add('snowDrift', rbox(0.34, 0.08, 4.05, 0.025), T(sx * 3.26, 0.72, -13.6, 0.54, 0, 0));
    p.add('graniteDark', rbox(0.58, 1.32, 0.58, 0.025), T(sx * 3.26, -0.65, -11.75));
    p.add('graniteCarved', lathe([[0.22, 0], [0.24, 0.16], [0.14, 0.38], [0.02, 0.5]], 12), T(sx * 3.26, 0.67, -11.75));
  }

  // Pagoda Mountain-Stepped Upper Sanctuary Terrace (y = 8.2, z = -58..-40)
  p.add('graniteDark', rbox(24.0, 6.8, 18.0, 0.04), T(0, 1.4, -49.0));
  p.add('graniteCarved', rbox(24.6, 0.35, 18.6, 0.03), T(0, 7.9, -49.0));
  p.add('snowDrift', rbox(23.8, 0.16, 17.8, 0.04), T(0, 8.12, -49.0));

  // Flanking Gate Terrace side stone balustrades extending outward from the twin lotus pedestals
  for (const sx of [-1, 1]) {
    p.add('graniteDark', rbox(6.8, 1.35, 0.72, 0.03), T(sx * 8.9, -0.2, 7.3));
    p.add('graniteCarved', rbox(7.0, 0.22, 0.88, 0.025), T(sx * 8.9, 1.12, 7.3));
    p.add('snowDrift', rbox(6.8, 0.12, 0.78, 0.03), T(sx * 8.9, 1.32, 7.3));
  }

  const root = p.build('courtyardTerrain');
  const box = new THREE.Box3().setFromObject(root);
  const size = box.getSize(new THREE.Vector3());
  return tagAsset(root, { id: 'courtyardTerrain', version: 1, realDims: [size.x, size.y, size.z] }, [
    new THREE.Vector3(0, 0, 0),
  ]);
}

/**
 * Snow-Capped Chinese Courtyard Perimeter Wall (雪檐寺院高墙):
 */
export function createSnowCourtyardWall(): THREE.Group {
  const p = new Parts();
  const len = 25.0;
  p.add('graniteDark', rbox(0.85, 0.55, len, 0.03), T(0, 0, 0));
  p.add('graniteCarved', rbox(0.68, 2.45, len - 0.1, 0.025), T(0, 0.55, 0));
  for (let z = -len * 0.45; z <= len * 0.45 + 0.1; z += 4.5) {
    p.add('graniteDark', rbox(0.95, 3.05, 0.55, 0.025), T(0, 0, z));
  }
  const wRoofOpts: RoofOpts = { baseY: 2.95, height: 0.52, power: 1.35, lift: 0.05, flare: 0.04, thickness: 0.12 };
  const wFaces: RoofFace[] = [
    { P0: new THREE.Vector2(-0.78, -len * 0.5), P1: new THREE.Vector2(-0.78, len * 0.5), Q0: new THREE.Vector2(0, -len * 0.5), Q1: new THREE.Vector2(0, len * 0.5) },
    { P0: new THREE.Vector2(0.78, len * 0.5), P1: new THREE.Vector2(0.78, -len * 0.5), Q0: new THREE.Vector2(0, len * 0.5), Q1: new THREE.Vector2(0, -len * 0.5) },
  ];
  const rg = roofGeometry(wFaces, wRoofOpts, 12, 4);
  for (const g of rg.tops) p.add('roofSlate', g);
  for (const g of rg.undersides) p.add('timberDark', g);
  for (const sg of roofSnowPillowGeometry(wFaces, wRoofOpts, 0.14, 0.06, 10, 4)) p.add('roofSnow', sg);

  const root = p.build('snowCourtyardWall');
  const box = new THREE.Box3().setFromObject(root);
  const size = box.getSize(new THREE.Vector3());
  return tagAsset(root, { id: 'snowCourtyardWall', version: 1, realDims: [size.x, size.y, size.z] }, [
    new THREE.Vector3(0, 0, -len * 0.4),
    new THREE.Vector3(0, 0, len * 0.4),
  ]);
}

/**
 * Ridged multifractal 2D alpine tectonic elevation function (5 octaves + domain warp):
 * Produces authentic jagged Himalayan arêtes, faceted cliff chutes, and snow saddles — ZERO cones!
 */
function ridgedAlpine(x: number, z: number, seed: number): number {
  // Domain warp to bend tectonic ridge lines naturally
  const wx = x + noise3(x * 0.018 + seed, 1.3, z * 0.018) * 18.0;
  const wz = z + noise3(x * 0.018, 4.7, z * 0.018 + seed) * 18.0;

  let sum = 0;
  let amp = 0.54;
  let freq = 0.016;
  let weight = 1.0;
  for (let o = 0; o < 5; o++) {
    const n = noise3(wx * freq + seed * 3.1, o * 5.7, wz * freq + seed * 1.9);
    let signal = 1.0 - Math.abs(n);
    signal = signal * signal * weight;
    weight = Math.min(1.0, Math.max(0.0, signal * 1.85));
    sum += signal * amp;
    freq *= 2.08;
    amp *= 0.48;
  }
  return sum;
}

/**
 * 360° Zero-Void Sculpted Himalayan / Shanxi Alpine Mountain Amphitheater (雪山群峰):
 * Single continuous high-resolution tectonic heightfield ring (`220 × 64`) seamlessly wrapping
 * from the temple snow valley floor (`r = 44 m`) out to `r = 250 m` with real ridged-multifractal
 * granite massifs, jagged arêtes, and snow saddles (ZERO triangular cones/pyramids!).
 */
export function createAlpineMountains(): THREE.Group {
  const p = new Parts();

  // Elliptical Gaussian alpine massif anchors (sculpting the exact skyline composition of `scene_thunderclap.jpg`)
  interface Massif {
    x: number;
    z: number;
    rx: number;
    rz: number;
    h: number;
    rot: number;
  }
  const massifs: Massif[] = [
    // Iconic tall craggy Himalayan peak rising behind left of pagoda (between left pine & pagoda spire!)
    { x: -38, z: -144, rx: 40, rz: 32, h: 46, rot: 0.32 },
    { x: -24, z: -136, rx: 18, rz: 16, h: 24, rot: -0.22 }, // sharp twin arête horn
    // Left flank ridge stepping gracefully behind pine grove
    { x: -92, z: -116, rx: 46, rz: 42, h: 42, rot: -0.35 },
    { x: -116, z: -48, rx: 44, rz: 58, h: 36, rot: 0.25 },
    // Open low misty valley saddle directly behind pagoda -> lets bright winter cloud sky shine behind spire!
    { x: 10, z: -158, rx: 32, rz: 28, h: 16, rot: 0.1 },
    // Iconic jagged craggy right massif stepping down behind right courtyard winter trees!
    { x: 54, z: -132, rx: 40, rz: 32, h: 38, rot: -0.42 },
    { x: 92, z: -98, rx: 44, rz: 38, h: 34, rot: 0.32 },
    { x: 118, z: -32, rx: 46, rz: 56, h: 32, rot: -0.2 },
    // Distant rear mountain amphitheater behind mountain gate (well outside overview camera!)
    { x: -86, z: 96, rx: 56, rz: 46, h: 32, rot: 0.45 },
    { x: 0, z: 122, rx: 78, rz: 48, h: 34, rot: 0.0 },
    { x: 88, z: 92, rx: 56, rz: 46, h: 34, rot: -0.45 },
  ];

  // Continuous seamless radial-ring alpine terrain (centered around temple core at z = -24)
  // NOTE: flip = true ensures normals point UPWARD (+Y) on the clockwise radial grid -> ZERO inverted faces!
  const centerZ = -24;
  const ring = gridSurface(
    220,
    60,
    (u, v, out) => {
      const a = u * Math.PI * 2;
      const rad = 48 + Math.pow(v, 1.18) * 208;
      const wx = Math.cos(a) * rad;
      const wz = centerZ + Math.sin(a) * rad;

      const innerFade = smoothstep(48, 74, rad);
      const outerRim = smoothstep(185, 252, rad);

      const ridgeTex = ridgedAlpine(wx, wz, 13.7);
      const fineCrag = ridgedAlpine(wx * 2.15, wz * 2.15, 41.3);
      let h = -2.0 + innerFade * (7.5 + ridgeTex * 19.0 + fineCrag * 5.0) + outerRim * 11.0;

      for (const m of massifs) {
        const dx = wx - m.x;
        const dz = wz - m.z;
        const ca = Math.cos(m.rot);
        const sa = Math.sin(m.rot);
        const lx = (dx * ca - dz * sa) / m.rx;
        const lz = (dx * sa + dz * ca) / m.rz;
        const d2 = lx * lx + lz * lz;
        if (d2 < 3.6) {
          const env = Math.exp(-d2 * 1.18);
          const tectonic = 0.54 + 0.62 * ridgeTex + 0.24 * fineCrag;
          h += innerFade * m.h * env * tectonic;
        }
      }

      const templeClear = smoothstep(16, 38, Math.hypot(wx * 1.1, (wz + 14) * 0.55));
      const wy = -4.5 + (h + 4.5) * templeClear;

      out.set(wx, wy, wz);
    },
    true,
  );
  ring.computeVertexNormals();
  p.add('alpineRock', ring);

  const root = p.build('alpineMountains');
  const box = new THREE.Box3().setFromObject(root);
  const size = box.getSize(new THREE.Vector3());
  return tagAsset(root, { id: 'alpineMountains', version: 2, realDims: [size.x, size.y, size.z] }, [
    new THREE.Vector3(0, 0, 0),
  ]);
}

/**
 * Carved Stone Courtyard Temple Lantern (雪檐石灯笼 — modeled on `mahavira_hall.jpg`):
 */
export function createStoneTempleLantern(): THREE.Group {
  const p = new Parts();
  p.add('graniteDark', prism(6, 0.48, 0.22, 0.02), T(0, 0, 0));
  p.add('graniteCarved', prism(6, 0.38, 0.18, 0.02), T(0, 0.22, 0));
  p.add('graniteDark', lathe([[0.22, 0], [0.16, 0.16], [0.14, 0.72], [0.22, 0.88]], 12), T(0, 0.4, 0));
  p.add('graniteCarved', prism(6, 0.42, 0.16, 0.02), T(0, 1.28, 0));
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    p.add('graniteDark', new THREE.CylinderGeometry(0.045, 0.048, 0.48, 6), T(Math.cos(a) * 0.26, 1.68, Math.sin(a) * 0.26));
  }
  p.add('flame', lathe([[0.01, 0], [0.09, 0.06], [0.07, 0.22], [0.01, 0.3]], 10), T(0, 1.48, 0));
  const faces: RoofFace[] = [];
  for (let i = 0; i < 6; i++) {
    const a0 = (i / 6) * Math.PI * 2;
    const a1 = ((i + 1) / 6) * Math.PI * 2;
    faces.push({
      P0: new THREE.Vector2(Math.cos(a0) * 0.56, Math.sin(a0) * 0.56),
      P1: new THREE.Vector2(Math.cos(a1) * 0.56, Math.sin(a1) * 0.56),
      Q0: new THREE.Vector2(Math.cos(a0) * 0.14, Math.sin(a0) * 0.14),
      Q1: new THREE.Vector2(Math.cos(a1) * 0.14, Math.sin(a1) * 0.14),
    });
  }
  const ro: RoofOpts = { baseY: 1.92, height: 0.36, power: 1.5, lift: 0.11, flare: 0.07, thickness: 0.06 };
  const rg = roofGeometry(faces, ro, 6, 4);
  for (const g of [...rg.tops, ...rg.undersides, ...rg.edges]) p.add('graniteCarved', g);
  for (const sg of roofSnowPillowGeometry(faces, ro, 0.07, 0.08, 6, 4)) p.add('roofSnow', sg);
  p.add('graniteDark', lathe([[0.12, 0], [0.14, 0.08], [0.08, 0.22], [0.01, 0.3]], 12), T(0, 2.26, 0));

  const root = p.build('stoneTempleLantern');
  const box = new THREE.Box3().setFromObject(root);
  const size = box.getSize(new THREE.Vector3());
  return tagAsset(root, { id: 'stoneTempleLantern', version: 1, realDims: [size.x, size.y, size.z] }, [
    new THREE.Vector3(0, 0, 0),
  ]);
}

/**
 * Monumental Courtyard Tripod Bronze Incense Censer (青铜大香炉):
 */
export function createCourtyardBronzeCenser(): THREE.Group {
  const p = new Parts();
  p.add('graniteDark', prism(8, 0.78, 0.24, 0.02), T(0, 0, 0));
  p.add('graniteCarved', prism(8, 0.66, 0.22, 0.02), T(0, 0.24, 0));
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2 + Math.PI / 6;
    const leg = new THREE.CatmullRomCurve3([
      new THREE.Vector3(Math.cos(a) * 0.44, 0.46, Math.sin(a) * 0.44),
      new THREE.Vector3(Math.cos(a) * 0.48, 0.78, Math.sin(a) * 0.48),
      new THREE.Vector3(Math.cos(a) * 0.36, 1.05, Math.sin(a) * 0.36),
    ]);
    p.add('bronzeAged', taperedTube(leg, 8, 8, (t) => 0.095 - 0.015 * t));
  }
  const belly = lathe(
    [
      [0.24, 0.96],
      [0.54, 1.08],
      [0.62, 1.32],
      [0.52, 1.56],
      [0.58, 1.66],
      [0.66, 1.72],
      [0.54, 1.74],
      [0.48, 1.58],
    ],
    22,
  );
  p.add('bronzeAged', belly);
  p.add('bronzeGold', new THREE.TorusGeometry(0.61, 0.026, 8, 22), T(0, 1.32, 0, Math.PI / 2, 0, 0));
  for (const sx of [-1, 1]) {
    const ear = new THREE.CatmullRomCurve3([
      new THREE.Vector3(sx * 0.56, 1.35, 0),
      new THREE.Vector3(sx * 0.78, 1.56, 0),
      new THREE.Vector3(sx * 0.72, 1.92, 0),
      new THREE.Vector3(sx * 0.54, 1.78, 0),
    ]);
    p.add('bronzeGold', taperedTube(ear, 12, 7, () => 0.048));
  }
  p.add('altarWarm', new THREE.CylinderGeometry(0.45, 0.45, 0.06, 16), T(0, 1.62, 0));

  const root = p.build('courtyardBronzeCenser');
  const box = new THREE.Box3().setFromObject(root);
  const size = box.getSize(new THREE.Vector3());
  return tagAsset(root, { id: 'courtyardBronzeCenser', version: 1, realDims: [size.x, size.y, size.z] }, [
    new THREE.Vector3(0, 0, 0),
  ]);
}

/**
 * Sharp Faceted Chiseled Alpine Granite Boulder (覆雪棱角山石):
 */
export function createSnowBoulder(scale: number, seed: number): THREE.Group {
  const p = new Parts();
  const r = rng(seed);
  const geo = new THREE.IcosahedronGeometry(1, 3);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  const v = new THREE.Vector3();
  const sx = scale * r.range(1.0, 1.45);
  const sy = scale * r.range(0.55, 0.85);
  const sz = scale * r.range(0.9, 1.35);
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    // Ridged angular cliff-fracture displacement so boulders read as chiseled alpine granite, not smooth pillows
    const n1 = 1 - Math.abs(noise3(v.x * 1.9 + seed, v.y * 1.9, v.z * 1.9 + seed));
    const n2 = noise3(v.x * 4.8 + seed, v.y * 4.8, v.z * 4.8);
    const disp = 0.78 + 0.36 * n1 + 0.1 * n2;
    v.multiplyScalar(disp);
    if (v.y < -0.3) v.y = -0.3 + (v.y + 0.3) * 0.4;
    v.set(v.x * sx, v.y * sy + sy * 0.5, v.z * sz);
    pos.setXYZ(i, v.x, v.y, v.z);
  }
  geo.computeVertexNormals();
  p.add('graniteDark', geo);

  const root = p.build('snowBoulder');
  const box = new THREE.Box3().setFromObject(root);
  const size = box.getSize(new THREE.Vector3());
  root.userData.embedMax = 1.2;
  return tagAsset(root, { id: 'snowBoulder', version: 2, realDims: [size.x, size.y, size.z] }, [
    new THREE.Vector3(0, 0, 0),
  ]);
}
