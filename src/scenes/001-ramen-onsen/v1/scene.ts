import * as THREE from 'three';
import { createMaterial } from '../../../core/layerStack';
import designSystem from '../../../design-system/clay-diorama.json';

export function buildScene(scene: THREE.Scene) {
  // Lighting
  const lKey = new THREE.DirectionalLight(designSystem.lighting.key.color, designSystem.lighting.key.intensity);
  lKey.position.set(...(designSystem.lighting.key.position as [number,number,number]));
  scene.add(lKey);
  
  const lFill = new THREE.DirectionalLight(designSystem.lighting.fill.color, designSystem.lighting.fill.intensity);
  lFill.position.set(...(designSystem.lighting.fill.position as [number,number,number]));
  scene.add(lFill);
  
  const lRim = new THREE.DirectionalLight(designSystem.lighting.rim.color, designSystem.lighting.rim.intensity);
  lRim.position.set(...(designSystem.lighting.rim.position as [number,number,number]));
  scene.add(lRim);

  const ambient = new THREE.AmbientLight('#ffffff', 0.5);
  scene.add(ambient);

  // Materials
  // const matClay = createMaterial('soft-clay');
  const matCeramic = createMaterial('glazed-ceramic');
  const matWood = createMaterial('matte-wood');
  const matBroth = createMaterial('jelly-broth');
  const matClayWhite = createMaterial('soft-clay', { color: designSystem.palette['soft-white'] });
  const matClayOrange = createMaterial('soft-clay', { color: designSystem.palette['burnt-orange'] });

  // Coaster
  const coasterGeo = new THREE.CylinderGeometry(3.5, 3.5, 0.2, 32);
  const coaster = new THREE.Mesh(coasterGeo, matWood);
  coaster.position.y = -0.1;
  scene.add(coaster);

  // Bowl
  const bowlGeo = new THREE.CylinderGeometry(3, 2, 2, 32, 1, true);
  const bowl = new THREE.Mesh(bowlGeo, matCeramic);
  bowl.position.y = 1.0;
  // Lathe is better, but cylinder as MVP
  scene.add(bowl);
  
  const bowlBottomGeo = new THREE.CylinderGeometry(2, 2, 0.1, 32);
  const bowlBottom = new THREE.Mesh(bowlBottomGeo, matCeramic);
  bowlBottom.position.y = 0.05;
  scene.add(bowlBottom);

  // Broth
  const brothGeo = new THREE.CylinderGeometry(2.8, 2.2, 1.6, 32);
  const broth = new THREE.Mesh(brothGeo, matBroth);
  broth.position.y = 1.0;
  scene.add(broth);

  // Shiba Head
  const headGeo = new THREE.SphereGeometry(1, 32, 32);
  const head = new THREE.Mesh(headGeo, matClayOrange);
  head.position.set(0, 1.8, 0);
  scene.add(head);

  // Shiba Snout
  const snoutGeo = new THREE.SphereGeometry(0.4, 32, 32);
  const snout = new THREE.Mesh(snoutGeo, matClayWhite);
  snout.position.set(0, 1.6, 0.9);
  scene.add(snout);

  // Towel on head
  const towelGeo = new THREE.BoxGeometry(1.2, 0.2, 0.8);
  const towel = new THREE.Mesh(towelGeo, matClayWhite);
  towel.position.set(0, 2.85, 0);
  towel.rotation.x = 0.2;
  scene.add(towel);

  // Chopsticks
  const chopGeo = new THREE.CylinderGeometry(0.05, 0.05, 4, 16);
  const chop1 = new THREE.Mesh(chopGeo, matWood);
  chop1.position.set(1.5, 2.2, 0);
  chop1.rotation.x = Math.PI / 2;
  chop1.rotation.z = -Math.PI / 6;
  scene.add(chop1);
  
  const chop2 = new THREE.Mesh(chopGeo, matWood);
  chop2.position.set(1.7, 2.2, 0.2);
  chop2.rotation.x = Math.PI / 2;
  chop2.rotation.z = -Math.PI / 6;
  scene.add(chop2);
}
