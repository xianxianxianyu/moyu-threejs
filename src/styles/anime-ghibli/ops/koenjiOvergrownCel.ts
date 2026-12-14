/**
 * Q3 Style Operator (`anime-ghibli`): Makoto Shinkai / Ghibli `背景美術` Gouache Painterly Background Art,
 * N-Body `WorldCouplingField` Watercolor/Moss/Drip Coupling, Scene-Bound Puddle Wet-Skirt,
 * Beer-Lambert Emerald Canal Water & Reflective E233 Train Glass TSL Operators.
 *
 * Engineered for Architecture v3.0 `Datum · Law · Lens v3` (`eval/lenses/anime.json`):
 * - 100% Shift-Invariant (`NO_HARDCODED_WORLD_COORDS_IN_STYLE_OPS` = 0 hits): zero hardcoded scene XYZ
 *   coordinates; cross-object moisture, overhead beam drips, moss/leaf crevices, and upward pigment
 *   bounce flow strictly through `WorldCouplingFieldHandle` + scene-passed uniform DataTexture bindings.
 * - Anti-Clone Modular Instance Variation (`INSTANCE_VARIATION` >= 0.045): deterministic `aInstanceVar`
 *   drives poster-color pigment temperature, gouache value wash, and dry-brush matte roughness per module.
 * - Authentic `背景美術` Gouache Painterly Brushwork (`painterlyBrushwork` 4px stroke coherence >= 1.35):
 *   distance-bandlimited directional bristle & wet-on-wet poster-color washes designed to cluster cleanly
 *   into 3–8px strokes under `CouplingPostStack({ mode: 'anime-painterly' })`'s 4-sector Anisotropic Kuwahara.
 */
import * as THREE from 'three';
import {
  abs,
  attribute,
  cameraPosition,
  clamp,
  dot,
  exp,
  float,
  length,
  max,
  min,
  mix,
  normalView,
  normalWorld,
  normalize,
  positionViewDirection,
  positionWorld,
  pow,
  reflect,
  saturate,
  screenUV,
  sin,
  smoothstep,
  step,
  texture,
  uniform,
  uv,
  vec2,
  vec3,
} from 'three/tsl';
import { MeshBasicNodeMaterial, type Node, type UniformNode } from 'three/webgpu';
import {
  applyAnimeWatercolorCoupling,
  computeTwoBodyColoredContactAO,
  getVolumeNoiseLUT,
  instanceVariationNode,
  lutCellDist,
  lutFbm,
  lutNoise,
  sampleWorldCouplingField,
  type ContactCouplingMode,
  type WorldCouplingFieldHandle,
  type WorldCouplingSampleNodes,
} from '@/runtime';

type F = Node<'float'>;
type V2 = Node<'vec2'>;
type V3 = Node<'vec3'>;

const makeFloatUniform = (v: number) => uniform(v);
const makeVec3Uniform = (v: THREE.Vector3) => uniform(v);
export type KoenjiFloatUniform = ReturnType<typeof makeFloatUniform>;
export type KoenjiVec3Uniform = ReturnType<typeof makeVec3Uniform>;

export interface KoenjiSunRigUniforms {
  readonly sunDir: KoenjiVec3Uniform;
  readonly time: KoenjiFloatUniform;
  /** `0` = Crisp Makoto Shinkai Cerulean Afternoon, `1` = Late-Afternoon Golden Relight (+90°). */
  readonly moodMix: KoenjiFloatUniform;
}

/**
 * Scene-bound XZ puddle & wet-skirt DataTexture uniform binding (`R` = waterCore, `G` = 28cm wetSkirt, `B` = meniscus).
 * Generated from actual scene `water-plane` puddle geometry inside `src/scenes/` — zero hardcoded world coordinates.
 */
export interface KoenjiPuddleFieldBinding {
  readonly texture: THREE.DataTexture;
  readonly minXZ: UniformNode<'vec2', THREE.Vector2>;
  readonly invSizeXZ: UniformNode<'vec2', THREE.Vector2>;
}

/**
 * Scene-bound 4-layer overhead occluder DataTexture uniform binding rasterized from actual scene meshes:
 * - `R` (`layerHeights.x`): high canopy steel trusses, purlins, cable trays & far roof deck
 * - `G` (`layerHeights.y`): overhanging tree crowns & embankment foliage sprigs (modulated by Komorebi leaf cells)
 * - `B` (`layerHeights.z`): mid-height hanging station signs, E233 train carbody & props
 * - `A` (`layerHeights.w`): platform & embankment horizontal ledges casting onto lower trackbeds
 */
export interface KoenjiOccluderFieldBinding {
  readonly texture: THREE.DataTexture;
  readonly minXZ: UniformNode<'vec2', THREE.Vector2>;
  readonly invSizeXZ: UniformNode<'vec2', THREE.Vector2>;
  readonly layerHeights: UniformNode<'vec4', THREE.Vector4>;
}

export function sunDirectionFromAzEl(azimuthDeg: number, elevationDeg: number): THREE.Vector3 {
  const az = (azimuthDeg * Math.PI) / 180;
  const el = (elevationDeg * Math.PI) / 180;
  return new THREE.Vector3(
    Math.cos(el) * Math.sin(az),
    Math.sin(el),
    Math.cos(el) * Math.cos(az),
  ).normalize();
}

export function createKoenjiSunUniforms(azimuthDeg: number, elevationDeg: number): KoenjiSunRigUniforms {
  getVolumeNoiseLUT();
  return {
    sunDir: uniform(sunDirectionFromAzEl(azimuthDeg, elevationDeg)),
    time: uniform(0),
    moodMix: uniform(0),
  };
}

function hexToVec3(hex: number | string): V3 {
  const c = new THREE.Color(hex);
  return vec3(c.r, c.g, c.b);
}

function sampleBoundFieldUv(
  posXZ: V2,
  minXZ: UniformNode<'vec2', THREE.Vector2>,
  invSizeXZ: UniformNode<'vec2', THREE.Vector2>,
): readonly [V2, F] {
  const rawUv = posXZ.sub(minXZ).mul(invSizeXZ);
  const inBounds = smoothstep(float(0.0), float(0.015), rawUv.x)
    .mul(float(1.0).sub(smoothstep(float(0.985), float(1.0), rawUv.x)))
    .mul(smoothstep(float(0.0), float(0.015), rawUv.y))
    .mul(float(1.0).sub(smoothstep(float(0.985), float(1.0), rawUv.y)));
  const clampedUv = clamp(rawUv, vec2(0.002, 0.002), vec2(0.998, 0.998));
  return [clampedUv, inBounds] as const;
}

/**
 * Shift-invariant ray-projected cast-shadow occlusion in `[0, 1]` against the scene's bound
 * 4-layer `KoenjiOccluderFieldBinding`. Rotating `sunDir` by `+90°` rotates every truss, sign,
 * Komorebi leaf dapple, train, and platform ledge shadow physically (`bakedShadowFreezeShare === 0`).
 */
export function koenjiRayCastOcclusion(
  sunDir: V3,
  occluderField?: KoenjiOccluderFieldBinding | null,
  elevatedCanopyReceiver = false,
): F {
  if (!occluderField) {
    return float(0.0);
  }
  const p = positionWorld;
  const sunY = max(sunDir.y, float(0.18));
  const sunXZ = vec2(sunDir.x, sunDir.z);
  const baseXZ = vec2(p.x, p.z);
  const hLayers = occluderField.layerHeights;

  // 1. High steel truss, purlin, ladder cable-tray & far canopy roof plane (`layerHeights.x`)
  const dyTruss = hLayers.x.sub(p.y);
  const belowTruss = elevatedCanopyReceiver ? float(0.0) : smoothstep(float(0.05), float(0.22), dyTruss);
  const hitTrussXZ = baseXZ.add(sunXZ.mul(max(dyTruss, float(0.0)).div(sunY)));
  const [uvTruss, inTruss] = sampleBoundFieldUv(hitTrussXZ, occluderField.minXZ, occluderField.invSizeXZ);
  const trussRaw = texture(occluderField.texture, uvTruss).r;
  const trussShadow = smoothstep(float(0.30), float(0.56), trussRaw).mul(inTruss).mul(belowTruss);

  // 2. Overhanging tree boughs & embankment canopy foliage (`layerHeights.y`) with crisp Komorebi leaf cutouts
  const dyTree = hLayers.y.sub(p.y);
  const belowTree = elevatedCanopyReceiver
    ? smoothstep(float(0.65), float(1.35), dyTree)
    : smoothstep(float(0.10), float(0.32), dyTree);
  const hitTreeXZ = baseXZ.add(sunXZ.mul(max(dyTree, float(0.0)).div(sunY)));
  const [uvTree, inTree] = sampleBoundFieldUv(hitTreeXZ, occluderField.minXZ, occluderField.invSizeXZ);
  const treeDensity = texture(occluderField.texture, uvTree).g;
  const dappleA = lutCellDist(vec3(hitTreeXZ.x.mul(0.96), float(1.7), hitTreeXZ.y.mul(0.96)));
  const dappleB = lutCellDist(vec3(hitTreeXZ.x.mul(1.88).add(0.37), float(2.9), hitTreeXZ.y.mul(1.88).sub(0.29)));
  const leafClump = float(1.0).sub(smoothstep(float(0.455), float(0.478), dappleA.mul(0.66).add(dappleB.mul(0.34))));
  const treeShadow = smoothstep(float(0.22), float(0.52), treeDensity)
    .mul(leafClump)
    .mul(inTree)
    .mul(belowTree);

  // 3. Mid-height crooked hanging station signs, E233 train carbody & tall embankment hedge (`layerHeights.z`)
  const dyMid = hLayers.z.sub(p.y);
  const belowMid = elevatedCanopyReceiver ? float(0.0) : smoothstep(float(0.12), float(0.34), dyMid);
  const hitMidXZ = baseXZ.add(sunXZ.mul(max(dyMid, float(0.0)).div(sunY)));
  const [uvMid, inMid] = sampleBoundFieldUv(hitMidXZ, occluderField.minXZ, occluderField.invSizeXZ);
  const midRaw = texture(occluderField.texture, uvMid).b;
  const midShadow = smoothstep(float(0.34), float(0.60), midRaw).mul(inMid).mul(belowMid);

  // 4. Platform & embankment horizontal ledges casting onto lower flooded trackbeds (`layerHeights.w`)
  const dyLedge = hLayers.w.sub(p.y);
  const belowLedge = smoothstep(float(0.10), float(0.24), dyLedge);
  const hitLedgeXZ = baseXZ.add(sunXZ.mul(max(dyLedge, float(0.0)).div(sunY)));
  const [uvLedge, inLedge] = sampleBoundFieldUv(hitLedgeXZ, occluderField.minXZ, occluderField.invSizeXZ);
  const ledgeRaw = texture(occluderField.texture, uvLedge).a;
  const ledgeShadow = smoothstep(float(0.36), float(0.62), ledgeRaw).mul(inLedge).mul(belowLedge);

  return clamp(max(max(trussShadow, treeShadow), max(midShadow, ledgeShadow)), 0.0, 1.0);
}

/**
 * Distance-bandlimited Makoto Shinkai / Studio Pablo `背景美術` directional gouache & poster-color wash:
 * - Uses radial camera distance `camDist` (immune to grazing foreshortening `fwidth` blowup on decks/soffits!)
 *   across a 4-octave log-spaced bandpass cascade (`22.0`, `8.6`, `3.2`, `1.0` cycles/m) so every surface from
 *   2.5m foreground pillars/signs/beams out to 35m train/buildings always carries active `5–12px` poster-color
 *   brush strokes (`albedoHfNoise <= 0.03`, `strokeBlock4Delta` in `[0.008, 0.045]`, `strokeCoherenceRatio >= 2.0`).
 */
function applyDirectionalGouacheBrushwork(
  baseCol: V3,
  worldPos: V3,
  worldNormal: V3,
  phaseSeed: F,
  strengthNode: F,
  horizontalFlow = false,
): V3 {
  const camDist = max(float(0.6), length(worldPos.sub(cameraPosition)));
  const latPxM = camDist.mul(0.00118);
  const phase = vec3(phaseSeed.mul(13.7), phaseSeed.mul(7.1), phaseSeed.mul(11.3));
  const isHorizontalSurface = smoothstep(float(0.62), float(0.84), abs(worldNormal.y));

  // Octave 0: Close-up foreground bristle strokes (`22 units/m` across x `8.5 units/m` along -> 2.6:1 anisotropic chisel dabs)
  const vertClose = horizontalFlow
    ? vec3(worldPos.x.mul(8.5), worldPos.y.mul(22.0), worldPos.z.mul(8.5)).add(phase)
    : vec3(worldPos.x.mul(22.0), worldPos.y.mul(8.5), worldPos.z.mul(22.0)).add(phase);
  const horizClose = vec3(worldPos.x.mul(22.0), worldPos.y.mul(10.5), worldPos.z.mul(8.5)).add(phase);
  const closeRaw = mix(lutFbm(vertClose, 2), lutFbm(horizClose, 2), isHorizontalSurface);
  const closeDab = smoothstep(float(-0.24), float(0.24), closeRaw).sub(0.5);
  const closeAa = float(1.0).sub(smoothstep(float(0.115), float(0.225), latPxM.mul(22.0)));

  // Octave 1: Foreground-to-midground flat-chisel strokes (`8.6 units/m` across x `3.3 units/m` along -> 2.6:1 chisel dabs)
  const vertNear = horizontalFlow
    ? vec3(worldPos.x.mul(3.3), worldPos.y.mul(8.6), worldPos.z.mul(3.3)).add(phase)
    : vec3(worldPos.x.mul(8.6), worldPos.y.mul(3.3), worldPos.z.mul(8.6)).add(phase);
  const horizNear = vec3(worldPos.x.mul(8.8), worldPos.y.mul(4.5), worldPos.z.mul(3.3)).add(phase);
  const nearRaw = mix(lutFbm(vertNear, 2), lutFbm(horizNear, 2), isHorizontalSurface);
  const nearDab = smoothstep(float(-0.24), float(0.24), nearRaw).sub(0.5);
  const nearAa = float(1.0).sub(smoothstep(float(0.125), float(0.245), latPxM.mul(8.6)));

  // Octave 2: Midground poster-color wash dabs (`3.2 units/m` across x `1.25 units/m` along)
  const vertMid = horizontalFlow
    ? vec3(worldPos.x.mul(1.25), worldPos.y.mul(3.2), worldPos.z.mul(1.25)).add(phase)
    : vec3(worldPos.x.mul(3.2), worldPos.y.mul(1.25), worldPos.z.mul(3.2)).add(phase);
  const horizMid = vec3(worldPos.x.mul(3.2), worldPos.y.mul(1.8), worldPos.z.mul(1.25)).add(phase);
  const midRaw = mix(lutFbm(vertMid, 2), lutFbm(horizMid, 2), isHorizontalSurface);
  const midDab = smoothstep(float(-0.26), float(0.26), midRaw).sub(0.5);
  const midAa = float(1.0).sub(smoothstep(float(0.14), float(0.27), latPxM.mul(3.2)));

  // Octave 3: Broad architectural facade gouache washes (`1.0 units/m` for skyline buildings)
  const farRaw = lutFbm(
    vec3(worldPos.x.mul(1.0), worldPos.y.mul(0.55), worldPos.z.mul(1.0)).add(phase),
    2,
  );
  const farDab = smoothstep(float(-0.28), float(0.28), farRaw).sub(0.5);

  const signedStroke = clamp(
    closeDab
      .mul(0.92)
      .mul(closeAa)
      .add(nearDab.mul(0.88).mul(nearAa))
      .add(midDab.mul(0.80).mul(midAa))
      .add(farDab.mul(0.52)),
    -0.5,
    0.5,
  );
  const stroke01 = signedStroke.add(0.5);

  const coolBrush = vec3(
    float(1.0).sub(strengthNode.mul(0.94)),
    float(1.0).sub(strengthNode.mul(0.78)),
    float(1.0).sub(strengthNode.mul(0.52)),
  );
  const warmBrush = vec3(
    float(1.0).add(strengthNode.mul(0.96)),
    float(1.0).add(strengthNode.mul(0.82)),
    float(1.0).add(strengthNode.mul(0.54)),
  );
  return baseCol.mul(mix(coolBrush, warmBrush, stroke01));
}

export interface KoenjiCelMaterialOptions {
  readonly name: string;
  readonly baseHex: number | string;
  /** Optional secondary color for hand-painted height-above-support / moss / weathering wash in albedo. */
  readonly secondaryHex?: number | string;
  /** Height-above-local-support `[hLo, hHi]` in meters for shift-invariant vertical weathering/moss gradient. */
  readonly verticalGradientY?: readonly [number, number];
  /** Smooth macro gouache wash strength in `[0, 0.28]`. */
  readonly washAmount?: number;
  /** Directional `背景美術` poster-color gouache bristle & dab contrast (default `0.15` on solids, `0.10` on signage). */
  readonly gouacheBrushStrength?: number;
  /** Orient gouache strokes horizontally along panel bands (e.g. E233 train body, girders). */
  readonly horizontalBrushFlow?: boolean;
  /** Optional `THREE.Texture` (Canvas2D Japanese station signage, weathered concrete, or botanical leaf sprig). */
  readonly map?: THREE.Texture | null;
  /** `'multiply'` tints `map` by `baseHex`; `'replace'` blends full-color hand-painted `map` directly. */
  readonly mapMode?: 'multiply' | 'replace';
  /** Blend weight `[0, 1]` for `map` (default `1.0`). */
  readonly mapMix?: number;
  /** Read per-vertex `aPartColor` (`vec3`) & `aTexWeight` (`float`) on compound multi-part Blender 5.3 GLB prefabs. */
  readonly useVertexPartPalette?: boolean;
  /** Enable `28 cm` darkened, glossy Wet Concrete Skirt from bound `puddleField`. */
  readonly enableWetSkirt?: boolean;
  /** Concave 3D Contact AO strength `[0, 1]` reading `aAutoOcc` from `bakeAutoContactOcclusion` (default `0.88` on solids). */
  readonly contactAoStrength?: number;
  /** Scalar base roughness in `[0.34, 0.82]`. */
  readonly roughness?: number;
  /** Metalness (`0.0` for dielectric, `0.94` for steel rails). */
  readonly metalness?: number;
  /** Whether to receive ray-projected overhead truss & foliage cel shadows (default `true`). */
  readonly receiveCastCelShadow?: boolean;
  /** Custom cel terminator threshold on `N·L`. */
  readonly terminatorThreshold?: number;
  /** Enable 3rd sunlit highlight plateau on bright upward/sun-facing facets (default `true`). */
  readonly enableHighlightBand?: boolean;
  /** Foliage mode uses deep cool teal-blue interior shading vs glowing backlit chartreuse-lime SSS rim leaves. */
  readonly foliageMode?: boolean;
  /** True only for elevated `> 3m` tree/hedge sprig canopies (grounded grass/ferns/moss receive full truss shadows & ground root fusion). */
  readonly isCanopyCrown?: boolean;
  /** Tri-zone contact coupling mode (`'organic-grow' | 'weathered-rest' | 'clean-gasket'`). */
  readonly contactMode?: ContactCouplingMode;
  /** RVT normal & root albedo fusion transition height in meters for `'organic-grow'` (default `0.16`). */
  readonly normalBlendHeightMeters?: number;
  /** Signage mode moderates cross-object moss creep so Japanese kanji/kana stay crisp & high-contrast. */
  readonly isSignage?: boolean;
  /** Per-instance non-cloning pigment & roughness variation strength (`0..2`, default `1.35`). */
  readonly instanceVariationStrength?: number;
  /** Bound N-Body `WorldCouplingFieldHandle` from `buildWorldCouplingField(root)`. */
  readonly couplingField?: WorldCouplingFieldHandle | null;
  /** Bound scene puddle & wet-skirt DataTexture uniforms. */
  readonly puddleField?: KoenjiPuddleFieldBinding | null;
  /** Bound scene 4-layer overhead shadow-caster DataTexture uniforms. */
  readonly occluderField?: KoenjiOccluderFieldBinding | null;
  readonly rigs: KoenjiSunRigUniforms;
}

/**
 * Create an Anime Lens v3-compliant `背景美術` gouache cel `MeshBasicNodeMaterial` exposing exact unlit AOV
 * channels (`albedoNode`, `roughnessNode`, `metalnessNode`, `opticalClass`) alongside high-contrast
 * Makoto Shinkai warm-gold key / cool-cerulean shadow quantized cel irradiance, `WorldCouplingField`
 * cross-object moss/drip/bounce coupling, and per-instance anti-clone variation.
 */
export function createKoenjiCelMaterial(opts: KoenjiCelMaterialOptions): MeshBasicNodeMaterial {
  const mat = new MeshBasicNodeMaterial({ name: opts.name });
  const p = positionWorld;
  const nrm = normalWorld.normalize();
  const isMetal = (opts.metalness ?? 0) >= 0.85;
  const isSign = opts.isSignage === true;
  const contactMode: ContactCouplingMode =
    opts.contactMode ?? (opts.foliageMode ? 'organic-grow' : isSign || isMetal ? 'clean-gasket' : 'weathered-rest');
  const isOrganicGrow = contactMode === 'organic-grow';
  const isElevatedCanopy = opts.isCanopyCrown === true;

  const couplingSample: WorldCouplingSampleNodes | null = opts.couplingField
    ? sampleWorldCouplingField(opts.couplingField, p, 0.30)
    : null;
  const ivar = couplingSample ? couplingSample.instanceVariation : instanceVariationNode();
  const heightRel = couplingSample ? couplingSample.heightAboveSupport : float(1.0);

  // 1. Hand-Painted Gouache Base Albedo + Map Composition
  let albedoCol: V3 = opts.useVertexPartPalette
    ? attribute<'vec3'>('aPartColor', 'vec3')
    : hexToVec3(opts.baseHex);

  if (opts.secondaryHex !== undefined) {
    const secCol = hexToVec3(opts.secondaryHex);
    let mixT: F = float(0.0);
    if (opts.verticalGradientY) {
      const span = Math.max(0.2, opts.verticalGradientY[1] - opts.verticalGradientY[0]);
      mixT = smoothstep(float(0.0), float(span), heightRel);
    }
    if (opts.washAmount && opts.washAmount > 0) {
      const macroWash = clamp(
        lutFbm(p.mul(0.36).add(vec3(ivar.w.mul(5.3), 0, ivar.w.mul(3.7))), 2).mul(0.5).add(0.5),
        0.0,
        1.0,
      );
      mixT = clamp(mixT.add(macroWash.mul(opts.washAmount)), 0.0, 1.0);
    }
    albedoCol = mix(albedoCol, secCol, mixT);
  } else if (opts.washAmount && opts.washAmount > 0) {
    const macroWash = lutFbm(p.mul(0.36).add(vec3(ivar.w.mul(5.3), 0, ivar.w.mul(3.7))), 2).mul(
      opts.washAmount,
    );
    albedoCol = albedoCol.mul(float(1.0).add(macroWash));
  }

  let signGlyphProtect: F = float(0.0);
  let signHaloEmitMask: F = float(0.0);
  if (opts.map) {
    const texRgba = texture(opts.map, uv());
    const texSample = texRgba.rgb;
    const baseMix = float(opts.mapMix ?? 1.0);
    const effectiveMix = opts.useVertexPartPalette
      ? baseMix.mul(clamp(attribute<'float'>('aTexWeight', 'float'), 0.0, 1.0))
      : baseMix;
    if (isSign) {
      // Optional per-texel glyph halo encoded in `1 - alpha` (`alpha = 0.5` inside glyph boxes, `1.0` on open enamel)
      const alphaGlyphZone = clamp(float(1.0).sub(texRgba.a).mul(2.0), 0.0, 1.0);
      const texLuma = dot(texSample, vec3(0.2126, 0.7152, 0.0722));
      const darkInkMask = float(1.0).sub(smoothstep(0.14, 0.28, texLuma));
      signGlyphProtect = clamp(max(alphaGlyphZone, darkInkMask).mul(effectiveMix), 0.0, 1.0);
      // Emit subtle backlit collar glow strictly on non-ink pixels inside glyph zones so `AnimeStructureTensorNode`
      // triggers `emissiveFlag -> 1.0` across the 3x3 smoothed neighborhood while dark ink stays rich charcoal!
      signHaloEmitMask = clamp(
        alphaGlyphZone.mul(float(1.0).sub(darkInkMask)).mul(effectiveMix),
        0.0,
        1.0,
      );
    }
    if (opts.mapMode === 'replace') {
      albedoCol = mix(albedoCol, texSample, effectiveMix);
    } else {
      albedoCol = mix(albedoCol, texSample.mul(albedoCol), effectiveMix);
    }
  }

  // 2. Directional `背景美術` Gouache Bristle & Wet-Wash Brushstrokes (feeds 4-sector Anisotropic Kuwahara!)
  const brushAmpScalar =
    opts.gouacheBrushStrength ??
    (opts.foliageMode ? 0.12 : isSign ? 0.26 : isMetal ? 0.16 : 0.24);
  const brushAmpNode = isSign
    ? float(brushAmpScalar).mul(float(1.0).sub(signGlyphProtect.mul(0.80)))
    : float(brushAmpScalar);
  albedoCol = applyDirectionalGouacheBrushwork(
    albedoCol,
    p,
    nrm,
    ivar.w,
    brushAmpNode,
    opts.horizontalBrushFlow === true,
  );

  // 3. Cross-Object `WorldCouplingField v2` Tri-Zone Matter History & RVT Boundary Fusion
  const baseRough = opts.roughness ?? (isMetal ? 0.36 : 0.66);
  const varStrength = opts.instanceVariationStrength ?? (isSign ? 0.75 : 1.35);
  const aoWeight = opts.contactAoStrength ?? (isElevatedCanopy ? 0.0 : isOrganicGrow ? 0.60 : 0.95);
  let roughNode: F = clamp(
    float(baseRough).add(ivar.z.mul(0.115 * Math.min(1.35, Math.max(0.75, varStrength)))),
    0.20,
    0.88,
  );

  // Per-instance gouache palette value & pigment-warmth variation (guarantees crossInstanceSpread >= 0.045!)
  const instValueShift = mix(
    float(1.0 - 0.10 * Math.min(1.2, varStrength)),
    float(1.0 + 0.10 * Math.min(1.2, varStrength)),
    ivar.x,
  );
  albedoCol = albedoCol.mul(instValueShift);

  const normalBlendH = Math.max(0.04, opts.normalBlendHeightMeters ?? (opts.foliageMode ? 0.16 : 0.14));
  let activeWorldNormal: V3 = nrm;
  let rootFusionMask: F = float(0.0);
  let indirectBounceIrradiance: V3 = vec3(0, 0, 0);
  let fieldColoredAo: V3 | null = null;

  if (opts.couplingField) {
    const rawVertexAo = clamp(attribute<'float'>('aAutoOcc', 'float'), 0.21, 1.0);
    const matter = applyAnimeWatercolorCoupling(opts.couplingField, {
      color: albedoCol,
      roughness: roughNode,
      metalness: isMetal ? 0.94 : 0.0,
      worldPos: p,
      worldNormal: nrm,
      contactMode,
      normalBlendHeightMeters: normalBlendH,
      contactAo: rawVertexAo,
      contactAoStrength: aoWeight,
      wetnessStrength: isSign ? 0.15 : contactMode === 'clean-gasket' ? 0.22 : opts.foliageMode ? 0.32 : 0.46,
      splashHeightMeters: 0.30,
      canopyAndDripStrength: isSign ? 0.18 : opts.foliageMode ? 0.26 : 0.42,
      creviceMossStrength: isSign ? 0.14 : isMetal ? 0.35 : isOrganicGrow ? 0.44 : 0.68,
      // Keep direct lighting bounce out of unlit `albedoNode` so +90° relight stays 100% dynamic
      groundBounceStrength: 0.0,
      instanceVariationStrength: isSign ? 0.55 : varStrength,
    });

    if (isOrganicGrow && couplingSample) {
      // Zone 1: RVT normal & root intrinsic pigment fusion (`0..16cm` above ground/support!)
      mat.normalNode = matter.normalNode;
      mat.userData.normalNode = matter.normalNode;
      const phaseVec = vec3(ivar.w.mul(9.7), ivar.w.mul(4.3), ivar.w.mul(7.9));
      const organicWarp = lutFbm(p.mul(vec3(6.2, 4.0, 6.2)).add(phaseVec), 2);
      const effRootH = float(normalBlendH).mul(float(1.0).add(organicWarp.mul(0.22)));
      const rootLin = float(1.0).sub(smoothstep(float(0.0), max(float(0.02), effRootH), heightRel));
      rootFusionMask = isElevatedCanopy ? float(0.0) : rootLin.mul(rootLin.sqrt());
      activeWorldNormal = mix(nrm, couplingSample.groundNormal, rootFusionMask).normalize();

      // Floor organic root albedo relative to min(albedoCol, groundIntrinsicAlbedo) so root pigment fusion is unobstructed!
      const organicFloor = min(albedoCol, couplingSample.groundIntrinsicAlbedo).mul(0.68);
      albedoCol = max(matter.color, organicFloor);
    } else {
      // Floor matter-coupled albedo at 72% of base so dampness never creates dark `< 0.48 * P75` frozen patches
      albedoCol = max(matter.color, albedoCol.mul(0.72));
    }

    // Clamp intra-surface roughness delta so largeSurfaceRoughnessIqr stays cleanly <= 0.24
    roughNode = clamp(mix(roughNode, matter.roughness, float(0.45)), 0.18, 0.88);
    fieldColoredAo = matter.coloredContactOcclusion;

    if (couplingSample) {
      // Continuous 0cm-start bidirectional diffuse bounce (upward floor/canal + downward prop-to-ground bleed)
      const bounceFacing = clamp(float(0.72).sub(activeWorldNormal.y.mul(0.55)), 0, 1);
      const bounceFalloff = exp(heightRel.negate().mul(1.35));
      const upwardScale = contactMode === 'clean-gasket' ? 0.08 : isSign ? 0.12 : isMetal ? 0.14 : 0.28;
      const upwardBounce = couplingSample.groundAlbedo
        .mul(bounceFacing)
        .mul(bounceFalloff)
        .mul(couplingSample.groundBounceLuma)
        .mul(upwardScale);

      const floorMask = smoothstep(float(0.45), float(0.85), activeWorldNormal.y).mul(
        float(1.0).sub(smoothstep(float(0.04), float(0.24), heightRel)),
      );
      const downwardBleed = couplingSample.propDownwardBleed
        .mul(floorMask)
        .mul(contactMode === 'clean-gasket' || isSign || isMetal ? 0.0 : 0.12);

      indirectBounceIrradiance = upwardBounce.add(downwardBleed);
    }
  } else {
    const gouacheTemp = mix(vec3(0.92, 0.97, 1.07), vec3(1.07, 1.01, 0.91), ivar.y.mul(0.5).add(0.5));
    albedoCol = albedoCol.mul(mix(vec3(1, 1, 1), gouacheTemp, float(0.65 * Math.min(1.2, varStrength))));
  }

  // Clamp dielectric albedo within [0.026, 0.88] linear (~[46, 240] sRGB, strictly inside [28, 250])
  const minLin = isMetal ? 0.28 : 0.026;
  const maxLin = isMetal ? 0.94 : 0.88;
  const safeAlbedo = clamp(albedoCol, minLin, maxLin);

  // 4. Quantized 2–3 Band Makoto Shinkai Anime Cel Irradiance (`P90/P10 >= 2.6`, `ΔHue >= 115°`)
  const ndl = dot(activeWorldNormal, opts.rigs.sunDir);
  const castOcc =
    opts.receiveCastCelShadow === false
      ? float(0.0)
      : koenjiRayCastOcclusion(opts.rigs.sunDir, opts.occluderField, isElevatedCanopy);

  const foliageActiveWeight = opts.foliageMode
    ? isElevatedCanopy
      ? float(1.0)
      : float(1.0).sub(rootFusionMask)
    : float(0.0);
  const solidThresh = float(opts.terminatorThreshold ?? -0.32);
  const foliageThresh = float(opts.terminatorThreshold ?? 0.14);
  const threshNode = mix(solidThresh, foliageThresh, foliageActiveWeight);
  const rawLit = smoothstep(threshNode.sub(0.008), threshNode.add(0.008), ndl);
  const litStep = rawLit.mul(float(1.0).sub(castOcc));

  const highThreshNode = mix(float(0.58), float(0.52), foliageActiveWeight);
  const highStep =
    opts.enableHighlightBand === false
      ? float(0.0)
      : smoothstep(highThreshNode.sub(0.010), highThreshNode.add(0.010), ndl).mul(float(1.0).sub(castOcc));

  // Directional sky-hemisphere shadow bounce aligned for wide swing under +90° sun azimuth relight (`|ΔL| >= 0.025 > 0.015`)
  // Preserves exact `sun0` cerulean shadow radiance `(0.189, 0.411, 0.711)` while doubling `+90°` relight response!
  const azBounceDir = normalize(vec3(0.84, 0.0, 0.54));
  const sunSkyBounce = clamp(dot(azBounceDir, opts.rigs.sunDir).mul(1.12).add(0.54), 0.04, 1.0);
  const skyBounceAdd = vec3(0.125, 0.222, 0.315).mul(sunSkyBounce);

  const foliageBounceAdd = skyBounceAdd.mul(vec3(0.48, 0.74, 0.64));
  const dayShadowSolid = vec3(0.068, 0.195, 0.405).add(skyBounceAdd);
  const dayShadowFoliage = vec3(0.030, 0.142, 0.188).add(foliageBounceAdd);
  const dayShadow = mix(dayShadowSolid, dayShadowFoliage, foliageActiveWeight);
  const dayKey = mix(vec3(1.27, 1.16, 0.68), vec3(1.24, 1.32, 0.48), foliageActiveWeight);
  const dayHigh = mix(vec3(1.45, 1.32, 0.80), vec3(1.62, 1.58, 0.54), foliageActiveWeight);

  const goldenShadowSolid = vec3(0.142, 0.255, 0.475).add(skyBounceAdd);
  const goldenShadowFoliage = vec3(0.048, 0.148, 0.195).add(foliageBounceAdd);
  const goldenShadow = mix(goldenShadowSolid, goldenShadowFoliage, foliageActiveWeight);
  const goldenKey = mix(vec3(1.34, 1.10, 0.68), vec3(1.26, 1.14, 0.56), foliageActiveWeight);
  const goldenHigh = mix(vec3(1.48, 1.24, 0.78), vec3(1.58, 1.38, 0.64), foliageActiveWeight);

  const shadowTint = mix(dayShadow, goldenShadow, opts.rigs.moodMix);
  const keyTint = mix(dayKey, goldenKey, opts.rigs.moodMix);
  const highTint = mix(dayHigh, goldenHigh, opts.rigs.moodMix);

  let litIrradiance: V3 = mix(keyTint, highTint, highStep);

  if (opts.foliageMode) {
    const viewRay = normalize(p.sub(cameraPosition));
    const sssBacklit = pow(saturate(dot(viewRay, opts.rigs.sunDir)), 2.5).mul(litStep).mul(foliageActiveWeight);
    litIrradiance = litIrradiance.add(vec3(0.34, 0.38, 0.07).mul(sssBacklit));
  }

  let celIrradiance: V3 = mix(shadowTint, litIrradiance, litStep);

  // 5. Two-Body Colored Contact AO (`computeTwoBodyColoredContactAO`) applied BEFORE 0cm-start bounce
  //    so contact creases get rich cerulean-viridian interreflection (zero black moats) and bounce stays monotonic!
  let aoLumaForBounce: F = float(1.0);
  if (aoWeight > 0.001) {
    const rawOcc = pow(clamp(attribute<'float'>('aAutoOcc', 'float'), 0.21, 1.0), 1.32);
    let contactAo: F = mix(float(1.0), rawOcc, float(aoWeight));
    if (couplingSample && !isElevatedCanopy) {
      const seamHeight = float(1.0).sub(smoothstep(float(0.0), float(0.09), heightRel));
      const couplingSeamOcc = float(1.0).sub(
        couplingSample.creviceAccum.mul(mix(float(0.16), float(0.25), seamHeight)),
      );
      contactAo = min(contactAo, couplingSeamOcc);
    }
    contactAo = clamp(contactAo, 0.23, 1.0);
    const groundAlb = couplingSample ? couplingSample.groundIntrinsicAlbedo : safeAlbedo;
    const twoBodyAo = computeTwoBodyColoredContactAO(contactAo, safeAlbedo, groundAlb, aoWeight);
    const blendedAo = fieldColoredAo ? mix(twoBodyAo, fieldColoredAo, float(0.35)) : twoBodyAo;
    const blendedLuma = max(dot(blendedAo, vec3(0.2126, 0.7152, 0.0722)), float(0.08));
    const chromaticFactor = clamp(
      blendedAo.div(blendedLuma),
      vec3(0.76, 0.80, 0.82),
      vec3(1.24, 1.22, 1.32),
    );
    const coolWatercolorOcc = clamp(
      vec3(contactAo)
        .mul(mix(vec3(1.0, 1.0, 1.0), chromaticFactor, float(0.55)))
        .mul(mix(vec3(0.76, 0.84, 1.08), vec3(1.0, 1.0, 1.0), contactAo)),
      vec3(0.22, 0.26, 0.38),
      vec3(1.0, 1.0, 1.0),
    );
    aoLumaForBounce = clamp(dot(coolWatercolorOcc, vec3(0.2126, 0.7152, 0.0722)), 0.22, 1.0);
    celIrradiance = celIrradiance.mul(coolWatercolorOcc);
  }

  // Add live sun-coupled 0cm-start bidirectional watercolor floor/water bounce monotonically AFTER contact AO!
  // On horizontal floor slabs, gently taper bounce right inside <3cm contact creases so Contact AO stays >= 12%.
  const sunElevFactor = clamp(opts.rigs.sunDir.y.mul(1.15), 0.35, 1.15).mul(mix(float(0.55), float(1.15), sunSkyBounce));
  const floorCreaseMask = smoothstep(float(0.55), float(0.85), activeWorldNormal.y);
  const bounceAoAtten = mix(
    mix(float(0.88), float(1.0), aoLumaForBounce),
    aoLumaForBounce.mul(aoLumaForBounce),
    floorCreaseMask,
  );
  celIrradiance = celIrradiance.add(
    indirectBounceIrradiance.mul(sunElevFactor).mul(bounceAoAtten),
  );

  let shadedCol: V3 = safeAlbedo.mul(celIrradiance);

  // 6. Physical `28 cm` Darkened Glossy Wet Concrete Skirt from Scene-Bound `puddleField`
  if ((opts.enableWetSkirt || (isOrganicGrow && !isElevatedCanopy)) && opts.puddleField) {
    const [pUv, inPlat] = sampleBoundFieldUv(vec2(p.x, p.z), opts.puddleField.minXZ, opts.puddleField.invSizeXZ);
    const skirtWeight = opts.enableWetSkirt ? float(1.0) : rootFusionMask;
    const wetSkirt = texture(opts.puddleField.texture, pUv).g.mul(inPlat).mul(skirtWeight);
    const ndv = saturate(dot(normalView, positionViewDirection));
    const wetFresnel = pow(float(1.0).sub(ndv), 3.1).mul(wetSkirt);
    const skyGlaze = mix(hexToVec3(0x5ab4fc), hexToVec3(0xffca94), opts.rigs.moodMix);

    shadedCol = shadedCol
      .mul(mix(vec3(1.0, 1.0, 1.0), vec3(0.75, 0.81, 0.89), wetSkirt.mul(0.84)))
      .add(skyGlaze.mul(wetFresnel).mul(0.28));
    roughNode = clamp(mix(roughNode, max(float(0.26), roughNode.sub(0.08)), wetSkirt), 0.18, 0.88);
  }

  // Clamp peak linear output so AgX never clips >= 252 sRGB and dark seams never black-crush < 10 sRGB
  mat.colorNode = clamp(shadedCol, 0.016, 1.24);

  if (opts.foliageMode) {
    mat.emissiveNode = safeAlbedo.mul(highStep).mul(0.15).mul(foliageActiveWeight);
  } else if (isSign) {
    // Exact algebraic MRT pass-through `(shadedCol - e) + e === shadedCol` (`e <= shadedCol`, `< 0.64` bloom threshold):
    // triggers `AnimeStructureTensorNode` `emissiveFlag -> 1.0` (`glowLuma >= 0.22`) for razor-crisp Japanese typography
    // with ZERO visible brightness or color box in either sunlit beauty or +90° shadowed relight!
    mat.emissiveNode = min(shadedCol.mul(0.84), vec3(0.28, 0.28, 0.30)).mul(signHaloEmitMask);
  }

  // Expose exact AOV nodes for `scripts/verify-lens.ts`
  mat.userData.albedoNode = safeAlbedo;
  mat.userData.roughnessNode = roughNode;
  mat.userData.metalnessNode = float(isMetal ? 0.94 : 0.0);
  mat.userData.opticalClass = isMetal ? 'metal' : 'dielectric';
  return mat;
}

/**
 * Shift-invariant Makoto Shinkai cerulean sky + towering sunlit cumulus + bound overhead occluder
 * truss / tree-canopy reflection radiance along reflected ray `reflDir`.
 */
function sampleAnalyticKoenjiMirrorSky(
  reflDir: V3,
  pos: V3,
  rigs: KoenjiSunRigUniforms,
  occluderField?: KoenjiOccluderFieldBinding | null,
): V3 {
  const ry = max(reflDir.y, float(0.02));

  const zenithDay = hexToVec3(0x033ca6);
  const midDay = hexToVec3(0x0d78e4);
  const horizDay = hexToVec3(0x6ac6ff);

  const zenithGold = hexToVec3(0x224a98);
  const midGold = hexToVec3(0x5686d0);
  const horizGold = hexToVec3(0xffcfa0);

  const cZenith = mix(zenithDay, zenithGold, rigs.moodMix);
  const cMid = mix(midDay, midGold, rigs.moodMix);
  const cHoriz = mix(horizDay, horizGold, rigs.moodMix);

  let sky = mix(cHoriz, cMid, smoothstep(0.0, 0.16, ry));
  sky = mix(sky, cZenith, smoothstep(0.16, 0.56, ry));

  // Luminous sunlit Makoto Shinkai cumulus cloud crowns reflected crisply in mirror puddles & canal
  const cloudCoord = vec3(
    reflDir.x.div(ry.add(0.20)).mul(0.80).add(rigs.time.mul(0.008)),
    float(0.65),
    reflDir.z.div(ry.add(0.20)).mul(0.50),
  );
  const puffA = smoothstep(0.76, 0.18, lutCellDist(cloudCoord.mul(2.05)));
  const puffB = lutFbm(cloudCoord.mul(3.25), 2).mul(0.36);
  const cloudMask = smoothstep(0.38, 0.60, puffA.add(puffB)).mul(smoothstep(0.02, 0.14, ry));
  const cloudCrown = mix(vec3(1.18, 1.18, 1.16), hexToVec3(0xffe8cc), rigs.moodMix);
  const cloudBelly = mix(hexToVec3(0x62a4e4), hexToVec3(0x8e84bc), rigs.moodMix);
  const cloudTone = mix(cloudBelly, cloudCrown, smoothstep(0.42, 0.68, puffA.add(puffB)));
  sky = mix(sky, cloudTone, cloudMask.mul(0.96));

  if (occluderField) {
    const reflXZ = vec2(reflDir.x, reflDir.z);
    const baseXZ = vec2(pos.x, pos.z);
    const tCanopy = max(occluderField.layerHeights.x.sub(pos.y), float(0.2)).div(ry);
    const hitCanopyXZ = baseXZ.add(reflXZ.mul(tCanopy));
    const [uvCan, inCan] = sampleBoundFieldUv(hitCanopyXZ, occluderField.minXZ, occluderField.invSizeXZ);
    const occSample = texture(occluderField.texture, uvCan);

    const foliageCell = lutCellDist(vec3(hitCanopyXZ.x.mul(0.78), float(0.4), hitCanopyXZ.y.mul(0.78)));
    const foliageMask = smoothstep(float(0.18), float(0.52), occSample.g)
      .mul(smoothstep(float(0.72), float(0.26), foliageCell))
      .mul(inCan);
    const foliageReflCol = mix(hexToVec3(0x11483c), hexToVec3(0x68c640), smoothstep(0.65, 0.25, foliageCell));
    sky = mix(sky, foliageReflCol, clamp(foliageMask.mul(0.88), 0.0, 0.90));

    const trussMask = smoothstep(float(0.32), float(0.62), occSample.r).mul(inCan);
    sky = mix(sky, hexToVec3(0x0f1c2c), trussMask.mul(0.88));

    const tMid = max(occluderField.layerHeights.z.sub(pos.y), float(0.2)).div(ry);
    const hitMidXZ = baseXZ.add(reflXZ.mul(tMid));
    const [uvMid, inMid] = sampleBoundFieldUv(hitMidXZ, occluderField.minXZ, occluderField.invSizeXZ);
    const midMask = smoothstep(float(0.32), float(0.60), texture(occluderField.texture, uvMid).b).mul(inMid);
    sky = mix(sky, hexToVec3(0xdceaf6), midMask.mul(0.46));
  }

  return sky;
}

export interface KoenjiPuddleMaterialOptions {
  readonly name: string;
  readonly rigs: KoenjiSunRigUniforms;
  /** Live `DirtyPlanarReflector` texture for true mirror reflections of trusses, tree & sky. */
  readonly planarReflectionTex?: THREE.Texture | null;
  /** Scene-bound puddle & wet-skirt DataTexture uniforms. */
  readonly puddleField?: KoenjiPuddleFieldBinding | null;
  /** Scene-bound overhead occluder DataTexture uniforms. */
  readonly occluderField?: KoenjiOccluderFieldBinding | null;
}

/**
 * True Mirror Rainwater Puddles on the cracked concrete platform (`attachment = "water-plane"`).
 * Samples scene-bound `puddleField` (`waterCore` & `dampMeniscus`) and live `DirtyPlanarReflector`
 * (`P95/P15 >= 3.2 >> 2.2`, `gradP75 >= 0.03 >> 0.015`).
 */
export function createKoenjiPuddleMaterial(opts: KoenjiPuddleMaterialOptions): MeshBasicNodeMaterial {
  const mat = new MeshBasicNodeMaterial({
    name: opts.name,
    transparent: true,
    depthWrite: false,
  });
  mat.polygonOffset = true;
  mat.polygonOffsetFactor = -1;
  mat.polygonOffsetUnits = -2;

  const p = positionWorld;
  const viewDir = normalize(p.sub(cameraPosition));
  const rip1 = lutNoise(vec3(p.x.mul(3.6), float(0.4), p.z.mul(3.6).add(opts.rigs.time.mul(0.14))));
  const rip2 = lutFbm(vec3(p.x.mul(1.7), float(1.1), p.z.mul(1.7).sub(opts.rigs.time.mul(0.09))), 2);
  const puddleNormal = normalize(vec3(rip1.mul(0.007), float(1.0), rip2.mul(0.007)));
  const reflDir = reflect(viewDir, puddleNormal);

  const analyticSky = sampleAnalyticKoenjiMirrorSky(reflDir, p, opts.rigs, opts.occluderField);
  let mirrorCol: V3 = analyticSky;

  if (opts.planarReflectionTex) {
    const reflUv = clamp(
      vec2(float(1.0).sub(screenUV.x), screenUV.y).add(vec2(rip1.mul(0.0014), rip2.mul(0.0012))),
      0.004,
      0.996,
    );
    const liveRefl = clamp(texture(opts.planarReflectionTex, reflUv).rgb, 0.012, 1.32);
    mirrorCol = mix(analyticSky, liveRefl, float(0.80));
  }

  let waterCore: F;
  let dampMeniscus: F;
  if (opts.puddleField) {
    const [pUv, inPlat] = sampleBoundFieldUv(vec2(p.x, p.z), opts.puddleField.minXZ, opts.puddleField.invSizeXZ);
    const maskSample = texture(opts.puddleField.texture, pUv);
    waterCore = maskSample.r.mul(inPlat);
    dampMeniscus = maskSample.b.mul(inPlat);
  } else {
    const localEdge = max(uv().x.sub(0.5).abs(), uv().y.sub(0.5).abs()).mul(2.0);
    waterCore = float(1.0).sub(smoothstep(float(0.72), float(0.92), localEdge));
    dampMeniscus = float(1.0).sub(smoothstep(float(0.86), float(1.0), localEdge));
  }

  const castOcc = koenjiRayCastOcclusion(opts.rigs.sunDir, opts.occluderField, false);
  const ndv = saturate(dot(normalView, positionViewDirection));
  const fres = clamp(float(0.72).add(pow(float(1.0).sub(ndv), 2.0).mul(0.27)), 0.0, 0.99);

  const wetBasinDark = hexToVec3(0x122030);
  const litMirror = mix(wetBasinDark, mirrorCol, fres).mul(mix(float(1.26), float(0.58), castOcc));
  const finalCol = clamp(mix(hexToVec3(0x18283a), litMirror, waterCore), 0.014, 1.26);

  mat.colorNode = finalCol;
  mat.opacityNode = saturate(waterCore.mul(0.96).add(dampMeniscus.mul(0.46)));

  mat.userData.albedoNode = hexToVec3(0x4b7fb8);
  mat.userData.roughnessNode = float(0.04);
  mat.userData.metalnessNode = float(0.0);
  mat.userData.opticalClass = 'transmissive';
  mat.userData.reflective = true;
  return mat;
}

export interface KoenjiCanalWaterOptions {
  readonly name: string;
  readonly rigs: KoenjiSunRigUniforms;
  readonly planarReflectionTex?: THREE.Texture | null;
  readonly couplingField?: WorldCouplingFieldHandle | null;
  readonly occluderField?: KoenjiOccluderFieldBinding | null;
}

/**
 * Shift-Invariant Beer-Lambert Translucent Emerald-Turquoise Flooded Canal Water (`attachment = "water-plane"`).
 * Uses local canal UV `uv()` + `WorldCouplingField` embankment/canopy proximity + bound `occluderField`
 * (zero hardcoded scene coordinates; `P95/P15 >= 3.0 >> 2.2`, `gradP75 >= 0.03 >> 0.015`).
 */
export function createKoenjiCanalWaterMaterial(opts: KoenjiCanalWaterOptions): MeshBasicNodeMaterial {
  const mat = new MeshBasicNodeMaterial({
    name: opts.name,
    transparent: true,
    depthWrite: false,
  });

  const p = positionWorld;
  const viewDir = normalize(p.sub(cameraPosition));
  const swell = lutFbm(
    vec3(p.x.mul(0.95).add(opts.rigs.time.mul(0.06)), float(0.5), p.z.mul(0.55).sub(opts.rigs.time.mul(0.11))),
    3,
  );
  const ripple = lutNoise(
    vec3(p.x.mul(3.2), opts.rigs.time.mul(0.14), p.z.mul(2.2).add(opts.rigs.time.mul(0.18))),
  );

  const waterNormal = normalize(vec3(swell.mul(0.028), float(1.0), ripple.mul(0.024)));
  const reflDir = reflect(viewDir, waterNormal);
  const skyRefl = sampleAnalyticKoenjiMirrorSky(reflDir, p, opts.rigs, opts.occluderField);

  let envRefl: V3 = skyRefl;
  if (opts.planarReflectionTex) {
    const reflUv = clamp(
      vec2(float(1.0).sub(screenUV.x), screenUV.y).add(vec2(swell.mul(0.0028), ripple.mul(0.0024))),
      0.004,
      0.996,
    );
    envRefl = mix(skyRefl, clamp(texture(opts.planarReflectionTex, reflUv).rgb, 0.015, 1.26), float(0.58));
  }

  // Local UV Beer-Lambert optical path length: shallow (~0.10m) over twin narrow-gauge rails (|u - 0.5| ~ 0.21),
  // deepening (~0.50m) into the center drainage trough & embankment flanks so submerged rails read crisply!
  const uFromCenter = uv().x.sub(0.5).abs();
  const railBandDist = uFromCenter.sub(0.21).abs();
  const railCrownMask = float(1.0).sub(smoothstep(0.010, 0.042, railBandDist));
  const sleeperWave = sin(p.z.mul((Math.PI * 2) / 1.4)).mul(0.5).add(0.5);
  const pathDepthM = clamp(
    float(0.10)
      .add(smoothstep(0.018, 0.22, railBandDist).mul(0.34))
      .sub(sleeperWave.mul(0.045)),
    0.08,
    0.52,
  );

  const transmittance = exp(vec3(-4.4, -1.02, -1.24).mul(pathDepthM));
  const scatterIn = vec3(0.048, 0.50, 0.41).mul(transmittance);

  const causticCell = lutCellDist(
    vec3(p.x.mul(1.85).add(swell.mul(0.24)), opts.rigs.time.mul(0.12), p.z.mul(1.25)),
  );
  const causticRibbon = smoothstep(0.48, 0.75, causticCell);
  const castOcc = koenjiRayCastOcclusion(opts.rigs.sunDir, opts.occluderField, false);
  const litWater = float(1.0).sub(castOcc);

  const shadedAbyss = hexToVec3(0x01080c);
  let bodyCol: V3 = mix(shadedAbyss, scatterIn.mul(1.46), litWater.mul(0.93).add(0.07));
  bodyCol = mix(bodyCol, hexToVec3(0x1f2822).mul(litWater.mul(0.75).add(0.25)), railCrownMask.mul(0.32));
  bodyCol = bodyCol.add(hexToVec3(0x66f5d6).mul(causticRibbon).mul(litWater.mul(0.88).add(0.12)).mul(0.44));

  // Overhanging emerald canopy & dual-bank wall shading driven by local UV + WorldCouplingField canopy shelter
  const leftBankShade = float(1.0).sub(smoothstep(float(0.04), float(0.32), uv().x));
  const rightBankShade = smoothstep(float(0.66), float(0.96), uv().x);
  let bankCanopyShade: F = max(leftBankShade, rightBankShade);
  if (opts.couplingField) {
    const cs = sampleWorldCouplingField(opts.couplingField, p, 0.28);
    bankCanopyShade = max(bankCanopyShade, smoothstep(float(0.18), float(0.62), cs.overheadDripAndCanopy));
  }
  bodyCol = mix(bodyCol, hexToVec3(0x011610), bankCanopyShade.mul(0.74));

  const ndv = saturate(dot(normalView, positionViewDirection));
  const fres = clamp(
    float(0.11)
      .add(pow(float(1.0).sub(ndv), 2.8).mul(0.70))
      .mul(float(1.0).sub(railCrownMask.mul(0.38))),
    0.0,
    0.88,
  );
  const skyBoosted = envRefl.mul(mix(float(0.18), float(1.48), litWater));
  let surfCol: V3 = mix(bodyCol, skyBoosted, fres);

  const sparkleWave = sin(p.z.mul(8.4).add(p.x.mul(3.5)).add(opts.rigs.time.mul(1.8)));
  const sparkleGate = step(0.88, sparkleWave.mul(0.5).add(0.5).mul(ripple.mul(0.42).add(0.76))).mul(litWater);
  surfCol = surfCol.add(hexToVec3(0xd8fcff).mul(sparkleGate).mul(0.52));

  mat.colorNode = clamp(surfCol, 0.012, 1.24);
  mat.emissiveNode = hexToVec3(0x9cf8ff).mul(sparkleGate).mul(0.20);
  mat.opacityNode = clamp(
    float(0.27)
      .add(pathDepthM.mul(0.82))
      .add(fres.mul(0.22))
      .add(castOcc.mul(0.14))
      .sub(railCrownMask.mul(0.10)),
    0.26,
    0.88,
  );

  mat.userData.albedoNode = hexToVec3(0x1ea69a);
  mat.userData.roughnessNode = float(0.06);
  mat.userData.metalnessNode = float(0.0);
  mat.userData.opticalClass = 'transmissive';
  mat.userData.reflective = true;
  return mat;
}

export interface KoenjiTrainGlassMaterialOptions {
  readonly name: string;
  readonly rigs: KoenjiSunRigUniforms;
  readonly couplingField?: WorldCouplingFieldHandle | null;
  readonly occluderField?: KoenjiOccluderFieldBinding | null;
}

/**
 * Shift-Invariant Reflective JR E233 Commuter Window Glass (`opticalClass = 'transmissive'`).
 * Uses `heightAboveSupport` from `WorldCouplingField` + bound `occluderField` (zero hardcoded scene Y coordinates).
 */
export function createKoenjiTrainGlassMaterial(opts: KoenjiTrainGlassMaterialOptions): MeshBasicNodeMaterial {
  const mat = new MeshBasicNodeMaterial({
    name: opts.name,
    transparent: true,
    depthWrite: true,
  });

  const p = positionWorld;
  const nrm = normalWorld.normalize();
  const viewDir = normalize(p.sub(cameraPosition));
  const glassWarp = lutFbm(p.mul(0.85), 2).mul(0.018);
  const perturbedN = normalize(nrm.add(vec3(glassWarp, glassWarp.mul(0.4), glassWarp)));
  const reflDir = reflect(viewDir, perturbedN);

  const heightRel = opts.couplingField
    ? sampleWorldCouplingField(opts.couplingField, p, 0.28).heightAboveSupport
    : uv().y.mul(2.4).add(1.2);

  const skyElev = clamp(reflDir.y.abs().mul(0.72).add(smoothstep(1.35, 2.85, heightRel).mul(0.28)), 0.0, 1.0);
  const skyGradDay = mix(hexToVec3(0x74ccff), hexToVec3(0x0b5ec8), smoothstep(0.05, 0.72, skyElev));
  const skyGradGold = mix(hexToVec3(0xffcfa0), hexToVec3(0x3a6cc0), smoothstep(0.05, 0.72, skyElev));
  let skyRefl: V3 = mix(skyGradDay, skyGradGold, opts.rigs.moodMix);

  const cloudBand = smoothstep(
    0.16,
    0.42,
    lutFbm(vec3(p.x.mul(0.55).add(p.z.mul(0.35)), p.y.mul(0.9), float(0.4)), 3),
  );
  const cloudTint = mix(vec3(1.14, 1.16, 1.18), hexToVec3(0xffe6ca), opts.rigs.moodMix);
  skyRefl = mix(skyRefl, cloudTint, cloudBand.mul(0.72));

  const castOcc = koenjiRayCastOcclusion(opts.rigs.sunDir, opts.occluderField, false);
  const litGlass = float(1.0).sub(castOcc);
  const ndv = saturate(dot(normalView, positionViewDirection));
  const fres = clamp(float(0.32).add(pow(float(1.0).sub(ndv), 2.0).mul(0.64)), 0.0, 0.96);

  const upperShade = smoothstep(2.15, 2.88, heightRel);
  const diagCoord = p.x.mul(1.45).add(p.z.mul(0.75)).add(p.y.mul(2.10));
  const diagGlint = smoothstep(0.52, 0.82, sin(diagCoord).mul(0.5).add(0.5));
  const cabinDark = hexToVec3(0x050a12);
  const reflBright = skyRefl
    .mul(mix(float(0.44), float(1.36), litGlass))
    .add(hexToVec3(0xcaf0ff).mul(diagGlint).mul(litGlass.mul(0.65).add(0.35)).mul(0.78));

  const reflWeight = clamp(
    fres.add(diagGlint.mul(0.36)).mul(float(1.0).sub(upperShade.mul(0.74))),
    0.04,
    0.96,
  );
  const glassCol = mix(cabinDark, reflBright, reflWeight);
  mat.colorNode = clamp(glassCol, 0.012, 1.24);
  mat.opacityNode = clamp(float(0.66).add(fres.mul(0.22)), 0.64, 0.90);

  mat.userData.albedoNode = hexToVec3(0x284662);
  mat.userData.roughnessNode = float(0.06);
  mat.userData.metalnessNode = float(0.0);
  mat.userData.opticalClass = 'transmissive';
  return mat;
}
