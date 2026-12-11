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
  createDustHazeShaftMaterial,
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
    dustShafts: number;
    emberCount: number;
    dustMoteCount: number;
  };
  setMood(m: BattlefieldMood): void;
  update(elapsedSec: number): void;
  dispose(): void;
}

/**
 * R6/R7 Atmospheric & Volumetric Combat FX Layer (`011-battlefield-urban-ruins`):
 * Powered by Q3 `battlefieldSmokeFireSky` (STRICTLY ZERO 3D sphere-ball clouds/smoke & ZERO road-center bonfires!):
 *  1. 360° Frostbite combat sky dome with directionally-lit cauliflower smoke plumes & Mie sun-haze shafts
 *  2. 14 layered 3D directionally-lit volumetric cauliflower smoke curtains (bright sunlit warm cream-ochre
 *     upper-right crests vs cool slate-grey undersides) rising behind the left burning block & drifting through haze
 *  3. 7 naturalistic distant rooftop fire curtains tucked BEHIND the jagged left parapet & peeking through smoke
 *  4. 3 soft backlit diagonal golden-khaki dust-haze light veil curtains pouring across the midground ruins
 *  5. 240 drifting glowing combat embers + 320 backlit sunlit dust motes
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
  const sunDirDay = new THREE.Vector3(...battleSkyDir(-2.5, 22.0)).normalize();
  const sunDirDusk = new THREE.Vector3(...battleSkyDir(-15.0, 12.0)).normalize();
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

  // 2. Naturalistic Distant Combustion Tucked BEHIND the Left Rooftop Parapet (NO road-center bonfire!)
  // Rendered BEFORE front-veil smoke curtains so thick rising smoke partially obscures flames organically!
  const fireSpecs: Array<{
    pos: [number, number, number];
    w: number;
    h: number;
    rotY: number;
    intensity: number;
    phase: number;
  }> = [
    // Primary roaring amber-orange combustion tucked behind far-left parapet corner (matches ref-smoke-fire.png!)
    { pos: [-12.6, 10.6, -24.6], w: 4.8, h: 4.4, rotY: 0.22, intensity: 4.2, phase: 0.3 },
    { pos: [-11.2, 10.3, -25.4], w: 3.8, h: 3.6, rotY: 0.45, intensity: 3.6, phase: 1.9 },
    // Subtle lower-intensity secondary licks peeking irregularly along the rear roofline
    { pos: [-8.4, 9.8, -25.8], w: 2.9, h: 2.5, rotY: 0.18, intensity: 3.0, phase: 3.7 },
    { pos: [-4.6, 9.1, -26.4], w: 2.6, h: 2.2, rotY: 0.14, intensity: 2.8, phase: 5.8 },
    // Distant burning pockets deep behind the blown-out shoulder & far street horizon
    { pos: [-1.8, 7.2, -27.5], w: 2.4, h: 2.0, rotY: 0.10, intensity: 2.6, phase: 7.4 },
    { pos: [-9.2, 8.8, -34.5], w: 5.0, h: 4.0, rotY: 0.16, intensity: 2.8, phase: 9.2 },
    { pos: [-3.2, 7.8, -36.0], w: 4.2, h: 3.4, rotY: -0.08, intensity: 2.4, phase: 11.1 },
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
    mesh.renderOrder = 10 + idx;
    mesh.userData.fx = true;
    mesh.name = `rooftopFireCurtain_${idx}`;
    group.add(mesh);
  });

  // 3. Layered 3D Directionally-Lit Cauliflower Smoke Plume Curtains (lit warm upper-right rims, slate undersides!)
  const smokeSpecs: Array<{
    pos: [number, number, number];
    w: number;
    h: number;
    rotY: number;
    opacity: number;
    fireGlow: number;
    useFog?: boolean;
    order: number;
    phase: [number, number, number];
  }> = [
    // Deep background billowing cauliflower towers behind the flames
    { pos: [-12.0, 15.2, -28.5], w: 16.5, h: 16.0, rotY: 0.22, opacity: 0.90, fireGlow: 0.82, order: 4, phase: [0.4, 0.2, 0.1] },
    { pos: [-9.5, 19.0, -31.2], w: 19.0, h: 18.0, rotY: 0.14, opacity: 0.86, fireGlow: 0.36, order: 5, phase: [2.1, 1.3, 0.8] },
    { pos: [-7.5, 13.0, -27.4], w: 13.5, h: 12.2, rotY: 0.28, opacity: 0.84, fireGlow: 0.86, order: 6, phase: [4.3, 0.6, 1.5] },
    { pos: [-4.8, 16.0, -30.5], w: 14.5, h: 13.5, rotY: 0.18, opacity: 0.72, fireGlow: 0.45, order: 7, phase: [6.2, 2.0, 2.2] },
    { pos: [-11.2, 16.2, -33.0], w: 17.0, h: 15.5, rotY: 0.42, opacity: 0.74, fireGlow: 0.56, order: 8, phase: [1.5, 3.1, 0.4] },
    { pos: [-6.8, 14.2, -33.6], w: 15.5, h: 14.0, rotY: -0.34, opacity: 0.66, fireGlow: 0.50, order: 9, phase: [3.7, 1.7, 2.9] },
    // Front-veil smoke curling RIGHT IN FRONT of the roofline flames so combustion peeks naturally through smoke!
    { pos: [-10.4, 11.8, -23.6], w: 11.5, h: 8.8, rotY: 0.20, opacity: 0.52, fireGlow: 0.95, order: 20, phase: [5.4, 1.2, 2.3] },
    { pos: [-5.6, 10.6, -24.2], w: 10.5, h: 7.8, rotY: 0.16, opacity: 0.46, fireGlow: 0.72, order: 21, phase: [8.1, 0.7, 1.8] },
    // Luminous backlit mid-corridor dust & smoke drift (blended softly with aerial fog)
    { pos: [-1.4, 6.2, -21.5], w: 13.0, h: 9.5, rotY: 0.08, opacity: 0.34, fireGlow: 0.22, useFog: true, order: 22, phase: [5.1, 0.9, 1.1] },
    { pos: [1.6, 5.2, -16.0], w: 10.0, h: 7.4, rotY: -0.18, opacity: 0.22, fireGlow: 0.08, useFog: true, order: 23, phase: [7.4, 2.4, 0.6] },
    { pos: [-1.0, 3.6, -10.5], w: 9.0, h: 5.2, rotY: 0.14, opacity: 0.15, fireGlow: 0.03, useFog: true, order: 24, phase: [8.8, 1.1, 3.2] },
    // Far-distance backlit golden-khaki haze veil separating distant blocks
    { pos: [-1.2, 10.8, -35.5], w: 24.0, h: 17.0, rotY: 0.05, opacity: 0.44, fireGlow: 0.30, useFog: true, order: 25, phase: [2.8, 4.2, 1.9] },
    // Far-left flank continuation plumes (Flank & Overview presets)
    { pos: [-20.5, 15.8, -24.5], w: 16.5, h: 15.5, rotY: 0.52, opacity: 0.80, fireGlow: 0.45, order: 26, phase: [4.9, 3.5, 1.4] },
    { pos: [-18.0, 14.0, -38.0], w: 20.0, h: 16.5, rotY: 0.22, opacity: 0.72, fireGlow: 0.28, order: 27, phase: [6.8, 2.2, 0.3] },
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
    mesh.renderOrder = sp.order;
    mesh.userData.fx = true;
    mesh.name = `smokePlumeCurtain_${idx}`;
    group.add(mesh);
  });

  // 4. Luminous Diagonal Backlit Sun-Haze Dust Veil Curtains (soft aerial shafts across midground ruins!)
  const dustShaftSpecs: Array<{ pos: [number, number, number]; w: number; h: number; rotY: number; opacity: number; phase: number }> = [
    { pos: [-0.8, 7.6, -18.5], w: 15.0, h: 13.0, rotY: 0.10, opacity: 0.22, phase: 1.2 },
    { pos: [0.4, 6.4, -10.2], w: 12.0, h: 10.5, rotY: -0.06, opacity: 0.14, phase: 4.6 },
    { pos: [-2.2, 8.8, -27.0], w: 20.0, h: 16.0, rotY: 0.14, opacity: 0.24, phase: 7.9 },
  ];

  dustShaftSpecs.forEach((dsSpec, idx) => {
    const geo = new THREE.PlaneGeometry(dsSpec.w, dsSpec.h, 2, 2);
    disposables.push(geo);
    const mat = createDustHazeShaftMaterial({
      timeUniform: timeU,
      moodMixUniform: moodU,
      opacity: dsSpec.opacity,
      phaseOffset: dsSpec.phase,
    });
    disposables.push(mat);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(...dsSpec.pos);
    mesh.rotation.y = dsSpec.rotY;
    mesh.renderOrder = 29 + idx;
    mesh.userData.fx = true;
    mesh.name = `dustHazeShaft_${idx}`;
    group.add(mesh);
  });

  // 5. Floating Glowing Combat Embers (240 instanced sparks rising above fire & drifting down corridor)
  const emberCount = 240;
  const emberGeo = new THREE.PlaneGeometry(0.055, 0.11);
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
  const emberStrength = mix(float(2.2), float(5.4), moodU);
  emberMat.colorNode = emberCol.mul(1.5);
  emberMat.emissiveNode = emberCol.mul(emberStrength).mul(emberFlick).mul(emberAlpha);
  emberMat.opacityNode = emberAlpha.mul(mix(float(0.60), float(0.92), moodU));
  disposables.push(emberMat);

  const emberInst = new THREE.InstancedMesh(emberGeo, emberMat, emberCount);
  emberInst.userData.fx = true;
  emberInst.renderOrder = 35;
  emberInst.frustumCulled = false;

  const rng = makeRng(11901);
  const emberBases: Array<{ x: number; y: number; z: number; vy: number; vx: number; s: number; ph: number }> = [];
  const dummy = new THREE.Object3D();
  for (let i = 0; i < emberCount; i++) {
    const nearFire = i < 165;
    const x = nearFire ? -14.5 + rng() * 14.0 : -4.8 + rng() * 9.2;
    const y = nearFire ? 6.5 + rng() * 14.0 : 0.7 + rng() * 8.5;
    const z = nearFire ? -31.0 + rng() * 11.0 : -22.0 + rng() * 34.0;
    const s = 0.55 + rng() * 1.25;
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

  // 6. Backlit Sunlit Floating Dust Motes / Ash Flecks (320 instanced airborne dust specs)
  const dustCount = 320;
  const dustGeo = new THREE.PlaneGeometry(0.042, 0.042);
  disposables.push(dustGeo);
  const dustUv = uv();
  const dustAlpha = smoothstep(0.5, 0.08, dustUv.sub(vec2(0.5, 0.5)).length());
  const dustMat = new THREE.MeshBasicNodeMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    fog: true,
  });
  dustMat.colorNode = mix(vec3(0.92, 0.85, 0.72), vec3(0.76, 0.56, 0.42), moodU);
  dustMat.opacityNode = clamp(dustAlpha.mul(mix(float(0.28), float(0.20), moodU)), 0, 1);
  disposables.push(dustMat);

  const dustInst = new THREE.InstancedMesh(dustGeo, dustMat, dustCount);
  dustInst.userData.fx = true;
  dustInst.renderOrder = 33;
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
      dustShafts: dustShaftSpecs.length,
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
