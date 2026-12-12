/**
 * Q1 · Deterministic math for the fixed-timestep kernel.
 *
 * ECMAScript leaves `Math.sin`, `Math.cos`, `Math.atan2`, `Math.exp`, `Math.pow` implementation-defined, so a tick
 * that calls them is not bit-exact across engines. Everything here uses only IEEE-754 `+ - * /`, `Math.sqrt`
 * (correctly rounded by spec), `Math.round`, `Math.abs`, `Math.min`, `Math.max`. Error < 1e-10 rad on the domains used.
 *
 * Zero `three` imports; zero allocation in every function.
 */

export const PI = 3.141592653589793;
export const TWO_PI = 6.283185307179586;
export const HALF_PI = 1.5707963267948966;

const S3 = -1 / 6;
const S5 = 1 / 120;
const S7 = -1 / 5040;
const S9 = 1 / 362880;
const S11 = -1 / 39916800;
const S13 = 1 / 6227020800;
const S15 = -1 / 1307674368000;

/** Deterministic sine (Taylor to x^15 after reduction to [-π/2, π/2]). */
export function dsin(x: number): number {
  let r = x - Math.round(x / TWO_PI) * TWO_PI;
  if (r > HALF_PI) r = PI - r;
  else if (r < -HALF_PI) r = -PI - r;
  const r2 = r * r;
  return r * (1 + r2 * (S3 + r2 * (S5 + r2 * (S7 + r2 * (S9 + r2 * (S11 + r2 * (S13 + r2 * S15)))))));
}

export function dcos(x: number): number {
  return dsin(x + HALF_PI);
}

const TAN_PI_12 = 0.2679491924311227;
const INV_SQRT3 = 0.5773502691896258;
const PI_6 = 0.5235987755982988;

function atanCore(z: number): number {
  const z2 = z * z;
  // Alternating series to z^19 for |z| <= tan(π/12): truncation < 1e-12.
  return (
    z *
    (1 +
      z2 *
        (-1 / 3 +
          z2 *
            (1 / 5 +
              z2 * (-1 / 7 + z2 * (1 / 9 + z2 * (-1 / 11 + z2 * (1 / 13 + z2 * (-1 / 15 + z2 * (1 / 17 + z2 * (-1 / 19))))))))))
  );
}

export function datan(z: number): number {
  const neg = z < 0;
  let a = neg ? -z : z;
  let invert = false;
  if (a > 1) {
    a = 1 / a;
    invert = true;
  }
  let r: number;
  if (a > TAN_PI_12) r = PI_6 + atanCore((a - INV_SQRT3) / (1 + a * INV_SQRT3));
  else r = atanCore(a);
  if (invert) r = HALF_PI - r;
  return neg ? -r : r;
}

export function datan2(y: number, x: number): number {
  if (x > 0) return datan(y / x);
  if (x < 0) return y >= 0 ? datan(y / x) + PI : datan(y / x) - PI;
  if (y > 0) return HALF_PI;
  if (y < 0) return -HALF_PI;
  return 0;
}

export function dacos(x: number): number {
  const c = x > 1 ? 1 : x < -1 ? -1 : x;
  return datan2(Math.sqrt(1 - c * c), c);
}

/** Wrap an angle to (-π, π]. */
export function wrapAngle(a: number): number {
  const r = a - Math.round(a / TWO_PI) * TWO_PI;
  return r <= -PI ? r + TWO_PI : r;
}

export function clampN(x: number, lo: number, hi: number): number {
  return x < lo ? lo : x > hi ? hi : x;
}

export function smooth01(x: number): number {
  const t = x < 0 ? 0 : x > 1 ? 1 : x;
  return t * t * (3 - 2 * t);
}

// ---------------------------------------------------------------------------
// Quaternions on Float64Array slots: (x, y, z, w) at offset i.
// ---------------------------------------------------------------------------

export function qSet(o: Float64Array, oi: number, x: number, y: number, z: number, w: number): void {
  o[oi] = x;
  o[oi + 1] = y;
  o[oi + 2] = z;
  o[oi + 3] = w;
}

export function qCopy(o: Float64Array, oi: number, a: Float64Array, ai: number): void {
  o[oi] = a[ai];
  o[oi + 1] = a[ai + 1];
  o[oi + 2] = a[ai + 2];
  o[oi + 3] = a[ai + 3];
}

/** o = a * b (aliasing-safe). */
export function qMul(o: Float64Array, oi: number, a: Float64Array, ai: number, b: Float64Array, bi: number): void {
  const ax = a[ai], ay = a[ai + 1], az = a[ai + 2], aw = a[ai + 3];
  const bx = b[bi], by = b[bi + 1], bz = b[bi + 2], bw = b[bi + 3];
  o[oi] = aw * bx + ax * bw + ay * bz - az * by;
  o[oi + 1] = aw * by - ax * bz + ay * bw + az * bx;
  o[oi + 2] = aw * bz + ax * by - ay * bx + az * bw;
  o[oi + 3] = aw * bw - ax * bx - ay * by - az * bz;
}

/** o = conj(a) * b for unit quaternions (aliasing-safe). */
export function qConjMul(o: Float64Array, oi: number, a: Float64Array, ai: number, b: Float64Array, bi: number): void {
  const ax = -a[ai], ay = -a[ai + 1], az = -a[ai + 2], aw = a[ai + 3];
  const bx = b[bi], by = b[bi + 1], bz = b[bi + 2], bw = b[bi + 3];
  o[oi] = aw * bx + ax * bw + ay * bz - az * by;
  o[oi + 1] = aw * by - ax * bz + ay * bw + az * bx;
  o[oi + 2] = aw * bz + ax * by - ay * bx + az * bw;
  o[oi + 3] = aw * bw - ax * bx - ay * by - az * bz;
}

/** o = rotate(q, v) (aliasing-safe). */
export function qRotate(o: Float64Array, oi: number, q: Float64Array, qi: number, vx: number, vy: number, vz: number): void {
  const qx = q[qi], qy = q[qi + 1], qz = q[qi + 2], qw = q[qi + 3];
  const tx = 2 * (qy * vz - qz * vy);
  const ty = 2 * (qz * vx - qx * vz);
  const tz = 2 * (qx * vy - qy * vx);
  o[oi] = vx + qw * tx + (qy * tz - qz * ty);
  o[oi + 1] = vy + qw * ty + (qz * tx - qx * tz);
  o[oi + 2] = vz + qw * tz + (qx * ty - qy * tx);
}

export function qNormalize(o: Float64Array, oi: number): void {
  const x = o[oi], y = o[oi + 1], z = o[oi + 2], w = o[oi + 3];
  const l = Math.sqrt(x * x + y * y + z * z + w * w);
  if (l < 1e-300) {
    qSet(o, oi, 0, 0, 0, 1);
    return;
  }
  const s = 1 / l;
  o[oi] = x * s;
  o[oi + 1] = y * s;
  o[oi + 2] = z * s;
  o[oi + 3] = w * s;
}

/** Ry(yaw) · Rx(pitch) · Rz(roll). */
export function qFromYawPitchRoll(o: Float64Array, oi: number, yaw: number, pitch: number, roll: number): void {
  const cy = dcos(yaw * 0.5), sy = dsin(yaw * 0.5);
  const cp = dcos(pitch * 0.5), sp = dsin(pitch * 0.5);
  const cr = dcos(roll * 0.5), sr = dsin(roll * 0.5);
  // q = qy * qx
  const yxX = cy * sp;
  const yxY = sy * cp;
  const yxZ = -sy * sp;
  const yxW = cy * cp;
  // (qy*qx) * qz
  o[oi] = yxW * 0 + yxX * cr + yxY * sr - yxZ * 0;
  o[oi + 1] = yxW * 0 - yxX * sr + yxY * cr + yxZ * 0;
  o[oi + 2] = yxW * sr + yxX * 0 - yxY * 0 + yxZ * cr;
  o[oi + 3] = yxW * cr - yxX * 0 - yxY * 0 - yxZ * sr;
}

/** Quaternion from an orthonormal basis given as rotation-matrix columns (x, y, z axes). */
export function qFromBasis(
  o: Float64Array,
  oi: number,
  xx: number, xy: number, xz: number,
  yx: number, yy: number, yz: number,
  zx: number, zy: number, zz: number,
): void {
  // m00=xx m01=yx m02=zx / m10=xy m11=yy m12=zy / m20=xz m21=yz m22=zz
  const tr = xx + yy + zz;
  if (tr > 0) {
    const s = 0.5 / Math.sqrt(tr + 1);
    o[oi + 3] = 0.25 / s;
    o[oi] = (yz - zy) * s;
    o[oi + 1] = (zx - xz) * s;
    o[oi + 2] = (xy - yx) * s;
  } else if (xx > yy && xx > zz) {
    const s = 2 * Math.sqrt(1 + xx - yy - zz);
    o[oi + 3] = (yz - zy) / s;
    o[oi] = 0.25 * s;
    o[oi + 1] = (yx + xy) / s;
    o[oi + 2] = (zx + xz) / s;
  } else if (yy > zz) {
    const s = 2 * Math.sqrt(1 + yy - xx - zz);
    o[oi + 3] = (zx - xz) / s;
    o[oi] = (yx + xy) / s;
    o[oi + 1] = 0.25 * s;
    o[oi + 2] = (zy + yz) / s;
  } else {
    const s = 2 * Math.sqrt(1 + zz - xx - yy);
    o[oi + 3] = (xy - yx) / s;
    o[oi] = (zx + xz) / s;
    o[oi + 1] = (zy + yz) / s;
    o[oi + 2] = 0.25 * s;
  }
  qNormalize(o, oi);
}

/** Shortest-arc rotation taking unit vector a onto unit vector b. */
export function qFromTo(
  o: Float64Array,
  oi: number,
  ax: number, ay: number, az: number,
  bx: number, by: number, bz: number,
): void {
  const d = ax * bx + ay * by + az * bz;
  if (d < -0.999999) {
    // 180°: pick any orthogonal axis.
    let px = 0, py = -az, pz = ay;
    if (py * py + pz * pz < 1e-12) {
      px = az;
      py = 0;
      pz = -ax;
    }
    const l = Math.sqrt(px * px + py * py + pz * pz);
    qSet(o, oi, px / l, py / l, pz / l, 0);
    return;
  }
  qSet(o, oi, ay * bz - az * by, az * bx - ax * bz, ax * by - ay * bx, 1 + d);
  qNormalize(o, oi);
}

/** FNV-1a 32-bit over the raw bytes of the first `wordCount` uint32 words (view a Float64Array's buffer). */
export function fnv1a32(words: Uint32Array, wordCount: number): number {
  let h = 0x811c9dc5;
  const n = wordCount;
  for (let i = 0; i < n; i++) {
    const w = words[i];
    h ^= w & 0xff;
    h = Math.imul(h, 0x01000193);
    h ^= (w >>> 8) & 0xff;
    h = Math.imul(h, 0x01000193);
    h ^= (w >>> 16) & 0xff;
    h = Math.imul(h, 0x01000193);
    h ^= w >>> 24;
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** Mulberry32 seeded PRNG step on a uint32 state slot. Returns [0, 1). */
export function prngNext(state: Uint32Array, i: number): number {
  state[i] = (state[i] + 0x6d2b79f5) >>> 0;
  let t = state[i];
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
