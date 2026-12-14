import type * as THREE from 'three';
import type { WebGPURenderer } from 'three/webgpu';
import {
  CouplingPostStack,
  createCouplingPostStack,
  type AdaptivePostStackHandle,
} from '@/runtime';

export interface KoenjiPostOptions {
  readonly enabled?: boolean;
  readonly aoScale?: number;
  readonly aoSamples?: number;
  readonly ssgiScale?: number;
  readonly ssrScale?: number;
  readonly godraysScale?: number;
  readonly bloomScale?: number;
  readonly aa?: 'smaa' | 'fxaa' | 'none';
}

/**
 * N-Body Cross-Boundary Photoreal Coupling Post Stack (`CouplingPostStack({ mode: 'photoreal-coupling' })`):
 * - Single-MRT (`output`, `normalView+roughness`, `emissive+metalness`)
 * - Tight Contact-Crease GTAO (`radius: 0.14m`, `litOnly: true`) preserving razor-sharp `1-3px` `>= 16-36%`
 *   concave solid contact seams
 * - Half-res Screen-Space Indirect Bounce (`SSGI`) bleeding warm golden-hour floor & ballast radiance onto
 *   vertical recycling bins, vending machines, screen-door cabinets, E233 lower body, pillars, and facades
 * - Half-res Fresnel Screen-Space Reflections (`SSR`) reflecting yellow tactile Braille strips, colorful glowing
 *   beverage cans, Chuo vermilion stripes, and overhead fluorescent tubes in worn platform tiles & train/gate glass
 * - Sunset `19deg` Volumetric Solar Godrays wrapping dark steel canopy rafters & catenary masts
 * - Physical Camera Lens (`Micro-DOF` focused down the active platform corridor + warm red-amber `Film Halation`
 *   highlight bleed softening digital cutout edges cleanly into `[1.25, 4.5]px` + subtle silver-halide film grain)
 * - Cool-shadow / warm-sunset split-tone grade + AgX Filmic ToneMapping + subtle widescreen vignette + SMAA.
 */
export function createKoenjiGoldenPost(
  renderer: WebGPURenderer,
  scene: THREE.Scene,
  camera: THREE.Camera,
  opts: KoenjiPostOptions = {},
): CouplingPostStack & AdaptivePostStackHandle {
  return createCouplingPostStack(renderer, scene, camera, {
    mode: 'photoreal-coupling',
    enabled: opts.enabled ?? true,
    toggleMode: 'bypass',
    ao: {
      enabled: true,
      resolutionScale: opts.aoScale ?? 1.0,
      samples: opts.aoSamples ?? 24,
      radius: 0.13,
      scale: 2.6,
      thickness: 0.57,
      strength: 0.82,
      litOnly: false,
    },
    ssgi: {
      enabled: true,
      resolutionScale: opts.ssgiScale ?? 0.35,
      radius: 2.5,
      intensity: 0.165,
      saturationBoost: 1.48,
    },
    ssr: {
      enabled: true,
      resolutionScale: opts.ssrScale ?? 0.38,
      maxDistance: 14.0,
      thickness: 0.44,
      intensity: 0.68,
      maxRoughness: 0.42,
    },
    godrays: {
      enabled: true,
      resolutionScale: opts.godraysScale ?? 0.35,
      intensity: 0.045,
      decay: 0.9,
      sunColor: '#ffc986',
    },
    bloom: {
      enabled: true,
      resolutionScale: opts.bloomScale ?? 0.35,
      strength: 0.15,
      radius: 0.18,
      threshold: 2.8,
    },
    lens: {
      dofEnabled: true,
      focusDistance: 12.0,
      focalRange: 48.0,
      bokehRadiusPx: 0.80,
      halationEnabled: true,
      halationStrength: 0.33,
      halationThreshold: 0.80,
      halationColor: '#ff8038',
      halationSpreadPx: 2.05,
      grainStrength: 0.01,
    },
    grade: {
      mode: 'multiply',
      shadowTint: '#b8d4ff',
      highlightTint: '#fff2d8',
      lumaRange: [0.012, 0.088],
      saturation: 1.04,
      contrast: 1.01,
    },
    vignette: {
      shape: 'widescreen',
      inner: 0.62,
      outer: 1.28,
      scale: 1.22,
      strength: 0.04,
    },
    aa: opts.aa ?? 'smaa',
  });
}
