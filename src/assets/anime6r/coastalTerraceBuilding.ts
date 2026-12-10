import * as THREE from 'three/webgpu';
import { Parts, M, mulberry32, stampAsset, tags } from './kit';
import type { MaterialLibrary, Slot } from './materials';

export interface CoastalBuildingOptions {
  id: string;
  dims: [number, number, number]; // [widthX, totalHeightY, depthZ]
  stories: number;
  stepBackPerFloor: number;
  wallSlot: Slot;
  upperSlot: Slot;
  accentSlot: Slot;
  hasAwning?: boolean;
  hasRoofRail?: boolean;
}

function hashId(id: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < id.length; i++) {
    h ^= id.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h || 6006;
}

/** Add a recessed Japanese sliding window assembly on a -X (seaward) facade plane at xFace. */
function addSeawardWindow(
  p: Parts,
  xFace: number,
  recess: number,
  sillY: number,
  headY: number,
  zA: number,
  zB: number,
  opts: { isDoor?: boolean; hasShutterBox?: boolean; hasBrow?: boolean } = {},
): void {
  const zMid = (zA + zB) * 0.5;
  const h = headY - sillY;
  const transomY = opts.isDoor ? headY - Math.min(0.46, h * 0.22) : headY - Math.min(0.34, h * 0.24);

  // Protruding concrete sill ledge (for windows) or concrete threshold step (for balcony doors)
  if (opts.isDoor) {
    p.bx('terrace_concrete', xFace - 0.06, xFace + recess + 0.02, sillY - 0.04, sillY + 0.04, zA - 0.04, zB + 0.04, 0.008);
  } else {
    p.bx('terrace_concrete', xFace - 0.11, xFace + recess + 0.02, sillY - 0.07, sillY + 0.025, zA - 0.09, zB + 0.09, 0.012);
    // Underside concrete sill shadow corbel strip
    p.bx('seawall_concrete', xFace - 0.07, xFace + 0.01, sillY - 0.11, sillY - 0.065, zA - 0.06, zB + 0.06, 0.005);
  }

  // Optional crisp concrete rain-brow lintel or Japanese exterior amado shutter box above head
  if (opts.hasShutterBox) {
    p.bx('window_frame', xFace - 0.09, xFace + 0.04, headY + 0.02, headY + 0.22, zA - 0.06, zB + 0.06, 0.012);
    p.bx('railing_white', xFace - 0.10, xFace - 0.07, headY + 0.19, headY + 0.23, zA - 0.07, zB + 0.07, 0.005);
  } else if (opts.hasBrow) {
    p.bx('terrace_concrete', xFace - 0.14, xFace + 0.02, headY + 0.01, headY + 0.09, zA - 0.10, zB + 0.10, 0.01);
  }

  // Outer perimeter aluminum frame recessed cleanly into masonry reveal
  const fX0 = xFace + 0.11;
  const fX1 = xFace + recess + 0.01;
  p.bx('window_frame', fX0, fX1, sillY, sillY + 0.055, zA, zB);
  p.bx('window_frame', fX0, fX1, headY - 0.055, headY, zA, zB);
  p.bx('window_frame', fX0, fX1, sillY, headY, zA, zA + 0.055);
  p.bx('window_frame', fX0, fX1, sillY, headY, zB - 0.055, zB);

  // Upper transom bar + thin vertical center meeting stile (sliding sash overlap)
  p.bx('window_frame', fX0 + 0.02, fX1, transomY - 0.024, transomY + 0.024, zA, zB);
  p.bx('window_frame', fX0 + 0.015, fX1 - 0.01, sillY, transomY, zMid - 0.028, zMid + 0.028);
  // Subtle secondary sliding sash inner rails for crisp Shinkai window detail
  p.bx('window_frame', fX0 + 0.03, fX1 - 0.01, sillY + 0.05, sillY + 0.095, zA + 0.05, zMid);
  p.bx('window_frame', fX0 + 0.05, fX1, sillY + 0.05, sillY + 0.095, zMid, zB - 0.05);
  if (opts.isDoor) {
    // Mid horizontal kick/lock bar on sliding glass terrace doors
    const lockY = sillY + (transomY - sillY) * 0.44;
    p.bx('window_frame', fX0 + 0.025, fX1 - 0.01, lockY - 0.018, lockY + 0.018, zA + 0.05, zB - 0.05);
  }

  // Two slightly depth-staggered dark-blue anime glass panes (authentic sliding door/window overlap)
  p.bx('window_glass', xFace + recess - 0.075, xFace + recess - 0.025, sillY + 0.05, transomY - 0.02, zA + 0.05, zMid - 0.015);
  p.bx('window_glass', xFace + recess - 0.045, xFace + recess - 0.005, sillY + 0.05, transomY - 0.02, zMid + 0.015, zB - 0.05);
  // Upper transom glass pane
  p.bx('window_glass', xFace + recess - 0.06, xFace + recess - 0.01, transomY + 0.02, headY - 0.05, zA + 0.05, zB - 0.05);
}

/** Add a recessed domestic window on the +Z (camera-facing) end gable wall. */
function addFrontGableWindow(
  p: Parts,
  xA: number,
  xB: number,
  sillY: number,
  headY: number,
  zWall: number,
): void {
  const xMid = (xA + xB) * 0.5;
  const transomY = headY - Math.min(0.32, (headY - sillY) * 0.25);
  // Crisp outer surround & recessed reveal
  p.bx('window_frame', xA, xB, sillY, sillY + 0.055, zWall - 0.03, zWall + 0.075);
  p.bx('window_frame', xA, xB, headY - 0.055, headY, zWall - 0.03, zWall + 0.075);
  p.bx('window_frame', xA, xA + 0.055, sillY, headY, zWall - 0.03, zWall + 0.075);
  p.bx('window_frame', xB - 0.055, xB, sillY, headY, zWall - 0.03, zWall + 0.075);
  // Center sliding stile + transom bar
  p.bx('window_frame', xMid - 0.026, xMid + 0.026, sillY, headY, zWall - 0.02, zWall + 0.062);
  p.bx('window_frame', xA + 0.04, xB - 0.04, transomY - 0.02, transomY + 0.02, zWall - 0.02, zWall + 0.062);
  // Dark glazing
  p.bx('window_glass', xA + 0.05, xB - 0.05, sillY + 0.05, headY - 0.05, zWall - 0.04, zWall + 0.028);
  // Protruding concrete sill & slim rain-hood brow
  p.bx('terrace_concrete', xA - 0.09, xB + 0.09, sillY - 0.075, sillY + 0.01, zWall - 0.01, zWall + 0.16, 0.014);
  p.bx('terrace_concrete', xA - 0.08, xB + 0.08, headY + 0.01, headY + 0.085, zWall - 0.01, zWall + 0.14, 0.012);
}

/** Add a hooded exterior stainless exhaust louver vent on a wall face. */
function addWallLouverVent(p: Parts, x: number, y: number, z: number, face: '-x' | '+z'): void {
  if (face === '+z') {
    p.bx('pole_hardware', x - 0.13, x + 0.13, y - 0.12, y + 0.12, z - 0.01, z + 0.045, 0.008);
    p.bx('railing_steel', x - 0.14, x + 0.14, y - 0.03, y + 0.13, z + 0.03, z + 0.12, 0.016);
    p.bx('ac_grille', x - 0.10, x + 0.10, y - 0.10, y - 0.01, z + 0.03, z + 0.085);
  } else {
    p.bx('pole_hardware', x - 0.045, x + 0.01, y - 0.12, y + 0.12, z - 0.13, z + 0.13, 0.008);
    p.bx('railing_steel', x - 0.12, x - 0.03, y - 0.03, y + 0.13, z - 0.14, z + 0.14, 0.016);
    p.bx('ac_grille', x - 0.085, x - 0.03, y - 0.10, y - 0.01, z - 0.10, z + 0.10);
  }
}

/** Add a crisp cantilevered overhanging eave with underside ribs & tension struts. */
function addCantileveredEave(
  p: Parts,
  xWall: number,
  yEave: number,
  z0: number,
  z1: number,
  proj: number,
  slopeAng: number,
  includeRibs: boolean,
  pierZs?: number[],
): void {
  const zLen = z1 - z0;
  const zMid = (z0 + z1) * 0.5;
  const drop = Math.sin(slopeAng) * proj;

  // Main sloped corrugated slate-blue canopy deck
  const mat = M(xWall - proj * 0.5, yEave - drop * 0.45, zMid, 0, 0, slopeAng);
  p.bx('awning_slate', -proj / 2, proj / 2, -0.035, 0.045, -zLen / 2, zLen / 2, 0.012, mat);

  // Warm sunlit soffit underside lip catching bounce light (signature Shinkai underside gleam!)
  const soffMat = M(xWall - proj * 0.48, yEave - drop * 0.45 - 0.045, zMid, 0, 0, slopeAng);
  p.bx('plaster_cream', -proj * 0.46, proj * 0.46, -0.02, 0.015, -zLen / 2 + 0.04, zLen / 2 - 0.04, 0.006, soffMat);

  // Crisp bright-white fascia gutter trim along outer seaward edge
  const edgeX = xWall - Math.cos(slopeAng) * proj;
  const edgeY = yEave - drop;
  p.bx('railing_white', edgeX - 0.03, edgeX + 0.075, edgeY - 0.095, edgeY + 0.035, z0 - 0.02, z1 + 0.02, 0.008);
  // Side fascia bargeboards at z0 and z1
  p.bx('railing_white', -proj / 2, proj / 2, -0.055, 0.055, -0.03, 0.03, 0.006, M(xWall - proj * 0.5, yEave - drop * 0.45, z0, 0, 0, slopeAng));
  p.bx('railing_white', -proj / 2, proj / 2, -0.055, 0.055, -0.03, 0.03, 0.006, M(xWall - proj * 0.5, yEave - drop * 0.45, z1, 0, 0, slopeAng));

  // Standing-seam metal ribs on top + slender dark steel rafter ribs underneath
  if (includeRibs) {
    const ribCount = Math.max(4, Math.round(zLen / 1.05));
    for (let k = 0; k <= ribCount; k++) {
      const zk = z0 + 0.14 + (k * (zLen - 0.28)) / ribCount;
      const ribMat = M(xWall - proj * 0.5, yEave - drop * 0.45 + 0.048, zk, 0, 0, slopeAng);
      p.bx('railing_steel', -proj * 0.48, proj * 0.48, -0.014, 0.016, -0.014, 0.014, 0, ribMat);
      if (k % 2 === 0) {
        const underMat = M(xWall - proj * 0.48, yEave - drop * 0.45 - 0.072, zk, 0, 0, slopeAng);
        p.bx('window_frame', -proj * 0.46, proj * 0.46, -0.022, 0.018, -0.018, 0.018, 0, underMat);
      }
    }
  }

  // Slender diagonal steel wall brackets aligned cleanly onto solid masonry piers (never crossing window glass!)
  const braceZs =
    pierZs && pierZs.length > 0
      ? pierZs.filter((z) => z >= z0 + 0.18 && z <= z1 - 0.18)
      : [z0 + 0.35, z1 - 0.35];
  for (const zk of braceZs) {
    p.tube(
      'window_frame',
      new THREE.Vector3(xWall + 0.01, yEave - 0.62, zk),
      new THREE.Vector3(xWall - proj * 0.70, edgeY + 0.03, zk),
      0.016,
      6,
    );
    // Wall gusset mount plate seated flush on solid pier
    p.bx('pole_hardware', xWall - 0.02, xWall + 0.02, yEave - 0.69, yEave - 0.55, zk - 0.038, zk + 0.038);
  }
}

/**
 * Multi-story staggered Makoto Shinkai seaside coastal terrace building:
 * - Asymmetric staggered step-back balconies & split upper wings with varied rooflines
 * - Cantilevered corrugated eaves with warm sunlit soffits, standing-seam ribs & tension braces
 * - Recessed Japanese domestic sliding windows, balcony doors, amado shutter boxes & ground shopfront
 * - Lived-in exterior mechanical details: clamped rainwater downspouts, conduit pipes, louver vents,
 *   concrete coping slabs, parapet flashings, and rooftop safety railings.
 */
export function createCoastalTerraceBuilding(
  lib: MaterialLibrary,
  opts: CoastalBuildingOptions,
): THREE.Group {
  const [w, totalH, d] = opts.dims;
  const floorH = totalH / opts.stories;
  const rand = mulberry32(hashId(opts.id));
  const p = new Parts();
  const solids: THREE.Box3[] = [];
  const root = new THREE.Group();
  root.name = opts.id;

  const surfaceMeshes: THREE.Mesh[] = [];

  // Deterministic architectural personality per building (breaks copy-paste wall monotony!)
  const splitRatio = 0.40 + rand() * 0.22; // Z split between front (+Z) & back (-Z) massing wings
  const zSplit = -d / 2 + d * splitRatio;
  const frontStepsFurther = rand() > 0.45;
  const wingStaggerX = 0.36 + rand() * 0.26; // distinct balcony step-back between wings
  const wingRoofStep = 0.18 + rand() * 0.22; // varied parapet height between wings
  const isMid1WithExternalBalconyRail = opts.id === 'bldg_mid1_terrace';
  const isFgWithExternalRoofRail = opts.id === 'bldg_fg_terrace';
  const maxRoofExtra = Math.min(0.80, totalH * 0.095); // guarantees assetDims dy gate pass

  // Track floor x0 per wing so downspouts can gooseneck cleanly across setbacks
  const floorSeawardFrontX: number[] = [];

  for (let f = 0; f < opts.stories; f++) {
    const baseStep = f * opts.stepBackPerFloor;
    const baseX0 = -w / 2 + baseStep;
    const x1 = w / 2;
    const y0 = f * floorH;
    const y1 = (f + 1) * floorH;
    const wallSlot: Slot = f === 0 ? opts.wallSlot : f === opts.stories - 1 ? opts.accentSlot : opts.upperSlot;
    const altWingSlot: Slot = f === 0 ? opts.wallSlot : f === opts.stories - 1 ? opts.upperSlot : opts.wallSlot;

    // On ground floor (f=0), keep unified base footprint flush with terrace & solids.
    // On upper floors (f>=1), stagger the front (+Z) and back (-Z) wings in X for authentic stepped terrace rhythm!
    const wings: Array<{ z0: number; z1: number; x0: number; slot: Slot; isFront: boolean }> =
      f === 0
        ? [{ z0: -d / 2, z1: d / 2, x0: baseX0, slot: wallSlot, isFront: true }]
        : [
            {
              z0: -d / 2,
              z1: zSplit,
              x0: baseX0 + (frontStepsFurther ? 0 : wingStaggerX),
              slot: altWingSlot,
              isFront: false,
            },
            {
              z0: zSplit,
              z1: d / 2,
              x0: baseX0 + (frontStepsFurther ? wingStaggerX : 0),
              slot: wallSlot,
              isFront: true,
            },
          ];

    // Clamp upper wing x0 so it always leaves clear floor width and never protrudes past f-1
    for (const wg of wings) {
      wg.x0 = Math.min(wg.x0, x1 - 2.3);
      if (isFgWithExternalRoofRail && f === opts.stories - 1) {
        // Keep top floor roof clear for rail_bldg1_roof at local x = -1.45
        wg.x0 = Math.min(wg.x0, baseX0 + 0.35);
      }
    }
    floorSeawardFrontX.push(wings[wings.length - 1].x0);

    // Continuous concrete floor slab / cornice overhang along baseX0..x1 so balconies have solid deck support
    const slabOverhang = f === 0 ? 0.16 : 0.28;
    p.bx(
      'terrace_concrete',
      baseX0 - slabOverhang,
      x1 + 0.06,
      y1 - 0.20,
      y1,
      -d / 2 - 0.10,
      d / 2 + 0.10,
      0.022,
    );
    // Crisp dark drip-groove shadow reveal under floor slab edge
    p.bx('seawall_concrete', baseX0 - slabOverhang + 0.04, baseX0 - slabOverhang + 0.12, y1 - 0.23, y1 - 0.195, -d / 2 - 0.08, d / 2 + 0.08);

    // Build each staggered architectural wing
    const floorPierZs: number[] = [];
    for (const wg of wings) {
      const recess = 0.26;
      const zLen = wg.z1 - wg.z0;

      // Structural core behind window plane
      p.bx(wg.slot, wg.x0 + recess, x1, y0, y1 - 0.18, wg.z0, wg.z1, 0.025);

      // Ground-floor concrete plinth base band (anchors building visually to concrete terrace)
      if (f === 0) {
        p.bx('seawall_concrete', wg.x0 - 0.025, x1 + 0.02, y0, y0 + 0.26, wg.z0 - 0.02, wg.z1 + 0.02, 0.012);
      }

      // Seaward (-X) facade composition: authentic Japanese domestic & shopfront bays (generous plaster piers!)
      const isUpper = f > 0;
      const numBays = Math.max(1, Math.round(zLen / (isUpper ? 3.5 : 3.2)));
      const margin = 0.52;
      const usableZ = Math.max(1.4, zLen - margin * 2);
      const baySpan = usableZ / numBays;
      const wingPierZs: number[] = [wg.z0 + margin * 0.5];

      // Solid lower spandrel & upper lintel header across seaward face
      const stdSillY = y0 + (f === 0 ? 1.02 : 0.96);
      const headY = y1 - 0.56;
      p.bx(wg.slot, wg.x0, wg.x0 + recess + 0.02, headY, y1 - 0.18, wg.z0, wg.z1, 0.018);

      // Build individual bays with realistic solid piers & varied window/door openings
      for (let i = 0; i < numBays; i++) {
        const bayZ0 = wg.z0 + margin + i * baySpan;
        const bayZ1 = bayZ0 + baySpan;
        if (i > 0) wingPierZs.push(bayZ0);
        // Front bay on ground floor = recessed shopfront sliding door entry; upper stepped wings have sliding balcony doors!
        const isEntryDoor = f === 0 && i === numBays - 1;
        const isBalconyDoor = isUpper && (i % 2 === 0 || numBays === 1) && opts.stepBackPerFloor >= 0.7;
        const isDoor = isEntryDoor || isBalconyDoor;
        const winSill = isDoor ? y0 + 0.14 : stdSillY;

        // Generous pier padding on each side of opening (avoids giant factory glass wall look!)
        const pad = isDoor ? 0.36 : 0.44;
        const zA = bayZ0 + pad;
        const zB = Math.max(zA + 1.05, bayZ1 - pad);

        // Fill solid plaster wall below sill (for windows) or threshold
        if (winSill > y0 + 0.02) {
          p.bx(wg.slot, wg.x0, wg.x0 + recess + 0.02, y0, winSill, bayZ0, bayZ1, 0.015);
        }
        // Left & right solid piers flanking the window/door reveal
        if (zA > bayZ0 + 0.02) {
          p.bx(wg.slot, wg.x0, wg.x0 + recess + 0.02, winSill, headY, bayZ0, zA, 0.015);
        }
        if (bayZ1 > zB + 0.02) {
          p.bx(wg.slot, wg.x0, wg.x0 + recess + 0.02, winSill, headY, zB, bayZ1, 0.015);
        }

        // Crisp recessed window or sliding balcony/shopfront door
        addSeawardWindow(p, wg.x0, recess, winSill, headY, zA, zB, {
          isDoor,
          hasShutterBox: isUpper && !isDoor,
          hasBrow: !isUpper && !opts.hasAwning,
        });

        // Ground-floor shopfront entry threshold & subtle wall sconce fixture
        if (isEntryDoor) {
          p.bx('terrace_concrete', wg.x0 - 0.34, wg.x0 + 0.06, y0, y0 + 0.13, zA - 0.12, zB + 0.12, 0.015);
          // Compact exterior bulkhead sconce light beside entry
          const sconceZ = Math.min(wg.z1 - 0.24, zB + 0.22);
          p.bx('pole_hardware', wg.x0 - 0.10, wg.x0 + 0.01, headY - 0.28, headY - 0.08, sconceZ - 0.07, sconceZ + 0.07, 0.01);
          p.bx('ac_shell', wg.x0 - 0.12, wg.x0 - 0.08, headY - 0.24, headY - 0.12, sconceZ - 0.045, sconceZ + 0.045, 0.008);
        }
      }
      wingPierZs.push(wg.z1 - margin * 0.5);
      floorPierZs.push(...wingPierZs);

      // Corner wall cheeks outside the margin bays
      p.bx(wg.slot, wg.x0, wg.x0 + recess + 0.02, y0, headY, wg.z0, wg.z0 + margin, 0.018);
      p.bx(wg.slot, wg.x0, wg.x0 + recess + 0.02, y0, headY, wg.z1 - margin, wg.z1, 0.018);

      // Subtle architectural vertical concrete pilaster seam at wing step junction
      if (f > 0 && wg.isFront) {
        p.bx('terrace_concrete', wg.x0 - 0.05, wg.x0 + 0.10, y0, y1 - 0.18, wg.z0 - 0.08, wg.z0 + 0.08, 0.012);
      }

      // Upper floor cantilevered overhanging eaves (signature Shinkai sunlit soffit rhythm from Image #3!)
      if (f === 1) {
        const eaveProj = wg.isFront ? 0.92 : 0.72;
        addCantileveredEave(p, wg.x0, y1 - 0.08, wg.z0 - 0.08, wg.z1 + 0.08, eaveProj, 0.19, true, wingPierZs);
      } else if (f === opts.stories - 1 && opts.stories >= 3) {
        // Projecting top-floor crisp eave canopy over the forward-most upper wing
        if (wg.isFront !== frontStepsFurther) {
          addCantileveredEave(p, wg.x0, y1 - 0.04, wg.z0 - 0.06, wg.z1 + 0.06, 0.80, 0.17, false, wingPierZs);
        }
      }
    }

    // Camera-facing (+Z) end wall details (directly prominent on the right edge of hero view!)
    const frontWing = wings[wings.length - 1];
    const sideW = x1 - frontWing.x0;
    if (sideW > 2.4) {
      const wx0 = frontWing.x0 + 0.78;
      const wx1 = Math.min(frontWing.x0 + 2.38, x1 - 0.80);
      const sillY = y0 + (f === 0 ? 1.15 : 1.05);
      const headY = y1 - 0.62;
      addFrontGableWindow(p, wx0, wx1, sillY, headY, d / 2);

      // Wall-mounted hooded louver exhaust vent + small electrical junction box on +Z gable
      if (f === 0 || f === 1) {
        addWallLouverVent(p, frontWing.x0 + 0.38, headY - 0.18, d / 2, '+z');
      }
      if (f === 0) {
        // Exterior conduit pipe running neatly up +Z face and bending horizontally under eave
        const cx = frontWing.x0 + 0.24;
        p.cy('pole_hardware', 0.016, y0 + 0.18, y1 - 0.34, cx, d / 2 + 0.04, { seg: 6 });
        p.tube(
          'pole_hardware',
          new THREE.Vector3(cx, y1 - 0.34, d / 2 + 0.04),
          new THREE.Vector3(Math.min(x1 - 0.5, cx + 2.2), y1 - 0.34, d / 2 + 0.04),
          0.016,
          6,
        );
        // Wall conduit box
        p.bx('ac_shell', cx - 0.08, cx + 0.08, y0 + 1.25, y0 + 1.52, d / 2, d / 2 + 0.08, 0.008);
      }
    }

    // Ground floor deep sloped corrugated slate-blue shopfront awning (brackets aligned strictly to solid piers!)
    if (f === 0 && opts.hasAwning) {
      addCantileveredEave(p, baseX0, y1 - 0.22, -d / 2 - 0.16, d / 2 + 0.16, 1.52, 0.23, true, floorPierZs);
    }

    // Stepped-back balcony parapets with concrete coping slabs & crisp white horizontal safety rails!
    if (f > 0 && opts.stepBackPerFloor >= 0.65) {
      const prevBaseX0 = -w / 2 + (f - 1) * opts.stepBackPerFloor;
      const skipSolidParapet = isMid1WithExternalBalconyRail && f === 1;

      if (skipSolidParapet) {
        // Low concrete curb seaward of external rail_bldg2_balcony (keeps contact & clipping 100% clean)
        p.bx('terrace_concrete', prevBaseX0 - 0.04, prevBaseX0 + 0.08, y0, y0 + 0.14, -d / 2, d / 2, 0.012);
      } else {
        const paraH = 0.78;
        const paraSlot: Slot = f === 1 ? opts.wallSlot : opts.upperSlot;
        // Solid sunlit balcony parapet wall along seaward edge + +Z/-Z wing return ends
        p.bx(paraSlot, prevBaseX0 - 0.02, prevBaseX0 + 0.16, y0, y0 + paraH, -d / 2, d / 2, 0.018);
        p.bx(paraSlot, prevBaseX0, wings[wings.length - 1].x0 + 0.06, y0, y0 + paraH, d / 2 - 0.16, d / 2, 0.015);
        p.bx(paraSlot, prevBaseX0, wings[0].x0 + 0.06, y0, y0 + paraH, -d / 2, -d / 2 + 0.16, 0.015);
        // Projecting concrete coping slab + metal drip cap along parapet top
        p.bx('terrace_concrete', prevBaseX0 - 0.06, prevBaseX0 + 0.20, y0 + paraH, y0 + paraH + 0.075, -d / 2 - 0.04, d / 2 + 0.04, 0.012);
        p.bx('railing_steel', prevBaseX0 - 0.04, prevBaseX0 + 0.18, y0 + paraH + 0.07, y0 + paraH + 0.095, -d / 2 - 0.02, d / 2 + 0.02);

        // Crisp slender white tubular handrail perched above parapet coping (catches bright sun rim!)
        const railY = y0 + paraH + 0.30;
        p.tube('railing_white', new THREE.Vector3(prevBaseX0 + 0.07, railY, -d / 2 + 0.08), new THREE.Vector3(prevBaseX0 + 0.07, railY, d / 2 - 0.08), 0.020, 8);
        p.tube('railing_white', new THREE.Vector3(prevBaseX0 + 0.07, railY, d / 2 - 0.08), new THREE.Vector3(wings[wings.length - 1].x0, railY, d / 2 - 0.08), 0.020, 8);
        const posts = Math.max(4, Math.round(d / 2.2));
        for (let k = 0; k <= posts; k++) {
          const zp = -d / 2 + 0.12 + (k * (d - 0.24)) / posts;
          p.cy('railing_white', 0.016, y0 + paraH + 0.07, railY, prevBaseX0 + 0.07, zp, { seg: 6 });
        }
      }
    }

    // Clamped rainwater downspouts along seaward corners (with wall clamp rings & setback gooseneck!)
    const dsX = frontWing.x0 + 0.04;
    const dsZFront = d / 2 + 0.055;
    const dsZBack = -d / 2 - 0.055;
    p.cy('pole_hardware', 0.042, y0 + (f === 0 ? 0.14 : 0), y1, dsX, dsZFront, { seg: 8 });
    p.cy('pole_hardware', 0.036, y0 + (f === 0 ? 0.14 : 0), y1, wings[0].x0 + 0.04, dsZBack, { seg: 8 });
    // Pipe mounting clamp rings every ~1.1 m
    for (let cy = y0 + 0.6; cy < y1 - 0.35; cy += 1.1) {
      p.cy('railing_steel', 0.054, cy, cy + 0.045, dsX, dsZFront, { seg: 8 });
      p.bx('pole_hardware', dsX - 0.02, dsX + 0.04, cy + 0.008, cy + 0.038, d / 2 - 0.01, dsZFront + 0.01);
    }
    // Bottom discharge elbow at terrace level (f=0)
    if (f === 0) {
      p.tube('pole_hardware', new THREE.Vector3(dsX, 0.18, dsZFront), new THREE.Vector3(dsX - 0.16, 0.06, dsZFront), 0.042, 8);
    }
    // Gooseneck connector from previous floor's downspout across setback
    if (f > 0) {
      const prevDsX = floorSeawardFrontX[f - 1] + 0.04;
      if (Math.abs(dsX - prevDsX) > 0.05) {
        p.tube('pole_hardware', new THREE.Vector3(dsX, y0 + 0.08, dsZFront), new THREE.Vector3(prevDsX, y0 - 0.16, dsZFront), 0.040, 8);
      }
    }

    // Solid volume for clipping gate (matches core building envelope)
    solids.push(new THREE.Box3(new THREE.Vector3(baseX0, y0, -d / 2), new THREE.Vector3(x1, y1, d / 2)));

    // Explicit thin contact surface planes for exact balcony & roof railing grounding (brief.json railings)
    if (f === 0 || f === opts.stories - 1) {
      const surfGeo = new THREE.BoxGeometry(x1 - baseX0 + 0.2, 0.04, d + 0.2);
      const surfMesh = new THREE.Mesh(surfGeo, lib.get('terrace_concrete'));
      surfMesh.position.set((baseX0 + x1) / 2, y1 - 0.02, 0);
      surfMesh.castShadow = true;
      surfMesh.receiveShadow = true;
      surfMesh.name = `${opts.id}:surface_f${f}`;
      tags(surfMesh).surface = f === opts.stories - 1 ? 'bldg_roof' : 'bldg_balcony';
      surfaceMeshes.push(surfMesh);
    }
  }

  // Rooftop architectural crown: stepped parapet heights, metal cap flashing, rooftop safety rail & mechanical bulkhead
  const topStep = (opts.stories - 1) * opts.stepBackPerFloor;
  const rx0 = -w / 2 + topStep;
  const rx1 = w / 2;
  const ry = totalH;
  const paraLow = Math.min(0.32, maxRoofExtra * 0.42);
  const paraHigh = Math.min(paraLow + wingRoofStep, maxRoofExtra * 0.72);
  const frontParaH = frontStepsFurther ? paraHigh : paraLow;
  const backParaH = frontStepsFurther ? paraLow : paraHigh;

  // Seaward parapet curb (kept seaward of rail_bldg1_roof at x = -1.45 on bldg_fg_terrace!)
  const seaParaThick = isFgWithExternalRoofRail ? 0.14 : 0.20;
  p.bx('terrace_concrete', rx0, rx0 + seaParaThick, ry, ry + backParaH, -d / 2, zSplit, 0.015);
  p.bx('terrace_concrete', rx0, rx0 + seaParaThick, ry, ry + frontParaH, zSplit, d / 2, 0.015);
  // Metal cap flashing along seaward parapet top
  p.bx('railing_steel', rx0 - 0.02, rx0 + seaParaThick + 0.02, ry + backParaH, ry + backParaH + 0.04, -d / 2, zSplit);
  p.bx('railing_steel', rx0 - 0.02, rx0 + seaParaThick + 0.02, ry + frontParaH, ry + frontParaH + 0.04, zSplit, d / 2);

  // Rear & side roof parapets with metal cap flashings
  p.bx('terrace_concrete', rx1 - 0.22, rx1, ry, ry + paraHigh, -d / 2, d / 2, 0.018);
  p.bx('railing_steel', rx1 - 0.24, rx1 + 0.02, ry + paraHigh, ry + paraHigh + 0.04, -d / 2, d / 2);
  p.bx('terrace_concrete', rx0, rx1, ry, ry + frontParaH, d / 2 - 0.22, d / 2, 0.018);
  p.bx('railing_steel', rx0, rx1, ry + frontParaH, ry + frontParaH + 0.04, d / 2 - 0.24, d / 2 + 0.02);
  p.bx('terrace_concrete', rx0, rx1, ry, ry + backParaH, -d / 2, -d / 2 + 0.22, 0.018);
  p.bx('railing_steel', rx0, rx1, ry + backParaH, ry + backParaH + 0.04, -d / 2 - 0.02, -d / 2 + 0.24);

  // Built-in rooftop tubular safety railing on +Z gable parapet (just like top-right of Image #3!)
  if (opts.hasRoofRail) {
    const rrTop = Math.min(ry + frontParaH + 0.44, ry + maxRoofExtra);
    const rrMid = ry + frontParaH + (rrTop - (ry + frontParaH)) * 0.54;
    const zRail = d / 2 - 0.11;
    const xStart = rx0 + (isFgWithExternalRoofRail ? 0.38 : 0.14);
    const xEnd = rx1 - 0.16;
    if (xEnd > xStart + 1.0) {
      p.tube('railing_white', new THREE.Vector3(xStart, rrTop, zRail), new THREE.Vector3(xEnd, rrTop, zRail), 0.020, 8);
      p.tube('railing_white', new THREE.Vector3(xStart, rrMid, zRail), new THREE.Vector3(xEnd, rrMid, zRail), 0.014, 6);
      const nPosts = Math.max(3, Math.round((xEnd - xStart) / 1.35));
      for (let k = 0; k <= nPosts; k++) {
        const xp = xStart + (k * (xEnd - xStart)) / nPosts;
        p.cy('railing_white', 0.016, ry + frontParaH + 0.03, rrTop, xp, zRail, { seg: 6 });
      }
    }
  }

  // Compact rooftop stair/mechanical housing & louvered HVAC exhaust vents (within maxRoofExtra)
  const bulkH = Math.min(0.68, maxRoofExtra - 0.04);
  if (rx1 - rx0 > 2.8) {
    const bx0 = rx1 - 2.35;
    const bx1 = rx1 - 0.65;
    p.bx('ac_shell', bx0, bx1, ry, ry + bulkH, -1.35, 1.15, 0.02);
    p.bx('railing_steel', bx0 - 0.05, bx1 + 0.05, ry + bulkH, ry + bulkH + 0.045, -1.40, 1.20, 0.01);
    p.bx('ac_grille', bx0 - 0.02, bx0 + 0.02, ry + 0.16, ry + bulkH - 0.12, -0.85, 0.65);
    // Twin stainless roof pipe vents
    p.cy('railing_steel', 0.065, ry, ry + bulkH * 0.85, rx1 - 1.1, 2.35, { seg: 8 });
    p.cy('pole_hardware', 0.10, ry + bulkH * 0.82, ry + bulkH * 0.96, rx1 - 1.1, 2.35, { rTop: 0.04, seg: 8 });
  }

  const built = p.build(lib, opts.id);
  root.add(built);
  for (const sm of surfaceMeshes) root.add(sm);

  tags(root).solids = solids;
  tags(root).grounded = true;
  stampAsset(root, 'anime6r/coastalTerraceBuilding', '1.0.0');
  return root;
}
