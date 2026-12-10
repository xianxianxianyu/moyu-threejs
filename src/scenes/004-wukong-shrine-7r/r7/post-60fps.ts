import * as THREE from 'three';
import type { WebGPURenderer } from 'three/webgpu';
import ds from '../../../design-system/wukong-7r.json';
import { createAdaptivePostStack, type AdaptivePostStackHandle } from '../../../runtime';

export type Post60 = AdaptivePostStackHandle;

export interface Post60Opts {
  enabled?: boolean;
  /** GTAO resolution scale (1.0 original -> 0.5 half-res AAA standard). */
  aoScale?: number;
  /** GTAO sample count (16 original -> 8). */
  aoSamples?: number;
  /** Disable AO for ablation testing only. */
  aoOff?: boolean;
  /** Bloom internal resolution scale (0.5 original -> 0.35 or 0.25). */
  bloomScale?: number;
  /** Disable Bloom for ablation testing only. */
  bloomOff?: boolean;
  /** Anti-aliasing mode: 'smaa' (3-pass HalfFloat), 'fxaa' (1-pass), or 'none'. */
  aa?: 'smaa' | 'fxaa' | 'none';
}

/**
 * R7 60fps cinematic post pipeline backed by the unified `AdaptivePostStack` runtime core:
 * Full MRT selective emissive bloom, half-res GTAO contact occlusion, split-tone grade, AgX,
 * vignette, and full-resolution SMAA enabled by default.
 */
export function createPost60(
  renderer: WebGPURenderer,
  scene: THREE.Scene,
  camera: THREE.Camera,
  opts: Post60Opts = {},
): Post60 {
  const P = ds.atmosphere.post;
  return createAdaptivePostStack(renderer, scene, camera, {
    enabled: opts.enabled ?? true,
    toggleMode: 'bypass',
    ao: {
      enabled: !opts.aoOff,
      resolutionScale: opts.aoScale ?? 0.5,
      radius: P.aoRadius,
      samples: opts.aoSamples ?? 8,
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
      lumaRange: [0.02, 0.5],
    },
    vignette: {
      shape: 'radial',
      inner: 0.35,
      outer: 0.95,
      scale: 1.414,
      strength: P.vignette,
    },
    aa: opts.aa ?? 'smaa',
  });
}
