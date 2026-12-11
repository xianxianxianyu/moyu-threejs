import * as THREE from 'three';
import { PMREMGenerator, type WebGPURenderer } from 'three/webgpu';
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js';

export interface LoadedHdriEntry {
  readonly id: string;
  /** Prefiltered PMREM environment map ready for `scene.environment`. */
  readonly envMap: THREE.Texture;
  /** Raw equirectangular HDR `DataTexture` (HalfFloatType, linear sRGB) suitable for sky backdrops. */
  readonly equirectTexture: THREE.DataTexture;
  /** Underlying PMREM render target (kept for clean disposal). */
  readonly pmremTarget: THREE.RenderTarget;
  readonly width: number;
  readonly height: number;
  readonly loadMs: number;
}

export interface HdriLoadOptions {
  /**
   * Optional lower-hemisphere (`y < 0` below horizon) radiance multiplier applied to the PMREM
   * environment copy (e.g. `0.15` for dark outdoor asphalt ground bounce when using a pure-sky HDRI).
   * Keeps the raw `equirectTexture` intact for `scene.background`.
   */
  groundBounceAttenuation?: number;
  /**
   * Optional subtle warm horizon highlight ribbon boost around `y ≈ 0` on the PMREM environment copy
   * (e.g. `0.35`) so vertical car doors show crisp dark-road-below / glowing-horizon-above contrast.
   */
  horizonRibbonBoost?: number;
}

export interface ApplyHdriOptions {
  /** Scalar multiplier for `scene.environmentIntensity` (default `1.0`). */
  environmentIntensity?: number;
  /** Horizontal Y-axis rotation in radians applied to `scene.environmentRotation` (and background). */
  rotationY?: number;
  /** When `true`, also assigns the HDRI to `scene.background`. */
  asBackground?: boolean;
  /** Background blurriness in `[0, 1]` when `asBackground` is true (default `0`). */
  backgroundBlurriness?: number;
  /** Scalar multiplier for `scene.backgroundIntensity` when `asBackground` is true (default `1.0`). */
  backgroundIntensity?: number;
  /** Use the PMREM texture instead of raw equirectangular for `scene.background` (default `false`). */
  usePmremForBackground?: boolean;
}

const rawBytesCache = new Map<string, ArrayBuffer>();

/**
 * Decode a Vite-inlined `data:...;base64,...` URI directly in JS (ZERO `fetch()` calls over `file://`),
 * or fetch from local dev server when running under `http://`.
 */
export async function loadOfflineArrayBuffer(url: string): Promise<ArrayBuffer> {
  const cached = rawBytesCache.get(url);
  if (cached) return cached;

  if (url.startsWith('data:')) {
    const commaIdx = url.indexOf(',');
    const b64 = url.slice(commaIdx + 1);
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) {
      bytes[i] = bin.charCodeAt(i);
    }
    rawBytesCache.set(url, bytes.buffer);
    return bytes.buffer;
  }

  const resp = await fetch(url);
  if (!resp.ok) {
    throw new Error(`AutomotiveStudioIBL: failed to load HDRI (${resp.status}): ${url}`);
  }
  const buf = await resp.arrayBuffer();
  rawBytesCache.set(url, buf);
  return buf;
}

/**
 * Parse a 32-bit RLE Radiance `.hdr` buffer directly into a WebGPU + WebGL2 safe
 * `HalfFloatType` equirectangular `DataTexture` using Three.js `HDRLoader`.
 */
export function parseHdrBufferToDataTexture(buffer: ArrayBuffer, name = 'hdri-equirect'): THREE.DataTexture {
  const loader = new HDRLoader();
  loader.setDataType(THREE.HalfFloatType);
  const parsed = loader.parse(buffer);

  const tex = new THREE.DataTexture(
    parsed.data,
    parsed.width,
    parsed.height,
    THREE.RGBAFormat,
    parsed.type,
  );
  tex.name = name;
  tex.mapping = THREE.EquirectangularReflectionMapping;
  tex.colorSpace = THREE.LinearSRGBColorSpace;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.generateMipmaps = false;
  tex.flipY = true;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Build a ground-bounce attenuated copy of an equirectangular HDR `DataTexture` for PMREM generation.
 * Darkens the lower hemisphere (`elev < 0`, dark asphalt/ground bounce) while optionally adding a
 * subtle warm horizon highlight ribbon so vertical glossy automotive panels read with crisp contrast.
 */
function buildGroundAttenuatedEquirect(
  src: THREE.DataTexture,
  groundAtten: number,
  horizonBoost: number,
): THREE.DataTexture {
  const w = src.image.width as number;
  const h = src.image.height as number;
  const srcData = src.image.data as Uint16Array;
  const out = new Uint16Array(srcData.length);

  const smoothstepJs = (e0: number, e1: number, x: number): number => {
    const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
    return t * t * (3 - 2 * t);
  };

  for (let y = 0; y < h; y++) {
    // HDRLoader scanlines: row 0 = +Y zenith, row h/2 = horizon (0), row h-1 = -Y nadir
    const elev = (0.5 - (y + 0.5) / h) * Math.PI;
    // Crisp transition right across horizon from dark asphalt lower bounce to full upper sky
    const skyMix = smoothstepJs(-0.09, 0.035, elev);
    const baseGain = groundAtten + (1 - groundAtten) * skyMix;

    // Subtle warm golden horizon reflection band right along the car shoulder line
    const horizonBell = horizonBoost > 0 ? Math.exp(-Math.pow((elev - 0.03) / 0.055, 2)) * horizonBoost : 0;
    // Cool-charcoal asphalt bounce below horizon; warm golden tint on horizon band
    const rScale = baseGain * (0.94 + 0.06 * skyMix) + horizonBell * 1.28;
    const gScale = baseGain * (0.96 + 0.04 * skyMix) + horizonBell * 0.96;
    const bScale = baseGain * (1.02 - 0.02 * skyMix) + horizonBell * 0.62;

    const rowOff = y * w * 4;
    for (let x = 0; x < w; x++) {
      const o = rowOff + x * 4;
      const r = THREE.DataUtils.fromHalfFloat(srcData[o]) * rScale;
      const g = THREE.DataUtils.fromHalfFloat(srcData[o + 1]) * gScale;
      const b = THREE.DataUtils.fromHalfFloat(srcData[o + 2]) * bScale;
      out[o] = THREE.DataUtils.toHalfFloat(Math.min(65000, r));
      out[o + 1] = THREE.DataUtils.toHalfFloat(Math.min(65000, g));
      out[o + 2] = THREE.DataUtils.toHalfFloat(Math.min(65000, b));
      out[o + 3] = srcData[o + 3];
    }
  }

  const tex = new THREE.DataTexture(out, w, h, THREE.RGBAFormat, THREE.HalfFloatType);
  tex.name = `${src.name}-pmrem-src`;
  tex.mapping = THREE.EquirectangularReflectionMapping;
  tex.colorSpace = THREE.LinearSRGBColorSpace;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.generateMipmaps = false;
  tex.flipY = true;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Q1 Universal Runtime Primitive (`src/runtime/AutomotiveStudioIBL.ts`):
 *
 * Offline-safe real photography HDRI -> PMREM environment loader & manager for WebGPU & WebGL2.
 * - Accepts Vite-inlined `.hdr?url` data URIs so standalone `file://` showcases execute with
 *   0 external network requests and 0 WebGPU/WebGL2 shader/FBO warnings.
 * - Uses `three/webgpu` `PMREMGenerator` + `HalfFloatType` RGBE decoding for identical specular
 *   lobes, smooth curved-body highlight ribbons, and crisp Fresnel reflections across backends.
 */
export class AutomotiveStudioIBL {
  private readonly pmrem: PMREMGenerator;
  private readonly entries = new Map<string, LoadedHdriEntry>();

  constructor(renderer: WebGPURenderer) {
    this.pmrem = new PMREMGenerator(renderer);
  }

  /** Load, parse, and PMREM-prefilter a `.hdr` asset (cached by `id`). */
  async load(id: string, hdrUrl: string, opts: HdriLoadOptions = {}): Promise<LoadedHdriEntry> {
    const existing = this.entries.get(id);
    if (existing) return existing;

    const t0 = performance.now();
    const buffer = await loadOfflineArrayBuffer(hdrUrl);
    const equirectTexture = parseHdrBufferToDataTexture(buffer, `hdri/${id}`);

    const useAtten = opts.groundBounceAttenuation !== undefined || opts.horizonRibbonBoost !== undefined;
    const pmremSrc = useAtten
      ? buildGroundAttenuatedEquirect(
          equirectTexture,
          opts.groundBounceAttenuation ?? 1.0,
          opts.horizonRibbonBoost ?? 0.0,
        )
      : equirectTexture;

    const pmremTarget = this.pmrem.fromEquirectangular(pmremSrc);
    if (pmremSrc !== equirectTexture) {
      pmremSrc.dispose();
    }
    const envMap = pmremTarget.texture;
    envMap.name = `pmrem/${id}`;

    const entry: LoadedHdriEntry = {
      id,
      envMap,
      equirectTexture,
      pmremTarget,
      width: equirectTexture.image.width,
      height: equirectTexture.image.height,
      loadMs: Math.round(performance.now() - t0),
    };
    this.entries.set(id, entry);
    return entry;
  }

  /** Retrieve a previously loaded HDRI entry by ID. */
  get(id: string): LoadedHdriEntry | undefined {
    return this.entries.get(id);
  }

  /** Apply a loaded HDRI entry to `scene.environment` (and optionally `scene.background`). */
  apply(scene: THREE.Scene, entryOrId: string | LoadedHdriEntry, opts: ApplyHdriOptions = {}): void {
    const entry = typeof entryOrId === 'string' ? this.entries.get(entryOrId) : entryOrId;
    if (!entry) {
      throw new Error(`AutomotiveStudioIBL: HDRI "${String(entryOrId)}" is not loaded.`);
    }

    const rotY = opts.rotationY ?? 0;
    scene.environment = entry.envMap;
    scene.environmentIntensity = opts.environmentIntensity ?? 1.0;
    scene.environmentRotation.set(0, rotY, 0);

    if (opts.asBackground) {
      scene.background = opts.usePmremForBackground ? entry.envMap : entry.equirectTexture;
      scene.backgroundBlurriness = opts.backgroundBlurriness ?? 0;
      scene.backgroundIntensity = opts.backgroundIntensity ?? 1.0;
      scene.backgroundRotation.set(0, rotY, 0);
    }
  }

  /** Dispose all PMREM render targets, equirectangular textures, and the generator. */
  dispose(): void {
    for (const entry of this.entries.values()) {
      entry.pmremTarget.dispose();
      entry.equirectTexture.dispose();
    }
    this.entries.clear();
    this.pmrem.dispose();
  }
}

export function createAutomotiveStudioIBL(renderer: WebGPURenderer): AutomotiveStudioIBL {
  return new AutomotiveStudioIBL(renderer);
}
