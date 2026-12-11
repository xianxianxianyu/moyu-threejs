import * as THREE from 'three';
import { MeshPhysicalNodeMaterial, type Node } from 'three/webgpu';
import {
  clamp,
  dot,
  float,
  mix,
  normalView,
  positionLocal,
  positionViewDirection,
  pow,
  saturate,
  smoothstep,
  uniform,
  vec3,
} from 'three/tsl';
import { aaFactor, bumpNormal, lutNoise } from '@/runtime';

type F = Node<'float'>;
type V3 = Node<'vec3'>;

export interface HeadlightOpticsPack {
  /** Glossy outer polycarbonate lens + smoked-chrome inner projector reflector housing (`lights`). */
  readonly lensMaterial: MeshPhysicalNodeMaterial;
  /** Crisp focused HDR LED DRL filament/diodes (`leds`). */
  readonly drlMaterial: MeshPhysicalNodeMaterial;
  /** Deep jewel-like ruby-crimson LED taillight housing (`lights_red`, `brakes`). */
  readonly taillightMaterial: MeshPhysicalNodeMaterial;
  /** Subtle unblown cockpit red indicator (`steering_red_lights`). */
  readonly cockpitLedMaterial: MeshPhysicalNodeMaterial;
  /** Toggle DRL + headlight projector + taillight running lamps cleanly without shader rebuild. */
  setLightsEnabled(on: boolean): void;
  /** Fine-tune individual HDR intensities (e.g. Studio subtle vs Sunset twilight glow). */
  setIntensities(params: { drl?: number; projector?: number; taillight?: number }): void;
  /** Live uniforms exposed for animation or HUD control. */
  readonly uniforms: {
    readonly drlIntensity: { value: number };
    readonly projectorGlow: { value: number };
    readonly taillightIntensity: { value: number };
  };
}

export interface HeadlightOpticsOptions {
  /** Initial state of DRL & running lamps (default `true`). */
  lightsOn?: boolean;
  /** Initial HDR LED DRL filament intensity when ON (default `3.8` — crisp jewel glow, never blown-out blob). */
  drlIntensity?: number;
  /** Subtle internal bi-xenon projector glow inside the outer lens when ON (default `1.35`). */
  projectorGlow?: number;
  /** Initial deep ruby taillight LED intensity when ON (default `2.6`). */
  taillightIntensity?: number;
  /** Environment reflection strength on outer clearcoat lenses (default `2.6`). */
  envMapIntensity?: number;
}

/**
 * Q3 Style Operator (`photoreal-cinematic`): Multi-Layered Automotive Headlight, DRL & Ruby Taillight Optics.
 *
 * Separates:
 * 1. Outer polycarbonate clearcoat lens + smoked-chrome inner projector reflector depth (`lights`).
 * 2. Focused HDR LED DRL diodes with micro-bead falloff & controlled selective bloom (`leds`).
 * 3. Jewel-like deep ruby-crimson LED taillight housings with micro-prismatic inner depth (`lights_red`, `brakes`).
 * 4. Restrained cockpit steering indicator (`steering_red_lights`) so interior LEDs never blow out.
 */
export function createHeadlightOpticsPack(opts: HeadlightOpticsOptions = {}): HeadlightOpticsPack {
  const on = opts.lightsOn ?? true;
  const initDrl = opts.drlIntensity ?? 3.8;
  const initProj = opts.projectorGlow ?? 1.35;
  const initTail = opts.taillightIntensity ?? 2.6;
  const envInt = opts.envMapIntensity ?? 2.6;

  const uDrl = uniform(on ? initDrl : 0.0);
  const uProj = uniform(on ? initProj : 0.0);
  const uTail = uniform(on ? initTail : 0.12);

  let savedDrl = initDrl;
  let savedProj = initProj;
  let savedTail = initTail;

  const P: V3 = positionLocal;
  const ndv: F = saturate(dot(normalView, positionViewDirection));
  const fresnel: F = pow(float(1).sub(ndv), 3.4);

  // ---------------------------------------------------------------------------
  // 1. OUTER POLYCARBONATE LENS + SMOKED-CHROME PROJECTOR REFLECTOR (`lights`)
  // ---------------------------------------------------------------------------
  // View-dependent depth: grazing angles reflect crisp HDRI studio/sky via clearcoat, while
  // straight-on peeks into dark smoked-chrome anodized reflector housing + bi-xenon optics.
  const lensFlute = lutNoise(P.mul(95.0)).mul(0.5).add(0.5);
  const smokedInner = vec3(0.032, 0.038, 0.048);
  const chromeRim = vec3(0.46, 0.50, 0.56);
  const lensAlbedo = mix(smokedInner, chromeRim, clamp(fresnel.mul(0.75).add(lensFlute.mul(0.14)), 0.0, 0.85));

  // Subtle cool-white bi-xenon projector core highlight visible face-on when lights are ON
  const projectorCore = pow(ndv, 3.2).mul(float(0.65).add(lensFlute.mul(0.35)));
  const projectorEmissive = vec3(0.78, 0.90, 1.0).mul(projectorCore).mul(uProj);

  const lensMaterial = new MeshPhysicalNodeMaterial();
  lensMaterial.name = 'photoreal-cinematic/headlight-polycarbonate-lens';
  lensMaterial.colorNode = lensAlbedo;
  lensMaterial.roughnessNode = clamp(mix(float(0.035), float(0.11), lensFlute.mul(0.5)), 0.025, 0.14);
  lensMaterial.metalnessNode = clamp(mix(float(0.58), float(0.88), fresnel), 0.45, 0.92);
  lensMaterial.clearcoat = 1.0;
  lensMaterial.clearcoatRoughness = 0.018;
  lensMaterial.normalNode = bumpNormal(lensFlute.sub(0.5).mul(0.00018).mul(aaFactor(140)));
  lensMaterial.emissiveNode = projectorEmissive;
  lensMaterial.envMapIntensity = envInt;

  // ---------------------------------------------------------------------------
  // 2. CRISP FOCUSED HDR LED DRL FILAMENTS (`leds`)
  // ---------------------------------------------------------------------------
  // Optical bead modulation keeps individual LED elements crisp & jewel-like (never flat white tape!)
  const ledMicro = lutNoise(P.mul(140.0)).mul(0.5).add(0.5);
  const drlCore = float(0.52).add(pow(ndv, 1.35).mul(0.48));
  const drlColorOff = mix(vec3(0.24, 0.27, 0.31), vec3(0.52, 0.56, 0.62), fresnel);
  const drlEmissive = vec3(0.92, 0.96, 1.0).mul(drlCore).mul(float(0.82).add(ledMicro.mul(0.30))).mul(uDrl);

  const drlMaterial = new MeshPhysicalNodeMaterial();
  drlMaterial.name = 'photoreal-cinematic/headlight-led-drl';
  drlMaterial.colorNode = drlColorOff;
  drlMaterial.roughness = 0.07;
  drlMaterial.metalness = 0.38;
  drlMaterial.clearcoat = 1.0;
  drlMaterial.clearcoatRoughness = 0.022;
  drlMaterial.emissiveNode = drlEmissive;
  drlMaterial.envMapIntensity = envInt * 0.9;

  // ---------------------------------------------------------------------------
  // 3. DEEP RUBY-CRIMSON LED TAILLIGHT JEWEL HOUSING (`lights_red`, `brakes`)
  // ---------------------------------------------------------------------------
  // Deep garnet acrylic shell over micro-prismatic reflector + pure deep-ruby LED glow (zero AgX orange shift!)
  const prism = lutNoise(P.mul(110.0)).mul(0.5).add(0.5);
  const rubyDeep = vec3(0.032, 0.0005, 0.001);
  const rubyMid = vec3(0.15, 0.002, 0.003);
  const tailAlbedo = mix(rubyDeep, rubyMid, clamp(ndv.mul(0.65).add(prism.mul(0.35)), 0.0, 1.0));
  const tailGlowCore = smoothstep(0.22, 0.96, ndv).mul(0.80).add(0.20);
  const tailEmissive = vec3(1.0, 0.003, 0.002).mul(tailGlowCore).mul(float(0.75).add(prism.mul(0.35))).mul(uTail);

  const taillightMaterial = new MeshPhysicalNodeMaterial();
  taillightMaterial.name = 'photoreal-cinematic/taillight-ruby-jewel';
  taillightMaterial.colorNode = tailAlbedo;
  taillightMaterial.roughnessNode = clamp(mix(float(0.04), float(0.12), prism.mul(0.6)), 0.03, 0.16);
  taillightMaterial.metalness = 0.22;
  taillightMaterial.clearcoat = 1.0;
  taillightMaterial.clearcoatRoughness = 0.02;
  taillightMaterial.normalNode = bumpNormal(prism.sub(0.5).mul(0.00028).mul(aaFactor(130)));
  taillightMaterial.emissiveNode = tailEmissive;
  taillightMaterial.envMapIntensity = envInt;

  // ---------------------------------------------------------------------------
  // 4. RESTRAINED STEERING-WHEEL RED INDICATOR (`steering_red_lights`)
  // ---------------------------------------------------------------------------
  const cockpitLedMaterial = new MeshPhysicalNodeMaterial();
  cockpitLedMaterial.name = 'photoreal-cinematic/cockpit-red-indicator';
  cockpitLedMaterial.color = new THREE.Color('#4a080b');
  cockpitLedMaterial.roughness = 0.28;
  cockpitLedMaterial.metalness = 0.1;
  cockpitLedMaterial.emissiveNode = vec3(0.95, 0.08, 0.04).mul(float(0.45));

  return {
    lensMaterial,
    drlMaterial,
    taillightMaterial,
    cockpitLedMaterial,
    setLightsEnabled(enabled: boolean) {
      uDrl.value = enabled ? savedDrl : 0.0;
      uProj.value = enabled ? savedProj : 0.0;
      uTail.value = enabled ? savedTail : 0.10;
    },
    setIntensities(params) {
      if (params.drl !== undefined) {
        savedDrl = params.drl;
        if (uDrl.value > 0 || params.drl === 0) uDrl.value = params.drl;
      }
      if (params.projector !== undefined) {
        savedProj = params.projector;
        if (uProj.value > 0 || params.projector === 0) uProj.value = params.projector;
      }
      if (params.taillight !== undefined) {
        savedTail = params.taillight;
        if (uTail.value > 0.15 || params.taillight <= 0.15) uTail.value = params.taillight;
      }
    },
    uniforms: {
      drlIntensity: uDrl,
      projectorGlow: uProj,
      taillightIntensity: uTail,
    },
  };
}

/**
 * Bind separated multi-layer headlight/DRL/ruby-taillight optics onto a `StandardCarRig`'s
 * `headlight` and `taillight` slot meshes based on semantic sub-mesh names (`lights` vs `leds` vs `steering_red_lights`).
 */
export function applyHeadlightOpticsToCar(
  slotMeshes: Readonly<{ headlight: THREE.Mesh[]; taillight: THREE.Mesh[] }>,
  pack: HeadlightOpticsPack,
): void {
  for (const m of slotMeshes.headlight) {
    const n = m.name.toLowerCase();
    if (n.includes('led') || n.includes('drl') || n.includes('turn')) {
      m.material = pack.drlMaterial;
    } else {
      m.material = pack.lensMaterial;
    }
  }
  for (const m of slotMeshes.taillight) {
    const n = m.name.toLowerCase();
    if (n.includes('steering')) {
      m.material = pack.cockpitLedMaterial;
    } else {
      m.material = pack.taillightMaterial;
    }
  }
}
