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
  async load(id: string, hdrUrl: string): Promise<LoadedHdriEntry> {
    const existing = this.entries.get(id);
    if (existing) return existing;

    const t0 = performance.now();
    const buffer = await loadOfflineArrayBuffer(hdrUrl);
    const equirectTexture = parseHdrBufferToDataTexture(buffer, `hdri/${id}`);
    const pmremTarget = this.pmrem.fromEquirectangular(equirectTexture);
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
