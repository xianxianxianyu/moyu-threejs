import * as THREE from 'three';
import type { DatumSpec } from '../../../eval/static/types';

export type KoenjiLightingMood = 'goldenHour' | 'relightAudit90';

export interface KoenjiLightingRig {
  readonly sunLight: THREE.DirectionalLight;
  readonly skyFillLight: THREE.DirectionalLight;
  readonly hemiLight: THREE.HemisphereLight;
  readonly canopyLights: readonly THREE.PointLight[];
  readonly skyTexture: THREE.DataTexture;
  setSunAzimuthDeg: (azimuthDeg: number) => void;
  setMood: (mood: KoenjiLightingMood) => void;
}

export function koenjiSunDirection(azimuthDeg: number, elevationDeg: number): THREE.Vector3 {
  const az = (azimuthDeg * Math.PI) / 180;
  const el = (elevationDeg * Math.PI) / 180;
  return new THREE.Vector3(
    Math.cos(el) * Math.sin(az),
    Math.sin(el),
    Math.cos(el) * Math.cos(az),
  ).normalize();
}

/**
 * Bake a physical HDR (`HalfFloatType`, linear RGB) golden-hour Rayleigh + Mie scattering
 * equirectangular sky & ground-bounce `DataTexture` aligned with `sunDir`.
 *
 * Crucial WebGPU / WebGL2 `DataTexture` orientation (`flipY = false`):
 * Row `y = 0` is top (`v = 1`, `+Y` zenith) and row `y = height - 1` is bottom (`v = 0`, `-Y` nadir).
 */
function writeGoldenHourHdrEquirectPixels(
  outHalf: Uint16Array,
  width: number,
  height: number,
  sunDir: THREE.Vector3,
): void {
  for (let y = 0; y < height; y++) {
    const uvY = 1 - (y + 0.5) / height; // y=0 -> zenith (+Y), y=height-1 -> nadir (-Y)!
    const elev = (uvY - 0.5) * Math.PI;
    const cosEl = Math.cos(elev);
    const sinEl = Math.sin(elev);

    for (let x = 0; x < width; x++) {
      const uvX = (x + 0.5) / width;
      const phi = (uvX - 0.5) * Math.PI * 2;
      // Three.js equirectUv maps u = atan2(dir.z, -dir.x) / (2*PI) + 0.5 -> dir.x = -cos(el)*cos(phi)
      const dx = -cosEl * Math.cos(phi);
      const dy = sinEl;
      const dz = cosEl * Math.sin(phi);

      const o = (y * width + x) * 4;

      let r: number;
      let g: number;
      let b: number;

      if (dy >= -0.02) {
        const hNorm = Math.max(0, Math.min(1, (dy + 0.02) / 1.02));
        const horizonGlow = Math.pow(1 - hNorm, 2.5);

        // Linear RGB sky gradient: warm cerulean zenith -> luminous golden-apricot Tokyo sunset horizon
        r = 0.24 * hNorm + 0.92 * (1 - hNorm) + 0.28 * horizonGlow;
        g = 0.36 * hNorm + 0.68 * (1 - hNorm) + 0.16 * horizonGlow;
        b = 0.58 * hNorm + 0.42 * (1 - hNorm) + 0.05 * horizonGlow;

        // Forward Mie scattering golden veil + warm solar aureole + crisp 19deg HDR sun disc
        const mu = Math.max(0, dx * sunDir.x + dy * sunDir.y + dz * sunDir.z);
        const wideVeil = Math.pow(mu, 3.2) * 0.58;
        const aureole = Math.pow(mu, 24.0) * 1.35;
        const sunDisc = mu > 0.9986 ? 9.5 : mu > 0.9955 ? 2.8 : 0.0;

        r += wideVeil * 1.15 + aureole * 1.25 + sunDisc * 1.15;
        g += wideVeil * 0.78 + aureole * 0.92 + sunDisc * 1.02;
        b += wideVeil * 0.36 + aureole * 0.52 + sunDisc * 0.82;
      } else {
        // Warm concrete & urban ground bounce below horizon (keeps metallic bottoms physically reflective)
        const gT = Math.max(0, Math.min(1, (dy + 1) / 0.98));
        r = 0.11 + 0.24 * gT;
        g = 0.095 + 0.2 * gT;
        b = 0.08 + 0.16 * gT;
      }

      outHalf[o] = THREE.DataUtils.toHalfFloat(r);
      outHalf[o + 1] = THREE.DataUtils.toHalfFloat(g);
      outHalf[o + 2] = THREE.DataUtils.toHalfFloat(b);
      outHalf[o + 3] = THREE.DataUtils.toHalfFloat(1.0);
    }
  }
}

export function attachKoenjiGoldenLighting(
  scene: THREE.Scene,
  datum: DatumSpec,
): KoenjiLightingRig {
  const skyW = 256;
  const skyH = 128;
  const skyHalf = new Uint16Array(skyW * skyH * 4);
  const initialSunDir = koenjiSunDirection(datum.sun.azimuthDeg, datum.sun.elevationDeg);
  writeGoldenHourHdrEquirectPixels(skyHalf, skyW, skyH, initialSunDir);

  const skyTexture = new THREE.DataTexture(
    skyHalf,
    skyW,
    skyH,
    THREE.RGBAFormat,
    THREE.HalfFloatType,
  );
  skyTexture.name = 'koenji_golden_sky_hdr_equirect';
  skyTexture.mapping = THREE.EquirectangularReflectionMapping;
  skyTexture.colorSpace = THREE.LinearSRGBColorSpace;
  skyTexture.minFilter = THREE.LinearFilter;
  skyTexture.magFilter = THREE.LinearFilter;
  skyTexture.wrapS = THREE.RepeatWrapping;
  skyTexture.wrapT = THREE.ClampToEdgeWrapping;
  skyTexture.flipY = true;
  skyTexture.needsUpdate = true;

  scene.background = skyTexture;
  scene.environment = skyTexture;
  scene.environmentIntensity = 0.62;
  scene.fog = new THREE.FogExp2(0xefd09e, 0.0085);

  // Cool sky zenith vs warm golden concrete bounce hemisphere light
  const hemiLight = new THREE.HemisphereLight(0xb2cdf0, 0x7d654c, 0.58);
  hemiLight.name = 'koenji_hemisphere_fill';
  scene.add(hemiLight);

  // Secondary directional sky-hemisphere bounce (< 1.0 intensity; tracks active solar sky dome across +90deg relight!)
  const skyFillLight = new THREE.DirectionalLight(0xa2c4ee, 0.64);
  skyFillLight.name = 'koenji_cool_sky_fill';
  skyFillLight.castShadow = false;
  skyFillLight.target.position.set(-1.0, 1.4, -8.0);
  scene.add(skyFillLight.target);
  scene.add(skyFillLight);

  // Primary 19deg Golden-Hour Sun with high-res 4096^2 PCF shadow map for razor-sharp diagonal balustrade bars!
  const sunLight = new THREE.DirectionalLight(0xffb964, 4.35);
  sunLight.name = 'koenji_golden_sun';
  sunLight.castShadow = true;
  sunLight.shadow.mapSize.set(4096, 4096);
  sunLight.shadow.camera.near = 2;
  sunLight.shadow.camera.far = 96;
  sunLight.shadow.camera.left = -20;
  sunLight.shadow.camera.right = 20;
  sunLight.shadow.camera.top = 16;
  sunLight.shadow.camera.bottom = -16;
  sunLight.shadow.bias = -0.00025;
  sunLight.shadow.normalBias = 0.01;
  sunLight.target.position.set(-1.0, 1.4, -7.0);
  scene.add(sunLight.target);
  scene.add(sunLight);

  // Localized cool-white fluorescent canopy under-roof fill lights (keeps ceiling trusses moodily shaded!)
  const canopyLights: THREE.PointLight[] = [];
  for (const lz of [2.2, -4.5, -11.5, -18.5, -25.5]) {
    const pl = new THREE.PointLight(0xd2e9ff, 1.05, 8.8, 1.75);
    pl.name = `koenji_canopy_fluorescent_fill_${lz}`;
    pl.position.set(-1.75, 4.24, lz);
    pl.castShadow = false;
    scene.add(pl);
    canopyLights.push(pl);
  }

  const setSunAzimuthDeg = (azimuthDeg: number): void => {
    const dir = koenjiSunDirection(azimuthDeg, datum.sun.elevationDeg);
    sunLight.position.copy(sunLight.target.position).addScaledVector(dir, 42);
    sunLight.updateMatrixWorld(true);
    sunLight.target.updateMatrixWorld(true);
    sunLight.shadow.needsUpdate = true;

    const azRad = (azimuthDeg * Math.PI) / 180;
    const fillElev = 36 + Math.sin(azRad) * 22;
    const fillDir = koenjiSunDirection(azimuthDeg + 35, fillElev);
    skyFillLight.position.copy(skyFillLight.target.position).addScaledVector(fillDir, 30);
    skyFillLight.updateMatrixWorld(true);
    skyFillLight.target.updateMatrixWorld(true);

    writeGoldenHourHdrEquirectPixels(skyHalf, skyW, skyH, dir);
    skyTexture.needsUpdate = true;
  };

  const setMood = (mood: KoenjiLightingMood): void => {
    if (mood === 'goldenHour') {
      setSunAzimuthDeg(datum.sun.azimuthDeg);
    } else {
      setSunAzimuthDeg(datum.sun.azimuthDeg + 90);
    }
  };

  setSunAzimuthDeg(datum.sun.azimuthDeg);

  return {
    sunLight,
    skyFillLight,
    hemiLight,
    canopyLights,
    skyTexture,
    setSunAzimuthDeg,
    setMood,
  };
}
