import * as THREE from 'three';
import type { WebGPURenderer } from 'three/webgpu';
import {
  AutomotiveStudioIBL,
  createStaticShadowBaker,
  type LoadedHdriEntry,
  type StaticShadowBakerHandle,
} from '@/runtime';
import studioHdriUrl from '@/assets/hdri/studio_small_09_1k.hdr?url';
import sunsetHdriUrl from '@/assets/hdri/qwantani_sunset_puresky_1k.hdr?url';
import type { PhotorealEnvId } from './brief';

export interface PhotorealLightingHandle {
  readonly ibl: AutomotiveStudioIBL;
  readonly studioHdri: LoadedHdriEntry;
  readonly sunsetHdri: LoadedHdriEntry;
  readonly keyLight: THREE.DirectionalLight;
  readonly shadowBaker: StaticShadowBakerHandle;
  /** Switch complete HDRI + directional key + cove accent + exposure lighting for Studio vs Sunset. */
  setEnvironment(env: PhotorealEnvId): void;
  /** Keep the tight 2048² key shadow frustum centered on the moving Ferrari along the coastal loop. */
  followCar(carPos: Readonly<THREE.Vector3>, env: PhotorealEnvId): void;
  /** Rebake the static directional shadow (e.g. if car rotates). */
  rebakeShadow(): void;
  dispose(): void;
}

/**
 * Real-Photography Dual-Environment Lighting Rig for Scene `014-automotive-photoreal-benchmark`:
 *
 * - Loads & PMREM-prefilters TWO genuine CC0 1K Poly Haven `.hdr` HDRIs offline via Vite `?url`
 *   using Q1 `AutomotiveStudioIBL` (`0` external requests over `file://`):
 *   1. `studio_small_09_1k.hdr` (18 EV studio softboxes) for `GT7 Industrial Concrete Studio`
 *   2. `venice_sunset_1k.hdr` (19 EV golden-hour coastal sky) for `Sunset Coastal Highway`
 * - Uses Q1 `StaticShadowBaker` on a tight 2048² key directional shadow frustum focused around
 *   the Ferrari (`0` shadow passes/frame in steady state).
 */
export async function setupPhotorealLighting(
  scene: THREE.Scene,
  renderer: WebGPURenderer,
  initialEnv: PhotorealEnvId = 'studio',
): Promise<PhotorealLightingHandle> {
  renderer.toneMapping = THREE.AgXToneMapping;
  renderer.toneMappingExposure = 1.02;

  const ibl = new AutomotiveStudioIBL(renderer);
  const [studioHdri, sunsetHdri] = await Promise.all([
    ibl.load('studio_small_09', studioHdriUrl),
    // Dark asphalt lower-hemisphere bounce (0.16x) + warm golden horizon ribbon (0.32) kills dusty-pink door washout!
    ibl.load('qwantani_sunset_puresky', sunsetHdriUrl, {
      groundBounceAttenuation: 0.16,
      horizonRibbonBoost: 0.32,
    }),
  ]);

  // Primary shadow-casting directional key (tight frustum [-4.2, 4.2]m -> razor-sharp 4mm texels!)
  const keyLight = new THREE.DirectionalLight('#fff5ea', 1.45);
  keyLight.position.set(5.2, 7.6, -4.4);
  keyLight.target.position.set(0, 0.45, 0.15);
  keyLight.castShadow = true;
  keyLight.shadow.mapSize.set(2048, 2048);
  keyLight.shadow.camera.near = 1.0;
  keyLight.shadow.camera.far = 26.0;
  keyLight.shadow.camera.left = -4.2;
  keyLight.shadow.camera.right = 4.2;
  keyLight.shadow.camera.top = 4.2;
  keyLight.shadow.camera.bottom = -4.2;
  keyLight.shadow.bias = -0.00035;
  keyLight.shadow.normalBias = 0.018;
  scene.add(keyLight);
  scene.add(keyLight.target);

  // Subtle ambient bounce hemisphere (kept very low so HDRI IBL + BakedContactShadow preserve deep contrast!)
  const hemiLight = new THREE.HemisphereLight('#c8d4e6', '#1c1d22', 0.22);
  scene.add(hemiLight);

  // Studio-only warm-amber architectural grazing cove fill lights (non-shadow, illuminates rear concrete formwork wall!)
  const studioCoveLight1 = new THREE.PointLight('#ff9c48', 18.0, 15.0, 1.8);
  studioCoveLight1.position.set(-9.6, 1.35, 2.5);
  scene.add(studioCoveLight1);

  const studioCoveLight2 = new THREE.PointLight('#ff9a46', 16.0, 15.0, 1.8);
  studioCoveLight2.position.set(0.0, 1.35, 13.8);
  scene.add(studioCoveLight2);

  // Subtle cool rim key kicker in studio to outline rear fender haunch & roof curve
  const studioRimLight = new THREE.DirectionalLight('#c4daf4', 0.55);
  studioRimLight.position.set(-6.5, 4.2, 6.8);
  studioRimLight.castShadow = false;
  scene.add(studioRimLight);

  // Subtle twilight sky fill for sunset highway so shadowed front fascia stays deeply sculpted
  const sunsetSkyFill = new THREE.DirectionalLight('#9ab2dc', 0.48);
  sunsetSkyFill.position.set(7.8, 4.6, -6.2);
  sunsetSkyFill.castShadow = false;
  scene.add(sunsetSkyFill);

  // Q1 StaticShadowBaker freezes static shadow maps after initial bake -> 0 shadow passes/frame!
  const shadowBaker = createStaticShadowBaker(scene);

  const applyEnvironment = (env: PhotorealEnvId): void => {
    if (env === 'studio') {
      // Studio HDRI rotated so long softbox ribbons glide smoothly across the Ferrari hood, front fender & side!
      ibl.apply(scene, studioHdri, {
        environmentIntensity: 0.96,
        rotationY: 0.78,
        asBackground: false,
      });
      scene.background = new THREE.Color('#090b0f');
      scene.fog = new THREE.FogExp2('#0d1015', 0.015);

      keyLight.color.set('#fff5e8');
      keyLight.intensity = 1.75;
      keyLight.position.set(4.5, 6.8, -4.4);

      hemiLight.color.set('#b8c6db');
      hemiLight.groundColor.set('#14161a');
      hemiLight.intensity = 0.14;

      studioCoveLight1.visible = true;
      studioCoveLight2.visible = true;
      studioRimLight.visible = true;
      sunsetSkyFill.visible = false;
      renderer.toneMappingExposure = 1.02;
    } else {
      // Sunset Coastal Highway: genuine CC0 `qwantani_sunset_puresky` 22 EV pure golden-hour sky!
      // Lower hemisphere attenuated to 0.16x asphalt bounce -> deep rich Rosso Corsa door + golden shoulder ribbon!
      ibl.apply(scene, sunsetHdri, {
        environmentIntensity: 1.04,
        rotationY: -1.16,
        asBackground: true,
        backgroundBlurriness: 0.0,
        backgroundIntensity: 0.78,
      });
      // Warm golden-twilight atmospheric haze blending distant coastal ridges smoothly into sunset horizon
      scene.fog = new THREE.FogExp2('#6e483a', 0.0015);

      // Low 3/4 golden-hour raking sun skimming across hood, front fender & door -> deep glowing Rosso Corsa!
      keyLight.color.set('#ff993d');
      keyLight.intensity = 3.45;
      keyLight.position.set(11.8, 3.0, -3.2);

      hemiLight.color.set('#6b7fa8');
      hemiLight.groundColor.set('#140f0d');
      hemiLight.intensity = 0.16;

      studioCoveLight1.visible = false;
      studioCoveLight2.visible = false;
      studioRimLight.visible = false;
      sunsetSkyFill.color.set('#ff9d54');
      sunsetSkyFill.position.set(-11.0, 2.2, 8.2);
      sunsetSkyFill.intensity = 0.72;
      sunsetSkyFill.visible = true;
      renderer.toneMappingExposure = 0.98;
    }

    shadowBaker.rebakeAll();
  };

  const followCar = (carPos: Readonly<THREE.Vector3>, env: PhotorealEnvId): void => {
    const ox = env === 'studio' ? 4.5 : 11.8;
    const oy = env === 'studio' ? 6.8 : 3.0;
    const oz = env === 'studio' ? -4.4 : -3.2;
    keyLight.target.position.set(carPos.x, carPos.y + 0.45, carPos.z + 0.15);
    keyLight.position.set(carPos.x + ox, carPos.y + oy, carPos.z + oz);
    keyLight.target.updateMatrixWorld();
    shadowBaker.rebakeKey();
  };

  applyEnvironment(initialEnv);

  return {
    ibl,
    studioHdri,
    sunsetHdri,
    keyLight,
    shadowBaker,
    setEnvironment: applyEnvironment,
    followCar,
    rebakeShadow() {
      shadowBaker.rebakeKey();
    },
    dispose() {
      ibl.dispose();
    },
  };
}
