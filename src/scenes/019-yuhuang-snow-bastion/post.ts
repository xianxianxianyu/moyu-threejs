import type * as THREE from 'three';
import type { WebGPURenderer } from 'three/webgpu';
import {
  CouplingPostStack,
  createCouplingPostStack,
  type AdaptivePostStackHandle,
} from '@/runtime';

export interface YuhuangPostOptions {
  readonly enabled?: boolean;
  readonly aoScale?: number;
  readonly aoSamples?: number;
  readonly ssgiScale?: number;
  readonly ssrScale?: number;
  readonly godraysScale?: number;
  readonly bloomScale?: number;
  readonly lensScale?: number;
  readonly aa?: 'smaa' | 'fxaa' | 'none';
}

/**
 * Photoreal Coupling Post Stack (`019-yuhuang-snow-bastion`):
 * - Tight contact-crease GTAO keeping masonry & snowbank seams grounded without black moats.
 * - SSGI indirect warm/cool color bleed + Fresnel SSR on frozen moat ice & glazed green roof tiles.
 * - Low `14deg` winter volumetric solar godrays & Karis firefly-clamped selective HDR bloom
 *   (threshold `2.4` so snow stays clean while `2200K` lanterns & charcoal embers glow warmly).
 * - Cool-indigo shadow / warm-amber highlight AgX filmic grade.
 */
export function createYuhuangPost(
  renderer: WebGPURenderer,
  scene: THREE.Scene,
  camera: THREE.Camera,
  opts: YuhuangPostOptions = {},
): CouplingPostStack & AdaptivePostStackHandle {
  return createCouplingPostStack(renderer, scene, camera, {
    mode: 'photoreal-coupling',
    enabled: opts.enabled ?? true,
    toggleMode: 'bypass',
    ao: {
      enabled: true,
      resolutionScale: opts.aoScale ?? 0.65,
      samples: opts.aoSamples ?? 14,
      radius: 0.38,
      scale: 2.35,
      thickness: 0.60,
      strength: 0.78,
      litOnly: false,
    },
    ssgi: {
      enabled: true,
      resolutionScale: opts.ssgiScale ?? 0.35,
      radius: 3.4,
      intensity: 0.28,
      saturationBoost: 1.58,
    },
    ssr: {
      enabled: true,
      resolutionScale: opts.ssrScale ?? 0.35,
      maxDistance: 18.0,
      thickness: 0.48,
      intensity: 0.62,
      maxRoughness: 0.42,
    },
    godrays: {
      enabled: true,
      resolutionScale: opts.godraysScale ?? 0.32,
      intensity: 0.042,
      decay: 0.90,
      sunColor: '#ffebd0',
    },
    bloom: {
      enabled: true,
      resolutionScale: opts.bloomScale ?? 0.35,
      strength: 0.18,
      radius: 0.22,
      threshold: 2.4,
    },
    lens: {
      resolutionScale: opts.lensScale,
      dofEnabled: true,
      focusDistance: 16.5,
      focalRange: 85.0,
      bokehRadiusPx: 0.38,
      halationEnabled: true,
      halationStrength: 0.18,
      halationThreshold: 0.88,
      halationColor: '#ff9c54',
      halationSpreadPx: 1.25,
      grainStrength: 0.008,
    },
    grade: {
      mode: 'multiply',
      shadowTint: '#a8cdf8',
      highlightTint: '#f4f8ff',
      lumaRange: [0.008, 0.064],
      saturation: 1.05,
      contrast: 1.03,
    },
    vignette: {
      shape: 'widescreen',
      inner: 0.62,
      outer: 1.30,
      scale: 1.24,
      strength: 0.055,
    },
    stratifiedMist: {
      enabled: true,
      bands: [
        // Frozen moat valley mist hugging the -5.6m moat channel below +5.4m ramparts
        { baseY: -6.2, topY: -0.6, density: 0.0115, color: '#c4d8ec' },
        // Delicate lower courtyard separation veil
        { baseY: 2.35, topY: 3.65, density: 0.0011, color: '#cedced' },
        // Light upper spindrift above ramparts
        { baseY: 5.4, topY: 11.2, density: 0.0007, color: '#d8e4f2' },
      ],
      mieG: 0.62,
      mieStrength: 0.24,
      aerialStartM: 145.0,
      aerialMaxOpacity: 0.34,
      sunColor: '#ffe0b0',
      aerialColor: '#b9cce0',
      skyDistanceM: 210.0,
      nearFadeStartM: 3.5,
    },
    aa: opts.aa ?? 'smaa',
  });
}
