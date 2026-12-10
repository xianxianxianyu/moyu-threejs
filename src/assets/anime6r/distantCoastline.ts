import * as THREE from 'three/webgpu';
import { Parts, M, mulberry32, stampAsset } from './kit';
import type { MaterialLibrary } from './materials';

export interface DistantCoastlineOptions {
  id: string;
  center: [number, number, number];
  arcRadius: number;
  peakHeight: number;
  villageCount: number;
}

/**
 * Curving distant coastal bay headland with a smooth sculpted hillside terrain mesh,
 * shoreline quay wall, and terraced sunlit white & terracotta coastal village houses
 * stepping up the visible bay-facing slope (echoing Image #3's distant coastal town).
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

  // Helper to evaluate the smooth curved headland ridge surface height at (t along arc, d radial depth)
  const sampleHeadland = (t: number, radialOffset: number) => {
    const ang = -0.22 * Math.PI + t * 0.94 * Math.PI;
    const r = R + radialOffset;
    const x = cx + Math.cos(ang) * r;
    const z = cz - Math.sin(ang) * r * 0.54;
    // Along-arc envelope peaks gently toward right-center and tapers gracefully into the bay on the far left
    const arcEnv = Math.pow(Math.sin(THREE.MathUtils.clamp(t, 0, 1) * Math.PI), 0.72);
    // Cross-section profile: rises gently from shore (radialOffset = -22) to ridge crest (+16) then back down (+52)
    const u = THREE.MathUtils.clamp((radialOffset + 22) / 74, 0, 1);
    const crossEnv = Math.sin(u * Math.PI);
    const undul =
      1.0 +
      0.18 * Math.sin(t * 14.0 + 0.6) +
      0.11 * Math.cos(t * 25.0 + u * 5.0);
    const y = -1.6 + opts.peakHeight * arcEnv * Math.pow(crossEnv, 0.85) * undul;
    return { x, y, z, ang };
  };

  // 1. Continuous smooth curving coastal hillside mesh (zero bulbous dome seams!)
  const segU = 56;
  const segV = 18;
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

  // 2. Distant sunlit coastal promenade / breakwater strip hugging the visible bay shoreline
  for (let i = 0; i < 18; i++) {
    const t = 0.14 + (i / 17) * 0.68;
    const pt = sampleHeadland(t, -20.5);
    p.bx('headland_village', -6.8, 6.8, -0.4, 1.45, -1.9, 1.9, 0.05, M(pt.x, 0, pt.z, 0, -pt.ang * 0.58, 0));
  }

  // 3. Terraced sunlit white coastal hillside village houses clearly visible on the bay-facing slope!
  const houseCount = Math.max(opts.villageCount, 42);
  for (let v = 0; v < houseCount; v++) {
    const t = 0.16 + (v / houseCount) * 0.64 + (rand() - 0.5) * 0.025;
    const tier = v % 3; // 3 staggered coastal tiers right on the seaward slope (-17 .. -5)
    const radOff = -17.5 + tier * 5.2 + (rand() - 0.5) * 1.8;
    const pt = sampleHeadland(t, radOff);
    const y = Math.max(0.8, pt.y - 0.35);
    const w = 3.6 + rand() * 4.2;
    const h = 2.6 + rand() * 3.0;
    const d = 3.0 + rand() * 2.6;
    const rotY = -pt.ang * 0.55 + (rand() - 0.5) * 0.25;
    const mat = M(pt.x, y, pt.z, 0, rotY, 0);

    p.bx('headland_village', -w / 2, w / 2, 0, h, -d / 2, d / 2, 0.06, mat);
    const roofSlot = v % 3 === 0 ? 'plaster_terracotta' : 'awning_slate';
    p.bx(roofSlot, -w / 2 - 0.20, w / 2 + 0.20, h, h + 0.52, -d / 2 - 0.20, d / 2 + 0.20, 0.04, mat);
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
