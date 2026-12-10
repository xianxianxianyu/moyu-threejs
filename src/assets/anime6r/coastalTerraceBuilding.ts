import * as THREE from 'three/webgpu';
import { Parts, M, stampAsset, tags } from './kit';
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

/**
 * Multi-story stepped seaside concrete/plaster coastal building (Shinkai archetype):
 * recessed dark-blue windows with frames & sills, sloped blue-slate shopfront awning,
 * cantilevered balconies, vertical exterior pipes, roof parapets & stair bulkhead.
 */
export function createCoastalTerraceBuilding(
  lib: MaterialLibrary,
  opts: CoastalBuildingOptions,
): THREE.Group {
  const [w, totalH, d] = opts.dims;
  const floorH = totalH / opts.stories;
  const p = new Parts();
  const solids: THREE.Box3[] = [];
  const root = new THREE.Group();
  root.name = opts.id;

  const surfaceMeshes: THREE.Mesh[] = [];

  for (let f = 0; f < opts.stories; f++) {
    const step = f * opts.stepBackPerFloor;
    const x0 = -w / 2 + step;
    const x1 = w / 2;
    const y0 = f * floorH;
    const y1 = (f + 1) * floorH;
    const wallSlot: Slot = f === 0 ? opts.wallSlot : f === opts.stories - 1 ? opts.accentSlot : opts.upperSlot;

    // Main structural core (recessed slightly at window bays on -X seaward face)
    const recess = 0.28;
    p.bx(wallSlot, x0 + recess, x1, y0, y1 - 0.18, -d / 2, d / 2, 0.03);

    // Concrete floor slab / cornice overhang with beveled drip edge
    const overhang = f === 0 ? 0.18 : 0.34;
    p.bx('terrace_concrete', x0 - overhang, x1 + 0.08, y1 - 0.22, y1, -d / 2 - 0.12, d / 2 + 0.12, 0.025);

    // Seaward facade piers & spandrels creating genuine 0.28 m deep window recesses
    const numBays = Math.max(2, Math.round(d / 3.4));
    const baySpan = (d - 0.8) / numBays;
    // Lower spandrel & upper header beam along -X face
    const sillY = y0 + (f === 0 ? 0.85 : 0.95);
    const headY = y1 - 0.52;
    p.bx(wallSlot, x0, x0 + recess + 0.02, y0, sillY, -d / 2, d / 2, 0.02);
    p.bx(wallSlot, x0, x0 + recess + 0.02, headY, y1 - 0.20, -d / 2, d / 2, 0.02);

    // Corner & inter-bay piers on -X face
    for (let i = 0; i <= numBays; i++) {
      const zPier = -d / 2 + 0.4 + i * baySpan;
      const pw = i === 0 || i === numBays ? 0.45 : 0.32;
      p.bx(wallSlot, x0, x0 + recess + 0.02, sillY, headY, zPier - pw / 2, zPier + pw / 2, 0.02);
    }

    // Recessed dark-blue windows with crisp metal frames, sills, and center mullions
    for (let i = 0; i < numBays; i++) {
      const zA = -d / 2 + 0.4 + i * baySpan + 0.22;
      const zB = -d / 2 + 0.4 + (i + 1) * baySpan - 0.22;
      const zMid = (zA + zB) / 2;
      // Window sill ledge
      p.bx('terrace_concrete', x0 - 0.08, x0 + recess + 0.02, sillY - 0.06, sillY + 0.03, zA - 0.06, zB + 0.06, 0.01);
      // Outer window frame
      p.bx('window_frame', x0 + 0.10, x0 + recess + 0.02, sillY, sillY + 0.07, zA, zB);
      p.bx('window_frame', x0 + 0.10, x0 + recess + 0.02, headY - 0.07, headY, zA, zB);
      p.bx('window_frame', x0 + 0.10, x0 + recess + 0.02, sillY, headY, zA, zA + 0.07);
      p.bx('window_frame', x0 + 0.10, x0 + recess + 0.02, sillY, headY, zB - 0.07, zB);
      // Center vertical mullion & transom bar
      p.bx('window_frame', x0 + 0.13, x0 + recess + 0.01, sillY, headY, zMid - 0.035, zMid + 0.035);
      p.bx('window_frame', x0 + 0.13, x0 + recess + 0.01, (sillY + headY) * 0.5 + 0.25, (sillY + headY) * 0.5 + 0.31, zA, zB);
      // Recessed dark-blue anime glass pane
      p.bx('window_glass', x0 + recess - 0.06, x0 + recess, sillY + 0.05, headY - 0.05, zA + 0.05, zB - 0.05);
    }

    // Camera-facing (+Z) side windows (gives crisp depth on the shadowed front wall just like Image #3!)
    const sideW = x1 - x0;
    if (sideW > 2.6) {
      const wx0 = x0 + 0.85;
      const wx1 = Math.min(x0 + 2.65, x1 - 0.75);
      const wxMid = (wx0 + wx1) / 2;
      p.bx('window_frame', wx0, wx1, sillY, sillY + 0.07, d / 2 - 0.02, d / 2 + 0.06);
      p.bx('window_frame', wx0, wx1, headY - 0.07, headY, d / 2 - 0.02, d / 2 + 0.06);
      p.bx('window_frame', wx0, wx0 + 0.07, sillY, headY, d / 2 - 0.02, d / 2 + 0.06);
      p.bx('window_frame', wx1 - 0.07, wx1, sillY, headY, d / 2 - 0.02, d / 2 + 0.06);
      p.bx('window_frame', wxMid - 0.035, wxMid + 0.035, sillY, headY, d / 2 - 0.01, d / 2 + 0.05);
      p.bx('window_glass', wx0 + 0.06, wx1 - 0.06, sillY + 0.06, headY - 0.06, d / 2 - 0.04, d / 2 + 0.02);
      p.bx('terrace_concrete', wx0 - 0.08, wx1 + 0.08, sillY - 0.07, sillY + 0.01, d / 2, d / 2 + 0.14, 0.015);
    }

    // Ground floor sloped blue-slate shopfront awning overhang (signature Image #3 element!)
    if (f === 0 && opts.hasAwning) {
      const awnDepth = 1.45;
      const awnY = y1 - 0.28;
      const slopeAng = 0.24; // slopes gently downward seaward (-X)
      const awnMat = M(x0 - awnDepth * 0.48, awnY - 0.12, 0, 0, 0, slopeAng);
      p.bx('awning_slate', -awnDepth / 2, awnDepth / 2, -0.05, 0.05, -d / 2 - 0.18, d / 2 + 0.18, 0.015, awnMat);
      // Front fascia trim lip & rain gutter along seaward edge of awning
      p.bx('railing_white', x0 - awnDepth + 0.04, x0 - awnDepth + 0.12, awnY - 0.34, awnY - 0.20, -d / 2 - 0.20, d / 2 + 0.20, 0.01);
      // Diagonal metal awning brackets underneath
      for (let k = 0; k < 4; k++) {
        const zk = -d / 2 + 0.9 + (k * (d - 1.8)) / 3;
        p.tube(
          'window_frame',
          new THREE.Vector3(x0, awnY - 0.78, zk),
          new THREE.Vector3(x0 - awnDepth * 0.72, awnY - 0.25, zk),
          0.025,
          6,
        );
      }
    }

    // Exterior vertical rainwater downspouts & utility conduit pipes on corners
    p.cy('pole_hardware', 0.045, y0, y1, x0 + 0.04, d / 2 + 0.05, { seg: 8 });
    p.cy('pole_hardware', 0.038, y0, y1, x0 + 0.04, -d / 2 - 0.05, { seg: 8 });

    // Upper balcony parapet lip (low concrete curb along stepped-back terraces)
    if (f > 0 && opts.stepBackPerFloor >= 0.7) {
      const prevX0 = -w / 2 + (f - 1) * opts.stepBackPerFloor;
      p.bx('terrace_concrete', prevX0 - 0.04, prevX0 + 0.14, y0, y0 + 0.22, -d / 2, d / 2, 0.015);
    }

    // Solid volume for clipping gate
    solids.push(new THREE.Box3(new THREE.Vector3(x0, y0, -d / 2), new THREE.Vector3(x1, y1, d / 2)));

    // Explicit invisible/thin contact surface planes for exact balcony & roof railing grounding
    if (f === 0 || f === opts.stories - 1) {
      const surfGeo = new THREE.BoxGeometry(x1 - x0 + 0.2, 0.04, d + 0.2);
      const surfMesh = new THREE.Mesh(surfGeo, lib.get('terrace_concrete'));
      surfMesh.position.set((x0 + x1) / 2, y1 - 0.02, 0);
      surfMesh.castShadow = true;
      surfMesh.receiveShadow = true;
      surfMesh.name = `${opts.id}:surface_f${f}`;
      tags(surfMesh).surface = f === opts.stories - 1 ? 'bldg_roof' : 'bldg_balcony';
      surfaceMeshes.push(surfMesh);
    }
  }

  // Rooftop architectural detail: crisp low parapet rim & compact HVAC vent housings (within realDims height tolerance)
  const topStep = (opts.stories - 1) * opts.stepBackPerFloor;
  const rx0 = -w / 2 + topStep;
  const rx1 = w / 2;
  const ry = totalH;
  p.bx('terrace_concrete', rx0, rx0 + 0.22, ry, ry + 0.28, -d / 2, d / 2, 0.02);
  p.bx('terrace_concrete', rx1 - 0.22, rx1, ry, ry + 0.28, -d / 2, d / 2, 0.02);
  p.bx('terrace_concrete', rx0, rx1, ry, ry + 0.28, d / 2 - 0.22, d / 2, 0.02);
  p.bx('terrace_concrete', rx0, rx1, ry, ry + 0.28, -d / 2, -d / 2 + 0.22, 0.02);
  p.bx('ac_shell', rx1 - 2.2, rx1 - 0.8, ry, ry + 0.36, -1.2, 1.2, 0.02);

  const built = p.build(lib, opts.id);
  root.add(built);
  for (const sm of surfaceMeshes) root.add(sm);

  tags(root).solids = solids;
  tags(root).grounded = true;
  stampAsset(root, 'anime6r/coastalTerraceBuilding', '1.0.0');
  return root;
}
