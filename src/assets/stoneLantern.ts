import * as THREE from 'three';
import { createMaterial } from '../core/layerStack';

export function createStoneLantern() {
    const group = new THREE.Group();
    const stoneMat = createMaterial('weathered-mossy-stone');

    // Hexagonal base
    const baseGeo = new THREE.CylinderGeometry(0.5, 0.6, 0.4, 6);
    const base = new THREE.Mesh(baseGeo, stoneMat);
    base.position.y = 0.2;
    base.castShadow = true;
    base.receiveShadow = true;
    group.add(base);

    // Shaft
    const postGeo = new THREE.CylinderGeometry(0.2, 0.2, 1.2, 6);
    const post = new THREE.Mesh(postGeo, stoneMat);
    post.position.y = 1.0;
    post.castShadow = true;
    post.receiveShadow = true;
    group.add(post);

    // Lotus platform
    const platGeo = new THREE.CylinderGeometry(0.6, 0.3, 0.3, 6);
    const plat = new THREE.Mesh(platGeo, stoneMat);
    plat.position.y = 1.75;
    plat.castShadow = true;
    plat.receiveShadow = true;
    group.add(plat);

    // Hollow firebox
    const pillarGeo = new THREE.CylinderGeometry(0.04, 0.04, 0.6, 4);
    for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2;
        const p = new THREE.Mesh(pillarGeo, stoneMat);
        p.position.set(Math.cos(a)*0.4, 2.2, Math.sin(a)*0.4);
        p.castShadow = true;
        group.add(p);
    }
    const fireboxTopGeo = new THREE.CylinderGeometry(0.5, 0.5, 0.1, 6);
    const fireboxTop = new THREE.Mesh(fireboxTopGeo, stoneMat);
    fireboxTop.position.y = 2.55;
    fireboxTop.castShadow = true;
    group.add(fireboxTop);

    // Emissive Flame Core
    const flameGeo = new THREE.SphereGeometry(0.15, 16, 16);
    const flameMat = new THREE.MeshBasicMaterial({ color: 0xff9c3b });
    const flame = new THREE.Mesh(flameGeo, flameMat);
    flame.position.y = 2.2;
    group.add(flame);

    const light = new THREE.PointLight(0xff9c3b, 2.0, 12);
    light.position.y = 2.2;
    light.castShadow = true;
    group.add(light);

    // Hexagonal curved roof
    const capGeo = new THREE.ConeGeometry(0.9, 0.7, 6);
    const cap = new THREE.Mesh(capGeo, stoneMat);
    cap.position.y = 2.95;
    cap.castShadow = true;
    cap.receiveShadow = true;
    group.add(cap);

    return group;
}
