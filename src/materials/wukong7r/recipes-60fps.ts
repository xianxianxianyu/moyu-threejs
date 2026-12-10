import * as THREE from 'three';
import { MeshPhysicalNodeMaterial, MeshSSSNodeMaterial, MeshStandardNodeMaterial } from 'three/webgpu';
import { abs, cameraPosition, dot, float, fract, length, max, min, mix, positionLocal, sin, smoothstep, texture3D, vec3 } from 'three/tsl';
import { RECIPES, type BuiltMaterial, type MaterialContext } from './recipes';
import { N, P, bumpNormal, curvature, grain, hex, lod, occ, sat, seed, stretch, windOffset, type F, type V3 } from './nodes';
import { getVolumeNoiseLUT, lutCellDist, lutCellEdge, lutFbm, lutNoise, lutWarpVec3 } from '../../runtime';

type ParamValue = string | number | number[];
interface Resolved { color: string; r: [number, number]; metal: number; p: (k: string) => ParamValue; num: (k: string) => number; col: (k: string) => V3 }

function resolve(id: string, variant?: string): Resolved {
  const rec = RECIPES[id];
  if (!rec) throw new Error(`unknown wukong7r recipe ${id}`);
  const v = variant ? rec.variants?.[variant] : undefined;
  if (variant && !v) throw new Error(`unknown variant ${variant} for ${id}`);
  const p = (k: string): ParamValue => { const val = v?.[k] ?? rec.params[k]; if (val === undefined) throw new Error(`${id}: missing param ${k}`); return val; };
  return {
    color: (v?.color as string | undefined) ?? rec.base.color,
    r: rec.base.roughness,
    metal: rec.base.metalness,
    p,
    num: (k) => p(k) as number,
    col: (k) => hex(p(k) as string),
  };
}

const range = (r: [number, number], t: F): F => mix(float(r[0]), float(r[1]), sat(t));
const n01 = (x: F): F => x.mul(0.5).add(0.5);

interface Surface {
  albedo: V3;
  roughness: F;
  metalness: F;
  height: F;
  emissive?: V3;
  sheen?: V3;
  sheenRoughness?: number;
  thickness?: V3;
  specularIntensity?: F;
}

/**
 * 60fps LUT-accelerated granite surface: exact same multi-scale layering, quarry seed,
 * chisel seams, mineral flecks, weathering pits, cavity/crevice darkening, moss patches,
 * and Mikkelsen surface-gradient bump as recipes.ts, powered by hardware 3D LUT fetches.
 */
function graniteSurface60(R: Resolved, mossAmount: number, floorOcc?: F): Surface {
  const { fbmTex } = getVolumeNoiseLUT();
  const o = floorOcc ? occ().mul(floorOcc) : occ();
  const k = curvature();
  const sd = seed();
  const Ps = P.add(vec3(sd.mul(37.1), sd.mul(11.3), sd.mul(23.7)));

  const macro = lutFbm(Ps.mul(1.7), 4);
  const chisel = lutCellEdge(P.mul(3.2));
  // One 3D LUT sample at 38/m yields both fine grain (G=2-oct) and decorrelated mineral flecks (R/A=1-oct)
  const hiSample = texture3D(fbmTex, P.mul(38 / 8));
  const lod38 = lod(38);
  const grainN = hiSample.g.mul(2.7).sub(1.35).mul(lod38);
  const fleck = smoothstep(0.12, 0.26, hiSample.r.mul(2.0).sub(1.0)).mul(lod(55));
  const quartz = smoothstep(0.16, 0.3, hiSample.a.mul(2.0).sub(1.0)).mul(lod(31));

  // Weathering pits (Worley F1 + low-freq gate)
  const pit = float(1).sub(smoothstep(0.0, 0.18, lutCellDist(P.mul(14)))).mul(smoothstep(-0.1, 0.3, lutFbm(P.mul(3.3).add(vec3(8, 2, 5)), 2))).mul(lod(14));
  const cav = max(float(1).sub(o), sat(k.negate().mul(0.12)));
  const crev = sat(smoothstep(0.06, 0.0, chisel).mul(0.25).add(pit.mul(0.5)).add(cav.mul(0.7)).add(smoothstep(-0.1, -0.6, macro).mul(0.3)));

  const upF = smoothstep(0.35, 0.85, N.y);
  const patchSample = texture3D(fbmTex, P.mul(0.9 / 8).add(vec3(7.1 / 8, 0, 3.3 / 8)));
  const patch = patchSample.b.mul(3.0).sub(1.5);
  const moss = sat(upF.mul(smoothstep(-0.12, 0.3, patch.add(mossAmount - 0.5))).add(cav.mul(0.55).mul(smoothstep(-0.3, 0.3, N.y))));

  // Mid-frequency mottling + fine granular sand (22/m shared for sand + moss fuzz)
  const midSample = texture3D(fbmTex, P.mul(2.5 / 8).add(vec3(3 / 8, 1 / 8, 7 / 8)));
  const mottle = midSample.b.mul(3.0).sub(1.5).mul(0.16).add(lutFbm(P.mul(9), 2).mul(lod(9)).mul(0.12));
  const sandSample = texture3D(fbmTex, P.mul(18 / 8).add(vec3(2 / 8, 6 / 8, 1 / 8)));
  const sand = sandSample.g.mul(2.7).sub(1.35).mul(lod(18));
  const fuzz = sandSample.a.mul(2.0).sub(1.0).mul(lod(26));

  const tone = float(0.8).add(sd.mul(0.4)).mul(mix(vec3(1.0, 0.98, 0.95), vec3(0.95, 0.98, 1.03), sd));
  const stone = hex(R.color).mul(tone).mul(float(0.88).add(macro.mul(0.18)).add(mottle).add(sand.mul(0.3)).add(grainN.mul(0.14)));
  let albedo = mix(stone, R.col('fleck'), fleck.mul(0.55)).mul(float(1).add(quartz.mul(0.35)));
  albedo = mix(albedo, R.col('crevice'), crev.mul(0.6));
  const mossCol = mix(R.col('mossDeep'), R.col('mossLight'), n01(midSample.a.mul(2.0).sub(1.0))).mul(float(0.8).add(fuzz.mul(0.3)).add(patchSample.g.mul(2.7).sub(1.35).mul(0.2)));
  albedo = mix(albedo, mossCol, moss);
  albedo = mix(albedo, R.col('grime'), sat(float(1).sub(o)).mul(0.65));

  const roughness = mix(range(R.r, n01(macro).add(grainN.mul(0.2)).sub(0.1)).add(crev.mul(0.04)), float(0.95), moss);
  const height = macro.mul(0.004).add(smoothstep(0, 0.12, chisel).mul(0.0018)).add(grainN.mul(0.0006)).add(sand.mul(0.0006)).sub(pit.mul(0.0012)).add(moss.mul(0.0015).mul(fuzz.add(1)));
  return { albedo, roughness, metalness: float(0), height };
}

function contactField(ctx: MaterialContext): F | undefined {
  if (!ctx.contacts?.length) return undefined;
  let f: F = float(1);
  for (const c of ctx.contacts) {
    const qx = max(abs(P.x.sub(c.x)).sub(c.hx), 0);
    const qz = max(abs(P.z.sub(c.z)).sub(c.hz), 0);
    const d = length(vec3(qx, 0, qz)).sub(c.r);
    f = f.mul(mix(float(0.25), float(1), smoothstep(-0.02, 0.4, d)));
  }
  return f;
}

function puddleField60(ctx: MaterialContext): F {
  if (!ctx.puddles?.length) return smoothstep(0.02, 0.3, lutFbm(vec3(P.x.mul(0.9), 0, P.z.mul(0.9)).add(vec3(3, 0, 1)), 3));
  const wob = lutNoise(P.mul(3.0)).mul(0.18);
  let field: F = float(0);
  for (const pd of ctx.puddles) {
    const c = Math.cos(pd.rot);
    const s = Math.sin(pd.rot);
    const dx = P.x.sub(pd.x);
    const dz = P.z.sub(pd.z);
    const u = dx.mul(c).sub(dz.mul(s)).div(pd.rx);
    const w = dx.mul(s).add(dz.mul(c)).div(pd.rz);
    field = max(field, float(1).sub(smoothstep(0.55, 1.15, length(vec3(u, 0, w)).add(wob))));
  }
  return field;
}

const BUILDERS60: Record<string, (R: Resolved, ctx: MaterialContext) => Surface> = {
  mossyGranite: (R) => graniteSurface60(R, R.num('mossAmount')),

  wetStonePuddle: (R, ctx) => {
    const st = graniteSurface60({ ...resolve('wukong7r/mossy-granite'), color: R.color }, 0.15, contactField(ctx));
    const field = puddleField60(ctx);
    const top = smoothstep(0.85, 0.95, N.y);
    const water = smoothstep(0.55, 0.72, field).mul(top);
    const soak = lutFbm(P.mul(6).add(vec3(4, 0, 9)), 3);
    const wet = smoothstep(0.08, 0.55, field.add(soak.mul(0.22)));
    const darken = float(R.num('wetDarken')).mul(float(0.75).add(soak.mul(0.5)));
    const wr = R.p('waterRoughness') as number[];
    let albedo = mix(st.albedo, st.albedo.mul(float(1).sub(darken)), wet);
    albedo = mix(albedo, mix(st.albedo.mul(0.3), R.col('water'), 0.45), water);
    const damp = float(R.num('dampRoughness')).add(n01(soak).mul(0.3)).add(st.roughness.sub(0.8).mul(0.5));
    const roughness = mix(mix(st.roughness, damp, wet), range([wr[0], wr[1]], n01(lutNoise(P.mul(2.5)))), water);
    if (!ctx.reflection) return { albedo, roughness, metalness: float(0), height: st.height.mul(float(1).sub(water)) };
    const ndv = sat(dot(vec3(0, 1, 0), cameraPosition.sub(P).normalize()));
    const fres = float(0.02).add(float(0.98).mul(float(1).sub(ndv).pow(5)));
    const mirror = vec3(ctx.reflection).mul(max(fres, 0.55)).mul(water);
    return { albedo, roughness, metalness: float(0), height: st.height.mul(float(1).sub(water)), emissive: mirror, specularIntensity: float(1).sub(water) };
  },

  antiqueBronze: (R) => {
    const o = occ(), k = curvature();
    const hf = R.num('hammer');
    const d = lutCellDist(P.mul(hf));
    const ham = lod(hf);
    const macro = lutFbm(P.mul(3.0), 3);
    const cup = d.mul(d).mul(0.0009).mul(ham);
    const sheltered = sat(smoothstep(1.5, 6.0, k.negate()).add(smoothstep(-0.15, -0.75, N.y).mul(0.55)).add(float(1).sub(o).mul(0.9)));
    const gate = smoothstep(-0.25, 0.25, lutFbm(P.mul(2.2).add(vec3(11, 4, 2)), 3));
    const verd = smoothstep(0.38, 0.7, sheltered.mul(gate.mul(0.6).add(0.4)));
    const bronze = mix(R.col('dark'), hex(R.color), smoothstep(0.05, 0.5, d).mul(ham).mul(0.45).add(0.55).add(macro.mul(0.08)));
    const albedo = mix(bronze, R.col('verdigris'), verd);
    const roughness = mix(range(R.r, float(1).sub(smoothstep(0.12, 0.55, d)).mul(ham).add(macro.mul(0.25)).add(0.15)), float(0.85), verd);
    const metalness = mix(float(R.metal), float(0.1), verd);
    return { albedo, roughness, metalness, height: cup.negate().add(macro.mul(0.0004)).add(verd.mul(0.0003)) };
  },

  weatheredLacquer: (R) => {
    const k = curvature(), g = grain();
    const gr = lutFbm(stretch(P, g, 55, 1.2), 3).mul(lod(55));
    const convex = smoothstep(5, 22, k);
    const chip = sat(convex.mul(smoothstep(-0.05, 0.25, lutFbm(P.mul(18), 2))).add(smoothstep(0.6, 0.68, lutFbm(P.mul(9).add(vec3(5, 1, 9)), 3)).mul(0.7)));
    const low = lutFbm(P.mul(0.8), 2);
    const dust = smoothstep(0.45, 0.9, N.y).mul(n01(low)).mul(0.6);
    const rings = smoothstep(0.05, 0.3, abs(fract(lutFbm(stretch(P, g, 7, 0.35), 2).mul(5)).sub(0.5)));
    const faded = hex(R.color).mul(float(0.72).add(low.mul(0.25)).add(gr.mul(0.1)).add(rings.mul(0.22)));
    let albedo = mix(faded, R.col('timber'), chip);
    albedo = mix(albedo, R.col('dust'), dust.mul(0.35));
    const roughness = mix(mix(range(R.r, n01(lutFbm(P.mul(1.5), 2)).add(gr.mul(0.15))), float(0.85), chip), float(0.8), dust.mul(0.5));
    return { albedo, roughness, metalness: float(0), height: gr.mul(0.00018).sub(chip.mul(0.0005)) };
  },

  agedCedar: (R) => {
    const o = occ(), k = curvature(), g = grain();
    const streak = lutFbm(stretch(P, g, 40, 0.8), 3).mul(lod(40));
    const crackN = abs(lutNoise(stretch(P, g, 24, 0.7)));
    const med = lutFbm(P.mul(2.0), 3);
    const crack = float(1).sub(smoothstep(0.0, 0.05, crackN)).mul(smoothstep(0.0, 0.35, med)).mul(lod(60));
    const grime = sat(float(1).sub(o).add(smoothstep(2, 10, k.negate()).mul(0.6)).add(smoothstep(-0.2, -0.8, N.y).mul(0.4)));
    const rings = smoothstep(0.05, 0.3, abs(fract(lutFbm(stretch(P, g, 7, 0.35), 2).mul(5)).sub(0.5)));
    let albedo = mix(R.col('late'), hex(R.color), sat(n01(streak).mul(1.4).sub(0.2)).mul(0.45).add(rings.mul(0.4)).add(0.15));
    albedo = mix(albedo, R.col('late').mul(0.6), crack.mul(0.8));
    albedo = mix(albedo, R.col('grime'), grime.mul(0.6));
    const roughness = range(R.r, n01(med).mul(0.7).add(n01(streak).mul(0.3)).add(grime.mul(0.4)).add(crack.mul(0.3)).sub(0.15));
    return { albedo, roughness, metalness: float(0), height: streak.mul(0.00035).sub(crack.mul(0.0006)) };
  },

  roofTileSlate: (R) => {
    const k = curvature();
    const course = R.num('course');
    const f = fract(P.y.div(course));
    const seam = float(1).sub(smoothstep(0.0, 0.1, f)).mul(lod(1 / course));
    const wear = lutFbm(P.mul(3.0), 3);
    const moss = smoothstep(0.32, 0.6, lutFbm(P.mul(1.4).add(vec3(2, 9, 4)), 3)).mul(smoothstep(0.3, 0.8, N.y)).mul(float(1).sub(smoothstep(3, 12, k))).mul(0.85);
    let albedo = mix(hex(R.color), R.col('glaze'), smoothstep(-0.2, 0.4, wear));
    albedo = albedo.mul(float(1).sub(seam.mul(0.45)));
    albedo = mix(albedo, R.col('moss'), moss);
    const damp = smoothstep(0.2, 0.9, N.y).mul(n01(lutFbm(P.mul(0.7), 2)));
    const roughness = mix(range(R.r, n01(wear).sub(damp.mul(0.5)).add(seam.mul(0.3))), float(0.92), moss);
    return { albedo, roughness, metalness: float(0), height: sin(f.mul(Math.PI)).mul(0.0015).mul(lod(1 / course)).add(wear.mul(0.0004)).add(moss.mul(0.001)) };
  },

  idolStone: (R) => {
    const o = occ(), k = curvature();
    const fine = lutFbm(P.mul(80), 2).mul(lod(80));
    const med = lutFbm(P.mul(8), 3);
    const streak = smoothstep(0.15, 0.5, lutFbm(vec3(P.x.mul(30), P.y.mul(1.6), P.z.mul(30)), 3)).mul(lod(30));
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
    const bf = 12;
    const du = fract(P.x.add(P.y).add(P.z.mul(0.5)).mul(bf));
    const dv = fract(P.x.sub(P.y).add(P.z.mul(0.5)).mul(bf));
    const lattice = max(float(1).sub(smoothstep(0.0, 0.1, abs(du.sub(0.5)))), float(1).sub(smoothstep(0.0, 0.1, abs(dv.sub(0.5)))));
    const cu = min(du, float(1).sub(du)), cv = min(dv, float(1).sub(dv));
    const boss = float(1).sub(smoothstep(0.1, 0.16, max(cu, cv)));
    const motif = max(lattice, boss).mul(lod(bf)).mul(smoothstep(-0.35, 0.2, lutFbm(P.mul(1.5), 2)));
    const fray = smoothstep(10, 30, k);
    let albedo = mix(hex(R.color), R.col('gold'), motif.mul(0.55));
    albedo = albedo.mul(float(0.85).add(lutFbm(P.mul(3), 2).mul(0.2))).mul(float(1).sub(fray.mul(0.45)));
    return {
      albedo,
      roughness: range(R.r, n01(lutFbm(P.mul(6), 2)).add(motif.mul(-0.3)).add(fray.mul(0.4))),
      metalness: float(0),
      height: weave.mul(0.00004),
      sheen: R.col('sheen').mul(0.7),
      sheenRoughness: R.num('sheenRoughness'),
    };
  },

  mountainCliff: (R) => {
    const { fbmTex } = getVolumeNoiseLUT();
    const o = occ();
    const detail = R.num('detail');
    const sv = P.y.mul(0.9).add(lutFbm(P.mul(0.07), 3).mul(3)).add(P.x.mul(0.15));
    const band = abs(fract(sv).sub(0.5)).mul(2);
    // 2 LUT fetches replace 6 Perlin octaves for 3D domain warp + joint mask
    const warp = lutWarpVec3(P.mul(0.12)).mul(2.2);
    const jointMask = smoothstep(0.05, 0.3, lutFbm(P.mul(0.09).add(vec3(9, 9, 9)), 2));
    const dip = vec3(0.92, 0.33, 0.2).normalize();
    const e1 = mix(float(0.5), lutCellEdge(stretch(P.add(warp), dip, 0.26, 0.07)), jointMask);
    const e2 = detail ? lutCellEdge(P.mul(1.1)) : float(0.5);
    const lodMid = detail ? lod(1.1) : float(0);
    const micro = detail ? lutFbm(P.mul(9), 3).mul(lod(9)) : float(0);
    const toneSample = texture3D(fbmTex, P.mul(0.3 / 8));
    const tone = toneSample.b.mul(3.0).sub(1.5);
    const crack = sat(float(1).sub(smoothstep(0, 0.04, e1)).mul(0.7).add(float(1).sub(smoothstep(0, 0.035, e2)).mul(lodMid).mul(jointMask).mul(0.35)));
    let rock = mix(R.col('basalt'), hex(R.color), sat(n01(tone).add(smoothstep(0.45, 0.6, band).mul(0.25))));
    // Share 2.5/m fetch across lichen, mid-mottle, and moss color variation
    const m25 = texture3D(fbmTex, P.mul(2.5 / 8).add(vec3(1 / 8, 4 / 8, 2 / 8)));
    rock = mix(rock, R.col('lichen'), smoothstep(0.55, 0.66, m25.b.mul(3.0).sub(1.5)).mul(0.45));
    const mid = detail ? m25.g.mul(2.7).sub(1.35).mul(0.3).add(lutFbm(P.mul(6).add(vec3(3, 3, 8)), 2).mul(lod(6)).mul(0.15)) : float(0);
    rock = rock.mul(float(1).sub(crack.mul(0.45))).mul(float(0.86).add(micro.mul(0.22)).add(mid));
    const wet = smoothstep(0.2, 0.55, lutFbm(vec3(P.x.mul(1.2), P.y.mul(0.08), P.z.mul(1.2)), 3)).mul(float(1).sub(smoothstep(0.4, 0.7, N.y)));
    rock = mix(rock, rock.mul(0.55), wet);
    const ground = smoothstep(0.42, 0.78, N.y);
    const patch = lutFbm(P.mul(0.18).add(vec3(1, 5, 2)), 3);
    const skirt = sat(float(1).sub(o));
    const moss = sat(ground.mul(smoothstep(-0.25, 0.15, patch)).add(skirt.mul(0.5)));
    const soil = sat(ground.mul(float(1).sub(moss)).mul(0.75).add(skirt.mul(0.4)));
    const mossCol = R.col('moss').mul(float(0.7).add(n01(m25.a.mul(2.0).sub(1.0)).mul(0.45)).add(micro.mul(0.2)));
    let albedo = mix(rock, R.col('soil'), soil);
    albedo = mix(albedo, mossCol, moss).mul(float(1).sub(skirt.mul(0.3)));
    const roughness = mix(mix(mix(range(R.r, n01(tone).mul(0.3).add(0.6).add(micro.mul(0.1))), float(0.45), wet), float(0.9), soil), float(0.95), moss);
    const height = lutFbm(P.mul(0.5), 3).mul(0.06).add(smoothstep(0, 0.15, e1).mul(0.05)).add(smoothstep(0, 0.12, e2).mul(0.012).mul(lodMid))
      .add(micro.mul(0.003)).add(smoothstep(0.4, 0.6, band).mul(0.012)).add(moss.mul(0.004));
    return { albedo, roughness, metalness: float(0), height };
  },

  pineBark: (R) => {
    const o = occ(), g = grain();
    const plates = lutCellEdge(stretch(P, g, 9, 2.2));
    const fine = lutFbm(stretch(P, g, 30, 4), 2).mul(lod(30));
    const fiss = float(1).sub(smoothstep(0.0, 0.16, plates));
    const lichen = smoothstep(0.5, 0.62, lutFbm(P.mul(1.3).add(vec3(3, 3, 3)), 3)).mul(float(1).sub(fiss));
    let albedo = hex(R.color).mul(float(0.85).add(fine.mul(0.2)).add(lutFbm(P.mul(0.8), 2).mul(0.15)));
    albedo = mix(albedo, R.col('fissure'), fiss.mul(0.85));
    albedo = mix(albedo, R.col('lichen'), lichen.mul(0.5));
    albedo = albedo.mul(float(1).sub(sat(float(1).sub(o)).mul(0.4)));
    return { albedo, roughness: range(R.r, fiss.mul(0.7).add(n01(fine).mul(0.3))), metalness: float(0), height: float(1).sub(fiss).mul(0.012).add(fine.mul(0.0012)) };
  },

  foliageDark: (R) => {
    const v = lutFbm(P.mul(1.2).add(vec3(9, 1, 7)), 3);
    const f = lutNoise(P.mul(6.0));
    const albedo = mix(hex(R.color), R.col('tip'), sat(n01(v).mul(0.7).add(f.mul(0.2)))).mul(float(0.82).add(f.mul(0.18)));
    return { albedo, roughness: range(R.r, n01(f)), metalness: float(0), height: float(0), thickness: R.col('back').mul(R.num('translucency')) };
  },

  bambooCulm: (R) => {
    const o = occ(), g = grain();
    const fib = lutFbm(stretch(P, g, 120, 1.5), 2).mul(lod(120));
    const mottle = smoothstep(0.2, 0.6, lutFbm(P.mul(2.5), 3));
    const aged = sat(float(1).sub(o).mul(1.2).add(mottle.mul(0.35)));
    const albedo = mix(hex(R.color), R.col('aged'), aged).mul(float(0.9).add(fib.mul(0.12)));
    return { albedo, roughness: range(R.r, n01(lutFbm(P.mul(1.6), 3)).mul(0.6).add(n01(fib).mul(0.3)).add(aged.mul(0.5)).sub(0.1)), metalness: float(0), height: fib.mul(0.00015) };
  },

  ashEmber: (R) => {
    const powder = lutFbm(P.mul(40), 2).mul(lod(40));
    const char = smoothstep(0.05, 0.4, lutFbm(P.mul(3.5), 3));
    const ember = float(1).sub(smoothstep(0.04, 0.22, lutCellDist(P.mul(55)))).mul(smoothstep(0.15, 0.45, lutFbm(P.mul(12).add(vec3(2, 2, 2)), 2)));
    const albedo = mix(hex(R.color).mul(float(0.9).add(powder.mul(0.15))), R.col('char'), char.mul(0.7));
    return {
      albedo,
      roughness: range(R.r, n01(lutFbm(P.mul(5), 2)).mul(0.6).add(n01(powder).mul(0.2)).add(char.mul(0.4)).sub(0.1)),
      metalness: float(0),
      height: powder.mul(0.0004),
      emissive: R.col('ember').mul(R.num('emberIntensity')).mul(ember),
    };
  },
};

const SWAY: Record<string, true> = { foliageDark: true, pineBark: true, bambooCulm: true };
const cache60 = new Map<string, BuiltMaterial>();

export function buildMaterial60(id: string, opts: { variant?: string; side?: THREE.Side; ctx?: MaterialContext; ctxKey?: string } = {}): BuiltMaterial {
  const key = `${id}|${opts.variant ?? ''}|${opts.side ?? THREE.FrontSide}|${opts.ctxKey ?? ''}`;
  const hit = cache60.get(key);
  if (hit) return hit;
  const rec = RECIPES[id];
  const R = resolve(id, opts.variant);
  const s = BUILDERS60[rec.builder](R, opts.ctx ?? {});
  const mat = s.thickness ? new MeshSSSNodeMaterial() : s.sheen || s.specularIntensity ? new MeshPhysicalNodeMaterial() : new MeshStandardNodeMaterial();
  mat.colorNode = s.albedo;
  mat.roughnessNode = s.roughness;
  mat.metalnessNode = s.metalness;
  // Skip redundant bumpNormal evaluation when height is constant zero (e.g. foliageDark)
  if (rec.builder !== 'foliageDark') mat.normalNode = bumpNormal(s.height);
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
  cache60.set(key, built);
  return built;
}
