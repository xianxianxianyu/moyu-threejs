import * as THREE from 'three';
import { MeshBasicNodeMaterial } from 'three/webgpu';
import { clamp, float, length as tslLength, pow, smoothstep, texture, uniform, uv, vec2, vec3 } from 'three/tsl';
import { getMeanWheelClearance, type VehicleTelemetry } from './VehicleTelemetry';

export interface WheelContactSpec {
  readonly id: 'fl' | 'fr' | 'rl' | 'rr';
  /** Wheel center X in car-local metres. */
  readonly x: number;
  /** Wheel center Z in car-local metres. */
  readonly z: number;
  /** Tire section width in metres (default `0.29`). */
  readonly width?: number;
  /** Longitudinal contact-patch half-length in metres (default `0.26`). */
  readonly patchLength?: number;
}

export interface BakedContactShadowOptions {
  /**
   * Optional baked AO PNG URL (e.g. MIT `ferrari_ao.png` imported via `?url` so Vite inlines it offline).
   * White = unoccluded, black = full occlusion. When omitted, a crisp 512x512 procedural chassis + 4-tire
   * contact shadow map is synthesized on the CPU.
   */
  aoTextureUrl?: string;
  /** Plane width in metres (default `2.64` — exact match for Ferrari 458 `ferrari_ao.png`). */
  width?: number;
  /** Plane length in metres (default `5.32` — exact match for Ferrari 458 `ferrari_ao.png`). */
  length?: number;
  /** Optional Z offset of the AO plane center in car-local metres (default `0.00` — aligns front/rear axles to <1mm). */
  centerZ?: number;
  /** Height above ground plane in metres (default `0.0022`, paired with `polygonOffset` for zero z-fighting). */
  yOffset?: number;
  /** Master darkness opacity multiplier in `[0, 1]` (default `0.92`). */
  opacity?: number;
  /** Contrast power curve applied to the AO darkness (`< 1` deepens mid-underbody shadow; default `0.85`). */
  gamma?: number;
  /**
   * Optional 4-wheel contact patch coordinates. When provided, razor-tight pitch-black tire contact pockets
   * are layered directly under each tire footprint (and front contact patches track steering angle!).
   */
  wheels?: readonly WheelContactSpec[];
  /** Extra darkness for the 4 tight tire-to-ground contact pockets (default `0.94`). */
  tirePocketOpacity?: number;
}

export interface BakedContactShadowHandle {
  /** Group holding the baked chassis AO plane + 4 precision tire contact pocket decals. */
  readonly root: THREE.Group;
  /** Update master shadow opacity dynamically (e.g., studio vs sunset lighting). */
  setOpacity(opacity: number): void;
  /** Rotate front tire contact pockets to match live front-wheel Ackermann steering angles. */
  updateWheelSteer(flAngle: number, frAngle: number): void;
  /**
   * Physics-coupled dynamic Contact AO update driven directly by `VehicleTelemetry`:
   * - Tracks moving car world X/Z/Y position and heading yaw seamlessly along the road;
   * - Attenuates & softens AO smoothly with mean wheel clearance, positive chassis heave, and `explodeFactor`;
   * - Shifts chassis underbody shadow slightly with `pitchRad` / `rollRad` for authentic weight transfer;
   * - Syncs front tire contact pocket steering angles automatically.
   */
  updateFromTelemetry(telemetry: Readonly<VehicleTelemetry>, carPos: Readonly<THREE.Vector3>, carYaw: number): void;
  /** Dispose geometries, materials, and synthesized textures. */
  dispose(): void;
}

function clampByte(v: number): number {
  return v <= 0 ? 0 : v >= 1 ? 255 : Math.round(v * 255);
}

/**
 * Decode an offline PNG data URI (or local URL) into an `HTMLImageElement` with zero external requests.
 */
async function loadOfflineImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => resolve(img);
    img.onerror = (err) => reject(new Error(`BakedContactShadow: failed to decode AO image: ${String(err)}`));
    img.src = url;
  });
}

/**
 * Convert a white-background grayscale AO PNG (`ferrari_ao.png`) into an RGBA `DataTexture`
 * where `R = darkness` (`1 - luma`) so both WebGPU and WebGL2 can render crisp dark-alpha contact
 * occlusion cleanly in HDR/MRT pipelines without `MultiplyBlending` MRT artifacts.
 */
function extractDarknessTextureFromImage(img: HTMLImageElement, name: string): THREE.DataTexture {
  const w = img.naturalWidth || img.width || 256;
  const h = img.naturalHeight || img.height || 512;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('BakedContactShadow: 2D canvas context unavailable.');
  }
  ctx.drawImage(img, 0, 0, w, h);
  const src = ctx.getImageData(0, 0, w, h).data;
  const out = new Uint8Array(w * h * 4);

  for (let i = 0; i < w * h; i++) {
    const o = i * 4;
    const luma = (0.2126 * src[o] + 0.7152 * src[o + 1] + 0.0722 * src[o + 2]) / 255;
    const alpha = src[o + 3] / 255;
    // White pixels -> 0 darkness; black pixels -> 1 darkness
    const darkness = Math.max(0, Math.min(1, (1 - luma) * alpha));
    const byte = clampByte(darkness);
    out[o] = byte;
    out[o + 1] = byte;
    out[o + 2] = byte;
    out[o + 3] = 255;
  }

  const tex = new THREE.DataTexture(out, w, h, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.name = name;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = true;
  tex.colorSpace = THREE.NoColorSpace;
  tex.flipY = true;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Procedurally synthesize a 512x512 vehicle underbody + 4-tire contact shadow darkness map
 * (`R = darkness in [0, 1]`). Used as a universal fallback when no external baked AO PNG is supplied.
 */
export function createProceduralContactShadowTexture(
  width = 2.62,
  length = 5.20,
  centerZ = 0.17,
  wheels?: readonly WheelContactSpec[],
): THREE.DataTexture {
  const size = 512;
  const data = new Uint8Array(size * size * 4);
  const halfW = width * 0.5;
  const halfL = length * 0.5;

  // Default sports-car wheelbase footprint if wheels aren't explicitly provided
  const wheelList: readonly WheelContactSpec[] = wheels ?? [
    { id: 'fl', x: -0.84, z: -1.16, width: 0.28, patchLength: 0.30 },
    { id: 'fr', x: 0.84, z: -1.16, width: 0.28, patchLength: 0.30 },
    { id: 'rl', x: -0.82, z: 1.50, width: 0.32, patchLength: 0.32 },
    { id: 'rr', x: 0.82, z: 1.50, width: 0.32, patchLength: 0.32 },
  ];

  for (let py = 0; py < size; py++) {
    // Three.js PlaneGeometry rotated -PI/2 around X maps v=1 -> -Z (front) and v=0 -> +Z (rear)
    const v = 1 - (py + 0.5) / size;
    const worldZ = centerZ + (0.5 - v) * length;
    const rowOff = py * size;

    for (let px = 0; px < size; px++) {
      const u = (px + 0.5) / size;
      const worldX = (u - 0.5) * width;

      // 1. Soft feathered underbody chassis occlusion (rounded-box SDF around floorpan)
      const bodyHalfX = halfW * 0.67;
      const bodyHalfZ = halfL * 0.78;
      const qx = Math.max(0, Math.abs(worldX) - bodyHalfX * 0.76);
      const qz = Math.max(0, Math.abs(worldZ - centerZ) - bodyHalfZ * 0.72);
      const dBody = Math.hypot(qx / 0.38, qz / 0.55);
      const underbody = Math.exp(-dBody * dBody * 1.45) * 0.76;

      // Subtle wider ambient bounce shadow around rocker sills & nose/tail overhangs
      const rx = worldX / (halfW * 0.88);
      const rz = (worldZ - centerZ) / (halfL * 0.90);
      const ambientPool = Math.exp(-(rx * rx + rz * rz) * 2.1) * 0.32;

      // 2. Razor-tight pitch-black 4-tire contact pockets (gives true 1.5-ton grounded mass!)
      let tireOcclusion = 0;
      for (let wi = 0; wi < wheelList.length; wi++) {
        const wSpec = wheelList[wi];
        const tw = (wSpec.width ?? 0.29) * 0.62;
        const tl = (wSpec.patchLength ?? 0.30) * 0.68;
        const dx = (worldX - wSpec.x) / tw;
        const dz = (worldZ - wSpec.z) / tl;
        const d2 = dx * dx + dz * dz;
        // Core pitch-black contact patch + tight 5cm penumbra
        const core = Math.exp(-d2 * 2.2) * 0.96;
        const penumbra = Math.exp(-d2 * 0.55) * 0.42;
        tireOcclusion = Math.max(tireOcclusion, Math.min(1, core + penumbra * (1 - core)));
      }

      // Fade smoothly to exact 0 at texture borders so no quad edge is ever visible
      const edgeX = Math.min(u, 1 - u);
      const edgeY = Math.min(v, 1 - v);
      const edgeFade = Math.min(1, Math.min(edgeX, edgeY) / 0.08);

      const combined = Math.min(1, (underbody + ambientPool * (1 - underbody) + tireOcclusion * 0.92) * edgeFade);
      const byte = clampByte(combined);
      const idx4 = (rowOff + px) * 4;
      data[idx4] = byte;
      data[idx4 + 1] = byte;
      data[idx4 + 2] = byte;
      data[idx4 + 3] = 255;
    }
  }

  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.name = 'runtime/procedural-contact-shadow-512';
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = true;
  tex.colorSpace = THREE.NoColorSpace;
  tex.flipY = true;
  tex.needsUpdate = true;
  return tex;
}

let cachedTirePatchTex: THREE.DataTexture | null = null;

/** Shared 128x128 tight elliptical tire-footprint contact pocket darkness texture (`R = darkness`). */
function getTirePocketTexture(): THREE.DataTexture {
  if (cachedTirePatchTex) return cachedTirePatchTex;
  const size = 128;
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    const ny = ((y + 0.5) / size) * 2 - 1;
    const row = y * size;
    for (let x = 0; x < size; x++) {
      const nx = ((x + 0.5) / size) * 2 - 1;
      // Squircle-elliptical tire contact patch with crisp inner core and soft outer rim
      const r2 = nx * nx * 1.15 + ny * ny * 0.95;
      const core = Math.exp(-r2 * 4.4);
      const halo = Math.exp(-r2 * 1.65) * 0.52;
      const edgeFade = Math.max(0, 1 - Math.max(0, Math.hypot(nx, ny) - 0.72) / 0.28);
      const val = Math.min(1, (core + halo * (1 - core)) * edgeFade);
      const b = clampByte(val);
      const o = (row + x) * 4;
      data[o] = b;
      data[o + 1] = b;
      data[o + 2] = b;
      data[o + 3] = 255;
    }
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.name = 'runtime/tire-contact-pocket-128';
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = true;
  tex.colorSpace = THREE.NoColorSpace;
  tex.needsUpdate = true;
  cachedTirePatchTex = tex;
  return tex;
}

/**
 * Q1 Universal Runtime Primitive (`src/runtime/BakedContactShadow.ts`):
 *
 * Physical 1.5-ton vehicle ground contact ambient occlusion plane + steering-aware
 * 4-tire pitch-black contact pockets.
 * - Uses `MeshBasicNodeMaterial` dark-alpha blending with `polygonOffset` and `depthWrite: false`
 *   so it sits flush at `y = 0.0022m` with zero z-fighting, zero MRT issues, and 100% WebGPU/WebGL2 parity.
 * - Eliminates the #1 "floating toy car" tell on concrete, asphalt, and wet-mirror floors.
 */
export async function createBakedContactShadow(
  opts: BakedContactShadowOptions = {},
): Promise<BakedContactShadowHandle> {
  const width = opts.width ?? 2.64;
  const length = opts.length ?? 5.32;
  const centerZ = opts.centerZ ?? 0.0;
  const yOffset = opts.yOffset ?? 0.0022;
  const gamma = opts.gamma ?? 0.85;
  let baseOpacity = opts.opacity ?? 0.92;
  let basePocketOpacity = opts.tirePocketOpacity ?? 0.92;
  const uOpacity = uniform(baseOpacity);
  const uPocketOpacity = uniform(basePocketOpacity);

  let mainTex: THREE.DataTexture;
  if (opts.aoTextureUrl) {
    const img = await loadOfflineImage(opts.aoTextureUrl);
    mainTex = extractDarknessTextureFromImage(img, 'runtime/baked-contact-ao');
  } else {
    mainTex = createProceduralContactShadowTexture(width, length, centerZ, opts.wheels);
  }

  const root = new THREE.Group();
  root.name = 'baked_contact_shadow';

  const mainGeo = new THREE.PlaneGeometry(width, length);
  mainGeo.rotateX(-Math.PI / 2);

  const mainMat = new MeshBasicNodeMaterial();
  mainMat.name = 'runtime/baked-contact-shadow-mat';
  const rawDark = texture(mainTex, uv()).r;
  // Zero-slope S-curve feather at the outer AO rim eliminates any grey halo ring on bright concrete
  // while driving the underbody & wheel-well core smoothly into pitch-black linear-HDR shadow!
  const edgeSmooth = smoothstep(0.07, 0.72, rawDark);
  const coreBoost = pow(edgeSmooth, float(Math.max(0.75, gamma + 0.36)));
  const rEdge = tslLength(uv().sub(0.5).mul(vec2(2.08, 2.06)));
  const radialFeather = float(1).sub(smoothstep(0.68, 0.96, rEdge));
  mainMat.colorNode = vec3(0.001, 0.0012, 0.0016);
  mainMat.opacityNode = clamp(coreBoost.mul(uOpacity).mul(radialFeather), 0.0, 0.988);
  mainMat.transparent = true;
  mainMat.depthWrite = false;
  mainMat.polygonOffset = true;
  mainMat.polygonOffsetFactor = -2;
  mainMat.polygonOffsetUnits = -2;

  const mainMesh = new THREE.Mesh(mainGeo, mainMat);
  mainMesh.name = 'chassis_contact_ao';
  mainMesh.position.set(0, yOffset, centerZ);
  mainMesh.renderOrder = 1;
  mainMesh.castShadow = false;
  mainMesh.receiveShadow = false;
  root.add(mainMesh);

  // Optional individual steering-aware pitch-black tire contact pockets directly hugging each tire patch
  const disposables: Array<{ dispose(): void }> = [mainGeo, mainMat, mainTex];
  const tireMeshes: Partial<Record<'fl' | 'fr' | 'rl' | 'rr', THREE.Mesh>> = {};

  // Track per-tire base positions & individual pocket opacity uniforms for independent wheel clearance modulation
  const wheelSpecsById: Partial<Record<'fl' | 'fr' | 'rl' | 'rr', { x: number; z: number }>> = {};
  const tireOpacityUniforms: Partial<Record<'fl' | 'fr' | 'rl' | 'rr', { value: number }>> = {};

  if (opts.wheels && opts.wheels.length > 0) {
    const pocketTex = getTirePocketTexture();

    for (const w of opts.wheels) {
      const uLocalPocket = uniform(basePocketOpacity);
      const pocketMat = new MeshBasicNodeMaterial();
      pocketMat.name = `runtime/tire-contact-pocket-mat-${w.id}`;
      pocketMat.colorNode = vec3(0.0005, 0.0006, 0.0009);
      pocketMat.opacityNode = clamp(pow(texture(pocketTex, uv()).r, float(0.55)).mul(uLocalPocket), 0.0, 0.994);
      pocketMat.transparent = true;
      pocketMat.depthWrite = false;
      pocketMat.polygonOffset = true;
      pocketMat.polygonOffsetFactor = -3;
      pocketMat.polygonOffsetUnits = -3;
      disposables.push(pocketMat);

      const pw = (w.width ?? 0.29) * 1.72;
      const pl = (w.patchLength ?? 0.30) * 2.15;
      const geo = new THREE.PlaneGeometry(pw, pl);
      geo.rotateX(-Math.PI / 2);
      disposables.push(geo);

      const m = new THREE.Mesh(geo, pocketMat);
      m.name = `tire_contact_pocket_${w.id}`;
      m.position.set(w.x, yOffset + 0.0006, w.z);
      m.renderOrder = 2;
      m.castShadow = false;
      m.receiveShadow = false;
      root.add(m);
      tireMeshes[w.id] = m;
      wheelSpecsById[w.id] = { x: w.x, z: w.z };
      tireOpacityUniforms[w.id] = uLocalPocket;
    }
  }

  const wheelIds: readonly ('fl' | 'fr' | 'rl' | 'rr')[] = ['fl', 'fr', 'rl', 'rr'];

  const setOpacity = (next: number): void => {
    baseOpacity = Math.max(0, Math.min(1.6, next));
    basePocketOpacity = Math.max(0, Math.min(1.6, next * 1.04));
    uOpacity.value = baseOpacity;
    uPocketOpacity.value = basePocketOpacity;
    for (const id of wheelIds) {
      const u = tireOpacityUniforms[id];
      if (u) u.value = basePocketOpacity;
    }
  };

  const updateWheelSteer = (flAngle: number, frAngle: number): void => {
    if (tireMeshes.fl) tireMeshes.fl.rotation.y = flAngle;
    if (tireMeshes.fr) tireMeshes.fr.rotation.y = frAngle;
  };

  const updateFromTelemetry = (
    telemetry: Readonly<VehicleTelemetry>,
    carPos: Readonly<THREE.Vector3>,
    carYaw: number,
  ): void => {
    // 1. Track moving vehicle world X/Z/groundY and heading yaw seamlessly along the road
    root.position.set(carPos.x, carPos.y, carPos.z);
    root.rotation.set(0, carYaw, 0);

    // 2. Attenuate & soften chassis underbody AO smoothly with wheel clearance, upward heave, and explodeFactor
    const meanClearance = Math.max(0, getMeanWheelClearance(telemetry));
    const liftM = Math.max(0, telemetry.heaveM);
    const explode = telemetry.explodeFactor <= 0 ? 0 : telemetry.explodeFactor >= 1 ? 1 : telemetry.explodeFactor;
    const clearanceAtten = Math.exp(-(meanClearance * 3.4 + liftM * 2.2));
    const explodeAtten = Math.max(0.06, 1 - explode * 0.92);
    const combinedAtten = Math.max(0.03, clearanceAtten * explodeAtten);

    uOpacity.value = baseOpacity * combinedAtten;

    // 3. Soften & subtly expand shadow footprint on lift/explode + weight-transfer pitch/roll shift
    const spreadScale = 1 + meanClearance * 0.45 + liftM * 0.35 + explode * 0.16;
    mainMesh.scale.set(spreadScale, 1, spreadScale);
    const shiftX = -telemetry.rollRad * 0.55;
    const shiftZ = telemetry.pitchRad * 0.85;
    mainMesh.position.set(shiftX, yOffset, centerZ + shiftZ);

    // 4. Per-wheel tire pocket clearance attenuation, explode lateral offset & front steering alignment
    const steer = telemetry.steerAngleRad;
    updateWheelSteer(steer, steer);
    for (let i = 0; i < 4; i++) {
      const id = wheelIds[i];
      const m = tireMeshes[id];
      const u = tireOpacityUniforms[id];
      const spec = wheelSpecsById[id];
      if (!m || !u || !spec) continue;
      const wClear = Math.max(0, telemetry.wheelClearance[i]);
      const wComp = telemetry.wheelCompression[i];
      // Slight contact darkening under compression, smooth fade when wheel lifts or car explodes
      const loadBoost = Math.max(0.82, Math.min(1.12, 1 + wComp * 2.2));
      const wAtten = Math.exp(-wClear * 5.2) * Math.max(0, 1 - explode * 1.15);
      u.value = basePocketOpacity * wAtten * loadBoost;
      const isLeft = i === 0 || i === 2;
      const explodeOutX = explode > 0 ? (isLeft ? -0.54 : 0.54) * explode : 0;
      m.position.set(spec.x + explodeOutX, yOffset + 0.0006, spec.z);
    }
  };

  return {
    root,
    setOpacity,
    updateWheelSteer,
    updateFromTelemetry,
    dispose() {
      for (const d of disposables) d.dispose();
    },
  };
}
