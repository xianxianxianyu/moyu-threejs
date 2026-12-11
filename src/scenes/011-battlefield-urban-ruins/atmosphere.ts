import * as THREE from 'three/webgpu';
import {
  clamp,
  float,
  mix,
  positionLocal,
  sin,
  smoothstep,
  uniform,
  uv,
  vec2,
  vec3,
} from 'three/tsl';
import {
  battleSkyDir,
  createBattlefieldSkyDome,
  createCombatFireCurtainMaterial,
  createSmokePlumeCurtainMaterial,
  type BattlefieldSkyDomeHandle,
} from '@/styles/photoreal-gritty/ops';
import { makeRng } from '@/assets/battlefield11r';
import type { BattlefieldMood } from './lighting';

export interface BattlefieldAtmosphereHandle {
  group: THREE.Group;
  sky: BattlefieldSkyDomeHandle;
  stats: {
    smokeCurtains: number;
    fireCurtains: number;
    emberCount: number;
    dustMoteCount: number;
  };
  setMood(m: BattlefieldMood): void;
  update(elapsedSec: number): void;
  dispose(): void;
}

/**
 * R6/R7 Atmospheric & Volumetric Combat FX Layer (`011-battlefield-urban-ruins`):
 * Powered by Q3 `battlefieldSmokeFireSky` (STRICTLY ZERO 3D sphere-ball clouds/smoke!):
 *  1. 360° procedural cauliflower combat smoke + diagonal Mie dust sun-haze sky dome
 *  2. 14 layered 3D volumetric cauliflower smoke plume curtains (`useFog: false` for crisp
 *     billowing dark-belly / warm-rim contrast rising behind the burning left block!)
 *  3. 10 animated flickering rooftop fire tongue curtains with selective MRT emissive bloom
 *  4. 260 floating glowing ember sparks rising above the burning block & drifting down the alley
 *  5. 320 sunlit drifting dust/ash motes catching the warm backlit corridor haze
 */
export function createAtmosphere(
  scene: THREE.Scene,
  initialMood: BattlefieldMood = 'daylightDustSiege',
): BattlefieldAtmosphereHandle {
  const group = new THREE.Group();
  group.name = 'battlefieldAtmosphereFX';
  group.userData.fx = true;

  const timeU = uniform(0);
  const moodU = uniform(initialMood === 'duskFirestorm' ? 1.0 : 0.0);
  const sunDirDay = new THREE.Vector3(...battleSkyDir(-4.0, 24.0)).normalize();
  const sunDirDusk = new THREE.Vector3(...battleSkyDir(-16.0, 12.0)).normalize();
  const sunDirU = uniform((initialMood === 'duskFirestorm' ? sunDirDusk : sunDirDay).clone());

  // 1. 360° Procedural Combat Sky Dome (Q3 battlefieldSmokeFireSky)
  const sky = createBattlefieldSkyDome({
    radius: 380,
    moodMix: initialMood === 'duskFirestorm' ? 1.0 : 0.0,
    timeUniform: timeU,
    moodMixUniform: moodU,
    sunDirUniform: sunDirU,
  });
  sky.mesh.userData.fx = true;
  group.add(sky.mesh);

  const disposables: Array<{ dispose(): void }> = [sky];

  const makeCurvedCard = (w: number, h: number, bow = 0.85): THREE.BufferGeometry => {
    const g = new THREE.PlaneGeometry(w, h, 8, 6);
    const p = g.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < p.count; i++) {
      const u = p.getX(i) / (w * 0.5);
      const v = p.getY(i) / (h * 0.5);
      p.setZ(i, -(u * u) * bow + Math.sin(v * 2.1) * bow * 0.18);
    }
    g.computeVertexNormals();
    disposables.push(g);
    return g;
  };

  // 2. Layered 3D Volumetric Cauliflower Smoke Plume Curtains (un-fogged so billowing plumes hold high-contrast depth!)
  const smokeSpecs: Array<{
    pos: [number, number, number];
    w: number;
    h: number;
    rotY: number;
    opacity: number;
    fireGlow: number;
    useFog?: boolean;
    phase: [number, number, number];
  }> = [
    // Primary monumental cauliflower smoke column rising cleanly into upper-left of hero frame!
    { pos: [-11.5, 14.5, -27.5], w: 15.5, h: 15.5, rotY: 0.22, opacity: 0.92, fireGlow: 0.88, phase: [0.4, 0.2, 0.1] },
    { pos: [-9.2, 18.2, -30.5], w: 18.5, h: 17.5, rotY: 0.14, opacity: 0.88, fireGlow: 0.42, phase: [2.1, 1.3, 0.8] },
    { pos: [-7.4, 12.6, -26.8], w: 13.0, h: 12.0, rotY: 0.30, opacity: 0.86, fireGlow: 0.94, phase: [4.3, 0.6, 1.5] },
    { pos: [-4.6, 15.5, -29.8], w: 14.0, h: 13.5, rotY: 0.18, opacity: 0.74, fireGlow: 0.52, phase: [6.2, 2.0, 2.2] },
    // Gently angled depth curtains (never edge-on 90° streaks!) so plumes hold volume from Flank & Overview
    { pos: [-10.8, 15.8, -32.2], w: 16.5, h: 15.0, rotY: 0.44, opacity: 0.76, fireGlow: 0.64, phase: [1.5, 3.1, 0.4] },
    { pos: [-6.5, 13.8, -32.8], w: 15.0, h: 13.5, rotY: -0.36, opacity: 0.68, fireGlow: 0.58, phase: [3.7, 1.7, 2.9] },
    // Subtle sunlit dust haze curtains drifting across the mid-corridor (useFog: true so they blend softly)
    { pos: [-1.4, 6.2, -21.5], w: 12.0, h: 9.2, rotY: 0.08, opacity: 0.32, fireGlow: 0.26, useFog: true, phase: [5.1, 0.9, 1.1] },
    { pos: [1.6, 5.2, -16.0], w: 9.5, h: 7.2, rotY: -0.18, opacity: 0.20, fireGlow: 0.10, useFog: true, phase: [7.4, 2.4, 0.6] },
    { pos: [-1.0, 3.8, -11.0], w: 8.5, h: 5.5, rotY: 0.14, opacity: 0.14, fireGlow: 0.04, useFog: true, phase: [8.8, 1.1, 3.2] },
    // Far-distance backlit ochre dust-smoke veil between the right tower & left burning block
    { pos: [-1.5, 10.5, -35.5], w: 22.0, h: 16.5, rotY: 0.05, opacity: 0.42, fireGlow: 0.34, useFog: true, phase: [2.8, 4.2, 1.9] },
    { pos: [6.5, 11.5, -35.5], w: 18.0, h: 14.5, rotY: -0.22, opacity: 0.32, fireGlow: 0.10, useFog: true, phase: [9.1, 0.5, 2.7] },
    // Secondary distant smoke plume on far-left flank
    { pos: [-20.5, 15.8, -24.5], w: 16.5, h: 15.5, rotY: 0.52, opacity: 0.80, fireGlow: 0.48, phase: [4.9, 3.5, 1.4] },
    { pos: [-18.0, 14.0, -38.0], w: 20.0, h: 16.5, rotY: 0.22, opacity: 0.72, fireGlow: 0.30, phase: [6.8, 2.2, 0.3] },
    // Subtle ground-hugging dust drift near foreground rubble corridor
    { pos: [-0.4, 2.0, -4.5], w: 9.0, h: 3.2, rotY: 0.06, opacity: 0.10, fireGlow: 0.0, useFog: true, phase: [10.2, 0.3, 4.1] },
  ];

  smokeSpecs.forEach((sp, idx) => {
    const geo = makeCurvedCard(sp.w, sp.h, sp.w * 0.08);
    const mat = createSmokePlumeCurtainMaterial({
      timeUniform: timeU,
      moodMixUniform: moodU,
      sunDirUniform: sunDirU,
      opacity: sp.opacity,
      fireGlow: sp.fireGlow,
      useFog: sp.useFog ?? false,
      phaseOffset: sp.phase,
    });
    disposables.push(mat);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(...sp.pos);
    mesh.rotation.y = sp.rotY;
    mesh.renderOrder = 4 + idx;
    mesh.userData.fx = true;
    mesh.name = `smokePlumeCurtain_${idx}`;
    group.add(mesh);
  });

  // 3. Animated Rooftop Combat Fire Tongue Curtains (selective MRT bloom)
  const fireSpecs: Array<{
    pos: [number, number, number];
    w: number;
    h: number;
    rotY: number;
    intensity: number;
    phase: number;
  }> = [
    { pos: [-11.8, 10.9, -22.2], w: 4.8, h: 4.6, rotY: 0.22, intensity: 4.5, phase: 0.3 },
    { pos: [-11.5, 10.6, -22.8], w: 4.2, h: 4.1, rotY: 1.38, intensity: 4.0, phase: 1.7 },
    { pos: [-9.8, 10.5, -22.6], w: 3.6, h: 3.5, rotY: 0.18, intensity: 3.9, phase: 2.9 },
    { pos: [-6.4, 10.1, -22.4], w: 3.2, h: 2.8, rotY: 0.25, intensity: 3.7, phase: 4.2 },
    { pos: [-6.2, 9.9, -22.9], w: 2.8, h: 2.5, rotY: -0.95, intensity: 3.3, phase: 5.5 },
    { pos: [-3.4, 8.8, -23.6], w: 3.0, h: 2.6, rotY: 0.12, intensity: 3.6, phase: 6.8 },
    { pos: [-1.4, 6.8, -24.6], w: 2.6, h: 2.4, rotY: 0.08, intensity: 3.4, phase: 8.1 },
    { pos: [-8.2, 8.8, -32.5], w: 5.2, h: 4.4, rotY: 0.15, intensity: 3.2, phase: 9.4 },
    { pos: [-2.8, 7.8, -34.0], w: 4.4, h: 3.8, rotY: -0.1, intensity: 2.9, phase: 10.7 },
    { pos: [-3.15, 1.9, -13.6], w: 1.35, h: 1.25, rotY: 0.4, intensity: 2.8, phase: 12.0 },
  ];

  fireSpecs.forEach((fp, idx) => {
    const geo = new THREE.PlaneGeometry(fp.w, fp.h, 2, 2);
    disposables.push(geo);
    const mat = createCombatFireCurtainMaterial({
      timeUniform: timeU,
      moodMixUniform: moodU,
      intensity: fp.intensity,
      phaseOffset: fp.phase,
    });
    disposables.push(mat);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(...fp.pos);
    mesh.rotation.y = fp.rotY;
    mesh.renderOrder = 22 + idx;
    mesh.userData.fx = true;
    mesh.name = `rooftopFireCurtain_${idx}`;
    group.add(mesh);
  });

  // 4. Floating Glowing Combat Embers (260 instanced sparks rising above fire & drifting down corridor)
  const emberCount = 260;
  const emberGeo = new THREE.PlaneGeometry(0.065, 0.12);
  disposables.push(emberGeo);
  const emberUv = uv();
  const emberDist = emberUv.sub(vec2(0.5, 0.5)).length().mul(2.0);
  const emberAlpha = smoothstep(1.0, 0.15, emberDist);
  const emberFlick = sin(timeU.mul(6.5).add(positionLocal.x.mul(12.0))).mul(0.28).add(0.86);
  const emberMat = new THREE.MeshBasicNodeMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    fog: false,
  });
  const emberCol = vec3(1.0, 0.54, 0.16);
  const emberStrength = mix(float(2.4), float(5.8), moodU);
  emberMat.colorNode = emberCol.mul(1.5);
  emberMat.emissiveNode = emberCol.mul(emberStrength).mul(emberFlick).mul(emberAlpha);
  emberMat.opacityNode = emberAlpha.mul(mix(float(0.65), float(0.95), moodU));
  disposables.push(emberMat);

  const emberInst = new THREE.InstancedMesh(emberGeo, emberMat, emberCount);
  emberInst.userData.fx = true;
  emberInst.renderOrder = 35;
  emberInst.frustumCulled = false;

  const rng = makeRng(11901);
  const emberBases: Array<{ x: number; y: number; z: number; vy: number; vx: number; s: number; ph: number }> = [];
  const dummy = new THREE.Object3D();
  for (let i = 0; i < emberCount; i++) {
    const nearFire = i < 170;
    const x = nearFire ? -14.5 + rng() * 14.0 : -4.8 + rng() * 9.2;
    const y = nearFire ? 6.0 + rng() * 14.0 : 0.7 + rng() * 8.5;
    const z = nearFire ? -30.0 + rng() * 12.0 : -22.0 + rng() * 34.0;
    const s = 0.6 + rng() * 1.3;
    emberBases.push({
      x,
      y,
      z,
      vy: 0.45 + rng() * 1.15,
      vx: 0.25 + rng() * 0.55,
      s,
      ph: rng() * Math.PI * 2,
    });
    dummy.position.set(x, y, z);
    dummy.scale.setScalar(s);
    dummy.rotation.set(0, rng() * Math.PI, (rng() - 0.5) * 0.6);
    dummy.updateMatrix();
    emberInst.setMatrixAt(i, dummy.matrix);
  }
  emberInst.instanceMatrix.needsUpdate = true;
  group.add(emberInst);

  // 5. Backlit Sunlit Floating Dust Motes / Ash Flecks (320 instanced airborne dust specs)
  const dustCount = 320;
  const dustGeo = new THREE.PlaneGeometry(0.045, 0.045);
  disposables.push(dustGeo);
  const dustUv = uv();
  const dustAlpha = smoothstep(0.5, 0.08, dustUv.sub(vec2(0.5, 0.5)).length());
  const dustMat = new THREE.MeshBasicNodeMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    fog: true,
  });
  dustMat.colorNode = mix(vec3(0.90, 0.82, 0.68), vec3(0.80, 0.54, 0.38), moodU);
  dustMat.opacityNode = clamp(dustAlpha.mul(mix(float(0.28), float(0.22), moodU)), 0, 1);
  disposables.push(dustMat);

  const dustInst = new THREE.InstancedMesh(dustGeo, dustMat, dustCount);
  dustInst.userData.fx = true;
  dustInst.renderOrder = 32;
  dustInst.frustumCulled = false;

  const dustBases: Array<{ x: number; y: number; z: number; s: number; ph: number }> = [];
  for (let i = 0; i < dustCount; i++) {
    const x = -4.5 + rng() * 8.6;
    const y = 0.5 + rng() * 6.8;
    const z = -18.0 + rng() * 31.0;
    const s = 0.5 + rng() * 1.3;
    dustBases.push({ x, y, z, s, ph: rng() * Math.PI * 2 });
    dummy.position.set(x, y, z);
    dummy.scale.setScalar(s);
    dummy.rotation.set(0, rng() * Math.PI, 0);
    dummy.updateMatrix();
    dustInst.setMatrixAt(i, dummy.matrix);
  }
  dustInst.instanceMatrix.needsUpdate = true;
  group.add(dustInst);

  scene.add(group);

  let lastAnimT = -1;

  return {
    group,
    sky,
    stats: {
      smokeCurtains: smokeSpecs.length,
      fireCurtains: fireSpecs.length,
      emberCount,
      dustMoteCount: dustCount,
    },
    setMood(m: BattlefieldMood) {
      const isDusk = m === 'duskFirestorm';
      moodU.value = isDusk ? 1.0 : 0.0;
      sunDirU.value.copy(isDusk ? sunDirDusk : sunDirDay);
    },
    update(elapsedSec: number) {
      timeU.value = elapsedSec;
      if (Math.abs(elapsedSec - lastAnimT) < 0.001) return;
      lastAnimT = elapsedSec;

      for (let i = 0; i < emberCount; i++) {
        const b = emberBases[i];
        const rise = (elapsedSec * b.vy + b.ph * 2.0) % 12.0;
        const swayX = Math.sin(elapsedSec * 1.4 + b.ph) * 0.55 + elapsedSec * b.vx * 0.12;
        const ex = b.x + (swayX % 6.0);
        const ey = b.y + rise * 0.55;
        const ez = b.z + Math.cos(elapsedSec * 1.1 + b.ph) * 0.4;
        dummy.position.set(ex, ey, ez);
        dummy.rotation.set(0, b.ph + elapsedSec * 0.4, Math.sin(elapsedSec * 3.0 + b.ph) * 0.35);
        dummy.scale.setScalar(b.s);
        dummy.updateMatrix();
        emberInst.setMatrixAt(i, dummy.matrix);
      }
      emberInst.instanceMatrix.needsUpdate = true;

      for (let i = 0; i < dustCount; i++) {
        const d = dustBases[i];
        dummy.position.set(
          d.x + Math.sin(elapsedSec * 0.45 + d.ph) * 0.6,
          d.y + Math.cos(elapsedSec * 0.32 + d.ph * 1.3) * 0.25,
          d.z + Math.sin(elapsedSec * 0.28 + d.ph * 0.7) * 0.45,
        );
        dummy.rotation.set(0, d.ph, 0);
        dummy.scale.setScalar(d.s);
        dummy.updateMatrix();
        dustInst.setMatrixAt(i, dummy.matrix);
      }
      dustInst.instanceMatrix.needsUpdate = true;
    },
    dispose() {
      scene.remove(group);
      for (const d of disposables) d.dispose();
    },
  };
}
