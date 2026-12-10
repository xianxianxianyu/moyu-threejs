import * as THREE from 'three/webgpu';
import {
  float,
  vec3,
  mix,
  smoothstep,
  pow,
  max,
  min,
  exp,
  length,
  positionWorld,
  cameraPosition,
  uv,
  saturate,
  sin,
  fog,
} from 'three/tsl';
import type { Node } from 'three/webgpu';
import { createPainterlyCloudSky } from '@/styles/anime-painterly/ops';
import { mulberry32, tags } from '@/assets/anime6r/kit';
import { ANIME_TIME, ANIME_SUN_DIR, ANIME_SUNSET_MIX } from '@/materials/anime6r/recipes';
import { registerAtmosphereInstaller } from './main';

type F = Node<'float'>;
type V = Node<'vec3'>;

const c3 = (hex: string): V => {
  const c = new THREE.Color(hex);
  return vec3(c.r, c.g, c.b);
};

export interface ShinkaiAtmosphereHandle {
  group: THREE.Group;
  birds: THREE.Group;
  cloudsGroup: THREE.Group;
  rainbowGroup: THREE.Group;
  summary: { clouds: number; rainbowArcs: number; birds: number; aerialFog: boolean };
  setMood(mood: 'rainbow' | 'sunset'): void;
  update(elapsedSec: number): void;
}

/**
 * Curved ribbon geometry for a sleek sweeping diagonal sky rainbow arc.
 * uv.x = 0..1 across spectral width (inner violet -> outer red), uv.y = 0..1 along arc length.
 * Gently bows in Z so it curves naturally across the sky dome from any camera angle.
 */
function buildRainbowArcGeometry(
  centerX: number,
  centerY: number,
  centerZ: number,
  radius: number,
  bandWidth: number,
  startDeg: number,
  endDeg: number,
  segs = 96,
): THREE.BufferGeometry {
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const rInner = radius - bandWidth * 0.5;
  const rOuter = radius + bandWidth * 0.5;

  for (let i = 0; i <= segs; i++) {
    const v = i / segs;
    const ang = THREE.MathUtils.degToRad(THREE.MathUtils.lerp(startDeg, endDeg, v));
    const ca = Math.cos(ang);
    const sa = Math.sin(ang);
    const dz = Math.sin(v * Math.PI) * 14;
    positions.push(centerX + ca * rInner, centerY + sa * rInner, centerZ + dz);
    uvs.push(0, v);
    positions.push(centerX + ca * rOuter, centerY + sa * rOuter, centerZ + dz);
    uvs.push(1, v);
  }
  for (let i = 0; i < segs; i++) {
    const a = i * 2;
    const b = a + 1;
    const c = a + 2;
    const d = a + 3;
    indices.push(a, b, c, b, d, c);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Sleek, Luminous Makoto Shinkai Spectral Double Rainbow Material:
 * - Tight, crisp 6-band spectral dispersion core nested inside a soft feathered glow halo
 * - Primary arc: violet -> cyan -> emerald -> yellow -> orange -> coral-red
 * - Secondary outer arc: reversed spectral order, delicate ethereal luminosity
 * - Softens & warms atmospherically when transitioning to Golden Hour Sunset
 */
function createRainbowMaterial(isSecondary: boolean): THREE.MeshStandardNodeMaterial {
  const mat = new THREE.MeshStandardNodeMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    roughness: 1.0,
    metalness: 0.0,
  });
  mat.fog = false;

  const uRaw = uv().x;
  const along = uv().y;
  // Tighter spectral core (54% of ribbon width) nested inside a silky atmospheric glow halo
  const uCore = saturate(uRaw.sub(0.23).div(0.54));
  const u = isSecondary ? float(1).sub(uCore) : uCore;

  const gauss = (center: number, width: number): F =>
    exp(pow(u.sub(center).div(width), float(2.0)).negate());

  const violet = c3('#7868ff').mul(gauss(0.11, 0.105));
  const cyan = c3('#24dcff').mul(gauss(0.27, 0.105));
  const green = c3('#60f278').mul(gauss(0.45, 0.105));
  const yellow = c3('#fff65e').mul(gauss(0.62, 0.105));
  const orange = c3('#ff983c').mul(gauss(0.77, 0.10));
  const red = c3('#ff4e6e').mul(gauss(0.91, 0.095));

  const coreSpectrum = violet.add(cyan).add(green).add(yellow).add(orange).add(red);

  // Subtle luminous atmospheric halo wrapping the crisp spectral core
  const haloEnv = exp(pow(uRaw.sub(0.5).div(0.25), float(2.0)).negate());
  const haloColor = mix(c3('#c2f0ff'), c3('#ffd4a8'), ANIME_SUNSET_MIX).mul(haloEnv).mul(isSecondary ? 0.12 : 0.24);

  // Warm and softly attenuate the spectral radiance during Golden Hour Sunset
  const sunsetTint = mix(vec3(1.0, 1.0, 1.0), c3('#ffd2ae'), ANIME_SUNSET_MIX.mul(0.65));
  const spectrum = coreSpectrum.add(haloColor).mul(sunsetTint);

  // Sleek radial feather + long silky atmospheric dissolve at both ends (zero hard cut-off lines!)
  const coreFeather = smoothstep(0.08, 0.28, uRaw).mul(float(1).sub(smoothstep(0.72, 0.92, uRaw)));
  const radialFade = max(coreFeather, haloEnv.mul(0.38));
  const lowerFade = pow(smoothstep(0.04, isSecondary ? 0.56 : 0.44, along), float(isSecondary ? 1.8 : 1.55));
  const upperFade = float(1).sub(smoothstep(0.86, 1.0, along));
  const endFade = lowerFade.mul(upperFade);

  const baseStrength = isSecondary ? 0.24 : 0.80;
  const moodOpacity = mix(float(1.0), float(0.28), ANIME_SUNSET_MIX);
  const fadeMask = saturate(radialFade.mul(endFade).mul(moodOpacity));

  // Scale emissiveNode by fadeMask as well as opacityNode so MRT selective bloom
  // feathers cleanly to zero at the arc ends and softens naturally in Golden Hour Sunset!
  mat.colorNode = vec3(0);
  mat.emissiveNode = spectrum.mul(isSecondary ? 0.72 : 1.75).mul(fadeMask);
  mat.opacityNode = saturate(fadeMask.mul(baseStrength));
  mat.name = isSecondary ? 'atmosphere:rainbowSecondary' : 'atmosphere:rainbowPrimary';
  return mat;
}

/**
 * Slender, graceful Makoto Shinkai gliding seabird gull-wing silhouette:
 * Arched inner wing dihedral + tapered swept-back outer primary feathers + fine fuselage/tail.
 */
function createSeabirdGeometry(): THREE.BufferGeometry {
  const pts = [
    // Left inner wing (arched upward dihedral)
    -0.04, 0.02, 0.20, -0.78, 0.26, 0.04, -0.04, 0.0, -0.14,
    -0.78, 0.26, 0.04, -0.72, 0.20, -0.14, -0.04, 0.0, -0.14,
    // Left outer swept primary wingtip (gracefully tapered)
    -0.78, 0.26, 0.04, -1.72, 0.02, -0.26, -0.72, 0.20, -0.14,
    -1.72, 0.02, -0.26, -1.96, -0.05, -0.34, -0.72, 0.20, -0.14,

    // Right inner wing (arched upward dihedral)
    0.04, 0.02, 0.20, 0.04, 0.0, -0.14, 0.78, 0.26, 0.04,
    0.78, 0.26, 0.04, 0.04, 0.0, -0.14, 0.72, 0.20, -0.14,
    // Right outer swept primary wingtip (gracefully tapered)
    0.78, 0.26, 0.04, 0.72, 0.20, -0.14, 1.72, 0.02, -0.26,
    1.72, 0.02, -0.26, 0.72, 0.20, -0.14, 1.96, -0.05, -0.34,

    // Slender aerodynamic gull fuselage & tapered tail
    -0.05, 0.02, 0.42, 0.05, 0.02, 0.42, 0.0, -0.01, -0.58,
    -0.12, 0.01, -0.56, 0.12, 0.01, -0.56, 0.0, 0.01, -0.24,
  ];
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
  geo.computeVertexNormals();
  return geo;
}

/**
 * R6/R7 View-Dependent Coastal Cyan-Azure Aerial Perspective Fog (shifts smoothly to warm apricot haze in Sunset).
 * Foregrounds stay razor-sharp while distant headland ridges melt atmospherically into the Shinkai horizon.
 */
export function coastalAerialFog() {
  const v = positionWorld.sub(cameraPosition);
  const dist = length(v);
  const y0 = max(cameraPosition.y, float(0));
  const y1 = max(positionWorld.y, float(0));
  const hFactor = exp(y0.add(y1).mul(-0.018));
  const startFade = smoothstep(22.0, 68.0, dist);
  const density = float(0.0046);
  const fogAmount = min(float(1).sub(exp(dist.mul(hFactor).mul(density).negate())).mul(startFade), float(0.52));

  const dayHaze = c3('#9edef9');
  const sunsetHaze = c3('#ffaf7d');
  const hazeColor = mix(dayHaze, sunsetHaze, ANIME_SUNSET_MIX);
  return fog(hazeColor, fogAmount);
}

/**
 * Install complete Makoto Shinkai Painterly Sky & Atmosphere:
 * - Zero smooth 3D cloud-sphere meshes: true shader-driven `PainterlyCloudSky` (`@/styles/anime-painterly/ops`)
 *   backed by `VolumeNoiseLUT` with towering sunlit cauliflower cumulus castles, foreground teal rain-clearing
 *   bank, diagonal cirrus brush wisps, and seamless Golden Hour Sunset mood transitions
 * - Sleek, luminous diagonal double rainbow sweeping from the lower-left clouds behind the utility poles
 * - Graceful high-altitude gliding white seabirds soaring in the deep cobalt upper-left sky
 * - Subtle sunlit coastal breeze motes + view-dependent coastal cyan aerial perspective fog
 */
export function installShinkaiAtmosphere(
  scene: THREE.Scene,
  opts: { sunset?: boolean } = {},
): ShinkaiAtmosphereHandle {
  const group = new THREE.Group();
  group.name = 'anime006:atmosphere';

  // Ensure any pre-existing analytic sky dome draws strictly behind our painterly cumulus sky dome
  // (keeps `coastalSkyDome` intact for lighting.ts mood swaps and DirtyPlanarReflector hooks).
  const legacySky = scene.getObjectByName('coastalSkyDome');
  if (legacySky) {
    legacySky.renderOrder = -100;
  }

  if (opts.sunset) {
    ANIME_SUNSET_MIX.value = 1;
  }

  // 1. Shader-Driven Painterly Cumulus Sky Dome (Q3 Style Operator — 0 smooth 3D cloud spheres!)
  const cloudsGroup = new THREE.Group();
  cloudsGroup.name = 'atmosphere:clouds';

  const painterlySky = createPainterlyCloudSky({
    radius: 3200,
    renderOrder: -50,
    moodMix: opts.sunset ? 1 : 0,
    timeUniform: ANIME_TIME,
    moodMixUniform: ANIME_SUNSET_MIX,
    sunDirUniform: ANIME_SUN_DIR,
    name: 'painterlyCloudSkyDome',
  });
  tags(painterlySky.mesh).noRaycast = true;
  cloudsGroup.add(painterlySky.mesh);
  group.add(cloudsGroup);

  // 2. Sleek, Luminous Diagonal Double Rainbow sweeping from lower-left teal bank behind the tall utility mast!
  const rainbowGroup = new THREE.Group();
  rainbowGroup.name = 'atmosphere:doubleRainbow';

  // Primary vivid diagonal arc (sleek sweeping Shinkai diagonal dissolving softly into the teal cloud bank!)
  const primaryGeo = buildRainbowArcGeometry(176, -210, -268, 396, 19.5, 152, 92, 96);
  const primaryMesh = new THREE.Mesh(primaryGeo, createRainbowMaterial(false));
  primaryMesh.name = 'rainbow_primary';
  primaryMesh.renderOrder = 2;
  tags(primaryMesh).noRaycast = true;
  rainbowGroup.add(primaryMesh);

  // Outer delicate secondary rainbow arc (reversed spectral order, dissolving seamlessly into upper-left sky)
  const secondaryGeo = buildRainbowArcGeometry(176, -210, -274, 466, 20.5, 149, 106, 96);
  const secondaryMesh = new THREE.Mesh(secondaryGeo, createRainbowMaterial(true));
  secondaryMesh.name = 'rainbow_secondary';
  secondaryMesh.renderOrder = 1;
  tags(secondaryMesh).noRaycast = true;
  rainbowGroup.add(secondaryMesh);
  group.add(rainbowGroup);

  // 3. Graceful Soaring White Seabirds gliding high in the deep cobalt sky between the rainbow arcs
  const birdsGroup = new THREE.Group();
  birdsGroup.name = 'atmosphere:seabirds';
  const birdGeo = createSeabirdGeometry();
  const birdMat = new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide });
  birdMat.fog = false;
  birdMat.colorNode = mix(c3('#ffffff'), c3('#ffe4c6'), ANIME_SUNSET_MIX).mul(1.15);
  birdMat.name = 'atmosphere:seabirdWhite';

  const birdPositions: Array<{ pos: [number, number, number]; scale: number; yaw: number; bank: number; phase: number }> = [
    // Iconic foreground gliding gulls in the deep cobalt upper-left window (matching Image #3!)
    { pos: [-78, 84, -155], scale: 1.55, yaw: 0.34, bank: -0.14, phase: 0.0 },
    { pos: [-60, 88, -158], scale: 1.50, yaw: 0.26, bank: -0.10, phase: 1.1 },
    { pos: [-72, 76, -152], scale: 1.40, yaw: 0.42, bank: -0.18, phase: 2.3 },
    { pos: [-96, 71, -160], scale: 1.32, yaw: 0.20, bank: -0.12, phase: 3.2 },
    { pos: [-45, 83, -162], scale: 1.25, yaw: 0.48, bank: -0.16, phase: 4.4 },
    // Higher & slightly farther companion gulls for atmospheric depth
    { pos: [-34, 92, -168], scale: 1.12, yaw: 0.32, bank: -0.11, phase: 0.9 },
    { pos: [-108, 86, -166], scale: 1.18, yaw: 0.24, bank: -0.15, phase: 2.1 },
    { pos: [-84, 94, -170], scale: 1.10, yaw: 0.30, bank: -0.09, phase: 3.8 },
  ];

  const birdRecords: Array<{ mesh: THREE.Mesh; basePos: THREE.Vector3; baseBank: number; phase: number }> = [];
  for (let i = 0; i < birdPositions.length; i++) {
    const bp = birdPositions[i];
    const m = new THREE.Mesh(birdGeo, birdMat);
    m.name = `seabird_${i}`;
    m.position.set(bp.pos[0], bp.pos[1], bp.pos[2]);
    m.scale.setScalar(bp.scale * 1.55);
    m.rotation.set(0.22, bp.yaw, bp.bank);
    tags(m).noRaycast = true;
    birdsGroup.add(m);
    birdRecords.push({ mesh: m, basePos: m.position.clone(), baseBank: bp.bank, phase: bp.phase });
  }
  group.add(birdsGroup);

  // 4. Subtle sunlit coastal breeze motes drifting lazily above the boardwalk
  const moteGeo = new THREE.BufferGeometry();
  const moteCount = 48;
  const motePos = new Float32Array(moteCount * 3);
  const mRand = mulberry32(8808);
  for (let i = 0; i < moteCount; i++) {
    motePos[i * 3] = -2.5 + mRand() * 10.0;
    motePos[i * 3 + 1] = 2.8 + mRand() * 8.0;
    motePos[i * 3 + 2] = 6.0 - mRand() * 38.0;
  }
  moteGeo.setAttribute('position', new THREE.Float32BufferAttribute(motePos, 3));
  const moteMat = new THREE.PointsNodeMaterial({
    size: 4.0,
    transparent: true,
    depthWrite: false,
  });
  moteMat.colorNode = mix(c3('#fff8e6'), c3('#ffd49e'), ANIME_SUNSET_MIX).mul(1.2);
  moteMat.opacityNode = sin(ANIME_TIME.mul(1.2).add(positionWorld.z)).mul(0.22).add(0.42);
  moteMat.fog = false;
  const motes = new THREE.Points(moteGeo, moteMat);
  motes.name = 'atmosphere:breezeMotes';
  tags(motes).noRaycast = true;
  group.add(motes);

  scene.add(group);
  scene.fogNode = coastalAerialFog();

  return {
    group,
    birds: birdsGroup,
    cloudsGroup,
    rainbowGroup,
    summary: {
      clouds: painterlySky.towerCount,
      rainbowArcs: 2,
      birds: birdRecords.length,
      aerialFog: true,
    },
    setMood(mood: 'rainbow' | 'sunset') {
      const mixVal = mood === 'sunset' ? 1 : 0;
      ANIME_SUNSET_MIX.value = mixVal;
      painterlySky.setMoodMix(mixVal);
    },
    update(elapsedSec: number) {
      // Subtle shader cloud billow drift + graceful soaring & banking seabirds
      painterlySky.update(elapsedSec);
      for (const b of birdRecords) {
        const t = elapsedSec * 0.62 + b.phase;
        b.mesh.position.x = b.basePos.x + Math.sin(t * 0.42) * 4.8;
        b.mesh.position.y = b.basePos.y + Math.sin(t * 1.05) * 1.15;
        b.mesh.rotation.z = b.baseBank + Math.sin(t * 2.3) * 0.13;
        b.mesh.rotation.x = 0.22 + Math.cos(t * 1.1) * 0.05;
      }
      motes.position.y = Math.sin(elapsedSec * 0.5) * 0.25;
    },
  };
}

export function initAtmosphere006(): void {
  registerAtmosphereInstaller((scene, opts) => {
    const h = installShinkaiAtmosphere(scene, opts);
    return { summary: h.summary, setMood: h.setMood };
  });
}
