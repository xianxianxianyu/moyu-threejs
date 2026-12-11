/**
 * 011 Battlefield Urban Ruins (战地都市废墟 · 烟尘巷战走廊) R7 standalone 60 FPS showcase:
 * Single self-contained offline HTML bundle (zero external URLs, CDNs, fonts, or bitmap textures;
 * 100% procedural TSL backed by Q1 VolumeNoiseLUT & Q3 photoreal-gritty ops).
 *   npx vite build --config vite.battlefield-urban-ruins.config.ts
 * Writes dist-showcase/battlefield-urban-ruins-7r.html.
 */
import path from 'node:path';
import { defineConfig } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';

const SCENE = path.resolve(__dirname, 'src/scenes/011-battlefield-urban-ruins');
const OUT = path.resolve(__dirname, 'dist-showcase');
const FILE = 'battlefield-urban-ruins-7r.html';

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
