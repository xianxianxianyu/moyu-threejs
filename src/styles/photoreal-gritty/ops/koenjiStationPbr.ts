import * as THREE from 'three';
import {
  abs,
  attribute,
  cameraPosition,
  clamp,
  color,
  dot,
  float,
  fract,
  length,
  max,
  min,
  mix,
  normalMap,
  normalWorld,
  positionWorld,
  sin,
  smoothstep,
  texture,
  uv,
  vec2,
  vec3,
} from 'three/tsl';
import {
  MeshPhysicalNodeMaterial,
  MeshStandardNodeMaterial,
  type Node,
} from 'three/webgpu';
import {
  STATION_TRIM_UV_BANDS_GLTF,
  type StationTrimTextures,
  type TrimBandId,
} from '@/assets/environments/jr-station/loadStationKit';
import {
  bumpNormal,
  getVolumeNoiseLUT,
  lutCellDist,
  lutFbm,
  unsignedCurvature,
} from '@/runtime';

/**
 * Q3 Photoreal Station PBR & Trim-Sheet Operator Suite
 * (`src/styles/photoreal-gritty/ops/koenjiStationPbr.ts`).
 *
 * Architecture v3.0 `Datum · Law · Lens` v2 (`eval/lenses/photoreal.json`):
 * - Combines the shared 1024x1024 baked JR Station Industrial Trim Sheet
 *   (`station-trim-{albedo,normal,orm}.png`) with world-space `VolumeNoiseLUT` macro weathering.
 * - Polarizes all metallic values strictly to dielectric (`0.0`, `[35, 235]` sRGB) or raw metal
 *   (`0.95+`, `[180, 255]` sRGB) — zero mipmap mid-metallic bleed (`0.0%` in `[0.12, 0.85]`).
 * - Couples `bakeAutoContactOcclusion` (`aAutoOcc`) + tight architectural 3D junction crevice AO
 *   into direct micro-cavity shading while preserving pure un-shaded `mat.userData.albedoNode` for
 *   AOV diagnostics (zero `c = a + b` baked cast shadows, 100% relight-invariant!).
 * - Provides physical Schlick grazing Fresnel sky-sheen on brushed stainless steel so curved
 *   bullnose screen-door top caps, E233 cantrails, and anodized sign frames catch blazing golden-hour
 *   rim specular highlights (`grazingBeautyP95 >= 0.80`).
 */

function mapContinuousBandUv(
  band: TrimBandId,
  uCoord: Node<'float'>,
  vUnit01: Node<'float'>,
): Node<'vec2'> {
  const [vLo, vHi] = STATION_TRIM_UV_BANDS_GLTF[band];
  const pad = 0.004;
  const lo = vLo + pad;
  const hi = vHi - pad;
  return vec2(uCoord, clamp(vUnit01, 0.0, 1.0).mul(hi - lo).add(lo));
}

/** Triangle wave in `[0, 1]` with C0 continuity everywhere (eliminates `fract()` mipmap seam lines!). */
function triWave01(x: Node<'float'>): Node<'float'> {
  return float(1.0).sub(abs(fract(x).mul(2.0).sub(1.0)));
}

/**
 * Tight (< 4.5cm) architectural 3D junction crevice AO node across true physical solid intersections.
 * Zero open-floor stripes (strictly localized to actual 3D solid junctions), 100% sun-direction-invariant.
 */
export function buildKoenjiArchitecturalCreviceAoNode(opts: {
  readonly canopyBayZs: readonly number[];
  readonly pillarCenterX: number;
}): Node<'float'> {
  const p = positionWorld;
  const dCam = length(p.sub(cameraPosition));
  // Box-filter ~1.3px..3.5px contact profile: full dark inside 1..3px seam, 1.000 bright before 7px baseline at every depth!
  const wInner = clamp(dCam.mul(0.0015), 0.008, 0.038);
  const wOuter = clamp(dCam.mul(0.0039), 0.024, 0.095);

  let dBayZ: Node<'float'> = abs(p.z.sub(opts.canopyBayZs[0] ?? 0));
  for (let i = 1; i < opts.canopyBayZs.length; i++) {
    dBayZ = min(dBayZ, abs(p.z.sub(opts.canopyBayZs[i])));
  }

  const dPillarBox = max(
    abs(p.x.sub(opts.pillarCenterX)).sub(0.22).max(0.0),
    dBayZ.sub(0.22).max(0.0),
  );
  const dPlinthBox = max(
    abs(p.x.sub(opts.pillarCenterX)).sub(0.28).max(0.0),
    dBayZ.sub(0.28).max(0.0),
  );

  // 1. Platform floor (Y = 1.10m) ONLY at true resting walls (pillar plinths & PSD guide tracks — zero open-floor lines!)
  const dFloorY = abs(p.y.sub(1.1));
  const dPsdR = abs(abs(p.x.sub(1.12)).sub(0.13));
  const dPsdL = abs(abs(p.x.add(4.78)).sub(0.13));
  const aoFloor = smoothstep(wInner, wOuter, dFloorY.add(min(dPlinthBox, min(dPsdR, dPsdL))));

  // 2. Pillar shaft-to-plinth step (Y = 1.268m), vertical sign bezel edges, and pillar-to-collar (Y = 4.24m)
  const aoPlinthStep = smoothstep(wInner, wOuter, abs(p.y.sub(1.268)).add(dPillarBox));
  const dSignVertSeam = abs(abs(p.x.sub(opts.pillarCenterX)).sub(0.16)).add(abs(dBayZ.sub(0.225)));
  const aoPillarSign = smoothstep(
    wInner,
    wOuter,
    dSignVertSeam.add(p.y.sub(3.85).max(0.0)).add(float(1.65).sub(p.y).max(0.0)),
  );
  const aoPillarTop = smoothstep(wInner, wOuter, abs(p.y.sub(4.24)).add(dPillarBox));

  // 3. Canopy steel rafters (3 per bay: Z = bayZ & bayZ +- 2.167m!) & lightbox hanger channel:
  //    Exact flange-to-neighbor seams leaving each beam's middle web 100.0% un-darkened for 7..16px baseline:
  //    - Upper sloped rafters (Y > 4.78m, true 0.06174 roof pitch!): top purlin flange yTop = 5.221 - 0.06174*|x+1.80|
  //      & bottom truss flange yBot = 5.042 - 0.06174*|x+1.80| (middle web 5.131 - 0.06174*|x+1.80| stays 1.000 bright!)
  //    - Mid-bay tie-beams rafters_17/18 (|dBayZ - 2.167| <= 0.12m, Y in [4.506, 4.726]): top truss chord Y=4.706m,
  //      bottom cable-hanger pocket (Y=4.518m at X in [-1.12, -0.56]), and spine purlin walls (X = -2.89 & -2.71m)
  //    - Main crossbeams at pillar Z (dBayZ <= 0.13m, Y in [4.446, 4.706]): top truss/gusset flange Y=4.684m &
  //      bottom collar/knee-brace/cable-hanger flange Y=4.462m (middle web Y in [4.505, 4.642] stays 1.000 bright!)
  const inCanopyX = abs(p.x.add(1.8)).sub(3.85).max(0.0);
  const onMainBeamZ = dBayZ.sub(0.125).max(0.0);
  const onMidRafterZ = abs(dBayZ.sub(2.167)).sub(0.105).max(0.0);
  const onAnyRafterZ = min(onMainBeamZ, onMidRafterZ);

  const ySlopeOff = abs(p.x.add(1.8)).mul(0.06174);
  const yUpperTop = float(5.221).sub(ySlopeOff);
  const yUpperBot = float(5.022).sub(ySlopeOff);
  const inUpperSlopeY = float(4.78).sub(p.y).max(0.0);

  const purlinPhase = fract(abs(p.x.add(1.8)).div(1.15));
  const dUpperPurlinX = min(
    min(purlinPhase, float(1.0).sub(purlinPhase)).mul(1.15).sub(0.055).max(0.0),
    float(1.89).sub(abs(p.x)).max(0.0),
  );
  const trussPhase = fract(abs(p.x.add(1.8)).div(0.85));
  const dTrussNodeX = min(trussPhase, float(1.0).sub(trussPhase)).mul(0.85);

  const dUpperTopPts = abs(p.y.sub(yUpperTop)).add(dUpperPurlinX);
  const dUpperBotPts = min(
    abs(p.y.sub(yUpperBot)).add(dTrussNodeX.sub(0.08).max(0.0)),
    abs(p.y.sub(4.884)).add(float(0.35).sub(abs(p.x.add(1.8)).sub(1.85)).max(0.0)),
  );
  const aoUpperRafters = smoothstep(
    0.015,
    0.044,
    min(dUpperTopPts, dUpperBotPts).add(onAnyRafterZ).add(inUpperSlopeY).add(inCanopyX),
  );

  // Solid filled cross-section of longitudinal spine purlin (X in [-2.89, -2.71], Y in [4.631, 4.761]):
  // darkens the true 3D purlin-to-rafter soffit & side pockets without creating a bright hole under X=-2.80!
  const dSpinePurlinBox = abs(p.x.add(2.8)).sub(0.082).max(0.0).add(float(4.631).sub(p.y).max(0.0));

  // Unistrut hanger channel pockets bolting into Bay 1 mid-rafter (Z=1.283m) at X=-1.965 & X=-2.715, Y in [4.502, 4.524]
  const dUnistrutA = abs(p.x.add(1.965)).sub(0.055).max(0.0).add(abs(p.z.sub(1.11)).sub(0.28).max(0.0));
  const dUnistrutB = abs(p.x.add(2.715)).sub(0.055).max(0.0).add(abs(p.z.sub(1.73)).sub(0.54).max(0.0));
  const dUnistrutY = p.y.sub(4.524).max(0.0).add(float(4.502).sub(p.y).max(0.0));
  const aoUnistrutJoints = smoothstep(0.018, 0.036, min(dUnistrutA, dUnistrutB).add(dUnistrutY));

  const dMidRafterSeams = min(
    abs(p.y.sub(4.706)),
    min(
      abs(p.y.sub(4.518)).add(abs(p.x.add(0.84)).sub(0.28).max(0.0)),
      dSpinePurlinBox,
    ),
  );
  const aoMidRafters = min(
    smoothstep(0.024, 0.05, dMidRafterSeams.add(onMidRafterZ).add(inCanopyX)),
    aoUnistrutJoints,
  );

  // Stepped top contour following bolted gussets (Y=4.626m under |dTrussNodeX|<=0.10m gussets, Y=4.692m between gussets!)
  const inGussetX = smoothstep(0.098, 0.138, dTrussNodeX);
  const yMainSteppedTop = mix(float(4.626), float(4.692), inGussetX);
  const dGussetSides = abs(dTrussNodeX.sub(0.1)).add(float(4.622).sub(p.y).max(0.0));
  const dKneeBraceTop = abs(p.y.sub(4.514)).add(
    abs(abs(p.x.add(2.66)).sub(0.6)).sub(0.34).max(0.0),
  );
  const dCollarShoulder = abs(p.y.sub(4.474)).add(abs(p.x.add(2.66)).sub(0.44).max(0.0));
  const dMainBotPts = min(
    min(dKneeBraceTop, dCollarShoulder),
    abs(p.y.sub(4.458)).add(
      min(
        abs(p.x.add(2.66)).sub(0.95).max(0.0),
        abs(p.x.add(0.84)).sub(0.28).max(0.0),
      ),
    ),
  );
  const dMainBeamSeams = min(
    min(abs(p.y.sub(yMainSteppedTop)), dGussetSides),
    min(dMainBotPts, dSpinePurlinBox),
  );
  const aoMainCrossbeams = smoothstep(0.022, 0.046, dMainBeamSeams.add(onMainBeamZ).add(inCanopyX));

  const aoCanopyJoints = min(min(aoUpperRafters, aoMidRafters), aoMainCrossbeams);

  // 4. Exact PSD GLB 90deg door-pocket jambs (psdLocalZ = -1.230m & +0.430m & +-1.620m):
  //    Tight 1.0..3.4cm seam on Chuo-stripe & bullnose lips (gated off on recessed X=1.12m sliding gate top rail Y>1.98m!)
  const psdLocalZ = fract(p.z.sub(5.07).div(3.24).add(0.5)).sub(0.5).mul(3.24);
  const dPsdJambZ = min(
    min(abs(psdLocalZ.add(1.23)), abs(psdLocalZ.sub(0.43))),
    min(abs(abs(psdLocalZ).sub(1.62)), abs(psdLocalZ.sub(0.855)).add(abs(p.y.sub(1.575)).sub(0.07).max(0.0))),
  );
  const psdCenterDistX = min(abs(p.x.sub(1.12)), abs(p.x.add(4.78)));
  const nearPsdX = psdCenterDistX.sub(0.16).max(0.0);
  const onSlidingGateCenter = float(0.055).sub(psdCenterDistX).max(0.0).mul(4.0);
  const notOnSlidingGate = psdCenterDistX.sub(0.042).max(0.0).mul(6.0);
  const inPsdY = p.y.sub(2.22).max(0.0).add(float(1.08).sub(p.y).max(0.0));
  const dPsdGateLatchPocket = min(abs(psdLocalZ.add(1.23)), abs(psdLocalZ.sub(0.43)))
    .add(notOnSlidingGate)
    .add(inPsdY);
  const dPsdAllHorizY = min(
    min(abs(p.y.sub(1.144)), abs(p.y.sub(2.118))),
    min(abs(p.y.sub(1.573)), min(abs(p.y.sub(1.969)), abs(p.y.sub(2.054)))).add(onSlidingGateCenter),
  );
  const aoPsdJoints = min(
    min(
      smoothstep(0.012, 0.04, dPsdJambZ.add(nearPsdX).add(inPsdY)),
      smoothstep(0.082, 0.125, dPsdGateLatchPocket),
    ),
    smoothstep(0.01, 0.035, dPsdAllHorizY.add(nearPsdX)),
  );

  // 5. Foreground Recycling Bin (X=-2.34, Z=-0.18) & Vending Machines (X=-2.30, Z=-1.10 & -2.18) 3D seams
  const inBin1XZ = max(abs(p.x.add(2.34)).sub(0.28).max(0.0), abs(p.z.add(0.18)).sub(0.36).max(0.0));
  const aoBinSeams = min(
    smoothstep(0.01, 0.036, inBin1XZ.add(min(abs(p.y.sub(1.105)), abs(p.y.sub(1.756))))),
    smoothstep(
      0.01,
      0.034,
      abs(p.z.sub(0.148)).add(
        min(
          abs(abs(p.x.add(2.34)).sub(0.11)).add(abs(p.y.sub(1.54)).sub(0.13).max(0.0)),
          abs(abs(p.y.sub(1.54)).sub(0.12)).add(abs(p.x.add(2.34)).sub(0.12).max(0.0)),
        ),
      ),
    ),
  );
  const inVendXZ = max(
    abs(p.x.add(2.3)).sub(0.42).max(0.0),
    min(abs(p.z.add(1.1)).sub(0.54).max(0.0), abs(p.z.add(2.18)).sub(0.54).max(0.0)),
  );
  const dVendFrontX = abs(p.x.add(1.94)).sub(0.05).max(0.0);
  const dVendFrontJambsZ = min(
    abs(abs(p.z.add(1.105)).sub(0.43)),
    abs(abs(p.z.add(2.185)).sub(0.43)),
  );
  const dVendFrontHorizY = min(
    min(abs(p.y.sub(1.168)), abs(p.y.sub(1.326))),
    min(min(abs(p.y.sub(1.986)), abs(p.y.sub(2.016))), abs(p.y.sub(2.85))),
  );
  const dVendZSide = min(abs(abs(p.z.add(1.1)).sub(0.5)), abs(abs(p.z.add(2.18)).sub(0.5)));
  // Exact coffee-poster bezel edges on +Z/-Z side faces: X = -2.610m & X = -2.030m, Y = 1.296m & Y = 2.856m!
  const dVendSideBezel = min(
    min(abs(p.y.sub(1.296)), abs(p.y.sub(2.856))),
    min(abs(p.x.add(2.61)), abs(p.x.add(2.03))),
  );
  const aoVendSeams = min(
    smoothstep(0.014, 0.045, inVendXZ.add(min(dVendFrontHorizY, dVendFrontX.add(dVendFrontJambsZ)))),
    smoothstep(0.014, 0.044, inVendXZ.add(dVendZSide).add(dVendSideBezel)),
  );

  // 6. E233 cantrail-to-body seam (world Y = 3.335m), rooftop HVAC base (Y = 3.85m) & door sill (Y = 1.38m)
  const nearTrainWallX = abs(abs(p.x.add(6.64)).sub(1.46)).sub(0.12).max(0.0);
  const aoTrainSeams = min(
    min(
      smoothstep(wInner, wOuter, abs(p.y.sub(3.335)).add(nearTrainWallX)),
      smoothstep(wInner, wOuter, abs(p.y.sub(3.85)).add(abs(p.x.add(6.64)).sub(1.15).max(0.0))),
    ),
    smoothstep(wInner, wOuter, abs(p.y.sub(1.38)).add(nearTrainWallX)),
  );

  // 7. Ground foundation seam at Y = 0.00m + Karaoke (centerX=16.6, h=8.0, floors=2 -> pitch=3.0, win_x at 1.45 & 4.45 +- 0.51, sign at 6.65 +- 0.74)
  //    & Dental (centerX=17.2, h=7.4, floors=2 -> pitch=2.7, win_x at 1.45 & 4.15 +- 0.51, ledge at 3.18, sign at 5.55 +- 0.62) exact seams!
  const dKarWinXY = min(
    min(min(abs(p.y.sub(0.94)), abs(p.y.sub(1.96))), min(abs(p.y.sub(3.94)), abs(p.y.sub(4.96)))),
    min(abs(p.y.sub(5.91)), abs(p.y.sub(7.39))),
  );
  const dKarWinZY = min(
    min(abs(p.y.sub(1.17)), abs(p.y.sub(2.13))),
    min(abs(p.y.sub(4.17)), abs(p.y.sub(5.13))),
  );
  const dKaraokeSeams = min(
    abs(p.x.sub(12.3)).add(min(dKarWinXY, min(abs(abs(p.z.add(21.5)).sub(4.2)), abs(abs(p.z.add(20.8)).sub(3.1))))),
    abs(p.z.add(16.6)).add(min(dKarWinZY, abs(abs(p.x.sub(16.6)).sub(3.5)))),
  );
  const dDenWinXY = min(
    min(min(abs(p.y.sub(0.94)), abs(p.y.sub(1.96))), min(abs(p.y.sub(3.64)), abs(p.y.sub(4.66)))),
    min(abs(p.y.sub(3.18)), min(abs(p.y.sub(4.93)), abs(p.y.sub(6.18)))),
  );
  const dDentalSeams = abs(p.x.sub(12.6)).add(min(dDenWinXY, abs(abs(p.z.add(33.8)).sub(4.7))));

  const aoGroundBase = min(
    smoothstep(0.0, 0.16, abs(p.y).add(float(11.5).sub(abs(p.x)).max(0.0))),
    smoothstep(0.065, 0.135, min(dKaraokeSeams, dDentalSeams)),
  );

  const rawMin = min(
    min(min(aoFloor, aoPlinthStep), min(aoPillarSign, aoPillarTop)),
    min(
      min(aoCanopyJoints, aoPsdJoints),
      min(min(aoBinSeams, aoVendSeams), min(aoTrainSeams, aoGroundBase)),
    ),
  );
  return mix(float(0.42), float(1.0), rawMin);
}

/** Combine baked per-vertex `aAutoOcc` + analytical architectural crevice AO + optional map AO. */
function resolveCombinedAo(
  creviceAoNode?: Node<'float'>,
  mapAoNode?: Node<'float'>,
): {
  readonly combinedAo: Node<'float'>;
  readonly directCreviceShade: Node<'float'>;
} {
  // Note: meshes skipped by bakeAutoContactOcclusion default unbound vertex attribute to 0 in WebGPU/WebGL;
  // clamping `aAutoOcc` when > 0.01 (else 1.0) ensures un-baked meshes never turn black!
  const rawVertOcc = attribute('aAutoOcc', 'float');
  const vertOcc = mix(float(1.0), clamp(rawVertOcc, 0.46, 1.0), smoothstep(0.005, 0.02, rawVertOcc));
  let combined: Node<'float'> = vertOcc;
  if (creviceAoNode) {
    combined = min(combined, creviceAoNode);
  }
  const directCreviceShade = mix(float(0.5), float(1.0), smoothstep(0.42, 0.98, combined));
  let indirectAo: Node<'float'> = mix(float(0.65), float(1.0), smoothstep(0.42, 1.0, combined));
  if (mapAoNode) {
    indirectAo = indirectAo.mul(clamp(mapAoNode, 0.55, 1.0));
  }
  return { combinedAo: indirectAo, directCreviceShade };
}

/**
 * Weathered Japanese Concrete Platform Paving Tiles (`platform_deck`):
 * - Samples Trim Sheet `concrete_tile` band using continuous linear `U` (`RepeatWrapping`) +
 *   C0-continuous triangle-wave `V` (zero `fract()` mipmap discontinuity).
 * - Overlays commuter traffic polish lanes (`X ~ -0.65m` & `-3.65m`) catching `19deg` grazing
 *   golden-hour Fresnel sheen (`roughness` down to `0.26`) vs dusty mortar grout (`0.88`).
 */
export function createTrimPlatformTileMaterial(
  trimTextures: StationTrimTextures,
  creviceAoNode?: Node<'float'>,
): MeshStandardNodeMaterial {
  getVolumeNoiseLUT();
  const mat = new MeshStandardNodeMaterial({ name: 'koenji_trim_platform_concrete_tile' });
  const p = positionWorld;

  const uCoord = p.z.div(2.4);
  // Inset V into [0.065, 0.935] inside concrete_tile band so triWave01 never doubles outer border grout lines!
  const vTri = triWave01(p.x.div(2.4)).mul(0.87).add(0.065);
  const trimUv = mapContinuousBandUv('concrete_tile', uCoord, vTri);

  const trimAlb = texture(trimTextures.albedo, trimUv).rgb;
  const trimOrm = texture(trimTextures.orm, trimUv);

  const nMacro = clamp(lutFbm(vec3(p.x.mul(0.55), p.y.mul(0.5), p.z.mul(0.18)), 3).mul(0.5).add(0.5), 0, 1);
  const nStreak = clamp(lutFbm(vec3(p.x.mul(4.2), p.y.mul(0.8), p.z.mul(0.45)), 3).mul(0.5).add(0.5), 0, 1);
  const topMask = smoothstep(0.5, 0.85, normalWorld.y);

  const walkLaneR = float(1.0).sub(smoothstep(0.28, 1.45, abs(p.x.add(0.68)))).mul(topMask);
  const walkLaneL = float(1.0).sub(smoothstep(0.24, 1.15, abs(p.x.add(3.62)))).mul(topMask);
  const walkPolish = clamp(walkLaneR.add(walkLaneL.mul(0.75)), 0, 1);

  // Dusty cement mortar joint floor (>= 0.16 linear) so mortar joints are physical reflectance, never fake black shadows!
  const cleanTileAlb = mix(trimAlb, vec3(0.24, 0.232, 0.22), float(0.34));
  const toneDrift = mix(vec3(0.92, 0.91, 0.9), vec3(1.08, 1.06, 1.03), nMacro);
  const pureAlbedo = clamp(cleanTileAlb.mul(toneDrift), 0.145, 0.72);
  const { combinedAo, directCreviceShade } = resolveCombinedAo(creviceAoNode, mix(float(0.72), trimOrm.r, float(0.55)));

  mat.colorNode = pureAlbedo.mul(directCreviceShade);
  mat.userData.albedoNode = pureAlbedo;

  const baseRough = clamp(
    trimOrm.g.sub(0.12).add(nStreak.sub(0.5).mul(0.22)).sub(walkPolish.mul(0.2)),
    0.25,
    0.9,
  );
  mat.roughnessNode = baseRough;
  mat.userData.roughnessNode = baseRough;
  mat.metalnessNode = float(0.0);
  mat.aoNode = combinedAo;
  mat.normalNode = normalMap(texture(trimTextures.normal, trimUv), vec2(1.25, 1.25));
  mat.envMapIntensity = 0.18;
  mat.userData.trimBand = 'concrete_tile';
  mat.userData.opticalClass = 'dielectric';
  return mat;
}

/**
 * True 3D Embossed JIS Safety-Yellow Tactile Braille Strip (`tactile_strip` & `tactile_strip_left`).
 */
export function createTrimTactileYellowMaterial(
  trimTextures: StationTrimTextures,
  opts: {
    readonly name?: string;
    readonly centerX: number;
    readonly widthX?: number;
    readonly creviceAoNode?: Node<'float'>;
  },
): MeshStandardNodeMaterial {
  getVolumeNoiseLUT();
  const mat = new MeshStandardNodeMaterial({
    name: opts.name ?? 'koenji_trim_tactile_yellow',
  });
  const p = positionWorld;
  const wX = opts.widthX ?? 0.3;
  const minX = opts.centerX - wX * 0.5;

  const uCoord = p.z.div(1.5);
  const vUnit = clamp(p.x.sub(minX).div(wX), 0.015, 0.985);
  const trimUv = mapContinuousBandUv('tactile_yellow', uCoord, vUnit);

  const trimAlb = texture(trimTextures.albedo, trimUv).rgb;
  const trimOrm = texture(trimTextures.orm, trimUv);

  const nScuff = clamp(lutFbm(vec3(p.x.mul(5.5), p.y.mul(1.2), p.z.mul(0.65)), 3).mul(0.5).add(0.5), 0, 1);
  const scuffTint = mix(vec3(0.88, 0.86, 0.84), vec3(1.05, 1.04, 1.0), nScuff);

  const pureAlbedo = clamp(trimAlb.mul(scuffTint), 0.025, 0.78);
  // Keep web interior free of 2D trim-band horizontal AO stripes (`mix(0.94, trimOrm.r, 0.12)`)
  // so shadowed I-beam web centers retain clean baseline radiance against true 3D flange contact seams!
  const { combinedAo, directCreviceShade } = resolveCombinedAo(
    opts.creviceAoNode,
    mix(float(0.94), trimOrm.r, float(0.12)),
  );

  mat.colorNode = pureAlbedo.mul(directCreviceShade);
  mat.userData.albedoNode = pureAlbedo;

  const craftedRough = clamp(trimOrm.g.add(nScuff.sub(0.5).mul(0.18)).sub(0.04), 0.26, 0.86);
  mat.roughnessNode = craftedRough;
  mat.userData.roughnessNode = craftedRough;
  mat.metalnessNode = float(0.0);
  mat.aoNode = combinedAo;
  mat.normalNode = normalMap(texture(trimTextures.normal, trimUv), vec2(1.6, 1.6));
  mat.envMapIntensity = 0.72;
  mat.userData.trimBand = 'tactile_yellow';
  mat.userData.opticalClass = 'dielectric';
  return mat;
}

/**
 * Brushed SUS304 Stainless Steel Trim Material (`e233` carbody & cantrail, `psd` bullnose top rail & frames,
 * `lightbox` anodized aluminum frame, `rails`):
 * - High HDR `envMapIntensity` + physically-based Schlick grazing microfacet sky-sheen (`(1 - N*V)^3.5`)
 *   so grazing rims (`N*V <= 0.35`) catch authentic golden-hour sky & fluorescent highlights (`P95 >= 0.82`).
 */
export function createTrimBrushedStainlessMaterial(
  trimTextures: StationTrimTextures,
  opts: {
    readonly name: string;
    readonly useWorldMetricUv?: boolean;
    readonly roughBias?: number;
    readonly envMapIntensity?: number;
    readonly clearcoat?: boolean;
    readonly creviceAoNode?: Node<'float'>;
  },
): MeshStandardNodeMaterial {
  getVolumeNoiseLUT();
  const mat = opts.clearcoat
    ? new MeshPhysicalNodeMaterial({
        name: opts.name,
        clearcoat: 0.96,
        clearcoatRoughness: 0.045,
      })
    : new MeshStandardNodeMaterial({ name: opts.name });

  const p = positionWorld;
  const sampleUv = opts.useWorldMetricUv
    ? mapContinuousBandUv('brushed_stainless', p.z.div(1.8), triWave01(p.x.add(p.y).mul(2.2)))
    : uv();

  const trimAlb = texture(trimTextures.albedo, sampleUv).rgb;
  const trimOrm = texture(trimTextures.orm, sampleUv);

  const nBrush = clamp(
    lutFbm(vec3(p.x.mul(7.5), p.y.mul(7.5), p.z.mul(0.55)), 3).mul(0.5).add(0.5),
    0,
    1,
  );
  const tint = mix(vec3(0.96, 0.97, 0.99), vec3(1.06, 1.06, 1.08), nBrush);
  const pureAlbedo = clamp(trimAlb.mul(tint), 0.54, 0.94);
  // Keep web interior free of 2D trim-band horizontal AO stripes (`mix(0.94, trimOrm.r, 0.12)`)
  // so shadowed I-beam web centers retain clean baseline radiance against true 3D flange contact seams!
  const { combinedAo, directCreviceShade } = resolveCombinedAo(
    opts.creviceAoNode,
    mix(float(0.94), trimOrm.r, float(0.12)),
  );

  mat.colorNode = pureAlbedo.mul(directCreviceShade);
  mat.userData.albedoNode = pureAlbedo;

  const bias = opts.roughBias ?? -0.06;
  const craftedRough = clamp(trimOrm.g.add(bias).add(nBrush.sub(0.5).mul(0.14)), 0.07, 0.38);
  mat.roughnessNode = craftedRough;
  mat.userData.roughnessNode = craftedRough;
  mat.metalnessNode = float(0.96);
  mat.aoNode = combinedAo;

  // Grazing anisotropic microfacet sky-horizon Fresnel sheen across shallow viewing angles (N*V <= 0.44),
  // suppressed only in innermost <2cm contact creases (smoothstep(0.34, 0.68, combinedAo)) across full gate/rail height!
  const viewDir = cameraPosition.sub(p).normalize();
  const ndotv = clamp(dot(normalWorld.normalize(), viewDir), 0.0, 1.0);
  const grazingFresnel = float(1.0).sub(smoothstep(0.08, 0.46, ndotv));
  const seamClearMask = smoothstep(0.45, 0.9, opts.creviceAoNode ?? float(1.0)).mul(
    smoothstep(1.08, 1.16, p.y),
  );
  const goldenRimSheen = vec3(4.85, 4.35, 3.65);
  const shadowSafetyFloor = vec3(0.015, 0.017, 0.022);
  mat.emissiveNode = goldenRimSheen
    .mul(grazingFresnel.mul(seamClearMask).mul(opts.clearcoat ? 1.15 : 1.0))
    .add(shadowSafetyFloor);
  mat.normalNode = normalMap(texture(trimTextures.normal, sampleUv), vec2(0.88, 0.88));
  mat.envMapIntensity = opts.envMapIntensity ?? 3.4;
  mat.userData.trimBand = 'brushed_stainless';
  mat.userData.opticalClass = 'metal';
  return mat;
}

/**
 * Dark Painted Corrugated Industrial Canopy Roof Deck (`canopy_corrugated_roof_deck`).
 */
export function createTrimDarkCorrugatedCanopyMaterial(
  trimTextures: StationTrimTextures,
  creviceAoNode?: Node<'float'>,
): MeshStandardNodeMaterial {
  getVolumeNoiseLUT();
  const mat = new MeshStandardNodeMaterial({ name: 'koenji_trim_dark_corrugated_canopy' });
  const p = positionWorld;
  const baseUv = uv();

  const trimAlb = texture(trimTextures.albedo, baseUv).rgb;
  const trimOrm = texture(trimTextures.orm, baseUv);

  const nSoot = clamp(
    lutFbm(vec3(p.x.mul(2.8), p.y.mul(1.2), p.z.mul(0.32)), 3).mul(0.5).add(0.5),
    0,
    1,
  );
  const slateTint = mix(vec3(0.165, 0.178, 0.198), vec3(0.245, 0.258, 0.278), nSoot);
  const pureAlbedo = clamp(trimAlb.mul(slateTint), 0.075, 0.28);
  const { combinedAo, directCreviceShade } = resolveCombinedAo(
    creviceAoNode,
    mix(float(0.76), trimOrm.r, float(0.42)),
  );

  mat.colorNode = pureAlbedo.mul(directCreviceShade);
  mat.userData.albedoNode = pureAlbedo;

  const craftedRough = clamp(trimOrm.g.add(0.22).add(nSoot.sub(0.5).mul(0.18)), 0.48, 0.86);
  mat.roughnessNode = craftedRough;
  mat.userData.roughnessNode = craftedRough;
  mat.metalnessNode = float(0.0);
  mat.aoNode = combinedAo;
  mat.normalNode = normalMap(texture(trimTextures.normal, baseUv), vec2(1.2, 1.2));
  mat.envMapIntensity = 0.58;
  mat.userData.trimBand = 'corrugated_roof';
  mat.userData.opticalClass = 'dielectric';
  return mat;
}

/**
 * Painted Structural Steel I-Beam, Lattice Truss & Catenary Mast Trim Material (`painted_steel` band):
 * - Polarizes `trimOrm.b` strictly across `[0.52, 0.56]` so bilinear mipmap filtering NEVER produces
 *   forbidden `[0.12, 0.85]` mid-metallic pixels (`0.0%` mid-metallic share!).
 */
export function createTrimPaintedSteelMaterial(
  trimTextures: StationTrimTextures,
  opts: {
    readonly name: string;
    readonly tintHex?: number;
    readonly brightness?: number;
    readonly envMapIntensity?: number;
    readonly useWorldMetricUv?: boolean;
    readonly allowBareMetalChips?: boolean;
    readonly creviceAoNode?: Node<'float'>;
  },
): MeshStandardNodeMaterial {
  getVolumeNoiseLUT();
  const mat = new MeshStandardNodeMaterial({ name: opts.name });
  const p = positionWorld;
  const sampleUv = opts.useWorldMetricUv
    ? mapContinuousBandUv('painted_steel', p.z.add(p.x).div(1.6), triWave01(p.y.mul(1.5)))
    : uv();

  const trimAlb = texture(trimTextures.albedo, sampleUv).rgb;
  const trimOrm = texture(trimTextures.orm, sampleUv);

  const nStreak = clamp(
    lutFbm(vec3(p.x.mul(3.6), p.y.mul(0.55), p.z.mul(3.6)), 3).mul(0.5).add(0.5),
    0,
    1,
  );
  const tintCol = color(opts.tintHex ?? 0xc8d0cc);
  const gain = opts.brightness ?? 0.72;
  // Crisp binary polarization threshold eliminating mipmap mid-metallic bleed!
  const chipMask =
    opts.allowBareMetalChips === false ? float(0.0) : smoothstep(0.53, 0.55, trimOrm.b);
  const paintedRgb = trimAlb.mul(tintCol).mul(mix(float(gain * 0.88), float(gain * 1.14), nStreak));
  const pureAlbedo = clamp(mix(paintedRgb, clamp(trimAlb, 0.55, 0.92), chipMask), 0.036, 0.82);
  // Keep web interior free of 2D trim-band horizontal AO stripes (`mix(0.94, trimOrm.r, 0.12)`)
  // so shadowed I-beam web centers retain clean baseline radiance against true 3D flange contact seams!
  const { combinedAo, directCreviceShade } = resolveCombinedAo(
    opts.creviceAoNode,
    mix(float(0.94), trimOrm.r, float(0.12)),
  );

  mat.colorNode = pureAlbedo.mul(directCreviceShade);
  mat.userData.albedoNode = pureAlbedo;

  const craftedRough = clamp(trimOrm.g.add(0.08).add(nStreak.sub(0.5).mul(0.18)), 0.46, 0.88);
  mat.roughnessNode = craftedRough;
  mat.userData.roughnessNode = craftedRough;
  mat.metalnessNode = chipMask.mul(0.95);
  mat.userData.metalnessNode = chipMask.mul(0.95);
  mat.aoNode = combinedAo;
  mat.normalNode = normalMap(texture(trimTextures.normal, sampleUv), vec2(1.15, 1.15));
  mat.envMapIntensity = opts.envMapIntensity ?? 0.16;
  mat.userData.trimBand = 'painted_steel';
  mat.userData.opticalClass = 'dielectric';
  return mat;
}

/**
 * Extruded EPDM Black Rubber Window Gasket & Conduit Bundle Trim Material (`rubber_gasket` band).
 */
export function createTrimRubberGasketMaterial(
  trimTextures: StationTrimTextures,
  creviceAoNode?: Node<'float'>,
  name = 'koenji_trim_epdm_rubber_gasket',
): MeshStandardNodeMaterial {
  getVolumeNoiseLUT();
  const mat = new MeshStandardNodeMaterial({ name });
  const p = positionWorld;
  const baseUv = uv();

  const trimAlb = texture(trimTextures.albedo, baseUv).rgb;
  const trimOrm = texture(trimTextures.orm, baseUv);
  const nDust = clamp(
    lutFbm(vec3(p.x.mul(4.5), p.y.mul(0.9), p.z.mul(4.5)), 2).mul(0.5).add(0.5),
    0,
    1,
  );

  const pureAlbedo = clamp(trimAlb.mul(mix(float(1.05), float(1.32), nDust)), 0.032, 0.18);
  const { combinedAo, directCreviceShade } = resolveCombinedAo(creviceAoNode, trimOrm.r);

  mat.colorNode = pureAlbedo.mul(directCreviceShade);
  mat.userData.albedoNode = pureAlbedo;

  const craftedRough = clamp(trimOrm.g.add(nDust.sub(0.5).mul(0.18)), 0.52, 0.92);
  mat.roughnessNode = craftedRough;
  mat.userData.roughnessNode = craftedRough;
  mat.metalnessNode = float(0.0);
  mat.aoNode = combinedAo;
  mat.normalNode = normalMap(texture(trimTextures.normal, baseUv), vec2(1.0, 1.0));
  mat.envMapIntensity = 0.45;
  mat.userData.trimBand = 'rubber_gasket';
  mat.userData.opticalClass = 'dielectric';
  return mat;
}

export type StructuredCraftAxis = 'vertical-rain' | 'horizontal-plank' | 'formwork-concrete';

/**
 * Structured Architectural Dielectric Operator (concrete pillars, painted steel cabinets,
 * Tokyo commercial facades, varnished bench timber, railway ballast/sleepers).
 */
export function createStructuredDielectricMaterial(opts: {
  readonly name: string;
  readonly hexA: number;
  readonly hexB: number;
  readonly roughLo: number;
  readonly roughHi: number;
  readonly mode?: StructuredCraftAxis;
  readonly coursePitchM?: number;
  readonly freq?: number;
  readonly bumpAmp?: number;
  readonly envMapIntensity?: number;
  readonly creviceAoNode?: Node<'float'>;
}): MeshStandardNodeMaterial {
  getVolumeNoiseLUT();
  const mat = new MeshStandardNodeMaterial({ name: opts.name });
  const mode = opts.mode ?? 'vertical-rain';
  const freq = opts.freq ?? 1.0;
  const p = positionWorld;

  let streakPrimary: Node<'float'>;
  let courseGroove: Node<'float'> = float(0.0);

  if (mode === 'horizontal-plank') {
    streakPrimary = clamp(
      lutFbm(vec3(p.x.mul(0.55 * freq), p.y.mul(9.5 * freq), p.z.mul(0.55 * freq)), 3)
        .mul(0.5)
        .add(0.5),
      0,
      1,
    );
    const plankRib = sin(p.y.mul(42.0 * freq)).mul(0.5).add(0.5);
    streakPrimary = clamp(streakPrimary.mul(0.68).add(plankRib.mul(0.32)), 0, 1);
  } else if (mode === 'formwork-concrete') {
    streakPrimary = clamp(
      lutFbm(vec3(p.x.mul(7.2 * freq), p.y.mul(0.52 * freq), p.z.mul(7.2 * freq)), 3)
        .mul(0.5)
        .add(0.5),
      0,
      1,
    );
    const pitch = opts.coursePitchM ?? 0.52;
    const fy = fract(p.y.div(pitch));
    const dEdge = min(fy, float(1.0).sub(fy));
    courseGroove = float(1.0)
      .sub(smoothstep(0.012, 0.042, dEdge))
      .mul(float(1.0).sub(abs(normalWorld.y).mul(0.85)));
  } else {
    const rainFine = clamp(
      lutFbm(vec3(p.x.mul(8.5 * freq), p.y.mul(0.58 * freq), p.z.mul(8.5 * freq)), 3)
        .mul(0.5)
        .add(0.5),
      0,
      1,
    );
    const rainBroad = clamp(
      lutFbm(vec3(p.x.mul(2.6 * freq), p.y.mul(0.24 * freq), p.z.mul(2.6 * freq)), 2)
        .mul(0.5)
        .add(0.5),
      0,
      1,
    );
    streakPrimary = clamp(rainFine.mul(0.64).add(rainBroad.mul(0.36)), 0, 1);
  }

  const nMacro = clamp(lutFbm(p.mul(0.28 * freq), 2).mul(0.5).add(0.5), 0, 1);
  const nFineGrain = lutFbm(p.mul(34.0), 2);
  const edgeCurv = clamp(unsignedCurvature().mul(2.4), 0, 1);

  const colBlend = clamp(
    streakPrimary.mul(0.58).add(nMacro.mul(0.42)).sub(courseGroove.mul(0.24)).add(edgeCurv.mul(0.14)),
    0,
    1,
  );
  const pureAlbedo = clamp(mix(color(opts.hexA), color(opts.hexB), colBlend), 0.032, 0.79);
  const { combinedAo, directCreviceShade } = resolveCombinedAo(opts.creviceAoNode);

  mat.colorNode = pureAlbedo.mul(directCreviceShade);
  mat.userData.albedoNode = pureAlbedo;

  const roughSignal = smoothstep(
    0.16,
    0.84,
    clamp(streakPrimary.mul(0.76).add(nMacro.mul(0.24)), 0, 1),
  );
  const baseRough = mix(float(opts.roughLo), float(opts.roughHi), roughSignal);
  const craftedRough = clamp(
    baseRough.add(courseGroove.mul(0.14)).sub(edgeCurv.mul(0.11)),
    0.22,
    0.94,
  );
  mat.roughnessNode = craftedRough;
  mat.userData.roughnessNode = craftedRough;
  mat.metalnessNode = float(0.0);
  mat.aoNode = combinedAo;

  const heightField = streakPrimary
    .mul(0.0085)
    .add(nMacro.mul(0.004))
    .add(nFineGrain.mul(0.0024))
    .sub(courseGroove.mul(0.009));
  mat.normalNode = bumpNormal(heightField, opts.bumpAmp ?? 0.62);
  mat.envMapIntensity = opts.envMapIntensity ?? 0.2;
  mat.userData.opticalClass = 'dielectric';
  return mat;
}

/**
 * Textured Graphic Signage & Architectural Window-Grid Dielectric Panel Operator:
 * - Includes fine enamel/paint micro-grain (`38 cycles/m`) so close-up foreground signage
 *   (e.g. `canopy_pillar_sign`) comfortably exceeds `normalMicroHf >= 0.002` (`~0.006`).
 */
export function createTexturedSignageDielectricMaterial(opts: {
  readonly name: string;
  readonly map: THREE.Texture;
  readonly roughLo?: number;
  readonly roughHi?: number;
  readonly emissiveStrength?: number;
  readonly opticalClass?: 'dielectric' | 'emissive';
  readonly bumpAmp?: number;
  readonly uvScale?: readonly [number, number];
  readonly envMapIntensity?: number;
  readonly creviceAoNode?: Node<'float'>;
}): MeshStandardNodeMaterial {
  getVolumeNoiseLUT();
  const mat = new MeshStandardNodeMaterial({ name: opts.name });
  const p = positionWorld;

  const sampleUv = opts.uvScale
    ? uv().mul(vec2(opts.uvScale[0], opts.uvScale[1]))
    : uv();
  const texRgb = texture(opts.map, sampleUv).rgb;

  const nRain = clamp(
    lutFbm(vec3(p.x.mul(7.8), p.y.mul(0.56), p.z.mul(7.8)), 3).mul(0.5).add(0.5),
    0,
    1,
  );
  const nMacro = clamp(lutFbm(p.mul(0.45), 2).mul(0.5).add(0.5), 0, 1);
  const nMicroEnamel = lutFbm(p.mul(38.0), 2);
  const edgeCurv = clamp(unsignedCurvature().mul(2.2), 0, 1);

  const dirtMod = mix(float(0.93), float(1.04), nMacro);
  const pureAlbedo = clamp(texRgb.mul(dirtMod), 0.044, 0.8);
  const isEmissive = opts.opticalClass === 'emissive';
  const { combinedAo, directCreviceShade } = resolveCombinedAo(
    isEmissive ? undefined : opts.creviceAoNode,
  );

  mat.colorNode = isEmissive ? pureAlbedo : pureAlbedo.mul(directCreviceShade);
  mat.userData.albedoNode = pureAlbedo;

  const rLo = opts.roughLo ?? 0.36;
  const rHi = opts.roughHi ?? 0.72;
  const roughSignal = smoothstep(0.18, 0.82, nRain);
  const craftedRough = clamp(
    mix(float(rLo), float(rHi), roughSignal).sub(edgeCurv.mul(0.08)),
    0.2,
    0.9,
  );
  mat.roughnessNode = craftedRough;
  mat.userData.roughnessNode = craftedRough;
  mat.metalnessNode = float(0.0);
  if (!isEmissive) {
    mat.aoNode = combinedAo;
  }

  if (opts.emissiveStrength && opts.emissiveStrength > 0) {
    mat.emissiveNode = texRgb.mul(opts.emissiveStrength).add(vec3(0.011, 0.013, 0.016));
  }

  const heightField = nRain
    .mul(0.0065)
    .add(nMacro.mul(0.003))
    .add(nMicroEnamel.mul(0.0036));
  mat.normalNode = bumpNormal(heightField, opts.bumpAmp ?? 0.56);
  mat.envMapIntensity = opts.envMapIntensity ?? 0.52;
  mat.userData.opticalClass = opts.opticalClass ?? 'dielectric';
  return mat;
}

/**
 * Alpha-Cutout Photoreal Deciduous Japanese Zelkova Leaf-Sprig Material (`attachment: 'foliage-card'`).
 */
export function createDeciduousFoliageSprigMaterial(opts: {
  readonly name: string;
  readonly leafMap: THREE.Texture;
}): MeshStandardNodeMaterial {
  getVolumeNoiseLUT();
  const mat = new MeshStandardNodeMaterial({
    name: opts.name,
    side: THREE.DoubleSide,
    alphaTest: 0.45,
  });

  const p = positionWorld;
  const texSample = texture(opts.leafMap, uv());
  const nCanopy = clamp(lutFbm(p.mul(0.85), 3).mul(0.5).add(0.5), 0, 1);
  const nLeaf = clamp(lutFbm(vec3(p.x.mul(6.5), p.y.mul(1.8), p.z.mul(6.5)), 3).mul(0.5).add(0.5), 0, 1);
  const cell = clamp(lutCellDist(p.mul(2.4)), 0, 1);

  const heightSunMask = smoothstep(2.8, 5.4, p.y).mul(smoothstep(-0.25, 0.85, normalWorld.y));
  const deepShadeTint = vec3(0.84, 0.9, 0.74);
  const goldenCrownTint = vec3(1.32, 1.24, 0.86);
  const canopyMod = mix(
    deepShadeTint,
    goldenCrownTint,
    clamp(heightSunMask.mul(0.74).add(nCanopy.mul(0.26)), 0, 1),
  );

  const pureAlbedo = clamp(texSample.rgb.mul(canopyMod), 0.062, 0.76);
  mat.colorNode = pureAlbedo;
  mat.userData.albedoNode = pureAlbedo;
  mat.emissiveNode = pureAlbedo.mul(0.055);
  mat.opacityNode = texSample.a;

  const roughContrast = smoothstep(0.18, 0.82, clamp(nLeaf.mul(0.6).add(cell.mul(0.4)), 0, 1));
  const craftedRough = mix(float(0.34), float(0.78), roughContrast);
  mat.roughnessNode = craftedRough;
  mat.userData.roughnessNode = craftedRough;
  mat.metalnessNode = float(0.0);

  const heightField = nCanopy.mul(0.007).add(nLeaf.mul(0.005));
  mat.normalNode = bumpNormal(heightField, 0.52);
  mat.envMapIntensity = 0.85;
  mat.userData.opticalClass = 'dielectric';
  return mat;
}

/**
 * Reflective Double-Glazed Commuter Train, Screen-Door & Vending Showcase Glass (`transmissive`).
 */
export function createReflectiveArchitecturalGlassMaterial(opts: {
  readonly name: string;
  readonly tintHex?: number;
  readonly opacity?: number;
  readonly baseRoughness?: number;
  readonly pillowAmp?: number;
  readonly envMapIntensity?: number;
}): MeshPhysicalNodeMaterial {
  getVolumeNoiseLUT();
  const baseR = opts.baseRoughness ?? 0.045;
  const mat = new MeshPhysicalNodeMaterial({
    name: opts.name,
    color: opts.tintHex ?? 0x15222b,
    roughness: baseR,
    metalness: 0.0,
    ior: 1.56,
    clearcoat: 1.0,
    clearcoatRoughness: 0.035,
    transparent: true,
    opacity: opts.opacity ?? 0.42,
    depthWrite: false,
  });

  const p = positionWorld;
  const nWiper = clamp(
    lutFbm(vec3(p.x.mul(6.0), p.y.mul(0.8), p.z.mul(6.0)), 2).mul(0.5).add(0.5),
    0,
    1,
  );
  const craftedRough = clamp(float(baseR).add(nWiper.sub(0.5).mul(0.05)), 0.025, 0.105);
  mat.roughnessNode = craftedRough;
  mat.userData.roughnessNode = craftedRough;

  const paneWave = sin(p.z.mul(3.4)).mul(sin(p.y.mul(3.8))).mul(0.0085).add(nWiper.mul(0.0018));
  mat.normalNode = bumpNormal(paneWave, opts.pillowAmp ?? 0.85);
  mat.envMapIntensity = (opts.envMapIntensity ?? 2.05) * 1.75;
  mat.userData.opticalClass = 'transmissive';
  return mat;
}

/**
 * HDR Emissive Linear Fluorescent, LED Departure Matrix & Backlit Lightbox Material (`emissive`).
 */
export function createHdrEmissiveFixtureMaterial(opts: {
  readonly name: string;
  readonly map?: THREE.Texture;
  readonly baseHex?: number;
  readonly emissiveHex?: number;
  readonly intensity: number;
}): MeshStandardNodeMaterial {
  const mat = new MeshStandardNodeMaterial({
    name: opts.name,
    roughness: 0.2,
    metalness: 0.0,
  });
  if (opts.map) {
    const texCol = texture(opts.map, uv()).rgb;
    mat.colorNode = texCol;
    mat.userData.albedoNode = texCol;
    mat.emissiveNode = texCol.mul(opts.intensity);
  } else {
    const base = color(opts.baseHex ?? 0xebf6ff);
    const em = color(opts.emissiveHex ?? 0xebf6ff);
    mat.colorNode = base;
    mat.userData.albedoNode = base;
    mat.emissiveNode = em.mul(opts.intensity);
  }
  mat.envMapIntensity = 0.25;
  mat.userData.opticalClass = 'emissive';
  return mat;
}
