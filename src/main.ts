import { initRuntime } from './core/runtime';
import { buildScene } from './scenes/001-ramen-onsen/v1/scene';
import { createMaterial } from './core/layerStack';
import * as THREE from 'three';

async function bootstrap() {
  const { renderer, scene, camera, controls } = await initRuntime(document.body);
  (window as any).__SCENE__ = scene;
  (window as any).__CAMERA__ = camera;
  
  const urlParams = new URLSearchParams(window.location.search);
  const isLookDev = urlParams.has('lookdev');
  const lookdevSheet = urlParams.has('lookdevSheet');
  
  const hud = document.getElementById('hud')!;
  if (urlParams.has('capture')) {
      hud.style.display = 'none';
  } else {
      hud.innerText = `Backend: ${(window as any).__RENDER_META__.backend}`;
  }

  if (isLookDev) {
    const matId = urlParams.get('lookdev')!;
    const mat = createMaterial(matId);
    const sphere = new THREE.Mesh(new THREE.SphereGeometry(2, 64, 64), mat);
    scene.add(sphere);

    const ambient = new THREE.AmbientLight(0xffffff, 0.5);
    scene.add(ambient);
    const dlight = new THREE.DirectionalLight(0xffffff, 2.0);
    dlight.position.set(5, 5, 5);
    scene.add(dlight);
    const hemi = new THREE.HemisphereLight('#ffffff', '#444444', 1.0);
    scene.add(hemi);

    camera.position.set(0, 0, 8);
    camera.lookAt(0, 0, 0);
  } else if (lookdevSheet) {
    const ids = ['soft-clay', 'glazed-ceramic', 'matte-wood', 'jelly-broth'];
    ids.forEach((id, i) => {
        const mat = createMaterial(id);
        const sphere = new THREE.Mesh(new THREE.SphereGeometry(1, 64, 64), mat);
        sphere.position.x = (i - 1.5) * 2.5;
        scene.add(sphere);
    });

    const ambient = new THREE.AmbientLight(0xffffff, 0.5);
    scene.add(ambient);
    const dlight = new THREE.DirectionalLight(0xffffff, 2.0);
    dlight.position.set(5, 5, 5);
    scene.add(dlight);
    const hemi = new THREE.HemisphereLight('#ffffff', '#444444', 1.0);
    scene.add(hemi);

    camera.position.set(0, 0, 10);
    camera.lookAt(0, 0, 0);
  } else {
    buildScene(scene);

    const view = urlParams.get('view');
    if (view === 'top45') {
      camera.position.set(6, 12, 6);
    } else if (view === 'closeup') {
      camera.position.set(0, 2.5, 3.5);
    } else {
      // hero default
      camera.position.set(8, 6, 8);
    }
    camera.lookAt(0, 1.5, 0);
  }

  controls.target.copy(camera.lookAt as any || new THREE.Vector3(0, 1.5, 0)); // Actually lookAt doesn't store target, but we set it manually
  if (isLookDev || lookdevSheet) {
    controls.target.set(0,0,0);
  } else {
    const view = urlParams.get('view');
    if (view === 'closeup') {
        controls.target.set(0, 2.5, 0);
        camera.lookAt(0, 2.5, 0);
    } else {
        controls.target.set(0, 1.5, 0);
        camera.lookAt(0, 1.5, 0);
    }
  }
  controls.update();

  controls.update();
  // Force multiple renders
  renderer.render(scene, camera);
  requestAnimationFrame(() => {
    renderer.render(scene, camera);
    requestAnimationFrame(() => {
        renderer.render(scene, camera);
        (window as any).__RENDER_READY__ = true;
    });
  });
}

bootstrap().catch(e => console.error(e));
