import * as THREE from 'three';
import { WebGPURenderer } from 'three/webgpu';
import {
  createPhysicalSkyPMREM,
  physicalSkySunDirection,
  type PhysicalSkyPreset,
} from '../../src/runtime/PhysicalSkyPMREM';
import { bakeAutoContactOcclusion } from '../../src/runtime/autoContactOcclusion';
import {
  loadStationKit,
  type StationKitBundle,
  type TrimBandId,
} from '../../src/assets/environments/jr-station/loadStationKit';

export type TurntableShotId =
  | 'e233_hero'
  | 'canopy_underside'
  | 'screen_door_grazing'
  | 'props_clean_lineup'
  | 'props_ruined_shinkai'
  | 'integrated_relight90'
  | 'trimsheet_grazing_3d';

interface ShotResult {
  readonly backend: 'WebGPU' | 'WebGL2';
  readonly shotId: TurntableShotId;
  readonly pngDataUrl: string;
  readonly aoStats: {
    readonly elapsedMs: number;
    readonly evaluatedMeshes: number;
    readonly occludedVertices: number;
    readonly minFactor: number;
  };
  readonly skyBakeMs: number;
}

let renderer: WebGPURenderer | null = null;
let backendLabel: 'WebGPU' | 'WebGL2' = 'WebGPU';
let cachedKit: StationKitBundle | null = null;

async function ensureRenderer(width: number, height: number): Promise<WebGPURenderer> {
  if (!renderer) {
    const params = new URLSearchParams(window.location.search);
    const forceWebGL = params.get('backend') === 'webgl';
    renderer = new WebGPURenderer({
      antialias: true,
      forceWebGL,
    });
    await renderer.init();
    renderer.shadowMap.enabled = true;
    renderer.toneMapping = THREE.AgXToneMapping;
    renderer.toneMappingExposure = 1.04;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    const be = renderer.backend as unknown as { isWebGLBackend?: boolean };
    backendLabel = be.isWebGLBackend ? 'WebGL2' : 'WebGPU';
    document.body.innerHTML = '';
    document.body.appendChild(renderer.domElement);
  }
  renderer.setPixelRatio(1);
  renderer.setSize(width, height, false);
  return renderer;
}

function makeSubdividedStageSlab(
  width: number,
  thickness: number,
  depth: number,
  mat: THREE.Material,
  segX = 24,
  segZ = 24,
): THREE.Mesh {
  const geom = new THREE.BoxGeometry(width, thickness, depth, segX, 1, segZ);
  const mesh = new THREE.Mesh(geom, mat);
  mesh.position.set(0, -thickness * 0.5, 0);
  mesh.receiveShadow = true;
  mesh.castShadow = true;
  mesh.name = 'stage_platform_slab';
  return mesh;
}

function addDirectionalSun(
  scene: THREE.Scene,
  azimuthDeg: number,
  elevationDeg: number,
  preset: PhysicalSkyPreset,
  frustumHalf = 14,
): THREE.DirectionalLight {
  const dir = physicalSkySunDirection(azimuthDeg, elevationDeg);
  const sunColor = preset === 'golden-hour' ? 0xffb36b : 0xfff8ea;
  const sunIntensity = preset === 'golden-hour' ? 3.2 : 2.8;
  const sun = new THREE.DirectionalLight(sunColor, sunIntensity);
  sun.position.copy(dir).multiplyScalar(32);
  sun.target.position.set(0, 1.2, 0);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.camera.near = 1.0;
  sun.shadow.camera.far = 80.0;
  sun.shadow.camera.left = -frustumHalf;
  sun.shadow.camera.right = frustumHalf;
  sun.shadow.camera.top = frustumHalf;
  sun.shadow.camera.bottom = -frustumHalf;
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.018;
  scene.add(sun, sun.target);

  const hemi = new THREE.HemisphereLight(
    preset === 'golden-hour' ? 0x9ab4dc : 0x8cc8ff,
    preset === 'golden-hour' ? 0x2c241e : 0x243830,
    preset === 'golden-hour' ? 0.28 : 0.42,
  );
  scene.add(hemi);
  return sun;
}

async function renderShot(shotId: TurntableShotId, width: number, height: number): Promise<ShotResult> {
  const r = await ensureRenderer(width, height);
  if (!cachedKit) {
    cachedKit = await loadStationKit({ maxAnisotropy: 8 });
  }
  const kit = cachedKit;

  const scene = new THREE.Scene();
  const root = new THREE.Group();
  scene.add(root);

  const camera = new THREE.PerspectiveCamera(40, width / height, 0.15, 220);

  let preset: PhysicalSkyPreset = 'golden-hour';
  let az = 62;
  let el = 19;
  let testRelight = false;

  const concreteFloorMat = kit.createTrimMaterial('concrete_tile', { uScale: 3.5, vScale: 7.0, normalScale: 1.0 });
  const tactileStripMat = kit.createTrimMaterial('tactile_yellow', { uScale: 0.20, vScale: 24.0, normalScale: 1.35 });
  const railSteelMat = kit.createTrimMaterial('brushed_stainless', { uScale: 2.0, vScale: 1.0 });

  if (shotId === 'e233_hero') {
    preset = 'golden-hour';
    az = 54;
    el = 19;
    const trackBed = makeSubdividedStageSlab(8.0, 0.3, 26.0, concreteFloorMat, 16, 36);
    root.add(trackBed);

    // 1.067m narrow-gauge steel rails resting on track bed
    for (const rx of [-0.565, 0.565]) {
      const rail = new THREE.Mesh(new THREE.BoxGeometry(0.065, 0.14, 24.0, 1, 2, 24), railSteelMat);
      rail.position.set(rx, 0.07, 0);
      rail.castShadow = true;
      rail.receiveShadow = true;
      root.add(rail);
    }
    const car = kit.createE233Car();
    car.position.set(0, 0.14, 0);
    root.add(car);

    camera.fov = 38;
    camera.position.set(5.6, 2.55, 12.6);
    camera.lookAt(0.0, 2.05, 1.2);
  } else if (shotId === 'canopy_underside') {
    preset = 'golden-hour';
    az = 68;
    el = 21;
    const deck = makeSubdividedStageSlab(9.2, 0.35, 15.0, concreteFloorMat, 24, 30);
    root.add(deck);

    for (const bz of [-3.25, 3.25]) {
      const bay = kit.createCanopyBay();
      bay.position.set(0, 0, bz);
      root.add(bay);
    }
    const sign = kit.createCleanProp('stationLightbox');
    sign.position.set(1.15, 3.35 - 0.94, 1.4);
    root.add(sign);

    camera.fov = 44;
    camera.position.set(4.85, 2.15, 7.6);
    camera.lookAt(-0.1, 2.65, -1.2);
  } else if (shotId === 'screen_door_grazing') {
    preset = 'golden-hour';
    az = 26; // Raking golden-hour backlight across the swept bullnose stainless top cap & tactile bumps!
    el = 19;
    const deck = makeSubdividedStageSlab(5.4, 0.35, 9.0, concreteFloorMat, 24, 32);
    root.add(deck);

    const tactile = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.022, 7.2, 4, 1, 28), tactileStripMat);
    tactile.position.set(0.75, 0.011, 0);
    tactile.receiveShadow = true;
    root.add(tactile);

    for (const sz of [-1.625, 1.625]) {
      const psd = kit.createScreenDoorBay();
      psd.position.set(1.32, 0, sz);
      root.add(psd);
    }

    camera.fov = 36;
    camera.position.set(-0.35, 1.42, 3.85);
    camera.lookAt(1.22, 0.72, -0.55);
  } else if (shotId === 'props_clean_lineup') {
    preset = 'golden-hour';
    az = 48;
    el = 22;
    const deck = makeSubdividedStageSlab(11.0, 0.35, 6.5, concreteFloorMat, 36, 20);
    root.add(deck);

    const vend = kit.createCleanProp('vendingMachine');
    vend.position.set(-2.15, 0, -0.15);
    vend.rotation.y = 0.24;
    root.add(vend);

    const bin = kit.createCleanProp('recyclingBin');
    bin.position.set(-1.12, 0, 0.22);
    bin.rotation.y = 0.14;
    root.add(bin);

    const umb = kit.createCleanProp('foldedUmbrella');
    umb.position.set(-0.58, 0, 0.42);
    umb.rotation.z = -0.15;
    root.add(umb);

    const bench = kit.createCleanProp('waitingBench');
    bench.position.set(0.65, 0, 0.05);
    bench.rotation.y = -0.18;
    root.add(bench);

    const sign = kit.createCleanProp('stationLightbox');
    sign.position.set(0.15, 1.92, -0.35);
    root.add(sign);

    const mast = kit.createCleanProp('catenaryMast');
    mast.position.set(3.35, 0, -2.6);
    root.add(mast);

    camera.fov = 43;
    camera.position.set(0.15, 2.05, 6.25);
    camera.lookAt(0.35, 1.85, -0.45);
  } else if (shotId === 'props_ruined_shinkai') {
    preset = 'anime-cerulean';
    az = 112;
    el = 48;
    const deck = makeSubdividedStageSlab(12.5, 0.35, 7.5, concreteFloorMat, 36, 22);
    root.add(deck);

    const rVend = kit.createRuinedProp('ruinedVendingMachine');
    rVend.position.set(-2.55, 0, -0.1);
    rVend.rotation.y = 0.26;
    root.add(rVend);

    const rBin = kit.createRuinedProp('ruinedRecyclingBin');
    rBin.position.set(-1.45, 0, 0.28);
    rBin.rotation.y = 0.12;
    root.add(rBin);

    const rSlabs = kit.createRuinedProp('ruinedConcreteSlabs');
    rSlabs.position.set(0.05, 0, 0.55);
    root.add(rSlabs);

    const rSign = kit.createRuinedProp('ruinedHangingSign');
    rSign.position.set(-0.45, 2.02, -0.25);
    root.add(rSign);

    const rVines = kit.createRuinedProp('climbingVines');
    rVines.position.set(1.45, 0, -0.25);
    root.add(rVines);

    const rTree = kit.createRuinedProp('gnarledTreeTrunk');
    rTree.position.set(3.45, 0, -0.35);
    root.add(rTree);

    camera.fov = 43;
    camera.position.set(0.0, 1.68, 6.65);
    camera.lookAt(0.15, 1.95, -0.35);
  } else if (shotId === 'integrated_relight90') {
    preset = 'golden-hour';
    az = 74;
    el = 19;
    testRelight = true;

    const deck = makeSubdividedStageSlab(5.8, 1.1, 14.0, concreteFloorMat, 24, 36);
    deck.position.set(-1.6, 0.55, 0);
    root.add(deck);

    const ballast = makeSubdividedStageSlab(5.0, 0.2, 14.0, concreteFloorMat, 12, 24);
    ballast.position.set(3.4, -0.1, 0);
    root.add(ballast);

    const tactile = new THREE.Mesh(new THREE.BoxGeometry(0.30, 0.022, 13.0, 4, 1, 36), tactileStripMat);
    tactile.position.set(0.65, 1.111, 0);
    root.add(tactile);

    for (const cz of [-3.25, 3.25]) {
      const canopy = kit.createCanopyBay();
      canopy.position.set(-1.65, 1.1, cz);
      root.add(canopy);
    }
    for (const sz of [-4.875, -1.625, 1.625, 4.875]) {
      const psd = kit.createScreenDoorBay();
      psd.position.set(1.12, 1.1, sz);
      root.add(psd);
    }
    const car = kit.createE233Car();
    car.position.set(-4.95, 0.0, -1.0);
    root.add(car);

    const vend = kit.createCleanProp('vendingMachine');
    vend.position.set(-1.65, 1.1, 0.55);
    vend.rotation.y = Math.PI * 0.5;
    root.add(vend);

    const bin = kit.createCleanProp('recyclingBin');
    bin.position.set(-1.55, 1.1, 1.55);
    root.add(bin);

    const sign = kit.createCleanProp('stationLightbox');
    sign.position.set(-0.95, 1.1 + 3.35 - 0.94, 1.8);
    root.add(sign);

    camera.fov = 45;
    camera.position.set(-0.55, 2.68, 6.4);
    camera.lookAt(-0.45, 2.25, -8.0);
  } else if (shotId === 'trimsheet_grazing_3d') {
    preset = 'golden-hour';
    az = 18; // Grazing 19deg sun skimming right across all 5 3D swatch plates!
    el = 19;

    const bands: TrimBandId[] = [
      'corrugated_roof',
      'brushed_stainless',
      'concrete_tile',
      'tactile_yellow',
      'painted_steel',
    ];
    const swatchScales: Record<TrimBandId, { u: number; v: number }> = {
      corrugated_roof: { u: 1.2, v: 1.0 },
      brushed_stainless: { u: 1.0, v: 1.0 },
      rubber_gasket: { u: 1.0, v: 1.0 },
      concrete_tile: { u: 1.0, v: 2.0 },
      tactile_yellow: { u: 0.8, v: 3.1 },
      painted_steel: { u: 1.0, v: 1.0 },
    };
    bands.forEach((band, idx) => {
      const sc = swatchScales[band];
      const mat = kit.createTrimMaterial(band, { uScale: sc.u, vScale: sc.v, normalScale: 1.45 });
      const plate = new THREE.Mesh(new THREE.BoxGeometry(1.75, 0.12, 1.35, 4, 2, 4), mat);
      const col = idx % 3;
      const row = Math.floor(idx / 3);
      const px = (col - 1) * 2.05 + (row === 1 ? 1.02 : 0);
      const pz = (row - 0.5) * 1.68;
      plate.position.set(px, 0.06, pz);
      plate.castShadow = true;
      plate.receiveShadow = true;
      root.add(plate);
    });

    camera.fov = 34;
    camera.position.set(0.0, 3.15, 3.55);
    camera.lookAt(0.0, 0.05, 0.08);
  }

  const sky = createPhysicalSkyPMREM(r, {
    preset,
    scene,
    sunAzimuthDeg: az,
    sunElevationDeg: el,
  });

  const sunLight = addDirectionalSun(scene, az, el, preset, 14);
  const aoStats = bakeAutoContactOcclusion(root, { radius: 0.32 });

  if (testRelight) {
    const relightAz = az + 90;
    sky.updateSun(relightAz, el);
    const newDir = physicalSkySunDirection(relightAz, el);
    sunLight.position.copy(newDir).multiplyScalar(32);
    sunLight.shadow.needsUpdate = true;
  }

  camera.updateProjectionMatrix();
  scene.updateMatrixWorld(true);

  // Two frames so shadow maps & PMREM settle cleanly on both WebGPU and WebGL2
  r.setRenderTarget(null);
  r.render(scene, camera);
  r.render(scene, camera);

  const readback = document.createElement('canvas');
  readback.width = width;
  readback.height = height;
  const ctx = readback.getContext('2d');
  if (!ctx) throw new Error('Failed to acquire 2D canvas context');
  ctx.drawImage(r.domElement, 0, 0, width, height);
  const pngDataUrl = readback.toDataURL('image/png');

  sky.dispose();
  root.traverse((obj) => {
    if (obj instanceof THREE.Mesh && obj.name === 'stage_platform_slab') {
      obj.geometry.dispose();
    }
  });

  return {
    backend: backendLabel,
    shotId,
    pngDataUrl,
    aoStats: {
      elapsedMs: aoStats.elapsedMs,
      evaluatedMeshes: aoStats.evaluatedMeshes,
      occludedVertices: aoStats.occludedVertices,
      minFactor: aoStats.minFactor,
    },
    skyBakeMs: sky.bakeMs,
  };
}

declare global {
  interface Window {
    __STATION_TURNTABLE__?: {
      ready: boolean;
      renderShot: (shotId: TurntableShotId, width: number, height: number) => Promise<ShotResult>;
    };
  }
}

window.__STATION_TURNTABLE__ = {
  ready: true,
  renderShot,
};
