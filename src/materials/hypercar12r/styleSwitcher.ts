import * as THREE from 'three';
import { MeshPhysicalNodeMaterial, MeshStandardNodeMaterial } from 'three/webgpu';
import {
  clamp,
  color,
  dot,
  float,
  mix,
  normalLocal,
  normalView,
  normalWorld,
  positionLocal,
  positionViewDirection,
  positionWorld,
  pow,
  saturate,
  smoothstep,
  step,
  texture,
  uniform,
  vec2,
  vec3,
} from 'three/tsl';
import { aaFactor, bumpNormal, lutFbm, lutNoise, surfaceCurvature } from '@/runtime';
import {
  AUTOMOTIVE_PAINT_SWATCHES,
  type PaintSwatchId,
} from '@/styles/photoreal-cinematic/ops';
import {
  getGrittyMicroTextures,
  rubbleDustAccumulation,
} from '@/styles/photoreal-gritty/ops';
import {
  animeCelMix,
  animeCelTerms,
  diagonalWindowGlint,
} from '@/styles/anime-painterly/ops';
import type { CarMaterialSlots, StandardCarRig } from '@/assets/hypercar12r/carContract';
import type { HypercarCircuitMaterials } from './recipes';

export type HypercarStyleMode = 'wetNeon' | 'daylightGp' | 'grittyRally' | 'animeCel';

export const HYPERCAR_STYLE_ORDER: ReadonlyArray<HypercarStyleMode> = [
  'wetNeon',
  'daylightGp',
  'grittyRally',
  'animeCel',
];

export const HYPERCAR_STYLE_LABELS: Readonly<Record<HypercarStyleMode, string>> = {
  wetNeon: 'Cinematic Wet Neon',
  daylightGp: 'Daylight Grand Prix',
  grittyRally: 'Gritty Battle-Scarred',
  animeCel: 'Anime Cel-Shaded',
};

export interface CustomPaintInput {
  readonly baseHex: string;
  readonly flopHex: string;
  readonly flakeTintHex: string;
  readonly metalness?: number;
  readonly flakeIntensity?: number;
  readonly clearcoatRoughness?: number;
}

export interface CarStyleSwitcher {
  readonly currentStyle: HypercarStyleMode;
  readonly currentSwatch: PaintSwatchId;
  /** Switch both the vehicle's Q3 TSL material pack and live road/light material uniforms. */
  setStyle(mode: HypercarStyleMode): void;
  /** Live-update the paint swatch across Cinematic, Gritty, and Anime styles simultaneously! */
  setSwatch(swatch: PaintSwatchId): void;
  /** Live-apply a custom per-vehicle factory paint across all 4 styles without recompiling shaders! */
  setCustomPaint(paint: CustomPaintInput): void;
  /** Hot-swap the bound StandardCarRig and immediately re-apply the active style's 15 Q3 slots. */
  setCarRig(nextCarRig: StandardCarRig): void;
  /** Update anime sun direction uniform if lighting mood rotates. */
  setSunDirection(dir: THREE.Vector3): void;
}

/**
 * Build the `photoreal-gritty` Battle-Scarred Rally material pack for the Ferrari 458
 * reusing our existing Q3 `grittyMicroTextures` + `rubbleDustAccumulation` operators!
 */
type ColorUniform = ReturnType<typeof uniform<'color'>>;
type Vec3Uniform = ReturnType<typeof uniform<'vec3'>>;

const hexV3 = (h: string) => {
  const c = new THREE.Color(h);
  return vec3(c.r, c.g, c.b);
};

function buildGrittyRallyCarPack(
  baseMaterials: HypercarCircuitMaterials,
  uBaseColor: ColorUniform,
  uFlopColor: ColorUniform,
): CarMaterialSlots {
  const P = positionLocal;
  const N = normalLocal;
  const { concreteMicroTex, streetGravelTex } = getGrittyMicroTextures();

  // Mud-splatter concentrated along lower doors, rockers & arches using world Y (consistent across Ferrari & Blender GLBs!)
  const lowSplatter = float(1).sub(smoothstep(0.16, 0.56, positionWorld.y));
  const mudNoise = lutFbm(P.mul(5.2), 3).mul(0.5).add(0.5);
  const mudMask = smoothstep(0.46, 0.78, mudNoise.add(lowSplatter.mul(0.42)));

  // Scuffed matte rally paint + gravel scratch texture + Q3 rubbleDustAccumulation
  const scratchSample = texture(concreteMicroTex, vec2(P.x.add(P.z), P.y).mul(2.2));
  const gravSample = texture(streetGravelTex, vec2(P.x, P.z).mul(2.6));

  const scuffedPaintBase = mix(
    vec3(uBaseColor.r, uBaseColor.g, uBaseColor.b).mul(0.92),
    vec3(uFlopColor.r, uFlopColor.g, uFlopColor.b).mul(0.75),
    scratchSample.g.mul(0.36),
  );
  // Exposed scratched steel primer along high-curvature fender edges
  const edgeChip = smoothstep(0.34, 0.76, surfaceCurvature().mul(2.6).add(scratchSample.r.sub(0.5).mul(0.55)));
  const chippedPaint = mix(scuffedPaintBase, hexV3('#9ca2aa'), edgeChip.mul(0.54));

  const dustyOp = rubbleDustAccumulation({
    P: P.mul(1.8),
    N: normalWorld,
    occ: float(1).sub(mudMask.mul(0.55)),
    curvature: surfaceCurvature(),
    baseAlbedo: chippedPaint,
    baseRoughness: mix(float(0.42), float(0.68), scratchSample.a),
    baseMetalness: mix(float(0.24), float(0.68), edgeChip),
    dustColor: hexV3('#b99f79'),
    grimeColor: hexV3('#2e2318'),
    dustStrength: 0.42,
    streakStrength: 0.48,
    oilGrimeStrength: 0.56,
    upThreshold: 0.36,
    gravelScale: 1.5,
  });

  const mudColor = mix(color('#38281b'), color('#59432f'), gravSample.g);
  const finalBodyAlbedo = mix(dustyOp.albedo, mudColor, mudMask.mul(0.72));
  const finalBodyRough = clamp(mix(dustyOp.roughness, float(0.94), mudMask.mul(0.7)), 0.42, 0.98);
  const finalBodyHeight = dustyOp.heightDelta.mul(0.16)
    .add(scratchSample.r.sub(0.5).mul(0.0016))
    .add(mudMask.mul(gravSample.r.sub(0.5).mul(0.0028)));

  const bodyPaint = new MeshPhysicalNodeMaterial();
  bodyPaint.name = 'hypercar12r/gritty-rally-body';
  bodyPaint.colorNode = finalBodyAlbedo;
  bodyPaint.roughnessNode = finalBodyRough;
  bodyPaint.metalnessNode = dustyOp.metalness;
  bodyPaint.normalNode = bumpNormal(finalBodyHeight);
  bodyPaint.clearcoat = 0.08;
  bodyPaint.clearcoatRoughness = 0.68;

  // Mud-dusted matte carbon trim
  const carbonTrim = new MeshStandardNodeMaterial();
  carbonTrim.name = 'hypercar12r/gritty-rally-carbon';
  carbonTrim.colorNode = mix(color('#1c1c1e'), color('#6e5c48'), mudNoise.mul(0.52));
  carbonTrim.roughnessNode = mix(float(0.62), float(0.92), mudNoise);
  carbonTrim.metalness = 0.08;
  carbonTrim.normalNode = bumpNormal(gravSample.r.sub(0.5).mul(0.0018));

  // Dust-rimmed windshield (clear wiper arc in middle, dusty perimeter)
  const ndv = saturate(dot(normalView, positionViewDirection));
  const fres = pow(float(1).sub(ndv), 3.0);
  const glassDust = smoothstep(0.44, 0.84, lutFbm(P.mul(3.2), 2).mul(0.5).add(0.5)).mul(0.45);
  const glass = new MeshPhysicalNodeMaterial();
  glass.name = 'hypercar12r/gritty-rally-glass';
  glass.colorNode = mix(color('#161b1f'), color('#8d7c66'), glassDust);
  glass.roughnessNode = mix(float(0.14), float(0.76), glassDust);
  glass.metalness = 0.08;
  glass.transparent = true;
  glass.opacityNode = clamp(float(0.30).add(fres.mul(0.45)).add(glassDust.mul(0.26)), 0.28, 0.86);
  glass.depthWrite = false;
  glass.side = THREE.DoubleSide;

  // Brake-dust & mud-caked forged rims
  const rim = new MeshStandardNodeMaterial();
  rim.name = 'hypercar12r/gritty-rally-rim';
  const rimDust = lutFbm(P.mul(9.0), 2).mul(0.5).add(0.5);
  rim.colorNode = mix(color('#524c46'), color('#8f887f'), rimDust);
  rim.roughnessNode = mix(float(0.46), float(0.86), rimDust);
  rim.metalnessNode = mix(float(0.72), float(0.18), rimDust);
  rim.normalNode = bumpNormal(scratchSample.r.sub(0.5).mul(0.0012));

  // Mud-packed rally tire
  const tire = new MeshStandardNodeMaterial();
  tire.name = 'hypercar12r/gritty-rally-tire';
  const tireMud = smoothstep(0.45, 0.80, lutFbm(P.mul(10.0), 2).mul(0.5).add(0.5));
  tire.colorNode = mix(color('#1a1918'), color('#6e5842'), tireMud.mul(0.68));
  tire.roughnessNode = mix(float(0.74), float(0.96), tireMud);
  tire.metalness = 0.0;
  tire.normalNode = bumpNormal(gravSample.r.sub(0.5).mul(0.0032));

  void N;

  return {
    ...baseMaterials.carSlots,
    bodyPaint,
    carbonTrim,
    glass,
    rim,
    tire,
  };
}

/**
 * Build the `anime-painterly` Initial-D / Makoto Shinkai Cel-Shaded material pack for the Ferrari 458
 * reusing Q3 `animeCelTerms`, `animeCelMix`, `sunHalationRim`, and `diagonalWindowGlint`!
 */
function buildAnimeCelCarPack(
  baseMaterials: HypercarCircuitMaterials,
  uBaseColor: ColorUniform,
  uSunDir: Vec3Uniform,
): CarMaterialSlots {
  const P = positionLocal;
  const brush = lutFbm(P.mul(4.5), 2);
  const terms = animeCelTerms(uSunDir, brush.mul(0.45));

  // Stepped 3-band anime automotive paint (deep cobalt-violet shadow -> vibrant crimson lit paint -> crisp white-gold cel specular ribbon!)
  const baseVibrant = vec3(uBaseColor.r, uBaseColor.g, uBaseColor.b).mul(1.05);
  const celCore = animeCelMix(
    baseVibrant,
    hexV3('#3d4fa6'),
    hexV3('#1d1742'),
    smoothstep(0.12, 0.18, terms.litBand),
    0.96,
    0.34,
  );
  // Crisp stepped anime specular ribbon along curved hood/fender highlights
  const celSpecRibbon = step(0.76, terms.hotSun).mul(0.78);
  const celRim = smoothstep(0.36, 0.46, terms.halationRim).mul(0.38);
  // Bold dark manga ink silhouette contour at grazing angles (Initial-D aesthetic!)
  const inkEdge = float(1).sub(smoothstep(0.18, 0.28, terms.ndv));

  let animeBodyCol = celCore
    .add(hexV3('#fff6e0').mul(celSpecRibbon))
    .add(hexV3('#6ee2ff').mul(celRim));
  animeBodyCol = mix(animeBodyCol, hexV3('#0d1022'), inkEdge.mul(0.86));

  const bodyPaint = new MeshStandardNodeMaterial();
  bodyPaint.name = 'hypercar12r/anime-cel-body';
  bodyPaint.colorNode = animeBodyCol;
  // Calibrated emissive lift keeps cel bands razor-crisp without washing red into pink!
  bodyPaint.emissiveNode = animeBodyCol.mul(0.16);
  bodyPaint.roughness = 0.34;
  bodyPaint.metalness = 0.04;

  // Stylized cobalt-slate cel carbon trim
  const carbonCel = animeCelMix(
    hexV3('#2c354c'),
    hexV3('#384a85'),
    hexV3('#151430'),
    step(0.28, terms.litBand),
    1.05,
    0.25,
  );
  const carbonTrim = new MeshStandardNodeMaterial();
  carbonTrim.name = 'hypercar12r/anime-cel-carbon';
  carbonTrim.colorNode = carbonCel;
  carbonTrim.emissiveNode = carbonCel.mul(0.22);
  carbonTrim.roughness = 0.42;
  carbonTrim.metalness = 0.12;

  // Shinkai-style sky-tinted translucent windshield with crisp diagonal anime glint bands!
  const glint = diagonalWindowGlint(positionWorld, float(1.35));
  const glass = new MeshPhysicalNodeMaterial();
  glass.name = 'hypercar12r/anime-cel-glass';
  glass.colorNode = mix(color('#265588'), color('#dff7ff'), glint.mul(0.75));
  glass.emissiveNode = color('#a8e8ff').mul(glint.mul(0.65));
  glass.roughness = 0.08;
  glass.metalness = 0.05;
  glass.transparent = true;
  glass.opacityNode = clamp(float(0.34).add(glint.mul(0.45)), 0.30, 0.86);
  glass.depthWrite = false;
  glass.side = THREE.DoubleSide;

  // Stepped cel-shaded silver alloys
  const rimCel = mix(color('#52689c'), color('#eaf3ff'), step(0.30, terms.litBand))
    .add(color('#ffffff').mul(step(0.78, terms.hotSun).mul(0.35)));
  const rim = new MeshStandardNodeMaterial();
  rim.name = 'hypercar12r/anime-cel-rim';
  rim.colorNode = rimCel;
  rim.emissiveNode = rimCel.mul(0.25);
  rim.roughness = 0.24;
  rim.metalness = 0.35;

  // Crisp cel-shaded charcoal-indigo tire rubber
  const tireCel = mix(color('#1b1f34'), color('#363d5c'), step(0.36, terms.litBand));
  const tire = new MeshStandardNodeMaterial();
  tire.name = 'hypercar12r/anime-cel-tire';
  tire.colorNode = tireCel;
  tire.emissiveNode = tireCel.mul(0.18);
  tire.roughness = 0.72;
  tire.metalness = 0.0;

  void aaFactor;
  void lutNoise;
  void normalWorld;

  return {
    ...baseMaterials.carSlots,
    bodyPaint,
    carbonTrim,
    glass,
    rim,
    tire,
  };
}

/**
 * Orthogonal 4-Mode Cross-Style Car & Track Switcher (`src/materials/hypercar12r/styleSwitcher.ts`).
 * Proves the 2x2 Orthogonal Architecture live on the EXACT SAME `ferrari-normalized.glb` mesh!
 */
export function createCarStyleSwitcher(
  carRig: StandardCarRig,
  materials: HypercarCircuitMaterials,
  initialStyle: HypercarStyleMode = 'wetNeon',
  initialSwatch: PaintSwatchId = 'rossoCorsa',
): CarStyleSwitcher {
  const initSpec = AUTOMOTIVE_PAINT_SWATCHES[initialSwatch];
  const uSharedBase = uniform(new THREE.Color(initSpec.baseHex));
  const uSharedFlop = uniform(new THREE.Color(initSpec.flopHex));
  const uAnimeSun = uniform(new THREE.Vector3(0.55, 0.68, -0.48).normalize());

  const grittySlots = buildGrittyRallyCarPack(materials, uSharedBase, uSharedFlop);
  const animeSlots = buildAnimeCelCarPack(materials, uSharedBase, uAnimeSun);

  let activeCarRig: StandardCarRig = carRig;
  let currentStyle: HypercarStyleMode = initialStyle;
  let currentSwatch: PaintSwatchId = initialSwatch;

  const applyStyle = (mode: HypercarStyleMode): void => {
    currentStyle = mode;

    if (mode === 'wetNeon') {
      activeCarRig.applyMaterialPack(materials.carSlots);
      materials.paintUniforms.wetness.value = 0.42;
      materials.tireWetness.value = 0.68;
      materials.roadWetness.value = 0.94;
      materials.nightLightsIntensity.value = 1.0;
      materials.headlightGlow.value = 5.2;
      materials.roadTint.value.set('#141821');
      materials.turfTint.value.set('#13211a');
      materials.skylineTint.value.set('#0c121e');
    } else if (mode === 'daylightGp') {
      activeCarRig.applyMaterialPack(materials.carSlots);
      materials.paintUniforms.wetness.value = 0.0;
      materials.tireWetness.value = 0.04;
      materials.roadWetness.value = 0.04;
      materials.nightLightsIntensity.value = 0.0;
      materials.headlightGlow.value = 1.5;
      materials.roadTint.value.set('#2c313a');
      materials.turfTint.value.set('#2d5630');
      materials.skylineTint.value.set('#7a8ea8');
    } else if (mode === 'grittyRally') {
      activeCarRig.applyMaterialPack(grittySlots);
      materials.roadWetness.value = 0.03;
      materials.nightLightsIntensity.value = 0.0;
      materials.headlightGlow.value = 2.8;
      materials.roadTint.value.set('#534636');
      materials.turfTint.value.set('#5a4e39');
      materials.skylineTint.value.set('#685f52');
    } else {
      activeCarRig.applyMaterialPack(animeSlots);
      materials.roadWetness.value = 0.16;
      materials.nightLightsIntensity.value = 0.0;
      materials.headlightGlow.value = 2.6;
      materials.roadTint.value.set('#3c4f7a');
      materials.turfTint.value.set('#287452');
      materials.skylineTint.value.set('#6d92c4');
    }
  };

  const applySwatch = (swatch: PaintSwatchId): void => {
    currentSwatch = swatch;
    const spec = AUTOMOTIVE_PAINT_SWATCHES[swatch];
    materials.paintUniforms.applySwatch(swatch);
    uSharedBase.value.set(spec.baseHex);
    uSharedFlop.value.set(spec.flopHex);
  };

  const applyCustomPaint = (paint: CustomPaintInput): void => {
    materials.paintUniforms.baseColor.value.set(paint.baseHex);
    materials.paintUniforms.flopColor.value.set(paint.flopHex);
    materials.paintUniforms.flakeTint.value.set(paint.flakeTintHex);
    if (paint.metalness !== undefined) materials.paintUniforms.metalness.value = paint.metalness;
    if (paint.flakeIntensity !== undefined) materials.paintUniforms.flakeIntensity.value = paint.flakeIntensity;
    if (paint.clearcoatRoughness !== undefined) {
      materials.paintUniforms.clearcoatRoughness.value = paint.clearcoatRoughness;
    }
    uSharedBase.value.set(paint.baseHex);
    uSharedFlop.value.set(paint.flopHex);
  };

  const setCarRig = (nextCarRig: StandardCarRig): void => {
    activeCarRig = nextCarRig;
    applyStyle(currentStyle);
  };

  applySwatch(initialSwatch);
  applyStyle(initialStyle);

  return {
    get currentStyle() {
      return currentStyle;
    },
    get currentSwatch() {
      return currentSwatch;
    },
    setStyle: applyStyle,
    setSwatch: applySwatch,
    setCustomPaint: applyCustomPaint,
    setCarRig,
    setSunDirection(dir: THREE.Vector3) {
      uAnimeSun.value.copy(dir).normalize();
    },
  };
}
