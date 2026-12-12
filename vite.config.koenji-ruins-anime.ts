/**
 * 017 JR Koenji Station (Post-Apocalyptic Flooded Overgrown Ruins — Anime Track)
 * Standalone offline single-file HTML showcase bundler (`vite-plugin-singlefile`):
 *   npx vite build --config vite.config.koenji-ruins-anime.ts
 * Writes `dist-showcase/koenji-ruins-anime-7r.html` without touching sibling showcases.
 */
import path from 'node:path';
import { defineConfig } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';

const SCENE = path.resolve(__dirname, 'src/scenes/017-koenji-ruins-anime');
const OUT = path.resolve(__dirname, 'dist-showcase');
const FILE = 'koenji-ruins-anime-7r.html';

export default defineConfig({
  root: SCENE,
  base: './',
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
      input: path.join(SCENE, FILE),
      output: { codeSplitting: false },
    },
  },
});
