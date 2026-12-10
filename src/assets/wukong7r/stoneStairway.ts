import * as THREE from 'three';
import { Parts, rbox, rng, tagAsset, T } from './util';

export interface StairwaySpec {
  steps: number; width: number; totalRise: number; totalRun: number; footZ: number;
  curbWidth: number; curbRise: number; riserJitter: number; seed: number;
}
export interface PedestalSpec { size: [number, number, number]; x: number; z: number }
/** Puddle basin: [x, z, radius, seed]; the basin is an ellipse 1.4·r × r rotated by `seed` rad about Y. */
export type PuddleSpec = [number, number, number, number];
export interface TerraceSpec { xMin: number; xMax: number; zFront: number; zBack: number; topY: number; paver: number; puddles: PuddleSpec[] }

/** Analytic ellipses matching the puddle films (mean radius factor 0.93), for the wet-stone shader. */
export const puddleEllipses = (ter: TerraceSpec) => ter.puddles.map(([x, z, rad, seed]) => ({ x, z, rx: rad * 1.4 * 0.93, rz: rad * 0.93, rot: seed }));

/**
 * 古道石阶 — 14 individually chamfered, irregular split stone steps ascending toward −Z,
 * stepped flanking curbs, two foot pedestals for lanterns, paved foot apron, and the
 * upper shrine terrace (pavers, kerb, shallow rain-puddle basins).
 * World-space asset (origin = world origin). All supports' top surfaces are exact.
 */
export function createStoneStairway(s: StairwaySpec, ped: PedestalSpec, ter: TerraceSpec): THREE.Group {
  const r = rng(s.seed);
  const steps = new Parts(), curbs = new Parts(), paving = new Parts();
  const rise = s.totalRise / s.steps, run = s.totalRun / s.steps;
  const half = s.width / 2;
  const tops: number[] = [];
  for (let i = 0; i < s.steps; i++) tops.push(i === s.steps - 1 ? s.totalRise : (i + 1) * rise + r.range(-s.riserJitter, s.riserJitter));

  for (let i = 0; i < s.steps; i++) {
    const top = tops[i];
    const zNose = s.footZ - i * run;
    const depth = run + 0.06;
    const bottom = top - rise - 0.3;
    // split each course into 2–3 stones of unequal length
    const nStones = r.next() < 0.5 ? 2 : 3;
    const cuts = [-half];
    for (let k = 1; k < nStones; k++) cuts.push(-half + (s.width * k) / nStones + r.range(-0.25, 0.25));
    cuts.push(half);
    for (let k = 0; k < nStones; k++) {
      const x0 = cuts[k] + 0.006, x1 = cuts[k + 1] - 0.006;
      const last = i === s.steps - 1;
      const dy = last ? 0 : r.range(-0.006, 0.004);
      steps.add('stone', rbox(x1 - x0, top - bottom + dy, depth, 0.03), T((x0 + x1) / 2, bottom, zNose - depth / 2 + 0.01 + r.range(-0.012, 0.012), last ? 0 : r.range(-0.004, 0.004), r.range(-0.01, 0.01), last ? 0 : r.range(-0.004, 0.004)));
    }
    // stepped curb on both flanks
    for (const sx of [-1, 1]) {
      const cTop = top + s.curbRise;
      curbs.add('stoneDark', rbox(s.curbWidth, cTop - bottom, run + 0.02, 0.035), T(sx * (half + s.curbWidth / 2 + 0.01), bottom, zNose - run / 2, 0, r.range(-0.012, 0.012), 0));
    }
  }

  // foot pedestals (lantern supports) + paved apron
  const [pw, ph, pd] = ped.size;
  for (const sx of [-1, 1]) {
    curbs.add('stoneDark', rbox(pw, ph + 0.12, pd, 0.03), T(sx * ped.x, -0.12, ped.z));
    curbs.add('stoneCarved', rbox(pw + 0.06, 0.06, pd + 0.06, 0.02), T(sx * ped.x, -0.12, ped.z));
  }
  const apronW = s.width + 2 * s.curbWidth;
  for (let row = 0; row < 3; row++) for (let col = 0; col < 5; col++) {
    const w = apronW / 5, d = 0.55;
    paving.add('stone', rbox(w - 0.014, 0.12, d - 0.014, 0.018), T(-apronW / 2 + w * (col + 0.5) + r.range(-0.01, 0.01), -0.1, s.footZ + 0.03 + d * (row + 0.5), 0, r.range(-0.015, 0.015), 0));
  }

  // terrace: hidden core + pavers (exact top) + kerb + puddles
  const tw = ter.xMax - ter.xMin, td = ter.zFront - ter.zBack;
  const paverT = 0.1;
  steps.add('stoneDark', new THREE.BoxGeometry(tw, ter.topY + 1.0 - paverT, td), T((ter.xMin + ter.xMax) / 2, (ter.topY - paverT - 1.0) / 2, (ter.zFront + ter.zBack) / 2));
  const nx = Math.round(tw / ter.paver), nz = Math.round(td / ter.paver);
  const px = tw / nx, pz = td / nz;
  for (let ix = 0; ix < nx; ix++) for (let iz = 0; iz < nz; iz++) {
    const cx = ter.xMin + px * (ix + 0.5), cz = ter.zFront - pz * (iz + 0.5);
    paving.add('paver', rbox(px - 0.012, paverT, pz - 0.012, 0.015), T(cx, ter.topY - paverT, cz));
  }
  const kerbH = 0.14, kerbW = 0.34;
  for (const sx of [-1, 1]) {
    const x0 = half + s.curbWidth + 0.02, x1 = ter.xMax;
    const n = 4;
    for (let k = 0; k < n; k++) {
      const a = x0 + ((x1 - x0) * k) / n, b = x0 + ((x1 - x0) * (k + 1)) / n;
      curbs.add('stoneCarved', rbox(b - a - 0.01, kerbH + 0.1, kerbW, 0.03), T(sx * (a + b) / 2, ter.topY - 0.1, ter.zFront - kerbW / 2 + 0.02));
    }
    const ns = 8;
    for (let k = 0; k < ns; k++) {
      const z0 = ter.zFront - kerbW + 0.02 - ((td - kerbW) * k) / ns, z1 = ter.zFront - kerbW + 0.02 - ((td - kerbW) * (k + 1)) / ns;
      curbs.add('stoneCarved', rbox(kerbW, kerbH + 0.1, z0 - z1 - 0.01, 0.03), T(sx * (ter.xMax - kerbW / 2), ter.topY - 0.1, (z0 + z1) / 2));
    }
  }
  // shallow rain-puddle basins (irregular films sitting 3 mm into paver tops)
  for (const [x, z, rad, seed] of ter.puddles) {
    const pr = rng(seed * 101);
    const sh = new THREE.Shape();
    const n = 18;
    for (let k = 0; k < n; k++) {
      const a = (k / n) * Math.PI * 2;
      const rr = rad * (0.75 + 0.35 * pr.next()) * (1 + 0.25 * Math.cos(a * 2 + seed));
      const vx = Math.cos(a) * rr * 1.4, vy = Math.sin(a) * rr;
      if (k === 0) sh.moveTo(vx, vy); else sh.lineTo(vx, vy);
    }
    const g = new THREE.ShapeGeometry(sh, 4).rotateX(-Math.PI / 2);
    paving.add('puddle', g, T(x, ter.topY + 0.003, z, 0, seed, 0));
  }

  const root = new THREE.Group();
  root.name = 'stoneStairway';
  for (const part of [steps.build('steps'), curbs.build('curbs'), paving.build('paving')]) root.add(part);
  root.traverse((o) => { if ((o as THREE.Mesh).isMesh && o.userData.role !== 'puddle') o.userData.support = true; });
  root.userData.stairTops = tops;
  const contacts = [new THREE.Vector3(0, -0.3, s.footZ - 0.2), new THREE.Vector3(-ped.x, -0.12, ped.z), new THREE.Vector3(ped.x, -0.12, ped.z)];
  return tagAsset(root, { id: 'stoneStairway', version: 2, realDims: [tw, s.totalRise, s.footZ + 1.7 - ter.zBack] }, contacts);
}
