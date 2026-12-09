import * as THREE from 'three';
import { WebGPURenderer } from 'three/webgpu';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

import designSystem from '../design-system/clay-diorama.json';

export async function initRuntime(container: HTMLElement) {
  const urlParams = new URLSearchParams(window.location.search);
  const forceWebGL = urlParams.has('backend') && urlParams.get('backend') === 'webgl';

  const renderer = new WebGPURenderer({ antialias: true, alpha: false, forceWebGL });
  renderer.setPixelRatio(window.devicePixelRatio);
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.0;
  
  Object.assign(renderer.domElement.style, {
      width: '100vw',
      height: '100vh',
      display: 'block'
  });
  
  container.appendChild(renderer.domElement);

  await renderer.init();
  
  (window as any).__RENDER_META__ = {
    backend: (renderer.backend as any).isWebGLBackend ? 'webgl2' : 'webgpu',
    lint: (window as any).__LINT_WARNINGS__ || [],
    consoleErrors: []
  };

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(designSystem.palette['soft-white']);
  
  
  
  
  const camera = new THREE.PerspectiveCamera(35, window.innerWidth / window.innerHeight, 0.1, 100);
  camera.position.set(8, 6, 8);

  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;

  // Global error handler
  window.addEventListener('error', (e) => {
    (window as any).__RENDER_META__.consoleErrors.push(e.message);
  });

  return { renderer, scene, camera, controls };
}
