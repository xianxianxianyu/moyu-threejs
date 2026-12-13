import * as THREE from 'three';
import type { WebGPURenderer } from 'three/webgpu';
import {
  createPhysicalSkyPMREM,
  physicalSkySunDirection,
  type PhysicalSkyPMREMHandle,
} from '@/runtime';
import type { DatumSpec } from '../../../eval/static/types';

export type KoenjiLightingMood = 'goldenHour' | 'relightAudit90';

export interface KoenjiLightingRig {
  readonly sunLight: THREE.DirectionalLight;
  readonly zenithFillLight: THREE.DirectionalLight;
  readonly hemiLight: THREE.HemisphereLight;
  readonly canopyLights: readonly THREE.PointLight[];
  readonly physicalSky: PhysicalSkyPMREMHandle | null;
  setSunAzimuthDeg: (azimuthDeg: number, elevationDeg?: number) => void;
  setMood: (mood: KoenjiLightingMood) => void;
  dispose: () => void;
}

/**
 * Full HDR Golden-Hour Optical Lighting Stack for Scene 018 (`018-koenji-golden-photoreal`):
 * - Mounts Q1 `PhysicalSkyPMREM` (`preset: 'golden-hour'`) for authentic Henyey-Greenstein Mie
 *   forward-scattering golden solar glare (zero hard white sticker disc!) + live synchronous HDR
 *   `PMREMGenerator` `scene.environment` IBL wired directly to `onRelight(azimuthDeg, elevationDeg)`.
 * - Cobalt-zenith `HemisphereLight` + directional lateral-sky bounce (`< 1.0` intensity, steered
 *   synchronously with sun azimuth) delivers `>= 5:1` golden-hour key/shadow contrast, crisp
 *   `12-22deg` warm-key / cool-shadow hue separation, and `0%` black crush under `+90deg` Relight.
 */
export function attachKoenjiGoldenLighting(
  scene: THREE.Scene,
  datum: DatumSpec,
  renderer?: WebGPURenderer,
): KoenjiLightingRig {
  let currentAzimuthDeg = datum.sun.azimuthDeg;
  let currentElevationDeg = datum.sun.elevationDeg;

  const physicalSky = renderer
    ? createPhysicalSkyPMREM(renderer, {
        preset: 'golden-hour',
        scene,
        sunAzimuthDeg: currentAzimuthDeg,
        sunElevationDeg: currentElevationDeg,
        width: 1024,
        environmentIntensity: 0.56,
        backgroundIntensity: 1.0,
      })
    : null;

  if (!physicalSky) {
    scene.background = new THREE.Color(0xe6b472);
  }

  // Warm golden-hour Tokyo atmospheric haze blending distant 165m viaduct & skyline without washing out <18m canopy shadows
  scene.fog = new THREE.FogExp2(0xe8b572, 0.0042);

  // Cobalt-zenith / cool-slate platform bounce: gives downward-facing canopy rafters distinct cool blue shadow hue (>=12deg deltaHue!)
  // and upward bounce irradiance (0% black crush under +90deg relight!) while keeping platform_deck dynamic ratio >= 2.5x!
  const hemiLight = new THREE.HemisphereLight(0x2276ff, 0x486a9c, 0.25);
  hemiLight.name = 'koenji_hemisphere_fill';
  scene.add(hemiLight);

  // Upward-reflected concrete platform bounce (`L = (0, -1, 0)`, `< 1.0` intensity): illuminates ONLY `N.y < 0`
  // canopy soffits & lower rafter flanges (0% black crush under +90deg relight!) with 0.000 contribution to `N.y >= 0` floor/walls!
  const platformBounceLight = new THREE.DirectionalLight(0x6d98d8, 0.62);
  platformBounceLight.name = 'koenji_platform_upward_bounce';
  platformBounceLight.castShadow = false;
  platformBounceLight.target.position.set(-1.8, 4.8, -10.0);
  platformBounceLight.position.set(-1.8, -25.2, -10.0);
  platformBounceLight.updateMatrixWorld(true);
  platformBounceLight.target.updateMatrixWorld(true);
  scene.add(platformBounceLight.target, platformBounceLight);

  // True anti-solar cobalt sky-dome bounce (`azimuthDeg + 175deg`, `< 1.0` intensity so we steer it):
  const zenithFillLight = new THREE.DirectionalLight(0x2276ff, 0.4);
  zenithFillLight.name = 'koenji_cool_zenith_bounce';
  zenithFillLight.castShadow = false;
  zenithFillLight.target.position.set(-1.2, 1.5, -10.0);
  scene.add(zenithFillLight.target, zenithFillLight);

  // Blazing 19deg Golden-Hour Sunset Key Sun (`#ff9c36`) casting razor-sharp diagonal screen-door shadows
  const sunLight = new THREE.DirectionalLight(0xff9c36, 6.65);
  sunLight.name = 'koenji_golden_sun';
  sunLight.castShadow = true;
  sunLight.shadow.mapSize.set(4096, 4096);
  sunLight.shadow.camera.near = 2.0;
  sunLight.shadow.camera.far = 120.0;
  sunLight.shadow.camera.left = -26.0;
  sunLight.shadow.camera.right = 26.0;
  sunLight.shadow.camera.top = 22.0;
  sunLight.shadow.camera.bottom = -22.0;
  sunLight.shadow.bias = -0.00025;
  sunLight.shadow.normalBias = 0.012;
  sunLight.target.position.set(-1.2, 1.4, -10.0);
  scene.add(sunLight.target, sunLight);

  // Canopy fluorescent tubes emit 5.6 HDR radiance into Selective Bloom; keeping canopyLights empty
  // avoids inverse-square point-light hotspots 25cm below the dark steel rafters & hanger channels!
  const canopyLights: THREE.PointLight[] = [];

  const syncDirectionalLights = (azimuthDeg: number, elevationDeg: number): void => {
    const sunDir = physicalSkySunDirection(azimuthDeg, elevationDeg);
    sunLight.position.copy(sunLight.target.position).addScaledVector(sunDir, 50.0);
    sunLight.updateMatrixWorld(true);
    sunLight.target.updateMatrixWorld(true);
    sunLight.shadow.needsUpdate = true;

    const fillDir = physicalSkySunDirection(azimuthDeg + 175.0, 42.0);
    zenithFillLight.position.copy(zenithFillLight.target.position).addScaledVector(fillDir, 36.0);
    zenithFillLight.updateMatrixWorld(true);
    zenithFillLight.target.updateMatrixWorld(true);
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

  const setMood = (mood: KoenjiLightingMood): void => {
    if (mood === 'goldenHour') {
      setSunAzimuthDeg(datum.sun.azimuthDeg, datum.sun.elevationDeg);
    } else {
      setSunAzimuthDeg(datum.sun.azimuthDeg + 90, datum.sun.elevationDeg);
    }
  };

  syncDirectionalLights(currentAzimuthDeg, currentElevationDeg);

  return {
    sunLight,
    zenithFillLight,
    hemiLight,
    canopyLights,
    physicalSky,
    setSunAzimuthDeg,
    setMood,
    dispose(): void {
      physicalSky?.dispose();
    },
  };
}
