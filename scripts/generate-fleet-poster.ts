import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
import type { VehicleCatalogManifest } from '../src/assets/vehicles/contract/vehicleSchema';

const ROOT = process.cwd();
const MANIFEST_PATH = path.join(ROOT, 'src', 'assets', 'vehicles', 'manifest.json');
const OUT_PATH = path.join(ROOT, 'src', 'assets', 'vehicles', 'renders', 'horizon-18-fleet-master.png');

function toDataUri(relPath: string): string {
  const abs = path.resolve(ROOT, relPath);
  const b64 = fs.readFileSync(abs).toString('base64');
  return `data:image/png;base64,${b64}`;
}

async function main(): Promise<void> {
  const manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8')) as VehicleCatalogManifest;
  const rowsHtml = manifest.families
    .map((fam) => {
      const cars = manifest.vehicles.filter((v) => v.family === fam.id);
      const cards = cars
        .map((car) => {
          const heroUri = toDataUri(car.thumbs.hero);
          const kb = (car.glbBytes / 1024 / 1024).toFixed(2);
          const tris = `${(car.triangles / 1000).toFixed(1)}k`;
          return `
            <div class="card">
              <div class="thumb-wrap">
                <img src="${heroUri}" alt="${car.name}" />
                <span class="badge-dt">${car.drivetrain.toUpperCase()}</span>
                <span class="badge-lic">${car.license}</span>
              </div>
              <div class="meta">
                <div class="meta-top">
                  <span class="swatch" style="background:${car.defaultPaint.baseHex}"></span>
                  <span class="car-name">${car.name}</span>
                </div>
                <div class="specs">
                  <span>${car.powerHp} HP</span>
                  <span>${car.massKg} kg</span>
                  <span>${tris} tris</span>
                  <span>${kb} MB</span>
                  <span class="preset">${car.physicsPreset}</span>
                </div>
              </div>
            </div>`;
        })
        .join('');

      return `
        <section class="fam-row">
          <div class="fam-hdr" style="border-left-color:${fam.accentHex}">
            <span class="fam-title" style="color:${fam.accentHex}">${fam.label.toUpperCase()}</span>
            <span class="fam-desc">${fam.description}</span>
            <span class="fam-count">${cars.length} VEHICLES</span>
          </div>
          <div class="cards-grid">${cards}</div>
        </section>`;
    })
    .join('');

  const html = `<!doctype html>
  <html>
    <head>
      <meta charset="utf-8" />
      <style>
        * { box-sizing: border-box; margin: 0; padding: 0; }
        body {
          width: 1920px;
          background: radial-gradient(circle at 20% 0%, #14223b 0%, #090e18 48%, #060910 100%);
          color: #eef4fc;
          font-family: -apple-system, BlinkMacSystemFont, "SF Pro Display", "Segoe UI", sans-serif;
          padding: 36px 40px 40px;
        }
        header {
          display: flex;
          justify-content: space-between;
          align-items: flex-end;
          padding-bottom: 22px;
          margin-bottom: 24px;
          border-bottom: 1px solid rgba(140, 185, 235, 0.22);
        }
        h1 {
          font-size: 38px;
          font-weight: 800;
          letter-spacing: 0.02em;
          line-height: 1.1;
        }
        h1 span { color: #22e8ff; }
        .subtitle {
          margin-top: 8px;
          font-size: 16px;
          color: #93a8c4;
        }
        .header-pills {
          display: flex;
          gap: 10px;
        }
        .pill {
          padding: 8px 14px;
          border-radius: 999px;
          font-size: 13px;
          font-weight: 700;
          letter-spacing: 0.04em;
          background: rgba(34, 232, 255, 0.12);
          border: 1px solid rgba(34, 232, 255, 0.36);
          color: #9cf5ff;
        }
        .pill.mit {
          background: rgba(52, 211, 153, 0.14);
          border-color: rgba(52, 211, 153, 0.42);
          color: #a6f7d6;
        }
        .fam-row { margin-bottom: 24px; }
        .fam-row:last-child { margin-bottom: 0; }
        .fam-hdr {
          display: flex;
          align-items: center;
          gap: 14px;
          border-left: 5px solid #22e8ff;
          padding-left: 14px;
          margin-bottom: 12px;
        }
        .fam-title { font-size: 18px; font-weight: 800; letter-spacing: 0.08em; }
        .fam-desc { font-size: 13.5px; color: #8da2be; flex: 1; }
        .fam-count {
          font-size: 11px; font-weight: 700; letter-spacing: 0.08em;
          color: #b7c8df; background: rgba(255,255,255,0.06);
          padding: 4px 10px; border-radius: 999px;
        }
        .cards-grid {
          display: grid;
          grid-template-columns: repeat(3, 1fr);
          gap: 18px;
        }
        .card {
          background: rgba(13, 19, 32, 0.92);
          border: 1px solid rgba(145, 190, 240, 0.18);
          border-radius: 14px;
          overflow: hidden;
          box-shadow: 0 10px 26px rgba(0, 0, 0, 0.42);
        }
        .thumb-wrap {
          position: relative;
          width: 100%;
          aspect-ratio: 16 / 9;
          background: #060910;
          overflow: hidden;
        }
        .thumb-wrap img {
          width: 100%;
          height: 100%;
          object-fit: cover;
          display: block;
        }
        .badge-dt, .badge-lic {
          position: absolute;
          top: 10px;
          padding: 3px 9px;
          border-radius: 999px;
          font-size: 11px;
          font-weight: 800;
          letter-spacing: 0.06em;
          backdrop-filter: blur(8px);
        }
        .badge-dt {
          left: 10px;
          background: rgba(8, 12, 20, 0.78);
          border: 1px solid rgba(255, 255, 255, 0.26);
          color: #ffffff;
        }
        .badge-lic {
          right: 10px;
          background: rgba(16, 185, 129, 0.24);
          border: 1px solid rgba(52, 211, 153, 0.55);
          color: #a7f3d0;
        }
        .meta {
          padding: 12px 14px 13px;
        }
        .meta-top {
          display: flex;
          align-items: center;
          gap: 9px;
          margin-bottom: 6px;
        }
        .swatch {
          width: 13px;
          height: 13px;
          border-radius: 50%;
          border: 1.5px solid rgba(255,255,255,0.65);
          flex-shrink: 0;
        }
        .car-name {
          font-size: 16px;
          font-weight: 700;
          color: #f4f8ff;
          white-space: nowrap;
          overflow: hidden;
          text-overflow: ellipsis;
        }
        .specs {
          display: flex;
          gap: 10px;
          font-size: 12px;
          color: #93a7c2;
          font-variant-numeric: tabular-nums;
          align-items: center;
        }
        .specs .preset {
          margin-left: auto;
          font-size: 11px;
          font-weight: 700;
          color: #7eeeff;
          background: rgba(34, 232, 255, 0.11);
          padding: 2px 7px;
          border-radius: 5px;
        }
      </style>
    </head>
    <body>
      <header>
        <div>
          <h1>MOYU HORIZON FLEET · <span>18-VEHICLE L2 CATALOG</span></h1>
          <div class="subtitle">6 Orthogonal Vehicle Families × 3 Vehicles · 100% MIT Normalized StandardCarRig GLBs · Q3 Automotive TSL + Q1 6-DOF Pacejka Physics</div>
        </div>
        <div class="header-pills">
          <div class="pill">6 FAMILIES · 18 VEHICLES</div>
          <div class="pill mit">100% MIT LICENSE</div>
          <div class="pill">WEBGPU + WEBGL2</div>
        </div>
      </header>
      ${rowsHtml}
    </body>
  </html>`;

  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1920, height: 1200 }, deviceScaleFactor: 1 });
    await page.setContent(html, { waitUntil: 'load' });
    const height = await page.evaluate(() => document.body.scrollHeight);
    await page.setViewportSize({ width: 1920, height });
    fs.mkdirSync(path.dirname(OUT_PATH), { recursive: true });
    await page.screenshot({ path: OUT_PATH, fullPage: true });
    console.log(`Generated ${path.relative(ROOT, OUT_PATH)} (1920x${height})`);
  } finally {
    await browser.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
