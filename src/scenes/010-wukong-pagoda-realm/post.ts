import * as THREE from 'three';
import type { WebGPURenderer } from 'three/webgpu';
import ds from '@/design-system/wukong-pagoda.json';
import { createAdaptivePostStack, type AdaptivePostStackHandle } from '@/runtime';

export type PagodaPostHandle = AdaptivePostStackHandle;

export interface PagodaPostOpts {
  enabled?: boolean;
  aoScale?: number;
  aoSamples?: number;
  bloomScale?: number;
  aa?: 'smaa' | 'fxaa' | 'none';
}

/**
 * Q1 AdaptivePostStack wired with `wukong-pagoda.json` tokens:
 * Half-res GTAO (0.5×, 8 samples), scaled selective emissive bloom (0.35×),
 * subtle cool-shadow / warm-highlight split-tone grade, AgX, radial vignette, and SMAA.
 */
export function createPagodaPost(
  renderer: WebGPURenderer,
  scene: THREE.Scene,
  camera: THREE.Camera,
  opts: PagodaPostOpts = {},
): PagodaPostHandle {
  const P = ds.atmosphere.post;
  return createAdaptivePostStack(renderer, scene, camera, {
    enabled: opts.enabled ?? true,
    toggleMode: 'bypass',
    ao: {
      enabled: true,
      resolutionScale: opts.aoScale ?? 0.5,
      radius: P.aoRadius,
      samples: opts.aoSamples ?? 8,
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
      lumaRange: [0.02, 0.52],
    },
    vignette: {
      shape: 'radial',
      inner: 0.38,
      outer: 0.98,
      scale: 1.38,
      strength: P.vignette,
    },
    aa: opts.aa ?? 'smaa',
  });
}
