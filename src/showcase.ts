import * as THREE from 'three';
import { WebGPURenderer } from 'three/webgpu';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { buildScene } from './scenes/002-wukong-blackwind-shrine/v3/scene';

let renderer: WebGPURenderer, scene: THREE.Scene, camera: THREE.PerspectiveCamera, controls: OrbitControls;
let mood = 'twilight';

async function init() {
    renderer = new WebGPURenderer({ antialias: true, forceWebGL: true }); // use webgl fallback for wider compat in showcase
    renderer.setPixelRatio(window.devicePixelRatio);
    renderer.setSize(window.innerWidth, window.innerHeight);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.2;
    renderer.shadowMap.enabled = true;
    document.body.appendChild(renderer.domElement);

    scene = buildScene();
    
    camera = new THREE.PerspectiveCamera(46, window.innerWidth / window.innerHeight, 0.1, 1000);
    
    controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.maxPolarAngle = Math.PI / 2 + 0.1; // clamped above ground
    controls.minDistance = 2;
    controls.maxDistance = 30;

    await renderer.init();
    
    (window as any).setCamera('hero');

    window.addEventListener('resize', () => {
        camera.aspect = window.innerWidth / window.innerHeight;
        camera.updateProjectionMatrix();
        renderer.setSize(window.innerWidth, window.innerHeight);
    });

    const clock = new THREE.Clock();

    function animate() {
        requestAnimationFrame(animate);
        const t = clock.getElapsedTime();
        
        scene.traverse((obj) => {
            if ((obj as THREE.PointLight).isPointLight) {
                const pl = obj as THREE.PointLight;
                if (pl.color.getHex() === 0xffb347 || pl.color.getHex() === 0xff9c3b) {
                    pl.intensity = 1.0 + Math.sin(t * 10 + pl.position.x) * 0.1;
                }
            }
            if ((obj as THREE.Points).isPoints) {
                const pos = (obj as THREE.Points).geometry.attributes.position;
                for (let i = 0; i < pos.count; i++) {
                    let y = pos.getY(i) + 0.01;
                    if (y > 3.0) y = 1.0;
                    pos.setY(i, y);
                    pos.setX(i, pos.getX(i) + Math.sin(t + y) * 0.005);
                }
                pos.needsUpdate = true;
            }
        });

        controls.update();
        renderer.render(scene, camera);
    }
    animate();
}

(window as any).setCamera = (preset: string) => {
    if (!camera) return;
    if (preset === 'hero') {
        camera.position.set(0, 3.1, -1.5);
        controls.target.set(0, 3.1, 12.5);
    } else if (preset === 'censer') {
        camera.position.set(-1.8, 3.2, 11.5);
        controls.target.set(0, 2.8, 10.0);
    } else if (preset === 'steps') {
        camera.position.set(-2, 1.5, 4);
        controls.target.set(0, 2.0, 12);
    } else if (preset === 'aerial') {
        camera.position.set(9.5, 12.5, 13.5);
        controls.target.set(0, 2.2, -1.5);
    }
    controls.update();
};

(window as any).toggleMood = () => {
    mood = mood === 'twilight' ? 'dawn' : 'twilight';
    scene.traverse(obj => {
        if ((obj as THREE.DirectionalLight).isDirectionalLight) {
            const dl = obj as THREE.DirectionalLight;
            if (dl.intensity > 1.5) { // the moon
                if (mood === 'dawn') {
                    dl.color.setHex(0xffeebb);
                    dl.intensity = 3.0;
                } else {
                    dl.color.setHex(0x8fb2d9);
                    dl.intensity = 2.2;
                }
            }
        }
    });
};

init().catch(console.error);
