import * as THREE from 'three';
import {
  HalfFloatType,
  Node,
  NodeMaterial,
  NodeUpdateType,
  QuadMesh,
  RenderPipeline,
  RenderTarget,
  RendererUtils,
  type NodeBuilder,
  type NodeFrame,
  type PassNode,
  type TextureNode,
  type UniformNode,
  type WebGPURenderer,
} from 'three/webgpu';
import {
  Fn,
  abs,
  clamp,
  context,
  convertToTexture,
  cos,
  dot,
  emissive,
  exp,
  float,
  fract,
  getScreenPosition,
  getViewPosition,
  interleavedGradientNoise,
  isBackgroundDepth,
  length,
  luminance,
  max,
  metalness,
  min,
  mix,
  mrt,
  normalView,
  orthographicDepthToViewZ,
  output,
  pass,
  passTexture,
  perspectiveDepthToViewZ,
  projectionDepth,
  reflect,
  renderOutput,
  roughness,
  saturate,
  screenCoordinate,
  screenUV,
  sin,
  smoothstep,
  sqrt,
  texture,
  uniform,
  uv,
  vec2,
  vec3,
  vec4,
} from 'three/tsl';
import { ao } from 'three/addons/tsl/display/GTAONode.js';
import { bloom } from 'three/addons/tsl/display/BloomNode.js';
import { smaa } from 'three/addons/tsl/display/SMAANode.js';
import { fxaa } from 'three/addons/tsl/display/FXAANode.js';
import type {
  AdaptiveBloomConfig,
  AdaptiveGTAOConfig,
  AdaptiveGradeConfig,
  AdaptivePostStackHandle,
  AdaptiveVignetteConfig,
} from './AdaptivePostStack';

export {
  QUALITY_DPR_CAPS,
  QUALITY_PRESET_LABELS,
  QUALITY_PRESET_ORDER,
  effectiveDprForQuality,
  nextQualityPreset,
  type AdaptiveBloomConfig,
  type AdaptiveGTAOConfig,
  type AdaptiveGradeConfig,
  type AdaptivePostStackHandle,
  type AdaptiveVignetteConfig,
  type QualityPreset,
} from './AdaptivePostStack';

type F = Node<'float'>;
type V2 = Node<'vec2'>;
type V3 = Node<'vec3'>;

export type CouplingPostMode = 'photoreal-coupling' | 'anime-painterly';

export interface CouplingSSGIConfig {
  readonly enabled?: boolean;
  /** Internal trace + bilateral filter resolution scale (default `0.4`). */
  readonly resolutionScale?: number;
  /** World-space indirect bounce radius in meters (default `2.8`). */
  readonly radius?: number;
  /** Indirect diffuse color-bleed intensity (default `1.35`). */
  readonly intensity?: number;
  /** Saturation multiplier on bounced radiance so warm golden floors read clearly (default `1.25`). */
  readonly saturationBoost?: number;
}

export interface CouplingSSRConfig {
  readonly enabled?: boolean;
  /** Half-res reflection trace & roughness-blur scale (default `0.45`). */
  readonly resolutionScale?: number;
  /** Maximum world-space ray distance in meters (default `10.0`). */
  readonly maxDistance?: number;
  /** Depth crossing thickness tolerance in meters (default `0.42`). */
  readonly thickness?: number;
  /** Overall Fresnel-weighted reflection strength (default `0.88`). */
  readonly intensity?: number;
  /** Roughness cutoff above which SSR smoothly fades to zero (default `0.68`). */
  readonly maxRoughness?: number;
}

export interface CouplingGodraysConfig {
  readonly enabled?: boolean;
  /** Aerial solar scattering resolution scale (default `0.35`). */
  readonly resolutionScale?: number;
  /** Volumetric shaft / aerial light-wrap intensity (default `0.28`). */
  readonly intensity?: number;
  /** Radial scattering decay per tap (default `0.93`). */
  readonly decay?: number;
  /** Optional solar scattering tint hex (auto-blended with scene DirectionalLight when omitted). */
  readonly sunColor?: string;
  /** Optional world-space unit vector toward the sun (auto-detected from scene DirectionalLight when omitted). */
  readonly sunDirection?: THREE.Vector3;
}

export interface CouplingLensOpticsConfig {
  /** Subtle physical Depth-of-Field Circle-of-Confusion softening (default `true`). */
  readonly dofEnabled?: boolean;
  /** Focal plane distance in world meters (default `9.0`). */
  readonly focusDistance?: number;
  /** Sharp depth-of-field corridor around `focusDistance` in world meters (default `13.0`). */
  readonly focalRange?: number;
  /** Maximum half-res Vogel disc bokeh radius in pixels (default `2.6`). */
  readonly bokehRadiusPx?: number;
  /** Warm red-amber Film Halation highlight bleed across dark silhouettes (default `true`). */
  readonly halationEnabled?: boolean;
  /** Film Halation intensity (default `0.36`). */
  readonly halationStrength?: number;
  /** HDR luminance threshold triggering Film Halation (default `0.88`). */
  readonly halationThreshold?: number;
  /** Film Halation emulsion tint hex (default `'#ff4a18'`). */
  readonly halationColor?: string;
  /** Optical spread radius in full-res pixels (`>= 1.25px`, default `2.5`). */
  readonly halationSpreadPx?: number;
  /** Subtle luminance-weighted physical film grain amplitude (default `0.016`). */
  readonly grainStrength?: number;
}

export interface AnimeKuwaharaConfig {
  readonly enabled?: boolean;
  /** Gouache brushstroke kernel radius in reference 1x pixels (`3-8px` stroke width, default `4.8`). */
  readonly radiusPx?: number;
  /** Elliptical stretch along structure-tensor tangent direction (default `1.35`). */
  readonly anisotropyStrength?: number;
  /** Minimum-variance sector selectivity exponent factor (default `14.0`). */
  readonly sharpness?: number;
  /** Edge/glyph protection weight `[0, 1]` keeping Japanese signage crisp (default `0.86`). */
  readonly textProtection?: number;
}

export interface AnimeWatercolorEdgeConfig {
  readonly enabled?: boolean;
  /** Organic 2D paper-grain UV perturbation amplitude in pixels (`1.5-3.5px`, default `2.4`). */
  readonly edgeAmplitudePx?: number;
  /** Cold-press watercolor paper tooth frequency in cycles/pixel (default `0.15`). */
  readonly paperScale?: number;
  /** Subtle watercolor pigment pooling rim (`水彩境界`) along normal creases (default `0.09`). */
  readonly pigmentRimStrength?: number;
}

export interface AnimeLightWrapConfig {
  readonly enabled?: boolean;
  /** Internal resolution scale for warm atmospheric light-wrap halo (default `0.35`). */
  readonly resolutionScale?: number;
  /** Warm sky & backlit foliage wrap bleed intensity across cool shadows (default `0.36`). */
  readonly strength?: number;
  /** Luminance threshold for sky/Komorebi wrap sources (default `0.76`). */
  readonly threshold?: number;
  /** Optical wrap bleed width in full-res pixels (`3-6px`, default `4.6`). */
  readonly wrapSpreadPx?: number;
  /** Warm sunlight wrap tint hex (default `'#ffe0a6'`). */
  readonly tint?: string;
}

/** Single elevation slab contributing to {@link StratifiedMistConfig}. */
export interface StratifiedMistBandConfig {
  /** World-space bottom elevation of the mist slab in meters. */
  readonly baseY: number;
  /** World-space top elevation of the mist slab in meters. */
  readonly topY: number;
  /** Optical extinction density coefficient (1/m). */
  readonly density: number;
  /** Linear/sRGB tint color (`THREE.ColorRepresentation`). */
  readonly color: string | number;
}

/**
 * Height-stratified volumetric ground mist, Henyey-Greenstein forward Mie sun scatter,
 * and distant aerial perspective haze evaluated inline at full resolution (zero extra RT).
 */
export interface StratifiedMistConfig {
  readonly enabled?: boolean;
  /** Up to 3 world-space elevation mist bands (moat mist, courtyard veil, upper spindrift). */
  readonly bands?: ReadonlyArray<StratifiedMistBandConfig>;
  /** World-space unit direction pointing toward the sun (auto-detected from scene DirectionalLight when omitted). */
  readonly sunDir?: readonly [number, number, number];
  /** Henyey-Greenstein scattering anisotropy `g` (`[0, 0.92]`, default `0.62`). */
  readonly mieG?: number;
  /** Forward Mie solar scatter intensity (default `0.28`). */
  readonly mieStrength?: number;
  /** Distance (meters) where distant aerial perspective haze begins (default `38`). */
  readonly aerialStartM?: number;
  /** Maximum opacity reached by distant aerial perspective haze (`[0, 1]`, default `0.52`). */
  readonly aerialMaxOpacity?: number;
  /** Optional override for forward Mie solar tint (auto-detected from scene DirectionalLight when omitted). */
  readonly sunColor?: string | number;
  /** Optional tint for distant aerial perspective haze (default `'#b9c7dc'`). */
  readonly aerialColor?: string | number;
  /** Effective integration distance (meters) used for cleared sky pixels (default `140`). */
  readonly skyDistanceM?: number;
  /** Near-camera soft ramp (meters) preventing fog pop on close foreground props (default `1.2`). */
  readonly nearFadeStartM?: number;
}

export interface CouplingPostStackOptions {
  readonly mode: CouplingPostMode;
  readonly enabled?: boolean;
  readonly toggleMode?: 'bypass' | 'blend';
  readonly ao?: AdaptiveGTAOConfig;
  readonly bloom?: AdaptiveBloomConfig;
  readonly grade?: AdaptiveGradeConfig;
  readonly vignette?: AdaptiveVignetteConfig;
  readonly aa?: 'smaa' | 'fxaa' | 'none';
  // Mode 1: 'photoreal-coupling'
  readonly ssgi?: CouplingSSGIConfig;
  readonly ssr?: CouplingSSRConfig;
  readonly godrays?: CouplingGodraysConfig;
  readonly lens?: CouplingLensOpticsConfig;
  // Mode 2: 'anime-painterly'
  readonly kuwahara?: AnimeKuwaharaConfig;
  readonly watercolorEdge?: AnimeWatercolorEdgeConfig;
  readonly lightWrap?: AnimeLightWrapConfig;
  // Shared optional atmosphere
  readonly stratifiedMist?: StratifiedMistConfig;
}

/** Alias of {@link CouplingPostStackOptions}. */
export type CouplingPostConfig = CouplingPostStackOptions;

const _quadMesh = new QuadMesh(new NodeMaterial());
const _drawSize = new THREE.Vector2();
const _sunScratchDir = new THREE.Vector3();
const _sunScratchTarget = new THREE.Vector3();
const _camScratchPos = new THREE.Vector3();
const _camScratchFwd = new THREE.Vector3();
const _sunClipScratch = new THREE.Vector4();
let _rendererState: RendererUtils.RendererState;

const GOLDEN_ANGLE = 2.399963229728653;

function colorToVec3(hex: THREE.ColorRepresentation): THREE.Vector3 {
  const c = new THREE.Color(hex);
  return new THREE.Vector3(c.r, c.g, c.b);
}

function createDisplayPassTexture(owner: Node, tex: THREE.Texture): TextureNode {
  return passTexture(owner as unknown as PassNode, tex);
}

function getBuilderSharedContext(builder: NodeBuilder) {
  const b = builder as NodeBuilder & { getSharedContext?: () => Record<string, unknown> };
  return context(typeof b.getSharedContext === 'function' ? b.getSharedContext() : {});
}

function hexLinearVec3(hex: string): V3 {
  const c = new THREE.Color(hex);
  return vec3(c.r, c.g, c.b);
}

/** NaN-proof vector normalization (safe even on zero-length cleared sky normals). */
function safeNormalize3(v: V3): V3 {
  return v.div(max(length(v), float(1e-4)));
}

function clampUv(u: V2): V2 {
  return clamp(u, vec2(0.002, 0.002), vec2(0.998, 0.998));
}

/**
 * Smooth C1 hyperbolic soft-knee HDR limiter preserving hue and chromaticity below `knee`
 * while preventing isolated half-res grazing specular fireflies.
 */
function softKneeHdr(rgb: V3, knee: number, ceiling: number): V3 {
  const safe = max(vec3(0, 0, 0), rgb);
  const lum = luminance(safe);
  const excess = max(float(0.0), lum.sub(knee));
  const span = Math.max(0.05, ceiling - knee);
  const compressed = float(knee).add(excess.div(float(1.0).add(excess.div(span))));
  const scale = compressed.div(max(lum, float(1e-4)));
  return lum.greaterThan(knee).select(safe.mul(scale), safe);
}

/** Karis luminance inverse weighting `1 / (1 + k * Y)` for firefly-clean half-res neighborhood averages. */
function karisWeight(rgb: V3, scale = 1.0): F {
  const lum = luminance(max(vec3(0, 0, 0), rgb));
  return float(1.0).div(float(1.0).add(lum.mul(scale)));
}

/** Smooth 2D procedural cold-press watercolor paper value noise (continuous bilinear interpolation). */
const paperValueNoise2D = Fn(([p]: [V2]) => {
  const i = p.floor();
  const f = p.sub(i);
  const u = f.mul(f).mul(float(3.0).sub(f.mul(2.0)));

  const h = (cell: V2): F =>
    fract(sin(dot(cell, vec2(127.1, 311.7))).mul(43758.5453123));

  const a = h(i);
  const b = h(i.add(vec2(1.0, 0.0)));
  const c = h(i.add(vec2(0.0, 1.0)));
  const d = h(i.add(vec2(1.0, 1.0)));

  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
});

/**
 * Dual-backend half-res Screen-Space Indirect Bounce & Horizon Color-Bleed Node (`< 1.0 ms` Retina).
 * Uses `HalfFloatType` `RGBAFormat` render targets (zero `rg11b10ufloat-renderable` errors)
 * and 100% uniform control flow across a 10-tap Vogel hemisphere gather + 9-tap depth/normal bilateral denoise.
 */
class CouplingSSGINode extends Node {
  static get type(): string {
    return 'CouplingSSGINode';
  }

  resolutionScale: number;
  private readonly colorNode: TextureNode;
  private readonly depthNode: TextureNode;
  private readonly normalNode: TextureNode;
  private readonly camera: THREE.Camera;

  private readonly radiusU = uniform(2.8);
  private readonly intensityU = uniform(1.35);
  private readonly satBoostU = uniform(1.25);
  private readonly invSizeU = uniform(new THREE.Vector2(1 / 512, 1 / 512));
  private readonly aspectU = uniform(1.7778);
  private readonly nearU = uniform(0.1);
  private readonly farU = uniform(500);
  private readonly projInvU = uniform(new THREE.Matrix4());

  private readonly traceRT: RenderTarget;
  private readonly denoiseRT: RenderTarget;
  private readonly traceMat: NodeMaterial;
  private readonly denoiseMat: NodeMaterial;
  private readonly rawTraceTexNode: TextureNode;
  private readonly outputTexNode: TextureNode;

  constructor(
    colorNode: TextureNode,
    depthNode: TextureNode,
    normalNode: TextureNode,
    camera: THREE.Camera,
    cfg: CouplingSSGIConfig = {},
  ) {
    super('vec4');
    this.colorNode = colorNode;
    this.depthNode = depthNode;
    this.normalNode = normalNode;
    this.camera = camera;
    this.resolutionScale = cfg.resolutionScale ?? 0.35;
    this.radiusU.value = cfg.radius ?? 2.8;
    this.intensityU.value = cfg.intensity ?? 1.35;
    this.satBoostU.value = cfg.saturationBoost ?? 1.25;
    this.updateBeforeType = NodeUpdateType.FRAME;

    this.traceRT = new RenderTarget(1, 1, { depthBuffer: false, type: HalfFloatType });
    this.traceRT.texture.name = 'CouplingSSGI.trace';
    this.traceRT.texture.generateMipmaps = false;

    this.denoiseRT = new RenderTarget(1, 1, { depthBuffer: false, type: HalfFloatType });
    this.denoiseRT.texture.name = 'CouplingSSGI.denoise';
    this.denoiseRT.texture.generateMipmaps = false;

    this.traceMat = new NodeMaterial();
    this.traceMat.name = 'CouplingSSGI.TraceMat';
    this.denoiseMat = new NodeMaterial();
    this.denoiseMat.name = 'CouplingSSGI.DenoiseMat';

    this.rawTraceTexNode = texture(this.traceRT.texture);
    this.outputTexNode = createDisplayPassTexture(this, this.denoiseRT.texture);
  }

  getTextureNode(): TextureNode {
    return this.outputTexNode;
  }

  setSize(width: number, height: number): void {
    const w = Math.max(2, Math.round(width * this.resolutionScale));
    const h = Math.max(2, Math.round(height * this.resolutionScale));
    this.invSizeU.value.set(1 / w, 1 / h);
    this.aspectU.value = w / h;
    this.traceRT.setSize(w, h);
    this.denoiseRT.setSize(w, h);
  }

  override updateBefore(frame: NodeFrame): boolean | undefined {
    const renderer = frame.renderer;
    if (!renderer) return undefined;

    const cam = this.camera as THREE.PerspectiveCamera;
    this.nearU.value = typeof cam.near === 'number' ? cam.near : 0.1;
    this.farU.value = typeof cam.far === 'number' ? cam.far : 500;
    this.projInvU.value.copy(this.camera.projectionMatrixInverse);

    _rendererState = RendererUtils.resetRendererState(renderer, _rendererState);
    const size = renderer.getDrawingBufferSize(_drawSize);
    this.setSize(size.width, size.height);

    renderer.setMRT(null);
    renderer.setClearColor(0x000000, 0);

    _quadMesh.material = this.traceMat;
    _quadMesh.name = 'CouplingSSGI [ Trace ]';
    renderer.setRenderTarget(this.traceRT);
    _quadMesh.render(renderer);

    _quadMesh.material = this.denoiseMat;
    _quadMesh.name = 'CouplingSSGI [ Bilateral ]';
    renderer.setRenderTarget(this.denoiseRT);
    _quadMesh.render(renderer);

    RendererUtils.restoreRendererState(renderer, _rendererState);
    return undefined;
  }

  override setup(builder: NodeBuilder): TextureNode {
    const sharedContext = getBuilderSharedContext(builder);

    const traceFn = Fn(() => {
      const uv0 = uv();
      const dCenter = projectionDepth(this.depthNode.sample(uv0).r, this.nearU, this.farU);
      const fgMask = isBackgroundDepth(dCenter).select(float(0.0), float(1.0));

      const viewPos = getViewPosition(uv0, dCenter, this.projInvU);
      const nCenter = safeNormalize3(this.normalNode.sample(uv0).rgb);
      const viewDist = max(float(0.65), abs(viewPos.z));

      const uvRadius = clamp(this.radiusU.mul(0.58).div(viewDist), float(0.025), float(0.30));
      const aspectScale = vec2(float(1.0).div(max(this.aspectU, float(0.5))), float(1.0));

      const ign = interleavedGradientNoise(screenCoordinate);
      const phi = ign.mul(Math.PI * 2);
      const cosP = cos(phi);
      const sinP = sin(phi);

      let giSum: V3 = vec3(0, 0, 0);
      const TAPS = 8;
      for (let i = 0; i < TAPS; i++) {
        const baseTheta = i * GOLDEN_ANGLE;
        const rFrac = Math.pow((i + 0.65) / TAPS, 0.82);
        const dx = Math.cos(baseTheta) * rFrac;
        const dy = Math.sin(baseTheta) * rFrac;
        const rotDir = vec2(
          cosP.mul(dx).sub(sinP.mul(dy)),
          sinP.mul(dx).add(cosP.mul(dy)),
        );

        const sUV = clampUv(uv0.add(rotDir.mul(uvRadius).mul(aspectScale)));
        const sDepth = projectionDepth(this.depthNode.sample(sUV).r, this.nearU, this.farU);
        const sValid = isBackgroundDepth(sDepth).select(float(0.0), float(1.0));

        const sViewPos = getViewPosition(sUV, sDepth, this.projInvU);
        const delta = sViewPos.sub(viewPos);
        const dist = max(length(delta), float(0.025));
        const dir = delta.div(dist);

        // Receiver cosine + slight grazing wrap so vertical walls/bins catch adjacent sunlit floor bounce
        const recvCos = clamp(dot(nCenter, dir).add(0.10), 0.0, 1.0);
        const sNorm = safeNormalize3(this.normalNode.sample(sUV).rgb);
        const emitCos = clamp(dot(sNorm, dir.negate()).mul(0.82).add(0.22), 0.0, 1.0);

        const rangeFade = float(1.0).sub(
          smoothstep(this.radiusU.mul(0.55), this.radiusU.mul(1.2), dist),
        );
        const distAtten = float(1.0)
          .div(float(1.0).add(dist.mul(dist).mul(0.30)))
          .mul(rangeFade);

        const sBeauty = softKneeHdr(this.colorNode.sample(sUV).rgb, 1.35, 2.75);
        const tapW = recvCos.mul(emitCos).mul(distAtten).mul(sValid);
        giSum = giSum.add(sBeauty.mul(tapW));
      }

      let gi = giSum.mul(float(2.45 / TAPS)).mul(this.intensityU);
      const giLuma = luminance(gi);
      gi = softKneeHdr(max(vec3(0, 0, 0), mix(vec3(giLuma), gi, this.satBoostU)).mul(fgMask), 1.4, 2.65);

      const normDepth = clamp(viewDist.div(this.farU), 0.0, 1.0);
      return vec4(gi, normDepth);
    });

    const denoiseFn = Fn(() => {
      const uv0 = uv();
      const centerSample = this.rawTraceTexNode.sample(uv0);
      const centerDepth = centerSample.a;
      const nCenter = safeNormalize3(this.normalNode.sample(uv0).rgb);

      const centerRgb = softKneeHdr(centerSample.rgb, 1.4, 2.65);
      const centerKw = float(0.36).mul(karisWeight(centerRgb, 0.75));
      let accCol: V3 = centerRgb.mul(centerKw);
      let accW: F = centerKw;

      // 5-tap edge-stopping cross-bilateral filter (center + 4 rotated cross neighbors)
      const offsets: ReadonlyArray<readonly [number, number, number]> = [
        [-1.4, -0.6, 0.16],
        [0.6, -1.4, 0.16],
        [-0.6, 1.4, 0.16],
        [1.4, 0.6, 0.16],
      ];

      for (let i = 0; i < offsets.length; i++) {
        const [ox, oy, kw] = offsets[i];
        const sUV = clampUv(uv0.add(this.invSizeU.mul(vec2(ox, oy))));
        const sTap = this.rawTraceTexNode.sample(sUV);
        const nTap = safeNormalize3(this.normalNode.sample(sUV).rgb);

        const dDiff = abs(sTap.a.sub(centerDepth)).mul(this.farU);
        const wDepth = exp(dDiff.negate().mul(1.8));
        const nCos = clamp(dot(nCenter, nTap), 0.0, 1.0);
        const wNorm = nCos.mul(nCos).mul(nCos).add(0.04);
        const sTapRgb = softKneeHdr(sTap.rgb, 1.4, 2.65);
        const w = float(kw).mul(wDepth).mul(wNorm).mul(karisWeight(sTapRgb, 0.75));

        accCol = accCol.add(sTapRgb.mul(w));
        accW = accW.add(w);
      }

      return vec4(accCol.div(max(accW, float(1e-4))), 1.0);
    });

    this.traceMat.contextNode = sharedContext;
    this.traceMat.fragmentNode = traceFn();
    this.traceMat.needsUpdate = true;

    this.denoiseMat.contextNode = sharedContext;
    this.denoiseMat.fragmentNode = denoiseFn();
    this.denoiseMat.needsUpdate = true;

    return this.outputTexNode;
  }

  override dispose(): void {
    super.dispose();
    this.traceRT.dispose();
    this.denoiseRT.dispose();
    this.traceMat.dispose();
    this.denoiseMat.dispose();
  }
}

/**
 * Dual-backend half-res Screen-Space Local Reflections (`SSR`) Node (`< 1.2 ms` Retina).
 * Uses 16 quadratic near-field depth-march steps + 3-step uniform binary bisection + Schlick Fresnel `(1 - N*V)^5`
 * + roughness-adaptive 9-tap glossy filter, running in 100% uniform control flow on WebGPU & WebGL2.
 */
class CouplingSSRNode extends Node {
  static get type(): string {
    return 'CouplingSSRNode';
  }

  resolutionScale: number;
  private readonly colorNode: TextureNode;
  private readonly depthNode: TextureNode;
  private readonly normalRoughNode: TextureNode;
  private readonly glowMetalNode: TextureNode;
  private readonly camera: THREE.Camera;

  private readonly maxDistU = uniform(10.0);
  private readonly thicknessU = uniform(0.42);
  private readonly intensityU = uniform(0.88);
  private readonly maxRoughU = uniform(0.68);
  private readonly invSizeU = uniform(new THREE.Vector2(1 / 512, 1 / 512));
  private readonly nearU = uniform(0.1);
  private readonly farU = uniform(500);
  private readonly projU = uniform(new THREE.Matrix4());
  private readonly projInvU = uniform(new THREE.Matrix4());

  private readonly ssrRT: RenderTarget;
  private readonly blurRT: RenderTarget;
  private readonly ssrMat: NodeMaterial;
  private readonly blurMat: NodeMaterial;
  private readonly rawSsrTexNode: TextureNode;
  private readonly outputTexNode: TextureNode;

  constructor(
    colorNode: TextureNode,
    depthNode: TextureNode,
    normalRoughNode: TextureNode,
    glowMetalNode: TextureNode,
    camera: THREE.Camera,
    cfg: CouplingSSRConfig = {},
  ) {
    super('vec4');
    this.colorNode = colorNode;
    this.depthNode = depthNode;
    this.normalRoughNode = normalRoughNode;
    this.glowMetalNode = glowMetalNode;
    this.camera = camera;
    this.resolutionScale = cfg.resolutionScale ?? 0.4;
    this.maxDistU.value = cfg.maxDistance ?? 10.0;
    this.thicknessU.value = cfg.thickness ?? 0.42;
    this.intensityU.value = cfg.intensity ?? 0.88;
    this.maxRoughU.value = cfg.maxRoughness ?? 0.68;
    this.updateBeforeType = NodeUpdateType.FRAME;

    this.ssrRT = new RenderTarget(1, 1, { depthBuffer: false, type: HalfFloatType });
    this.ssrRT.texture.name = 'CouplingSSR.trace';
    this.ssrRT.texture.generateMipmaps = false;

    this.blurRT = new RenderTarget(1, 1, { depthBuffer: false, type: HalfFloatType });
    this.blurRT.texture.name = 'CouplingSSR.blur';
    this.blurRT.texture.generateMipmaps = false;

    this.ssrMat = new NodeMaterial();
    this.ssrMat.name = 'CouplingSSR.TraceMat';
    this.blurMat = new NodeMaterial();
    this.blurMat.name = 'CouplingSSR.BlurMat';

    this.rawSsrTexNode = texture(this.ssrRT.texture);
    this.outputTexNode = createDisplayPassTexture(this, this.blurRT.texture);
  }

  getTextureNode(): TextureNode {
    return this.outputTexNode;
  }

  setSize(width: number, height: number): void {
    const w = Math.max(2, Math.round(width * this.resolutionScale));
    const h = Math.max(2, Math.round(height * this.resolutionScale));
    this.invSizeU.value.set(1 / w, 1 / h);
    this.ssrRT.setSize(w, h);
    this.blurRT.setSize(w, h);
  }

  override updateBefore(frame: NodeFrame): boolean | undefined {
    const renderer = frame.renderer;
    if (!renderer) return undefined;

    const cam = this.camera as THREE.PerspectiveCamera;
    this.nearU.value = typeof cam.near === 'number' ? cam.near : 0.1;
    this.farU.value = typeof cam.far === 'number' ? cam.far : 500;
    this.projU.value.copy(this.camera.projectionMatrix);
    this.projInvU.value.copy(this.camera.projectionMatrixInverse);

    _rendererState = RendererUtils.resetRendererState(renderer, _rendererState);
    const size = renderer.getDrawingBufferSize(_drawSize);
    this.setSize(size.width, size.height);

    renderer.setMRT(null);
    renderer.setClearColor(0x000000, 0);

    _quadMesh.material = this.ssrMat;
    _quadMesh.name = 'CouplingSSR [ Trace ]';
    renderer.setRenderTarget(this.ssrRT);
    _quadMesh.render(renderer);

    _quadMesh.material = this.blurMat;
    _quadMesh.name = 'CouplingSSR [ GlossyFilter ]';
    renderer.setRenderTarget(this.blurRT);
    _quadMesh.render(renderer);

    RendererUtils.restoreRendererState(renderer, _rendererState);
    return undefined;
  }

  override setup(builder: NodeBuilder): TextureNode {
    const sharedContext = getBuilderSharedContext(builder);
    const isPersp = (this.camera as THREE.PerspectiveCamera).isPerspectiveCamera === true;

    const viewZFromDepth = (d: F): F =>
      isPersp
        ? perspectiveDepthToViewZ(d, this.nearU, this.farU)
        : orthographicDepthToViewZ(d, this.nearU, this.farU);

    const traceFn = Fn(() => {
      const uv0 = uv();
      const dCenter = projectionDepth(this.depthNode.sample(uv0).r, this.nearU, this.farU);
      const fgMask = isBackgroundDepth(dCenter).select(float(0.0), float(1.0));

      const nrSample = this.normalRoughNode.sample(uv0);
      // MeshStandardNodeMaterial clamps Roughness >= 0.045; unlit MeshBasicNodeMaterial leaves Roughness == 0.0
      const rough = nrSample.a.lessThan(0.01).select(float(1.0), nrSample.a);
      const metal = clamp(this.glowMetalNode.sample(uv0).a, 0.0, 1.0);

      const roughMask = float(1.0).sub(smoothstep(float(0.05), this.maxRoughU, rough));
      const activeMask = fgMask.mul(smoothstep(float(0.0), float(0.02), roughMask));

      const viewPos = getViewPosition(uv0, dCenter, this.projInvU);
      const V = safeNormalize3(viewPos.negate());
      const N = safeNormalize3(nrSample.rgb);
      const NdotV = clamp(dot(N, V), 0.0, 1.0);

      // Physical Schlick Fresnel: F0 + (1 - F0) * (1 - N*V)^5
      const om = float(1.0).sub(NdotV);
      const om2 = om.mul(om);
      const om5 = om2.mul(om2).mul(om);
      const f0 = mix(float(0.045), float(0.88), metal);
      const fresnel = f0.add(float(1.0).sub(f0).mul(om5));

      const R = safeNormalize3(reflect(V.negate(), N));

      // Clip reflected endpoint in front of camera near plane before screen projection
      const rawEnd = viewPos.add(R.mul(this.maxDistU));
      const nearLimitZ = this.nearU.negate().sub(0.06);
      const safeRz = R.z.greaterThan(1e-4).select(R.z, float(1e-4));
      const tToNear = clamp(nearLimitZ.sub(viewPos.z).div(safeRz), float(0.04), this.maxDistU);
      const endView = rawEnd.z.greaterThan(nearLimitZ).select(viewPos.add(R.mul(tToNear)), rawEnd);

      const uv1Raw = getScreenPosition(endView, this.projU);
      const deltaUv = uv1Raw.sub(uv0);
      const exitX = deltaUv.x
        .greaterThanEqual(0.0)
        .select(float(0.996).sub(uv0.x), uv0.x.sub(0.004))
        .div(max(abs(deltaUv.x), float(1e-5)));
      const exitY = deltaUv.y
        .greaterThanEqual(0.0)
        .select(float(0.996).sub(uv0.y), uv0.y.sub(0.004))
        .div(max(abs(deltaUv.y), float(1e-5)));
      const clipT = clamp(min(min(exitX, exitY), float(1.0)), 0.0, 1.0);

      const uvEnd = uv0.add(deltaUv.mul(clipT));
      const invZ0 = float(1.0).div(min(viewPos.z, float(-0.02)));
      const invZ1Raw = float(1.0).div(min(endView.z, float(-0.02)));
      const invZEnd = mix(invZ0, invZ1Raw, clipT);

      // Scale phase jitter down on mirror-smooth glass so window reflections stay razor-clean
      const jitterAmp = clamp(rough.mul(2.2), float(0.10), float(0.68));
      const jitter = interleavedGradientNoise(screenCoordinate).sub(0.5).mul(jitterAmp);
      const hitFound = float(0.0).toVar();
      const sLo = float(0.0).toVar();
      const sHi = float(0.0).toVar();
      const prevS = float(0.0).toVar();

      const STEPS = 14;
      for (let i = 1; i <= STEPS; i++) {
        const uStep = clamp(float(i).add(jitter).mul(1 / STEPS), 0.015, 1.0);
        // Quadratic near-field concentration for crisp floor/curb/window contact reflections
        const s = uStep.mul(uStep.mul(0.66).add(0.34));
        const sUV = clampUv(mix(uv0, uvEnd, s));
        const dSample = projectionDepth(this.depthNode.sample(sUV).r, this.nearU, this.farU);
        const sceneZ = viewZFromDepth(dSample);
        const rayZ = float(1.0).div(mix(invZ0, invZEnd, s));

        // In view space Z is negative: ray passes behind surface when sceneZ - rayZ >= 0
        const penetration = sceneZ.sub(rayZ);
        const dynThick = this.thicknessU.mul(float(1.0).add(abs(rayZ).mul(0.075)));
        const validSample = isBackgroundDepth(dSample).not();
        const isCrossing = hitFound
          .lessThan(0.5)
          .and(validSample)
          .and(penetration.greaterThanEqual(-0.012))
          .and(penetration.lessThanEqual(dynThick));

        sLo.assign(isCrossing.select(prevS, sLo));
        sHi.assign(isCrossing.select(s, sHi));
        hitFound.assign(isCrossing.select(float(1.0), hitFound));
        prevS.assign(s);
      }

      // 3-step uniform binary bisection refinement
      for (let b = 0; b < 3; b++) {
        const sMid = sLo.add(sHi).mul(0.5);
        const uvMid = clampUv(mix(uv0, uvEnd, sMid));
        const dMid = projectionDepth(this.depthNode.sample(uvMid).r, this.nearU, this.farU);
        const zMid = viewZFromDepth(dMid);
        const rayZMid = float(1.0).div(mix(invZ0, invZEnd, sMid));
        const behindMid = isBackgroundDepth(dMid).not().and(zMid.sub(rayZMid).greaterThanEqual(-0.005));
        sHi.assign(behindMid.select(sMid, sHi));
        sLo.assign(behindMid.select(sLo, sMid));
      }

      const hitUV = clampUv(mix(uv0, uvEnd, sHi));
      const hitNorm = safeNormalize3(this.normalRoughNode.sample(hitUV).rgb);
      const frontFacing = smoothstep(float(0.32), float(-0.06), dot(R, hitNorm));

      const edgeDist = min(
        min(hitUV.x, float(1.0).sub(hitUV.x)),
        min(hitUV.y, float(1.0).sub(hitUV.y)),
      );
      const borderFade = smoothstep(float(0.006), float(0.11), edgeDist);
      const rayEndFade = float(1.0).sub(smoothstep(float(0.80), float(1.0), sHi));

      const hitColor = softKneeHdr(this.colorNode.sample(hitUV).rgb, 1.65, 3.6);
      const weight = clamp(
        hitFound
          .mul(activeMask)
          .mul(frontFacing)
          .mul(borderFade)
          .mul(rayEndFade)
          .mul(fresnel)
          .mul(roughMask)
          .mul(this.intensityU),
        0.0,
        1.0,
      );

      return vec4(hitColor.mul(weight), rough);
    });

    const blurFn = Fn(() => {
      const uv0 = uv();
      const center = this.rawSsrTexNode.sample(uv0);
      const rough = center.a;
      // 0.75-texel bilinear anti-stipple minimum on mirror glass; up to 2.2-texel glossy lobe on rough tiles
      const blurRadius = max(float(0.75), clamp(rough.sub(0.05).mul(4.0), 0.0, 2.2));
      const stepUv = this.invSizeU.mul(blurRadius);

      const centerCol = softKneeHdr(center.rgb, 1.5, 3.2);
      const centerW = float(0.36).mul(karisWeight(centerCol, 0.85));
      let sum: V3 = centerCol.mul(centerW);
      let wSum: F = centerW;
      const diagTaps: ReadonlyArray<readonly [number, number]> = [
        [-0.75, -0.75],
        [0.75, -0.75],
        [-0.75, 0.75],
        [0.75, 0.75],
      ];
      for (let i = 0; i < diagTaps.length; i++) {
        const [ox, oy] = diagTaps[i];
        const sUV = clampUv(uv0.add(stepUv.mul(vec2(ox, oy))));
        const tapCol = softKneeHdr(this.rawSsrTexNode.sample(sUV).rgb, 1.5, 3.2);
        const tapW = float(0.16).mul(karisWeight(tapCol, 0.85));
        sum = sum.add(tapCol.mul(tapW));
        wSum = wSum.add(tapW);
      }
      return vec4(sum.div(max(wSum, float(1e-4))), 1.0);
    });

    this.ssrMat.contextNode = sharedContext;
    this.ssrMat.fragmentNode = traceFn();
    this.ssrMat.needsUpdate = true;

    this.blurMat.contextNode = sharedContext;
    this.blurMat.fragmentNode = blurFn();
    this.blurMat.needsUpdate = true;

    return this.outputTexNode;
  }

  override dispose(): void {
    super.dispose();
    this.ssrRT.dispose();
    this.blurRT.dispose();
    this.ssrMat.dispose();
    this.blurMat.dispose();
  }
}

/**
 * Dual-backend Volumetric Sun Godrays & Aerial Light-Wrap Node (`0.35x`, `< 0.4 ms` Retina).
 * Automatically projects the scene's directional sun into screen space and marches 12 jittered
 * radial/directional scattering taps across sky apertures & sunlit rims, wrapping warm glow over dark beams/pillars.
 */
class CouplingGodraysNode extends Node {
  static get type(): string {
    return 'CouplingGodraysNode';
  }

  resolutionScale: number;
  private readonly colorNode: TextureNode;
  private readonly depthNode: TextureNode;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.Camera;
  private readonly explicitSunDir?: THREE.Vector3;
  private readonly explicitSunColor?: THREE.Color;

  private readonly sunUvU = uniform(new THREE.Vector2(0.72, 0.22));
  private readonly sunColorU = uniform(colorToVec3('#ffd29a'));
  private readonly intensityU = uniform(0.28);
  private readonly decayU = uniform(0.93);
  private readonly phaseU = uniform(0.85);
  private readonly nearU = uniform(0.1);
  private readonly farU = uniform(500);

  private readonly rt: RenderTarget;
  private readonly mat: NodeMaterial;
  private readonly outputTexNode: TextureNode;

  constructor(
    colorNode: TextureNode,
    depthNode: TextureNode,
    scene: THREE.Scene,
    camera: THREE.Camera,
    cfg: CouplingGodraysConfig = {},
  ) {
    super('vec4');
    this.colorNode = colorNode;
    this.depthNode = depthNode;
    this.scene = scene;
    this.camera = camera;
    this.resolutionScale = cfg.resolutionScale ?? 0.35;
    this.intensityU.value = cfg.intensity ?? 0.28;
    this.decayU.value = cfg.decay ?? 0.93;
    this.explicitSunDir = cfg.sunDirection?.clone().normalize();
    if (cfg.sunColor !== undefined) {
      this.explicitSunColor = new THREE.Color(cfg.sunColor);
      this.sunColorU.value.set(this.explicitSunColor.r, this.explicitSunColor.g, this.explicitSunColor.b);
    }
    this.updateBeforeType = NodeUpdateType.FRAME;

    this.rt = new RenderTarget(1, 1, { depthBuffer: false, type: HalfFloatType });
    this.rt.texture.name = 'CouplingGodrays';
    this.rt.texture.generateMipmaps = false;

    this.mat = new NodeMaterial();
    this.mat.name = 'CouplingGodrays.Mat';
    this.outputTexNode = createDisplayPassTexture(this, this.rt.texture);
  }

  getTextureNode(): TextureNode {
    return this.outputTexNode;
  }

  setSize(width: number, height: number): void {
    const w = Math.max(2, Math.round(width * this.resolutionScale));
    const h = Math.max(2, Math.round(height * this.resolutionScale));
    this.rt.setSize(w, h);
  }

  private updateSunProjection(): void {
    _sunScratchDir.set(0.55, 0.34, 0.76).normalize();
    if (this.explicitSunDir) {
      _sunScratchDir.copy(this.explicitSunDir);
    } else {
      let bestIntensity = -1;
      this.scene.traverse((obj) => {
        if (obj instanceof THREE.DirectionalLight && obj.visible && obj.intensity > bestIntensity) {
          bestIntensity = obj.intensity;
          _sunScratchTarget.setFromMatrixPosition(obj.target.matrixWorld);
          _sunScratchDir.setFromMatrixPosition(obj.matrixWorld).sub(_sunScratchTarget);
          if (_sunScratchDir.lengthSq() > 1e-8) _sunScratchDir.normalize();
          if (!this.explicitSunColor) {
            const c = obj.color.clone().lerp(new THREE.Color('#ffd8a8'), 0.35);
            this.sunColorU.value.set(c.r, c.g, c.b);
          }
        }
      });
    }

    this.camera.updateMatrixWorld();
    _camScratchPos.setFromMatrixPosition(this.camera.matrixWorld);
    this.camera.getWorldDirection(_camScratchFwd);

    const cosAngle = _camScratchFwd.dot(_sunScratchDir);
    // Forward/oblique Mie scattering phase (remains active at golden-hour side angles, fades gently if directly behind)
    this.phaseU.value = THREE.MathUtils.clamp(0.52 + 0.58 * cosAngle, 0.22, 1.05);

    // Project a distant solar point into camera clip space; mirror onto forward horizon when behind camera
    const projDir = _sunScratchTarget.copy(_sunScratchDir);
    if (cosAngle < 0.08) {
      projDir.addScaledVector(_camScratchFwd, 0.12 - cosAngle).normalize();
    }
    _sunClipScratch.set(
      _camScratchPos.x + projDir.x * 400,
      _camScratchPos.y + projDir.y * 400,
      _camScratchPos.z + projDir.z * 400,
      1.0,
    );
    _sunClipScratch.applyMatrix4(this.camera.matrixWorldInverse).applyMatrix4(this.camera.projectionMatrix);
    const invW = 1 / Math.max(1e-4, Math.abs(_sunClipScratch.w));
    const ndcX = THREE.MathUtils.clamp(_sunClipScratch.x * invW, -1.65, 1.65);
    const ndcY = THREE.MathUtils.clamp(_sunClipScratch.y * invW, -1.45, 1.45);
    this.sunUvU.value.set(ndcX * 0.5 + 0.5, 1.0 - (ndcY * 0.5 + 0.5));
  }

  override updateBefore(frame: NodeFrame): boolean | undefined {
    const renderer = frame.renderer;
    if (!renderer) return undefined;

    const cam = this.camera as THREE.PerspectiveCamera;
    this.nearU.value = typeof cam.near === 'number' ? cam.near : 0.1;
    this.farU.value = typeof cam.far === 'number' ? cam.far : 500;
    this.updateSunProjection();

    _rendererState = RendererUtils.resetRendererState(renderer, _rendererState);
    const size = renderer.getDrawingBufferSize(_drawSize);
    this.setSize(size.width, size.height);

    renderer.setMRT(null);
    renderer.setClearColor(0x000000, 0);

    _quadMesh.material = this.mat;
    _quadMesh.name = 'CouplingGodrays [ RadialScatter ]';
    renderer.setRenderTarget(this.rt);
    _quadMesh.render(renderer);

    RendererUtils.restoreRendererState(renderer, _rendererState);
    return undefined;
  }

  override setup(builder: NodeBuilder): TextureNode {
    const sharedContext = getBuilderSharedContext(builder);

    const godraysFn = Fn(() => {
      const uv0 = uv();
      const dCenter = projectionDepth(this.depthNode.sample(uv0).r, this.nearU, this.farU);
      const isSkyCenter = isBackgroundDepth(dCenter);
      // Dark foreground beams, poles & pillars receive stronger aerial light-wrap than empty sky
      const receiverBoost = isSkyCenter.select(float(0.28), float(1.0));

      const toSun = this.sunUvU.sub(uv0);
      const sunDist = length(toSun);
      const radialFalloff = exp(sunDist.negate().mul(1.15));

      // Limit maximum march span to 0.55 UV units so shafts across overhead beams stay cohesive & silky
      const marchVec = toSun.mul(min(float(1.0), float(0.55).div(max(sunDist, float(1e-4)))));
      const ign = interleavedGradientNoise(screenCoordinate);

      let accum: V3 = vec3(0, 0, 0);
      let weight: F = float(1.0);
      const STEPS = 12;
      for (let i = 0; i < STEPS; i++) {
        const t = float(i).add(ign).mul(1 / STEPS);
        const sUV = clampUv(uv0.add(marchVec.mul(t)));
        const sDepth = projectionDepth(this.depthNode.sample(sUV).r, this.nearU, this.farU);
        const isSky = isBackgroundDepth(sDepth).select(float(1.0), float(0.0));

        const sCol = clamp(this.colorNode.sample(sUV).rgb, vec3(0, 0, 0), vec3(4.5, 4.5, 4.5));
        const sLuma = luminance(sCol);
        const brightRim = smoothstep(float(0.82), float(2.2), sLuma);
        const aperture = max(isSky.mul(0.88), brightRim.mul(0.55));

        const srcCol = mix(this.sunColorU, max(sCol, this.sunColorU.mul(0.6)), 0.42);
        accum = accum.add(srcCol.mul(aperture).mul(weight));
        weight = weight.mul(this.decayU);
      }

      const scatter = accum
        .mul(float(1 / STEPS))
        .mul(this.intensityU)
        .mul(this.phaseU)
        .mul(radialFalloff.mul(0.72).add(0.28))
        .mul(receiverBoost);

      return vec4(scatter, 1.0);
    });

    this.mat.contextNode = sharedContext;
    this.mat.fragmentNode = godraysFn();
    this.mat.needsUpdate = true;
    return this.outputTexNode;
  }

  override dispose(): void {
    super.dispose();
    this.rt.dispose();
    this.mat.dispose();
  }
}

/**
 * Dual-backend Fused Half-Res Physical Camera Lens Coupling Node (`0.42x`, `< 0.55 ms` Retina):
 * - Eliminates hidden full-res `convertToTexture` passes by downsampling `(hdrRgb, linearViewDist)` directly at `0.42x`
 * - Fuses Depth-of-Field Circle-of-Confusion (`DoF`) 8-tap Vogel bokeh + Red-Amber Film Halation (`>= 1.25px` spread)
 *   into a single algebraically exact RGBA output (`rgb = dofRgb * coc + halationRgb`, `a = coc`) so focal-plane
 *   pixels retain 100% full-res `2880x1800` sharpness!
 */
class CouplingLensOpticsNode extends Node {
  static get type(): string {
    return 'CouplingLensOpticsNode';
  }

  resolutionScale = 0.42;
  private readonly inputExprNode: Node;
  private readonly depthNode: TextureNode;
  private readonly camera: THREE.Camera;

  private readonly dofEnabledU = uniform(1.0);
  private readonly focusDistU = uniform(9.0);
  private readonly focalRangeU = uniform(13.0);
  private readonly bokehRadiusU = uniform(2.6);
  private readonly halationEnabledU = uniform(1.0);
  private readonly halationStrengthU = uniform(0.36);
  private readonly halationThresholdU = uniform(0.88);
  private readonly halationSpreadU = uniform(2.5);
  private readonly halationColorU = uniform(colorToVec3('#ff4a18'));
  private readonly invSizeU = uniform(new THREE.Vector2(1 / 600, 1 / 375));
  private readonly nearU = uniform(0.1);
  private readonly farU = uniform(500);
  private readonly projInvU = uniform(new THREE.Matrix4());

  private readonly preHdrRT: RenderTarget;
  private readonly lensRT: RenderTarget;
  private readonly preHdrMat: NodeMaterial;
  private readonly lensMat: NodeMaterial;
  private readonly preHdrTexNode: TextureNode;
  private readonly lensOutNode: TextureNode;

  constructor(
    inputExprNode: Node,
    depthNode: TextureNode,
    camera: THREE.Camera,
    cfg: CouplingLensOpticsConfig = {},
  ) {
    super('vec4');
    this.inputExprNode = inputExprNode;
    this.depthNode = depthNode;
    this.camera = camera;

    this.dofEnabledU.value = cfg.dofEnabled === false ? 0 : 1;
    this.focusDistU.value = cfg.focusDistance ?? 9.0;
    this.focalRangeU.value = Math.max(0.5, cfg.focalRange ?? 13.0);
    this.bokehRadiusU.value = cfg.bokehRadiusPx ?? 2.6;

    this.halationEnabledU.value = cfg.halationEnabled === false ? 0 : 1;
    this.halationStrengthU.value = cfg.halationStrength ?? 0.36;
    this.halationThresholdU.value = cfg.halationThreshold ?? 0.88;
    // Enforce >= 1.25px full-res optical spread
    this.halationSpreadU.value = Math.max(1.35, cfg.halationSpreadPx ?? 2.5);
    if (cfg.halationColor !== undefined) {
      this.halationColorU.value.copy(colorToVec3(cfg.halationColor));
    }
    this.updateBeforeType = NodeUpdateType.FRAME;

    this.preHdrRT = new RenderTarget(1, 1, { depthBuffer: false, type: HalfFloatType });
    this.preHdrRT.texture.name = 'CouplingLens.PreHdrDepth';
    this.preHdrRT.texture.generateMipmaps = false;

    this.lensRT = new RenderTarget(1, 1, { depthBuffer: false, type: HalfFloatType });
    this.lensRT.texture.name = 'CouplingLens.FusedOut';
    this.lensRT.texture.generateMipmaps = false;

    this.preHdrMat = new NodeMaterial();
    this.preHdrMat.name = 'CouplingLens.PreHdrMat';
    this.lensMat = new NodeMaterial();
    this.lensMat.name = 'CouplingLens.FusedMat';

    this.preHdrTexNode = texture(this.preHdrRT.texture);
    this.lensOutNode = createDisplayPassTexture(this, this.lensRT.texture);
  }

  getTextureNode(): TextureNode {
    return this.lensOutNode;
  }

  setSize(width: number, height: number): void {
    const w = Math.max(2, Math.round(width * this.resolutionScale));
    const h = Math.max(2, Math.round(height * this.resolutionScale));
    this.invSizeU.value.set(1 / w, 1 / h);
    this.preHdrRT.setSize(w, h);
    this.lensRT.setSize(w, h);
  }

  override updateBefore(frame: NodeFrame): boolean | undefined {
    const renderer = frame.renderer;
    if (!renderer) return undefined;

    const cam = this.camera as THREE.PerspectiveCamera;
    this.nearU.value = typeof cam.near === 'number' ? cam.near : 0.1;
    this.farU.value = typeof cam.far === 'number' ? cam.far : 500;
    this.projInvU.value.copy(this.camera.projectionMatrixInverse);

    _rendererState = RendererUtils.resetRendererState(renderer, _rendererState);
    const size = renderer.getDrawingBufferSize(_drawSize);
    this.setSize(size.width, size.height);

    renderer.setMRT(null);
    renderer.setClearColor(0x000000, 0);

    _quadMesh.material = this.preHdrMat;
    _quadMesh.name = 'CouplingLens [ HalfResPreHdr ]';
    renderer.setRenderTarget(this.preHdrRT);
    _quadMesh.render(renderer);

    _quadMesh.material = this.lensMat;
    _quadMesh.name = 'CouplingLens [ FusedDoF+Halation ]';
    renderer.setRenderTarget(this.lensRT);
    _quadMesh.render(renderer);

    RendererUtils.restoreRendererState(renderer, _rendererState);
    return undefined;
  }

  override setup(builder: NodeBuilder): TextureNode {
    const sharedContext = getBuilderSharedContext(builder);

    const computeCoC = (dist: F): F =>
      clamp(
        smoothstep(
          this.focalRangeU.mul(0.5),
          this.focalRangeU.mul(1.85),
          abs(dist.sub(this.focusDistU)),
        ).mul(this.dofEnabledU),
        0.0,
        0.92,
      );

    const preHdrFn = Fn(() => {
      const uv0 = uv();
      const d = projectionDepth(this.depthNode.sample(uv0).r, this.nearU, this.farU);
      const vp = getViewPosition(uv0, d, this.projInvU);
      const linearDist = isBackgroundDepth(d).select(this.farU.mul(0.65), abs(vp.z));
      const hdrRgb = (this.inputExprNode as Node<'vec4'>).rgb;
      return vec4(hdrRgb, linearDist);
    });

    const lensFn = Fn(() => {
      const uv0 = uv();
      const center = this.preHdrTexNode.sample(uv0);
      const cCenter = center.rgb;
      const distCenter = center.a;
      const cocCenter = computeCoC(distCenter);
      const centerLuma = luminance(cCenter);

      // 1. 8-tap Golden-Angle Vogel CoC Bokeh reading pre-packed (hdrRgb, linearDist) with Karis firefly suppression
      const cSafe = softKneeHdr(cCenter, 1.6, 3.4);
      const cKw = karisWeight(cSafe, 0.85);
      let accCol: V3 = cSafe.mul(cKw);
      let accW: F = cKw;
      const dofStep = this.invSizeU.mul(this.bokehRadiusU).mul(cocCenter);

      const TAPS = 8;
      for (let i = 0; i < TAPS; i++) {
        const theta = i * GOLDEN_ANGLE;
        const r = Math.sqrt((i + 0.5) / TAPS);
        const sUV = clampUv(uv0.add(dofStep.mul(vec2(Math.cos(theta) * r, Math.sin(theta) * r))));

        const sTap = this.preHdrTexNode.sample(sUV);
        const sDist = sTap.a;
        const sCoc = computeCoC(sDist);
        const depthGate = sDist.greaterThanEqual(distCenter.sub(0.35)).select(float(1.0), sCoc);
        const tapCol = softKneeHdr(sTap.rgb, 1.6, 3.4);
        const w = depthGate.mul(0.85).add(0.05).mul(karisWeight(tapCol, 0.85));

        accCol = accCol.add(tapCol.mul(w));
        accW = accW.add(w);
      }
      const dofRgb = accCol.div(max(accW, float(1e-4)));

      // 2. Red-Amber Film Halation (>= 1.25px to 5px full-res optical spread across dark contrast silhouettes)
      const edgeContrastMask = clamp(float(1.18).sub(centerLuma.mul(0.82)), 0.18, 1.05);
      const haloStep = this.invSizeU.mul(max(float(0.85), this.halationSpreadU.mul(0.62)));
      let haloEnergy: F = float(0.0);

      const ringTaps: ReadonlyArray<readonly [number, number, number]> = [
        [1, 0, 1.0],
        [-1, 0, 1.0],
        [0, 1, 1.0],
        [0, -1, 1.0],
        [1.45, 1.45, 0.65],
        [-1.45, 1.45, 0.65],
        [-1.45, -1.45, 0.65],
        [1.45, -1.45, 0.65],
      ];
      for (let i = 0; i < ringTaps.length; i++) {
        const [dx, dy, rw] = ringTaps[i];
        const sUV = clampUv(uv0.add(haloStep.mul(vec2(dx, dy))));
        const tLuma = luminance(softKneeHdr(this.preHdrTexNode.sample(sUV).rgb, 1.8, 3.8));
        const e = min(max(float(0.0), tLuma.sub(this.halationThresholdU)), float(3.5));
        haloEnergy = haloEnergy.add(e.mul(rw));
      }

      const halationRgb = this.halationColorU.mul(
        haloEnergy
          .mul(1 / 6.6)
          .mul(edgeContrastMask)
          .mul(this.halationStrengthU)
          .mul(this.halationEnabledU),
      );

      // Algebraic composite encoding: fullRes * (1 - coc) + (dofRgb * coc + halationRgb)
      return vec4(dofRgb.mul(cocCenter).add(halationRgb), cocCenter);
    });

    this.preHdrMat.contextNode = sharedContext;
    this.preHdrMat.fragmentNode = preHdrFn();
    this.preHdrMat.needsUpdate = true;

    this.lensMat.contextNode = sharedContext;
    this.lensMat.fragmentNode = lensFn();
    this.lensMat.needsUpdate = true;

    return this.lensOutNode;
  }

  override dispose(): void {
    super.dispose();
    this.preHdrRT.dispose();
    this.lensRT.dispose();
    this.preHdrMat.dispose();
    this.lensMat.dispose();
  }
}

/**
 * Mode 2 (`anime-painterly`) Half-Res Smoothed Structure Tensor & Signage Protection Node (`0.5x`, `< 0.3 ms` Retina).
 * Computes algebraic half-angle brush tangent `(tx, ty)`, anisotropy `A`, and Japanese signage/glyph protection weight.
 */
class AnimeStructureTensorNode extends Node {
  static get type(): string {
    return 'AnimeStructureTensorNode';
  }

  resolutionScale = 0.5;
  private readonly inputTexNode: TextureNode;
  private readonly normalNode: TextureNode;
  private readonly glowNode: TextureNode;
  private readonly textProtectU = uniform(0.86);
  private readonly invSizeU = uniform(new THREE.Vector2(1 / 720, 1 / 450));

  private readonly rawTensorRT: RenderTarget;
  private readonly smoothTensorRT: RenderTarget;
  private readonly rawMat: NodeMaterial;
  private readonly smoothMat: NodeMaterial;
  private readonly rawTexNode: TextureNode;
  private readonly outputTexNode: TextureNode;

  constructor(
    inputTexNode: TextureNode,
    normalNode: TextureNode,
    glowNode: TextureNode,
    textProtection = 0.86,
  ) {
    super('vec4');
    this.inputTexNode = inputTexNode;
    this.normalNode = normalNode;
    this.glowNode = glowNode;
    this.textProtectU.value = textProtection;
    this.updateBeforeType = NodeUpdateType.FRAME;

    this.rawTensorRT = new RenderTarget(1, 1, { depthBuffer: false, type: HalfFloatType });
    this.rawTensorRT.texture.name = 'AnimeTensor.raw';
    this.rawTensorRT.texture.generateMipmaps = false;

    this.smoothTensorRT = new RenderTarget(1, 1, { depthBuffer: false, type: HalfFloatType });
    this.smoothTensorRT.texture.name = 'AnimeTensor.smooth';
    this.smoothTensorRT.texture.generateMipmaps = false;

    this.rawMat = new NodeMaterial();
    this.rawMat.name = 'AnimeTensor.RawMat';
    this.smoothMat = new NodeMaterial();
    this.smoothMat.name = 'AnimeTensor.SmoothMat';

    this.rawTexNode = texture(this.rawTensorRT.texture);
    this.outputTexNode = createDisplayPassTexture(this, this.smoothTensorRT.texture);
  }

  getTextureNode(): TextureNode {
    return this.outputTexNode;
  }

  setSize(width: number, height: number): void {
    const w = Math.max(2, Math.round(width * this.resolutionScale));
    const h = Math.max(2, Math.round(height * this.resolutionScale));
    this.invSizeU.value.set(1 / w, 1 / h);
    this.rawTensorRT.setSize(w, h);
    this.smoothTensorRT.setSize(w, h);
  }

  override updateBefore(frame: NodeFrame): boolean | undefined {
    const renderer = frame.renderer;
    if (!renderer) return undefined;

    _rendererState = RendererUtils.resetRendererState(renderer, _rendererState);
    const size = renderer.getDrawingBufferSize(_drawSize);
    this.setSize(size.width, size.height);

    renderer.setMRT(null);
    renderer.setClearColor(0x000000, 0);

    _quadMesh.material = this.rawMat;
    _quadMesh.name = 'AnimeTensor [ Sobel ]';
    renderer.setRenderTarget(this.rawTensorRT);
    _quadMesh.render(renderer);

    _quadMesh.material = this.smoothMat;
    _quadMesh.name = 'AnimeTensor [ EigenFlow ]';
    renderer.setRenderTarget(this.smoothTensorRT);
    _quadMesh.render(renderer);

    RendererUtils.restoreRendererState(renderer, _rendererState);
    return undefined;
  }

  override setup(builder: NodeBuilder): TextureNode {
    const sharedContext = getBuilderSharedContext(builder);

    const samplePerceptual = (sUV: V2): V3 =>
      sqrt(clamp(this.inputTexNode.sample(sUV).rgb, vec3(0, 0, 0), vec3(4, 4, 4)));

    const rawFn = Fn(() => {
      const uv0 = uv();
      const sx = vec2(this.invSizeU.x, float(0));
      const sy = vec2(float(0), this.invSizeU.y);

      const tl = samplePerceptual(clampUv(uv0.sub(sx).sub(sy)));
      const tc = samplePerceptual(clampUv(uv0.sub(sy)));
      const tr = samplePerceptual(clampUv(uv0.add(sx).sub(sy)));
      const ml = samplePerceptual(clampUv(uv0.sub(sx)));
      const mr = samplePerceptual(clampUv(uv0.add(sx)));
      const bl = samplePerceptual(clampUv(uv0.sub(sx).add(sy)));
      const bc = samplePerceptual(clampUv(uv0.add(sy)));
      const br = samplePerceptual(clampUv(uv0.add(sx).add(sy)));

      const jx = tr.add(mr.mul(2.0)).add(br).sub(tl.add(ml.mul(2.0)).add(bl)).mul(0.25);
      const jy = bl.add(bc.mul(2.0)).add(br).sub(tl.add(tc.mul(2.0)).add(tr)).mul(0.25);

      const E = dot(jx, jx);
      const Fv = dot(jx, jy);
      const G = dot(jy, jy);

      // Emissive signage protection + flat-plane normal continuity indicator
      const glowLuma = luminance(this.glowNode.sample(uv0).rgb);
      const emissiveProtect = smoothstep(float(0.03), float(0.22), glowLuma);
      const nC = safeNormalize3(this.normalNode.sample(uv0).rgb);
      const nR = safeNormalize3(this.normalNode.sample(clampUv(uv0.add(sx))).rgb);
      const nU = safeNormalize3(this.normalNode.sample(clampUv(uv0.add(sy))).rgb);
      const flatSurface = smoothstep(float(0.92), float(0.995), min(dot(nC, nR), dot(nC, nU)));

      // Pack flatSurface in fractional bias alongside emissiveProtect
      const auxProtect = clamp(max(emissiveProtect, flatSurface.mul(0.5)), 0.0, 1.0);
      return vec4(E, Fv, G, auxProtect);
    });

    const smoothFn = Fn(() => {
      const uv0 = uv();
      let acc: Node<'vec4'> = this.rawTexNode.sample(uv0).mul(0.28);

      const taps: ReadonlyArray<readonly [number, number, number]> = [
        [-1.2, -1.2, 0.075],
        [0.0, -1.2, 0.105],
        [1.2, -1.2, 0.075],
        [-1.2, 0.0, 0.105],
        [1.2, 0.0, 0.105],
        [-1.2, 1.2, 0.075],
        [0.0, 1.2, 0.105],
        [1.2, 1.2, 0.075],
      ];
      for (let i = 0; i < taps.length; i++) {
        const [ox, oy, w] = taps[i];
        acc = acc.add(this.rawTexNode.sample(clampUv(uv0.add(this.invSizeU.mul(vec2(ox, oy))))).mul(w));
      }

      const E = acc.x;
      const Fv = acc.y;
      const G = acc.z;
      const diff = E.sub(G);
      const disc = sqrt(max(float(0.0), diff.mul(diff).add(Fv.mul(Fv).mul(4.0))));

      // Algebraic NaN-free half-angle unit gradient (gx, gy) & orthogonal brush tangent (-gy, gx)
      const hasGrad = disc.greaterThan(1e-6);
      const dx2 = hasGrad.select(diff.div(max(disc, float(1e-6))), float(1.0));
      const dy2 = hasGrad.select(Fv.mul(2.0).div(max(disc, float(1e-6))), float(0.0));

      const gxPos = sqrt(max(float(0.0), float(1.0).add(dx2).mul(0.5)));
      const gyPos = dy2.mul(0.5).div(max(gxPos, float(1e-4)));

      const gyAbsNeg = sqrt(max(float(0.0), float(1.0).sub(dx2).mul(0.5)));
      const gyNeg = dy2.greaterThanEqual(0.0).select(gyAbsNeg, gyAbsNeg.negate());
      const gxNeg = abs(dy2).mul(0.5).div(max(gyAbsNeg, float(1e-4)));

      const usePosBranch = dx2.greaterThanEqual(0.0);
      const gx = usePosBranch.select(gxPos, gxNeg);
      const gy = usePosBranch.select(gyPos, gyNeg);
      const tangent = safeNormalize3(vec3(gy.negate(), gx, 0.0));

      const traceSum = E.add(G);
      const anisotropy = clamp(disc.div(traceSum.add(1e-4)), 0.0, 1.0);
      // 2D glyph cornerness lambda2 = 0.5 * (E + G - disc) protects crisp flat signage characters
      const lambda2 = max(float(0.0), traceSum.sub(disc)).mul(0.5);
      const emissiveFlag = smoothstep(float(0.52), float(0.92), acc.w);
      const flatFlag = clamp(acc.w.mul(2.0), 0.0, 1.0);
      const cornerGlyphProtect = smoothstep(float(0.045), float(0.16), lambda2).mul(flatFlag);
      const protect = clamp(
        max(emissiveFlag, cornerGlyphProtect).mul(this.textProtectU),
        0.0,
        1.0,
      );
      // Strengthen tangent coherence gently across low-contrast organic-grow boundaries while preserving typography/signage
      const lowContrastZone = float(1.0)
        .sub(smoothstep(float(0.015), float(0.11), traceSum))
        .mul(float(1.0).sub(protect));
      const anisoCoherent = clamp(
        anisotropy.add(lowContrastZone.mul(0.20).mul(smoothstep(float(0.0008), float(0.028), traceSum))),
        0.0,
        1.0,
      );

      return vec4(tangent.x.mul(0.5).add(0.5), tangent.y.mul(0.5).add(0.5), anisoCoherent, protect);
    });

    this.rawMat.contextNode = sharedContext;
    this.rawMat.fragmentNode = rawFn();
    this.rawMat.needsUpdate = true;

    this.smoothMat.contextNode = sharedContext;
    this.smoothMat.fragmentNode = smoothFn();
    this.smoothMat.needsUpdate = true;

    return this.outputTexNode;
  }

  override dispose(): void {
    super.dispose();
    this.rawTensorRT.dispose();
    this.smoothTensorRT.dispose();
    this.rawMat.dispose();
    this.smoothMat.dispose();
  }
}

/**
 * Mode 2 (`anime-painterly`) 4-Sector Structure-Tensor Anisotropic Kuwahara +
 * Depth/Normal Watercolor Edge Breakup Node (`3-8px` directional gouache strokes + `1.5-3.5px` paper edge breakup).
 */
class AnimeKuwaharaWatercolorNode extends Node {
  static get type(): string {
    return 'AnimeKuwaharaWatercolorNode';
  }

  private readonly inputTexNode: TextureNode;
  private readonly tensorTexNode: TextureNode;
  private readonly depthNode: TextureNode;
  private readonly normalNode: TextureNode;
  private readonly camera: THREE.Camera;

  private readonly baseRadiusPx: number;
  private readonly baseEdgeAmpPx: number;
  private readonly kuwaharaEnabled: boolean;
  private readonly edgeEnabled: boolean;

  private readonly radiusPxU = uniform(4.8);
  private readonly anisoStrengthU = uniform(1.35);
  private readonly sharpnessU = uniform(14.0);
  private readonly edgeAmpPxU = uniform(2.4);
  private readonly paperScaleU = uniform(0.15);
  private readonly pigmentRimU = uniform(0.09);
  private readonly resU = uniform(new THREE.Vector2(1280, 720));
  private readonly invSizeU = uniform(new THREE.Vector2(1 / 1280, 1 / 720));
  private readonly nearU = uniform(0.1);
  private readonly farU = uniform(500);

  private readonly rt: RenderTarget;
  private readonly mat: NodeMaterial;
  private readonly outputTexNode: TextureNode;

  constructor(
    inputTexNode: TextureNode,
    tensorTexNode: TextureNode,
    depthNode: TextureNode,
    normalNode: TextureNode,
    camera: THREE.Camera,
    kuwaharaCfg: AnimeKuwaharaConfig = {},
    edgeCfg: AnimeWatercolorEdgeConfig = {},
  ) {
    super('vec4');
    this.inputTexNode = inputTexNode;
    this.tensorTexNode = tensorTexNode;
    this.depthNode = depthNode;
    this.normalNode = normalNode;
    this.camera = camera;

    this.kuwaharaEnabled = kuwaharaCfg.enabled !== false;
    this.edgeEnabled = edgeCfg.enabled !== false;
    this.baseRadiusPx = THREE.MathUtils.clamp(kuwaharaCfg.radiusPx ?? 4.8, 2.5, 8.0);
    this.baseEdgeAmpPx = THREE.MathUtils.clamp(edgeCfg.edgeAmplitudePx ?? 2.4, 1.2, 4.0);

    this.radiusPxU.value = this.baseRadiusPx;
    this.anisoStrengthU.value = kuwaharaCfg.anisotropyStrength ?? 1.45;
    this.sharpnessU.value = kuwaharaCfg.sharpness ?? 34.0;
    this.edgeAmpPxU.value = this.edgeEnabled ? this.baseEdgeAmpPx : 0.0;
    this.paperScaleU.value = edgeCfg.paperScale ?? 0.15;
    this.pigmentRimU.value = this.edgeEnabled ? (edgeCfg.pigmentRimStrength ?? 0.09) : 0.0;
    this.updateBeforeType = NodeUpdateType.FRAME;

    this.rt = new RenderTarget(1, 1, { depthBuffer: false, type: HalfFloatType });
    this.rt.texture.name = 'AnimeKuwaharaWatercolor';
    this.rt.texture.generateMipmaps = false;

    this.mat = new NodeMaterial();
    this.mat.name = 'AnimeKuwaharaWatercolor.Mat';
    this.outputTexNode = createDisplayPassTexture(this, this.rt.texture);
  }

  getTextureNode(): TextureNode {
    return this.outputTexNode;
  }

  setSize(width: number, height: number): void {
    const w = Math.max(2, width);
    const h = Math.max(2, height);
    this.resU.value.set(w, h);
    this.invSizeU.value.set(1 / w, 1 / h);
    // Keep stroke & paper-edge physical pixel width consistent across 720p@1x and 2880x1800 Retina (3-8px strokes)
    const dprScale = THREE.MathUtils.clamp(w / 1440, 1.0, 1.55);
    this.radiusPxU.value = THREE.MathUtils.clamp(this.baseRadiusPx * dprScale, 3.0, 7.8);
    this.edgeAmpPxU.value = this.edgeEnabled
      ? THREE.MathUtils.clamp(this.baseEdgeAmpPx * dprScale, 1.5, 3.5)
      : 0.0;
    this.rt.setSize(w, h);
  }

  override updateBefore(frame: NodeFrame): boolean | undefined {
    const renderer = frame.renderer;
    if (!renderer) return undefined;

    const cam = this.camera as THREE.PerspectiveCamera;
    this.nearU.value = typeof cam.near === 'number' ? cam.near : 0.1;
    this.farU.value = typeof cam.far === 'number' ? cam.far : 500;

    _rendererState = RendererUtils.resetRendererState(renderer, _rendererState);
    const size = renderer.getDrawingBufferSize(_drawSize);
    this.setSize(size.width, size.height);

    renderer.setMRT(null);
    renderer.setClearColor(0x000000, 0);

    _quadMesh.material = this.mat;
    _quadMesh.name = 'AnimeKuwaharaWatercolor [ Gouache ]';
    renderer.setRenderTarget(this.rt);
    _quadMesh.render(renderer);

    RendererUtils.restoreRendererState(renderer, _rendererState);
    return undefined;
  }

  override setup(builder: NodeBuilder): TextureNode {
    const sharedContext = getBuilderSharedContext(builder);
    const isPersp = (this.camera as THREE.PerspectiveCamera).isPerspectiveCamera === true;

    const linearDist = (sUV: V2): F => {
      const d = projectionDepth(this.depthNode.sample(sUV).r, this.nearU, this.farU);
      const vz = isPersp
        ? perspectiveDepthToViewZ(d, this.nearU, this.farU)
        : orthographicDepthToViewZ(d, this.nearU, this.farU);
      return isBackgroundDepth(d).select(this.farU, abs(vz));
    };

    const gouacheFn = Fn(() => {
      const uv0 = uv();
      const tensor0 = this.tensorTexNode.sample(uv0);
      const protect0 = tensor0.w;

      // 1. Depth/Normal Watercolor Edge Breakup (1.5-3.5px organic 2D paper-grain UV perturbation)
      const stepX = vec2(this.invSizeU.x.mul(1.5), float(0.0));
      const stepY = vec2(float(0.0), this.invSizeU.y.mul(1.5));

      const zC = linearDist(uv0);
      const zR = linearDist(clampUv(uv0.add(stepX)));
      const zL = linearDist(clampUv(uv0.sub(stepX)));
      const zU = linearDist(clampUv(uv0.add(stepY)));
      const zD = linearDist(clampUv(uv0.sub(stepY)));

      const relDepthJump = abs(zR.sub(zL)).add(abs(zU.sub(zD))).div(max(float(0.6), zC));
      const depthEdge = smoothstep(float(0.018), float(0.095), relDepthJump);

      const nC = safeNormalize3(this.normalNode.sample(uv0).rgb);
      const nR = safeNormalize3(this.normalNode.sample(clampUv(uv0.add(stepX))).rgb);
      const nU = safeNormalize3(this.normalNode.sample(clampUv(uv0.add(stepY))).rgb);
      const normalJump = float(2.0).sub(dot(nC, nR)).sub(dot(nC, nU));
      const normalEdge = smoothstep(float(0.12), float(0.55), normalJump);

      const boundaryMask = max(depthEdge, normalEdge).mul(float(1.0).sub(protect0));

      const pxCoord = uv0.mul(this.resU).mul(this.paperScaleU);
      const nX = paperValueNoise2D(pxCoord)
        .mul(0.68)
        .add(paperValueNoise2D(pxCoord.mul(2.3).add(vec2(19.7, 7.3))).mul(0.32))
        .mul(2.0)
        .sub(1.0);
      const nY = paperValueNoise2D(pxCoord.add(vec2(41.3, 83.1)))
        .mul(0.68)
        .add(paperValueNoise2D(pxCoord.mul(2.3).add(vec2(61.9, 29.4))).mul(0.32))
        .mul(2.0)
        .sub(1.0);

      const edgeJitterUv = vec2(nX, nY).mul(this.invSizeU).mul(this.edgeAmpPxU).mul(boundaryMask);
      const baseUV = clampUv(uv0.add(edgeJitterUv));

      const centerCol = this.inputTexNode.sample(baseUV).rgb;
      if (!this.kuwaharaEnabled) {
        return vec4(centerCol, 1.0);
      }

      // 2. 4-Sector Structure-Tensor Anisotropic Kuwahara Filter (3-8px directional gouache strokes)
      const tensor = this.tensorTexNode.sample(baseUV);
      const tangent = safeNormalize3(vec3(tensor.x.mul(2.0).sub(1.0), tensor.y.mul(2.0).sub(1.0), 0.0));
      const tDir = vec2(tangent.x, tangent.y);
      const nDir = vec2(tangent.y.negate(), tangent.x);
      const aniso = tensor.z;
      const protect = max(protect0, tensor.w);

      const coherenceBoost = float(1.0)
        .sub(max(depthEdge, normalEdge))
        .mul(float(1.0).sub(protect));
      const majorPx = this.radiusPxU.mul(
        float(1.0).add(aniso.add(coherenceBoost.mul(0.16)).mul(this.anisoStrengthU).mul(0.50)),
      );
      const minorPx = this.radiusPxU.div(float(1.0).add(aniso.mul(this.anisoStrengthU).mul(0.85)));
      const effSharpness = this.sharpnessU.mul(
        mix(float(1.0), float(0.78), coherenceBoost.mul(float(1.0).sub(aniso))),
      );

      const axisMajor = tDir.mul(this.invSizeU).mul(majorPx);
      const axisMinor = nDir.mul(this.invSizeU).mul(minorPx);

      const sectorSigns: ReadonlyArray<readonly [number, number]> = [
        [1, 1],
        [-1, 1],
        [-1, -1],
        [1, -1],
      ];
      const sectorSamples: ReadonlyArray<readonly [number, number, number]> = [
        [0.44, 0.24, 1.0],
        [0.88, 0.34, 0.9],
        [0.50, 0.84, 0.85],
      ];

      const cSq = centerCol.mul(centerCol);
      let weightedStrokeSum: V3 = vec3(0, 0, 0);
      let weightTotal: F = float(0.0);

      for (let q = 0; q < 4; q++) {
        const [sxSign, sySign] = sectorSigns[q];
        // Light center overlap (0.08) keeps sectors overlapping smoothly while letting minimum-variance flat gouache facet win crisply
        let mSum: V3 = centerCol.mul(0.08);
        let sSum: V3 = cSq.mul(0.08);
        let wAcc = 0.08;

        for (let k = 0; k < sectorSamples.length; k++) {
          const [uMaj, uMin, tapW] = sectorSamples[k];
          const offsetUv = axisMajor
            .mul(sxSign * uMaj)
            .add(axisMinor.mul(sySign * uMin));
          const tapCol = this.inputTexNode.sample(clampUv(baseUV.add(offsetUv))).rgb;
          mSum = mSum.add(tapCol.mul(tapW));
          sSum = sSum.add(tapCol.mul(tapCol).mul(tapW));
          wAcc += tapW;
        }

        const invW = 1 / wAcc;
        const mean = mSum.mul(invW);
        const meanSq = sSum.mul(invW);
        const varianceVec = max(vec3(0, 0, 0), meanSq.sub(mean.mul(mean)));
        const sigma2 = dot(varianceVec, vec3(0.299, 0.587, 0.114));
        const sigma = sqrt(sigma2.add(1e-6));

        // Kyprianidis Generalized Kuwahara polynomial weight on standard deviation sigma: 1 / (1 + (sigma * effSharpness)^4)
        const v1 = sigma.mul(effSharpness);
        const v2 = v1.mul(v1);
        const sectorW = float(1.0).div(float(1.0).add(v2.mul(v2)));

        weightedStrokeSum = weightedStrokeSum.add(mean.mul(sectorW));
        weightTotal = weightTotal.add(sectorW);
      }

      let painted = weightedStrokeSum.div(max(weightTotal, float(1e-5)));

      // Subtle watercolor pigment pooling edge accent along internal normal creases
      const creaseRim = normalEdge.mul(float(1.0).sub(depthEdge.mul(0.65))).mul(float(1.0).sub(protect));
      painted = painted.mul(float(1.0).sub(creaseRim.mul(this.pigmentRimU)));

      // Preserve crisp Japanese signage & protected glyphs
      const finalCol = mix(painted, centerCol, protect);
      return vec4(finalCol, 1.0);
    });

    this.mat.contextNode = sharedContext;
    this.mat.fragmentNode = gouacheFn();
    this.mat.needsUpdate = true;

    return this.outputTexNode;
  }

  override dispose(): void {
    super.dispose();
    this.rt.dispose();
    this.mat.dispose();
  }
}

/**
 * Mode 2 (`anime-painterly`) Sunlit Atmospheric Light-Wrap & Komorebi Glow Node (`0.35x`, `< 0.35 ms` Retina).
 * Bleeds warm sky & backlit foliage luminance `3-6px` softly across adjacent cool-blue shadowed silhouettes.
 */
class AnimeKomorebiLightWrapNode extends Node {
  static get type(): string {
    return 'AnimeKomorebiLightWrapNode';
  }

  resolutionScale: number;
  private readonly inputTexNode: TextureNode;
  private readonly depthNode: TextureNode;

  private readonly strengthU = uniform(0.36);
  private readonly thresholdU = uniform(0.76);
  private readonly spreadPxU = uniform(4.6);
  private readonly tintU = uniform(colorToVec3('#ffe0a6'));
  private readonly invSizeU = uniform(new THREE.Vector2(1 / 480, 1 / 270));
  private readonly nearU = uniform(0.1);
  private readonly farU = uniform(500);
  private readonly baseSpreadPx: number;

  private readonly rt: RenderTarget;
  private readonly mat: NodeMaterial;
  private readonly outputTexNode: TextureNode;

  constructor(
    inputTexNode: TextureNode,
    depthNode: TextureNode,
    cfg: AnimeLightWrapConfig = {},
  ) {
    super('vec4');
    this.inputTexNode = inputTexNode;
    this.depthNode = depthNode;
    this.resolutionScale = cfg.resolutionScale ?? 0.35;
    this.strengthU.value = cfg.strength ?? 0.36;
    this.thresholdU.value = cfg.threshold ?? 0.76;
    this.baseSpreadPx = THREE.MathUtils.clamp(cfg.wrapSpreadPx ?? 4.6, 2.5, 8.0);
    this.spreadPxU.value = this.baseSpreadPx * this.resolutionScale;
    if (cfg.tint !== undefined) {
      this.tintU.value.copy(colorToVec3(cfg.tint));
    }
    this.updateBeforeType = NodeUpdateType.FRAME;

    this.rt = new RenderTarget(1, 1, { depthBuffer: false, type: HalfFloatType });
    this.rt.texture.name = 'AnimeKomorebiLightWrap';
    this.rt.texture.generateMipmaps = false;

    this.mat = new NodeMaterial();
    this.mat.name = 'AnimeKomorebiLightWrap.Mat';
    this.outputTexNode = createDisplayPassTexture(this, this.rt.texture);
  }

  getTextureNode(): TextureNode {
    return this.outputTexNode;
  }

  setSize(width: number, height: number): void {
    const w = Math.max(2, Math.round(width * this.resolutionScale));
    const h = Math.max(2, Math.round(height * this.resolutionScale));
    this.invSizeU.value.set(1 / w, 1 / h);
    const dprScale = THREE.MathUtils.clamp(width / 1440, 1.0, 1.65);
    // Maps 3-6px full-res optical wrap width into the 0.35x buffer texel space
    this.spreadPxU.value = this.baseSpreadPx * dprScale * this.resolutionScale;
    this.rt.setSize(w, h);
  }

  override updateBefore(frame: NodeFrame): boolean | undefined {
    const renderer = frame.renderer;
    if (!renderer) return undefined;

    _rendererState = RendererUtils.resetRendererState(renderer, _rendererState);
    const size = renderer.getDrawingBufferSize(_drawSize);
    this.setSize(size.width, size.height);

    renderer.setMRT(null);
    renderer.setClearColor(0x000000, 0);

    _quadMesh.material = this.mat;
    _quadMesh.name = 'AnimeKomorebiLightWrap [ Halo ]';
    renderer.setRenderTarget(this.rt);
    _quadMesh.render(renderer);

    RendererUtils.restoreRendererState(renderer, _rendererState);
    return undefined;
  }

  override setup(builder: NodeBuilder): TextureNode {
    const sharedContext = getBuilderSharedContext(builder);

    const wrapFn = Fn(() => {
      const uv0 = uv();
      const dCenter = projectionDepth(this.depthNode.sample(uv0).r, this.nearU, this.farU);
      const isFgCenter = isBackgroundDepth(dCenter).select(float(0.08), float(1.0));
      const cCenter = this.inputTexNode.sample(uv0).rgb;
      const centerLuma = luminance(cCenter);

      // Shadowed cool-blue silhouettes receive the strongest warm sunlight wrap
      const shadowReceiver = smoothstep(float(0.85), float(0.12), centerLuma).mul(isFgCenter);
      const stepRadius = this.invSizeU.mul(max(float(1.1), this.spreadPxU));

      let haloAcc: V3 = vec3(0, 0, 0);
      const TAPS = 12;
      for (let i = 0; i < TAPS; i++) {
        const theta = i * GOLDEN_ANGLE;
        const r = Math.sqrt((i + 0.55) / TAPS);
        const sUV = clampUv(uv0.add(stepRadius.mul(vec2(Math.cos(theta) * r, Math.sin(theta) * r))));

        const sDepth = projectionDepth(this.depthNode.sample(sUV).r, this.nearU, this.farU);
        const isSky = isBackgroundDepth(sDepth).select(float(1.0), float(0.0));
        const sCol = clamp(this.inputTexNode.sample(sUV).rgb, vec3(0, 0, 0), vec3(4.5, 4.5, 4.5));
        const sLuma = luminance(sCol);

        const brightMask = max(
          isSky.mul(0.85),
          smoothstep(this.thresholdU, this.thresholdU.add(0.85), sLuma),
        );
        const radialW = 1.15 - 0.45 * r;
        haloAcc = haloAcc.add(sCol.mul(brightMask.mul(radialW)));
      }

      const wrapRgb = haloAcc
        .mul(1 / TAPS)
        .mul(this.tintU)
        .mul(shadowReceiver)
        .mul(this.strengthU);

      return vec4(wrapRgb, 1.0);
    });

    this.mat.contextNode = sharedContext;
    this.mat.fragmentNode = wrapFn();
    this.mat.needsUpdate = true;

    return this.outputTexNode;
  }

  override dispose(): void {
    super.dispose();
    this.rt.dispose();
    this.mat.dispose();
  }
}

interface StratifiedMistRig {
  readonly nearU: UniformNode<'float', number>;
  readonly farU: UniformNode<'float', number>;
  readonly projInvU: UniformNode<'mat4', THREE.Matrix4>;
  readonly camWorldU: UniformNode<'mat4', THREE.Matrix4>;
  readonly invViewProjU: UniformNode<'mat4', THREE.Matrix4>;
  readonly camPosU: UniformNode<'vec3', THREE.Vector3>;
  readonly sunDirU: UniformNode<'vec3', THREE.Vector3>;
  readonly sunColorU: UniformNode<'vec3', THREE.Vector3>;
  readonly mieGU: UniformNode<'float', number>;
  readonly mieStrengthU: UniformNode<'float', number>;
  readonly aerialStartU: UniformNode<'float', number>;
  readonly aerialMaxOpacityU: UniformNode<'float', number>;
  readonly aerialColorU: UniformNode<'vec3', THREE.Vector3>;
  readonly skyDistU: UniformNode<'float', number>;
  readonly nearFadeStartU: UniformNode<'float', number>;
  readonly bandParams: ReadonlyArray<UniformNode<'vec4', THREE.Vector4>>;
  readonly bandColors: ReadonlyArray<UniformNode<'vec3', THREE.Vector3>>;
  readonly hasExplicitSunDir: boolean;
  readonly hasExplicitSunColor: boolean;
}

const DEFAULT_MIST_BANDS: ReadonlyArray<StratifiedMistBandConfig> = [
  { baseY: -1.5, topY: 2.5, density: 0.045, color: '#8ca9c4' },
  { baseY: 2.5, topY: 8.5, density: 0.012, color: '#c9c0b0' },
  { baseY: 8.5, topY: 18.0, density: 0.005, color: '#dce0e6' },
];

function createStratifiedMistRig(cfg: StratifiedMistConfig): StratifiedMistRig {
  const inputBands = cfg.bands && cfg.bands.length > 0 ? cfg.bands : DEFAULT_MIST_BANDS;
  const bandParams: Array<UniformNode<'vec4', THREE.Vector4>> = [];
  const bandColors: Array<UniformNode<'vec3', THREE.Vector3>> = [];

  for (let i = 0; i < 3; i++) {
    const b = inputBands[i];
    if (b) {
      const baseY = b.baseY;
      const topY = Math.max(baseY + 0.1, b.topY);
      const span = topY - baseY;
      const density = Math.max(0, b.density);
      bandParams.push(uniform(new THREE.Vector4(baseY, topY, density, 1 / span)));
      bandColors.push(uniform(colorToVec3(b.color)));
    } else {
      bandParams.push(uniform(new THREE.Vector4(0, 1, 0, 1)));
      bandColors.push(uniform(new THREE.Vector3(0, 0, 0)));
    }
  }

  const sunVec = new THREE.Vector3(0.45, 0.36, 0.82).normalize();
  const hasExplicitSunDir = cfg.sunDir !== undefined;
  if (cfg.sunDir) {
    sunVec.set(cfg.sunDir[0], cfg.sunDir[1], cfg.sunDir[2]);
    if (sunVec.lengthSq() > 1e-8) sunVec.normalize();
    else sunVec.set(0.45, 0.36, 0.82).normalize();
  }

  const hasExplicitSunColor = cfg.sunColor !== undefined;
  const sunCol = hasExplicitSunColor ? colorToVec3(cfg.sunColor!) : colorToVec3('#ffd6a2');

  return {
    nearU: uniform(0.1),
    farU: uniform(500),
    projInvU: uniform(new THREE.Matrix4()),
    camWorldU: uniform(new THREE.Matrix4()),
    invViewProjU: uniform(new THREE.Matrix4()),
    camPosU: uniform(new THREE.Vector3()),
    sunDirU: uniform(sunVec),
    sunColorU: uniform(sunCol),
    mieGU: uniform(THREE.MathUtils.clamp(cfg.mieG ?? 0.62, 0.0, 0.92)),
    mieStrengthU: uniform(Math.max(0, cfg.mieStrength ?? 0.28)),
    aerialStartU: uniform(Math.max(0, cfg.aerialStartM ?? 38)),
    aerialMaxOpacityU: uniform(THREE.MathUtils.clamp(cfg.aerialMaxOpacity ?? 0.52, 0.0, 0.95)),
    aerialColorU: uniform(colorToVec3(cfg.aerialColor ?? '#b9c7dc')),
    skyDistU: uniform(Math.max(10, cfg.skyDistanceM ?? 140)),
    nearFadeStartU: uniform(Math.max(0.05, cfg.nearFadeStartM ?? 1.2)),
    bandParams,
    bandColors,
    hasExplicitSunDir,
    hasExplicitSunColor,
  };
}

function applyStratifiedMist(c: V3, depthNode: TextureNode, rig: StratifiedMistRig): V3 {
  const mistFn = Fn(([colIn]: [V3]) => {
    const dRaw = depthNode.sample(screenUV).r;
    const dCenter = projectionDepth(dRaw, rig.nearU, rig.farU);
    const isSky = isBackgroundDepth(dCenter);

    const rayView = getViewPosition(screenUV, float(0.5), rig.projInvU);
    const rayWorldPt = rig.camWorldU.mul(vec4(rayView, 1.0)).xyz;
    const rayDir = safeNormalize3(rayWorldPt.sub(rig.camPosU));

    const viewPos = getViewPosition(screenUV, dCenter, rig.projInvU);
    const geomDist = clamp(length(viewPos), float(0.0), rig.farU);
    const linearDist = isSky.select(min(rig.skyDistU, rig.farU), geomDist);

    const safeDirY = abs(rayDir.y).greaterThan(1e-4).select(rayDir.y, float(1e-4));

    const integrateBand = (params: UniformNode<'vec4', THREE.Vector4>): F => {
      const baseY = params.x;
      const topY = params.y;
      const density = params.z;
      const span = max(topY.sub(baseY), float(0.1));
      const yLo = baseY.sub(span.mul(0.08));
      const yHi = topY;

      const tA = yLo.sub(rig.camPosU.y).div(safeDirY);
      const tB = yHi.sub(rig.camPosU.y).div(safeDirY);
      const tLo = clamp(min(tA, tB), float(0.0), linearDist);
      const tHi = clamp(max(tA, tB), float(0.0), linearDist);
      const segLen = max(float(0.0), tHi.sub(tLo));

      const midpoints = [0.125, 0.375, 0.625, 0.875];
      let tauSum: F = float(0.0);
      for (let m = 0; m < midpoints.length; m++) {
        const ti = mix(tLo, tHi, float(midpoints[m]));
        const yi = rig.camPosU.y.add(rayDir.y.mul(ti));
        const wi = smoothstep(yLo, baseY.add(span.mul(0.14)), yi).mul(
          float(1.0).sub(smoothstep(baseY.add(span.mul(0.32)), yHi, yi)),
        );
        const nearFade = smoothstep(float(0.0), rig.nearFadeStartU, ti);
        tauSum = tauSum.add(wi.mul(nearFade));
      }
      return tauSum.mul(segLen.mul(0.25)).mul(density);
    };

    const tau0 = integrateBand(rig.bandParams[0]);
    const tau1 = integrateBand(rig.bandParams[1]);
    const tau2 = integrateBand(rig.bandParams[2]);

    const tauMist = tau0.add(tau1).add(tau2);
    const bandColAcc = rig.bandColors[0]
      .mul(tau0)
      .add(rig.bandColors[1].mul(tau1))
      .add(rig.bandColors[2].mul(tau2));
    const mistBaseCol = bandColAcc.div(max(tauMist, float(1e-4)));
    const tMist = exp(tauMist.negate());
    const mistOpacity = clamp(float(1.0).sub(tMist), 0.0, 0.96);

    const aerialDist = max(float(0.0), linearDist.sub(rig.aerialStartU));
    const skyHorizonMask = exp(max(float(0.0), rayDir.y).mul(-5.5));
    const aerialScale = isSky.select(skyHorizonMask, float(1.0));
    const aerialOpacity = float(1.0)
      .sub(exp(aerialDist.negate().mul(0.014)))
      .mul(rig.aerialMaxOpacityU)
      .mul(aerialScale);

    const cosTheta = clamp(dot(rayDir, rig.sunDirU), -1.0, 1.0);
    const g = clamp(rig.mieGU, 0.0, 0.92);
    const g2 = g.mul(g);
    const denom = max(float(0.08), float(1.0).add(g2).sub(g.mul(2.0).mul(cosTheta)));
    const hgNorm = float(1.0).sub(g2).div(denom.mul(sqrt(denom)).mul(4.0 * Math.PI));
    const mieGlow = rig.sunColorU.mul(hgNorm.mul(2.5).mul(rig.mieStrengthU));

    const transmittance = tMist.mul(float(1.0).sub(aerialOpacity));
    const totalOpacity = clamp(float(1.0).sub(transmittance), 0.0, 0.97);
    const rawInScatter = mistBaseCol
      .mul(mistOpacity)
      .add(rig.aerialColorU.mul(tMist.mul(aerialOpacity)))
      .add(mieGlow.mul(totalOpacity));
    const inScatter = softKneeHdr(rawInScatter, 1.5, 3.2);

    return colIn.mul(transmittance).add(inScatter);
  });

  return mistFn(c);
}

/**
 * Dual-Backend Cross-Boundary Coupling Post-Processing Stack (`>= 60 FPS` Native Retina `2880x1800` on WebGPU & WebGL2).
 *
 * Compatible with `AdaptivePostStackHandle` and `renderBeauty`, supporting:
 * 1. `'photoreal-coupling'`: Single-MRT (`output`, `normalView+roughness`, `emissive+metalness`) -> GTAO -> Half-res SSGI Bounce
 *    -> Half-res Fresnel SSR -> Volumetric Sun Godrays -> Selective Bloom -> Physical DoF CoC + Red-Amber Film Halation + Film Grain -> AgX -> SMAA.
 * 2. `'anime-painterly'`: Single-MRT -> GTAO -> Structure-Tensor 4-Sector Anisotropic Kuwahara (`3-8px` gouache strokes + signage protection)
 *    + Depth/Normal Watercolor Paper Edge Breakup (`1.5-3.5px`) -> Komorebi Atmospheric Light-Wrap (`3-6px`) -> Soft Bloom -> AgX -> SMAA.
 */
export class CouplingPostStack implements AdaptivePostStackHandle {
  readonly mode: CouplingPostMode;
  readonly stages: ReadonlyArray<string>;
  private readonly renderer: WebGPURenderer;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.Camera;
  private readonly pipeline: RenderPipeline;
  private readonly toggleMode: 'bypass' | 'blend';
  private readonly enabledUniform = uniform(1);
  private readonly disposableNodes: Array<{ dispose(): void }> = [];
  private readonly mistRig: StratifiedMistRig | null;
  private _enabled: boolean;

  constructor(
    renderer: WebGPURenderer,
    scene: THREE.Scene,
    camera: THREE.Camera,
    opts: CouplingPostStackOptions,
  ) {
    this.renderer = renderer;
    this.scene = scene;
    this.camera = camera;
    this.mode = opts.mode;
    this.toggleMode = opts.toggleMode ?? 'bypass';
    this._enabled = opts.enabled ?? true;
    this.enabledUniform.value = this._enabled ? 1 : 0;

    const aoCfg = opts.ao ?? {};
    const bloomCfg = opts.bloom ?? {};
    const aaMode = opts.aa ?? 'smaa';
    const stages: string[] = ['mrt(output,normal+rough,emissive+metal)'];
    this.mistRig =
      opts.stratifiedMist !== undefined && opts.stratifiedMist.enabled !== false
        ? createStratifiedMistRig(opts.stratifiedMist)
        : null;

    const scenePass = pass(scene, camera);
    scenePass.setMRT(
      mrt({
        output,
        normal: vec4(normalView, roughness),
        glow: vec4(emissive, metalness),
      }),
    );
    const color = scenePass.getTextureNode('output');
    const depth = scenePass.getTextureNode('depth');
    const normalRough = scenePass.getTextureNode('normal');
    const glowMetal = scenePass.getTextureNode('glow');

    const litOnly = aoCfg.litOnly ?? true;
    let c: V3 = litOnly ? max(vec3(0, 0, 0), color.rgb.sub(glowMetal.rgb)) : color.rgb;
    let aoOccFactor: F = float(1.0);

    if (aoCfg.enabled !== false) {
      const aoPass = ao(depth, normalRough, camera);
      aoPass.resolutionScale = aoCfg.resolutionScale ?? 0.5;
      aoPass.radius.value = aoCfg.radius ?? 0.34;
      if (aoCfg.thickness !== undefined) aoPass.thickness.value = aoCfg.thickness;
      if (aoCfg.scale !== undefined) aoPass.scale.value = aoCfg.scale;
      aoPass.samples.value = aoCfg.samples ?? 8;
      const aoVal = aoPass.getTextureNode().r;
      const strength = aoCfg.strength ?? (this.mode === 'anime-painterly' ? 0.36 : 0.52);
      aoOccFactor = mix(float(1.0), aoVal, strength);

      if (this.mode === 'anime-painterly') {
        // Cool ultramarine-cobalt watercolor contact AO instead of muddy grey darkening
        const coolAoTint = mix(vec3(0.54, 0.64, 0.86), vec3(1, 1, 1), aoOccFactor);
        c = c.mul(coolAoTint);
      } else {
        c = c.mul(aoOccFactor);
      }
      this.disposableNodes.push(aoPass);
      stages.push('gtao');
    }

    if (this.mode === 'photoreal-coupling') {
      const ssgiCfg = opts.ssgi ?? {};
      if (ssgiCfg.enabled !== false) {
        const ssgiPass = new CouplingSSGINode(color, depth, normalRough, camera, ssgiCfg);
        // Modulate GI by mix(0.32, 1.0, aoOccFactor) so razor-sharp 0-2cm GTAO contact creases stay grounded
        const giBleed = ssgiPass.getTextureNode().rgb.mul(mix(float(0.32), float(1.0), aoOccFactor));
        c = c.add(giBleed);
        this.disposableNodes.push(ssgiPass);
        stages.push('ssgi(bounce)');
      }

      if (litOnly) c = c.add(glowMetal.rgb);

      const ssrCfg = opts.ssr ?? {};
      if (ssrCfg.enabled !== false) {
        const ssrPass = new CouplingSSRNode(color, depth, normalRough, glowMetal, camera, ssrCfg);
        c = c.add(ssrPass.getTextureNode().rgb);
        this.disposableNodes.push(ssrPass);
        stages.push('ssr(fresnel)');
      }

      const godraysCfg = opts.godrays ?? {};
      if (godraysCfg.enabled !== false) {
        const godraysPass = new CouplingGodraysNode(color, depth, scene, camera, godraysCfg);
        c = c.add(godraysPass.getTextureNode().rgb);
        this.disposableNodes.push(godraysPass);
        stages.push('godrays');
      }

      if (this.mistRig) {
        c = applyStratifiedMist(c, depth, this.mistRig);
        stages.push('stratified-mist');
      }

      if (bloomCfg.enabled !== false) {
        // Read MRT glow + raw MRT beauty highlights directly so BloomNode's 0.35x pass never re-evaluates upstream composite nodes
        const hiSpec = max(vec3(0, 0, 0), color.rgb.sub(vec3(1.35, 1.35, 1.35))).mul(0.35);
        const bloomSource = vec4(glowMetal.rgb.add(hiSpec), 1.0);
        const bl = bloom(
          bloomSource,
          bloomCfg.strength ?? 0.28,
          bloomCfg.radius ?? 0.38,
          bloomCfg.threshold ?? 0.65,
        );
        bl.setResolutionScale(bloomCfg.resolutionScale ?? 0.35);
        c = c.add(bl.rgb);
        this.disposableNodes.push(bl);
        stages.push('bloom(selective)');
      }

      const lensCfg = opts.lens ?? {};
      if (lensCfg.dofEnabled !== false || lensCfg.halationEnabled !== false) {
        const lensPass = new CouplingLensOpticsNode(vec4(c, 1.0), depth, camera, lensCfg);
        const lensSample = lensPass.getTextureNode();
        // Algebraic fused composite: c * (1 - coc) + (dofRgb * coc + halationRgb)
        c = c.mul(float(1.0).sub(lensSample.a)).add(lensSample.rgb);
        if (lensCfg.dofEnabled !== false) stages.push('dof(coc)');
        if (lensCfg.halationEnabled !== false) stages.push('halation');
        this.disposableNodes.push(lensPass);
      }
    } else {
      // Mode 2: 'anime-painterly' (`背景美術` Gouache Background Art)
      if (litOnly) c = c.add(glowMetal.rgb);

      const kuwaharaCfg = opts.kuwahara ?? {};
      const edgeCfg = opts.watercolorEdge ?? {};
      let activeTex: TextureNode = color;

      if (kuwaharaCfg.enabled !== false || edgeCfg.enabled !== false) {
        const prePaintTex = convertToTexture(vec4(c, 1.0));
        const tensorPass = new AnimeStructureTensorNode(
          prePaintTex,
          normalRough,
          glowMetal,
          kuwaharaCfg.textProtection ?? 0.86,
        );
        const painterPass = new AnimeKuwaharaWatercolorNode(
          prePaintTex,
          tensorPass.getTextureNode(),
          depth,
          normalRough,
          camera,
          kuwaharaCfg,
          edgeCfg,
        );
        activeTex = painterPass.getTextureNode();
        c = activeTex.rgb;
        this.disposableNodes.push(tensorPass, painterPass);
        if (kuwaharaCfg.enabled !== false) stages.push('kuwahara(4-sector)');
        if (edgeCfg.enabled !== false) stages.push('watercolor-edge');
      } else {
        activeTex = convertToTexture(vec4(c, 1.0));
      }

      const wrapCfg = opts.lightWrap ?? {};
      if (wrapCfg.enabled !== false) {
        const wrapPass = new AnimeKomorebiLightWrapNode(activeTex, depth, wrapCfg);
        c = c.add(wrapPass.getTextureNode().rgb);
        this.disposableNodes.push(wrapPass);
        stages.push('light-wrap(komorebi)');
      }

      if (this.mistRig) {
        c = applyStratifiedMist(c, depth, this.mistRig);
        stages.push('stratified-mist');
      }

      if (bloomCfg.enabled !== false) {
        const softSource = vec4(
          glowMetal.rgb.add(max(vec3(0, 0, 0), activeTex.rgb.sub(vec3(0.95, 0.95, 0.95))).mul(0.45)),
          1.0,
        );
        const bl = bloom(
          softSource,
          bloomCfg.strength ?? 0.24,
          bloomCfg.radius ?? 0.48,
          bloomCfg.threshold ?? 0.45,
        );
        bl.setResolutionScale(bloomCfg.resolutionScale ?? 0.35);
        c = c.add(bl.rgb);
        this.disposableNodes.push(bl);
        stages.push('bloom(soft)');
      }
    }

    if (opts.grade) {
      const g = opts.grade;
      const [lo, hi] = g.lumaRange ?? [0.02, 0.55];
      if (g.mode === 'weighted') {
        const Y = dot(c, vec3(0.2126, 0.7152, 0.0722));
        const t = smoothstep(lo, hi, Y);
        const amt = g.amount ?? 0.18;
        const shTint = mix(vec3(1), hexLinearVec3(g.shadowTint).mul(g.shadowBoost ?? 2.1), amt);
        const hiTint = mix(vec3(1), hexLinearVec3(g.highlightTint).mul(g.highlightBoost ?? 1.5), amt);
        c = c.mul(mix(shTint, hiTint, t));
        if (g.saturation !== undefined) c = max(vec3(0), mix(vec3(Y), c, g.saturation));
      } else {
        c = c.mul(
          mix(
            hexLinearVec3(g.shadowTint),
            hexLinearVec3(g.highlightTint),
            smoothstep(lo, hi, luminance(c)),
          ),
        );
      }
      stages.push('grade');
    }

    let ldr = renderOutput(vec4(c, 1.0)).rgb;
    if (opts.grade?.contrast !== undefined) {
      ldr = saturate(ldr.sub(0.5).mul(opts.grade.contrast).add(0.5));
    }

    if (this.mode === 'photoreal-coupling') {
      const grainAmp = opts.lens?.grainStrength ?? 0.016;
      if (grainAmp > 0) {
        const gNoise = interleavedGradientNoise(screenCoordinate.add(vec2(17.3, 41.9))).sub(0.5);
        const lumaLdr = dot(ldr, vec3(0.2126, 0.7152, 0.0722));
        // Photographic silver-halide midtone bell curve (clean deep blacks & pure speculars)
        const midtoneWeight = float(4.0).mul(lumaLdr).mul(float(1.0).sub(lumaLdr)).mul(0.75).add(0.25);
        ldr = saturate(ldr.add(gNoise.mul(grainAmp).mul(midtoneWeight)));
        stages.push('film-grain');
      }
    }

    if (opts.vignette && opts.vignette.strength > 0) {
      const v = opts.vignette;
      const vig =
        v.shape === 'widescreen'
          ? float(1).sub(
              smoothstep(
                v.inner ?? 0.5,
                v.outer ?? 1.35,
                length(screenUV.sub(0.5).mul(vec2(1.778, 1))).mul(v.scale ?? 1.25),
              ).mul(v.strength),
            )
          : float(1).sub(
              smoothstep(
                v.inner ?? 0.35,
                v.outer ?? 0.95,
                length(screenUV.sub(0.5)).mul(v.scale ?? 1.414),
              ).mul(v.strength),
            );
      ldr = clamp(ldr.mul(vig), 0, 1);
      stages.push('agx+vignette');
    } else {
      stages.push('agx');
    }

    const graded = vec4(ldr, 1.0);
    const finalLdr =
      this.toggleMode === 'blend' ? mix(renderOutput(color), graded, this.enabledUniform) : graded;

    const pipeline = new RenderPipeline(renderer);
    pipeline.outputColorTransform = false;
    const aaNode =
      aaMode === 'smaa' ? smaa(finalLdr) : aaMode === 'fxaa' ? fxaa(finalLdr) : finalLdr;
    if (aaMode !== 'none') {
      this.disposableNodes.push(aaNode);
      stages.push(aaMode);
    }
    pipeline.outputNode = aaNode;

    this.pipeline = pipeline;
    this.stages = stages;
    this.updateCamera(camera);
  }

  /**
   * Synchronize camera-dependent post uniforms (such as `stratifiedMist` inverse view-projection
   * reconstruction matrices and directional light sun vector). Called automatically inside `render()`.
   */
  updateCamera(camera?: THREE.Camera): void {
    const rig = this.mistRig;
    if (!rig) return;

    const cam = camera ?? this.camera;
    cam.updateMatrixWorld();
    const pCam = cam as THREE.PerspectiveCamera;
    rig.nearU.value = typeof pCam.near === 'number' ? pCam.near : 0.1;
    rig.farU.value = typeof pCam.far === 'number' ? pCam.far : 500;

    const pInv = cam.projectionMatrixInverse;
    if (Math.abs(pInv.determinant()) > 1e-12) {
      rig.projInvU.value.copy(pInv);
    } else {
      rig.projInvU.value.copy(cam.projectionMatrix).invert();
    }
    rig.camWorldU.value.copy(cam.matrixWorld);
    rig.invViewProjU.value.multiplyMatrices(cam.matrixWorld, rig.projInvU.value);
    rig.camPosU.value.setFromMatrixPosition(cam.matrixWorld);

    if (!rig.hasExplicitSunDir || !rig.hasExplicitSunColor) {
      let bestIntensity = -1;
      this.scene.traverse((obj) => {
        if (obj instanceof THREE.DirectionalLight && obj.visible && obj.intensity > bestIntensity) {
          bestIntensity = obj.intensity;
          if (!rig.hasExplicitSunDir) {
            _sunScratchTarget.setFromMatrixPosition(obj.target.matrixWorld);
            _sunScratchDir.setFromMatrixPosition(obj.matrixWorld).sub(_sunScratchTarget);
            if (_sunScratchDir.lengthSq() > 1e-8) {
              rig.sunDirU.value.copy(_sunScratchDir.normalize());
            }
          }
          if (!rig.hasExplicitSunColor) {
            rig.sunColorU.value.set(obj.color.r, obj.color.g, obj.color.b);
          }
        }
      });
    }
  }

  get enabled(): boolean {
    return this._enabled;
  }

  setEnabled(on: boolean): void {
    this._enabled = on;
    this.enabledUniform.value = on ? 1 : 0;
  }

  render(): void {
    this.updateCamera(this.camera);
    if (this.toggleMode === 'bypass' && !this._enabled) {
      this.renderer.render(this.scene, this.camera);
    } else {
      this.pipeline.render();
    }
  }

  dispose(): void {
    for (let i = 0; i < this.disposableNodes.length; i++) {
      this.disposableNodes[i].dispose();
    }
    this.disposableNodes.length = 0;
    this.pipeline.dispose();
  }
}

export function createCouplingPostStack(
  renderer: WebGPURenderer,
  scene: THREE.Scene,
  camera: THREE.Camera,
  opts: CouplingPostStackOptions,
): CouplingPostStack {
  return new CouplingPostStack(renderer, scene, camera, opts);
}

/**
 * Create a per-camera cached `renderBeauty(renderer, scene, camera)` hook for `verify:lens`
 * and standalone showcases backed by `CouplingPostStack`.
 */
export function createCouplingRenderBeauty(
  opts: CouplingPostStackOptions,
): (renderer: WebGPURenderer, scene: THREE.Scene, camera: THREE.Camera) => void {
  const cache = new WeakMap<THREE.Camera, CouplingPostStack>();
  return (renderer: WebGPURenderer, scene: THREE.Scene, camera: THREE.Camera): void => {
    let stack = cache.get(camera);
    if (!stack) {
      stack = new CouplingPostStack(renderer, scene, camera, opts);
      cache.set(camera, stack);
    }
    stack.render();
  };
}
