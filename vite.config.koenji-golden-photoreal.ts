/**
 * 018 JR Koenji Station — Active Golden-Hour Chuo Line Platform (Photoreal Track)
 * Standalone offline single-file HTML showcase bundler (Vite 8 / Rolldown).
 *
 *   npx vite build --config vite.config.koenji-golden-photoreal.ts
 * Writes dist-showcase/koenji-golden-photoreal-7r.html (zero external network assets).
 */
import path from 'node:path';
import { defineConfig } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';

const SCENE = path.resolve(__dirname, 'src/scenes/018-koenji-golden-photoreal');
const OUT = path.resolve(__dirname, 'dist-showcase');
const FILE = 'koenji-golden-photoreal-7r.html';

export default defineConfig({
  root: SCENE,
  base: './',
  resolve: { alias: { '@': path.resolve(__dirname, 'src') } },
  plugins: [viteSingleFile({ removeViteModuleLoader: true })],
  build: {
    outDir: OUT,
    emptyOutDir: false, // CRITICAL: preserves sibling committed showcases in dist-showcase/
    target: 'esnext',
    assetsInlineLimit: Infinity,
    cssCodeSplit: false,
    modulePreload: false,
    reportCompressedSize: false,
    rolldownOptions: {
      input: path.join(SCENE, FILE),
      output: { codeSplitting: false },
    },
  },
});
