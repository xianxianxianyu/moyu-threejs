import type * as THREE from 'three';
import type { WebGPURenderer } from 'three/webgpu';
import { createAdaptivePostStack, type AdaptivePostStack } from '@/runtime';
import ds from '@/design-system/hypercar-track-lookdev.json';

/**
 * Wire Q1 `AdaptivePostStack` (half-res GTAO, 0.35× selective emissive bloom, weighted split-tone
 * grade, AgX output, widescreen vignette, SMAA) using `src/design-system/hypercar-track-lookdev.json`.
 */
export function createHypercarPost(
  renderer: WebGPURenderer,
  scene: THREE.Scene,
  camera: THREE.Camera,
  opts: { enabled?: boolean } = {},
): AdaptivePostStack {
  const p = ds.post;
  return createAdaptivePostStack(renderer, scene, camera, {
    enabled: opts.enabled ?? true,
    ao: {
      enabled: p.ao.enabled,
      resolutionScale: p.ao.resolutionScale,
      samples: p.ao.samples,
      radius: p.ao.radius,
      strength: p.ao.strength,
      thickness: p.ao.thickness,
      scale: p.ao.scale,
      litOnly: p.ao.litOnly,
    },
    bloom: {
      enabled: p.bloom.enabled,
      resolutionScale: p.bloom.resolutionScale,
      strength: p.bloom.strength,
      radius: p.bloom.radius,
      threshold: p.bloom.threshold,
    },
    grade: {
      shadowTint: p.grade.shadowTint,
      highlightTint: p.grade.highlightTint,
      mode: 'weighted',
      amount: p.grade.amount,
      shadowBoost: p.grade.shadowBoost,
      highlightBoost: p.grade.highlightBoost,
      lumaRange: [p.grade.lumaRange[0], p.grade.lumaRange[1]],
      saturation: p.grade.saturation,
      contrast: p.grade.contrast,
    },
    vignette: {
      strength: p.vignette.strength,
      shape: 'widescreen',
      inner: p.vignette.inner,
      outer: p.vignette.outer,
      scale: p.vignette.scale,
    },
    aa: 'smaa',
    toggleMode: 'bypass',
  });
}
