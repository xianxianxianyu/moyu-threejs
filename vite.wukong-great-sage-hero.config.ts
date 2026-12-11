/**
 * 017 Black Myth: Wukong · Great Sage Armor (大圣套装 · 天命人) Hero #1 Showcase:
 * Single self-contained offline HTML bundle with ZERO external URLs over file://:
 * - Inlines Blender 5.3 wukong-great-sage.glb (FLOAT32, zero-WASM), scanned skin pore maps,
 *   Wave 1 95-score Jingubang, and CC0 Poly Haven Shrine Studio + Thunderclap Dawn HDRIs.
 *   npx vite build --config vite.wukong-great-sage-hero.config.ts
 * Writes dist-showcase/wukong-great-sage-hero-7r.html.
 */
import path from 'node:path';
import { defineConfig } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';

const SCENE = path.resolve(__dirname, 'src/scenes/017-wukong-great-sage-hero');
const OUT = path.resolve(__dirname, 'dist-showcase');
const FILE = 'wukong-great-sage-hero-7r.html';

export default defineConfig({
  root: path.join(SCENE, 'r7'),
  base: './',
  assetsInclude: ['**/*.glb', '**/*.hdr', '**/*.png', '**/*.jpg'],
  resolve: { alias: { '@': path.resolve(__dirname, 'src') } },
  plugins: [viteSingleFile({ removeViteModuleLoader: true })],
  build: {
    outDir: OUT,
    emptyOutDir: false, // CRITICAL: preserves sibling showcases in dist-showcase/
    target: 'esnext',
    assetsInlineLimit: Infinity,
    cssCodeSplit: false,
    modulePreload: false,
    reportCompressedSize: false,
    rolldownOptions: {
      input: path.join(SCENE, 'r7', FILE),
      output: { codeSplitting: false },
    },
  },
});
