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

    scene.fog = new THREE.FogExp2(0x1f313d, 0.025);
    
    // PMREM procedural twilight sky
    const canvas = document.createElement('canvas');
    canvas.width = 512; canvas.height = 512;
    const ctx = canvas.getContext('2d')!;
    const grad = ctx.createLinearGradient(0, 0, 0, 512);
    grad.addColorStop(0, '#0a111a'); // zenith
    grad.addColorStop(0.45, '#1f313d'); // horizon mist
    grad.addColorStop(0.55, '#3a4b56'); // lower mist
    grad.addColorStop(1, '#050a0f'); // ground
    ctx.fillStyle = grad;
    ctx.fillRect(0,0,512,512);
    // Draw moon
    ctx.fillStyle = '#8fb2d9';
    ctx.beginPath();
    ctx.arc(100, 100, 20, 0, Math.PI*2);
    ctx.fill();
    // Moon halo
    const moonGrad = ctx.createRadialGradient(100,100,20, 100,100,80);
    moonGrad.addColorStop(0, 'rgba(143,178,217, 0.6)');
    moonGrad.addColorStop(1, 'rgba(143,178,217, 0)');
    ctx.fillStyle = moonGrad;
    ctx.beginPath();
    ctx.arc(100, 100, 80, 0, Math.PI*2);
    ctx.fill();

    const envTex = new THREE.CanvasTexture(canvas);
    envTex.colorSpace = THREE.SRGBColorSpace;
    envTex.mapping = THREE.EquirectangularReflectionMapping;
    scene.environment = envTex;
    scene.background = envTex;

    const courtyard = createStoneCourtyard();
    scene.add(courtyard);

    const shrine = createKeepersShrine();
    // Place flush on top terrace
    shrine.position.set(0, 2.7, 12);
    scene.add(shrine);

    const gate = createTempleGate();
    gate.position.set(0, 2.7, 18);
    scene.add(gate);

    const cauldron = createBronzeCauldron();
    // Move to upper terrace, firmly planted
    cauldron.position.set(0, 2.7, 10);
    scene.add(cauldron);

    // Ensure lanterns sit flush on step margins
    const lantern1 = createStoneLantern();
    lantern1.position.set(-3.5, 0.46, 6);
    scene.add(lantern1);

    const lantern2 = createStoneLantern();
    lantern2.position.set(3.5, 0.46, 6);
    scene.add(lantern2);

    const lantern3 = createStoneLantern();
    lantern3.position.set(-3.5, 2.1, 10);
    scene.add(lantern3);

    const lantern4 = createStoneLantern();
    lantern4.position.set(3.5, 2.1, 10);
    scene.add(lantern4);

    const bamboo = createBambooGrove();
    scene.add(bamboo);

    const pine1 = createGnarledPine();
    pine1.position.set(-10, 1, 4); // pushed out further
    scene.add(pine1);

    const pine2 = createGnarledPine();
    pine2.position.set(10, 1, 8); // pushed out further
    scene.add(pine2);

    const boulders = createMossyBoulders();
    boulders.children.forEach(c => {
        if (Math.abs(c.position.x) < 5) {
            c.position.x = c.position.x > 0 ? c.position.x + 6 : c.position.x - 6;
        }
    });
    scene.add(boulders);

    const mistGeo = new THREE.PlaneGeometry(40, 40);
    const mistCanvas = document.createElement('canvas');
    mistCanvas.width = 256; mistCanvas.height = 256;
    const mctx = mistCanvas.getContext('2d')!;
    const mgrad = mctx.createRadialGradient(128,128,0, 128,128,128);
    mgrad.addColorStop(0, 'rgba(255,255,255, 0.18)');
    mgrad.addColorStop(1, 'rgba(255,255,255, 0)');
    mctx.fillStyle = mgrad;
    mctx.fillRect(0,0,256,256);
    const mistTex = new THREE.CanvasTexture(mistCanvas);
    const mistMat = new THREE.MeshBasicMaterial({
        map: mistTex, transparent: true, depthWrite: false, color: 0x8fb2d9
    });
    const mist = new THREE.Mesh(mistGeo, mistMat);
    mist.rotation.x = -Math.PI / 2;
    mist.position.set(0, 0.5, 14);
    scene.add(mist);
    
    // Scattered leaves/pebbles
    const debrisGeo = new THREE.PlaneGeometry(0.15, 0.15);
    const debrisMat = new THREE.MeshStandardMaterial({ color: 0x221100, roughness: 0.9, transparent: true, opacity: 0.9, depthWrite: false });
    const debris = new THREE.InstancedMesh(debrisGeo, debrisMat, 200);
    const dummy = new THREE.Object3D();
    for (let i = 0; i < 200; i++) {
        dummy.position.set((Math.random()-0.5)*6, 0.2 + (Math.random()*2), 5 + Math.random()*8);
        dummy.rotation.x = -Math.PI/2;
        dummy.rotation.z = Math.random()*Math.PI;
        dummy.updateMatrix();
        debris.setMatrixAt(i, dummy.matrix);
    }
    scene.add(debris);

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
