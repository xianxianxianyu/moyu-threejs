/**
 * Browser WebGPU / WebGL2 `Lens v3` & Standalone Showcase Scene Builder for `017-koenji-ruins-anime`.
 *
 * Consumed directly by `scripts/verify-lens.ts` (`buildLensScene(datum, { renderer })`) AND the
 * standalone offline showcase (`showcase.ts`), guaranteeing 100% geometric & optical parity across
 * `Law`, `Lens v3`, and `Showcase`:
 * - `createPhysicalSkyPMREM(renderer, { preset: 'anime-cerulean' })` live HDR sky + cumulus + PMREM IBL
 * - `bakeAutoContactOcclusion(root)` 3D spatial OBB concave contact seams combined with intra-kit AO
 * - `bakeInstanceVariationAttribute(root)` + `buildWorldCouplingField(root)` N-Body cross-object matter history
 * - Scene-geometry-scanned `puddleField` & 4-layer `occluderField` DataTextures (zero hardcoded style-op coords)
 * - `DirtyPlanarReflector` live mirror reflections on rainwater puddles & Beer-Lambert flooded canal
 * - `CouplingPostStack({ mode: 'anime-painterly' })` (4-Sector Structure-Tensor Anisotropic Kuwahara
 *   gouache brushwork + signage protection + watercolor paper edge dissolution + Komorebi light-wrap)
 */
import * as THREE from 'three';
import { uniform } from 'three/tsl';
import type { WebGPURenderer } from 'three/webgpu';
import {
  bakeAutoContactOcclusion,
  bakeInstanceVariationAttribute,
  buildWorldCouplingField,
  CouplingPostStack,
  createPhysicalSkyPMREM,
  DirtyPlanarReflector,
  type AutoContactOcclusionStats,
  type CouplingPostStackOptions,
  type InstanceVariationStats,
  type PhysicalSkyPMREMHandle,
  type WorldCouplingFieldHandle,
} from '@/runtime';
import {
  createKoenjiCanalWaterMaterial,
  createKoenjiCelMaterial,
  createKoenjiPuddleMaterial,
  createKoenjiSunUniforms,
  createKoenjiTrainGlassMaterial,
  sunDirectionFromAzEl,
  type KoenjiOccluderFieldBinding,
  type KoenjiPuddleFieldBinding,
  type KoenjiSunRigUniforms,
} from '@/styles/anime-ghibli/ops/koenjiOvergrownCel';
import { buildLawScene, type KoenjiSemanticMaterialId } from './law-scene';
import { createKoenjiTexturePack, type KoenjiTexturePack } from './signageTextures';

export interface KoenjiDatumLike {
  readonly sun: {
    readonly azimuthDeg: number;
    readonly elevationDeg: number;
  };
  readonly cameras?: {
    readonly hero?: {
      readonly pos: readonly number[];
      readonly target: readonly number[];
      readonly fov: number;
      readonly near?: number;
      readonly far?: number;
    };
  };
}

export interface KoenjiLensBuildOptions {
  /** Active `WebGPURenderer` (passed automatically by `verify-lens.ts` and `showcase.ts`). */
  readonly renderer?: WebGPURenderer;
  /** Optional external `DirtyPlanarReflector` texture (supplied by `showcase.ts` after `StaticMergeProxy`). */
  readonly planarReflectionTex?: THREE.Texture | null;
}

export const KOENJI_COUPLING_POST_OPTIONS: CouplingPostStackOptions = {
  mode: 'anime-painterly',
  enabled: true,
  toggleMode: 'bypass',
  ao: {
    enabled: true,
    resolutionScale: 0.45,
    samples: 6,
    radius: 0.19,
    strength: 1.32,
    thickness: 0.30,
    scale: 1.75,
    litOnly: true,
  },
  kuwahara: {
    enabled: true,
    radiusPx: 2.65,
    anisotropyStrength: 1.44,
    sharpness: 15.8,
    textProtection: 0.98,
  },
  watercolorEdge: {
    enabled: true,
    edgeAmplitudePx: 0.96,
    paperScale: 0.16,
    pigmentRimStrength: 0.36,
  },
  lightWrap: {
    enabled: true,
    resolutionScale: 0.35,
    strength: 0.38,
    threshold: 0.82,
    wrapSpreadPx: 4.5,
    tint: '#ffe2a8',
  },
  bloom: {
    enabled: true,
    resolutionScale: 0.35,
    strength: 0.14,
    radius: 0.40,
    threshold: 0.82,
  },
  grade: {
    mode: 'weighted',
    shadowTint: '#3b6ec6',
    highlightTint: '#ffecb8',
    amount: 0.11,
    shadowBoost: 1.16,
    highlightBoost: 1.14,
    lumaRange: [0.04, 0.84],
    saturation: 1.09,
    contrast: 1.03,
  },
  vignette: {
    shape: 'widescreen',
    inner: 0.64,
    outer: 1.48,
    scale: 1.10,
    strength: 0.06,
  },
  aa: 'smaa',
};

export interface BuiltKoenjiLensScene {
  readonly scene: THREE.Scene;
  readonly root: THREE.Group;
  readonly rigs: KoenjiSunRigUniforms;
  readonly textures: KoenjiTexturePack;
  readonly skyPmrem: PhysicalSkyPMREMHandle | null;
  readonly contactAoStats: AutoContactOcclusionStats;
  readonly instanceVarStats: InstanceVariationStats;
  readonly couplingField: WorldCouplingFieldHandle;
  readonly sunLight: THREE.DirectionalLight;
  readonly toneMappingExposure: number;
  readonly setSunAzimuthDeg: (azimuthDeg: number, elevationDegOverride?: number) => void;
  readonly onRelight: (
    sunAzimuthDeg: number,
    sunElevationDeg: number,
    renderer?: WebGPURenderer,
  ) => void;
  readonly renderBeauty: (
    renderer: WebGPURenderer,
    scene: THREE.Scene,
    camera: THREE.Camera,
  ) => void;
  readonly setMood: (mood: 'day' | 'golden') => void;
  readonly dispose: () => void;
}

function clamp01(v: number): number {
  return v <= 0 ? 0 : v >= 1 ? 1 : v;
}

function smoothstepJs(e0: number, e1: number, x: number): number {
  const t = clamp01((x - e0) / Math.max(1e-6, e1 - e0));
  return t * t * (3 - 2 * t);
}

function valueNoise2D(x: number, z: number): number {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fz = z - iz;
  const ux = fx * fx * (3 - 2 * fx);
  const uz = fz * fz * (3 - 2 * fz);
  const h = (cx: number, cz: number): number => {
    let n = (Math.imul(cx, 374761393) + Math.imul(cz, 668265263)) | 0;
    n = Math.imul(n ^ (n >>> 13), 1274126177);
    return (((n ^ (n >>> 16)) >>> 0) / 4294967295) * 2 - 1;
  };
  const a = h(ix, iz);
  const b = h(ix + 1, iz);
  const c = h(ix, iz + 1);
  const d = h(ix + 1, iz + 1);
  return (a + (b - a) * ux) * (1 - uz) + (c + (d - c) * ux) * uz;
}

function fbm2D(x: number, z: number): number {
  return 0.64 * valueNoise2D(x, z) + 0.36 * valueNoise2D(x * 2.13 + 17.3, z * 2.13 - 9.7);
}

/**
 * Scan actual `platform_deck` & `platform_puddle_*` meshes in `root` to bake the organic puddle
 * shoreline & `28 cm` wet concrete skirt `DataTexture` (`R`=waterCore, `G`=wetSkirt, `B`=meniscus).
 */
function buildKoenjiPuddleField(
  root: THREE.Object3D,
): KoenjiPuddleFieldBinding & { dispose(): void } {
  root.updateMatrixWorld(true);
  const deckObj = root.getObjectByName('platform_deck');
  const deckBox = deckObj
    ? new THREE.Box3().setFromObject(deckObj)
    : new THREE.Box3(new THREE.Vector3(-3.6, 0, -43), new THREE.Vector3(0.9, 1.2, 9));

  const puddleBoxes: Array<{ cx: number; cz: number; hx: number; hz: number; minZ: number }> = [];
  root.traverse((obj) => {
    if (obj instanceof THREE.Mesh && obj.userData?.koenjiMat === 'platform_puddle') {
      const bb = new THREE.Box3().setFromObject(obj);
      puddleBoxes.push({
        cx: 0.5 * (bb.min.x + bb.max.x),
        cz: 0.5 * (bb.min.z + bb.max.z),
        hx: 0.5 * (bb.max.x - bb.min.x) * 0.80,
        hz: 0.5 * (bb.max.z - bb.min.z) * 0.91,
        minZ: bb.min.z,
      });
    }
  });
  puddleBoxes.sort((a, b) => b.cz - a.cz);
  const heroPoolMinZ = puddleBoxes[0]?.minZ ?? -2.0;

  const pad = 0.25;
  const minX = deckBox.min.x - pad;
  const maxX = deckBox.max.x + pad;
  const minZ = deckBox.min.z - pad;
  const maxZ = deckBox.max.z + pad;
  const sizeX = Math.max(0.5, maxX - minX);
  const sizeZ = Math.max(0.5, maxZ - minZ);
  const deckCenterX = 0.5 * (deckBox.min.x + deckBox.max.x);
  const jointSeamX = deckCenterX + 0.28;
  const deckInnerLoX = deckBox.min.x + 1.45;
  const deckInnerHiX = deckBox.max.x - 0.45;

  const W = 160;
  const H = 384;
  const data = new Uint8Array(W * H * 4);

  for (let iz = 0; iz < H; iz++) {
    const wz = minZ + ((iz + 0.5) / H) * sizeZ;
    const seamWave = fbm2D(0.31, wz * 0.62) * 0.055;
    const farOnly = 1 - smoothstepJs(heroPoolMinZ - 3.2, heroPoolMinZ - 1.5, wz);

    for (let ix = 0; ix < W; ix++) {
      const wx = minX + ((ix + 0.5) / W) * sizeX;

      let rawBasin = 10.0;
      for (let k = 0; k < puddleBoxes.length; k++) {
        const pb = puddleBoxes[k];
        const dx = Math.abs(wx - pb.cx) - pb.hx;
        const dz = (Math.abs(wz - pb.cz) - pb.hz) * 0.25;
        const boxD = dx > dz ? dx : dz;
        if (boxD < rawBasin) rawBasin = boxD;
      }

      const warpMacro = fbm2D(wx * 1.35, wz * 0.68) * 0.20;
      const warpFine = valueNoise2D(wx * 3.1, wz * 1.85) * 0.058;
      const seamDist = Math.abs(wx - jointSeamX + seamWave);
      const seamRidge =
        (1 - smoothstepJs(0.028, 0.105, seamDist)) *
        smoothstepJs(-0.24, 0.16, valueNoise2D(1.4, wz * 0.45)) *
        0.155;
      const islandNoise = fbm2D(wx * 1.12 + 4.1, wz * 0.46 - 2.3);
      const dryIsland = smoothstepJs(0.24, 0.43, islandNoise) * 0.21 * farOnly;

      const distM = rawBasin + warpMacro + warpFine + seamRidge + dryIsland;
      const inCenterCorridor =
        smoothstepJs(deckInnerLoX - 0.35, deckInnerLoX, wx) *
        (1 - smoothstepJs(deckInnerHiX, deckInnerHiX + 0.30, wx));

      const waterCore = 1 - smoothstepJs(-0.045, 0.015, distM);
      const wetSkirt = (1 - smoothstepJs(-0.02, 0.28, distM)) * inCenterCorridor;
      const meniscus = 1 - smoothstepJs(0.015, 0.15, distM);

      const o = (iz * W + ix) * 4;
      data[o] = Math.round(clamp01(waterCore) * 255);
      data[o + 1] = Math.round(clamp01(wetSkirt) * 255);
      data[o + 2] = Math.round(clamp01(meniscus) * 255);
      data[o + 3] = 255;
    }
  }

  const tex = new THREE.DataTexture(data, W, H, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.name = 'koenji/puddle-basin-field';
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;
  tex.colorSpace = THREE.NoColorSpace;
  tex.needsUpdate = true;

  return {
    texture: tex,
    minXZ: uniform(new THREE.Vector2(minX, minZ)),
    invSizeXZ: uniform(new THREE.Vector2(1 / sizeX, 1 / sizeZ)),
    dispose() {
      tex.dispose();
    },
  };
}

function blurChannel3x3(src: Uint8Array, N: number, chan: number, stride = 4): void {
  const tmp = new Float32Array(N * N);
  for (let z = 0; z < N; z++) {
    const row = z * N;
    for (let x = 0; x < N; x++) {
      const xm = x > 0 ? x - 1 : 0;
      const xp = x + 1 < N ? x + 1 : N - 1;
      tmp[row + x] =
        0.25 * src[(row + xm) * stride + chan] +
        0.5 * src[(row + x) * stride + chan] +
        0.25 * src[(row + xp) * stride + chan];
    }
  }
  for (let z = 0; z < N; z++) {
    const zm = (z > 0 ? z - 1 : 0) * N;
    const zc = z * N;
    const zp = (z + 1 < N ? z + 1 : N - 1) * N;
    for (let x = 0; x < N; x++) {
      const val = 0.25 * tmp[zm + x] + 0.5 * tmp[zc + x] + 0.25 * tmp[zp + x];
      src[(zc + x) * stride + chan] = Math.round(Math.max(0, Math.min(255, val)));
    }
  }
}

/**
 * Rasterize actual 3D triangles of `root` into a `512x512` 4-layer overhead shadow & mirror-reflection
 * occluder field (`R`=high canopy trusses/trays/roof, `G`=tree & hedge foliage, `B`=mid signs/train/props,
 * `A`=platform/embankment ledges). Zero hardcoded coordinates; 100% live +90° sun azimuth relight!
 */
function buildKoenjiOverheadOccluderField(
  root: THREE.Object3D,
): KoenjiOccluderFieldBinding & { dispose(): void } {
  root.updateMatrixWorld(true);
  const deckObj = root.getObjectByName('platform_deck');
  const deckBox = deckObj
    ? new THREE.Box3().setFromObject(deckObj)
    : new THREE.Box3(new THREE.Vector3(-3.6, 0, -43), new THREE.Vector3(0.9, 1.2, 9));

  const minX = deckBox.min.x - 8.5;
  const maxX = deckBox.max.x + 8.5;
  const minZ = deckBox.min.z - 6.0;
  const maxZ = deckBox.max.z + 6.0;
  const sizeX = Math.max(1.0, maxX - minX);
  const sizeZ = Math.max(1.0, maxZ - minZ);
  const invSizeX = 1 / sizeX;
  const invSizeZ = 1 / sizeZ;

  const N = 512;
  const data = new Uint8Array(N * N * 4);
  const cellX = sizeX / N;
  const cellZ = sizeZ / N;

  let sumY0 = 0;
  let cnt0 = 0;
  let sumY1 = 0;
  let cnt1 = 0;
  let sumY2 = 0;
  let cnt2 = 0;
  let sumY3 = 0;
  let cnt3 = 0;

  const vA = new THREE.Vector3();
  const vB = new THREE.Vector3();
  const vC = new THREE.Vector3();

  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh) || !obj.visible) return;
    const matTag = obj.userData?.koenjiMat as KoenjiSemanticMaterialId | undefined;
    if (
      obj.userData?.skipCouplingField === true ||
      obj.name.startsWith('horizon_ground') ||
      obj.name === 'track_ballast_bed' ||
      matTag === 'tokyo_building_kit_compound' ||
      matTag === 'tokyo_building_warm' ||
      matTag === 'tokyo_building_cool' ||
      matTag === 'overpass_kit_compound' ||
      matTag === 'distant_haze_structure' ||
      matTag === 'skyline_ring_haze'
    ) {
      return;
    }
    const att = obj.userData?.attachment as string | undefined;
    if (att === 'water-plane') return;

    const geom = obj.geometry;
    const pos = geom.getAttribute('position');
    if (!pos) return;
    const idx = geom.getIndex();
    const triCount = Math.floor((idx ? idx.count : pos.count) / 3);
    const isFoliage = att === 'foliage-card' || obj.userData?.koenjiMat === 'vine_woody_kit_compound';
    const mw = obj.matrixWorld;

    for (let t = 0; t < triCount; t++) {
      const i0 = idx ? idx.getX(t * 3) : t * 3;
      const i1 = idx ? idx.getX(t * 3 + 1) : t * 3 + 1;
      const i2 = idx ? idx.getX(t * 3 + 2) : t * 3 + 2;

      vA.fromBufferAttribute(pos, i0).applyMatrix4(mw);
      vB.fromBufferAttribute(pos, i1).applyMatrix4(mw);
      vC.fromBufferAttribute(pos, i2).applyMatrix4(mw);

      const cy = (vA.y + vB.y + vC.y) / 3;
      let chan = -1;
      let stampVal = 245;
      let trackLedgeY = false;

      const isHangingSign =
        obj.userData?.koenjiMat === 'sign_hanging_kit_compound' ||
        obj.name.startsWith('sign_hanger_clamp_');
      const isTrainBody = obj.userData?.koenjiMat === 'e233_carbody_compound';

      if (isTrainBody) {
        // E233 roof/HVAC/pantograph footprint projects onto Y < 0.85m left_track_water & sleepers without self-shadowing carbody!
        if (cy >= 3.25) {
          chan = 3;
        }
      } else if (isFoliage) {
        if (cy >= 1.55) {
          chan = 1;
          stampVal = 235;
        }
      } else if (cy >= 3.85) {
        chan = 0;
      } else if (isHangingSign) {
        // Elevated hanging station signs cast onto platform/pillars below without grounded props self-shadowing!
        chan = 2;
      } else if (cy >= 0.45 && cy < 1.35) {
        // Horizontal platform / embankment ledges
        const ux = vB.x - vA.x;
        const uz = vB.z - vA.z;
        const vx = vC.x - vA.x;
        const vz = vC.z - vA.z;
        if (Math.abs(ux * vz - uz * vx) > 1e-5) {
          chan = 3;
          trackLedgeY = true;
        }
      }

      if (chan < 0) continue;

      const tMinX = Math.min(vA.x, vB.x, vC.x);
      const tMaxX = Math.max(vA.x, vB.x, vC.x);
      const tMinZ = Math.min(vA.z, vB.z, vC.z);
      const tMaxZ = Math.max(vA.z, vB.z, vC.z);
      if (tMaxX < minX || tMinX > maxX || tMaxZ < minZ || tMinZ > maxZ) continue;

      if (chan === 0) {
        sumY0 += cy;
        cnt0++;
      } else if (chan === 1) {
        sumY1 += cy;
        cnt1++;
      } else if (chan === 2) {
        sumY2 += cy;
        cnt2++;
      } else if (trackLedgeY) {
        sumY3 += cy;
        cnt3++;
      }

      const ix0 = Math.max(0, Math.floor((tMinX - minX) * invSizeX * N));
      const ix1 = Math.min(N - 1, Math.floor((tMaxX - minX) * invSizeX * N));
      const iz0 = Math.max(0, Math.floor((tMinZ - minZ) * invSizeZ * N));
      const iz1 = Math.min(N - 1, Math.floor((tMaxZ - minZ) * invSizeZ * N));

      if (ix0 === ix1 && iz0 === iz1) {
        const o = (iz0 * N + ix0) * 4 + chan;
        if (stampVal > data[o]) data[o] = stampVal;
        continue;
      }

      const x0 = vA.x;
      const z0 = vA.z;
      const x1 = vB.x;
      const z1 = vB.z;
      const x2 = vC.x;
      const z2 = vC.z;
      const area2 = (x1 - x0) * (z2 - z0) - (x2 - x0) * (z1 - z0);
      const padTol = 0.16 * Math.max(cellX, cellZ);

      if (Math.abs(area2) < 1e-6) {
        if (Math.min(tMaxX - tMinX, tMaxZ - tMinZ) <= cellX * 1.1) {
          for (let iz = iz0; iz <= iz1; iz++) {
            const row = iz * N;
            for (let ix = ix0; ix <= ix1; ix++) {
              const o = (row + ix) * 4 + chan;
              if (stampVal > data[o]) data[o] = stampVal;
            }
          }
        }
        continue;
      }

      const sign = area2 > 0 ? 1 : -1;
      const e0Len = Math.hypot(x1 - x0, z1 - z0) * padTol;
      const e1Len = Math.hypot(x2 - x1, z2 - z1) * padTol;
      const e2Len = Math.hypot(x0 - x2, z0 - z2) * padTol;

      for (let iz = iz0; iz <= iz1; iz++) {
        const pz = minZ + (iz + 0.5) * cellZ;
        const row = iz * N;
        for (let ix = ix0; ix <= ix1; ix++) {
          const px = minX + (ix + 0.5) * cellX;
          const w0 = ((x1 - x0) * (pz - z0) - (z1 - z0) * (px - x0)) * sign;
          if (w0 < -e0Len) continue;
          const w1 = ((x2 - x1) * (pz - z1) - (z2 - z1) * (px - x1)) * sign;
          if (w1 < -e1Len) continue;
          const w2 = ((x0 - x2) * (pz - z2) - (z0 - z2) * (px - x2)) * sign;
          if (w2 < -e2Len) continue;

          const o = (row + ix) * 4 + chan;
          if (stampVal > data[o]) data[o] = stampVal;
        }
      }
    }
  });

  blurChannel3x3(data, N, 1);
  blurChannel3x3(data, N, 2);
  blurChannel3x3(data, N, 3);

  const h0 = cnt0 > 0 ? sumY0 / cnt0 : 4.48;
  const h1 = cnt1 > 0 ? Math.max(3.6, sumY1 / cnt1) : 4.65;
  const h2 = cnt2 > 0 ? sumY2 / cnt2 : 3.45;
  const h3 = cnt3 > 0 ? sumY3 / cnt3 : 1.08;

  const tex = new THREE.DataTexture(data, N, N, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.name = 'koenji/overhead-occluder-field';
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;
  tex.colorSpace = THREE.NoColorSpace;
  tex.needsUpdate = true;

  return {
    texture: tex,
    minXZ: uniform(new THREE.Vector2(minX, minZ)),
    invSizeXZ: uniform(new THREE.Vector2(invSizeX, invSizeZ)),
    layerHeights: uniform(new THREE.Vector4(h0, h1, h2, h3)),
    dispose() {
      tex.dispose();
    },
  };
}

/**
 * Guarantee uniform vertex attribute schema (`aAutoOcc`, `aPartColor`, `aTexWeight`, `aInstanceVar`)
 * across 100% of scene meshes while folding pre-baked intra-kit occlusion (`aIntraOcc`) into world `aAutoOcc`.
 */
function finalizeKoenjiVertexAttributes(root: THREE.Object3D): void {
  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    const geom = obj.geometry;
    const pos = geom.getAttribute('position');
    if (!pos) return;
    const vCount = pos.count;

    let autoAttr = geom.getAttribute('aAutoOcc') as THREE.BufferAttribute | undefined;
    if (!autoAttr || autoAttr.count !== vCount) {
      const arr = new Float32Array(vCount);
      arr.fill(1.0);
      autoAttr = new THREE.BufferAttribute(arr, 1);
      geom.setAttribute('aAutoOcc', autoAttr);
    }

    const intraAttr = geom.getAttribute('aIntraOcc') as THREE.BufferAttribute | undefined;
    if (intraAttr && intraAttr.count === vCount) {
      const autoArr = autoAttr.array as Float32Array;
      for (let i = 0; i < vCount; i++) {
        const intra = intraAttr.getX(i);
        autoArr[i] = Math.min(autoArr[i], autoArr[i] * (0.28 + 0.72 * intra));
      }
      autoAttr.needsUpdate = true;
    }

    const partAttr = geom.getAttribute('aPartColor');
    if (!partAttr || partAttr.count !== vCount) {
      const arr = new Float32Array(vCount * 3);
      arr.fill(1.0);
      geom.setAttribute('aPartColor', new THREE.BufferAttribute(arr, 3));
    }

    const texWAttr = geom.getAttribute('aTexWeight');
    if (!texWAttr || texWAttr.count !== vCount) {
      const arr = new Float32Array(vCount);
      arr.fill(1.0);
      geom.setAttribute('aTexWeight', new THREE.BufferAttribute(arr, 1));
    }

    const instAttr = geom.getAttribute('aInstanceVar');
    if (!instAttr || instAttr.count !== vCount) {
      const arr = new Float32Array(vCount * 4);
      for (let i = 0; i < vCount; i++) {
        arr[i * 4] = 0.5;
      }
      geom.setAttribute('aInstanceVar', new THREE.BufferAttribute(arr, 4));
    }
  });
}

export async function buildLensScene(
  datum: KoenjiDatumLike,
  opts: KoenjiLensBuildOptions = {},
): Promise<BuiltKoenjiLensScene> {
  const rigs = createKoenjiSunUniforms(datum.sun.azimuthDeg, datum.sun.elevationDeg);
  const textures = createKoenjiTexturePack();

  const scene = new THREE.Scene();

  let skyPmrem: PhysicalSkyPMREMHandle | null = null;
  if (opts.renderer) {
    skyPmrem = createPhysicalSkyPMREM(opts.renderer, {
      preset: 'anime-cerulean',
      scene,
      sunAzimuthDeg: datum.sun.azimuthDeg,
      sunElevationDeg: datum.sun.elevationDeg,
      width: 1024,
      environmentIntensity: 1.05,
      backgroundIntensity: 1.0,
      applyBackground: true,
    });
  } else {
    scene.background = textures.skyDayEquirectTex;
    scene.environment = textures.skyDayEquirectTex;
    scene.environmentIntensity = 0.95;
  }

  const root = await buildLawScene();
  scene.add(root);

  let internalReflector: DirtyPlanarReflector | null = null;
  let internalMirrorCam: THREE.PerspectiveCamera | null = null;
  if (!opts.planarReflectionTex && opts.renderer) {
    const heroSpec = datum.cameras?.hero;
    internalMirrorCam = new THREE.PerspectiveCamera(
      heroSpec?.fov ?? 45,
      16 / 9,
      heroSpec?.near ?? 0.2,
      heroSpec?.far ?? 220,
    );
    if (heroSpec) {
      internalMirrorCam.position.set(heroSpec.pos[0], heroSpec.pos[1], heroSpec.pos[2]);
      internalMirrorCam.lookAt(heroSpec.target[0], heroSpec.target[1], heroSpec.target[2]);
      internalMirrorCam.updateMatrixWorld(true);
    }
    internalReflector = new DirtyPlanarReflector(internalMirrorCam, {
      planeY: 1.104,
      resolutionScale: 0.5,
      dirtyCache: true,
      idleRefreshFrames: 0,
      motionStride: 1,
    });
  }
  const activePlanarTex = opts.planarReflectionTex ?? internalReflector?.texture ?? null;

  // 1. Bake camera-invariant spatial OBB 3D concave Contact AO w/ 3D seam refinement on Ring 1
  const contactAoStats = bakeAutoContactOcclusion(root, {
    radius: 0.15,
    seamRadius: 0.048,
    minOcclusion: 0.14,
    junctionStrength: 0.88,
    embedTolerance: 0.105,
    refineContactSeams: true,
    maxSeamEdgeMeters: 0.14,
    seamProximityMeters: 0.24,
    writeAOcc: false,
    writeVertexColor: false,
    wireMaterialAoNode: false,
    cloneSharedGeometries: true,
  });

  // 2. Bake deterministic per-instance anti-clone variation (`aInstanceVar`) across all modular meshes
  const instanceVarStats = bakeInstanceVariationAttribute(root, {
    cloneSharedGeometries: true,
  });

  // 3. Bake N-Body `WorldCouplingField v2` across the Ring 1 station corridor (384x384 -> ~15cm cells!)
  const couplingField = buildWorldCouplingField(root, {
    resolution: 384,
    sunColor: 0xfff2d6,
    sunIntensity: 1.18,
    bakeInstanceVariation: false,
    shouldSkipMesh: (m) => m.userData?.skipCouplingField === true,
  });

  // 4. Bake scene-geometry-driven puddle wet-skirt & 4-layer overhead shadow/reflection occluder DataTextures
  const puddleField = buildKoenjiPuddleField(root);
  const occluderField = buildKoenjiOverheadOccluderField(root);

  const sharedCoupling = {
    couplingField,
    puddleField,
    occluderField,
    rigs,
  } as const;

  const matTable: Record<KoenjiSemanticMaterialId, THREE.Material> = {
    ballast_bed: createKoenjiCelMaterial({
      name: 'cel_koenji_ballast_bed',
      baseHex: 0x3b5652,
      secondaryHex: 0x2c4442,
      washAmount: 0.16,
      gouacheBrushStrength: 0.16,
      roughness: 0.76,
      ...sharedCoupling,
    }),
    platform_concrete: createKoenjiCelMaterial({
      name: 'cel_koenji_platform_concrete',
      baseHex: 0x9aa298,
      map: textures.platformDeckTex,
      mapMode: 'replace',
      mapMix: 0.88,
      washAmount: 0.10,
      gouacheBrushStrength: 0.25,
      enableWetSkirt: true,
      roughness: 0.68,
      ...sharedCoupling,
    }),
    platform_curb_mossy: createKoenjiCelMaterial({
      name: 'cel_koenji_platform_curb_mossy',
      baseHex: 0x5c9c3c,
      secondaryHex: 0x82c448,
      verticalGradientY: [0.85, 1.25],
      washAmount: 0.16,
      gouacheBrushStrength: 0.15,
      roughness: 0.72,
      contactAoStrength: 0.65,
      contactMode: 'organic-grow',
      normalBlendHeightMeters: 0.09,
      foliageMode: true,
      isCanopyCrown: false,
      ...sharedCoupling,
    }),
    canal_coping_weathered: createKoenjiCelMaterial({
      name: 'cel_koenji_canal_coping_weathered',
      baseHex: 0x628a46,
      secondaryHex: 0x86ba4c,
      verticalGradientY: [0.85, 1.25],
      washAmount: 0.16,
      gouacheBrushStrength: 0.18,
      roughness: 0.72,
      contactAoStrength: 0.85,
      contactMode: 'weathered-rest',
      ...sharedCoupling,
    }),
    tactile_yellow: createKoenjiCelMaterial({
      name: 'cel_koenji_tactile_yellow',
      baseHex: 0xc2ba3c,
      secondaryHex: 0x92b43e,
      washAmount: 0.12,
      gouacheBrushStrength: 0.14,
      roughness: 0.64,
      contactAoStrength: 0.72,
      ...sharedCoupling,
    }),
    pillar_kit_compound: createKoenjiCelMaterial({
      name: 'cel_koenji_pillar_kit',
      baseHex: 0xb2b8b0,
      useVertexPartPalette: true,
      map: textures.weatheredConcreteTex,
      mapMode: 'replace',
      mapMix: 0.78,
      washAmount: 0.12,
      gouacheBrushStrength: 0.24,
      roughness: 0.70,
      ...sharedCoupling,
    }),
    pillar_hazard_stripe: createKoenjiCelMaterial({
      name: 'cel_koenji_pillar_hazard_stripe',
      baseHex: 0xf0ede6,
      map: textures.hazardStripeTex,
      mapMode: 'replace',
      mapMix: 0.92,
      gouacheBrushStrength: 0.20,
      roughness: 0.64,
      ...sharedCoupling,
    }),
    sign_pillar_vertical: createKoenjiCelMaterial({
      name: 'cel_koenji_sign_pillar_vertical',
      baseHex: 0xc8c4b8,
      map: textures.verticalPillarSignTex,
      mapMode: 'replace',
      mapMix: 0.90,
      gouacheBrushStrength: 0.38,
      roughness: 0.56,
      contactAoStrength: 0.98,
      enableHighlightBand: false,
      contactMode: 'clean-gasket',
      isSignage: true,
      ...sharedCoupling,
    }),
    sign_hanging_kit_compound: createKoenjiCelMaterial({
      name: 'cel_koenji_sign_hanging_kit',
      baseHex: 0xd4d0c4,
      useVertexPartPalette: true,
      map: textures.hangingSignTex,
      mapMode: 'replace',
      mapMix: 0.90,
      gouacheBrushStrength: 0.34,
      horizontalBrushFlow: true,
      roughness: 0.54,
      contactMode: 'clean-gasket',
      isSignage: true,
      receiveCastCelShadow: true,
      ...sharedCoupling,
    }),
    truss_kit_compound: createKoenjiCelMaterial({
      name: 'cel_koenji_truss_kit',
      baseHex: 0x6e7e8a,
      useVertexPartPalette: true,
      washAmount: 0.14,
      gouacheBrushStrength: 0.29,
      horizontalBrushFlow: true,
      roughness: 0.58,
      contactAoStrength: 0.92,
      terminatorThreshold: -0.40,
      enableHighlightBand: false,
      receiveCastCelShadow: false,
      ...sharedCoupling,
    }),
    cable_tray_kit_compound: createKoenjiCelMaterial({
      name: 'cel_koenji_cable_tray_kit',
      baseHex: 0x5a6a76,
      useVertexPartPalette: true,
      washAmount: 0.12,
      gouacheBrushStrength: 0.22,
      roughness: 0.60,
      receiveCastCelShadow: false,
      ...sharedCoupling,
    }),
    rail_steel_rusted: createKoenjiCelMaterial({
      name: 'cel_koenji_rail_steel_rusted',
      baseHex: 0xb06e4a,
      secondaryHex: 0x844e34,
      washAmount: 0.14,
      gouacheBrushStrength: 0.14,
      roughness: 0.38,
      metalness: 0.94,
      contactMode: 'clean-gasket',
      ...sharedCoupling,
    }),
    sleeper_concrete: createKoenjiCelMaterial({
      name: 'cel_koenji_sleeper_concrete',
      baseHex: 0x38544c,
      secondaryHex: 0x2c443c,
      washAmount: 0.16,
      gouacheBrushStrength: 0.15,
      roughness: 0.74,
      ...sharedCoupling,
    }),
    track_balise_yellow: createKoenjiCelMaterial({
      name: 'cel_koenji_track_balise',
      baseHex: 0xd4b236,
      secondaryHex: 0x9aa63e,
      washAmount: 0.14,
      gouacheBrushStrength: 0.14,
      roughness: 0.58,
      ...sharedCoupling,
    }),
    canal_water: createKoenjiCanalWaterMaterial({
      name: 'cel_koenji_canal_water',
      rigs,
      planarReflectionTex: activePlanarTex,
      couplingField,
      occluderField,
    }),
    platform_puddle: createKoenjiPuddleMaterial({
      name: 'cel_koenji_platform_puddle',
      rigs,
      planarReflectionTex: activePlanarTex,
      puddleField,
      occluderField,
    }),
    recycle_bin_kit_compound: createKoenjiCelMaterial({
      name: 'cel_koenji_recycle_bin_kit',
      baseHex: 0x768072,
      useVertexPartPalette: true,
      map: textures.recycleLabelTex,
      mapMode: 'replace',
      mapMix: 0.84,
      secondaryHex: 0x62824c,
      verticalGradientY: [1.10, 2.10],
      washAmount: 0.14,
      gouacheBrushStrength: 0.24,
      roughness: 0.66,
      ...sharedCoupling,
    }),
    vending_kit_compound: createKoenjiCelMaterial({
      name: 'cel_koenji_vending_kit',
      baseHex: 0xbac0b6,
      useVertexPartPalette: true,
      map: textures.vendingRuinedTex,
      mapMode: 'replace',
      mapMix: 0.85,
      washAmount: 0.10,
      gouacheBrushStrength: 0.24,
      roughness: 0.60,
      contactAoStrength: 0.85,
      terminatorThreshold: -0.48,
      ...sharedCoupling,
    }),
    fractured_slabs_kit_compound: createKoenjiCelMaterial({
      name: 'cel_koenji_fractured_slabs_kit',
      baseHex: 0x8e968c,
      useVertexPartPalette: true,
      washAmount: 0.14,
      gouacheBrushStrength: 0.24,
      roughness: 0.70,
      contactMode: 'organic-grow',
      normalBlendHeightMeters: 0.14,
      ...sharedCoupling,
    }),
    screen_door_kit_compound: createKoenjiCelMaterial({
      name: 'cel_koenji_screen_door_kit',
      baseHex: 0xa6aea2,
      useVertexPartPalette: true,
      secondaryHex: 0x6a8656,
      verticalGradientY: [1.10, 1.65],
      washAmount: 0.12,
      gouacheBrushStrength: 0.15,
      roughness: 0.60,
      contactMode: 'clean-gasket',
      ...sharedCoupling,
    }),
    bench_kit_compound: createKoenjiCelMaterial({
      name: 'cel_koenji_bench_kit',
      baseHex: 0x7c5c42,
      useVertexPartPalette: true,
      washAmount: 0.12,
      gouacheBrushStrength: 0.15,
      horizontalBrushFlow: true,
      roughness: 0.68,
      ...sharedCoupling,
    }),
    catenary_mast_kit_compound: createKoenjiCelMaterial({
      name: 'cel_koenji_catenary_mast_kit',
      baseHex: 0x6a7a86,
      useVertexPartPalette: true,
      washAmount: 0.10,
      gouacheBrushStrength: 0.14,
      roughness: 0.58,
      receiveCastCelShadow: false,
      ...sharedCoupling,
    }),
    e233_running_gear_compound: createKoenjiCelMaterial({
      name: 'cel_koenji_e233_gear',
      baseHex: 0x3a4046,
      useVertexPartPalette: true,
      washAmount: 0.12,
      gouacheBrushStrength: 0.14,
      roughness: 0.68,
      contactMode: 'clean-gasket',
      ...sharedCoupling,
    }),
    e233_carbody_compound: createKoenjiCelMaterial({
      name: 'cel_koenji_e233_carbody',
      baseHex: 0x9ea69c,
      useVertexPartPalette: true,
      map: textures.trainWeatheredTex,
      mapMode: 'replace',
      mapMix: 0.85,
      washAmount: 0.12,
      gouacheBrushStrength: 0.25,
      horizontalBrushFlow: true,
      roughness: 0.60,
      contactAoStrength: 1.0,
      contactMode: 'clean-gasket',
      ...sharedCoupling,
    }),
    e233_glass_transmissive: createKoenjiTrainGlassMaterial({
      name: 'cel_koenji_e233_glass',
      rigs,
      couplingField,
      occluderField,
    }),
    tree_bark_kit_compound: createKoenjiCelMaterial({
      name: 'cel_koenji_tree_bark_kit',
      baseHex: 0x665240,
      useVertexPartPalette: true,
      secondaryHex: 0x526444,
      verticalGradientY: [0.9, 5.2],
      washAmount: 0.16,
      gouacheBrushStrength: 0.24,
      roughness: 0.76,
      contactMode: 'organic-grow',
      normalBlendHeightMeters: 0.18,
      ...sharedCoupling,
    }),
    vine_woody_kit_compound: createKoenjiCelMaterial({
      name: 'cel_koenji_vine_woody_kit',
      baseHex: 0x6c8658,
      useVertexPartPalette: true,
      washAmount: 0.14,
      gouacheBrushStrength: 0.15,
      roughness: 0.72,
      contactAoStrength: 0.35,
      contactMode: 'organic-grow',
      normalBlendHeightMeters: 0.16,
      ...sharedCoupling,
    }),
    foliage_sprig_canopy_sun: createKoenjiCelMaterial({
      name: 'cel_koenji_sprig_canopy_sun',
      baseHex: 0x3ea834,
      secondaryHex: 0xa2ec3c,
      verticalGradientY: [3.8, 6.4],
      map: textures.leafSprigTex,
      mapMode: 'multiply',
      mapMix: 0.34,
      washAmount: 0.14,
      gouacheBrushStrength: 0.11,
      roughness: 0.72,
      contactMode: 'organic-grow',
      foliageMode: true,
      isCanopyCrown: true,
      receiveCastCelShadow: false,
      ...sharedCoupling,
    }),
    foliage_sprig_canopy_deep: createKoenjiCelMaterial({
      name: 'cel_koenji_sprig_canopy_deep',
      baseHex: 0x165e32,
      secondaryHex: 0x5ec038,
      verticalGradientY: [3.0, 6.0],
      map: textures.leafSprigTex,
      mapMode: 'multiply',
      mapMix: 0.36,
      washAmount: 0.15,
      gouacheBrushStrength: 0.11,
      roughness: 0.74,
      contactMode: 'organic-grow',
      foliageMode: true,
      isCanopyCrown: true,
      receiveCastCelShadow: false,
      ...sharedCoupling,
    }),
    foliage_sprig_hedge: createKoenjiCelMaterial({
      name: 'cel_koenji_sprig_hedge',
      baseHex: 0x1a6a34,
      secondaryHex: 0x82da38,
      verticalGradientY: [0.8, 3.4],
      map: textures.leafSprigTex,
      mapMode: 'multiply',
      mapMix: 0.36,
      washAmount: 0.15,
      gouacheBrushStrength: 0.11,
      roughness: 0.74,
      contactMode: 'organic-grow',
      foliageMode: true,
      isCanopyCrown: true,
      receiveCastCelShadow: false,
      ...sharedCoupling,
    }),
    foliage_ivy_vine: createKoenjiCelMaterial({
      name: 'cel_koenji_ivy_vine',
      baseHex: 0x46ac36,
      secondaryHex: 0x9ee63e,
      verticalGradientY: [1.0, 4.0],
      map: textures.ivyLeafTex,
      mapMode: 'multiply',
      mapMix: 0.36,
      washAmount: 0.14,
      gouacheBrushStrength: 0.11,
      roughness: 0.70,
      contactAoStrength: 0.45,
      contactMode: 'organic-grow',
      normalBlendHeightMeters: 0.16,
      foliageMode: true,
      isCanopyCrown: false,
      receiveCastCelShadow: true,
      ...sharedCoupling,
    }),
    foliage_meadow_grass: createKoenjiCelMaterial({
      name: 'cel_koenji_meadow_grass',
      baseHex: 0x3b8434,
      secondaryHex: 0x84cc3a,
      verticalGradientY: [0.0, 0.42],
      map: textures.fernFrondTex,
      mapMode: 'multiply',
      mapMix: 0.32,
      washAmount: 0.14,
      gouacheBrushStrength: 0.12,
      roughness: 0.72,
      contactAoStrength: 0.12,
      contactMode: 'organic-grow',
      normalBlendHeightMeters: 0.22,
      foliageMode: true,
      isCanopyCrown: false,
      receiveCastCelShadow: true,
      ...sharedCoupling,
    }),
    wildflower_white: createKoenjiCelMaterial({
      name: 'cel_koenji_wildflower_white',
      baseHex: 0xe6e4da,
      gouacheBrushStrength: 0.08,
      roughness: 0.58,
      contactAoStrength: 0.0,
      contactMode: 'organic-grow',
      normalBlendHeightMeters: 0.12,
      isCanopyCrown: false,
      ...sharedCoupling,
    }),
    wildflower_yellow: createKoenjiCelMaterial({
      name: 'cel_koenji_wildflower_yellow',
      baseHex: 0xe4c638,
      gouacheBrushStrength: 0.08,
      roughness: 0.58,
      contactAoStrength: 0.0,
      contactMode: 'organic-grow',
      normalBlendHeightMeters: 0.12,
      isCanopyCrown: false,
      ...sharedCoupling,
    }),
    lily_pad_green: createKoenjiCelMaterial({
      name: 'cel_koenji_lily_pads',
      baseHex: 0x54bc46,
      secondaryHex: 0x88d64c,
      washAmount: 0.14,
      gouacheBrushStrength: 0.10,
      roughness: 0.62,
      contactAoStrength: 0.0,
      contactMode: 'organic-grow',
      foliageMode: true,
      isCanopyCrown: false,
      ...sharedCoupling,
    }),
    lotus_bloom_white: createKoenjiCelMaterial({
      name: 'cel_koenji_lotus_white',
      baseHex: 0xebe2e4,
      secondaryHex: 0xe2a8ba,
      washAmount: 0.12,
      gouacheBrushStrength: 0.08,
      roughness: 0.56,
      contactAoStrength: 0.0,
      contactMode: 'organic-grow',
      isCanopyCrown: false,
      ...sharedCoupling,
    }),
    retaining_wall_concrete: createKoenjiCelMaterial({
      name: 'cel_koenji_retaining_wall',
      baseHex: 0x929a90,
      map: textures.weatheredConcreteTex,
      mapMode: 'replace',
      mapMix: 0.78,
      secondaryHex: 0x628254,
      verticalGradientY: [0.15, 1.5],
      washAmount: 0.14,
      gouacheBrushStrength: 0.25,
      roughness: 0.74,
      ...sharedCoupling,
    }),
    tokyo_building_warm: createKoenjiCelMaterial({
      name: 'cel_koenji_tokyo_bldg_warm',
      baseHex: 0xaec6d8,
      map: textures.tokyoBuildingTexA,
      mapMode: 'replace',
      mapMix: 0.86,
      gouacheBrushStrength: 0.24,
      roughness: 0.68,
      enableHighlightBand: true,
      receiveCastCelShadow: false,
      ...sharedCoupling,
    }),
    tokyo_building_cool: createKoenjiCelMaterial({
      name: 'cel_koenji_tokyo_bldg_cool',
      baseHex: 0xa2bed4,
      map: textures.tokyoBuildingTexB,
      mapMode: 'replace',
      mapMix: 0.86,
      gouacheBrushStrength: 0.24,
      roughness: 0.68,
      enableHighlightBand: true,
      receiveCastCelShadow: false,
      ...sharedCoupling,
    }),
    overpass_kit_compound: createKoenjiCelMaterial({
      name: 'cel_koenji_overpass_kit',
      baseHex: 0xa6b2b8,
      useVertexPartPalette: true,
      washAmount: 0.12,
      gouacheBrushStrength: 0.22,
      horizontalBrushFlow: true,
      roughness: 0.64,
      contactMode: 'weathered-rest',
      receiveCastCelShadow: false,
      ...sharedCoupling,
    }),
    tokyo_building_kit_compound: createKoenjiCelMaterial({
      name: 'cel_koenji_tokyo_bldg_kit',
      baseHex: 0xb2bac0,
      useVertexPartPalette: true,
      washAmount: 0.14,
      gouacheBrushStrength: 0.22,
      roughness: 0.66,
      contactMode: 'weathered-rest',
      enableHighlightBand: true,
      receiveCastCelShadow: false,
      ...sharedCoupling,
    }),
    tokyo_urban_ground_skirt: createKoenjiCelMaterial({
      name: 'cel_koenji_urban_ground_skirt',
      baseHex: 0x5d7066,
      secondaryHex: 0x728478,
      washAmount: 0.18,
      gouacheBrushStrength: 0.16,
      roughness: 0.78,
      contactAoStrength: 0.0,
      contactMode: 'weathered-rest',
      receiveCastCelShadow: false,
      ...sharedCoupling,
    }),
    skyline_ring_haze: createKoenjiCelMaterial({
      name: 'cel_koenji_skyline_ring_haze',
      baseHex: 0x9ec0d8,
      secondaryHex: 0xbcd8ec,
      verticalGradientY: [1.0, 24.0],
      gouacheBrushStrength: 0.10,
      roughness: 0.74,
      contactAoStrength: 0.0,
      contactMode: 'weathered-rest',
      receiveCastCelShadow: false,
      ...sharedCoupling,
    }),
    catenary_wire_dark: createKoenjiCelMaterial({
      name: 'cel_koenji_catenary_wire',
      baseHex: 0x1e2630,
      gouacheBrushStrength: 0.08,
      roughness: 0.48,
      terminatorThreshold: 0.92,
      enableHighlightBand: false,
      contactMode: 'clean-gasket',
      receiveCastCelShadow: false,
      ...sharedCoupling,
    }),
    distant_haze_structure: createKoenjiCelMaterial({
      name: 'cel_koenji_distant_haze',
      baseHex: 0xa2c4dc,
      secondaryHex: 0xc2def0,
      verticalGradientY: [1.2, 9.5],
      gouacheBrushStrength: 0.12,
      roughness: 0.72,
      receiveCastCelShadow: false,
      ...sharedCoupling,
    }),
  };

  root.traverse((obj) => {
    if (obj instanceof THREE.Mesh) {
      const matId = obj.userData?.koenjiMat as KoenjiSemanticMaterialId | undefined;
      if (matId && matTable[matId]) {
        obj.material = matTable[matId];
      }
    }
  });

  finalizeKoenjiVertexAttributes(root);

  if (internalReflector) {
    internalReflector.collectReceivers(root);
  }

  const hemi = new THREE.HemisphereLight(0x8ec8ff, 0x2a444e, 0.42);
  const sunLight = new THREE.DirectionalLight(0xfff2d6, 2.85);
  // All 017 materials compute quantized anime cel shadows analytically via 4-layer `occluderField` (0 dead shadow-map passes)
  sunLight.castShadow = false;
  sunLight.target.position.set(-0.8, 1.8, -10.0);
  scene.add(hemi, sunLight.target, sunLight);

  let currentAzimuthDeg = datum.sun.azimuthDeg;
  let currentElevationDeg = datum.sun.elevationDeg;

  const setSunAzimuthDeg = (azimuthDeg: number, elevationDegOverride?: number): void => {
    currentAzimuthDeg = azimuthDeg;
    if (elevationDegOverride !== undefined) currentElevationDeg = elevationDegOverride;
    const dir = sunDirectionFromAzEl(currentAzimuthDeg, currentElevationDeg);
    rigs.sunDir.value.copy(dir);
    sunLight.position.copy(sunLight.target.position).addScaledVector(dir, 38);
    sunLight.updateMatrixWorld(true);
    sunLight.target.updateMatrixWorld(true);
    sunLight.shadow.needsUpdate = true;
  };
  setSunAzimuthDeg(datum.sun.azimuthDeg, datum.sun.elevationDeg);

  const onRelight = (sunAzimuthDeg: number, sunElevationDeg: number): void => {
    setSunAzimuthDeg(sunAzimuthDeg, sunElevationDeg);
    skyPmrem?.updateSun(sunAzimuthDeg, sunElevationDeg);
    internalReflector?.invalidate();
  };

  // Cached per-camera `CouplingPostStack({ mode: 'anime-painterly' })` (`postHook=true`)!
  const postCache = new WeakMap<THREE.Camera, CouplingPostStack>();
  const renderBeauty = (
    renderer: WebGPURenderer,
    targetScene: THREE.Scene,
    camera: THREE.Camera,
  ): void => {
    if (internalReflector && internalMirrorCam) {
      if (camera instanceof THREE.PerspectiveCamera) {
        internalMirrorCam.fov = camera.fov;
        internalMirrorCam.aspect = camera.aspect;
        internalMirrorCam.near = camera.near;
        internalMirrorCam.far = camera.far;
        internalMirrorCam.updateProjectionMatrix();
      }
      internalMirrorCam.position.copy(camera.position);
      internalMirrorCam.quaternion.copy(camera.quaternion);
      internalMirrorCam.scale.copy(camera.scale);
      internalMirrorCam.updateMatrixWorld(true);
      internalReflector.update(renderer, targetScene, internalMirrorCam);
    }
    let stack = postCache.get(camera);
    if (!stack) {
      stack = new CouplingPostStack(renderer, targetScene, camera, KOENJI_COUPLING_POST_OPTIONS);
      postCache.set(camera, stack);
    }
    stack.render();
  };

  const setMood = (mood: 'day' | 'golden'): void => {
    const isGolden = mood === 'golden';
    rigs.moodMix.value = isGolden ? 1 : 0;
    if (skyPmrem) {
      if (isGolden) {
        skyPmrem.setPreset('golden-hour', datum.sun.azimuthDeg + 90, 26);
        setSunAzimuthDeg(datum.sun.azimuthDeg + 90, 26);
      } else {
        skyPmrem.setPreset('anime-cerulean', datum.sun.azimuthDeg, datum.sun.elevationDeg);
        setSunAzimuthDeg(datum.sun.azimuthDeg, datum.sun.elevationDeg);
      }
    } else {
      const skyTex = isGolden ? textures.skyGoldenEquirectTex : textures.skyDayEquirectTex;
      scene.background = skyTex;
      scene.environment = skyTex;
      if (isGolden) setSunAzimuthDeg(datum.sun.azimuthDeg + 90, 26);
      else setSunAzimuthDeg(datum.sun.azimuthDeg, datum.sun.elevationDeg);
    }
    internalReflector?.invalidate();
  };

  const dispose = (): void => {
    skyPmrem?.dispose();
    couplingField.dispose();
    puddleField.dispose();
    occluderField.dispose();
    textures.dispose();
    for (const m of Object.values(matTable)) {
      m.dispose();
    }
  };

  return {
    scene,
    root,
    rigs,
    textures,
    skyPmrem,
    contactAoStats,
    instanceVarStats,
    couplingField,
    sunLight,
    toneMappingExposure: 1.0,
    setSunAzimuthDeg,
    onRelight,
    renderBeauty,
    setMood,
    dispose,
  };
}

export default buildLensScene;
