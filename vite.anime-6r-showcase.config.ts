/**
 * 006 Shinkai Coastal Anime R7 standalone 60 FPS showcase:
 * Single self-contained offline HTML bundle (zero external URLs, CDNs, fonts, or bitmap textures;
 * 100% procedural TSL backed by VolumeNoiseLUT).
 *   npm run build:showcase:anime-6r
 * Writes dist-showcase/shinkai-coastal-anime-7r.html.
 */
import { defineConfig } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';
import path from 'node:path';

const SCENE = path.resolve(__dirname, 'src/scenes/006-shinkai-coastal-anime');
const OUT = path.resolve(__dirname, 'dist-showcase');
const FILE = 'shinkai-coastal-anime-7r.html';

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
