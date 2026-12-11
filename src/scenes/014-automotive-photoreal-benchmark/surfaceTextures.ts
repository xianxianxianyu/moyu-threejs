import * as THREE from 'three';

export interface PhotorealSurfaceTextureBundle {
  /**
   * 1024x1024 seamless RGBA8 Troweled Architectural Studio Concrete:
   * - R: fine troweled concrete height + millimeter pores + aggregate sand grit
   * - G: recessed expansion-joint grid & faint contraction micro-hairlines
   * - B: warm-cool mineral cement mottling & subtle tire-scuff patina
   * - A: matte-to-satin troweled roughness map (0.38-0.76 — realistic sealed concrete, never mirror plastic)
   */
  readonly studioConcreteTex: THREE.DataTexture;
  /**
   * 1024x1024 seamless RGBA8 Coarse-Aggregate Damp-Patch Highway Asphalt:
   * - R: sharp multi-scale fractured crushed-basalt & stone-chip relief height
   * - G: salt-and-pepper mineral stone flecks + dark bitumen binder contrast
   * - B: organic rainwater damp-puddle mask (0 = dry coarse aggregate, 1 = thin rain-dampened mirror patch)
   * - A: dry-vs-damp micro-roughness variation
   */
  readonly highwayAsphaltTex: THREE.DataTexture;
  /**
   * 1024x1024 seamless RGBA8 Architectural Poured-Concrete Formwork Panel Wall:
   * - R: architectural panel reveal grooves, recessed circular tie-rod cone holes & fine pores (height)
   * - G: tie-rod / panel shadow crevice mask (0 = recessed hole/joint, 1 = concrete panel face)
   * - B: board-cast cement aggregate mottling & subtle vertical pour-lift stratification
   * - A: dry matte architectural concrete roughness variation
   */
  readonly formworkWallTex: THREE.DataTexture;
  readonly bakeMs: number;
  readonly size: number;
}

const TEX_SIZE = 1024;
const MASK = TEX_SIZE - 1;

function hash2(x: number, y: number, seed: number): number {
  let h = (Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(seed, 1274126177)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function makePeriodicGrid(period: number, seed: number): Float32Array {
  const arr = new Float32Array(period * period);
  for (let y = 0; y < period; y++) {
    for (let x = 0; x < period; x++) {
      arr[y * period + x] = hash2(x, y, seed);
    }
  }
  return arr;
}

function samplePeriodic(grid: Float32Array, period: number, u: number, v: number): number {
  const pm = period - 1;
  const fx = u * period;
  const fy = v * period;
  const x0 = Math.floor(fx) & pm;
  const y0 = Math.floor(fy) & pm;
  const x1 = (x0 + 1) & pm;
  const y1 = (y0 + 1) & pm;
  const tx = fx - Math.floor(fx);
  const ty = fy - Math.floor(fy);
  const sx = tx * tx * (3 - 2 * tx);
  const sy = ty * ty * (3 - 2 * ty);
  const r0 = y0 * period;
  const r1 = y1 * period;
  const a = grid[r0 + x0] + (grid[r0 + x1] - grid[r0 + x0]) * sx;
  const b = grid[r1 + x0] + (grid[r1 + x1] - grid[r1 + x0]) * sx;
  return a + (b - a) * sy;
}

function clampByte(v: number): number {
  return v <= 0 ? 0 : v >= 1 ? 255 : Math.round(v * 255);
}

function makeTileTex(data: Uint8Array, name: string): THREE.DataTexture {
  const tex = new THREE.DataTexture(data, TEX_SIZE, TEX_SIZE, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.name = name;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = 16;
  tex.colorSpace = THREE.NoColorSpace;
  tex.needsUpdate = true;
  return tex;
}

let cachedSurfaces: PhotorealSurfaceTextureBundle | null = null;

/**
 * Startup-baked 1024x1024 architectural concrete, formwork wall & coarse-aggregate damp highway asphalt
 * `DataTexture` bundle (zero external files, zero runtime noise loops, full mipmapping + 8x anisotropy).
 */
export function getPhotorealSurfaceTextures(): PhotorealSurfaceTextureBundle {
  if (cachedSurfaces) return cachedSurfaces;
  const t0 = performance.now();

  const g8 = makePeriodicGrid(8, 107);
  const g16 = makePeriodicGrid(16, 211);
  const g32 = makePeriodicGrid(32, 331);
  const g64 = makePeriodicGrid(64, 449);
  const g128 = makePeriodicGrid(128, 577);
  const g256 = makePeriodicGrid(256, 709);
  const gPuddle8 = makePeriodicGrid(8, 919);
  const gPuddle16 = makePeriodicGrid(16, 1031);

  const total = TEX_SIZE * TEX_SIZE;
  const studioData = new Uint8Array(total * 4);
  const asphaltData = new Uint8Array(total * 4);
  const wallData = new Uint8Array(total * 4);
  const invSize = 1 / TEX_SIZE;

  for (let y = 0; y < TEX_SIZE; y++) {
    const v = y * invSize;
    const rowOff = y * TEX_SIZE;

    for (let x = 0; x < TEX_SIZE; x++) {
      const u = x * invSize;
      const idx4 = (rowOff + x) * 4;

      const n8 = samplePeriodic(g8, 8, u, v);
      const n16 = samplePeriodic(g16, 16, u, v);
      const n32 = samplePeriodic(g32, 32, u, v);
      const n64 = samplePeriodic(g64, 64, u, v);
      const n128 = samplePeriodic(g128, 128, u, v);
      const n256 = samplePeriodic(g256, 256, u, v);
      const px1 = hash2(x, y, 1301);
      const px2 = hash2((x + 29) & MASK, (y + 53) & MASK, 1487);

      // -----------------------------------------------------------------------
      // 1. TROWELED ARCHITECTURAL STUDIO CONCRETE (1024x1024, 1 tile = 4.0m)
      // -----------------------------------------------------------------------
      // Crisp expansion joint grid (2x2 slabs per tile -> 2.0m architectural concrete slabs)
      const slabU = (u * 2.0) % 1.0;
      const slabV = (v * 2.0) % 1.0;
      const edgeU = Math.min(slabU, 1.0 - slabU);
      const edgeV = Math.min(slabV, 1.0 - slabV);
      const jointDist = Math.min(edgeU, edgeV);
      // 6mm recessed saw-cut expansion joint + slight chamfer bevel
      const jointMask = jointDist < 0.0045 ? 0.0 : Math.min(1.0, (jointDist - 0.0045) / 0.004);

      // Fine power-troweled mineral pores & sand aggregate (NO contour rings!)
      const poreSeed = n256 * 0.62 + px1 * 0.38;
      const microPore = poreSeed < 0.16 ? (0.16 - poreSeed) / 0.16 : 0.0;
      const aggregateGrit = n128 * 0.42 + n256 * 0.34 + px1 * 0.24;

      // Natural organic mineral cement mottling (warm/cool architectural concrete clouds)
      const mottle = n8 * 0.44 + n16 * 0.32 + n32 * 0.24;
      const concH =
        (0.56 + (aggregateGrit - 0.5) * 0.36 + (n32 - 0.5) * 0.10 - microPore * 0.40) *
          (0.24 + 0.76 * jointMask);
      const concTone =
        (0.50 + (mottle - 0.5) * 0.36 + (n64 - 0.5) * 0.18 + (px1 - 0.5) * 0.16 - microPore * 0.34) *
        (0.32 + 0.68 * jointMask);
      // Satin troweled patches (0.38) vs matte dusty patches (0.78) — crisp micro breakup!
      const concRough =
        0.56 + (n16 - 0.5) * 0.34 + (n64 - 0.5) * 0.20 + microPore * 0.24 + (px2 - 0.5) * 0.08 + (1.0 - jointMask) * 0.32;

      studioData[idx4] = clampByte(concH);
      studioData[idx4 + 1] = clampByte(jointMask);
      studioData[idx4 + 2] = clampByte(concTone);
      studioData[idx4 + 3] = clampByte(concRough);

      // -----------------------------------------------------------------------
      // 2. COARSE-AGGREGATE DAMP-PATCH HIGHWAY ASPHALT (1024x1024, 1 tile = 3.0m)
      // -----------------------------------------------------------------------
      // Sharp angular crushed basalt/granite aggregate chips (high-contrast tactile stone peaks!)
      const ridge128 = 1.0 - Math.abs(n128 * 2.0 - 1.0);
      const ridge256 = 1.0 - Math.abs(n256 * 2.0 - 1.0);
      const stonePeak = Math.pow(ridge128, 1.3) * 0.32 + Math.pow(ridge256, 1.2) * 0.42 + px1 * 0.26;
      const paleQuartz = px1 > 0.76 && n256 > 0.44 ? 1.0 : 0.0;
      const darkBitumenPit = px2 < 0.22 && n128 < 0.50 ? 1.0 : 0.0;

      // Soft organic moisture variation (gradual streaky dampness — ZERO hard binary cow-spot cutouts!)
      const pField =
        samplePeriodic(gPuddle8, 8, u, v * 0.5) * 0.52 +
        samplePeriodic(gPuddle16, 16, u, v) * 0.30 +
        n32 * 0.18;
      const rawDamp = Math.max(0, Math.min(1, (pField - 0.34) / 0.42));
      const dampMask = rawDamp * rawDamp * (3 - 2 * rawDamp);

      const asphH = 0.24 + stonePeak * 0.66 + (n32 - 0.5) * 0.12 + paleQuartz * 0.12 - darkBitumenPit * 0.16;
      const asphSpeckle = 0.40 + (stonePeak - 0.5) * 0.42 + paleQuartz * 0.44 - darkBitumenPit * 0.30 + (n64 - 0.5) * 0.14;
      const asphRough = 0.88 - dampMask * 0.52 + (1.0 - stonePeak) * 0.08 + (px2 - 0.5) * 0.08;

      asphaltData[idx4] = clampByte(asphH);
      asphaltData[idx4 + 1] = clampByte(asphSpeckle);
      asphaltData[idx4 + 2] = clampByte(dampMask);
      asphaltData[idx4 + 3] = clampByte(asphRough);

      // -----------------------------------------------------------------------
      // 3. ARCHITECTURAL POURED-CONCRETE FORMWORK PANEL WALL (1024x1024)
      // -----------------------------------------------------------------------
      // Tadao Ando / GT7 brutalist architectural concrete panels: 2 panels wide x 3 courses tall per tile
      const pCols = 2.0;
      const pRows = 3.0;
      const pu = (u * pCols) % 1.0;
      const pv = (v * pRows) % 1.0;
      const pColIdx = Math.floor(u * pCols);
      const pRowIdx = Math.floor(v * pRows);
      const panelTint = hash2(pColIdx, pRowIdx, 1777);

      // Refined architectural formwork reveal groove between panels
      const pEdgeX = Math.min(pu, 1.0 - pu);
      const pEdgeY = Math.min(pv, 1.0 - pv);
      const pReveal = Math.min(
        pEdgeX < 0.005 ? 0.0 : Math.min(1.0, (pEdgeX - 0.005) / 0.006),
        pEdgeY < 0.008 ? 0.0 : Math.min(1.0, (pEdgeY - 0.008) / 0.009),
      );

      // Subtle architectural tie-rod cone holes (small & refined, never heavy polka-dots!)
      let tieHole = 1.0;
      const holeXs = [0.22, 0.78];
      const holeYs = [0.30, 0.70];
      for (let hi = 0; hi < holeXs.length; hi++) {
        for (let hj = 0; hj < holeYs.length; hj++) {
          const dx = (pu - holeXs[hi]) * 2.0;
          const dy = (pv - holeYs[hj]) * 1.3;
          const d = Math.hypot(dx, dy);
          if (d < 0.017) {
            const rim = Math.max(0, Math.min(1, (d - 0.009) / 0.008));
            tieHole = Math.min(tieHole, 0.48 + rim * 0.52);
          }
        }
      }

      const creviceMask = pReveal * tieHole;
      // Subtle horizontal pour-lift banding + crisp concrete sand pores
      const pourBand = 0.5 + 0.5 * Math.sin(v * Math.PI * 16.0 + n16 * 3.2);
      const wallH =
        (0.58 + (aggregateGrit - 0.5) * 0.34 + (pourBand - 0.5) * 0.08 - microPore * 0.38) *
          (0.18 + 0.82 * creviceMask);
      const wallTone =
        (0.46 + (panelTint - 0.5) * 0.16 + (mottle - 0.5) * 0.28 + (pourBand - 0.5) * 0.08 - microPore * 0.30) *
        (0.28 + 0.72 * creviceMask);
      const wallRough = 0.72 + (n32 - 0.5) * 0.24 + microPore * 0.18 + (1.0 - creviceMask) * 0.22;

      wallData[idx4] = clampByte(wallH);
      wallData[idx4 + 1] = clampByte(creviceMask);
      wallData[idx4 + 2] = clampByte(wallTone);
      wallData[idx4 + 3] = clampByte(wallRough);
    }
  }

  cachedSurfaces = {
    studioConcreteTex: makeTileTex(studioData, 'photoreal014/studio-concrete-1024'),
    highwayAsphaltTex: makeTileTex(asphaltData, 'photoreal014/highway-asphalt-1024'),
    formworkWallTex: makeTileTex(wallData, 'photoreal014/formwork-wall-1024'),
    bakeMs: Math.round(performance.now() - t0),
    size: TEX_SIZE,
  };
  return cachedSurfaces;
}
