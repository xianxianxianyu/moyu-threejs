import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import zlib from 'node:zlib';
import { chromium, type Browser } from 'playwright';
import { build, type Plugin } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';
import { scanStyleSourceForHardcodedWorldCoords } from '../eval/static/styleSourceAudit';

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const WORKTREE_ROOT = path.resolve(SCRIPT_DIR, '..');
const STYLE_OP_REL = 'src/styles/photoreal-ornate/ops/mingSnowBastionPbr.ts';
const STYLE_OP_ABS = path.join(WORKTREE_ROOT, STYLE_OP_REL);

const SHADER_WARNING_RE =
  /webgl|webgpu|wgsl|glsl|shader|gl_|tint|dawn|metal|pipeline|uniform|attribute|feedback|invalid operation|invalid enum|invalid value|framebuffer|texture|binding|gpudevice|gpuvalidation|tsl|nodebuilder|materialnode|attributenode/i;

type BackendId = 'webgpu' | 'webgl';
const BACKENDS: ReadonlyArray<BackendId> = ['webgpu', 'webgl'];

interface VerifyReport {
  readonly backend: BackendId;
  readonly activeBackend: string;
  readonly materialCount: number;
  readonly normalWritesAllOne: boolean;
  readonly snowCount: number;
  readonly emberCount: number;
  readonly smokeCount: number;
  readonly windTimeAdvanced: boolean;
  readonly meanLuma: number;
  readonly lumaStd: number;
  readonly stairClimb: {
    readonly startY: number;
    readonly endY: number;
    readonly deltaY: number;
    readonly endZ: number;
    readonly stuckFrames: number;
    readonly maxSingleFrameEyeDeltaY: number;
    readonly pass: boolean;
  };
  readonly parapetSlide: {
    readonly minZ: number;
    readonly deltaX: number;
    readonly minY: number;
    readonly pass: boolean;
  };
  readonly cliffGuard: {
    readonly minY: number;
    readonly maxX: number;
    readonly pass: boolean;
  };
  readonly thirdPersonArmNearWall: number;
  readonly directorPresetDist: number;
  readonly externalRequests: string[];
  readonly consoleErrors: string[];
  readonly pageErrors: string[];
  readonly shaderWarnings: string[];
  readonly pass: boolean;
  readonly failures: string[];
}

function createWorktreeResolverPlugin(): Plugin {
  const anchorImporter = path.join(WORKTREE_ROOT, 'src', 'runtime', 'FreeRoamController.ts');
  const srcRoot = path.join(WORKTREE_ROOT, 'src');
  return {
    name: 'freeroam-snow-worktree-resolver',
    async resolveId(source, _importer, options) {
      if (source.startsWith('@/')) {
        return this.resolve(path.join(srcRoot, source.slice(2)), anchorImporter, {
          ...options,
          skipSelf: true,
        });
      }
      if (source === 'three' || source.startsWith('three/')) {
        return this.resolve(source, anchorImporter, {
          ...options,
          skipSelf: true,
        });
      }
      return null;
    },
  };
}

function generateHarnessSource(): string {
  return `
import * as THREE from 'three';
import { WebGPURenderer } from 'three/webgpu';
import { bakeAutoContactOcclusion } from '@/runtime/autoContactOcclusion';
import { createPhysicalSkyPMREM } from '@/runtime/PhysicalSkyPMREM';
import { getVolumeNoiseLUT } from '@/runtime/VolumeNoiseLUT';
import {
  bakeInstanceVariationAttribute,
  buildWorldCouplingField,
} from '@/runtime/WorldCouplingField';
import { FreeRoamController } from '@/runtime/FreeRoamController';
import { createWinterAtmospherePool } from '@/runtime/WinterAtmospherePool';
import {
  createCarvedBluestoneMaterial,
  createFrozenMoatIceMaterial,
  createGlazedSnowRoofTileMaterial,
  createMingFortressBrickMaterial,
  createWarmLanternAndBrazierMaterial,
  createWeatheredPolychromeTimberMaterial,
  createWindSculptedSnowGroundMaterial,
} from '@/styles/photoreal-ornate/ops/mingSnowBastionPbr';

interface HarnessResult {
  activeBackend: string;
  materialCount: number;
  normalWritesAllOne: boolean;
  snowCount: number;
  emberCount: number;
  smokeCount: number;
  windTimeAdvanced: boolean;
  stairClimb: {
    startY: number;
    endY: number;
    deltaY: number;
    endZ: number;
    stuckFrames: number;
    maxSingleFrameEyeDeltaY: number;
    pass: boolean;
  };
  parapetSlide: {
    minZ: number;
    deltaX: number;
    minY: number;
    pass: boolean;
  };
  cliffGuard: {
    minY: number;
    maxX: number;
    pass: boolean;
  };
  thirdPersonArmNearWall: number;
  directorPresetDist: number;
}

interface HarnessApi {
  ready: boolean;
  error?: string;
  activeBackend: string;
  runChecks(): Promise<HarnessResult>;
}

const api: HarnessApi = {
  ready: false,
  activeBackend: 'unknown',
  async runChecks() {
    throw new Error('Harness not initialized');
  },
};
(window as unknown as { __FREEROAM_VERIFY__: HarnessApi }).__FREEROAM_VERIFY__ = api;

function addBox(
  parent: THREE.Object3D,
  name: string,
  w: number,
  h: number,
  d: number,
  x: number,
  y: number,
  z: number,
  mat: THREE.Material,
  opts?: { castShadow?: boolean; receiveShadow?: boolean },
): THREE.Mesh {
  const geo = new THREE.BoxGeometry(w, h, d);
  const mesh = new THREE.Mesh(geo, mat);
  mesh.name = name;
  mesh.position.set(x, y, z);
  mesh.castShadow = opts?.castShadow ?? true;
  mesh.receiveShadow = opts?.receiveShadow ?? true;
  parent.add(mesh);
  return mesh;
}

async function bootstrap(): Promise<void> {
  const params = new URLSearchParams(location.search);
  const forceWebGL = params.get('backend') === 'webgl';

  const renderer = new WebGPURenderer({
    antialias: false,
    forceWebGL,
    powerPreference: 'high-performance',
  });
  renderer.setPixelRatio(1);
  renderer.setSize(960, 540);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.toneMapping = THREE.AgXToneMapping;
  renderer.toneMappingExposure = 1.05;
  document.body.style.margin = '0';
  document.body.appendChild(renderer.domElement);

  await renderer.init();
  const activeBackend =
    'isWebGLBackend' in renderer.backend && Boolean(renderer.backend.isWebGLBackend)
      ? 'WebGL2'
      : 'WebGPU';
  api.activeBackend = activeBackend;

  getVolumeNoiseLUT();

  const scene = new THREE.Scene();
  scene.fog = new THREE.FogExp2(0xc4d0dc, 0.008);

  const sky = createPhysicalSkyPMREM(renderer, {
    preset: 'anime-cerulean',
    scene,
    sunAzimuthDeg: 132,
    sunElevationDeg: 28,
    width: 512,
    environmentIntensity: 0.9,
  });
  void sky;

  const sun = new THREE.DirectionalLight(0xffe6c8, 3.2);
  sun.position.set(-18, 22, 16);
  sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024);
  sun.shadow.camera.near = 2;
  sun.shadow.camera.far = 80;
  sun.shadow.camera.left = -22;
  sun.shadow.camera.right = 22;
  sun.shadow.camera.top = 22;
  sun.shadow.camera.bottom = -22;
  scene.add(sun);

  const hemi = new THREE.HemisphereLight(0xaac4e4, 0x56606d, 0.85);
  scene.add(hemi);

  const worldRoot = new THREE.Group();
  worldRoot.name = 'verify_world_root';
  scene.add(worldRoot);

  // Neutral placeholder materials for initial coupling bake (exact base colors)
  const brickSeed = new THREE.MeshStandardMaterial({ color: 0x635d54 });
  const stoneSeed = new THREE.MeshStandardMaterial({ color: 0x565d65 });
  const snowSeed = new THREE.MeshStandardMaterial({ color: 0xc4cdd8 });
  const iceSeed = new THREE.MeshStandardMaterial({ color: 0x163846 });
  const roofGreenSeed = new THREE.MeshStandardMaterial({ color: 0x26493a });
  const roofGreySeed = new THREE.MeshStandardMaterial({ color: 0x3b4046 });
  const crimsonSeed = new THREE.MeshStandardMaterial({ color: 0x6b2823 });
  const xuanziSeed = new THREE.MeshStandardMaterial({ color: 0x2a4b52 });
  const plankSeed = new THREE.MeshStandardMaterial({ color: 0x52453a });

  const lowerY = 2.2;
  const upperY = 5.4004;
  const stepCount = 18;
  const stepRise = 0.1778;
  const stepTread = 0.36;
  const stairWidth = 3.4;
  const stairStartZ = 10.0;

  // Lower courtyard deck (Z: 10.0 .. 16.0, top at Y = 2.2)
  const lowerDeck = addBox(worldRoot, 'lower_courtyard', 16, 0.6, 6.0, 0, lowerY - 0.3, 13.0, stoneSeed);

  // Upper bastion rampart deck (Z: -3.6 .. 3.52, top at Y = 5.4004)
  const upperDepth = 3.52 - -3.6;
  const upperCenterZ = (3.52 + -3.6) * 0.5;
  const upperDeck = addBox(worldRoot, 'upper_rampart', 16, 0.6, upperDepth, 0, upperY - 0.3, upperCenterZ, stoneSeed);

  // 18-step steep carved bluestone staircase (solid steps from bottom to top)
  const stairMeshes: THREE.Mesh[] = [];
  for (let i = 0; i < stepCount; i++) {
    const topY = lowerY + (i + 1) * stepRise;
    const h = (i + 1) * stepRise + 0.12;
    const zCenter = stairStartZ - (i + 0.5) * stepTread;
    stairMeshes.push(
      addBox(worldRoot, 'stair_step_' + i, stairWidth, h, stepTread + 0.01, 0, topY - h * 0.5, zCenter, stoneSeed),
    );
  }

  // Flanking Ming fortress brick cheek walls
  const cheekLen = stepCount * stepTread + 0.4;
  const cheekZ = stairStartZ - cheekLen * 0.5 + 0.1;
  const brickWalls: THREE.Mesh[] = [];
  brickWalls.push(addBox(worldRoot, 'cheek_wall_west', 0.6, 4.4, cheekLen, -(stairWidth * 0.5 + 0.3), lowerY + 2.2, cheekZ, brickSeed));
  brickWalls.push(addBox(worldRoot, 'cheek_wall_east', 0.6, 4.4, cheekLen, +(stairWidth * 0.5 + 0.3), lowerY + 2.2, cheekZ, brickSeed));

  // North battered exterior drop wall (from Y = +5.4 down to Y = -5.2)
  brickWalls.push(addBox(worldRoot, 'north_exterior_wall', 16, 10.6, 0.8, 0, upperY - 5.3, -3.6, brickSeed));

  // North parapet wall (1.35m tall, spanning X in [-8.0, +2.0] — East edge X > +2.0 left open for cliff guard test!)
  brickWalls.push(addBox(worldRoot, 'north_parapet_wall', 10.0, 1.35, 0.5, -3.0, upperY + 0.675, -3.85, brickSeed));

  // Frozen moat ice plane (Y = -5.6) and wind-sculpted outer snow plain (Y = -5.2)
  const moatIce = addBox(worldRoot, 'frozen_moat_ice', 32, 0.2, 14, 0, -5.7, -11.0, iceSeed, { castShadow: false });
  const snowGroundA = addBox(worldRoot, 'outer_snow_plain', 40, 0.4, 18, 0, -5.4, -24.0, snowSeed, { castShadow: false });
  const snowGroundB = addBox(worldRoot, 'courtyard_snow_drift', 5.2, 0.12, 3.8, -4.6, upperY + 0.06, 1.2, snowSeed);

  // Sheltered pavilion canopy on West upper deck exercising crimson-pillar, xuanzi-beam, aged-plank, green-glazed & grey-clay tiles
  const pillars = [
    addBox(worldRoot, 'pillar_nw', 0.36, 3.2, 0.36, -6.2, upperY + 1.6, -1.6, crimsonSeed),
    addBox(worldRoot, 'pillar_ne', 0.36, 3.2, 0.36, -3.0, upperY + 1.6, -1.6, crimsonSeed),
    addBox(worldRoot, 'pillar_sw', 0.36, 3.2, 0.36, -6.2, upperY + 1.6, 1.4, crimsonSeed),
    addBox(worldRoot, 'pillar_se', 0.36, 3.2, 0.36, -3.0, upperY + 1.6, 1.4, crimsonSeed),
  ];
  const beams = [
    addBox(worldRoot, 'xuanzi_beam_n', 3.6, 0.38, 0.34, -4.6, upperY + 3.1, -1.6, xuanziSeed),
    addBox(worldRoot, 'xuanzi_beam_s', 3.6, 0.38, 0.34, -4.6, upperY + 3.1, 1.4, xuanziSeed),
  ];
  const plankDeck = addBox(worldRoot, 'aged_plank_stage', 2.8, 0.1, 2.4, -4.6, upperY + 0.05, -0.1, plankSeed);
  const roofGreen = addBox(worldRoot, 'pavilion_roof_green', 4.6, 0.24, 2.4, -4.6, upperY + 3.6, -0.9, roofGreenSeed);
  roofGreen.rotation.x = -0.28;
  const roofGrey = addBox(worldRoot, 'side_roof_grey', 3.8, 0.24, 2.2, 4.8, upperY + 2.8, 0.8, roofGreySeed);
  roofGrey.rotation.x = 0.24;

  // Braziers & lanterns
  const brazierPositions: Array<[number, number, number]> = [
    [-2.4, upperY + 0.72, 2.4],
    [2.4, upperY + 0.72, 2.4],
  ];
  const emberMeshes: THREE.Mesh[] = [];
  for (let i = 0; i < brazierPositions.length; i++) {
    const [bx, by, bz] = brazierPositions[i];
    brickWalls.push(addBox(worldRoot, 'brazier_stand_' + i, 0.75, 0.62, 0.75, bx, upperY + 0.31, bz, roofGreySeed));
    emberMeshes.push(addBox(worldRoot, 'brazier_embers_' + i, 0.56, 0.16, 0.56, bx, by - 0.06, bz, crimsonSeed));
  }
  const lanternMeshes = [
    addBox(worldRoot, 'lantern_w', 0.42, 0.64, 0.42, -3.0, upperY + 2.55, 1.9, crimsonSeed),
    addBox(worldRoot, 'lantern_e', 0.42, 0.64, 0.42, 2.4, upperY + 2.55, 1.9, crimsonSeed),
  ];

  // Bake world-space contact occlusion + coupling field + instance variation
  bakeAutoContactOcclusion(worldRoot, { wireMaterialAoNode: false });
  bakeInstanceVariationAttribute(worldRoot);
  const couplingField = buildWorldCouplingField(worldRoot, { resolution: 128 });

  // Winter atmosphere pool (1,800 snow + 240 embers + 64 smoke)
  const atmo = createWinterAtmospherePool({
    snowCount: 1800,
    brazierPositions,
    emberCount: 240,
    smokeCount: 64,
  });
  scene.add(atmo.group);

  // Build ALL 7 TSL material factories (11 variants total)
  const matBrick = createMingFortressBrickMaterial({ couplingField });
  const matRoofGrey = createGlazedSnowRoofTileMaterial({ couplingField, variant: 'grey-clay' });
  const matRoofGreen = createGlazedSnowRoofTileMaterial({ couplingField, variant: 'green-glazed' });
  const matCrimson = createWeatheredPolychromeTimberMaterial({ couplingField, variant: 'crimson-pillar' });
  const matXuanzi = createWeatheredPolychromeTimberMaterial({ couplingField, variant: 'xuanzi-beam' });
  const matPlank = createWeatheredPolychromeTimberMaterial({ couplingField, variant: 'aged-plank' });
  const matStone = createCarvedBluestoneMaterial({ couplingField });
  const matSnow = createWindSculptedSnowGroundMaterial({ couplingField });
  const matIce = createFrozenMoatIceMaterial({ couplingField });
  const matLantern = createWarmLanternAndBrazierMaterial({
    couplingField,
    variant: 'lantern-paper',
    timeUniform: atmo.windTimeUniform,
  });
  const matEmbers = createWarmLanternAndBrazierMaterial({
    couplingField,
    variant: 'brazier-embers',
    timeUniform: atmo.windTimeUniform,
  });

  const allMaterials = [
    matBrick,
    matRoofGrey,
    matRoofGreen,
    matCrimson,
    matXuanzi,
    matPlank,
    matStone,
    matSnow,
    matIce,
    matLantern,
    matEmbers,
  ];
  const normalWritesAllOne = allMaterials.every((m) => m.userData.normalWrites === 1);

  lowerDeck.material = matStone;
  upperDeck.material = matStone;
  for (const s of stairMeshes) s.material = matStone;
  for (const b of brickWalls) b.material = matBrick;
  moatIce.material = matIce;
  snowGroundA.material = matSnow;
  snowGroundB.material = matSnow;
  for (const p of pillars) p.material = matCrimson;
  for (const bm of beams) bm.material = matXuanzi;
  plankDeck.material = matPlank;
  roofGreen.material = matRoofGreen;
  roofGrey.material = matRoofGrey;
  for (const e of emberMeshes) e.material = matEmbers;
  for (const l of lanternMeshes) l.material = matLantern;

  // Frame hero view showing stairs, pavilion, parapet, lanterns, braziers, moat & snow flurry
  const camera = new THREE.PerspectiveCamera(52, 960 / 540, 0.15, 220);
  const controller = new FreeRoamController({
    camera,
    domElement: renderer.domElement,
    collisionRoot: worldRoot,
    spawn: { position: [0, lowerY, 13.8], yaw: 0, pitch: 0.12 },
    cameraPresets: [
      { id: 'hero', pos: [5.5, 9.2, 16.5], target: [-0.8, 4.8, 1.5], fov: 50 },
      { id: 'north', pos: [-9.0, 8.8, -11.5], target: [0.0, 4.2, 0.0], fov: 48 },
      { id: 'stairs', pos: [0.0, 4.2, 12.8], target: [0.0, 5.2, 3.0], fov: 54 },
    ],
  });

  // Render hero preset briefly for visual sanity capture
  controller.goToPreset(0, true);
  for (let i = 0; i < 4; i++) {
    atmo.update(1 / 60, camera);
    controller.step(1 / 60);
    renderer.render(scene, camera);
    await new Promise((r) => requestAnimationFrame(r));
  }

  api.runChecks = async () => {
    const tBefore = atmo.windTimeUniform.value;
    atmo.update(0.1, camera);
    const windTimeAdvanced = atmo.windTimeUniform.value > tBefore + 0.05;

    // 1. 18-step stair climb test from lower courtyard (Y=2.2, Z=12.5) straight -Z
    controller.setMode('walk');
    controller.setPerspective('first-person');
    controller.setAllowCliffFall(false);
    controller.teleport(0, lowerY, 12.5, 0, 0);
    const startState = controller.getState();
    const startY = startState.position[1];
    let prevEyeY = startState.eyeY;
    let prevZ = startState.position[2];
    let maxEyeDeltaY = 0;
    let stuckFrames = 0;

    for (let f = 0; f < 220; f++) {
      controller.step(1 / 60, { forward: 1, right: 0 });
      const st = controller.getState();
      const dEye = Math.abs(st.eyeY - prevEyeY);
      if (dEye > maxEyeDeltaY) maxEyeDeltaY = dEye;
      if (st.position[2] > 3.2 && Math.abs(st.position[2] - prevZ) < 0.002) {
        stuckFrames++;
      }
      prevEyeY = st.eyeY;
      prevZ = st.position[2];
      if (st.position[2] < 2.2) break;
    }
    const endClimb = controller.getState();
    const deltaY = endClimb.position[1] - startY;
    const stairPass =
      deltaY >= 3.15 &&
      deltaY <= 3.25 &&
      stuckFrames === 0 &&
      maxEyeDeltaY < 0.08 &&
      endClimb.position[2] < 3.0;

    // 2. North parapet stop & diagonal slide test (parapet inner face at Z = -3.60)
    controller.teleport(-4.5, upperY, -1.8, 0, 0);
    let minZ = Infinity;
    let minYParapet = Infinity;
    const slideStartX = controller.getState().position[0];
    for (let f = 0; f < 160; f++) {
      controller.step(1 / 60, { forward: 1, right: 0.5 });
      const st = controller.getState();
      if (st.position[2] < minZ) minZ = st.position[2];
      if (st.position[1] < minYParapet) minYParapet = st.position[1];
    }
    const slideEndX = controller.getState().position[0];
    const deltaX = slideEndX - slideStartX;
    const parapetPass = minZ >= -3.55 && Math.abs(deltaX) > 0.5 && minYParapet >= 5.35;

    // 3. 3rd-person spring-arm ray-sweep check beside tall 4.4m brick cheek wall (facing East, wall sits 1.7m behind)
    controller.teleport(0.0, lowerY + 4 * stepRise, 8.38, -Math.PI / 2, 0);
    controller.setPerspective('third-person');
    for (let f = 0; f < 40; f++) {
      controller.step(1 / 60, {});
    }
    const thirdPersonArmNearWall = controller.getState().thirdPersonArmDistance;

    // 4. Cliff drop guard test at unguarded East North edge (X = 5.0, Z = -2.2, walking -Z toward 10.6m drop)
    controller.setPerspective('first-person');
    controller.setAllowCliffFall(false);
    controller.teleport(5.0, upperY, -2.2, 0, 0);
    let cliffMinY = Infinity;
    let cliffMaxX = -Infinity;
    for (let f = 0; f < 120; f++) {
      controller.step(1 / 60, { forward: 1, right: 0 });
      const st = controller.getState();
      if (st.position[1] < cliffMinY) cliffMinY = st.position[1];
      if (st.position[0] > cliffMaxX) cliffMaxX = st.position[0];
    }
    const cliffPass = cliffMinY >= 5.35;

    // 5. Director mode preset tween convergence check
    controller.goToPreset(1, false);
    for (let f = 0; f < 90; f++) {
      controller.step(1 / 60);
    }
    const directorPresetDist = camera.position.distanceTo(new THREE.Vector3(-9.0, 8.8, -11.5));

    // Restore hero camera for crisp visual output
    controller.goToPreset(0, true);
    atmo.update(1 / 60, camera);
    renderer.render(scene, camera);

    return {
      activeBackend,
      materialCount: allMaterials.length,
      normalWritesAllOne,
      snowCount: atmo.counts.snow,
      emberCount: atmo.counts.embers,
      smokeCount: atmo.counts.smoke,
      windTimeAdvanced,
      stairClimb: {
        startY: Math.round(startY * 1000) / 1000,
        endY: Math.round(endClimb.position[1] * 1000) / 1000,
        deltaY: Math.round(deltaY * 1000) / 1000,
        endZ: Math.round(endClimb.position[2] * 1000) / 1000,
        stuckFrames,
        maxSingleFrameEyeDeltaY: Math.round(maxEyeDeltaY * 10000) / 10000,
        pass: stairPass,
      },
      parapetSlide: {
        minZ: Math.round(minZ * 1000) / 1000,
        deltaX: Math.round(deltaX * 1000) / 1000,
        minY: Math.round(minYParapet * 1000) / 1000,
        pass: parapetPass,
      },
      cliffGuard: {
        minY: Math.round(cliffMinY * 1000) / 1000,
        maxX: Math.round(cliffMaxX * 1000) / 1000,
        pass: cliffPass,
      },
      thirdPersonArmNearWall: Math.round(thirdPersonArmNearWall * 1000) / 1000,
      directorPresetDist: Math.round(directorPresetDist * 10000) / 10000,
    };
  };

  api.ready = true;
}

bootstrap().catch((err) => {
  console.error(err);
  api.error = err instanceof Error ? err.message : String(err);
});
`;
}

async function buildBundle(tempDir: string): Promise<string> {
  const harnessPath = path.join(tempDir, 'harness.ts');
  const htmlPath = path.join(tempDir, 'index.html');
  fs.writeFileSync(harnessPath, generateHarnessSource(), 'utf8');
  fs.writeFileSync(
    htmlPath,
    `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8" /><title>FreeRoam + Snow Verify</title></head><body><script type="module" src="./harness.ts"></script></body></html>`,
    'utf8',
  );
  const outDir = path.join(tempDir, 'dist');
  await build({
    configFile: false,
    root: tempDir,
    base: './',
    logLevel: 'error',
    plugins: [createWorktreeResolverPlugin(), viteSingleFile({ removeViteModuleLoader: true })],
    build: {
      outDir,
      emptyOutDir: true,
      target: 'esnext',
      cssCodeSplit: false,
      modulePreload: false,
      assetsInlineLimit: Infinity,
      rolldownOptions: {
        input: htmlPath,
        output: { codeSplitting: false },
      },
    },
  });
  return path.join(outDir, 'index.html');
}

function decodePngStats(buf: Buffer): { meanLuma: number; lumaStd: number } {
  let width = 0;
  let height = 0;
  let colorType = 0;
  const idats: Buffer[] = [];
  let offset = 8;
  while (offset + 12 <= buf.length) {
    const len = buf.readUInt32BE(offset);
    const type = buf.subarray(offset + 4, offset + 8).toString('ascii');
    const data = buf.subarray(offset + 8, offset + 8 + len);
    if (type === 'IHDR') {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      colorType = data[9];
    } else if (type === 'IDAT') {
      idats.push(data);
    } else if (type === 'IEND') {
      break;
    }
    offset += 12 + len;
  }
  const channels = colorType === 6 ? 4 : 3;
  const stride = width * channels;
  const inflated = zlib.inflateSync(Buffer.concat(idats));
  const recon = new Uint8Array(height * stride);
  const paeth = (a: number, b: number, c: number): number => {
    const p = a + b - c;
    const pa = Math.abs(p - a);
    const pb = Math.abs(p - b);
    const pc = Math.abs(p - c);
    return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
  };
  for (let y = 0; y < height; y++) {
    const filter = inflated[y * (stride + 1)];
    const srcOff = y * (stride + 1) + 1;
    const dstOff = y * stride;
    const prevOff = (y - 1) * stride;
    for (let x = 0; x < stride; x++) {
      const byte = inflated[srcOff + x];
      const left = x >= channels ? recon[dstOff + x - channels] : 0;
      const up = y > 0 ? recon[prevOff + x] : 0;
      const upLeft = y > 0 && x >= channels ? recon[prevOff + x - channels] : 0;
      let val = byte;
      if (filter === 1) val = (byte + left) & 0xff;
      else if (filter === 2) val = (byte + up) & 0xff;
      else if (filter === 3) val = (byte + ((left + up) >> 1)) & 0xff;
      else if (filter === 4) val = (byte + paeth(left, up, upLeft)) & 0xff;
      recon[dstOff + x] = val;
    }
  }
  const total = width * height;
  let sum = 0;
  let sumSq = 0;
  for (let i = 0; i < total; i++) {
    const o = i * channels;
    const l = (0.2126 * recon[o] + 0.7152 * recon[o + 1] + 0.0722 * recon[o + 2]) / 255;
    sum += l;
    sumSq += l * l;
  }
  const mean = sum / Math.max(1, total);
  const variance = Math.max(0, sumSq / Math.max(1, total) - mean * mean);
  return {
    meanLuma: Math.round(mean * 10000) / 10000,
    lumaStd: Math.round(Math.sqrt(variance) * 10000) / 10000,
  };
}

async function runBackend(browser: Browser, htmlPath: string, backend: BackendId): Promise<VerifyReport> {
  const context = await browser.newContext({ viewport: { width: 960, height: 540 }, deviceScaleFactor: 1 });
  const page = await context.newPage();

  const externalRequests: string[] = [];
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];
  const shaderWarnings: string[] = [];

  page.on('request', (req) => {
    const url = req.url();
    if (!url.startsWith('file:') && !url.startsWith('data:') && !url.startsWith('blob:')) {
      externalRequests.push(url);
    }
  });
  page.on('console', (msg) => {
    const type = msg.type();
    const text = msg.text();
    if (type === 'error') consoleErrors.push(text);
    else if (type === 'warning' && SHADER_WARNING_RE.test(text)) shaderWarnings.push(text);
  });
  page.on('pageerror', (err) => {
    pageErrors.push(err instanceof Error ? err.message : String(err));
  });

  try {
    const url = pathToFileURL(htmlPath);
    if (backend === 'webgl') url.searchParams.set('backend', 'webgl');
    await page.goto(url.href, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForFunction(
      () => {
        const h = (window as unknown as { __FREEROAM_VERIFY__?: { ready?: boolean; error?: string } })
          .__FREEROAM_VERIFY__;
        return Boolean(h && (h.ready === true || h.error));
      },
      undefined,
      { timeout: 45000 },
    );

    const initError = await page.evaluate(
      () => (window as unknown as { __FREEROAM_VERIFY__?: { error?: string } }).__FREEROAM_VERIFY__?.error ?? null,
    );
    if (initError) throw new Error(`Init failed on ${backend}: ${initError}`);

    const res = await page.evaluate(async () => {
      const h = (window as unknown as { __FREEROAM_VERIFY__: { runChecks: () => Promise<unknown> } })
        .__FREEROAM_VERIFY__;
      return h.runChecks();
    });

    const parsed = res as Omit<
      VerifyReport,
      'backend' | 'meanLuma' | 'lumaStd' | 'externalRequests' | 'consoleErrors' | 'pageErrors' | 'shaderWarnings' | 'pass' | 'failures'
    >;

    const shot = await page.screenshot({ type: 'png' });
    fs.writeFileSync(`/tmp/freeroam-snow-${backend}.png`, shot);
    const { meanLuma, lumaStd } = decodePngStats(shot);

    const expectedBackend = backend === 'webgl' ? 'WebGL2' : 'WebGPU';
    const failures: string[] = [];
    if (parsed.activeBackend !== expectedBackend) {
      failures.push(`backend mismatch: expected ${expectedBackend}, got ${parsed.activeBackend}`);
    }
    if (externalRequests.length > 0) failures.push(`externalRequests=${externalRequests.length}`);
    if (consoleErrors.length > 0) failures.push(`consoleErrors=${consoleErrors.length}: ${consoleErrors[0]}`);
    if (pageErrors.length > 0) failures.push(`pageErrors=${pageErrors.length}: ${pageErrors[0]}`);
    if (shaderWarnings.length > 0) failures.push(`shaderWarnings=${shaderWarnings.length}: ${shaderWarnings[0]}`);
    if (parsed.materialCount !== 11 || !parsed.normalWritesAllOne) {
      failures.push(`materials check failed: count=${parsed.materialCount}, normalWritesAllOne=${parsed.normalWritesAllOne}`);
    }
    if (parsed.snowCount !== 1800 || parsed.emberCount !== 240 || parsed.smokeCount !== 64 || !parsed.windTimeAdvanced) {
      failures.push(
        `atmosphere pool check failed: snow=${parsed.snowCount}, embers=${parsed.emberCount}, smoke=${parsed.smokeCount}, windTimeAdvanced=${parsed.windTimeAdvanced}`,
      );
    }
    if (meanLuma < 0.05 || lumaStd < 0.02) {
      failures.push(`blank/flat render: meanLuma=${meanLuma}, lumaStd=${lumaStd}`);
    }
    if (!parsed.stairClimb.pass) {
      failures.push(`stairClimb failed: ${JSON.stringify(parsed.stairClimb)}`);
    }
    if (!parsed.parapetSlide.pass) {
      failures.push(`parapetSlide failed: ${JSON.stringify(parsed.parapetSlide)}`);
    }
    if (!parsed.cliffGuard.pass) {
      failures.push(`cliffGuard failed: ${JSON.stringify(parsed.cliffGuard)}`);
    }
    if (parsed.thirdPersonArmNearWall >= 2.0 || parsed.thirdPersonArmNearWall < 0.45) {
      failures.push(`3rd-person arm did not sweep cleanly against cheek wall: arm=${parsed.thirdPersonArmNearWall}`);
    }
    if (parsed.directorPresetDist > 0.05) {
      failures.push(`director preset tween did not converge: dist=${parsed.directorPresetDist}`);
    }

    return {
      backend,
      ...parsed,
      meanLuma,
      lumaStd,
      externalRequests,
      consoleErrors,
      pageErrors,
      shaderWarnings,
      pass: failures.length === 0,
      failures,
    };
  } finally {
    await context.close();
  }
}

async function main(): Promise<void> {
  // 1. Static AST source audit (0 hardcoded world coords allowed)
  const sourceText = fs.readFileSync(STYLE_OP_ABS, 'utf8');
  const audit = scanStyleSourceForHardcodedWorldCoords(sourceText, STYLE_OP_REL);
  console.log(
    `[auditStyleOpSource] ${STYLE_OP_REL}: ${audit.pass ? 'PASS' : 'FAIL'} (${audit.hits.length} violations)`,
  );
  if (!audit.pass) {
    for (const h of audit.hits) {
      console.error(`  L${h.line}:${h.column} [${h.axis}] ${h.snippet} — ${h.reason}`);
    }
    process.exitCode = 1;
    return;
  }

  // 2. Build standalone single-file test bundle & verify on WebGPU + WebGL2
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'moyu-freeroam-snow-'));
  let browser: Browser | null = null;
  try {
    console.log('[verify-freeroam-snow] Building offline bundle...');
    const htmlPath = await buildBundle(tempDir);

    browser = await chromium.launch({
      args: [
        '--enable-unsafe-webgpu',
        '--use-gl=angle',
        '--use-angle=metal',
        '--disable-gpu-vsync',
        '--disable-frame-rate-limit',
      ],
    });

    const reports: VerifyReport[] = [];
    for (const backend of BACKENDS) {
      const r = await runBackend(browser, htmlPath, backend);
      reports.push(r);
      const tag = r.pass ? 'PASS' : 'FAIL';
      console.log(
        `  [${tag}] ${r.activeBackend.padEnd(6)} | mats=${r.materialCount}(nw1=${r.normalWritesAllOne}) | atmo=${r.snowCount}/${r.emberCount}/${r.smokeCount} | luma=${r.meanLuma}±${r.lumaStd} | stair=ΔY+${r.stairClimb.deltaY}m(stuck=${r.stairClimb.stuckFrames},eyeΔ=${r.stairClimb.maxSingleFrameEyeDeltaY}) | parapet=(minZ=${r.parapetSlide.minZ},ΔX=${r.parapetSlide.deltaX},minY=${r.parapetSlide.minY}) | cliffMinY=${r.cliffGuard.minY} | arm3p=${r.thirdPersonArmNearWall}m | presetErr=${r.directorPresetDist}m | errs=${r.consoleErrors.length + r.pageErrors.length} warns=${r.shaderWarnings.length}`,
      );
      if (!r.pass) {
        for (const f of r.failures) console.error(`         -> ${f}`);
      }
    }

    const failed = reports.filter((r) => !r.pass);
    if (failed.length > 0) {
      console.error(`[verify-freeroam-snow] FAILED (${failed.length}/${reports.length} backends failed).`);
      process.exitCode = 1;
      return;
    }
    console.log('[verify-freeroam-snow] ALL DUAL-BACKEND GATES PASSED!');
  } finally {
    if (browser) await browser.close();
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error('[verify-freeroam-snow] Fatal error:', err);
  process.exitCode = 1;
});
