/**
 * 007 New Thunderclap Temple Snow (小雷音寺 · 雪境山门与六层佛塔) R7 standalone 60 FPS showcase:
 * Single self-contained offline HTML bundle (zero external URLs, CDNs, fonts, or bitmap textures;
 * 100% procedural TSL backed by Q1 VolumeNoiseLUT & Q3 snowAccumulation).
 *   npx vite build --config vite.wukong-thunderclap.config.ts
 * Writes dist-showcase/wukong-thunderclap-snow-7r.html.
 */
import path from 'node:path';
import { defineConfig } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';

const SCENE = path.resolve(__dirname, 'src/scenes/007-wukong-thunderclap-snow');
const OUT = path.resolve(__dirname, 'dist-showcase');
const FILE = 'wukong-thunderclap-snow-7r.html';

export default defineConfig({
  root: path.join(SCENE, 'r7'),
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
      input: path.join(SCENE, 'r7', FILE),
      // Vite 8 / Rolldown spelling of inlineDynamicImports: true
      output: { codeSplitting: false },
    },
  },
});
