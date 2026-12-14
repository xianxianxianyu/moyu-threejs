import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import zlib from 'node:zlib';
import { chromium, type Browser } from 'playwright';
import { build, type Plugin } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const WORKTREE_ROOT = path.resolve(SCRIPT_DIR, '..');

const PHOTOREAL_OUT_PNG = '/tmp/coupling-lookdev-photoreal.png';
const ANIME_OUT_PNG = '/tmp/coupling-lookdev-anime.png';
const TRIZONE_PROBE_OUT_PNG = '/tmp/coupling-trizone-probe.png';

const SHADER_WARNING_RE =
  /webgl|webgpu|wgsl|glsl|shader|gl_|tint|dawn|metal|pipeline|uniform|attribute|feedback|invalid operation|invalid enum|invalid value|framebuffer|texture|binding|gpudevice|gpuvalidation|tsl|nodebuilder|materialnode|attributenode/i;

type BackendId = 'webgpu' | 'webgl';
type CouplingModeId = 'photoreal-coupling' | 'anime-painterly';

interface ResolutionSpec {
  readonly width: number;
  readonly height: number;
  readonly dpr: number;
  readonly label: string;
}

const RESOLUTIONS: ReadonlyArray<ResolutionSpec> = [
  { width: 1280, height: 720, dpr: 1, label: '1280x720@1x' },
  { width: 1440, height: 900, dpr: 2, label: '1440x900@2x (2880x1800 Retina)' },
];

const BACKENDS: ReadonlyArray<BackendId> = ['webgpu', 'webgl'];
const MODES: ReadonlyArray<CouplingModeId> = ['photoreal-coupling', 'anime-painterly'];

interface BenchRunReport {
  readonly mode: CouplingModeId;
  readonly requestedBackend: BackendId;
  readonly activeBackend: string;
  readonly resolution: string;
  readonly backingSize: string;
  readonly fieldBakeMs: number;
  readonly instanceVarBakeMs: number;
  readonly lutBakeMs: number;
  readonly evaluatedMeshes: number;
  readonly autoAoMs: number;
  readonly refinedMeshes: number;
  readonly addedSeamVertices: number;
  readonly steadyFps: number;
  readonly fpsSamples: number[];
  readonly stages: string[];
  readonly externalRequests: string[];
  readonly consoleErrors: string[];
  readonly pageErrors: string[];
  readonly shaderWarnings: string[];
  readonly pass: boolean;
  readonly failures: string[];
}

interface DecodedRgba {
  readonly width: number;
  readonly height: number;
  readonly rgba: Uint8Array;
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/** Pure-Node CRC32 table for writing clean uncompressed/deflated 8-bit RGBA PNG strips. */
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcInput = Buffer.concat([typeBuf, data]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(crcInput), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function encodePngRgba(img: DecodedRgba): Buffer {
  const { width, height, rgba } = img;
  const stride = width * 4;
  const raw = Buffer.alloc(height * (stride + 1));
  for (let y = 0; y < height; y++) {
    const rowStart = y * (stride + 1);
    raw[rowStart] = 0; // filter type 0
    Buffer.from(rgba.buffer, rgba.byteOffset + y * stride, stride).copy(raw, rowStart + 1);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const compressed = zlib.deflateSync(raw, { level: 6 });
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return Buffer.concat([
    sig,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', compressed),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function decodePngFast(buf: Buffer): DecodedRgba {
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
    if (pa <= pb && pa <= pc) return a;
    return pb <= pc ? b : c;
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
  if (channels === 4) return { width, height, rgba: recon };
  const rgba = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    rgba[i * 4] = recon[i * 3];
    rgba[i * 4 + 1] = recon[i * 3 + 1];
    rgba[i * 4 + 2] = recon[i * 3 + 2];
    rgba[i * 4 + 3] = 255;
  }
  return { width, height, rgba };
}

function stitchSideBySide(left: DecodedRgba, right: DecodedRgba): DecodedRgba {
  const h = Math.min(left.height, right.height);
  const divider = 4;
  const outW = left.width + divider + right.width;
  const out = new Uint8Array(outW * h * 4);
  for (let y = 0; y < h; y++) {
    const dstRow = y * outW * 4;
    const lRow = y * left.width * 4;
    const rRow = y * right.width * 4;
    out.set(left.rgba.subarray(lRow, lRow + left.width * 4), dstRow);
    for (let d = 0; d < divider; d++) {
      const o = dstRow + (left.width + d) * 4;
      out[o] = 240;
      out[o + 1] = 242;
      out[o + 2] = 246;
      out[o + 3] = 255;
    }
    out.set(right.rgba.subarray(rRow, rRow + right.width * 4), dstRow + (left.width + divider) * 4);
  }
  return { width: outW, height: h, rgba: out };
}

function computeMeanAbsRgbDiff(a: DecodedRgba, b: DecodedRgba): number {
  const n = Math.min(a.width * a.height, b.width * b.height);
  if (n === 0) return 0;
  let sum = 0;
  for (let i = 0; i < n; i++) {
    const o = i * 4;
    sum +=
      Math.abs(a.rgba[o] - b.rgba[o]) +
      Math.abs(a.rgba[o + 1] - b.rgba[o + 1]) +
      Math.abs(a.rgba[o + 2] - b.rgba[o + 2]);
  }
  return sum / (n * 3 * 255);
}

function createWorktreeResolverPlugin(): Plugin {
  const anchorImporter = path.join(WORKTREE_ROOT, 'src', 'runtime', 'CouplingPostStack.ts');
  const srcRoot = path.join(WORKTREE_ROOT, 'src');
  return {
    name: 'coupling-verify-worktree-resolver',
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
import {
  MeshBasicNodeMaterial,
  MeshPhysicalNodeMaterial,
  MeshStandardNodeMaterial,
  WebGPURenderer,
} from 'three/webgpu';
import {
  cameraViewMatrix,
  clamp,
  dot,
  float,
  mix,
  normalView,
  normalWorld,
  positionWorld,
  smoothstep,
  texture,
  transformNormalByInverseViewMatrix,
  uv,
  vec3,
  vec4,
} from 'three/tsl';
import { createPhysicalSkyPMREM } from '@/runtime/PhysicalSkyPMREM';
import { createStaticShadowBaker } from '@/runtime/StaticShadowBaker';
import { getVolumeNoiseLUT, lutFbm } from '@/runtime/VolumeNoiseLUT';
import { autoContactAoNode, bakeAutoContactOcclusion } from '@/runtime/autoContactOcclusion';
import {
  applyAnimeWatercolorCoupling,
  applyPhotorealMatterCoupling,
  bakeInstanceVariationAttribute,
  buildWorldCouplingField,
  computeTwoBodyColoredContactAO,
  wireMaterialToWorldCouplingField,
  type ContactCouplingMode,
  type WorldCouplingFieldHandle,
} from '@/runtime/WorldCouplingField';
import {
  CouplingPostStack,
  type CouplingPostMode,
} from '@/runtime/CouplingPostStack';

function makeStationSignTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 160;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#f5f7f4';
  ctx.fillRect(0, 0, 512, 160);
  // JR Chuo orange & emerald header/footer bands
  ctx.fillStyle = '#eb5a1c';
  ctx.fillRect(0, 114, 512, 22);
  ctx.fillStyle = '#1b8a4b';
  ctx.fillRect(0, 136, 512, 24);
  ctx.strokeStyle = '#20262c';
  ctx.lineWidth = 6;
  ctx.strokeRect(3, 3, 506, 154);

  ctx.fillStyle = '#14191f';
  ctx.font = 'bold 54px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('高 円 寺   KOENJI', 256, 58);

  ctx.fillStyle = '#333b44';
  ctx.font = 'bold 20px sans-serif';
  ctx.fillText('中野 NAKANO  ◀   ▶  阿佐ヶ谷 ASAGAYA', 256, 98);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function makeBadgeOverlay(label: string): HTMLDivElement {
  let el = document.getElementById('compare-badge') as HTMLDivElement | null;
  if (!el) {
    el = document.createElement('div');
    el.id = 'compare-badge';
    el.style.cssText = [
      'position:fixed',
      'top:14px',
      'left:16px',
      'padding:6px 12px',
      'border-radius:6px',
      'background:rgba(12,16,24,0.78)',
      'border:1px solid rgba(255,255,255,0.22)',
      'color:#f6f8fc',
      'font:600 13px/1.3 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif',
      'letter-spacing:0.03em',
      'z-index:20',
      'pointer-events:none',
    ].join(';');
    document.body.appendChild(el);
  }
  el.textContent = label;
  return el;
}

interface BuiltTestSlice {
  readonly scene: THREE.Scene;
  readonly root: THREE.Group;
  readonly camera: THREE.PerspectiveCamera;
  readonly field: WorldCouplingFieldHandle;
  readonly fieldBakeMs: number;
  readonly instanceVarBakeMs: number;
  readonly lutBakeMs: number;
  readonly autoAoMs: number;
  readonly refinedMeshes: number;
  readonly addedSeamVertices: number;
  readonly dispose: () => void;
}

function buildArchitecturalTestSlice(
  renderer: WebGPURenderer,
  mode: CouplingPostMode,
  coupled: boolean,
): BuiltTestSlice {
  const lut = getVolumeNoiseLUT();
  const isAnime = mode === 'anime-painterly';

  const scene = new THREE.Scene();
  const root = new THREE.Group();
  root.name = 'koenji-coupling-slice';
  scene.add(root);

  // Calibrated HDR sky + PMREM environment
  const sky = createPhysicalSkyPMREM(renderer, {
    preset: isAnime ? 'anime-cerulean' : 'golden-hour',
    sunAzimuthDeg: isAnime ? 62 : 72,
    sunElevationDeg: isAnime ? 28 : 16,
    scene,
    applyBackground: true,
    environmentIntensity: isAnime ? 0.92 : 0.95,
    backgroundIntensity: isAnime ? 1.08 : 1.15,
  });

  // Directional golden sun casting crisp architectural beams/pillars shadows
  const sunLight = new THREE.DirectionalLight(
    isAnime ? '#fff0cf' : '#ffb469',
    isAnime ? 3.2 : 3.8,
  );
  sunLight.position.copy(sky.sunDirection).multiplyScalar(36);
  sunLight.castShadow = true;
  sunLight.shadow.mapSize.set(2048, 2048);
  sunLight.shadow.camera.near = 2;
  sunLight.shadow.camera.far = 90;
  sunLight.shadow.camera.left = -18;
  sunLight.shadow.camera.right = 18;
  sunLight.shadow.camera.top = 16;
  sunLight.shadow.camera.bottom = -12;
  sunLight.shadow.bias = -0.0005;
  root.add(sunLight);
  root.add(sunLight.target);

  const hemi = new THREE.HemisphereLight(
    isAnime ? '#8ec5ff' : '#8cb2e8',
    isAnime ? '#44506a' : '#3b3530',
    isAnime ? 0.62 : 0.42,
  );
  root.add(hemi);

  const addMesh = (
    geom: THREE.BufferGeometry,
    mat: THREE.Material,
    pos: [number, number, number],
    name: string,
    attachment = 'rest',
    castShadow = true,
  ): THREE.Mesh => {
    const m = new THREE.Mesh(geom, mat);
    m.position.set(pos[0], pos[1], pos[2]);
    m.name = name;
    m.castShadow = castShadow;
    m.receiveShadow = true;
    m.userData.attachment = attachment;
    root.add(m);
    return m;
  };

  // Pre-build geometry graph FIRST with base material colors so buildWorldCouplingField scans real world geometry!
  const matPlatformFloor = new MeshStandardNodeMaterial({
    color: isAnime ? '#e4be84' : '#dfa864',
    roughness: isAnime ? 0.42 : 0.19,
    metalness: 0.04,
  });
  matPlatformFloor.userData.bounceColor = isAnime ? '#f0c987' : '#f5aa56';

  const matTactile = new MeshStandardNodeMaterial({
    color: '#f6c518',
    roughness: 0.34,
    metalness: 0.02,
  });
  matTactile.userData.bounceColor = '#ffd026';

  const matBallast = new MeshStandardNodeMaterial({
    color: isAnime ? '#5b6170' : '#4a4642',
    roughness: 0.88,
    metalness: 0.05,
  });

  const matWater = new MeshPhysicalNodeMaterial({
    color: isAnime ? '#286684' : '#1f3f4d',
    roughness: 0.055,
    metalness: 0.08,
    clearcoat: 0.9,
    clearcoatRoughness: 0.05,
  });
  matWater.userData.opticalClass = 'water';
  matWater.userData.bounceColor = isAnime ? '#3c8eb4' : '#2d5c70';

  const matCurbConcrete = new MeshStandardNodeMaterial({
    color: isAnime ? '#9ea6b8' : '#8d8b86',
    roughness: 0.72,
    metalness: 0.04,
  });

  const matPillarConcrete = new MeshStandardNodeMaterial({
    color: isAnime ? '#bcc3d4' : '#b5b2ac',
    roughness: 0.64,
    metalness: 0.05,
  });

  const matVendingBody = new MeshStandardNodeMaterial({
    color: isAnime ? '#e6ebf5' : '#e2e4e8',
    roughness: 0.28,
    metalness: 0.12,
  });

  const matBinBody = new MeshStandardNodeMaterial({
    color: isAnime ? '#cfd7e6' : '#c9ccd2',
    roughness: 0.36,
    metalness: 0.22,
  });

  const matSteelBeam = new MeshStandardNodeMaterial({
    color: isAnime ? '#354158' : '#2d333c',
    roughness: 0.46,
    metalness: 0.74,
  });

  const matCanopyRoof = new MeshStandardNodeMaterial({
    color: isAnime ? '#4c5a74' : '#434952',
    roughness: 0.54,
    metalness: 0.45,
  });

  const matScreenDoorFrame = new MeshStandardNodeMaterial({
    color: isAnime ? '#cdd5e3' : '#c2c7cf',
    roughness: 0.30,
    metalness: 0.62,
  });

  const matGlass = new MeshPhysicalNodeMaterial({
    color: isAnime ? '#20384c' : '#16222c',
    roughness: 0.055,
    metalness: 0.15,
    clearcoat: 1.0,
    clearcoatRoughness: 0.045,
  });

  const matTrainSteel = new MeshStandardNodeMaterial({
    color: isAnime ? '#ced7e4' : '#c6ccd4',
    roughness: 0.22,
    metalness: 0.82,
  });

  const matTrainOrange = new MeshStandardNodeMaterial({
    color: '#ff5912',
    emissive: '#ff4800',
    emissiveIntensity: 0.22,
    roughness: 0.25,
    metalness: 0.15,
  });

  const matFoliage = new MeshStandardNodeMaterial({
    color: isAnime ? '#3c8c4a' : '#3a6b34',
    roughness: 0.76,
    metalness: 0.0,
  });

  const matTrunk = new MeshStandardNodeMaterial({
    color: isAnime ? '#5c483a' : '#4a3b2e',
    roughness: 0.84,
    metalness: 0.0,
  });

  const matBenchWood = new MeshStandardNodeMaterial({
    color: isAnime ? '#b57b4c' : '#9c663b',
    roughness: 0.56,
    metalness: 0.04,
  });

  const matScreenCap = new MeshStandardNodeMaterial({
    color: isAnime ? '#e6ecf5' : '#e4eaf2',
    roughness: 0.11,
    metalness: 0.92,
  });

  const matMossRoot = new MeshStandardNodeMaterial({
    color: isAnime ? '#4b8f48' : '#3d6e35',
    roughness: 0.78,
    metalness: 0.0,
  });

  const matSafetyPlanter = new MeshStandardNodeMaterial({
    color: '#ef5318',
    roughness: 0.36,
    metalness: 0.05,
  });
  matSafetyPlanter.userData.bounceColor = '#ff5c1a';

  // 1. Trackbed ballast + flooded water-plane puddle + sleepers + rails (y = 0.0 .. 0.12)
  addMesh(new THREE.BoxGeometry(10.0, 0.24, 34.0), matBallast, [3.8, -0.12, -4.0], 'track_ballast_ground', 'ground', false);
  addMesh(new THREE.BoxGeometry(3.4, 0.03, 14.0), matWater, [2.75, 0.03, 1.5], 'trackside_water_puddle', 'water-plane', false);

  // Instanced track sleepers emerging through puddle & ballast
  const sleeperGeom = new THREE.BoxGeometry(2.3, 0.14, 0.26);
  const sleeperInst = new THREE.InstancedMesh(sleeperGeom, matCurbConcrete, 28);
  sleeperInst.name = 'track_sleepers';
  sleeperInst.castShadow = true;
  sleeperInst.receiveShadow = true;
  const dummy = new THREE.Object3D();
  for (let i = 0; i < 28; i++) {
    dummy.position.set(3.2, 0.06, 8.2 - i * 0.92);
    dummy.updateMatrix();
    sleeperInst.setMatrixAt(i, dummy.matrix);
  }
  sleeperInst.instanceMatrix.needsUpdate = true;
  root.add(sleeperInst);

  addMesh(new THREE.BoxGeometry(0.10, 0.14, 30.0), matSteelBeam, [2.55, 0.18, -4.0], 'rail_inner', 'rest');
  addMesh(new THREE.BoxGeometry(0.10, 0.14, 30.0), matSteelBeam, [3.85, 0.18, -4.0], 'rail_outer', 'rest');

  // 2. Elevated station platform slab (top y = 1.12) + curb wall rising out of puddle + bright yellow tactile strip
  addMesh(new THREE.BoxGeometry(6.2, 1.12, 32.0), matCurbConcrete, [-2.0, 0.56, -4.0], 'platform_curb_wall', 'ground');
  addMesh(new THREE.BoxGeometry(6.25, 0.06, 32.0), matPlatformFloor, [-1.98, 1.15, -4.0], 'platform_tile_floor', 'ground');
  addMesh(new THREE.BoxGeometry(1.45, 0.008, 1.85), matWater, [-0.55, 1.183, 3.25], 'platform_rain_puddle', 'water-plane', false);
  addMesh(new THREE.BoxGeometry(0.38, 0.018, 28.0), matTactile, [0.46, 1.188, -3.5], 'tactile_yellow_strip', 'ground', false);

  // Tactile blister ribs along foreground
  const blisterGeom = new THREE.BoxGeometry(0.30, 0.012, 0.08);
  const blisterInst = new THREE.InstancedMesh(blisterGeom, matTactile, 36);
  blisterInst.name = 'tactile_ribs';
  blisterInst.receiveShadow = true;
  for (let i = 0; i < 36; i++) {
    dummy.position.set(0.46, 1.198, 7.0 - i * 0.42);
    dummy.updateMatrix();
    blisterInst.setMatrixAt(i, dummy.matrix);
  }
  blisterInst.instanceMatrix.needsUpdate = true;
  root.add(blisterInst);

  // 3. Off-white Vending Machine (with glowing drink display cans!) + Twin Trash Bins + Benches on sunlit floor
  const vendingGroup = new THREE.Group();
  vendingGroup.name = 'vending_machine_01';
  vendingGroup.userData.modularId = 'vending_01';
  vendingGroup.position.set(-2.15, 1.18, 0.85);
  vendingGroup.rotation.y = 0.38;
  root.add(vendingGroup);

  const vBody = new THREE.Mesh(new THREE.BoxGeometry(1.12, 1.92, 0.78), matVendingBody);
  vBody.position.set(0, 0.96, 0);
  vBody.name = 'vending_cabinet';
  vBody.castShadow = true;
  vBody.receiveShadow = true;
  vendingGroup.add(vBody);

  const matVendingGlow = new MeshStandardNodeMaterial({
    color: '#fff9eb',
    emissive: '#ffd28a',
    emissiveIntensity: isAnime ? 1.5 : 2.1,
    roughness: 0.15,
  });
  const vWindow = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.96, 0.62), matVendingGlow);
  vWindow.position.set(0.55, 1.24, 0);
  vWindow.name = 'vending_display_glow';
  vendingGroup.add(vWindow);

  const drinkColors = ['#ff3b1f', '#1fb4ff', '#ffd018', '#33d46a'];
  for (let r = 0; r < 3; r++) {
    for (let c = 0; c < 4; c++) {
      const matCan = new MeshStandardNodeMaterial({
        color: drinkColors[(r + c) % drinkColors.length],
        emissive: drinkColors[(r + c) % drinkColors.length],
        emissiveIntensity: 1.4,
        roughness: 0.2,
      });
      const can = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.032, 0.13, 10), matCan);
      can.position.set(0.58, 0.95 + r * 0.28, -0.21 + c * 0.14);
      can.name = \`drink_can_\${r}_\${c}\`;
      vendingGroup.add(can);
    }
  }

  // Twin recycling bins right next to vending machine (multi-mesh 3D concave wind-trap pocket!)
  addMesh(new THREE.BoxGeometry(0.52, 0.86, 0.46), matBinBody, [-1.92, 1.61, 1.78], 'recycle_bin_a', 'rest');
  addMesh(new THREE.BoxGeometry(0.52, 0.86, 0.46), matBinBody, [-1.92, 1.61, 2.30], 'recycle_bin_b', 'rest');

  // Repeated modular platform benches (demonstrating non-cloning instance variation)
  for (let b = 0; b < 3; b++) {
    const benchGrp = new THREE.Group();
    benchGrp.name = \`platform_bench_\${b}\`;
    benchGrp.userData.modularId = \`bench_\${b}\`;
    benchGrp.position.set(-1.35, 1.18, -2.0 - b * 4.2);
    root.add(benchGrp);
    const seat = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.07, 1.65), matBenchWood);
    seat.position.set(0, 0.44, 0);
    seat.castShadow = true;
    seat.receiveShadow = true;
    benchGrp.add(seat);
    for (const lz of [-0.65, 0.65]) {
      const leg = new THREE.Mesh(new THREE.BoxGeometry(0.48, 0.42, 0.08), matSteelBeam);
      leg.position.set(0, 0.21, lz);
      leg.castShadow = true;
      leg.receiveShadow = true;
      benchGrp.add(leg);
    }
  }

  // 4. Concrete Canopy Pillars + Overhead Steel H-Beam Girders & Sloped Canopy Roof + Trackside Catenary Masts
  const pillarZs = [3.6, -0.4, -4.4, -8.4, -12.4];
  for (let i = 0; i < pillarZs.length; i++) {
    const pz = pillarZs[i];
    addMesh(new THREE.BoxGeometry(0.46, 3.35, 0.46), matPillarConcrete, [-1.45, 2.85, pz], \`canopy_pillar_\${i}\`, 'rest');
    // Plinth collar at floor junction
    addMesh(new THREE.BoxGeometry(0.58, 0.18, 0.58), matCurbConcrete, [-1.45, 1.27, pz], \`pillar_plinth_\${i}\`, 'rest');
    // Overhead steel cross H-beam flange directly projecting drip streaks onto lower pillar & props!
    addMesh(new THREE.BoxGeometry(4.4, 0.24, 0.26), matSteelBeam, [-0.85, 4.42, pz], \`overhead_steel_beam_\${i}\`, 'anchor');
  }

  // Longitudinal steel purlins & canopy roof bays (leaving sunny Komorebi & Godray gaps in foreground!)
  addMesh(new THREE.BoxGeometry(0.24, 0.26, 22.0), matSteelBeam, [-1.45, 4.56, -4.4], 'longitudinal_girder_main', 'anchor');
  addMesh(new THREE.BoxGeometry(0.18, 0.20, 22.0), matSteelBeam, [0.95, 4.38, -4.4], 'longitudinal_girder_edge', 'anchor');
  addMesh(new THREE.BoxGeometry(4.6, 0.10, 14.5), matCanopyRoof, [-1.05, 4.68, -6.5], 'station_canopy_roof', 'anchor');

  // Trackside catenary gantry poles & overhead trusses (silhouetted against sun for Godrays & Halation + DoF!)
  for (const gz of [2.4, -5.5, -14.5, -22.0]) {
    addMesh(new THREE.BoxGeometry(0.32, 6.2, 0.32), matCurbConcrete, [5.15, 3.0, gz], \`catenary_mast_R_\${gz}\`, 'ground');
    addMesh(new THREE.BoxGeometry(7.2, 0.22, 0.22), matSteelBeam, [1.9, 5.65, gz], \`catenary_truss_\${gz}\`, 'anchor');
  }

  // 5. Modular Platform Screen-Door Bays along x = +0.96 (leaving foreground z > 2.2 open to view flooded track puddle!)
  for (let d = 0; d < 5; d++) {
    const doorGrp = new THREE.Group();
    doorGrp.name = \`screen_door_bay_\${d}\`;
    doorGrp.userData.modularId = \`screen_door_\${d}\`;
    doorGrp.position.set(0.96, 1.18, 1.2 - d * 2.55);
    root.add(doorGrp);

    const postL = new THREE.Mesh(new THREE.BoxGeometry(0.14, 1.32, 0.22), matScreenDoorFrame);
    postL.position.set(0, 0.66, 1.12);
    postL.castShadow = true;
    postL.receiveShadow = true;
    doorGrp.add(postL);

    const lowPanel = new THREE.Mesh(new THREE.BoxGeometry(0.10, 0.42, 2.15), matScreenDoorFrame);
    lowPanel.position.set(0, 0.21, 0);
    lowPanel.castShadow = true;
    lowPanel.receiveShadow = true;
    doorGrp.add(lowPanel);

    const capRail = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.035, 2.18), matScreenCap);
    capRail.position.set(0, 0.43, 0);
    capRail.name = \`screen_door_cap_\${d}\`;
    capRail.castShadow = true;
    capRail.receiveShadow = true;
    doorGrp.add(capRail);

    const glassPane = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.84, 2.05), matGlass);
    glassPane.position.set(0, 0.84, 0);
    glassPane.name = \`screen_door_glass_\${d}\`;
    glassPane.receiveShadow = true;
    doorGrp.add(glassPane);
  }

  // 6. Parked E233 Chuo-Line Commuter Train Car along z = -0.2 .. -16.0, x = +3.15 (reflective windows + orange stripe!)
  const trainGrp = new THREE.Group();
  trainGrp.name = 'e233_train_car_01';
  trainGrp.userData.modularId = 'e233_car_01';
  trainGrp.position.set(3.2, 0.95, -7.8);
  root.add(trainGrp);

  const carBody = new THREE.Mesh(new THREE.BoxGeometry(2.75, 2.82, 15.2), matTrainSteel);
  carBody.position.set(0, 1.45, 0);
  carBody.name = 'e233_hull';
  carBody.castShadow = true;
  carBody.receiveShadow = true;
  trainGrp.add(carBody);

  const orangeBand = new THREE.Mesh(new THREE.BoxGeometry(2.79, 0.34, 15.24), matTrainOrange);
  orangeBand.position.set(0, 1.22, 0);
  orangeBand.name = 'e233_chuo_orange_stripe';
  trainGrp.add(orangeBand);

  for (let w = 0; w < 6; w++) {
    const win = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.86, 1.78), matGlass);
    win.position.set(-1.37, 1.84, 5.8 - w * 2.28);
    win.name = \`e233_window_\${w}\`;
    trainGrp.add(win);
  }

  // 7. Illuminated Hanging Japanese Station Signboard (高円寺 KOENJI)
  const signTex = makeStationSignTexture();
  const signColorNode = texture(signTex, uv());
  const matSignFace = new MeshStandardNodeMaterial({
    roughness: 0.25,
    metalness: 0.05,
  });
  matSignFace.colorNode = signColorNode.rgb;
  matSignFace.emissiveNode = signColorNode.rgb.mul(isAnime ? 0.92 : 1.05);

  addMesh(new THREE.BoxGeometry(2.15, 0.68, 0.14), matSteelBeam, [-0.32, 3.42, 0.15], 'station_sign_housing', 'anchor');
  addMesh(new THREE.BoxGeometry(2.04, 0.58, 0.03), matSignFace, [-0.32, 3.42, 0.23], 'station_sign_face_jp', 'anchor', false);

  // 8. Overhanging Trackside & Platform-Edge Zelkova Tree Crowns (drives Komorebi canopy dapples + gouache brushwork!)
  addMesh(new THREE.CylinderGeometry(0.24, 0.34, 4.4, 10), matTrunk, [-4.3, 2.2, 1.8], 'zelkova_trunk_L', 'ground');
  const puffSpecs: Array<[number, number, number, number]> = [
    [-3.4, 4.5, 2.2, 1.45],
    [-2.5, 4.8, 1.5, 1.30],
    [-3.1, 5.2, 0.4, 1.50],
    [-2.1, 4.6, 2.8, 1.15],
    [4.6, 4.9, 1.2, 1.55],
    [4.1, 5.3, -0.6, 1.40],
    [4.9, 4.5, 2.8, 1.35],
  ];
  const puffGeom = new THREE.IcosahedronGeometry(1.0, 2);
  for (let i = 0; i < puffSpecs.length; i++) {
    const [px, py, pz, r] = puffSpecs[i];
    const puff = new THREE.Mesh(puffGeom, matFoliage);
    puff.position.set(px, py, pz);
    puff.scale.set(r * 1.15, r * 0.82, r * 1.08);
    puff.name = \`tree_crown_foliage_\${i}\`;
    puff.userData.attachment = 'foliage-card';
    puff.castShadow = true;
    puff.receiveShadow = true;
    root.add(puff);
  }

  // 8b. Foreground organic-grow mossy tufts & saturated orange safety planter (tests Zone 1 fusion + downward bleed)
  addMesh(new THREE.BoxGeometry(0.44, 0.32, 0.44), matSafetyPlanter, [-1.72, 1.34, 2.65], 'platform_orange_planter', 'rest');
  for (let m = 0; m < 4; m++) {
    const mx = -2.18 + (m % 2) * 0.28;
    const mz = 3.05 + Math.floor(m / 2) * 0.26;
    const tuft = addMesh(
      new THREE.CylinderGeometry(0.11, 0.21, 0.34, 8),
      matMossRoot,
      [mx, 1.33, mz],
      \`organic_moss_tuft_\${m}\`,
      'rest',
    );
    tuft.scale.set(1.15, 1.0, 0.95);
  }

  // Bake Instance Variation + World Coupling Field (< 25ms gate!)
  const ivarStats = bakeInstanceVariationAttribute(root);
  const field = buildWorldCouplingField(root);

  // Upgrade procedural surface shaders with fine multi-scale detail (and Tri-Zone Matter Coupling when coupled === true!)
  const wireSurface = (
    mat: MeshStandardNodeMaterial | MeshPhysicalNodeMaterial,
    baseHex: string,
    baseRough: number,
    baseMetal: number,
    noiseFreq: number,
    noiseAmp: number,
    opts?: {
      wetness?: number;
      drip?: number;
      crevice?: number;
      bounce?: number;
      contactMode?: ContactCouplingMode;
      normalBlendHeightMeters?: number;
    },
  ) => {
    const c = new THREE.Color(baseHex);
    const n1 = lutFbm(positionWorld.mul(noiseFreq), 3);
    const n2 = lutFbm(positionWorld.mul(noiseFreq * (isAnime ? 5.8 : 3.1)), 2);
    const micro = float(1.0).add(n1.mul(noiseAmp)).add(n2.mul(noiseAmp * (isAnime ? 0.85 : 0.45)));
    const baseCol = vec3(c.r, c.g, c.b).mul(clamp(micro, 0.62, 1.38));
    const baseR = clamp(float(baseRough).add(n2.mul(0.06)), 0.045, 1.0);

    mat.colorNode = baseCol;
    mat.roughnessNode = baseR;
    mat.metalnessNode = float(baseMetal);

    if (!coupled) {
      mat.needsUpdate = true;
      return;
    }

    wireMaterialToWorldCouplingField(mat, field, isAnime ? 'anime' : 'photoreal', {
      contactMode: opts?.contactMode ?? 'weathered-rest',
      normalBlendHeightMeters: opts?.normalBlendHeightMeters,
      wetnessStrength: opts?.wetness ?? 1.0,
      dripStreakStrength: opts?.drip ?? 1.0,
      canopyAndDripStrength: opts?.drip ?? 1.0,
      creviceGrimeStrength: opts?.crevice ?? 1.0,
      creviceMossStrength: opts?.crevice ?? 1.0,
      groundBounceStrength: opts?.bounce ?? (isAnime ? 0.55 : 0.52),
    });
  };

  wireSurface(matPlatformFloor, isAnime ? '#e6bf82' : '#dfa65e', isAnime ? 0.36 : 0.17, 0.04, 2.4, isAnime ? 0.14 : 0.09, {
    wetness: 0.85,
    drip: 0.9,
    crevice: 1.05,
    bounce: 0.25,
    contactMode: 'weathered-rest',
  });
  wireSurface(matCurbConcrete, isAnime ? '#9aa3b8' : '#8c8983', 0.72, 0.04, 1.8, 0.15, {
    wetness: 1.35,
    drip: 1.15,
    crevice: 1.15,
    bounce: 0.55,
    contactMode: 'weathered-rest',
  });
  wireSurface(matPillarConcrete, isAnime ? '#bcc4d8' : '#b7b3ac', 0.62, 0.05, 2.1, 0.14, {
    wetness: 1.1,
    drip: 1.35,
    crevice: 1.15,
    bounce: 0.75,
    contactMode: 'weathered-rest',
  });
  wireSurface(matVendingBody, isAnime ? '#e6ecf7' : '#e4e6ea', 0.25, 0.12, 1.4, 0.05, {
    wetness: 0.9,
    drip: 0.85,
    crevice: 1.05,
    bounce: 0.88,
    contactMode: 'clean-gasket',
  });
  wireSurface(matBinBody, isAnime ? '#ced7e8' : '#cacdd4', 0.34, 0.20, 2.0, 0.07, {
    wetness: 0.95,
    drip: 0.95,
    crevice: 1.15,
    bounce: 0.88,
    contactMode: 'weathered-rest',
  });
  wireSurface(matBallast, isAnime ? '#5a6274' : '#4b4743', 0.86, 0.05, 5.5, 0.22, {
    wetness: 1.35,
    drip: 0.6,
    crevice: 1.2,
    bounce: 0.2,
    contactMode: 'weathered-rest',
  });
  wireSurface(matScreenDoorFrame, isAnime ? '#cbd4e4' : '#c2c7d0', 0.28, 0.62, 1.6, 0.06, {
    wetness: 0.75,
    drip: 0.85,
    crevice: 0.9,
    bounce: 0.65,
    contactMode: 'clean-gasket',
  });
  wireSurface(matScreenCap, isAnime ? '#e6ecf5' : '#e4eaf2', 0.11, 0.92, 1.4, 0.03, {
    wetness: 0.5,
    drip: 0.0,
    crevice: 0.0,
    bounce: 0.55,
    contactMode: 'clean-gasket',
  });
  wireSurface(matTrainSteel, isAnime ? '#d0d9e8' : '#c8ced6', 0.20, 0.80, 1.2, 0.05, {
    wetness: 0.6,
    drip: 0.8,
    crevice: 0.7,
    bounce: 0.65,
    contactMode: 'clean-gasket',
  });
  wireSurface(matBenchWood, isAnime ? '#bc7e4c' : '#a1683b', 0.54, 0.04, 3.8, 0.13, {
    contactMode: 'weathered-rest',
  });
  wireSurface(matSafetyPlanter, '#ef5318', 0.36, 0.05, 2.8, 0.08, {
    contactMode: 'weathered-rest',
  });
  wireSurface(matMossRoot, isAnime ? '#4b8f48' : '#3d6e35', 0.78, 0.0, 5.2, 0.16, {
    contactMode: 'organic-grow',
    normalBlendHeightMeters: 0.15,
    wetness: 0.9,
    crevice: 1.0,
    bounce: 0.55,
  });

  // Rich multi-hue painterly leaf stipple on tree crowns so Anime Kuwahara 3-8px gouache brushwork shines!
  {
    const f1 = lutFbm(positionWorld.mul(3.4), 3);
    const f2 = lutFbm(positionWorld.mul(13.5), 2);
    const f3 = lutFbm(positionWorld.mul(24.0), 1);
    const leafBand = f1.add(f2.mul(0.58)).add(f3.mul(isAnime ? 0.42 : 0.18));
    const midMix = smoothstep(float(-0.42), float(0.18), leafBand);
    const tipMix = smoothstep(float(0.18), float(0.62), leafBand);
    const deepLeaf = isAnime ? vec3(0.08, 0.25, 0.22) : vec3(0.07, 0.17, 0.08);
    const midLeaf = isAnime ? vec3(0.22, 0.56, 0.28) : vec3(0.18, 0.34, 0.12);
    const sunLeaf = isAnime ? vec3(0.64, 0.86, 0.26) : vec3(0.34, 0.52, 0.18);
    const baseLeafCol = mix(mix(deepLeaf, midLeaf, midMix), sunLeaf, tipMix);
    if (coupled && isAnime) {
      const cLeaf = applyAnimeWatercolorCoupling(field, {
        color: baseLeafCol,
        roughness: 0.74,
        metalness: 0.0,
        wetnessStrength: 0.2,
        creviceMossStrength: 0.2,
        groundBounceStrength: 0.25,
      });
      matFoliage.colorNode = cLeaf.color;
    } else {
      matFoliage.colorNode = baseLeafCol;
    }
    matFoliage.needsUpdate = true;
  }

  const autoAoStats = coupled
    ? bakeAutoContactOcclusion(root, {
        refineContactSeams: true,
        maxSeamEdgeMeters: 0.24,
        seamProximityMeters: 0.25,
      })
    : null;

  const camera = new THREE.PerspectiveCamera(45, 16 / 9, 0.15, 160);
  camera.position.set(-3.15, 2.38, 6.35);
  camera.lookAt(0.55, 2.05, -2.8);
  camera.updateMatrixWorld();

  // Freeze static directional shadow map once after first render (R7 standard StaticShadowBaker)
  const shadows = createStaticShadowBaker(scene);
  shadows.rebakeAll();

  return {
    scene,
    root,
    camera,
    field,
    fieldBakeMs: field.bakeMs,
    instanceVarBakeMs: ivarStats.elapsedMs,
    lutBakeMs: lut.bakeMs,
    autoAoMs: autoAoStats?.elapsedMs ?? 0,
    refinedMeshes: autoAoStats?.refinedMeshes ?? 0,
    addedSeamVertices: autoAoStats?.addedSeamVertices ?? 0,
    dispose() {
      field.dispose();
      sky.dispose();
      signTex.dispose();
    },
  };
}

function flipRowsTopDown(src: Uint8Array, w: number, h: number): Uint8Array {
  const out = new Uint8Array(src.length);
  const rowBytes = w * 4;
  for (let y = 0; y < h; y++) {
    out.set(src.subarray((h - 1 - y) * rowBytes, (h - y) * rowBytes), y * rowBytes);
  }
  return out;
}

function uint8ToB64(bytes: Uint8Array): string {
  const CHUNK = 0x8000;
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i += CHUNK) {
    parts.push(String.fromCharCode(...bytes.subarray(i, Math.min(bytes.length, i + CHUNK))));
  }
  return btoa(parts.join(''));
}

async function readProbePixels(
  renderer: WebGPURenderer,
  activeBackend: string,
  rt: THREE.RenderTarget,
  w: number,
  h: number,
): Promise<Uint8Array> {
  const raw = await renderer.readRenderTargetPixelsAsync(rt, 0, 0, w, h);
  const bytes =
    raw instanceof Uint8Array
      ? raw
      : new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength);
  return activeBackend === 'WebGL2' ? flipRowsTopDown(bytes, w, h) : new Uint8Array(bytes);
}

function sampleRgba01(buf: Uint8Array, w: number, h: number, px: number, py: number): [number, number, number] {
  const cx = Math.max(0, Math.min(w - 1, Math.round(px)));
  const cy = Math.max(0, Math.min(h - 1, Math.round(py)));
  const o = (cy * w + cx) * 4;
  return [buf[o] / 255, buf[o + 1] / 255, buf[o + 2] / 255];
}

function rgbLuma(rgb: readonly [number, number, number]): number {
  return 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
}

interface Wave4A2ProbeReport {
  readonly pass: boolean;
  readonly failures: string[];
  readonly metrics: Record<string, number | string | boolean>;
  readonly trizoneBeautyRgbaB64?: string;
  readonly trizoneWidth?: number;
  readonly trizoneHeight?: number;
}

async function runWave4A2Probes(
  renderer: WebGPURenderer,
  activeBackend: string,
  captureTrizoneBeauty: boolean,
): Promise<Wave4A2ProbeReport> {
  const failures: string[] = [];
  const metrics: Record<string, number | string | boolean> = {};
  const prevToneMapping = renderer.toneMapping;
  const prevExposure = renderer.toneMappingExposure;
  const prevColorSpace = renderer.outputColorSpace;

  const rtW = 320;
  const rtH = 140;
  const rt = new THREE.RenderTarget(rtW, rtH, {
    samples: 0,
    minFilter: THREE.NearestFilter,
    magFilter: THREE.NearestFilter,
    format: THREE.RGBAFormat,
    type: THREE.UnsignedByteType,
    depthBuffer: true,
  });

  const renderOrthoPass = async (
    scene: THREE.Scene,
    cam: THREE.Camera,
    w: number,
    h: number,
  ): Promise<Uint8Array> => {
    rt.setSize(w, h);
    renderer.toneMapping = THREE.NoToneMapping;
    renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
    renderer.setRenderTarget(rt);
    renderer.clear(true, true, true);
    renderer.render(scene, cam);
    return readProbePixels(renderer, activeBackend, rt, w, h);
  };

  let trizoneBeautyRgbaB64: string | undefined;
  let trizoneWidth: number | undefined;
  let trizoneHeight: number | undefined;

  try {
    // -------------------------------------------------------------------------
    // Probe 1: Tri-Zone ContactCouplingMode on 22-deg tilted terracotta slab
    // -------------------------------------------------------------------------
    {
      const pScene = new THREE.Scene();
      pScene.background = new THREE.Color('#202632');
      const tiltRad = (22 * Math.PI) / 180;

      const groundMat = new MeshStandardNodeMaterial({
        color: '#c85228',
        roughness: 0.72,
        metalness: 0.0,
      });
      const groundMesh = new THREE.Mesh(new THREE.BoxGeometry(3.8, 0.14, 3.8), groundMat);
      groundMesh.name = 'tilted_probe_ground';
      groundMesh.userData.attachment = 'ground';
      groundMesh.rotation.x = tiltRad;
      groundMesh.position.set(0, -0.07 * Math.cos(tiltRad), -0.07 * Math.sin(tiltRad));
      pScene.add(groundMesh);

      const colA = new THREE.Mesh(
        new THREE.BoxGeometry(0.36, 1.2, 0.36),
        new MeshStandardNodeMaterial({ color: '#548644', roughness: 0.74, metalness: 0.0 }),
      );
      colA.name = 'probe_col_organic_grow';
      colA.userData.attachment = 'rest';
      colA.position.set(-0.95, 0.45, 0.0);
      pScene.add(colA);

      const colB = new THREE.Mesh(
        new THREE.BoxGeometry(0.36, 1.2, 0.36),
        new MeshStandardNodeMaterial({ color: '#b8bcc2', roughness: 0.64, metalness: 0.05 }),
      );
      colB.name = 'probe_col_weathered_rest';
      colB.userData.attachment = 'rest';
      colB.position.set(0.0, 0.45, 0.0);
      pScene.add(colB);

      const colC = new THREE.Mesh(
        new THREE.BoxGeometry(0.36, 1.2, 0.36),
        new MeshStandardNodeMaterial({ color: '#cdd4dc', roughness: 0.18, metalness: 0.92 }),
      );
      colC.name = 'probe_col_clean_gasket';
      colC.userData.attachment = 'rest';
      colC.position.set(0.95, 0.45, 0.0);
      pScene.add(colC);

      const satProp = new THREE.Mesh(
        new THREE.BoxGeometry(0.42, 0.48, 0.42),
        new MeshStandardNodeMaterial({ color: '#1488ff', roughness: 0.4, metalness: 0.0 }),
      );
      satProp.name = 'probe_cyan_prop';
      satProp.userData.attachment = 'rest';
      satProp.position.set(-0.95, 0.35, 0.65);
      pScene.add(satProp);

      const sun = new THREE.DirectionalLight('#fff2da', 2.8);
      sun.position.set(4, 6, 5);
      pScene.add(sun);
      pScene.add(new THREE.HemisphereLight('#9dc3f5', '#4b3b30', 0.75));

      const field = buildWorldCouplingField(pScene);

      // Check baked groundNormalAndBleedField at center (tilted 22 deg -> ny ~ 0.927, nz ~ 0.375)
      const normImg = field.groundNormalAndBleedField.image as { data: Uint8Array; width: number; height: number };
      const cIdx = (Math.floor(normImg.height / 2) * normImg.width + Math.floor(normImg.width / 2)) * 4;
      const gnx = (normImg.data[cIdx] / 255) * 2 - 1;
      const gny = (normImg.data[cIdx + 1] / 255) * 2 - 1;
      const gnz = (normImg.data[cIdx + 2] / 255) * 2 - 1;
      let maxBleedA = 0;
      for (let i = 3; i < normImg.data.length; i += 4) {
        if (normImg.data[i] / 255 > maxBleedA) maxBleedA = normImg.data[i] / 255;
      }
      metrics.probe1GroundNy = Number(gny.toFixed(3));
      metrics.probe1GroundNz = Number(gnz.toFixed(3));
      metrics.probe1MaxBleedA = Number(maxBleedA.toFixed(3));
      if (gny < 0.85 || Math.abs(gnz) < 0.25) {
        failures.push(\`Probe1: tilted groundNormal not captured (nx=\${gnx.toFixed(3)}, ny=\${gny.toFixed(3)}, nz=\${gnz.toFixed(3)})\`);
      }
      if (maxBleedA < 0.2) {
        failures.push(\`Probe1: prop downward bleed alpha too small (\${maxBleedA.toFixed(3)})\`);
      }

      wireMaterialToWorldCouplingField(colA.material as MeshStandardNodeMaterial, field, 'photoreal', {
        contactMode: 'organic-grow',
        normalBlendHeightMeters: 0.16,
      });
      wireMaterialToWorldCouplingField(colB.material as MeshStandardNodeMaterial, field, 'photoreal', {
        contactMode: 'weathered-rest',
      });
      wireMaterialToWorldCouplingField(colC.material as MeshStandardNodeMaterial, field, 'photoreal', {
        contactMode: 'clean-gasket',
      });

      const ortho = new THREE.OrthographicCamera(-1.6, 1.6, 1.15, -0.25, 0.1, 20);
      ortho.position.set(0, 0, 4.0);
      ortho.lookAt(0, 0, 0);
      ortho.updateMatrixWorld();

      const worldXToPx = (wx: number) => ((wx - -1.6) / 3.2) * rtW;
      const worldYToPx = (wy: number) => ((1.15 - wy) / 1.4) * rtH;
      const pxA = worldXToPx(-0.95);
      const pxB = worldXToPx(0.0);
      const pxC = worldXToPx(0.95);
      const pyRoot = worldYToPx(-0.052);
      const pyLow = worldYToPx(-0.015);
      const pyMid = worldYToPx(0.65);

      // Hide cyan prop so front faces of all 3 columns are cleanly visible
      satProp.visible = false;

      if (captureTrizoneBeauty) {
        const probeSky = createPhysicalSkyPMREM(renderer, {
          preset: 'golden-hour',
          sunAzimuthDeg: 45,
          sunElevationDeg: 28,
          scene: pScene,
          applyBackground: false,
          environmentIntensity: 0.95,
        });
        const beautyCam = new THREE.PerspectiveCamera(36, 480 / 260, 0.1, 30);
        beautyCam.position.set(0.15, 0.72, 3.25);
        beautyCam.lookAt(0, 0.36, 0);
        beautyCam.updateMatrixWorld();
        trizoneWidth = 480;
        trizoneHeight = 260;
        rt.setSize(trizoneWidth, trizoneHeight);
        renderer.toneMapping = THREE.AgXToneMapping;
        renderer.toneMappingExposure = 1.05;
        renderer.outputColorSpace = THREE.SRGBColorSpace;
        renderer.setRenderTarget(rt);
        renderer.clear(true, true, true);
        renderer.render(pScene, beautyCam);
        const bPx = await readProbePixels(renderer, activeBackend, rt, trizoneWidth, trizoneHeight);
        trizoneBeautyRgbaB64 = uint8ToB64(bPx);
        pScene.environment = null;
        probeSky.dispose();
      }

      const cols = [colA, colB, colC];
      const origMats = cols.map((c) => c.material as MeshStandardNodeMaterial);
      const tempMats: THREE.Material[] = [];

      // Diagnostic 1a: WorldNormal pass
      for (let i = 0; i < cols.length; i++) {
        const om = origMats[i];
        const m = new MeshBasicNodeMaterial();
        const nw = om.normalNode
          ? transformNormalByInverseViewMatrix(om.normalNode, cameraViewMatrix).normalize()
          : normalWorld.normalize();
        m.outputNode = vec4(clamp(nw.mul(0.5).add(0.5), 0, 1), 1.0);
        cols[i].material = m;
        tempMats.push(m);
      }
      const normPx = await renderOrthoPass(pScene, ortho, rtW, rtH);
      const colANormRoot = sampleRgba01(normPx, rtW, rtH, pxA, pyRoot)[1] * 2 - 1;
      const colANormMid = sampleRgba01(normPx, rtW, rtH, pxA, pyMid)[1] * 2 - 1;
      const colCNormRoot = sampleRgba01(normPx, rtW, rtH, pxC, pyRoot)[1] * 2 - 1;
      metrics.probe1OrganicRootNy = Number(colANormRoot.toFixed(3));
      metrics.probe1OrganicMidNy = Number(colANormMid.toFixed(3));
      metrics.probe1CleanRootNy = Number(colCNormRoot.toFixed(3));
      if (colANormRoot <= 0.4 || Math.abs(colANormMid) >= 0.15) {
        failures.push(\`Probe1: organic-grow normal fusion failed (rootNy=\${colANormRoot.toFixed(3)}, midNy=\${colANormMid.toFixed(3)})\`);
      }
      if (Math.abs(colCNormRoot) >= 0.08) {
        failures.push(\`Probe1: clean-gasket bent normal (rootNy=\${colCNormRoot.toFixed(3)})\`);
      }

      // Diagnostic 1b: Coupled Albedo pass
      for (let i = 0; i < cols.length; i++) {
        const om = origMats[i];
        const m = new MeshBasicNodeMaterial();
        m.outputNode = vec4(clamp(om.colorNode!, 0, 1), 1.0);
        cols[i].material = m;
        tempMats.push(m);
      }
      const albPx = await renderOrthoPass(pScene, ortho, rtW, rtH);
      const aRootRgb = sampleRgba01(albPx, rtW, rtH, pxA, pyRoot);
      const aMidRgb = sampleRgba01(albPx, rtW, rtH, pxA, pyMid);
      const bLowRgb = sampleRgba01(albPx, rtW, rtH, pxB, pyLow);
      const bMidRgb = sampleRgba01(albPx, rtW, rtH, pxB, pyMid);
      metrics.probe1OrganicRootRMinusG = Number((aRootRgb[0] - aRootRgb[1]).toFixed(3));
      metrics.probe1OrganicMidGMinusR = Number((aMidRgb[1] - aMidRgb[0]).toFixed(3));
      metrics.probe1WeatheredWarmShift = Number(((bLowRgb[0] - bLowRgb[2]) - (bMidRgb[0] - bMidRgb[2])).toFixed(3));
      if (aRootRgb[0] - aRootRgb[1] < 0.08 || aMidRgb[1] <= aMidRgb[0]) {
        failures.push(\`Probe1: organic-grow root albedo fusion failed (rootR-G=\${(aRootRgb[0] - aRootRgb[1]).toFixed(3)}, midG-R=\${(aMidRgb[1] - aMidRgb[0]).toFixed(3)})\`);
      }
      if ((bLowRgb[0] - bLowRgb[2]) - (bMidRgb[0] - bMidRgb[2]) < 0.02) {
        failures.push(\`Probe1: weathered-rest ground-matched seam deposit too weak (\${metrics.probe1WeatheredWarmShift})\`);
      }

      // Diagnostic 1c: Roughness pass (clean-gasket metalness protection)
      for (let i = 0; i < cols.length; i++) {
        const om = origMats[i];
        const m = new MeshBasicNodeMaterial();
        m.outputNode = vec4(vec3(clamp(om.roughnessNode!, 0, 1)), 1.0);
        cols[i].material = m;
        tempMats.push(m);
      }
      const roughPx = await renderOrthoPass(pScene, ortho, rtW, rtH);
      const cRoughLow = sampleRgba01(roughPx, rtW, rtH, pxC, pyLow)[0];
      metrics.probe1CleanGasketRough = Number(cRoughLow.toFixed(3));
      if (cRoughLow > 0.30) {
        failures.push(\`Probe1: clean-gasket metalness turned dull (rough=\${cRoughLow.toFixed(3)})\`);
      }

      for (let i = 0; i < cols.length; i++) cols[i].material = origMats[i];
      for (const tm of tempMats) tm.dispose();
      groundMat.dispose();
      for (const om of origMats) om.dispose();
      (satProp.material as THREE.Material).dispose();
      field.dispose();
    }

    // -------------------------------------------------------------------------
    // Probe 2: Two-Body Colored Contact AO + 0cm-Start Bidirectional Bounce
    // -------------------------------------------------------------------------
    {
      // 2a. computeTwoBodyColoredContactAO ramp
      const aoScene = new THREE.Scene();
      const aoQuadMat = new MeshBasicNodeMaterial();
      aoQuadMat.outputNode = vec4(
        computeTwoBodyColoredContactAO(uv().x, vec3(0.75, 0.75, 0.75), vec3(0.88, 0.56, 0.12), 1.0),
        1.0,
      );
      aoScene.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), aoQuadMat));
      const aoCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 10);
      aoCam.position.set(0, 0, 2);
      aoCam.lookAt(0, 0, 0);

      const aoW = 256;
      const aoH = 64;
      const aoPx = await renderOrthoPass(aoScene, aoCam, aoW, aoH);
      const creaseRgb = sampleRgba01(aoPx, aoW, aoH, Math.round(0.32 * aoW), aoH / 2);
      const openRgb = sampleRgba01(aoPx, aoW, aoH, Math.round(0.95 * aoW), aoH / 2);
      const creaseLuma = rgbLuma(creaseRgb);
      const openLuma = rgbLuma(openRgb);
      const creaseChroma = creaseRgb[0] - creaseRgb[2];
      const openChroma = Math.abs(openRgb[0] - openRgb[2]);
      metrics.probe2CreaseLuma = Number(creaseLuma.toFixed(3));
      metrics.probe2CreaseChroma = Number(creaseChroma.toFixed(3));
      if (creaseLuma >= openLuma - 0.12 || creaseLuma <= 0.34) {
        failures.push(\`Probe2: colored contact AO luma out of range (crease=\${creaseLuma.toFixed(3)}, open=\${openLuma.toFixed(3)})\`);
      }
      if (creaseChroma < 0.08 || openChroma > 0.025) {
        failures.push(\`Probe2: colored contact AO not chromatically enriched (creaseR-B=\${creaseChroma.toFixed(3)}, openDiff=\${openChroma.toFixed(3)})\`);
      }
      aoQuadMat.dispose();

      // 2b/2c. 0cm-start monotonic upward bounce + downward prop-to-ground bleed
      const bScene = new THREE.Scene();
      bScene.background = new THREE.Color('#000000');
      const floorMat = new MeshStandardNodeMaterial({ color: '#e8a840', roughness: 0.5, metalness: 0.0 });
      const floorMesh = new THREE.Mesh(new THREE.BoxGeometry(4.0, 0.1, 4.0), floorMat);
      floorMesh.name = 'bounce_probe_floor';
      floorMesh.userData.attachment = 'ground';
      floorMesh.position.set(0, -0.05, 0);
      bScene.add(floorMesh);

      const wallMat = new MeshStandardNodeMaterial({ color: '#e6e6e6', roughness: 0.7, metalness: 0.0 });
      const wallMesh = new THREE.Mesh(new THREE.BoxGeometry(1.6, 1.0, 0.2), wallMat);
      wallMesh.name = 'bounce_probe_wall';
      wallMesh.userData.attachment = 'rest';
      wallMesh.position.set(0, 0.5, -0.35);
      bScene.add(wallMesh);

      const propMat = new MeshStandardNodeMaterial({ color: '#ff3a10', roughness: 0.4, metalness: 0.0 });
      const propMesh = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.6, 0.45), propMat);
      propMesh.name = 'bounce_probe_orange_prop';
      propMesh.userData.attachment = 'rest';
      propMesh.position.set(0, 0.3, 0.55);
      bScene.add(propMesh);

      const bSun = new THREE.DirectionalLight('#ffe4aa', 3.0);
      bSun.position.set(2, 6, 3);
      bScene.add(bSun);

      const bField = buildWorldCouplingField(bScene);

      // Vertical wall bounce test (h = 1.5cm .. 60cm)
      const wallCoupled = applyPhotorealMatterCoupling(bField, {
        color: vec3(0.85, 0.85, 0.85),
        roughness: 0.7,
        metalness: 0.0,
        groundBounceStrength: 1.0,
      });
      const wallDiagMat = new MeshBasicNodeMaterial();
      wallDiagMat.outputNode = vec4(clamp(wallCoupled.diffuseBounceIrradiance, 0, 1), 1.0);
      wallMesh.material = wallDiagMat;
      floorMesh.visible = false;
      propMesh.visible = false;

      const wallCam = new THREE.OrthographicCamera(-0.6, 0.6, 0.85, -0.02, 0.1, 10);
      wallCam.position.set(0, 0, 2);
      wallCam.lookAt(0, 0, 0);
      const wallW = 128;
      const wallH = 174;
      const wallPx = await renderOrthoPass(bScene, wallCam, wallW, wallH);
      const sampleWallH = (hMeters: number) => {
        const py = ((0.85 - hMeters) / 0.87) * wallH;
        return rgbLuma(sampleRgba01(wallPx, wallW, wallH, wallW * 0.5, py));
      };
      const b015 = sampleWallH(0.015);
      const b05 = sampleWallH(0.05);
      const b12 = sampleWallH(0.12);
      const b30 = sampleWallH(0.30);
      const b60 = sampleWallH(0.60);
      metrics.probe2Bounce1_5cm = Number(b015.toFixed(3));
      metrics.probe2Bounce12cm = Number(b12.toFixed(3));
      metrics.probe2Bounce30cm = Number(b30.toFixed(3));
      metrics.probe2Bounce60cm = Number(b60.toFixed(3));
      if (b015 <= 0.04) {
        failures.push(\`Probe2: 0-11cm seam bounce missing at h=1.5cm (\${b015.toFixed(3)})\`);
      }
      if (!(b015 >= b05 - 0.01 && b05 >= b12 - 0.01 && b12 > b30 && b30 > b60)) {
        failures.push(\`Probe2: bounce not monotonic from 0cm (\${b015.toFixed(3)}, \${b05.toFixed(3)}, \${b12.toFixed(3)}, \${b30.toFixed(3)}, \${b60.toFixed(3)})\`);
      }

      // Floor downward prop bleed test
      const floorCoupled = applyPhotorealMatterCoupling(bField, {
        color: vec3(0.75, 0.75, 0.75),
        roughness: 0.7,
        metalness: 0.0,
        groundBounceStrength: 1.0,
      });
      const floorDiagMat = new MeshBasicNodeMaterial();
      floorDiagMat.outputNode = vec4(clamp(floorCoupled.diffuseBounceIrradiance, 0, 1), 1.0);
      floorMesh.material = floorDiagMat;
      floorMesh.visible = true;
      wallMesh.visible = false;

      const topCam = new THREE.OrthographicCamera(-1.2, 1.2, 1.2, -1.2, 0.1, 10);
      topCam.position.set(0, 4, 0);
      topCam.up.set(0, 0, -1);
      topCam.lookAt(0, 0, 0);
      const flW = 160;
      const flH = 160;
      const flPx = await renderOrthoPass(bScene, topCam, flW, flH);
      const pxNear = ((0.0 - -1.2) / 2.4) * flW;
      const pyNear = ((0.855 + 1.2) / 2.4) * flH;
      const pxFar = ((0.95 - -1.2) / 2.4) * flW;
      const pyFar = ((-0.95 + 1.2) / 2.4) * flH;
      const nearBleed = sampleRgba01(flPx, flW, flH, pxNear, pyNear);
      const farBleed = sampleRgba01(flPx, flW, flH, pxFar, pyFar);
      const nearL = rgbLuma(nearBleed);
      const farL = rgbLuma(farBleed);
      const nearWarm = nearBleed[0] - nearBleed[2];
      const farWarm = farBleed[0] - farBleed[2];
      metrics.probe2PropBleedDelta = Number((nearL - farL).toFixed(3));
      metrics.probe2PropWarmDelta = Number((nearWarm - farWarm).toFixed(3));
      if (nearL <= farL + 0.015 || nearWarm <= farWarm + 0.015) {
        failures.push(\`Probe2: downward prop-to-ground bleed missing (dLuma=\${(nearL - farL).toFixed(3)}, dWarm=\${(nearWarm - farWarm).toFixed(3)})\`);
      }

      wallDiagMat.dispose();
      floorDiagMat.dispose();
      floorMat.dispose();
      wallMat.dispose();
      propMat.dispose();
      bField.dispose();
    }

    // -------------------------------------------------------------------------
    // Probe 3: Camera-Invariant refineContactSeams (Opposite Camera Parity)
    // -------------------------------------------------------------------------
    {
      const buildSymScene = () => {
        const sc = new THREE.Scene();
        sc.background = new THREE.Color('#ffffff');
        const mFloor = new MeshBasicNodeMaterial();
        mFloor.outputNode = vec4(vec3(autoContactAoNode()), 1.0);
        const fMesh = new THREE.Mesh(new THREE.BoxGeometry(6, 0.12, 6), mFloor);
        fMesh.name = 'sym_coarse_floor';
        fMesh.userData.attachment = 'ground';
        fMesh.position.set(0, -0.06, 0);
        sc.add(fMesh);

        const mPil = new MeshBasicNodeMaterial();
        mPil.outputNode = vec4(vec3(autoContactAoNode()), 1.0);
        const pMesh = new THREE.Mesh(new THREE.BoxGeometry(0.6, 1.8, 0.6), mPil);
        pMesh.name = 'sym_center_pillar';
        pMesh.userData.attachment = 'rest';
        pMesh.position.set(0, 0.9, 0);
        sc.add(pMesh);
        return { sc, fMesh, pMesh, mFloor, mPil };
      };

      const sA = buildSymScene();
      const sB = buildSymScene();
      const aoStatsA = bakeAutoContactOcclusion(sA.sc, {
        refineContactSeams: true,
        maxSeamEdgeMeters: 0.18,
        seamProximityMeters: 0.25,
      });
      const aoStatsB = bakeAutoContactOcclusion(sB.sc, {
        refineContactSeams: true,
        maxSeamEdgeMeters: 0.18,
        seamProximityMeters: 0.25,
      });

      const floorOccA = sA.fMesh.geometry.getAttribute('aAutoOcc') as THREE.BufferAttribute;
      const floorOccB = sB.fMesh.geometry.getAttribute('aAutoOcc') as THREE.BufferAttribute;
      let fMin = 1;
      let fMax = 0;
      let maxVertexBitDiff = 0;
      for (let i = 0; i < floorOccA.count; i++) {
        const va = floorOccA.getX(i);
        const vb = floorOccB.getX(i);
        if (va < fMin) fMin = va;
        if (va > fMax) fMax = va;
        const diff = Math.abs(va - vb);
        if (diff > maxVertexBitDiff) maxVertexBitDiff = diff;
      }

      metrics.probe3RefinedMeshes = aoStatsA.refinedMeshes;
      metrics.probe3AddedVerts = aoStatsA.addedSeamVertices;
      metrics.probe3FloorMinAo = Number(fMin.toFixed(3));
      metrics.probe3VertexBitDiff = maxVertexBitDiff;

      if (aoStatsA.refinedMeshes < 2 || aoStatsA.addedSeamVertices <= 20) {
        failures.push(\`Probe3: contact seam refinement did not subdivide (refined=\${aoStatsA.refinedMeshes}, added=\${aoStatsA.addedSeamVertices})\`);
      }
      if (fMin >= 0.78 || fMax <= 0.99 || maxVertexBitDiff !== 0 || aoStatsA.addedSeamVertices !== aoStatsB.addedSeamVertices) {
        failures.push(\`Probe3: invalid refined AO bounds or non-deterministic bake (min=\${fMin.toFixed(3)}, max=\${fMax.toFixed(3)}, diff=\${maxVertexBitDiff})\`);
      }

      const cam1 = new THREE.PerspectiveCamera(42, 160 / 120, 0.1, 30);
      cam1.position.set(2.2, 1.4, 2.2);
      cam1.lookAt(0, 0.25, 0);
      cam1.updateMatrixWorld();

      const cam2 = new THREE.PerspectiveCamera(42, 160 / 120, 0.1, 30);
      cam2.position.set(-2.2, 1.4, -2.2);
      cam2.lookAt(0, 0.25, 0);
      cam2.updateMatrixWorld();

      const img1 = await renderOrthoPass(sA.sc, cam1, 160, 120);
      const img2 = await renderOrthoPass(sA.sc, cam2, 160, 120);
      let absSum = 0;
      let occSum1 = 0;
      let occCount1 = 0;
      let occSum2 = 0;
      let occCount2 = 0;
      const pxCount = 160 * 120;
      for (let i = 0; i < pxCount; i++) {
        const o = i * 4;
        const v1 = img1[o] / 255;
        const v2 = img2[o] / 255;
        absSum += Math.abs(v1 - v2);
        if (v1 < 0.95) { occSum1 += v1; occCount1++; }
        if (v2 < 0.95) { occSum2 += v2; occCount2++; }
      }
      const viewMeanDiff = absSum / pxCount;
      const seamMean1 = occCount1 > 0 ? occSum1 / occCount1 : 1;
      const seamMean2 = occCount2 > 0 ? occSum2 / occCount2 : 1;
      metrics.probe3OppositeCamDiff = Number(viewMeanDiff.toFixed(4));
      metrics.probe3SeamMeanDelta = Number(Math.abs(seamMean1 - seamMean2).toFixed(4));
      if (viewMeanDiff >= 0.008 || Math.abs(seamMean1 - seamMean2) >= 0.005 || occCount1 < 50) {
        failures.push(\`Probe3: camera-invariant opposite-view mismatch (diff=\${viewMeanDiff.toFixed(4)}, seamDelta=\${Math.abs(seamMean1 - seamMean2).toFixed(4)}, occPx=\${occCount1})\`);
      }

      sA.mFloor.dispose(); sA.mPil.dispose();
      sB.mFloor.dispose(); sB.mPil.dispose();
    }
  } finally {
    rt.dispose();
    renderer.setRenderTarget(null);
    renderer.toneMapping = prevToneMapping;
    renderer.toneMappingExposure = prevExposure;
    renderer.outputColorSpace = prevColorSpace;
  }

  return {
    pass: failures.length === 0,
    failures,
    metrics,
    trizoneBeautyRgbaB64,
    trizoneWidth,
    trizoneHeight,
  };
}

interface HarnessController {
  ready: boolean;
  error?: string;
  activeBackend: string;
  backingWidth: number;
  backingHeight: number;
  fieldBakeMs: number;
  instanceVarBakeMs: number;
  lutBakeMs: number;
  autoAoMs: number;
  refinedMeshes: number;
  addedSeamVertices: number;
  evaluatedMeshes: number;
  stages: string[];
  configureAndWarmup: (opts: {
    mode: CouplingPostMode;
    coupled: boolean;
    badge?: string;
  }) => Promise<{
    fieldBakeMs: number;
    instanceVarBakeMs: number;
    lutBakeMs: number;
    autoAoMs: number;
    refinedMeshes: number;
    addedSeamVertices: number;
    evaluatedMeshes: number;
    stages: string[];
    backingWidth: number;
    backingHeight: number;
    signRectPx: [number, number, number, number];
    mossRootRectPx: [number, number, number, number];
  }>;
  runWave4A2Probes: (captureTrizoneBeauty: boolean) => Promise<Wave4A2ProbeReport>;
  measureFps: (windows: number, windowMs: number) => Promise<number[]>;
}

async function bootstrap(): Promise<void> {
  const params = new URLSearchParams(window.location.search);
  const forceWebGL = params.get('backend') === 'webgl';
  const dpr = Number(params.get('dpr') || window.devicePixelRatio || 1);

  const renderer = new WebGPURenderer({
    antialias: false,
    forceWebGL,
    powerPreference: 'high-performance',
  });
  renderer.setPixelRatio(dpr);
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.shadowMap.enabled = true;
  renderer.toneMapping = THREE.AgXToneMapping;
  renderer.toneMappingExposure = 1.05;
  renderer.domElement.style.cssText = 'position:fixed;inset:0;width:100vw;height:100vh;display:block;';
  document.body.style.cssText = 'margin:0;overflow:hidden;background:#0a0d12;';
  document.body.appendChild(renderer.domElement);

  await renderer.init();

  const backendObj = renderer.backend as unknown as { isWebGLBackend?: boolean };
  const activeBackend = backendObj.isWebGLBackend === true ? 'WebGL2' : 'WebGPU';

  let currentSlice: BuiltTestSlice | null = null;
  let currentPost: CouplingPostStack | null = null;
  let useCoupledPost = true;
  let isRebuilding = false;
  let animHandle = 0;

  const drawFrame = () => {
    if (!currentSlice || isRebuilding) return;
    currentSlice.camera.aspect = window.innerWidth / Math.max(1, window.innerHeight);
    currentSlice.camera.updateProjectionMatrix();
    if (useCoupledPost && currentPost) {
      currentPost.render();
    } else {
      renderer.render(currentSlice.scene, currentSlice.camera);
    }
  };

  const loop = () => {
    drawFrame();
    animHandle = requestAnimationFrame(loop);
  };
  animHandle = requestAnimationFrame(loop);

  window.addEventListener('resize', () => {
    renderer.setSize(window.innerWidth, window.innerHeight);
  });

  const api: HarnessController = {
    ready: false,
    activeBackend,
    backingWidth: renderer.domElement.width,
    backingHeight: renderer.domElement.height,
    fieldBakeMs: 0,
    instanceVarBakeMs: 0,
    lutBakeMs: 0,
    autoAoMs: 0,
    refinedMeshes: 0,
    addedSeamVertices: 0,
    evaluatedMeshes: 0,
    stages: [],
    async configureAndWarmup({ mode, coupled, badge }) {
      isRebuilding = true;
      if (currentPost) {
        currentPost.dispose();
        currentPost = null;
      }
      if (currentSlice) {
        currentSlice.dispose();
        currentSlice = null;
      }

      const badgeEl = document.getElementById('compare-badge');
      if (badge) {
        makeBadgeOverlay(badge).style.display = 'block';
      } else if (badgeEl) {
        badgeEl.style.display = 'none';
      }

      renderer.setPixelRatio(Number(params.get('dpr') || window.devicePixelRatio || 1));
      renderer.setSize(window.innerWidth, window.innerHeight);
      renderer.toneMappingExposure = mode === 'anime-painterly' ? 1.08 : 1.06;

      currentSlice = buildArchitecturalTestSlice(renderer, mode, coupled);
      useCoupledPost = coupled;

      if (coupled) {
        currentPost = new CouplingPostStack(
          renderer,
          currentSlice.scene,
          currentSlice.camera,
          mode === 'photoreal-coupling'
            ? {
                mode: 'photoreal-coupling',
                ao: { enabled: true, resolutionScale: 0.5, samples: 8, radius: 0.36, strength: 0.54, litOnly: true },
                ssgi: { enabled: true, resolutionScale: 0.35, radius: 3.1, intensity: 1.58, saturationBoost: 1.28 },
                ssr: { enabled: true, resolutionScale: 0.4, maxDistance: 11.5, thickness: 0.45, intensity: 0.92, maxRoughness: 0.68 },
                godrays: { enabled: true, resolutionScale: 0.35, intensity: 0.32, decay: 0.93 },
                bloom: { enabled: true, resolutionScale: 0.35, strength: 0.28, radius: 0.42, threshold: 0.62 },
                lens: {
                  dofEnabled: true,
                  focusDistance: 7.5,
                  focalRange: 10.5,
                  bokehRadiusPx: 2.8,
                  halationEnabled: true,
                  halationStrength: 0.42,
                  halationThreshold: 0.82,
                  halationSpreadPx: 2.6,
                  grainStrength: 0.015,
                },
                grade: {
                  mode: 'weighted',
                  shadowTint: '#2b3954',
                  highlightTint: '#ffd9a6',
                  amount: 0.16,
                  saturation: 1.06,
                  contrast: 1.03,
                },
                vignette: { strength: 0.18, shape: 'widescreen' },
                aa: 'smaa',
              }
            : {
                mode: 'anime-painterly',
                ao: { enabled: true, resolutionScale: 0.5, samples: 8, radius: 0.35, strength: 0.38, litOnly: true },
                kuwahara: { enabled: true, radiusPx: 5.2, anisotropyStrength: 1.48, sharpness: 36.0, textProtection: 0.88 },
                watercolorEdge: { enabled: true, edgeAmplitudePx: 2.5, paperScale: 0.15, pigmentRimStrength: 0.10 },
                lightWrap: { enabled: true, resolutionScale: 0.35, strength: 0.40, threshold: 0.72, wrapSpreadPx: 4.8, tint: '#ffe2aa' },
                bloom: { enabled: true, resolutionScale: 0.35, strength: 0.25, radius: 0.5, threshold: 0.48 },
                grade: {
                  mode: 'weighted',
                  shadowTint: '#365084',
                  highlightTint: '#ffe8b8',
                  amount: 0.18,
                  saturation: 1.14,
                  contrast: 1.04,
                },
                aa: 'smaa',
              },
        );
      }

      isRebuilding = false;
      // First render compiles pipelines & bakes static shadow map once, then warmup 28 steady frames
      drawFrame();
      for (let i = 0; i < 28; i++) {
        await new Promise((r) => requestAnimationFrame(r));
      }

      api.backingWidth = renderer.domElement.width;
      api.backingHeight = renderer.domElement.height;
      api.fieldBakeMs = currentSlice.fieldBakeMs;
      api.instanceVarBakeMs = currentSlice.instanceVarBakeMs;
      api.lutBakeMs = currentSlice.lutBakeMs;
      api.autoAoMs = currentSlice.autoAoMs;
      api.refinedMeshes = currentSlice.refinedMeshes;
      api.addedSeamVertices = currentSlice.addedSeamVertices;
      api.evaluatedMeshes = currentSlice.field.stats.evaluatedMeshes;
      api.stages = currentPost ? [...currentPost.stages] : ['raw-agx-baseline'];

      const projectBox = (min: [number, number, number], max: [number, number, number]): [number, number, number, number] => {
        const pts = [
          [min[0], min[1], min[2]],
          [max[0], min[1], min[2]],
          [min[0], max[1], min[2]],
          [max[0], max[1], min[2]],
          [min[0], min[1], max[2]],
          [max[0], min[1], max[2]],
          [min[0], max[1], max[2]],
          [max[0], max[1], max[2]],
        ];
        const v = new THREE.Vector3();
        let x0 = window.innerWidth, y0 = window.innerHeight, x1 = 0, y1 = 0;
        for (const p of pts) {
          v.set(p[0], p[1], p[2]).project(currentSlice!.camera);
          const sx = (v.x * 0.5 + 0.5) * window.innerWidth;
          const sy = (1 - (v.y * 0.5 + 0.5)) * window.innerHeight;
          if (sx < x0) x0 = sx;
          if (sy < y0) y0 = sy;
          if (sx > x1) x1 = sx;
          if (sy > y1) y1 = sy;
        }
        return [
          Math.max(0, Math.floor(x0)),
          Math.max(0, Math.floor(y0)),
          Math.min(window.innerWidth, Math.ceil(x1)),
          Math.min(window.innerHeight, Math.ceil(y1)),
        ];
      };

      const signRectPx = projectBox([-1.34, 3.13, 0.21], [0.70, 3.71, 0.25]);
      const mossRootRectPx = projectBox([-2.38, 1.15, 2.85], [-1.72, 1.40, 3.45]);

      return {
        fieldBakeMs: api.fieldBakeMs,
        instanceVarBakeMs: api.instanceVarBakeMs,
        lutBakeMs: api.lutBakeMs,
        autoAoMs: api.autoAoMs,
        refinedMeshes: api.refinedMeshes,
        addedSeamVertices: api.addedSeamVertices,
        evaluatedMeshes: api.evaluatedMeshes,
        stages: api.stages,
        backingWidth: api.backingWidth,
        backingHeight: api.backingHeight,
        signRectPx,
        mossRootRectPx,
      };
    },
    async runWave4A2Probes(captureTrizoneBeauty: boolean) {
      isRebuilding = true;
      const res = await runWave4A2Probes(renderer, activeBackend, captureTrizoneBeauty);
      isRebuilding = false;
      return res;
    },
    async measureFps(windows: number, windowMs: number) {
      const samples: number[] = [];
      for (let w = 0; w < windows; w++) {
        const tStart = await new Promise<number>((r) => requestAnimationFrame(r));
        let frames = 0;
        let elapsed = 0;
        while (elapsed < windowMs) {
          const now = await new Promise<number>((r) => requestAnimationFrame(r));
          frames++;
          elapsed = now - tStart;
        }
        samples.push(Math.round((frames * 1000) / Math.max(1, elapsed)));
      }
      return samples;
    },
  };

  void animHandle;
  (window as unknown as { __COUPLING_VERIFY__: HarnessController }).__COUPLING_VERIFY__ = api;
  api.ready = true;
}

bootstrap().catch((err) => {
  console.error(err);
  (window as unknown as { __COUPLING_VERIFY__: { ready: boolean; error: string } }).__COUPLING_VERIFY__ = {
    ready: false,
    error: err instanceof Error ? err.message : String(err),
  };
});
`;
}

async function buildOfflineSingleFileBundle(tempDir: string): Promise<string> {
  const harnessTsPath = path.join(tempDir, 'harness.ts');
  const indexHtmlPath = path.join(tempDir, 'index.html');
  fs.writeFileSync(harnessTsPath, generateHarnessSource(), 'utf8');
  fs.writeFileSync(
    indexHtmlPath,
    `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>Moyu Cross-Boundary Coupling Runtime Verifier</title>
</head>
<body>
  <script type="module" src="./harness.ts"></script>
</body>
</html>
`,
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
        input: indexHtmlPath,
        output: { codeSplitting: false },
      },
    },
  });

  const builtHtml = path.join(outDir, 'index.html');
  if (!fs.existsSync(builtHtml)) {
    throw new Error(`Expected offline bundle not found at ${builtHtml}`);
  }
  return builtHtml;
}

function checkPhotorealFireflyClean(img: DecodedRgba): {
  readonly fireflyCount: number;
  readonly fireflyRate: number;
} {
  const { width, height, rgba } = img;
  const lumaAt = (x: number, y: number): number => {
    const o = (y * width + x) * 4;
    return (0.2126 * rgba[o] + 0.7152 * rgba[o + 1] + 0.0722 * rgba[o + 2]) / 255;
  };
  let fireflyCount = 0;
  const neigh = new Array<number>(8);
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const c = lumaAt(x, y);
      if (c < 0.65) continue;
      neigh[0] = lumaAt(x - 1, y - 1);
      neigh[1] = lumaAt(x, y - 1);
      neigh[2] = lumaAt(x + 1, y - 1);
      neigh[3] = lumaAt(x - 1, y);
      neigh[4] = lumaAt(x + 1, y);
      neigh[5] = lumaAt(x - 1, y + 1);
      neigh[6] = lumaAt(x, y + 1);
      neigh[7] = lumaAt(x + 1, y + 1);
      neigh.sort((a, b) => a - b);
      const med = 0.5 * (neigh[3] + neigh[4]);
      const secondMax = neigh[6];
      if (c - med > 0.38 && c - secondMax > 0.28) {
        fireflyCount++;
      }
    }
  }
  const total = Math.max(1, (width - 2) * (height - 2));
  return { fireflyCount, fireflyRate: fireflyCount / total };
}

function checkAnimeRootAndSignage(
  img: DecodedRgba,
  signRect: [number, number, number, number],
  mossRootRect: [number, number, number, number],
): { readonly signContrast: number; readonly minRootLuma: number } {
  const { width, height, rgba } = img;
  const collectLumas = (rect: [number, number, number, number]): number[] => {
    const x0 = Math.max(0, Math.min(width - 1, rect[0]));
    const y0 = Math.max(0, Math.min(height - 1, rect[1]));
    const x1 = Math.max(x0 + 1, Math.min(width, rect[2]));
    const y1 = Math.max(y0 + 1, Math.min(height, rect[3]));
    const out: number[] = [];
    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        const o = (y * width + x) * 4;
        out.push((0.2126 * rgba[o] + 0.7152 * rgba[o + 1] + 0.0722 * rgba[o + 2]) / 255);
      }
    }
    return out.sort((a, b) => a - b);
  };
  const signL = collectLumas(signRect);
  const p05 = signL.length > 0 ? signL[Math.floor(signL.length * 0.05)] : 0;
  const p95 = signL.length > 0 ? signL[Math.min(signL.length - 1, Math.floor(signL.length * 0.95))] : 0;
  const rootL = collectLumas(mossRootRect);
  const rootP02 = rootL.length > 0 ? rootL[Math.floor(rootL.length * 0.02)] : 0;
  return { signContrast: p95 - p05, minRootLuma: rootP02 };
}

async function runBenchmarkCell(params: {
  browser: Browser;
  htmlPath: string;
  backend: BackendId;
  res: ResolutionSpec;
  mode: CouplingModeId;
  captureLookdevPng?: string;
  runProbes?: boolean;
}): Promise<{ report: BenchRunReport; visualDiff?: number; probePass?: boolean; probeSummary?: string }> {
  const { browser, htmlPath, backend, res, mode, captureLookdevPng, runProbes } = params;
  const context = await browser.newContext({
    viewport: { width: res.width, height: res.height },
    deviceScaleFactor: res.dpr,
  });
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
    if (type === 'error') {
      consoleErrors.push(text);
    } else if (type === 'warning' && SHADER_WARNING_RE.test(text)) {
      shaderWarnings.push(text);
    }
  });
  page.on('pageerror', (err) => {
    pageErrors.push(err instanceof Error ? err.message : String(err));
  });

  try {
    const fileUrl = pathToFileURL(htmlPath);
    if (backend === 'webgl') fileUrl.searchParams.set('backend', 'webgl');
    fileUrl.searchParams.set('dpr', String(res.dpr));

    await page.goto(fileUrl.href, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForFunction(
      () => {
        const h = (window as unknown as { __COUPLING_VERIFY__?: { ready?: boolean; error?: string } })
          .__COUPLING_VERIFY__;
        return Boolean(h && (h.ready === true || h.error));
      },
      undefined,
      { timeout: 45000 },
    );

    const initErr = await page.evaluate(() => {
      const h = (window as unknown as { __COUPLING_VERIFY__?: { error?: string } }).__COUPLING_VERIFY__;
      return h?.error ?? null;
    });
    if (initErr) {
      throw new Error(`Harness initialization failed on ${backend}: ${initErr}`);
    }

    let visualDiff: number | undefined;
    let probePass: boolean | undefined;
    let probeSummary: string | undefined;

    if (captureLookdevPng) {
      const modeTitle =
        mode === 'photoreal-coupling'
          ? 'PHOTOREAL COUPLING v2 (RVT Tri-Zone + Colored AO + Firefly-Clean Post)'
          : 'ANIME PAINTERLY v2 (RVT Root Fusion + Indigo Seam AO + Coherent Kuwahara)';

      await page.evaluate(
        async ({ m, label }) => {
          const h = (window as unknown as { __COUPLING_VERIFY__: { configureAndWarmup: (o: unknown) => Promise<unknown> } })
            .__COUPLING_VERIFY__;
          await h.configureAndWarmup({
            mode: m,
            coupled: false,
            badge: `BEFORE — Uncoupled Raw Baseline (${m === 'photoreal-coupling' ? 'Photoreal' : 'Anime'})`,
          });
          void label;
        },
        { m: mode, label: modeTitle },
      );
      const beforeBuf = await page.screenshot({ type: 'png' });

      await page.evaluate(
        async ({ m, label }) => {
          const h = (window as unknown as { __COUPLING_VERIFY__: { configureAndWarmup: (o: unknown) => Promise<unknown> } })
            .__COUPLING_VERIFY__;
          await h.configureAndWarmup({
            mode: m,
            coupled: true,
            badge: `AFTER — ${label}`,
          });
        },
        { m: mode, label: modeTitle },
      );
      const afterBuf = await page.screenshot({ type: 'png' });

      const beforeImg = decodePngFast(beforeBuf);
      const afterImg = decodePngFast(afterBuf);
      visualDiff = computeMeanAbsRgbDiff(beforeImg, afterImg);
      const strip = stitchSideBySide(beforeImg, afterImg);
      fs.writeFileSync(captureLookdevPng, encodePngRgba(strip));
    }

    // Configure clean HUD-less steady-state benchmark run
    const setupInfo = await page.evaluate(async (m: CouplingModeId) => {
      const h = (
        window as unknown as {
          __COUPLING_VERIFY__: {
            activeBackend: string;
            configureAndWarmup: (o: { mode: CouplingModeId; coupled: boolean }) => Promise<{
              fieldBakeMs: number;
              instanceVarBakeMs: number;
              lutBakeMs: number;
              autoAoMs: number;
              refinedMeshes: number;
              addedSeamVertices: number;
              evaluatedMeshes: number;
              stages: string[];
              backingWidth: number;
              backingHeight: number;
              signRectPx: [number, number, number, number];
              mossRootRectPx: [number, number, number, number];
            }>;
          };
        }
      ).__COUPLING_VERIFY__;
      const resInfo = await h.configureAndWarmup({ mode: m, coupled: true });
      return {
        activeBackend: h.activeBackend,
        ...resInfo,
      };
    }, mode);

    const fpsSamples = await page.evaluate(async () => {
      const h = (
        window as unknown as {
          __COUPLING_VERIFY__: { measureFps: (w: number, ms: number) => Promise<number[]> };
        }
      ).__COUPLING_VERIFY__;
      return h.measureFps(5, 400);
    });

    const steadyFps = median(fpsSamples);
    const expectedBackend = backend === 'webgl' ? 'WebGL2' : 'WebGPU';
    const expectedW = res.width * res.dpr;
    const expectedH = res.height * res.dpr;

    const failures: string[] = [];

    if (res.dpr === 1) {
      const shotBuf = await page.screenshot({ type: 'png' });
      const shotImg = decodePngFast(shotBuf);
      if (mode === 'photoreal-coupling') {
        const ff = checkPhotorealFireflyClean(shotImg);
        if (ff.fireflyRate >= 0.0005 || ff.fireflyCount > 5) {
          failures.push(`photoreal firefly spikes detected: count=${ff.fireflyCount} (rate=${ff.fireflyRate.toFixed(6)})`);
        }
      } else {
        const animeCheck = checkAnimeRootAndSignage(shotImg, setupInfo.signRectPx, setupInfo.mossRootRectPx);
        if (animeCheck.signContrast < 0.4) {
          failures.push(`anime signage contrast degraded (${animeCheck.signContrast.toFixed(3)} < 0.40)`);
        }
        if (animeCheck.minRootLuma < 0.06) {
          failures.push(`anime organic-grow root crushed black (${animeCheck.minRootLuma.toFixed(3)} < 0.06)`);
        }
      }
    }

    if (runProbes) {
      const captureTrizone = backend === 'webgpu';
      const probeRes = await page.evaluate(async (cap: boolean) => {
        const h = (
          window as unknown as {
            __COUPLING_VERIFY__: {
              runWave4A2Probes: (c: boolean) => Promise<{
                pass: boolean;
                failures: string[];
                metrics: Record<string, number | string | boolean>;
                trizoneBeautyRgbaB64?: string;
                trizoneWidth?: number;
                trizoneHeight?: number;
              }>;
            };
          }
        ).__COUPLING_VERIFY__;
        return h.runWave4A2Probes(cap);
      }, captureTrizone);

      probePass = probeRes.pass;
      probeSummary = JSON.stringify(probeRes.metrics);
      if (!probeRes.pass) {
        failures.push(...probeRes.failures);
      }
      if (probeRes.trizoneBeautyRgbaB64 && probeRes.trizoneWidth && probeRes.trizoneHeight) {
        const rawBytes = Uint8Array.from(Buffer.from(probeRes.trizoneBeautyRgbaB64, 'base64'));
        fs.writeFileSync(
          TRIZONE_PROBE_OUT_PNG,
          encodePngRgba({ width: probeRes.trizoneWidth, height: probeRes.trizoneHeight, rgba: rawBytes }),
        );
      }
    }

    if (externalRequests.length > 0) {
      failures.push(`external requests (${externalRequests.length}): ${externalRequests.join(', ')}`);
    }
    if (consoleErrors.length > 0) {
      failures.push(`console errors (${consoleErrors.length}): ${consoleErrors[0]}`);
    }
    if (pageErrors.length > 0) {
      failures.push(`page errors (${pageErrors.length}): ${pageErrors[0]}`);
    }
    if (shaderWarnings.length > 0) {
      failures.push(`shader/WGSL/GLSL warnings (${shaderWarnings.length}): ${shaderWarnings[0]}`);
    }
    if (setupInfo.activeBackend !== expectedBackend) {
      failures.push(`backend mismatch: expected ${expectedBackend}, got ${setupInfo.activeBackend}`);
    }
    if (setupInfo.backingWidth !== expectedW || setupInfo.backingHeight !== expectedH) {
      failures.push(
        `backing canvas mismatch: expected ${expectedW}x${expectedH}, got ${setupInfo.backingWidth}x${setupInfo.backingHeight}`,
      );
    }
    if (setupInfo.fieldBakeMs >= 25) {
      failures.push(`buildWorldCouplingField bake ${setupInfo.fieldBakeMs}ms exceeded 25ms gate`);
    }
    const fpsGate = mode === 'photoreal-coupling' && res.dpr >= 2 ? 65 : 60;
    if (steadyFps < fpsGate) {
      failures.push(`steady FPS ${steadyFps} < ${fpsGate} FPS gate at ${res.label} (${setupInfo.activeBackend})`);
    }
    if (visualDiff !== undefined && visualDiff < 0.02) {
      failures.push(`visual before/after mean |dRGB| (${visualDiff.toFixed(4)}) too small (< 0.02)`);
    }

    return {
      report: {
        mode,
        requestedBackend: backend,
        activeBackend: setupInfo.activeBackend,
        resolution: res.label,
        backingSize: `${setupInfo.backingWidth}x${setupInfo.backingHeight}`,
        fieldBakeMs: setupInfo.fieldBakeMs,
        instanceVarBakeMs: setupInfo.instanceVarBakeMs,
        lutBakeMs: setupInfo.lutBakeMs,
        autoAoMs: setupInfo.autoAoMs,
        refinedMeshes: setupInfo.refinedMeshes,
        addedSeamVertices: setupInfo.addedSeamVertices,
        evaluatedMeshes: setupInfo.evaluatedMeshes,
        steadyFps,
        fpsSamples,
        stages: setupInfo.stages,
        externalRequests,
        consoleErrors,
        pageErrors,
        shaderWarnings,
        pass: failures.length === 0,
        failures,
      },
      visualDiff,
      probePass,
      probeSummary,
    };
  } finally {
    await context.close();
  }
}

async function main(): Promise<void> {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'moyu-coupling-verify-'));
  let browser: Browser | null = null;

  try {
    console.log('[verify-coupling-runtime] Building standalone file:// offline bundle...');
    const htmlPath = await buildOfflineSingleFileBundle(tempDir);

    browser = await chromium.launch({
      args: [
        '--enable-unsafe-webgpu',
        '--use-gl=angle',
        '--use-angle=metal',
        '--disable-gpu-vsync',
        '--disable-frame-rate-limit',
      ],
    });

    const reports: BenchRunReport[] = [];
    const visualDiffs: Record<string, number> = {};

    for (const mode of MODES) {
      for (const backend of BACKENDS) {
        for (const res of RESOLUTIONS) {
          const captureLookdevPng =
            backend === 'webgpu' && res.dpr === 1
              ? mode === 'photoreal-coupling'
                ? PHOTOREAL_OUT_PNG
                : ANIME_OUT_PNG
              : undefined;

          const runProbes = mode === 'photoreal-coupling' && res.dpr === 1;
          const { report, visualDiff, probePass, probeSummary } = await runBenchmarkCell({
            browser,
            htmlPath,
            backend,
            res,
            mode,
            captureLookdevPng,
            runProbes,
          });
          reports.push(report);
          if (visualDiff !== undefined) {
            visualDiffs[mode] = visualDiff;
          }

          const tag = report.pass ? 'PASS' : 'FAIL';
          console.log(
            `  [${tag}] ${report.mode.padEnd(19)} | ${report.activeBackend.padEnd(6)} | ${report.backingSize.padEnd(9)} | FPS=${String(report.steadyFps).padStart(3)} [${report.fpsSamples.join(',')}] | fieldBake=${report.fieldBakeMs.toFixed(2)}ms ao=${report.autoAoMs.toFixed(2)}ms(+${report.addedSeamVertices}v) ivar=${report.instanceVarBakeMs.toFixed(2)}ms (${report.evaluatedMeshes} meshes) | errs=${report.consoleErrors.length + report.pageErrors.length} warns=${report.shaderWarnings.length}`,
          );
          if (probeSummary !== undefined) {
            console.log(`         Wave4A-2 Probes [${probePass ? 'PASS' : 'FAIL'}]: ${probeSummary}`);
          }
          if (!report.pass) {
            for (const f of report.failures) {
              console.error(`         -> ${f}`);
            }
          }
        }
      }
    }

    console.log('\n[verify-coupling-runtime] Visual LookDev Before/After Proofs:');
    console.log(
      `  Photoreal: ${PHOTOREAL_OUT_PNG} (mean |dRGB| = ${(visualDiffs['photoreal-coupling'] ?? 0).toFixed(4)})`,
    );
    console.log(
      `  Anime    : ${ANIME_OUT_PNG} (mean |dRGB| = ${(visualDiffs['anime-painterly'] ?? 0).toFixed(4)})`,
    );
    console.log(`  Tri-Zone : ${TRIZONE_PROBE_OUT_PNG}`);

    const failed = reports.filter((r) => !r.pass);
    if (failed.length > 0) {
      console.error(`\n[verify-coupling-runtime] FAILED (${failed.length}/${reports.length} matrix cells failed).`);
      process.exitCode = 1;
      return;
    }

    console.log(`\n[verify-coupling-runtime] ALL ${reports.length}/${reports.length} DUAL-BACKEND MATRIX GATES PASSED!`);
  } finally {
    if (browser) await browser.close();
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error('[verify-coupling-runtime] Fatal error:', err);
  process.exitCode = 1;
});
