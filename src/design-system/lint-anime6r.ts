import * as THREE from 'three/webgpu';
import ds from './anime-6r.json';
import { getStyleProfile, isStyleProfileId } from './styles';
import type { MaterialClassId } from './styles';
import { ANIME_RECIPES } from '@/materials/anime6r/recipes';

export interface AnimeLintIssue {
  slot?: string;
  recipe: string;
  message: string;
}

export interface AnimeLintReport {
  styleProfile: string;
  recipes: number;
  slots: number;
  errors: AnimeLintIssue[];
}

const within = (v: number, b?: [number, number]) => !b || (v >= b[0] - 1e-9 && v <= b[1] + 1e-9);

/**
 * L2 Style-Profile-Driven Material & Slot Linter for 006-shinkai-coastal-anime.
 * Evaluates all `anime6r/*` recipes & `anime-6r.json` slots against the `anime-painterly` StyleProfile.
 */
export function lintAnime6r(): AnimeLintReport {
  if (!isStyleProfileId(ds.styleProfile)) {
    throw new Error(`anime-6r.json references unknown styleProfile "${ds.styleProfile}"`);
  }
  const profile = getStyleProfile(ds.styleProfile);
  const errors: AnimeLintIssue[] = [];

  for (const r of ANIME_RECIPES.values()) {
    const b = profile.materialBounds[r.class as MaterialClassId];
    if (!b) {
      errors.push({ recipe: r.id, message: `missing materialBounds for class "${r.class}" in ${profile.id}` });
      continue;
    }
    if (!within(r.roughness[0], b.roughness) || !within(r.roughness[1], b.roughness)) {
      errors.push({ recipe: r.id, message: `roughness ${JSON.stringify(r.roughness)} outside ${JSON.stringify(b.roughness)}` });
    }
    if (!within(r.metalness, b.metalness)) {
      errors.push({ recipe: r.id, message: `metalness ${r.metalness} outside ${JSON.stringify(b.metalness)}` });
    }
    if (profile.gateThresholds.requireNonUniformRoughness && r.roughness[1] - r.roughness[0] <= 0) {
      errors.push({ recipe: r.id, message: 'roughness range must be non-uniform' });
    }
    if (r.layers.length === 0) {
      errors.push({ recipe: r.id, message: 'recipe must declare surface layers' });
    }
    if (profile.shading.requireWorldSpaceLUT && !r.lutBacked) {
      errors.push({ recipe: r.id, message: 'recipe must be VolumeNoiseLUT-backed' });
    }
  }

  const slots = Object.entries(ds.materials as Record<string, { class: string; albedo: string; recipe: string }>);
  for (const [slot, s] of slots) {
    const r = ANIME_RECIPES.get(s.recipe);
    if (!r) {
      errors.push({ slot, recipe: s.recipe, message: 'recipe missing from src/materials/manifest.json' });
      continue;
    }
    const b = profile.materialBounds[s.class as MaterialClassId];
    if (!b) {
      errors.push({ slot, recipe: r.id, message: `unknown slot class "${s.class}"` });
      continue;
    }
    if (s.class !== 'emissive' && s.class !== 'glass' && b.albedoLinearLuma) {
      const c = new THREE.Color(s.albedo);
      const luma = 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
      if (!within(luma, b.albedoLinearLuma)) {
        errors.push({
          slot,
          recipe: r.id,
          message: `albedo linear luma ${luma.toFixed(3)} outside ${JSON.stringify(b.albedoLinearLuma)}`,
        });
      }
    }
  }

  return {
    styleProfile: profile.id,
    recipes: ANIME_RECIPES.size,
    slots: slots.length,
    errors,
  };
}
