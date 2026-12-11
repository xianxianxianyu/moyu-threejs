/**
 * Moyu GT-01 Apex — 100% Original Copyright-Free Blender 5.3 SubD Hypercar + Q1 6-DOF Physics Showcase:
 * Single self-contained offline HTML bundle (zero third-party assets, zero external URLs, zero Draco WASM).
 *   npx vite build --config vite.moyu-gt01-blender-car.config.ts
 * Writes dist-showcase/moyu-gt01-blender-car-7r.html.
 */
import path from 'node:path';
import { defineConfig } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';

const SCENE = path.resolve(__dirname, 'src/scenes/012-hypercar-track-lookdev');
const OUT = path.resolve(__dirname, 'dist-showcase');
const FILE = 'moyu-gt01-blender-car-7r.html';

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
      output: { codeSplitting: false },
    },
  },
});
