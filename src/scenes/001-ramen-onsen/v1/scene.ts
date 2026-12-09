import * as THREE from 'three';
import { createMaterial } from '../../../core/layerStack';
import designSystem from '../../../design-system/clay-diorama.json';

export function buildScene(scene: THREE.Scene) {
  const lKey = new THREE.DirectionalLight(designSystem.lighting.key.color, designSystem.lighting.key.intensity);
  lKey.position.set(...(designSystem.lighting.key.position as [number,number,number]));
  lKey.castShadow = true;
  scene.add(lKey);
  
  const lFill = new THREE.DirectionalLight(designSystem.lighting.fill.color, designSystem.lighting.fill.intensity);
  lFill.position.set(...(designSystem.lighting.fill.position as [number,number,number]));
  scene.add(lFill);
  
  const lRim = new THREE.DirectionalLight(designSystem.lighting.rim.color, designSystem.lighting.rim.intensity);
  lRim.position.set(...(designSystem.lighting.rim.position as [number,number,number]));
  scene.add(lRim);

  const ambient = new THREE.AmbientLight('#ffffff', 0.6);
  scene.add(ambient);

  const hemi = new THREE.HemisphereLight('#ffffff', '#444444', 0.6);
  scene.add(hemi);

  const matCeramic = createMaterial('glazed-ceramic');
  const matWood = createMaterial('matte-wood');
  const matBroth = createMaterial('jelly-broth');
  const matClayWhite = createMaterial('soft-clay', { color: designSystem.palette['soft-white'] });
  const matClayOrange = createMaterial('soft-clay', { color: designSystem.palette['burnt-orange'] });
  const matFishcake = createMaterial('soft-clay', { color: designSystem.palette['fishcake-pink'] });
  const matEgg = createMaterial('soft-clay', { color: designSystem.palette['golden-yellow'] });
  const matScallion = createMaterial('soft-clay', { color: designSystem.palette['scallion-green'] });

  const coasterGeo = new THREE.CylinderGeometry(3.5, 3.5, 0.2, 64);
  const coaster = new THREE.Mesh(coasterGeo, matWood);
  coaster.position.y = -0.1;
  coaster.receiveShadow = true;
  scene.add(coaster);

  const bowlGeo = new THREE.CylinderGeometry(3, 2, 2, 64, 1, true);
  const bowl = new THREE.Mesh(bowlGeo, matCeramic);
  bowl.position.y = 1.0;
  bowl.castShadow = true;
  bowl.receiveShadow = true;
  scene.add(bowl);
  
  const bowlBottomGeo = new THREE.CylinderGeometry(2, 2, 0.1, 64);
  const bowlBottom = new THREE.Mesh(bowlBottomGeo, matCeramic);
  bowlBottom.position.y = 0.05;
  scene.add(bowlBottom);

  const brothGeo = new THREE.CylinderGeometry(2.8, 2.2, 1.6, 64);
  const broth = new THREE.Mesh(brothGeo, matBroth);
  broth.position.y = 1.0;
  broth.receiveShadow = true;
  scene.add(broth);

  const headGeo = new THREE.SphereGeometry(1, 32, 32);
  const head = new THREE.Mesh(headGeo, matClayOrange);
  head.position.set(0, 1.8, 0);
  head.castShadow = true;
  scene.add(head);

  const snoutGeo = new THREE.SphereGeometry(0.4, 32, 32);
  const snout = new THREE.Mesh(snoutGeo, matClayWhite);
  snout.position.set(0, 1.6, 0.9);
  snout.castShadow = true;
  scene.add(snout);
  
  const earGeo = new THREE.ConeGeometry(0.3, 0.6, 16);
  const earL = new THREE.Mesh(earGeo, matClayOrange);
  earL.position.set(-0.6, 2.6, 0);
  earL.rotation.z = 0.3;
  scene.add(earL);
  const earR = new THREE.Mesh(earGeo, matClayOrange);
  earR.position.set(0.6, 2.6, 0);
  earR.rotation.z = -0.3;
  scene.add(earR);
  
  const eyeGeo = new THREE.SphereGeometry(0.1, 16, 16);
  const matBlack = createMaterial('soft-clay', { color: '#222222' });
  const eyeL = new THREE.Mesh(eyeGeo, matBlack);
  eyeL.scale.set(1, 0.2, 1);
  eyeL.position.set(-0.4, 1.9, 0.85);
  scene.add(eyeL);
  const eyeR = new THREE.Mesh(eyeGeo, matBlack);
  eyeR.scale.set(1, 0.2, 1);
  eyeR.position.set(0.4, 1.9, 0.85);
  scene.add(eyeR);
  
  const noseGeo = new THREE.SphereGeometry(0.12, 16, 16);
  const nose = new THREE.Mesh(noseGeo, matBlack);
  nose.position.set(0, 1.7, 1.25);
  scene.add(nose);
  
  const cheekGeo = new THREE.SphereGeometry(0.2, 16, 16);
  const matPink = createMaterial('soft-clay', { color: '#ffaaaa' });
  const cheekL = new THREE.Mesh(cheekGeo, matPink);
  cheekL.position.set(-0.6, 1.6, 0.7);
  scene.add(cheekL);
  const cheekR = new THREE.Mesh(cheekGeo, matPink);
  cheekR.position.set(0.6, 1.6, 0.7);
  scene.add(cheekR);

  const towelGeo = new THREE.BoxGeometry(1.2, 0.2, 0.8);
  const towel = new THREE.Mesh(towelGeo, matClayWhite);
  towel.position.set(0, 2.85, 0.2);
  towel.rotation.x = 0.2;
  scene.add(towel);
  
  const pawGeo = new THREE.SphereGeometry(0.3, 32, 32);
  const pawL = new THREE.Mesh(pawGeo, matClayWhite);
  pawL.position.set(-1.2, 2.0, 1.5);
  scene.add(pawL);
  const pawR = new THREE.Mesh(pawGeo, matClayWhite);
  pawR.position.set(1.2, 2.0, 1.5);
  scene.add(pawR);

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
  
  const narutoGeo = new THREE.CylinderGeometry(0.3, 0.3, 0.1, 32);
  const naruto = new THREE.Mesh(narutoGeo, matClayWhite);
  naruto.position.set(-1.5, 1.8, -0.5);
  naruto.rotation.x = 0.2;
  scene.add(naruto);
  const narutoSwirlGeo = new THREE.TorusGeometry(0.15, 0.04, 16, 32);
  const narutoSwirl = new THREE.Mesh(narutoSwirlGeo, matFishcake);
  narutoSwirl.position.set(-1.5, 1.86, -0.5);
  narutoSwirl.rotation.x = 0.2 + Math.PI/2;
  scene.add(narutoSwirl);
  
  const eggGeo = new THREE.SphereGeometry(0.4, 32, 32);
  const egg = new THREE.Mesh(eggGeo, matClayWhite);
  egg.scale.set(1, 0.8, 1.2);
  egg.position.set(1.0, 1.6, -1.2);
  egg.rotation.x = 0.4;
  scene.add(egg);
  const yolkGeo = new THREE.SphereGeometry(0.2, 32, 32);
  const yolk = new THREE.Mesh(yolkGeo, matEgg);
  yolk.scale.set(1, 0.8, 1.2);
  yolk.position.set(1.0, 1.7, -1.1);
  yolk.rotation.x = 0.4;
  scene.add(yolk);
  
  for(let i=0; i<3; i++) {
      const scallionGeo = new THREE.CylinderGeometry(0.1, 0.1, 0.05, 16);
      const scallion = new THREE.Mesh(scallionGeo, matScallion);
      scallion.position.set(-0.5 + Math.random()*0.5, 1.8, -1.0 + Math.random()*0.5);
      scallion.rotation.x = Math.random();
      scallion.rotation.z = Math.random();
      scene.add(scallion);
  }
}
