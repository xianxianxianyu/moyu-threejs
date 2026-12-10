/**
 * anime6r/* procedural Makoto Shinkai / Ghibli painterly cel-gradient TSL recipes.
 *
 * Architectural contract (L1 + L2):
 * - 100% VolumeNoiseLUT-backed (`lutNoise`, `lutFbm`, `lutCellDist`, `lutCellEdge` from `@/runtime`) —
 *   zero heavy per-pixel 3D noise loops.
 * - Single-height Mikkelsen surface-gradient bump (`normalWrites === 1`).
 * - Spatially varying non-uniform roughness on every recipe (`roughness[1] > roughness[0]`).
 * - Luminous cool cobalt-violet shadow bounce (`#5063a2` / `#475896`) + warm apricot sunlit rim (`#fff1dc`),
 *   keeping shadows vibrant and colorful instead of muddy gray/black.
 * - Pure TSL (`three/tsl` + `three/webgpu`) for 100% WebGPU + WebGL2 dual-backend parity.
 */
import * as THREE from 'three/webgpu';
import {
  float,
  vec2,
  vec3,
  mix,
  clamp,
  smoothstep,
  positionWorld,
  normalWorld,
  normalView,
  positionView,
  positionViewDirection,
  faceDirection,
  uv,
  screenUV,
  texture,
  abs,
  sin,
  fract,
  pow,
  min,
  max,
  dot,
  length,
  fwidth,
  saturate,
  uniform,
} from 'three/tsl';
import type { Node } from 'three/webgpu';
import { getVolumeNoiseLUT, lutNoise, lutFbm, lutCellDist, lutCellEdge } from '@/runtime';
import manifest from '../manifest.json';

type F = Node<'float'>;
type V = Node<'vec3'>;

const c3 = (hex: string): V => {
  const c = new THREE.Color(hex);
  return vec3(c.r, c.g, c.b);
};

export type AnimeMaterialClass = 'dielectric' | 'metal' | 'glass' | 'foliage' | 'water' | 'emissive';

export interface AnimeRecipeDef {
  id: string;
  class: AnimeMaterialClass;
  roughness: [number, number];
  metalness: number;
  layers: string[];
  description: string;
  lutBacked: boolean;
}

function parseRange(v: unknown, label: string): [number, number] {
  if (!Array.isArray(v) || v.length !== 2 || typeof v[0] !== 'number' || typeof v[1] !== 'number' || v[0] > v[1]) {
    throw new Error(`anime6r manifest: ${label} must be [lo, hi]`);
  }
  return [v[0], v[1]];
}

function parseAnimeRecipes(raw: Record<string, unknown>): Map<string, AnimeRecipeDef> {
  const out = new Map<string, AnimeRecipeDef>();
  for (const [id, entry] of Object.entries(raw)) {
    if (!id.startsWith('anime6r/')) continue;
    const e = entry as {
      class?: unknown;
      base?: Record<string, unknown>;
      layers?: unknown;
      description?: unknown;
    };
    const cls = e.class as AnimeMaterialClass;
    const b = e.base ?? {};
    out.set(id, {
      id,
      class: cls,
      roughness: parseRange(b.roughness, `${id}.roughness`),
      metalness: typeof b.metalness === 'number' ? b.metalness : 0,
      layers: Array.isArray(e.layers) ? (e.layers as string[]) : [],
      description: String(e.description ?? ''),
      lutBacked: true,
    });
  }
  return out;
}

export const ANIME_RECIPES = parseAnimeRecipes(manifest as Record<string, unknown>);
export type AnimeRecipeId = string;

// Shared TSL primitives backed by L1 VolumeNoiseLUT
export const ANIME_TIME = uniform(0);
/** Dynamic mood uniforms for R7 After-Rain Rainbow (0) <-> Golden Hour Sunset (1). */
export const ANIME_SUNSET_MIX = uniform(0);
export const ANIME_SUN_DIR = uniform(new THREE.Vector3(-0.76, 0.57, -0.30).normalize());
const P = positionWorld;
const n01 = (x: F): F => x.mul(0.5).add(0.5);
const aa = (freq: number): F => clamp(float(1).sub(length(fwidth(P)).mul(freq * 0.65)), 0, 1);
const rangeMix = (r: [number, number], t: F): F => mix(float(r[0]), float(r[1]), saturate(t));
const fresnel = (f0: number): F => {
  const ndv = saturate(dot(normalView, positionViewDirection));
  return float(f0).add(pow(float(1).sub(ndv), 4.0).mul(1 - f0));
};

/** Single-height Mikkelsen surface-gradient bump (world-unit height field). */
function bumpNormal(h: F): V {
  const dpdx = positionView.dFdx();
  const dpdy = positionView.dFdy();
  const nrm = normalView;
  const r1 = dpdy.cross(nrm);
  const r2 = nrm.cross(dpdx);
  const det = dpdx.dot(r1).mul(faceDirection);
  const grad = det.sign().mul(h.dFdx().mul(r1).add(h.dFdy().mul(r2)));
  return det.abs().mul(nrm).sub(grad).normalize();
}

class Surface {
  readonly layers: string[] = [];
  normalWrites = 0;
  private h: F = float(0);
  height(layer: string, h: F): void {
    this.h = this.h.add(h);
    this.layers.push(layer);
  }
  note(layer: string): void {
    this.layers.push(layer);
  }
  normal(): V {
    this.normalWrites++;
    return bumpNormal(this.h);
  }
}

export interface AnimeSlotInput {
  albedo: string;
  params?: Record<string, number>;
}

export interface AnimeReflectionSource {
  texture: THREE.Texture;
  strength: number;
}

export interface AnimeRecipeEnv {
  sunDir: THREE.Vector3;
  /** Live DirtyPlanarReflector target for R5+ feathered wet boardwalk & terrace puddles. */
  reflection?: AnimeReflectionSource;
  /** When true, follow dynamic ANIME_SUN_DIR uniform (R5–R7 live mood switching); false fixes sunDir (R4 LookDev). */
  useDynamicSun?: boolean;
}

export interface BuiltAnimeMaterial {
  material: THREE.MeshStandardNodeMaterial;
  roughness: F;
  recipe: AnimeRecipeDef;
  layers: string[];
  normalWrites: number;
  lutBacked: boolean;
  reflective: boolean;
}

const param = (p: Record<string, number> | undefined, k: string, d: number): number =>
  p && typeof p[k] === 'number' ? p[k] : d;

/**
 * Shared Makoto Shinkai Painterly Cel-Gradient Shading Terms:
 * - Soft brush-modulated cel terminator between warm sunlit faces and cool cobalt-violet shadows
 * - Luminous cobalt-violet shadow bounce lift (eliminates dull gray/black shadows)
 * - Warm peachy-apricot sunlit edge rim (automatically warms to tangerine-gold in Golden Hour Sunset mood)
 */
function animeCelTerms(sunDirNode: V, brushNoise: F) {
  const ndl = dot(normalWorld, sunDirNode);
  const warpedNdl = ndl.add(brushNoise.mul(0.08));
  const litBand = smoothstep(-0.14, 0.24, warpedNdl);
  const hotSun = smoothstep(0.42, 0.88, warpedNdl);
  const shadowMask = float(1).sub(litBand);
  const ndv = saturate(dot(normalView, positionViewDirection));
  const rim = pow(float(1).sub(ndv), 3.0).mul(smoothstep(-0.20, 0.50, ndl));
  return { ndl, litBand, hotSun, shadowMask, rim, ndv };
}

const COBALT_SHADOW_DAY = c3('#4f63a8');
const VIOLET_DEEP_DAY = c3('#465496');
const WARM_APRICOT_DAY = c3('#fff0d8');
const PEACH_BOUNCE_DAY = c3('#f7b89c');
const SKY_CYAN_DAY = c3('#78cef5');
const SKY_AZURE_DAY = c3('#2482de');

const COBALT_SHADOW = mix(COBALT_SHADOW_DAY, c3('#5b3f82'), ANIME_SUNSET_MIX);
const VIOLET_DEEP = mix(VIOLET_DEEP_DAY, c3('#432b6b'), ANIME_SUNSET_MIX);
const WARM_APRICOT = mix(WARM_APRICOT_DAY, c3('#ffbe78'), ANIME_SUNSET_MIX);
const PEACH_BOUNCE = mix(PEACH_BOUNCE_DAY, c3('#ff8b62'), ANIME_SUNSET_MIX);
const SKY_CYAN = mix(SKY_CYAN_DAY, c3('#ffab7d'), ANIME_SUNSET_MIX);
const SKY_AZURE = mix(SKY_AZURE_DAY, c3('#724c9e'), ANIME_SUNSET_MIX);

/** Build one VolumeNoiseLUT-backed anime-painterly TSL material. */
export function buildAnimeRecipe(
  recipeId: AnimeRecipeId,
  slot: AnimeSlotInput,
  env: AnimeRecipeEnv,
): BuiltAnimeMaterial {
  // Ensure L1 64^3 VolumeNoiseLUT is pre-warmed once
  getVolumeNoiseLUT();

  const r = ANIME_RECIPES.get(recipeId);
  if (!r) throw new Error(`Unknown anime6r recipe "${recipeId}"`);

  const s = new Surface();
  const prm = slot.params;
  const isWaterOrGlass = r.class === 'glass' || r.class === 'water';
  const m = isWaterOrGlass ? new THREE.MeshPhysicalNodeMaterial() : new THREE.MeshStandardNodeMaterial();
  m.metalness = r.metalness;
  if (r.class === 'foliage') m.side = THREE.DoubleSide;

  const baseAlbedo = c3(slot.albedo);
  const brushMacro = lutFbm(P.mul(0.45), 3);
  const brushFine = lutNoise(P.mul(3.2));
  const sunDirNode: V = env.useDynamicSun ? ANIME_SUN_DIR : vec3(env.sunDir.x, env.sunDir.y, env.sunDir.z);
  const cel = animeCelTerms(sunDirNode, brushMacro);

  let col: V = baseAlbedo;
  let rough: F = rangeMix(r.roughness, n01(brushFine));
  let emissive: V = vec3(0);
  let reflective = false;

  switch (recipeId) {
    case 'anime6r/painterly-plaster': {
      const warmth = param(prm, 'warmth', 1.0);
      const lift = param(prm, 'shadowLift', 0.36);
      const bScale = param(prm, 'brushScale', 1.8);
      const stroke = lutFbm(vec3(P.x.mul(bScale), P.y.mul(bScale * 0.55), P.z.mul(bScale)), 3);
      const fineGrain = lutNoise(P.mul(12.0)).mul(aa(12.0));
      s.height('painterlyTrowel', stroke.mul(0.0014).add(fineGrain.mul(0.0005)));

      // Warm peach/cream sunlit shift + painterly watercolor brush modulation
      const litCol = mix(baseAlbedo, baseAlbedo.mul(vec3(1.10, 1.01, 0.90)), cel.hotSun.mul(0.68 * warmth));
      const brushCol = litCol.mul(stroke.mul(0.085).add(1.0));
      // Cool cobalt-violet shadow chromatic shift (never dull gray!)
      const shdCol = mix(brushCol.mul(COBALT_SHADOW).mul(1.15), VIOLET_DEEP, float(0.28));
      col = mix(shdCol, brushCol, cel.litBand);
      s.note('celGradientPlaster');

      // Subtle warm apricot bounce near lower wall ledges
      const ledgeWash = smoothstep(0.0, 2.5, fract(P.y.div(3.4)).mul(3.4));
      col = mix(col.mul(vec3(0.92, 0.94, 1.03)), col, ledgeWash.mul(0.45).add(0.55));
      s.note('watercolorWash');

      // Luminous cool cobalt sky-bounce in shadow + warm sunlit rim
      emissive = mix(COBALT_SHADOW, PEACH_BOUNCE, float(0.18))
        .mul(cel.shadowMask)
        .mul(lift * 0.42)
        .add(WARM_APRICOT.mul(cel.rim).mul(0.14));
      s.note('luminousCobaltShadowLift');

      rough = rangeMix(r.roughness, n01(stroke).mul(0.65).add(n01(fineGrain).mul(0.35)));
      break;
    }

    case 'anime6r/weathered-concrete': {
      const seamScale = param(prm, 'seamScale', 1.0);
      const algaeY = param(prm, 'algaeY', 0.8);
      const lift = param(prm, 'shadowLift', 0.38);
      const macro = lutFbm(P.mul(0.55), 3);
      const grit = lutCellDist(P.mul(4.5)).mul(aa(4.5));
      // Architectural concrete block joint grid
      const jx = abs(fract(P.x.mul(seamScale * 0.5)).sub(0.5));
      const jz = abs(fract(P.z.mul(seamScale * 0.5)).sub(0.5));
      const jy = abs(fract(P.y.mul(seamScale * 1.4)).sub(0.5));
      const seam = float(1).sub(smoothstep(0.008, 0.024, min(min(jx, jz), jy))).mul(aa(8));
      s.height('concreteSeams', seam.mul(-0.0032).add(macro.mul(0.0018)).add(grit.mul(0.0008)));

      const litCol = baseAlbedo
        .mul(macro.mul(0.10).add(1.0))
        .mul(float(1).sub(seam.mul(0.18)));
      // Subtle sea-spray turquoise-teal tide stain near ocean level
      const tide = float(1).sub(smoothstep(algaeY - 0.5, algaeY + 0.65, P.y)).mul(smoothstep(-1.5, 0.2, P.y));
      const coastalCol = mix(litCol, c3('#4c8d94'), tide.mul(0.35));
      col = mix(coastalCol.mul(COBALT_SHADOW).mul(1.18), coastalCol, cel.litBand);
      s.note('coastalTideWeathering');

      emissive = COBALT_SHADOW.mul(cel.shadowMask).mul(lift * 0.44).add(WARM_APRICOT.mul(cel.rim).mul(0.10));
      s.note('luminousCobaltShadowLift');

      rough = rangeMix(r.roughness, n01(macro).mul(0.55).add(seam.mul(0.25)).add(grit.mul(0.20)));
      break;
    }

    case 'anime6r/boardwalk-planks': {
      const pw = param(prm, 'plankWidth', 0.24);
      const lift = param(prm, 'shadowLift', 0.38);
      // Plank seam grooves along X + stretched wood grain along Z
      const px = fract(P.x.div(pw));
      const groove = float(1).sub(smoothstep(0.03, 0.08, min(px, float(1).sub(px)))).mul(aa(14));
      const grain = lutFbm(vec3(P.x.mul(7.5), P.y.mul(2.0), P.z.mul(0.65)), 3);
      const plankVar = lutNoise(vec3(P.x.div(pw).floor().mul(1.7), 0.5, P.z.mul(0.08)));
      s.height('plankBevelGrain', groove.mul(-0.0038).add(grain.mul(0.0012)));

      const warmPlank = baseAlbedo
        .mul(plankVar.mul(0.09).add(1.0))
        .mul(grain.mul(0.08).add(1.0))
        .mul(float(1).sub(groove.mul(0.26)));
      const sunLit = mix(warmPlank, warmPlank.mul(vec3(1.10, 1.03, 0.96)), cel.hotSun.mul(0.45));
      col = mix(sunLit.mul(COBALT_SHADOW).mul(1.12), sunLit, cel.litBand);
      s.note('boardwalkWoodPlanks');

      emissive = mix(COBALT_SHADOW, PEACH_BOUNCE, float(0.22))
        .mul(cel.shadowMask)
        .mul(lift * 0.42)
        .add(PEACH_BOUNCE.mul(cel.hotSun).mul(0.06));
      s.note('warmBoardwalkBounce');

      rough = rangeMix(r.roughness, n01(grain).mul(0.70).add(groove.mul(0.25)));
      break;
    }

    case 'anime6r/wet-puddle-deck': {
      const sheen = param(prm, 'sheen', 0.88);
      const rScale = param(prm, 'rippleScale', 3.5);
      const rip = lutNoise(vec3(P.x.mul(rScale), P.y.mul(0.5), P.z.mul(rScale).add(ANIME_TIME.mul(0.25))));
      const rip2 = lutFbm(vec3(P.x.mul(rScale * 0.45), 1.3, P.z.mul(rScale * 0.45)), 2);
      s.height('puddleRipples', rip.mul(0.0004).add(rip2.mul(0.0003)));

      const F = fresnel(0.08);
      const skyGrad = mix(SKY_AZURE, SKY_CYAN, saturate(F.mul(1.3).add(n01(rip2).mul(0.3))));

      if (env.reflection) {
        // R5+: Feathered organic puddle mask sampling live DirtyPlanarReflector (sky, double rainbow, clouds & balconies!)
        reflective = true;
        m.userData.reflective = true;
        m.transparent = true;
        m.depthWrite = false;
        m.polygonOffset = true;
        m.polygonOffsetFactor = -1;
        m.polygonOffsetUnits = -1;

        const radDist = length(uv().sub(vec2(0.5, 0.5))).mul(2.0);
        const edgeWarp = lutFbm(vec3(P.x.mul(1.7), 0.2, P.z.mul(1.7)), 2);
        const puddleMask = float(1).sub(smoothstep(0.34, 0.94, radDist.add(edgeWarp.mul(0.28))));
        const mirrorCore = float(1).sub(smoothstep(0.22, 0.72, radDist.add(edgeWarp.mul(0.25))));

        const reflUv = vec2(float(1).sub(screenUV.x), screenUV.y).add(
          vec2(rip.mul(0.0045), rip2.mul(0.0035)),
        );
        const reflCol = texture(env.reflection.texture, reflUv).rgb;

        // Subtle damp darkened deck rim surrounding the crisp sky/rainbow/balcony mirror interior
        const dampTint = mix(c3('#3e5282'), c3('#634378'), ANIME_SUNSET_MIX).mul(0.58);
        const boostedRefl = mix(reflCol, max(reflCol, skyGrad.mul(0.92)), F.mul(0.45));
        col = mix(dampTint, mix(baseAlbedo.mul(0.38), boostedRefl, saturate(F.mul(0.75).add(0.45))), mirrorCore);
        emissive = boostedRefl
          .mul(env.reflection.strength)
          .mul(saturate(F.mul(0.60).add(0.45)))
          .mul(mirrorCore)
          .mul(sheen);
        m.opacityNode = saturate(puddleMask.mul(0.94));
        (m as THREE.MeshPhysicalNodeMaterial).specularIntensityNode = float(1).sub(mirrorCore.mul(0.65));
        s.note('dirtyPlanarPuddleReflection');
        s.note('featheredOrganicPuddleMask');
      } else {
        // R4 LookDev specimen fallback (no reflector pass in isolated studio)
        const bandPhase = fract(P.x.mul(0.25).add(P.z.mul(0.14)).add(rip.mul(0.08)));
        const rainbowTint = vec3(
          smoothstep(0.15, 0.45, bandPhase).mul(float(1).sub(smoothstep(0.55, 0.85, bandPhase))),
          smoothstep(0.30, 0.60, bandPhase).mul(float(1).sub(smoothstep(0.70, 0.95, bandPhase))),
          smoothstep(0.48, 0.78, bandPhase),
        );
        col = mix(baseAlbedo, skyGrad, saturate(F.mul(0.85).add(0.25)));
        emissive = skyGrad
          .mul(float(0.26).add(F.mul(0.42)))
          .mul(sheen)
          .add(rainbowTint.mul(0.14).mul(F.add(0.25)));
        s.note('skyAndRainbowPuddleReflection');
        s.note('luminousPuddleSheen');
      }

      rough = rangeMix(r.roughness, n01(rip2).mul(0.7).add(float(1).sub(F).mul(0.3)));
      break;
    }

    case 'anime6r/painted-steel-railing': {
      const rimBoost = param(prm, 'rimBoost', 0.45);
      const lift = param(prm, 'shadowLift', 0.32);
      const coat = lutFbm(P.mul(3.0), 2);
      s.height('enamelMicroCoat', coat.mul(0.0004));

      const litCol = mix(baseAlbedo, WARM_APRICOT, cel.hotSun.mul(0.28));
      col = mix(litCol.mul(COBALT_SHADOW).mul(1.22), litCol, cel.litBand);
      s.note('enamelCelGradient');

      // Signature Shinkai bright sunlit railing edge highlight
      emissive = COBALT_SHADOW.mul(cel.shadowMask)
        .mul(lift * 0.45)
        .add(WARM_APRICOT.mul(cel.rim).mul(rimBoost * 0.65));
      s.note('sunlitRailingRim');

      rough = rangeMix(r.roughness, n01(coat).mul(0.8).add(0.1));
      break;
    }

    case 'anime6r/slate-awning-metal': {
      const ribFreq = param(prm, 'ribFreq', 8.0);
      const lift = param(prm, 'shadowLift', 0.34);
      const grain = lutFbm(P.mul(2.5), 2);
      const rib = ribFreq > 0.1 ? sin(P.z.mul(ribFreq * 6.2831)).mul(0.5).add(0.5).mul(aa(ribFreq)) : float(0);
      s.height('corrugatedRibs', rib.mul(0.0022).add(grain.mul(0.0006)));

      const body = baseAlbedo.mul(grain.mul(0.09).add(1.0)).mul(rib.mul(0.10).add(0.94));
      col = mix(body.mul(COBALT_SHADOW).mul(1.15), mix(body, SKY_CYAN, cel.hotSun.mul(0.22)), cel.litBand);
      s.note('slateAwningCel');

      emissive = COBALT_SHADOW.mul(cel.shadowMask)
        .mul(lift * 0.42)
        .add(WARM_APRICOT.mul(cel.rim).mul(0.22));
      s.note('awningRimLift');

      rough = rangeMix(r.roughness, n01(grain).mul(0.65).add(rib.mul(0.35)));
      break;
    }

    case 'anime6r/recessed-anime-glass': {
      const skyReflect = param(prm, 'skyReflect', 0.65);
      const diagGlint = param(prm, 'diagGlint', 0.35);
      const wave = lutNoise(P.mul(1.4));
      s.height('glassPaneRipple', wave.mul(0.0002));

      const F = fresnel(0.08);
      const gradY = saturate(fract(P.y.mul(0.28)).mul(0.7).add(normalWorld.y.mul(0.3)).add(0.15));
      const skyRefl = mix(c3('#2b5da8'), SKY_CYAN, gradY);
      // Iconic diagonal anime window glint band
      const diag = fract(P.x.mul(0.35).add(P.y.mul(0.45)).add(P.z.mul(0.35)));
      const glint = smoothstep(0.42, 0.47, diag).mul(float(1).sub(smoothstep(0.52, 0.58, diag)));

      col = mix(baseAlbedo, skyRefl, saturate(F.mul(0.75).add(0.20)));
      s.note('animeSkyWindowGradient');

      emissive = skyRefl
        .mul(F.mul(0.55).add(0.14))
        .mul(skyReflect)
        .add(WARM_APRICOT.mul(glint).mul(diagGlint * 0.55));
      s.note('diagonalAnimeGlint');

      rough = rangeMix(r.roughness, n01(wave).mul(0.65).add(float(1).sub(F).mul(0.35)));
      break;
    }

    case 'anime6r/utility-concrete-metal': {
      const metallic = param(prm, 'metallic', 0.0);
      const lift = param(prm, 'shadowLift', 0.34);
      m.metalness = metallic;
      const weathered = lutFbm(vec3(P.x.mul(2.5), P.y.mul(0.6), P.z.mul(2.5)), 3);
      s.height('poleWeathering', weathered.mul(0.0014));

      const sunBleach = smoothstep(2.0, 14.0, P.y);
      const poleCol = mix(baseAlbedo.mul(0.88), baseAlbedo.mul(1.06), sunBleach).mul(weathered.mul(0.08).add(1.0));
      col = mix(poleCol.mul(COBALT_SHADOW).mul(1.20), poleCol, cel.litBand);
      s.note('poleVerticalBleach');

      emissive = COBALT_SHADOW.mul(cel.shadowMask)
        .mul(lift * 0.44)
        .add(WARM_APRICOT.mul(cel.rim).mul(0.28));
      s.note('poleBacklitRim');

      rough = rangeMix(r.roughness, n01(weathered).mul(0.75).add(sunBleach.mul(0.15)));
      break;
    }

    case 'anime6r/ac-appliance-shell': {
      const louver = param(prm, 'louver', 0.0);
      const lift = param(prm, 'shadowLift', 0.36);
      const panelNoise = lutFbm(P.mul(4.2), 2);
      const slotWave = louver > 0.5 ? sin(P.y.mul(52.0)).mul(0.5).add(0.5).mul(aa(16)) : float(0);
      s.height('sheetMetalLouver', panelNoise.mul(0.0005).add(slotWave.mul(0.0016)));

      const body = baseAlbedo.mul(panelNoise.mul(0.05).add(1.0)).mul(float(1).sub(slotWave.mul(0.22)));
      // Clean two-tone anime cel transition (warm cream sunlit side vs periwinkle-cobalt shaded face)
      const crispLit = smoothstep(-0.08, 0.16, cel.ndl);
      const crispShadow = float(1).sub(crispLit);
      col = mix(body.mul(COBALT_SHADOW).mul(1.22), mix(body, WARM_APRICOT, cel.hotSun.mul(0.22)), crispLit);
      s.note('crispApplianceCel');

      emissive = COBALT_SHADOW.mul(crispShadow)
        .mul(lift * 0.45)
        .add(WARM_APRICOT.mul(cel.rim).mul(0.18));
      s.note('applianceCobaltBounce');

      rough = rangeMix(r.roughness, n01(panelNoise).mul(0.70).add(slotWave.mul(0.25)));
      break;
    }

    case 'anime6r/painterly-foliage': {
      const sunBoost = param(prm, 'sunBoost', 1.1);
      // UV.y encodes radial-upward crown height from painterlyFoliage.ts (fallback to normalWorld.y in LookDev)
      const crownH = saturate(uv().y.mul(0.55).add(normalWorld.y.mul(0.5).add(0.5).mul(0.45)));
      const leafDab = lutFbm(P.mul(2.1), 3);
      const microDab = lutCellEdge(P.mul(4.2)).mul(aa(4.2));
      s.height('painterlyLeafDabs', leafDab.mul(0.0022).add(microDab.mul(0.0014)));

      // Signature 3-stop Shinkai/Ghibli foliage ramp:
      // Cool teal-cobalt shadow -> lush saturated emerald midtone -> luminous warm yellow-green sunlit crown!
      const cShadow = c3('#255c7e');
      const cMid = mix(baseAlbedo, c3('#3ca164'), float(0.45));
      const cSun = c3('#daf25c');

      const sunFactor = saturate(cel.litBand.mul(0.62).add(crownH.mul(0.42)).add(leafDab.mul(0.22)));
      let folCol = mix(cShadow, cMid, smoothstep(0.14, 0.50, sunFactor));
      folCol = mix(folCol, cSun, smoothstep(0.56, 0.88, sunFactor).mul(sunBoost));
      // Subtle painterly brush dab variation
      col = folCol.mul(microDab.mul(0.12).add(0.94));
      s.note('threeStopShinkaiFoliageRamp');

      // Soft translucent golden-green sunlit rim + luminous teal-blue shadow underside
      emissive = c3('#2e6586')
        .mul(cel.shadowMask)
        .mul(0.22)
        .add(c3('#d9f076').mul(cel.rim).mul(0.26))
        .add(cSun.mul(cel.hotSun).mul(crownH).mul(0.10));
      s.note('foliageTranslucentRim');

      rough = rangeMix(r.roughness, n01(leafDab).mul(0.65).add(microDab.mul(0.35)));
      break;
    }

    case 'anime6r/stylized-ocean': {
      const foamShoreX = param(prm, 'foamShoreX', -2.2);
      const sparkleStr = param(prm, 'sparkleStrength', 0.85);
      // Elongated horizontal Shinkai coastal wave bands
      const waveCoord = vec3(P.x.mul(0.22), ANIME_TIME.mul(0.15), P.z.mul(0.68));
      const swell = lutFbm(waveCoord, 3);
      const sparkleNoise = lutCellDist(vec3(P.x.mul(0.9), ANIME_TIME.mul(0.2), P.z.mul(2.4)));
      s.height('stylizedWaveBands', swell.mul(0.0028).add(sparkleNoise.mul(0.0010)));

      // Turquoise shallow shore -> vivid cerulean-azure deep sea
      const inSea = smoothstep(foamShoreX + 0.15, foamShoreX - 0.15, P.x);
      const shoreDist = max(float(foamShoreX).sub(P.x), float(0));
      const depthT = mix(float(0.35), smoothstep(0.0, 48.0, shoreDist), inSea);
      const shallowCol = c3('#34c9e2');
      const deepCol = c3('#1679c4');
      let seaCol = mix(shallowCol, deepCol, depthT);

      // Horizontal wave crest color bands
      const waveBand = smoothstep(0.18, 0.62, n01(swell));
      seaCol = mix(seaCol.mul(0.86), mix(seaCol, c3('#7ce9fa'), float(0.42)), waveBand);

      // Crisp stylized shore foam band hugging ONLY the boardwalk seawall span (z in [-56, 14])
      const alongSeawall = smoothstep(-58.0, -53.5, P.z).mul(float(1).sub(smoothstep(13.0, 16.5, P.z)));
      const foam = inSea
        .mul(alongSeawall)
        .mul(float(1).sub(smoothstep(0.15, 2.3, shoreDist.add(swell.mul(1.0)))))
        .mul(smoothstep(0.22, 0.56, n01(swell)));
      col = mix(seaCol, c3('#f4fbff'), foam.mul(0.85));
      s.note('turquoiseDepthAndShoreFoam');

      // Shimmering Shinkai sun glints + Fresnel sky glow
      const F = fresnel(0.05);
      const glint = smoothstep(0.66, 0.88, float(1).sub(sparkleNoise)).mul(smoothstep(0.05, 0.45, n01(swell)));
      emissive = mix(c3('#1c8cd4'), SKY_CYAN, F)
        .mul(0.22)
        .add(WARM_APRICOT.mul(glint).mul(sparkleStr * 0.82))
        .add(c3('#eef9ff').mul(foam).mul(0.25));
      s.note('shimmeringSunGlints');

      rough = rangeMix(r.roughness, n01(swell).mul(0.60).add(foam.mul(0.35)));
      break;
    }

    case 'anime6r/coastal-headland': {
      const hazeStr = param(prm, 'hazeStrength', 0.42);
      const hillFbm = lutFbm(P.mul(0.08), 3);
      const treeDab = lutCellDist(P.mul(0.35));
      s.height('distantHillsideDabs', hillFbm.mul(0.003).add(treeDab.mul(0.0015)));

      const sunlitHill = mix(baseAlbedo, c3('#8ac794'), cel.litBand.mul(0.35).add(n01(hillFbm).mul(0.25)));
      const shadedHill = mix(sunlitHill.mul(c3('#3e6c8c')), c3('#476b99'), float(0.30));
      let hCol = mix(shadedHill, sunlitHill, cel.litBand);
      // Soft Shinkai luminous cyan-blue aerial perspective haze for distant bay ridges
      hCol = mix(hCol, c3('#8fd2f2'), float(hazeStr * 0.55));
      col = hCol;
      s.note('distantAerialHazeHillside');

      emissive = mix(c3('#5b85b8'), c3('#96d6f5'), float(0.55)).mul(hazeStr * 0.48);
      s.note('luminousHorizonLift');

      rough = rangeMix(r.roughness, n01(hillFbm).mul(0.70).add(treeDab.mul(0.25)));
      break;
    }

    default:
      throw new Error(`Unimplemented anime6r recipe "${recipeId}"`);
  }

  m.colorNode = col;
  m.roughnessNode = rough;
  m.normalNode = s.normal();
  m.emissiveNode = emissive;

  m.userData.recipe = recipeId;
  m.userData.layers = s.layers;
  m.userData.normalWrites = s.normalWrites;
  m.userData.lutBacked = true;

  return {
    material: m,
    roughness: rough,
    recipe: r,
    layers: s.layers,
    normalWrites: s.normalWrites,
    lutBacked: true,
    reflective,
  };
}
