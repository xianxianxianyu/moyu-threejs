/**
 * vice7r/* procedural PBR recipes (TSL, world-space, no UV-tiled textures).
 *
 * Composition contract: every recipe accumulates height contributions from its layers into one
 * Surface, and the normal is written exactly once from that summed height (surface-gradient bump,
 * Mikkelsen 2010, with world-unit derivatives so slopes are physical). Layers never overwrite a
 * previous normal. Every recipe drives roughness from a node with spatial variation.
 */
import * as THREE from 'three/webgpu';
import {
  float, vec2, vec3, mix, clamp, smoothstep, step, positionWorld, positionLocal, normalWorld, normalView, positionView,
  positionViewDirection, faceDirection, cameraPosition, mx_cell_noise_float,
  fract, abs, sin, cos, pow, min, dot, time, length, fwidth, mod, floor, atan, sign, uniform, screenUV, texture, uv, normalize, saturate, attribute,
} from 'three/tsl';
import type { Node } from 'three/webgpu';
import { lutCellDist, lutFbm, lutNoise } from '@/runtime';
import manifest from '../manifest.json';
import ds from '@/design-system/vice-7r.json';

type F = Node<'float'>;
type V = Node<'vec3'>;
/** sRGB hex -> linear vec3 constant (THREE.Color converts to the linear working space). */
const c3 = (hex: string): V => {
  const c = new THREE.Color(hex);
  return vec3(c.r, c.g, c.b);
};

// ------------------------------------------------------------------ manifest boundary
export interface RecipeDef {
  id: string;
  class: 'dielectric' | 'metal' | 'glass' | 'emissive' | 'foliage';
  physical: boolean;
  roughness: [number, number];
  metalness: number;
  clearcoat?: number;
  clearcoatRoughness?: [number, number];
  opacity?: [number, number];
  intensity?: [number, number];
  layers: string[];
  description: string;
}

function range(v: unknown, what: string): [number, number] {
  if (!Array.isArray(v) || v.length !== 2 || typeof v[0] !== 'number' || typeof v[1] !== 'number' || v[0] > v[1]) throw new Error(`vice7r manifest: ${what} must be [lo, hi]`);
  return [v[0], v[1]];
}

/** Parse every `vice7r/*` entry of src/materials/manifest.json once. */
function parseRecipes(raw: Record<string, unknown>): Map<string, RecipeDef> {
  const out = new Map<string, RecipeDef>();
  for (const [id, entry] of Object.entries(raw)) {
    if (!id.startsWith('vice7r/')) continue;
    const e = entry as { class?: unknown; physical?: unknown; base?: Record<string, unknown>; layers?: unknown; description?: unknown };
    const cls = e.class;
    if (cls !== 'dielectric' && cls !== 'metal' && cls !== 'glass' && cls !== 'emissive' && cls !== 'foliage') throw new Error(`${id}: bad class`);
    const b = e.base ?? {};
    if (typeof b.metalness !== 'number') throw new Error(`${id}: base.metalness`);
    if (!Array.isArray(e.layers) || !e.layers.every((l) => typeof l === 'string')) throw new Error(`${id}: layers`);
    out.set(id, {
      id, class: cls, physical: e.physical === true, roughness: range(b.roughness, `${id}.roughness`), metalness: b.metalness,
      clearcoat: typeof b.clearcoat === 'number' ? b.clearcoat : undefined,
      clearcoatRoughness: b.clearcoatRoughness ? range(b.clearcoatRoughness, `${id}.clearcoatRoughness`) : undefined,
      opacity: b.opacity ? range(b.opacity, `${id}.opacity`) : undefined,
      intensity: b.intensity ? range(b.intensity, `${id}.intensity`) : undefined,
      layers: e.layers as string[], description: String(e.description ?? ''),
    });
  }
  return out;
}

export const RECIPES = parseRecipes(manifest as Record<string, unknown>);
export type RecipeId = string;

// ------------------------------------------------------------------ shared nodes
export const WETNESS = uniform(ds.modes.pbr.wetness);
/** 0 for gated still renders (deterministic), 1 in the interactive showcase: neon hum, candle flicker, frond breeze. */
export const ANIMATE = uniform(0);
/** Vertex attribute carrying a mesh's pre-merge local position on R7 render proxies. */
export const ASSET_LOCAL_ATTR = 'assetLocal';
const P = positionWorld;
const n01 = (x: F): F => x.mul(0.5).add(0.5);
const noise = (p: V): F => lutNoise(p);
const fbm = (p: V, oct = 3): F => lutFbm(p, oct);
const worley = (p: V): F => lutCellDist(p);
/** Fade a pattern of spatial frequency `freq` (1/m) once a pixel covers more than ~1/(1.4 freq) metres. */
const aa = (freq: number) => clamp(float(1).sub(length(fwidth(P)).mul(freq * 0.7)), 0, 1);
/** Surface curvature in 1/m from screen derivatives (bevelled edges light up). */
const curvature = () => length(fwidth(normalWorld)).div(length(fwidth(P)).add(1e-4));
const fresnel = (f0: number) => {
  const ndv = saturate(dot(normalView, positionViewDirection));
  return float(f0).add(pow(float(1).sub(ndv), 5).mul(1 - f0));
};

/** Surface-gradient bump from a world-unit height field; perturbs the interpolated view normal. */
function bumpNormal(h: F): V {
  const dpdx = positionView.dFdx(), dpdy = positionView.dFdy();
  const nrm = normalView;
  const r1 = dpdy.cross(nrm), r2 = nrm.cross(dpdx);
  const det = dpdx.dot(r1).mul(faceDirection);
  const grad = det.sign().mul(h.dFdx().mul(r1).add(h.dFdy().mul(r2)));
  return det.abs().mul(nrm).sub(grad).normalize();
}

class Surface {
  readonly layers: string[] = [];
  normalWrites = 0;
  private h: F = float(0);
  height(layer: string, h: F) { this.h = this.h.add(h); this.layers.push(layer); }
  note(layer: string) { this.layers.push(layer); }
  normal(): V { this.normalWrites++; return bumpNormal(this.h); }
}

export interface ReflectionSource { texture: THREE.Texture; spread: number; taps: number; strength: number }
/** `stage`: pipeline round the materials are built for; R6+ (stage >= 6) enables the R5-audit fixes, earlier rounds stay reproducible. */
export interface RecipeEnv { reflection?: ReflectionSource; sunDir: THREE.Vector3; stage?: number }
export interface SlotInput { albedo: string; emissive?: string; intensity?: number; params: Record<string, number | number[]> }

export interface BuiltMaterial {
  material: THREE.MeshStandardNodeMaterial;
  roughness: F;
  recipe: RecipeDef;
  layers: string[];
  normalWrites: number;
  reflective: boolean;
}

/** Vertically streaked planar-reflection lookup (wet-road elongation), `spread` in screen-uv per tap. */
function reflectionLookup(src: ReflectionSource, distort: Node<'vec2'>, spreadMul: F, jitter: boolean): V {
  // R6: per-pixel hash jitter along the streak axis dissolves the regular tap banding into fine grain
  const j = jitter ? mx_cell_noise_float(vec3(floor(screenUV.mul(vec2(1280, 720))), 0)).sub(0.5).mul(spreadMul).mul(src.spread * 1.6) : float(0);
  const base = vec2(float(1).sub(screenUV.x), screenUV.y.add(j)).add(distort);
  const w = [0.05, 0.1, 0.17, 0.36, 0.17, 0.1, 0.05].slice(3 - (src.taps >> 1), 4 + (src.taps >> 1));
  const norm = w.reduce((a, b) => a + b, 0);
  let acc: V = vec3(0);
  w.forEach((wk, i) => {
    const k = i - (w.length >> 1);
    acc = acc.add(texture(src.texture, base.add(vec2(0, spreadMul.mul(src.spread * k)))).rgb.mul(wk / norm));
  });
  return acc;
}

/** Lagarde-style porosity wetting: darken diffuse by porosity, pull roughness toward a water film. */
function wetten(col: V, rough: F, porosity: number, amount: F): [V, F] {
  return [col.mul(mix(float(1), float(1 - 0.6 * porosity), amount)), mix(rough, rough.mul(0.35 + 0.4 * (1 - porosity)), amount)];
}

const rangeMix = (r: [number, number], t: F): F => mix(float(r[0]), float(r[1]), saturate(t));
const param = (p: SlotInput['params'], k: string, d: number) => (typeof p[k] === 'number' ? (p[k] as number) : d);

/** Build one material for a design-system slot from its vice7r recipe. */
export function buildRecipe(recipeId: RecipeId, slot: SlotInput, env: RecipeEnv): BuiltMaterial {
  const r = RECIPES.get(recipeId);
  if (!r) throw new Error(`unknown recipe ${recipeId}`);
  const s = new Surface();
  const prm = slot.params;
  const stage6 = (env.stage ?? 5) >= 6;
  // R7 renders a merged proxy (geometry baked to world space); recipes that pattern in an asset's own frame read the
  // pre-merge local position from the `assetLocal` attribute instead (the proxy fills it, see scenes/005/optimize.ts)
  const stage7 = (env.stage ?? 5) >= 7;
  const localPos: V = stage7 ? attribute<'vec3'>(ASSET_LOCAL_ATTR, 'vec3') : positionLocal;
  // planar-reflection receivers need MeshPhysical for specularIntensity (env specular hands over to the mirror)
  const receiver = !!env.reflection && (recipeId === 'vice7r/asphalt-wet' || recipeId === 'vice7r/road-paint' || (recipeId === 'vice7r/concrete-curb' && param(prm, 'gutter', 0) === 1));
  const physical = r.physical || r.class === 'glass' || receiver;
  const m = physical ? new THREE.MeshPhysicalNodeMaterial() : new THREE.MeshStandardNodeMaterial();
  m.metalness = r.metalness;
  if (stage7 && (recipeId === 'vice7r/tire-rubber' || recipeId === 'vice7r/palm-frond')) m.userData.assetLocal = true;
  if (r.class === 'foliage') m.side = THREE.DoubleSide;
  const albedo = c3(slot.albedo);
  let col: V = albedo;
  let rough: F = float(r.roughness[1]);
  let emissive: V | undefined;
  let reflective = false;
  const reflect = (weight: F, distort: Node<'vec2'>, spreadMul: F) => {
    if (!env.reflection) return;
    reflective = true;
    const refl = reflectionLookup(env.reflection, distort, spreadMul, stage6);
    if (stage6) {
      // R6: Schlick F0 0.04; the mirror only takes over env specular in proportion to its own Fresnel, so steep
      // overhead views keep the PMREM sky sheen instead of going black outside the lamp pools
      const F = fresnel(0.04);
      emissive = (emissive ?? vec3(0)).add(refl.mul(F).mul(weight).mul(env.reflection.strength));
      (m as THREE.MeshPhysicalNodeMaterial).specularIntensityNode = float(1).sub(weight.mul(F).mul(0.9));
    } else {
      emissive = (emissive ?? vec3(0)).add(refl.mul(fresnel(0.02)).mul(weight).mul(env.reflection.strength));
      (m as THREE.MeshPhysicalNodeMaterial).specularIntensityNode = float(1).sub(weight.mul(0.85));
    }
  };

  switch (recipeId) {
    case 'vice7r/stucco-pastel': {
      const kind = param(prm, 'kind', 0); // 0 body, 1 trim, 2 accent
      const fine = fbm(P.mul(9), 3).mul(aa(9));
      const trowel = worley(P.mul(2.2)).mul(aa(2.2));
      s.height('trowelBump', fine.mul(0.0012).add(trowel.mul(0.0022)));
      const macro = fbm(P.mul(0.35), 3);
      col = albedo.mul(macro.mul(kind === 1 ? 0.035 : 0.07).add(1));
      col = mix(col, col.mul(vec3(1.05, 0.98, 0.93)), n01(noise(P.mul(0.12))).mul(0.6));
      s.note('macroVariation');
      const y = P.y;
      const dl = mod(float(6.94).sub(y), 3.3); // metres below the nearest eyebrow ledge above
      const zone = smoothstep(0.02, 0.12, dl).mul(float(1).sub(smoothstep(0.35, 1.7, dl))).mul(smoothstep(4.4, 4.7, y));
      const streak = smoothstep(0.35, 0.8, n01(noise(vec3(P.x.mul(9), y.mul(0.35), P.z.mul(9)))));
      const drip = zone.mul(streak);
      col = mix(col, col.mul(vec3(0.74, 0.74, 0.77)), drip.mul(0.6));
      s.note('dripStreaks');
      const edge = smoothstep(3, 12, curvature()).mul(smoothstep(0.45, 0.7, n01(noise(P.mul(7)))));
      col = mix(col, c3('#f7f1e7'), edge.mul(0.55));
      s.height('edgeWear', edge.mul(-0.0006));
      const yb = y.sub(0.15);
      const grime = float(1).sub(smoothstep(0.0, float(0.45).add(n01(noise(P.mul(1.7))).mul(0.5)), yb)).mul(smoothstep(-0.05, 0.02, yb));
      col = mix(col, col.mul(vec3(0.5, 0.47, 0.44)), grime.mul(0.75));
      s.note('baseGrime');
      rough = rangeMix(r.roughness, n01(fbm(P.mul(4), 2)).mul(0.7).add(drip.mul(0.2)).add(0.15));
      [col, rough] = wetten(col, rough, 0.35, WETNESS.mul(grime.mul(0.8).add(drip.mul(0.4)).add(0.08)));
      s.note('wetDarkening');
      break;
    }
    case 'vice7r/asphalt-wet': {
      const forced = param(prm, 'puddle', 0) === 1;
      const agg = worley(P.mul(38));
      const speck = float(1).sub(smoothstep(0.08, 0.3, agg)).mul(aa(38));
      const fine = fbm(P.mul(70), 2).mul(aa(70));
      const macro = fbm(P.mul(0.25), 3);
      const low = float(1).sub(smoothstep(0.004, 0.045, P.y));
      const pud = forced ? float(1) : smoothstep(0.55, 0.64, n01(fbm(vec3(P.x.mul(0.45), 0, P.z.mul(0.3)), 3)).add(low.mul(0.3)));
      s.height('aggregateBump', speck.mul(0.004).add(fine.mul(0.0012)).mul(float(1).sub(pud)));
      col = albedo.mul(macro.mul(0.12).add(1)).add(speck.mul(0.045));
      const dry = rangeMix([0.72, 0.9], n01(fine).add(speck.mul(-0.3)));
      [col, rough] = wetten(col, dry, stage6 ? 0.72 : 0.9, WETNESS);
      s.note('porosityWetness');
      const ripple = noise(P.mul(vec3(3, 0, 3)));
      const pudRough = rangeMix([0.03, 0.08], n01(ripple));
      rough = mix(rough, pudRough, pud);
      col = mix(col, col.mul(0.45), pud);
      s.note('crownPuddles');
      const weight = pud.add(float(1).sub(pud).mul(WETNESS).mul(0.32));
      reflect(weight, vec2(ripple.mul(0.0025), 0), float(1).sub(pud.mul(0.85)));
      if (env.reflection) s.note('planarReflection');
      break;
    }
    case 'vice7r/terrazzo-sidewalk': {
      const interior = param(prm, 'interior', 0) === 1;
      const cell = mx_cell_noise_float(floor(P.mul(55)));
      const fleck = step(0.86, cell).mul(aa(55));
      const tint = mix(c3('#f1ebe2'), c3('#d98f7c'), step(0.5, mx_cell_noise_float(floor(P.mul(55)).add(7.3))));
      col = mix(albedo.mul(fbm(P.mul(0.8), 2).mul(0.05).add(1)), tint, fleck.mul(0.7));
      s.note('aggregateFlecks');
      const jx = abs(fract(P.x.div(1.5)).sub(0.5)).mul(1.5), jz = abs(fract(P.z.div(1.5)).sub(0.5)).mul(1.5);
      const joint = interior ? float(0) : float(1).sub(smoothstep(0.004, 0.012, min(float(0.75).sub(jx), float(0.75).sub(jz)))).mul(aa(30));
      s.height('expansionJoints', joint.mul(-0.004).add(fleck.mul(0.0003)).add(fbm(P.mul(25), 2).mul(aa(25)).mul(0.0005)));
      col = mix(col, col.mul(0.55), joint.mul(0.8));
      rough = rangeMix(interior ? [0.35, 0.5] : [0.62, 0.88], n01(fbm(P.mul(3), 2)).add(joint.mul(0.3)));
      if (!interior) {
        const damp = smoothstep(0.42, 0.7, n01(fbm(P.mul(0.6), 3)));
        [col, rough] = wetten(col, rough, 0.6, WETNESS.mul(damp.mul(0.85).add(0.15)));
        s.note('dampPatches');
        const wx = prm.wearX as number[] | undefined;
        if (wx) {
          const wear = smoothstep(wx[1], wx[0] + 0.4, P.x).mul(n01(fbm(P.mul(0.9), 2)).mul(0.5).add(0.5));
          rough = mix(rough, rough.mul(0.6), wear);
          col = mix(col, col.mul(1.06), wear.mul(0.5));
        }
        s.note('frontageWear');
      }
      break;
    }
    case 'vice7r/road-paint': {
      const wear = smoothstep(0.58, 0.86, n01(fbm(P.mul(vec3(2.2, 1, 6)), 3))).add(smoothstep(0.72, 0.9, n01(noise(P.mul(26)))).mul(aa(26)).mul(0.5));
      col = mix(albedo, c3('#2c2f35'), saturate(wear).mul(0.55));
      s.note('paintWear');
      s.height('paintThickness', float(1).sub(wear).mul(0.0012).add(fbm(P.mul(40), 2).mul(aa(40)).mul(0.0004)));
      rough = rangeMix(r.roughness, n01(fbm(P.mul(6), 2)).add(wear.mul(0.3)));
      [col, rough] = wetten(col, rough, 0.3, WETNESS);
      s.note('wetDarkening');
      reflect(WETNESS.mul(0.3), vec2(0, 0), float(1));
      if (env.reflection) s.note('planarReflection');
      break;
    }
    case 'vice7r/concrete-curb': {
      const gutter = param(prm, 'gutter', 0) === 1;
      const pits = float(1).sub(smoothstep(0.02, 0.09, worley(P.mul(24)))).mul(aa(24));
      s.height('pitting', pits.mul(-0.0015).add(fbm(P.mul(18), 2).mul(aa(18)).mul(0.0007)));
      col = albedo.mul(fbm(P.mul(1.2), 2).mul(0.07).add(1)).mul(float(1).sub(pits.mul(0.35)));
      const edge = smoothstep(4, 14, curvature());
      col = mix(col, col.mul(1.12), edge.mul(0.6));
      s.note('edgeWear');
      const grime = float(1).sub(smoothstep(0.0, 0.12, P.y)).add(float(1).sub(smoothstep(0.15, 0.36, P.y)).mul(smoothstep(0.1, 0.16, P.y)).mul(0.6));
      col = mix(col, col.mul(vec3(0.45, 0.44, 0.42)), saturate(grime).mul(0.7));
      s.note('gutterGrime');
      rough = rangeMix([0.72, 0.93], n01(fbm(P.mul(5), 2)).add(pits.mul(0.2)));
      [col, rough] = wetten(col, rough, 0.7, gutter ? WETNESS : WETNESS.mul(saturate(grime).mul(0.6).add(0.25)));
      s.note('wetDarkening');
      if (gutter) reflect(WETNESS.mul(0.45), vec2(0, 0), float(0.6));
      break;
    }
    case 'vice7r/coral-keystone': {
      const big = worley(P.mul(9));
      const pits = float(1).sub(smoothstep(0.05, 0.16, big)).mul(aa(9));
      const fineP = float(1).sub(smoothstep(0.03, 0.1, worley(P.mul(32)))).mul(aa(32));
      s.height('fossilPits', pits.mul(-0.012).sub(fineP.mul(0.004)).add(fbm(P.mul(12), 2).mul(aa(12)).mul(0.002)));
      const shell = step(0.92, mx_cell_noise_float(floor(P.mul(40)))).mul(aa(40));
      s.note('shellFlecks');
      const streak = smoothstep(0.45, 0.85, n01(noise(vec3(P.x.mul(5), P.y.mul(0.4), P.z.mul(5)))));
      col = albedo.mul(fbm(P.mul(1.5), 2).mul(0.12).add(1)).mul(float(1).sub(pits.mul(0.6)).sub(fineP.mul(0.35))).add(shell.mul(0.1));
      col = mix(col, col.mul(vec3(0.7, 0.72, 0.68)), streak.mul(0.35));
      s.note('weatherStreaks');
      rough = rangeMix(r.roughness, n01(fbm(P.mul(6), 2)).add(pits.mul(0.3)));
      [col, rough] = wetten(col, rough, 0.85, WETNESS.mul(smoothstep(0.4, 0.9, normalWorld.y).mul(0.6).add(0.15)));
      s.note('wetDarkening');
      break;
    }
    case 'vice7r/storefront-glass': {
      const frosted = param(prm, 'frosted', 0) === 1, car = param(prm, 'car', 0) === 1;
      const spots = float(1).sub(smoothstep(0.0, 0.07, worley(P.mul(14)))).mul(aa(14));
      s.height('rainSpots', spots.mul(0.0003).add(frosted ? worley(P.mul(10)).mul(0.002) : float(0)));
      const grime = car ? float(0) : float(1).sub(smoothstep(0.2, 0.9, P.y.sub(0.15))).mul(0.6);
      s.note('edgeGrime');
      rough = frosted ? rangeMix([0.22, 0.3], n01(noise(P.mul(8)))) : rangeMix(car ? [0.02, 0.06] : [0.03, 0.22], spots.mul(0.7).add(grime.mul(0.4)).add(n01(noise(P.mul(2))).mul(0.15)));
      const ndv = saturate(dot(normalView, positionViewDirection));
      const op = r.opacity ?? [0.2, 0.8];
      m.transparent = true;
      m.depthWrite = false;
      m.opacityNode = frosted ? float(0.72) : clamp(float(op[0]).add(pow(float(1).sub(ndv), 3).mul(0.5)).add(grime.mul(0.15)), op[0], op[1]);
      s.note('fresnelOpacity');
      break;
    }
    case 'vice7r/interior-room': {
      const mode = param(prm, 'mode', 1); // 0 dim, 1 lit, 2 ceiling, 3 distant windows
      const t = uv();
      const warm = c3(slot.emissive ?? slot.albedo);
      const I = slot.intensity ?? 1;
      const rnd = mx_cell_noise_float(floor(P.div(vec3(2.6, 3.3, 2.6))));
      const drape = saturate(float(1).sub(smoothstep(0.14, 0.24, t.x)).add(smoothstep(0.76, 0.86, t.x)));
      const folds = sin(t.x.mul(95)).mul(0.4).add(0.6);
      s.height('drapeFolds', sin(t.x.mul(95)).mul(0.002).mul(drape));
      col = mix(albedo, c3('#b46a46'), drape.mul(0.6));
      if (mode === 3) {
        const win = step(0.5, mx_cell_noise_float(floor(P.mul(vec3(0.7, 0.32, 0.7)))));
        emissive = warm.mul(win.mul(rnd.mul(0.8).add(0.4))).mul(I);
        s.note('perWindowVariation');
      } else if (mode === 2) {
        emissive = warm.mul(n01(noise(P.mul(2))).mul(0.2).add(0.85)).mul(I);
        s.note('roomGradient');
      } else {
        const room = warm.mul(t.y.mul(0.6).add(0.55)).mul(rnd.mul(0.9).add(0.55));
        const tv = mix(room, room.mul(vec3(0.55, 0.75, 1.3)), step(0.9, mx_cell_noise_float(floor(P.div(vec3(2.6, 3.3, 2.6))).add(3.1))).mul(0.7));
        const lit = mix(tv, c3('#ffb27a').mul(folds).mul(0.45).mul(rnd.add(0.5)), drape);
        emissive = lit.mul(mode === 0 ? 0.045 : I);
        s.note('roomGradient');
        s.note('perWindowVariation');
      }
      rough = rangeMix(r.roughness, n01(noise(P.mul(5))).add(drape.mul(0.3)));
      break;
    }
    case 'vice7r/neon-tube':
    case 'vice7r/lamp-emitter': {
      const neon = c3(slot.emissive ?? slot.albedo);
      const I = slot.intensity ?? 4;
      const ndv = saturate(dot(normalView, positionViewDirection));
      const core = pow(ndv, 6);
      const lamp = recipeId === 'vice7r/lamp-emitter';
      const ridge = lamp ? sin(P.x.add(P.y).add(P.z).mul(260)).mul(aa(260)) : float(0);
      // live hum (neon, per-sign phase) / candle flicker (lamps), gated by ANIMATE so still renders stay deterministic
      const phase = mx_cell_noise_float(floor(P.mul(0.25)));
      const live = lamp
        ? float(1).sub(ANIMATE.mul(n01(noise(vec3(time.mul(7), P.x.mul(3), P.z.mul(3))))).mul(0.22))
        : float(1).sub(ANIMATE.mul(sin(time.mul(118).add(phase.mul(40))).mul(0.025).add(step(0.985, n01(noise(vec3(time.mul(2.5), phase.mul(9), 0)))).mul(0.35))));
      emissive = mix(neon, mix(neon, c3('#ffffff'), lamp ? 0.75 : 0.35), core).mul(core.mul(0.35).add(0.75)).mul(ridge.mul(0.06).add(1)).mul(I).mul(live);
      s.note('hotCore');
      s.height(lamp ? 'lensRidges' : 'envelopeVariation', lamp ? ridge.mul(0.0002) : noise(P.mul(30)).mul(aa(30)).mul(0.0002));
      col = neon.mul(0.08);
      rough = rangeMix(r.roughness, n01(noise(P.mul(20))));
      break;
    }
    case 'vice7r/car-paint': {
      const pm = m as THREE.MeshPhysicalNodeMaterial;
      const flake = mx_cell_noise_float(floor(P.mul(900)));
      const fl = flake.sub(0.5).mul(aa(900));
      s.height('metallicFlake', fl.mul(0.00002).add(fbm(P.mul(8), 2).mul(0.00006)));
      col = albedo.mul(fl.mul(0.12).add(1)).mul(fbm(P.mul(1.5), 2).mul(0.03).add(1));
      s.note('flakeSparkle');
      rough = stage6 ? rangeMix([0.18, 0.3], n01(fbm(P.mul(8), 2)).mul(0.6).add(flake.mul(0.4))) : rangeMix(r.roughness, n01(fbm(P.mul(8), 2)).mul(0.7).add(flake.mul(0.3)));
      pm.clearcoat = r.clearcoat ?? 1;
      if (stage6) {
        // R6: lacquer gleam - full dielectric specular, sparkle flakes as specular colour boost, pearl interference shift
        pm.specularIntensityNode = float(1);
        pm.specularColorNode = mix(vec3(1), vec3(1.6, 1.5, 1.35), step(0.985, flake).mul(aa(900)));
        if (param(prm, 'pearl', 0) === 1) { pm.iridescence = 0.35; pm.iridescenceIOR = 1.45; pm.iridescenceThicknessNode = float(320); }
        s.note('lacquerGleam');
      }
      if (stage7 && param(prm, 'metallic', 0) > 0) {
        // R7 metallic base coat under the lacquer: aluminium flakes give a hue-tinted F0 (coloured specular, metalness
        // stays 0 inside the dielectric L0 bounds), the pigment flops darker toward grazing angles and flakes glint.
        const mt = param(prm, 'metallic', 0);
        const lc = new THREE.Color(slot.albedo);
        const peak = Math.max(lc.r, lc.g, lc.b, 1e-4);
        const hue = vec3(lc.r / peak, lc.g / peak, lc.b / peak);
        const ndv = saturate(dot(normalView, positionViewDirection));
        col = col.mul(mix(float(0.22), float(1.0), pow(ndv, 0.8)));
        const glint = step(0.97, flake).mul(aa(900));
        pm.specularColorNode = mix(vec3(1), hue.mul(3.2).add(0.1), mt).mul(glint.mul(1.8).add(1));
        rough = rangeMix([0.2, 0.3], n01(fbm(P.mul(8), 2)).mul(0.5).add(flake.mul(0.5)));
        // the sky-only PMREM under-represents the lit street around the hero car: boost its reflection probe
        pm.userData.envBoost = param(prm, 'envBoost', 1);
        s.note('metallicBaseCoat');
      }
      const beads = float(1).sub(smoothstep(0.0, 0.06, worley(P.mul(26)))).mul(aa(26)).mul(WETNESS);
      pm.clearcoatRoughnessNode = rangeMix(r.clearcoatRoughness ?? [0.03, 0.06], n01(noise(P.mul(3))).add(beads));
      pm.clearcoatNormalNode = bumpNormal(beads.mul(0.0008));
      s.note('rainBeads');
      break;
    }
    case 'vice7r/chrome': {
      const smudge = n01(fbm(P.mul(6), 3));
      const spots = float(1).sub(smoothstep(0.0, 0.05, worley(P.mul(18)))).mul(aa(18));
      s.height('smudges', smudge.mul(0.00004));
      s.note('waterSpots');
      rough = rangeMix(r.roughness, smudge.mul(0.5).add(spots.mul(0.8)));
      col = albedo.mul(float(1).sub(spots.mul(0.08)));
      break;
    }
    case 'vice7r/brushed-aluminum': {
      const brush = noise(vec3(P.x.mul(380), P.y.mul(3), P.z.mul(380))).mul(aa(380));
      s.height('directionalBrush', brush.mul(0.00008));
      const ox = smoothstep(0.55, 0.85, n01(fbm(P.mul(2), 2)));
      col = albedo.mul(brush.mul(0.05).add(1)).mul(float(1).sub(ox.mul(0.12)));
      s.note('oxidation');
      rough = rangeMix(r.roughness, n01(brush).mul(0.4).add(ox.mul(0.5)).add(n01(noise(P.mul(4))).mul(0.3)));
      break;
    }
    case 'vice7r/tire-rubber': {
      const pl = localPos;
      const wx = pl.x.sub(sign(pl.x).mul(1.36)), wy = pl.y.sub(0.33);
      const rr = length(vec2(wx, wy));
      const ang = atan(wy, wx);
      const tread = smoothstep(0.305, 0.32, rr);
      const groove = smoothstep(0.32, 0.42, abs(fract(ang.mul(9.55)).sub(0.5))).mul(tread);
      s.height('treadGrooves', groove.mul(-0.004).add(fbm(P.mul(60), 2).mul(aa(60)).mul(0.0003)));
      col = mix(albedo, c3('#3a332c'), float(1).sub(tread).mul(0.3).mul(n01(noise(P.mul(10)))));
      s.note('sidewallBloom');
      rough = rangeMix(r.roughness, n01(noise(P.mul(12))).add(groove.mul(0.3)));
      break;
    }
    case 'vice7r/painted-cast-iron': {
      const bare = param(prm, 'bare', 0) === 1;
      const pits = float(1).sub(smoothstep(0.02, 0.08, worley(P.mul(40)))).mul(aa(40));
      const chips = saturate(smoothstep(0.78, 0.82, n01(fbm(P.mul(7), 3))).add(smoothstep(10, 24, curvature()).mul(smoothstep(0.55, 0.7, n01(noise(P.mul(18))))).mul(0.8)));
      const rust = c3('#3b2c24').mul(n01(fbm(P.mul(5), 2)).mul(0.4).add(0.8));
      col = bare ? mix(albedo, rust, n01(fbm(P.mul(2), 3))) : mix(albedo.mul(fbm(P.mul(1.5), 2).mul(0.05).add(1)), rust, chips);
      s.height('castPitting', pits.mul(-0.0008));
      s.height('paintChips', bare ? float(0) : float(1).sub(chips).mul(0.0004));
      s.note('edgeWear');
      rough = bare ? rangeMix([0.6, 0.85], n01(fbm(P.mul(4), 2))) : rangeMix([0.4, 0.56], n01(noise(P.mul(6)))).add(chips.mul(0.25));
      [col, rough] = wetten(col, rough, 0.2, WETNESS.mul(smoothstep(0.3, 0.9, normalWorld.y).mul(0.7).add(0.15)));
      s.note('wetSheen');
      break;
    }
    case 'vice7r/canvas-umbrella': {
      const pm = m as THREE.MeshPhysicalNodeMaterial;
      const weave = sin(P.x.mul(420)).mul(sin(P.z.mul(420))).add(sin(P.y.mul(420)).mul(0.5)).mul(aa(420));
      s.height('weave', weave.mul(0.00012).add(fbm(P.mul(6), 2).mul(0.0004)));
      pm.sheenNode = albedo.mul(0.5).add(0.25);
      pm.sheenRoughnessNode = float(0.5);
      s.note('sheen');
      const dampY = param(prm, 'dampY', 2.36);
      const damp = float(1).sub(smoothstep(dampY - 0.14, dampY + 0.06, P.y));
      col = albedo.mul(fbm(P.mul(2), 2).mul(0.05).add(1)).mul(weave.mul(0.04).add(1));
      rough = rangeMix(r.roughness, n01(weave).mul(0.5).add(n01(noise(P.mul(3))).mul(0.5)));
      [col, rough] = wetten(col, rough, 0.75, WETNESS.mul(damp));
      s.note('dampBorder');
      break;
    }
    case 'vice7r/palm-bark': {
      const kind = param(prm, 'kind', 0);
      const ringH = kind === 0 ? 0.09 : 0.13;
      const ring = smoothstep(0.84, 1.0, abs(fract(P.y.div(ringH)).sub(0.5)).mul(2)); // 1 on the scar line
      const fibre = n01(noise(vec3(P.x.mul(40), P.y.mul(2), P.z.mul(40)))).mul(aa(40));
      s.height('ringScars', ring.mul(kind === 0 ? -0.004 : kind === 1 ? -0.0008 : -0.0003));
      s.height('fibreStreaks', fibre.mul(kind === 0 ? 0.001 : 0.0003));
      col = albedo.mul(fibre.mul(0.2).add(0.88)).mul(float(1).sub(ring.mul(kind === 0 ? 0.3 : 0.1)));
      const lichen = smoothstep(0.62, 0.8, n01(fbm(P.mul(1.8), 3))).mul(kind === 2 ? 0 : 1);
      col = mix(col, c3('#8f9a7a'), lichen.mul(0.35));
      s.note('lichen');
      rough = rangeMix(kind === 2 ? [0.55, 0.7] : kind === 1 ? [0.62, 0.86] : [0.78, 0.98], fibre.mul(0.6).add(ring.mul(0.4)));
      break;
    }
    case 'vice7r/palm-frond': {
      const shrub = param(prm, 'shrub', 0) === 1;
      const v = n01(fbm(P.mul(3), 3));
      col = mix(albedo.mul(0.85), albedo.mul(vec3(1.25, 1.18, 0.75)), v.mul(0.6));
      s.note('leafVariation');
      const burn = smoothstep(0.7, 0.85, n01(fbm(P.mul(1.3), 3))).mul(shrub ? 0 : 1);
      col = mix(col, c3('#8a6f45'), burn.mul(0.6));
      s.note('tipBurn');
      s.height('veins', noise(P.mul(80)).mul(aa(80)).mul(0.0002));
      const sun = env.sunDir;
      const vdir = normalize(cameraPosition.sub(P));
      const back = pow(saturate(dot(vdir.negate(), vec3(sun.x, sun.y, sun.z))), 3);
      emissive = albedo.mul(c3('#c8e070')).mul(back.mul(0.6).add(0.04));
      s.note('translucency');
      if (stage6) {
        // R6: sky bounce through the waxy canopy so crowns read green (not black) from above
        emissive = emissive.add(albedo.mul(c3('#7f9fe0')).mul(abs(normalWorld.y).mul(0.12).add(0.06)));
        if (!shrub) {
          const pl = localPos;
          const rr = length(vec2(pl.x, pl.z));
          const sway = sin(time.mul(1.7).add(P.x.mul(0.31)).add(P.z.mul(0.27)).add(rr.mul(0.9))).mul(rr).mul(0.035).mul(ANIMATE);
          m.positionNode = positionLocal.add(vec3(sway, sway.mul(0.4).mul(cos(time.mul(1.1))), sway.mul(0.6)));
          s.note('breeze');
        }
      }
      rough = rangeMix(r.roughness, v.mul(0.6).add(burn.mul(0.4)));
      break;
    }
    case 'vice7r/park-lawn': {
      const blades = fbm(P.mul(45), 2).mul(aa(45));
      const clumps = fbm(P.mul(6), 2).mul(aa(6));
      s.height('bladeBump', blades.mul(0.004).add(clumps.mul(0.006)));
      const patch = n01(fbm(P.mul(0.15), 3));
      const dryP = smoothstep(0.62, 0.8, n01(fbm(P.mul(0.4).add(11.0), 3)));
      col = mix(c3('#557a43'), c3('#86b05e'), patch);
      col = mix(col, c3('#7b7848'), dryP.mul(0.55)).mul(blades.mul(0.18).add(clumps.mul(0.1)).add(1));
      col = mix(col, albedo, 0.25);
      s.note('macroPatches');
      s.note('dryPatches');
      rough = rangeMix([0.78, 0.95], n01(blades).add(dryP.mul(0.3)));
      [col, rough] = wetten(col, rough, 0.5, WETNESS.mul(float(1).sub(dryP.mul(0.6))));
      s.note('wetSheen');
      break;
    }
    case 'vice7r/painted-dielectric': {
      const sc = param(prm, 'scale', 4), bump = param(prm, 'bump', 0.0005);
      const rr = (Array.isArray(prm.rough) ? prm.rough : r.roughness) as [number, number];
      const v = fbm(P.mul(sc), 3);
      col = albedo.mul(v.mul(0.08).add(1));
      s.note('macroVariation');
      let h: F = v.mul(bump);
      if (param(prm, 'grain', 0) === 1) {
        const band = n01(sin(P.x.add(P.z).add(fbm(P.mul(vec3(0.6, 3, 0.6)), 2).mul(0.25)).mul(48)));
        col = col.mul(band.mul(0.22).add(0.86));
        h = h.add(band.mul(0.0003));
        s.note('grain');
      }
      s.height('microBump', h);
      rough = rangeMix(rr, n01(fbm(P.mul(sc * 1.7), 2)));
      if (param(prm, 'exterior', 0) === 1) [col, rough] = wetten(col, rough, 0.5, WETNESS.mul(0.5));
      break;
    }
    default:
      throw new Error(`recipe ${recipeId} has no builder`);
  }

  m.colorNode = col;
  const roughness = clamp(rough, 0.02, 1);
  m.roughnessNode = roughness;
  m.normalNode = s.normal();
  if (emissive) m.emissiveNode = emissive;
  return { material: m, roughness, recipe: r, layers: s.layers, normalWrites: s.normalWrites, reflective };
}
