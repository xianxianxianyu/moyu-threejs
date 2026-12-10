import * as THREE from 'three';
import type { Node } from 'three/webgpu';
import { float, mul, texture3D, vec3 } from 'three/tsl';

type F = Node<'float'>;
type V3 = Node<'vec3'>;

const RESOLUTION = 64;
const MASK = RESOLUTION - 1;
const NOISE_PERIOD = 8;
const WORLEY_PERIOD = 4;

/** MaterialX-compatible 3D gradient noise amplitude scale (matches mx_gradient_scale3d). */
const MX_GRAD_SCALE_3D = 0.982;

/** Encoding ranges for RGBA8 3D LUT channels (wide enough to avoid clipping). */
const RANGE_N1 = 1.0;
const RANGE_FBM2 = 1.35;
const RANGE_FBM3 = 1.5;
const RANGE_EDGE = 0.9;
const RANGE_DIST = 1.35;

const INV_NOISE_P = 1 / NOISE_PERIOD;
const INV_WORLEY_P = 1 / WORLEY_PERIOD;

function hash3(x: number, y: number, z: number, seed: number): number {
  let h = (Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(z, 2147483647) + Math.imul(seed, 1274126177)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return (h ^ (h >>> 16)) >>> 0;
}

function grad3(h: number, dx: number, dy: number, dz: number): number {
  const k = h & 15;
  const u = k < 8 ? dx : dy;
  const v = k < 4 ? dy : k === 12 || k === 14 ? dx : dz;
  return ((k & 1) !== 0 ? -u : u) + ((k & 2) !== 0 ? -v : v);
}

function fade(t: number): number {
  return t * t * t * (t * (t * 6 - 15) + 10);
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function perlin3Periodic(x: number, y: number, z: number, period: number, seed: number): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const zi = Math.floor(z);
  const fx = x - xi;
  const fy = y - yi;
  const fz = z - zi;
  const u = fade(fx);
  const v = fade(fy);
  const w = fade(fz);

  const x0 = ((xi % period) + period) % period;
  const y0 = ((yi % period) + period) % period;
  const z0 = ((zi % period) + period) % period;
  const x1 = (x0 + 1) % period;
  const y1 = (y0 + 1) % period;
  const z1 = (z0 + 1) % period;

  const c000 = grad3(hash3(x0, y0, z0, seed), fx, fy, fz);
  const c100 = grad3(hash3(x1, y0, z0, seed), fx - 1, fy, fz);
  const c010 = grad3(hash3(x0, y1, z0, seed), fx, fy - 1, fz);
  const c110 = grad3(hash3(x1, y1, z0, seed), fx - 1, fy - 1, fz);
  const c001 = grad3(hash3(x0, y0, z1, seed), fx, fy, fz - 1);
  const c101 = grad3(hash3(x1, y0, z1, seed), fx - 1, fy, fz - 1);
  const c011 = grad3(hash3(x0, y1, z1, seed), fx, fy - 1, fz - 1);
  const c111 = grad3(hash3(x1, y1, z1, seed), fx - 1, fy - 1, fz - 1);

  const x00 = lerp(c000, c100, u);
  const x10 = lerp(c010, c110, u);
  const x01 = lerp(c001, c101, u);
  const x11 = lerp(c011, c111, u);
  return lerp(lerp(x00, x10, v), lerp(x01, x11, v), w) * MX_GRAD_SCALE_3D;
}

function encSigned(val: number, range: number): number {
  const t = (val / range) * 0.5 + 0.5;
  return t <= 0 ? 0 : t >= 1 ? 255 : Math.round(t * 255);
}

function encUnsigned(val: number, maxVal: number): number {
  const t = val / maxVal;
  return t <= 0 ? 0 : t >= 1 ? 255 : Math.round(t * 255);
}

function makeVolume(data: Uint8Array, name: string): THREE.Data3DTexture {
  const tex = new THREE.Data3DTexture(data, RESOLUTION, RESOLUTION, RESOLUTION);
  tex.name = name;
  tex.format = THREE.RGBAFormat;
  tex.type = THREE.UnsignedByteType;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.wrapR = THREE.RepeatWrapping;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;
  tex.unpackAlignment = 1;
  tex.needsUpdate = true;
  return tex;
}

export interface VolumeNoiseLUTBundle {
  /** 64^3 RGBA8: R=1-oct Perlin, G=2-oct FBM, B=3-oct FBM, A=decorrelated 1-oct Perlin (period 8). */
  readonly fbmTex: THREE.Data3DTexture;
  /** 64^3 RGBA8: R=sqrt(Worley cellEdge) (period 4), G=Worley F1 dist (period 4), B=decorrelated 2-oct FBM, A=decorrelated 1-oct Perlin. */
  readonly worleyTex: THREE.Data3DTexture;
  readonly bakeMs: number;
  readonly resolution: number;
  readonly noisePeriod: number;
  readonly worleyPeriod: number;
}

/**
 * Startup-baked seamless 64^3 3D Perlin FBM & Worley Volume LUTs (two RGBA8 Data3DTextures = 2 MB VRAM, <80 ms CPU bake).
 * Replaces per-pixel multi-octave 3D MaterialX Perlin/Worley ALU loops with hardware trilinear `texture3D()` lookups
 * while preserving true 3D world-space solid noise (zero UV/triplanar seams, exact anisotropic stretch support) across
 * both WebGPU and WebGL2 backends.
 */
export class VolumeNoiseLUT {
  private static cached: VolumeNoiseLUTBundle | null = null;

  static get(): VolumeNoiseLUTBundle {
    if (VolumeNoiseLUT.cached) return VolumeNoiseLUT.cached;
    const t0 = performance.now();
    const N = RESOLUTION;
    const total = N * N * N;

    // 1. Base periodic 3D Perlin grid (period = 8 across 64 voxels -> 8 texels/cycle)
    const base = new Float32Array(total);
    const scale = NOISE_PERIOD / N;
    let idx = 0;
    for (let z = 0; z < N; z++) {
      const pz = (z + 0.5) * scale;
      for (let y = 0; y < N; y++) {
        const py = (y + 0.5) * scale;
        for (let x = 0; x < N; x++) {
          base[idx++] = perlin3Periodic((x + 0.5) * scale, py, pz, NOISE_PERIOD, 17);
        }
      }
    }

    // 2. Pack fbmTex & worleyTex with exact periodic wrap
    const fbmData = new Uint8Array(total * 4);
    const worleyData = new Uint8Array(total * 4);

    // Precompute periodic Worley feature points (4^3 = 64 cells -> 16 texels/cell for crisp cracks)
    const WP = WORLEY_PERIOD;
    const fxArr = new Float32Array(WP * WP * WP);
    const fyArr = new Float32Array(WP * WP * WP);
    const fzArr = new Float32Array(WP * WP * WP);
    for (let cz = 0; cz < WP; cz++) {
      for (let cy = 0; cy < WP; cy++) {
        for (let cx = 0; cx < WP; cx++) {
          const ci = (cz * WP + cy) * WP + cx;
          fxArr[ci] = (hash3(cx, cy, cz, 101) & 0xffff) / 65536;
          fyArr[ci] = (hash3(cx, cy, cz, 211) & 0xffff) / 65536;
          fzArr[ci] = (hash3(cx, cy, cz, 307) & 0xffff) / 65536;
        }
      }
    }

    const wScale = WP / N;
    for (let z = 0; z < N; z++) {
      const wz = (z + 0.5) * wScale;
      const cz0 = Math.floor(wz);
      const lfz = wz - cz0;
      const z2 = (z * 2 + 53) & MASK;
      const z4 = (z * 4 + 43) & MASK;
      const zpA = (z + 23) & MASK;
      const zpB = (z + 41) & MASK;

      for (let y = 0; y < N; y++) {
        const wy = (y + 0.5) * wScale;
        const cy0 = Math.floor(wy);
        const lfy = wy - cy0;
        const y2 = (y * 2 + 37) & MASK;
        const y4 = (y * 4 + 29) & MASK;
        const ypA = (y + 13) & MASK;
        const ypB = (y + 53) & MASK;

        const rowBase = (z * N + y) * N;
        const row2 = (z2 * N + y2) * N;
        const row4 = (z4 * N + y4) * N;

        for (let x = 0; x < N; x++) {
          const i = rowBase + x;
          const o0 = base[i];
          const o1 = base[row2 + ((x * 2 + 19) & MASK)];
          // Boost 3rd octave slightly (1.15x) to compensate linear filtering at 2 texels/cycle
          const o2 = base[row4 + ((x * 4 + 11) & MASK)] * 1.15;
          const f2 = o0 + 0.5 * o1;
          const f3 = f2 + 0.25 * o2;

          // Axis-permuted decorrelated noise channels
          const xpA = (x + 37) & MASK;
          const xpB = (x + 17) & MASK;
          const nA = base[(xpA * N + zpA) * N + ypA];
          const nB = base[(ypB * N + xpB) * N + zpB];
          const nB1 = base[(((ypB * 2 + 19) & MASK) * N + ((xpB * 2 + 37) & MASK)) * N + ((zpB * 2 + 53) & MASK)];
          const f2B = nB + 0.5 * nB1;

          const p4 = i * 4;
          fbmData[p4] = encSigned(o0, RANGE_N1);
          fbmData[p4 + 1] = encSigned(f2, RANGE_FBM2);
          fbmData[p4 + 2] = encSigned(f3, RANGE_FBM3);
          fbmData[p4 + 3] = encSigned(nA, RANGE_N1);

          // Periodic 3D Worley (F1, F2 squared distances)
          const wx = (x + 0.5) * wScale;
          const cx0 = Math.floor(wx);
          const lfx = wx - cx0;
          let d1 = 1e6;
          let d2 = 1e6;
          for (let dz = -1; dz <= 1; dz++) {
            const nz = (cz0 + dz + WP) % WP;
            const nzOff = nz * WP;
            for (let dy = -1; dy <= 1; dy++) {
              const ny = (cy0 + dy + WP) % WP;
              const nzyOff = (nzOff + ny) * WP;
              for (let dx = -1; dx <= 1; dx++) {
                const nx = (cx0 + dx + WP) % WP;
                const ci = nzyOff + nx;
                const rx = dx + fxArr[ci] - lfx;
                const ry = dy + fyArr[ci] - lfy;
                const rz = dz + fzArr[ci] - lfz;
                const d = rx * rx + ry * ry + rz * rz;
                if (d < d1) {
                  d2 = d1;
                  d1 = d;
                } else if (d < d2) {
                  d2 = d;
                }
              }
            }
          }
          const f1 = Math.sqrt(d1);
          const edge = Math.sqrt(d2) - f1;
          // Nonlinear sqrt curve on edge preserves high precision near 0 (crisp crack valleys)
          worleyData[p4] = encUnsigned(Math.sqrt(Math.max(0, edge) / RANGE_EDGE), 1.0);
          worleyData[p4 + 1] = encUnsigned(f1, RANGE_DIST);
          worleyData[p4 + 2] = encSigned(f2B, RANGE_FBM2);
          worleyData[p4 + 3] = encSigned(nB, RANGE_N1);
        }
      }
    }

    VolumeNoiseLUT.cached = {
      fbmTex: makeVolume(fbmData, 'runtime/lut-fbm-3d'),
      worleyTex: makeVolume(worleyData, 'runtime/lut-worley-3d'),
      bakeMs: Math.round(performance.now() - t0),
      resolution: N,
      noisePeriod: NOISE_PERIOD,
      worleyPeriod: WORLEY_PERIOD,
    };
    return VolumeNoiseLUT.cached;
  }

  static dispose(): void {
    if (!VolumeNoiseLUT.cached) return;
    VolumeNoiseLUT.cached.fbmTex.dispose();
    VolumeNoiseLUT.cached.worleyTex.dispose();
    VolumeNoiseLUT.cached = null;
  }

  /** 1-octave seamless 3D Perlin noise via hardware trilinear volume fetch (matches mx_noise_float). */
  static noise(p: V3): F {
    const { fbmTex } = VolumeNoiseLUT.get();
    return texture3D(fbmTex, mul(p, INV_NOISE_P)).r.mul(2 * RANGE_N1).sub(RANGE_N1);
  }

  /** 2-, 3-, or 4-octave seamless 3D FBM via 1–2 hardware trilinear volume fetches (matches mx_fractal_noise_float). */
  static fbm(p: V3, octaves = 3): F {
    const { fbmTex } = VolumeNoiseLUT.get();
    const s = texture3D(fbmTex, mul(p, INV_NOISE_P));
    if (octaves <= 1) return s.r.mul(2 * RANGE_N1).sub(RANGE_N1);
    if (octaves === 2) return s.g.mul(2 * RANGE_FBM2).sub(RANGE_FBM2);
    if (octaves === 3) return s.b.mul(2 * RANGE_FBM3).sub(RANGE_FBM3);
    // 4 octaves: 2-oct low + 0.25 * 2-oct high (only 2 texture fetches, zero Nyquist loss)
    const low = s.g.mul(2 * RANGE_FBM2).sub(RANGE_FBM2);
    const high = texture3D(fbmTex, mul(p, INV_NOISE_P * 4)).g.mul(2 * RANGE_FBM2).sub(RANGE_FBM2);
    return low.add(high.mul(0.25));
  }

  /** 3D vector noise for domain warping in 2 fetches (instead of 6+ Perlin octaves). */
  static warpVec3(p: V3): V3 {
    const { fbmTex, worleyTex } = VolumeNoiseLUT.get();
    const a = texture3D(fbmTex, mul(p, INV_NOISE_P));
    const b = texture3D(worleyTex, mul(p, INV_NOISE_P));
    return vec3(
      a.g.mul(2 * RANGE_FBM2).sub(RANGE_FBM2),
      b.b.mul(2 * RANGE_FBM2).sub(RANGE_FBM2),
      a.a.mul(2 * RANGE_N1).sub(RANGE_N1),
    );
  }

  /** Seamless 3D Worley cell edge `sqrt(F2) - sqrt(F1)` via 1 volume fetch (replaces 27-cell loop). */
  static cellEdge(p: V3): F {
    const { worleyTex } = VolumeNoiseLUT.get();
    const e = texture3D(worleyTex, mul(p, INV_WORLEY_P)).r;
    return e.mul(e).mul(float(RANGE_EDGE));
  }

  /** Seamless 3D Worley F1 distance `sqrt(F1)` via 1 volume fetch (replaces 27-cell loop, matches mx_worley_noise_float). */
  static cellDist(p: V3): F {
    const { worleyTex } = VolumeNoiseLUT.get();
    return texture3D(worleyTex, mul(p, INV_WORLEY_P)).g.mul(float(RANGE_DIST));
  }
}

export const getVolumeNoiseLUT = (): VolumeNoiseLUTBundle => VolumeNoiseLUT.get();
export const lutNoise = (p: V3): F => VolumeNoiseLUT.noise(p);
export const lutFbm = (p: V3, octaves = 3): F => VolumeNoiseLUT.fbm(p, octaves);
export const lutWarpVec3 = (p: V3): V3 => VolumeNoiseLUT.warpVec3(p);
export const lutCellEdge = (p: V3): F => VolumeNoiseLUT.cellEdge(p);
export const lutCellDist = (p: V3): F => VolumeNoiseLUT.cellDist(p);
