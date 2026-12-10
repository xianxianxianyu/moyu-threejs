import * as THREE from 'three';
import type { WebGPURenderer } from 'three/webgpu';
import { createAdaptivePostStack, type AdaptivePostStackHandle } from '@/runtime';
import ds from '../../design-system/wukong-tiger.json';

export interface TigerPostOptions {
  enabled?: boolean;
  aa?: 'smaa' | 'fxaa' | 'none';
}

/**
 * R6–R7 Single-MRT Cinematic Post-Processing Stack powered by Q1 `AdaptivePostStack`:
 *   - Half-resolution GTAO (`0.5×`, 8 samples, `litOnly: true` so golden altar stays blazing)
 *   - Scaled selective emissive Bloom (`0.35×`, glowing golden chest altar & braziers)
 *   - Warm desert highlight / cool shadow split-tone grade + AgX + subtle vignette + SMAA
 */
export function createTigerPost(
  renderer: WebGPURenderer,
  scene: THREE.Scene,
  camera: THREE.Camera,
  opts: TigerPostOptions = {},
): AdaptivePostStackHandle {
  const P = ds.atmosphere.post;
  return createAdaptivePostStack(renderer, scene, camera, {
    enabled: opts.enabled ?? true,
    ao: {
      enabled: true,
      resolutionScale: P.aoScale,
      samples: P.aoSamples,
      radius: P.aoRadius,
      strength: P.aoStrength,
      litOnly: true,
    },
    bloom: {
      enabled: true,
      resolutionScale: P.bloomScale,
      strength: P.bloomStrength,
      radius: P.bloomRadius,
      threshold: P.bloomThreshold,
    },
    grade: {
      shadowTint: P.gradeShadows,
      highlightTint: P.gradeHighlights,
      mode: 'multiply',
      lumaRange: [0.04, 0.58],
      contrast: P.contrast,
      saturation: P.saturation,
    },
    vignette: {
      strength: P.vignette,
      shape: 'widescreen',
      inner: 0.55,
      outer: 1.38,
      scale: 1.2,
    },
    aa: opts.aa ?? 'smaa',
    toggleMode: 'bypass',
  });
}
