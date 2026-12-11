/**
 * 015 Ferrari 458 Spider — Level 2 Industrial Assembly, Exploded View & Active Aero:
 * Single self-contained offline HTML bundle with ZERO external URLs over file://:
 * - Inlines Level 2 articulated MIT Ferrari 458 Spider GLB (`ferrari-articulated.glb`),
 *   Q2 IndustrialAssemblyManifest (`ferrari-articulated.joints.json`), MIT `ferrari_ao.png`,
 *   and TWO genuine CC0 Poly Haven 1K .hdr HDRIs (`studio_small_09` + `qwantani_sunset_puresky`).
 *   npx vite build --config vite.ferrari-industrial-assembly.config.ts
 * Writes dist-showcase/ferrari-industrial-assembly-7r.html.
 */
import path from 'node:path';
import { defineConfig } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';

const SCENE = path.resolve(__dirname, 'src/scenes/015-ferrari-industrial-assembly');
const OUT = path.resolve(__dirname, 'dist-showcase');
const FILE = 'ferrari-industrial-assembly-7r.html';

export default defineConfig({
  root: path.join(SCENE, 'r7'),
  base: './',
  assetsInclude: ['**/*.glb', '**/*.hdr', '**/*.png'],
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
