/**
 * 012 Hypercar Track LookDev (Ferrari 458 Circuit + 4-Mode Orthogonal Cross-Style Showcase):
 * Single self-contained offline HTML bundle (zero external URLs, zero Draco WASM fetches;
 * uncompressed normalized MIT Ferrari 458 GLB inlined via Vite assetsInlineLimit + Q1 VolumeNoiseLUT
 * & 4 new Q3 automotive TSL operators).
 *   npx vite build --config vite.hypercar-track-lookdev.config.ts
 * Writes dist-showcase/hypercar-track-lookdev-7r.html.
 */
import path from 'node:path';
import { defineConfig } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';

const SCENE = path.resolve(__dirname, 'src/scenes/012-hypercar-track-lookdev');
const OUT = path.resolve(__dirname, 'dist-showcase');
const FILE = 'hypercar-track-lookdev-7r.html';

export default defineConfig({
  root: path.join(SCENE, 'r7'),
  base: './',
  assetsInclude: ['**/*.glb'],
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
      // Vite 8 / Rolldown spelling of inlineDynamicImports: true
      output: { codeSplitting: false },
    },
  },
});
