import * as THREE from 'three/webgpu';
import { SkyMesh } from 'three/addons/objects/SkyMesh.js';
import { positionLocal, positionWorld, cameraPosition, vec2, vec3, float, mix, smoothstep, exp, pow, max, min, dot, normalize, length, sign, fog, mx_fractal_noise_float } from 'three/tsl';
import type { Node } from 'three/webgpu';
import ds from '@/design-system/vice-7r.json';
import { tags, DEG } from '@/assets/vice7r';
import type { LightKind } from '@/assets/vice7r';

export interface RigInfo { kind: 'neutral' | 'blueHour' | 'blueHourV2' | 'blueHourV3' | 'blueHourV4' | 'silhouette' | 'lookdev'; lights: Record<string, number>; anchors: number }
export type BlueHourProfile = 'blueHour' | 'blueHourV2' | 'blueHourV3' | 'blueHourV4';
export type FogProfile = 'blueHourV3' | 'blueHourV4';

/** Rig spec per profile; `blueHourV4` (R7) is blueHourV3 with its own atmosphere block. */
export function profileSpec(profile: BlueHourProfile) {
  if (profile === 'blueHourV4') return { ...ds.lighting.blueHourV3, atmosphere: ds.lighting.blueHourV4.atmosphere };
  return ds.lighting[profile];
}

export function dirFrom(azDeg: number, elDeg: number): THREE.Vector3 {
  // azimuth clockwise from north (-Z), east = +X
  const az = azDeg * DEG, el = elDeg * DEG;
  return new THREE.Vector3(Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el));
}

const lin = (hex: string): Node<'vec3'> => {
  const c = new THREE.Color(hex);
  return vec3(c.r, c.g, c.b);
};

/**
 * Analytic post-sunset sky radiance along a unit direction: cobalt zenith, peach/coral afterglow band centred on
 * the sun azimuth, violet transition, Belt-of-Venus pink opposite the sun, optional post-rain broken clouds.
 * Shared by the dome and (cloud-free, near the horizon) by the R6 aerial-perspective fog colour.
 */
export function skyRadiance(d: Node<'vec3'>, clouds = true): Node<'vec3'> {
  const s = ds.lighting.blueHourV2.sky;
  const sun = dirFrom(s.sunAzimuthDeg, s.sunElevationDeg);
  const hh = max(d.y, 0);
  const sunH = vec2(sun.x, sun.z).normalize();
  const cosS = dot(vec2(d.x, d.z).add(vec2(1e-5, 0)).normalize(), sunH);
  const sunward = pow(cosS.mul(0.5).add(0.5), 2.2);
  let sky: Node<'vec3'> = mix(lin(s.horizon), lin(s.mid), smoothstep(0, 0.28, hh));
  sky = mix(sky, lin(s.zenith), smoothstep(0.22, 0.9, hh));
  const glowW = exp(hh.negate().div(sunward.mul(0.13).add(0.045))).mul(sunward.mul(1.15).add(0.12)).mul(s.glow);
  const glowC = mix(mix(lin(s.peach), lin(s.coral), smoothstep(0.0, 0.05, hh)), lin(s.magenta), smoothstep(0.06, 0.22, hh));
  sky = sky.add(glowC.mul(glowW));
  const venus = exp(pow(hh.sub(0.09).div(0.07), 2).negate()).mul(float(1).sub(sunward)).mul(0.22);
  sky = sky.add(lin(s.venus).mul(venus));
  if (clouds) {
    const q = vec2(d.x, d.z).div(d.y.add(0.14));
    const c = mx_fractal_noise_float(vec3(q.x.mul(0.8), q.y.mul(0.8), 3.7), 4, 2.0, 0.5).mul(0.5).add(0.5);
    const cov = smoothstep(1 - s.cloudCoverage, 1.18 - s.cloudCoverage, c).mul(smoothstep(0.02, 0.14, d.y)).mul(float(1).sub(smoothstep(0.55, 0.9, d.y)));
    const cloudC = mix(lin(s.slate), lin(s.cloudLit), sunward.mul(exp(hh.mul(-4))).mul(1.1));
    sky = mix(sky, cloudC, cov.mul(0.82));
    sky = mix(sky, lin(s.below), smoothstep(0.0, -0.08, d.y));
  }
  return sky.mul(s.intensity);
}

/** CPU mirror of the fog factor below (for the fogDepth gate): exponential aerial perspective thinned with height. */
export function aerialFogFactor(distM: number, heightM: number, camHeightM = 1.65, profile: FogProfile = 'blueHourV3'): number {
  const a = ds.lighting[profile].atmosphere;
  const k = a.heightFalloff, y0 = Math.max(camHeightM, 0), y1 = Math.max(heightM, 0);
  // mean relative density exp(-k y) along the ray between camera and point heights
  const h = Math.abs(y1 - y0) < 1e-3 ? Math.exp(-k * y0) : (Math.exp(-k * y0) - Math.exp(-k * y1)) / (k * (y1 - y0));
  return Math.min(1 - Math.exp(-a.density * distM * h), a.maxFog);
}

/**
 * R6 view-dependent aerial perspective + height fog: the colour is the cloud-free dome radiance just above the
 * horizon in the view direction (coral-peach toward the WNW afterglow, indigo away), so fogged far ground melts
 * into the sky with no visible edge.
 */
export function aerialFog(profile: FogProfile) {
  const a = ds.lighting[profile].atmosphere;
  const v = positionWorld.sub(cameraPosition);
  const dist = length(v);
  const dir = normalize(vec3(v.x, max(v.y.div(dist.add(1e-3)), 0).mul(0.25).add(a.horizonLift), v.z));
  const k = a.heightFalloff;
  const y0 = max(cameraPosition.y, 0), y1 = max(positionWorld.y, 0);
  const dy = y1.sub(y0);
  const h = exp(y0.mul(-k)).sub(exp(y1.mul(-k))).div(dy.mul(k).add(sign(dy).mul(1e-4)).add(1e-6)).max(0).min(1);
  const factor = min(float(1).sub(exp(dist.mul(h).mul(-a.density))), a.maxFog);
  return fog(skyRadiance(dir, false).mul(a.tint), factor);
}

export function twilightSky(): THREE.Mesh {
  const mat = new THREE.MeshBasicNodeMaterial({ side: THREE.BackSide, depthWrite: false });
  mat.colorNode = skyRadiance(normalize(positionLocal));
  mat.fog = false;
  mat.name = 'sky:twilight';
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(1, 64, 32), mat);
  mesh.name = 'twilightSky';
  tags(mesh).noRaycast = true;
  return mesh;
}

function shadowSun(color: THREE.ColorRepresentation, intensity: number, dir: THREE.Vector3, mapSize: number): THREE.DirectionalLight {
  const sun = new THREE.DirectionalLight(color, intensity);
  const focus = new THREE.Vector3(0, 0, -5);
  sun.position.copy(focus).addScaledVector(dir, 160);
  sun.target.position.copy(focus);
  sun.castShadow = true;
  sun.shadow.mapSize.set(mapSize, mapSize);
  const c = sun.shadow.camera;
  c.left = -95; c.right = 95; c.top = 95; c.bottom = -95; c.near = 20; c.far = 380;
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.03;
  return sun;
}

/** R1/R2: even studio daylight from the east so facades and colour blocks read flat and clean. */
export function neutralRig(scene: THREE.Scene): RigInfo {
  const n = ds.lighting.neutral;
  scene.background = new THREE.Color(n.background);
  scene.add(new THREE.HemisphereLight(n.hemi.sky, n.hemi.ground, n.hemi.intensity));
  const sun = shadowSun(n.key.color, n.key.intensity, dirFrom(n.key.azimuthDeg, n.key.elevationDeg), 4096);
  scene.add(sun, sun.target);
  return { kind: 'neutral', lights: { hemisphere: 1, directional: 1 }, anchors: 0 };
}

export function silhouetteRig(scene: THREE.Scene): RigInfo {
  scene.background = new THREE.Color(ds.modes.silhouette.background);
  return { kind: 'silhouette', lights: {}, anchors: 0 };
}

function makeSky(): SkyMesh {
  const s = ds.lighting.blueHour.sky;
  const sky = new SkyMesh();
  sky.turbidity.value = s.turbidity;
  sky.rayleigh.value = s.rayleigh;
  sky.mieCoefficient.value = s.mieCoefficient;
  sky.mieDirectionalG.value = s.mieDirectionalG;
  sky.cloudCoverage.value = s.cloudCoverage;
  sky.cloudDensity.value = s.cloudDensity;
  sky.cloudElevation.value = s.cloudElevation;
  sky.showSunDisc.value = 0;
  sky.sunPosition.value.copy(dirFrom(s.sunAzimuthDeg, s.sunElevationDeg));
  tags(sky).noRaycast = true;
  return sky;
}

interface Cluster { kind: LightKind; pos: THREE.Vector3; dir?: THREE.Vector3; n: number }

/**
 * Blue hour: sky dome -> PMREM environment, low after-glow sun with shadows, hemisphere bounce, and local
 * practicals instantiated from asset light anchors (clustered per kind to keep the forward light count sane).
 * `blueHour` = R3 (Preetham SkyMesh); `blueHourV2` = R5 (twilight dome + tuned practicals);
 * `blueHourV3` = R6 (V2 + aerial-perspective/height fog, lifted bounce, convertible kick/rim spots);
 * `blueHourV4` = R7 (V3 with the thinner, height-steeper R7 atmosphere).
 */
export function blueHourRig(scene: THREE.Scene, renderer: THREE.WebGPURenderer, root: THREE.Object3D, profile: BlueHourProfile = 'blueHour'): RigInfo {
  const bh = profileSpec(profile);
  const dome = profile !== 'blueHour';
  const sky = dome ? twilightSky() : makeSky();
  sky.scale.setScalar(9000);
  scene.add(sky);
  const envScene = new THREE.Scene();
  const envSky = dome ? twilightSky() : makeSky();
  envSky.scale.setScalar(900);
  envScene.add(envSky);
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(envScene, 0, 1, 2000).texture;
  scene.environmentIntensity = bh.environmentIntensity;
  scene.background = null;

  const sun = shadowSun(bh.sun.color, bh.sun.intensity, dirFrom(bh.sun.azimuthDeg, bh.sun.elevationDeg), bh.sun.shadowMapSize);
  scene.add(sun, sun.target);
  scene.add(new THREE.HemisphereLight(bh.hemi.sky, bh.hemi.ground, bh.hemi.intensity));
  const counts: Record<string, number> = { directional: 1, hemisphere: 1 };
  if (profile === 'blueHourV3' || profile === 'blueHourV4') {
    scene.fogNode = aerialFog(profile);
    for (const k of ds.lighting.blueHourV3.heroKick) {
      const gain = profile === 'blueHourV4' ? ds.lighting.blueHourV4.heroKickGain : 1;
      const s = new THREE.SpotLight(k.color, k.intensity * gain, 0, k.angleDeg * DEG * 0.5, k.penumbra, 2);
      s.position.set(k.pos[0], k.pos[1], k.pos[2]);
      s.target.position.set(k.target[0], k.target[1], k.target[2]);
      s.name = `kick:${k.id}`;
      scene.add(s, s.target);
      counts.heroKick = (counts.heroKick ?? 0) + 1;
    }
  }

  // gather anchors in world space
  root.updateMatrixWorld(true);
  const anchors: Cluster[] = [];
  root.traverse((o) => {
    const ls = tags(o).lights;
    if (!ls) return;
    const nm = new THREE.Matrix3().getNormalMatrix(o.matrixWorld);
    for (const a of ls) {
      anchors.push({ kind: a.kind, pos: new THREE.Vector3(...a.pos).applyMatrix4(o.matrixWorld), dir: a.dir ? new THREE.Vector3(...a.dir).applyMatrix3(nm).normalize() : undefined, n: 1 });
    }
  });
  const radius: Record<LightKind, number> = { interior: 7, terrace: 6, neonPink: 2.5, neonCyan: 3, neonMint: 3, streetLight: 0.1, headlight: 0.1, taillight: 0.1 };
  const clusters: Cluster[] = [];
  for (const a of anchors) {
    const c = clusters.find((k) => k.kind === a.kind && k.pos.distanceTo(a.pos) < radius[a.kind]);
    if (c) { c.pos.multiplyScalar(c.n).add(a.pos).divideScalar(c.n + 1); c.n++; } else clusters.push({ ...a, pos: a.pos.clone() });
  }
  const L = bh.local;
  for (const c of clusters) {
    let light: THREE.Light;
    if (c.kind === 'streetLight' || c.kind === 'headlight') {
      const spec = c.kind === 'streetLight' ? L.streetLight2700K : L.headlight;
      const s = new THREE.SpotLight(spec.color, spec.intensity, 0, spec.angleDeg * DEG * 0.5, spec.penumbra, 2);
      if (profile !== 'blueHour' && c.kind === 'streetLight') {
        // R5: streetlight contact shadows ground cars/furniture/props in the warm pools
        s.castShadow = true;
        s.shadow.mapSize.set(1024, 1024);
        s.shadow.bias = -0.0006;
        s.shadow.normalBias = 0.02;
        s.shadow.camera.near = 0.5;
        s.shadow.camera.far = 30;
      }
      s.position.copy(c.pos);
      s.target.position.copy(c.pos).add(c.dir ?? new THREE.Vector3(0, -1, 0));
      scene.add(s.target);
      light = s;
    } else {
      const spec = c.kind === 'interior' ? L.interior : c.kind === 'terrace' ? L.terrace : c.kind === 'neonPink' ? L.neonPink : c.kind === 'neonCyan' ? L.neonCyan : c.kind === 'neonMint' ? L.neonMint : L.taillight;
      // clustered anchors share one light; scale intensity sub-linearly with the merged count
      light = new THREE.PointLight(spec.color, spec.intensity * Math.sqrt(c.n), spec.distance, 2);
      light.position.copy(c.pos);
    }
    light.name = `practical:${c.kind}`;
    scene.add(light);
    counts[c.kind] = (counts[c.kind] ?? 0) + 1;
  }
  return { kind: profile, lights: counts, anchors: anchors.length };
}
