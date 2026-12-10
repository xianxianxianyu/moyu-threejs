/**
 * anime6r/* procedural Makoto Shinkai / Ghibli painterly cel-gradient TSL recipes.
 *
 * Architectural contract (L1 + L2):
 * - 100% VolumeNoiseLUT-backed (`lutNoise`, `lutFbm`, `lutCellDist`, `lutCellEdge` from `@/runtime`) —
 *   zero heavy per-pixel 3D noise loops.
 * - Single-height Mikkelsen surface-gradient bump (`normalWrites === 1`).
 * - Spatially varying non-uniform roughness on every recipe (`roughness[1] > roughness[0]`).
 * - Shinkai brushwork temperature variation: warm sunlit apricot/salmon wash (`#f4b592`),
 *   warm cream-peach sunlit halation rim (`#ffd8b8`), and luminous cool lavender-cobalt
 *   shadows (`#5e6ea8`) — zero flat plastic surfaces or muddy black shadows.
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
  cameraPosition,
  faceDirection,
  attribute,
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
  normalize,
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
  /** Live DirtyPlanarReflector target for R5+ crisp wet boardwalk & terrace puddles. */
  reflection?: AnimeReflectionSource;
  /** When true, follow dynamic ANIME_SUN_DIR uniform (R5-R7 live mood switching); false fixes sunDir (R4 LookDev). */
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
 * Shared Makoto Shinkai Painterly Cel-Gradient & Sunlit Halation Shading Terms:
 * - Brush-modulated cel terminator between warm sunlit faces and luminous lavender-cobalt shadows
 * - Warm sunlit halation rim-wrap (`halationRim`) recreating afternoon atmospheric edge glow
 */
function animeCelTerms(sunDirNode: V, brushNoise: F) {
  const ndl = dot(normalWorld, sunDirNode);
  const warpedNdl = ndl.add(brushNoise.mul(0.085));
  const litBand = smoothstep(-0.14, 0.22, warpedNdl);
  const hotSun = smoothstep(0.36, 0.86, warpedNdl);
  const shadowMask = float(1).sub(litBand);
  const ndv = saturate(dot(normalView, positionViewDirection));
  const rim = pow(float(1).sub(ndv), 2.8).mul(smoothstep(-0.22, 0.48, ndl));
  // Signature Shinkai sunlit halation rim-wrap on building corners, balconies & white railings
  const upGrazing = smoothstep(-0.30, 0.75, normalWorld.y).mul(0.55).add(0.45);
  const halationRim = pow(float(1).sub(ndv), 2.15).mul(smoothstep(-0.14, 0.52, ndl)).mul(upGrazing);
  return { ndl, litBand, hotSun, shadowMask, rim, halationRim, ndv };
}

// Target Image #3 Chromatic Palette (Daytime After-Rain Rainbow <-> Golden Hour Sunset)
const COBALT_SHADOW_DAY = c3('#5e6ea8');
const VIOLET_DEEP_DAY = c3('#47548e');
const WARM_APRICOT_DAY = c3('#ffe9cf');
const HALATION_PEACH_DAY = c3('#ffd5b4');
const PEACH_BOUNCE_DAY = c3('#f4b592');
const SKY_CYAN_DAY = c3('#78d4f8');
const SKY_AZURE_DAY = c3('#198ad8');

const COBALT_SHADOW = mix(COBALT_SHADOW_DAY, c3('#5d4185'), ANIME_SUNSET_MIX);
const VIOLET_DEEP = mix(VIOLET_DEEP_DAY, c3('#432b6b'), ANIME_SUNSET_MIX);
const WARM_APRICOT = mix(WARM_APRICOT_DAY, c3('#ffc078'), ANIME_SUNSET_MIX);
const HALATION_PEACH = mix(HALATION_PEACH_DAY, c3('#ff9f6c'), ANIME_SUNSET_MIX);
const PEACH_BOUNCE = mix(PEACH_BOUNCE_DAY, c3('#ff885e'), ANIME_SUNSET_MIX);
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
      // Multi-scale painterly gouache brushwork & subtle horizontal wash sweeps
      const stroke = lutFbm(vec3(P.x.mul(bScale * 0.85), P.y.mul(bScale * 0.45), P.z.mul(bScale * 0.85)), 3);
      const wideWash = lutFbm(vec3(P.x.mul(0.28), P.y.mul(0.22), P.z.mul(0.24)), 2);
      const fineGrain = lutNoise(P.mul(11.5)).mul(aa(11.5));
      s.height('painterlyTrowel', stroke.mul(0.0015).add(fineGrain.mul(0.00045)));

      // Warm peach-apricot sunlit wash shifting organically across plaster facades (never flat!)
      const warmTint = mix(baseAlbedo.mul(vec3(1.08, 0.99, 0.91)), PEACH_BOUNCE.mul(1.08), float(0.32 * warmth));
      const litCol = mix(baseAlbedo, warmTint, cel.hotSun.mul(0.70).add(n01(wideWash).mul(0.30)));
      const brushCol = litCol.mul(stroke.mul(0.14).add(1.0));

      // Architectural crevice ink / AO under floor slab eaves & window sill drip lines
      const storyPhase = fract(P.y.sub(0.32).div(3.45));
      const underEaveAO = smoothstep(0.76, 0.98, storyPhase);
      const baseDamp = float(1).sub(smoothstep(0.0, 0.14, storyPhase));
      const dripStreak = smoothstep(0.10, 0.72, n01(lutFbm(vec3(P.x.mul(2.4), P.y.mul(0.38), P.z.mul(2.4)), 2)));
      const creviceAO = saturate(underEaveAO.mul(0.55).add(baseDamp.mul(0.25)).mul(dripStreak.mul(0.45).add(0.55)));
      const inkedLit = mix(brushCol, brushCol.mul(c3('#6a76a6')), creviceAO.mul(0.38));

      // Luminous lavender-cobalt shadow chromaticity (matches Image #3 shaded right facades!)
      const shdBase = mix(inkedLit.mul(COBALT_SHADOW).mul(1.18), VIOLET_DEEP, float(0.26));
      const shdCol = shdBase.mul(wideWash.mul(0.10).add(1.0));
      col = mix(shdCol, inkedLit, cel.litBand);
      s.note('celGradientPlaster');
      s.note('eaveCreviceInkAndWatercolorWash');

      // Luminous cool lavender-cobalt shadow bounce + signature Shinkai cream-peach sunlit halation rim
      emissive = mix(COBALT_SHADOW, PEACH_BOUNCE, float(0.16))
        .mul(cel.shadowMask)
        .mul(lift * 0.44)
        .add(HALATION_PEACH.mul(cel.halationRim).mul(0.38 * warmth))
        .add(WARM_APRICOT.mul(cel.rim).mul(0.18));
      s.note('shinkaiSunlitHalationRim');

      rough = rangeMix(r.roughness, n01(stroke).mul(0.58).add(creviceAO.mul(0.20)).add(n01(fineGrain).mul(0.22)));
      break;
    }

    case 'anime6r/weathered-concrete': {
      const seamScale = param(prm, 'seamScale', 1.0);
      const algaeY = param(prm, 'algaeY', 0.8);
      const lift = param(prm, 'shadowLift', 0.38);
      const macro = lutFbm(vec3(P.x.mul(0.42), P.y.mul(0.55), P.z.mul(0.28)), 3);
      const brushWash = lutFbm(vec3(P.x.mul(1.15), P.y.mul(0.85), P.z.mul(0.45)), 2);
      const grit = lutCellDist(P.mul(4.8)).mul(aa(4.8));

      // Painterly concrete expansion joints & masonry block reveals (softened organically with FBM breaks)
      const jx = abs(fract(P.x.mul(seamScale * 0.45).add(macro.mul(0.012))).sub(0.5));
      const jz = abs(fract(P.z.mul(seamScale * 0.38).add(macro.mul(0.010))).sub(0.5));
      const jy = abs(fract(P.y.mul(seamScale * 1.55)).sub(0.5));
      const jointBreak = smoothstep(-0.35, 0.30, brushWash);
      const seam = float(1).sub(smoothstep(0.006, 0.020, min(min(jx, jz), jy))).mul(aa(9)).mul(jointBreak.mul(0.55).add(0.45));
      s.height('concreteSeams', seam.mul(-0.0034).add(macro.mul(0.0018)).add(grit.mul(0.00075)));

      // Horizontal deck vs vertical retaining wall distinction
      const isTopDeck = smoothstep(0.55, 0.90, normalWorld.y);
      // Broad horizontal painterly brush sweeps across concrete slabs
      const horizSweep = lutFbm(vec3(P.x.mul(0.35), P.y.mul(0.4), P.z.mul(1.35)), 2);

      // Rich Shinkai warm sunlit apricot-salmon concrete wash (#f4b592) on horizontal sunlit terraces!
      const sunlitApricot = mix(c3('#f4b592'), c3('#e59c80'), n01(horizSweep).mul(0.55));
      const warmConcrete = mix(
        baseAlbedo.mul(macro.mul(0.15).add(1.0)),
        sunlitApricot,
        isTopDeck.mul(cel.litBand).mul(float(0.58).add(n01(brushWash).mul(0.26))),
      );
      // Crisp dark ink expansion joint lines + subtle worn curb scuff brightening near terrace edges (x ~ 1.5 / -2.2)
      const nearCurb = float(1).sub(smoothstep(0.05, 0.46, min(abs(P.x.sub(1.5)), abs(P.x.add(2.0)))));
      const scuffed = mix(warmConcrete, warmConcrete.mul(vec3(1.12, 1.08, 1.03)), nearCurb.mul(n01(brushWash)).mul(0.48));
      const inked = mix(scuffed, scuffed.mul(c3('#464f7a')), seam.mul(0.36));

      // Moisture darkening near building bases (x > 4.6 on terrace) & seawall tide line
      const wallBaseDamp = smoothstep(4.5, 6.1, P.x).mul(isTopDeck).mul(n01(macro).mul(0.55).add(0.45));
      const tide = float(1).sub(smoothstep(algaeY - 0.5, algaeY + 0.70, P.y)).mul(smoothstep(-1.5, 0.25, P.y));
      let coastalCol = mix(inked, inked.mul(c3('#586592')), wallBaseDamp.mul(0.34));
      coastalCol = mix(coastalCol, c3('#478792'), tide.mul(0.38));

      // Luminous cool lavender-cobalt shadow chromaticity (#5e6ea8) matching Image #3 foreground terrace!
      const shdCol = mix(coastalCol.mul(COBALT_SHADOW).mul(1.14), VIOLET_DEEP, float(0.28));
      col = mix(shdCol, coastalCol, cel.litBand);
      s.note('shinkaiApricotConcreteWash');
      s.note('coastalTideAndCurbWeathering');

      emissive = mix(COBALT_SHADOW, VIOLET_DEEP, float(0.22))
        .mul(cel.shadowMask)
        .mul(lift * 0.46)
        .add(PEACH_BOUNCE.mul(cel.hotSun).mul(isTopDeck).mul(0.14))
        .add(HALATION_PEACH.mul(cel.halationRim).mul(0.26));
      s.note('luminousLavenderCobaltShadow');

      rough = rangeMix(
        r.roughness,
        n01(macro).mul(0.48).add(seam.mul(0.24)).add(grit.mul(0.18)).sub(wallBaseDamp.mul(0.18)),
      );
      break;
    }

    case 'anime6r/boardwalk-planks': {
      const pw = param(prm, 'plankWidth', 0.24);
      const lift = param(prm, 'shadowLift', 0.38);

      // Longitudinal plank seams + staggered cross-plank butt joints (destroys mechanical infinite stripes!)
      const plankIdx = P.x.div(pw).floor();
      const px = fract(P.x.div(pw));
      const longGroove = float(1).sub(smoothstep(0.022, 0.068, min(px, float(1).sub(px)))).mul(aa(14));
      const endOffset = fract(sin(plankIdx.mul(12.9898)).mul(43758.5453));
      const pz = fract(P.z.mul(0.26).add(endOffset));
      const crossJoint = float(1).sub(smoothstep(0.008, 0.022, min(pz, float(1).sub(pz)))).mul(aa(12));
      const groove = max(longGroove, crossJoint.mul(0.75));

      // Painterly wood grain + broad Shinkai gouache temperature wash along boardwalk
      const grain = lutFbm(vec3(P.x.mul(7.2), P.y.mul(2.0), P.z.mul(0.55)), 3);
      const plankVar = lutNoise(vec3(plankIdx.mul(1.73), 0.5, P.z.mul(0.09)));
      const tempWash = lutFbm(vec3(P.x.mul(0.55), 0.3, P.z.mul(0.16)), 3);
      s.height('plankBevelGrain', groove.mul(-0.0036).add(grain.mul(0.0012)));

      // Rich sunlit warm apricot/salmon painterly wash (#f4b592) across boards
      const boardTone = mix(
        baseAlbedo.mul(plankVar.mul(0.11).add(1.0)),
        PEACH_BOUNCE.mul(1.08),
        float(0.38).add(n01(tempWash).mul(0.30)),
      );
      // Subtle moisture darkening near seawall curb (-X) & inner retaining wall base (+X)
      const edgeMoisture = saturate(
        float(1).sub(smoothstep(-1.98, -1.52, P.x)).mul(0.70).add(smoothstep(0.85, 1.38, P.x).mul(0.65)),
      ).mul(n01(tempWash).mul(0.45).add(0.55));
      // Subtle sunlit center-path wear & dark ink plank crevices
      const inkPlank = mix(
        boardTone.mul(grain.mul(0.09).add(1.0)),
        c3('#5b4d6e'),
        groove.mul(0.36),
      );
      const dampPlank = mix(inkPlank, inkPlank.mul(c3('#67709c')), edgeMoisture.mul(0.36));

      const sunLit = mix(dampPlank, dampPlank.mul(vec3(1.12, 1.03, 0.94)), cel.hotSun.mul(0.52));
      const shdCol = mix(sunLit.mul(COBALT_SHADOW).mul(1.16), VIOLET_DEEP, float(0.22));
      col = mix(shdCol, sunLit, cel.litBand);
      s.note('shinkaiApricotBoardwalkBrushwork');

      emissive = mix(COBALT_SHADOW, PEACH_BOUNCE, float(0.20))
        .mul(cel.shadowMask)
        .mul(lift * 0.44)
        .add(PEACH_BOUNCE.mul(cel.hotSun).mul(0.11))
        .add(HALATION_PEACH.mul(cel.halationRim).mul(0.16));
      s.note('warmApricotAndLavenderShadowBounce');

      rough = rangeMix(
        r.roughness,
        n01(grain).mul(0.55).add(groove.mul(0.25)).sub(edgeMoisture.mul(0.24)),
      );
      break;
    }

    case 'anime6r/wet-puddle-deck': {
      const sheen = param(prm, 'sheen', 0.88);
      const rScale = param(prm, 'rippleScale', 3.5);
      // Subtle crisp micro-ripples (never smearing mirror reflections into fog!)
      const rip = lutNoise(vec3(P.x.mul(rScale), P.y.mul(0.5), P.z.mul(rScale).add(ANIME_TIME.mul(0.22))));
      const rip2 = lutFbm(vec3(P.x.mul(rScale * 0.55), 1.3, P.z.mul(rScale * 0.55).sub(ANIME_TIME.mul(0.14))), 2);
      s.height('puddleRipples', rip.mul(0.00024).add(rip2.mul(0.00018)));

      const F = fresnel(0.06);
      const skyGrad = mix(SKY_AZURE, SKY_CYAN, saturate(F.mul(1.25).add(n01(rip2).mul(0.25))));

      if (env.reflection) {
        // R5+: RAZOR-SHARP organic rainwater puddles sampling live DirtyPlanarReflector
        //      + thin dark damp perimeter halo + crisp sunlit micro-ripple specular glints!
        reflective = true;
        m.userData.reflective = true;
        m.transparent = true;
        m.depthWrite = false;
        m.polygonOffset = true;
        m.polygonOffsetFactor = -1;
        m.polygonOffsetUnits = -1;

        const radDist = length(uv().sub(vec2(0.5, 0.5))).mul(2.0);
        const edgeWarp = lutFbm(vec3(P.x.mul(1.85), 0.35, P.z.mul(1.85)), 3);
        const fineEdge = lutNoise(vec3(P.x.mul(6.2), 0.7, P.z.mul(6.2)));
        const edgeField = radDist.add(edgeWarp.mul(0.32)).add(fineEdge.mul(0.08));

        // High-contrast razor-sharp liquid meniscus boundary (width 0.032 -> ZERO blurry milk clouds!)
        const waterCore = float(1).sub(smoothstep(0.60, 0.632, edgeField));
        // Thin dark damp deck rim hugging just outside the crisp puddle edge
        const dampOuter = float(1).sub(smoothstep(0.632, 0.74, edgeField));
        const dampHalo = saturate(dampOuter.sub(waterCore));
        // Crisp sunlit meniscus highlight hugging the inner edge of the puddle
        const meniscusRim = waterCore.mul(smoothstep(0.55, 0.61, edgeField)).mul(cel.litBand.mul(0.60).add(0.40));

        // Crisp planar mirror sampling with minimal micro-ripple offset
        const reflUv = vec2(float(1).sub(screenUV.x), screenUV.y).add(
          vec2(rip.mul(0.0016), rip2.mul(0.0012)),
        );
        const rawRefl = texture(env.reflection.texture, reflUv).rgb;
        // Preserve crisp mirror sky/rainbow/balcony contrast with luminous grazing reflection sheen
        const reflClamped = min(rawRefl, vec3(1.32, 1.32, 1.38));
        const crispRefl = mix(
          reflClamped.mul(vec3(0.98, 1.03, 1.09)),
          mix(SKY_CYAN, WARM_APRICOT, float(0.35)),
          F.mul(0.26).add(0.08),
        );

        // Deep wet slate-cobalt interior base reveals crisp reflection contrast even against bright decks
        const wetDepthTint = mix(c3('#314b80'), c3('#4d396e'), ANIME_SUNSET_MIX);
        const dampRimCol = mix(c3('#424a6e'), c3('#4c385e'), ANIME_SUNSET_MIX);
        const mirrorSurface = mix(wetDepthTint, crispRefl, saturate(F.mul(0.78).add(0.56)));

        // Anisotropic horizontal sunlit micro-ripple streaks (ZERO cellular polka dots!)
        const rippleStreak = lutFbm(
          vec3(P.x.mul(1.8), ANIME_TIME.mul(0.18), P.z.mul(11.5).add(rip.mul(0.6))),
          2,
        );
        const streakHighlight = smoothstep(0.46, 0.78, n01(rippleStreak))
          .mul(smoothstep(0.12, 0.68, n01(rip2)))
          .mul(F.mul(0.75).add(0.35));

        col = mix(dampRimCol, mirrorSurface, waterCore);
        emissive = crispRefl
          .mul(env.reflection.strength * 0.56)
          .mul(saturate(F.mul(0.55).add(0.42)))
          .mul(waterCore)
          .mul(sheen)
          .add(WARM_APRICOT.mul(streakHighlight.mul(0.46).add(meniscusRim.mul(0.28))).mul(waterCore));

        m.opacityNode = saturate(waterCore.mul(0.96).add(dampHalo.mul(0.34)));
        (m as THREE.MeshPhysicalNodeMaterial).specularIntensityNode = mix(float(0.30), float(1.0), waterCore);
        s.note('crispDirtyPlanarPuddleReflection');
        s.note('sharpOrganicMeniscusAndDampHalo');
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

      rough = rangeMix(r.roughness, n01(rip2).mul(0.65).add(float(1).sub(F).mul(0.35)));
      break;
    }

    case 'anime6r/painted-steel-railing': {
      const rimBoost = param(prm, 'rimBoost', 0.45);
      const lift = param(prm, 'shadowLift', 0.32);
      const coat = lutFbm(P.mul(3.2), 2);
      s.height('enamelMicroCoat', coat.mul(0.0004));

      const litCol = mix(baseAlbedo, WARM_APRICOT, cel.hotSun.mul(0.34)).mul(coat.mul(0.06).add(1.0));
      col = mix(litCol.mul(COBALT_SHADOW).mul(1.24), litCol, cel.litBand);
      s.note('enamelCelGradient');

      // Signature Shinkai warm cream-peach sunlit railing halation bloom (Image #3 lower-right railing!)
      emissive = COBALT_SHADOW.mul(cel.shadowMask)
        .mul(lift * 0.48)
        .add(HALATION_PEACH.mul(cel.halationRim).mul(rimBoost * 0.95))
        .add(WARM_APRICOT.mul(cel.rim).mul(rimBoost * 0.55));
      s.note('sunlitRailingHalationRim');

      rough = rangeMix(r.roughness, n01(coat).mul(0.75).add(0.12));
      break;
    }

    case 'anime6r/slate-awning-metal': {
      const ribFreq = param(prm, 'ribFreq', 8.0);
      const lift = param(prm, 'shadowLift', 0.34);
      const grain = lutFbm(vec3(P.x.mul(1.8), P.y.mul(2.0), P.z.mul(2.8)), 2);
      const rib = ribFreq > 0.1 ? sin(P.z.mul(ribFreq * 6.2831)).mul(0.5).add(0.5).mul(aa(ribFreq)) : float(0);
      s.height('corrugatedRibs', rib.mul(0.0024).add(grain.mul(0.0006)));

      // Crisp rib-trough indigo ink lines + sky-cyan sheen along rib crests
      const body = baseAlbedo
        .mul(grain.mul(0.10).add(1.0))
        .mul(mix(c3('#7e90be'), vec3(1.08, 1.10, 1.12), rib));
      const litBody = mix(body, SKY_CYAN, cel.hotSun.mul(0.28).add(fresnel(0.06).mul(0.22)));
      col = mix(body.mul(COBALT_SHADOW).mul(1.18), litBody, cel.litBand);
      s.note('slateAwningCelAndRibInk');

      emissive = COBALT_SHADOW.mul(cel.shadowMask)
        .mul(lift * 0.44)
        .add(HALATION_PEACH.mul(cel.halationRim).mul(0.30))
        .add(SKY_CYAN.mul(cel.rim).mul(0.14));
      s.note('awningHalationAndSkyRim');

      rough = rangeMix(r.roughness, n01(grain).mul(0.60).add(float(1).sub(rib).mul(0.38)));
      break;
    }

    case 'anime6r/recessed-anime-glass': {
      const skyReflect = param(prm, 'skyReflect', 0.65);
      const diagGlint = param(prm, 'diagGlint', 0.35);
      const wave = lutNoise(P.mul(1.4));
      s.height('glassPaneRipple', wave.mul(0.00018));

      const F = fresnel(0.07);
      // Layer 1: Deep cool cobalt-indigo interior tint, darkened under upper window eaves
      const paneY = fract(P.y.sub(0.32).div(3.45));
      const eaveShade = smoothstep(0.85, 0.35, paneY);
      const deepInterior = mix(c3('#15264a'), baseAlbedo.mul(0.88), eaveShade);

      // Layer 2: Subtle hinted warm interior / curtain depth (modulated per room so panes feel alive)
      const roomSeed = lutFbm(vec3(P.x.mul(0.22), P.y.mul(0.18), P.z.mul(0.24)), 2);
      const curtainFolds = sin(P.z.mul(14.0).add(P.x.mul(14.0)).add(roomSeed.mul(4.0))).mul(0.5).add(0.5);
      const warmInteriorMask = smoothstep(-0.15, 0.45, roomSeed)
        .mul(smoothstep(0.10, 0.55, paneY))
        .mul(float(1).sub(smoothstep(0.62, 0.88, paneY)));
      const interiorCol = mix(
        deepInterior,
        mix(c3('#a68b9c'), c3('#e5be9e'), curtainFolds.mul(0.55).add(0.25)),
        warmInteriorMask.mul(0.26),
      );

      // Layer 3: Layered coastal sky & soft drifting cloud reflection
      const skyGradY = saturate(paneY.mul(0.75).add(normalWorld.y.mul(0.25)).add(0.10));
      const cloudPatch = smoothstep(0.18, 0.68, n01(lutFbm(vec3(P.x.mul(0.32), P.y.mul(0.55), P.z.mul(0.28)), 2)));
      const skyRefl = mix(mix(c3('#1e529e'), SKY_CYAN, skyGradY), WARM_APRICOT, cloudPatch.mul(0.32));

      // Layer 4: Varied, crisp diagonal anime sky-reflection bands (per-bay offset -> no robotic repetition!)
      const bayOffset = lutNoise(vec3(P.x.mul(0.30), P.y.mul(0.25), P.z.mul(0.18))).mul(0.45);
      const diagCoord = fract(P.x.mul(0.28).add(P.y.mul(0.52)).add(P.z.mul(0.24)).add(bayOffset));
      const band1 = smoothstep(0.36, 0.39, diagCoord).mul(float(1).sub(smoothstep(0.43, 0.46, diagCoord)));
      const band2 = smoothstep(0.50, 0.515, diagCoord).mul(float(1).sub(smoothstep(0.535, 0.55, diagCoord))).mul(0.65);
      const glint = saturate(band1.add(band2)).mul(smoothstep(-0.2, 0.5, roomSeed).mul(0.55).add(0.45));

      col = mix(interiorCol, skyRefl, saturate(F.mul(0.70).add(0.18)));
      s.note('deepCobaltInteriorAndCurtainHint');
      s.note('layeredSkyAndVariedDiagonalGlint');

      emissive = skyRefl
        .mul(F.mul(0.52).add(0.12))
        .mul(skyReflect)
        .add(mix(SKY_CYAN, WARM_APRICOT, float(0.62)).mul(glint).mul(diagGlint * 0.52))
        .add(HALATION_PEACH.mul(cel.halationRim).mul(0.14));

      rough = rangeMix(r.roughness, n01(wave).mul(0.60).add(float(1).sub(F).mul(0.40)));
      break;
    }

    case 'anime6r/utility-concrete-metal': {
      const metallic = param(prm, 'metallic', 0.0);
      const lift = param(prm, 'shadowLift', 0.34);
      m.metalness = metallic;
      const weathered = lutFbm(vec3(P.x.mul(2.5), P.y.mul(0.55), P.z.mul(2.5)), 3);
      s.height('poleWeathering', weathered.mul(0.0014));

      const sunBleach = smoothstep(2.0, 14.0, P.y);
      const poleCol = mix(baseAlbedo.mul(0.86), baseAlbedo.mul(1.08), sunBleach).mul(weathered.mul(0.10).add(1.0));
      const litPole = mix(poleCol, poleCol.mul(vec3(1.08, 1.01, 0.94)), cel.hotSun.mul(0.40));
      col = mix(poleCol.mul(COBALT_SHADOW).mul(1.22), litPole, cel.litBand);
      s.note('poleVerticalBleachAndStreaks');

      emissive = COBALT_SHADOW.mul(cel.shadowMask)
        .mul(lift * 0.46)
        .add(HALATION_PEACH.mul(cel.halationRim).mul(0.38))
        .add(WARM_APRICOT.mul(cel.rim).mul(0.24));
      s.note('poleBacklitHalationRim');

      rough = rangeMix(r.roughness, n01(weathered).mul(0.75).add(sunBleach.mul(0.15)));
      break;
    }

    case 'anime6r/ac-appliance-shell': {
      const louver = param(prm, 'louver', 0.0);
      const lift = param(prm, 'shadowLift', 0.36);
      const panelNoise = lutFbm(P.mul(4.2), 2);
      const slotWave = louver > 0.5 ? sin(P.y.mul(52.0)).mul(0.5).add(0.5).mul(aa(16)) : float(0);
      s.height('sheetMetalLouver', panelNoise.mul(0.0005).add(slotWave.mul(0.0018)));

      const body = baseAlbedo
        .mul(panelNoise.mul(0.08).add(1.0))
        .mul(float(1).sub(slotWave.mul(0.30)));
      // Clean two-tone anime cel transition (warm sunlit cream-peach vs luminous periwinkle-cobalt)
      const crispLit = smoothstep(-0.08, 0.16, cel.ndl);
      const crispShadow = float(1).sub(crispLit);
      col = mix(body.mul(COBALT_SHADOW).mul(1.24), mix(body, WARM_APRICOT, cel.hotSun.mul(0.28)), crispLit);
      s.note('crispApplianceCel');

      emissive = COBALT_SHADOW.mul(crispShadow)
        .mul(lift * 0.46)
        .add(HALATION_PEACH.mul(cel.halationRim).mul(0.30))
        .add(WARM_APRICOT.mul(cel.rim).mul(0.16));
      s.note('applianceCobaltBounceAndHalation');

      rough = rangeMix(r.roughness, n01(panelNoise).mul(0.68).add(slotWave.mul(0.28)));
      break;
    }

    case 'anime6r/painterly-foliage': {
      const sunBoost = param(prm, 'sunBoost', 1.1);
      const leafDab = lutFbm(P.mul(2.4), 3);
      const microDab = lutCellEdge(P.mul(4.8)).mul(aa(4.8));
      s.height('painterlyLeafDabs', leafDab.mul(0.0020).add(microDab.mul(0.0012)));

      // Target Image #3 3-stop Ghibli/Shinkai foliage cascade:
      // Deep interior & underside -> cool jade-teal (#1d5d66)
      // Mid-canopy -> fresh sunlit emerald (#62b859)
      // Sunlit upper-outer clusters -> luminous warm lime-gold (#dff283)
      const cDeep = mix(c3('#19535e'), c3('#223456'), ANIME_SUNSET_MIX.mul(0.55));
      const cMid = mix(mix(baseAlbedo, c3('#62b859'), float(0.64)), c3('#6c904a'), ANIME_SUNSET_MIX.mul(0.35));
      const cSun = mix(c3('#dff283'), c3('#f5d878'), ANIME_SUNSET_MIX.mul(0.65));

      let crownH: F;
      let radialShell: F;
      let folNdl: F;
      let lobeTipGlow: F = float(0.5);

      if (env.useDynamicSun) {
        // Real scene InstancedMesh leaf-cluster rosettes with per-instance canopy exposure & dome normal transfer!
        const aCanopy = attribute('aCanopy', 'vec3');
        const aDomeNormal = attribute('aDomeNormal', 'vec3');
        crownH = aCanopy.x;
        radialShell = aCanopy.y;
        const instSeed = aCanopy.z;

        // Canopy-center outward normal transfer (immune to DoubleSide backface flipping & safe if attribute absent!)
        folNdl = dot(normalize(aDomeNormal.add(normalWorld.mul(0.001))), sunDirNode).add(leafDab.mul(0.14));

        // Procedural 7-lobe scalloped painterly leaf-spray silhouette cutout in local card UV space!
        const pUv = uv().sub(vec2(0.5, 0.5));
        const d0 = length(pUv.sub(vec2(0.0, 0.16))).div(0.22);
        const d1 = length(pUv.sub(vec2(-0.19, 0.10))).div(0.19);
        const d2 = length(pUv.sub(vec2(0.19, 0.11))).div(0.19);
        const d3 = length(pUv.sub(vec2(-0.24, -0.06))).div(0.18);
        const d4 = length(pUv.sub(vec2(0.23, -0.05))).div(0.18);
        const d5 = length(pUv.sub(vec2(-0.11, -0.18))).div(0.18);
        const d6 = length(pUv.sub(vec2(0.12, -0.17))).div(0.18);
        const lobeDist = min(min(d0, min(d1, d2)), min(min(d3, d4), min(d5, d6)));

        // Break lobe perimeter with crisp multi-frequency VolumeNoiseLUT for hand-painted leaf-tip serration
        const edgeWarp = lutFbm(P.mul(4.8), 2).mul(0.28).add(lutNoise(P.mul(12.5)).mul(0.15));
        const dWarped = lobeDist.add(edgeWarp);
        const leafAlpha = float(1).sub(smoothstep(0.72, 1.02, dWarped));

        m.alphaTest = 0.46;
        m.opacityNode = leafAlpha;
        // Outer scalloped leaf tips catch extra luminous lime-gold brush flecks
        lobeTipGlow = smoothstep(0.28, 0.80, lobeDist).mul(instSeed.mul(0.45).add(0.55));
        s.note('scallopedPainterlyLeafClusterCutout');
      } else {
        // R4 LookDev specimen fallback (opaque sphere/cube/plate without instanced aCanopy attribute)
        crownH = saturate(uv().y.mul(0.55).add(normalWorld.y.mul(0.5).add(0.5).mul(0.45)));
        radialShell = float(0.68);
        folNdl = cel.ndl.add(leafDab.mul(0.10));
      }

      const litLeaf = smoothstep(-0.26, 0.30, folNdl);
      const hotLeaf = smoothstep(0.16, 0.72, folNdl);
      const shadowLeaf = float(1).sub(litLeaf);

      // Drive rich 3-stop cascade: deep jade-teal underside -> fresh emerald mid -> glowing lime-gold sunlit upper crown!
      const sunFactor = saturate(
        litLeaf.mul(0.48)
          .add(crownH.mul(0.36))
          .add(radialShell.mul(0.28))
          .add(leafDab.mul(0.15))
          .sub(float(0.10)),
      );

      let folCol = mix(cDeep, cMid, smoothstep(0.15, 0.48, sunFactor));
      folCol = mix(folCol, cSun, smoothstep(0.46, 0.80, sunFactor).mul(sunBoost));
      // Subtle brushstroke leaf-tip highlight accents + interior pocket darkening
      const pocketAO = mix(float(0.70), float(1.08), radialShell);
      col = folCol
        .mul(pocketAO)
        .mul(microDab.mul(0.12).add(0.94))
        .add(cSun.mul(lobeTipGlow).mul(hotLeaf).mul(radialShell).mul(0.16));
      s.note('threeStopShinkaiFoliageCascade');

      // Luminous jade-teal shadow depth + backlit translucent warm lime-gold outer fringe glow!
      emissive = cDeep
        .mul(shadowLeaf)
        .mul(0.24)
        .add(cSun.mul(cel.rim).mul(radialShell).mul(0.32))
        .add(cSun.mul(hotLeaf).mul(crownH).mul(radialShell).mul(0.26));
      s.note('foliageTranslucentSunlitFringe');

      rough = rangeMix(r.roughness, n01(leafDab).mul(0.62).add(microDab.mul(0.38)));
      break;
    }

    case 'anime6r/stylized-ocean': {
      const foamShoreX = param(prm, 'foamShoreX', -2.2);
      const sparkleStr = param(prm, 'sparkleStrength', 0.85);

      const viewVec = cameraPosition.sub(P);
      const camDist = length(viewVec);
      const viewDir = normalize(viewVec);
      const nearFade = float(1).sub(smoothstep(35.0, 260.0, camDist));
      const horizonFade = smoothstep(85.0, 520.0, camDist);

      // Anisotropic horizontal painterly wave brushstrokes (attenuated with distance to avoid TV static!)
      const waveCoord = vec3(P.x.mul(0.15).add(ANIME_TIME.mul(0.06)), ANIME_TIME.mul(0.12), P.z.mul(0.62));
      const swell = lutFbm(waveCoord, 3);
      const subWave = lutNoise(vec3(P.x.mul(0.45), ANIME_TIME.mul(0.18), P.z.mul(1.65))).mul(nearFade);
      s.height('stylizedWaveBands', swell.mul(0.0026).add(subWave.mul(0.0010)));

      // Rich coastal depth color transition (Image #3 left ocean):
      // Clear turquoise-aqua (#2ec7e8) near seawall -> vibrant cerulean (#198ad8) mid-bay -> misty pale azure horizon!
      const inSea = smoothstep(foamShoreX + 0.12, foamShoreX - 0.12, P.x);
      const shoreDist = max(float(foamShoreX).sub(P.x), float(0));
      const depthT = mix(float(0.35), smoothstep(0.0, 28.0, shoreDist), inSea);
      const shallowCol = mix(c3('#22c2e6'), c3('#d98478'), ANIME_SUNSET_MIX.mul(0.45));
      const midBayCol = mix(c3('#1480d4'), c3('#474c8f'), ANIME_SUNSET_MIX.mul(0.65));
      const horizonCol = mix(c3('#90d8f8'), c3('#f5b48c'), ANIME_SUNSET_MIX.mul(0.85));

      let seaCol = mix(shallowCol, midBayCol, depthT);
      // Stepped painterly horizontal wave-brush ridges (deep cerulean troughs vs bright aqua sunlit crests)
      const waveBand = smoothstep(0.22, 0.62, n01(swell.add(subWave.mul(0.35))));
      seaCol = mix(seaCol.mul(0.78), mix(seaCol, c3('#6ce6fb'), float(0.42)), waveBand.mul(float(0.40).add(nearFade.mul(0.60))));
      // Smooth misty pale azure horizon compression
      seaCol = mix(seaCol, horizonCol, horizonFade.mul(0.64));

      // Delicate animated organic white foam streaks & breaking ripples hugging the seawall edge (z in [-56, 14])
      const alongSeawall = smoothstep(-57.0, -52.0, P.z).mul(float(1).sub(smoothstep(12.5, 16.0, P.z)));
      const surge = sin(P.z.mul(0.38).add(ANIME_TIME.mul(1.2))).mul(0.24);
      const foamLace = lutCellEdge(vec3(P.x.mul(1.6), ANIME_TIME.mul(0.10), P.z.mul(0.85)));
      const primaryFoam = inSea
        .mul(alongSeawall)
        .mul(float(1).sub(smoothstep(0.12, 1.75, shoreDist.add(swell.mul(0.70)).add(surge))))
        .mul(smoothstep(0.12, 0.46, n01(swell).add(foamLace.mul(0.42))));
      const secondaryStreak = inSea
        .mul(alongSeawall)
        .mul(smoothstep(1.2, 1.85, shoreDist))
        .mul(float(1).sub(smoothstep(2.1, 3.6, shoreDist.add(swell.mul(0.85)))))
        .mul(smoothstep(0.44, 0.68, n01(swell)))
        .mul(0.62);
      const foam = saturate(primaryFoam.add(secondaryStreak));
      col = mix(seaCol, c3('#f6fdff'), foam.mul(0.92));
      s.note('turquoiseToCeruleanDepthAndLacyFoam');

      // Directional horizontal Shinkai sunlit water-sparkle dashes (crisp & painterly — zero TV static!)
      const F = fresnel(0.04);
      const halfVec = normalize(sunDirNode.add(viewDir));
      const specPath = pow(saturate(dot(normalize(vec3(swell.mul(0.16), float(1.0), subWave.mul(0.12))), halfVec)), 12.0);
      const glintStreak = lutFbm(vec3(P.x.mul(0.28), ANIME_TIME.mul(0.22), P.z.mul(2.8)), 2);
      const crispSparkle = smoothstep(0.56, 0.80, n01(glintStreak))
        .mul(smoothstep(0.36, 0.70, n01(swell)))
        .mul(specPath.mul(1.65).add(nearFade.mul(0.38)));

      emissive = mix(midBayCol, SKY_CYAN, F)
        .mul(0.16)
        .add(WARM_APRICOT.mul(crispSparkle).mul(sparkleStr * 0.92))
        .add(c3('#eefaff').mul(foam).mul(0.34));
      s.note('directionalSunlitWaterSparkles');

      rough = rangeMix(r.roughness, n01(swell).mul(0.55).add(foam.mul(0.40)));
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
