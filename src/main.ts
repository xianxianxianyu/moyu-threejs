import { initRuntime } from './core/runtime';
import { buildScene as buildSceneRamen } from './scenes/001-ramen-onsen/v1/scene';
import { buildScene as buildSceneWukongV1, buildLookdevSheet as buildLookdevSheetWukongV1 } from './scenes/002-wukong-blackwind-shrine/v1/scene';
import { buildScene as buildSceneWukongV2, buildLookdevSheet as buildLookdevSheetWukongV2 } from './scenes/002-wukong-blackwind-shrine/v2/scene';
import { buildScene as buildSceneWukongV3, buildLookdevSheet as buildLookdevSheetWukongV3 } from './scenes/002-wukong-blackwind-shrine/v3/scene';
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
        let customScene;
        if (round === 'v3') customScene = buildLookdevSheetWukongV3();
        else if (round === 'v2') customScene = buildLookdevSheetWukongV2();
        else customScene = buildLookdevSheetWukongV1();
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
        let wukongScene;
        if (round === 'v3') wukongScene = buildSceneWukongV3();
        else if (round === 'v2') wukongScene = buildSceneWukongV2();
        else wukongScene = buildSceneWukongV1();
        scene.add(wukongScene);
    } else {
        buildSceneRamen(scene);
    }

    const view = urlParams.get('view');
    let target = new THREE.Vector3(0, 1.5, 0);

    if (sceneId === '002-wukong-blackwind-shrine') {
        if (round === 'v3') {
            if (view === 'top45') {
                camera.position.set(9.5, 9.5, 13.5);
                target.set(0, 2.2, -1.5);
            } else if (view === 'closeup') {
                camera.position.set(-1.8, 3.2, 11.5); 
                target.set(0, 2.8, 10.0); // look at censer body which is now at 0, 2.7, 10
            } else { // hero
                camera.position.set(0, 3.1, -1.5); // was asking for pos:[0,3.1,12.5] target:[0,3.1,-2.5] wait, shrine is at +12. 
                // In my scene shrine is at z=12. So +z is back. Camera at 12.5 looking -z? No, steps go from z=5 to z=10.
                // Let's do camera at z=-1.5 looking at z=12
                camera.position.set(0, 3.1, -1.5);
                target.set(0, 3.1, 12.5);
                camera.fov = 46;
                camera.updateProjectionMatrix();
            }
        } else {
            if (view === 'top45') {
                camera.position.set(12, 11.5, 13.5);
                target.set(0, 1.5, -1.0);
            } else if (view === 'closeup') {
                camera.position.set(-1.8, 1.4, 4.0);
                target.set(0, 0.5, 2.0); 
            } else { // hero
                camera.position.set(0, 0.6, -1);
                target.set(0, 2.6, 12);
                camera.fov = 42;
                camera.updateProjectionMatrix();
            }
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
