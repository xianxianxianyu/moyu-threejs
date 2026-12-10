import * as THREE from 'three';
import { MeshBasicNodeMaterial } from 'three/webgpu';
import { clamp, float, length, smoothstep, uniform, uv, vec2, vec3 } from 'three/tsl';
import ds from '@/design-system/wukong-pagoda.json';
import { ensureContactOcclusion, lutFbm } from '@/runtime';
import { chasmFloorHeight, createStratifiedRockMonolith, makeRng } from '@/assets/wukongPagoda';
import { buildPagodaMaterial } from '@/materials/wukongPagoda';
import type { PagodaMood } from './lighting';

export interface PagodaAtmosphereHandle {
  group: THREE.Group;
  rubbleCount: number;
  moteCount: number;
  setMood(mood: PagodaMood): void;
  update(time: number, isStatic: boolean): void;
}

/**
 * Create R6 Set Dressing & Chasm Atmosphere (zero fake additive cone meshes!):
 *   - Exponential abyssal chasm fog synced with mood (`skylight` cold slate vs `crimson` curse mist)
 *   - Grounded instanced fractured red-rock rubble & frost scree pebbles on chasm floor
 *   - Gentle falling winter snow/ash dust motes & rising brazier/lantern ember sparks (`InstancedMesh`)
 *   - Soft drifting cold chasm mist cards floating delicately in the abyss
 */
export function createPagodaAtmosphere(
  scene: THREE.Scene,
  brazierAnchors: THREE.Vector3[],
  initialMood: PagodaMood = 'skylight',
): PagodaAtmosphereHandle {
  const group = new THREE.Group();
  group.name = 'pagoda_atmosphere_and_dressing';

  const cfg = ds.lighting[initialMood];
  scene.fog = new THREE.FogExp2(cfg.fogColor, cfg.fogDensity);

  const rand = makeRng(0x9a10da66);

  // -------------------------------------------------------------------------
  // 1. Grounded Instanced Red-Rock Rubble & Frost Scree (R6 Micro-Dressing)
  // -------------------------------------------------------------------------
  const rubbleGeo = createStratifiedRockMonolith(0.48, 0.24, 0.42, 811, {
    segX: 2,
    segY: 2,
    segZ: 2,
    strataSteps: 1,
    taperTop: 0.68,
    roughnessAmp: 0.28,
  });
  ensureContactOcclusion(rubbleGeo);
  const rubbleMat = buildPagodaMaterial('chasmFloorSlab').material;
  const rubbleCount = 140;
  const rubble = new THREE.InstancedMesh(rubbleGeo, rubbleMat, rubbleCount);
  rubble.name = 'chasm_floor_rubble';
  rubble.castShadow = false;
  rubble.receiveShadow = true;

  const dummy = new THREE.Object3D();
  for (let i = 0; i < rubbleCount; i++) {
    const ang = rand() * Math.PI * 2;
    const dist = 9.4 + rand() * 9.5;
    const rx = Math.cos(ang) * dist;
    const rz = Math.sin(ang) * dist;
    const ry = chasmFloorHeight(rx, rz);
    const s = 0.45 + rand() * 1.45;
    dummy.position.set(rx, ry + 0.04 * s, rz);
    dummy.rotation.set((rand() - 0.5) * 0.35, rand() * Math.PI * 2, (rand() - 0.5) * 0.35);
    dummy.scale.set(s, s * (0.55 + rand() * 0.6), s * (0.75 + rand() * 0.5));
    dummy.updateMatrix();
    rubble.setMatrixAt(i, dummy.matrix);
  }
  rubble.instanceMatrix.needsUpdate = true;
  group.add(rubble);

  // -------------------------------------------------------------------------
  // 2. Drifting Winter Snow / Ash Motes & Curse Embers (InstancedMesh)
  // -------------------------------------------------------------------------
  const uMoteColor = uniform(new THREE.Color('#c8dce8'));
  const moteMat = new MeshBasicNodeMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.NormalBlending,
  });
  moteMat.name = 'wukongPagoda/snowAshMote';
  const moteDist = length(uv().sub(vec2(0.5, 0.5))).mul(2.0);
  const moteAlpha = smoothstep(1.0, 0.15, moteDist).mul(0.58);
  moteMat.colorNode = uMoteColor;
  moteMat.opacityNode = moteAlpha;

  const moteCount = 160;
  const moteGeo = new THREE.PlaneGeometry(0.11, 0.11);
  const motes = new THREE.InstancedMesh(moteGeo, moteMat, moteCount);
  motes.name = 'chasm_snow_ash_motes';
  motes.userData.fx = 'snowAshMotes';
  motes.frustumCulled = false;

  const moteSeeds: { x: number; y: number; z: number; speed: number; phase: number; size: number }[] = [];
  for (let i = 0; i < moteCount; i++) {
    const ang = rand() * Math.PI * 2;
    const rad = 5.5 + rand() * 11.5;
    moteSeeds.push({
      x: Math.cos(ang) * rad,
      y: 2.5 + rand() * 34.0,
      z: Math.sin(ang) * rad,
      speed: 0.45 + rand() * 0.75,
      phase: rand() * Math.PI * 2,
      size: 0.6 + rand() * 1.1,
    });
  }
  group.add(motes);

  // -------------------------------------------------------------------------
  // 3. Soft Layered Cold Chasm Mist Cards (subtle atmospheric depth separation!)
  // -------------------------------------------------------------------------
  const uMistColor = uniform(new THREE.Color('#8ea8be'));
  const uMistOpacity = uniform(0.11);
  const mistMat = new MeshBasicNodeMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  mistMat.name = 'wukongPagoda/chasmMistCard';
  const mUv = uv();
  const radialFade = smoothstep(0.5, 0.08, length(mUv.sub(vec2(0.5, 0.5))));
  const wispNoise = lutFbm(vec3(mUv.x.mul(3.0), mUv.y.mul(3.0), float(0.4)), 2).mul(0.5).add(0.5);
  mistMat.colorNode = uMistColor;
  mistMat.opacityNode = clamp(radialFade.mul(wispNoise).mul(uMistOpacity), 0, 0.35);

  const mistCards: { mesh: THREE.Mesh; baseX: number; baseY: number; baseZ: number; phase: number }[] = [];
  const mistCoords: [number, number, number, number][] = [
    [-8.5, 13.5, -5.5, 20],
    [8.2, 17.5, -6.5, 22],
    [0.0, 27.5, -9.5, 26],
    [-10.2, 22.5, 0.5, 18],
    [-9.5, 8.5, -2.5, 18],
    [0.0, 6.5, -11.5, 22],
    [7.5, 25.0, -4.2, 20],
  ];
  const mistPlaneGeo = new THREE.PlaneGeometry(1, 0.55);
  for (let i = 0; i < mistCoords.length; i++) {
    const [mx, my, mz, ms] = mistCoords[i];
    const card = new THREE.Mesh(mistPlaneGeo, mistMat);
    card.name = `chasm_mist_wisp_${i}`;
    card.userData.fx = 'chasmMist';
    card.position.set(mx, my, mz);
    card.scale.set(ms, ms, 1);
    card.lookAt(0, my * 0.65, 14.5);
    group.add(card);
    mistCards.push({ mesh: card, baseX: mx, baseY: my, baseZ: mz, phase: i * 1.4 });
  }

  // Rising sparks around braziers (subtle warm embers / crimson curse sparks!)
  const uEmberColor = uniform(new THREE.Color('#ffaa48'));
  const emberMat = new MeshBasicNodeMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  emberMat.name = 'wukongPagoda/emberSparks';
  emberMat.colorNode = uEmberColor.mul(2.4);
  emberMat.opacityNode = smoothstep(1.0, 0.1, length(uv().sub(vec2(0.5, 0.5))).mul(2.0)).mul(0.85);

  const emberCount = Math.max(1, brazierAnchors.length) * 14;
  const embers = new THREE.InstancedMesh(new THREE.PlaneGeometry(0.08, 0.08), emberMat, emberCount);
  embers.name = 'brazier_ember_sparks';
  embers.userData.fx = 'emberSparks';
  embers.frustumCulled = false;
  group.add(embers);

  const setMood = (mood: PagodaMood) => {
    const m = ds.lighting[mood];
    if (scene.fog instanceof THREE.FogExp2) {
      scene.fog.color.set(m.fogColor);
      scene.fog.density = m.fogDensity;
    }
    if (mood === 'skylight') {
      uMoteColor.value.set('#dcebf6');
      uMistColor.value.set('#9ab6cc');
      uMistOpacity.value = 0.21;
      uEmberColor.value.set('#ff9e42');
    } else {
      uMoteColor.value.set('#ff4a56');
      uMistColor.value.set('#7a1822');
      uMistOpacity.value = 0.22;
      uEmberColor.value.set('#ff2236');
    }
  };

  const update = (time: number, isStatic: boolean) => {
    const t = isStatic ? 0 : time;
    for (let i = 0; i < moteCount; i++) {
      const m = moteSeeds[i];
      const yCycle = ((m.y - t * m.speed) % 34 + 34) % 34 + 2.2;
      const swayX = Math.sin(t * 0.65 + m.phase) * 0.55;
      const swayZ = Math.cos(t * 0.55 + m.phase * 1.3) * 0.55;
      dummy.position.set(m.x + swayX, yCycle, m.z + swayZ);
      dummy.rotation.set(0, m.phase + t * 0.25, 0);
      dummy.scale.setScalar(m.size);
      dummy.updateMatrix();
      motes.setMatrixAt(i, dummy.matrix);
    }
    motes.instanceMatrix.needsUpdate = true;

    for (const c of mistCards) {
      c.mesh.position.x = c.baseX + Math.sin(t * 0.14 + c.phase) * 0.9;
      c.mesh.position.y = c.baseY + Math.cos(t * 0.11 + c.phase) * 0.35;
    }

    if (brazierAnchors.length > 0) {
      let idx = 0;
      for (let b = 0; b < brazierAnchors.length; b++) {
        const anchor = brazierAnchors[b];
        for (let k = 0; k < 14; k++) {
          const cycle = ((t * (0.45 + (k % 5) * 0.12) + k * 0.37 + b * 0.7) % 1 + 1) % 1;
          const r = 0.12 + cycle * 0.42;
          const ang = k * 2.1 + t * 1.2;
          dummy.position.set(
            anchor.x + Math.cos(ang) * r,
            anchor.y + cycle * 3.8,
            anchor.z + Math.sin(ang) * r,
          );
          dummy.rotation.set(0, ang, 0);
          dummy.scale.setScalar((1 - cycle * 0.7) * 0.9);
          dummy.updateMatrix();
          embers.setMatrixAt(idx++, dummy.matrix);
        }
      }
      embers.instanceMatrix.needsUpdate = true;
    }
  };

  setMood(initialMood);
  update(0, true);
  scene.add(group);

  return { group, rubbleCount, moteCount, setMood, update };
}
