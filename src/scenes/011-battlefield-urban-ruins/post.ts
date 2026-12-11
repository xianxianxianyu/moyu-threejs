import * as THREE from 'three';
import type { WebGPURenderer } from 'three/webgpu';
import ds from '@/design-system/battlefield-urban-ruins.json';
import { createAdaptivePostStack, type AdaptivePostStackHandle } from '@/runtime';

export interface BattlefieldPostOpts {
  enabled?: boolean;
  aoScale?: number;
  aoSamples?: number;
  bloomScale?: number;
  aa?: 'smaa' | 'fxaa' | 'none';
}

/**
 * R6/R7 Cinematic Frostbite-Grade Post Stack powered by Q1 `AdaptivePostStack`:
 * Single-MRT (`output`, `normalView`, `emissive`), half-res GTAO (`0.5x`, 8 samples),
 * scaled selective emissive bloom (`0.35x` driven strictly by rooftop fire & embers),
 * tactical cool-slate shadow / warm-khaki highlight split-tone grade, AgX, vignette, and SMAA.
 */
export function createBattlefieldPost(
  renderer: WebGPURenderer,
  scene: THREE.Scene,
  camera: THREE.Camera,
  opts: BattlefieldPostOpts = {},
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
      lumaRange: [0.04, 0.68],
      saturation: 0.86,
      contrast: 1.12,
    },
    vignette: {
      shape: 'radial',
      inner: 0.36,
      outer: 0.96,
      scale: 1.34,
      strength: P.vignette,
    },
    aa: opts.aa ?? 'smaa',
  });
}
