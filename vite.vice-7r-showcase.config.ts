/**
 * 005 Vice Ocean Drive R7 standalone showcase: one self-contained HTML file (JS, CSS and JSON inlined; no external
 * URLs, CDNs, fonts or textures; every material is procedural TSL).
 *   npm run build:showcase:vice-7r
 * Writes dist-showcase/vice-ocean-drive-7r.html.
 */
import { defineConfig } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';
import path from 'node:path';

const SCENE = path.resolve(__dirname, 'src/scenes/005-vice-ocean-drive-7r');
const OUT = path.resolve(__dirname, 'dist-showcase');
const FILE = 'vice-ocean-drive-7r.html';

export default defineConfig({
  root: path.join(SCENE, 'showcase'),
  base: './',
  resolve: { alias: { '@': path.resolve(__dirname, 'src') } },
  plugins: [
    viteSingleFile({ removeViteModuleLoader: true }),
  ],
  build: {
    outDir: OUT,
    emptyOutDir: false, // dist-showcase also holds showcase.html and wukong-shrine-7r-60fps.html
    target: 'esnext',
    assetsInlineLimit: Infinity,
    cssCodeSplit: false,
    modulePreload: false,
    reportCompressedSize: false,
    rolldownOptions: {
      input: path.join(SCENE, 'showcase', FILE),
      // Vite 8 / Rolldown replacement for inlineDynamicImports: true
      output: { codeSplitting: false },
    },
  },
});
