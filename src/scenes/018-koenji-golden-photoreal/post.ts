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
 * Single-MRT (`output`, `normalView`, `emissive`), half-res GTAO (`0.5x`, 8 samples, `litOnly: true`
 * so glowing fluorescent tubes & LED departure matrices stay crisp), selective emissive bloom (`0.35x`),
 * cool-canopy shadow / warm-sunset highlight split-tone grade, AgX tone mapping, vignette, and SMAA.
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
      resolutionScale: opts.aoScale ?? 0.5,
      samples: opts.aoSamples ?? 8,
      radius: 0.42,
      strength: 0.68,
      litOnly: true,
    },
    bloom: {
      enabled: true,
      resolutionScale: opts.bloomScale ?? 0.35,
      strength: 0.24,
      radius: 0.42,
      threshold: 0.72,
    },
    grade: {
      mode: 'multiply',
      shadowTint: '#c8d6e8',
      highlightTint: '#fff2de',
      lumaRange: [0.04, 0.76],
      saturation: 1.02,
      contrast: 1.06,
    },
    vignette: {
      shape: 'widescreen',
      inner: 0.44,
      outer: 0.98,
      scale: 1.25,
      strength: 0.16,
    },
    aa: opts.aa ?? 'smaa',
  });
}
