import * as THREE from 'three/webgpu';
import { positionLocal, vec3, mix, smoothstep, max, dot, pow, normalize } from 'three/tsl';
import type { Node } from 'three/webgpu';
import ds from '@/design-system/anime-6r.json';
import { createStaticShadowBaker } from '@/runtime';
import type { StaticShadowBakerHandle } from '@/runtime';
import { DEG, tags } from '@/assets/anime6r/kit';

export interface RigInfo {
  kind: 'neutral' | 'coastalAfternoon' | 'lookdev';
  lights: Record<string, number>;
  staticShadowLights: number;
  sunDir: [number, number, number];
}

export function dirFrom(azDeg: number, elDeg: number): THREE.Vector3 {
  const az = azDeg * DEG;
  const el = elDeg * DEG;
  return new THREE.Vector3(
    Math.sin(az) * Math.cos(el),
    Math.sin(el),
    -Math.cos(az) * Math.cos(el),
  ).normalize();
}

const lin = (hex: string): Node<'vec3'> => {
  const c = new THREE.Color(hex);
  return vec3(c.r, c.g, c.b);
};

/**
 * Analytic Shinkai coastal afternoon sky dome: vivid deep azure zenith -> cerulean mid-sky ->
 * luminous cyan-white horizon glow with subtle warm sun-side forward scatter.
 * (R6 layers monumental cumulus clouds, double rainbow & birds on top.)
 */
export function coastalSkyRadiance(d: Node<'vec3'>, sunset = false): Node<'vec3'> {
  const s = ds.lighting.coastalAfternoon.sky;
  const sun = sunset ? dirFrom(268, 13) : dirFrom(s.sunAzimuthDeg, s.sunElevationDeg);
  const hh = max(d.y, 0);
  const zenithHex = sunset ? '#2d2d7c' : '#0d5ec4';
  const midHex = sunset ? '#b85a8f' : '#3ca4f2';
  const horizonHex = sunset ? '#ffbe7d' : '#d2f1ff';
  const belowHex = sunset ? '#5c4b7d' : s.below;

  let sky: Node<'vec3'> = mix(lin(horizonHex), lin(midHex), smoothstep(0.0, 0.25, hh));
  sky = mix(sky, lin(zenithHex), smoothstep(0.20, 0.85, hh));
  const sunDot = max(dot(d, vec3(sun.x, sun.y, sun.z)), 0);
  const sunGlow = pow(sunDot, 9.0).mul(sunset ? 0.55 : 0.28).add(pow(sunDot, 96.0).mul(sunset ? 1.15 : 0.65));
  sky = sky.add(lin(sunset ? '#ffd490' : '#fff4de').mul(sunGlow));
  sky = mix(sky, lin(belowHex), smoothstep(0.0, -0.06, d.y));
  return sky.mul(sunset ? 1.05 : s.intensity);
}

export function coastalSkyDome(sunset = false): THREE.Mesh {
  const mat = new THREE.MeshBasicNodeMaterial({ side: THREE.BackSide, depthWrite: false });
  mat.colorNode = coastalSkyRadiance(normalize(positionLocal), sunset);
  mat.fog = false;
  mat.name = sunset ? 'sky:coastalSunset' : 'sky:coastalAfternoon';
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(1, 48, 28), mat);
  mesh.name = 'coastalSkyDome';
  tags(mesh).noRaycast = true;
  return mesh;
}

/** R1/R2 even coastal studio daylight so whitebox & silhouette blockout read crisply. */
export function neutralRig(scene: THREE.Scene): { rig: RigInfo; shadows?: StaticShadowBakerHandle } {
  const n = ds.lighting.neutral;
  scene.background = new THREE.Color(n.background);
  const hemi = new THREE.HemisphereLight(n.hemi.sky, n.hemi.ground, n.hemi.intensity);
  const dir = dirFrom(n.key.azimuthDeg, n.key.elevationDeg);
  const sun = new THREE.DirectionalLight(n.key.color, n.key.intensity);
  const focus = new THREE.Vector3(4, 5, -20);
  sun.position.copy(focus).addScaledVector(dir, 95);
  sun.target.position.copy(focus);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  const c = sun.shadow.camera;
  c.left = -52;
  c.right = 52;
  c.top = 52;
  c.bottom = -52;
  c.near = 10;
  c.far = 220;
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.03;
  scene.add(hemi, sun, sun.target);
  return {
    rig: {
      kind: 'neutral',
      lights: { hemisphere: 1, directional: 1 },
      staticShadowLights: 0,
      sunDir: [+dir.x.toFixed(4), +dir.y.toFixed(4), +dir.z.toFixed(4)],
    },
  };
}

/**
 * R3+ Coastal Afternoon Lighting Rig:
 * - Vivid azure sky dome -> PMREM IBL (`scene.environment`)
 * - High-afternoon warm coastal sun casting crisp diagonal shadows across boardwalk & terraces
 * - Cool cobalt-violet hemisphere & sky bounce fill (no muddy black shadows!)
 * - StaticShadowBaker wired early from R3 (0 shadow passes/frame in steady state)
 */
export interface CoastalRigHandle {
  rig: RigInfo;
  shadows: StaticShadowBakerHandle;
  sun: THREE.DirectionalLight;
  hemi: THREE.HemisphereLight;
  bounce: THREE.DirectionalLight;
  skyDome: THREE.Mesh;
  applyMood(mood: 'rainbow' | 'sunset', renderer: THREE.WebGPURenderer): void;
}

export function coastalAfternoonRig(
  scene: THREE.Scene,
  renderer: THREE.WebGPURenderer,
  opts: { sunset?: boolean } = {},
): CoastalRigHandle {
  const cfg = ds.lighting.coastalAfternoon;
  const sunset = Boolean(opts.sunset);
  const pmrem = new THREE.PMREMGenerator(renderer);

  const buildEnv = (isSunset: boolean) => {
    const envScene = new THREE.Scene();
    const envSky = coastalSkyDome(isSunset);
    envSky.scale.setScalar(800);
    envScene.add(envSky);
    return pmrem.fromScene(envScene, 0, 1, 1800).texture;
  };

  const skyDome = coastalSkyDome(sunset);
  skyDome.scale.setScalar(2600);
  scene.add(skyDome);

  const dayEnv = buildEnv(false);
  let sunsetEnv: THREE.Texture | null = sunset ? buildEnv(true) : null;
  scene.environment = sunset ? sunsetEnv! : dayEnv;
  scene.environmentIntensity = cfg.sky.envIntensity;

  const focus = new THREE.Vector3(4, 5, -20);
  const sunDir = sunset ? dirFrom(268, 13) : dirFrom(cfg.sun.azimuthDeg, cfg.sun.elevationDeg);
  const sun = new THREE.DirectionalLight(sunset ? '#ffae66' : cfg.sun.color, sunset ? 3.8 : cfg.sun.intensity);
  sun.name = 'sun:coastalAfternoon';
  sun.position.copy(focus).addScaledVector(sunDir, 110);
  sun.target.position.copy(focus);
  sun.castShadow = true;
  sun.shadow.mapSize.set(cfg.sun.shadowMapSize, cfg.sun.shadowMapSize);
  const sc = sun.shadow.camera;
  const b = cfg.sun.shadowBounds;
  sc.left = -b;
  sc.right = b;
  sc.top = b;
  sc.bottom = -b;
  sc.near = 10;
  sc.far = 260;
  sun.shadow.bias = cfg.sun.shadowBias;
  sun.shadow.normalBias = cfg.sun.shadowNormalBias;

  const hemi = new THREE.HemisphereLight(
    sunset ? '#ff9b7d' : cfg.hemi.sky,
    sunset ? '#4a3573' : cfg.hemi.ground,
    sunset ? 0.78 : cfg.hemi.intensity,
  );
  hemi.name = 'hemi:coastalSkyBounce';

  const bounceDir = dirFrom(cfg.bounce.azimuthDeg, cfg.bounce.elevationDeg);
  const bounce = new THREE.DirectionalLight(sunset ? '#7850a8' : cfg.bounce.color, sunset ? 0.36 : cfg.bounce.intensity);
  bounce.name = 'bounce:cobaltFill';
  bounce.position.copy(focus).addScaledVector(bounceDir, 70);
  bounce.target.position.copy(focus);
  bounce.castShadow = false;

  scene.add(sun, sun.target, hemi, bounce, bounce.target);

  const shadows = createStaticShadowBaker(scene);

  const daySkyMat = skyDome.material as THREE.MeshBasicNodeMaterial;
  let sunsetSkyMat: THREE.MeshBasicNodeMaterial | null = null;

  const applyMood = (mood: 'rainbow' | 'sunset') => {
    const isSun = mood === 'sunset';
    const dir = isSun ? dirFrom(268, 13) : dirFrom(cfg.sun.azimuthDeg, cfg.sun.elevationDeg);
    sun.position.copy(focus).addScaledVector(dir, 110);
    sun.color.set(isSun ? '#ffae66' : cfg.sun.color);
    sun.intensity = isSun ? 3.8 : cfg.sun.intensity;
    hemi.color.set(isSun ? '#ff9b7d' : cfg.hemi.sky);
    hemi.groundColor.set(isSun ? '#4a3573' : cfg.hemi.ground);
    hemi.intensity = isSun ? 0.78 : cfg.hemi.intensity;
    bounce.color.set(isSun ? '#7850a8' : cfg.bounce.color);
    bounce.intensity = isSun ? 0.36 : cfg.bounce.intensity;

    if (isSun) {
      if (!sunsetSkyMat) {
        sunsetSkyMat = new THREE.MeshBasicNodeMaterial({ side: THREE.BackSide, depthWrite: false });
        sunsetSkyMat.colorNode = coastalSkyRadiance(normalize(positionLocal), true);
        sunsetSkyMat.fog = false;
      }
      if (!sunsetEnv) sunsetEnv = buildEnv(true);
      skyDome.material = sunsetSkyMat;
      scene.environment = sunsetEnv;
    } else {
      skyDome.material = daySkyMat;
      scene.environment = dayEnv;
    }
    shadows.rebakeKey();
  };

  return {
    rig: {
      kind: 'coastalAfternoon',
      lights: { directional: 2, hemisphere: 1 },
      staticShadowLights: shadows.lights.length,
      sunDir: [+sunDir.x.toFixed(4), +sunDir.y.toFixed(4), +sunDir.z.toFixed(4)],
    },
    shadows,
    sun,
    hemi,
    bounce,
    skyDome,
    applyMood,
  };
}
