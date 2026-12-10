import * as THREE from 'three/webgpu';
import ds from '@/design-system/vice-7r.json';
import { AdaptivePostStack } from '@/runtime';

export interface PostInfo {
  enabled: boolean;
  stages: string[];
}

export interface CinematicPostOpts {
  ao: boolean;
  /** Optional override for GTAO sample count (defaults to design-system value). */
  aoSamples?: number;
  /** Optional override for emissive bloom internal resolution scale (defaults to 0.5 / Three.js default). */
  bloomScale?: number;
}

/**
 * R6/R7 cinematic pipeline backed by the unified `AdaptivePostStack` runtime core:
 * MRT(output, emissive, normal) -> half-res GTAO on lit radiance -> emissive-only bloom ->
 * teal/coral split-tone grade -> AgX -> widescreen vignette -> SMAA.
 */
export class CinematicPost {
  readonly info: PostInfo;
  private readonly stack: AdaptivePostStack;

  constructor(renderer: THREE.WebGPURenderer, scene: THREE.Scene, camera: THREE.Camera, opts: CinematicPostOpts) {
    const P = ds.post;
    this.stack = new AdaptivePostStack(renderer, scene, camera, {
      enabled: true,
      toggleMode: 'blend',
      ao: {
        enabled: opts.ao,
        resolutionScale: P.gtao.resolutionScale,
        radius: P.gtao.radius,
        thickness: P.gtao.thickness,
        scale: P.gtao.scale,
        samples: opts.aoSamples ?? P.gtao.samples,
        litOnly: true,
      },
      bloom: {
        enabled: true,
        resolutionScale: opts.bloomScale,
        strength: P.bloom.strength,
        radius: P.bloom.radius,
        threshold: P.bloom.threshold,
      },
      grade: {
        mode: 'weighted',
        shadowTint: P.grade.shadowTint,
        highlightTint: P.grade.highlightTint,
        amount: P.grade.amount,
        shadowBoost: 2.2,
        highlightBoost: 1.6,
        lumaRange: [0.02, 0.6],
        saturation: P.grade.saturation,
        contrast: P.grade.contrast,
      },
      vignette: {
        shape: 'widescreen',
        inner: P.vignette.radius,
        outer: 1.35,
        scale: 1.25,
        strength: P.vignette.strength,
      },
      aa: 'smaa',
    });
    this.info = { enabled: true, stages: [...this.stack.stages] };
  }

  setEnabled(on: boolean) {
    this.stack.setEnabled(on);
    this.info.enabled = on;
  }

  render() {
    this.stack.render();
  }
}
