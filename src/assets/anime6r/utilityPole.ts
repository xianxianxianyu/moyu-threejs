import * as THREE from 'three/webgpu';
import { Parts, M, mulberry32, stampAsset, tags } from './kit';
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

function hashId(id: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < id.length; i++) {
    h ^= id.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h || 6006;
}

/** Add a smooth segmented curve tube through a list of 3D points. */
function addCurveTube(
  p: Parts,
  slot: Parameters<Parts['tube']>[0],
  pts: THREE.Vector3[],
  radius: number,
  seg = 6,
): void {
  for (let i = 0; i < pts.length - 1; i++) {
    p.tube(slot, pts[i], pts[i + 1], radius, seg);
  }
}

/** Add a Japanese curved gooseneck coastal streetlamp arm extending seaward (-X). */
function addGooseneckLamp(p: Parts, yMount: number, sideDir: number, armReach: number): void {
  const pts: THREE.Vector3[] = [];
  const steps = 8;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const x = sideDir * (0.10 + armReach * Math.pow(t, 0.85));
    const y = yMount + Math.sin(t * Math.PI * 0.72) * 0.56 - (t > 0.75 ? (t - 0.75) * 0.18 : 0);
    pts.push(new THREE.Vector3(x, y, 0));
  }
  addCurveTube(p, 'pole_hardware', pts, 0.022, 6);
  // Diagonal collar brace under arm
  p.tube(
    'pole_hardware',
    new THREE.Vector3(sideDir * 0.11, yMount - 0.34, 0),
    new THREE.Vector3(sideDir * (0.10 + armReach * 0.45), yMount + 0.34, 0),
    0.013,
    5,
  );
  // Pole clamp band
  p.cy('pole_hardware', 0.135, yMount - 0.05, yMount + 0.05, 0, 0, { seg: 10 });
  // Sleek coastal luminaire cobra hood + luminous white diffuser
  const tip = pts[pts.length - 1];
  p.bx('railing_steel', tip.x - 0.24, tip.x + 0.24, tip.y - 0.03, tip.y + 0.055, -0.10, 0.10, 0.02);
  p.bx('ac_shell', tip.x - 0.18, tip.x + 0.18, tip.y - 0.055, tip.y - 0.02, -0.07, 0.07, 0.01);
}

/**
 * Tall coastal Japanese/Shinkai concrete & steel utility pole hierarchy:
 * - Hero transmission/signal mast (`variant: 'mast'`): ultra-slender stepped shaft,
 *   pyramid-graduated multi-tier slim crossarms, diagonal steel braces, tall needle lightning finial.
 * - Varied coastal street utility poles (`variant: 'coastal'`): subtle organic coastal micro-tilt
 *   (0.5–1.3 deg, base collar flush at y=0), varied offset side-arms, climbing step pegs,
 *   curved coastal gooseneck lamps, porcelain pin & spool racks, and finned pole-mounted transformers
 *   with curved HV jumper leads.
 */
export function createUtilityPole(
  lib: MaterialLibrary,
  opts: UtilityPoleOptions,
): UtilityPoleResult {
  const root = new THREE.Group();
  root.name = opts.id;
  root.position.set(opts.pos[0], opts.pos[1], opts.pos[2]);

  const rand = mulberry32(hashId(opts.id));
  const h = opts.height;
  const isMast = opts.variant === 'mast';
  const isFgTerrace = opts.id === 'pole_fg_terrace';

  // Subtle organic coastal micro-tilt (0.5°–1.3° on coastal poles; near-plumb 0.25° on hero mast)
  const tiltMag = isMast ? 0.004 : 0.009 + rand() * 0.014;
  const tiltAng = rand() * Math.PI * 2;
  const tiltX = Math.cos(tiltAng) * tiltMag;
  const tiltZ = Math.sin(tiltAng) * tiltMag;
  const pivotY = 0.30;

  // Transform helper that pivots upper pole geometry around (0, pivotY, 0) while base stays flush at y = 0
  const tiltMat = new THREE.Matrix4()
    .makeTranslation(0, pivotY, 0)
    .multiply(M(0, 0, 0, tiltX, 0, tiltZ))
    .multiply(new THREE.Matrix4().makeTranslation(0, -pivotY, 0));

  const toWorldAnchor = (localPt: THREE.Vector3): THREE.Vector3 => {
    return localPt
      .clone()
      .applyMatrix4(tiltMat)
      .add(new THREE.Vector3(opts.pos[0], opts.pos[1], opts.pos[2]));
  };

  // Level base parts (flush at y = 0.0 for exact contact grounding!)
  const pBase = new Parts();
  const rBase = isMast ? 0.165 : 0.145;
  const rTop = isMast ? 0.055 : 0.088;

  // Grounded concrete footing plinth collar + steel anchor flange at y = 0
  pBase.cy('seawall_concrete', rBase + 0.055, 0.0, 0.34, 0, 0, { rTop: rBase + 0.04, seg: 14 });
  pBase.cy('pole_hardware', rBase + 0.062, 0.0, 0.045, 0, 0, { seg: 14 });

  // Upper tilted pole assembly
  const p = new Parts();

  if (isMast) {
    // Two-stage hero coastal transmission mast: lower tapered concrete + upper slender galvanized steel mast
    const jointY = h * 0.62;
    const rJoint = THREE.MathUtils.lerp(rBase, rTop, 0.62);
    p.cy('pole_concrete', rBase, 0.12, jointY, 0, 0, { rTop: rJoint, seg: 16 });
    // Bolted steel transition flange collar
    p.cy('pole_hardware', rJoint + 0.045, jointY - 0.14, jointY + 0.16, 0, 0, { seg: 14 });
    // Upper slender steel mast section reaching high into the sky
    p.cy('railing_steel', rJoint * 0.88, jointY, h, 0, 0, { rTop, seg: 14 });
    // Iconic tall sky-piercing lightning needle finial (echoing Image #3's dramatic sky mast!)
    p.cy('railing_steel', 0.036, h, h + 1.65, 0, 0, { rTop: 0.018, seg: 10 });
    p.cy('railing_white', 0.018, h + 1.65, h + 3.10, 0, 0, { rTop: 0.006, seg: 8 });
    // Tiny aerial damper rings along upper finial
    p.cy('pole_hardware', 0.052, h + 0.45, h + 0.50, 0, 0, { seg: 8 });
    p.cy('pole_hardware', 0.040, h + 1.25, h + 1.29, 0, 0, { seg: 8 });
  } else {
    // Tapered precast Japanese coastal concrete pole with subtle casting seam collars & dome cap
    p.cy('pole_concrete', rBase, 0.12, h, 0, 0, { rTop, seg: 14 });
    p.cy('pole_hardware', rTop + 0.015, h - 0.04, h + 0.08, 0, 0, { rTop: rTop * 0.55, seg: 10 });
    // Subtle precast concrete reinforcement bands
    for (const bandFrac of [0.34, 0.66]) {
      const by = h * bandFrac;
      const br = THREE.MathUtils.lerp(rBase, rTop, bandFrac) + 0.012;
      p.cy('pole_hardware', br, by, by + 0.055, 0, 0, { seg: 12 });
    }
    // Slender vertical weatherhead conduit strapped down one side of the pole
    p.cy('pole_hardware', 0.016, 0.35, h - 1.3, 0, rBase * 0.92, { seg: 6 });
  }

  // Alternating metal climbing step pegs with upturned foot hooks
  const stepStart = isMast ? 2.4 : 2.8;
  const stepSpacing = isMast ? 0.48 : 0.56;
  for (let sy = stepStart; sy < h - 1.4; sy += stepSpacing) {
    const idx = Math.round(sy / stepSpacing);
    const side = idx % 2 === 0 ? 1 : -1;
    const rAtY = THREE.MathUtils.lerp(rBase, rTop, sy / h);
    p.bx('pole_hardware', side * (rAtY - 0.01), side * (rAtY + 0.15), sy, sy + 0.022, -0.012, 0.012);
    // Tiny upturned safety tip on step bolt
    p.bx('pole_hardware', side * (rAtY + 0.135), side * (rAtY + 0.155), sy, sy + 0.052, -0.012, 0.012);
  }

  // Multi-tier crossarms, steel diagonal V-braces, porcelain pin insulators & wire anchors
  const upperAnchors: THREE.Vector3[] = [];
  const lowerAnchors: THREE.Vector3[] = [];

  for (let c = 0; c < opts.crossarms; c++) {
    const cy = isMast
      ? h - 0.85 - c * 1.95
      : h - (isFgTerrace ? 0.55 : 0.68) - c * (isFgTerrace ? 1.15 : 1.08);

    // Hero mast uses graduated pyramid crossarms (narrow at sky tip, wider below — Image #3!)
    // Coastal poles use tighter, slimmer Japanese coastal crossarms so the hero mast dominates the sky
    const armHalf = isMast
      ? 0.62 + c * 0.30
      : isFgTerrace
        ? 0.58 + c * 0.14
        : 0.62 + (c === 1 ? 0.10 : 0) + (rand() - 0.5) * 0.10;

    const armOffsetX = isMast
      ? 0
      : isFgTerrace
        ? 0.24 // cantilevered slightly toward building side
        : (c === 0 && opts.id === 'pole_bw_2' ? -0.18 : c === 0 && opts.id === 'pole_bw_4' ? 0.16 : 0);

    const xMin = armOffsetX - armHalf;
    const xMax = armOffsetX + armHalf;
    const rAtY = THREE.MathUtils.lerp(rBase, rTop, cy / h);

    // Steel pole clamp band + slim C-channel crossarm
    p.cy('pole_hardware', rAtY + 0.024, cy - 0.06, cy + 0.06, 0, 0, { seg: 10 });
    p.bx('pole_hardware', xMin, xMax, cy - 0.036, cy + 0.036, -0.034, 0.034, 0.006);

    // Diagonal steel V-brace struts supporting crossarm
    const braceLeft = THREE.MathUtils.lerp(0, xMin, 0.62);
    const braceRight = THREE.MathUtils.lerp(0, xMax, 0.62);
    const braceDrop = isMast ? 0.58 : 0.46;
    p.tube('pole_hardware', new THREE.Vector3(0, cy - braceDrop, 0), new THREE.Vector3(braceLeft, cy - 0.01, 0), 0.012, 6);
    p.tube('pole_hardware', new THREE.Vector3(0, cy - braceDrop, 0), new THREE.Vector3(braceRight, cy - 0.01, 0), 0.012, 6);
    p.cy('pole_hardware', rAtY + 0.022, cy - braceDrop - 0.03, cy - braceDrop + 0.03, 0, 0, { seg: 10 });

    // Porcelain pin insulators (with ribbed skirt + steel mounting pin)
    const insXs =
      isMast && c === 0
        ? [xMin + 0.12, xMax - 0.12]
        : [xMin + 0.12, armOffsetX - armHalf * 0.36, armOffsetX + armHalf * 0.36, xMax - 0.12];

    for (let idx = 0; idx < insXs.length; idx++) {
      const ox = insXs[idx];
      // Galvanized pin + tiered porcelain insulator bell
      p.cy('pole_hardware', 0.012, cy + 0.03, cy + 0.08, ox, 0, { seg: 6 });
      p.cy('ac_shell', 0.038, cy + 0.075, cy + 0.135, ox, 0, { rTop: 0.028, seg: 8 });
      p.cy('ac_shell', 0.028, cy + 0.135, cy + 0.185, ox, 0, { rTop: 0.020, seg: 8 });

      const anchor = toWorldAnchor(new THREE.Vector3(ox, cy + 0.175, 0));
      if (c === 0) {
        upperAnchors.push(anchor);
      } else if (c === 1 && (idx === 0 || idx === insXs.length - 1)) {
        lowerAnchors.push(anchor);
      }
    }
  }

  // Secondary vertical porcelain spool-rack bracket lower on shaft (authentic Japanese LV distribution!)
  const rackY = isMast ? h - 6.6 : h - opts.crossarms * 1.1 - 1.15;
  if (rackY > 4.2) {
    const rackSide = isFgTerrace ? 1 : -1;
    const rAtRack = THREE.MathUtils.lerp(rBase, rTop, rackY / h);
    const rx = rackSide * (rAtRack + 0.10);
    p.bx('pole_hardware', rackSide * rAtRack, rx + rackSide * 0.04, rackY - 0.48, rackY + 0.08, -0.022, 0.022);
    for (let s = 0; s < 3; s++) {
      const sy = rackY - s * 0.21;
      p.cy('ac_shell', 0.034, sy - 0.035, sy + 0.035, rx + rackSide * 0.03, 0, { seg: 8 });
      if (s === 0 || s === 2) {
        lowerAnchors.push(toWorldAnchor(new THREE.Vector3(rx + rackSide * 0.04, sy, 0)));
      }
    }
  }

  // Curved coastal gooseneck streetlamp arm on alternating boardwalk poles (matches Image #3 seaside lamps!)
  if (!isMast && (opts.id === 'pole_bw_1' || opts.id === 'pole_bw_3')) {
    addGooseneckLamp(p, h - 2.65, -1, 1.38);
  }

  // Pole-mounted cylindrical distribution transformer with cooling fins, HV bushings & curved jumper leads
  if (opts.hasTransformer) {
    const ty = h - opts.crossarms * 1.08 - 1.55;
    const tx = 0.29;
    const tz = 0.06;
    // Main transformer tank + top rim lid + cooling fins
    p.cy('pole_hardware', 0.23, ty, ty + 0.74, tx, tz, { seg: 14 });
    p.cy('railing_steel', 0.245, ty + 0.72, ty + 0.77, tx, tz, { seg: 14 });
    for (let fin = -1; fin <= 1; fin++) {
      p.bx('pole_hardware', tx + 0.20, tx + 0.27, ty + 0.10, ty + 0.64, tz + fin * 0.11 - 0.015, tz + fin * 0.11 + 0.015);
    }
    // Dual galvanized pole mounting straps
    p.bx('pole_hardware', -0.02, tx - 0.02, ty + 0.14, ty + 0.21, tz - 0.04, tz + 0.04);
    p.bx('pole_hardware', -0.02, tx - 0.02, ty + 0.54, ty + 0.61, tz - 0.04, tz + 0.04);
    // Porcelain HV bushings on lid + graceful curved jumper leads up to lower crossarm
    const armTargetY = h - 0.68 - Math.max(0, opts.crossarms - 1) * 1.08;
    for (const bx of [tx - 0.07, tx + 0.07]) {
      p.cy('ac_shell', 0.026, ty + 0.76, ty + 0.94, bx, tz, { rTop: 0.018, seg: 8 });
      addCurveTube(
        p,
        'power_wire',
        [
          new THREE.Vector3(bx, ty + 0.93, tz),
          new THREE.Vector3(bx + 0.12, (ty + 0.93 + armTargetY) * 0.5, tz + 0.06),
          new THREE.Vector3(bx + 0.08, armTargetY + 0.10, 0),
        ],
        0.011,
        5,
      );
    }
  }

  // Merge tilted upper pole parts into base parts cleanly
  pBase.merge(p, tiltMat);
  const built = pBase.build(lib, opts.id);
  root.add(built);

  // Combine ordered wire anchors: upper 3-phase HV lines first, then lower distribution/comm lines
  const wireAnchors = [...upperAnchors, ...lowerAnchors];

  tags(root).grounded = true;
  tags(root).solids = [
    new THREE.Box3(new THREE.Vector3(-0.20, 0, -0.20), new THREE.Vector3(0.20, h, 0.20)),
  ];
  stampAsset(root, 'anime6r/utilityPole', '1.0.0');
  return { group: root, wireAnchors };
}

/** Add a smooth parabolic catenary wire from a to b. */
function addCatenaryWire(
  p: Parts,
  a: THREE.Vector3,
  b: THREE.Vector3,
  sag: number,
  radius: number,
  segs = 16,
): void {
  let prev = a.clone();
  for (let s = 1; s <= segs; s++) {
    const t = s / segs;
    const cur = new THREE.Vector3().lerpVectors(a, b, t);
    cur.y -= 4 * sag * t * (1 - t);
    p.tube('power_wire', prev, cur, radius, 5);
    prev = cur;
  }
}

/**
 * Build a rich layered Makoto Shinkai catenary power & communications wire network:
 * - Parallel upper high-voltage lines + lower distribution/messenger bundles across all pole spans
 * - Delicate coastal service drop lines curving gracefully from pole distribution racks into
 *   the right-side terraced coastal buildings' eaves.
 */
export function createCatenaryWireSpans(
  lib: MaterialLibrary,
  spans: Array<[THREE.Vector3[], THREE.Vector3[]]>,
  name = 'utility_wires',
): THREE.Group {
  const p = new Parts();
  const seenPoles = new Map<string, THREE.Vector3[]>();

  for (const [anchorsA, anchorsB] of spans) {
    if (anchorsA.length > 0) {
      const kA = `${anchorsA[0].x.toFixed(1)},${anchorsA[0].z.toFixed(1)}`;
      if (!seenPoles.has(kA)) seenPoles.set(kA, anchorsA);
    }
    if (anchorsB.length > 0) {
      const kB = `${anchorsB[0].x.toFixed(1)},${anchorsB[0].z.toFixed(1)}`;
      if (!seenPoles.has(kB)) seenPoles.set(kB, anchorsB);
    }

    // Match upper and lower anchor tiers (up to 6 parallel layered wires per span!)
    const count = Math.min(anchorsA.length, anchorsB.length, 6);
    for (let i = 0; i < count; i++) {
      const a = anchorsA[i];
      const b = anchorsB[i];
      const dist = a.distanceTo(b);
      const isLowerTier = i >= 3;
      const baseSagFrac = isLowerTier ? 0.068 : 0.048;
      const sag = Math.min(2.15, dist * baseSagFrac + (i % 3) * 0.09 + (isLowerTier ? 0.16 : 0));
      const radius = i === 4 ? 0.021 : isLowerTier ? 0.015 : 0.016;
      addCatenaryWire(p, a, b, sag, radius, 16);
    }

    // Add a slightly lower bundled telecom messenger wire below the main span for iconic Shinkai wire silhouette
    if (anchorsA.length >= 2 && anchorsB.length >= 2) {
      const lowA = anchorsA[anchorsA.length - 1].clone().add(new THREE.Vector3(0, -0.55, 0));
      const lowB = anchorsB[anchorsB.length - 1].clone().add(new THREE.Vector3(0, -0.55, 0));
      const dist = lowA.distanceTo(lowB);
      addCatenaryWire(p, lowA, lowB, Math.min(2.35, dist * 0.076), 0.022, 16);
    }
  }

  // Delicate service drop wires curving gracefully from poles into the right-side terraced building eaves
  const rand = mulberry32(6108);
  for (const anchors of seenPoles.values()) {
    if (anchors.length < 2) continue;
    const baseAnchor = anchors[anchors.length - 1];
    // Only drape service drops from poles standing near the right-side coastal terrace buildings
    if (baseAnchor.x < 0.5 || baseAnchor.x > 6.5) continue;

    const dropCount = baseAnchor.x > 2.5 ? 3 : 2;
    for (let d = 0; d < dropCount; d++) {
      const start = anchors[Math.max(0, anchors.length - 1 - d)].clone();
      // Target right-side terraced building eave cleanly along +X
      const dx = THREE.MathUtils.clamp(7.1 - start.x + (d % 2) * 0.85, 2.4, 5.2);
      const dz = (d - (dropCount - 1) * 0.5) * 2.4 + (rand() - 0.5) * 0.9;
      const targetY = THREE.MathUtils.clamp(start.y - (1.1 + d * 0.45), 6.2, 13.2);
      const end = new THREE.Vector3(start.x + dx, targetY, start.z + dz);
      const dist = start.distanceTo(end);
      addCatenaryWire(p, start, end, Math.min(1.1, dist * 0.085), 0.011, 12);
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
