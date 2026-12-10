/**
 * Hero Prop Showcase — 药师青花葫芦 (Medicine Sage Gourd) + Q3 porcelainGlazeGilt.
 * Single self-contained offline HTML bundle (zero external URLs, CDNs, fonts, or bitmap textures;
 * 100% procedural TSL backed by Q1 VolumeNoiseLUT & startup-baked 1024x512 craft atlases).
 *   npx vite build --config vite.prop-medicine-gourd.config.ts
 * Writes dist-showcase/prop-wukong-medicine-gourd.html.
 */
import path from 'node:path';
import { defineConfig } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';

const SCENE = path.resolve(__dirname, 'src/scenes/props/wukong-medicine-gourd');
const OUT = path.resolve(__dirname, 'dist-showcase');
const FILE = 'prop-wukong-medicine-gourd.html';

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
