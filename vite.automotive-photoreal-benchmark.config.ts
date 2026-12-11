/**
 * 014 Automotive Photorealism Benchmark (GT7 Scapes Concrete Studio + Sunset Coastal Highway):
 * Single self-contained offline HTML bundle with ZERO external URLs over file://:
 * - Inlines normalized MIT Ferrari 458 Spider GLB, MIT ferrari_ao.png contact shadow,
 *   and TWO genuine CC0 Poly Haven 1K .hdr HDRIs (studio_small_09 + venice_sunset).
 *   npx vite build --config vite.automotive-photoreal-benchmark.config.ts
 * Writes dist-showcase/automotive-photoreal-benchmark-7r.html.
 */
import path from 'node:path';
import { defineConfig } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';

const SCENE = path.resolve(__dirname, 'src/scenes/014-automotive-photoreal-benchmark');
const OUT = path.resolve(__dirname, 'dist-showcase');
const FILE = 'automotive-photoreal-benchmark-7r.html';

export default defineConfig({
  root: path.join(SCENE, 'r7'),
  base: './',
  assetsInclude: ['**/*.glb', '**/*.hdr', '**/*.png'],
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
