import * as THREE from 'three';
import { 
    createKeepersShrine, createStoneCourtyard, createStoneLantern,
    createBronzeCauldron, createTempleGate, createBambooGrove,
    createGnarledPine, createMossyBoulders 
} from '../../../assets';
import { createMaterial } from '../../../core/layerStack';

export function buildScene() {
    const scene = new THREE.Scene();

    const hemiLight = new THREE.HemisphereLight(0x5b7699, 0x2a221b, 1.0);
    scene.add(hemiLight);

    const moonLight = new THREE.DirectionalLight(0x8fb2d9, 2.2);
    moonLight.position.set(-15, 25, -15);
    moonLight.castShadow = true;
    moonLight.shadow.mapSize.width = 2048;
    moonLight.shadow.mapSize.height = 2048;
    moonLight.shadow.camera.left = -20;
    moonLight.shadow.camera.right = 20;
    moonLight.shadow.camera.top = 20;
    moonLight.shadow.camera.bottom = -20;
    moonLight.shadow.bias = -0.001;
    scene.add(moonLight);

    scene.fog = new THREE.FogExp2(0x1f313d, 0.02);
    scene.background = new THREE.Color(0x1f313d);

    const courtyard = createStoneCourtyard();
    scene.add(courtyard);

    const shrine = createKeepersShrine();
    shrine.position.set(0, 2.6, 12);
    scene.add(shrine);

    const gate = createTempleGate();
    gate.position.set(0, 2.6, 18);
    scene.add(gate);

    const cauldron = createBronzeCauldron();
    cauldron.position.set(0, 0.1, 2);
    scene.add(cauldron);

    const lantern1 = createStoneLantern();
    lantern1.position.set(-3.5, 0.3, 6);
    scene.add(lantern1);

    const lantern2 = createStoneLantern();
    lantern2.position.set(3.5, 0.3, 6);
    scene.add(lantern2);

    const lantern3 = createStoneLantern();
    lantern3.position.set(-3.5, 2.0, 10);
    scene.add(lantern3);

    const lantern4 = createStoneLantern();
    lantern4.position.set(3.5, 2.0, 10);
    scene.add(lantern4);

    const bamboo = createBambooGrove();
    scene.add(bamboo);

    const pine1 = createGnarledPine();
    pine1.position.set(-9, 1, 4);
    scene.add(pine1);

    const pine2 = createGnarledPine();
    pine2.position.set(9, 1, 8);
    scene.add(pine2);

    const boulders = createMossyBoulders();
    boulders.children.forEach(c => {
        if (Math.abs(c.position.x) < 4.5) {
            c.position.x = c.position.x > 0 ? c.position.x + 5 : c.position.x - 5;
        }
    });
    scene.add(boulders);

    // Soft ground mist plane
    const mistGeo = new THREE.PlaneGeometry(30, 30);
    const canvas = document.createElement('canvas');
    canvas.width = 256; canvas.height = 256;
    const ctx = canvas.getContext('2d')!;
    const grad = ctx.createRadialGradient(128,128,0, 128,128,128);
    grad.addColorStop(0, 'rgba(255,255,255, 0.15)');
    grad.addColorStop(1, 'rgba(255,255,255, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0,0,256,256);
    const mistTex = new THREE.CanvasTexture(canvas);
    const mistMat = new THREE.MeshBasicMaterial({
        map: mistTex, transparent: true, depthWrite: false, opacity: 0.15, color: 0x8fb2d9
    });
    const mist = new THREE.Mesh(mistGeo, mistMat);
    mist.rotation.x = -Math.PI / 2;
    mist.position.set(0, 0.5, 16);
    scene.add(mist);

    const godRayGeo = new THREE.ConeGeometry(5, 40, 32);
    const godRayMat = new THREE.MeshBasicMaterial({ 
        color: 0xffb347, 
        transparent: true, 
        opacity: 0.08,
        blending: THREE.AdditiveBlending,
        depthWrite: false
    });
    const godRay = new THREE.Mesh(godRayGeo, godRayMat);
    godRay.position.set(-10, 20, 15);
    godRay.rotation.set(Math.PI/4, 0, -Math.PI/4);
    scene.add(godRay);

    return scene;
}

export function buildLookdevSheet() {
    const scene = new THREE.Scene();

    const hemiLight = new THREE.HemisphereLight(0x5b7699, 0x2a221b, 1.0);
    scene.add(hemiLight);

    const light = new THREE.DirectionalLight(0xffffff, 2.5);
    light.position.set(5, 5, 5);
    scene.add(light);
    
    const fillLight = new THREE.DirectionalLight(0x8fb2d9, 1.0);
    fillLight.position.set(-5, 3, -5);
    scene.add(fillLight);

    const mats = [
        'weathered-mossy-stone',
        'wet-flagstone',
        'patinated-bronze',
        'aged-temple-wood'
    ];

    const geo = new THREE.SphereGeometry(1, 64, 64);

    mats.forEach((matName, i) => {
        const mat = createMaterial(matName);
        const mesh = new THREE.Mesh(geo, mat);
        mesh.position.x = (i - 1.5) * 2.5;
        scene.add(mesh);
    });

    return scene;
}
