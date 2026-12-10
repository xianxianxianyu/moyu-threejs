/**
 * 浮屠界 · 深渊青铜巨塔 (010-wukong-pagoda-realm) — Standalone R7 60 FPS Showcase Config:
 * Single self-contained offline HTML bundle (zero external URLs, CDNs, fonts, or bitmap textures;
 * 100% procedural TSL + startup-baked 1024×512 Buddhist Sutra relief DataTextures powered by
 * Q1 VolumeNoiseLUT, StaticShadowBaker, StaticMergeProxy, AdaptivePostStack & Q3 carvedScriptRelief).
 *   npx vite build --config vite.wukong-pagoda.config.ts
 * Writes dist-showcase/wukong-pagoda-realm-7r.html.
 */
import path from 'node:path';
import { defineConfig } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';

const SCENE = path.resolve(__dirname, 'src/scenes/010-wukong-pagoda-realm/r7');
const OUT = path.resolve(__dirname, 'dist-showcase');
const FILE = 'wukong-pagoda-realm-7r.html';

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
      // Vite 8 / Rolldown spelling of inlineDynamicImports: true
      output: { codeSplitting: false },
    },
  },
});
