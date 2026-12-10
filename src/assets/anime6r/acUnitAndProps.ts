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

function addAcCondenser(p: Parts, cx: number, cz: number): void {
  // Rubber/steel mounting blocks flush at y = 0
  p.bx('pole_hardware', cx - 0.36, cx - 0.24, 0.0, 0.07, cz - 0.18, cz + 0.18, 0.008);
  p.bx('pole_hardware', cx + 0.24, cx + 0.36, 0.0, 0.07, cz - 0.18, cz + 0.18, 0.008);
  // Main painted sheet-metal condenser box
  p.bx('ac_shell', cx - 0.42, cx + 0.42, 0.07, 0.86, cz - 0.20, cz + 0.20, 0.025);
  // Top weather-cap lid
  p.bx('ac_shell', cx - 0.43, cx + 0.43, 0.84, 0.89, cz - 0.21, cz + 0.21, 0.012);
  // Recessed dark fan shroud + circular grille on +Z face
  const fanX = cx - 0.12;
  const fanY = 0.48;
  p.cy('ac_grille', 0.25, cz + 0.18, cz + 0.215, 0, 0, {
    seg: 18,
    m: M(fanX, fanY, 0, Math.PI / 2, 0, 0),
  });
  // Horizontal fan guard bars across the shroud
  for (let bar = -2; bar <= 2; bar++) {
    const by = fanY + bar * 0.085;
    p.bx('ac_shell', fanX - 0.24, fanX + 0.24, by - 0.009, by + 0.009, cz + 0.205, cz + 0.222);
  }
  // Right-side louvered service panel & brand badge
  for (let lv = 0; lv < 5; lv++) {
    const ly = 0.22 + lv * 0.09;
    p.bx('ac_grille', cx + 0.18, cx + 0.36, ly, ly + 0.032, cz + 0.195, cz + 0.215);
  }
  p.bx('window_frame', cx + 0.19, cx + 0.35, 0.70, 0.76, cz + 0.198, cz + 0.215);
  // Side insulated copper refrigerant pipes curving down to terrace
  p.cy('pole_hardware', 0.024, 0.02, 0.56, cx + 0.45, cz - 0.05, { seg: 8 });
  p.cy('pole_hardware', 0.018, 0.02, 0.48, cx + 0.46, cz + 0.04, { seg: 8 });
}

/**
 * Everyday Shinkai exterior architectural props:
 * outdoor AC condenser units with fan grilles & louvers, industrial metal terrace stairs,
 * and coastal electrical meter boxes with conduit pipes.
 */
export function createAcUnitAndProps(lib: MaterialLibrary, opts: AcPropOptions): THREE.Group {
  const root = new THREE.Group();
  root.name = opts.id;
  root.position.set(opts.pos[0], opts.pos[1], opts.pos[2]);
  root.rotation.y = opts.rotY;

  const p = new Parts();
  let solid: THREE.Box3;

  if (opts.kind === 'acPair') {
    addAcCondenser(p, -0.46, 0);
    addAcCondenser(p, 0.46, 0);
    solid = new THREE.Box3(new THREE.Vector3(-0.92, 0, -0.23), new THREE.Vector3(0.92, 0.90, 0.23));
  } else if (opts.kind === 'acSingle') {
    addAcCondenser(p, 0, 0);
    solid = new THREE.Box3(new THREE.Vector3(-0.46, 0, -0.23), new THREE.Vector3(0.46, 0.90, 0.23));
  } else if (opts.kind === 'metalSteps') {
    // Crisp steel access stairs with side stringers, treads, and handrail
    const steps = 4;
    const stepH = 0.22;
    const stepD = 0.30;
    const w = 1.05;
    for (let i = 0; i < steps; i++) {
      const y = (i + 1) * stepH;
      const z = -0.6 + i * stepD;
      p.bx('pole_hardware', -w / 2, w / 2, y - 0.035, y, z, z + stepD + 0.02, 0.008);
      // Support risers/legs down to terrace at corners
      if (i === 0 || i === steps - 1) {
        p.cy('pole_hardware', 0.025, 0, y, -w / 2 + 0.04, z + stepD * 0.5, { seg: 8 });
        p.cy('pole_hardware', 0.025, 0, y, w / 2 - 0.04, z + stepD * 0.5, { seg: 8 });
      }
    }
    // Sloped side stringers & white tubular handrail
    for (const sx of [-w / 2 + 0.02, w / 2 - 0.02]) {
      p.tube('pole_hardware', new THREE.Vector3(sx, 0.04, -0.62), new THREE.Vector3(sx, steps * stepH, 0.62), 0.035, 8);
      p.tube('railing_white', new THREE.Vector3(sx, 0.92, -0.60), new THREE.Vector3(sx, steps * stepH + 0.88, 0.60), 0.022, 8);
      p.cy('railing_white', 0.018, 0.0, 0.92, sx, -0.60, { seg: 8 });
      p.cy('railing_white', 0.018, steps * stepH, steps * stepH + 0.88, sx, 0.60, { seg: 8 });
    }
    solid = new THREE.Box3(new THREE.Vector3(-0.56, 0, -0.65), new THREE.Vector3(0.56, 1.80, 0.65));
  } else {
    // Exterior utility electric meter box on concrete plinth with conduit risers
    p.bx('seawall_concrete', -0.36, 0.36, 0.0, 0.14, -0.18, 0.18, 0.015);
    p.bx('ac_shell', -0.32, 0.32, 0.14, 0.98, -0.15, 0.15, 0.02);
    p.bx('window_glass', -0.18, 0.18, 0.64, 0.84, 0.14, 0.165);
    p.bx('pole_hardware', -0.24, 0.24, 0.24, 0.56, 0.145, 0.162, 0.006);
    p.cy('pole_hardware', 0.022, 0.98, 2.25, -0.18, 0, { seg: 8 });
    p.cy('pole_hardware', 0.018, 0.98, 2.25, 0.18, 0, { seg: 8 });
    solid = new THREE.Box3(new THREE.Vector3(-0.36, 0, -0.18), new THREE.Vector3(0.36, 1.0, 0.18));
  }

  const built = p.build(lib, opts.id);
  root.add(built);

  tags(root).grounded = true;
  tags(root).solids = [solid];
  stampAsset(root, 'anime6r/acUnitAndProps', '1.0.0');
  return root;
}
