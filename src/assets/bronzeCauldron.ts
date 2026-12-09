import * as THREE from 'three';
import { createMaterial } from '../core/layerStack';

export function createBronzeCauldron() {
    const group = new THREE.Group();
    const bronzeMat = createMaterial('patinated-bronze');

    // Rounded belly
    const bowlGeo = new THREE.SphereGeometry(0.8, 32, 16, 0, Math.PI * 2, 0, Math.PI * 0.7);
    const bowl = new THREE.Mesh(bowlGeo, bronzeMat);
    bowl.position.y = 1.0;
    bowl.rotation.x = Math.PI;
    bowl.castShadow = true;
    bowl.receiveShadow = true;
    group.add(bowl);

    // Raised collar
    const collarGeo = new THREE.TorusGeometry(0.78, 0.05, 16, 32);
    const collar = new THREE.Mesh(collarGeo, bronzeMat);
    collar.position.y = 1.0;
    collar.rotation.x = Math.PI / 2;
    collar.castShadow = true;
    group.add(collar);

    // Handles
    const handleGeo = new THREE.TorusGeometry(0.2, 0.05, 16, 32, Math.PI);
    for (let i of [-1, 1]) {
        const handle = new THREE.Mesh(handleGeo, bronzeMat);
        handle.position.set(i * 0.8, 1.1, 0);
        handle.rotation.z = Math.PI / 2;
        handle.castShadow = true;
        group.add(handle);
    }

    // Cabriole legs
    const legPath = new THREE.CatmullRomCurve3([
        new THREE.Vector3(0, 0, 0),
        new THREE.Vector3(0.2, 0.4, 0),
        new THREE.Vector3(0, 0.8, 0)
    ]);
    const legGeo = new THREE.TubeGeometry(legPath, 10, 0.08, 8, false);
    for (let i = 0; i < 3; i++) {
        const leg = new THREE.Mesh(legGeo, bronzeMat);
        const a = (i / 3) * Math.PI * 2;
        leg.position.set(Math.cos(a) * 0.5, 0, Math.sin(a) * 0.5);
        leg.lookAt(0, 0.4, 0);
        leg.castShadow = true;
        leg.receiveShadow = true;
        group.add(leg);
    }

    // Glowing ash & incense
    const ashGeo = new THREE.CylinderGeometry(0.7, 0.7, 0.1, 32);
    const ashMat = createMaterial('ember-charcoal');
    const ash = new THREE.Mesh(ashGeo, ashMat);
    ash.position.y = 0.95;
    group.add(ash);

    // Tiny incense sticks
    const stickGeo = new THREE.CylinderGeometry(0.006, 0.006, 0.26);
    const stickMat = new THREE.MeshStandardMaterial({ color: 0x221111, roughness: 1.0 });
    const tipGeo = new THREE.SphereGeometry(0.01, 8, 8);
    const tipMat = new THREE.MeshBasicMaterial({ color: 0xff4411 });

    for (let i = 0; i < 3; i++) {
        const stick = new THREE.Mesh(stickGeo, stickMat);
        const tip = new THREE.Mesh(tipGeo, tipMat);
        tip.position.y = 0.13;
        stick.add(tip);
        stick.position.set((Math.random()-0.5)*0.1, 1.0 + 0.13, (Math.random()-0.5)*0.1);
        stick.rotation.set((Math.random()-0.5)*0.1, 0, (Math.random()-0.5)*0.1);
        group.add(stick);
    }

    // Golden wisp light
    const light = new THREE.PointLight(0xffb347, 1.0, 4);
    light.position.y = 1.3;
    group.add(light);

    // Thin sinuous wisp trail
    const wispPath1 = new THREE.CatmullRomCurve3([
        new THREE.Vector3(0, 1.3, 0),
        new THREE.Vector3(0.1, 1.6, 0.1),
        new THREE.Vector3(-0.1, 1.9, -0.1),
        new THREE.Vector3(0.2, 2.3, 0.2)
    ]);
    const wispPath2 = new THREE.CatmullRomCurve3([
        new THREE.Vector3(0, 1.3, 0),
        new THREE.Vector3(-0.1, 1.6, -0.1),
        new THREE.Vector3(0.2, 2.0, 0.1),
        new THREE.Vector3(-0.1, 2.5, -0.2)
    ]);

    const trailGeo1 = new THREE.TubeGeometry(wispPath1, 32, 0.02, 8, false);
    const trailGeo2 = new THREE.TubeGeometry(wispPath2, 32, 0.015, 8, false);
    
    const trailMat = new THREE.MeshBasicMaterial({ 
        color: 0xffd275, 
        transparent: true, 
        opacity: 0.35, 
        blending: THREE.AdditiveBlending, 
        depthWrite: false 
    });
    
    group.add(new THREE.Mesh(trailGeo1, trailMat));
    group.add(new THREE.Mesh(trailGeo2, trailMat));

    // Wisp particles
    const particleGeo = new THREE.BufferGeometry();
    const count = 80;
    const pos = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
        pos[i*3] = (Math.random()-0.5)*0.4;
        pos[i*3+1] = 1.3 + Math.random()*1.2;
        pos[i*3+2] = (Math.random()-0.5)*0.4;
    }
    particleGeo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    
    const canvas = document.createElement('canvas');
    canvas.width = 32; canvas.height = 32;
    const ctx = canvas.getContext('2d')!;
    const grad = ctx.createRadialGradient(16,16,0, 16,16,16);
    grad.addColorStop(0, 'rgba(255, 210, 117, 1)');
    grad.addColorStop(1, 'rgba(255, 210, 117, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0,0,32,32);
    const glowTex = new THREE.CanvasTexture(canvas);
    
    const particleMat = new THREE.PointsMaterial({
        size: 0.06,
        map: glowTex,
        color: 0xffd275,
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false
    });
    const particles = new THREE.Points(particleGeo, particleMat);
    group.add(particles);

    return group;
}
