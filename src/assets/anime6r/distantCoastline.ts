import * as THREE from 'three/webgpu';
import { Parts, M, mulberry32, stampAsset } from './kit';
import type { MaterialLibrary, Slot } from './materials';

export interface DistantCoastlineOptions {
  id: string;
  center: [number, number, number];
  arcRadius: number;
  peakHeight: number;
  villageCount: number;
}

/** Create a pitched gable roof prism seated cleanly on a house footprint [w x hRoof x d]. */
function makePitchedRoof(w: number, h: number, d: number): THREE.BufferGeometry {
  const hw = w / 2;
  const hd = d / 2;
  const shape = new THREE.Shape();
  shape.moveTo(-hw, 0);
  shape.lineTo(hw, 0);
  shape.lineTo(0, h);
  shape.closePath();
  const geo = new THREE.ExtrudeGeometry(shape, { depth: d, bevelEnabled: false, steps: 1 });
  geo.translate(0, 0, -hd);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Curving distant coastal bay headland with sculpted hillside terrain,
 * layered painterly coastal tree bands wrapping the slopes, shoreline quay,
 * and tight varied terraced coastal village clusters with pitched roofs
 * seated firmly into the hillside (echoing Image #3's hand-painted coastal town).
 */
export function createDistantCoastline(
  lib: MaterialLibrary,
  opts: DistantCoastlineOptions,
): THREE.Group {
  const root = new THREE.Group();
  root.name = opts.id;
  const p = new Parts();
  const rand = mulberry32(6006);

  const [cx, , cz] = opts.center;
  const R = opts.arcRadius;

  const sampleHeadland = (t: number, radialOffset: number) => {
    const ang = -0.22 * Math.PI + t * 0.94 * Math.PI;
    const r = R + radialOffset;
    const x = cx + Math.cos(ang) * r;
    const z = cz - Math.sin(ang) * r * 0.54;
    const arcEnv = Math.pow(Math.sin(THREE.MathUtils.clamp(t, 0, 1) * Math.PI), 0.72);
    const u = THREE.MathUtils.clamp((radialOffset + 22) / 74, 0, 1);
    const crossEnv = Math.sin(u * Math.PI);
    const undul =
      1.0 +
      0.18 * Math.sin(t * 14.0 + 0.6) +
      0.11 * Math.cos(t * 25.0 + u * 5.0);
    const y = -1.6 + opts.peakHeight * arcEnv * Math.pow(crossEnv, 0.85) * undul;
    return { x, y, z, ang };
  };

  // 1. Continuous smooth curving coastal hillside mesh
  const segU = 60;
  const segV = 20;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  for (let j = 0; j <= segV; j++) {
    const v = j / segV;
    const radOff = -22 + v * 74;
    for (let i = 0; i <= segU; i++) {
      const u = i / segU;
      const pt = sampleHeadland(u, radOff);
      positions.push(pt.x, pt.y, pt.z);
      uvs.push(u, v);
    }
  }
  for (let j = 0; j < segV; j++) {
    for (let i = 0; i < segU; i++) {
      const a = j * (segU + 1) + i;
      const b = a + 1;
      const c = a + (segU + 1);
      const d = c + 1;
      indices.push(a, c, b, b, c, d);
    }
  }
  const ridgeGeo = new THREE.BufferGeometry();
  ridgeGeo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  ridgeGeo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  ridgeGeo.setIndex(indices);
  ridgeGeo.computeVertexNormals();
  p.geo('headland_hill', ridgeGeo);

  // 2. Layered undulating coastal forest bands hugging the hillside slope (organic low-profile clusters, no round balls!)
  const treeClusters = 70;
  for (let i = 0; i < treeClusters; i++) {
    const t = 0.08 + (i / (treeClusters - 1)) * 0.80 + (rand() - 0.5) * 0.02;
    const band = i % 3;
    const radOff = band === 0 ? -10 + rand() * 5 : band === 1 ? 0 + rand() * 8 : 10 + rand() * 14;
    const pt = sampleHeadland(t, radOff);
    if (pt.y < 1.5) continue;
    const rx = 5.5 + rand() * 6.5;
    const ry = 1.2 + rand() * 1.4;
    const rz = 4.5 + rand() * 5.2;
    const puff = new THREE.SphereGeometry(1, 10, 7);
    const pa = puff.attributes.position as THREE.BufferAttribute;
    for (let k = 0; k < pa.count; k++) {
      const vx = pa.getX(k);
      const vy = pa.getY(k);
      const vz = pa.getZ(k);
      const w = 1 + 0.18 * Math.sin(vx * 3.2 + i) * Math.cos(vz * 2.9 - i);
      pa.setXYZ(k, vx * rx * w, vy * ry, vz * rz * w);
    }
    puff.computeVertexNormals();
    puff.translate(pt.x, pt.y + ry * 0.12, pt.z);
    p.geo('headland_hill', puff);
  }

  // 3. Distant sunlit waterfront seawall / breakwater hugging the visible bay shoreline
  for (let i = 0; i < 20; i++) {
    const t = 0.14 + (i / 19) * 0.68;
    const pt = sampleHeadland(t, -20.6);
    p.bx('headland_village', -6.4, 6.4, -0.5, 1.35, -1.7, 1.7, 0.05, M(pt.x, 0, pt.z, 0, -pt.ang * 0.58, 0));
  }

  // 4. Tight varied terraced coastal village clusters with pitched gable roofs & seated foundations
  const clusterAnchors = [0.20, 0.29, 0.38, 0.48, 0.57, 0.66, 0.74];
  const wallSlots: Slot[] = ['headland_village', 'plaster_cream', 'plaster_apricot', 'headland_village'];
  const roofSlots: Slot[] = ['plaster_terracotta', 'awning_slate', 'plaster_terracotta', 'railing_steel'];
  const totalHouses = Math.max(opts.villageCount, 58);

  for (let v = 0; v < totalHouses; v++) {
    const anchor = clusterAnchors[v % clusterAnchors.length];
    const t = THREE.MathUtils.clamp(anchor + (rand() - 0.5) * 0.11, 0.14, 0.80);
    const tier = Math.floor(rand() * 4); // 4 tight stepped tiers from harbor up hillside
    const radOff = -18.5 + tier * 3.8 + (rand() - 0.5) * 1.4;
    const pt = sampleHeadland(t, radOff);
    const groundY = Math.max(0.6, pt.y);

    // Tight varied Japanese/Mediterranean coastal house proportions
    const w = 2.2 + rand() * 3.1;
    const h = 1.9 + rand() * 2.6;
    const d = 2.0 + rand() * 2.4;
    const skirt = 2.2; // deeply embedded hillside foundation skirt so zero corners ever float!
    const rotY = -pt.ang * 0.55 + (rand() - 0.5) * 0.32;
    const mat = M(pt.x, groundY, pt.z, 0, rotY, 0);

    const wSlot = wallSlots[v % wallSlots.length];
    const rSlot = roofSlots[(v + tier) % roofSlots.length];

    // Embedded concrete terrace base + house volume
    p.bx('seawall_concrete', -w / 2 - 0.12, w / 2 + 0.12, -skirt, 0.15, -d / 2 - 0.12, d / 2 + 0.12, 0.03, mat);
    p.bx(wSlot, -w / 2, w / 2, 0.1, h, -d / 2, d / 2, 0.04, mat);

    // Pitched gable roof on ~72% of houses, flat terrace parapet on ~28% for authentic skyline variety
    if (v % 4 !== 0) {
      const roofH = 0.75 + rand() * 0.75;
      const roofGeo = makePitchedRoof(w + 0.36, roofH, d + 0.36);
      roofGeo.translate(0, h, 0);
      p.geo(rSlot, roofGeo, mat);
    } else {
      p.bx(rSlot, -w / 2 - 0.14, w / 2 + 0.14, h, h + 0.32, -d / 2 - 0.14, d / 2 + 0.14, 0.03, mat);
    }
  }

  const built = p.build(lib, opts.id);
  built.traverse((c) => {
    if ((c as THREE.Mesh).isMesh) {
      c.castShadow = false;
      c.receiveShadow = true;
    }
  });
  root.add(built);

  stampAsset(root, 'anime6r/distantCoastline', '1.0.0');
  return root;
}
