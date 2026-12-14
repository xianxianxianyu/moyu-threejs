import * as THREE from 'three';
import { PMREMGenerator, WebGPURenderer } from 'three/webgpu';
import {
  createPhysicalSkyPMREM,
  physicalSkySunDirection,
  type PhysicalSkyPreset,
} from '../../src/runtime/PhysicalSkyPMREM';
import { bakeAutoContactOcclusion } from '../../src/runtime/autoContactOcclusion';
import {
  loadStationKit,
  TOKYO_BUILDING_IDS,
  type StationKitBundle,
  type TokyoBuildingId,
  type TrimBandId,
} from '../../src/assets/environments/jr-station/loadStationKit';

export type AngleId =
  | 'front_0'
  | 'right_90'
  | 'back_180'
  | 'left_270'
  | 'top_p90'
  | 'bottom_m90'
  | 'upper_3q'
  | 'lower_3q';

export type ModuleViewId =
  | 'canopy'
  | 'e233'
  | 'screendoor'
  | 'props_clean'
  | 'props_ruined'
  | 'overpass'
  | 'tokyo_buildings'
  | 'prop_vending_clean'
  | 'prop_bin_clean'
  | 'prop_bench_clean'
  | 'prop_lightbox_clean'
  | 'prop_tree_ruined'
  | 'prop_vending_ruined'
  | 'bldg_shopfront_3f'
  | 'bldg_apartment_4f'
  | 'bldg_clinic_3f'
  | 'bldg_office_5f';

export type TilingShotId =
  | 'tiling_canopy_top'
  | 'tiling_canopy_under'
  | 'tiling_e233_consist'
  | 'tiling_e233_coupler'
  | 'tiling_screendoor_front'
  | 'tiling_screendoor_rear'
  | 'tiling_tokyo_front'
  | 'tiling_tokyo_rear_roof';

export type TurntableShotId =
  | 'e233_hero'
  | 'canopy_underside'
  | 'screen_door_grazing'
  | 'props_clean_lineup'
  | 'props_ruined_shinkai'
  | 'overpass_hero'
  | 'tokyo_buildings_hero'
  | 'integrated_relight90'
  | 'trimsheet_grazing_3d';

interface ShotResult {
  readonly backend: 'WebGPU' | 'WebGL2';
  readonly shotId: string;
  readonly pngDataUrl: string;
  readonly aoStats: {
    readonly elapsedMs: number;
    readonly evaluatedMeshes: number;
    readonly occludedVertices: number;
    readonly minFactor: number;
  };
  readonly skyBakeMs: number;
}

const ANGLE_SPECS: Readonly<Record<AngleId, { azDeg: number; elDeg: number; showFloor: boolean; padding: number }>> = {
  front_0: { azDeg: 0, elDeg: 4, showFloor: true, padding: 1.18 },
  right_90: { azDeg: 90, elDeg: 4, showFloor: true, padding: 1.18 },
  back_180: { azDeg: 180, elDeg: 4, showFloor: true, padding: 1.18 },
  left_270: { azDeg: 270, elDeg: 4, showFloor: true, padding: 1.18 },
  top_p90: { azDeg: 0, elDeg: 89.2, showFloor: true, padding: 1.16 },
  bottom_m90: { azDeg: 0, elDeg: -82, showFloor: false, padding: 1.16 },
  upper_3q: { azDeg: 38, elDeg: 28, showFloor: true, padding: 1.18 },
  lower_3q: { azDeg: -142, elDeg: -14, showFloor: false, padding: 1.18 },
};

const TOKYO_BUILDING_WIDTHS: Readonly<Record<TokyoBuildingId, number>> = {
  building_shopfront_3f: 8.0,
  building_apartment_4f: 10.0,
  building_clinic_karaoke_3f: 8.4,
  building_corner_office_5f: 10.8,
};

let renderer: WebGPURenderer | null = null;
let backendLabel: 'WebGPU' | 'WebGL2' = 'WebGPU';
let cachedKit: StationKitBundle | null = null;
let cachedD65Env: THREE.RenderTarget | null = null;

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
    renderer.toneMappingExposure = 1.02;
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

function getD65NeutralStudioEnv(r: WebGPURenderer): THREE.Texture {
  if (cachedD65Env) return cachedD65Env.texture;
  const w = 128;
  const h = 64;
  const half = new Uint16Array(w * h * 4);
  const toHalf = THREE.DataUtils.toHalfFloat;
  const oneH = toHalf(1.0);

  for (let y = 0; y < h; y++) {
    const theta = (0.5 - (y + 0.5) / h) * Math.PI;
    const dy = Math.sin(theta);
    const ct = Math.cos(theta);
    for (let x = 0; x < w; x++) {
      const phi = ((x + 0.5) / w - 0.5) * Math.PI * 2;
      const dx = ct * Math.cos(phi);
      const dz = ct * Math.sin(phi);

      // Neutral D65 studio softbox dome (zero amber/orange tint)
      const upper = Math.max(0, dy);
      const softboxA = Math.pow(Math.max(0, dx * 0.55 + dy * 0.65 + dz * 0.52), 6) * 2.4;
      const softboxB = Math.pow(Math.max(0, -dx * 0.60 + dy * 0.50 - dz * 0.62), 5) * 1.4;
      const skyLum = dy >= -0.05 ? 0.58 + upper * 0.28 + softboxA + softboxB : 0.28 + Math.max(0, 1 + dy) * 0.14;
      const o = (y * w + x) * 4;
      half[o] = toHalf(skyLum * 0.99);
      half[o + 1] = toHalf(skyLum * 1.00);
      half[o + 2] = toHalf(skyLum * 1.02);
      half[o + 3] = oneH;
    }
  }

  const eqTex = new THREE.DataTexture(half, w, h, THREE.RGBAFormat, THREE.HalfFloatType);
  eqTex.mapping = THREE.EquirectangularReflectionMapping;
  eqTex.colorSpace = THREE.LinearSRGBColorSpace;
  eqTex.minFilter = THREE.LinearFilter;
  eqTex.magFilter = THREE.LinearFilter;
  eqTex.flipY = true;
  eqTex.needsUpdate = true;

  const gen = new PMREMGenerator(r);
  cachedD65Env = gen.fromEquirectangular(eqTex);
  eqTex.dispose();
  gen.dispose();
  return cachedD65Env.texture;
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

function makeNeutralStudioDatumPad(box: THREE.Box3): THREE.Mesh {
  const size = new THREE.Vector3();
  const center = new THREE.Vector3();
  box.getSize(size);
  box.getCenter(center);
  const padW = Math.max(2.2, size.x * 1.24);
  const padD = Math.max(2.2, size.z * 1.24);
  const geom = new THREE.BoxGeometry(padW, 0.04, padD, 16, 1, 16);
  const mat = new THREE.MeshStandardMaterial({
    name: 'd65_studio_datum_pad',
    color: new THREE.Color(0x525862),
    roughness: 0.86,
    metalness: 0.0,
  });
  const mesh = new THREE.Mesh(geom, mat);
  mesh.position.set(center.x, box.min.y - 0.021, center.z);
  mesh.receiveShadow = true;
  mesh.castShadow = false;
  mesh.name = 'stage_platform_slab';
  return mesh;
}

function addD65StudioLights(
  scene: THREE.Scene,
  center: THREE.Vector3,
  radius: number,
  azDeg: number,
  elDeg: number,
): void {
  const isUnderside = elDeg < 0;
  const keyAz = (azDeg + 34) * (Math.PI / 180);
  const keyEl = (isUnderside ? -32 : 42) * (Math.PI / 180);
  const keyDir = new THREE.Vector3(
    Math.cos(keyEl) * Math.sin(keyAz),
    Math.sin(keyEl),
    Math.cos(keyEl) * Math.cos(keyAz),
  ).normalize();

  const dist = Math.max(18, radius * 3.0);
  const frustum = Math.max(3.5, radius * 1.35);

  const key = new THREE.DirectionalLight(0xffffff, isUnderside ? 2.45 : 2.65);
  key.position.copy(center).addScaledVector(keyDir, dist);
  key.target.position.copy(center);
  key.castShadow = true;
  key.shadow.mapSize.set(2048, 2048);
  key.shadow.camera.near = Math.max(0.5, dist - frustum * 2.5);
  key.shadow.camera.far = dist + frustum * 3.0;
  key.shadow.camera.left = -frustum;
  key.shadow.camera.right = frustum;
  key.shadow.camera.top = frustum;
  key.shadow.camera.bottom = -frustum;
  key.shadow.bias = -0.0004;
  key.shadow.normalBias = 0.015;
  scene.add(key, key.target);

  const fillAz = (azDeg - 115) * (Math.PI / 180);
  const fillEl = (isUnderside ? -18 : 26) * (Math.PI / 180);
  const fill = new THREE.DirectionalLight(0xeef3fa, isUnderside ? 1.25 : 1.05);
  fill.position
    .copy(center)
    .addScaledVector(
      new THREE.Vector3(Math.cos(fillEl) * Math.sin(fillAz), Math.sin(fillEl), Math.cos(fillEl) * Math.cos(fillAz)),
      dist,
    );
  fill.target.position.copy(center);
  scene.add(fill, fill.target);

  const rimAz = (azDeg + 165) * (Math.PI / 180);
  const rim = new THREE.DirectionalLight(0xf6f8fc, 0.72);
  rim.position
    .copy(center)
    .addScaledVector(new THREE.Vector3(Math.sin(rimAz) * 0.85, isUnderside ? -0.45 : 0.52, Math.cos(rimAz) * 0.85), dist);
  rim.target.position.copy(center);
  scene.add(rim, rim.target);

  const hemi = new THREE.HemisphereLight(
    0xf5f7fb,
    isUnderside ? 0xa4adb8 : 0x4b515c,
    isUnderside ? 0.85 : 0.56,
  );
  scene.add(hemi);
}

function frameBoundsFromSpherical(
  camera: THREE.PerspectiveCamera,
  box: THREE.Box3,
  azimuthDeg: number,
  elevationDeg: number,
  padding = 1.18,
  overrideTarget?: THREE.Vector3,
): { center: THREE.Vector3; radius: number } {
  const center = overrideTarget ? overrideTarget.clone() : new THREE.Vector3();
  if (!overrideTarget) box.getCenter(center);

  const size = new THREE.Vector3();
  box.getSize(size);
  const radius = Math.max(0.5, size.length() * 0.5);

  const az = (azimuthDeg * Math.PI) / 180;
  const el = (elevationDeg * Math.PI) / 180;
  const dir = new THREE.Vector3(Math.cos(el) * Math.sin(az), Math.sin(el), Math.cos(el) * Math.cos(az)).normalize();
  const camRight = new THREE.Vector3(Math.cos(az), 0, -Math.sin(az)).normalize();
  const camUp = new THREE.Vector3().crossVectors(dir, camRight).normalize();

  const corners = [
    new THREE.Vector3(box.min.x, box.min.y, box.min.z),
    new THREE.Vector3(box.max.x, box.min.y, box.min.z),
    new THREE.Vector3(box.min.x, box.max.y, box.min.z),
    new THREE.Vector3(box.max.x, box.max.y, box.min.z),
    new THREE.Vector3(box.min.x, box.min.y, box.max.z),
    new THREE.Vector3(box.max.x, box.min.y, box.max.z),
    new THREE.Vector3(box.min.x, box.max.y, box.max.z),
    new THREE.Vector3(box.max.x, box.max.y, box.max.z),
  ];

  let halfW = 0.01;
  let halfH = 0.01;
  let maxDepthFront = 0.01;
  const rel = new THREE.Vector3();
  for (const c of corners) {
    rel.subVectors(c, center);
    halfW = Math.max(halfW, Math.abs(rel.dot(camRight)));
    halfH = Math.max(halfH, Math.abs(rel.dot(camUp)));
    maxDepthFront = Math.max(maxDepthFront, rel.dot(dir));
  }

  const fovRad = (camera.fov * Math.PI) / 180;
  const tanY = Math.tan(fovRad * 0.5);
  const tanX = tanY * camera.aspect;
  const distY = (halfH * padding) / tanY;
  const distX = (halfW * padding) / tanX;
  const dist = Math.max(distX, distY) + maxDepthFront * 0.92;

  camera.position.copy(center).addScaledVector(dir, dist);
  const basis = new THREE.Matrix4().makeBasis(camRight, camUp, dir);
  camera.quaternion.setFromRotationMatrix(basis);
  camera.near = Math.max(0.05, dist * 0.015);
  camera.far = Math.max(160, dist * 6.0);
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld(true);

  return { center, radius };
}

function buildCompactPropsLineup(kit: StationKitBundle, kind: 'clean' | 'ruined'): THREE.Group {
  const grp = new THREE.Group();
  if (kind === 'clean') {
    const vend = kit.createCleanProp('vendingMachine');
    vend.position.set(-3.2, 0, 0);
    const bin = kit.createCleanProp('recyclingBin');
    bin.position.set(-1.9, 0, 0);
    const umb = kit.createCleanProp('foldedUmbrella');
    umb.position.set(-1.15, 0, 0);
    const bench = kit.createCleanProp('waitingBench');
    bench.position.set(0.35, 0, 0);
    const sign = kit.createCleanProp('stationLightbox');
    sign.position.set(2.45, 0.25, 0);
    const mast = kit.createCleanProp('catenaryMast');
    mast.position.set(4.65, 0, 0);
    grp.add(vend, bin, umb, bench, sign, mast);
  } else {
    const rv = kit.createRuinedProp('ruinedVendingMachine');
    rv.position.set(-3.4, 0, 0);
    const rb = kit.createRuinedProp('ruinedRecyclingBin');
    rb.position.set(-2.05, 0, 0);
    const rs = kit.createRuinedProp('ruinedHangingSign');
    rs.position.set(-0.2, 0.2, 0);
    const slabs = kit.createRuinedProp('ruinedConcreteSlabs');
    slabs.position.set(1.4, 0, 0);
    const vines = kit.createRuinedProp('climbingVines');
    vines.position.set(2.85, 0, 0);
    const tree = kit.createRuinedProp('gnarledTreeTrunk');
    tree.position.set(5.45, 0, 0);
    grp.add(rv, rb, rs, slabs, vines, tree);
  }
  grp.updateMatrixWorld(true);
  return grp;
}

function buildTiledTokyoBlock(kit: StationKitBundle, gap = 0.24): THREE.Group {
  const block = new THREE.Group();
  const widths = TOKYO_BUILDING_IDS.map((id) => TOKYO_BUILDING_WIDTHS[id]);
  const totalW = widths.reduce((a, b) => a + b, 0) + gap * (TOKYO_BUILDING_IDS.length - 1);
  let cursorX = -totalW * 0.5;

  TOKYO_BUILDING_IDS.forEach((id, idx) => {
    const w = widths[idx];
    const bldg = kit.createTokyoBuilding(id);
    bldg.position.set(cursorX + w * 0.5, 0, 0);
    block.add(bldg);
    cursorX += w + gap;
  });
  block.updateMatrixWorld(true);
  return block;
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

function captureCanvasDataUrl(r: WebGPURenderer, width: number, height: number): string {
  const readback = document.createElement('canvas');
  readback.width = width;
  readback.height = height;
  const ctx = readback.getContext('2d');
  if (!ctx) throw new Error('Failed to acquire 2D canvas context');
  ctx.drawImage(r.domElement, 0, 0, width, height);
  return readback.toDataURL('image/png');
}

function disposeTemporaryStageMeshes(root: THREE.Object3D): void {
  root.traverse((obj) => {
    if (obj instanceof THREE.Mesh && obj.name === 'stage_platform_slab') {
      obj.geometry.dispose();
      if (obj.material instanceof THREE.Material && obj.material.name === 'd65_studio_datum_pad') {
        obj.material.dispose();
      }
    }
  });
}

async function renderModuleView(
  moduleId: ModuleViewId,
  angleId: AngleId,
  width: number,
  height: number,
): Promise<ShotResult> {
  const r = await ensureRenderer(width, height);
  if (!cachedKit) {
    cachedKit = await loadStationKit({ maxAnisotropy: 8 });
  }
  const kit = cachedKit;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x363d48);
  scene.environment = getD65NeutralStudioEnv(r);
  scene.environmentIntensity = 0.96;

  const subjectRoot = new THREE.Group();
  switch (moduleId) {
    case 'canopy':
      subjectRoot.add(kit.createCanopyBay());
      break;
    case 'e233':
      subjectRoot.add(kit.createE233Car());
      break;
    case 'screendoor':
      subjectRoot.add(kit.createScreenDoorBay());
      break;
    case 'props_clean':
      subjectRoot.add(buildCompactPropsLineup(kit, 'clean'));
      break;
    case 'props_ruined':
      subjectRoot.add(buildCompactPropsLineup(kit, 'ruined'));
      break;
    case 'overpass':
      subjectRoot.add(kit.createOverpassConcourse());
      break;
    case 'tokyo_buildings':
      subjectRoot.add(buildTiledTokyoBlock(kit, 0.28));
      break;
    case 'prop_vending_clean':
      subjectRoot.add(kit.createCleanProp('vendingMachine'));
      break;
    case 'prop_bin_clean':
      subjectRoot.add(kit.createCleanProp('recyclingBin'));
      break;
    case 'prop_bench_clean':
      subjectRoot.add(kit.createCleanProp('waitingBench'));
      break;
    case 'prop_lightbox_clean':
      subjectRoot.add(kit.createCleanProp('stationLightbox'));
      break;
    case 'prop_tree_ruined':
      subjectRoot.add(kit.createRuinedProp('gnarledTreeTrunk'));
      break;
    case 'prop_vending_ruined':
      subjectRoot.add(kit.createRuinedProp('ruinedVendingMachine'));
      break;
    case 'bldg_shopfront_3f':
      subjectRoot.add(kit.createTokyoBuilding('building_shopfront_3f'));
      break;
    case 'bldg_apartment_4f':
      subjectRoot.add(kit.createTokyoBuilding('building_apartment_4f'));
      break;
    case 'bldg_clinic_3f':
      subjectRoot.add(kit.createTokyoBuilding('building_clinic_karaoke_3f'));
      break;
    case 'bldg_office_5f':
      subjectRoot.add(kit.createTokyoBuilding('building_corner_office_5f'));
      break;
  }

  subjectRoot.updateMatrixWorld(true);
  const subjectBox = new THREE.Box3().setFromObject(subjectRoot);
  const root = new THREE.Group();
  root.add(subjectRoot);

  const spec = ANGLE_SPECS[angleId];
  if (spec.showFloor) {
    root.add(makeNeutralStudioDatumPad(subjectBox));
  }
  scene.add(root);

  const aoStats = bakeAutoContactOcclusion(root, { radius: 0.30 });
  const camera = new THREE.PerspectiveCamera(34, width / height, 0.08, 300);
  const framed = frameBoundsFromSpherical(camera, subjectBox, spec.azDeg, spec.elDeg, spec.padding);
  addD65StudioLights(scene, framed.center, framed.radius, spec.azDeg, spec.elDeg);

  scene.updateMatrixWorld(true);
  r.setRenderTarget(null);
  r.render(scene, camera);
  r.render(scene, camera);

  const pngDataUrl = captureCanvasDataUrl(r, width, height);
  disposeTemporaryStageMeshes(root);

  return {
    backend: backendLabel,
    shotId: `${moduleId}:${angleId}`,
    pngDataUrl,
    aoStats: {
      elapsedMs: aoStats.elapsedMs,
      evaluatedMeshes: aoStats.evaluatedMeshes,
      occludedVertices: aoStats.occludedVertices,
      minFactor: aoStats.minFactor,
    },
    skyBakeMs: 0,
  };
}

async function renderTilingShot(
  tilingId: TilingShotId,
  width: number,
  height: number,
): Promise<ShotResult> {
  const r = await ensureRenderer(width, height);
  if (!cachedKit) {
    cachedKit = await loadStationKit({ maxAnisotropy: 8 });
  }
  const kit = cachedKit;

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x363d48);
  scene.environment = getD65NeutralStudioEnv(r);
  scene.environmentIntensity = 0.96;

  const subjectRoot = new THREE.Group();
  let az = 48;
  let el = 32;
  let pad = 1.16;
  let customTarget: THREE.Vector3 | undefined;
  let customBox: THREE.Box3 | undefined;

  if (tilingId === 'tiling_canopy_top' || tilingId === 'tiling_canopy_under') {
    for (const bz of [-6.5, 0.0, 6.5]) {
      const bay = kit.createCanopyBay();
      bay.position.set(0, 0, bz);
      subjectRoot.add(bay);
    }
    az = tilingId === 'tiling_canopy_top' ? 42 : 52;
    el = tilingId === 'tiling_canopy_top' ? 38 : -16;
  } else if (tilingId === 'tiling_e233_consist') {
    const c0 = kit.createE233Car();
    c0.position.set(0, 0, -20.0);
    const c1 = kit.createE233Car();
    c1.position.set(0, 0, 0.0);
    c1.rotation.y = Math.PI; // Couple gangway-to-gangway at Z = -10.0m
    const c2 = kit.createE233Car();
    c2.position.set(0, 0, 20.0);
    c2.rotation.y = Math.PI; // End cab faces +Z outward
    subjectRoot.add(c0, c1, c2);
    az = 48;
    el = 26;
    pad = 1.12;
  } else if (tilingId === 'tiling_e233_coupler') {
    const carA = kit.createE233Car();
    carA.position.set(0, 0, -10.0);
    const carB = kit.createE233Car();
    carB.position.set(0, 0, 10.0);
    carB.rotation.y = Math.PI; // Authentic gangway-to-gangway bellows + Scharfenberg coupler seam at Z = 0.000m
    subjectRoot.add(carA, carB);
    az = 66;
    el = 14;
    pad = 1.15;
    customTarget = new THREE.Vector3(0, 1.85, 0.0);
    customBox = new THREE.Box3(new THREE.Vector3(-1.6, 0.1, -2.4), new THREE.Vector3(1.6, 3.8, 2.4));
  } else if (tilingId === 'tiling_screendoor_front' || tilingId === 'tiling_screendoor_rear') {
    for (const sz of [-3.25, 0.0, 3.25]) {
      const psd = kit.createScreenDoorBay();
      psd.position.set(0, 0, sz);
      subjectRoot.add(psd);
    }
    az = tilingId === 'tiling_screendoor_front' ? -58 : 122;
    el = 18;
    pad = 1.12;
  } else if (tilingId === 'tiling_tokyo_front') {
    subjectRoot.add(buildTiledTokyoBlock(kit, 0.24));
    az = 34;
    el = 22;
    pad = 1.14;
  } else if (tilingId === 'tiling_tokyo_rear_roof') {
    subjectRoot.add(buildTiledTokyoBlock(kit, 0.24));
    az = -148;
    el = 34;
    pad = 1.14;
  }

  subjectRoot.updateMatrixWorld(true);
  const fullBox = new THREE.Box3().setFromObject(subjectRoot);
  const root = new THREE.Group();
  root.add(subjectRoot);
  if (el > -5) {
    root.add(makeNeutralStudioDatumPad(fullBox));
  }
  scene.add(root);

  const aoStats = bakeAutoContactOcclusion(root, { radius: 0.30 });
  const camera = new THREE.PerspectiveCamera(34, width / height, 0.1, 400);
  const frameBox = customBox ?? fullBox;
  const framed = frameBoundsFromSpherical(camera, frameBox, az, el, pad, customTarget);
  addD65StudioLights(scene, framed.center, framed.radius, az, el);

  scene.updateMatrixWorld(true);
  r.setRenderTarget(null);
  r.render(scene, camera);
  r.render(scene, camera);

  const pngDataUrl = captureCanvasDataUrl(r, width, height);
  disposeTemporaryStageMeshes(root);

  return {
    backend: backendLabel,
    shotId: tilingId,
    pngDataUrl,
    aoStats: {
      elapsedMs: aoStats.elapsedMs,
      evaluatedMeshes: aoStats.evaluatedMeshes,
      occludedVertices: aoStats.occludedVertices,
      minFactor: aoStats.minFactor,
    },
    skyBakeMs: 0,
  };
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

  const camera = new THREE.PerspectiveCamera(40, width / height, 0.15, 260);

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
    az = 26;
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
  } else if (shotId === 'overpass_hero') {
    preset = 'golden-hour';
    az = 52;
    el = 22;
    const deck = makeSubdividedStageSlab(24.0, 0.35, 14.0, concreteFloorMat, 24, 16);
    root.add(deck);

    const overpass = kit.createOverpassConcourse();
    root.add(overpass);

    camera.fov = 38;
    camera.position.set(13.5, 9.2, 16.5);
    camera.lookAt(0.5, 4.4, 0.0);
  } else if (shotId === 'tokyo_buildings_hero') {
    preset = 'golden-hour';
    az = 44;
    el = 21;
    const deck = makeSubdividedStageSlab(46.0, 0.35, 18.0, concreteFloorMat, 28, 16);
    root.add(deck);

    const block = buildTiledTokyoBlock(kit, 0.24);
    root.add(block);

    camera.fov = 38;
    camera.position.set(22.0, 15.0, 28.5);
    camera.lookAt(1.5, 6.4, 0.0);
  } else if (shotId === 'integrated_relight90') {
    preset = 'golden-hour';
    az = 74;
    el = 19;
    testRelight = true;

    const deck = makeSubdividedStageSlab(5.8, 1.1, 22.0, concreteFloorMat, 24, 36);
    deck.position.set(-1.6, 0.55, 0);
    root.add(deck);

    const ballast = makeSubdividedStageSlab(5.0, 0.2, 22.0, concreteFloorMat, 12, 24);
    ballast.position.set(3.4, -0.1, 0);
    root.add(ballast);

    const tactile = new THREE.Mesh(new THREE.BoxGeometry(0.30, 0.022, 21.0, 4, 1, 36), tactileStripMat);
    tactile.position.set(0.65, 1.111, 0);
    root.add(tactile);

    for (const cz of [-6.5, 0.0, 6.5]) {
      const canopy = kit.createCanopyBay();
      canopy.position.set(-1.65, 1.1, cz);
      root.add(canopy);
    }
    for (const sz of [-8.125, -4.875, -1.625, 1.625, 4.875]) {
      const psd = kit.createScreenDoorBay();
      psd.position.set(1.12, 1.1, sz);
      root.add(psd);
    }
    const car = kit.createE233Car();
    car.position.set(-4.95, 0.0, -1.0);
    root.add(car);

    const overpass = kit.createOverpassConcourse();
    overpass.position.set(-1.0, 0.0, -14.5);
    root.add(overpass);

    const bldg = kit.createTokyoBuilding('building_corner_office_5f');
    bldg.position.set(13.5, 0.0, -18.0);
    bldg.rotation.y = Math.PI * 0.5;
    root.add(bldg);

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
    camera.lookAt(-0.45, 2.45, -14.0);
  } else if (shotId === 'trimsheet_grazing_3d') {
    preset = 'golden-hour';
    az = 18;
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

  const sunLight = addDirectionalSun(scene, az, el, preset, 24);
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

  r.setRenderTarget(null);
  r.render(scene, camera);
  r.render(scene, camera);

  const pngDataUrl = captureCanvasDataUrl(r, width, height);

  sky.dispose();
  disposeTemporaryStageMeshes(root);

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
      renderModuleView: (
        moduleId: ModuleViewId,
        angleId: AngleId,
        width: number,
        height: number,
      ) => Promise<ShotResult>;
      renderTilingShot: (tilingId: TilingShotId, width: number, height: number) => Promise<ShotResult>;
    };
  }
}

window.__STATION_TURNTABLE__ = {
  ready: true,
  renderShot,
  renderModuleView,
  renderTilingShot,
};
