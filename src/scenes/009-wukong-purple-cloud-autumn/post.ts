import * as THREE from 'three';
import type { WebGPURenderer } from 'three/webgpu';
import { createAdaptivePostStack, type AdaptivePostStackHandle } from '@/runtime';
import ds from '@/design-system/wukong-purple-cloud.json';

export type PurpleCloudPost = AdaptivePostStackHandle;

export interface PurpleCloudPostOpts {
  enabled?: boolean;
  aoScale?: number;
  aoSamples?: number;
  aoOff?: boolean;
  bloomScale?: number;
  bloomOff?: boolean;
  aa?: 'smaa' | 'fxaa' | 'none';
}

/**
 * R6/R7 Cinematic Post Stack powered by Q1 `AdaptivePostStack`:
 * Single-MRT (`output`, `normalView`, `emissive`), 0.5x half-res GTAO, 0.35x selective emissive bloom,
 * warm/cool autumn split-tone grade, AgX, subtle radial vignette, and full-res SMAA.
 */
export function createPurpleCloudPost(
  renderer: WebGPURenderer,
  scene: THREE.Scene,
  camera: THREE.Camera,
  opts: PurpleCloudPostOpts = {},
): PurpleCloudPost {
  const P = ds.atmosphere.post;
  return createAdaptivePostStack(renderer, scene, camera, {
    enabled: opts.enabled ?? true,
    toggleMode: 'bypass',
    ao: {
      enabled: !opts.aoOff,
      resolutionScale: opts.aoScale ?? 0.42,
      radius: P.aoRadius,
      samples: opts.aoSamples ?? 6,
      strength: P.aoStrength,
      litOnly: false,
    },
    bloom: {
      enabled: !opts.bloomOff,
      resolutionScale: opts.bloomScale ?? 0.35,
      strength: P.bloomStrength,
      radius: P.bloomRadius,
      threshold: P.bloomThreshold,
    },
    grade: {
      mode: 'multiply',
      shadowTint: P.gradeShadows,
      highlightTint: P.gradeHighlights,
      lumaRange: [0.04, 0.58],
      saturation: 1.18,
      contrast: 1.07,
    },
    vignette: {
      shape: 'radial',
      inner: 0.38,
      outer: 0.96,
      scale: 1.414,
      strength: P.vignette,
    },
    aa: opts.aa ?? 'fxaa',
  });
}
