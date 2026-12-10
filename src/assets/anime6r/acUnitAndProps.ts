import * as THREE from 'three/webgpu';
import { Parts, M, stampAsset, tags } from './kit';
import type { MaterialLibrary } from './materials';

export type AcPropKind = 'acPair' | 'acSingle' | 'metalSteps' | 'utilityBox';

export interface AcPropOptions {
  id: string;
  kind: AcPropKind;
  pos: [number, number, number];
  rotY: number;
}

/** Add a smooth segmented curve tube through a list of 3D points. */
function addPipeCurve(
  p: Parts,
  slot: Parameters<Parts['tube']>[0],
  pts: THREE.Vector3[],
  radius: number,
  seg = 7,
): void {
  for (let i = 0; i < pts.length - 1; i++) {
    p.tube(slot, pts[i], pts[i + 1], radius, seg);
  }
}

/**
 * Detailed Makoto Shinkai outdoor AC condenser unit:
 * - Rubber vibration blocks + galvanized L-bracket feet flush at y = 0
 * - Beveled sheet-metal cabinet with recessed front panel seam & side intake louvers
 * - Recessed circular fan shroud with 3 angled fan blades behind a concentric ring + radial spoke grille
 * - Side service valve cover + insulated white copper refrigerant pipe bundle & dark drain hose
 *   curving smoothly back into a grounded trunking duct (zero floating pipe ends).
 */
function addAcCondenser(p: Parts, cx: number, cz: number, heightScale = 1.0): void {
  const h = 0.80 * heightScale;
  const baseY = 0.08;
  const topY = baseY + h;

  // Rubber anti-vibration mounting blocks flush at y = 0.0
  for (const fx of [cx - 0.30, cx + 0.30]) {
    p.bx('pole_hardware', fx - 0.065, fx + 0.065, 0.0, 0.055, cz - 0.19, cz + 0.19, 0.008);
    // Galvanized steel L-bracket foot channel on top of rubber block
    p.bx('railing_steel', fx - 0.055, fx + 0.055, 0.052, baseY + 0.01, cz - 0.17, cz + 0.17, 0.006);
  }

  // Main painted sheet-metal condenser cabinet
  p.bx('ac_shell', cx - 0.41, cx + 0.41, baseY, topY, cz - 0.19, cz + 0.19, 0.022);
  // Crisp overhanging beveled top weather-cap lid
  p.bx('ac_shell', cx - 0.425, cx + 0.425, topY - 0.025, topY + 0.032, cz - 0.205, cz + 0.205, 0.012);
  // Subtle recessed dark seam line separating fan front panel & right service bay
  p.bx('pole_hardware', cx + 0.145, cx + 0.156, baseY + 0.03, topY - 0.03, cz + 0.185, cz + 0.196);

  // Recessed dark circular fan cavity + beveled fan ring shroud on +Z face
  const fanX = cx - 0.125;
  const fanY = baseY + h * 0.52;
  const fanR = 0.245;
  // Dark recessed fan well
  p.cy('ac_grille', fanR, cz + 0.175, cz + 0.198, 0, 0, {
    seg: 20,
    m: M(fanX, fanY, 0, Math.PI / 2, 0, 0),
  });
  // Central motor hub + 3 angled dark fan blades inside the recessed cavity
  p.cy('pole_hardware', 0.058, cz + 0.185, cz + 0.206, 0, 0, {
    seg: 10,
    m: M(fanX, fanY, 0, Math.PI / 2, 0, 0),
  });
  for (let b = 0; b < 3; b++) {
    const ang = (b * Math.PI * 2) / 3 + 0.35;
    const bx = fanX + Math.cos(ang) * 0.12;
    const by = fanY + Math.sin(ang) * 0.12;
    p.bx(
      'pole_hardware',
      -0.095,
      0.095,
      -0.042,
      0.042,
      -0.008,
      0.008,
      0.004,
      M(bx, by, cz + 0.198, 0.22, 0, ang),
    );
  }

  // Crisp concentric circular protective wire fan grille + 4 slim radial spokes
  const ringRadii = [0.09, 0.165, 0.238];
  const ringSegs = 14;
  for (const rr of ringRadii) {
    for (let s = 0; s < ringSegs; s++) {
      const a0 = (s / ringSegs) * Math.PI * 2;
      const a1 = ((s + 1) / ringSegs) * Math.PI * 2;
      p.tube(
        'railing_white',
        new THREE.Vector3(fanX + Math.cos(a0) * rr, fanY + Math.sin(a0) * rr, cz + 0.214),
        new THREE.Vector3(fanX + Math.cos(a1) * rr, fanY + Math.sin(a1) * rr, cz + 0.214),
        0.006,
        4,
      );
    }
  }
  for (let sp = 0; sp < 4; sp++) {
    const ang = (sp * Math.PI) / 4;
    const dx = Math.cos(ang) * (fanR + 0.006);
    const dy = Math.sin(ang) * (fanR + 0.006);
    p.tube(
      'railing_white',
      new THREE.Vector3(fanX - dx, fanY - dy, cz + 0.216),
      new THREE.Vector3(fanX + dx, fanY + dy, cz + 0.216),
      0.007,
      4,
    );
  }

  // Right-side crisp louvered vent slots, nameplate badge & recessed carry handle
  for (let lv = 0; lv < 6; lv++) {
    const ly = baseY + 0.11 + lv * 0.072;
    p.bx('ac_grille', cx + 0.19, cx + 0.36, ly, ly + 0.022, cz + 0.186, cz + 0.204);
  }
  p.bx('window_frame', cx + 0.20, cx + 0.35, topY - 0.15, topY - 0.095, cz + 0.188, cz + 0.204);

  // Left-side heat-exchanger intake louver fins (visible from oblique closeup angles!)
  for (let lv = 0; lv < 7; lv++) {
    const ly = baseY + 0.12 + lv * 0.082;
    p.bx('ac_grille', cx - 0.422, cx - 0.402, ly, ly + 0.028, cz - 0.13, cz + 0.13);
  }

  // Right-side refrigerant service valve cover + insulated white copper pipe bundle curving cleanly down to y=0 trunking
  const vx = cx + 0.41;
  p.bx('pole_hardware', vx - 0.01, vx + 0.055, baseY + 0.06, baseY + 0.28, cz - 0.07, cz + 0.07, 0.008);

  // Insulated white refrigerant suction & liquid pipes (curving neatly out, down, and rearward along terrace)
  addPipeCurve(
    p,
    'railing_white',
    [
      new THREE.Vector3(vx + 0.04, baseY + 0.22, cz - 0.02),
      new THREE.Vector3(vx + 0.09, baseY + 0.20, cz - 0.05),
      new THREE.Vector3(vx + 0.10, baseY + 0.08, cz - 0.11),
      new THREE.Vector3(vx + 0.08, 0.032, cz - 0.18),
      new THREE.Vector3(cx + 0.28, 0.032, cz - 0.21),
    ],
    0.021,
    6,
  );
  addPipeCurve(
    p,
    'railing_white',
    [
      new THREE.Vector3(vx + 0.04, baseY + 0.15, cz + 0.025),
      new THREE.Vector3(vx + 0.085, baseY + 0.13, cz - 0.01),
      new THREE.Vector3(vx + 0.09, baseY + 0.05, cz - 0.08),
      new THREE.Vector3(vx + 0.06, 0.024, cz - 0.16),
      new THREE.Vector3(cx + 0.26, 0.024, cz - 0.20),
    ],
    0.015,
    6,
  );
  // Thin dark corrugated condensate drain hose tucking neatly onto terrace slab
  addPipeCurve(
    p,
    'pole_hardware',
    [
      new THREE.Vector3(vx + 0.03, baseY + 0.09, cz + 0.04),
      new THREE.Vector3(vx + 0.07, 0.045, cz + 0.02),
      new THREE.Vector3(vx + 0.06, 0.016, cz - 0.06),
      new THREE.Vector3(vx - 0.04, 0.016, cz - 0.15),
    ],
    0.011,
    5,
  );
}

/**
 * Everyday Makoto Shinkai exterior architectural micro-props:
 * - Outdoor AC condenser units (single & paired) with 3-blade fans, concentric wire grilles,
 *   side louvers, rubber vibration feet & curved insulated white copper refrigerant pipe bundles
 * - Crisp Japanese exterior steel access stairs with channel stringers, ribbed treads,
 *   bolted base anchor plates & continuous tubular white handrails with elbow returns
 * - Coastal exterior electrical meter cabinet with sloped rain hood, recessed glass meter dial,
 *   louver vents & clamped twin conduit risers.
 */
export function createAcUnitAndProps(lib: MaterialLibrary, opts: AcPropOptions): THREE.Group {
  const root = new THREE.Group();
  root.name = opts.id;
  root.position.set(opts.pos[0], opts.pos[1], opts.pos[2]);
  root.rotation.y = opts.rotY;

  const p = new Parts();
  let solid: THREE.Box3;

  if (opts.kind === 'acPair') {
    addAcCondenser(p, -0.47, 0, 1.0);
    addAcCondenser(p, 0.45, 0, 0.94); // subtle realistic unit height variation between paired condensers!
    // Shared rear terrace pipe trunking channel seated cleanly at y = 0.0
    p.bx('railing_white', -0.42, 0.56, 0.0, 0.065, -0.225, -0.175, 0.008);
    solid = new THREE.Box3(new THREE.Vector3(-0.92, 0, -0.23), new THREE.Vector3(0.92, 0.92, 0.23));
  } else if (opts.kind === 'acSingle') {
    addAcCondenser(p, 0, 0, 1.0);
    solid = new THREE.Box3(new THREE.Vector3(-0.46, 0, -0.23), new THREE.Vector3(0.46, 0.92, 0.23));
  } else if (opts.kind === 'metalSteps') {
    // Crisp Japanese exterior steel access staircase with bolted plates, channel stringers,
    // ribbed treads with bright nosing, and continuous tubular white handrail + mid-rail!
    const steps = 4;
    const stepH = 0.21;
    const stepD = 0.29;
    const w = 1.06;
    const zStart = -0.58;
    const zEnd = zStart + steps * stepD;
    const topH = steps * stepH;

    // Grounded bolted floor anchor plates at y = 0.0
    for (const sx of [-w / 2 + 0.03, w / 2 - 0.03]) {
      p.bx('pole_hardware', sx - 0.065, sx + 0.065, 0.0, 0.022, zStart - 0.06, zStart + 0.08, 0.004);
      p.bx('pole_hardware', sx - 0.065, sx + 0.065, 0.0, 0.022, zEnd - 0.14, zEnd + 0.04, 0.004);
      // Rear vertical steel support legs + horizontal tie bar
      p.cy('pole_hardware', 0.024, 0.02, topH - 0.02, sx, zEnd - 0.05, { seg: 8 });
    }
    p.tube(
      'pole_hardware',
      new THREE.Vector3(-w / 2 + 0.03, topH * 0.48, zEnd - 0.05),
      new THREE.Vector3(w / 2 - 0.03, topH * 0.48, zEnd - 0.05),
      0.016,
      6,
    );

    // Individual treads with crisp anti-slip rib lines & bright steel front nosing trim
    for (let i = 0; i < steps; i++) {
      const y = (i + 1) * stepH;
      const z0 = zStart + i * stepD;
      const z1 = z0 + stepD + 0.015;
      p.bx('pole_hardware', -w / 2 + 0.04, w / 2 - 0.04, y - 0.036, y, z0, z1, 0.006);
      // Crisp bright metallic nosing edge along front of each tread
      p.bx('railing_steel', -w / 2 + 0.04, w / 2 - 0.04, y - 0.018, y + 0.004, z0 - 0.006, z0 + 0.032, 0.004);
      // Subtle anti-slip tread ribs
      for (let r = 1; r <= 3; r++) {
        const zr = z0 + 0.055 + r * 0.055;
        p.bx('railing_steel', -w / 2 + 0.09, w / 2 - 0.09, y - 0.004, y + 0.005, zr, zr + 0.012);
      }
    }

    // Sloped C-channel steel stringers (terminating cleanly on top of bolted plates, never below y = 0!)
    // + continuous white tubular handrails with parallel mid-rails & curved ends
    const strZ0 = zStart + 0.04;
    const strZ1 = zEnd - 0.04;
    const strY0 = 0.085;
    const strY1 = topH - 0.04;
    for (const sx of [-w / 2 + 0.025, w / 2 - 0.025]) {
      const strAng = Math.atan2(strY1 - strY0, strZ1 - strZ0);
      const strLen = Math.hypot(strY1 - strY0, strZ1 - strZ0);
      const strMat = M(sx, (strY0 + strY1) * 0.5, (strZ0 + strZ1) * 0.5, -strAng, 0, 0);
      p.bx('pole_hardware', -0.024, 0.024, -0.055, 0.055, -strLen / 2, strLen / 2, 0.005, strMat);
      // Short vertical steel starter foot connecting lower stringer cleanly onto floor anchor plate
      p.bx('pole_hardware', sx - 0.026, sx + 0.026, 0.018, strY0 + 0.03, zStart - 0.02, zStart + 0.08, 0.004);

      // 3 clean stanchion posts (bottom, middle, top) anchored onto stringer/floor
      const postPts: Array<[number, number, number]> = [
        [zStart + 0.02, 0.02, 0.90],
        [(zStart + zEnd) * 0.5, topH * 0.5, topH * 0.5 + 0.88],
        [zEnd - 0.04, topH - 0.02, topH + 0.86],
      ];
      for (const [pz, yBot, yTop] of postPts) {
        p.cy('railing_white', 0.018, yBot, yTop, sx, pz, { seg: 8 });
        p.cy('pole_hardware', 0.032, yBot, yBot + 0.028, sx, pz, { seg: 8 });
      }

      // Continuous top handrail + smooth bottom/top curved return stubs
      const topA = new THREE.Vector3(sx, 0.90, zStart + 0.02);
      const topB = new THREE.Vector3(sx, topH + 0.86, zEnd - 0.04);
      p.tube('railing_white', topA, topB, 0.022, 8);
      // Curved horizontal top return & bottom return
      p.tube('railing_white', topA, new THREE.Vector3(sx, 0.87, zStart - 0.08), 0.022, 8);
      p.tube('railing_white', topB, new THREE.Vector3(sx, topH + 0.86, zEnd + 0.06), 0.022, 8);

      // Parallel slender mid-rail catching crisp afternoon rim highlights
      p.tube(
        'railing_white',
        new THREE.Vector3(sx, 0.52, zStart + 0.02),
        new THREE.Vector3(sx, topH + 0.48, zEnd - 0.04),
        0.014,
        6,
      );
    }
    solid = new THREE.Box3(new THREE.Vector3(-0.56, 0, -0.65), new THREE.Vector3(0.56, 1.80, 0.65));
  } else {
    // Coastal exterior electrical meter cabinet on concrete plinth with sloped rain hood,
    // recessed glass meter dial, breaker louver vents & clamped twin conduit risers
    p.bx('seawall_concrete', -0.36, 0.36, 0.0, 0.14, -0.18, 0.18, 0.015);
    // Main weatherproof cabinet body
    p.bx('ac_shell', -0.31, 0.31, 0.14, 0.96, -0.145, 0.145, 0.018);
    // Sloped galvanized rain-hood cap overhang
    p.bx('railing_steel', -0.34, 0.34, -0.022, 0.024, -0.175, 0.185, 0.008, M(0, 0.975, 0.01, 0.14, 0, 0));
    // Front door panel recess + latch handle
    p.bx('pole_hardware', -0.27, 0.27, 0.19, 0.91, 0.142, 0.150);
    p.bx('ac_shell', -0.26, 0.26, 0.20, 0.90, 0.145, 0.158, 0.006);
    p.bx('railing_steel', 0.19, 0.225, 0.48, 0.60, 0.158, 0.182, 0.005);
    // Recessed glass viewing window + visible internal electric meter dial drum
    p.bx('window_frame', -0.17, 0.17, 0.64, 0.85, 0.150, 0.172);
    p.bx('window_glass', -0.145, 0.145, 0.665, 0.825, 0.148, 0.168);
    p.cy('ac_shell', 0.055, 0.142, 0.156, 0, 0, { seg: 12, m: M(0, 0.745, 0, Math.PI / 2, 0, 0) });
    // Lower breaker louver slots
    for (let lv = 0; lv < 4; lv++) {
      const ly = 0.26 + lv * 0.065;
      p.bx('ac_grille', -0.20, 0.14, ly, ly + 0.022, 0.154, 0.168);
    }
    // Twin vertical conduit risers with horizontal wall clamp straps & 90° weatherhead bends toward wall (-Z)
    for (const [cx, cr] of [
      [-0.17, 0.022],
      [0.17, 0.017],
    ] as const) {
      p.cy('pole_hardware', cr, 0.97, 2.15, cx, -0.02, { seg: 8 });
      // Collar gland at cabinet top
      p.cy('railing_steel', cr + 0.012, 0.96, 1.03, cx, -0.02, { seg: 8 });
      // Curved 90° bend back toward building facade (-Z)
      addPipeCurve(
        p,
        'pole_hardware',
        [
          new THREE.Vector3(cx, 2.14, -0.02),
          new THREE.Vector3(cx, 2.22, -0.06),
          new THREE.Vector3(cx, 2.25, -0.15),
        ],
        cr,
        6,
      );
    }
    // Horizontal strut clamp bar uniting the twin conduits
    p.bx('railing_steel', -0.22, 0.22, 1.54, 1.58, -0.05, 0.01, 0.004);
    solid = new THREE.Box3(new THREE.Vector3(-0.36, 0, -0.18), new THREE.Vector3(0.36, 1.0, 0.18));
  }

  const built = p.build(lib, opts.id);
  root.add(built);

  tags(root).grounded = true;
  tags(root).solids = [solid];
  stampAsset(root, 'anime6r/acUnitAndProps', '1.0.0');
  return root;
}
