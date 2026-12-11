import * as THREE from 'three';
import type { GroundSurfaceHit, GroundSurfaceQuery } from '@/runtime';

/**
 * Closed-form O(1) Sweeping Coastal Expressway Loop (`390 m × 220 m`, perimeter `1,031 m`)
 * for Scene `014-automotive-photoreal-benchmark`:
 *
 * - Western Oceanfront Straight runs dead-straight along `x = 0, z ∈ [+85, -85]` (facing `-Z`),
 *   completely flat (`y = 0`) across `z ∈ [-60, +65]` so the Hero 85mm 3/4 spawn composition
 *   and `DirtyPlanarReflector(planeY = 0)` preserve 100% pixel parity with `sunset-hero.png`.
 * - Sweeps smoothly east (`+X` inland) through 110m-radius northern & southern ocean-overlook curves
 *   and an undulating coastal ridge backstraight (`x = 220m`), with subtle realistic road crests,
 *   medium-frequency tarmac undulations, and serrated corner shoulder rumble strips so 480 Hz
 *   `VehiclePhysics6DOF` visibly works all 4 wheel suspensions!
 */
export interface HighwaySample {
  /** Arc-length coordinate along the loop in `[0, totalLength)`. `s = 85` corresponds to spawn `(0, 0, 0)`. */
  s: number;
  x: number;
  y: number;
  z: number;
  /** Unit forward tangent along the highway centerline (`(0, 0, -1)` at spawn). */
  tx: number;
  ty: number;
  tz: number;
  /** Unit right vector (`(+1, 0, 0)` = inland median side at spawn; `-right` = ocean guardrail side). */
  rx: number;
  rz: number;
  /** Unit road surface normal. */
  nx: number;
  ny: number;
  nz: number;
  /** True when inside the northern/southern sweeping curves (triggers corner rumble strips). */
  isCurve: boolean;
}

export interface HighwayProjection {
  s: number;
  /** Signed lateral distance from road centerline (`+` = inland Jersey barrier, `-` = ocean guardrail). */
  lateralOffset: number;
  centerX: number;
  centerZ: number;
  y: number;
  tx: number;
  tz: number;
  rx: number;
  rz: number;
  nx: number;
  ny: number;
  nz: number;
  isCurve: boolean;
  lapFraction: number;
}

export const LOOP_HALF_STRAIGHT = 85.0; // Straight length = 170m (`z ∈ [-85, +85]`)
export const LOOP_CURVE_RADIUS = 110.0; // Total X width = 220m, total Z length = 390m
const STRAIGHT_LEN = LOOP_HALF_STRAIGHT * 2; // 170m
const CURVE_LEN = Math.PI * LOOP_CURVE_RADIUS; // ~345.575m

const S_END_WEST = STRAIGHT_LEN; // 170
const S_END_NORTH = S_END_WEST + CURVE_LEN; // 515.575
const S_END_EAST = S_END_NORTH + STRAIGHT_LEN; // 685.575
export const LOOP_TOTAL_LENGTH = S_END_EAST + CURVE_LEN; // ~1031.15m

/** Arc-length coordinate `s` of the static Hero spawn `(0, 0, 0)` on the western straight. */
export const LOOP_SPAWN_S = LOOP_HALF_STRAIGHT; // 85.0

/** Usable carriageway half-bounds in lateral metres (`lat ∈ [-4.85, +5.05]` inside barriers). */
export const LOOP_LEFT_BARRIER_LAT = -4.92;
export const LOOP_RIGHT_BARRIER_LAT = 5.10;

function smoothstepJs(e0: number, e1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
}

/**
 * Smooth coastal headland elevation profile `y(s)`:
 * - Guaranteed exact `0.0 m` across the entire western spawn zone (`s ∈ [15, 155]`, i.e. `z ∈ [-70, +70]`)
 *   so `Hero 85mm 3/4` and `DirtyPlanarReflector(planeY = 0)` stay 100% locked to ground zero.
 * - Rises gently up to `+1.9m` along the coastal curves and eastern ridge with realistic road undulations
 *   so 480 Hz `VehiclePhysics6DOF` visibly compresses and rebounds all 4 suspensions!
 */
export function evalHighwayElevation(sRaw: number): number {
  const s = ((sRaw % LOOP_TOTAL_LENGTH) + LOOP_TOTAL_LENGTH) % LOOP_TOTAL_LENGTH;
  // Flat blend weight: 0 inside western spawn straight [15..155], smoothly ramps to 1 outside
  const flatFadeOut = smoothstepJs(150, 205, s);
  const flatFadeIn = 1.0 - smoothstepJs(LOOP_TOTAL_LENGTH - 55, LOOP_TOTAL_LENGTH - 5, s);
  // Also allow smooth ramp back to 0 approaching s = 15 from s = 0
  const wrapMask = s < 155 ? 0.0 : flatFadeOut * flatFadeIn;
  if (wrapMask <= 1e-6) return 0;

  // Macro scenic coastal headland undulation (smooth crest along eastern straight)
  const phase = ((s - S_END_WEST) / (LOOP_TOTAL_LENGTH - STRAIGHT_LEN)) * Math.PI * 2;
  const macroCrest = (0.5 - 0.5 * Math.cos(phase)) * 1.65;

  // Realistic road-surface dips & crests (subtle 3.5–5.5 cm waves exercising suspension travel)
  const undul1 = Math.sin(s * 0.145) * 0.048;
  const undul2 = Math.sin(s * 0.34 + 1.1) * 0.024;
  return wrapMask * (macroCrest + undul1 + undul2);
}

/** Numeric longitudinal slope `dy/ds` for smooth surface normal calculation. */
function evalHighwaySlope(s: number): number {
  const eps = 0.5;
  return (evalHighwayElevation(s + eps) - evalHighwayElevation(s - eps)) / (2 * eps);
}

/** Evaluate centerline position, tangent, right vector, and surface normal at arc-length `s`. */
export function sampleCoastalHighway(sRaw: number, out: HighwaySample): HighwaySample {
  const s = ((sRaw % LOOP_TOTAL_LENGTH) + LOOP_TOTAL_LENGTH) % LOOP_TOTAL_LENGTH;
  let x = 0;
  let z = 0;
  let tx = 0;
  let tz = -1;
  let isCurve = false;

  if (s < S_END_WEST) {
    // Western oceanfront straight: x = 0, z from +85 -> -85 (forward = -Z)
    x = 0;
    z = LOOP_HALF_STRAIGHT - s;
    tx = 0;
    tz = -1;
    isCurve = false;
  } else if (s < S_END_NORTH) {
    // Northern sweeping curve: center (110, -85), R = 110, theta from PI -> 0
    const u = (s - S_END_WEST) / CURVE_LEN;
    const theta = Math.PI * (1 - u);
    const cosT = Math.cos(theta);
    const sinT = Math.sin(theta);
    x = LOOP_CURVE_RADIUS + LOOP_CURVE_RADIUS * cosT;
    z = -LOOP_HALF_STRAIGHT - LOOP_CURVE_RADIUS * sinT;
    tx = sinT;
    tz = -cosT;
    isCurve = true;
  } else if (s < S_END_EAST) {
    // Eastern coastal ridge straight: x = 220, z from -85 -> +85 (forward = +Z)
    x = LOOP_CURVE_RADIUS * 2;
    z = -LOOP_HALF_STRAIGHT + (s - S_END_NORTH);
    tx = 0;
    tz = 1;
    isCurve = false;
  } else {
    // Southern sweeping curve: center (110, +85), R = 110, theta from 0 -> -PI
    const u = (s - S_END_EAST) / CURVE_LEN;
    const theta = -Math.PI * u;
    const cosT = Math.cos(theta);
    const sinT = Math.sin(theta);
    x = LOOP_CURVE_RADIUS + LOOP_CURVE_RADIUS * cosT;
    z = LOOP_HALF_STRAIGHT - LOOP_CURVE_RADIUS * sinT;
    tx = sinT;
    tz = -cosT;
    isCurve = true;
  }

  const y = evalHighwayElevation(s);
  const dyDs = evalHighwaySlope(s);
  const invLenT = 1 / Math.hypot(1, dyDs);

  // Horizontal right vector `T_horiz × UP` (`(+1, 0, 0)` on western straight)
  const rx = -tz;
  const rz = tx;

  // Surface normal tilted slightly along longitudinal road grade
  const nx = -tx * dyDs * invLenT;
  const ny = invLenT;
  const nz = -tz * dyDs * invLenT;

  out.s = s;
  out.x = x;
  out.y = y;
  out.z = z;
  out.tx = tx * invLenT;
  out.ty = dyDs * invLenT;
  out.tz = tz * invLenT;
  out.rx = rx;
  out.rz = rz;
  out.nx = nx;
  out.ny = ny;
  out.nz = nz;
  out.isCurve = isCurve;
  return out;
}

/**
 * Exact closed-form O(1) zero-allocation projection of world `(x, z)` onto the coastal highway loop.
 */
export function projectOntoCoastalHighway(x: number, z: number, out: HighwayProjection): HighwayProjection {
  let s = 0;
  let lat = 0;
  let cx = 0;
  let cz = 0;
  let tx = 0;
  let tz = -1;
  let isCurve = false;

  if (z < -LOOP_HALF_STRAIGHT) {
    // Northern semicircle centered at (R, -85)
    const dx = x - LOOP_CURVE_RADIUS;
    const dz = -(z + LOOP_HALF_STRAIGHT); // + when further north
    const dist = Math.max(1e-4, Math.hypot(dx, dz));
    const theta = Math.atan2(dz, dx); // in [0, PI]
    const u = Math.max(0, Math.min(1, 1 - theta / Math.PI));
    s = S_END_WEST + u * CURVE_LEN;
    const cosT = Math.cos(theta);
    const sinT = Math.sin(theta);
    cx = LOOP_CURVE_RADIUS + LOOP_CURVE_RADIUS * cosT;
    cz = -LOOP_HALF_STRAIGHT - LOOP_CURVE_RADIUS * sinT;
    tx = sinT;
    tz = -cosT;
    // Right points inward toward circle center: lat > 0 when inside circle (`dist < R`)
    lat = LOOP_CURVE_RADIUS - dist;
    isCurve = true;
  } else if (z > LOOP_HALF_STRAIGHT) {
    // Southern semicircle centered at (R, +85)
    const dx = x - LOOP_CURVE_RADIUS;
    const dz = -(z - LOOP_HALF_STRAIGHT); // - when further south
    const dist = Math.max(1e-4, Math.hypot(dx, dz));
    let theta = Math.atan2(dz, dx); // in [-PI, 0]
    if (theta > 0) theta = 0;
    const u = Math.max(0, Math.min(1, -theta / Math.PI));
    s = S_END_EAST + u * CURVE_LEN;
    const cosT = Math.cos(theta);
    const sinT = Math.sin(theta);
    cx = LOOP_CURVE_RADIUS + LOOP_CURVE_RADIUS * cosT;
    cz = LOOP_HALF_STRAIGHT - LOOP_CURVE_RADIUS * sinT;
    tx = sinT;
    tz = -cosT;
    lat = LOOP_CURVE_RADIUS - dist;
    isCurve = true;
  } else if (x <= LOOP_CURVE_RADIUS) {
    // Western oceanfront straight (`x = 0, z ∈ [-85, +85]`, forward = -Z)
    s = LOOP_HALF_STRAIGHT - z;
    cx = 0;
    cz = z;
    tx = 0;
    tz = -1;
    lat = x;
    isCurve = false;
  } else {
    // Eastern coastal ridge straight (`x = 220, z ∈ [-85, +85]`, forward = +Z)
    s = S_END_NORTH + (z + LOOP_HALF_STRAIGHT);
    cx = LOOP_CURVE_RADIUS * 2;
    cz = z;
    tx = 0;
    tz = 1;
    // Right points inward (-X)
    lat = LOOP_CURVE_RADIUS * 2 - x;
    isCurve = false;
  }

  const rx = -tz;
  const rz = tx;
  const y = evalHighwayElevation(s);
  const dyDs = evalHighwaySlope(s);
  const invLen = 1 / Math.hypot(1, dyDs);

  out.s = s;
  out.lateralOffset = lat;
  out.centerX = cx;
  out.centerZ = cz;
  out.y = y;
  out.tx = tx;
  out.tz = tz;
  out.rx = rx;
  out.rz = rz;
  out.nx = -tx * dyDs * invLen;
  out.ny = invLen;
  out.nz = -tz * dyDs * invLen;
  out.isCurve = isCurve;
  out.lapFraction = ((s - LOOP_SPAWN_S) % LOOP_TOTAL_LENGTH + LOOP_TOTAL_LENGTH) % LOOP_TOTAL_LENGTH / LOOP_TOTAL_LENGTH;
  return out;
}

/**
 * Create a zero-GC `GroundSurfaceQuery` for Q1 `VehiclePhysics6DOF` on the Sunset Coastal Highway loop:
 * - Accurate road elevation + longitudinal grade normals
 * - Realistic serrated corner shoulder rumble strips (`±0.018m` high-frequency bumps) that exercise all 4 suspensions
 * - Damp-patch grip modulation
 * - Smooth W-beam guardrail / Jersey concrete barrier containment so the Ferrari never leaves the viaduct!
 */
export function createCoastalHighwayGroundQuery(): GroundSurfaceQuery {
  const proj: HighwayProjection = {
    s: 0,
    lateralOffset: 0,
    centerX: 0,
    centerZ: 0,
    y: 0,
    tx: 0,
    tz: -1,
    rx: 1,
    rz: 0,
    nx: 0,
    ny: 1,
    nz: 0,
    isCurve: false,
    lapFraction: 0,
  };

  return {
    query(x: number, z: number, _probeY: number, out: GroundSurfaceHit): boolean {
      projectOntoCoastalHighway(x, z, proj);
      const lat = proj.lateralOffset;

      let height = proj.y;
      let grip = 1.0;
      let wetness = 0.08;
      let rollingRes = 0.015;
      let surfaceType: GroundSurfaceHit['surfaceType'] = 'asphalt';

      // Corner & shoulder serrated rumble strips (`lat ∈ [-4.85, -4.12]` or `lat ∈ [+3.95, +4.95]` near curves)
      const onLeftRumble = lat < -4.18 && lat > -4.92;
      const onRightRumble = lat > 3.96 && lat < 4.95;
      if (onLeftRumble || onRightRumble) {
        const rumbleAmp = proj.isCurve ? 0.018 : 0.011;
        height += Math.max(0, Math.sin(proj.s * 5.2)) * rumbleAmp;
        grip = 0.86;
        rollingRes = 0.022;
        surfaceType = 'kerb';
      }

      // Subtle expansion-joint seam every 24m outside the static spawn zone (authentic overpass feel!)
      if (proj.s < 25 || proj.s > 145) {
        const seamPhase = ((proj.s % 24) + 24) % 24;
        if (seamPhase < 0.24) {
          height -= 0.008 * Math.sin((seamPhase / 0.24) * Math.PI);
        }
      }

      out.height = height;
      out.nx = proj.nx;
      out.ny = proj.ny;
      out.nz = proj.nz;
      out.gripMultiplier = grip;
      out.wetness = wetness;
      out.rollingResistance = rollingRes;
      out.surfaceType = surfaceType;
      return true;
    },

    resolveBarrierContact(
      cgPos: THREE.Vector3,
      vel: THREE.Vector3,
      halfWidth: number,
      _halfLength: number,
    ): boolean {
      projectOntoCoastalHighway(cgPos.x, cgPos.z, proj);
      const minLat = LOOP_LEFT_BARRIER_LAT + halfWidth + 0.08;
      const maxLat = LOOP_RIGHT_BARRIER_LAT - halfWidth - 0.08;

      if (proj.lateralOffset > maxLat) {
        const excess = proj.lateralOffset - maxLat;
        cgPos.x -= proj.rx * excess;
        cgPos.z -= proj.rz * excess;
        const vn = vel.x * proj.rx + vel.z * proj.rz;
        if (vn > 0) {
          vel.x -= proj.rx * vn * 1.22;
          vel.z -= proj.rz * vn * 1.22;
          vel.multiplyScalar(0.88);
        }
        return true;
      }

      if (proj.lateralOffset < minLat) {
        const excess = minLat - proj.lateralOffset;
        cgPos.x += proj.rx * excess;
        cgPos.z += proj.rz * excess;
        const vn = vel.x * proj.rx + vel.z * proj.rz;
        if (vn < 0) {
          vel.x -= proj.rx * vn * 1.22;
          vel.z -= proj.rz * vn * 1.22;
          vel.multiplyScalar(0.88);
        }
        return true;
      }

      return false;
    },
  };
}
