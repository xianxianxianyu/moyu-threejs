import * as THREE from 'three';
import { MeshPhysicalNodeMaterial, MeshStandardNodeMaterial } from 'three/webgpu';
import { color, float, mix, positionLocal, vec3 } from 'three/tsl';
import { aaFactor, bumpNormal, lutFbm, lutNoise, type VehicleLightsTelemetry } from '@/runtime';
import {
  anisotropicBrakeRotor,
  applyHeadlightOpticsToCar,
  automotiveMetallicFlake,
  carbonFiberWeave,
  createAutomotiveGlassMaterial,
  createHeadlightOpticsPack,
  rubberTreadWear,
  type AutomotiveMetallicFlakeUniforms,
  type HeadlightOpticsPack,
  type PaintSwatchId,
} from '@/styles/photoreal-cinematic/ops';
import type { CarMaterialSlots, StandardCarRig } from '@/assets/hypercar12r/carContract';

export interface PhotorealCarMaterials {
  readonly slots: CarMaterialSlots;
  readonly paintUniforms: AutomotiveMetallicFlakeUniforms;
  readonly opticsPack: HeadlightOpticsPack;
  readonly tireWetness: { value: number };
  readonly brakeTempUniform: { value: number };
  readonly bodyPaint: MeshPhysicalNodeMaterial;
  readonly glass: MeshPhysicalNodeMaterial;
  /** Apply all slots + separated headlight/DRL/taillight/brake optics cleanly onto the Ferrari rig. */
  bindToCar(car: StandardCarRig): void;
  /** Tune car surface response for Studio vs Sunset Coastal Highway. */
  setEnvironmentTuning(env: 'studio' | 'sunset'): void;
  /** Set normalized brake rotor thermal glow (`0..1`, maps `60°C..900°C`). */
  setBrakeTemp(norm01: number): void;
  /** Drive DRL, Low Beam, Brake Flare, Hazard & L/R Turn Signals from `VehicleTelemetry.lights`. */
  updateLights(lights: Readonly<VehicleLightsTelemetry>): void;
}

/**
 * Photorealistic GT7 Scapes / Forza Horizon 5 automotive material pack composed strictly from
 * Q1 (`@/runtime`) and upgraded Q3 (`@/styles/photoreal-cinematic/ops`) pure operators.
 */
export function createPhotorealCarMaterials(initialSwatch: PaintSwatchId = 'rossoCorsa'): PhotorealCarMaterials {
  // 1. Dual-Normal Metallic Flake + Factory Clearcoat Orange-Peel + Lower-Body Rocker AO
  const flakeOp = automotiveMetallicFlake({
    swatch: initialSwatch,
    flakeScale: 8.2,
    orangePeelAmp: 0.00013,
    wetness: 0.0,
    rockerAoStrength: 0.48,
    rockerAoHeight: 0.36,
  });
  const bodyPaint = new MeshPhysicalNodeMaterial();
  bodyPaint.name = 'photoreal014/ferrari-dual-normal-paint';
  bodyPaint.colorNode = flakeOp.albedo;
  bodyPaint.roughnessNode = flakeOp.roughness;
  bodyPaint.metalnessNode = flakeOp.metalness;
  bodyPaint.normalNode = flakeOp.baseNormal;
  bodyPaint.clearcoat = flakeOp.clearcoat;
  bodyPaint.clearcoatRoughnessNode = flakeOp.clearcoatRoughness;
  bodyPaint.clearcoatNormalNode = flakeOp.clearcoatNormal;
  bodyPaint.specularIntensityNode = flakeOp.specularIntensity;
  bodyPaint.specularColorNode = flakeOp.specularColor;
  bodyPaint.envMapIntensity = 1.45;

  // 2. 2x2 Twill Carbon Fiber Trim under Clearcoat Resin
  const carbonOp = carbonFiberWeave({
    weaveScale: 14.0,
    darkHex: '#0d0f13',
    sheenHex: '#353c47',
    clearcoat: 0.96,
    clearcoatRoughness: 0.055,
  });
  const carbonTrim = new MeshPhysicalNodeMaterial();
  carbonTrim.name = 'photoreal014/carbon-fiber-twill';
  carbonTrim.colorNode = carbonOp.albedo;
  carbonTrim.roughnessNode = carbonOp.roughness;
  carbonTrim.metalnessNode = carbonOp.metalness;
  carbonTrim.normalNode = carbonOp.normal;
  carbonTrim.clearcoat = carbonOp.clearcoat;
  carbonTrim.clearcoatRoughnessNode = carbonOp.clearcoatRoughness;
  carbonTrim.envMapIntensity = 1.35;

  // 3. True Schlick Fresnel Automotive Laminated Glass + Ceramic Frit Edge Band
  const glass = createAutomotiveGlassMaterial({
    tintHex: '#0c1218',
    grazingHex: '#1b2630',
    f0: 0.045,
    minOpacity: 0.25,
    maxOpacity: 0.90,
    roughness: 0.022,
    fritStrength: 0.65,
    envMapIntensity: 2.15,
  });

  // 4. Multi-Layered Headlight Polycarbonate Lens, Focused HDR DRL & Deep Ruby Taillights
  const opticsPack = createHeadlightOpticsPack({
    lightsOn: true,
    drlIntensity: 3.4,
    projectorGlow: 1.15,
    taillightIntensity: 2.35,
    envMapIntensity: 2.25,
  });

  // 5. Rich Dark Vulcanized Charcoal Tire Rubber (NEVER shiny light-grey plastic!)
  const tireOp = rubberTreadWear({
    cylindrical: true,
    wetness: 0.06,
    wearStrength: 0.30,
  });
  const tire = new MeshStandardNodeMaterial();
  tire.name = 'photoreal014/vulcanized-tire-rubber';
  tire.colorNode = tireOp.albedo;
  tire.roughnessNode = tireOp.roughness;
  tire.metalnessNode = tireOp.metalness;
  tire.normalNode = tireOp.normal;
  tire.envMapIntensity = 0.85;

  // 6. Cross-Drilled Brushed Carbon-Ceramic / Cast-Iron Brake Rotor
  const rotorOp = anisotropicBrakeRotor({
    rotorRadius: 0.206,
    plane: 'yz',
    heatTemperStrength: 0.38,
    steelHex: '#bfc7d1',
    hatHex: '#9d8858',
  });
  const brakeRotor = new MeshStandardNodeMaterial();
  brakeRotor.name = 'photoreal014/drilled-brake-rotor';
  brakeRotor.colorNode = rotorOp.albedo;
  brakeRotor.roughnessNode = rotorOp.roughness;
  brakeRotor.metalnessNode = rotorOp.metalness;
  brakeRotor.normalNode = rotorOp.normal;
  brakeRotor.emissiveNode = rotorOp.emissive;
  brakeRotor.envMapIntensity = 2.0;

  // 7. Sculpted Giallo Modena Ceramic Brembo Caliper
  const calMicro = lutNoise(positionLocal.mul(72.0)).mul(0.5).add(0.5);
  const brakeCaliper = new MeshPhysicalNodeMaterial();
  brakeCaliper.name = 'photoreal014/brembo-caliper-giallo';
  brakeCaliper.colorNode = mix(color('#c98e00'), color('#f5c418'), calMicro.mul(0.3).add(0.7));
  brakeCaliper.roughnessNode = mix(float(0.18), float(0.28), calMicro);
  brakeCaliper.metalness = 0.22;
  brakeCaliper.clearcoat = 1.0;
  brakeCaliper.clearcoatRoughness = 0.05;
  brakeCaliper.normalNode = bumpNormal(calMicro.sub(0.5).mul(0.00022));
  brakeCaliper.envMapIntensity = 1.35;

  // 8. Forged Machined Satin-Silver Alloy Rim (crisp HDRI reflections without mirror chrome look)
  const rimBrush = lutNoise(vec3(positionLocal.y.mul(90), positionLocal.z.mul(90), positionLocal.x.mul(22)))
    .mul(0.5)
    .add(0.5);
  const rim = new MeshPhysicalNodeMaterial();
  rim.name = 'photoreal014/forged-alloy-rim';
  rim.colorNode = mix(color('#949ca8'), color('#cfd6e0'), rimBrush.mul(0.45).add(0.55));
  rim.roughnessNode = mix(float(0.17), float(0.29), rimBrush);
  rim.metalness = 0.94;
  rim.clearcoat = 0.45;
  rim.clearcoatRoughness = 0.075;
  rim.normalNode = bumpNormal(rimBrush.sub(0.5).mul(0.00018).mul(aaFactor(150)));
  rim.envMapIntensity = 1.55;

  // 9. Hand-Stitched Nero Leather, Rosso Accent Piping & Velour Carpet
  const leatherGrain = lutFbm(positionLocal.mul(42.0), 2).mul(0.5).add(0.5);
  const interiorLeather = new MeshStandardNodeMaterial();
  interiorLeather.name = 'photoreal014/interior-nero-leather';
  interiorLeather.colorNode = mix(color('#0d0e12'), color('#1b1d23'), leatherGrain);
  interiorLeather.roughnessNode = mix(float(0.62), float(0.84), leatherGrain);
  interiorLeather.metalness = 0.01;
  interiorLeather.normalNode = bumpNormal(leatherGrain.sub(0.5).mul(0.00055).mul(aaFactor(95)));
  interiorLeather.envMapIntensity = 0.75;

  const interiorAccent = new MeshStandardNodeMaterial();
  interiorAccent.name = 'photoreal014/interior-rosso-stitch';
  interiorAccent.colorNode = mix(color('#4e090d'), color('#781118'), leatherGrain);
  interiorAccent.roughnessNode = mix(float(0.58), float(0.78), leatherGrain);
  interiorAccent.metalness = 0.02;
  interiorAccent.normalNode = bumpNormal(leatherGrain.sub(0.5).mul(0.00045).mul(aaFactor(95)));
  interiorAccent.envMapIntensity = 0.8;

  const interiorCarpet = new MeshStandardNodeMaterial();
  interiorCarpet.name = 'photoreal014/interior-carpet';
  interiorCarpet.colorNode = mix(color('#090a0d'), color('#14161b'), leatherGrain);
  interiorCarpet.roughnessNode = mix(float(0.86), float(0.96), leatherGrain);
  interiorCarpet.metalness = 0.0;
  interiorCarpet.envMapIntensity = 0.55;

  // 10. Exhaust Chrome, Matte Intake Grilles & Scuderia Badge
  const chrome = new MeshStandardNodeMaterial();
  chrome.name = 'photoreal014/polished-chrome-exhaust';
  chrome.color = new THREE.Color('#dfe5ee');
  chrome.roughness = 0.09;
  chrome.metalness = 0.98;
  chrome.envMapIntensity = 1.65;

  const darkTrim = new MeshStandardNodeMaterial();
  darkTrim.name = 'photoreal014/anodized-intake-trim';
  darkTrim.colorNode = mix(color('#0b0c0f'), color('#181a20'), calMicro);
  darkTrim.roughnessNode = mix(float(0.46), float(0.68), calMicro);
  darkTrim.metalness = 0.16;
  darkTrim.envMapIntensity = 0.9;

  const badgeYellow = new MeshPhysicalNodeMaterial();
  badgeYellow.name = 'photoreal014/scuderia-badge-yellow';
  badgeYellow.color = new THREE.Color('#e8b208');
  badgeYellow.roughness = 0.18;
  badgeYellow.metalness = 0.25;
  badgeYellow.clearcoat = 1.0;
  badgeYellow.clearcoatRoughness = 0.04;
  badgeYellow.envMapIntensity = 1.4;

  // 11. Ferrari F136 Signature Crinkle-Red Powder-Coat Valve Covers & Intake Plenums (#B51616)
  const crinkleCoarse = lutNoise(positionLocal.mul(135.0)).mul(0.5).add(0.5);
  const crinkleFine = lutNoise(positionLocal.mul(290.0)).mul(0.5).add(0.5);
  const crinkleMix = crinkleCoarse.mul(0.55).add(crinkleFine.mul(0.45));
  const engineRed = new MeshPhysicalNodeMaterial();
  engineRed.name = 'photoreal014/ferrari-f136-crinkle-red';
  engineRed.colorNode = mix(color('#8e0d0e'), color('#c71b1c'), crinkleMix.mul(0.65).add(0.35));
  engineRed.roughnessNode = mix(float(0.34), float(0.56), crinkleMix);
  engineRed.metalness = 0.16;
  engineRed.clearcoat = 0.28;
  engineRed.clearcoatRoughness = 0.34;
  engineRed.normalNode = bumpNormal(crinkleMix.sub(0.5).mul(0.0014).mul(aaFactor(160)));
  engineRed.envMapIntensity = 1.32;

  // 12. Brushed Cast-Aluminum & CNC-Machined Alloy (Intake Runners, Strut Braces, Double-Wishbone A-Arms)
  const alloyCast = lutFbm(positionLocal.mul(65.0), 2).mul(0.5).add(0.5);
  const alloyBrush = lutNoise(vec3(positionLocal.x.mul(180), positionLocal.y.mul(36), positionLocal.z.mul(180)))
    .mul(0.5)
    .add(0.5);
  const engineAlloy = new MeshStandardNodeMaterial();
  engineAlloy.name = 'photoreal014/machined-engine-alloy';
  engineAlloy.colorNode = mix(color('#8c949f'), color('#d6dde6'), alloyCast.mul(0.5).add(alloyBrush.mul(0.5)));
  engineAlloy.roughnessNode = mix(float(0.20), float(0.38), alloyBrush);
  engineAlloy.metalness = 0.94;
  engineAlloy.normalNode = bumpNormal(alloyBrush.sub(0.5).mul(0.00038).mul(aaFactor(150)));
  engineAlloy.envMapIntensity = 1.65;

  const slots: CarMaterialSlots = {
    bodyPaint,
    carbonTrim,
    glass,
    rim,
    brakeRotor,
    brakeCaliper,
    tire,
    headlight: opticsPack.lensMaterial,
    taillight: opticsPack.taillightMaterial,
    interiorLeather,
    chrome,
    darkTrim,
    badgeYellow,
    interiorAccent,
    interiorCarpet,
    engineRed,
    engineAlloy,
  };

  return {
    slots,
    paintUniforms: flakeOp.uniforms,
    opticsPack,
    tireWetness: tireOp.wetnessUniform,
    brakeTempUniform: rotorOp.uBrakeTemp,
    bodyPaint,
    glass,
    bindToCar(car: StandardCarRig) {
      car.applyMaterialPack(slots);
      applyHeadlightOpticsToCar(car.slotMeshes, opticsPack);
    },
    setEnvironmentTuning(env: 'studio' | 'sunset') {
      if (env === 'studio') {
        tireOp.wetnessUniform.value = 0.04;
        bodyPaint.envMapIntensity = 1.48;
        glass.envMapIntensity = 2.45;
        rim.envMapIntensity = 1.42;
        opticsPack.setIntensities({ drl: 5.2, projector: 1.55, taillight: 1.15, brake: 7.6 });
      } else {
        tireOp.wetnessUniform.value = 0.14;
        bodyPaint.envMapIntensity = 1.28;
        glass.envMapIntensity = 2.25;
        rim.envMapIntensity = 1.38;
        opticsPack.setIntensities({ drl: 6.4, projector: 1.85, taillight: 1.55, brake: 9.4 });
      }
    },
    setBrakeTemp: rotorOp.setBrakeTemp,
    updateLights: opticsPack.updateLights,
  };
}
