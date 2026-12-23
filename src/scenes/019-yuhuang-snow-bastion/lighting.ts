import * as THREE from 'three';
import { uniform } from 'three/tsl';
import type { UniformNode, WebGPURenderer } from 'three/webgpu';
import {
  createCloudGoboUniforms,
  createPhysicalSkyPMREM,
  physicalSkySunDirection,
  updateCloudGobo,
  type CloudGoboUniforms,
  type PhysicalSkyPMREMHandle,
} from '@/runtime';
import type { DatumSpec } from '../../../eval/static/types';

export type YuhuangLightingMood = 'winterDusk' | 'relightAudit90';

export interface YuhuangLightingRig {
  readonly sunLight: THREE.DirectionalLight;
  readonly heroSunBreakSpot: THREE.SpotLight;
  readonly skyFillLight: THREE.DirectionalLight;
  readonly hemiLight: THREE.HemisphereLight;
  readonly localWarmLights: readonly THREE.PointLight[];
  readonly physicalSky: PhysicalSkyPMREMHandle | null;
  readonly cloudGoboUniforms: CloudGoboUniforms;
  readonly sunDirUniform: UniformNode<'vec3', THREE.Vector3>;
  setSunAzimuthDeg: (azimuthDeg: number, elevationDeg?: number) => void;
  setMood: (mood: YuhuangLightingMood) => void;
  dispose: () => void;
}

/**
 * Dual-Temperature Cinematic Winter Dusk Lighting Stack (`019-yuhuang-snow-bastion`):
 * - `PhysicalSkyPMREM` (`elevationDeg: 14, azimuthDeg: 242`) for warm horizon break + cool sky IBL.
 * - Warm `3600K` low winter key sun casting crisp diagonal shadows across snow courtyards & eaves.
 * - Cool `7200K` slate-blue winter sky `HemisphereLight` so snow shadows glow cold indigo vs warm gold.
 * - Pooled `2200K` warm amber local illumination inside `天王殿`, `过山门` tunnel, Bell/Drum towers,
 *   `玉皇阁` 1F/2F eaves, and `>= 8` courtyard/rampart iron braziers!
 */
export function attachYuhuangLighting(
  scene: THREE.Scene,
  datum: DatumSpec,
  brazierPositions: ReadonlyArray<readonly [number, number, number]>,
  renderer?: WebGPURenderer,
): YuhuangLightingRig {
  let currentAzimuthDeg = datum.sun.azimuthDeg;
  let currentElevationDeg = datum.sun.elevationDeg;

  const physicalSky = renderer
    ? createPhysicalSkyPMREM(renderer, {
        preset: 'golden-hour',
        scene,
        sunAzimuthDeg: currentAzimuthDeg,
        sunElevationDeg: currentElevationDeg,
        width: 1024,
        environmentIntensity: 0.28,
        backgroundIntensity: 0.92,
      })
    : null;

  if (!physicalSky) {
    scene.background = new THREE.Color(0x6e88a8);
  }

  // Subtle far aerial fog complementing height-stratified volumetric ground mist (clean aerial oblique_45!)
  scene.fog = new THREE.FogExp2(0xa8bdd4, 0.00032);

  // Crisp freezing winter cobalt sky fill + muted snow-sky ground bounce for crisp 3:1 grouping
  const hemiLight = new THREE.HemisphereLight(0x366ad0, 0x6b8eb8, 0.46);
  hemiLight.name = 'yuhuang_winter_hemi_fill';
  scene.add(hemiLight);

  // Warm pale 4000K winter dusk sun key — added FIRST so WorldCouplingField reads the primary sun!
  const sunLight = new THREE.DirectionalLight(0xffdfb8, 12.6);
  sunLight.name = 'yuhuang_winter_sun';
  sunLight.castShadow = true;
  sunLight.shadow.mapSize.set(4096, 4096);
  sunLight.shadow.camera.near = 20.0;
  sunLight.shadow.camera.far = 210.0;
  sunLight.shadow.camera.left = -76.0;
  sunLight.shadow.camera.right = 76.0;
  sunLight.shadow.camera.top = 66.0;
  sunLight.shadow.camera.bottom = -66.0;
  sunLight.shadow.bias = -0.00008;
  sunLight.shadow.normalBias = 0.005;
  sunLight.target.position.set(0.0, 5.0, -4.0);
  scene.add(sunLight.target, sunLight);

  // Warm 3450K golden sun-break spotlight focused on Triple-Eave Jingbianlou (>= 3:1 hero pop above cool foreground)
  const heroSunBreakSpot = new THREE.SpotLight(0xffbe68, 9.8, 240.0, 0.24, 0.72, 0.0);
  heroSunBreakSpot.name = 'yuhuang_cloud_break_spotlight';
  heroSunBreakSpot.castShadow = false;
  heroSunBreakSpot.target.position.set(0.0, 12.0, -14.5);
  scene.add(heroSunBreakSpot.target, heroSunBreakSpot);

  // Cloud-gobo value-grouping uniforms & live sun direction uniform (updated on relight!)
  const initSunDir = physicalSkySunDirection(currentAzimuthDeg, currentElevationDeg);
  const sunDirUniform = uniform(initSunDir.clone());
  const cloudGoboUniforms = createCloudGoboUniforms({
    focusCenterXZ: [0.0, -10.5],
    focusInnerRadiusM: 20.0,
    focusOuterRadiusM: 44.0,
    shadowFloor: 0.35,
    cloudScaleM: 48.0,
    noiseBreakup: 0.28,
    sunDir: [initSunDir.x, initSunDir.y, initSunDir.z],
  });

  // Subtle anti-solar slate-blue fill preventing dead black shadows on East bastion & under +90deg relight
  const skyFillLight = new THREE.DirectionalLight(0x528be8, 0.36);
  skyFillLight.name = 'yuhuang_cool_sky_fill';
  skyFillLight.castShadow = false;
  skyFillLight.target.position.set(0.0, 4.5, -4.0);
  scene.add(skyFillLight.target, skyFillLight);

  // Restrained snow upward bounce keeping archway vaults & under-eaves dark (70-85% cavity occlusion)
  const snowUpBounceLight = new THREE.DirectionalLight(0x9ec8ff, 0.16);
  snowUpBounceLight.name = 'yuhuang_snow_upward_bounce';
  snowUpBounceLight.castShadow = false;
  snowUpBounceLight.target.position.set(0.0, 5.0, -4.0);
  scene.add(snowUpBounceLight.target, snowUpBounceLight);

  // Physically-coupled secondary courtyard-snow bounce during +90deg south-sun relight (strictly 0 when sunDir.z <= 0)
  const facadeBounceLight = new THREE.DirectionalLight(0xffe6c4, 0.0);
  facadeBounceLight.name = 'yuhuang_south_facade_bounce';
  facadeBounceLight.castShadow = false;
  facadeBounceLight.position.set(-8.0, 7.2, 37.0);
  facadeBounceLight.target.position.set(0.0, 2.8, 19.0);
  scene.add(facadeBounceLight.target, facadeBounceLight);

  // Pooled 2200K warm amber local point lights (no shadow maps -> cheap on WebGPU & WebGL2!)
  const localWarmLights: THREE.PointLight[] = [];
  const addWarmLight = (
    name: string,
    x: number,
    y: number,
    z: number,
    intensity: number,
    distance: number,
  ): void => {
    const pt = new THREE.PointLight(0xff8a2c, intensity, distance, 1.8);
    pt.name = name;
    pt.position.set(x, y, z);
    pt.castShadow = false;
    scene.add(pt);
    localWarmLights.push(pt);
  };

  // Architectural doorway, tunnel & eave lantern warm pools (kept restrained so vaults/eaves stay darker than facades!)
  addWarmLight('warm_tianwang_door', 0.0, 4.8, 33.0, 10.0, 14.0);
  addWarmLight('warm_gate_tunnel', 0.0, 6.1, 1.9, 6.0, 9.5);
  addWarmLight('warm_pavilion_1f_s', 0.0, 8.2, -10.4, 10.0, 14.0);
  addWarmLight('warm_pavilion_1f_w', -6.8, 8.2, -15.5, 8.0, 12.0);
  addWarmLight('warm_pavilion_1f_e', 6.8, 8.2, -15.5, 8.0, 12.0);
  addWarmLight('warm_pavilion_2f_s', 0.0, 11.9, -11.4, 14.0, 14.0);
  addWarmLight('warm_pavilion_3f_eave', 0.0, 15.2, -10.8, 20.0, 18.0);
  addWarmLight('warm_bell_tower', 11.5, 8.0, -3.5, 10.0, 12.0);
  addWarmLight('warm_drum_tower', -11.5, 8.0, -3.5, 10.0, 12.0);
  addWarmLight('warm_lower_censer_ember', 0.0, 3.38, 21.5, 1.8, 2.6);

  // Brazier fire baskets (use first 10 key braziers for crisp warm snow-pools at low GPU cost)
  brazierPositions.slice(0, 10).forEach(([bx, by, bz], idx) => {
    const isStairFoot = bz > 8.0 && bz < 15.0 && Math.abs(bx) < 5.0;
    const intensity = isStairFoot ? 11.5 : 7.2;
    const distance = isStairFoot ? 9.5 : 10.5;
    const yOff = isStairFoot ? 0.12 : 0.55;
    addWarmLight(`warm_brazier_${idx}`, bx, by + yOff, bz, intensity, distance);
  });

  const syncDirectionalLights = (azDeg: number, elDeg: number): void => {
    const sunDir = physicalSkySunDirection(azDeg, elDeg);
    sunLight.position.copy(sunLight.target.position).addScaledVector(sunDir, 125.0);
    sunLight.updateMatrixWorld(true);
    sunLight.target.updateMatrixWorld(true);
    sunLight.shadow.needsUpdate = true;

    heroSunBreakSpot.position.copy(heroSunBreakSpot.target.position).addScaledVector(sunDir, 130.0);
    heroSunBreakSpot.updateMatrixWorld(true);
    heroSunBreakSpot.target.updateMatrixWorld(true);

    sunDirUniform.value.copy(sunDir);
    updateCloudGobo(cloudGoboUniforms, {
      sunDir: [sunDir.x, sunDir.y, sunDir.z],
    });

    const fillDir = physicalSkySunDirection(azDeg + 170.0, 22.0);
    skyFillLight.position.copy(skyFillLight.target.position).addScaledVector(fillDir, 90.0);
    skyFillLight.updateMatrixWorld(true);
    skyFillLight.target.updateMatrixWorld(true);

    const upBounceDir = physicalSkySunDirection(azDeg, -28.0);
    snowUpBounceLight.position.copy(snowUpBounceLight.target.position).addScaledVector(upBounceDir, 90.0);
    snowUpBounceLight.updateMatrixWorld(true);
    snowUpBounceLight.target.updateMatrixWorld(true);

    facadeBounceLight.intensity = Math.max(0.0, sunDir.z) * 2.4;
    facadeBounceLight.updateMatrixWorld(true);
    facadeBounceLight.target.updateMatrixWorld(true);
  };

  const setSunAzimuthDeg = (azimuthDeg: number, elevationDeg = currentElevationDeg): void => {
    const changed =
      Math.abs(azimuthDeg - currentAzimuthDeg) > 1e-4 ||
      Math.abs(elevationDeg - currentElevationDeg) > 1e-4;
    currentAzimuthDeg = azimuthDeg;
    currentElevationDeg = elevationDeg;
    syncDirectionalLights(currentAzimuthDeg, currentElevationDeg);
    if (physicalSky && changed) {
      physicalSky.updateSun(currentAzimuthDeg, currentElevationDeg);
    }
  };

  const setMood = (mood: YuhuangLightingMood): void => {
    if (mood === 'winterDusk') {
      setSunAzimuthDeg(datum.sun.azimuthDeg, datum.sun.elevationDeg);
    } else {
      setSunAzimuthDeg(datum.sun.azimuthDeg + 90, datum.sun.elevationDeg);
    }
  };

  syncDirectionalLights(currentAzimuthDeg, currentElevationDeg);

  return {
    sunLight,
    heroSunBreakSpot,
    skyFillLight,
    hemiLight,
    localWarmLights,
    physicalSky,
    cloudGoboUniforms,
    sunDirUniform,
    setSunAzimuthDeg,
    setMood,
    dispose(): void {
      physicalSky?.dispose();
    },
  };
}
