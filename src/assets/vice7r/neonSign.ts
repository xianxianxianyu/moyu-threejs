import * as THREE from 'three/webgpu';
import { Parts, M, bendPolyline, tubeAlong, DEG, LightAnchor } from './kit';
import type { Slot } from './materials';

export const NEON_SIGN_VERSION = '2.0.0';

type Stroke = [number, number][];

function arc(cx: number, cy: number, rx: number, ry: number, a0: number, a1: number): Stroke {
  const n = Math.max(6, Math.ceil(Math.abs(a1 - a0) / 12));
  const out: Stroke = [];
  for (let i = 0; i <= n; i++) {
    const a = (a0 + ((a1 - a0) * i) / n) * DEG;
    out.push([cx + rx * Math.cos(a), cy + ry * Math.sin(a)]);
  }
  return out;
}

/** Single-stroke bent-tube glyphs in a unit cell (x 0..w, y 0..1). */
const GLYPHS: Record<string, { w: number; strokes: Stroke[] }> = {
  A: { w: 0.85, strokes: [[[0, 0], [0.425, 1], [0.85, 0]], [[0.19, 0.42], [0.66, 0.42]]] },
  B: { w: 0.75, strokes: [[[0, 0], [0, 1], [0.42, 1], ...arc(0.42, 0.76, 0.26, 0.24, 90, -90), [0, 0.52]], [[0, 0.52], [0.45, 0.52], ...arc(0.45, 0.26, 0.3, 0.26, 90, -90), [0, 0]]] },
  C: { w: 0.8, strokes: [arc(0.45, 0.5, 0.45, 0.5, 48, 312)] },
  D: { w: 0.8, strokes: [[[0, 0], [0, 1], [0.32, 1], ...arc(0.32, 0.5, 0.48, 0.5, 90, -90), [0, 0]]] },
  E: { w: 0.7, strokes: [[[0.7, 1], [0, 1], [0, 0], [0.7, 0]], [[0, 0.52], [0.55, 0.52]]] },
  H: { w: 0.78, strokes: [[[0, 0], [0, 1]], [[0.78, 0], [0.78, 1]], [[0, 0.52], [0.78, 0.52]]] },
  I: { w: 0.12, strokes: [[[0.06, 0], [0.06, 1]]] },
  L: { w: 0.66, strokes: [[[0, 1], [0, 0], [0.66, 0]]] },
  M: { w: 0.95, strokes: [[[0, 0], [0, 1], [0.475, 0.38], [0.95, 1], [0.95, 0]]] },
  N: { w: 0.8, strokes: [[[0, 0], [0, 1], [0.8, 0], [0.8, 1]]] },
  O: { w: 0.85, strokes: [arc(0.425, 0.5, 0.425, 0.5, 90, 450)] },
  R: { w: 0.78, strokes: [[[0, 0], [0, 1], [0.44, 1], ...arc(0.44, 0.75, 0.3, 0.25, 90, -90), [0, 0.5]], [[0.34, 0.5], [0.78, 0]]] },
  S: { w: 0.74, strokes: [[...arc(0.37, 0.75, 0.35, 0.25, 15, 270), ...arc(0.37, 0.25, 0.37, 0.25, 90, -165)]] },
  T: { w: 0.8, strokes: [[[0, 1], [0.8, 1]], [[0.4, 1], [0.4, 0]]] },
};

export interface NeonTextOpts { height: number; tube: number; tracking?: number }

/**
 * Bent-tube neon text in its own plane (x right, y up, glyph baseline at y = 0, normal +z).
 * Returns the laid-out width. `vertical` stacks glyphs top-down instead, centred on x = 0.
 */
export function neonText(p: Parts, slot: Slot, text: string, m: THREE.Matrix4, o: NeonTextOpts, vertical = false): number {
  const h = o.height;
  const track = o.tracking ?? 0.22 * h;
  let x = 0, y = 0;
  const pitch = h * 1.25;
  for (const ch of text) {
    if (ch === ' ') { if (vertical) y -= pitch * 0.5; else x += h * 0.45; continue; }
    const g = GLYPHS[ch];
    if (!g) throw new Error(`neonText: no glyph for '${ch}'`);
    const ox = vertical ? -g.w * h * 0.5 : x;
    const oy = vertical ? y - h : 0;
    for (const s of g.strokes) {
      const pts = s.map(([u, v]) => new THREE.Vector3(ox + u * h, oy + v * h, 0));
      const closed = ch === 'O';
      p.geo(slot, tubeAlong(closed ? pts.slice(0, -1) : bendPolyline(pts, h * 0.08), o.tube, 8, closed), m);
    }
    if (vertical) y -= pitch; else x += g.w * h + track;
  }
  return vertical ? -y : x - track;
}

/** Height of a vertical stack (matches neonText vertical layout). */
export function verticalStackHeight(text: string, h: number): number {
  let y = 0;
  for (const ch of text) y += ch === ' ' ? h * 1.25 * 0.5 : h * 1.25;
  return y - h * 0.25;
}

function outlineLoop(p: Parts, slot: Slot, x0: number, x1: number, y0: number, y1: number, z: number, tube: number) {
  const pts = [new THREE.Vector3(x0, y0, z), new THREE.Vector3(x1, y0, z), new THREE.Vector3(x1, y1, z), new THREE.Vector3(x0, y1, z)];
  const closedPts = bendPolyline([...pts, pts[0], pts[1]], 0.12).slice(1, -1);
  p.geo(slot, tubeAlong(closedPts, tube, 8, true));
}

export interface PylonParams { text: string; y0: number; topY: number; neon: Slot; flute: Slot; projection?: number; thickness?: number }

/**
 * Vertical fluted blade pylon, mounted on a facade plane x = 0 (local), protruding +x.
 * Letters read top-down on both faces; stepped deco crown tops out exactly at topY.
 */
export function buildPylon(pa: PylonParams): { parts: Parts; solids: THREE.Box3[]; lights: LightAnchor[]; box: THREE.Box3 } {
  const p = new Parts();
  const proj = pa.projection ?? 1.7, t = (pa.thickness ?? 0.66) / 2;
  const crownH = 0.95;
  const bladeTop = pa.topY - crownH;
  // blade body + fluted nose
  p.bx('sign_panel', 0, proj - 0.42, pa.y0, bladeTop, -t, t, 0.05);
  p.bx('sign_panel', proj - 0.5, proj - 0.3, pa.y0 + 0.1, bladeTop, -t * 0.82, t * 0.82, 0.03);
  for (const z of [-0.2, 0, 0.2]) p.cy('sign_panel', 0.12, pa.y0 + 0.15, bladeTop - 0.05, proj - 0.24, z, { seg: 16 });
  for (const z of [-0.2, 0, 0.2]) p.cy(pa.flute, 0.026, pa.y0 + 0.3, bladeTop - 0.2, proj - 0.1, z, { seg: 8 });
  // base collar where the blade leaves the canopy
  p.bx('trim_white', -0.05, proj - 0.2, pa.y0 - 0.12, pa.y0 + 0.18, -t - 0.06, t + 0.06, 0.05);
  // stepped crown
  const c1 = bladeTop, c2 = c1 + 0.32, c3 = c2 + 0.26, c4 = c3 + 0.2;
  p.bx('trim_white', -0.05, proj + 0.05, c1, c2, -t - 0.1, t + 0.1, 0.06);
  p.bx('trim_white', 0, proj - 0.35, c2, c3, -t + 0.02, t - 0.02, 0.05);
  p.bx('trim_white', 0, proj - 0.75, c3, c4, -t + 0.1, t - 0.1, 0.04);
  p.cy('chrome', 0.03, c4, pa.topY - 0.1, (proj - 0.75) / 2, 0, { seg: 8 });
  p.geo('neon_pink', new THREE.SphereGeometry(0.1, 16, 12), M((proj - 0.75) / 2, pa.topY - 0.1, 0));
  // pink outline loops on both faces + crown edge
  for (const s of [-1, 1]) outlineLoop(p, pa.neon, 0.12, proj - 0.62, pa.y0 + 0.35, bladeTop - 0.12, s * (t + 0.04), 0.024);
  // letters, both faces; south face (+z) reads with +x to the right, north face mirrored
  const h = 0.7;
  const stack = verticalStackHeight(pa.text, h);
  const top = bladeTop - 0.3;
  if (top - stack < pa.y0 + 0.3) throw new Error(`pylon '${pa.text}' does not fit (${stack.toFixed(2)} m stack)`);
  const cx = (proj - 0.5) / 2;
  neonText(p, pa.neon, pa.text, M(cx, top, t + 0.07), { height: h, tube: 0.032 }, true);
  neonText(p, pa.neon, pa.text, M(cx, top, -t - 0.07, 0, Math.PI, 0), { height: h, tube: 0.032 }, true);
  // tube standoffs (2 per glyph per face) + transformer boxes and conduit on the blade root
  let gy = top;
  for (const ch of pa.text) {
    if (ch === ' ') { gy -= h * 0.625; continue; }
    for (const s of [-1, 1]) for (const yy of [gy - 0.08, gy - h + 0.08]) p.geo('chrome', new THREE.CylinderGeometry(0.007, 0.007, 0.07, 6).rotateX(Math.PI / 2), M(cx, yy, s * (t + 0.035)));
    gy -= h * 1.25;
  }
  for (const y of [pa.y0 + 1.2, pa.y0 + 5.0, pa.y0 + 8.4]) {
    p.bx('pole_paint', 0.02, 0.32, y, y + 0.42, -t - 0.2, -t, 0.02);
    p.bx('iron', 0.08, 0.26, y + 0.36, y + 0.4, -t - 0.21, -t - 0.2);
  }
  p.cy('pole_paint', 0.022, pa.y0 + 0.2, bladeTop - 0.3, 0.06, -t - 0.06, { seg: 8 });
  const box = new THREE.Box3(new THREE.Vector3(0, pa.y0 - 0.12, -t - 0.12), new THREE.Vector3(proj + 0.05, pa.topY, t + 0.12));
  const lights: LightAnchor[] = [
    { kind: 'neonPink', pos: [proj + 0.4, pa.y0 + stack * 0.3, 1.0] },
    { kind: 'neonPink', pos: [proj + 0.4, pa.y0 + stack * 0.8, 1.0] },
  ];
  // solid starts above the canopy letters the collar rests on; `box` keeps the full visual extent
  const solid = box.clone();
  solid.min.y = pa.y0 + 0.7;
  return { parts: p, solids: [solid], lights, box };
}

export interface CanopyParams { text: string; neon: Slot; width: number; project: number; y?: number; trim: Slot; accent: Slot }

/** Streamline canopy with rounded front corners, hung on chrome tie rods, standing neon letters on its front edge. */
export function buildCanopy(c: CanopyParams): { parts: Parts; solids: THREE.Box3[]; lights: LightAnchor[] } {
  const p = new Parts();
  const y = c.y ?? 3.55, th = 0.3, w2 = c.width / 2, r = Math.min(0.9, c.project * 0.4);
  const shape = new THREE.Shape();
  shape.moveTo(0, -w2);
  shape.lineTo(c.project - r, -w2);
  shape.absarc(c.project - r, -w2 + r, r, -Math.PI / 2, 0, false);
  shape.lineTo(c.project, w2 - r);
  shape.absarc(c.project - r, w2 - r, r, 0, Math.PI / 2, false);
  shape.lineTo(0, w2);
  shape.closePath();
  const slab = new THREE.ExtrudeGeometry(shape, { depth: th, bevelEnabled: true, bevelThickness: 0.03, bevelSize: 0.03, bevelSegments: 2, curveSegments: 10 });
  // shape lies in x/y; rotate -90 deg about x so shape-y -> world -z (shape is z-symmetric) and extrusion -> +y
  p.geo(c.trim, slab, M(0, y, 0, -Math.PI / 2, 0, 0));
  const edge: THREE.Vector3[] = [];
  const pts = shape.getPoints(10);
  for (const q of pts) if (q.x > 0.05) edge.push(new THREE.Vector3(q.x + 0.05, y + 0.06, q.y));
  p.geo(c.neon, tubeAlong(edge, 0.025, 8));
  const band: THREE.Vector3[] = edge.map((v) => new THREE.Vector3(v.x - 0.01, y + th * 0.62, v.z));
  p.geo(c.accent, tubeAlong(band, 0.05, 6));
  // soffit downlights
  const n = Math.max(3, Math.round(c.width / 1.4));
  for (let i = 0; i < n; i++) {
    const z = -w2 + 0.7 + (i * (c.width - 1.4)) / (n - 1);
    p.geo('emit_interior', new THREE.CylinderGeometry(0.09, 0.09, 0.02, 16), M(c.project * 0.55, y - 0.02, z));
  }
  // tie rods to the facade
  for (const s of [-1, 1]) {
    const a = new THREE.Vector3(c.project - 0.35, y + th, s * (w2 - 0.45));
    const b = new THREE.Vector3(0.05, y + th + 1.6, s * (w2 - 0.3));
    p.geo('chrome', tubeAlong([a, b], 0.025, 6));
    p.geo('chrome', new THREE.SphereGeometry(0.06, 10, 8), M(b.x + 0.02, b.y, b.z));
  }
  // standing letters on a raceway along the front edge, facing +x
  const h = 0.62;
  const raceX = c.project - 0.32;
  const widthText = measureText(c.text, h);
  p.bx('car_trim', raceX - 0.05, raceX + 0.05, y + th, y + th + 0.08, -widthText / 2 - 0.15, widthText / 2 + 0.15, 0.02);
  neonText(p, c.neon, c.text, M(raceX, y + th + 0.1, widthText / 2, 0, Math.PI / 2, 0), { height: h, tube: 0.03 });
  const solids = [new THREE.Box3(new THREE.Vector3(0, y - 0.05, -w2), new THREE.Vector3(c.project + 0.05, y + th + 0.8, w2))];
  const lights: LightAnchor[] = [
    { kind: c.neon === 'neon_mint' ? 'neonMint' : c.neon === 'neon_pink' ? 'neonPink' : 'neonCyan', pos: [c.project + 0.6, y + 0.9, 0] },
    { kind: 'interior', pos: [c.project * 0.5, y - 0.4, 0] },
  ];
  return { parts: p, solids, lights };
}

export function measureText(text: string, h: number, tracking = 0.22 * h): number {
  let x = 0;
  for (const ch of text) x += ch === ' ' ? h * 0.45 : GLYPHS[ch].w * h + tracking;
  return x - tracking;
}

export interface BladeParams { text: string; neon: Slot; y0: number; trim: Slot; letterH?: number }

/** Small vertical blade sign (neighbouring hotels). */
export function buildBlade(b: BladeParams): { parts: Parts; solids: THREE.Box3[]; lights: LightAnchor[]; top: number } {
  const p = new Parts();
  const h = b.letterH ?? 0.5, t = 0.22, proj = 1.05;
  const stack = verticalStackHeight(b.text, h);
  const y1 = b.y0 + stack + 0.7;
  p.bx('sign_panel', 0, proj, b.y0, y1, -t, t, 0.06);
  p.bx(b.trim, -0.03, proj + 0.1, y1, y1 + 0.18, -t - 0.06, t + 0.06, 0.05);
  p.bx(b.trim, 0, proj - 0.3, y1 + 0.18, y1 + 0.38, -t + 0.03, t - 0.03, 0.04);
  p.bx(b.trim, -0.03, proj + 0.1, b.y0 - 0.16, b.y0, -t - 0.06, t + 0.06, 0.05);
  for (const s of [-1, 1]) {
    outlineLoop(p, b.neon, 0.1, proj - 0.1, b.y0 + 0.12, y1 - 0.12, s * (t + 0.035), 0.02);
    neonText(p, b.neon, b.text, M(proj / 2, y1 - 0.32, s * (t + 0.06), 0, s > 0 ? 0 : Math.PI, 0), { height: h, tube: 0.026 }, true);
  }
  const solids = [new THREE.Box3(new THREE.Vector3(0, b.y0 - 0.16, -t - 0.1), new THREE.Vector3(proj + 0.1, y1 + 0.38, t + 0.1))];
  const kind = b.neon === 'neon_mint' ? 'neonMint' : b.neon === 'neon_pink' ? 'neonPink' : 'neonCyan';
  return { parts: p, solids, lights: [{ kind, pos: [proj + 0.6, (b.y0 + y1) / 2, 0.6] }], top: y1 + 0.38 };
}

/** Standing parapet letters facing +x (letters centred on z = 0, baseline at y). */
export function buildParapetLetters(text: string, neon: Slot, y: number, h: number): { parts: Parts; solids: THREE.Box3[]; lights: LightAnchor[] } {
  const p = new Parts();
  const w = measureText(text, h);
  p.bx('car_trim', -0.35, -0.2, y, y + 0.1, -w / 2 - 0.2, w / 2 + 0.2, 0.02);
  for (const z of [-w / 2, 0, w / 2]) p.bx('iron', -0.32, -0.28, y + 0.1, y + h + 0.1, z - 0.02, z + 0.02);
  neonText(p, neon, text, M(-0.22, y + 0.12, w / 2, 0, Math.PI / 2, 0), { height: h, tube: 0.04 });
  const solids = [new THREE.Box3(new THREE.Vector3(-0.4, y, -w / 2 - 0.2), new THREE.Vector3(-0.1, y + h + 0.2, w / 2 + 0.2))];
  const kind = neon === 'neon_mint' ? 'neonMint' : neon === 'neon_pink' ? 'neonPink' : 'neonCyan';
  return { parts: p, solids, lights: [{ kind, pos: [1.2, y + h * 0.5, 0] }] };
}
