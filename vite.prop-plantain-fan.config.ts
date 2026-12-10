/**
 * Hero Prop Showcase: 芭蕉扇 (Plantain Fan) + Q3 iridescentMembrane
 * Single self-contained offline HTML bundle (Vite 8 + vite-plugin-singlefile, zero external requests).
 * Writes dist-showcase/prop-wukong-plantain-fan.html (emptyOutDir: false preserves sibling showcases).
 */
import path from 'node:path';
import { defineConfig } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';

const SCENE = path.resolve(__dirname, 'src/scenes/props/wukong-plantain-fan');
const OUT = path.resolve(__dirname, 'dist-showcase');
const FILE = 'prop-wukong-plantain-fan.html';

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
