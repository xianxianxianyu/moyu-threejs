/**
 * 黄风岭 · 卧虎寺巨佛血池 (`008-wukong-tiger-blood-pool`) — R7 60 FPS standalone offline showcase:
 * Single self-contained HTML bundle (zero external URLs, CDNs, fonts, or bitmap textures;
 * 100% procedural TSL backed by Q1 VolumeNoiseLUT, StaticShadowBaker, StaticMergeProxy,
 * DirtyPlanarReflector, AdaptivePostStack & Q3 windErodedSandstone).
 *   npx vite build --config vite.wukong-tiger.config.ts
 * Writes dist-showcase/wukong-tiger-blood-pool-7r.html.
 */
import path from 'node:path';
import { defineConfig } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';

const SCENE_R7 = path.resolve(__dirname, 'src/scenes/008-wukong-tiger-blood-pool/r7');
const OUT = path.resolve(__dirname, 'dist-showcase');
const FILE = 'wukong-tiger-blood-pool-7r.html';

export default defineConfig({
  root: SCENE_R7,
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
      input: path.join(SCENE_R7, FILE),
      // Vite 8 / Rolldown spelling of inlineDynamicImports: true
      output: { codeSplitting: false },
    },
  },
});
