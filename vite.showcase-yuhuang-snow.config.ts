/**
 * 019 Yuhuang Snow Bastion (1377 Ming Yuzhou City-Wall Fortress & Temple Complex)
 * Standalone offline single-file HTML showcase bundler (Vite 8 / Rolldown).
 *
 *   npx vite build --config vite.showcase-yuhuang-snow.config.ts
 * Writes dist-showcase/yuhuang-snow-bastion-7r.html (zero external network assets).
 */
import path from 'node:path';
import { defineConfig } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';

const SCENE = path.resolve(__dirname, 'src/scenes/019-yuhuang-snow-bastion');
const OUT = path.resolve(__dirname, 'dist-showcase');
const FILE = 'yuhuang-snow-bastion-7r.html';

export default defineConfig({
  root: SCENE,
  base: './',
  resolve: { alias: { '@': path.resolve(__dirname, 'src') } },
  plugins: [viteSingleFile({ removeViteModuleLoader: true })],
  build: {
    outDir: OUT,
    emptyOutDir: false,
    target: 'esnext',
    assetsInlineLimit: Infinity,
    cssCodeSplit: false,
    modulePreload: false,
    reportCompressedSize: false,
    rolldownOptions: {
      input: path.join(SCENE, FILE),
      output: { codeSplitting: false },
    },
  },
});
