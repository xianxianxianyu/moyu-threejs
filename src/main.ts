import { initRuntime } from './core/runtime';
import { buildScene } from './scenes/001-ramen-onsen/v1/scene';
import { createMaterial } from './core/layerStack';
import * as THREE from 'three';

async function bootstrap() {
  const { renderer, scene, camera, controls } = await initRuntime(document.body);
  
  const urlParams = new URLSearchParams(window.location.search);
  const isLookDev = urlParams.has('lookdev');
  const lookdevSheet = urlParams.has('lookdevSheet');
  
  if (isLookDev) {
    const matId = urlParams.get('lookdev')!;
    const mat = createMaterial(matId);
    const sphere = new THREE.Mesh(new THREE.SphereGeometry(2, 64, 64), mat);
    scene.add(sphere);
    
    const ambient = new THREE.AmbientLight(0xffffff, 1.0);
    scene.add(ambient);
    const dlight = new THREE.DirectionalLight(0xffffff, 2.0);
    dlight.position.set(5, 5, 5);
    scene.add(dlight);
  } else if (lookdevSheet) {
    const ids = ['soft-clay', 'glazed-ceramic', 'matte-wood', 'jelly-broth'];
    ids.forEach((id, i) => {
        const mat = createMaterial(id);
        const sphere = new THREE.Mesh(new THREE.SphereGeometry(1, 64, 64), mat);
        sphere.position.x = (i - 1.5) * 2.5;
        scene.add(sphere);
    });
    const ambient = new THREE.AmbientLight(0xffffff, 1.0);
    scene.add(ambient);
    const dlight = new THREE.DirectionalLight(0xffffff, 2.0);
    dlight.position.set(5, 5, 5);
    scene.add(dlight);
  } else {
    buildScene(scene);
  }

  const view = urlParams.get('view');
  if (view === 'top45') {
    camera.position.set(5, 10, 5);
  } else if (view === 'closeup') {
    camera.position.set(0, 2, 4);
  } else {
    // hero default
    camera.position.set(8, 6, 8);
  }
  camera.lookAt(0, 1, 0);
  controls.target.set(0, 1, 0);
  controls.update();

  const hud = document.getElementById('hud')!;
  hud.innerText = `Backend: ${(window as any).__RENDER_META__.backend}`;

  renderer.setAnimationLoop(() => {
    controls.update();
    renderer.render(scene, camera);
  });

  // Signal Playwright
  setTimeout(() => {
    (window as any).__RENDER_READY__ = true;
  }, 1000);
}

bootstrap().catch(e => console.error(e));
