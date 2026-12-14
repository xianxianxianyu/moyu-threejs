import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import {
  cameraViewMatrix,
  clamp,
  float,
  mix,
  normalMap,
  normalWorld,
  positionView,
  step,
  texture,
  transformNormalByInverseViewMatrix,
  vec3,
  vec4,
} from 'three/tsl';
import {
  MeshBasicNodeMaterial,
  MeshStandardNodeMaterial,
  WebGPURenderer,
  type Node,
} from 'three/webgpu';
import {
  ASSET_TIER1_VIEWS,
  ASSET_TIER2_VIEWS,
  buildAssetSelfTestFixture,
  createNeutralD65LookDevRig,
  framePerspectiveCameraForBox,
  type AssetVerificationTier,
  type NeutralD65LookDevRig,
  type TileAxis,
} from './assetRig';
import type { OpticalClass, Vec3Tuple } from './types';

export interface AssetCaptureRequest {
  readonly kind: 'fixture' | 'asset';
  readonly fixtureId?: string;
  readonly glbUrl?: string;
  readonly moduleUrl?: string;
  readonly tier: AssetVerificationTier;
  readonly pitchM?: number;
  readonly tileAxis?: TileAxis;
  readonly width: number;
  readonly height: number;
}

export interface SerializedAssetViewBuffers {
  readonly viewId: string;
  readonly label: string;
  readonly width: number;
  readonly height: number;
  readonly near: number;
  readonly far: number;
  readonly objectMaskB64: string;
  readonly albedoB64: string;
  readonly roughMetalB64: string;
  readonly worldNormalB64: string;
  readonly linearDepthB64: string;
  readonly clayB64: string;
  readonly beautyB64: string;
}

export interface SerializedAssetSeamBuffers {
  readonly width: number;
  readonly height: number;
  readonly mmPerPx: number;
  readonly near: number;
  readonly far: number;
  readonly objectIdB64: string;
  readonly linearDepthB64: string;
}

export interface AssetBrowserCapturePayload {
  readonly backend: 'WebGPU' | 'WebGL2';
  readonly boundingDimsM: Vec3Tuple;
  readonly pitchM: number;
  readonly tileAxis: TileAxis;
  readonly views: readonly SerializedAssetViewBuffers[];
  readonly seamBuffers?: SerializedAssetSeamBuffers;
}

function uint8ToBase64(bytes: Uint8Array): string {
  const CHUNK = 0x8000;
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i += CHUNK) {
    const slice = bytes.subarray(i, Math.min(bytes.length, i + CHUNK));
    parts.push(String.fromCharCode(...slice));
  }
  return btoa(parts.join(''));
}

function flipRowsVertically(src: Uint8Array, width: number, height: number): Uint8Array {
  const out = new Uint8Array(src.length);
  const rowBytes = width * 4;
  for (let y = 0; y < height; y++) {
    const srcOff = (height - 1 - y) * rowBytes;
    const dstOff = y * rowBytes;
    out.set(src.subarray(srcOff, srcOff + rowBytes), dstOff);
  }
  return out;
}

function colorToVec3Node(col: THREE.Color | number): Node<'vec3'> {
  const c = typeof col === 'number' ? new THREE.Color(col) : col;
  return vec3(c.r, c.g, c.b);
}

function linearToSrgbNode(lin: Node<'vec3'> | Node<'color'>): Node<'vec3'> {
  const v = vec3(lin.r, lin.g, lin.b);
  const c = clamp(v, 0, 1);
  const lo = c.mul(12.92);
  const hi = c.pow(1 / 2.4).mul(1.055).sub(0.055);
  return clamp(mix(lo, hi, step(0.0031308, c)), 0, 1);
}

function inferOpticalClass(mat: THREE.Material): OpticalClass {
  const explicit = mat.userData?.opticalClass;
  if (
    explicit === 'dielectric' ||
    explicit === 'metal' ||
    explicit === 'transmissive' ||
    explicit === 'emissive'
  ) {
    return explicit;
  }
  const rec = mat as unknown as Record<string, unknown>;
  if (mat.transparent && typeof rec.opacity === 'number' && rec.opacity < 0.85) return 'transmissive';
  if (typeof rec.transmission === 'number' && rec.transmission > 0.35) return 'transmissive';
  if (rec.emissive instanceof THREE.Color && rec.emissive.r + rec.emissive.g + rec.emissive.b > 0.6) {
    return 'emissive';
  }
  if (typeof rec.metalness === 'number' && rec.metalness >= 0.85) return 'metal';
  return 'dielectric';
}

function classByteNorm(cls: OpticalClass): number {
  switch (cls) {
    case 'dielectric':
      return 0;
    case 'metal':
      return 85 / 255;
    case 'transmissive':
      return 170 / 255;
    case 'emissive':
      return 1;
  }
}

let sharedRenderer: WebGPURenderer | null = null;
let sharedLookDevRig: NeutralD65LookDevRig | null = null;
let activeBackendLabel: 'WebGPU' | 'WebGL2' = 'WebGPU';

async function getRendererAndRig(
  width: number,
  height: number,
): Promise<{ renderer: WebGPURenderer; rig: NeutralD65LookDevRig }> {
  if (!sharedRenderer) {
    const q = new URLSearchParams(location.search);
    const forceWebGL = q.get('backend') === 'webgl';
    sharedRenderer = new WebGPURenderer({
      antialias: true,
      forceWebGL,
    });
    await sharedRenderer.init();
    sharedRenderer.shadowMap.enabled = true;
    const be = sharedRenderer.backend as unknown as { isWebGLBackend?: boolean };
    activeBackendLabel = be.isWebGLBackend ? 'WebGL2' : 'WebGPU';
    document.body.innerHTML = '';
    document.body.appendChild(sharedRenderer.domElement);
    sharedLookDevRig = createNeutralD65LookDevRig(sharedRenderer);
  }
  sharedRenderer.setPixelRatio(1);
  sharedRenderer.setSize(width, height, false);
  return { renderer: sharedRenderer, rig: sharedLookDevRig! };
}

async function readTargetPixelsTopDown(
  renderer: WebGPURenderer,
  rt: THREE.RenderTarget,
  width: number,
  height: number,
): Promise<Uint8Array> {
  const raw = await renderer.readRenderTargetPixelsAsync(rt, 0, 0, width, height);
  const bytes =
    raw instanceof Uint8Array
      ? raw
      : new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength);
  return activeBackendLabel === 'WebGL2' ? flipRowsVertically(bytes, width, height) : new Uint8Array(bytes);
}

async function loadAssetObject(req: AssetCaptureRequest): Promise<THREE.Object3D> {
  if (req.kind === 'fixture') {
    if (!req.fixtureId) throw new Error('Missing fixtureId');
    return buildAssetSelfTestFixture(req.fixtureId);
  }
  if (req.glbUrl) {
    const loader = new GLTFLoader();
    const gltf = await loader.loadAsync(req.glbUrl);
    return gltf.scene;
  }
  if (req.moduleUrl) {
    const mod = (await import(/* @vite-ignore */ req.moduleUrl)) as Record<string, unknown>;
    for (const fnName of ['buildAsset', 'createAsset', 'buildScene', 'createScene', 'default']) {
      const fn = mod[fnName];
      if (typeof fn === 'function') {
        const res = await (fn as () => unknown)();
        if (res instanceof THREE.Object3D) return res;
        if (
          typeof res === 'object' &&
          res !== null &&
          'root' in res &&
          (res as { root: unknown }).root instanceof THREE.Object3D
        ) {
          return (res as { root: THREE.Object3D }).root;
        }
      } else if (fn instanceof THREE.Object3D) {
        return fn;
      }
    }
  }
  throw new Error('Asset capture request provided neither fixtureId, glbUrl, nor valid moduleUrl');
}

function normalizeAssetOrigin(obj: THREE.Object3D): THREE.Box3 {
  obj.updateMatrixWorld(true);
  const rawBox = new THREE.Box3().setFromObject(obj);
  const c = new THREE.Vector3();
  rawBox.getCenter(c);
  obj.position.set(obj.position.x - c.x, obj.position.y - rawBox.min.y, obj.position.z - c.z);
  obj.updateMatrixWorld(true);
  return new THREE.Box3().setFromObject(obj);
}

function cloneAssetForBay(src: THREE.Object3D, bayId: number): THREE.Object3D {
  const cloned = src.clone(true);
  cloned.traverse((o) => {
    if (o instanceof THREE.Mesh) {
      o.userData = { ...o.userData, __bayId: bayId };
    }
  });
  return cloned;
}

async function captureAssetViews(req: AssetCaptureRequest): Promise<AssetBrowserCapturePayload> {
  const { width, height, tier } = req;
  const { renderer, rig } = await getRendererAndRig(width, height);

  const assetRoot = await loadAssetObject(req);
  const singleBox = normalizeAssetOrigin(assetRoot);
  const size = new THREE.Vector3();
  singleBox.getSize(size);
  const boundingDimsM: Vec3Tuple = [size.x, size.y, size.z];
  const tileAxis: TileAxis = req.tileAxis ?? 'x';
  const pitchM = req.pitchM ?? (tileAxis === 'x' ? size.x : size.z);

  const scene = new THREE.Scene();
  rig.applyToScene(scene);

  const bay0 = cloneAssetForBay(assetRoot, 1);
  const bayNeg = cloneAssetForBay(assetRoot, 3);
  const bayPos = cloneAssetForBay(assetRoot, 2);
  if (tileAxis === 'x') {
    bayNeg.position.x -= pitchM;
    bayPos.position.x += pitchM;
  } else {
    bayNeg.position.z -= pitchM;
    bayPos.position.z += pitchM;
  }

  scene.add(bay0, bayNeg, bayPos);
  bayNeg.visible = false;
  bayPos.visible = false;
  scene.updateMatrixWorld(true);

  const allMeshes: THREE.Mesh[] = [];
  const origMaterials = new Map<THREE.Mesh, THREE.Material | THREE.Material[]>();
  for (const bay of [bay0, bayNeg, bayPos]) {
    bay.traverse((o) => {
      if (o instanceof THREE.Mesh) {
        allMeshes.push(o);
        origMaterials.set(o, o.material);
      }
    });
  }

  const rtData = new THREE.RenderTarget(width, height, {
    samples: 0,
    minFilter: THREE.NearestFilter,
    magFilter: THREE.NearestFilter,
    format: THREE.RGBAFormat,
    type: THREE.UnsignedByteType,
    depthBuffer: true,
  });

  const readbackCanvas = document.createElement('canvas');
  readbackCanvas.width = width;
  readbackCanvas.height = height;
  const readbackCtx = readbackCanvas.getContext('2d', { willReadFrequently: true });
  if (!readbackCtx) throw new Error('Failed to acquire 2D canvas readback context');

  const disposableMats: THREE.Material[] = [];
  const disposableGeoms: THREE.BufferGeometry[] = [];
  const clayMat = new MeshStandardNodeMaterial({
    name: 'asset_diagnostic_clay',
    color: 0xb8bcc2,
    roughness: 0.78,
    metalness: 0.0,
  });
  const edgeLineMat = new THREE.LineBasicMaterial({
    color: 0x1e242b,
    transparent: true,
    opacity: 0.85,
  });
  disposableMats.push(clayMat, edgeLineMat);

  const nextAnimationFrame = (): Promise<void> =>
    new Promise((resolve) => requestAnimationFrame(() => resolve()));

  const readScreenCanvasRgba = (w: number, h: number): Uint8Array => {
    readbackCtx.clearRect(0, 0, w, h);
    readbackCtx.drawImage(renderer.domElement, 0, 0, w, h);
    const imgData = readbackCtx.getImageData(0, 0, w, h);
    return new Uint8Array(imgData.data.buffer, imgData.data.byteOffset, imgData.data.byteLength);
  };

  const renderDataPass = async (
    cam: THREE.Camera,
    targetRt: THREE.RenderTarget,
    pw: number,
    ph: number,
    assignMat: (mesh: THREE.Mesh, origMat: THREE.Material) => THREE.Material,
    clearHex = 0x000000,
  ): Promise<Uint8Array> => {
    scene.background = new THREE.Color(clearHex);
    renderer.toneMapping = THREE.NoToneMapping;
    renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
    for (const mesh of allMeshes) {
      const orig = origMaterials.get(mesh)!;
      const single = Array.isArray(orig) ? orig[0] : orig;
      const m = assignMat(mesh, single);
      disposableMats.push(m);
      mesh.material = m;
    }
    renderer.setRenderTarget(targetRt);
    renderer.clear(true, true, true);
    renderer.render(scene, cam);
    return readTargetPixelsTopDown(renderer, targetRt, pw, ph);
  };

  const presetList = tier === 'tier1' ? ASSET_TIER1_VIEWS : ASSET_TIER2_VIEWS;
  const viewsOut: SerializedAssetViewBuffers[] = [];
  const aspect = width / height;

  for (const preset of presetList) {
    const showTiling = Boolean(preset.isTilingView);
    bayNeg.visible = showTiling;
    bayPos.visible = showTiling;
    scene.updateMatrixWorld(true);

    const activeBox = new THREE.Box3().setFromObject(bay0);
    if (showTiling) {
      activeBox.union(new THREE.Box3().setFromObject(bayNeg));
      activeBox.union(new THREE.Box3().setFromObject(bayPos));
    }
    const center = new THREE.Vector3();
    activeBox.getCenter(center);

    const cam = framePerspectiveCameraForBox(
      activeBox,
      preset.azimuthDeg,
      preset.elevationDeg,
      preset.fovDeg,
      aspect,
      showTiling ? 1.18 : 1.24,
    );
    const near = cam.near;
    const far = cam.far;

    const objectMaskRgba = await renderDataPass(
      cam,
      rtData,
      width,
      height,
      (_mesh, origMat) => {
        const m = new MeshBasicNodeMaterial({ side: origMat.side });
        m.outputNode = vec4(float(1), float(1), float(1), float(1));
        return m;
      },
      0x000000,
    );

    const albedoRgba = await renderDataPass(
      cam,
      rtData,
      width,
      height,
      (_mesh, origMat) => {
        const m = new MeshBasicNodeMaterial({ side: origMat.side });
        const rec = origMat as unknown as {
          colorNode?: Node<'vec3'> | null;
          color?: THREE.Color;
          map?: THREE.Texture | null;
          userData?: { albedoNode?: Node<'vec3'> };
        };
        let linCol: Node<'vec3'> | Node<'color'>;
        if (rec.userData?.albedoNode) linCol = rec.userData.albedoNode;
        else if (rec.colorNode) linCol = rec.colorNode;
        else if (rec.map) {
          const base = rec.color ? colorToVec3Node(rec.color) : vec3(1, 1, 1);
          linCol = texture(rec.map).rgb.mul(base);
        } else if (rec.color) linCol = colorToVec3Node(rec.color);
        else linCol = colorToVec3Node(0x808080);
        m.outputNode = vec4(linearToSrgbNode(linCol), float(1));
        return m;
      },
      0x000000,
    );

    const roughMetalRgba = await renderDataPass(
      cam,
      rtData,
      width,
      height,
      (_mesh, origMat) => {
        const m = new MeshBasicNodeMaterial({ side: origMat.side });
        const cls = inferOpticalClass(origMat);
        const rec = origMat as unknown as {
          roughnessNode?: Node<'float'> | null;
          metalnessNode?: Node<'float'> | null;
          roughness?: number;
          metalness?: number;
          userData?: { roughnessNode?: Node<'float'>; metalnessNode?: Node<'float'> };
        };
        const rNode =
          rec.userData?.roughnessNode ??
          rec.roughnessNode ??
          float(typeof rec.roughness === 'number' ? rec.roughness : 0.5);
        const mNode =
          rec.userData?.metalnessNode ??
          rec.metalnessNode ??
          float(typeof rec.metalness === 'number' ? rec.metalness : 0.0);
        m.outputNode = vec4(clamp(rNode, 0, 1), clamp(mNode, 0, 1), float(classByteNorm(cls)), float(1));
        return m;
      },
      0x000000,
    );

    const worldNormalRgba = await renderDataPass(
      cam,
      rtData,
      width,
      height,
      (_mesh, origMat) => {
        const m = new MeshBasicNodeMaterial({ side: origMat.side });
        const rec = origMat as unknown as {
          normalNode?: Node<'vec3'> | null;
          normalMap?: THREE.Texture | null;
          userData?: { normalNode?: Node<'vec3'> };
        };
        const customViewNormal = rec.userData?.normalNode ?? rec.normalNode;
        let nWorld: Node<'vec3'>;
        if (customViewNormal) {
          nWorld = transformNormalByInverseViewMatrix(customViewNormal, cameraViewMatrix).normalize();
        } else if (rec.normalMap) {
          nWorld = transformNormalByInverseViewMatrix(normalMap(texture(rec.normalMap)), cameraViewMatrix).normalize();
        } else {
          nWorld = normalWorld.normalize();
        }
        m.outputNode = vec4(clamp(nWorld.mul(0.5).add(0.5), 0, 1), float(1));
        return m;
      },
      0x8080ff,
    );

    const linearDepthRgba = await renderDataPass(
      cam,
      rtData,
      width,
      height,
      (_mesh, origMat) => {
        const m = new MeshBasicNodeMaterial({ side: origMat.side });
        const zNorm = clamp(positionView.z.negate().sub(near).div(far - near), 0, 1);
        const z16 = zNorm.mul(65535.0).floor();
        const hi = z16.div(256.0).floor().div(255.0);
        const lo = z16.sub(z16.div(256.0).floor().mul(256.0)).div(255.0);
        m.outputNode = vec4(hi, lo, float(1).sub(zNorm), float(1));
        return m;
      },
      0xffffff,
    );

    // Visual passes: Neutral D65 Key/Fill + PhysicalSkyPMREM
    rig.orientForCamera(cam.position, center);
    scene.background = new THREE.Color(0xd2d6dc);

    // Clay + Crease Edges pass
    const overlays: Array<{ host: THREE.Mesh; lines: THREE.LineSegments }> = [];
    for (const mesh of allMeshes) {
      if (!mesh.visible) continue;
      mesh.material = clayMat;
      const edgesGeom = new THREE.EdgesGeometry(mesh.geometry, 18);
      disposableGeoms.push(edgesGeom);
      const lines = new THREE.LineSegments(edgesGeom, edgeLineMat);
      lines.renderOrder = 2;
      mesh.add(lines);
      overlays.push({ host: mesh, lines });
    }
    await nextAnimationFrame();
    renderer.setRenderTarget(null);
    renderer.toneMapping = THREE.AgXToneMapping;
    renderer.toneMappingExposure = 1.0;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.render(scene, cam);
    const clayRgba = readScreenCanvasRgba(width, height);

    for (const { host, lines } of overlays) host.remove(lines);

    // D65 Material pass
    for (const mesh of allMeshes) mesh.material = origMaterials.get(mesh)!;
    await nextAnimationFrame();
    renderer.setRenderTarget(null);
    renderer.toneMapping = THREE.AgXToneMapping;
    renderer.toneMappingExposure = 1.0;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.render(scene, cam);
    const beautyRgba = readScreenCanvasRgba(width, height);

    viewsOut.push({
      viewId: preset.id,
      label: preset.label,
      width,
      height,
      near,
      far,
      objectMaskB64: uint8ToBase64(objectMaskRgba),
      albedoB64: uint8ToBase64(albedoRgba),
      roughMetalB64: uint8ToBase64(roughMetalRgba),
      worldNormalB64: uint8ToBase64(worldNormalRgba),
      linearDepthB64: uint8ToBase64(linearDepthRgba),
      clayB64: uint8ToBase64(clayRgba),
      beautyB64: uint8ToBase64(beautyRgba),
    });
  }

  // Tier-2 Dedicated 1.000 mm/px Orthographic 3-Bay Seam Pass (Bay 0 = ID 1, Bay +1 = ID 2)
  let seamBuffers: SerializedAssetSeamBuffers | undefined;
  if (tier === 'tier2') {
    bayNeg.visible = false;
    bay0.visible = true;
    bayPos.visible = true;
    scene.updateMatrixWorld(true);

    const seamW = 512;
    const seamH = 384;
    const rtSeam = new THREE.RenderTarget(seamW, seamH, {
      samples: 0,
      minFilter: THREE.NearestFilter,
      magFilter: THREE.NearestFilter,
      format: THREE.RGBAFormat,
      type: THREE.UnsignedByteType,
      depthBuffer: true,
    });

    const b0Box = new THREE.Box3().setFromObject(bay0);
    const b0Center = new THREE.Vector3();
    b0Box.getCenter(b0Center);
    const joinCoord = pitchM * 0.5;

    // Choose vertical seam window center from meshes near the join plane so open/tall canopies focus on solid join
    let seamY = b0Center.y;
    const tmpBox = new THREE.Box3();
    let bestSpan = -1;
    bay0.traverse((o) => {
      if (!(o instanceof THREE.Mesh)) return;
      tmpBox.setFromObject(o);
      const maxEdge = tileAxis === 'x' ? tmpBox.max.x : tmpBox.max.z;
      if (Math.abs(maxEdge - joinCoord) < 0.25) {
        const ySpan = tmpBox.max.y - tmpBox.min.y;
        if (ySpan > bestSpan) {
          bestSpan = ySpan;
          seamY = 0.5 * (tmpBox.min.y + tmpBox.max.y);
        }
      }
    });

    // Exact 1.000 mm/px orthographic frustum (`halfW = 0.256m -> 0.512m / 512px = 1.000mm/px`)
    const halfW = 0.256;
    const halfH = halfW * (seamH / seamW);
    const seamNear = 0.1;
    const seamFar = Math.max(8, (tileAxis === 'x' ? size.z : size.x) * 2 + 6);
    const seamCam = new THREE.OrthographicCamera(-halfW, halfW, halfH, -halfH, seamNear, seamFar);

    if (tileAxis === 'x') {
      seamCam.position.set(joinCoord, seamY, b0Box.max.z + 2.0);
      seamCam.lookAt(joinCoord, seamY, b0Center.z);
    } else {
      seamCam.position.set(b0Box.min.x - 2.0, seamY, joinCoord);
      seamCam.lookAt(b0Center.x, seamY, joinCoord);
    }
    seamCam.updateMatrixWorld(true);
    seamCam.updateProjectionMatrix();

    const objectIdRgba = await renderDataPass(
      seamCam,
      rtSeam,
      seamW,
      seamH,
      (mesh, origMat) => {
        const bayId = Number(mesh.userData?.__bayId ?? 1);
        const r = ((bayId >> 16) & 0xff) / 255;
        const g = ((bayId >> 8) & 0xff) / 255;
        const b = (bayId & 0xff) / 255;
        const m = new MeshBasicNodeMaterial({ side: origMat.side });
        m.outputNode = vec4(float(r), float(g), float(b), float(1));
        return m;
      },
      0x000000,
    );

    const linearDepthRgba = await renderDataPass(
      seamCam,
      rtSeam,
      seamW,
      seamH,
      (_mesh, origMat) => {
        const m = new MeshBasicNodeMaterial({ side: origMat.side });
        const zNorm = clamp(positionView.z.negate().sub(seamNear).div(seamFar - seamNear), 0, 1);
        const z16 = zNorm.mul(65535.0).floor();
        const hi = z16.div(256.0).floor().div(255.0);
        const lo = z16.sub(z16.div(256.0).floor().mul(256.0)).div(255.0);
        m.outputNode = vec4(hi, lo, float(1).sub(zNorm), float(1));
        return m;
      },
      0xffffff,
    );

    rtSeam.dispose();
    seamBuffers = {
      width: seamW,
      height: seamH,
      mmPerPx: (halfW * 2 * 1000) / seamW,
      near: seamNear,
      far: seamFar,
      objectIdB64: uint8ToBase64(objectIdRgba),
      linearDepthB64: uint8ToBase64(linearDepthRgba),
    };
  }

  for (const mesh of allMeshes) mesh.material = origMaterials.get(mesh)!;
  renderer.setRenderTarget(null);
  rtData.dispose();
  for (const m of disposableMats) m.dispose();
  for (const g of disposableGeoms) g.dispose();

  return {
    backend: activeBackendLabel,
    boundingDimsM,
    pitchM,
    tileAxis,
    views: viewsOut,
    seamBuffers,
  };
}

declare global {
  interface Window {
    __ASSET_HARNESS__?: {
      ready: boolean;
      captureAssetViews: (req: AssetCaptureRequest) => Promise<AssetBrowserCapturePayload>;
    };
  }
}

window.__ASSET_HARNESS__ = {
  ready: true,
  captureAssetViews,
};
