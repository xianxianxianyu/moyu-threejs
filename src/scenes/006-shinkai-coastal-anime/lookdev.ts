import * as THREE from 'three/webgpu';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import ds from '@/design-system/anime-6r.json';
import { lintAnime6r } from '@/design-system/lint-anime6r';
import { slotSpec } from '@/assets/anime6r';
import type { Slot } from '@/assets/anime6r';
import { buildAnimeRecipe } from '@/materials/anime6r/recipes';
import { coastalSkyDome } from './lighting';
import { registerLookdevFactory } from './main';

interface LookdevCellSpec {
  slot: Slot;
  title: string;
  subtitle: string;
}

/** 12 curated LookDev studio cells covering all 12 anime6r/* recipes + key palette variants (4x3 grid). */
const CELLS: LookdevCellSpec[] = [
  { slot: 'plaster_cream', title: 'painterly-plaster', subtitle: 'warm cream · cobalt lift' },
  { slot: 'plaster_apricot', title: 'painterly-plaster', subtitle: 'sunlit apricot · peach rim' },
  { slot: 'terrace_concrete', title: 'weathered-concrete', subtitle: 'seawall seams · tide wash' },
  { slot: 'boardwalk_plank', title: 'boardwalk-planks', subtitle: 'sunlit cedar · plank bevels' },
  { slot: 'wet_puddle', title: 'wet-puddle-deck', subtitle: 'sky reflection · rainbow sheen' },
  { slot: 'railing_white', title: 'painted-steel-railing', subtitle: 'enamel white · bright rim' },
  { slot: 'awning_slate', title: 'slate-awning-metal', subtitle: 'ribbed blue-slate overhang' },
  { slot: 'window_glass', title: 'recessed-anime-glass', subtitle: 'indigo depth · diag glint' },
  { slot: 'pole_concrete', title: 'utility-concrete-metal', subtitle: 'coastal pole · sun bleach' },
  { slot: 'ac_shell', title: 'ac-appliance-shell', subtitle: 'crisp 2-tone cel sheet-metal' },
  { slot: 'foliage_sunlit', title: 'painterly-foliage', subtitle: 'yellow-green -> emerald -> teal' },
  { slot: 'ocean_sea', title: 'stylized-ocean', subtitle: 'turquoise sea · sun glints' },
];

// Include headland check in verification list as well (we show all 12 unique recipes!)
// Swap cell #2 (duplicate plaster) to headland_hill so all 12 distinct anime6r/* recipes appear on the 4x3 LookDev sheet!
CELLS[1] = { slot: 'headland_hill', title: 'coastal-headland', subtitle: 'distant bay ridge · cyan haze' };

const COLS = 4;
const ROWS = 3;
const CELL_W = 4.6;
const CELL_H = 3.6;

/**
 * Isolated R4 Anime Painterly LookDev Studio Sheet:
 * Renders all 12 `anime6r/*` TSL recipes (VolumeNoiseLUT-backed) on sphere, rounded cube, and bevelled plate
 * under high-afternoon coastal Shinkai sun + vivid azure sky PMREM IBL.
 */
export function buildLookdev006(renderer: THREE.WebGPURenderer, W: number, H: number) {
  const scene = new THREE.Scene();
  const cfg = ds.lighting.coastalAfternoon;
  // Front-left elevated coastal sun for orthographic LookDev specimens so both warm highlights & cool cobalt shadows read cleanly
  const sunDir = new THREE.Vector3(-14, 13, 12).normalize();

  // Subtle coastal blue-slate studio backdrop so both warm cream highlights and luminous cobalt shadows read cleanly
  scene.background = new THREE.Color('#273552');

  // Coastal sky PMREM environment matching R3/R5 lighting
  const envScene = new THREE.Scene();
  const envSky = coastalSkyDome();
  envSky.scale.setScalar(600);
  envScene.add(envSky);
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(envScene, 0, 1, 1400).texture;
  scene.environmentIntensity = 0.65;

  const halfW = (COLS * CELL_W) / 2;
  const halfH = (ROWS * CELL_H) / 2;
  const camera = new THREE.OrthographicCamera(-halfW, halfW, halfH, -halfH, 0.1, 100);
  camera.position.set(0, 0, 24);
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld(true);

  const sphere = new THREE.SphereGeometry(0.62, 56, 36);
  const cube = new RoundedBoxGeometry(1.04, 1.04, 1.04, 4, 0.13);
  const plate = new RoundedBoxGeometry(1.16, 0.15, 1.16, 3, 0.05);

  const overlay = document.createElement('div');
  Object.assign(overlay.style, {
    position: 'absolute',
    left: '0',
    top: '0',
    width: `${W}px`,
    height: `${H}px`,
    pointerEvents: 'none',
    fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
    color: '#f2f5fc',
  });

  // Top studio header bar
  const header = document.createElement('div');
  header.innerHTML =
    '<span style="font-weight:700;letter-spacing:0.04em">R4 ANIME PAINTERLY LOOKDEV STUDIO</span>' +
    ' &nbsp;·&nbsp; <span style="color:#9ad9f8">006-shinkai-coastal-anime</span>' +
    ' &nbsp;·&nbsp; <span style="color:#ffd8b0">12 VolumeNoiseLUT TSL Recipes (anime-painterly)</span>';
  Object.assign(header.style, {
    position: 'absolute',
    left: '28px',
    top: '14px',
    fontSize: '18px',
    textShadow: '0 2px 6px rgba(10,16,32,0.75)',
  });
  overlay.appendChild(header);

  let lutBacked = 0;
  let normalWriteViolations = 0;
  let roughnessUniformCount = 0;

  CELLS.forEach((cell, i) => {
    const col = i % COLS;
    const row = Math.floor(i / COLS);
    const cx = -halfW + CELL_W * (col + 0.5);
    const cy = halfH - CELL_H * (row + 0.5) - 0.12;

    const spec = slotSpec(cell.slot);
    const built = buildAnimeRecipe(spec.recipe, { albedo: spec.albedo, params: spec.params }, { sunDir });

    if (built.lutBacked) lutBacked++;
    if (built.normalWrites !== 1) normalWriteViolations++;
    if (built.recipe.roughness[1] - built.recipe.roughness[0] <= 0) roughnessUniformCount++;

    const mSphere = new THREE.Mesh(sphere, built.material);
    const mCube = new THREE.Mesh(cube, built.material);
    const mPlate = new THREE.Mesh(plate, built.material);

    mSphere.position.set(cx - 1.32, cy + 0.15, 0);
    mCube.position.set(cx, cy + 0.15, 0);
    mCube.rotation.set(0.40, 0.58, 0);
    mPlate.position.set(cx + 1.34, cy + 0.15, 0);
    mPlate.rotation.set(1.08, 0.0, 0.32);

    scene.add(mSphere, mCube, mPlate);

    // Label directly under each cell
    const leftPx = ((cx - CELL_W / 2) / (COLS * CELL_W) + 0.5) * W;
    const topPx = (0.5 - (cy - 1.02) / (ROWS * CELL_H)) * H;
    const widthPx = (CELL_W / (COLS * CELL_W)) * W;

    const label = document.createElement('div');
    label.innerHTML =
      `<div style="font-size:17px;font-weight:700;color:#fff5e6">${cell.title}</div>` +
      `<div style="font-size:13px;color:#a8c6eb;margin-top:2px">${cell.subtitle}</div>`;
    Object.assign(label.style, {
      position: 'absolute',
      left: `${Math.round(leftPx)}px`,
      top: `${Math.round(topPx)}px`,
      width: `${Math.round(widthPx)}px`,
      textAlign: 'center',
      textShadow: '0 2px 5px rgba(8,14,28,0.85)',
    });
    overlay.appendChild(label);
  });

  // High-afternoon coastal sun + cool cobalt sky bounce lighting matching the main scene
  const key = new THREE.DirectionalLight(cfg.sun.color, 3.1);
  key.position.copy(sunDir).multiplyScalar(25);
  // Also bias slightly forward (+Z) so front-facing orthographic LookDev specimens show both sunlit highlight & cobalt shadow clearly
  key.position.set(-14, 13, 12);
  const hemi = new THREE.HemisphereLight('#78bdf8', '#485999', 0.85);
  const fill = new THREE.DirectionalLight('#6c82c8', 0.45);
  fill.position.set(12, -4, 10);
  scene.add(key, hemi, fill);

  const lint = lintAnime6r();

  return {
    scene,
    camera,
    overlay,
    summary: {
      recipes: CELLS.length,
      lutBacked,
      normalWriteViolations,
      lintErrors: lint.errors,
      roughnessUniformCount,
      cells: CELLS.length,
    },
  };
}

export function initLookdev006(): void {
  registerLookdevFactory(buildLookdev006);
}
