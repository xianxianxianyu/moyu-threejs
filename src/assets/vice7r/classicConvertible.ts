import * as THREE from 'three/webgpu';
import { Parts, M, tags, stampAsset, tubeAlong, DEG, LightAnchor } from './kit';
import { MaterialLibrary, Slot } from './materials';

export const CAR_VERSION = '2.0.0';

/** `parkingLights`: parked with tail lamps + amber side markers glowing (no headlamp beams). */
export interface CarParams { id: string; variant: 'convertible' | 'coupe'; paint: Slot; lightsOn: boolean; parkingLights?: boolean }

const WHEEL_R = 0.33, WHEELBASE_HALF = 1.36, TRACK_HALF = 0.76, ARCH_R = 0.42, SILL = 0.24;

/** Side profile (x forward, y up). `cockpit` drops the top between cowl and rear deck to the tub floor. */
function profile(cockpit: boolean): THREE.Shape {
  const s = new THREE.Shape();
  const archA = Math.asin((SILL - WHEEL_R) / ARCH_R); // below-centre angle where arch meets sill
  s.moveTo(-2.22, SILL);
  s.lineTo(-WHEELBASE_HALF - ARCH_R * Math.cos(archA), SILL);
  s.absarc(-WHEELBASE_HALF, WHEEL_R, ARCH_R, Math.PI - archA, archA, true);
  s.lineTo(WHEELBASE_HALF - ARCH_R * Math.cos(archA), SILL);
  s.absarc(WHEELBASE_HALF, WHEEL_R, ARCH_R, Math.PI - archA, archA, true);
  s.lineTo(2.22, SILL);
  s.lineTo(2.29, 0.32);
  s.lineTo(2.31, 0.56);
  s.quadraticCurveTo(2.3, 0.66, 2.2, 0.69);
  s.lineTo(0.62, 0.81);
  if (cockpit) {
    s.lineTo(0.58, 0.62);
    s.lineTo(-1.08, 0.62);
    s.lineTo(-1.12, 0.84);
  } else {
    s.lineTo(-1.12, 0.84);
  }
  s.lineTo(-2.14, 0.865);
  s.quadraticCurveTo(-2.29, 0.86, -2.3, 0.78);
  s.lineTo(-2.31, 0.5);
  s.lineTo(-2.27, 0.3);
  s.closePath();
  return s;
}

function extrudeAcross(shape: THREE.Shape, z0: number, z1: number, bevel: number): THREE.BufferGeometry {
  const g = new THREE.ExtrudeGeometry(shape, { depth: z1 - z0 - 2 * bevel, bevelEnabled: bevel > 0, bevelThickness: bevel, bevelSize: bevel * 0.8, bevelSegments: 3, curveSegments: 18 });
  g.translate(0, 0, z0 + bevel);
  return g;
}

/** 1980s Miami classic: wedge convertible (top down, tan cockpit) or Testarossa-style strake coupe. Local: +x forward, origin at ground centre. */
export function buildClassicCar(cp: CarParams, lib: MaterialLibrary): THREE.Group {
  const p = new Parts();
  const paint = cp.paint;
  const sideIn = 0.74, sideOut = 0.92;
  // body: two bevelled side panels + centre tub (cockpit cut on the convertible)
  p.geo(paint, extrudeAcross(profile(false), sideIn, sideOut, 0.05));
  p.geo(paint, extrudeAcross(profile(false), -sideOut, -sideIn, 0.05));
  p.geo(paint, extrudeAcross(profile(cp.variant === 'convertible'), -sideIn - 0.02, sideIn + 0.02, 0));
  // chrome beltline + door seams
  for (const s of [-1, 1]) {
    p.geo('chrome', tubeAlong([new THREE.Vector3(2.05, 0.705, s * 0.925), new THREE.Vector3(0.62, 0.822, s * 0.925), new THREE.Vector3(-2.1, 0.86, s * 0.925)], 0.01, 6));
    for (const x of [0.48, -0.95]) p.bx('car_trim', x - 0.006, x + 0.006, 0.3, 0.8, s * 0.921 - 0.004, s * 0.921 + 0.004);
    p.bx('chrome', 0.05, 0.2, 0.68, 0.7, s * 0.93 - 0.01, s * 0.93 + 0.01, 0.005);
  }
  if (cp.variant === 'coupe') {
    for (const s of [-1, 1]) for (let k = 0; k < 5; k++) {
      const y = 0.42 + k * 0.065;
      p.bx('car_trim', -1.0 + k * 0.03, 0.35, y, y + 0.022, s * 0.935 - 0.02, s * 0.935 + 0.02, 0.008);
    }
  }
  // bumpers, grille, lights
  const head: Slot = cp.lightsOn ? 'headlight' : 'chrome';
  const tail: Slot = cp.lightsOn || cp.parkingLights ? 'taillight' : 'taillight_off';
  // amber side markers on all four fender corners
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) p.bx(cp.lightsOn || cp.parkingLights ? 'neon_amber' : 'taillight_off', sx * 2.0 - 0.07, sx * 2.0 + 0.07, 0.52, 0.56, sz * 0.925 - 0.006, sz * 0.925 + 0.006, 0.004);
  // convertible: chrome blade bumpers with rubber strips; coupe: body-colour-black 80s urethane bumpers
  const bumper: 'chrome' | 'car_trim' = cp.variant === 'convertible' ? 'chrome' : 'car_trim';
  p.bx(bumper, 2.2, 2.36, 0.28, 0.44, -0.86, 0.86, 0.05);
  p.bx(bumper, -2.36, -2.2, 0.28, 0.44, -0.86, 0.86, 0.05);
  for (const x of [2.365, -2.365]) p.bx('rubber', x - 0.012, x + 0.012, 0.33, 0.39, -0.7, 0.7, 0.008);
  p.bx('chrome', 2.33, 2.37, 0.355, 0.375, -0.8, 0.8, 0.008);
  p.bx('chrome', -2.37, -2.33, 0.355, 0.375, -0.8, 0.8, 0.008);
  p.bx('car_trim', 2.27, 2.33, 0.47, 0.6, -0.4, 0.4, 0.01);
  for (let k = 0; k <= 8; k++) p.bx('chrome', 2.325, 2.34, 0.48, 0.59, -0.38 + k * 0.095 - 0.008, -0.38 + k * 0.095 + 0.008);
  p.bx('chrome', 2.325, 2.345, 0.585, 0.6, -0.41, 0.41, 0.005);
  for (const s of [-1, 1]) p.bx('car_glass', 2.333, 2.343, 0.47, 0.61, s * 0.43, s * 0.82, 0.004); // headlamp lens covers
  for (const s of [-1, 1]) {
    p.bx(head, 2.28, 2.33, 0.48, 0.6, s * 0.44 - 0.0, s * 0.44 + s * 0.17, 0.015);
    p.bx(head, 2.28, 2.33, 0.48, 0.6, s * 0.64, s * 0.64 + s * 0.17, 0.015);
    p.bx('neon_amber', 2.27, 2.31, 0.4, 0.45, s * 0.66, s * 0.66 + s * 0.16, 0.01);
  }
  p.bx(tail, -2.34, -2.29, 0.56, 0.71, -0.86, 0.86, 0.02);
  p.bx('car_trim', -2.345, -2.335, 0.6, 0.67, -0.35, 0.35);
  p.bx('trim_white', -2.39, -2.37, 0.47, 0.62, -0.17, 0.17, 0.01);
  // wheels: lathe tyre + turbine chrome rim
  const tyreProfile: THREE.Vector2[] = [];
  const tw = 0.11, rIn = 0.21;
  for (let i = 0; i <= 8; i++) { const a = -Math.PI / 2 + (i / 8) * Math.PI; tyreProfile.push(new THREE.Vector2(WHEEL_R - 0.05 + 0.05 * Math.cos(a), tw * Math.sin(a))); }
  tyreProfile.unshift(new THREE.Vector2(rIn, -tw));
  tyreProfile.push(new THREE.Vector2(rIn, tw));
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    const wm = M(sx * WHEELBASE_HALF, WHEEL_R, sz * TRACK_HALF, Math.PI / 2, 0, 0);
    p.geo('rubber', new THREE.LatheGeometry(tyreProfile, 28), wm);
    p.geo('chrome', new THREE.CylinderGeometry(rIn + 0.005, rIn + 0.005, 0.16, 28), wm);
    const face = M(sx * WHEELBASE_HALF, WHEEL_R, sz * (TRACK_HALF + 0.085), Math.PI / 2, 0, 0);
    p.geo('car_trim', new THREE.CylinderGeometry(0.15, 0.15, 0.012, 24), face);
    for (let k = 0; k < 10; k++) {
      const a = (k / 10) * Math.PI * 2;
      p.bx('chrome', -0.012, 0.012, -0.008, 0.008, 0.05, 0.17, 0, face.clone().multiply(M(0, 0, 0, 0, a, 0)));
    }
    p.geo('chrome', new THREE.CylinderGeometry(0.05, 0.05, 0.03, 16), face);
  }
  // mirrors
  for (const s of [-1, 1]) {
    p.bx('chrome', 0.5, 0.56, 0.82, 0.9, s * 0.86, s * 0.9, 0.01);
    p.bx('car_trim', 0.46, 0.6, 0.88, 0.97, s * 0.87, s * 0.95, 0.03);
  }
  const lights: LightAnchor[] = [];
  if (cp.variant === 'convertible') {
    // raked windshield with chrome frame
    const a = 42 * DEG, len = 0.6;
    const wm = M(0.42, 0.81 + (Math.cos(a) * len) / 2, 0, 0, 0, a);
    p.bx('car_glass', -0.006, 0.006, -len / 2, len / 2, -0.7, 0.7, 0, wm);
    const tip = new THREE.Vector3(0.62 - Math.sin(a) * len, 0.81 + Math.cos(a) * len, 0);
    for (const s of [-1, 1]) p.geo('chrome', tubeAlong([new THREE.Vector3(0.62, 0.81, s * 0.71), new THREE.Vector3(tip.x, tip.y, s * 0.71)], 0.018, 6));
    p.geo('chrome', tubeAlong([new THREE.Vector3(tip.x, tip.y, -0.71), new THREE.Vector3(tip.x, tip.y, 0.71)], 0.018, 6));
    // cockpit: dash, wheel, bucket seats, folded top
    p.bx('car_trim', 0.3, 0.62, 0.62, 0.84, -0.72, 0.72, 0.04);
    p.geo('car_trim', new THREE.TorusGeometry(0.18, 0.018, 8, 28), M(0.22, 0.92, -0.38, 0, Math.PI / 2, 0).multiply(M(0, 0, 0, -25 * DEG)));
    p.cy('car_trim', 0.025, 0.8, 0.92, 0.3, -0.38, { seg: 8 });
    // gauge cluster: chrome bezels + amber-lit dials facing the driver
    for (const dz of [-0.13, 0, 0.13]) {
      p.geo('chrome', new THREE.TorusGeometry(0.05, 0.008, 6, 20), M(0.305, 0.79, -0.38 + dz, 0, Math.PI / 2, 0));
      p.geo('neon_amber', new THREE.CircleGeometry(0.045, 20), M(0.299, 0.79, -0.38 + dz, 0, -Math.PI / 2, 0));
    }
    p.bx('wood_bar', 0.3, 0.32, 0.7, 0.74, -0.15, 0.65, 0.005); // burl dash strip
    for (const z of [-0.38, 0.38]) {
      p.bx('car_interior', -0.85, -0.25, 0.62, 0.8, z - 0.25, z + 0.25, 0.07);
      p.bx('car_interior', -0.07, 0.07, -0.3, 0.28, -0.24, 0.24, 0.06, M(-0.92, 0.98, z, 0, 0, 14 * DEG));
      p.bx('car_interior', -0.06, 0.06, -0.09, 0.09, -0.14, 0.14, 0.05, M(-0.98, 1.21, z, 0, 0, 14 * DEG));
    }
    p.bx('interior_dark', -1.1, 0.3, 0.62, 0.64, -0.72, 0.72);
    p.bx('car_trim', -1.4, -1.06, 0.84, 0.98, -0.66, 0.66, 0.06);
  } else {
    // greenhouse: glass cabin + roof panel + B pillars
    const cab = new THREE.Shape();
    cab.moveTo(0.62, 0.8); cab.lineTo(-0.02, 1.25); cab.lineTo(-0.95, 1.25); cab.lineTo(-1.62, 0.86); cab.closePath();
    p.geo('car_glass', extrudeAcross(cab, -0.7, 0.7, 0.02));
    const roof = new THREE.Shape();
    roof.moveTo(0.05, 1.235); roof.lineTo(-0.02, 1.3); roof.lineTo(-0.95, 1.3); roof.lineTo(-1.02, 1.235); roof.closePath();
    p.geo(paint, extrudeAcross(roof, -0.71, 0.71, 0.02));
    for (const s of [-1, 1]) {
      p.geo(paint, tubeAlong([new THREE.Vector3(0.62, 0.81, s * 0.71), new THREE.Vector3(-0.02, 1.26, s * 0.71)], 0.03, 6));
      p.geo(paint, tubeAlong([new THREE.Vector3(-1.62, 0.86, s * 0.71), new THREE.Vector3(-0.95, 1.26, s * 0.71)], 0.06, 6));
    }
    if (cp.lightsOn) {
      lights.push({ kind: 'headlight', pos: [2.45, 0.55, 0.55], dir: [1, -0.06, 0] }, { kind: 'headlight', pos: [2.45, 0.55, -0.55], dir: [1, -0.06, 0] });
      lights.push({ kind: 'taillight', pos: [-2.55, 0.64, 0] });
    }
  }
  const group = p.build(lib, cp.id);
  const meta = stampAsset(group, 'classicConvertible', CAR_VERSION);
  const t = tags(group);
  t.grounded = true;
  t.solids = [new THREE.Box3(new THREE.Vector3(-2.37, 0, -0.93), new THREE.Vector3(2.37, meta.realDims.y, 0.93))];
  t.lights = lights;
  return group;
}
