import * as THREE from 'three';
import type { WebGPURenderer } from 'three/webgpu';
import ds from '@/design-system/wukong-thunderclap.json';
import { createAdaptivePostStack, type AdaptivePostStackHandle } from '@/runtime';

export interface ThunderclapPostOpts {
  enabled?: boolean;
  aoScale?: number;
  aoSamples?: number;
  bloomScale?: number;
  aa?: 'smaa' | 'fxaa' | 'none';
}

/**
 * R6/R7 Cinematic Post Stack powered by Q1 `AdaptivePostStack`:
 * Single-MRT (`output`, `normalView`, `emissive`), half-res GTAO (`0.5x`, 8 samples),
 * scaled selective emissive bloom (`0.35x` for hanging lantern flames & sanctuary altar),
 * alpine cool-shadow / warm-highlight split-tone grade, AgX, subtle vignette, and SMAA.
 */
export function createThunderclapPost(
  renderer: WebGPURenderer,
  scene: THREE.Scene,
  camera: THREE.Camera,
  opts: ThunderclapPostOpts = {},
): AdaptivePostStackHandle {
  const P = ds.atmosphere.post;
  return createAdaptivePostStack(renderer, scene, camera, {
    enabled: opts.enabled ?? true,
    toggleMode: 'bypass',
    ao: {
      enabled: true,
      resolutionScale: opts.aoScale ?? 0.5,
      samples: opts.aoSamples ?? 8,
      radius: P.aoRadius,
      strength: P.aoStrength,
      litOnly: true,
    },
    bloom: {
      enabled: true,
      resolutionScale: opts.bloomScale ?? 0.35,
      strength: P.bloomStrength,
      radius: P.bloomRadius,
      threshold: P.bloomThreshold,
    },
    grade: {
      mode: 'multiply',
      shadowTint: P.gradeShadows,
      highlightTint: P.gradeHighlights,
      lumaRange: [0.04, 0.62],
    },
    vignette: {
      shape: 'radial',
      inner: 0.38,
      outer: 0.96,
      scale: 1.38,
      strength: P.vignette,
    },
    aa: opts.aa ?? 'smaa',
  });
}
