import { initRuntime } from './core/runtime';
import { buildScene as buildSceneRamen } from './scenes/001-ramen-onsen/v1/scene';
import { buildScene as buildSceneWukongV1, buildLookdevSheet as buildLookdevSheetWukongV1 } from './scenes/002-wukong-blackwind-shrine/v1/scene';
import { buildScene as buildSceneWukongV2, buildLookdevSheet as buildLookdevSheetWukongV2 } from './scenes/002-wukong-blackwind-shrine/v2/scene';
import { createMaterial } from './core/layerStack';
import * as THREE from 'three';

async function bootstrap() {
  const { renderer, scene, camera, controls } = await initRuntime(document.body);
  (window as any).__SCENE__ = scene;
  (window as any).__CAMERA__ = camera;
  
  const urlParams = new URLSearchParams(window.location.search);
  const isLookDev = urlParams.has('lookdev');
  const lookdevSheet = urlParams.has('lookdevSheet');
  const sceneId = urlParams.get('scene') || '001-ramen-onsen';
  const round = urlParams.get('round') || 'v1';
  
  const hud = document.getElementById('hud');
  if (hud) {
    if (urlParams.has('capture')) {
        hud.style.display = 'none';
    } else {
        hud.innerText = `Backend: ${(window as any).__RENDER_META__.backend}`;
    }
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
    if (sceneId === '002-wukong-blackwind-shrine') {
        const customScene = round === 'v2' ? buildLookdevSheetWukongV2() : buildLookdevSheetWukongV1();
        scene.add(customScene);
    } else {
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
    }
    camera.position.set(0, 0, 10);
    camera.lookAt(0, 0, 0);
  } else {
    if (sceneId === '002-wukong-blackwind-shrine') {
        const wukongScene = round === 'v2' ? buildSceneWukongV2() : buildSceneWukongV1();
        scene.add(wukongScene);
    } else {
        buildSceneRamen(scene);
    }

    const view = urlParams.get('view');
    let target = new THREE.Vector3(0, 1.5, 0);

    if (sceneId === '002-wukong-blackwind-shrine') {
        if (view === 'top45') {
            camera.position.set(12, 11.5, 13.5);
            target.set(0, 1.5, -1.0);
        } else if (view === 'closeup') {
            camera.position.set(-1.8, 1.4, 4.0);
            target.set(0, 0.5, 2.0); // look at censer body
        } else { // hero
            camera.position.set(0, 2.4, -4); // wait, censer is at z=2, shrine at z=12. So steps are going +z. Camera should be at z=-2 looking +z.
            target.set(0, 2.2, 11);
        }
    } else {
        if (view === 'top45') {
            camera.position.set(6, 12, 6);
        } else if (view === 'closeup') {
            camera.position.set(0, 2.5, 3.5);
            target.set(0, 2.5, 0);
        } else {
            camera.position.set(8, 6, 8);
        }
    }
    
    // adjust hero camera properly for wukong
    if (sceneId === '002-wukong-blackwind-shrine' && (!view || view === 'hero')) {
        camera.position.set(0, 0.6, -1);
        target.set(0, 2.6, 12);
        camera.fov = 42;
        camera.updateProjectionMatrix();
    }

    camera.lookAt(target);
    controls.target.copy(target);
  }

  if (isLookDev || lookdevSheet) {
    controls.target.set(0,0,0);
  }
  controls.update();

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
