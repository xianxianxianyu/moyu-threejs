import * as THREE from 'three/webgpu';
import ds from '@/design-system/anime-6r.json';
import { AdaptivePostStack } from '@/runtime';
import { registerPostFactory } from './main';

export interface PostInfo {
  enabled: boolean;
  stages: string[];
}

export interface ShinkaiPostOptions {
  ao?: boolean;
  aoSamples?: number;
  bloomScale?: number;
}

/**
 * R6/R7 Makoto Shinkai Single-MRT Post Stack backed by L1 `AdaptivePostStack` (`@/runtime`):
 * - Half-res GTAO (`0.5x`, light strength so shadows stay luminous cobalt-violet, NEVER muddy dark!)
 * - Scaled soft dreamy highlight/rainbow Bloom (`0.35x`)
 * - Warm-apricot highlight / cool-cobalt shadow split-tone grade + anime chroma saturation
 * - Subtle atmospheric vignette + full-res SMAA
 */
export class ShinkaiPost {
  readonly info: PostInfo;
  private readonly stack: AdaptivePostStack;

  constructor(
    renderer: THREE.WebGPURenderer,
    scene: THREE.Scene,
    camera: THREE.Camera,
    opts: ShinkaiPostOptions = {},
  ) {
    const P = ds.post;
    this.stack = new AdaptivePostStack(renderer, scene, camera, {
      enabled: true,
      toggleMode: 'bypass',
      ao: {
        enabled: opts.ao ?? true,
        resolutionScale: 0.5,
        samples: opts.aoSamples ?? 8,
        radius: P.aoRadius,
        strength: P.aoStrength,
        thickness: 0.75,
        scale: 0.85,
        litOnly: true,
      },
      bloom: {
        enabled: true,
        resolutionScale: opts.bloomScale ?? 0.35,
        strength: 0.32,
        radius: 0.56,
        threshold: 0.52,
      },
      grade: {
        mode: 'weighted',
        shadowTint: P.gradeShadows,
        highlightTint: P.gradeHighlights,
        amount: 0.28,
        shadowBoost: 1.38,
        highlightBoost: 1.28,
        lumaRange: [0.04, 0.78],
        saturation: 1.22,
        contrast: 1.05,
      },
      vignette: {
        shape: 'widescreen',
        inner: 0.52,
        outer: 1.38,
        scale: 1.18,
        strength: P.vignetteStrength,
      },
      aa: 'smaa',
    });
    this.info = { enabled: true, stages: [...this.stack.stages] };
  }

  setEnabled(on: boolean): void {
    this.stack.setEnabled(on);
    this.info.enabled = on;
  }

  render(): void {
    this.stack.render();
  }
}

export function initPost006(): void {
  registerPostFactory((renderer, scene, camera) => new ShinkaiPost(renderer, scene, camera));
}
