/**
 * 016 Character Optics Lab (Q3 Character Photoreal Optical Stack & Anti-Uncanny-Valley Benchmark):
 * Single self-contained offline HTML bundle with ZERO external URLs over file://:
 * - Inlines surgical Lee Perry-Smith optics-bust.glb, scanned Map-COL.jpg & tangent normal map,
 *   and CC0 Poly Haven studio_small_09_1k.hdr HDRI.
 *   npx vite build --config vite.character-optics-lab.config.ts
 * Writes dist-showcase/character-optics-lab-7r.html.
 */
import path from 'node:path';
import { defineConfig } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';

const SCENE = path.resolve(__dirname, 'src/scenes/016-character-optics-lab');
const OUT = path.resolve(__dirname, 'dist-showcase');
const FILE = 'character-optics-lab-7r.html';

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
