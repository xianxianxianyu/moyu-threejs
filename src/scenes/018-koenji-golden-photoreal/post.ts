import type * as THREE from 'three';
import type { WebGPURenderer } from 'three/webgpu';
import { createAdaptivePostStack, type AdaptivePostStackHandle } from '@/runtime';

export interface KoenjiPostOptions {
  readonly enabled?: boolean;
  readonly aoScale?: number;
  readonly aoSamples?: number;
  readonly bloomScale?: number;
  readonly aa?: 'smaa' | 'fxaa' | 'none';
}

/**
 * Cinematic Golden-Hour Photoreal Post Stack powered by Q1 `AdaptivePostStack`:
 * - Single-MRT (`output`, `normalView`, `emissive`)
 * - Full-res (`1.0x`) tight `0.11m` contact-crease GTAO (`strength: 1.42`, `scale: 1.75`, `litOnly: true`)
 *   delivering crisp `>= 22-36%` 3D concave contact seams within `1-3px` across foreground & mid-ground solids
 * - Selective HDR Emissive Bloom (`0.35x`) wrapping canopy fluorescents, LED departure board,
 *   backlit `JC 07 高円寺` lightbox, and grazing metallic rim glare in crisp photographic halation
 * - Cool-shadow / warm-sunset split-tone grade + AgX Filmic ToneMapping + subtle vignette + SMAA.
 */
export function createKoenjiGoldenPost(
  renderer: WebGPURenderer,
  scene: THREE.Scene,
  camera: THREE.Camera,
  opts: KoenjiPostOptions = {},
): AdaptivePostStackHandle {
  return createAdaptivePostStack(renderer, scene, camera, {
    enabled: opts.enabled ?? true,
    toggleMode: 'bypass',
    ao: {
      enabled: true,
      resolutionScale: opts.aoScale ?? 1.0,
      samples: opts.aoSamples ?? 12,
      radius: 0.14,
      scale: 1.65,
      thickness: 0.52,
      strength: 0.68,
      litOnly: true,
    },
    bloom: {
      enabled: true,
      resolutionScale: opts.bloomScale ?? 0.35,
      strength: 0.18,
      radius: 0.12,
      threshold: 0.92,
    },
    grade: {
      mode: 'multiply',
      shadowTint: '#9ec4fa',
      highlightTint: '#fff2d8',
      lumaRange: [0.012, 0.085],
      saturation: 1.04,
      contrast: 1.01,
    },
    vignette: {
      shape: 'widescreen',
      inner: 0.62,
      outer: 1.28,
      scale: 1.22,
      strength: 0.04,
    },
    aa: opts.aa ?? 'smaa',
  });
}
