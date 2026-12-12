/**
 * 018 Black Myth: Wukong Combat Arena (黑神话：大圣演武场) — single self-contained offline HTML bundle over file://.
 * Inlines the 017 Great Sage GLB, Wave 1 Jingubang, CC0 HDRI and the full SimulationKernel.
 *   npm run build:showcase:wukong-combat
 * Writes dist-showcase/wukong-combat-arena-7r.html.
 */
import path from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';

const SCENE = path.resolve(__dirname, 'src/scenes/018-wukong-combat-arena');
const OUT = path.resolve(__dirname, 'dist-showcase');
const FILE = 'wukong-combat-arena-7r.html';

/** Emit the scene's index.html under the R7 showcase file name (runs after single-file inlining). */
function renameHtml(): Plugin {
  return {
    name: 'moyu-018-rename-html',
    enforce: 'post',
    generateBundle(_opts, bundle) {
      const key = Object.keys(bundle).find((k) => k.endsWith('index.html'));
      if (!key) return;
      const asset = bundle[key];
      if (asset.type !== 'asset') return;
      delete bundle[key];
      this.emitFile({ type: 'asset', fileName: FILE, source: asset.source });
    },
  };
}

export default defineConfig({
  root: SCENE,
  base: './',
  assetsInclude: ['**/*.glb', '**/*.hdr', '**/*.png', '**/*.jpg'],
  resolve: { alias: { '@': path.resolve(__dirname, 'src') } },
  plugins: [viteSingleFile({ removeViteModuleLoader: true }), renameHtml()],
  build: {
    outDir: OUT,
    emptyOutDir: false, // CRITICAL: preserves sibling showcases in dist-showcase/
    target: 'esnext',
    assetsInlineLimit: Infinity,
    cssCodeSplit: false,
    modulePreload: false,
    reportCompressedSize: false,
    rolldownOptions: {
      input: path.join(SCENE, 'index.html'),
      output: { codeSplitting: false },
    },
  },
});
