import * as THREE from 'three';
import { WebGPURenderer } from 'three/webgpu';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

export async function initRuntime(container: HTMLElement) {
  const renderer = new WebGPURenderer({ antialias: true, alpha: true });
  renderer.setPixelRatio(window.devicePixelRatio);
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  container.appendChild(renderer.domElement);

  await renderer.init();
  
  (window as any).__RENDER_META__ = {
    backend: (renderer.backend as any).isWebGLBackend ? 'webgl2' : 'webgpu',
    lint: (window as any).__LINT_WARNINGS__ || [],
    consoleErrors: []
  };

  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#f0f0f0');
  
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
