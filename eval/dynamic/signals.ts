/**
 * Axis 3 · Independent signal derivation from the raw kernel trace.
 *
 * The kernel publishes raw per-tick state (positions, velocities, sockets, anchors, camera pose). This module
 * recomputes every STL signal from that raw data and the Q2 contract geometry: it never trusts the kernel's
 * self-reported margins (those are only cross-checked).
 */
import type { DynamicSceneContract } from '../../src/assets/dynamic/dynamicContract';
import type { StlTrace } from './stlMonitor';

export interface RawTrace {
  readonly channels: readonly string[];
  readonly rows: readonly Float64Array[];
  readonly dt: number;
}

function col(raw: RawTrace, name: string): Float64Array {
  const j = raw.channels.indexOf(name);
  if (j < 0) throw new Error(`trace channel ${name} missing`);
  const out = new Float64Array(raw.rows.length);
  for (let i = 0; i < raw.rows.length; i++) out[i] = raw.rows[i][j];
  return out;
}

function pointSegDist2D(px: number, pz: number, ax: number, az: number, bx: number, bz: number): number {
  const ex = bx - ax, ez = bz - az;
  const ee = ex * ex + ez * ez;
  let t = ee > 1e-18 ? ((px - ax) * ex + (pz - az) * ez) / ee : 0;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  return Math.hypot(px - (ax + ex * t), pz - (az + ez * t));
}

export function deriveDynamicSignals(raw: RawTrace, C: DynamicSceneContract): StlTrace {
  const n = raw.rows.length;
  const dt = raw.dt;
  const sig = new Map<string, Float64Array>();
  const mk = (name: string) => {
    const a = new Float64Array(n);
    sig.set(name, a);
    return a;
  };

  // Bodies: 2 fighters + props
  interface Body { x: Float64Array; z: Float64Array; vx: Float64Array; vz: Float64Array; r: number; m: number }
  const bodies: Body[] = [];
  for (let f = 0; f < 2; f++) {
    const fc = C.fighters[f].collider;
    bodies.push({ x: col(raw, `f${f}.px`), z: col(raw, `f${f}.pz`), vx: col(raw, `f${f}.vx`), vz: col(raw, `f${f}.vz`), r: fc.radius, m: fc.mass });
  }
  C.props.forEach((p, i) => {
    bodies.push({ x: col(raw, `p${i}.px`), z: col(raw, `p${i}.pz`), vx: col(raw, `p${i}.vx`), vz: col(raw, `p${i}.vz`), r: p.radius, m: p.mass });
  });

  const swept = mk('sweptPenetrationM');
  const pen = mk('maxPenetrationM');
  const energy = mk('totalEnergyJ');
  const propSpeed = mk('propMaxSpeedMS');
  sig.set('propImpactAgeS', col(raw, 'props.impactAge'));
  const R = C.arena.radius;
  for (let i = 0; i < n; i++) {
    let sw = 0, pp = 0, e = 0, ps = 0;
    for (let b = 0; b < bodies.length; b++) {
      const B = bodies[b];
      const x1 = B.x[i], z1 = B.z[i];
      const x0 = i > 0 ? B.x[i - 1] : x1, z0 = i > 0 ? B.z[i - 1] : z1;
      for (const pl of C.pillars) {
        const cx = pl.center[0], cz = pl.center[2];
        const dSeg = pointSegDist2D(cx, cz, x0, z0, x1, z1);
        sw = Math.max(sw, pl.radius + B.r - dSeg);
        pp = Math.max(pp, pl.radius + B.r - Math.hypot(x1 - cx, z1 - cz));
      }
      const rb0 = Math.hypot(x0 - C.arena.center[0], z0 - C.arena.center[2]);
      const rb1 = Math.hypot(x1 - C.arena.center[0], z1 - C.arena.center[2]);
      sw = Math.max(sw, Math.max(rb0, rb1) + B.r - R);
      pp = Math.max(pp, rb1 + B.r - R);
      for (let c = b + 1; c < bodies.length; c++) {
        const Q = bodies[c];
        pp = Math.max(pp, B.r + Q.r - Math.hypot(x1 - Q.x[i], z1 - Q.z[i]));
      }
      const v2 = B.vx[i] * B.vx[i] + B.vz[i] * B.vz[i];
      e += 0.5 * B.m * v2;
      if (b >= 2) ps = Math.max(ps, Math.sqrt(v2));
    }
    swept[i] = Math.max(0, sw);
    pen[i] = Math.max(0, pp);
    energy[i] = e;
    propSpeed[i] = ps;
  }

  // Feet: height and horizontal speed by finite difference of raw sole positions.
  const minY = mk('minFootY');
  minY.fill(Infinity);
  for (let f = 0; f < 2; f++) {
    for (const side of ['L', 'R']) {
      const p = `f${f}.foot${side}`;
      const x = col(raw, `${p}.x`), y = col(raw, `${p}.y`), z = col(raw, `${p}.z`);
      const h = mk(`${p}.h`);
      const v = mk(`${p}.v`);
      for (let i = 0; i < n; i++) {
        h[i] = y[i];
        v[i] = i > 0 ? Math.hypot(x[i] - x[i - 1], z[i] - z[i - 1]) / dt : 0;
        if (y[i] < minY[i]) minY[i] = y[i];
      }
    }
  }

  // Grip: active flag and socket→anchor error recomputed from raw positions.
  const gripActive = mk('gripActive');
  const gripErr = mk('gripErrM');
  for (let f = 0; f < 2; f++) {
    const gR = col(raw, `f${f}.gripR`), gL = col(raw, `f${f}.gripL`);
    const s = (side: string, a: string) => col(raw, `f${f}.${a}${side}.x`);
    const sLx = s('L', 'sock'), sLy = col(raw, `f${f}.sockL.y`), sLz = col(raw, `f${f}.sockL.z`);
    const sRx = s('R', 'sock'), sRy = col(raw, `f${f}.sockR.y`), sRz = col(raw, `f${f}.sockR.z`);
    const aLx = s('L', 'anch'), aLy = col(raw, `f${f}.anchL.y`), aLz = col(raw, `f${f}.anchL.z`);
    const aRx = s('R', 'anch'), aRy = col(raw, `f${f}.anchR.y`), aRz = col(raw, `f${f}.anchR.z`);
    for (let i = 0; i < n; i++) {
      if (gR[i] >= 0.5) {
        gripActive[i] = 1;
        gripErr[i] = Math.max(gripErr[i], Math.hypot(sRx[i] - aRx[i], sRy[i] - aRy[i], sRz[i] - aRz[i]));
      }
      if (gL[i] >= 0.5) {
        gripActive[i] = 1;
        gripErr[i] = Math.max(gripErr[i], Math.hypot(sLx[i] - aLx[i], sLy[i] - aLy[i], sLz[i] - aLz[i]));
      }
    }
  }

  // Camera: clearance to pillars (camera radius), courtyard wall and ground; LOS to both fighters; angular jerk.
  const cx = col(raw, 'cam.x'), cy = col(raw, 'cam.y'), cz = col(raw, 'cam.z');
  const yaw = col(raw, 'cam.yaw'), pitch = col(raw, 'cam.pitch');
  const clr = mk('camClearanceM');
  const los = mk('losClearanceM');
  const jerk = mk('camAngularJerk');
  for (let i = 0; i < n; i++) {
    let c = cy[i];
    for (const pl of C.pillars) c = Math.min(c, Math.hypot(cx[i] - pl.center[0], cz[i] - pl.center[2]) - pl.cameraRadius);
    c = Math.min(c, C.camera.wallRadiusM - Math.hypot(cx[i] - C.arena.center[0], cz[i] - C.arena.center[2]));
    clr[i] = c;
    let l = Infinity;
    for (let f = 0; f < 2; f++) {
      for (const pl of C.pillars) {
        l = Math.min(l, pointSegDist2D(pl.center[0], pl.center[2], cx[i], cz[i], bodies[f].x[i], bodies[f].z[i]) - pl.radius);
      }
    }
    los[i] = l;
    if (i >= 3) {
      const d3y = yaw[i] - 3 * yaw[i - 1] + 3 * yaw[i - 2] - yaw[i - 3];
      const d3p = pitch[i] - 3 * pitch[i - 1] + 3 * pitch[i - 2] - pitch[i - 3];
      jerk[i] = Math.hypot(d3y, d3p) / (dt * dt * dt);
    }
  }
  return { dt, length: n, signals: sig };
}

/** Max |kernel self-report − eval derivation| per shared signal (consistency cross-check, not a gate input). */
export function crossCheckKernelSelfReport(raw: RawTrace, derived: StlTrace): Record<string, number> {
  const pairs: [string, string][] = [
    ['k.pen', 'maxPenetrationM'],
    ['k.grip', 'gripErrM'],
    ['k.camClear', 'camClearanceM'],
    ['k.los', 'losClearanceM'],
    ['k.energy', 'totalEnergyJ'],
  ];
  const out: Record<string, number> = {};
  for (const [k, d] of pairs) {
    const a = col(raw, k);
    const b = derived.signals.get(d) as Float64Array;
    let m = 0;
    for (let i = 0; i < a.length; i++) m = Math.max(m, Math.abs(a[i] - b[i]));
    out[`${k}↔${d}`] = m;
  }
  return out;
}
