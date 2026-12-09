import * as THREE from 'three';
import { WebGPURenderer } from 'three/webgpu';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

export async function initRuntime(container: HTMLElement) {
  const urlParams = new URLSearchParams(window.location.search);
  const forceWebGL = urlParams.has('backend') && urlParams.get('backend') === 'webgl';
  const isCapture = urlParams.has('capture');

  const renderer = new WebGPURenderer({ antialias: true, alpha: false, forceWebGL });
  renderer.setPixelRatio(isCapture ? 1 : window.devicePixelRatio);
  
  if (isCapture) {
    renderer.setSize(1280, 720);
    Object.assign(renderer.domElement.style, {
        width: '1280px',
        height: '720px',
        display: 'block'
    });
    // Hide UI overlays
    const style = document.createElement('style');
    style.innerHTML = '#ui-layer { display: none !important; } body { margin: 0; overflow: hidden; background: #000; }';
    document.head.appendChild(style);
  } else {
    renderer.setSize(window.innerWidth, window.innerHeight);
    Object.assign(renderer.domElement.style, {
        width: '100vw',
        height: '100vh',
        display: 'block'
    });
  }

  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.0;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  
  container.appendChild(renderer.domElement);
  await renderer.init();
  
  (window as any).__RENDER_META__ = {
    backend: (renderer.backend as any).isWebGLBackend ? 'webgl2' : 'webgpu',
    lint: (window as any).__LINT_WARNINGS__ || [],
    consoleErrors: []
  };

  const scene = new THREE.Scene();

  const camera = new THREE.PerspectiveCamera(35, isCapture ? 1280/720 : window.innerWidth / window.innerHeight, 0.1, 1000);
  camera.position.set(8, 6, 8);

  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;

  window.addEventListener('error', (e) => {
    (window as any).__RENDER_META__.consoleErrors.push(e.message);
  });
  
  // Custom dark twilight-forest PMREMGenerator environment map
  const pmremGenerator = new THREE.PMREMGenerator(renderer as any);
  pmremGenerator.compileEquirectangularShader();
  // We can create a simple gradient canvas for env map
  const envCanvas = document.createElement('canvas');
  envCanvas.width = 512;
  envCanvas.height = 256;
  const ctx = envCanvas.getContext('2d')!;
  const grd = ctx.createLinearGradient(0, 0, 0, 256);
  grd.addColorStop(0, '#0a111a'); // zenith
  grd.addColorStop(0.5, '#1f313d'); // horizon
  grd.addColorStop(0.6, '#2a2a20'); // warm ambient bounce ground
  grd.addColorStop(1, '#050505'); // ground
  ctx.fillStyle = grd;
  ctx.fillRect(0, 0, 512, 256);
  const envTex = new THREE.CanvasTexture(envCanvas);
  envTex.colorSpace = THREE.SRGBColorSpace;
  const envMap = pmremGenerator.fromEquirectangular(envTex).texture;
  scene.environment = envMap;

  // Fog and sky dome will be configured per scene tokens, but we can set defaults
  scene.fog = new THREE.FogExp2(0x1f313d, 0.02);
  scene.background = new THREE.Color(0x1f313d); // Fallback background

  return { renderer, scene, camera, controls, pmremGenerator };
}
