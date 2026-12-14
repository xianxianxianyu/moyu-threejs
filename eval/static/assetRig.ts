import * as THREE from 'three';
import {
  clamp,
  float,
  mix,
  positionWorld,
  smoothstep,
  vec3,
} from 'three/tsl';
import {
  MeshStandardNodeMaterial,
  PMREMGenerator,
  type Node,
  type WebGPURenderer,
} from 'three/webgpu';
import { createChamferBoxGeometry } from './geometryMath';
import type { Fault, Vec3Tuple } from './types';

export type AssetVerificationTier = 'tier1' | 'tier2';
export type TileAxis = 'x' | 'z';

export interface AssetViewPreset {
  readonly id: string;
  readonly label: string;
  readonly azimuthDeg: number;
  readonly elevationDeg: number;
  readonly fovDeg: number;
  readonly isTilingView?: boolean;
}

export const ASSET_TIER1_VIEWS: readonly AssetViewPreset[] = [
  { id: 'front', label: 'FRONT (0 DEG)', azimuthDeg: 0, elevationDeg: 4, fovDeg: 34 },
  { id: 'right', label: 'RIGHT (+90 DEG)', azimuthDeg: 90, elevationDeg: 4, fovDeg: 34 },
  { id: 'back', label: 'BACK (180 DEG)', azimuthDeg: 180, elevationDeg: 4, fovDeg: 34 },
  { id: 'left', label: 'LEFT (270 DEG)', azimuthDeg: 270, elevationDeg: 4, fovDeg: 34 },
  { id: 'top', label: 'TOP (+90 PITCH)', azimuthDeg: 0, elevationDeg: 89.5, fovDeg: 18 },
  { id: 'bottom', label: 'BOTTOM / PLINTH', azimuthDeg: 18, elevationDeg: -78, fovDeg: 36 },
  { id: 'upper_34', label: 'UPPER-3/4 (+35/+28)', azimuthDeg: 35, elevationDeg: 28, fovDeg: 34 },
  { id: 'lower_34', label: 'LOWER-3/4 (-145/-22)', azimuthDeg: -145, elevationDeg: -22, fovDeg: 34 },
];

export const ASSET_TIER2_VIEWS: readonly AssetViewPreset[] = [
  { id: 'front_34', label: 'FRONT-3/4 (+35/+22)', azimuthDeg: 35, elevationDeg: 22, fovDeg: 34 },
  { id: 'back_34', label: 'BACK-3/4 (-145/+22)', azimuthDeg: -145, elevationDeg: 22, fovDeg: 34 },
  { id: 'top', label: 'TOP (+90 PITCH)', azimuthDeg: 0, elevationDeg: 89.5, fovDeg: 18 },
  {
    id: 'tiling_3bay',
    label: '3-BAY TILING (-P,0,+P)',
    azimuthDeg: 38,
    elevationDeg: 24,
    fovDeg: 38,
    isTilingView: true,
  },
];

export interface AssetViewCapturedBuffers {
  readonly viewId: string;
  readonly label: string;
  readonly width: number;
  readonly height: number;
  readonly near: number;
  readonly far: number;
  readonly objectMaskRgba: Uint8Array;
  readonly albedoRgba: Uint8Array;
  readonly roughMetalRgba: Uint8Array;
  readonly worldNormalRgba: Uint8Array;
  readonly linearDepthRgba: Uint8Array;
  readonly clayRgba: Uint8Array;
  readonly beautyRgba: Uint8Array;
}

export interface AssetSeamCapturedBuffers {
  readonly width: number;
  readonly height: number;
  readonly mmPerPx: number;
  readonly near: number;
  readonly far: number;
  readonly objectIdRgba: Uint8Array;
  readonly linearDepthRgba: Uint8Array;
}

export interface AssetViewMetricsAudit {
  readonly viewId: string;
  readonly label: string;
  readonly foregroundPixels: number;
  readonly clayEdgeEnergy: number;
  readonly clayLumaStd: number;
  readonly depthVarNorm: number;
  readonly dielectricAlbedoLinearMedian: number;
  readonly bakedShadowShare: number;
}

export interface AssetSeamAudit {
  readonly checked: boolean;
  readonly sampledRows: number;
  readonly maxVoidGapMm: number;
  readonly meanVoidGapMm: number;
  readonly medianDepthStepMm: number;
  readonly pass: boolean;
}

export interface AssetViewReport {
  readonly assetId: string;
  readonly tier: AssetVerificationTier;
  readonly backend: 'WebGPU' | 'WebGL2';
  readonly status: 'PASS' | 'FAIL';
  readonly durationMs: number;
  readonly boundingDimsM: Vec3Tuple;
  readonly pitchM: number;
  readonly tileAxis: TileAxis;
  readonly albedoSummary: {
    readonly dielectricPixels: number;
    readonly dielectricLinearMedian: number;
    readonly bakedShadowShare: number;
    readonly maxWarmOrCoolBias: number;
    readonly topVsSideBiasDelta: number;
    readonly pass: boolean;
  };
  readonly seamAudit?: AssetSeamAudit;
  readonly views: readonly AssetViewMetricsAudit[];
  readonly contactSheets?: {
    readonly clay: string;
    readonly material: string;
  };
  readonly faults: readonly Fault[];
}

export interface AssetSelfTestMeta {
  readonly id: string;
  readonly tier: AssetVerificationTier;
  readonly pitchM?: number;
  readonly tileAxis?: TileAxis;
  readonly expectPass: boolean;
  readonly expectedRule?: string;
  readonly expectedOwner?: 'GEOMETRY' | 'MATERIAL' | 'LIGHT';
}

export const ASSET_SELF_TEST_FIXTURES: readonly AssetSelfTestMeta[] = [
  {
    id: 'pos_omnidirectional_station_kiosk',
    tier: 'tier1',
    expectPass: true,
  },
  {
    id: 'pos_modular_bay_seamless',
    tier: 'tier2',
    pitchM: 2.4,
    tileAxis: 'x',
    expectPass: true,
  },
  {
    id: 'neg_blank_backplate_prop',
    tier: 'tier1',
    expectPass: false,
    expectedRule: 'BACK_AND_TOP_DETAIL_PARITY',
    expectedOwner: 'GEOMETRY',
  },
  {
    id: 'neg_flat_featureless_roof',
    tier: 'tier1',
    expectPass: false,
    expectedRule: 'BACK_AND_TOP_DETAIL_PARITY',
    expectedOwner: 'GEOMETRY',
  },
  {
    id: 'neg_baked_albedo_bias',
    tier: 'tier1',
    expectPass: false,
    expectedRule: 'INTRINSIC_D65_ALBEDO_CALIBRATION',
    expectedOwner: 'MATERIAL',
  },
  {
    id: 'neg_gapped_3bay_module',
    tier: 'tier2',
    pitchM: 2.4,
    tileAxis: 'x',
    expectPass: false,
    expectedRule: 'MODULAR_3BAY_SEAM_CONTINUITY',
    expectedOwner: 'GEOMETRY',
  },
];

function srgbByteToLinear(byte: number): number {
  const s = byte / 255;
  return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
}

function srgbLumaByte(r: number, g: number, b: number): number {
  return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
}

function linearLuma(r: number, g: number, b: number): number {
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function quantile(sorted: ArrayLike<number>, q: number): number {
  const n = sorted.length;
  if (n === 0) return 0;
  const pos = Math.max(0, Math.min(n - 1, q * (n - 1)));
  const lo = Math.floor(pos);
  const hi = Math.min(n - 1, lo + 1);
  const w = pos - lo;
  return sorted[lo] * (1 - w) + sorted[hi] * w;
}

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

function stdDev(vals: readonly number[]): number {
  if (vals.length < 2) return 0;
  let sum = 0;
  for (const v of vals) sum += v;
  const mean = sum / vals.length;
  let sq = 0;
  for (const v of vals) {
    const d = v - mean;
    sq += d * d;
  }
  return Math.sqrt(sq / vals.length);
}

/**
 * Auto-frame a PerspectiveCamera tightly around `box` along spherical `(azimuthDeg, elevationDeg)`.
 */
export function framePerspectiveCameraForBox(
  box: THREE.Box3,
  azimuthDeg: number,
  elevationDeg: number,
  fovDeg: number,
  aspect: number,
  padFactor = 1.24,
): THREE.PerspectiveCamera {
  const center = new THREE.Vector3();
  const size = new THREE.Vector3();
  box.getCenter(center);
  box.getSize(size);

  const az = (azimuthDeg * Math.PI) / 180;
  const el = (elevationDeg * Math.PI) / 180;
  const dir = new THREE.Vector3(
    Math.cos(el) * Math.sin(az),
    Math.sin(el),
    Math.cos(el) * Math.cos(az),
  ).normalize();

  const worldUp = Math.abs(dir.y) > 0.96 ? new THREE.Vector3(0, 0, -1) : new THREE.Vector3(0, 1, 0);
  const right = new THREE.Vector3().crossVectors(worldUp, dir).normalize();
  const up = new THREE.Vector3().crossVectors(dir, right).normalize();

  const hx = size.x * 0.5;
  const hy = size.y * 0.5;
  const hz = size.z * 0.5;

  let maxRight = 0;
  let maxUp = 0;
  let maxDepth = 0;
  for (const sx of [-hx, hx]) {
    for (const sy of [-hy, hy]) {
      for (const sz of [-hz, hz]) {
        const corner = new THREE.Vector3(sx, sy, sz);
        maxRight = Math.max(maxRight, Math.abs(corner.dot(right)));
        maxUp = Math.max(maxUp, Math.abs(corner.dot(up)));
        maxDepth = Math.max(maxDepth, Math.abs(corner.dot(dir)));
      }
    }
  }

  const tanHalfY = Math.tan((fovDeg * Math.PI) / 360);
  const tanHalfX = tanHalfY * aspect;
  const distForV = (maxUp * padFactor) / Math.max(tanHalfY, 1e-4);
  const distForH = (maxRight * padFactor) / Math.max(tanHalfX, 1e-4);
  const dist = Math.max(distForV, distForH) + maxDepth;

  const near = Math.max(0.04, dist - maxDepth * 1.4 - 0.5);
  const far = Math.max(near + 10, dist + maxDepth * 1.8 + 4.0);
  const cam = new THREE.PerspectiveCamera(fovDeg, aspect, near, far);
  cam.up.copy(up);
  cam.position.copy(center).addScaledVector(dir, dist);
  cam.lookAt(center);
  cam.updateMatrixWorld(true);
  cam.updateProjectionMatrix();
  return cam;
}

export interface NeutralD65LookDevRig {
  readonly skyTexture: THREE.DataTexture;
  readonly envMap: THREE.Texture;
  readonly keyLight: THREE.DirectionalLight;
  readonly fillLight: THREE.DirectionalLight;
  readonly hemiLight: THREE.HemisphereLight;
  readonly orientForCamera: (camPos: THREE.Vector3, target: THREE.Vector3) => void;
  readonly applyToScene: (scene: THREE.Scene) => void;
  readonly dispose: () => void;
}

/**
 * Pure Neutral CIE D65 (6500K, zero sunset/sky color tint) PhysicalSkyPMREM + Key/Fill LookDev rig.
 * Keeps `R === G === B` across both equirectangular HDR PMREM environment and studio lights so asset
 * intrinsic albedo and geometric form read without environmental color pollution.
 */
export function createNeutralD65LookDevRig(renderer: WebGPURenderer): NeutralD65LookDevRig {
  const w = 256;
  const h = 128;
  const data = new Uint16Array(w * h * 4);

  for (let y = 0; y < h; y++) {
    const v = 1 - (y + 0.5) / h;
    const elev = (v - 0.5) * Math.PI;
    const dy = Math.sin(elev);

    // Pure neutral D65 luminance dome (zero warm or cool RGB imbalance)
    const lum =
      dy >= 0
        ? 0.72 + 0.36 * (1 - dy)
        : 0.34 + 0.38 * Math.max(0, 1 + dy);
    const halfLum = THREE.DataUtils.toHalfFloat(lum);
    const halfOne = THREE.DataUtils.toHalfFloat(1.0);

    for (let x = 0; x < w; x++) {
      const o = (y * w + x) * 4;
      data[o] = halfLum;
      data[o + 1] = halfLum;
      data[o + 2] = halfLum;
      data[o + 3] = halfOne;
    }
  }

  const skyTexture = new THREE.DataTexture(data, w, h, THREE.RGBAFormat, THREE.HalfFloatType);
  skyTexture.mapping = THREE.EquirectangularReflectionMapping;
  skyTexture.colorSpace = THREE.LinearSRGBColorSpace;
  skyTexture.magFilter = THREE.LinearFilter;
  skyTexture.minFilter = THREE.LinearFilter;
  skyTexture.wrapS = THREE.RepeatWrapping;
  skyTexture.wrapT = THREE.ClampToEdgeWrapping;
  skyTexture.flipY = true;
  skyTexture.needsUpdate = true;

  const pmrem = new PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();
  const rt = pmrem.fromEquirectangular(skyTexture);
  const envMap = rt.texture;
  pmrem.dispose();

  const hemiLight = new THREE.HemisphereLight(0xf6f6f6, 0x808080, 0.55);
  const keyLight = new THREE.DirectionalLight(0xffffff, 2.25);
  keyLight.castShadow = true;
  keyLight.shadow.mapSize.set(1024, 1024);
  keyLight.shadow.bias = -0.0004;
  const fillLight = new THREE.DirectionalLight(0xffffff, 0.85);
  fillLight.castShadow = false;

  const orientForCamera = (camPos: THREE.Vector3, target: THREE.Vector3): void => {
    const viewDir = new THREE.Vector3().subVectors(camPos, target).normalize();
    const worldUp = Math.abs(viewDir.y) > 0.94 ? new THREE.Vector3(0, 0, -1) : new THREE.Vector3(0, 1, 0);
    const right = new THREE.Vector3().crossVectors(worldUp, viewDir).normalize();
    const up = new THREE.Vector3().crossVectors(viewDir, right).normalize();

    const dist = Math.max(8, camPos.distanceTo(target) * 1.6);
    const keyDir = new THREE.Vector3()
      .copy(viewDir)
      .multiplyScalar(0.65)
      .addScaledVector(right, 0.58)
      .addScaledVector(up, 0.49)
      .normalize();
    keyLight.position.copy(target).addScaledVector(keyDir, dist);
    keyLight.target.position.copy(target);
    keyLight.updateMatrixWorld(true);
    keyLight.target.updateMatrixWorld(true);
    keyLight.shadow.needsUpdate = true;

    const fillDir = new THREE.Vector3()
      .copy(viewDir)
      .multiplyScalar(0.55)
      .addScaledVector(right, -0.78)
      .addScaledVector(up, 0.22)
      .normalize();
    fillLight.position.copy(target).addScaledVector(fillDir, dist);
    fillLight.target.position.copy(target);
    fillLight.updateMatrixWorld(true);
    fillLight.target.updateMatrixWorld(true);
  };

  return {
    skyTexture,
    envMap,
    keyLight,
    fillLight,
    hemiLight,
    orientForCamera,
    applyToScene(scene: THREE.Scene): void {
      scene.environment = envMap;
      scene.environmentIntensity = 0.85;
      scene.background = new THREE.Color(0xd2d6dc);
      if (!keyLight.parent) scene.add(keyLight.target, keyLight);
      if (!fillLight.parent) scene.add(fillLight.target, fillLight);
      if (!hemiLight.parent) scene.add(hemiLight);
    },
    dispose(): void {
      rt.dispose();
      skyTexture.dispose();
    },
  };
}

/**
 * Evaluate all quantitative gates on captured `6+2` or `4-View + 3-Bay Seam` buffers:
 * 1. `BACK_AND_TOP_DETAIL_PARITY` (`GEOMETRY`)
 * 2. `INTRINSIC_D65_ALBEDO_CALIBRATION` (`MATERIAL`)
 * 3. `MODULAR_3BAY_SEAM_CONTINUITY` (`GEOMETRY`, Tier-2)
 */
export function evaluateAssetViewReport(params: {
  readonly assetId: string;
  readonly tier: AssetVerificationTier;
  readonly backend: 'WebGPU' | 'WebGL2';
  readonly boundingDimsM: Vec3Tuple;
  readonly pitchM: number;
  readonly tileAxis: TileAxis;
  readonly views: readonly AssetViewCapturedBuffers[];
  readonly seamBuffers?: AssetSeamCapturedBuffers | null;
  readonly durationMs: number;
}): AssetViewReport {
  const { assetId, tier, backend, boundingDimsM, pitchM, tileAxis, views, seamBuffers, durationMs } = params;
  const maxExtentM = Math.max(0.25, boundingDimsM[0], boundingDimsM[1], boundingDimsM[2]);
  const faults: Fault[] = [];

  const viewMetrics: AssetViewMetricsAudit[] = [];
  const viewById = new Map<string, AssetViewMetricsAudit>();

  let totalDielectricPx = 0;
  let totalBakedShadowPx = 0;
  const allAlbLins: number[] = [];
  const allWarmRatios: number[] = [];
  const allRbRatios: number[] = [];
  const allBrRatios: number[] = [];
  const topWarmBiases: number[] = [];
  const sideWarmBiases: number[] = [];

  for (const v of views) {
    const { width, height } = v;
    let fgCount = 0;
    const clayLumas: number[] = [];
    const clayEdges: number[] = [];
    const depths: number[] = [];
    const viewAlbLins: number[] = [];
    let viewDielectric = 0;
    let viewBakedShadow = 0;

    const isFg = (p: number): boolean => v.objectMaskRgba[p * 4] > 128;

    for (let y = 2; y < height - 2; y++) {
      for (let x = 2; x < width - 2; x++) {
        const p = y * width + x;
        if (!isFg(p)) continue;
        fgCount++;

        const o = p * 4;
        const d16 = (v.linearDepthRgba[o] << 8) | v.linearDepthRgba[o + 1];
        const zM = v.near + (d16 / 65535) * (v.far - v.near);
        depths.push(zM);

        // Interior Clay+Crease Sobel edge energy (2px eroded away from silhouette)
        if (
          isFg(p - 2) &&
          isFg(p + 2) &&
          isFg(p - 2 * width) &&
          isFg(p + 2 * width)
        ) {
          const lumAt = (idx: number): number => {
            const k = idx * 4;
            return srgbLumaByte(v.clayRgba[k], v.clayRgba[k + 1], v.clayRgba[k + 2]);
          };
          clayLumas.push(lumAt(p));
          const gx = lumAt(p + 1) - lumAt(p - 1);
          const gy = lumAt(p + width) - lumAt(p - width);
          clayEdges.push(Math.hypot(gx, gy));
        }

        // Unlit D65 Albedo calibration on dielectric pixels (metalness < 0.5, opticalClass === dielectric)
        const metal = v.roughMetalRgba[o + 1] / 255;
        const classByte = v.roughMetalRgba[o + 2];
        if (metal < 0.5 && classByte < 42) {
          const r = srgbByteToLinear(v.albedoRgba[o]);
          const g = srgbByteToLinear(v.albedoRgba[o + 1]);
          const b = srgbByteToLinear(v.albedoRgba[o + 2]);
          const l = linearLuma(r, g, b);
          viewDielectric++;
          totalDielectricPx++;
          viewAlbLins.push(l);
          allAlbLins.push(l);
          if (l < 0.015) {
            viewBakedShadow++;
            totalBakedShadowPx++;
          }

          const sumRgb = r + g + b + 0.02;
          const warmBias = (r - b) / sumRgb;
          allWarmRatios.push(warmBias);
          allRbRatios.push(r / Math.max(b, 0.015));
          allBrRatios.push(b / Math.max(r, 0.015));

          const ny = (v.worldNormalRgba[o + 1] / 255) * 2 - 1;
          if (ny > 0.5) topWarmBiases.push(warmBias);
          else if (ny <= 0.35) sideWarmBiases.push(warmBias);
        }
      }
    }

    const clayEdgeEnergy =
      clayEdges.length > 0
        ? round3(clayEdges.reduce((a, b) => a + b, 0) / clayEdges.length)
        : 0;
    const clayLumaStd = round3(stdDev(clayLumas));
    let depthVarNorm = 0;
    if (depths.length >= 16) {
      const sortedD = Float64Array.from(depths).sort();
      depthVarNorm = round3((quantile(sortedD, 0.85) - quantile(sortedD, 0.15)) / maxExtentM);
    }
    const dielectricAlbedoLinearMedian =
      viewAlbLins.length > 0
        ? round3(quantile(Float64Array.from(viewAlbLins).sort(), 0.5))
        : 0;
    const bakedShadowShare =
      viewDielectric > 0 ? round3(viewBakedShadow / viewDielectric) : 0;

    const audit: AssetViewMetricsAudit = {
      viewId: v.viewId,
      label: v.label,
      foregroundPixels: fgCount,
      clayEdgeEnergy,
      clayLumaStd,
      depthVarNorm,
      dielectricAlbedoLinearMedian,
      bakedShadowShare,
    };
    viewMetrics.push(audit);
    viewById.set(v.viewId, audit);
  }

  // Gate 1: BACK_AND_TOP_DETAIL_PARITY
  const refView = viewById.get(tier === 'tier1' ? 'front' : 'front_34');
  const checkViewIds = tier === 'tier1' ? (['back', 'top'] as const) : (['back_34', 'top'] as const);
  if (refView) {
    for (const vid of checkViewIds) {
      const vm = viewById.get(vid);
      if (!vm) continue;
      const edgeRatio = vm.clayEdgeEnergy / Math.max(refView.clayEdgeEnergy, 0.01);
      const lumaRatio = vm.clayLumaStd / Math.max(refView.clayLumaStd, 0.01);
      const depthRatio = vm.depthVarNorm / Math.max(refView.depthVarNorm, 0.01);
      const relativeCollapse =
        (edgeRatio < 0.25 && lumaRatio < 0.35) || (edgeRatio < 0.25 && depthRatio < 0.2);
      const absoluteFlat = vm.clayEdgeEnergy < 0.008 && vm.clayLumaStd < 0.026;

      if (relativeCollapse || absoluteFlat) {
        faults.push({
          stage: 'LAW',
          rule: 'BACK_AND_TOP_DETAIL_PARITY',
          status: 'FAIL',
          mesh: `${assetId}:${vid}`,
          measured: {
            clayEdgeEnergy: vm.clayEdgeEnergy,
            clayLumaStd: vm.clayLumaStd,
            depthVarNorm: vm.depthVarNorm,
            refClayEdgeEnergy: refView.clayEdgeEnergy,
            refClayLumaStd: refView.clayLumaStd,
            refDepthVarNorm: refView.depthVarNorm,
          },
          expectedBand:
            'edgeRatio >= 0.25 OR (lumaRatio >= 0.35 & depthRatio >= 0.20) with non-flat Clay+Crease relief',
          physicalCause:
            `Asset "${assetId}" ${vid} view collapses into a featureless backplate/slab ` +
            `(clayEdge=${vm.clayEdgeEnergy} vs front=${refView.clayEdgeEnergy}, depthRelief=${vm.depthVarNorm} vs ${refView.depthVarNorm}); ` +
            'model 360-degree beveled silhouettes, rear fasteners/louvers, and rooftop trim details.',
          owner: 'GEOMETRY',
        });
      }
    }
  }

  // Gate 2: INTRINSIC_D65_ALBEDO_CALIBRATION
  let albPass = true;
  const globalAlbMed =
    allAlbLins.length > 0 ? round3(quantile(Float64Array.from(allAlbLins).sort(), 0.5)) : 0;
  const globalBakedShadowShare =
    totalDielectricPx > 0 ? round3(totalBakedShadowPx / totalDielectricPx) : 0;
  const meanWarmBias =
    allWarmRatios.length > 0
      ? allWarmRatios.reduce((a, b) => a + b, 0) / allWarmRatios.length
      : 0;
  const rbP10 = allRbRatios.length > 0 ? quantile(Float64Array.from(allRbRatios).sort(), 0.1) : 1;
  const brP10 = allBrRatios.length > 0 ? quantile(Float64Array.from(allBrRatios).sort(), 0.1) : 1;
  const topMeanBias =
    topWarmBiases.length >= 64
      ? topWarmBiases.reduce((a, b) => a + b, 0) / topWarmBiases.length
      : 0;
  const sideMeanBias =
    sideWarmBiases.length >= 64
      ? sideWarmBiases.reduce((a, b) => a + b, 0) / sideWarmBiases.length
      : 0;
  const topVsSideBiasDelta =
    topWarmBiases.length >= 64 && sideWarmBiases.length >= 64
      ? round3(Math.abs(topMeanBias - sideMeanBias))
      : 0;
  const maxWarmOrCoolBias = round3(Math.abs(meanWarmBias));

  if (totalDielectricPx >= 120) {
    const outOfBand = globalAlbMed < 0.03 || globalAlbMed > 0.85;
    const hasBakedBlack = globalBakedShadowShare > 0.03;
    const uniformSunsetBias = rbP10 > 1.45 && meanWarmBias > 0.22;
    const uniformSkyBias = brP10 > 1.45 && meanWarmBias < -0.22;
    const directionalSkyOrSunsetBias = topVsSideBiasDelta > 0.2;

    if (outOfBand || hasBakedBlack || uniformSunsetBias || uniformSkyBias || directionalSkyOrSunsetBias) {
      albPass = false;
      const reasons: string[] = [];
      if (outOfBand) reasons.push(`dielectric linear albedo median=${globalAlbMed} outside [0.03, 0.85]`);
      if (hasBakedBlack) reasons.push(`baked black shadow share=${(globalBakedShadowShare * 100).toFixed(1)}% (> 3%)`);
      if (uniformSunsetBias || uniformSkyBias) {
        reasons.push(`pre-baked uniform chromatic tint bias (${meanWarmBias > 0 ? 'sunset orange' : 'sky blue'}, |bias|=${maxWarmOrCoolBias})`);
      }
      if (directionalSkyOrSunsetBias) {
        reasons.push(`directional sky/sunset tint baked onto top surfaces (|Δtop-side|=${topVsSideBiasDelta} > 0.20)`);
      }
      faults.push({
        stage: 'LENS',
        rule: 'INTRINSIC_D65_ALBEDO_CALIBRATION',
        status: 'FAIL',
        mesh: assetId,
        measured: {
          dielectricLinearMedian: globalAlbMed,
          bakedShadowShare: globalBakedShadowShare,
          maxWarmOrCoolBias,
          topVsSideBiasDelta,
        },
        expectedBand: 'dielectric linear [0.03, 0.85], bakedShadowShare <= 0.03, zero pre-baked sky/sunset bias',
        physicalCause: `Asset "${assetId}" fails neutral D65 intrinsic albedo calibration: ${reasons.join('; ')}.`,
        owner: 'MATERIAL',
      });
    }
  }

  // Gate 3: MODULAR_3BAY_SEAM_CONTINUITY (Tier-2)
  let seamAudit: AssetSeamAudit | undefined;
  if (tier === 'tier2' && seamBuffers) {
    const { width, height, mmPerPx, near, far, objectIdRgba, linearDepthRgba } = seamBuffers;
    const midX = Math.floor(width / 2);
    const idAt = (p: number): number =>
      (objectIdRgba[p * 4] << 16) | (objectIdRgba[p * 4 + 1] << 8) | objectIdRgba[p * 4 + 2];
    const depthMmAt = (p: number): number => {
      const o = p * 4;
      const d16 = (linearDepthRgba[o] << 8) | linearDepthRgba[o + 1];
      return (near + (d16 / 65535) * (far - near)) * 1000;
    };

    const rowGapsMm: number[] = [];
    const rowDepthStepsMm: number[] = [];

    for (let y = 8; y < height - 8; y++) {
      const rowOff = y * width;
      // Search Bay 0 (ID 1) on left side of join
      let xL = -1;
      for (let x = Math.min(width - 1, midX + 16); x >= Math.max(0, midX - 48); x--) {
        if (idAt(rowOff + x) === 1) {
          xL = x;
          break;
        }
      }
      // Search Bay +1 (ID 2) on right side of join
      let xR = -1;
      for (let x = Math.max(0, midX - 16); x <= Math.min(width - 1, midX + 48); x++) {
        if (idAt(rowOff + x) === 2) {
          xR = x;
          break;
        }
      }
      if (xL < 0 || xR < 0) continue;

      const gapPx = Math.max(0, xR - xL - 1);
      rowGapsMm.push(gapPx * mmPerPx);
      rowDepthStepsMm.push(Math.abs(depthMmAt(rowOff + xL) - depthMmAt(rowOff + xR)));
    }

    const maxVoidGapMm = rowGapsMm.length > 0 ? round3(Math.max(...rowGapsMm)) : 999;
    const meanVoidGapMm =
      rowGapsMm.length > 0 ? round3(rowGapsMm.reduce((a, b) => a + b, 0) / rowGapsMm.length) : 999;
    const medianDepthStepMm =
      rowDepthStepsMm.length > 0
        ? round3(quantile(Float64Array.from(rowDepthStepsMm).sort(), 0.5))
        : 0;

    // Require >= 4 rows with > 2.0mm void gap or excessive depth mismatch
    const gappedRows = rowGapsMm.filter((g) => g > 2.0).length;
    const seamPass =
      rowGapsMm.length >= 12 &&
      gappedRows < 4 &&
      meanVoidGapMm <= 2.0 &&
      medianDepthStepMm <= 15.0;

    seamAudit = {
      checked: true,
      sampledRows: rowGapsMm.length,
      maxVoidGapMm,
      meanVoidGapMm,
      medianDepthStepMm,
      pass: seamPass,
    };

    if (!seamPass) {
      faults.push({
        stage: 'LAW',
        rule: 'MODULAR_3BAY_SEAM_CONTINUITY',
        status: 'FAIL',
        mesh: `${assetId}:3bay_seam`,
        measured: {
          sampledRows: rowGapsMm.length,
          gappedRows,
          maxVoidGapMm,
          meanVoidGapMm,
          medianDepthStepMm,
        },
        expectedBand: 'gap <= 2.0 mm & medianDepthStep <= 15.0 mm across -pitch, 0, +pitch joins',
        physicalCause:
          `Modular asset "${assetId}" tiled at pitch=${pitchM}m along ${tileAxis.toUpperCase()} leaves a background void crack or misaligned join ` +
          `(maxGap=${maxVoidGapMm}mm, meanGap=${meanVoidGapMm}mm, gappedRows=${gappedRows}/${rowGapsMm.length}, depthStep=${medianDepthStepMm}mm); ` +
          'align end flanges flush to +-pitch/2.',
        owner: 'GEOMETRY',
      });
    }
  }

  return {
    assetId,
    tier,
    backend,
    status: faults.length === 0 ? 'PASS' : 'FAIL',
    durationMs,
    boundingDimsM: [round3(boundingDimsM[0]), round3(boundingDimsM[1]), round3(boundingDimsM[2])],
    pitchM: round3(pitchM),
    tileAxis,
    albedoSummary: {
      dielectricPixels: totalDielectricPx,
      dielectricLinearMedian: globalAlbMed,
      bakedShadowShare: globalBakedShadowShare,
      maxWarmOrCoolBias,
      topVsSideBiasDelta,
      pass: albPass,
    },
    seamAudit,
    views: viewMetrics,
    faults,
  };
}

// === Asset Self-Test Fixtures ===

function makeD65CalibrationMaterial(opts: {
  name: string;
  hexA: number;
  hexB: number;
  roughness: number;
  metalness?: number;
  bakedBiasMode?: 'none' | 'sunset-shadow';
}): MeshStandardNodeMaterial {
  const mat = new MeshStandardNodeMaterial({ name: opts.name });
  const p = positionWorld;
  const wave = clamp(p.x.mul(3.2).sin().mul(0.5).add(0.5).mul(0.5).add(p.z.mul(2.7).cos().mul(0.25).add(0.25)), 0, 1);
  const cA = new THREE.Color(opts.hexA);
  const cB = new THREE.Color(opts.hexB);
  let colNode: Node<'vec3'> = mix(vec3(cA.r, cA.g, cA.b), vec3(cB.r, cB.g, cB.b), wave);

  if (opts.bakedBiasMode === 'sunset-shadow') {
    // Baked sunset-orange + black lower-crevice shadow directly into unlit albedo!
    const darkShadowBand = smoothstep(0.08, 0.35, p.y);
    colNode = colNode.mul(vec3(1.55, 0.55, 0.14)).mul(mix(float(0.015), float(1.0), darkShadowBand));
  }

  mat.colorNode = colNode;
  mat.userData.albedoNode = colNode;
  mat.roughnessNode = float(opts.roughness);
  mat.userData.roughnessNode = float(opts.roughness);
  mat.metalnessNode = float(opts.metalness ?? 0.0);
  mat.userData.metalnessNode = float(opts.metalness ?? 0.0);
  mat.userData.opticalClass = (opts.metalness ?? 0) >= 0.85 ? 'metal' : 'dielectric';
  return mat;
}

function addPart(
  parent: THREE.Object3D,
  name: string,
  size: [number, number, number],
  pos: [number, number, number],
  mat: THREE.Material,
  chamfer = 0.012,
): THREE.Mesh {
  const geom = createChamferBoxGeometry(size[0], size[1], size[2], chamfer);
  const mesh = new THREE.Mesh(geom, mat);
  mesh.name = name;
  mesh.position.set(pos[0], pos[1], pos[2]);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  parent.add(mesh);
  return mesh;
}

function buildStationKioskFixture(opts: {
  blankBackplate?: boolean;
  flatRoof?: boolean;
  bakedAlbedoBias?: boolean;
}): THREE.Group {
  const root = new THREE.Group();
  root.name = 'asset_station_kiosk';
  const bias = opts.bakedAlbedoBias ? 'sunset-shadow' : 'none';

  const bodyMat = makeD65CalibrationMaterial({
    name: 'kiosk_enamel_body',
    hexA: 0x626b75,
    hexB: 0x747e88,
    roughness: 0.48,
    bakedBiasMode: bias,
  });
  const trimMat = makeD65CalibrationMaterial({
    name: 'kiosk_dark_trim',
    hexA: 0x3b4046,
    hexB: 0x4b5158,
    roughness: 0.38,
    bakedBiasMode: bias,
  });
  const accentMat = makeD65CalibrationMaterial({
    name: 'kiosk_warm_panel',
    hexA: 0x8e724e,
    hexB: 0xa2835b,
    roughness: 0.56,
    bakedBiasMode: bias,
  });
  const steelMat = makeD65CalibrationMaterial({
    name: 'kiosk_stainless_steel',
    hexA: 0xb6bec6,
    hexB: 0xc8d0d8,
    roughness: 0.26,
    metalness: 0.92,
  });

  // Main housing (1.60m x 1.90m x 0.90m)
  addPart(root, 'kiosk_body', [1.46, 1.72, 0.78], [0, 0.98, 0], bodyMat, 0.03);

  // Corner beveled pilasters on all 4 corners (skipped on back if blankBackplate)
  const corners: Array<[number, number]> = opts.blankBackplate
    ? [
        [-0.71, 0.37],
        [0.71, 0.37],
      ]
    : [
        [-0.71, 0.37],
        [0.71, 0.37],
        [-0.71, -0.37],
        [0.71, -0.37],
      ];
  corners.forEach(([cx, cz], idx) => {
    addPart(root, `kiosk_pilaster_${idx}`, [0.14, 1.78, 0.14], [cx, 0.99, cz], steelMat, 0.02);
  });

  // Plinth feet at bottom (-Y) so Bottom view has crisp plinth geometry
  const footCoords: ReadonlyArray<readonly [number, number]> = opts.blankBackplate
    ? [
        [-0.58, 0.28],
        [0.58, 0.28],
      ]
    : [
        [-0.58, 0.28],
        [0.58, 0.28],
        [-0.58, -0.28],
        [0.58, -0.28],
      ];
  for (const [fx, fz] of footCoords) {
    addPart(root, 'kiosk_plinth_foot', [0.22, 0.12, 0.22], [fx, 0.06, fz], trimMat, 0.02);
  }
  addPart(root, 'kiosk_under_chassis_rib', [1.1, 0.08, 0.5], [0, 0.08, 0], trimMat, 0.015);

  // Front (+Z) recessed bezel, coin slots, display frame & kickplate
  addPart(root, 'front_display_frame', [1.12, 0.78, 0.09], [0, 1.24, 0.41], trimMat, 0.02);
  addPart(root, 'front_inset_panel', [0.92, 0.56, 0.05], [0, 1.24, 0.44], accentMat, 0.012);
  addPart(root, 'front_console_shelf', [1.16, 0.12, 0.16], [0, 0.74, 0.44], steelMat, 0.02);
  addPart(root, 'front_kick_louvers_l', [0.42, 0.34, 0.06], [-0.34, 0.36, 0.41], trimMat, 0.01);
  addPart(root, 'front_kick_louvers_r', [0.42, 0.34, 0.06], [0.34, 0.36, 0.41], trimMat, 0.01);

  // Left (-X) & Right (+X) ventilation fins & inspection hatches
  const hatchX = opts.blankBackplate ? 0.71 : 0.74;
  const finX = opts.blankBackplate ? 0.73 : 0.76;
  for (const side of [-1, 1] as const) {
    addPart(root, `side_hatch_${side > 0 ? 'r' : 'l'}`, [0.06, 0.92, 0.48], [side * hatchX, 0.96, 0], trimMat, 0.015);
    for (let r = 0; r < 4; r++) {
      addPart(
        root,
        `side_fin_${side}_${r}`,
        [0.05, 0.05, 0.42],
        [side * finX, 0.65 + r * 0.16, 0],
        steelMat,
        0.008,
      );
    }
  }

  // Back (-Z): either rich electrical cabinet, conduit & louvered service doors OR flat un-detailed backplate
  if (!opts.blankBackplate) {
    addPart(root, 'back_service_door_l', [0.56, 1.32, 0.07], [-0.35, 0.96, -0.41], trimMat, 0.015);
    addPart(root, 'back_service_door_r', [0.56, 1.32, 0.07], [0.35, 0.96, -0.41], trimMat, 0.015);
    addPart(root, 'back_conduit_pipe_a', [0.07, 1.48, 0.07], [-0.04, 0.98, -0.43], steelMat, 0.015);
    addPart(root, 'back_conduit_pipe_b', [0.07, 1.48, 0.07], [0.08, 0.98, -0.43], steelMat, 0.015);
    for (let l = 0; l < 5; l++) {
      addPart(root, `back_louver_${l}`, [0.44, 0.045, 0.05], [0.35, 0.56 + l * 0.14, -0.44], accentMat, 0.008);
    }
  } else {
    // Flush featureless rear backplate slab occluding the full 180deg rear elevation without bevels or fasteners!
    const flatBack = new THREE.Mesh(
      new THREE.BoxGeometry(1.6, 2.12, 0.12),
      makeD65CalibrationMaterial({
        name: 'flat_blank_backplate',
        hexA: 0x626b75,
        hexB: 0x626b75,
        roughness: 0.5,
      }),
    );
    flatBack.name = 'blank_backplate_slab';
    flatBack.position.set(0, 1.06, -0.44);
    root.add(flatBack);
  }

  // Top (+Y): either HVAC shroud, lifting lugs & roof ribs OR featureless flat roof
  if (!opts.flatRoof) {
    addPart(
      root,
      'top_crown_parapet',
      [1.54, 0.12, opts.blankBackplate ? 0.8 : 0.86],
      [0, 1.88, opts.blankBackplate ? 0.02 : 0],
      trimMat,
      0.02,
    );
    addPart(
      root,
      'top_hvac_unit',
      [0.82, 0.24, 0.54],
      [-0.18, 2.02, opts.blankBackplate ? 0.1 : -0.04],
      trimMat,
      0.025,
    );
    addPart(root, 'top_exhaust_stack', [0.34, 0.18, 0.34], [0.42, 1.98, 0.08], steelMat, 0.02);
    for (let rx = -2; rx <= 2; rx++) {
      addPart(root, `top_roof_rib_${rx}`, [0.05, 0.06, 0.72], [rx * 0.28, 1.94, 0], steelMat, 0.008);
    }
  } else {
    // Strip all top roof details AND replace body with a flush un-beveled top cap so Top (+90) is 100% flat!
    const bodyObj = root.getObjectByName('kiosk_body');
    if (bodyObj) root.remove(bodyObj);
    const flatBody = new THREE.Mesh(
      new THREE.BoxGeometry(1.48, 1.74, 0.8),
      makeD65CalibrationMaterial({
        name: 'flat_roof_body',
        hexA: 0x626b75,
        hexB: 0x626b75,
        roughness: 0.5,
      }),
    );
    flatBody.name = 'flat_roof_box';
    flatBody.position.set(0, 0.98, 0);
    root.add(flatBody);
    // Keep pilasters flush below top surface so top view sees only flat plane
    root.traverse((o) => {
      if (o instanceof THREE.Mesh && o.name.startsWith('kiosk_pilaster_')) {
        o.scale.y = 0.88;
        o.position.y = 0.86;
      }
    });
  }

  root.updateMatrixWorld(true);
  return root;
}

function buildModularBayFixture(gapMm: number): THREE.Group {
  const root = new THREE.Group();
  root.name = 'asset_modular_bay';
  const pitchM = 2.4;
  const spanM = pitchM - gapMm / 1000;

  const deckMat = makeD65CalibrationMaterial({
    name: 'bay_concrete_deck',
    hexA: 0x686a6d,
    hexB: 0x7b7e82,
    roughness: 0.62,
  });
  const wallMat = makeD65CalibrationMaterial({
    name: 'bay_panel_wall',
    hexA: 0x56616c,
    hexB: 0x6a7682,
    roughness: 0.5,
  });
  const steelMat = makeD65CalibrationMaterial({
    name: 'bay_steel_frame',
    hexA: 0xb2bac2,
    hexB: 0xc6ced6,
    roughness: 0.28,
    metalness: 0.9,
  });

  // Base continuous slab (`spanM` along X, centered at X=0 -> flush at +-1.200m when gapMm === 0)
  addPart(root, 'bay_base_plinth', [spanM, 0.24, 1.3], [0, 0.12, 0], deckMat, 0.015);
  // Rear balustrade/wainscot wall (`spanM` along X) with chamfered top rail & front/back relief ribs
  addPart(root, 'bay_back_wall', [spanM, 1.35, 0.28], [0, 0.9, -0.42], wallMat, 0.018);
  addPart(root, 'bay_top_cap_rail', [spanM, 0.14, 0.36], [0, 1.62, -0.42], steelMat, 0.02);
  addPart(root, 'bay_front_curb', [spanM, 0.12, 0.22], [0, 0.28, 0.52], steelMat, 0.015);

  // Structural ribs on front, back, and top so Back-3/4 and Top (+90) pass detail parity cleanly
  for (const bx of [-0.65, 0, 0.65]) {
    addPart(root, `bay_front_rib_${bx}`, [0.12, 1.25, 0.08], [bx, 0.88, -0.26], steelMat, 0.012);
    addPart(root, `bay_rear_rib_${bx}`, [0.12, 1.25, 0.08], [bx, 0.88, -0.58], steelMat, 0.012);
    addPart(root, `bay_top_bracket_${bx}`, [0.18, 0.09, 0.42], [bx, 1.72, -0.42], steelMat, 0.012);
  }
  // End join flanges right at +-spanM/2
  addPart(root, 'bay_flange_left', [0.06, 1.48, 0.32], [-spanM * 0.5 + 0.03, 0.92, -0.42], steelMat, 0.008);
  addPart(root, 'bay_flange_right', [0.06, 1.48, 0.32], [spanM * 0.5 - 0.03, 0.92, -0.42], steelMat, 0.008);

  root.updateMatrixWorld(true);
  return root;
}

export function buildAssetSelfTestFixture(fixtureId: string): THREE.Group {
  switch (fixtureId) {
    case 'pos_omnidirectional_station_kiosk':
      return buildStationKioskFixture({});
    case 'pos_modular_bay_seamless':
      return buildModularBayFixture(0);
    case 'neg_blank_backplate_prop':
      return buildStationKioskFixture({ blankBackplate: true });
    case 'neg_flat_featureless_roof':
      return buildStationKioskFixture({ flatRoof: true });
    case 'neg_baked_albedo_bias':
      return buildStationKioskFixture({ bakedAlbedoBias: true });
    case 'neg_gapped_3bay_module':
      return buildModularBayFixture(24);
    default:
      throw new Error(`Unknown asset self-test fixture "${fixtureId}"`);
  }
}
