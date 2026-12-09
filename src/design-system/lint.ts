import designSystem from './clay-diorama.json';

export function lintMaterialRecipe(recipe: any) {
  const errors: string[] = [];
  const warnings: string[] = [];

  const base = recipe.base || {};
  const type = recipe.type || 'soft-clay';
  
  // Bounds check based on type
  let bounds;
  if (type === 'soft-clay') bounds = designSystem.physicalBounds.clay;
  if (type === 'glazed-ceramic') bounds = designSystem.physicalBounds['glazed-ceramic'];
  if (type === 'matte-wood') bounds = designSystem.physicalBounds['matte-wood'];
  if (type === 'jelly-broth') bounds = designSystem.physicalBounds.jelly;

  if (bounds) {
    if (base.roughness !== undefined && (base.roughness < bounds.roughness[0] || base.roughness > bounds.roughness[1])) {
      warnings.push(`Roughness ${base.roughness} out of bounds for ${type}`);
    }
    if (base.metalness !== undefined && (base.metalness < bounds.metalness[0] || base.metalness > bounds.metalness[1])) {
      warnings.push(`Metalness ${base.metalness} out of bounds for ${type}`);
    }
  }
  return { errors, warnings };
}

export function resolveColor(colorValue: string | undefined): string | undefined {
  if (!colorValue) return undefined;
  if (colorValue.startsWith('$palette.')) {
    const key = colorValue.replace('$palette.', '');
    return (designSystem.palette as any)[key] || colorValue;
  }
  return colorValue;
}
