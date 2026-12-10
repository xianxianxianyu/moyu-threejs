import * as THREE from 'three/webgpu';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import {
  float,
  vec3,
  mix,
  smoothstep,
  pow,
  dot,
  max,
  min,
  exp,
  length,
  positionWorld,
  normalWorld,
  cameraPosition,
  uv,
  saturate,
  sin,
  fog,
} from 'three/tsl';
import type { Node } from 'three/webgpu';
import { getVolumeNoiseLUT, lutFbm } from '@/runtime';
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
 * Sculpted normal-transferred cumulus cloud bank built from overlapping organic billows.
 * Normals blend toward the macro cloud dome so sunlight paints brilliant cream/peach tops
 * and luminous cerulean-teal shaded cloud undersides (Shinkai / Ghibli cloud signature).
 */
function buildCumulusClusterGeometry(
  rx: number,
  ry: number,
  rz: number,
  seed: number,
  puffs = 18,
): THREE.BufferGeometry {
  const rand = mulberry32(seed * 4129 + 31);
  const geos: THREE.BufferGeometry[] = [];
  for (let i = 0; i < puffs; i++) {
    const isTower = i < 5;
    const isBase = i >= puffs - 6;
    const t = i / puffs;
    const px = isBase
      ? (rand() - 0.5) * rx * 1.45
      : isTower
        ? (rand() - 0.5) * rx * 0.65
        : (rand() - 0.5) * rx * 1.15;
    const py = isBase
      ? -ry * (0.28 + rand() * 0.22)
      : isTower
        ? ry * (0.20 + rand() * 0.58)
        : (rand() - 0.15) * ry * 0.65;
    const pz = (rand() - 0.5) * rz * 0.85;

    const sx = (isBase ? 0.38 : isTower ? 0.34 : 0.27) * rx * (0.85 + rand() * 0.34);
    const sy = (isBase ? 0.32 : isTower ? 0.42 : 0.32) * ry * (0.82 + rand() * 0.34);
    const sz = sx * 0.78;

    const g = new THREE.SphereGeometry(1, 20, 14);
    const nonIdx = g.toNonIndexed();
    g.dispose();
    const pa = nonIdx.attributes.position as THREE.BufferAttribute;
    const ua = nonIdx.attributes.uv as THREE.BufferAttribute;
    for (let k = 0; k < pa.count; k++) {
      const vx = pa.getX(k);
      const vy = pa.getY(k);
      const vz = pa.getZ(k);
      // Softly rounded cumulus underside (organic billow, no pancake slices!)
      const flatY = vy < 0 ? vy * 0.84 : vy;
      const puffW = 1.0 + 0.07 * Math.sin(vx * 2.8 + i) * Math.cos(vz * 2.5 - i);
      pa.setXYZ(k, vx * sx * puffW + px, flatY * sy * puffW + py, vz * sz + pz);
      ua.setX(k, t);
    }
    nonIdx.computeVertexNormals();
    geos.push(nonIdx);
  }

  const merged = mergeGeometries(geos, false);
  for (const g of geos) g.dispose();
  if (!merged) throw new Error('Cumulus cluster merge failed');

  merged.computeBoundingBox();
  const bb = merged.boundingBox!;
  const center = bb.getCenter(new THREE.Vector3());
  const half = bb.getSize(new THREE.Vector3()).multiplyScalar(0.5);
  const pa = merged.attributes.position as THREE.BufferAttribute;
  const na = merged.attributes.normal as THREE.BufferAttribute;
  const ua = merged.attributes.uv as THREE.BufferAttribute;
  const origN = new THREE.Vector3();
  const domeN = new THREE.Vector3();

  for (let i = 0; i < pa.count; i++) {
    const vx = pa.getX(i);
    const vy = pa.getY(i);
    const vz = pa.getZ(i);
    origN.set(na.getX(i), na.getY(i), na.getZ(i)).normalize();
    domeN
      .set(
        (vx - center.x) / Math.max(half.x, 1),
        (vy - center.y) / Math.max(half.y, 1) + 0.25,
        (vz - center.z) / Math.max(half.z, 1),
      )
      .normalize();
    origN.lerp(domeN, 0.86).normalize();
    na.setXYZ(i, origN.x, origN.y, origN.z);
    ua.setY(i, THREE.MathUtils.clamp((vy - bb.min.y) / Math.max(bb.max.y - bb.min.y, 1), 0, 1));
  }
  na.needsUpdate = true;
  ua.needsUpdate = true;
  merged.computeBoundingSphere();
  return merged;
}

/**
 * Painterly Makoto Shinkai Cumulus TSL Material (backed by VolumeNoiseLUT):
 * - Brilliant sunlit warm cream crowns (#fffaf0) & soft peach-rose bounce (#ffdcc6)
 * - Rich luminous cerulean-teal shaded cloud bases (#367cb5 -> #245e94)
 * - Smoothly shifts to blazing tangerine-gold + violet-rose in Golden Hour Sunset mood!
 */
function createCumulusMaterial(darkForegroundBank = false): THREE.MeshBasicNodeMaterial {
  getVolumeNoiseLUT();
  const mat = new THREE.MeshBasicNodeMaterial();
  mat.fog = false;
  mat.depthWrite = true;

  const billowNoise = lutFbm(
    vec3(positionWorld.x.mul(0.018).add(ANIME_TIME.mul(0.008)), positionWorld.y.mul(0.022), positionWorld.z.mul(0.018)),
    3,
  );
  const ndl = dot(normalWorld, ANIME_SUN_DIR);
  const crownH = uv().y;
  const lit = saturate(smoothstep(-0.32, 0.42, ndl.add(crownH.mul(0.55)).add(billowNoise.mul(0.18))));
  const topHighlight = smoothstep(0.52, 0.92, crownH.add(ndl.mul(0.32)).add(billowNoise.mul(0.12)));

  // After-Rain Rainbow palette vs Golden Hour Sunset palette
  const baseDay = darkForegroundBank ? c3('#246394') : c3('#4789c4');
  const midDay = darkForegroundBank ? c3('#4694bf') : c3('#d8eafc');
  const bounceDay = darkForegroundBank ? c3('#78b4d8') : c3('#ffe2cf');
  const topDay = darkForegroundBank ? c3('#b0def5') : c3('#fffbf2');

  const baseSun = darkForegroundBank ? c3('#4a356e') : c3('#6b488c');
  const midSun = darkForegroundBank ? c3('#8a5488') : c3('#d97a82');
  const bounceSun = darkForegroundBank ? c3('#c8767d') : c3('#ffa06e');
  const topSun = darkForegroundBank ? c3('#f5ae78') : c3('#ffe19e');

  const cBase = mix(baseDay, baseSun, ANIME_SUNSET_MIX);
  const cMid = mix(midDay, midSun, ANIME_SUNSET_MIX);
  const cBounce = mix(bounceDay, bounceSun, ANIME_SUNSET_MIX);
  const cTop = mix(topDay, topSun, ANIME_SUNSET_MIX);

  let col = mix(cBase, cMid, smoothstep(0.08, 0.48, lit));
  col = mix(col, cBounce, smoothstep(0.45, 0.78, lit).mul(0.75));
  col = mix(col, cTop, topHighlight);
  col = col.mul(billowNoise.mul(0.06).add(1.0));

  // Crisp painted cloud body on MeshBasicNodeMaterial (zero white bloom wash over deep azure sky & utility poles!)
  mat.colorNode = col;
  mat.name = darkForegroundBank ? 'atmosphere:cumulusShadowBank' : 'atmosphere:cumulusSunlit';
  return mat;
}

/**
 * Curved ribbon geometry for a smooth diagonal sky rainbow arc.
 * uv.x = 0..1 across spectral width (inner violet -> outer red), uv.y = 0..1 along arc length.
 */
function buildRainbowArcGeometry(
  centerX: number,
  centerY: number,
  centerZ: number,
  radius: number,
  bandWidth: number,
  startDeg: number,
  endDeg: number,
  segs = 72,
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
    // Slight depth bow so it curves naturally across the sky dome
    const dz = Math.sin(v * Math.PI) * 10;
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
 * Glowing Makoto Shinkai Spectral Double Rainbow Material (NormalBlending, zero additive light-cone hacks!).
 * Primary arc: violet -> cyan -> emerald -> yellow -> coral-red; secondary arc: reversed spectrum, softer glow.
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
  const u = isSecondary ? float(1).sub(uRaw) : uRaw;
  const along = uv().y;

  // Smooth 6-band spectral dispersion curves across u in [0, 1]
  const gauss = (center: number, width: number): F =>
    exp(pow(u.sub(center).div(width), 2.0).negate());

  const violet = c3('#7a6bff').mul(gauss(0.16, 0.13));
  const cyan = c3('#30d8ff').mul(gauss(0.32, 0.13));
  const green = c3('#74f078').mul(gauss(0.47, 0.13));
  const yellow = c3('#fff064').mul(gauss(0.62, 0.13));
  const orange = c3('#ff9848').mul(gauss(0.76, 0.13));
  const red = c3('#ff5a76').mul(gauss(0.87, 0.12));

  const spectrum = violet.add(cyan).add(green).add(yellow).add(orange).add(red);
  // Soft radial edge feather + smooth atmospheric fade into lower clouds
  const radialFade = smoothstep(0.0, 0.22, uRaw).mul(float(1).sub(smoothstep(0.78, 1.0, uRaw)));
  const endFade = smoothstep(0.0, 0.18, along).mul(float(1).sub(smoothstep(0.86, 1.0, along)));
  const strength = isSecondary ? 0.36 : 0.80;
  const moodScale = mix(float(1.0), float(0.42), ANIME_SUNSET_MIX);

  // Route spectral radiance through emissiveNode so AdaptivePostStack adds dreamy Shinkai rainbow bloom!
  mat.colorNode = vec3(0);
  mat.emissiveNode = spectrum.mul(isSecondary ? 1.22 : 1.72);
  mat.opacityNode = saturate(radialFade.mul(endFade).mul(strength).mul(moodScale));
  mat.name = isSecondary ? 'atmosphere:rainbowSecondary' : 'atmosphere:rainbowPrimary';
  return mat;
}

/** Sculpted stylized V-wing gliding seabird silhouette (Image #3 upper-left sky birds!). */
function createSeabirdGeometry(): THREE.BufferGeometry {
  const pts = [
    // Left wing (inner + outer tip)
    -0.05, 0.02, 0.22, -0.75, 0.22, 0.02, -0.05, 0.0, -0.25,
    -0.75, 0.22, 0.02, -1.55, -0.04, -0.18, -0.58, 0.12, -0.20,
    // Right wing (inner + outer tip)
    0.05, 0.02, 0.22, 0.05, 0.0, -0.25, 0.75, 0.22, 0.02,
    0.75, 0.22, 0.02, 0.58, 0.12, -0.20, 1.55, -0.04, -0.18,
    // Slender body
    -0.06, 0.02, 0.38, 0.06, 0.02, 0.38, 0.0, -0.02, -0.52,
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
 * Install complete R6 Makoto Shinkai Atmosphere:
 * - 12 sculpted monumental cumulus cloud banks (sunlit warm cream towers + foreground teal-shaded cloud ledge)
 * - Glowing diagonal primary + secondary double rainbow arching across upper-left-to-right sky
 * - 9 soaring white seabirds gliding smoothly across the high sky
 * - Delicate cirrus sky wisps + view-dependent coastal cyan aerial fog
 */
export function installShinkaiAtmosphere(
  scene: THREE.Scene,
  opts: { sunset?: boolean } = {},
): ShinkaiAtmosphereHandle {
  const group = new THREE.Group();
  group.name = 'anime006:atmosphere';

  // 1. Monumental Painterly Cumulus Cloud Banks (layered behind curving bay & framing the rainbow!)
  const cloudsGroup = new THREE.Group();
  cloudsGroup.name = 'atmosphere:clouds';
  const sunlitCloudMat = createCumulusMaterial(false);
  const shadowCloudMat = createCumulusMaterial(true);

  const cloudSpecs: Array<{
    pos: [number, number, number];
    dims: [number, number, number];
    seed: number;
    dark?: boolean;
  }> = [
    // Iconic left-horizon towering cumulus cluster behind the curving headland (Image #3!)
    { pos: [-125, 62, -235], dims: [58, 44, 34], seed: 11 },
    { pos: [-82, 76, -245], dims: [52, 50, 32], seed: 23 },
    { pos: [-38, 52, -250], dims: [48, 36, 30], seed: 37 },
    { pos: [-168, 48, -225], dims: [56, 34, 32], seed: 43 },
    // Lower dramatic cerulean-teal shaded cumulus bank billowing organically behind the left coastal headland
    { pos: [-136, 30, -198], dims: [58, 28, 30], seed: 53, dark: true },
    { pos: [-82, 24, -196], dims: [42, 22, 26], seed: 61, dark: true },
    // Center & right-horizon towering cumulus puffs peeking behind the stepped coastal terraces
    { pos: [14, 60, -255], dims: [56, 44, 34], seed: 71 },
    { pos: [78, 54, -245], dims: [62, 40, 34], seed: 83 },
    { pos: [-215, 56, -170], dims: [68, 40, 36], seed: 97 },
    { pos: [-240, 42, -85], dims: [64, 32, 36], seed: 109 },
    // Distant upper right wispy cloud towers for top45 & orbit completeness
    { pos: [140, 58, -190], dims: [65, 38, 38], seed: 127 },
    { pos: [-160, 72, -310], dims: [78, 54, 40], seed: 139 },
  ];

  for (let i = 0; i < cloudSpecs.length; i++) {
    const cs = cloudSpecs[i];
    const geo = buildCumulusClusterGeometry(cs.dims[0], cs.dims[1], cs.dims[2], cs.seed, cs.dark ? 14 : 18);
    const mesh = new THREE.Mesh(geo, cs.dark ? shadowCloudMat : sunlitCloudMat);
    mesh.name = `cumulus_${i}`;
    mesh.position.set(cs.pos[0], cs.pos[1], cs.pos[2]);
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    tags(mesh).noRaycast = true;
    cloudsGroup.add(mesh);
  }
  group.add(cloudsGroup);

  // 2. Glowing Diagonal Double Rainbow arching prominently from left clouds to upper-right sky!
  const rainbowGroup = new THREE.Group();
  rainbowGroup.name = 'atmosphere:doubleRainbow';

  // Primary vivid spectral arc
  const primaryGeo = buildRainbowArcGeometry(54, -34, -212, 166, 24, 164, 72, 76);
  const primaryMesh = new THREE.Mesh(primaryGeo, createRainbowMaterial(false));
  primaryMesh.name = 'rainbow_primary';
  primaryMesh.renderOrder = 2;
  tags(primaryMesh).noRaycast = true;
  rainbowGroup.add(primaryMesh);

  // Outer softer secondary rainbow arc (reversed spectral order)
  const secondaryGeo = buildRainbowArcGeometry(54, -34, -216, 206, 28, 166, 86, 76);
  const secondaryMesh = new THREE.Mesh(secondaryGeo, createRainbowMaterial(true));
  secondaryMesh.name = 'rainbow_secondary';
  secondaryMesh.renderOrder = 1;
  tags(secondaryMesh).noRaycast = true;
  rainbowGroup.add(secondaryMesh);
  group.add(rainbowGroup);

  // 3. Soaring White Seabirds gliding high in the upper-left sky between the rainbow arcs
  const birdsGroup = new THREE.Group();
  birdsGroup.name = 'atmosphere:seabirds';
  const birdGeo = createSeabirdGeometry();
  const birdMat = new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide });
  birdMat.fog = false;
  birdMat.colorNode = mix(c3('#ffffff'), c3('#ffe5c8'), ANIME_SUNSET_MIX).mul(1.12);
  birdMat.name = 'atmosphere:seabirdWhite';

  const birdPositions: Array<{ pos: [number, number, number]; scale: number; yaw: number; phase: number }> = [
    { pos: [-78, 72, -135], scale: 1.55, yaw: 0.35, phase: 0.0 },
    { pos: [-64, 76, -138], scale: 1.45, yaw: 0.25, phase: 1.2 },
    { pos: [-72, 65, -130], scale: 1.35, yaw: 0.42, phase: 2.4 },
    { pos: [-92, 62, -142], scale: 1.25, yaw: 0.18, phase: 3.1 },
    { pos: [-54, 68, -145], scale: 1.15, yaw: 0.50, phase: 4.5 },
    { pos: [-44, 79, -150], scale: 1.10, yaw: 0.30, phase: 0.8 },
    { pos: [-102, 74, -148], scale: 1.20, yaw: 0.22, phase: 2.0 },
    { pos: [-62, 58, -140], scale: 1.05, yaw: 0.40, phase: 5.1 },
    { pos: [-84, 82, -155], scale: 1.15, yaw: 0.28, phase: 3.7 },
  ];

  const birdRecords: Array<{ mesh: THREE.Mesh; basePos: THREE.Vector3; phase: number }> = [];
  for (let i = 0; i < birdPositions.length; i++) {
    const bp = birdPositions[i];
    const m = new THREE.Mesh(birdGeo, birdMat);
    m.name = `seabird_${i}`;
    m.position.set(bp.pos[0], bp.pos[1], bp.pos[2]);
    m.scale.setScalar(bp.scale * 1.45);
    m.rotation.set(0.18, bp.yaw, -0.14);
    tags(m).noRaycast = true;
    birdsGroup.add(m);
    birdRecords.push({ mesh: m, basePos: m.position.clone(), phase: bp.phase });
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

  if (opts.sunset) {
    ANIME_SUNSET_MIX.value = 1;
  }

  return {
    group,
    birds: birdsGroup,
    cloudsGroup,
    rainbowGroup,
    summary: {
      clouds: cloudSpecs.length,
      rainbowArcs: 2,
      birds: birdRecords.length,
      aerialFog: true,
    },
    setMood(mood: 'rainbow' | 'sunset') {
      ANIME_SUNSET_MIX.value = mood === 'sunset' ? 1 : 0;
    },
    update(elapsedSec: number) {
      // Gentle cloud drift & graceful soaring bird arcs during live showcase motion
      cloudsGroup.position.x = Math.sin(elapsedSec * 0.04) * 3.5;
      for (const b of birdRecords) {
        const t = elapsedSec * 0.65 + b.phase;
        b.mesh.position.x = b.basePos.x + Math.sin(t * 0.45) * 4.5;
        b.mesh.position.y = b.basePos.y + Math.sin(t * 1.1) * 1.1;
        b.mesh.rotation.z = -0.14 + Math.sin(t * 2.6) * 0.14;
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
