import * as THREE from 'three/webgpu';
import { Parts, stampAsset, tags } from './kit';
import type { MaterialLibrary } from './materials';

export interface UtilityPoleOptions {
  id: string;
  pos: [number, number, number];
  height: number;
  crossarms: number;
  hasTransformer?: boolean;
  variant?: 'coastal' | 'mast';
}

export interface UtilityPoleResult {
  group: THREE.Group;
  wireAnchors: THREE.Vector3[];
}

/**
 * Tall coastal Japanese/Shinkai concrete & steel utility pole with tapered shaft,
 * galvanized crossarms, diagonal braces, porcelain insulators, optional transformer can,
 * and wire attachment anchors for catenary spans.
 */
export function createUtilityPole(
  lib: MaterialLibrary,
  opts: UtilityPoleOptions,
): UtilityPoleResult {
  const root = new THREE.Group();
  root.name = opts.id;
  root.position.set(opts.pos[0], opts.pos[1], opts.pos[2]);

  const p = new Parts();
  const h = opts.height;
  const isMast = opts.variant === 'mast';
  const rBase = isMast ? 0.17 : 0.15;
  const rTop = isMast ? 0.065 : 0.095;

  // Base concrete collar & tapered pole shaft
  p.cy('seawall_concrete', rBase + 0.05, 0, 0.35, 0, 0, { seg: 14 });
  p.cy('pole_concrete', rBase, 0.0, h, 0, 0, { rTop, seg: 14 });

  // Tall lightning/antenna finial on hero mast (iconic sky needle from Image #3!)
  if (isMast) {
    p.cy('pole_hardware', 0.032, h, h + 1.8, 0, 0, { rTop: 0.012, seg: 8 });
  }

  // Climbing step bolts along upper half of pole
  for (let sy = 2.6; sy < h - 1.6; sy += 0.55) {
    const side = Math.round(sy * 2) % 2 === 0 ? 1 : -1;
    p.bx('pole_hardware', side * 0.09, side * 0.24, sy, sy + 0.025, -0.015, 0.015);
  }

  // Crossarms, braces & ceramic insulators
  const wireAnchors: THREE.Vector3[] = [];
  for (let c = 0; c < opts.crossarms; c++) {
    const cy = h - (isMast ? 1.2 : 0.7) - c * (isMast ? 1.75 : 1.05);
    const armHalf = isMast ? 1.05 + c * 0.18 : 0.92;
    p.bx('pole_hardware', -armHalf, armHalf, cy - 0.045, cy + 0.045, -0.045, 0.045, 0.008);
    // Diagonal steel V-braces supporting crossarm
    p.tube('pole_hardware', new THREE.Vector3(0, cy - 0.52, 0), new THREE.Vector3(-armHalf * 0.55, cy, 0), 0.014, 6);
    p.tube('pole_hardware', new THREE.Vector3(0, cy - 0.52, 0), new THREE.Vector3(armHalf * 0.55, cy, 0), 0.014, 6);

    // Ceramic pin insulators along crossarm
    const insOffsets = [-armHalf + 0.14, -armHalf * 0.42, armHalf * 0.42, armHalf - 0.14];
    for (const ox of insOffsets) {
      p.cy('ac_shell', 0.036, cy + 0.04, cy + 0.15, ox, 0, { rTop: 0.026, seg: 8 });
      if (c === 0) {
        wireAnchors.push(new THREE.Vector3(opts.pos[0] + ox, opts.pos[1] + cy + 0.15, opts.pos[2]));
      }
    }
  }

  // Cylindrical pole-mounted transformer can
  if (opts.hasTransformer) {
    const ty = h - opts.crossarms * 1.05 - 1.35;
    p.cy('pole_hardware', 0.24, ty, ty + 0.72, 0.28, 0.08, { seg: 12 });
    p.bx('pole_hardware', 0.04, 0.24, ty + 0.15, ty + 0.23, 0.02, 0.12);
    p.bx('pole_hardware', 0.04, 0.24, ty + 0.52, ty + 0.60, 0.02, 0.12);
    // Porcelain bushings on top of transformer
    p.cy('ac_shell', 0.028, ty + 0.72, ty + 0.88, 0.22, 0.08, { seg: 6 });
    p.cy('ac_shell', 0.028, ty + 0.72, ty + 0.88, 0.34, 0.08, { seg: 6 });
  }

  const built = p.build(lib, opts.id);
  root.add(built);

  tags(root).grounded = true;
  tags(root).solids = [
    new THREE.Box3(new THREE.Vector3(-0.20, 0, -0.20), new THREE.Vector3(0.20, h, 0.20)),
  ];
  stampAsset(root, 'anime6r/utilityPole', '1.0.0');
  return { group: root, wireAnchors };
}

/** Build sagging catenary power lines spanning between utility pole anchor lists. */
export function createCatenaryWireSpans(
  lib: MaterialLibrary,
  spans: Array<[THREE.Vector3[], THREE.Vector3[]]>,
  name = 'utility_wires',
): THREE.Group {
  const p = new Parts();
  const segs = 14;
  for (const [anchorsA, anchorsB] of spans) {
    const count = Math.min(anchorsA.length, anchorsB.length, 3);
    for (let i = 0; i < count; i++) {
      const a = anchorsA[i];
      const b = anchorsB[i];
      const dist = a.distanceTo(b);
      const sag = Math.min(1.65, dist * 0.058 + i * 0.08);
      let prev = a.clone();
      for (let s = 1; s <= segs; s++) {
        const t = s / segs;
        const cur = new THREE.Vector3().lerpVectors(a, b, t);
        // Parabolic catenary droop
        cur.y -= 4 * sag * t * (1 - t);
        p.tube('power_wire', prev, cur, 0.015, 5);
        prev = cur;
      }
    }
  }
  const grp = p.build(lib, name);
  grp.traverse((c) => {
    if ((c as THREE.Mesh).isMesh) {
      c.castShadow = false;
      tags(c).noRaycast = true;
    }
  });
  return grp;
}
