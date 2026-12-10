import * as THREE from 'three';
import { MeshBasicNodeMaterial, PMREMGenerator, type WebGPURenderer } from 'three/webgpu';
import {
  clamp,
  dot,
  float,
  mix,
  normalize,
  positionLocal,
  pow,
  smoothstep,
  uniform,
  vec3,
} from 'three/tsl';
import ds from '@/design-system/wukong-pagoda.json';
import {
  createStaticShadowBaker,
  lutFbm,
  type StaticShadowBakerHandle,
} from '@/runtime';
import type { LanternAnchor } from '@/assets/wukongPagoda';

export type PagodaMood = 'skylight' | 'crimson';

export interface PracticalLightItem {
  light: THREE.PointLight;
  baseSkylight: number;
  baseCrimson: number;
  phase: number;
}

export interface PagodaLightingRig {
  sky: THREE.Mesh;
  keyLight: THREE.DirectionalLight;
  rimLight: THREE.DirectionalLight;
  hemi: THREE.HemisphereLight;
  cliffBounce: THREE.DirectionalLight;
  practicals: PracticalLightItem[];
  shadows: StaticShadowBakerHandle;
  setMood(mood: PagodaMood): void;
  updateFlicker(time: number, isStatic: boolean): void;
}

function colorVec(hex: string) {
  const c = new THREE.Color(hex);
  return new THREE.Color(c.r, c.g, c.b);
}

/**
 * Create the blinding pale cold winter chasm skylight dome (zero external HDRI/images!).
 * Switches smoothly between:
 *   - `skylight`: Freezing overcast white-blue zenith glare pouring down through the canyon fissure
 *   - `crimson`: Ominous Pagoda Realm crimson curse storm clouds swirling above the abyss
 */
function createChasmSkyDome() {
  const uZenith = uniform(colorVec(ds.lighting.skylight.skyZenith));
  const uMid = uniform(colorVec(ds.lighting.skylight.skyMid));
  const uHorizon = uniform(colorVec(ds.lighting.skylight.skyHorizon));
  const uAbyss = uniform(colorVec(ds.lighting.skylight.skyAbyss));
  const uSunDir = uniform(new THREE.Vector3(0.22, 0.92, 0.28).normalize());
  const uGlareBoost = uniform(1.95);

  const dir = normalize(positionLocal);
  const up = clamp(dir.y, -1, 1);

  // Subtle overcast cold winter cloud wisps via Q1 VolumeNoiseLUT (1 hardware 3D fetch!)
  const cloudP = dir.mul(vec3(3.2, 6.0, 3.2)).add(vec3(0.4, 0.0, 0.8));
  const cloudFbm = lutFbm(cloudP, 3);
  const cloudMask = smoothstep(-0.25, 0.55, cloudFbm).mul(smoothstep(0.10, 0.65, up));

  // Sky vertical gradient: dark abyss below -> slate horizon -> overcast mid -> blinding zenith!
  let col = mix(uAbyss, uHorizon, smoothstep(-0.35, 0.08, up));
  col = mix(col, uMid, smoothstep(0.06, 0.48, up));
  col = mix(col, uZenith, smoothstep(0.42, 0.88, up));
  // Overcast cloud modulation + blazing cold pale winter zenith skylight pouring down the canyon opening
  col = col.mul(float(0.92).add(cloudMask.mul(0.26)));
  const sunDot = clamp(dot(dir, uSunDir), 0, 1);
  const zenithHalo = pow(sunDot, float(2.6)).mul(uGlareBoost).add(pow(sunDot, float(12.0)).mul(uGlareBoost).mul(0.95));
  col = col.add(uZenith.mul(zenithHalo));

  const mat = new MeshBasicNodeMaterial({ side: THREE.BackSide, depthWrite: false });
  mat.name = 'wukongPagoda/chasmSkyDome';
  mat.fog = false;
  mat.colorNode = col;

  const sky = new THREE.Mesh(new THREE.SphereGeometry(260, 32, 20), mat);
  sky.name = 'chasm_sky_dome';
  sky.frustumCulled = false;
  sky.userData.isSky = true;

  return { sky, uZenith, uMid, uHorizon, uAbyss, uGlareBoost };
}

/**
 * Setup full Pagoda Realm R3–R7 lighting rig:
 *   - Procedural winter chasm sky dome + baked PMREM IBL environment
 *   - High-angle winter skylight key (2048² static shadow map via Q1 StaticShadowBaker)
 *   - Dramatic cold sky rim light carving out bronze stupa teeth & guardian silhouettes
 *   - Warm terracotta canyon wall bounce light
 *   - Physically decaying practical lantern & brazier point lights
 */
export async function setupPagodaLighting(
  scene: THREE.Scene,
  renderer: WebGPURenderer,
  lanternAnchors: LanternAnchor[],
  brazierAnchors: THREE.Vector3[],
  initialMood: PagodaMood = 'skylight',
): Promise<PagodaLightingRig> {
  renderer.toneMapping = THREE.AgXToneMapping;
  renderer.toneMappingExposure = ds.lighting[initialMood].exposure;

  const skyPack = createChasmSkyDome();
  scene.add(skyPack.sky);

  // Build crisp PMREM IBL environment directly from a lightweight procedural cube room scene
  const pmrem = new PMREMGenerator(renderer);
  const envScene = new THREE.Scene();
  envScene.background = new THREE.Color('#283440');
  const topPanel = new THREE.Mesh(
    new THREE.PlaneGeometry(32, 32),
    new THREE.MeshBasicMaterial({ color: new THREE.Color(2.8, 3.2, 3.6), side: THREE.DoubleSide }),
  );
  topPanel.position.set(-2, 16, 2);
  topPanel.rotation.x = Math.PI / 2;
  envScene.add(topPanel);

  // Warm left terracotta canyon wall bounce card in IBL
  const leftCard = new THREE.Mesh(
    new THREE.PlaneGeometry(26, 22),
    new THREE.MeshBasicMaterial({ color: new THREE.Color(0.95, 0.44, 0.30), side: THREE.DoubleSide }),
  );
  leftCard.position.set(-16, 4, 2);
  leftCard.rotation.y = Math.PI / 2;
  envScene.add(leftCard);

  // Cool right shadowed chasm bounce card in IBL
  const rightCard = new THREE.Mesh(
    new THREE.PlaneGeometry(26, 22),
    new THREE.MeshBasicMaterial({ color: new THREE.Color(0.24, 0.34, 0.42), side: THREE.DoubleSide }),
  );
  rightCard.position.set(16, 4, 2);
  rightCard.rotation.y = -Math.PI / 2;
  envScene.add(rightCard);

  const envRT = pmrem.fromScene(envScene, 0.04);
  scene.environment = envRT.texture;
  scene.environmentIntensity = 0.92;
  pmrem.dispose();

  // 1. Primary Sky Opening Key Directional Light (single-bake static shadow!)
  const sk = ds.lighting.skylight;
  const keyLight = new THREE.DirectionalLight(sk.keyColor, sk.keyIntensity);
  keyLight.name = 'chasm_skylight_key';
  keyLight.position.set(sk.keyPos[0], sk.keyPos[1], sk.keyPos[2]);
  keyLight.castShadow = true;
  keyLight.shadow.mapSize.set(2048, 2048);
  keyLight.shadow.camera.near = 6;
  keyLight.shadow.camera.far = 96;
  keyLight.shadow.camera.left = -24;
  keyLight.shadow.camera.right = 24;
  keyLight.shadow.camera.top = 48;
  keyLight.shadow.camera.bottom = -12;
  keyLight.shadow.bias = -0.0005;
  keyLight.shadow.normalBias = 0.04;
  scene.add(keyLight);

  // 2. Dramatic Cool Back-Rim Light (sculpts stupa eave teeth, cloud scrolls & guardian silhouettes!)
  const rimLight = new THREE.DirectionalLight(sk.rimColor, sk.rimIntensity);
  rimLight.name = 'pagoda_sky_rim';
  rimLight.position.set(sk.rimPos[0], sk.rimPos[1], sk.rimPos[2]);
  rimLight.castShadow = false;
  scene.add(rimLight);

  // 3. Hemisphere Sky / Canyon Floor Bounce
  const hemi = new THREE.HemisphereLight(sk.hemiSky, sk.hemiGround, sk.hemiIntensity);
  hemi.name = 'chasm_hemi_bounce';
  scene.add(hemi);

  // 4. Warm Iron-Red Terracotta Left Canyon Bounce Light (lifts shadow side of bronze pagoda subtly!)
  const cliffBounce = new THREE.DirectionalLight(sk.cliffBounceColor, sk.cliffBounceIntensity);
  cliffBounce.name = 'terracotta_cliff_bounce';
  cliffBounce.position.set(-22, 14, 12);
  cliffBounce.castShadow = false;
  scene.add(cliffBounce);

  // 5. Practical Physically Decaying Prison Lantern & Brazier Point Lights (non-shadow for 60fps Retina!)
  const practicals: PracticalLightItem[] = [];
  const heroLanterns = lanternAnchors.filter((l) => l.isHero).slice(0, 4);
  for (let i = 0; i < heroLanterns.length; i++) {
    const l = heroLanterns[i];
    const pt = new THREE.PointLight(sk.lanternColor, 26, 22, 2);
    pt.name = `prison_lantern_light_${i}`;
    pt.position.copy(l.pos);
    pt.castShadow = false;
    scene.add(pt);
    practicals.push({ light: pt, baseSkylight: 26, baseCrimson: 85, phase: i * 1.9 });
  }

  for (let i = 0; i < Math.min(2, brazierAnchors.length); i++) {
    const b = brazierAnchors[i];
    const pt = new THREE.PointLight('#ff8432', 22, 18, 2);
    pt.name = `brazier_light_${i}`;
    pt.position.copy(b);
    pt.castShadow = false;
    scene.add(pt);
    practicals.push({ light: pt, baseSkylight: 22, baseCrimson: 75, phase: 4.5 + i * 2.3 });
  }

  // Dramatic lower-chasm upward curse fill (subtle cool bounce in skylight -> blazing red curse chant in crimson!)
  const abyssPulse = new THREE.PointLight('#3a5468', 18, 42, 1.5);
  abyssPulse.name = 'chasm_curse_uplight';
  abyssPulse.position.set(0, 8.5, 9.5);
  scene.add(abyssPulse);
  practicals.push({ light: abyssPulse, baseSkylight: 18, baseCrimson: 135, phase: 0.7 });

  // Q1 StaticShadowBaker: freeze key directional shadow map -> 0 shadow passes/frame steady state!
  const shadows = createStaticShadowBaker(scene);

  let currentMood: PagodaMood = initialMood;

  const setMood = (mood: PagodaMood) => {
    currentMood = mood;
    const cfg = ds.lighting[mood];
    renderer.toneMappingExposure = cfg.exposure;
    keyLight.color.set(cfg.keyColor);
    keyLight.intensity = cfg.keyIntensity;
    keyLight.position.set(cfg.keyPos[0], cfg.keyPos[1], cfg.keyPos[2]);

    rimLight.color.set(cfg.rimColor);
    rimLight.intensity = cfg.rimIntensity;
    rimLight.position.set(cfg.rimPos[0], cfg.rimPos[1], cfg.rimPos[2]);

    hemi.color.set(cfg.hemiSky);
    hemi.groundColor.set(cfg.hemiGround);
    hemi.intensity = cfg.hemiIntensity;

    cliffBounce.color.set(cfg.cliffBounceColor);
    cliffBounce.intensity = cfg.cliffBounceIntensity;

    scene.environmentIntensity = mood === 'skylight' ? 0.94 : 0.48;

    skyPack.uZenith.value.copy(colorVec(cfg.skyZenith));
    skyPack.uMid.value.copy(colorVec(cfg.skyMid));
    skyPack.uHorizon.value.copy(colorVec(cfg.skyHorizon));
    skyPack.uAbyss.value.copy(colorVec(cfg.skyAbyss));
    skyPack.uGlareBoost.value = mood === 'skylight' ? 2.45 : 0.62;

    for (let i = 0; i < practicals.length; i++) {
      const p = practicals[i];
      const isAbyssFill = p.light.name === 'chasm_curse_uplight';
      if (isAbyssFill) {
        p.light.color.set(mood === 'skylight' ? '#4a647a' : '#ff192b');
      } else {
        p.light.color.set(cfg.lanternColor);
      }
      p.light.intensity = mood === 'skylight' ? p.baseSkylight : p.baseCrimson;
    }

    if (scene.fog instanceof THREE.FogExp2) {
      scene.fog.color.set(cfg.fogColor);
      scene.fog.density = cfg.fogDensity;
    }

    shadows.rebakeKey();
  };

  const updateFlicker = (time: number, isStatic: boolean) => {
    for (const p of practicals) {
      const base = currentMood === 'skylight' ? p.baseSkylight : p.baseCrimson;
      if (isStatic) {
        p.light.intensity = base;
      } else {
        const wave = Math.sin(time * 6.5 + p.phase) * Math.sin(time * 3.7 + p.phase * 1.3);
        const amp = currentMood === 'crimson' ? 0.18 : 0.08;
        p.light.intensity = base * (1 + amp * wave);
      }
    }
  };

  setMood(initialMood);

  return {
    sky: skyPack.sky,
    keyLight,
    rimLight,
    hemi,
    cliffBounce,
    practicals,
    shadows,
    setMood,
    updateFlicker,
  };
}
