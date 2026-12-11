import * as THREE from 'three';
import { MeshPhysicalNodeMaterial, MeshStandardNodeMaterial } from 'three/webgpu';
import {
  abs,
  clamp,
  color,
  float,
  length,
  mix,
  normalWorld,
  positionWorld,
  saturate,
  screenUV,
  smoothstep,
  texture,
  vec2,
  vec3,
} from 'three/tsl';
import { aaFactor, bumpNormal, lutFbm, lutNoise } from '@/runtime';
import { schlickFresnel, type PlanarReflectionSource } from '@/styles/photoreal-cinematic/ops';
import { getPhotorealSurfaceTextures } from './surfaceTextures';

export interface DualEnvironmentsHandle {
  /** Environment 1: GT7 Scapes Brutalist Architectural Poured-Concrete Studio Hall. */
  readonly studioRoot: THREE.Group;
  /** Environment 2: Forza Horizon 5 / Wangan Golden-Hour Sunset Coastal Highway Overpass. */
  readonly sunsetRoot: THREE.Group;
  /** Reflective ground meshes (registered directly on Q1 `DirtyPlanarReflector`, 0 feedback draws). */
  readonly reflectiveMeshes: THREE.Mesh[];
  /** Toggle active environment cleanly with zero shader recompiles. */
  setActive(env: 'studio' | 'sunset'): void;
}

function makeConcretePortalProfile(halfSpan: number, height: number, colW: number, beamH: number): THREE.Shape {
  const s = new THREE.Shape();
  // Outer rectangle of portal arch frame
  s.moveTo(-halfSpan, 0);
  s.lineTo(-halfSpan, height);
  s.lineTo(halfSpan, height);
  s.lineTo(halfSpan, 0);
  // Inner haunched architectural brutalist opening (tapered knee joints, zero boxy columns!)
  const innerX = halfSpan - colW;
  const kneeY = height - beamH - 1.15;
  const roofY = height - beamH;
  s.lineTo(innerX, 0);
  s.lineTo(innerX, kneeY);
  s.lineTo(innerX - 1.15, roofY);
  s.lineTo(-(innerX - 1.15), roofY);
  s.lineTo(-innerX, kneeY);
  s.lineTo(-innerX, 0);
  s.closePath();
  return s;
}

/** Authentic New Jersey F-shape highway median barrier cross-section (extruded along Z). */
function makeJerseyBarrierShape(): THREE.Shape {
  const s = new THREE.Shape();
  s.moveTo(-0.34, 0);
  s.lineTo(0.34, 0);
  s.lineTo(0.34, 0.08);
  s.lineTo(0.18, 0.34);
  s.lineTo(0.11, 0.86);
  s.lineTo(0.08, 0.90);
  s.lineTo(-0.08, 0.90);
  s.lineTo(-0.11, 0.86);
  s.lineTo(-0.18, 0.34);
  s.lineTo(-0.34, 0.08);
  s.closePath();
  return s;
}

/** Authentic corrugated W-beam highway guardrail cross-section. */
function makeWBeamShape(): THREE.Shape {
  const s = new THREE.Shape();
  const pts: Array<[number, number]> = [
    [-0.04, -0.155],
    [0.045, -0.11],
    [0.045, -0.05],
    [-0.035, 0.0],
    [0.045, 0.05],
    [0.045, 0.11],
    [-0.04, 0.155],
    [-0.052, 0.155],
    [0.032, 0.11],
    [0.032, 0.05],
    [-0.048, 0.0],
    [0.032, -0.05],
    [0.032, -0.11],
    [-0.052, -0.155],
  ];
  s.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) s.lineTo(pts[i][0], pts[i][1]);
  s.closePath();
  return s;
}

/**
 * Build BOTH museum-grade, Zero-Roblox environments for Scene `014-automotive-photoreal-benchmark`:
 * 1. `GT7 Industrial Concrete Studio`: 360° poured-concrete brutalist gallery hall, formwork walls
 *    with tie-rod holes, haunched concrete portal ribs, dark louvered ceiling softbox light bays,
 *    warm-amber wall-base architectural cove wash, linear steel floor drains, and troweled 1024² concrete floor.
 * 2. `Sunset Coastal Highway`: 1024² coarse-aggregate damp-patch asphalt roadbed with organic puddle
 *    reflections ONLY in damp pockets, weathered F-shape concrete Jersey barrier + amber reflectors,
 *    galvanized steel W-beam coastal guardrail + posts, curved expressway streetlights, distant ocean & headlands.
 */
export function buildDualEnvironments(
  reflectionSource: PlanarReflectionSource | null,
): DualEnvironmentsHandle {
  const { studioConcreteTex, highwayAsphaltTex, formworkWallTex } = getPhotorealSurfaceTextures();
  const reflectiveMeshes: THREE.Mesh[] = [];

  // ===========================================================================
  // ENVIRONMENT 1: GT7 INDUSTRIAL CONCRETE STUDIO
  // ===========================================================================
  const studioRoot = new THREE.Group();
  studioRoot.name = 'env_gt7_concrete_studio';

  // 1A. Studio Troweled Architectural Concrete Floor (1024x1024, matte-to-satin roughness breakup)
  const studioFloorMat = new MeshPhysicalNodeMaterial();
  studioFloorMat.name = 'photoreal014/studio-troweled-concrete-floor';
  {
    const P = positionWorld;
    const tileUv = vec2(P.x, P.z).mul(0.24); // 1 tile = 4.16m -> 2.08m architectural slabs
    const s = texture(studioConcreteTex, tileUv);
    const fineDetail = texture(studioConcreteTex, tileUv.mul(3.6));
    const macro = lutFbm(vec3(P.x.mul(0.11), float(0.2), P.z.mul(0.11)), 3).mul(0.5).add(0.5);

    const concH = s.r.mul(0.68).add(fineDetail.r.mul(0.32));
    const jointMask = s.g;
    const tone = s.b;
    const roughMap = s.a;

    // Subtle radial tire-turn scuff arc around the hero car turntable zone (r in 1.6..3.4m)
    const radialDist = length(vec2(P.x, P.z.sub(0.15)));
    const scuffRing = smoothstep(1.4, 2.2, radialDist).mul(float(1).sub(smoothstep(2.6, 3.8, radialDist)));
    const scuffNoise = lutNoise(vec3(P.x.mul(1.8), float(0.4), P.z.mul(1.8))).mul(0.5).add(0.5);
    const tireScuff = scuffRing.mul(smoothstep(0.42, 0.78, scuffNoise)).mul(0.26);

    // Moody GT7 Scapes overhead softbox spotlight falloff (car bay lit crisply, outer hall falls into shadow!)
    const perimeterFade = smoothstep(2.8, 12.5, radialDist);

    const darkConc = color('#111317');
    const midConc = color('#1e2127');
    const lightConc = color('#2b2f37');
    let albedo = mix(darkConc, midConc, tone.mul(0.75).add(macro.mul(0.25)));
    albedo = mix(albedo, lightConc, smoothstep(0.58, 0.92, tone).mul(0.40));
    // Darken saw-cut expansion joints & subtle tire scuffs
    albedo = albedo.mul(mix(float(0.30), float(1.0), jointMask));
    albedo = albedo.mul(float(1).sub(tireScuff.mul(0.32)));
    albedo = albedo.mul(float(1).sub(perimeterFade.mul(0.56)));

    // Authentic sealed concrete roughness (0.40 satin burnish -> 0.78 matte concrete, NEVER mirror!)
    const rough = clamp(
      mix(float(0.40), float(0.78), roughMap.mul(0.74).add(macro.mul(0.26)))
        .sub(tireScuff.mul(0.10))
        .add(float(1).sub(jointMask).mul(0.18)),
      0.36,
      0.92,
    );

    const aa = aaFactor(120);
    const height = concH.sub(0.5).mul(0.0028).add(jointMask.sub(1.0).mul(0.005)).mul(aa);

    studioFloorMat.colorNode = albedo;
    studioFloorMat.roughnessNode = rough;
    studioFloorMat.metalness = 0.02;
    studioFloorMat.normalNode = bumpNormal(height);
    studioFloorMat.clearcoat = 0.08;
    studioFloorMat.clearcoatRoughnessNode = clamp(rough.mul(0.76), 0.28, 0.72);
    studioFloorMat.envMapIntensity = 0.42;

    // Whisper-subtle soft reflection bounce on burnished troweled concrete patches ONLY (never plastic!)
    if (reflectionSource) {
      const fres = schlickFresnel(0.03);
      const satinPatch = float(1).sub(smoothstep(0.38, 0.64, rough)).mul(jointMask);
      const reflWeight = satinPatch.mul(fres.mul(0.55).add(0.14)).mul(0.10);
      const distort = vec2(concH.sub(0.5).mul(0.004), fineDetail.r.sub(0.5).mul(0.004));
      const baseUv = clamp(vec2(float(1).sub(screenUV.x), screenUV.y).add(distort), 0.003, 0.997);
      const spreadY = float(0.015);
      const cMid = texture(reflectionSource.texture, baseUv).rgb;
      const cUp = texture(reflectionSource.texture, clamp(baseUv.add(vec2(0, spreadY)), 0.003, 0.997)).rgb;
      const cDn = texture(reflectionSource.texture, clamp(baseUv.sub(vec2(0, spreadY)), 0.003, 0.997)).rgb;
      const softRefl = clamp(cMid.mul(0.44).add(cUp.mul(0.28)).add(cDn.mul(0.28)), 0.0, 0.55);
      studioFloorMat.emissiveNode = softRefl.mul(reflWeight);
      studioFloorMat.userData.reflective = true;
    }
  }

  const studioFloorGeo = new THREE.PlaneGeometry(25, 33);
  studioFloorGeo.rotateX(-Math.PI / 2);
  const studioFloor = new THREE.Mesh(studioFloorGeo, studioFloorMat);
  studioFloor.name = 'studio_concrete_floor';
  studioFloor.receiveShadow = true;
  studioRoot.add(studioFloor);
  reflectiveMeshes.push(studioFloor);

  // 1B. Brutalist Formwork Poured-Concrete Wall & Arch Material (triplanar 1024x1024 with tie-rod holes!)
  const formworkWallMat = new MeshStandardNodeMaterial();
  formworkWallMat.name = 'photoreal014/studio-formwork-concrete';
  {
    const P = positionWorld;
    const N = normalWorld;
    const an = abs(N);
    const wSum = an.x.add(an.y).add(an.z).max(0.001);
    const w = an.div(wSum);
    // 1 tile = 4.8m wide x 4.8m tall -> crisp architectural formwork panels & recessed tie-rod cone holes
    const scale = 0.21;
    const sXY = texture(formworkWallTex, vec2(P.x, P.y).mul(scale));
    const sYZ = texture(formworkWallTex, vec2(P.z, P.y).mul(scale));
    const sXZ = texture(formworkWallTex, vec2(P.x, P.z).mul(scale));
    const s = sYZ.mul(w.x).add(sXZ.mul(w.y)).add(sXY.mul(w.z));

    const macro = lutFbm(P.mul(0.16), 3).mul(0.5).add(0.5);
    // Ground-wall & ceiling-wall architectural contact AO
    const floorAo = smoothstep(0.0, 0.65, P.y).mul(0.32).add(0.68);
    const ceilAo = float(1).sub(smoothstep(5.5, 6.8, P.y).mul(0.28));

    const baseDark = color('#111317');
    const baseMid = color('#1d2026');
    const baseWarm = color('#262930');
    let col = mix(baseDark, baseMid, s.b.mul(0.75).add(macro.mul(0.25)));
    col = mix(col, baseWarm, smoothstep(0.55, 0.88, macro).mul(0.32));
    col = col.mul(mix(float(0.36), float(1.0), s.g)).mul(floorAo).mul(ceilAo);

    formworkWallMat.colorNode = col;
    formworkWallMat.roughnessNode = clamp(mix(float(0.68), float(0.94), s.a), 0.62, 0.96);
    formworkWallMat.metalness = 0.02;
    formworkWallMat.normalNode = bumpNormal(s.r.sub(0.5).mul(0.0055).mul(aaFactor(75)));
    formworkWallMat.envMapIntensity = 0.34;
  }

  // Dark Matte Architectural Steel (ceiling trusses, louver baffles, cove shadow channels)
  const darkSteelMat = new MeshStandardNodeMaterial();
  darkSteelMat.name = 'photoreal014/studio-anodized-steel';
  {
    const n = lutNoise(positionWorld.mul(6.5)).mul(0.5).add(0.5);
    darkSteelMat.colorNode = mix(color('#0d0f13'), color('#1b1f26'), n);
    darkSteelMat.roughnessNode = mix(float(0.38), float(0.56), n);
    darkSteelMat.metalness = 0.82;
    darkSteelMat.envMapIntensity = 0.85;
  }

  // Diffused Overhead Automotive Softbox Opal Panel (crisp photographic luminance, NOT harsh sticker)
  const softboxMat = new MeshStandardNodeMaterial();
  softboxMat.name = 'photoreal014/studio-softbox-diffuser';
  {
    const n = lutNoise(positionWorld.mul(1.2)).mul(0.5).add(0.5);
    softboxMat.color = new THREE.Color('#f4f6fa');
    softboxMat.roughness = 0.22;
    softboxMat.metalness = 0.0;
    softboxMat.emissiveNode = color('#fffaf2').mul(mix(float(1.15), float(1.45), n));
  }

  // Warm-Amber Architectural Wall-Base Grazing Cove Strip
  const warmCoveMat = new MeshStandardNodeMaterial();
  warmCoveMat.name = 'photoreal014/studio-warm-cove-led';
  warmCoveMat.color = new THREE.Color('#ffbe78');
  warmCoveMat.roughness = 0.25;
  warmCoveMat.emissiveNode = color('#ffa048').mul(float(2.4));

  // Brushed Stainless Steel Linear Floor Trench Drain Grate
  const drainMat = new MeshStandardNodeMaterial();
  drainMat.name = 'photoreal014/studio-floor-drain';
  {
    const P = positionWorld;
    const slot = smoothstep(0.25, 0.35, abs(P.z.mul(18.0).fract().sub(0.5)));
    drainMat.colorNode = mix(color('#090a0d'), color('#484e58'), slot);
    drainMat.roughnessNode = mix(float(0.85), float(0.32), slot);
    drainMat.metalnessNode = mix(float(0.05), float(0.88), slot);
    drainMat.normalNode = bumpNormal(slot.sub(0.5).mul(0.003).mul(aaFactor(140)));
  }

  // Enclosed 360° brutalist poured-concrete gallery walls (X = ±11.6m, Z = ±15.6m, H = 7.0m)
  const hallW = 23.2;
  const hallL = 31.2;
  const hallH = 7.0;

  const wallGeoNS = new THREE.PlaneGeometry(hallW, hallH);
  const northWall = new THREE.Mesh(wallGeoNS, formworkWallMat);
  northWall.position.set(0, hallH * 0.5, -hallL * 0.5);
  northWall.receiveShadow = true;
  studioRoot.add(northWall);

  const southWall = new THREE.Mesh(wallGeoNS, formworkWallMat);
  southWall.rotation.y = Math.PI;
  southWall.position.set(0, hallH * 0.5, hallL * 0.5);
  southWall.receiveShadow = true;
  studioRoot.add(southWall);

  const wallGeoEW = new THREE.PlaneGeometry(hallL, hallH);
  const westWall = new THREE.Mesh(wallGeoEW, formworkWallMat);
  westWall.rotation.y = Math.PI / 2;
  westWall.position.set(-hallW * 0.5, hallH * 0.5, 0);
  westWall.receiveShadow = true;
  studioRoot.add(westWall);

  const eastWall = new THREE.Mesh(wallGeoEW, formworkWallMat);
  eastWall.rotation.y = -Math.PI / 2;
  eastWall.position.set(hallW * 0.5, hallH * 0.5, 0);
  eastWall.receiveShadow = true;
  studioRoot.add(eastWall);

  const ceilingGeo = new THREE.PlaneGeometry(hallW + 1, hallL + 1);
  ceilingGeo.rotateX(Math.PI / 2);
  const ceiling = new THREE.Mesh(ceilingGeo, darkSteelMat);
  ceiling.position.set(0, hallH, 0);
  studioRoot.add(ceiling);

  // 6 Sculpted Brutalist Haunched Concrete Portal Arch Ribs (true extruded architectural geometry!)
  const portalShape = makeConcretePortalProfile(hallW * 0.5 + 0.05, hallH + 0.05, 0.92, 0.88);
  const portalGeo = new THREE.ExtrudeGeometry(portalShape, {
    depth: 0.68,
    bevelEnabled: true,
    bevelThickness: 0.035,
    bevelSize: 0.035,
    bevelSegments: 2,
  });
  portalGeo.translate(0, 0, -0.34);

  const portalZs = [-12.0, -7.2, -2.4, 2.4, 7.2, 12.0];
  for (const z of portalZs) {
    const rib = new THREE.Mesh(portalGeo, formworkWallMat);
    rib.position.set(0, 0, z);
    rib.receiveShadow = true;
    studioRoot.add(rib);
  }

  // Chamfered architectural concrete perimeter curb plinths + recessed dark-steel shadow reveal channel
  const plinthNSGeo = new THREE.BoxGeometry(hallW, 0.24, 0.28);
  const plinthEWGeo = new THREE.BoxGeometry(0.28, 0.24, hallL);
  for (const zSign of [-1, 1]) {
    const p = new THREE.Mesh(plinthNSGeo, formworkWallMat);
    p.position.set(0, 0.12, zSign * (hallL * 0.5 - 0.14));
    studioRoot.add(p);
  }
  for (const xSign of [-1, 1]) {
    const p = new THREE.Mesh(plinthEWGeo, formworkWallMat);
    p.position.set(xSign * (hallW * 0.5 - 0.14), 0.12, 0);
    studioRoot.add(p);
  }

  // Warm-amber architectural grazing cove channels tucked along far west & south concrete walls
  const coveSouth = new THREE.Mesh(new THREE.BoxGeometry(16.0, 0.055, 0.06), warmCoveMat);
  coveSouth.position.set(0, 0.26, hallL * 0.5 - 0.24);
  studioRoot.add(coveSouth);

  const coveWest = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.055, 22.0), warmCoveMat);
  coveWest.position.set(-hallW * 0.5 + 0.24, 0.26, 0);
  studioRoot.add(coveWest);

  const coveNorth = new THREE.Mesh(new THREE.BoxGeometry(16.0, 0.055, 0.06), warmCoveMat);
  coveNorth.position.set(0, 0.26, -hallL * 0.5 + 0.24);
  studioRoot.add(coveNorth);

  // Overhead Dark-Steel Ceiling Trusses + 3 Recessed Louvered Diffused Softbox Light Bays
  const trussGeo = new THREE.BoxGeometry(0.14, 0.22, hallL - 2.0);
  for (const tx of [-6.8, -2.1, 2.1, 6.8]) {
    const beam = new THREE.Mesh(trussGeo, darkSteelMat);
    beam.position.set(tx, 6.08, 0);
    studioRoot.add(beam);
  }

  const addSoftboxBay = (x: number, y: number, z: number, w: number, l: number, tiltZ: number) => {
    const g = new THREE.Group();
    g.position.set(x, y, z);
    g.rotation.z = tiltZ;

    // Matte dark-steel housing shroud
    const frame = new THREE.Mesh(new THREE.BoxGeometry(w + 0.24, 0.22, l + 0.24), darkSteelMat);
    frame.position.y = 0.12;
    g.add(frame);

    // Recessed diffused opal panel
    const panel = new THREE.Mesh(new THREE.PlaneGeometry(w, l), softboxMat);
    panel.rotation.x = Math.PI / 2;
    panel.position.y = 0.005;
    g.add(panel);

    // Transverse anti-glare architectural louvers (gives unmistakable museum studio softbox craft!)
    const louverCount = Math.floor(l / 0.85);
    const louverGeo = new THREE.BoxGeometry(w, 0.09, 0.025);
    for (let i = 1; i < louverCount; i++) {
      const lz = -l * 0.5 + (i / louverCount) * l;
      const louver = new THREE.Mesh(louverGeo, darkSteelMat);
      louver.position.set(0, -0.025, lz);
      g.add(louver);
    }

    studioRoot.add(g);
  };

  addSoftboxBay(0, 5.88, 0, 2.6, 11.8, 0);
  addSoftboxBay(-4.7, 5.42, 0, 1.45, 10.6, -0.26);
  addSoftboxBay(4.7, 5.42, 0, 1.45, 10.6, 0.26);

  // Flush Brushed-Steel Linear Trench Drains flanking the car bay (x = ±3.85m)
  const drainGeo = new THREE.PlaneGeometry(0.15, 18.0);
  drainGeo.rotateX(-Math.PI / 2);
  for (const dx of [-3.85, 3.85]) {
    const drain = new THREE.Mesh(drainGeo, drainMat);
    drain.position.set(dx, 0.0012, 0);
    drain.receiveShadow = true;
    studioRoot.add(drain);
  }

  // ===========================================================================
  // ENVIRONMENT 2: SUNSET COASTAL HIGHWAY (FORZA HORIZON 5 / WANGAN GOLDEN HOUR)
  // ===========================================================================
  const sunsetRoot = new THREE.Group();
  sunsetRoot.name = 'env_sunset_coastal_highway';

  // 2A. Razor-Sharp Coarse-Aggregate Damp-Patch Highway Asphalt (1024x1024, crisp millimeter stone chips!)
  const highwayAsphaltMat = new MeshPhysicalNodeMaterial();
  highwayAsphaltMat.name = 'photoreal014/sunset-damp-highway-asphalt';
  {
    const P = positionWorld;
    // Balanced dual-scale aggregate tiling (1.7m + 0.65m) with 16x anisotropy stays razor-sharp at grazing camera angles!
    const tileUv = vec2(P.x, P.z).mul(0.58);
    const s = texture(highwayAsphaltTex, tileUv);
    const detail = texture(highwayAsphaltTex, tileUv.mul(2.55));
    const puddleTex = texture(highwayAsphaltTex, vec2(P.x, P.z).mul(0.24));

    const stoneH = s.r.mul(0.52).add(detail.r.mul(0.48));
    const stoneSpeck = s.g.mul(0.52).add(detail.g.mul(0.48));
    // Crisp high-frequency world-space granite/quartz stone grain that never blurs at shallow telephoto angles
    const worldGrit = lutNoise(vec3(P.x.mul(18.0), float(0.3), P.z.mul(18.0))).mul(0.5).add(0.5);
    const fineSparkle = lutNoise(vec3(P.x.mul(42.0), float(0.7), P.z.mul(42.0))).mul(0.5).add(0.5);

    // Twin darkened rubber tire tracks in both travel lanes
    const track1 = float(1).sub(smoothstep(0.24, 0.64, abs(P.x.add(0.84))));
    const track2 = float(1).sub(smoothstep(0.24, 0.64, abs(P.x.sub(0.84))));
    const track3 = float(1).sub(smoothstep(0.24, 0.64, abs(P.x.sub(3.0))));
    const tireTracks = saturate(track1.add(track2).add(track3));

    // Longitudinal damp-sheen tire tracks + restrained localized rainwater puddles (NO blurry blotches!)
    const macroPuddle = lutFbm(vec3(P.x.mul(0.24), float(0.2), P.z.mul(0.055)), 3).mul(0.5).add(0.5);
    const puddleNoise = puddleTex.b.mul(0.36).add(macroPuddle.mul(0.64));
    const dampTrack = tireTracks.mul(smoothstep(0.36, 0.74, macroPuddle)).mul(0.42);
    const puddleCore = smoothstep(0.66, 0.86, puddleNoise);
    const dampMask = saturate(dampTrack.add(puddleCore.mul(0.85)));

    const macroTone = lutFbm(vec3(P.x.mul(0.11), float(0.1), P.z.mul(0.08)), 2).mul(0.5).add(0.5);
    const baseDark = color('#0b0d11');
    const baseMid = color('#1e2127');
    const quartzSpeck = color('#6a6e78');
    const combinedSpeck = stoneSpeck.mul(0.68).add(worldGrit.mul(0.32));
    let col = mix(baseDark, baseMid, combinedSpeck.mul(0.86).add(macroTone.mul(0.14)));
    col = mix(col, quartzSpeck, smoothstep(0.58, 0.90, combinedSpeck.mul(0.75).add(fineSparkle.mul(0.25))).mul(0.76));
    col = col.mul(float(1).sub(tireTracks.mul(0.24)));

    // Authentic worn highway lane markings (stone aggregate wears through the painted stripes!)
    const paintWear = smoothstep(0.22, 0.78, combinedSpeck.mul(0.70).add(macroTone.mul(0.30)));
    // Double solid amber-yellow centerline on right median side (x = +3.62 & +3.86)
    const yl1 = float(1).sub(smoothstep(0.045, 0.065, abs(P.x.sub(3.62))));
    const yl2 = float(1).sub(smoothstep(0.045, 0.065, abs(P.x.sub(3.86))));
    const yellowMask = saturate(yl1.add(yl2)).mul(float(0.64).add(paintWear.mul(0.32)));

    // Dashed white lane divider (x = -2.15, 3.2m painted / 6.8m gap)
    const dashPhase = P.z.mul(0.10).fract();
    const inDash = smoothstep(0.0, 0.02, dashPhase).mul(float(1).sub(smoothstep(0.32, 0.34, dashPhase)));
    const whiteDash = float(1).sub(smoothstep(0.055, 0.078, abs(P.x.add(2.15)))).mul(inDash);

    // Solid white coastal shoulder fog line (x = -4.25, right beside the galvanized W-beam guardrail!)
    const shoulderWhite = float(1).sub(smoothstep(0.065, 0.09, abs(P.x.add(4.25))));
    const whiteMask = saturate(whiteDash.add(shoulderWhite)).mul(float(0.60).add(paintWear.mul(0.34)));

    col = mix(col, color('#cf921c'), yellowMask);
    col = mix(col, color('#c4c8ce'), whiteMask);

    // Lagarde porosity darkening smoothly inside damp tracks & localized puddles
    col = col.mul(mix(float(1.0), float(0.46), dampMask));

    // Coarse gritty dry asphalt (0.76-0.92) -> damp tire sheen (0.34-0.52) -> localized rain puddle (0.12-0.22)
    const dryRough = clamp(mix(float(0.74), float(0.92), s.a.mul(0.55).add(worldGrit.mul(0.45))), 0.70, 0.94);
    const trackRough = clamp(mix(float(0.34), float(0.52), stoneH), 0.30, 0.58);
    const rough = mix(mix(dryRough, trackRough, dampTrack), float(0.14), puddleCore.mul(0.84));

    const aa = aaFactor(420);
    // Razor-sharp crushed basalt gravel micro-relief catching grazing golden-hour sun!
    const height = stoneH
      .sub(0.5)
      .mul(0.0095)
      .add(worldGrit.sub(0.5).mul(0.0055))
      .mul(float(1).sub(puddleCore.mul(0.76)))
      .mul(aa);

    highwayAsphaltMat.colorNode = col;
    highwayAsphaltMat.roughnessNode = rough;
    highwayAsphaltMat.metalness = 0.02;
    highwayAsphaltMat.normalNode = bumpNormal(height);
    highwayAsphaltMat.clearcoatNode = puddleCore.mul(0.58);
    highwayAsphaltMat.clearcoatRoughnessNode = mix(float(0.42), float(0.08), puddleCore);
    highwayAsphaltMat.envMapIntensity = 0.56;

    // Subtle organic golden-hour reflection ONLY in localized damp puddles (zero pale blotches!)
    if (reflectionSource) {
      const fres = schlickFresnel(0.04);
      const reflWeight = puddleCore.mul(fres.mul(0.74).add(0.18)).mul(0.28);
      const distort = vec2(stoneH.sub(0.5).mul(0.0036), detail.r.sub(0.5).mul(0.0036)).mul(
        float(1).sub(puddleCore.mul(0.62)),
      );
      const baseUv = clamp(vec2(float(1).sub(screenUV.x), screenUV.y).add(distort), 0.003, 0.997);
      const spreadY = float(0.011).mul(float(1).sub(puddleCore.mul(0.60)));
      const cMid = texture(reflectionSource.texture, baseUv).rgb;
      const cUp = texture(reflectionSource.texture, clamp(baseUv.add(vec2(0, spreadY)), 0.003, 0.997)).rgb;
      const cDn = texture(reflectionSource.texture, clamp(baseUv.sub(vec2(0, spreadY)), 0.003, 0.997)).rgb;
      const reflRgb = clamp(cMid.mul(0.48).add(cUp.mul(0.26)).add(cDn.mul(0.26)), 0.0, 0.78);
      highwayAsphaltMat.emissiveNode = reflRgb.mul(reflWeight);
      highwayAsphaltMat.userData.reflective = true;
    }
  }

  const highwayGeo = new THREE.PlaneGeometry(14.0, 180.0);
  highwayGeo.rotateX(-Math.PI / 2);
  const highwayRoad = new THREE.Mesh(highwayGeo, highwayAsphaltMat);
  highwayRoad.name = 'highway_damp_asphalt_road';
  highwayRoad.position.set(-0.2, 0, 0);
  highwayRoad.receiveShadow = true;
  sunsetRoot.add(highwayRoad);
  reflectiveMeshes.push(highwayRoad);

  // 2B. Weathered Poured-Concrete Jersey Median Barrier + Coastal Overpass Parapet Material
  const jerseyConcreteMat = new MeshStandardNodeMaterial();
  jerseyConcreteMat.name = 'photoreal014/highway-jersey-concrete';
  {
    const P = positionWorld;
    const s = texture(studioConcreteTex, vec2(P.z.mul(0.35), P.y.mul(0.55)));
    const macro = lutFbm(P.mul(0.28), 2).mul(0.5).add(0.5);
    // Road-grime tire spray darkening along bottom 0.34m of the Jersey barrier
    const grime = float(1).sub(smoothstep(0.02, 0.36, P.y));
    const base = mix(color('#42413e'), color('#66635d'), s.b.mul(0.7).add(macro.mul(0.3)));
    const col = base.mul(float(1).sub(grime.mul(0.48)));

    jerseyConcreteMat.colorNode = col;
    jerseyConcreteMat.roughnessNode = clamp(mix(float(0.74), float(0.95), s.a), 0.70, 0.97);
    jerseyConcreteMat.metalness = 0.02;
    jerseyConcreteMat.normalNode = bumpNormal(s.r.sub(0.5).mul(0.006).mul(aaFactor(90)));
    jerseyConcreteMat.envMapIntensity = 0.65;
  }

  // Modular 4.0m New Jersey F-shape concrete median barrier segments along x = +5.45m (inland median side)
  const jerseyShape = makeJerseyBarrierShape();
  const jerseySegGeo = new THREE.ExtrudeGeometry(jerseyShape, {
    depth: 3.92,
    bevelEnabled: true,
    bevelThickness: 0.02,
    bevelSize: 0.015,
    bevelSegments: 2,
  });
  jerseySegGeo.translate(0, 0, -1.96);

  // Amber retro-reflective highway delineator markers
  const amberReflectorMat = new MeshStandardNodeMaterial();
  amberReflectorMat.name = 'photoreal014/highway-amber-delineator';
  amberReflectorMat.color = new THREE.Color('#ff9a1c');
  amberReflectorMat.roughness = 0.16;
  amberReflectorMat.metalness = 0.15;
  amberReflectorMat.emissiveNode = color('#ff8c18').mul(float(1.65));

  const delinGeo = new THREE.BoxGeometry(0.055, 0.11, 0.14);
  for (let z = -76; z <= 76; z += 4.0) {
    const seg = new THREE.Mesh(jerseySegGeo, jerseyConcreteMat);
    seg.position.set(5.45, 0, z);
    seg.receiveShadow = true;
    sunsetRoot.add(seg);

    if (Math.abs(z) % 8 === 0) {
      const marker = new THREE.Mesh(delinGeo, amberReflectorMat);
      marker.position.set(5.34, 0.94, z);
      sunsetRoot.add(marker);
    }
  }

  // Ocean-facing (-X) coastal viaduct curb + deep overpass concrete fascia girder (visible behind car in Hero 3/4!)
  const outerCurb = new THREE.Mesh(new THREE.BoxGeometry(0.54, 0.22, 180.0), jerseyConcreteMat);
  outerCurb.position.set(-5.32, 0.11, 0);
  outerCurb.receiveShadow = true;
  sunsetRoot.add(outerCurb);

  const viaductFascia = new THREE.Mesh(new THREE.BoxGeometry(1.4, 2.2, 180.0), jerseyConcreteMat);
  viaductFascia.position.set(-5.78, -1.1, 0);
  sunsetRoot.add(viaductFascia);

  // 2C. Galvanized Steel W-Beam Coastal Guardrail + I-Beam Posts (along ocean-facing -X edge x = -5.02m!)
  const galvSteelMat = new MeshStandardNodeMaterial();
  galvSteelMat.name = 'photoreal014/highway-galvanized-steel';
  {
    const P = positionWorld;
    const spangle = lutFbm(P.mul(4.5), 2).mul(0.5).add(0.5);
    const fine = lutNoise(P.mul(22.0)).mul(0.5).add(0.5);
    galvSteelMat.colorNode = mix(color('#6b727a'), color('#9aa3ad'), spangle.mul(0.65).add(fine.mul(0.35)));
    galvSteelMat.roughnessNode = clamp(mix(float(0.30), float(0.56), spangle), 0.26, 0.62);
    galvSteelMat.metalness = 0.86;
    galvSteelMat.normalNode = bumpNormal(fine.sub(0.5).mul(0.0008).mul(aaFactor(110)));
    galvSteelMat.envMapIntensity = 1.25;
  }

  const wBeamGeo = new THREE.ExtrudeGeometry(makeWBeamShape(), {
    depth: 176.0,
    bevelEnabled: false,
  });
  wBeamGeo.translate(0, 0, -88.0);
  const wBeam = new THREE.Mesh(wBeamGeo, galvSteelMat);
  wBeam.rotation.y = Math.PI; // face inward toward highway traffic
  wBeam.position.set(-5.02, 0.62, 0);
  sunsetRoot.add(wBeam);

  const postGeo = new THREE.BoxGeometry(0.11, 0.86, 0.11);
  const blockoutGeo = new THREE.BoxGeometry(0.16, 0.28, 0.12);
  for (let z = -84; z <= 84; z += 3.0) {
    const post = new THREE.Mesh(postGeo, galvSteelMat);
    post.position.set(-5.22, 0.43, z);
    sunsetRoot.add(post);

    const block = new THREE.Mesh(blockoutGeo, galvSteelMat);
    block.position.set(-5.12, 0.62, z);
    sunsetRoot.add(block);

    // Subtle amber cat's-eye reflector clip every 9m along the ocean guardrail
    if (Math.abs(z) % 9 === 0) {
      const clip = new THREE.Mesh(delinGeo, amberReflectorMat);
      clip.scale.set(0.7, 0.7, 0.7);
      clip.position.set(-4.95, 0.64, z);
      sunsetRoot.add(clip);
    }
  }

  // 2D. Slender Curved Galvanized Expressway Streetlights along ocean/median edge (every 24m)
  const lampHeadMat = new MeshStandardNodeMaterial();
  lampHeadMat.name = 'photoreal014/highway-lamp-housing';
  lampHeadMat.color = new THREE.Color('#272b32');
  lampHeadMat.roughness = 0.42;
  lampHeadMat.metalness = 0.72;

  const lampLensMat = new MeshStandardNodeMaterial();
  lampLensMat.name = 'photoreal014/highway-lamp-sodium';
  lampLensMat.color = new THREE.Color('#ffe0ad');
  lampLensMat.roughness = 0.15;
  lampLensMat.emissiveNode = color('#ffb85c').mul(float(3.4));

  const poleCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, 0, 0),
    new THREE.Vector3(0, 6.4, 0),
    new THREE.Vector3(0.20, 7.8, 0),
    new THREE.Vector3(1.25, 8.45, 0),
    new THREE.Vector3(2.55, 8.58, 0),
  ]);
  const poleGeo = new THREE.TubeGeometry(poleCurve, 18, 0.072, 10, false);
  const lampHousingGeo = new THREE.BoxGeometry(0.68, 0.11, 0.26);
  const lampLensGeo = new THREE.PlaneGeometry(0.56, 0.19);
  lampLensGeo.rotateX(Math.PI / 2);

  // Spaced cleanly so ZERO pole ever sits behind the Ferrari's windshield in Hero 3/4 view!
  for (let z = -72; z <= 72; z += 26) {
    const g = new THREE.Group();
    g.position.set(-5.36, 0.20, z + 15.0);
    g.add(new THREE.Mesh(poleGeo, galvSteelMat));

    const head = new THREE.Mesh(lampHousingGeo, lampHeadMat);
    head.position.set(2.68, 8.56, 0);
    g.add(head);

    const lens = new THREE.Mesh(lampLensGeo, lampLensMat);
    lens.position.set(2.68, 8.495, 0);
    g.add(lens);

    sunsetRoot.add(g);
  }

  // 2E. Shimmering Golden Sunset Ocean Horizon + Multi-Layered Hazy Coastal Mountain Silhouettes
  const oceanMat = new MeshPhysicalNodeMaterial();
  oceanMat.name = 'photoreal014/sunset-coastal-ocean';
  {
    const P = positionWorld;
    const wave1 = lutFbm(vec3(P.x.mul(0.05), float(0.1), P.z.mul(0.11)), 2);
    const wave2 = lutNoise(vec3(P.x.mul(0.26), float(0.5), P.z.mul(0.34)));
    // Golden sunset sun-path shimmer across the distant coastal water strip behind the guardrail
    const sunBand = float(1).sub(smoothstep(18.0, 260.0, abs(P.z.sub(110.0))));
    const sparkle = smoothstep(0.35, 0.85, wave2.mul(0.5).add(0.5)).mul(sunBand);
    oceanMat.colorNode = mix(color('#0f1d30'), color('#2c3342'), sunBand.mul(0.45));
    oceanMat.roughnessNode = clamp(mix(float(0.06), float(0.20), wave1.mul(0.5).add(0.5)), 0.04, 0.24);
    oceanMat.metalness = 0.10;
    oceanMat.normalNode = bumpNormal(wave1.mul(0.052).add(wave2.mul(0.018)).mul(aaFactor(48)));
    oceanMat.emissiveNode = color('#ffb266').mul(sparkle.mul(0.42));
    oceanMat.envMapIntensity = 2.05;
  }
  const oceanGeo = new THREE.PlaneGeometry(1200, 1400);
  oceanGeo.rotateX(-Math.PI / 2);
  const ocean = new THREE.Mesh(oceanGeo, oceanMat);
  ocean.position.set(-340, -6.5, 0);
  sunsetRoot.add(ocean);

  // Layered hazy Pacific Coast / Amalfi mountain ridge curtains (true aerial perspective, zero brown lumps!)
  const buildCoastalRidge = (
    name: string,
    xPos: number,
    zCenter: number,
    spanZ: number,
    baseY: number,
    maxH: number,
    seed: number,
    lowHex: string,
    highHex: string,
  ) => {
    const segs = 120;
    const positions: number[] = [];
    const indices: number[] = [];

    for (let i = 0; i <= segs; i++) {
      const t = i / segs; // [0, 1]
      const z = zCenter + (t - 0.5) * spanZ;
      // Smooth taper to sea level at far ends + crisp multi-octave alpine/coastal ridge silhouette
      const endFade = Math.sin(t * Math.PI);
      const e2 = Math.pow(endFade, 0.65);
      const r1 = 1.0 - Math.abs(Math.sin(t * 7.2 + seed));
      const r2 = 1.0 - Math.abs(Math.sin(t * 15.8 + seed * 2.1));
      const r3 = 0.5 + 0.5 * Math.cos(t * 29.0 - seed * 1.4);
      const profile = Math.max(0.04, (r1 * 0.54 + r2 * 0.30 + r3 * 0.16) * e2);
      const yTop = baseY + profile * maxH;

      // Bottom vertex at sea level, top vertex along craggy ridge crest
      positions.push(xPos, baseY - 2.0, z);
      positions.push(xPos, yTop, z);
    }

    for (let i = 0; i < segs; i++) {
      const a = i * 2;
      const b = a + 1;
      const c = a + 2;
      const d = a + 3;
      indices.push(a, c, b, b, c, d);
    }

    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    g.setIndex(indices);
    g.computeVertexNormals();

    const mat = new MeshStandardNodeMaterial();
    mat.name = name;
    const hFade = smoothstep(baseY, baseY + maxH * 0.9, positionWorld.y);
    mat.colorNode = mix(color(lowHex), color(highHex), hFade);
    mat.roughness = 0.96;
    mat.metalness = 0.0;
    mat.side = THREE.DoubleSide;
    mat.envMapIntensity = 0.35;

    const mesh = new THREE.Mesh(g, mat);
    sunsetRoot.add(mesh);
  };

  // 3 receding ocean-horizon coastal mountain silhouettes (-X ocean view: soft hazy violet-gold aerial depth!)
  buildCoastalRidge('photoreal014/ridge-near', -390, 220, 480, -6.5, 19, 1.4, '#362f3e', '#654c54');
  buildCoastalRidge('photoreal014/ridge-mid', -520, 110, 820, -6.5, 34, 3.1, '#584452', '#8e675d');
  buildCoastalRidge('photoreal014/ridge-far', -660, 15, 1150, -6.5, 50, 5.2, '#7d5d5b', '#ba886e');
  // Subtle inland mountain silhouettes (+X side for Rear Quarter & 360 orbit views)
  buildCoastalRidge('photoreal014/ridge-inland', 380, 40, 880, -6.5, 38, 2.5, '#342c3c', '#684e54');

  // Default active environment: GT7 Concrete Studio
  studioRoot.visible = true;
  sunsetRoot.visible = false;

  return {
    studioRoot,
    sunsetRoot,
    reflectiveMeshes,
    setActive(env: 'studio' | 'sunset') {
      studioRoot.visible = env === 'studio';
      sunsetRoot.visible = env === 'sunset';
    },
  };
}
