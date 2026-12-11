import * as THREE from 'three';
import { MeshPhysicalNodeMaterial, MeshStandardNodeMaterial } from 'three/webgpu';
import {
  abs,
  clamp,
  color,
  dot,
  float,
  mix,
  normalView,
  normalWorld,
  positionLocal,
  positionViewDirection,
  positionWorld,
  pow,
  saturate,
  screenUV,
  smoothstep,
  texture,
  uniform,
  uv,
  vec2,
  vec3,
} from 'three/tsl';
import { aaFactor, bumpNormal, contactOccNode, lutFbm, lutNoise } from '@/runtime';
import { getGrittyMicroTextures } from '@/styles/photoreal-gritty/ops';
import {
  anisotropicBrakeRotor,
  automotiveMetallicFlake,
  carbonFiberWeave,
  rubberTreadWear,
  schlickFresnel,
  type AutomotiveMetallicFlakeUniforms,
  type PaintSwatchId,
  type PlanarReflectionSource,
} from '@/styles/photoreal-cinematic/ops';
import type { CarMaterialSlots } from '@/assets/hypercar12r/carContract';

export interface HypercarCircuitMaterials {
  /** Primary cinematic Ferrari 458 material pack (all 15 semantic slots). */
  readonly carSlots: CarMaterialSlots;
  /** Live paint swatch + wetness uniform controller for the Ferrari metallic flake paint. */
  readonly paintUniforms: AutomotiveMetallicFlakeUniforms;
  /** Live tire wetness uniform. */
  readonly tireWetness: { value: number };
  /** Live brake rotor thermal incandescence uniform in [0, 1] (driven by Q1 VehiclePhysics6DOF). */
  readonly brakeRotorTemp: { value: number };
  /** Live brake-light emissive intensity (1.8 running -> 7.5 braking). */
  readonly brakeFlare: { value: number };
  /** Live headlight DRL emissive intensity. */
  readonly headlightGlow: { value: number };
  /** Live road wetness uniform (0 = dry GP tarmac, 1 = wet neon mirror). */
  readonly roadWetness: { value: number };
  /** Live gantry / skyline emissive multiplier (1.0 night -> 0.25 day). */
  readonly nightLightsIntensity: { value: number };
  /** Live road base albedo tint (allows style modes to shift tarmac warmth/coolness). */
  readonly roadTint: { value: THREE.Color };
  /** Live infield turf tint for 4-mode cross-style environmental harmony. */
  readonly turfTint: { value: THREE.Color };
  /** Live skyline tower facade tint for 4-mode day/night/anime shift. */
  readonly skylineTint: { value: THREE.Color };
  /** Circuit & architecture materials. */
  readonly track: {
    readonly asphalt: MeshPhysicalNodeMaterial;
    readonly pitApron: MeshPhysicalNodeMaterial;
    readonly kerbRed: MeshStandardNodeMaterial;
    readonly kerbWhite: MeshStandardNodeMaterial;
    readonly saferBarrier: MeshStandardNodeMaterial;
    readonly catchFenceMetal: MeshStandardNodeMaterial;
    readonly gantryFrame: MeshStandardNodeMaterial;
    readonly gantryLedCyan: MeshStandardNodeMaterial;
    readonly gantryLedAmber: MeshStandardNodeMaterial;
    readonly gantryLedRed: MeshStandardNodeMaterial;
    readonly tunnelConcrete: MeshStandardNodeMaterial;
    readonly garageGlass: MeshPhysicalNodeMaterial;
    readonly garageSoftbox: MeshStandardNodeMaterial;
    readonly infieldTurf: MeshStandardNodeMaterial;
    readonly skylineTower: MeshStandardNodeMaterial;
    readonly skylineWindowsCyan: MeshStandardNodeMaterial;
    readonly skylineWindowsAmber: MeshStandardNodeMaterial;
    readonly tireStack: MeshStandardNodeMaterial;
  };
}

export interface CreateHypercarMaterialsOptions {
  swatch?: PaintSwatchId;
  reflectionSource?: PlanarReflectionSource | null;
  wetness?: number;
  /** Set `true` in isolated R4 LookDev studio (disables cylindrical tire assumption & sets XY rotor plane). */
  lookdevMode?: boolean;
}

/**
 * Create the complete `hypercar12r` Q4 material pack composed cleanly from Q1 (`@/runtime`)
 * and Q3 (`@/styles/photoreal-cinematic/ops`) pure TSL operators.
 */
export function createHypercarMaterials(
  opts: CreateHypercarMaterialsOptions = {},
): HypercarCircuitMaterials {
  const swatch = opts.swatch ?? 'rossoCorsa';
  const wetnessInit = opts.wetness ?? 0.85;
  const lookdev = opts.lookdevMode ?? false;

  const uBrakeFlare = uniform(2.4);
  const uHeadlightGlow = uniform(5.2);
  const uRoadWetness = uniform(wetnessInit);
  const uNightLights = uniform(1.0);
  const uRoadTint = uniform(new THREE.Color('#141820'));
  const uTurfTint = uniform(new THREE.Color('#15221b'));
  const uSkylineTint = uniform(new THREE.Color('#0c121e'));
  const { concreteMicroTex } = getGrittyMicroTextures();

  // =========================================================================
  // 1. AUTOMOTIVE HERO MATERIALS (4 NEW Q3 OPERATORS + COMPLEMENTARY SLOTS)
  // =========================================================================

  // 1A. Body Paint (automotiveMetallicFlake)
  const flakeOp = automotiveMetallicFlake({
    swatch,
    wetness: wetnessInit * 0.45,
    flakeScale: 6.8,
  });
  const bodyPaint = new MeshPhysicalNodeMaterial();
  bodyPaint.name = 'hypercar12r/automotive-metallic-flake';
  bodyPaint.colorNode = flakeOp.albedo;
  bodyPaint.roughnessNode = flakeOp.roughness;
  bodyPaint.metalnessNode = flakeOp.metalness;
  bodyPaint.normalNode = flakeOp.baseNormal;
  bodyPaint.clearcoat = flakeOp.clearcoat;
  bodyPaint.clearcoatRoughnessNode = flakeOp.clearcoatRoughness;
  bodyPaint.clearcoatNormalNode = flakeOp.clearcoatNormal;
  bodyPaint.specularIntensityNode = flakeOp.specularIntensity;
  bodyPaint.specularColorNode = flakeOp.specularColor;
  bodyPaint.envMapIntensity = 1.95;

  // 1B. Carbon Fiber Weave (carbonFiberWeave)
  const carbonOp = carbonFiberWeave({ weaveScale: lookdev ? 3.5 : 13.5 });
  const carbonTrim = new MeshPhysicalNodeMaterial();
  carbonTrim.name = 'hypercar12r/carbon-fiber-weave';
  carbonTrim.colorNode = carbonOp.albedo;
  carbonTrim.roughnessNode = carbonOp.roughness;
  carbonTrim.metalnessNode = carbonOp.metalness;
  carbonTrim.normalNode = carbonOp.normal;
  carbonTrim.clearcoat = carbonOp.clearcoat;
  carbonTrim.clearcoatRoughnessNode = carbonOp.clearcoatRoughness;
  carbonTrim.envMapIntensity = 1.55;

  // 1C. Anisotropic Cross-Drilled Brake Rotor (anisotropicBrakeRotor)
  const rotorOp = anisotropicBrakeRotor({
    rotorRadius: lookdev ? 0.52 : 0.206,
    plane: lookdev ? 'xy' : 'yz',
    heatTemperStrength: 0.52,
  });
  const brakeRotor = new MeshStandardNodeMaterial();
  brakeRotor.name = 'hypercar12r/anisotropic-brake-rotor';
  brakeRotor.colorNode = rotorOp.albedo;
  brakeRotor.roughnessNode = rotorOp.roughness;
  brakeRotor.metalnessNode = rotorOp.metalness;
  brakeRotor.normalNode = rotorOp.normal;
  brakeRotor.emissiveNode = rotorOp.emissive;
  brakeRotor.envMapIntensity = 2.65;

  // 1D. Vulcanized Tire Rubber & Tread Wear (rubberTreadWear)
  const tireOp = rubberTreadWear({
    cylindrical: !lookdev,
    wetness: wetnessInit * 0.65,
    wearStrength: 0.38,
  });
  const tire = new MeshStandardNodeMaterial();
  tire.name = 'hypercar12r/rubber-tread-wear';
  tire.colorNode = tireOp.albedo;
  tire.roughnessNode = tireOp.roughness;
  tire.metalnessNode = tireOp.metalness;
  tire.normalNode = tireOp.normal;
  tire.envMapIntensity = 1.1;

  // 1E. Sculpted 6-Piston Brembo Brake Caliper (High-temp Giallo Modena / Gloss Ceramic Enamel)
  const calMicro = lutNoise(positionLocal.mul(65.0)).mul(0.5).add(0.5);
  const brakeCaliper = new MeshPhysicalNodeMaterial();
  brakeCaliper.name = 'hypercar12r/brembo-brake-caliper';
  brakeCaliper.colorNode = mix(color('#d89c00'), color('#ffd21c'), calMicro.mul(0.35).add(0.65));
  brakeCaliper.roughnessNode = mix(float(0.18), float(0.28), calMicro);
  brakeCaliper.metalness = 0.25;
  brakeCaliper.clearcoat = 1.0;
  brakeCaliper.clearcoatRoughness = 0.06;
  brakeCaliper.normalNode = bumpNormal(calMicro.sub(0.5).mul(0.00025));
  brakeCaliper.envMapIntensity = 1.5;

  // 1F. Forged Machined Alloy Rim (brushed satin gunmetal-silver forged aluminum)
  const rimBrush = lutNoise(vec3(positionLocal.y.mul(80), positionLocal.z.mul(80), positionLocal.x.mul(18)))
    .mul(0.5)
    .add(0.5);
  const rim = new MeshPhysicalNodeMaterial();
  rim.name = 'hypercar12r/forged-alloy-rim';
  rim.colorNode = mix(color('#9ca4b0'), color('#d6dde8'), rimBrush.mul(0.55).add(0.45));
  rim.roughnessNode = mix(float(0.16), float(0.30), rimBrush);
  rim.metalness = 0.94;
  rim.clearcoat = 0.55;
  rim.clearcoatRoughness = 0.08;
  rim.normalNode = bumpNormal(rimBrush.sub(0.5).mul(0.00022).mul(aaFactor(140)));
  rim.envMapIntensity = 2.15;

  // 1G. Translucent Laminated Smoked Automotive Glass (NEVER opaque grey!)
  const glassNdv = saturate(dot(normalView, positionViewDirection));
  const glassFresnel = pow(float(1).sub(glassNdv), 3.6);
  const glass = new MeshPhysicalNodeMaterial();
  glass.name = 'hypercar12r/laminated-windshield-glass';
  glass.colorNode = mix(color('#09131c'), color('#1b3348'), glassFresnel);
  glass.roughness = 0.035;
  glass.metalness = 0.12;
  glass.clearcoat = 1.0;
  glass.clearcoatRoughness = 0.02;
  glass.transparent = true;
  glass.opacityNode = clamp(float(0.24).add(glassFresnel.mul(0.58)), 0.22, 0.84);
  glass.depthWrite = false;
  glass.side = THREE.DoubleSide;
  glass.envMapIntensity = 2.4;

  // 1H. Headlight & Swept LED DRL
  const headlight = new MeshPhysicalNodeMaterial();
  headlight.name = 'hypercar12r/led-headlight';
  headlight.color = new THREE.Color('#eef7ff');
  headlight.roughness = 0.08;
  headlight.metalness = 0.15;
  headlight.clearcoat = 1.0;
  headlight.emissiveNode = color('#d9f2ff').mul(uHeadlightGlow);

  // 1I. Taillight & Dynamic Brake Flare
  const taillight = new MeshPhysicalNodeMaterial();
  taillight.name = 'hypercar12r/led-taillight';
  taillight.color = new THREE.Color('#7a050b');
  taillight.roughness = 0.10;
  taillight.metalness = 0.10;
  taillight.clearcoat = 1.0;
  taillight.emissiveNode = color('#ff1528').mul(uBrakeFlare);

  // 1J. Interior Stitched Leather / Alcantara
  const leatherGrain = lutFbm(positionLocal.mul(36.0), 2).mul(0.5).add(0.5);
  const interiorLeather = new MeshStandardNodeMaterial();
  interiorLeather.name = 'hypercar12r/interior-leather';
  interiorLeather.colorNode = mix(color('#121318'), color('#22242c'), leatherGrain);
  interiorLeather.roughnessNode = mix(float(0.56), float(0.82), leatherGrain);
  interiorLeather.metalness = 0.02;
  interiorLeather.normalNode = bumpNormal(leatherGrain.sub(0.5).mul(0.00055).mul(aaFactor(90)));

  const interiorAccent = new MeshStandardNodeMaterial();
  interiorAccent.name = 'hypercar12r/interior-accent';
  interiorAccent.colorNode = mix(color('#5e0d12'), color('#8e151d'), leatherGrain);
  interiorAccent.roughnessNode = mix(float(0.52), float(0.76), leatherGrain);
  interiorAccent.metalness = 0.03;
  interiorAccent.normalNode = bumpNormal(leatherGrain.sub(0.5).mul(0.00045).mul(aaFactor(90)));

  const interiorCarpet = new MeshStandardNodeMaterial();
  interiorCarpet.name = 'hypercar12r/interior-carpet';
  interiorCarpet.colorNode = mix(color('#0d0e12'), color('#181a20'), leatherGrain);
  interiorCarpet.roughnessNode = mix(float(0.82), float(0.95), leatherGrain);
  interiorCarpet.metalness = 0.0;

  // 1K. Chrome / Exhaust / Badges / Dark Intake Grilles
  const chrome = new MeshStandardNodeMaterial();
  chrome.name = 'hypercar12r/polished-chrome';
  chrome.color = new THREE.Color('#dfe6ee');
  chrome.roughness = 0.09;
  chrome.metalness = 0.98;
  chrome.envMapIntensity = 2.1;

  const darkTrim = new MeshStandardNodeMaterial();
  darkTrim.name = 'hypercar12r/satin-dark-trim';
  const trimNoise = lutNoise(positionLocal.mul(45.0)).mul(0.5).add(0.5);
  darkTrim.colorNode = mix(color('#0e1015'), color('#1a1d24'), trimNoise);
  darkTrim.roughnessNode = mix(float(0.38), float(0.58), trimNoise);
  darkTrim.metalness = 0.14;

  const badgeYellow = new MeshPhysicalNodeMaterial();
  badgeYellow.name = 'hypercar12r/ferrari-yellow-badge';
  badgeYellow.color = new THREE.Color('#f7c600');
  badgeYellow.roughness = 0.18;
  badgeYellow.metalness = 0.25;
  badgeYellow.clearcoat = 1.0;
  badgeYellow.clearcoatRoughness = 0.05;

  // =========================================================================
  // 2. RACE CIRCUIT & LOOKDEV GARAGE MATERIALS (Q1 VolumeNoiseLUT + Reflector)
  // =========================================================================

  // 2A. Wet Grand Prix Racing Asphalt with Continuous Racing Line, Grid Lines & DirtyPlanarReflector
  const buildAsphaltMaterial = (isPitApron: boolean): MeshPhysicalNodeMaterial => {
    const P = positionWorld;
    const roadUv = uv(); // u in [0, 1] across track width, v = arc-length in metres

    // Crisp fine-grain mineral asphalt texture (NO polka-dot Worley dimples!)
    const microTex = texture(concreteMicroTex, vec2(P.x, P.z).mul(0.65));
    const grainH = microTex.r;
    const grainSpeck = microTex.b;
    const fine = lutFbm(P.mul(12.0), 2).mul(0.5).add(0.5);
    const macro = lutFbm(vec3(P.x.mul(0.09), float(0), P.z.mul(0.09)), 3).mul(0.5).add(0.5);

    // Organic rain-slick puddle basins & damp film driven by uRoadWetness
    const puddleNoise = lutFbm(vec3(P.x.mul(0.15), float(0.3), P.z.mul(0.11)), 3).mul(0.5).add(0.5);
    const puddleMask = smoothstep(0.46, 0.66, puddleNoise).mul(uRoadWetness);

    // Racing line rubber groove + crisp white track-edge stripes (for track ribbon)
    let asphaltCol = uRoadTint.mul(macro.mul(0.24).add(0.88)).mul(grainSpeck.mul(0.22).add(0.86));

    if (!isPitApron) {
      // Dark vulcanized rubber racing line near track center/apexes
      const distCenter = abs(roadUv.x.sub(0.5));
      const rubberGroove = float(1).sub(smoothstep(0.06, 0.28, distCenter));
      asphaltCol = mix(asphaltCol, asphaltCol.mul(0.62), rubberGroove.mul(0.72));

      // Crisp painted white track-limit edge lines at u = 0.045 and u = 0.955
      const leftLine = float(1).sub(smoothstep(0.008, 0.015, abs(roadUv.x.sub(0.045))));
      const rightLine = float(1).sub(smoothstep(0.008, 0.015, abs(roadUv.x.sub(0.955))));
      const edgeLines = saturate(leftLine.add(rightLine));

      // Start/finish line & pole-position painted box near world Z in [-10, +4] on hero straight
      const onHeroStraight = float(1).sub(smoothstep(6.2, 7.2, abs(P.x)));
      const sfBand = float(1).sub(smoothstep(0.52, 0.68, abs(P.z.add(4.2)))).mul(onHeroStraight);
      const checker = smoothstep(
        0.0,
        0.08,
        lutNoise(vec3(P.x.mul(1.8), float(0), P.z.mul(1.8))),
      );
      const sfWhite = sfBand.mul(mix(float(0.22), float(0.88), checker));

      // Pole-position bracket just ahead of front bumper (Z ≈ -2.6)
      const poleBar = float(1).sub(smoothstep(0.12, 0.18, abs(P.z.add(2.75))))
        .mul(float(1).sub(smoothstep(1.15, 1.32, abs(P.x))));

      const paintMask = saturate(edgeLines.mul(0.82).add(sfWhite.mul(0.65)).add(poleBar.mul(0.82)));
      asphaltCol = mix(asphaltCol, color('#c8d0dc'), paintMask);
    } else {
      // Pit-bay concrete/asphalt expansion grid lines
      const gx = abs(P.x.mul(0.25).fract().sub(0.5));
      const gz = abs(P.z.mul(0.25).fract().sub(0.5));
      const seam = saturate(
        float(1).sub(smoothstep(0.008, 0.018, gx)).add(float(1).sub(smoothstep(0.008, 0.018, gz))),
      );
      asphaltCol = asphaltCol.mul(float(1).sub(seam.mul(0.32)));
    }

    // Porosity darkening when wet
    asphaltCol = asphaltCol.mul(mix(float(1.0), float(0.42), uRoadWetness.mul(0.75).add(puddleMask.mul(0.25))));

    // Roughness: dry rough asphalt (0.68-0.88) -> damp sheen (0.18-0.36) -> puddle mirror (0.03-0.08)
    const dryRough = mix(float(0.68), float(0.90), microTex.a);
    const dampRough = mix(float(0.18), float(0.38), microTex.a);
    const pudRough = mix(float(0.025), float(0.075), fine);
    const rough = mix(mix(dryRough, dampRough, uRoadWetness), pudRough, puddleMask);

    // Single-height fine mineral aggregate bump (silky flat inside water puddles!)
    const ripple = lutNoise(vec3(P.x.mul(2.8), float(0), P.z.mul(2.8)));
    const height = grainH.sub(0.5).mul(0.0022).add(fine.sub(0.5).mul(0.0008)).mul(float(1).sub(puddleMask.mul(0.95)));

    const mat = new MeshPhysicalNodeMaterial();
    mat.name = isPitApron ? 'hypercar12r/pit-bay-apron' : 'hypercar12r/wet-racing-asphalt';
    mat.colorNode = asphaltCol;
    mat.roughnessNode = rough;
    mat.metalness = 0.02;
    mat.normalNode = bumpNormal(height);
    mat.clearcoatNode = clamp(uRoadWetness.mul(0.40).add(puddleMask.mul(0.60)), 0, 1);
    mat.clearcoatRoughnessNode = mix(float(0.28), float(0.025), puddleMask);
    mat.envMapIntensity = 1.15;

    // Wire Q1 DirtyPlanarReflector cleanly (3-tap fast wet streak, capped below bloom threshold so tarmac NEVER washes out!)
    if (opts.reflectionSource) {
      const src = opts.reflectionSource;
      const fres = schlickFresnel(0.04);
      const reflWeight = clamp(
        puddleMask.mul(0.62).add(uRoadWetness.mul(0.22)),
        0,
        0.64,
      ).mul(fres.mul(0.75).add(0.25)).mul(src.strength);

      const distort = vec2(ripple.mul(0.0018), grainH.sub(0.5).mul(0.0022)).mul(float(1).sub(puddleMask.mul(0.78)));
      const baseUv = clamp(vec2(float(1).sub(screenUV.x), screenUV.y).add(distort), 0.002, 0.998);
      const spreadY = float(src.spread).mul(float(1).sub(puddleMask.mul(0.80)));

      const cMid = texture(src.texture, baseUv).rgb;
      const cUp = texture(src.texture, clamp(baseUv.add(vec2(0, spreadY)), 0.002, 0.998)).rgb;
      const cDn = texture(src.texture, clamp(baseUv.sub(vec2(0, spreadY)), 0.002, 0.998)).rgb;
      const reflRgb = clamp(cMid.mul(0.52).add(cUp.mul(0.24)).add(cDn.mul(0.24)), 0.0, 1.15);

      mat.emissiveNode = reflRgb.mul(reflWeight);
      mat.userData.reflective = true;
    }

    return mat;
  };

  const asphalt = buildAsphaltMaterial(false);
  const pitApron = buildAsphaltMaterial(true);

  // 2B. Serrated Apex Kerbs (Red & White Motorsport Paint)
  const makeKerbMat = (hex: string, name: string): MeshStandardNodeMaterial => {
    const P = positionWorld;
    const grit = lutFbm(P.mul(8.5), 2).mul(0.5).add(0.5);
    const wear = lutFbm(P.mul(1.6), 2).mul(0.5).add(0.5);
    const mat = new MeshStandardNodeMaterial();
    mat.name = name;
    mat.colorNode = mix(color(hex), color('#282b30'), smoothstep(0.66, 0.88, wear).mul(0.45))
      .mul(grit.mul(0.18).add(0.91))
      .mul(contactOccNode().mul(0.32).add(0.68));
    mat.roughnessNode = mix(float(0.42), float(0.76), grit).mul(mix(float(1.0), float(0.65), uRoadWetness));
    mat.metalness = 0.02;
    mat.normalNode = bumpNormal(grit.sub(0.5).mul(0.004).mul(aaFactor(16)));
    return mat;
  };
  const kerbRed = makeKerbMat('#cc1f26', 'hypercar12r/kerb-red');
  const kerbWhite = makeKerbMat('#dde3eb', 'hypercar12r/kerb-white');

  // 2C. Concrete SAFER Barriers & Tunnel Arch Concrete
  const makeConcreteMat = (baseHex: string, name: string, scuffStrength: number): MeshStandardNodeMaterial => {
    const P = positionWorld;
    const macro = lutFbm(P.mul(0.35), 3).mul(0.5).add(0.5);
    const micro = lutFbm(P.mul(11.0), 2).mul(0.5).add(0.5);
    const tireScuff = smoothstep(0.55, 0.82, lutFbm(vec3(P.x.mul(0.6), P.y.mul(3.2), P.z.mul(0.6)), 2).mul(0.5).add(0.5))
      .mul(float(1).sub(smoothstep(0.35, 0.85, P.y)))
      .mul(scuffStrength);
    const mat = new MeshStandardNodeMaterial();
    mat.name = name;
    mat.colorNode = mix(color(baseHex).mul(macro.mul(0.24).add(0.88)), color('#191c22'), tireScuff)
      .mul(contactOccNode().mul(0.38).add(0.62));
    mat.roughnessNode = mix(float(0.68), float(0.92), micro);
    mat.metalness = 0.02;
    mat.normalNode = bumpNormal(micro.sub(0.5).mul(0.005).mul(aaFactor(18)));
    return mat;
  };
  const saferBarrier = makeConcreteMat('#6e7580', 'hypercar12r/safer-concrete-barrier', 0.48);
  const tunnelConcrete = makeConcreteMat('#4c535f', 'hypercar12r/tunnel-rib-concrete', 0.25);

  // 2D. Structural Steel (Catch Fence, Gantry Trusses, Garage Beams)
  const metalNoise = lutFbm(positionWorld.mul(4.5), 2).mul(0.5).add(0.5);
  const catchFenceMetal = new MeshStandardNodeMaterial();
  catchFenceMetal.name = 'hypercar12r/galvanized-fence-steel';
  catchFenceMetal.colorNode = mix(color('#525b68'), color('#7f8998'), metalNoise);
  catchFenceMetal.roughnessNode = mix(float(0.34), float(0.54), metalNoise);
  catchFenceMetal.metalness = 0.86;

  const gantryFrame = new MeshStandardNodeMaterial();
  gantryFrame.name = 'hypercar12r/gantry-structural-steel';
  gantryFrame.colorNode = mix(color('#181d26'), color('#2c3342'), metalNoise);
  gantryFrame.roughnessNode = mix(float(0.28), float(0.48), metalNoise);
  gantryFrame.metalness = 0.82;

  // 2E. Glowing LED Gantry Light Bars (Cyan, Amber, Start Red) & Pit Garage Softboxes
  const makeLedMat = (hex: string, baseIntensity: number, name: string, dayMin = 0.04): MeshStandardNodeMaterial => {
    const mat = new MeshStandardNodeMaterial();
    mat.name = name;
    mat.color = new THREE.Color(hex);
    mat.roughness = 0.22;
    mat.metalness = 0.05;
    mat.emissiveNode = color(hex).mul(float(baseIntensity).mul(mix(float(dayMin), float(1.0), uNightLights)));
    return mat;
  };
  const gantryLedCyan = makeLedMat('#18e4ff', 3.4, 'hypercar12r/gantry-led-cyan', 0.03);
  const gantryLedAmber = makeLedMat('#ff9824', 3.2, 'hypercar12r/gantry-led-amber', 0.03);
  const gantryLedRed = makeLedMat('#ff1f3d', 4.2, 'hypercar12r/gantry-led-red', 0.12);
  const garageSoftbox = makeLedMat('#dceeff', 1.65, 'hypercar12r/garage-led-softbox', 0.05);

  // 2F. Pit-Lane LookDev Garage Curtain Glass
  const garageGlass = new MeshPhysicalNodeMaterial();
  garageGlass.name = 'hypercar12r/pit-garage-glass';
  garageGlass.color = new THREE.Color('#132436');
  garageGlass.roughness = 0.06;
  garageGlass.metalness = 0.15;
  garageGlass.clearcoat = 1.0;
  garageGlass.transparent = true;
  garageGlass.opacity = 0.42;
  garageGlass.depthWrite = false;
  garageGlass.envMapIntensity = 2.0;

  // 2G. Infield Run-Off Turf / Gravel
  const turfP = positionWorld;
  const turfMacro = lutFbm(vec3(turfP.x.mul(0.06), float(0), turfP.z.mul(0.06)), 3).mul(0.5).add(0.5);
  const turfMicro = lutFbm(turfP.mul(4.0), 2).mul(0.5).add(0.5);
  const infieldTurf = new MeshStandardNodeMaterial();
  infieldTurf.name = 'hypercar12r/circuit-infield-turf';
  infieldTurf.colorNode = uTurfTint.mul(turfMacro.mul(0.55).add(turfMicro.mul(0.25)).add(0.62));
  infieldTurf.roughnessNode = mix(float(0.76), float(0.95), turfMicro);
  infieldTurf.metalness = 0.0;
  infieldTurf.normalNode = bumpNormal(turfMicro.sub(0.5).mul(0.008).mul(aaFactor(10)));

  // 2H. Distant Coastal Night Skyline Towers & Illuminated Windows
  const skyP = positionWorld;
  const towerGrad = smoothstep(0.0, 52.0, skyP.y);
  const skylineTower = new MeshStandardNodeMaterial();
  skylineTower.name = 'hypercar12r/skyline-tower-facade';
  skylineTower.colorNode = uSkylineTint.mul(towerGrad.mul(0.55).add(0.72));
  skylineTower.roughness = 0.42;
  skylineTower.metalness = 0.55;

  const winGridY = smoothstep(0.24, 0.34, abs(skyP.y.mul(0.36).fract().sub(0.5)));
  const winGridX = smoothstep(0.20, 0.30, abs(skyP.x.add(skyP.z).mul(0.32).fract().sub(0.5)));
  const winOn = smoothstep(0.42, 0.68, lutNoise(vec3(skyP.x.mul(0.22), skyP.y.mul(0.28), skyP.z.mul(0.22))).mul(0.5).add(0.5));
  const winMask = float(1).sub(winGridY).mul(float(1).sub(winGridX)).mul(winOn);

  const skylineWindowsCyan = new MeshStandardNodeMaterial();
  skylineWindowsCyan.name = 'hypercar12r/skyline-windows-cyan';
  skylineWindowsCyan.colorNode = mix(uSkylineTint.mul(1.25), color('#15293e'), uNightLights);
  skylineWindowsCyan.roughness = 0.22;
  skylineWindowsCyan.metalness = 0.68;
  skylineWindowsCyan.emissiveNode = color('#2cd8ff').mul(winMask).mul(uNightLights.mul(2.1));

  const skylineWindowsAmber = new MeshStandardNodeMaterial();
  skylineWindowsAmber.name = 'hypercar12r/skyline-windows-amber';
  skylineWindowsAmber.colorNode = mix(uSkylineTint.mul(1.18), color('#241c18'), uNightLights);
  skylineWindowsAmber.roughness = 0.22;
  skylineWindowsAmber.metalness = 0.68;
  skylineWindowsAmber.emissiveNode = color('#ffb24c').mul(winMask).mul(uNightLights.mul(1.9));

  // 2I. Pit-Lane Tire Barrier Stacks
  const tireStack = new MeshStandardNodeMaterial();
  tireStack.name = 'hypercar12r/barrier-tire-stack';
  const stackN = lutNoise(positionWorld.mul(12.0)).mul(0.5).add(0.5);
  tireStack.colorNode = mix(color('#121318'), color('#242730'), stackN);
  tireStack.roughnessNode = mix(float(0.65), float(0.88), stackN);
  tireStack.metalness = 0.02;

  const carSlots: CarMaterialSlots = {
    bodyPaint,
    carbonTrim,
    glass,
    rim,
    brakeRotor,
    brakeCaliper,
    tire,
    headlight,
    taillight,
    interiorLeather,
    chrome,
    darkTrim,
    badgeYellow,
    interiorAccent,
    interiorCarpet,
  };

  // Expose subtle normalWorld reference check (keeps imports clean)
  void normalWorld;

  return {
    carSlots,
    paintUniforms: flakeOp.uniforms,
    tireWetness: tireOp.wetnessUniform,
    brakeRotorTemp: rotorOp.brakeTempUniform,
    brakeFlare: uBrakeFlare,
    headlightGlow: uHeadlightGlow,
    roadWetness: uRoadWetness,
    nightLightsIntensity: uNightLights,
    roadTint: uRoadTint,
    turfTint: uTurfTint,
    skylineTint: uSkylineTint,
    track: {
      asphalt,
      pitApron,
      kerbRed,
      kerbWhite,
      saferBarrier,
      catchFenceMetal,
      gantryFrame,
      gantryLedCyan,
      gantryLedAmber,
      gantryLedRed,
      tunnelConcrete,
      garageGlass,
      garageSoftbox,
      infieldTurf,
      skylineTower,
      skylineWindowsCyan,
      skylineWindowsAmber,
      tireStack,
    },
  };
}
