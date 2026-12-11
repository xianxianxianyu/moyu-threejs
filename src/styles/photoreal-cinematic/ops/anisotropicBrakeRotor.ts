import * as THREE from 'three';
import type { Node } from 'three/webgpu';
import {
  clamp,
  float,
  length,
  mix,
  positionLocal,
  smoothstep,
  texture,
  uniform,
  vec2,
  vec3,
} from 'three/tsl';
import { aaFactor, bumpNormal, lutNoise } from '@/runtime';

type F = Node<'float'>;
type V3 = Node<'vec3'>;

export interface BrakeRotorTextureBundle {
  /**
   * 512x512 Polar/Disc RGBA8 Brushed-Steel Cross-Drilled Brake Rotor Map (centered at UV 0.5, 0.5):
   * - R: concentric lathe/pad-wear radial scoring height + recessed cross-drilled vent holes
   * - G: drilled ventilation hole mask (0 = dark recessed vent bore, 1 = solid steel disc face)
   * - B: brushed radial roughness contrast (polished pad track vs raw inner hat & outer lip)
   * - A: thermal tempering / anodized center hat mask (0..0.45 = gold anodized bell hat, 0.45..1 = swept steel)
   */
  readonly rotorTex: THREE.DataTexture;
  readonly bakeMs: number;
  readonly size: number;
}

const TEX_SIZE = 512;

function hash1(n: number): number {
  let h = Math.imul(n | 0, 1597334677);
  h = Math.imul(h ^ (h >>> 15), 2246822519);
  return ((h ^ (h >>> 13)) >>> 0) / 4294967296;
}

function clampByte(v: number): number {
  return v <= 0 ? 0 : v >= 1 ? 255 : Math.round(v * 255);
}

let cachedRotorBundle: BrakeRotorTextureBundle | null = null;

/**
 * Startup-baked 512x512 Cross-Drilled Brushed Steel Brake Rotor `DataTexture`
 * (modeled directly on Gate 0 ref `ref-03-ferrari-brake-macro.jpg`).
 */
export function getBrakeRotorTextures(): BrakeRotorTextureBundle {
  if (cachedRotorBundle) return cachedRotorBundle;
  const t0 = performance.now();

  const data = new Uint8Array(TEX_SIZE * TEX_SIZE * 4);
  const invHalf = 2 / TEX_SIZE;

  // Precompute 18 radial sweeps of 4 curved cross-drilled vent holes (classic Ferrari CCM/Brembo drill pattern)
  const spokes = 18;
  const drillRings = [0.56, 0.67, 0.78, 0.89];
  const holeRadius = 0.026;

  for (let y = 0; y < TEX_SIZE; y++) {
    const dy = (y + 0.5) * invHalf - 1.0; // [-1, 1]
    const rowOff = y * TEX_SIZE;

    for (let x = 0; x < TEX_SIZE; x++) {
      const dx = (x + 0.5) * invHalf - 1.0; // [-1, 1]
      const r = Math.hypot(dx, dy);
      const theta = Math.atan2(dy, dx); // [-PI, PI]
      const normTheta = (theta + Math.PI) / (Math.PI * 2); // [0, 1)

      // Center anodized aluminum bell hat (r < 0.46) with 10 stainless mounting bobbins at r = 0.43
      const hatMask = r < 0.465 ? 1.0 : 0.0;
      const sweptMask = r >= 0.49 && r <= 0.965 ? 1.0 : 0.0;

      // Concentric pad-wear scoring grooves (multi-frequency radial rings — never smooth!)
      const ringIdx1 = Math.floor(r * 190);
      const ringIdx2 = Math.floor(r * 420);
      const groove1 = 0.5 + 0.5 * Math.sin(r * 340.0 + hash1(ringIdx1) * 4.5);
      const groove2 = 0.5 + 0.5 * Math.sin(r * 760.0 + hash1(ringIdx2 + 99) * 6.0);
      const radialScratch = groove1 * 0.62 + groove2 * 0.38;

      // Subtle angular anisotropic sheen modulation
      const angularBrush = 0.5 + 0.5 * Math.sin(theta * 2.0) * Math.cos(theta * 2.0);

      // Cross-drilled vent holes along curved spiral arms
      let holeFactor = 1.0; // 1 = solid steel, 0 = drilled hole
      if (r > 0.50 && r < 0.95) {
        for (let ri = 0; ri < drillRings.length; ri++) {
          const hr = drillRings[ri];
          if (Math.abs(r - hr) > holeRadius * 1.8) continue;
          const twist = ri * 0.075; // curved Brembo sweep
          const sector = ((normTheta * spokes - twist * spokes) % 1 + 1) % 1;
          const angDist = Math.min(sector, 1.0 - sector) * ((Math.PI * 2) / spokes) * hr;
          const radDist = r - hr;
          const d = Math.hypot(angDist, radDist);
          if (d < holeRadius) {
            const chamfer = Math.max(0, Math.min(1, (d - holeRadius * 0.68) / (holeRadius * 0.32)));
            holeFactor = Math.min(holeFactor, chamfer * 0.25);
          }
        }
      }

      // Mounting bobbins on the anodized bell ring (10 bolts at r = 0.425)
      let bobbinBoost = 0.0;
      if (r > 0.38 && r < 0.47) {
        const bSec = (normTheta * 10.0) % 1.0;
        const bAng = Math.min(bSec, 1.0 - bSec) * ((Math.PI * 2) / 10.0) * 0.425;
        const bD = Math.hypot(bAng, r - 0.425);
        if (bD < 0.032) bobbinBoost = 1.0 - bD / 0.032;
      }

      // Height channel (R)
      const steelH = 0.58 + (radialScratch - 0.5) * 0.34;
      const hatH = 0.42 + bobbinBoost * 0.45 + (groove1 - 0.5) * 0.08;
      const height = hatMask > 0.5 ? hatH : steelH * holeFactor;

      // Roughness contrast (B): swept brake pad zone is shinier with fine groove variation
      const roughVal =
        hatMask > 0.5
          ? 0.46 - bobbinBoost * 0.24
          : 0.22 + (1.0 - radialScratch) * 0.26 + angularBrush * 0.08 + (1.0 - sweptMask) * 0.24 + (1.0 - holeFactor) * 0.45;

      // Zone / heat channel (A): < 0.4 = anodized hat, >= 0.5 = swept steel + heat halo near mid-radius
      const heatBand = Math.exp(-Math.pow((r - 0.72) / 0.16, 2));
      const zoneVal = hatMask > 0.5 ? 0.15 + bobbinBoost * 0.22 : 0.55 + heatBand * 0.42;

      const idx4 = (rowOff + x) * 4;
      data[idx4] = clampByte(height);
      data[idx4 + 1] = clampByte(holeFactor);
      data[idx4 + 2] = clampByte(roughVal);
      data[idx4 + 3] = clampByte(zoneVal);
    }
  }

  const rotorTex = new THREE.DataTexture(data, TEX_SIZE, TEX_SIZE, THREE.RGBAFormat, THREE.UnsignedByteType);
  rotorTex.name = 'photoreal-cinematic/anisotropic-brake-rotor-512';
  rotorTex.wrapS = THREE.ClampToEdgeWrapping;
  rotorTex.wrapT = THREE.ClampToEdgeWrapping;
  rotorTex.minFilter = THREE.LinearMipmapLinearFilter;
  rotorTex.magFilter = THREE.LinearFilter;
  rotorTex.generateMipmaps = true;
  rotorTex.anisotropy = 8;
  rotorTex.colorSpace = THREE.NoColorSpace;
  rotorTex.needsUpdate = true;

  cachedRotorBundle = {
    rotorTex,
    bakeMs: Math.round(performance.now() - t0),
    size: TEX_SIZE,
  };
  return cachedRotorBundle;
}

export interface AnisotropicBrakeRotorParams {
  /** Local position node on the disc (default `positionLocal`). */
  localPos?: V3;
  /** Physical rotor outer radius in metres (default `0.205` for Ferrari 458 discs). */
  rotorRadius?: number;
  /** Disc plane axes (`'yz'` for Ferrari GLB wheels; `'xy'` for LookDev plates/spheres). */
  plane?: 'yz' | 'xy';
  /** Thermal tempering tint strength in `[0, 1]` (amber/violet brake heat halo, default `0.45`). */
  heatTemperStrength?: number;
  /** Steel disc base hex (default `#9da4ad`). */
  steelHex?: string;
  /** Anodized inner aluminum bell hat hex (default `#b59a5b`). */
  hatHex?: string;
}

export interface AnisotropicBrakeRotorResult {
  albedo: V3;
  roughness: F;
  metalness: F;
  normal: V3;
  height: F;
  /** Live physical blackbody thermal emission driven by `uBrakeTemp` in `[0, 1]` (`60°C..900°C`). */
  emissive: V3;
  /** Mutable uniform in `[0, 1]` (`0..0.38` cold iron, `0.40..0.70` cherry-red, `0.72..1.0` incandescent orange-amber). */
  brakeTempUniform: { value: number };
  /** Alias matching the canonical Q3 thermal uniform handle (`uBrakeTemp`). */
  uBrakeTemp: { value: number };
  /** Clean zero-GC setter clamping normalized brake temperature to `[0, 1]`. */
  setBrakeTemp(norm01: number): void;
}

/**
 * Q3 Style Operator (`photoreal-cinematic`): Anisotropic Cross-Drilled Brake Rotor & Machined Disc.
 *
 * Maps startup-baked 512x512 concentric radial pad-wear grooves, curved Brembo cross-drilled vent
 * holes, gold-anodized center bell hat with mounting bobbins, and amber/violet brake heat tempering.
 */
export function anisotropicBrakeRotor(
  params: AnisotropicBrakeRotorParams = {},
): AnisotropicBrakeRotorResult {
  const P = params.localPos ?? positionLocal;
  const radius = params.rotorRadius ?? 0.205;
  const plane = params.plane ?? 'yz';
  const heatStrength = params.heatTemperStrength ?? 0.45;

  const { rotorTex } = getBrakeRotorTextures();

  const disc2d = plane === 'yz' ? vec2(P.y, P.z) : vec2(P.x, P.y);
  const discUv = clamp(disc2d.div(radius).mul(0.5).add(0.5), 0.002, 0.998);
  const sample = texture(rotorTex, discUv);

  const grooveH = sample.r;
  const holeMask = sample.g;
  const roughSample = sample.b;
  const zoneVal = sample.a;

  const steelC = new THREE.Color(params.steelHex ?? '#cfd6df');
  const hatC = new THREE.Color(params.hatHex ?? '#c9aa63');
  const amberHeat = new THREE.Color('#df9248');
  const violetHeat = new THREE.Color('#777ab8');
  const boreDark = vec3(0.012, 0.014, 0.018);

  const isSteel = smoothstep(0.42, 0.54, zoneVal);
  const heatBand = smoothstep(0.62, 0.95, zoneVal).mul(heatStrength);
  const rNorm = length(disc2d).div(radius);
  const heatShift = smoothstep(0.60, 0.86, rNorm);
  const heatTint = mix(
    vec3(amberHeat.r, amberHeat.g, amberHeat.b),
    vec3(violetHeat.r, violetHeat.g, violetHeat.b),
    heatShift,
  );

  const steelBase = mix(vec3(steelC.r, steelC.g, steelC.b), heatTint, heatBand.mul(0.36));
  const hatBase = vec3(hatC.r, hatC.g, hatC.b).mul(float(0.85).add(grooveH.mul(0.35)));
  const surfaceCol = mix(hatBase, steelBase.mul(float(0.84).add(grooveH.mul(0.42))), isSteel);

  // Subtle pad-dust variation from Q1 VolumeNoiseLUT
  const dustVar = lutNoise(P.mul(18.0)).mul(0.06).add(0.98);
  const holeHard = smoothstep(0.32, 0.68, holeMask);
  const albedo = mix(boreDark, surfaceCol.mul(dustVar), holeHard);

  const roughness = clamp(
    mix(float(0.18), float(0.44), roughSample).add(float(1).sub(holeHard).mul(0.46)),
    0.16,
    0.92,
  );
  // Crisp radial brushed iron / carbon-ceramic rotor sheen behind forged alloy spokes
  const metalness = clamp(
    mix(float(0.62), float(0.82), isSteel).mul(holeHard),
    0.04,
    0.86,
  );

  const aa = aaFactor(180);
  const height = grooveH.sub(0.5).mul(0.0052).mul(aa);
  const normal = bumpNormal(height);

  // Live physical blackbody thermal incandescence focused strictly on the annular swept friction track
  // (`rNorm ∈ [0.54, 0.94]`), keeping the central anodized mounting hat and outer cooling rim cooler while
  // preserving razor-sharp dark cross-drilled vent holes!
  // AgX-calibrated deeply saturated fiery iron-blackbody stops (keeps blue ~0 so high HDR radiance stays
  // molten cherry-red -> incandescent racing orange-amber instead of desaturating to pale peach!):
  //   - 0.00..0.38: cold brushed iron (exact 0 emissive -> zero static lookdev regression!)
  //   - 0.40..0.70: deep glowing cherry-red iron (#8B0D02 -> #D92B04)
  //   - 0.72..1.00: incandescent orange-amber race brake glow (#FF5508 -> #FF9B24)
  const uBrakeTemp = uniform(0.0);

  // Annular friction-track mask: rises sharply at r=0.54 (outside bell hat), fades cleanly at r=0.94 (outer edge)
  const innerSwept = smoothstep(0.51, 0.57, rNorm);
  const outerSwept = float(1).sub(smoothstep(0.90, 0.96, rNorm));
  // Radial pad-contact thermal profile: hottest glowing incandescent core around r=0.73, cooler cherry inner/outer rims!
  const coreBell = smoothstep(0.53, 0.73, rNorm).mul(float(1).sub(smoothstep(0.75, 0.95, rNorm)));
  // Concentric lathe/pad-wear groove modulation keeps glowing iron authentically metallic & streaky
  const grooveThermal = float(0.72).add(grooveH.mul(0.52));
  const sweptMask = innerSwept.mul(outerSwept).mul(holeHard);

  // Strict zero below 0.38; smooth physical blackbody ramp 0.38 -> 0.70 -> 1.00
  const thermalGate = smoothstep(0.38, 0.45, uBrakeTemp);
  // Effective local temperature is hottest in the middle of the swept track and slightly cooler at inner/outer edges
  const localTemp = clamp(uBrakeTemp.mul(float(0.78).add(coreBell.mul(0.28))), 0.0, 1.0);
  const tCherry = smoothstep(0.40, 0.70, localTemp);
  const tOrange = smoothstep(0.68, 0.88, localTemp);
  const tAmber = smoothstep(0.86, 1.00, localTemp);

  // Linear-sRGB AgX-calibrated blackbody chromaticities (deep crimson -> cherry -> fiery orange -> incandescent amber)
  const colDeepCherry = vec3(0.48, 0.008, 0.001);
  const colBrightCherry = vec3(1.15, 0.032, 0.002);
  const colFieryOrange = vec3(2.35, 0.24, 0.006);
  const colHotAmber = vec3(3.60, 0.62, 0.028);

  const c1 = mix(colDeepCherry, colBrightCherry, tCherry);
  const c2 = mix(c1, colFieryOrange, tOrange);
  const blackbodyCol = mix(c2, colHotAmber, tAmber);

  // Intensity modulated by pad-wear grooves & core profile so drilled holes stay razor-sharp dark!
  const hdrScale = thermalGate.mul(float(0.45).add(tCherry.mul(0.55)).add(tOrange.mul(0.62)).add(tAmber.mul(0.45)));
  const emissive = blackbodyCol.mul(hdrScale).mul(sweptMask).mul(grooveThermal);

  const setBrakeTemp = (norm01: number): void => {
    uBrakeTemp.value = norm01 <= 0 ? 0 : norm01 >= 1 ? 1 : norm01;
  };

  return {
    albedo,
    roughness,
    metalness,
    normal,
    height,
    emissive,
    brakeTempUniform: uBrakeTemp,
    uBrakeTemp,
    setBrakeTemp,
  };
}
