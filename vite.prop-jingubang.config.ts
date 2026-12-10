/**
 * 如意金箍棒 (Ruyi Jingu Bang) — Wave 1 Hero Prop standalone 60 FPS showcase:
 * Single self-contained offline HTML bundle (zero external URLs, CDNs, fonts, or bitmap textures;
 * 100% procedural TSL + startup-baked high-relief DataTextures powered by Q1 VolumeNoiseLUT & Q3 reliefCavityGoldPolish).
 *   npx vite build --config vite.prop-jingubang.config.ts
 * Writes dist-showcase/prop-wukong-jingubang.html.
 */
import path from 'node:path';
import { defineConfig } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';

const SCENE = path.resolve(__dirname, 'src/scenes/props/wukong-jingubang');
const OUT = path.resolve(__dirname, 'dist-showcase');
const FILE = 'prop-wukong-jingubang.html';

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
