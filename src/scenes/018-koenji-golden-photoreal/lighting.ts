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
 * Features a soft luminous golden sun disc + warm golden-amber horizon atmospheric mist
 * matching the late-afternoon Tokyo sunset in `refs/hero-01-koenji-sign-golden.png`.
 */
function writeGoldenHourHdrEquirectPixels(
  outHalf: Uint16Array,
  width: number,
  height: number,
  sunDir: THREE.Vector3,
): void {
  for (let y = 0; y < height; y++) {
    const uvY = 1 - (y + 0.5) / height;
    const elev = (uvY - 0.5) * Math.PI;
    const cosEl = Math.cos(elev);
    const sinEl = Math.sin(elev);

    for (let x = 0; x < width; x++) {
      const uvX = (x + 0.5) / width;
      const phi = (uvX - 0.5) * Math.PI * 2;
      // Match three.tsl.js equirectUV: u = atan2(dz, dx) / (2 * PI) + 0.5
      const dx = cosEl * Math.cos(phi);
      const dy = sinEl;
      const dz = cosEl * Math.sin(phi);

      const o = (y * width + x) * 4;

      let r: number;
      let g: number;
      let b: number;

      if (dy >= -0.025) {
        const hNorm = Math.max(0, Math.min(1, (dy + 0.025) / 1.025));
        const horizonMist = Math.pow(1 - hNorm, 2.8);

        // Warm late-afternoon sky: dusty slate-blue zenith -> rich golden-apricot Tokyo sunset mist
        // (kept in [0.5, 1.25] linear outside the solar disc so tone-mapping preserves a visible glowing sun!)
        r = 0.18 * hNorm + 0.76 * (1 - hNorm) + 0.28 * horizonMist;
        g = 0.28 * hNorm + 0.52 * (1 - hNorm) + 0.16 * horizonMist;
        b = 0.48 * hNorm + 0.27 * (1 - hNorm) + 0.05 * horizonMist;

        // Anisotropic Mie golden sun veil + delicate soft-edged ~1.6deg solar disc matching hero-01 reference!
        const mu = Math.max(0, dx * sunDir.x + dy * sunDir.y + dz * sunDir.z);
        const wideVeil = Math.pow(mu, 3.0) * 0.3;
        const aureole = Math.pow(mu, 24.0) * 0.44;
        const innerCorona = Math.pow(mu, 460.0) * 0.85;
        const discT = Math.max(0, Math.min(1, (mu - 0.99958) / (0.99989 - 0.99958)));
        const sunDisc = discT * discT * (3 - 2 * discT) * 14.5;

        r += wideVeil * 1.22 + aureole * 1.28 + innerCorona * 1.2 + sunDisc * 1.18;
        g += wideVeil * 0.82 + aureole * 0.92 + innerCorona * 1.05 + sunDisc * 1.08;
        b += wideVeil * 0.34 + aureole * 0.44 + innerCorona * 0.74 + sunDisc * 0.9;
      } else {
        // Warm concrete ground bounce below horizon (prevents -Y steel beam black-crush without washing out canopy!)
        const gT = Math.max(0, Math.min(1, (dy + 1) / 0.975));
        r = 0.15 + 0.22 * gT;
        g = 0.13 + 0.18 * gT;
        b = 0.11 + 0.14 * gT;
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
  const skyW = 768;
  const skyH = 384;
  const skyHalf = new Uint16Array(skyW * skyH * 4);
  const skyVisualSunElevDeg = Math.min(datum.sun.elevationDeg, 14.2);
  const initialSkySunDir = koenjiSunDirection(datum.sun.azimuthDeg + 2.2, skyVisualSunElevDeg);
  writeGoldenHourHdrEquirectPixels(skyHalf, skyW, skyH, initialSkySunDir);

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
  // Balanced IBL & hemisphere fill: moody dark canopy contrast with zero -Y beam black crush!
  scene.environmentIntensity = 0.58;
  scene.fog = new THREE.FogExp2(0xeab978, 0.0092);

  const hemiLight = new THREE.HemisphereLight(0x9abae4, 0x7a6048, 0.44);
  hemiLight.name = 'koenji_hemisphere_fill';
  scene.add(hemiLight);

  // Sky-hemisphere directional bounce (< 1.0 intensity): back-facing to +X & grazing at baseline
  // (keeping baseline shadows deep and rich!) while swinging onto +X & mid-sky under +90deg relight.
  const skyFillLight = new THREE.DirectionalLight(0x9ec0ec, 0.92);
  skyFillLight.name = 'koenji_cool_sky_fill';
  skyFillLight.castShadow = false;
  skyFillLight.target.position.set(-1.0, 1.4, -8.0);
  scene.add(skyFillLight.target);
  scene.add(skyFillLight);

  // Blazing 19deg Golden-Hour Sunset Sun (`#ffbe70`, high contrast raking across platform tiles & top rail!)
  const sunLight = new THREE.DirectionalLight(0xffb862, 5.55);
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

  // Tightly localized cool-white (`#e8f6ff`) canopy fluorescent pools so steel trusses stay dark & industrial!
  const canopyLights: THREE.PointLight[] = [];
  for (const lz of [2.2, -4.5, -11.5, -18.5, -25.5]) {
    const pl = new THREE.PointLight(0xe8f6ff, 0.56, 7.5, 1.85);
    pl.name = `koenji_canopy_fluorescent_fill_${lz}`;
    pl.position.set(-1.85, 4.26, lz);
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
    // At baseline 151deg (sin = +0.485), fillAz = -4deg (dot(+X) = 0!), fillElev ~ 13.9deg (grazing -> deep shadows!);
    // At +90deg relight 241deg (sin = -0.875), fillAz = +86deg (dot(+X) = +0.67!), fillElev ~ 47.9deg (dot(+Y) = +0.74!).
    const fillElev = Math.max(13, Math.min(50, 26 - Math.sin(azRad) * 25));
    const fillDir = koenjiSunDirection(azimuthDeg - 155, fillElev);
    skyFillLight.position.copy(skyFillLight.target.position).addScaledVector(fillDir, 30);
    skyFillLight.updateMatrixWorld(true);
    skyFillLight.target.updateMatrixWorld(true);

    const skyVisualDir = koenjiSunDirection(azimuthDeg + 2.2, skyVisualSunElevDeg);
    writeGoldenHourHdrEquirectPixels(skyHalf, skyW, skyH, skyVisualDir);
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
