import * as THREE from 'three';
import { MeshPhysicalNodeMaterial, MeshSSSNodeMaterial, MeshStandardNodeMaterial } from 'three/webgpu';
import { abs, cameraPosition, dot, float, positionLocal, fract, length, max, min, mix, sin, smoothstep, vec3 } from 'three/tsl';
import type { Node } from 'three/webgpu';
import manifest from '../manifest.json';
import ds from '../../design-system/wukong-7r.json';
import { N, P, windOffset, bumpNormal, cellDist, cellEdge, curvature, fbm, grain, hex, lod, noise, occ, sat, seed, stretch, type F, type V3 } from './nodes';

// ---------------------------------------------------------------------------
// Recipe registry (single source: src/materials/manifest.json → "wukong7r/*")
// ---------------------------------------------------------------------------
type ParamValue = string | number | number[];
export interface Recipe {
  type: 'wukong7r';
  builder: string;
  classes: (keyof typeof ds.physicalBounds)[];
  base: { color: string; roughness: [number, number]; metalness: number };
  params: Record<string, ParamValue>;
  variants?: Record<string, Record<string, ParamValue>>;
  layers: string[];
  /** R4 LookDev gate result (AOV-measured roughness p2–p98 / σ, albedo and metalness means). */
  lookdev: { status: 'verified'; gate: 'r4'; roughness: [number, number]; roughnessStd: number; albedo: number; metalness: number };
}
const ALL = manifest as unknown as Record<string, Recipe | { type?: string }>;
export const RECIPES: Record<string, Recipe> = Object.fromEntries(Object.entries(ALL).filter((e): e is [string, Recipe] => e[1].type === 'wukong7r'));
export const RECIPE_IDS = Object.keys(RECIPES);

/** A shallow rain basin on the terrace (world xz ellipse). */
export interface Puddle { x: number; z: number; rx: number; rz: number; rot: number }
/** Footprint of something standing on a floor (world xz rounded rectangle; circles use hx = hz = 0, r > 0). */
export interface FloorContact { x: number; z: number; hx: number; hz: number; r: number }
export interface MaterialContext {
  /** Analytic basins for wet-stone-puddle; when absent a noise basin field is used (LookDev). */
  puddles?: Puddle[];
  /** Props standing on this floor: grime + moss creep within ~0.4 m of each footprint. */
  contacts?: FloorContact[];
  /** Planar mirror of the floor plane (three's reflector() node); puddles take their mirror term from it. */
  reflection?: Node<'vec4'>;
}
export interface BuiltMaterial {
  id: string;
  material: THREE.Material;
  /** AOV nodes, exactly the values fed to the BSDF. */
  albedo: V3; roughness: F; metalness: F;
}

interface Resolved { color: string; r: [number, number]; metal: number; p: (k: string) => ParamValue; num: (k: string) => number; col: (k: string) => V3 }
function resolve(id: string, variant?: string): Resolved {
  const rec = RECIPES[id];
  if (!rec) throw new Error(`unknown wukong7r recipe ${id}`);
  const v = variant ? rec.variants?.[variant] : undefined;
  if (variant && !v) throw new Error(`unknown variant ${variant} for ${id}`);
  const p = (k: string): ParamValue => { const val = v?.[k] ?? rec.params[k]; if (val === undefined) throw new Error(`${id}: missing param ${k}`); return val; };
  return {
    color: (v?.color as string | undefined) ?? rec.base.color, r: rec.base.roughness, metal: rec.base.metalness,
    p, num: (k) => p(k) as number, col: (k) => hex(p(k) as string),
  };
}

const range = (r: [number, number], t: F): F => mix(float(r[0]), float(r[1]), sat(t));
const n01 = (x: F): F => x.mul(0.5).add(0.5);

// ---------------------------------------------------------------------------
// Builders. Each returns BSDF inputs; one height field → one bump.
// ---------------------------------------------------------------------------
interface Surface { albedo: V3; roughness: F; metalness: F; height: F; emissive?: V3; sheen?: V3; sheenRoughness?: number; thickness?: V3; specularIntensity?: F }

function graniteSurface(R: Resolved, mossAmount: number, floorOcc?: F): Surface {
  const o = floorOcc ? occ().mul(floorOcc) : occ(), k = curvature();
  // each stone (part) is cut from a different spot of the quarry: own tone and own noise offset
  const sd = seed();
  const Ps = P.add(vec3(sd.mul(37.1), sd.mul(11.3), sd.mul(23.7)));
  const macro = fbm(Ps.mul(1.7), 4);
  const chisel = cellEdge(P.mul(3.2));
  const grainN = fbm(P.mul(38), 2).mul(lod(38));
  // salt-and-pepper mineral grains (mx fractal noise spans ~±0.5, so thresholds sit well inside it)
  const fleck = smoothstep(0.12, 0.26, fbm(P.mul(55), 2)).mul(lod(55));
  const quartz = smoothstep(0.16, 0.3, fbm(P.mul(31).add(vec3(5, 5, 5)), 2)).mul(lod(31));
  // weathering pits: small worley pores (14/m) that hold grime, readable at 3–10 m
  const pit = float(1).sub(smoothstep(0.0, 0.18, cellDist(P.mul(14)))).mul(smoothstep(-0.1, 0.3, fbm(P.mul(3.3).add(vec3(8, 2, 5)), 2))).mul(lod(14));
  const cav = max(float(1).sub(o), sat(k.negate().mul(0.12)));
  const crev = sat(smoothstep(0.06, 0.0, chisel).mul(0.25).add(pit.mul(0.5)).add(cav.mul(0.7)).add(smoothstep(-0.1, -0.6, macro).mul(0.3)));
  const upF = smoothstep(0.35, 0.85, N.y);
  const patch = fbm(P.mul(0.9).add(vec3(7.1, 0, 3.3)), 3);
  const moss = sat(upF.mul(smoothstep(-0.12, 0.3, patch.add(mossAmount - 0.5))).add(cav.mul(0.55).mul(smoothstep(-0.3, 0.3, N.y))));
  const fuzz = fbm(P.mul(26), 2).mul(lod(26));
  // mid-frequency mottling (2.5 and 9 cycles/m) so stone never reads as flat paint at mid distance
  const mottle = fbm(P.mul(2.5).add(vec3(3, 1, 7)), 3).mul(0.16).add(fbm(P.mul(9), 2).mul(lod(9)).mul(0.12));
  // fine granular texture (18 cycles/m) that still resolves at 3–8 m camera distance
  const sand = fbm(P.mul(18).add(vec3(2, 6, 1)), 2).mul(lod(18));
  const tone = float(0.8).add(sd.mul(0.4)).mul(mix(vec3(1.0, 0.98, 0.95), vec3(0.95, 0.98, 1.03), sd));
  const stone = hex(R.color).mul(tone).mul(float(0.88).add(macro.mul(0.18)).add(mottle).add(sand.mul(0.3)).add(grainN.mul(0.14)));
  let albedo = mix(stone, R.col('fleck'), fleck.mul(0.55)).mul(float(1).add(quartz.mul(0.35)));
  albedo = mix(albedo, R.col('crevice'), crev.mul(0.6));
  const mossCol = mix(R.col('mossDeep'), R.col('mossLight'), n01(fbm(P.mul(4.0), 2))).mul(float(0.8).add(fuzz.mul(0.3)).add(fbm(P.mul(1.8), 2).mul(0.2)));
  albedo = mix(albedo, mossCol, moss);
  albedo = mix(albedo, R.col('grime'), sat(float(1).sub(o)).mul(0.65));
  const roughness = mix(range(R.r, n01(macro).add(grainN.mul(0.2)).sub(0.1)).add(crev.mul(0.04)), float(0.95), moss);
  const height = macro.mul(0.004).add(smoothstep(0, 0.12, chisel).mul(0.0018)).add(grainN.mul(0.0006)).add(sand.mul(0.0006)).sub(pit.mul(0.0012)).add(moss.mul(0.0015).mul(fuzz.add(1)));
  return { albedo, roughness, metalness: float(0), height };
}

/** 1 away from every floor contact, falling to 0.25 at a footprint edge (rounded-rect SDF, 0.4 m falloff). */
function contactField(ctx: MaterialContext): F | undefined {
  if (!ctx.contacts?.length) return undefined;
  let f: F = float(1);
  for (const c of ctx.contacts) {
    const qx = max(abs(P.x.sub(c.x)).sub(c.hx), 0), qz = max(abs(P.z.sub(c.z)).sub(c.hz), 0);
    const d = length(vec3(qx, 0, qz)).sub(c.r);
    f = f.mul(mix(float(0.25), float(1), smoothstep(-0.02, 0.4, d)));
  }
  return f;
}

function puddleField(ctx: MaterialContext): F {
  if (!ctx.puddles?.length) return smoothstep(0.02, 0.3, fbm(vec3(P.x.mul(0.9), 0, P.z.mul(0.9)).add(vec3(3, 0, 1)), 3));
  const wob = noise(P.mul(3.0)).mul(0.18);
  let field: F = float(0);
  for (const pd of ctx.puddles) {
    const c = Math.cos(pd.rot), s = Math.sin(pd.rot);
    const dx = P.x.sub(pd.x), dz = P.z.sub(pd.z);
    // inverse of the basin rotation Ry(rot): local x = dx·cos − dz·sin, local z = dx·sin + dz·cos
    const u = dx.mul(c).sub(dz.mul(s)).div(pd.rx), w = dx.mul(s).add(dz.mul(c)).div(pd.rz);
    field = max(field, float(1).sub(smoothstep(0.55, 1.15, length(vec3(u, 0, w)).add(wob))));
  }
  return field;
}

const BUILDERS: Record<string, (R: Resolved, ctx: MaterialContext) => Surface> = {
  mossyGranite: (R) => graniteSurface(R, R.num('mossAmount')),

  wetStonePuddle: (R, ctx) => {
    // the stone underneath is mossy-granite (its params), tinted by this recipe's base colour
    const st = graniteSurface({ ...resolve('wukong7r/mossy-granite'), color: R.color }, 0.15, contactField(ctx));
    const field = puddleField(ctx);
    const top = smoothstep(0.85, 0.95, N.y);
    const water = smoothstep(0.55, 0.72, field).mul(top);
    // wetness soaks unevenly: pores and low spots hold water longer, so the wet halo is broken up
    // instead of a uniform dark film (which kills texture contrast under the specular sheen)
    const soak = fbm(P.mul(6).add(vec3(4, 0, 9)), 3);
    const wet = smoothstep(0.08, 0.55, field.add(soak.mul(0.22)));
    const darken = float(R.num('wetDarken')).mul(float(0.75).add(soak.mul(0.5)));
    const wr = R.p('waterRoughness') as number[];
    let albedo = mix(st.albedo, st.albedo.mul(float(1).sub(darken)), wet);
    // standing water is clear: from above you see the wet stone bed, darkened and tinted by the water colour
    albedo = mix(albedo, mix(st.albedo.mul(0.3), R.col('water'), 0.45), water);
    const damp = float(R.num('dampRoughness')).add(n01(soak).mul(0.3)).add(st.roughness.sub(0.8).mul(0.5));
    const roughness = mix(mix(st.roughness, damp, wet), range([wr[0], wr[1]], n01(noise(P.mul(2.5)))), water);
    if (!ctx.reflection) return { albedo, roughness, metalness: float(0), height: st.height.mul(float(1).sub(water)) };
    // mirror term from the planar reflector (so lanterns, shrine and sky all reflect); the water's own BSDF
    // specular is switched off there so the sky is not counted twice. Schlick Fresnel, water F0 = 0.02.
    const ndv = sat(dot(vec3(0, 1, 0), cameraPosition.sub(P).normalize()));
    const fres = float(0.02).add(float(0.98).mul(float(1).sub(ndv).pow(5)));
    // art-directed floor of 0.55 on the mirror weight: pure Schlick (≈0.07 at this 65° view) hides the lantern/shrine reflections the brief asks for
    const mirror = vec3(ctx.reflection).mul(max(fres, 0.55)).mul(water);
    return { albedo, roughness, metalness: float(0), height: st.height.mul(float(1).sub(water)), emissive: mirror, specularIntensity: float(1).sub(water) };
  },

  antiqueBronze: (R) => {
    const o = occ(), k = curvature();
    const hf = R.num('hammer');
    const d = cellDist(P.mul(hf));
    const ham = lod(hf);
    const macro = fbm(P.mul(3.0), 3);
    const cup = d.mul(d).mul(0.0009).mul(ham);
    const sheltered = sat(smoothstep(1.5, 6.0, k.negate()).add(smoothstep(-0.15, -0.75, N.y).mul(0.55)).add(float(1).sub(o).mul(0.9)));
    const gate = smoothstep(-0.25, 0.25, fbm(P.mul(2.2).add(vec3(11, 4, 2)), 3));
    const verd = smoothstep(0.38, 0.7, sheltered.mul(gate.mul(0.6).add(0.4)));
    const bronze = mix(R.col('dark'), hex(R.color), smoothstep(0.05, 0.5, d).mul(ham).mul(0.45).add(0.55).add(macro.mul(0.08)));
    const albedo = mix(bronze, R.col('verdigris'), verd);
    const roughness = mix(range(R.r, float(1).sub(smoothstep(0.12, 0.55, d)).mul(ham).add(macro.mul(0.25)).add(0.15)), float(0.85), verd);
    const metalness = mix(float(R.metal), float(0.1), verd);
    return { albedo, roughness, metalness, height: cup.negate().add(macro.mul(0.0004)).add(verd.mul(0.0003)) };
  },

  weatheredLacquer: (R) => {
    const k = curvature(), g = grain();
    const gr = fbm(stretch(P, g, 55, 1.2), 3).mul(lod(55));
    const convex = smoothstep(5, 22, k);
    const chip = sat(convex.mul(smoothstep(-0.05, 0.25, fbm(P.mul(18), 2))).add(smoothstep(0.6, 0.68, fbm(P.mul(9).add(vec3(5, 1, 9)), 3)).mul(0.7)));
    const dust = smoothstep(0.45, 0.9, N.y).mul(n01(fbm(P.mul(0.8), 2))).mul(0.6);
    const rings = smoothstep(0.05, 0.3, abs(fract(fbm(stretch(P, g, 7, 0.35), 2).mul(5)).sub(0.5)));
    const faded = hex(R.color).mul(float(0.72).add(fbm(P.mul(0.6), 2).mul(0.25)).add(gr.mul(0.1)).add(rings.mul(0.22)));
    let albedo = mix(faded, R.col('timber'), chip);
    albedo = mix(albedo, R.col('dust'), dust.mul(0.35));
    const roughness = mix(mix(range(R.r, n01(fbm(P.mul(1.5), 2)).add(gr.mul(0.15))), float(0.85), chip), float(0.8), dust.mul(0.5));
    return { albedo, roughness, metalness: float(0), height: gr.mul(0.00018).sub(chip.mul(0.0005)) };
  },

  agedCedar: (R) => {
    const o = occ(), k = curvature(), g = grain();
    const streak = fbm(stretch(P, g, 40, 0.8), 3).mul(lod(40));
    const crackN = abs(noise(stretch(P, g, 24, 0.7)));
    const crack = float(1).sub(smoothstep(0.0, 0.05, crackN)).mul(smoothstep(0.0, 0.35, fbm(P.mul(2.0), 2))).mul(lod(60));
    const grime = sat(float(1).sub(o).add(smoothstep(2, 10, k.negate()).mul(0.6)).add(smoothstep(-0.2, -0.8, N.y).mul(0.4)));
    // wavy earlywood/latewood bands running along the grain
    const rings = smoothstep(0.05, 0.3, abs(fract(fbm(stretch(P, g, 7, 0.35), 2).mul(5)).sub(0.5)));
    let albedo = mix(R.col('late'), hex(R.color), sat(n01(streak).mul(1.4).sub(0.2)).mul(0.45).add(rings.mul(0.4)).add(0.15));
    albedo = mix(albedo, R.col('late').mul(0.6), crack.mul(0.8));
    albedo = mix(albedo, R.col('grime'), grime.mul(0.6));
    const roughness = range(R.r, n01(fbm(P.mul(2.2), 3)).mul(0.7).add(n01(streak).mul(0.3)).add(grime.mul(0.4)).add(crack.mul(0.3)).sub(0.15));
    return { albedo, roughness, metalness: float(0), height: streak.mul(0.00035).sub(crack.mul(0.0006)) };
  },

  roofTileSlate: (R) => {
    const k = curvature();
    const course = R.num('course');
    const f = fract(P.y.div(course));
    const seam = float(1).sub(smoothstep(0.0, 0.1, f)).mul(lod(1 / course));
    const wear = fbm(P.mul(3.0), 3);
    const moss = smoothstep(0.32, 0.6, fbm(P.mul(1.4).add(vec3(2, 9, 4)), 3)).mul(smoothstep(0.3, 0.8, N.y)).mul(float(1).sub(smoothstep(3, 12, k))).mul(0.85);
    let albedo = mix(hex(R.color), R.col('glaze'), smoothstep(-0.2, 0.4, wear));
    albedo = albedo.mul(float(1).sub(seam.mul(0.45)));
    albedo = mix(albedo, R.col('moss'), moss);
    const damp = smoothstep(0.2, 0.9, N.y).mul(n01(fbm(P.mul(0.7), 2)));
    const roughness = mix(range(R.r, n01(wear).sub(damp.mul(0.5)).add(seam.mul(0.3))), float(0.92), moss);
    return { albedo, roughness, metalness: float(0), height: sin(f.mul(Math.PI)).mul(0.0015).mul(lod(1 / course)).add(wear.mul(0.0004)).add(moss.mul(0.001)) };
  },

  idolStone: (R) => {
    const o = occ(), k = curvature();
    const fine = fbm(P.mul(80), 2).mul(lod(80));
    const med = fbm(P.mul(8), 3);
    const streak = smoothstep(0.15, 0.5, fbm(vec3(P.x.mul(30), P.y.mul(1.6), P.z.mul(30)), 3)).mul(lod(30));
    const dirt = sat(float(1).sub(o).add(smoothstep(3, 15, k.negate()).mul(0.7)));
    let albedo = hex(R.color).mul(float(0.92).add(med.mul(0.1)).add(fine.mul(0.05)));
    albedo = mix(albedo, R.col('streak'), streak.mul(0.45));
    albedo = mix(albedo, R.col('soot'), dirt.mul(0.6));
    return { albedo, roughness: range(R.r, n01(med).add(fine.mul(0.3)).add(dirt.mul(0.2))), metalness: float(0), height: fine.mul(0.0003).add(med.mul(0.0008)) };
  },

  tatteredSilk: (R) => {
    const k = curvature();
    const wf = 650;
    const weave = sin(P.x.add(P.z).mul(wf)).mul(sin(P.y.mul(wf))).mul(lod(wf / (2 * Math.PI)));
    // 回纹 lattice brocade: woven gold diamond grid with a centred square boss per cell, worn by low-frequency fading
    const bf = 12;
    const du = fract(P.x.add(P.y).add(P.z.mul(0.5)).mul(bf)), dv = fract(P.x.sub(P.y).add(P.z.mul(0.5)).mul(bf));
    const lattice = max(float(1).sub(smoothstep(0.0, 0.1, abs(du.sub(0.5)))), float(1).sub(smoothstep(0.0, 0.1, abs(dv.sub(0.5)))));
    const cu = min(du, float(1).sub(du)), cv = min(dv, float(1).sub(dv)); // distance to the cell corner
    const boss = float(1).sub(smoothstep(0.1, 0.16, max(cu, cv)));
    const motif = max(lattice, boss).mul(lod(bf)).mul(smoothstep(-0.35, 0.2, fbm(P.mul(1.5), 2)));
    const fray = smoothstep(10, 30, k);
    let albedo = mix(hex(R.color), R.col('gold'), motif.mul(0.55));
    albedo = albedo.mul(float(0.85).add(fbm(P.mul(3), 2).mul(0.2))).mul(float(1).sub(fray.mul(0.45)));
    return {
      albedo, roughness: range(R.r, n01(fbm(P.mul(6), 2)).add(motif.mul(-0.3)).add(fray.mul(0.4))), metalness: float(0),
      height: weave.mul(0.00004), sheen: R.col('sheen').mul(0.7), sheenRoughness: R.num('sheenRoughness'),
    };
  },

  mountainCliff: (R) => {
    const o = occ();
    const detail = R.num('detail');
    const sv = P.y.mul(0.9).add(fbm(P.mul(0.07), 3).mul(3)).add(P.x.mul(0.15));
    const band = abs(fract(sv).sub(0.5)).mul(2); // triangle wave: continuous at the wrap (a raw fract() seam spikes the bump)
    // domain-warped fractures, gated by a patch mask so they read as joints, not a paving grid
    const warp = vec3(fbm(P.mul(0.12), 2), fbm(P.mul(0.12).add(vec3(5, 1, 3)), 2), fbm(P.mul(0.12).add(vec3(2, 7, 1)), 2)).mul(2.2);
    const jointMask = smoothstep(0.05, 0.3, fbm(P.mul(0.09).add(vec3(9, 9, 9)), 2)); // sparse: joints in zones, never an all-over net
    // joints are elongated along a dipping bedding direction (real fracture sets), not isotropic paving cells
    const dip = vec3(0.92, 0.33, 0.2).normalize();
    const e1 = mix(float(0.5), cellEdge(stretch(P.add(warp), dip, 0.26, 0.07)), jointMask);
    const e2 = detail ? cellEdge(P.mul(1.1)) : float(0.5);
    const lodMid = detail ? lod(1.1) : float(0);
    const micro = detail ? fbm(P.mul(9), 3).mul(lod(9)) : float(0);
    const tone = fbm(P.mul(0.3), 3);
    const crack = sat(float(1).sub(smoothstep(0, 0.04, e1)).mul(0.7).add(float(1).sub(smoothstep(0, 0.035, e2)).mul(lodMid).mul(jointMask).mul(0.35)));
    let rock = mix(R.col('basalt'), hex(R.color), sat(n01(tone).add(smoothstep(0.45, 0.6, band).mul(0.25))));
    rock = mix(rock, R.col('lichen'), smoothstep(0.55, 0.66, fbm(P.mul(2.2).add(vec3(4, 2, 8)), 3)).mul(0.45));
    const mid = detail ? fbm(P.mul(2.5).add(vec3(1, 4, 2)), 3).mul(0.3).add(fbm(P.mul(6).add(vec3(3, 3, 8)), 2).mul(lod(6)).mul(0.15)) : float(0);
    rock = rock.mul(float(1).sub(crack.mul(0.45))).mul(float(0.86).add(micro.mul(0.22)).add(mid));
    const wet = smoothstep(0.2, 0.55, fbm(vec3(P.x.mul(1.2), P.y.mul(0.08), P.z.mul(1.2)), 3)).mul(float(1).sub(smoothstep(0.4, 0.7, N.y)));
    rock = mix(rock, rock.mul(0.55), wet);
    const ground = smoothstep(0.42, 0.78, N.y);
    const patch = fbm(P.mul(0.18).add(vec3(1, 5, 2)), 3);
    const skirt = sat(float(1).sub(o));
    const moss = sat(ground.mul(smoothstep(-0.25, 0.15, patch)).add(skirt.mul(0.5)));
    const soil = sat(ground.mul(float(1).sub(moss)).mul(0.75).add(skirt.mul(0.4)));
    const mossCol = R.col('moss').mul(float(0.7).add(n01(fbm(P.mul(3.0), 2)).mul(0.45)).add(fbm(P.mul(7), 2).mul(lod(7)).mul(0.2)));
    let albedo = mix(rock, R.col('soil'), soil);
    albedo = mix(albedo, mossCol, moss).mul(float(1).sub(skirt.mul(0.3)));
    const roughness = mix(mix(mix(range(R.r, n01(tone).mul(0.3).add(0.6).add(micro.mul(0.1))), float(0.45), wet), float(0.9), soil), float(0.95), moss);
    const height = fbm(P.mul(0.5), 3).mul(0.06).add(smoothstep(0, 0.15, e1).mul(0.05)).add(smoothstep(0, 0.12, e2).mul(0.012).mul(lodMid))
      .add(micro.mul(0.003)).add(smoothstep(0.4, 0.6, band).mul(0.012)).add(moss.mul(0.004));
    return { albedo, roughness, metalness: float(0), height };
  },

  pineBark: (R) => {
    const o = occ(), g = grain();
    const plates = cellEdge(stretch(P, g, 9, 2.2));
    const fine = fbm(stretch(P, g, 30, 4), 2).mul(lod(30));
    const fiss = float(1).sub(smoothstep(0.0, 0.16, plates));
    const lichen = smoothstep(0.5, 0.62, fbm(P.mul(1.3).add(vec3(3, 3, 3)), 3)).mul(float(1).sub(fiss));
    let albedo = hex(R.color).mul(float(0.85).add(fine.mul(0.2)).add(fbm(P.mul(0.8), 2).mul(0.15)));
    albedo = mix(albedo, R.col('fissure'), fiss.mul(0.85));
    albedo = mix(albedo, R.col('lichen'), lichen.mul(0.5));
    albedo = albedo.mul(float(1).sub(sat(float(1).sub(o)).mul(0.4)));
    return { albedo, roughness: range(R.r, fiss.mul(0.7).add(n01(fine).mul(0.3))), metalness: float(0), height: float(1).sub(fiss).mul(0.012).add(fine.mul(0.0012)) };
  },

  foliageDark: (R) => {
    const v = fbm(P.mul(1.2).add(vec3(9, 1, 7)), 3), f = noise(P.mul(6.0));
    const albedo = mix(hex(R.color), R.col('tip'), sat(n01(v).mul(0.7).add(f.mul(0.2)))).mul(float(0.82).add(f.mul(0.18)));
    return { albedo, roughness: range(R.r, n01(f)), metalness: float(0), height: float(0), thickness: R.col('back').mul(R.num('translucency')) };
  },

  bambooCulm: (R) => {
    const o = occ(), g = grain();
    const fib = fbm(stretch(P, g, 120, 1.5), 2).mul(lod(120));
    const mottle = smoothstep(0.2, 0.6, fbm(P.mul(2.5), 3));
    const aged = sat(float(1).sub(o).mul(1.2).add(mottle.mul(0.35)));
    const albedo = mix(hex(R.color), R.col('aged'), aged).mul(float(0.9).add(fib.mul(0.12)));
    return { albedo, roughness: range(R.r, n01(fbm(P.mul(1.6), 3)).mul(0.6).add(n01(fib).mul(0.3)).add(aged.mul(0.5)).sub(0.1)), metalness: float(0), height: fib.mul(0.00015) };
  },

  ashEmber: (R) => {
    const powder = fbm(P.mul(40), 2).mul(lod(40));
    const char = smoothstep(0.05, 0.4, fbm(P.mul(3.5), 3));
    const ember = float(1).sub(smoothstep(0.04, 0.22, cellDist(P.mul(55)))).mul(smoothstep(0.15, 0.45, fbm(P.mul(12).add(vec3(2, 2, 2)), 2)));
    const albedo = mix(hex(R.color).mul(float(0.9).add(powder.mul(0.15))), R.col('char'), char.mul(0.7));
    return {
      albedo, roughness: range(R.r, n01(fbm(P.mul(5), 2)).mul(0.6).add(n01(powder).mul(0.2)).add(char.mul(0.4)).sub(0.1)), metalness: float(0), height: powder.mul(0.0004),
      emissive: R.col('ember').mul(R.num('emberIntensity')).mul(ember),
    };
  },
};

// ---------------------------------------------------------------------------
// Material construction
// ---------------------------------------------------------------------------
/** Recipes whose meshes bend in the wind (only vertices with aSway > 0 actually move). */
const SWAY: Record<string, true> = { foliageDark: true, pineBark: true, bambooCulm: true };

const cache = new Map<string, BuiltMaterial>();
export function buildMaterial(id: string, opts: { variant?: string; side?: THREE.Side; ctx?: MaterialContext; ctxKey?: string } = {}): BuiltMaterial {
  const key = `${id}|${opts.variant ?? ''}|${opts.side ?? THREE.FrontSide}|${opts.ctxKey ?? ''}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const rec = RECIPES[id];
  const R = resolve(id, opts.variant);
  const s = BUILDERS[rec.builder](R, opts.ctx ?? {});
  const mat = s.thickness ? new MeshSSSNodeMaterial() : s.sheen || s.specularIntensity ? new MeshPhysicalNodeMaterial() : new MeshStandardNodeMaterial();
  mat.colorNode = s.albedo;
  mat.roughnessNode = s.roughness;
  mat.metalnessNode = s.metalness;
  mat.normalNode = bumpNormal(s.height);
  if (s.emissive) mat.emissiveNode = s.emissive;
  if (SWAY[rec.builder]) mat.positionNode = positionLocal.add(windOffset());
  if (mat instanceof MeshSSSNodeMaterial && s.thickness) {
    mat.thicknessColorNode = s.thickness;
    mat.thicknessDistortionNode = float(0.15);
    mat.thicknessAttenuationNode = float(0.8);
    mat.thicknessPowerNode = float(3.0);
    mat.thicknessScaleNode = float(4.0);
  } else if (mat instanceof MeshPhysicalNodeMaterial && s.sheen) {
    mat.sheenNode = s.sheen;
    mat.sheenRoughnessNode = float(s.sheenRoughness ?? 0.4);
  } else if (mat instanceof MeshPhysicalNodeMaterial && s.specularIntensity) {
    mat.specularIntensityNode = s.specularIntensity;
  }
  mat.side = opts.side ?? THREE.FrontSide;
  mat.name = opts.variant ? `${id}:${opts.variant}` : id;
  const built = { id, material: mat, albedo: s.albedo, roughness: s.roughness, metalness: s.metalness };
  cache.set(key, built);
  return built;
}

// ---------------------------------------------------------------------------
// L0 physical-bounds lint (static, against design-system physicalBounds)
// ---------------------------------------------------------------------------
export interface LintResult { id: string; errors: string[]; warnings: string[]; bounds: { roughness: [number, number]; metalness: [number, number] } }
const linLum = (hexStr: string) => { const c = new THREE.Color(hexStr); return 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b; };
export function classBounds(rec: Recipe): LintResult['bounds'] {
  const b = rec.classes.map((c) => ds.physicalBounds[c] as { roughness: number[]; metalness: number[] });
  return {
    roughness: [Math.min(...b.map((x) => x.roughness[0])), Math.max(...b.map((x) => x.roughness[1]))],
    metalness: [Math.min(...b.map((x) => x.metalness[0])), Math.max(...b.map((x) => x.metalness[1]))],
  };
}
export function lintRecipe(id: string): LintResult {
  const rec = RECIPES[id];
  const errors: string[] = [], warnings: string[] = [];
  const bounds = classBounds(rec);
  const [a0, a1] = ds.physicalBounds.albedoLinear;
  if (!BUILDERS[rec.builder]) errors.push(`no builder ${rec.builder}`);
  if (rec.base.roughness[0] < bounds.roughness[0] || rec.base.roughness[1] > bounds.roughness[1]) errors.push(`roughness ${rec.base.roughness} outside ${bounds.roughness}`);
  if (rec.base.roughness[1] - rec.base.roughness[0] <= 0) errors.push('roughness range must be non-uniform');
  if (rec.base.metalness < bounds.metalness[0] || rec.base.metalness > bounds.metalness[1]) errors.push(`metalness ${rec.base.metalness} outside ${bounds.metalness}`);
  const colors: [string, string][] = [['base.color', rec.base.color], ...Object.entries(rec.variants ?? {}).flatMap(([vn, v]) => (typeof v.color === 'string' ? [[`variant ${vn}`, v.color] as [string, string]] : []))];
  for (const [where, c] of colors) { const l = linLum(c); if (l < a0 || l > a1) errors.push(`${where} ${c} linear luminance ${l.toFixed(3)} outside [${a0}, ${a1}]`); }
  for (const [k, v] of Object.entries(rec.params)) {
    if (typeof v !== 'string' || !v.startsWith('#') || k === 'ember') continue;
    const l = linLum(v);
    if (l < a0 * 0.5 || l > a1) warnings.push(`param ${k} ${v} linear luminance ${l.toFixed(3)}`);
  }
  return { id, errors, warnings, bounds };
}

