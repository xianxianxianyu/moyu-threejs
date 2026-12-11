/**
 * L4 Dual-Track Multi-Asset Static Site Config: Horizon Festival 18-Car Playable Showroom.
 *
 * Unlike single-file showcase HTML bundles, this builds a lightweight multi-file web app into
 * `dist-site/horizon-fleet/` and copies all 18 normalized MIT vehicle GLBs + thumbs into
 * `dist-site/horizon-fleet/vehicles/<family>/<id>/` so each car loads lazily on demand (~1.0-1.5 MB)
 * with ZERO external CDN/network requests!
 *
 *   npm run build:site:horizon-fleet
 *   npm run preview:horizon-fleet
 */
import fs from 'node:fs';
import path from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import type { VehicleCatalogManifest } from './src/assets/vehicles/contract/vehicleSchema';

const ROOT = __dirname;
const SCENE_ROOT = path.resolve(ROOT, 'src/scenes/013-horizon-fleet-showroom');
const OUT_DIR = path.resolve(ROOT, 'dist-site/horizon-fleet');
const VEHICLES_MANIFEST_PATH = path.resolve(ROOT, 'src/assets/vehicles/manifest.json');

function loadVehicleManifest(): VehicleCatalogManifest {
  return JSON.parse(fs.readFileSync(VEHICLES_MANIFEST_PATH, 'utf8')) as VehicleCatalogManifest;
}

/**
 * Custom Vite plugin that:
 * 1. Serves `/vehicles/<family>/<id>/{model.glb,thumbs/hero.png,spec.json}` during dev/preview directly from L2 paths.
 * 2. Copies all 18 normalized GLBs + hero thumbs + spec.json into `dist-site/horizon-fleet/vehicles/<family>/<id>/`
 *    during build so the output directory is 100% self-contained locally with zero external requests!
 */
function horizonFleetAssetsPlugin(): Plugin {
  return {
    name: 'moyu-horizon-fleet-assets',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const urlPath = (req.url ?? '').split('?')[0];
        const m = urlPath.match(/^\/vehicles\/([^/]+)\/([^/]+)\/(.+)$/);
        if (!m) return next();
        const [, family, id, rel] = m;
        const manifest = loadVehicleManifest();
        const entry = manifest.vehicles.find((v) => v.family === family && v.id === id);
        if (!entry) return next();

        let srcRel: string | null = null;
        if (rel === 'model.glb') srcRel = entry.modelPath;
        else if (rel === 'spec.json') srcRel = entry.specPath;
        else if (rel === 'rig.json') srcRel = entry.rigPath;
        else if (rel === 'thumbs/hero.png') srcRel = entry.thumbs.hero;
        else if (rel === 'thumbs/rear.png') srcRel = entry.thumbs.rear;
        else if (rel === 'thumbs/wheel.png') srcRel = entry.thumbs.wheel;

        if (!srcRel) return next();
        const abs = path.resolve(ROOT, srcRel);
        if (!fs.existsSync(abs)) return next();

        const ext = path.extname(abs).toLowerCase();
        const mime =
          ext === '.glb'
            ? 'model/gltf-binary'
            : ext === '.png'
              ? 'image/png'
              : ext === '.json'
                ? 'application/json'
                : 'application/octet-stream';
        res.setHeader('Content-Type', mime);
        fs.createReadStream(abs).pipe(res);
      });
    },
    closeBundle() {
      const manifest = loadVehicleManifest();
      let copiedFiles = 0;
      let totalBytes = 0;

      for (const v of manifest.vehicles) {
        const dstDir = path.join(OUT_DIR, 'vehicles', v.family, v.id);
        const dstThumbsDir = path.join(dstDir, 'thumbs');
        fs.mkdirSync(dstThumbsDir, { recursive: true });

        const copies: Array<[string, string]> = [
          [v.modelPath, path.join(dstDir, 'model.glb')],
          [v.specPath, path.join(dstDir, 'spec.json')],
          [v.thumbs.hero, path.join(dstThumbsDir, 'hero.png')],
        ];
        for (const [srcRel, dstAbs] of copies) {
          const srcAbs = path.resolve(ROOT, srcRel);
          fs.copyFileSync(srcAbs, dstAbs);
          copiedFiles++;
          totalBytes += fs.statSync(dstAbs).size;
        }
      }

      console.log(
        `[horizon-fleet-site] Copied ${manifest.vehicles.length} vehicles (${copiedFiles} files, ${(totalBytes / 1024 / 1024).toFixed(1)} MB) into dist-site/horizon-fleet/vehicles/`,
      );
    },
  };
}

export default defineConfig({
  root: SCENE_ROOT,
  base: './',
  resolve: {
    alias: {
      '@': path.resolve(ROOT, 'src'),
    },
  },
  plugins: [horizonFleetAssetsPlugin()],
  build: {
    outDir: OUT_DIR,
    emptyOutDir: true,
    target: 'esnext',
    reportCompressedSize: false,
  },
  preview: {
    port: 4173,
    strictPort: false,
  },
});
