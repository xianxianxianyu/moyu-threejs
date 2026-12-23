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
  buildLensCalibrationFixture,
  sunDirectionVector,
  type BuiltLensScene,
} from './lensFixtures';
import { inferContactMode } from './lensChecks';
import type { HeroCameraBasis, RegisteredLensObject } from './lensMetrics';
import {
  isAttachmentKind,
  type AttachmentKind,
  type DatumPerspectiveCamera,
  type DatumSpec,
  type OpticalClass,
  type Vec3Tuple,
} from './types';

export interface CaptureRequest {
  readonly kind: 'fixture' | 'scene';
  readonly fixtureId?: string;
  readonly moduleUrl?: string;
  readonly glbUrl?: string;
  readonly datum?: DatumSpec;
  readonly width: number;
  readonly height: number;
  readonly clayHierarchy?: boolean;
}

export interface BrowserCapturePayload {
  readonly backend: 'WebGPU' | 'WebGL2';
  readonly width: number;
  readonly height: number;
  readonly near: number;
  readonly far: number;
  readonly sunDir0: Vec3Tuple;
  readonly sunDir90: Vec3Tuple;
  readonly heroCamera: HeroCameraBasis;
  readonly usedRenderBeautyHook: boolean;
  readonly registered: readonly RegisteredLensObject[];
  readonly objectIdB64: string;
  readonly albedoB64: string;
  readonly roughMetalB64: string;
  readonly worldNormalB64: string;
  readonly linearDepthB64: string;
  readonly clayB64: string;
  readonly clayHierarchyB64?: string;
  readonly beautyB64: string;
  readonly relight90B64: string;
  readonly oblique45B64: string;
  readonly orthoTopB64: string;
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

/** Exact IEC 61966-2-1 linear RGB -> sRGB TSL node so 8-bit Albedo & visual buffers match sRGB byte specs. */
function linearToSrgbNode(lin: Node<'vec3'> | Node<'color'>): Node<'vec3'> {
  const v = vec3(lin.r, lin.g, lin.b);
  const c = clamp(v, 0, 1);
  const lo = c.mul(12.92);
  const hi = c.pow(1 / 2.4).mul(1.055).sub(0.055);
  return clamp(mix(lo, hi, step(0.0031308, c)), 0, 1);
}

function makePerspCam(spec: DatumPerspectiveCamera, aspect: number): THREE.PerspectiveCamera {
  const cam = new THREE.PerspectiveCamera(spec.fov, aspect, spec.near ?? 0.2, spec.far ?? 180);
  cam.position.set(spec.pos[0], spec.pos[1], spec.pos[2]);
  cam.lookAt(spec.target[0], spec.target[1], spec.target[2]);
  cam.updateMatrixWorld(true);
  cam.updateProjectionMatrix();
  return cam;
}

function extractCameraBasis(cam: THREE.PerspectiveCamera): HeroCameraBasis {
  cam.updateMatrixWorld(true);
  const e = cam.matrixWorld.elements;
  const rx = new THREE.Vector3(e[0], e[1], e[2]).normalize();
  const uy = new THREE.Vector3(e[4], e[5], e[6]).normalize();
  const fz = new THREE.Vector3(-e[8], -e[9], -e[10]).normalize();
  const tanHalfFovY = Math.tan((cam.fov * Math.PI) / 360);
  const tanHalfFovX = tanHalfFovY * cam.aspect;
  return {
    pos: [cam.position.x, cam.position.y, cam.position.z],
    right: [rx.x, rx.y, rx.z],
    up: [uy.x, uy.y, uy.z],
    forward: [fz.x, fz.y, fz.z],
    tanHalfFovX,
    tanHalfFovY,
  };
}

function resolveAttachment(mesh: THREE.Mesh): AttachmentKind {
  const raw = mesh.userData?.attachment ?? mesh.userData?.surfaceKind;
  if (isAttachmentKind(raw)) return raw;
  return 'rest';
}

function isSolidAttachment(kind: AttachmentKind): boolean {
  return kind === 'ground' || kind === 'rest' || kind === 'anchor';
}

function applyDatumAttachmentOverrides(root: THREE.Object3D, datum: DatumSpec): void {
  if (!datum.attachments) return;
  const overrides = datum.attachments;
  root.traverse((obj) => {
    if (obj instanceof THREE.Mesh && overrides[obj.name]) {
      obj.userData.attachment = overrides[obj.name].kind;
      if (overrides[obj.name].parent) {
        obj.userData.supportParent = overrides[obj.name].parent;
      }
    }
  });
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
  if (rec.emissive instanceof THREE.Color && (rec.emissive.r + rec.emissive.g + rec.emissive.b) > 0.6) {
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

interface PostStackLike {
  render: () => void;
}

type CreatePostStackFn = (
  renderer: WebGPURenderer,
  scene: THREE.Scene,
  camera: THREE.Camera,
) => PostStackLike;

function buildRenderBeautyFromPostFactory(factory: CreatePostStackFn): BuiltLensScene['renderBeauty'] {
  const cache = new WeakMap<THREE.Camera, PostStackLike>();
  return (r, s, cam) => {
    let stack = cache.get(cam);
    if (!stack) {
      stack = factory(r, s, cam);
      cache.set(cam, stack);
    }
    stack.render();
  };
}

async function loadTargetScene(req: CaptureRequest, renderer: WebGPURenderer): Promise<BuiltLensScene> {
  if (req.kind === 'fixture') {
    if (!req.fixtureId) throw new Error('Missing fixtureId');
    return buildLensCalibrationFixture(req.fixtureId);
  }
  if (!req.datum) throw new Error('Missing datum in scene capture request');
  const datum = req.datum;

  if (req.moduleUrl) {
    const mod = (await import(/* @vite-ignore */ req.moduleUrl)) as Record<string, unknown>;
    const modPostFactory = [mod.createLensPostStack, mod.createPostStack, mod.createPost].find(
      (f): f is CreatePostStackFn => typeof f === 'function',
    );

    for (const fnName of ['buildLensScene', 'buildScene', 'createScene', 'buildWorld', 'default']) {
      const fn = mod[fnName];
      if (typeof fn === 'function') {
        const res = await (
          fn as (d: DatumSpec, ctx?: { renderer: WebGPURenderer }) => unknown
        )(datum, { renderer });
        if (
          typeof res === 'object' &&
          res !== null &&
          'scene' in res &&
          (res as { scene: unknown }).scene instanceof THREE.Scene
        ) {
          const typed = res as {
            scene: THREE.Scene;
            root?: THREE.Object3D;
            setSunAzimuthDeg?: (az: number) => void;
            onRelight?: (
              sunAzimuthDeg: number,
              sunElevationDeg: number,
              renderer: WebGPURenderer,
            ) => void | Promise<void>;
            renderBeauty?: (
              renderer: WebGPURenderer,
              scene: THREE.Scene,
              camera: THREE.Camera,
            ) => void | Promise<void>;
            postStack?: PostStackLike;
            createPostStack?: CreatePostStackFn;
            toneMappingExposure?: number;
            dispose?: () => void;
          };

          const rootObj = typed.root ?? typed.scene;
          applyDatumAttachmentOverrides(rootObj, datum);

          let renderBeauty = typed.renderBeauty;
          if (!renderBeauty && typed.postStack && typeof typed.postStack.render === 'function') {
            const ps = typed.postStack;
            renderBeauty = () => {
              ps.render();
            };
          } else if (!renderBeauty && typeof typed.createPostStack === 'function') {
            renderBeauty = buildRenderBeautyFromPostFactory(typed.createPostStack);
          } else if (!renderBeauty && modPostFactory) {
            renderBeauty = buildRenderBeautyFromPostFactory(modPostFactory);
          }

          return {
            scene: typed.scene,
            root: rootObj,
            datum,
            setSunAzimuthDeg:
              typed.setSunAzimuthDeg ??
              ((az) => rotateSceneDirectionalLights(typed.scene, az, datum.sun.elevationDeg)),
            onRelight: typed.onRelight,
            renderBeauty,
            toneMappingExposure: typed.toneMappingExposure,
            dispose: typed.dispose,
          };
        }
        if (res instanceof THREE.Object3D) {
          const scene = res instanceof THREE.Scene ? res : new THREE.Scene();
          if (!(res instanceof THREE.Scene)) scene.add(res);
          applyDatumAttachmentOverrides(res, datum);
          ensureDefaultSunRig(scene, datum);
          return {
            scene,
            root: res,
            datum,
            setSunAzimuthDeg: (az) => rotateSceneDirectionalLights(scene, az, datum.sun.elevationDeg),
            renderBeauty: modPostFactory ? buildRenderBeautyFromPostFactory(modPostFactory) : undefined,
          };
        }
      }
    }
  }

  if (req.glbUrl) {
    const loader = new GLTFLoader();
    const gltf = await loader.loadAsync(req.glbUrl);
    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x9fb8d4);
    applyDatumAttachmentOverrides(gltf.scene, datum);
    scene.add(gltf.scene);
    ensureDefaultSunRig(scene, datum);
    return {
      scene,
      root: gltf.scene,
      datum,
      setSunAzimuthDeg: (az) => rotateSceneDirectionalLights(scene, az, datum.sun.elevationDeg),
    };
  }

  throw new Error('Scene request provided neither moduleUrl nor glbUrl');
}

function ensureDefaultSunRig(scene: THREE.Scene, datum: DatumSpec): void {
  let hasDir = false;
  scene.traverse((o) => {
    if (o instanceof THREE.DirectionalLight) hasDir = true;
  });
  if (hasDir) return;

  const hemi = new THREE.HemisphereLight(0xbcd6f5, 0x6b6054, 1.0);
  const sun = new THREE.DirectionalLight(0xfff0d6, 2.4);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  const dir = sunDirectionVector(datum.sun.azimuthDeg, datum.sun.elevationDeg);
  sun.position.copy(dir).multiplyScalar(25);
  scene.add(hemi, sun);
}

function rotateSceneDirectionalLights(scene: THREE.Scene, azimuthDeg: number, elevationDeg: number): void {
  const dir = sunDirectionVector(azimuthDeg, elevationDeg);
  scene.traverse((obj) => {
    if (obj instanceof THREE.DirectionalLight && obj.intensity >= 1.0) {
      const dist = Math.max(15, obj.position.distanceTo(obj.target.position));
      obj.position.copy(obj.target.position).addScaledVector(dir, dist);
      obj.updateMatrixWorld(true);
      obj.shadow.needsUpdate = true;
    }
  });
}

let sharedRenderer: WebGPURenderer | null = null;
let activeBackendLabel: 'WebGPU' | 'WebGL2' = 'WebGPU';

async function getRenderer(width: number, height: number): Promise<WebGPURenderer> {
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
  }
  sharedRenderer.setPixelRatio(1);
  sharedRenderer.setSize(width, height, false);
  return sharedRenderer;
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

async function captureTarget(req: CaptureRequest): Promise<BrowserCapturePayload> {
  const { width, height } = req;
  const renderer = await getRenderer(width, height);
  const built = await loadTargetScene(req, renderer);
  const { scene, root, datum } = built;
  scene.updateMatrixWorld(true);

  const aspect = width / height;
  const heroCam = makePerspCam(datum.cameras.hero, aspect);
  const heroCameraBasis = extractCameraBasis(heroCam);
  const obliqueCam = makePerspCam(datum.cameras.oblique_45, aspect);

  const ot = datum.cameras.ortho_top;
  const halfH = ot.orthoHalfHeight;
  const halfW = halfH * aspect;
  const orthoCam = new THREE.OrthographicCamera(
    -halfW,
    halfW,
    halfH,
    -halfH,
    ot.near ?? 0.5,
    ot.far ?? 120,
  );
  orthoCam.position.set(ot.pos[0], ot.pos[1], ot.pos[2]);
  orthoCam.lookAt(ot.target[0], ot.target[1], ot.target[2]);
  orthoCam.updateMatrixWorld(true);
  orthoCam.updateProjectionMatrix();

  // Enumerate 100% of visible meshes with deterministic 24-bit integer IDs (1..M)
  const meshes: THREE.Mesh[] = [];
  root.traverse((obj) => {
    if (obj instanceof THREE.Mesh && obj.visible) {
      meshes.push(obj);
    }
  });

  const origMaterials = new Map<THREE.Mesh, THREE.Material | THREE.Material[]>();
  const registered: RegisteredLensObject[] = [];

  meshes.forEach((mesh, index) => {
    const objectId = index + 1;
    origMaterials.set(mesh, mesh.material);
    const primaryMat = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
    const matName = primaryMat?.name || primaryMat?.type || 'default_material';
    const opticalClass = primaryMat ? inferOpticalClass(primaryMat) : 'dielectric';
    const attachment = resolveAttachment(mesh);
    const contactMode = inferContactMode(
      mesh.name || `unnamed_mesh_${objectId}`,
      matName,
      attachment,
      opticalClass,
      mesh.userData?.contactMode,
    );
    const box = new THREE.Box3().setFromObject(mesh);
    const center = new THREE.Vector3();
    box.getCenter(center);
    registered.push({
      objectId,
      mesh: mesh.name || `unnamed_mesh_${objectId}`,
      material: matName,
      opticalClass,
      isSolid: isSolidAttachment(attachment),
      attachment,
      contactMode,
      worldPos: [
        Math.round(center.x * 1000) / 1000,
        Math.round(center.y * 1000) / 1000,
        Math.round(center.z * 1000) / 1000,
      ],
    });
  });

  // RenderTarget 1: samples = 0 (strictly un-aliased exact data AOVs, zero post-processing distortion)
  const rtData = new THREE.RenderTarget(width, height, {
    samples: 0,
    minFilter: THREE.NearestFilter,
    magFilter: THREE.NearestFilter,
    format: THREE.RGBAFormat,
    type: THREE.UnsignedByteType,
    depthBuffer: true,
  });

  // Offscreen 2D canvas to read the AgX-tonemapped, sRGB screen canvas synchronously after render()
  const readbackCanvas = document.createElement('canvas');
  readbackCanvas.width = width;
  readbackCanvas.height = height;
  const readbackCtx = readbackCanvas.getContext('2d', { willReadFrequently: true });
  if (!readbackCtx) throw new Error('Failed to acquire 2D canvas readback context');

  const origBg = scene.background;
  const disposableMats: THREE.Material[] = [];
  const disposableGeoms: THREE.BufferGeometry[] = [];

  const renderDataPass = async (
    assignMaterial: (mesh: THREE.Mesh, reg: RegisteredLensObject, origMat: THREE.Material) => THREE.Material,
    clearHex = 0x000000,
  ): Promise<Uint8Array> => {
    scene.background = new THREE.Color(clearHex);
    renderer.toneMapping = THREE.NoToneMapping;
    renderer.outputColorSpace = THREE.LinearSRGBColorSpace;

    meshes.forEach((mesh, idx) => {
      const orig = origMaterials.get(mesh)!;
      const single = Array.isArray(orig) ? orig[0] : orig;
      const m = assignMaterial(mesh, registered[idx], single);
      disposableMats.push(m);
      mesh.material = m;
    });

    renderer.setRenderTarget(rtData);
    renderer.clear(true, true, true);
    renderer.render(scene, heroCam);
    const pixels = await readTargetPixelsTopDown(renderer, rtData, width, height);
    return pixels;
  };

  const applyAlphaCutout = (
    overrideMat: MeshBasicNodeMaterial | MeshStandardNodeMaterial,
    origMat: THREE.Material,
  ): void => {
    const rec = origMat as unknown as {
      alphaTest?: number;
      opacityNode?: Node<'float'> | null;
      alphaTestNode?: Node<'float'> | null;
      alphaMap?: THREE.Texture | null;
      map?: THREE.Texture | null;
    };
    const cutVal = typeof rec.alphaTest === 'number' && rec.alphaTest > 0 ? rec.alphaTest : 0;
    if (cutVal <= 0 && !rec.alphaTestNode) return;
    if (rec.opacityNode) {
      overrideMat.opacityNode = rec.opacityNode;
    } else if (rec.alphaMap) {
      overrideMat.opacityNode = texture(rec.alphaMap).g;
    } else if (rec.map) {
      overrideMat.opacityNode = texture(rec.map).a;
    }
    if (rec.alphaTestNode) {
      overrideMat.alphaTestNode = rec.alphaTestNode;
    }
    overrideMat.alphaTest = cutVal > 0 ? cutVal : 0.5;
  };

  // 1. ObjectID AOV (exact 24-bit integer ID, 0 MSAA bleed)
  const objectIdRgba = await renderDataPass((_mesh, reg, origMat) => {
    const r = ((reg.objectId >> 16) & 0xff) / 255;
    const g = ((reg.objectId >> 8) & 0xff) / 255;
    const b = (reg.objectId & 0xff) / 255;
    const m = new MeshBasicNodeMaterial({ side: origMat.side });
    applyAlphaCutout(m, origMat);
    m.outputNode = vec4(float(r), float(g), float(b), float(1));
    return m;
  }, 0x000000);

  // Skip unused Albedo/RoughMetal passes when running Gate 2 `--clay-hierarchy`
  const albedoRgba = req.clayHierarchy
    ? new Uint8Array(0)
    : await renderDataPass((_mesh, _reg, origMat) => {
        const m = new MeshBasicNodeMaterial({ side: origMat.side });
        applyAlphaCutout(m, origMat);
        const rec = origMat as unknown as {
          colorNode?: Node<'vec3'> | null;
          color?: THREE.Color;
          map?: THREE.Texture | null;
          userData?: { albedoNode?: Node<'vec3'> };
        };
        let linCol: Node<'vec3'> | Node<'color'>;
        if (rec.userData?.albedoNode) {
          linCol = rec.userData.albedoNode;
        } else if (rec.colorNode) {
          linCol = rec.colorNode;
        } else if (rec.map) {
          const base = rec.color ? colorToVec3Node(rec.color) : vec3(1, 1, 1);
          linCol = texture(rec.map).rgb.mul(base);
        } else if (rec.color) {
          linCol = colorToVec3Node(rec.color);
        } else {
          linCol = colorToVec3Node(0x808080);
        }
        m.outputNode = vec4(linearToSrgbNode(linCol), float(1));
        return m;
      }, 0x000000);

  // 3. Roughness / Metalness / OpticalClass AOV
  const roughMetalRgba = req.clayHierarchy
    ? new Uint8Array(0)
    : await renderDataPass((_mesh, reg, origMat) => {
        const m = new MeshBasicNodeMaterial({ side: origMat.side });
        applyAlphaCutout(m, origMat);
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
        m.outputNode = vec4(clamp(rNode, 0, 1), clamp(mNode, 0, 1), float(classByteNorm(reg.opticalClass)), float(1));
        return m;
      }, 0x000000);

  // 4. WorldNormal AOV (includes Mikkelsen TSL normalNode / normalMap perturbations!)
  const worldNormalRgba = await renderDataPass((_mesh, _reg, origMat) => {
    const m = new MeshBasicNodeMaterial({ side: origMat.side });
    applyAlphaCutout(m, origMat);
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
  }, 0x8080ff);

  // 5. LinearDepth AOV (16-bit metric depth packed into R=hi, G=lo, B=preview)
  const near = heroCam.near;
  const far = heroCam.far;
  const linearDepthRgba = await renderDataPass((_mesh, _reg, origMat) => {
    const m = new MeshBasicNodeMaterial({ side: origMat.side });
    applyAlphaCutout(m, origMat);
    const zNorm = clamp(positionView.z.negate().sub(near).div(far - near), 0, 1);
    const z16 = zNorm.mul(65535.0).floor();
    const hi = z16.div(256.0).floor().div(255.0);
    const lo = z16.sub(z16.div(256.0).floor().mul(256.0)).div(255.0);
    m.outputNode = vec4(hi, lo, float(1).sub(zNorm), float(1));
    return m;
  }, 0xffffff);

  const nextAnimationFrame = (): Promise<void> =>
    new Promise((resolve) => {
      requestAnimationFrame(() => resolve());
    });

  const readScreenCanvasRgba = (): Uint8Array => {
    readbackCtx.clearRect(0, 0, width, height);
    readbackCtx.drawImage(renderer.domElement, 0, 0, width, height);
    const imgData = readbackCtx.getImageData(0, 0, width, height);
    return new Uint8Array(imgData.data.buffer, imgData.data.byteOffset, imgData.data.byteLength);
  };

  const prepareVisualOutputState = (): void => {
    renderer.toneMapping = THREE.AgXToneMapping;
    renderer.toneMappingExposure = built.toneMappingExposure ?? 1.0;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.setRenderTarget(null);
  };

  // Raw visual render without post-processing (strictly used for Clay & secondary orthographic/overview diagnostics)
  const renderRawVisualPass = async (cam: THREE.Camera): Promise<Uint8Array> => {
    await nextAnimationFrame();
    prepareVisualOutputState();
    renderer.render(scene, cam);
    return readScreenCanvasRgba();
  };

  // Beauty visual render invoking scene's exported AdaptivePostStack / renderBeauty hook when provided!
  // Awaiting requestAnimationFrame advances WebGPURenderer's internal NodeFrame.frameId so PassNode re-renders cleanly.
  const usedRenderBeautyHook = typeof built.renderBeauty === 'function';
  const renderBeautyPass = async (cam: THREE.Camera): Promise<Uint8Array> => {
    await nextAnimationFrame();
    prepareVisualOutputState();
    if (built.renderBeauty) {
      await built.renderBeauty(renderer, scene, cam);
    } else {
      renderer.render(scene, cam);
    }
    return readScreenCanvasRgba();
  };

  // 6. Clay AOV (neutral matte studio clay + crisp 3D structural dihedral crease lines — ZERO post-processing!)
  scene.background = new THREE.Color(0xd7dde5);
  const clayMat = new MeshStandardNodeMaterial({
    name: 'diagnostic_matte_clay',
    color: 0xb7b5af,
    roughness: 0.82,
    metalness: 0.0,
  });
  disposableMats.push(clayMat);

  const edgeLineMat = new THREE.LineBasicMaterial({
    color: 0x1e242b,
    transparent: true,
    opacity: 0.82,
  });
  disposableMats.push(edgeLineMat);
  const edgeOverlays: Array<{ host: THREE.Mesh; lines: THREE.LineSegments }> = [];

  const clayCutoutMats = new Map<THREE.Material, THREE.Material>();
  for (const mesh of meshes) {
    const orig = origMaterials.get(mesh)!;
    const single = Array.isArray(orig) ? orig[0] : orig;
    const cutRec = single as unknown as { alphaTest?: number; alphaTestNode?: Node<'float'> | null };
    if ((typeof cutRec.alphaTest === 'number' && cutRec.alphaTest > 0) || cutRec.alphaTestNode) {
      let cutClay = clayCutoutMats.get(single);
      if (!cutClay) {
        const cm = new MeshStandardNodeMaterial({
          name: 'diagnostic_matte_clay_cutout',
          color: 0xb7b5af,
          roughness: 0.82,
          metalness: 0.0,
          side: single.side,
        });
        applyAlphaCutout(cm, single);
        disposableMats.push(cm);
        clayCutoutMats.set(single, cm);
        cutClay = cm;
      }
      mesh.material = cutClay;
    } else {
      mesh.material = clayMat;
    }
    const edgesGeom = new THREE.EdgesGeometry(mesh.geometry, 18);
    disposableGeoms.push(edgesGeom);
    const lines = new THREE.LineSegments(edgesGeom, edgeLineMat);
    lines.renderOrder = 2;
    mesh.add(lines);
    edgeOverlays.push({ host: mesh, lines });
  }

  built.setSunAzimuthDeg(datum.sun.azimuthDeg);
  const clayRgba = await renderRawVisualPass(heroCam);

  for (const { host, lines } of edgeOverlays) {
    host.remove(lines);
  }

  // Restore original materials & background
  scene.background = origBg;
  for (const mesh of meshes) {
    mesh.material = origMaterials.get(mesh)!;
  }

  let clayHierarchyRgba: Uint8Array | undefined;
  let beautyRgba: Uint8Array;
  let relight90Rgba: Uint8Array;
  let oblique45Rgba: Uint8Array;
  let orthoTopRgba: Uint8Array;

  if (req.clayHierarchy) {
    // Gate 2 `--clay-hierarchy`: neutral #808080 dielectric clay (roughness 0.78, metalness 0.0)
    // preserving live lights, shadows, aoNode / WorldCouplingField overhead occlusion, fog/mist & post stack!
    const clayHierarchyMats = new Map<THREE.Material, THREE.Material>();
    for (const mesh of meshes) {
      const orig = origMaterials.get(mesh)!;
      const single = Array.isArray(orig) ? orig[0] : orig;
      let hierMat = clayHierarchyMats.get(single);
      if (!hierMat) {
        const rec = single as unknown as {
          aoNode?: Node<'float'> | null;
          alphaMap?: THREE.Texture | null;
          alphaTest?: number;
          userData?: {
            aoNode?: Node<'float'>;
            overheadOcclusionNode?: Node<'float'>;
          };
        };
        const m = new MeshStandardNodeMaterial({
          name: 'diagnostic_clay_hierarchy',
          color: 0x808080,
          roughness: 0.78,
          metalness: 0.0,
          side: single.side,
        });
        const preservedAo =
          rec.aoNode ?? rec.userData?.aoNode ?? rec.userData?.overheadOcclusionNode ?? null;
        if (preservedAo) {
          m.aoNode = preservedAo;
        }
        applyAlphaCutout(m, single);
        disposableMats.push(m);
        clayHierarchyMats.set(single, m);
        hierMat = m;
      }
      mesh.material = hierMat;
    }

    built.setSunAzimuthDeg(datum.sun.azimuthDeg);
    await built.onRelight?.(datum.sun.azimuthDeg, datum.sun.elevationDeg, renderer);

    await nextAnimationFrame();
    prepareVisualOutputState();
    if (built.renderBeauty) {
      await built.renderBeauty(renderer, scene, heroCam);
    } else {
      renderer.render(scene, heroCam);
    }
    clayHierarchyRgba = await renderBeautyPass(heroCam);
    beautyRgba = clayHierarchyRgba;
    relight90Rgba = new Uint8Array(0);
    oblique45Rgba = new Uint8Array(0);
    orthoTopRgba = new Uint8Array(0);

    for (const mesh of meshes) {
      mesh.material = origMaterials.get(mesh)!;
    }
  } else {
    // 7. Beauty (Hero via AdaptivePostStack / renderBeauty hook; Oblique 45 & Ortho Top) at baseline sun azimuth
    built.setSunAzimuthDeg(datum.sun.azimuthDeg);
    await built.onRelight?.(datum.sun.azimuthDeg, datum.sun.elevationDeg, renderer);

    // Warmup pass to flush shadow maps & MRT post-processing pipeline cleanly before pixel readback
    await nextAnimationFrame();
    prepareVisualOutputState();
    if (built.renderBeauty) {
      await built.renderBeauty(renderer, scene, heroCam);
    } else {
      renderer.render(scene, heroCam);
    }

    beautyRgba = await renderBeautyPass(heroCam);
    oblique45Rgba = await renderRawVisualPass(obliqueCam);
    orthoTopRgba = await renderRawVisualPass(orthoCam);

    // 8. Relight (+90deg sun azimuth) — invokes onRelight (for synchronous HDR PMREM sky re-bake) + renderBeauty!
    const relightAz = datum.sun.azimuthDeg + 90;
    built.setSunAzimuthDeg(relightAz);
    await built.onRelight?.(relightAz, datum.sun.elevationDeg, renderer);

    await nextAnimationFrame();
    prepareVisualOutputState();
    if (built.renderBeauty) {
      await built.renderBeauty(renderer, scene, heroCam);
    } else {
      renderer.render(scene, heroCam);
    }
    relight90Rgba = await renderBeautyPass(heroCam);
  }

  // Restore sun & cleanup
  const relightAz = datum.sun.azimuthDeg + 90;
  built.setSunAzimuthDeg(datum.sun.azimuthDeg);
  await built.onRelight?.(datum.sun.azimuthDeg, datum.sun.elevationDeg, renderer);
  built.dispose?.();
  renderer.setRenderTarget(null);
  rtData.dispose();
  for (const m of disposableMats) m.dispose();
  for (const g of disposableGeoms) g.dispose();

  const sun0 = sunDirectionVector(datum.sun.azimuthDeg, datum.sun.elevationDeg);
  const sun90 = sunDirectionVector(relightAz, datum.sun.elevationDeg);

  return {
    backend: activeBackendLabel,
    width,
    height,
    near,
    far,
    sunDir0: [sun0.x, sun0.y, sun0.z],
    sunDir90: [sun90.x, sun90.y, sun90.z],
    heroCamera: heroCameraBasis,
    usedRenderBeautyHook,
    registered,
    objectIdB64: uint8ToBase64(objectIdRgba),
    albedoB64: albedoRgba.length > 0 ? uint8ToBase64(albedoRgba) : '',
    roughMetalB64: roughMetalRgba.length > 0 ? uint8ToBase64(roughMetalRgba) : '',
    worldNormalB64: uint8ToBase64(worldNormalRgba),
    linearDepthB64: uint8ToBase64(linearDepthRgba),
    clayB64: uint8ToBase64(clayRgba),
    clayHierarchyB64: clayHierarchyRgba ? uint8ToBase64(clayHierarchyRgba) : undefined,
    beautyB64: uint8ToBase64(beautyRgba),
    relight90B64: relight90Rgba.length > 0 ? uint8ToBase64(relight90Rgba) : '',
    oblique45B64: oblique45Rgba.length > 0 ? uint8ToBase64(oblique45Rgba) : '',
    orthoTopB64: orthoTopRgba.length > 0 ? uint8ToBase64(orthoTopRgba) : '',
  };
}

declare global {
  interface Window {
    __LENS_HARNESS__?: {
      ready: boolean;
      captureTarget: (req: CaptureRequest) => Promise<BrowserCapturePayload>;
    };
  }
}

window.__LENS_HARNESS__ = {
  ready: true,
  captureTarget,
};
