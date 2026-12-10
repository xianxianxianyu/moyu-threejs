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

/** Add a smooth 90-degree tubular corner elbow connecting a vertical end post into the top handrail. */
function addCornerElbow(
  p: Parts,
  slot: Slot,
  zEnd: number,
  zDir: number,
  yTop: number,
  bendR: number,
  tubeR: number,
): void {
  const segs = 4;
  let prev = new THREE.Vector3(0, yTop - bendR, zEnd);
  for (let i = 1; i <= segs; i++) {
    const a = (i / segs) * (Math.PI / 2);
    const cur = new THREE.Vector3(
      0,
      yTop - bendR + Math.sin(a) * bendR,
      zEnd + zDir * (bendR - Math.cos(a) * bendR),
    );
    p.tube(slot, prev, cur, tubeR, 8);
    prev = cur;
  }
}

/**
 * Crisp Makoto Shinkai tubular steel seaside & terrace guardrail:
 * - Slender sun-catching tubular proportions with smooth 90° bent corner elbows at end posts
 * - Bolted steel base anchor plates (flush at y = 0.0) with 4 corner hex bolts & collar sleeves
 * - Role-aware architectural rhythm:
 *   - `railing_steel` (boardwalk seawall): crisp seaside vertical-picket guardrail panels
 *   - `railing_white` (terrace/balcony/roof): sleek 3-bar horizontal Japanese coastal railing
 *     catching razor-sharp sunlit white rim highlights along the metal!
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
  const isSeasidePicket = opts.slot === 'railing_steel';
  const spacing = opts.postSpacing ?? (isSeasidePicket ? 1.85 : 1.65);
  const nSpans = Math.max(1, Math.round(len / spacing));

  const topR = 0.024;
  const topY = h - topR;
  const bendR = Math.min(0.085, len * 0.22);

  // Continuous slender top handrail joining smoothly into bent end-post corner elbows
  p.tube(opts.slot, new THREE.Vector3(0, topY, -half + bendR), new THREE.Vector3(0, topY, half - bendR), topR, 10);
  addCornerElbow(p, opts.slot, -half, 1, topY, bendR, topR);
  addCornerElbow(p, opts.slot, half, -1, topY, bendR, topR);

  // Horizontal mid & lower rails (3 crisp sunlit horizontal bars on white terrace rails; top/mid/bottom on seaside pickets)
  const midRails: Array<{ y: number; r: number }> = isSeasidePicket
    ? [
        { y: h * 0.80, r: 0.015 },
        { y: 0.13, r: 0.017 },
      ]
    : [
        { y: h * 0.67, r: 0.015 },
        { y: h * 0.39, r: 0.015 },
        { y: 0.14, r: 0.016 },
      ];

  for (const mr of midRails) {
    p.tube(opts.slot, new THREE.Vector3(0, mr.y, -half), new THREE.Vector3(0, mr.y, half), mr.r, 8);
  }

  // Main stanchion posts, welded rail collars & bolted base anchor plates flush at y = 0.0
  for (let i = 0; i <= nSpans; i++) {
    const z = -half + (i / nSpans) * len;
    const isEnd = i === 0 || i === nSpans;
    const postTop = isEnd ? topY - bendR + 0.004 : topY;

    // Slender tubular stanchion post
    p.cy(opts.slot, 0.021, 0.018, postTop, 0, z, { seg: 10 });
    // Welded base sleeve collar
    p.cy('pole_hardware', 0.032, 0.016, 0.052, 0, z, { seg: 10 });
    // Bolted steel base anchor plate flush at y = 0.0
    p.bx('pole_hardware', -0.052, 0.052, 0.0, 0.018, z - 0.052, z + 0.052, 0.004);
    // 4 tiny hex anchor bolt heads on base flange
    for (const bx of [-0.034, 0.034]) {
      for (const bz of [-0.034, 0.034]) {
        p.cy('railing_steel', 0.007, 0.017, 0.028, bx, z + bz, { seg: 6 });
      }
    }
    // Crisp welded joint collar rings at horizontal mid-rail intersections
    for (const mr of midRails) {
      p.cy('pole_hardware', 0.025, mr.y - 0.016, mr.y + 0.016, 0, z, { seg: 8 });
    }
  }

  // Intermediate vertical infill pickets / stiffeners inside each span
  if (isSeasidePicket) {
    // Dense slender seaside vertical pickets (Image #3 bottom-left boardwalk guardrail!)
    const balSpacing = 0.34;
    for (let i = 0; i < nSpans; i++) {
      const zA = -half + (i / nSpans) * len;
      const zB = -half + ((i + 1) / nSpans) * len;
      const count = Math.max(2, Math.floor((zB - zA) / balSpacing) - 1);
      for (let k = 1; k <= count; k++) {
        const zb = zA + (k / (count + 1)) * (zB - zA);
        p.cy(opts.slot, 0.0085, 0.13, h * 0.80, 0, zb, { seg: 6 });
      }
    }
  } else {
    // Clean single slender mid-span vertical tie bar on open-horizontal Japanese terrace rails
    for (let i = 0; i < nSpans; i++) {
      const zMid = -half + ((i + 0.5) / nSpans) * len;
      p.cy(opts.slot, 0.009, 0.14, topY, 0, zMid, { seg: 6 });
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
