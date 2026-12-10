import * as THREE from 'three';
import { RenderPipeline, type WebGPURenderer } from 'three/webgpu';
import {
  clamp,
  dot,
  emissive,
  float,
  length,
  luminance,
  mix,
  mrt,
  normalView,
  output,
  pass,
  renderOutput,
  saturate,
  screenUV,
  smoothstep,
  uniform,
  vec2,
  vec3,
  vec4,
} from 'three/tsl';
import { ao } from 'three/addons/tsl/display/GTAONode.js';
import { bloom } from 'three/addons/tsl/display/BloomNode.js';
import { smaa } from 'three/addons/tsl/display/SMAANode.js';
import { fxaa } from 'three/addons/tsl/display/FXAANode.js';

export type QualityPreset = 'native' | 'balanced' | 'perf';

export const QUALITY_PRESET_ORDER: ReadonlyArray<QualityPreset> = ['native', 'balanced', 'perf'];

export const QUALITY_PRESET_LABELS: Readonly<Record<QualityPreset, string>> = {
  native: 'Native Retina (2.0×)',
  balanced: 'Balanced (1.5×)',
  perf: 'Performance (1.0×)',
};

export const QUALITY_DPR_CAPS: Readonly<Record<QualityPreset, number>> = {
  native: 2,
  balanced: 1.5,
  perf: 1,
};

/** Compute effective devicePixelRatio for a transparent Quality preset (no silent downscaling on `'native'`). */
export function effectiveDprForQuality(mode: QualityPreset, hostDpr = typeof window !== 'undefined' ? window.devicePixelRatio : 1): number {
  return Math.min(hostDpr || 1, QUALITY_DPR_CAPS[mode]);
}

export function nextQualityPreset(current: QualityPreset): QualityPreset {
  return QUALITY_PRESET_ORDER[(QUALITY_PRESET_ORDER.indexOf(current) + 1) % QUALITY_PRESET_ORDER.length];
}

export interface AdaptiveGTAOConfig {
  enabled?: boolean;
  /** Resolution scale (0.5 = half-res AAA standard; 1.0 = full-res). */
  resolutionScale?: number;
  samples?: number;
  radius?: number;
  strength?: number;
  thickness?: number;
  scale?: number;
  /** Apply AO only to lit (non-emissive) radiance so emissive neons/lanterns stay crisp. */
  litOnly?: boolean;
}

export interface AdaptiveBloomConfig {
  enabled?: boolean;
  /** Internal bloom resolution scale (0.35 = fast wide-radius selective bloom). */
  resolutionScale?: number;
  strength?: number;
  radius?: number;
  threshold?: number;
}

export interface AdaptiveGradeConfig {
  shadowTint: string;
  highlightTint: string;
  /** Blend mode: `'multiply'` multiplies color directly by shadow/highlight tint; `'weighted'` blends around white with `amount`. */
  mode?: 'multiply' | 'weighted';
  /** Weight used when `mode === 'weighted'`. */
  amount?: number;
  shadowBoost?: number;
  highlightBoost?: number;
  lumaRange?: [number, number];
  saturation?: number;
  contrast?: number;
}

export interface AdaptiveVignetteConfig {
  strength: number;
  /** `'radial'` = standard radial vignette; `'widescreen'` = 16:9 aspect-corrected vignette. */
  shape?: 'radial' | 'widescreen';
  inner?: number;
  outer?: number;
  scale?: number;
}

export interface AdaptivePostStackOptions {
  enabled?: boolean;
  ao?: AdaptiveGTAOConfig;
  bloom?: AdaptiveBloomConfig;
  grade?: AdaptiveGradeConfig;
  vignette?: AdaptiveVignetteConfig;
  aa?: 'smaa' | 'fxaa' | 'none';
  /**
   * Toggle behavior:
   * - `'bypass'` (default): when disabled, calls `renderer.render(scene, camera)` directly (0 post cost).
   * - `'blend'`: keeps the pipeline active and blends to `renderOutput(color)` via a uniform.
   */
  toggleMode?: 'bypass' | 'blend';
}

export interface AdaptivePostStackHandle {
  readonly enabled: boolean;
  readonly stages: ReadonlyArray<string>;
  setEnabled(on: boolean): void;
  render(): void;
}

function hexLinear(hex: string) {
  const c = new THREE.Color(hex);
  return vec3(c.r, c.g, c.b);
}

/**
 * Unified single-MRT cinematic post-processing stack for WebGPU & WebGL2:
 *   MRT (`output`, `normalView`, `emissive`)
 *   -> Half-resolution GTAO (`0.5×`, 8 samples by default)
 *   -> Scaled selective Emissive Bloom (`0.35×` by default)
 *   -> Split-tone grade + AgX `renderOutput` + Vignette
 *   -> Full-resolution SMAA (or FXAA / none)
 */
export class AdaptivePostStack implements AdaptivePostStackHandle {
  readonly stages: ReadonlyArray<string>;
  private readonly renderer: WebGPURenderer;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.Camera;
  private readonly pipeline: RenderPipeline;
  private readonly toggleMode: 'bypass' | 'blend';
  private readonly enabledUniform = uniform(1);
  private _enabled: boolean;

  constructor(
    renderer: WebGPURenderer,
    scene: THREE.Scene,
    camera: THREE.Camera,
    opts: AdaptivePostStackOptions = {},
  ) {
    this.renderer = renderer;
    this.scene = scene;
    this.camera = camera;
    this.toggleMode = opts.toggleMode ?? 'bypass';
    this._enabled = opts.enabled ?? true;
    this.enabledUniform.value = this._enabled ? 1 : 0;

    const aoCfg = opts.ao ?? {};
    const bloomCfg = opts.bloom ?? {};
    const aaMode = opts.aa ?? 'smaa';
    const stages: string[] = ['mrt(output,emissive,normal)'];

    const scenePass = pass(scene, camera);
    scenePass.setMRT(mrt({ output, normal: normalView, glow: vec4(emissive, 1) }));
    const color = scenePass.getTextureNode('output');
    const depth = scenePass.getTextureNode('depth');
    const normal = scenePass.getTextureNode('normal');
    const glowTex = scenePass.getTextureNode('glow');

    const litOnly = aoCfg.litOnly ?? false;
    let c = litOnly ? color.rgb.sub(glowTex.rgb).max(0) : color.rgb;

    if (aoCfg.enabled !== false) {
      const aoPass = ao(depth, normal, camera);
      aoPass.resolutionScale = aoCfg.resolutionScale ?? 0.5;
      if (aoCfg.radius !== undefined) aoPass.radius.value = aoCfg.radius;
      if (aoCfg.thickness !== undefined) aoPass.thickness.value = aoCfg.thickness;
      if (aoCfg.scale !== undefined) aoPass.scale.value = aoCfg.scale;
      aoPass.samples.value = aoCfg.samples ?? 8;
      const aoVal = aoPass.getTextureNode().r;
      const occ = aoCfg.strength !== undefined ? mix(float(1), aoVal, aoCfg.strength) : aoVal;
      c = c.mul(occ);
      stages.push('gtao');
    }

    if (litOnly) c = c.add(glowTex.rgb);

    if (bloomCfg.enabled !== false) {
      const bl = bloom(glowTex, bloomCfg.strength ?? 0.45, bloomCfg.radius ?? 0.4, bloomCfg.threshold ?? 0.85);
      if (bloomCfg.resolutionScale !== undefined) {
        bl.setResolutionScale(bloomCfg.resolutionScale);
      }
      c = c.add(bl.rgb);
      stages.push('bloom(emissive)');
    }

    if (opts.grade) {
      const g = opts.grade;
      const [lo, hi] = g.lumaRange ?? [0.02, 0.5];
      if (g.mode === 'weighted') {
        const Y = dot(c, vec3(0.2126, 0.7152, 0.0722));
        const t = smoothstep(lo, hi, Y);
        const amt = g.amount ?? 0.2;
        const shTint = mix(vec3(1), hexLinear(g.shadowTint).mul(g.shadowBoost ?? 2.2), amt);
        const hiTint = mix(vec3(1), hexLinear(g.highlightTint).mul(g.highlightBoost ?? 1.6), amt);
        c = c.mul(mix(shTint, hiTint, t));
        if (g.saturation !== undefined) c = mix(vec3(Y), c, g.saturation);
      } else {
        c = c.mul(mix(hexLinear(g.shadowTint), hexLinear(g.highlightTint), smoothstep(lo, hi, luminance(c))));
      }
      stages.push('grade');
    }

    let ldr = renderOutput(vec4(c, 1)).rgb;
    if (opts.grade?.contrast !== undefined) {
      ldr = saturate(ldr.sub(0.5).mul(opts.grade.contrast).add(0.5));
    }

    if (opts.vignette && opts.vignette.strength > 0) {
      const v = opts.vignette;
      const vig = v.shape === 'widescreen'
        ? float(1).sub(
            smoothstep(v.inner ?? 0.5, v.outer ?? 1.35, length(screenUV.sub(0.5).mul(vec2(1.778, 1))).mul(v.scale ?? 1.25)).mul(v.strength),
          )
        : float(1).sub(
            smoothstep(v.inner ?? 0.35, v.outer ?? 0.95, length(screenUV.sub(0.5)).mul(v.scale ?? 1.414)).mul(v.strength),
          );
      ldr = clamp(ldr.mul(vig), 0, 1);
      stages.push('agx+vignette');
    } else {
      stages.push('agx');
    }

    const graded = vec4(ldr, 1);
    const finalLdr = this.toggleMode === 'blend' ? mix(renderOutput(color), graded, this.enabledUniform) : graded;

    const pipeline = new RenderPipeline(renderer);
    pipeline.outputColorTransform = false;
    pipeline.outputNode = aaMode === 'smaa' ? smaa(finalLdr) : aaMode === 'fxaa' ? fxaa(finalLdr) : finalLdr;
    if (aaMode !== 'none') stages.push(aaMode);

    this.pipeline = pipeline;
    this.stages = stages;
  }

  get enabled(): boolean {
    return this._enabled;
  }

  setEnabled(on: boolean): void {
    this._enabled = on;
    this.enabledUniform.value = on ? 1 : 0;
  }

  render(): void {
    if (this.toggleMode === 'bypass' && !this._enabled) {
      this.renderer.render(this.scene, this.camera);
    } else {
      this.pipeline.render();
    }
  }
}

export function createAdaptivePostStack(
  renderer: WebGPURenderer,
  scene: THREE.Scene,
  camera: THREE.Camera,
  opts: AdaptivePostStackOptions = {},
): AdaptivePostStack {
  return new AdaptivePostStack(renderer, scene, camera, opts);
}
