import path from 'node:path';
import { defineConfig } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';

/**
 * R7 60 fps standalone showcase (same scene, render-layer optimised): one self-contained HTML file (JS, CSS and every generated asset inlined;
 * the scene is fully procedural, so there are no textures, fonts or CDN imports to fetch).
 *   npm run build:showcase:wukong-7r
 */
export default defineConfig({
  resolve: { alias: { '@': path.resolve(__dirname, 'src') } },
  plugins: [viteSingleFile()],
  build: {
    outDir: 'dist-showcase',
    emptyOutDir: false, // dist-showcase/ also holds the committed v3 showcase.html and vice-ocean-drive-7r.html
    target: 'esnext',
    cssCodeSplit: false,
    modulePreload: false,
    assetsInlineLimit: Infinity,
    rolldownOptions: {
      input: 'wukong-shrine-7r-60fps.html',
      // Vite 8 / Rolldown spelling of inlineDynamicImports: true (one JS chunk, inlined by viteSingleFile)
      output: { codeSplitting: false },
    },
  },
});
