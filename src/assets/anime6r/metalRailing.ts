import * as THREE from 'three/webgpu';
import { Parts, stampAsset, tags } from './kit';
import type { MaterialLibrary, Slot } from './materials';

export interface MetalRailingOptions {
  id: string;
  start: [number, number, number];
  end: [number, number, number];
  height: number;
  slot: Slot;
  postSpacing?: number;
}

/**
 * Crisp tubular steel seaside & balcony guardrail with base mounting plates,
 * stanchion posts, top/mid/bottom horizontal rails, and clean vertical balusters.
 */
export function createMetalRailing(lib: MaterialLibrary, opts: MetalRailingOptions): THREE.Group {
  const p0 = new THREE.Vector3(...opts.start);
  const p1 = new THREE.Vector3(...opts.end);
  const mid = p0.clone().add(p1).multiplyScalar(0.5);
  const len = p0.distanceTo(p1);
  const ang = Math.atan2(p1.x - p0.x, p1.z - p0.z);

  const root = new THREE.Group();
  root.name = opts.id;
  root.position.set(mid.x, p0.y, mid.z);
  root.rotation.y = ang;

  const p = new Parts();
  const h = opts.height;
  const half = len / 2;
  const spacing = opts.postSpacing ?? 1.75;
  const nSpans = Math.max(1, Math.round(len / spacing));

  // Horizontal tubular rails: top handrail, mid rail, lower rail
  const railHeights = [h - 0.025, h * 0.56, 0.14];
  const railRadii = [0.028, 0.018, 0.018];
  railHeights.forEach((ry, idx) => {
    p.tube(opts.slot, new THREE.Vector3(0, ry, -half), new THREE.Vector3(0, ry, half), railRadii[idx], 10);
  });

  // Main stanchion posts & flush base flanges
  for (let i = 0; i <= nSpans; i++) {
    const z = -half + (i / nSpans) * len;
    p.cy(opts.slot, 0.024, 0.0, h - 0.015, 0, z, { seg: 10 });
    // Flush base plate
    p.bx('pole_hardware', -0.05, 0.05, 0.0, 0.022, z - 0.05, z + 0.05, 0.004);
  }

  // Intermediate slender vertical balusters inside each span (crisp architectural rhythm)
  const balSpacing = 0.42;
  for (let i = 0; i < nSpans; i++) {
    const zA = -half + (i / nSpans) * len;
    const zB = -half + ((i + 1) / nSpans) * len;
    const count = Math.max(1, Math.floor((zB - zA) / balSpacing) - 1);
    for (let k = 1; k <= count; k++) {
      const zb = zA + (k / (count + 1)) * (zB - zA);
      p.cy(opts.slot, 0.010, 0.14, h - 0.025, 0, zb, { seg: 6 });
    }
  }

  const built = p.build(lib, opts.id);
  root.add(built);

  tags(root).grounded = true;
  tags(root).solids = [
    new THREE.Box3(new THREE.Vector3(-0.05, 0, -half), new THREE.Vector3(0.05, h, half)),
  ];
  stampAsset(root, 'anime6r/metalRailing', '1.0.0');
  return root;
}
