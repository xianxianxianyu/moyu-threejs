import * as THREE from 'three/webgpu';
import ds from './vice-7r.json';
import { RECIPES } from '@/materials/vice7r/recipes';

export interface LintIssue { slot?: string; recipe: string; message: string }
export interface LintReport { recipes: number; slots: number; errors: LintIssue[] }

interface ClassBounds { albedoLinearLuma?: number[]; roughness?: number[]; metalness?: number[]; opacity?: number[]; intensity?: number[] }
interface SlotEntry { class: string; albedo: string; intensity?: number; recipe: string; params?: Record<string, number | number[]> }

const within = (v: number, b?: number[]) => !b || (v >= b[0] - 1e-9 && v <= b[1] + 1e-9);

/** L0 physical-bounds lint for every vice7r recipe and every design-system slot that uses one. */
export function lintVice7r(): LintReport {
  const bounds = ds.pbrClassBounds as Record<string, ClassBounds>;
  const errors: LintIssue[] = [];
  for (const r of RECIPES.values()) {
    const b = bounds[r.class];
    if (!b) { errors.push({ recipe: r.id, message: `no pbrClassBounds for class ${r.class}` }); continue; }
    if (!within(r.roughness[0], b.roughness) || !within(r.roughness[1], b.roughness)) errors.push({ recipe: r.id, message: `roughness ${r.roughness} outside ${b.roughness}` });
    if (!within(r.metalness, b.metalness)) errors.push({ recipe: r.id, message: `metalness ${r.metalness} outside ${b.metalness}` });
    if (r.opacity && (!within(r.opacity[0], b.opacity) || !within(r.opacity[1], b.opacity))) errors.push({ recipe: r.id, message: `opacity ${r.opacity} outside ${b.opacity}` });
    if (r.intensity && (!within(r.intensity[0], b.intensity) || !within(r.intensity[1], b.intensity))) errors.push({ recipe: r.id, message: `intensity ${r.intensity} outside ${b.intensity}` });
    if (r.roughness[1] - r.roughness[0] <= 0) errors.push({ recipe: r.id, message: 'roughness range must be non-uniform' });
    if (r.layers.length === 0) errors.push({ recipe: r.id, message: 'no layers' });
  }
  const slots = Object.entries(ds.materials as Record<string, SlotEntry>);
  for (const [slot, s] of slots) {
    const r = RECIPES.get(s.recipe);
    if (!r) { errors.push({ slot, recipe: s.recipe, message: 'recipe missing from src/materials/manifest.json' }); continue; }
    if (r.class !== s.class) errors.push({ slot, recipe: r.id, message: `slot class ${s.class} != recipe class ${r.class}` });
    const b = bounds[r.class] ?? {};
    if (s.class !== 'emissive' && s.class !== 'glass') {
      const c = new THREE.Color(s.albedo);
      const luma = 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
      if (!within(luma, b.albedoLinearLuma)) errors.push({ slot, recipe: r.id, message: `albedo linear luma ${luma.toFixed(3)} outside ${b.albedoLinearLuma}` });
    }
    if (s.class === 'emissive' && s.intensity !== undefined && !within(s.intensity, b.intensity)) errors.push({ slot, recipe: r.id, message: `intensity ${s.intensity} outside ${b.intensity}` });
    const pr = s.params?.rough;
    if (Array.isArray(pr) && (!within(pr[0], b.roughness) || !within(pr[1], b.roughness) || pr[1] <= pr[0])) errors.push({ slot, recipe: r.id, message: `params.rough ${pr} invalid for ${r.class}` });
  }
  return { recipes: RECIPES.size, slots: slots.length, errors };
}
