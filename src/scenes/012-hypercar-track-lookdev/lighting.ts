import * as THREE from 'three';
import { MeshBasicNodeMaterial, PMREMGenerator, type WebGPURenderer } from 'three/webgpu';
import { color, mix, positionLocal, pow, saturate, smoothstep, uniform, vec3 } from 'three/tsl';
import { createStaticShadowBaker, type StaticShadowBakerHandle } from '@/runtime';
import ds from '@/design-system/hypercar-track-lookdev.json';
import type { HypercarStyleMode } from '@/materials/hypercar12r/styleSwitcher';

export interface HypercarLightingRig {
  readonly keyLight: THREE.DirectionalLight;
  readonly rimLight: THREE.DirectionalLight;
  readonly hemiLight: THREE.HemisphereLight;
  readonly garageFillLight: THREE.PointLight;
  readonly gantryCyanLight: THREE.PointLight;
  readonly gantryAmberLight: THREE.PointLight;
  readonly skyDome: THREE.Mesh;
  readonly shadows: StaticShadowBakerHandle;
  /** Switch sky dome, procedural studio+circuit PMREM IBL, lights & fog across all 4 orthogonal styles. */
  setStyle(mode: HypercarStyleMode): void;
  /** Re-center key shadow frustum gently when the Ferrari drives far down the circuit. */
  followCarShadow(carPos: THREE.Vector3): void;
  /** Expose normalized key light direction for anime cel shading synchronization. */
  getSunDirection(out?: THREE.Vector3): THREE.Vector3;
}

/**
 * Bake a high-contrast procedural automotive studio + circuit PMREM cubemap for a given style mode!
 * Crisp linear overhead softbox light strips + horizon glow give car clearcoat, chrome, and
 * windshield glass authentic Gran Turismo–grade specular ribbons on BOTH WebGPU & WebGL2
 * with ZERO external HDRI network fetches!
 */
function bakeStylePmrem(
  renderer: WebGPURenderer,
  pmrem: PMREMGenerator,
  mode: HypercarStyleMode,
): THREE.Texture {
  const envScene = new THREE.Scene();

  const palette =
    mode === 'wetNeon'
      ? {
          bg: '#08101e',
          zenith: '#0a162b',
          horizon: '#1e3c68',
          ground: '#090d14',
          stripA: '#e8f7ff',
          stripB: '#28ecff',
          stripC: '#ffa83a',
          stripIntensity: 5.5,
        }
      : mode === 'daylightGp'
        ? {
            bg: '#5da4e8',
            zenith: '#2a70c9',
            horizon: '#e8f2fc',
            ground: '#3c3b38',
            stripA: '#fff8e8',
            stripB: '#ffffff',
            stripC: '#ffe0a8',
            stripIntensity: 6.2,
          }
        : mode === 'grittyRally'
          ? {
              bg: '#6d6658',
              zenith: '#5b564d',
              horizon: '#b8a88e',
              ground: '#2b241c',
              stripA: '#f5e2c0',
              stripB: '#d6c7ad',
              stripC: '#e8b67d',
              stripIntensity: 3.2,
            }
          : {
              bg: '#48a4f4',
              zenith: '#1e72de',
              horizon: '#ffd8ba',
              ground: '#323a5e',
              stripA: '#ffffff',
              stripB: '#9beeff',
              stripC: '#ffbe82',
              stripIntensity: 5.2,
            };

  envScene.background = new THREE.Color(palette.bg);

  // Inner sky/ground dome inside the PMREM capture room
  const domeGeom = new THREE.SphereGeometry(28, 24, 16);
  const domeMat = new THREE.MeshBasicMaterial({ color: palette.horizon, side: THREE.BackSide });
  envScene.add(new THREE.Mesh(domeGeom, domeMat));

  // Upper zenith cap & lower dark asphalt hemisphere so car sides reflect realistic horizon cut!
  const zenithMesh = new THREE.Mesh(
    new THREE.SphereGeometry(27, 24, 10, 0, Math.PI * 2, 0, Math.PI * 0.42),
    new THREE.MeshBasicMaterial({ color: palette.zenith, side: THREE.BackSide }),
  );
  envScene.add(zenithMesh);

  const groundCap = new THREE.Mesh(
    new THREE.SphereGeometry(27, 24, 10, 0, Math.PI * 2, Math.PI * 0.52, Math.PI * 0.48),
    new THREE.MeshBasicMaterial({ color: palette.ground, side: THREE.BackSide }),
  );
  envScene.add(groundCap);

  // High-contrast overhead LookDev LED softbox light bars & horizon neon bands (the secret to photoreal clearcoat!)
  const addStrip = (
    w: number,
    h: number,
    d: number,
    x: number,
    y: number,
    z: number,
    hex: string,
    mult: number,
    ry = 0,
  ) => {
    const c = new THREE.Color(hex).multiplyScalar(mult);
    const m = new THREE.Mesh(
      new THREE.BoxGeometry(w, h, d),
      new THREE.MeshBasicMaterial({ color: c }),
    );
    m.position.set(x, y, z);
    m.rotation.y = ry;
    envScene.add(m);
  };

  // Longitudinal overhead softboxes (create sleek studio highlight ribbons along the Ferrari's hood, fenders & roof!)
  addStrip(1.8, 0.2, 22, -4.5, 11, 0, palette.stripA, palette.stripIntensity);
  addStrip(1.4, 0.2, 22, 4.5, 11, 0, palette.stripA, palette.stripIntensity * 0.85);
  addStrip(16, 0.25, 1.4, 0, 10.5, -10, palette.stripB, palette.stripIntensity * 1.05);
  addStrip(16, 0.25, 1.2, 0, 9.5, 11, palette.stripC, palette.stripIntensity * 0.9);

  // Horizon side accent strips (produce crisp side-door specular wrap on metallic flake paint!)
  addStrip(0.3, 1.4, 24, -15, 2.8, 0, palette.stripA, palette.stripIntensity * 0.72);
  addStrip(0.3, 1.2, 24, 15, 2.4, 0, palette.stripB, palette.stripIntensity * 0.65);
  addStrip(18, 1.2, 0.3, 0, 2.6, -15, palette.stripB, palette.stripIntensity * 0.85);
  addStrip(18, 1.2, 0.3, 0, 2.6, 15, palette.stripC, palette.stripIntensity * 0.75);

  // Key sun / floodlight disc
  const sunDisc = new THREE.Mesh(
    new THREE.SphereGeometry(2.6, 12, 12),
    new THREE.MeshBasicMaterial({ color: new THREE.Color(palette.stripA).multiplyScalar(palette.stripIntensity * 1.8) }),
  );
  sunDisc.position.set(14, 14, -12);
  envScene.add(sunDisc);

  void renderer;
  const rt = pmrem.fromScene(envScene, 0.015);
  envScene.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.isMesh) {
      m.geometry.dispose();
      (m.material as THREE.Material).dispose();
    }
  });
  return rt.texture;
}

/**
 * Set up full circuit + automotive LookDev lighting, procedural sky dome, cached 4-style PMREM IBL,
 * and Q1 `StaticShadowBaker` (0 shadow passes/frame in steady state).
 */
export async function setupHypercarLighting(
  scene: THREE.Scene,
  renderer: WebGPURenderer,
  initialStyle: HypercarStyleMode = 'wetNeon',
): Promise<HypercarLightingRig> {
  renderer.toneMapping = THREE.AgXToneMapping;
  renderer.toneMappingExposure = ds.lighting[initialStyle].exposure;

  // Procedural Sky Dome (tagged `circuitSkyDome` so DirtyPlanarReflector swaps cleanly to scene.environment)
  const uZenith = uniform(new THREE.Color('#060c1a'));
  const uHorizon = uniform(new THREE.Color('#19335c'));
  const uGlow = uniform(new THREE.Color('#2cd2ff'));
  const uGlowDir = uniform(new THREE.Vector3(0.4, 0.25, -0.88).normalize());

  const skyMat = new MeshBasicNodeMaterial();
  skyMat.side = THREE.BackSide;
  skyMat.depthWrite = false;
  const dir = positionLocal.normalize();
  const elev = saturate(dir.y.mul(1.85));
  const horizBand = smoothstep(-0.08, 0.26, dir.y);
  const sunDot = saturate(dir.dot(uGlowDir));
  const halo = pow(sunDot, 12.0).mul(0.55).add(pow(sunDot, 64.0).mul(0.85));
  const baseSky = mix(color('#090e18'), mix(vec3(uHorizon.r, uHorizon.g, uHorizon.b), vec3(uZenith.r, uZenith.g, uZenith.b), pow(elev, 0.65)), horizBand);
  skyMat.colorNode = baseSky.add(vec3(uGlow.r, uGlow.g, uGlow.b).mul(halo));

  const skyDome = new THREE.Mesh(new THREE.SphereGeometry(520, 32, 20), skyMat);
  skyDome.name = 'circuitSkyDome';
  skyDome.frustumCulled = false;
  scene.add(skyDome);

  // Key Directional Light (focused crisp shadow around the Ferrari & hero start grid, follows car when driving)
  const keyLight = new THREE.DirectionalLight('#9cc8ff', 2.4);
  keyLight.name = 'keyDirectional';
  keyLight.position.set(16, 22, -18);
  keyLight.castShadow = true;
  keyLight.shadow.mapSize.set(2048, 2048);
  keyLight.shadow.camera.near = 2;
  keyLight.shadow.camera.far = 90;
  keyLight.shadow.camera.left = -22;
  keyLight.shadow.camera.right = 22;
  keyLight.shadow.camera.top = 22;
  keyLight.shadow.camera.bottom = -22;
  keyLight.shadow.bias = -0.0005;
  keyLight.shadow.normalBias = 0.025;
  scene.add(keyLight);
  scene.add(keyLight.target);

  // Secondary Cool/Warm Rim Directional Light (no shadows — sculpts Ferrari fender haunches!)
  const rimLight = new THREE.DirectionalLight('#ffb066', 1.15);
  rimLight.name = 'rimDirectional';
  rimLight.position.set(-18, 9, 14);
  scene.add(rimLight);

  // Hemisphere Ambient Bounce
  const hemiLight = new THREE.HemisphereLight('#3d5e94', '#161a24', 1.15);
  scene.add(hemiLight);

  // Practical Pit-Lane LookDev Softbox Point Light + Gantry Cyan/Amber Accent Lights (decay = 2)
  const garageFillLight = new THREE.PointLight('#eef6ff', 140, 36, 2);
  garageFillLight.position.set(-10.5, 4.8, 0.5);
  scene.add(garageFillLight);

  const gantryCyanLight = new THREE.PointLight('#22e8ff', 180, 42, 2);
  gantryCyanLight.position.set(0, 6.2, -13.0);
  scene.add(gantryCyanLight);

  const gantryAmberLight = new THREE.PointLight('#ff9a2e', 130, 38, 2);
  gantryAmberLight.position.set(4.5, 5.2, 12.0);
  scene.add(gantryAmberLight);

  // Subtle low-angle wheel-arch studio fill so cross-drilled brake rotors & Brembo calipers gleam!
  const wheelFillLight = new THREE.PointLight('#e8f2ff', 8.5, 9.0, 2);
  wheelFillLight.position.set(2.9, 0.55, -1.55);
  scene.add(wheelFillLight);

  // Bake and cache all 4 orthogonal PMREM cubemaps up front (fast ~25ms total -> instant 0-stall HUD style swaps!)
  const pmrem = new PMREMGenerator(renderer);
  const envCache: Record<HypercarStyleMode, THREE.Texture> = {
    wetNeon: bakeStylePmrem(renderer, pmrem, 'wetNeon'),
    daylightGp: bakeStylePmrem(renderer, pmrem, 'daylightGp'),
    grittyRally: bakeStylePmrem(renderer, pmrem, 'grittyRally'),
    animeCel: bakeStylePmrem(renderer, pmrem, 'animeCel'),
  };
  pmrem.dispose();

  // Wire Q1 StaticShadowBaker (0 shadow passes/frame in steady state!)
  const shadows = createStaticShadowBaker(scene);

  const keyOffset = new THREE.Vector3(16, 22, -18);
  const lastShadowCenter = new THREE.Vector3(0, 0, 0);

  const applyStyle = (mode: HypercarStyleMode): void => {
    const cfg = ds.lighting[mode];
    renderer.toneMappingExposure = cfg.exposure;
    scene.environment = envCache[mode];
    scene.environmentIntensity = cfg.envIntensity;
    scene.fog = new THREE.FogExp2(cfg.fogColor, cfg.fogDensity);

    keyLight.color.set(cfg.keyColor);
    keyLight.intensity = cfg.keyIntensity;
    hemiLight.color.set(cfg.hemiSky);
    hemiLight.groundColor.set(cfg.hemiGround);
    hemiLight.intensity = cfg.hemiIntensity;

    if (mode === 'wetNeon') {
      keyOffset.set(16, 22, -18);
      rimLight.color.set('#ff9e44');
      rimLight.intensity = 1.15;
      garageFillLight.intensity = 85;
      gantryCyanLight.intensity = 140;
      gantryAmberLight.intensity = 110;
      wheelFillLight.intensity = 9.5;
      uZenith.value.set('#030712');
      uHorizon.value.set('#0f2445');
      uGlow.value.set('#22d4ff');
      uGlowDir.value.set(0.18, 0.14, -0.97).normalize();
    } else if (mode === 'daylightGp') {
      keyOffset.set(22, 28, -16);
      rimLight.color.set('#9fd2ff');
      rimLight.intensity = 0.95;
      garageFillLight.intensity = 0;
      gantryCyanLight.intensity = 0;
      gantryAmberLight.intensity = 0;
      wheelFillLight.intensity = 6.0;
      uZenith.value.set('#1458be');
      uHorizon.value.set('#c4e3fc');
      uGlow.value.set('#fff3d4');
      uGlowDir.value.set(0.56, 0.52, -0.64).normalize();
    } else if (mode === 'grittyRally') {
      keyOffset.set(18, 16, -20);
      rimLight.color.set('#d8b182');
      rimLight.intensity = 0.85;
      garageFillLight.intensity = 0;
      gantryCyanLight.intensity = 0;
      gantryAmberLight.intensity = 0;
      wheelFillLight.intensity = 5.0;
      uZenith.value.set('#645948');
      uHorizon.value.set('#bfa986');
      uGlow.value.set('#f5c985');
      uGlowDir.value.set(0.55, 0.32, -0.77).normalize();
    } else {
      // Anime Cel-Shaded (vibrant Shinkai cyan zenith + warm apricot-gold horizon!)
      keyOffset.set(20, 26, -18);
      rimLight.color.set('#7be2ff');
      rimLight.intensity = 1.25;
      garageFillLight.intensity = 0;
      gantryCyanLight.intensity = 0;
      gantryAmberLight.intensity = 0;
      wheelFillLight.intensity = 5.0;
      uZenith.value.set('#0c5ce0');
      uHorizon.value.set('#8ad4ff');
      uGlow.value.set('#ffcb8a');
      uGlowDir.value.set(0.52, 0.44, -0.73).normalize();
    }

    keyLight.position.copy(lastShadowCenter).add(keyOffset);
    keyLight.target.position.copy(lastShadowCenter);
    keyLight.target.updateMatrixWorld();
    shadows.rebakeKey();
  };

  const followCarShadow = (carPos: THREE.Vector3): void => {
    // Only re-bake directional shadow when car moves > 3.5 m (zero wasted shadow passes while stationary!)
    if (carPos.distanceToSquared(lastShadowCenter) < 3.5 * 3.5) return;
    lastShadowCenter.set(carPos.x, 0, carPos.z);
    keyLight.position.copy(lastShadowCenter).add(keyOffset);
    keyLight.target.position.copy(lastShadowCenter);
    keyLight.target.updateMatrixWorld();
    shadows.rebakeKey();
  };

  const getSunDirection = (out = new THREE.Vector3()): THREE.Vector3 => {
    return out.copy(keyOffset).normalize();
  };

  applyStyle(initialStyle);

  return {
    keyLight,
    rimLight,
    hemiLight,
    garageFillLight,
    gantryCyanLight,
    gantryAmberLight,
    skyDome,
    shadows,
    setStyle: applyStyle,
    followCarShadow,
    getSunDirection,
  };
}
