import path from 'node:path';
import { defineConfig } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';

/**
 * Standalone single-file offline HTML showcase for 定风珠 (Wind Tamer):
 *   npx vite build --config vite.prop-wind-tamer.config.ts
 * Outputs `dist-showcase/prop-wukong-wind-tamer.html` with zero external requests.
 */
export default defineConfig({
  root: path.resolve(__dirname, 'src/scenes/props/wukong-wind-tamer'),
  resolve: { alias: { '@': path.resolve(__dirname, 'src') } },
  plugins: [viteSingleFile()],
  build: {
    outDir: path.resolve(__dirname, 'dist-showcase'),
    emptyOutDir: false,
    target: 'esnext',
    cssCodeSplit: false,
    modulePreload: false,
    assetsInlineLimit: Infinity,
    rolldownOptions: {
      input: path.resolve(__dirname, 'src/scenes/props/wukong-wind-tamer/prop-wukong-wind-tamer.html'),
      output: { codeSplitting: false },
    },
  },
});
