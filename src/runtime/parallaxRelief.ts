import * as THREE from 'three';
import type { Node } from 'three/webgpu';
import {
  Break,
  Fn,
  If,
  Loop,
  abs,
  cameraPosition,
  clamp,
  cross,
  dFdx,
  dFdy,
  dot,
  float,
  length,
  max,
  min,
  mix,
  normalWorldGeometry,
  positionWorld,
  smoothstep,
  sqrt,
  texture,
  uv,
  vec2,
  vec3,
  vec4,
} from 'three/tsl';

type F = Node<'float'>;
type V2 = Node<'vec2'>;
type V3 = Node<'vec3'>;

/** Color channel containing the normalized heightfield (`0` = deepest recess, `1` = highest crest). */
export type ParallaxHeightChannel = 'r' | 'g' | 'b' | 'a';

/**
 * Options for dual-backend TSL Parallax Occlusion Mapping (POM) with marched contact self-shadow.
 * Uses a screen-space cotangent frame with an orthonormal triplanar fallback so geometries whose
 * vertex `tangent` attribute was stripped by `StaticMergeProxy` render NaN-free.
 */
export interface ParallaxReliefOptions {
  /** Heightfield or packed ORM/RDO texture sampled via explicit screen-space gradients. */
  readonly heightMap: THREE.Texture;
  /** Channel storing height in `[0, 1]` (default `'g'`, zero-cost for packed ORM/RDO maps). */
  readonly heightChannel?: ParallaxHeightChannel;
  /** Base UV coordinate node (default `uv()`). */
  readonly uvNode?: V2;
  /** Optional uniform/anisotropic UV tiling multiplier (default `1.0`). */
  readonly uvScale?: number | readonly [number, number] | V2;
  /** Physical relief depth in world meters (default `0.035`). */
  readonly heightScaleM?: number | F;
  /** Optional explicit UV-space depth scale overriding automatic meters-to-UV conversion. */
  readonly parallaxScaleUv?: number | F;
  /** Linear ray-march step count inside `fadeStartM` (clamped `[4, 24]`, default `12`). */
  readonly steps?: number;
  /** Grazing contact self-shadow march step count (clamped `[0, 8]`, default `4`). */
  readonly shadowSteps?: number;
  /** World-space unit direction pointing toward the dominant light (default `[0.45, 0.55, 0.70]`). */
  readonly lightDirWorld?: readonly [number, number, number] | V3;
  /** Distance (meters) where full POM depth begins fading out (default `10`). */
  readonly fadeStartM?: number;
  /** Distance (meters) where POM offset tapers to `0` and marching is skipped (default `22`). */
  readonly fadeEndM?: number;
  /** Minimum marched self-shadow multiplier (`[0.05, 1.0]`, default `0.32`). */
  readonly selfShadowFloor?: number;
  /** Self-shadow occlusion multiplier (default `1.0`). */
  readonly selfShadowStrength?: number;
  /** Invert sampled height (`1 - h`) when texture stores depth instead of height (default `false`). */
  readonly invertHeight?: boolean;
  /** World-space fragment position node (default `positionWorld`). */
  readonly worldPos?: V3;
  /** World-space fragment normal node (default `normalWorld`). */
  readonly worldNormal?: V3;
  /** Optional per-pixel mask `[0, 1]`; skips the POM ray-march loop when `0` (e.g. compound part weights). */
  readonly activeMask?: F;
}

/**
 * Outputs from {@link parallaxRelief}, ready to feed material maps and a single `bumpNormal` write.
 */
export interface ParallaxReliefResult {
  /** Parallax-offset UV coordinate for albedo, normal, roughness, and height lookups. */
  readonly uv: V2;
  /** Sampled normalized surface height in `[0, 1]` at the hit point. */
  readonly height: F;
  /** Marched grazing self-shadow factor in `[selfShadowFloor, 1.0]`. */
  readonly selfShadow: F;
  /** Distance-faded world-space height offset (meters) for a single `bumpNormal()` write. */
  readonly worldHeightOffset: F;
}

const DEFAULT_LIGHT_DIR: readonly [number, number, number] = [0.45, 0.55, 0.70];

function clampNum(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function safeNormalize3(v: V3): V3 {
  return v.div(max(length(v), float(1e-4)));
}

function toFloatNode(v: number | F): F {
  return typeof v === 'number' ? float(v) : v;
}

function toUvScaleNode(uvScale: ParallaxReliefOptions['uvScale']): V2 {
  if (uvScale === undefined) return vec2(1.0, 1.0);
  if (typeof uvScale === 'number') return vec2(uvScale, uvScale);
  if (Array.isArray(uvScale)) return vec2(uvScale[0], uvScale[1]);
  return uvScale as V2;
}

function toLightDirNode(lightDir: ParallaxReliefOptions['lightDirWorld']): V3 {
  if (lightDir === undefined) {
    const v = new THREE.Vector3(DEFAULT_LIGHT_DIR[0], DEFAULT_LIGHT_DIR[1], DEFAULT_LIGHT_DIR[2]).normalize();
    return vec3(v.x, v.y, v.z);
  }
  if (Array.isArray(lightDir)) {
    const v = new THREE.Vector3(lightDir[0], lightDir[1], lightDir[2]);
    if (v.lengthSq() < 1e-8) v.set(DEFAULT_LIGHT_DIR[0], DEFAULT_LIGHT_DIR[1], DEFAULT_LIGHT_DIR[2]);
    v.normalize();
    return vec3(v.x, v.y, v.z);
  }
  return safeNormalize3(lightDir as V3);
}

function pickChannel(sample: Node<'vec4'>, channel: ParallaxHeightChannel): F {
  if (channel === 'r') return sample.r;
  if (channel === 'b') return sample.b;
  if (channel === 'a') return sample.a;
  return sample.g;
}

/**
 * Dual-backend (`WebGPU` + `WebGL2`) TSL heightfield Parallax Occlusion Mapping (POM)
 * with 1 secant refinement step and short marched contact self-shadow.
 *
 * All screen-space derivatives (`dFdx`/`dFdy`) are evaluated unconditionally at the top of the
 * node function and every texture tap uses explicit gradients (`.grad(uvDx, uvDy)`) so marching
 * inside distance-gated `If`/`Loop` blocks stays WGSL-uniformity-safe with zero shader warnings.
 */
export function parallaxRelief(opts: ParallaxReliefOptions): ParallaxReliefResult {
  const heightChannel: ParallaxHeightChannel = opts.heightChannel ?? 'g';
  const baseUvRaw = opts.uvNode ?? uv();
  const baseUv = baseUvRaw.mul(toUvScaleNode(opts.uvScale));
  const wPos = opts.worldPos ?? positionWorld;
  const wNormal = opts.worldNormal ?? normalWorldGeometry;
  const heightScaleNode = toFloatNode(opts.heightScaleM ?? 0.035);
  const steps = Math.round(clampNum(opts.steps ?? 12, 4, 24));
  const shadowSteps = Math.round(clampNum(opts.shadowSteps ?? 4, 0, 8));
  const fadeStartM = Math.max(0.0, opts.fadeStartM ?? 10);
  const fadeEndM = Math.max(fadeStartM + 0.5, opts.fadeEndM ?? 22);
  const selfShadowFloor = clampNum(opts.selfShadowFloor ?? 0.32, 0.05, 1.0);
  const selfShadowStrength = Math.max(0.0, opts.selfShadowStrength ?? 1.0);
  const invertHeight = opts.invertHeight === true;
  const lightDirNode = toLightDirNode(opts.lightDirWorld);
  const explicitParallaxScale =
    opts.parallaxScaleUv !== undefined ? toFloatNode(opts.parallaxScaleUv) : null;

  // Single TextureNode binding reused across every explicit-gradient tap.
  const heightTex = texture(opts.heightMap);

  const reliefFn = Fn(() => {
    // Evaluate all derivatives unconditionally before any branch or loop (WGSL uniformity).
    const dp1 = dFdx(wPos);
    const dp2 = dFdy(wPos);
    const duv1 = dFdx(baseUv);
    const duv2 = dFdy(baseUv);

    const sampleHeight = (coords: V2): F => {
      const hRaw = pickChannel(heightTex.sample(coords).grad(duv1, duv2), heightChannel);
      const hClamped = clamp(hRaw, 0.0, 1.0);
      return invertHeight ? float(1.0).sub(hClamped) : hClamped;
    };

    const viewVec = cameraPosition.sub(wPos);
    const camDist = length(viewVec);
    const rawLodFade = float(1.0).sub(smoothstep(float(fadeStartM), float(fadeEndM), camDist));
    const lodFade = opts.activeMask ? rawLodFade.mul(clamp(opts.activeMask, 0.0, 1.0)) : rawLodFade;

    const h0 = sampleHeight(baseUv).toConst();
    const outUv = baseUv.toVar();
    const outHeight = h0.toVar();
    const outShadow = float(1.0).toVar();

    If(lodFade.greaterThan(0.005), () => {
      const N = safeNormalize3(wNormal);
      const V = safeNormalize3(viewVec);

      // Christian Schuler screen-space cotangent frame with NaN-free orthonormal fallback
      // when vertex tangents are absent (e.g. merged StaticMergeProxy geometry).
      const dp2perp = cross(dp2, N);
      const dp1perp = cross(N, dp1);
      const tRaw = dp2perp.mul(duv1.x).add(dp1perp.mul(duv2.x));
      const bRaw = dp2perp.mul(duv1.y).add(dp1perp.mul(duv2.y));
      const maxSq = max(dot(tRaw, tRaw), dot(bRaw, bRaw));

      const upRef = abs(N.y).lessThan(0.92).select(vec3(0.0, 1.0, 0.0), vec3(1.0, 0.0, 0.0));
      const tFallback = safeNormalize3(cross(upRef, N));
      const bFallback = safeNormalize3(cross(N, tFallback));

      const validBasis = maxSq.greaterThan(1e-12);
      const invMax = float(1.0).div(sqrt(max(maxSq, float(1e-12))));
      const T = validBasis.select(tRaw.mul(invMax), tFallback);
      const B = validBasis.select(bRaw.mul(invMax), bFallback);

      let effScaleUv: F;
      if (explicitParallaxScale !== null) {
        effScaleUv = max(explicitParallaxScale, float(0.0));
      } else {
        const uvGradLen = sqrt(max(dot(duv1, duv1).add(dot(duv2, duv2)), float(1e-10)));
        const posGradLen = sqrt(max(dot(dp1, dp1).add(dot(dp2, dp2)), float(1e-10)));
        const uvPerMeter = clamp(uvGradLen.div(posGradLen), 0.05, 16.0);
        effScaleUv = max(heightScaleNode, float(0.0)).mul(uvPerMeter);
      }

      const viewTS = vec3(dot(V, T), dot(V, B), dot(V, N));
      const grazingFade = smoothstep(float(0.02), float(0.18), abs(viewTS.z));
      const rawOffset = vec2(viewTS.x, viewTS.y)
        .div(max(abs(viewTS.z), float(0.22)))
        .mul(effScaleUv)
        .mul(lodFade)
        .mul(grazingFade);

      const offsetLen = length(rawOffset);
      const maxAllowedOffset = max(effScaleUv.mul(3.5), float(0.25));
      const clampedScale = min(float(1.0), maxAllowedOffset.div(max(offsetLen, float(1e-5))));
      const maxOffsetUv = rawOffset.mul(clampedScale);

      const layerStep = float(1.0 / steps);
      const deltaUv = maxOffsetUv.mul(layerStep);

      const curUv = baseUv.toVar();
      const prevUv = baseUv.toVar();
      const curDepth = float(0.0).toVar();
      const prevDepth = float(0.0).toVar();
      const curH = h0.toVar();
      const prevH = h0.toVar();

      Loop(steps, () => {
        const layerTarget = float(1.0).sub(curH);
        If(curDepth.greaterThanEqual(layerTarget), () => {
          Break();
        });
        prevUv.assign(curUv);
        prevDepth.assign(curDepth);
        prevH.assign(curH);

        curUv.assign(curUv.sub(deltaUv));
        curDepth.assign(curDepth.add(layerStep));
        curH.assign(sampleHeight(curUv));
      });

      // Secant refinement step between the last un-occluded and first occluded layer samples.
      const prevGap = float(1.0).sub(prevH).sub(prevDepth);
      const curGap = curDepth.sub(float(1.0).sub(curH));
      const gapSum = prevGap.add(curGap);
      const secantWeight = gapSum
        .greaterThan(1e-5)
        .select(clamp(prevGap.div(max(gapSum, float(1e-5))), 0.0, 1.0), float(0.5));

      const secantUv = mix(prevUv, curUv, secantWeight);
      const secantDepth = mix(prevDepth, curDepth, secantWeight);
      const secantH = sampleHeight(secantUv);
      const secantLayerGap = float(1.0).sub(secantH).sub(secantDepth);

      const useSecondHalf = secantLayerGap.greaterThan(0.0);
      const rUvA = useSecondHalf.select(secantUv, prevUv);
      const rDepthA = useSecondHalf.select(secantDepth, prevDepth);
      const rHA = useSecondHalf.select(secantH, prevH);
      const rUvB = useSecondHalf.select(curUv, secantUv);
      const rDepthB = useSecondHalf.select(curDepth, secantDepth);
      const rHB = useSecondHalf.select(curH, secantH);

      const rGapA = float(1.0).sub(rHA).sub(rDepthA);
      const rGapB = rDepthB.sub(float(1.0).sub(rHB));
      const rSum = rGapA.add(rGapB);
      const finalWeight = rSum
        .greaterThan(1e-5)
        .select(clamp(rGapA.div(max(rSum, float(1e-5))), 0.0, 1.0), float(0.5));

      outUv.assign(mix(rUvA, rUvB, finalWeight));
      outHeight.assign(sampleHeight(outUv));

      if (shadowSteps > 0 && selfShadowStrength > 0) {
        const L = safeNormalize3(lightDirNode);
        const lightTS = vec3(dot(L, T), dot(L, B), dot(L, N));
        If(lightTS.z.greaterThan(0.02), () => {
          const remH = max(float(0.0), float(1.0).sub(outHeight));
          const shadowSpanUv = vec2(lightTS.x, lightTS.y)
            .div(max(lightTS.z, float(0.16)))
            .mul(effScaleUv)
            .mul(lodFade)
            .mul(remH);
          const spanLen = length(shadowSpanUv);
          const shadowCap = min(float(1.0), maxAllowedOffset.div(max(spanLen, float(1e-5))));
          const cappedShadowUv = shadowSpanUv.mul(shadowCap);

          const maxOcc = float(0.0).toVar();
          Loop(shadowSteps, ({ i }) => {
            const fS = float(i).add(0.65).mul(1 / shadowSteps);
            const sUv = outUv.add(cappedShadowUv.mul(fS));
            const sH = sampleHeight(sUv);
            const rayH = outHeight.add(remH.mul(fS));
            const occ = max(float(0.0), sH.sub(rayH)).mul(float(1.0).sub(fS.mul(0.35)));
            maxOcc.assign(max(maxOcc, occ));
          });

          const shadowRaw = clamp(
            float(1.0).sub(maxOcc.mul(2.8 * selfShadowStrength)),
            selfShadowFloor,
            1.0,
          );
          const lightFade = lodFade.mul(smoothstep(float(0.02), float(0.12), lightTS.z));
          outShadow.assign(mix(float(1.0), shadowRaw, lightFade));
        });
      }
    });

    return vec4(outUv.x, outUv.y, outHeight, outShadow);
  });

  const packed = reliefFn();
  const viewVecOut = cameraPosition.sub(wPos);
  const lodFadeOut = float(1.0).sub(
    smoothstep(float(fadeStartM), float(fadeEndM), length(viewVecOut)),
  );

  return {
    uv: packed.xy,
    height: packed.z,
    selfShadow: packed.w,
    worldHeightOffset: packed.z.sub(0.5).mul(heightScaleNode).mul(lodFadeOut),
  };
}
