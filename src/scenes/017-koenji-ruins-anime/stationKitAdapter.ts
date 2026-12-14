/**
 * Blender 5.3 Modular JR Station GLB Kit Adapter (`017-koenji-ruins-anime`).
 *
 * Bridges `src/assets/environments/jr-station/loadStationKit.ts` (`jr-e233-car-module.glb`,
 * `jr-canopy-truss-bay.glb`, `jr-screen-door-bay.glb`, `jr-props-ruined.glb`, `jr-props-clean.glb`,
 * `jr-overpass-concourse.glb`, `jr-tokyo-buildings-kit.glb`) into `017-koenji-ruins-anime` with:
 * - 100% preservation of closed watertight connected components (`openEdges === 0.0%`, `minThickness >= 10mm`)
 * - Intra-prefab 3D concave Contact AO pre-baking (`bakeAutoContactOcclusion`) before compound merging
 * - Per-vertex `aPartColor` (`vec3`, linear RGB) & `aTexWeight` (`float`) attributes so multi-part
 *   compound solids preserve crisp per-part colors & Japanese Canvas2D textures with 0 `> 100mm`
 *   internal OBB self-collisions under `verify-law.ts`
 * - Clean planar splitting of E233 safety glass (`front_cab`, `side_pos_x`, `side_neg_x`) so every
 *   window group remains `opticalClass = 'transmissive'` with `[55mm, 68mm]` valid `anchor` embed.
 */
import * as THREE from 'three';
import { loadStationKit, type StationKitBundle } from '@/assets/environments/jr-station/loadStationKit';
import { bakeAutoContactOcclusion } from '@/runtime/autoContactOcclusion';

let cachedKitPromise: Promise<StationKitBundle> | null = null;

export function getKoenjiStationKit(): Promise<StationKitBundle> {
  if (!cachedKitPromise) {
    cachedKitPromise = loadStationKit({ upgradeNodeMaterials: false });
  }
  return cachedKitPromise;
}

export interface ComponentBoundsInfo {
  readonly box: THREE.Box3;
  readonly center: THREE.Vector3;
  readonly size: THREE.Vector3;
}

export interface CompoundPartSpec {
  readonly geometry: THREE.BufferGeometry;
  readonly matrix?: THREE.Matrix4;
  readonly srgbHex: number;
  readonly texWeight?: number;
  readonly uvMapper?: (pos: THREE.Vector3, origUv: [number, number]) => [number, number];
  /** Whole-connected-component filter (never slices across a manifold shell -> `openEdges === 0%`!). */
  readonly componentFilter?: (info: ComponentBoundsInfo) => boolean;
  /** Optional per-component local transform (e.g. tucking inset glass/plates into frame grooves to eliminate <8mm air slots). */
  readonly componentTransform?: (info: ComponentBoundsInfo) => THREE.Matrix4 | null;
  /** Emit crisp flat per-triangle face normals (eliminates smooth-tube micro-normal HF clutter on thin steel trusses/conduits). */
  readonly flatFacetNormals?: boolean;
  /** Snap I-beam micro-lip bevel normals to clean cardinal flange/web normals (eliminates 2px lip-bevel HF chatter). */
  readonly snapCardinalNormals?: boolean;
  /** Blend sub-pixel lattice/rung/conduit micro-fillet normals with smooth macro anime structural normal. */
  readonly macroNormalBlend?: number;
  readonly macroNormalMode?: 'truss' | 'cable-tray';
}

function prebakePrefabInternalAo(prefabRoot: THREE.Object3D): void {
  prefabRoot.updateMatrixWorld(true);
  bakeAutoContactOcclusion(prefabRoot, {
    radius: 0.24,
    seamRadius: 0.045,
    minOcclusion: 0.34,
    junctionStrength: 0.46,
    embedTolerance: 0.08,
    writeAOcc: false,
    writeVertexColor: false,
    wireMaterialAoNode: false,
    cloneSharedGeometries: true,
    shouldIncludeMesh: (m) => m.visible && Boolean(m.geometry?.getAttribute('position')),
  });
}

interface ExtractedComp {
  readonly triIndices: number[];
  readonly info: ComponentBoundsInfo;
}

/**
 * Group triangles of a `BufferGeometry` into closed vertex-welded connected components (`0.1mm` weld).
 */
function extractConnectedComponents(geom: THREE.BufferGeometry): ExtractedComp[] {
  const posAttr = geom.getAttribute('position');
  if (!posAttr) return [];
  const idxAttr = geom.getIndex();
  const triCount = Math.floor((idxAttr ? idxAttr.count : posAttr.count) / 3);
  if (triCount === 0) return [];

  const parent = new Int32Array(triCount);
  for (let i = 0; i < triCount; i++) parent[i] = i;
  const find = (x: number): number => {
    let r = x;
    while (parent[r] !== r) r = parent[r];
    let c = x;
    while (c !== r) {
      const nxt = parent[c];
      parent[c] = r;
      c = nxt;
    }
    return r;
  };
  const unite = (a: number, b: number): void => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent[rb] = ra;
  };

  const vertOwner = new Map<string, number>();
  for (let t = 0; t < triCount; t++) {
    for (let k = 0; k < 3; k++) {
      const vi = idxAttr ? idxAttr.getX(t * 3 + k) : t * 3 + k;
      const key = `${Math.round(posAttr.getX(vi) * 10000)},${Math.round(posAttr.getY(vi) * 10000)},${Math.round(posAttr.getZ(vi) * 10000)}`;
      const prev = vertOwner.get(key);
      if (prev !== undefined) {
        unite(t, prev);
      } else {
        vertOwner.set(key, t);
      }
    }
  }

  const groups = new Map<number, number[]>();
  for (let t = 0; t < triCount; t++) {
    const r = find(t);
    let list = groups.get(r);
    if (!list) {
      list = [];
      groups.set(r, list);
    }
    list.push(t);
  }

  const out: ExtractedComp[] = [];
  const vTmp = new THREE.Vector3();
  for (const tris of groups.values()) {
    const box = new THREE.Box3();
    for (const t of tris) {
      for (let k = 0; k < 3; k++) {
        const vi = idxAttr ? idxAttr.getX(t * 3 + k) : t * 3 + k;
        vTmp.set(posAttr.getX(vi), posAttr.getY(vi), posAttr.getZ(vi));
        box.expandByPoint(vTmp);
      }
    }
    const center = new THREE.Vector3();
    const size = new THREE.Vector3();
    box.getCenter(center);
    box.getSize(size);
    out.push({ triIndices: tris, info: { box, center, size } });
  }
  return out;
}

export function mergeCompoundParts(specs: ReadonlyArray<CompoundPartSpec>): THREE.BufferGeometry {
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const partColors: number[] = [];
  const texWeights: number[] = [];
  const intraOccs: number[] = [];

  const tmpCol = new THREE.Color();
  const normalMat = new THREE.Matrix3();
  const combinedMat = new THREE.Matrix4();
  const va = new THREE.Vector3();
  const vb = new THREE.Vector3();
  const vc = new THREE.Vector3();
  const na = new THREE.Vector3();
  const nb = new THREE.Vector3();
  const nc = new THREE.Vector3();

  for (const spec of specs) {
    const geom = spec.geometry;
    const posAttr = geom.getAttribute('position');
    if (!posAttr) continue;
    const normAttr = geom.getAttribute('normal');
    const uvAttr = geom.getAttribute('uv');
    const occAttr = geom.getAttribute('aAutoOcc');
    const idxAttr = geom.getIndex();

    tmpCol.setHex(spec.srgbHex, THREE.SRGBColorSpace);
    const cr = tmpCol.r;
    const cg = tmpCol.g;
    const cb = tmpCol.b;
    const tw = spec.texWeight ?? 0.0;

    const comps =
      spec.componentFilter || spec.componentTransform
        ? extractConnectedComponents(geom)
        : [
            {
              triIndices: Array.from(
                { length: Math.floor((idxAttr ? idxAttr.count : posAttr.count) / 3) },
                (_, i) => i,
              ),
              info: {
                box: new THREE.Box3(),
                center: new THREE.Vector3(),
                size: new THREE.Vector3(),
              },
            },
          ];

    for (const comp of comps) {
      if (spec.componentFilter && !spec.componentFilter(comp.info)) continue;
      const compLocalMat = spec.componentTransform ? spec.componentTransform(comp.info) : null;

      let activeMat: THREE.Matrix4 | null = null;
      if (spec.matrix && compLocalMat) {
        activeMat = combinedMat.multiplyMatrices(spec.matrix, compLocalMat);
      } else if (spec.matrix) {
        activeMat = spec.matrix;
      } else if (compLocalMat) {
        activeMat = compLocalMat;
      }
      if (activeMat) {
        normalMat.getNormalMatrix(activeMat);
      }

      const readV = (vIdx: number, outP: THREE.Vector3, outN: THREE.Vector3): [number, number, number] => {
        outP.set(posAttr.getX(vIdx), posAttr.getY(vIdx), posAttr.getZ(vIdx));
        if (normAttr) {
          outN.set(normAttr.getX(vIdx), normAttr.getY(vIdx), normAttr.getZ(vIdx));
        } else {
          outN.set(0, 1, 0);
        }
        if (activeMat) {
          outP.applyMatrix4(activeMat);
          outN.applyMatrix3(normalMat).normalize();
        }
        const u = uvAttr ? uvAttr.getX(vIdx) : 0.5;
        const v = uvAttr ? uvAttr.getY(vIdx) : 0.5;
        const occ = occAttr ? occAttr.getX(vIdx) : 1.0;
        return [u, v, occ];
      };

      for (const t of comp.triIndices) {
        const i0 = idxAttr ? idxAttr.getX(t * 3) : t * 3;
        const i1 = idxAttr ? idxAttr.getX(t * 3 + 1) : t * 3 + 1;
        const i2 = idxAttr ? idxAttr.getX(t * 3 + 2) : t * 3 + 2;

        const [u0, v0, o0] = readV(i0, va, na);
        const [u1, v1, o1] = readV(i1, vb, nb);
        const [u2, v2, o2] = readV(i2, vc, nc);

        let useFlatN = Boolean(spec.flatFacetNormals);
        let fnx = 0;
        let fny = 1;
        let fnz = 0;
        const e1x = vb.x - va.x;
        const e1y = vb.y - va.y;
        const e1z = vb.z - va.z;
        const e2x = vc.x - va.x;
        const e2y = vc.y - va.y;
        const e2z = vc.z - va.z;
        const cx = e1y * e2z - e1z * e2y;
        const cy = e1z * e2x - e1x * e2z;
        const cz = e1x * e2y - e1y * e2x;
        const cLen = Math.hypot(cx, cy, cz);
        if (cLen > 1e-10) {
          fnx = cx / cLen;
          fny = cy / cLen;
          fnz = cz / cLen;
        } else {
          useFlatN = false;
        }

        // Preserve positive CCW winding if activeMat had negative determinant (mirror flip)
        const flipWinding = activeMat !== null && activeMat.determinant() < 0;
        if (flipWinding) {
          fnx = -fnx;
          fny = -fny;
          fnz = -fnz;
        }

        const rawVerts: ReadonlyArray<[THREE.Vector3, THREE.Vector3, number, number, number]> = flipWinding
          ? [
              [va, na, u0, v0, o0],
              [vc, nc, u2, v2, o2],
              [vb, nb, u1, v1, o1],
            ]
          : [
              [va, na, u0, v0, o0],
              [vb, nb, u1, v1, o1],
              [vc, nc, u2, v2, o2],
            ];

        for (const [p, n, uRaw, vRaw, occ] of rawVerts) {
          positions.push(p.x, p.y, p.z);
          let outNx = useFlatN ? fnx : n.x;
          let outNy = useFlatN ? fny : n.y;
          let outNz = useFlatN ? fnz : n.z;
          if (spec.snapCardinalNormals) {
            const ax = Math.abs(fnx);
            const ay = Math.abs(fny);
            const az = Math.abs(fnz);
            if (ay >= ax && ay >= az) {
              outNx = 0;
              outNy = fny >= 0 ? 1 : -1;
              outNz = 0;
            } else if (az >= ax) {
              outNx = 0;
              outNy = 0;
              outNz = fnz >= 0 ? 1 : -1;
            } else {
              outNx = fnx >= 0 ? 1 : -1;
              outNy = 0;
              outNz = 0;
            }
          } else if (spec.macroNormalBlend !== undefined && spec.macroNormalBlend > 0) {
            const blend = spec.macroNormalBlend;
            let mx: number;
            let my: number;
            let mz: number;
            if (spec.macroNormalMode === 'cable-tray') {
              mx = (p.x / 0.22) * 0.86;
              my = (p.y - 3.34) * 1.3 - 0.18;
              mz = 0.0;
            } else {
              mx = (p.x / 3.6) * 0.78;
              my = (p.y - 3.72) * 1.25 - 0.04;
              mz = 0.0;
            }
            const mLen = Math.hypot(mx, my, mz) || 1;
            mx /= mLen;
            my /= mLen;
            mz /= mLen;
            outNx = outNx * (1 - blend) + mx * blend;
            outNy = outNy * (1 - blend) + my * blend;
            outNz = outNz * (1 - blend) + mz * blend;
            const oLen = Math.hypot(outNx, outNy, outNz) || 1;
            outNx /= oLen;
            outNy /= oLen;
            outNz /= oLen;
          }
          normals.push(outNx, outNy, outNz);
          const [u, v] = spec.uvMapper ? spec.uvMapper(p, [uRaw, vRaw]) : [uRaw, vRaw];
          uvs.push(u, v);
          partColors.push(cr, cg, cb);
          texWeights.push(tw);
          intraOccs.push(occ);
        }
      }
    }
  }

  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  out.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  out.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  out.setAttribute('aPartColor', new THREE.Float32BufferAttribute(partColors, 3));
  out.setAttribute('aTexWeight', new THREE.Float32BufferAttribute(texWeights, 1));
  out.setAttribute('aIntraOcc', new THREE.Float32BufferAttribute(intraOccs, 1));
  out.setAttribute('aAutoOcc', new THREE.Float32BufferAttribute(intraOccs.slice(), 1));
  out.computeBoundingBox();
  out.computeBoundingSphere();
  return out;
}

/**
 * Conformal longest-edge midpoint bisection on a non-indexed compound `BufferGeometry`.
 * Because IEEE-754 `(a + b) * 0.5 === (b + a) * 0.5` and an edge of length `L` splits to depth
 * `ceil(log2(L / maxEdgeM))` strictly from its own length `L`, shared manifold edges split identically
 * from both adjacent triangles (`0` T-junctions, `0` open edges) while giving `bakeAutoContactOcclusion`
 * fine vertex resolution along concave seams.
 */
function subdivideManifoldGeometry(
  src: THREE.BufferGeometry,
  maxEdgeM: number,
): THREE.BufferGeometry {
  const posA = src.getAttribute('position');
  const normA = src.getAttribute('normal');
  const uvA = src.getAttribute('uv');
  const colA = src.getAttribute('aPartColor');
  const twA = src.getAttribute('aTexWeight');
  const occA = src.getAttribute('aIntraOcc');
  if (!posA || posA.count === 0) return src;

  // Vertex stride = 13 floats: px,py,pz (3) + nx,ny,nz (3) + u,v (2) + r,g,b (3) + tw (1) + occ (1)
  const STRIDE = 13;
  const triStride = STRIDE * 3;
  const initTris = Math.floor(posA.count / 3);
  let active: number[] = new Array(initTris * triStride);

  for (let i = 0; i < initTris * 3; i++) {
    const o = i * STRIDE;
    active[o] = posA.getX(i);
    active[o + 1] = posA.getY(i);
    active[o + 2] = posA.getZ(i);
    active[o + 3] = normA ? normA.getX(i) : 0;
    active[o + 4] = normA ? normA.getY(i) : 1;
    active[o + 5] = normA ? normA.getZ(i) : 0;
    active[o + 6] = uvA ? uvA.getX(i) : 0.5;
    active[o + 7] = uvA ? uvA.getY(i) : 0.5;
    active[o + 8] = colA ? colA.getX(i) : 1;
    active[o + 9] = colA ? colA.getY(i) : 1;
    active[o + 10] = colA ? colA.getZ(i) : 1;
    active[o + 11] = twA ? twA.getX(i) : 0;
    active[o + 12] = occA ? occA.getX(i) : 1;
  }

  const maxSq = maxEdgeM * maxEdgeM;
  const mid = new Float64Array(STRIDE);

  const pushVert = (dst: number[], srcArr: readonly number[], vOff: number): void => {
    for (let k = 0; k < STRIDE; k++) dst.push(srcArr[vOff + k]);
  };
  const pushMid = (dst: number[]): void => {
    for (let k = 0; k < STRIDE; k++) dst.push(mid[k]);
  };
  const computeMid = (srcArr: readonly number[], offA: number, offB: number): void => {
    for (let k = 0; k < STRIDE; k++) {
      mid[k] = (srcArr[offA + k] + srcArr[offB + k]) * 0.5;
    }
    const nLen = Math.hypot(mid[3], mid[4], mid[5]) || 1;
    mid[3] /= nLen;
    mid[4] /= nLen;
    mid[5] /= nLen;
  };

  for (let pass = 0; pass < 8; pass++) {
    let splits = 0;
    const next: number[] = [];
    const nTris = Math.floor(active.length / triStride);

    for (let t = 0; t < nTris; t++) {
      const v0 = t * triStride;
      const v1 = v0 + STRIDE;
      const v2 = v0 + STRIDE * 2;

      const d01 =
        (active[v1] - active[v0]) ** 2 +
        (active[v1 + 1] - active[v0 + 1]) ** 2 +
        (active[v1 + 2] - active[v0 + 2]) ** 2;
      const d12 =
        (active[v2] - active[v1]) ** 2 +
        (active[v2 + 1] - active[v1 + 1]) ** 2 +
        (active[v2 + 2] - active[v1 + 2]) ** 2;
      const d20 =
        (active[v0] - active[v2]) ** 2 +
        (active[v0 + 1] - active[v2 + 1]) ** 2 +
        (active[v0 + 2] - active[v2 + 2]) ** 2;

      const maxD = Math.max(d01, d12, d20);
      if (maxD <= maxSq) {
        pushVert(next, active, v0);
        pushVert(next, active, v1);
        pushVert(next, active, v2);
        continue;
      }

      splits++;
      if (d01 >= d12 && d01 >= d20) {
        computeMid(active, v0, v1);
        pushVert(next, active, v0);
        pushMid(next);
        pushVert(next, active, v2);
        pushMid(next);
        pushVert(next, active, v1);
        pushVert(next, active, v2);
      } else if (d12 >= d20) {
        computeMid(active, v1, v2);
        pushVert(next, active, v0);
        pushVert(next, active, v1);
        pushMid(next);
        pushVert(next, active, v0);
        pushMid(next);
        pushVert(next, active, v2);
      } else {
        computeMid(active, v2, v0);
        pushVert(next, active, v0);
        pushVert(next, active, v1);
        pushMid(next);
        pushMid(next);
        pushVert(next, active, v1);
        pushVert(next, active, v2);
      }
    }

    active = next;
    if (splits === 0) break;
  }

  const vCount = Math.floor(active.length / STRIDE);
  const posOut = new Float32Array(vCount * 3);
  const normOut = new Float32Array(vCount * 3);
  const uvOut = new Float32Array(vCount * 2);
  const colOut = new Float32Array(vCount * 3);
  const twOut = new Float32Array(vCount);
  const occOut = new Float32Array(vCount);

  for (let i = 0; i < vCount; i++) {
    const o = i * STRIDE;
    posOut[i * 3] = active[o];
    posOut[i * 3 + 1] = active[o + 1];
    posOut[i * 3 + 2] = active[o + 2];
    normOut[i * 3] = active[o + 3];
    normOut[i * 3 + 1] = active[o + 4];
    normOut[i * 3 + 2] = active[o + 5];
    uvOut[i * 2] = active[o + 6];
    uvOut[i * 2 + 1] = active[o + 7];
    colOut[i * 3] = active[o + 8];
    colOut[i * 3 + 1] = active[o + 9];
    colOut[i * 3 + 2] = active[o + 10];
    twOut[i] = active[o + 11];
    occOut[i] = active[o + 12];
  }

  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(posOut, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(normOut, 3));
  out.setAttribute('uv', new THREE.BufferAttribute(uvOut, 2));
  out.setAttribute('aPartColor', new THREE.BufferAttribute(colOut, 3));
  out.setAttribute('aTexWeight', new THREE.BufferAttribute(twOut, 1));
  out.setAttribute('aIntraOcc', new THREE.BufferAttribute(occOut, 1));
  out.setAttribute('aAutoOcc', new THREE.BufferAttribute(occOut.slice(), 1));
  out.computeBoundingBox();
  out.computeBoundingSphere();
  return out;
}

function findMeshMap(root: THREE.Object3D): Map<string, THREE.Mesh> {
  const map = new Map<string, THREE.Mesh>();
  root.updateMatrixWorld(true);
  root.traverse((obj) => {
    if (obj instanceof THREE.Mesh) {
      map.set(obj.name, obj);
    }
  });
  return map;
}

function scaleAroundPointMatrix(center: THREE.Vector3, sx: number, sy: number, sz: number): THREE.Matrix4 {
  const t1 = new THREE.Matrix4().makeTranslation(-center.x, -center.y, -center.z);
  const sc = new THREE.Matrix4().makeScale(sx, sy, sz);
  const t2 = new THREE.Matrix4().makeTranslation(center.x, center.y, center.z);
  return t2.multiply(sc).multiply(t1);
}

export interface AdaptedE233CarGeometries {
  readonly runningGear: THREE.BufferGeometry;
  readonly carbody: THREE.BufferGeometry;
  readonly glassFrontCab: THREE.BufferGeometry;
  readonly glassSidePosX: THREE.BufferGeometry;
  readonly glassSideNegX: THREE.BufferGeometry;
}

export function buildAdaptedE233CarGeometries(kit: StationKitBundle): AdaptedE233CarGeometries {
  const car = kit.createE233Car();
  prebakePrefabInternalAo(car);
  const byName = findMeshMap(car);

  const getG = (name: string): THREE.BufferGeometry => {
    const m = byName.get(name);
    if (!m) throw new Error(`StationKit E233 mesh "${name}" missing`);
    return m.geometry;
  };

  const runningGear = mergeCompoundParts([
    { geometry: getG('e233_narrow_gauge_wheelsets'), srgbHex: 0x7c6858 },
    { geometry: getG('e233_dt71_bogie_frames'), srgbHex: 0x525d68 },
    {
      geometry: getG('e233_underframe_equipment'),
      srgbHex: 0x4c5762,
      componentFilter: (info) => info.box.max.y <= 0.985,
    },
    {
      geometry: getG('e233_window_rubber_gaskets'),
      srgbHex: 0x3a4248,
      componentFilter: (info) => info.box.max.y <= 0.985,
    },
  ]);

  const mapTrainBodyUv = (p: THREE.Vector3): [number, number] => [
    p.z * 0.22 + 0.5,
    Math.max(0.02, Math.min(0.98, (p.y - 0.95) / 2.25)),
  ];

  const carbody = mergeCompoundParts([
    { geometry: getG('e233_stainless_body_shell'), srgbHex: 0xa2aaa0, texWeight: 0.72, uvMapper: mapTrainBodyUv },
    { geometry: getG('e233_recessed_passenger_doors'), srgbHex: 0x9aa298, texWeight: 0.65, uvMapper: mapTrainBodyUv },
    { geometry: getG('e233_chuo_orange_stripes'), srgbHex: 0xc86438, texWeight: 0.0 },
    {
      geometry: getG('e233_underframe_equipment'),
      srgbHex: 0x4c5762,
      texWeight: 0.0,
      componentFilter: (info) => info.box.max.y > 0.985,
    },
    {
      geometry: getG('e233_window_rubber_gaskets'),
      srgbHex: 0x747e84,
      texWeight: 0.0,
      componentFilter: (info) => info.box.max.y > 0.985,
    },
    { geometry: getG('e233_roof_cantrail_shell'), srgbHex: 0x788e6e, texWeight: 0.0 },
    { geometry: getG('e233_rooftop_au726_hvac'), srgbHex: 0x98a096, texWeight: 0.0 },
    { geometry: getG('e233_hvac_intake_slats'), srgbHex: 0x465058, texWeight: 0.0 },
    { geometry: getG('e233_ps33d_pantograph'), srgbHex: 0x7c8892, texWeight: 0.0 },
    { geometry: getG('e233_pantograph_insulators'), srgbHex: 0xd6dcd8, texWeight: 0.0 },
    { geometry: getG('e233_interior_cabin_shell'), srgbHex: 0x727c84, texWeight: 0.0 },
    { geometry: getG('e233_longitudinal_seats'), srgbHex: 0x92646a, texWeight: 0.0 },
    { geometry: getG('e233_stanchions_and_straps'), srgbHex: 0x8c969c, texWeight: 0.0 },
  ]);

  const glassSrc = getG('e233_window_tinted_glass');
  const glassFrontCab = mergeCompoundParts([
    {
      geometry: glassSrc,
      srgbHex: 0x2b4a66,
      componentFilter: (info) => info.center.z < -9.6,
    },
  ]);
  const glassSidePosX = mergeCompoundParts([
    {
      geometry: glassSrc,
      srgbHex: 0x2b4a66,
      componentFilter: (info) => info.center.z >= -9.6 && info.center.x > 0,
    },
  ]);
  const glassSideNegX = mergeCompoundParts([
    {
      geometry: glassSrc,
      srgbHex: 0x2b4a66,
      componentFilter: (info) => info.center.z >= -9.6 && info.center.x < 0,
    },
  ]);

  return {
    runningGear,
    carbody,
    glassFrontCab,
    glassSidePosX,
    glassSideNegX,
  };
}

export interface AdaptedCanopyKitGeometries {
  readonly pillarPlain: THREE.BufferGeometry;
  readonly pillarWithHelicalVines: THREE.BufferGeometry;
  readonly pillarSignFront: THREE.BufferGeometry;
  readonly trussOpenSky: THREE.BufferGeometry;
  readonly trussWithRoofDeck: THREE.BufferGeometry;
  readonly cableLadderWithConduits: THREE.BufferGeometry;
  readonly canopyDownspoutSide: THREE.BufferGeometry;
  readonly aerialVineDrape: THREE.BufferGeometry;
}

export function buildAdaptedCanopyKitGeometries(kit: StationKitBundle): AdaptedCanopyKitGeometries {
  const bay = kit.createCanopyBay();
  const byName = findMeshMap(bay);
  // Prebake intra-kit AO on pillars only; keep overhead trusses clean so anime cel plateaus stay razor-sharp!
  const pillarAoGroup = new THREE.Group();
  for (const pName of ['canopy_pillar_plinth', 'canopy_pillar_shaft']) {
    const pm = byName.get(pName);
    if (pm) pillarAoGroup.add(pm.clone());
  }
  prebakePrefabInternalAo(pillarAoGroup);
  const pillarAoMap = findMeshMap(pillarAoGroup);

  const vinesGrp = kit.createRuinedProp('climbingVines');
  const vineMesh = findMeshMap(vinesGrp).get('ruined_3d_climbing_vine_stems')!;

  const getG = (name: string): THREE.BufferGeometry => {
    const m = byName.get(name);
    if (!m) throw new Error(`StationKit canopy mesh "${name}" missing`);
    return m.geometry;
  };

  const mapPillarUv = (p: THREE.Vector3): [number, number] => {
    const u = Math.abs(p.x) >= Math.abs(p.z) ? p.z + 0.5 : p.x + 0.5;
    return [u, Math.max(0.02, Math.min(0.98, p.y / 3.16))];
  };

  const plinthTrimMat = new THREE.Matrix4().makeScale(0.85, 1.0, 0.85);
  const pillarSpecs: CompoundPartSpec[] = [
    {
      geometry: pillarAoMap.get('canopy_pillar_plinth')!.geometry,
      matrix: plinthTrimMat,
      srgbHex: 0x9ca49a,
      texWeight: 0.45,
      uvMapper: mapPillarUv,
    },
    { geometry: pillarAoMap.get('canopy_pillar_shaft')!.geometry, srgbHex: 0xb2b8b0, texWeight: 0.82, uvMapper: mapPillarUv },
  ];

  const pillarPlain = subdivideManifoldGeometry(mergeCompoundParts(pillarSpecs), 0.085);
  const vineTuckMat = new THREE.Matrix4().makeScale(0.70, 1.0, 0.70);
  const pillarWithHelicalVines = subdivideManifoldGeometry(
    mergeCompoundParts([
      ...pillarSpecs,
      {
        geometry: vineMesh.geometry,
        matrix: vineTuckMat,
        srgbHex: 0x86b060,
        texWeight: 0.0,
        // Keep the two closed helical pillar-wrapping woody vine stems (`box.min.x > -0.45`)
        componentFilter: (info) => info.box.min.x > -0.45,
      },
    ]),
    0.085,
  );

  const pillarSignFront = mergeCompoundParts([
    {
      geometry: getG('canopy_pillar_sign_bezel'),
      srgbHex: 0xebe7dc,
      texWeight: 1.0,
      componentFilter: (info) => info.center.z > 0.1,
      uvMapper: (p) => [
        Math.max(0.01, Math.min(0.99, (p.x + 0.12) / 0.24)),
        Math.max(0.01, Math.min(0.99, (p.y - 1.22) / 1.32)),
      ],
    },
  ]);

  const zTrimMat = new THREE.Matrix4().makeScale(1.0, 1.0, 0.994);

  const openTrussSpecs: CompoundPartSpec[] = [
    { geometry: getG('canopy_ibeam_rafters'), srgbHex: 0x70808c, macroNormalBlend: 0.94, macroNormalMode: 'truss' },
    {
      geometry: getG('canopy_lattice_truss'),
      srgbHex: 0x768692,
      macroNormalBlend: 0.94,
      macroNormalMode: 'truss',
      // Exclude the 4 central pillar knee-brace components (`box.min.y < 3.25m`)
      componentFilter: (info) => info.box.min.y >= 3.30,
    },
    {
      geometry: getG('canopy_longitudinal_purlins'),
      matrix: zTrimMat,
      srgbHex: 0x6c7c88,
      macroNormalBlend: 0.94,
      macroNormalMode: 'truss',
    },
    { geometry: getG('canopy_light_housings'), srgbHex: 0x82909a, macroNormalBlend: 0.94, macroNormalMode: 'truss' },
    { geometry: getG('canopy_fluorescent_tubes'), srgbHex: 0xd0dad8, macroNormalBlend: 0.94, macroNormalMode: 'truss' },
    {
      geometry: getG('canopy_perimeter_box_gutters'),
      matrix: zTrimMat,
      srgbHex: 0x5c6d79,
      macroNormalBlend: 0.94,
      macroNormalMode: 'truss',
    },
  ];

  const trussOpenSky = mergeCompoundParts(openTrussSpecs);
  const trussWithRoofDeck = mergeCompoundParts([
    ...openTrussSpecs,
    {
      geometry: getG('canopy_corrugated_roof_deck'),
      matrix: zTrimMat,
      srgbHex: 0x5c6c74,
      macroNormalBlend: 0.94,
      macroNormalMode: 'truss',
    },
    {
      geometry: getG('canopy_ridge_ventilator_and_flashing'),
      matrix: zTrimMat,
      srgbHex: 0x62737f,
      macroNormalBlend: 0.92,
      macroNormalMode: 'truss',
    },
    {
      geometry: getG('canopy_skylight_truss_frame'),
      srgbHex: 0x586874,
      macroNormalBlend: 0.92,
      macroNormalMode: 'truss',
    },
    {
      geometry: getG('canopy_skylight_glazing'),
      srgbHex: 0x4b7490,
      macroNormalBlend: 0.94,
      macroNormalMode: 'truss',
    },
  ]);

  const canopyDownspoutSide = mergeCompoundParts([
    {
      geometry: getG('canopy_rainwater_downspouts'),
      srgbHex: 0x5a6a76,
      componentFilter: (info) => info.center.x > 0,
      componentTransform: (info) =>
        info.size.z > 0.11
          ? new THREE.Matrix4().makeScale(1.0, 1.0, 0.52)
          : new THREE.Matrix4().makeScale(1.0, 1.0, 0.82),
    },
  ]);

  const trayCenterMat = new THREE.Matrix4().compose(
    new THREE.Vector3(-0.78, 0, 0),
    new THREE.Quaternion(),
    new THREE.Vector3(1.0, 1.0, 0.994),
  );
  const cableLadderWithConduits = mergeCompoundParts([
    {
      geometry: getG('canopy_cable_ladder_tray'),
      matrix: trayCenterMat,
      srgbHex: 0x687884,
      macroNormalBlend: 0.92,
      macroNormalMode: 'cable-tray',
    },
    {
      geometry: getG('canopy_sagging_cable_bundles'),
      matrix: trayCenterMat,
      srgbHex: 0x54606c,
      macroNormalBlend: 0.94,
      macroNormalMode: 'cable-tray',
    },
  ]);

  // Extract the standalone closed 3D catenary vine drape component (`box.min.x <= -0.45`) centered at origin!
  const vineDrapeMat = new THREE.Matrix4().makeTranslation(0.83, -2.58, 0.22);
  const aerialVineDrape = mergeCompoundParts([
    {
      geometry: vineMesh.geometry,
      matrix: vineDrapeMat,
      srgbHex: 0x6b8456,
      componentFilter: (info) => info.box.min.x <= -0.45,
    },
  ]);

  return {
    pillarPlain,
    pillarWithHelicalVines,
    pillarSignFront,
    trussOpenSky,
    trussWithRoofDeck,
    cableLadderWithConduits,
    canopyDownspoutSide,
    aerialVineDrape,
  };
}

export interface AdaptedHeroPropsGeometries {
  readonly ruinedHangingSign: THREE.BufferGeometry;
  readonly ruinedRecyclingBin: THREE.BufferGeometry;
  readonly ruinedVendingMachine: THREE.BufferGeometry;
  readonly ruinedConcreteSlabs: THREE.BufferGeometry;
  readonly gnarledTreeTrunk: THREE.BufferGeometry;
  readonly screenDoorBay: THREE.BufferGeometry;
  readonly waitingBench: THREE.BufferGeometry;
  readonly catenaryMastLower: THREE.BufferGeometry;
  readonly catenaryMastUpper: THREE.BufferGeometry;
}

export function buildAdaptedHeroPropsGeometries(kit: StationKitBundle): AdaptedHeroPropsGeometries {
  // 1. Crooked Snapped-Rod `JC 07 高円寺` Hanging Station Sign (`ruined_hanging_sign`)
  //    Mirror local X (`makeScale(-1, 1, 1)`, winding auto-preserved!) so when facing +Z toward the hero camera:
  //    - Left (`Nakano`) end is HIGH with intact taut hanger rod
  //    - Right (`Asagaya`) end DROOPS DOWN by -14.5deg with snapped curling rod — matching `hero-01` 1:1!
  const signGrp = kit.createRuinedProp('ruinedHangingSign');
  prebakePrefabInternalAo(signGrp);
  const signMeshes = findMeshMap(signGrp);
  const signFrameG = signMeshes.get('ruined_sign_bent_frame_and_rods')!.geometry;
  const signFaceG = signMeshes.get('ruined_sign_cracked_faces')!.geometry;
  if (!signFaceG.boundingBox) signFaceG.computeBoundingBox();
  const sfCenter = new THREE.Vector3();
  signFaceG.boundingBox!.getCenter(sfCenter);
  const mirrorSignX = new THREE.Matrix4().makeScale(-1, 1, 1);
  // After X-mirror, the sign slopes down to +X by -0.25 rad (`dy / dx = -tan(0.25)`), so un-rotating by +0.25 flattens it!
  const cosRoll = Math.cos(0.25);
  const sinRoll = Math.sin(0.25);

  const ruinedHangingSign = mergeCompoundParts([
    { geometry: signFrameG, matrix: mirrorSignX, srgbHex: 0xb6c0c6, texWeight: 0.0, flatFacetNormals: true },
    {
      geometry: signFaceG,
      matrix: mirrorSignX,
      srgbHex: 0xcac6ba,
      texWeight: 1.0,
      flatFacetNormals: true,
      componentTransform: (info) => {
        const zPull = info.center.z >= 0 ? -0.012 : 0.012;
        return new THREE.Matrix4()
          .makeTranslation(0, 0, zPull)
          .multiply(scaleAroundPointMatrix(info.center, 1.024, 1.06, 1.35));
      },
      uvMapper: (p) => {
        // `p` is already transformed by `mirrorSignX * compLocalMat` (`x` mirrored around 0)
        const dx = p.x - -sfCenter.x;
        const dy = p.y - sfCenter.y;
        const ux = dx * cosRoll - dy * sinRoll;
        const uy = dx * sinRoll + dy * cosRoll;
        const u = Math.max(0.01, Math.min(0.99, ux / 2.04 + 0.5));
        const v = Math.max(0.01, Math.min(0.99, uy / 0.45 + 0.5));
        return [u, v];
      },
    },
  ]);

  // 2. Battered 7°-Leaning Recycling Bin (`ruined_recycling_bin`)
  const binGrp = kit.createRuinedProp('ruinedRecyclingBin');
  prebakePrefabInternalAo(binGrp);
  const binMeshes = findMeshMap(binGrp);
  const ruinedRecyclingBin = mergeCompoundParts([
    {
      geometry: binMeshes.get('ruined_bin_battered_body')!.geometry,
      srgbHex: 0x6e786a,
      texWeight: 0.75,
      uvMapper: (p) => [
        Math.max(0.02, Math.min(0.98, p.x / 0.65 + 0.5)),
        Math.max(0.02, Math.min(0.98, p.y / 0.72)),
      ],
    },
    { geometry: binMeshes.get('ruined_bin_dented_hood')!.geometry, srgbHex: 0x9aa492, texWeight: 0.0 },
  ]);

  // 3. Buckled Crushed Vending Machine (`ruined_vending_machine`)
  const vendGrp = kit.createRuinedProp('ruinedVendingMachine');
  prebakePrefabInternalAo(vendGrp);
  const vendMeshes = findMeshMap(vendGrp);
  const ruinedVendingMachine = subdivideManifoldGeometry(
    mergeCompoundParts([
      {
        geometry: vendMeshes.get('ruined_vending_buckled_cabinet')!.geometry,
        srgbHex: 0xbac0b6,
        texWeight: 0.86,
        uvMapper: (p) => [
          Math.max(0.02, Math.min(0.98, p.x / 1.0 + 0.5)),
          Math.max(0.02, Math.min(0.98, p.y / 1.8)),
        ],
      },
      { geometry: vendMeshes.get('ruined_vending_collapsed_shelves')!.geometry, srgbHex: 0x9aa4a6, texWeight: 0.0 },
      { geometry: vendMeshes.get('ruined_vending_cans_red')!.geometry, srgbHex: 0xc84832, texWeight: 0.0 },
      { geometry: vendMeshes.get('ruined_vending_cans_green')!.geometry, srgbHex: 0x3e9846, texWeight: 0.0 },
      { geometry: vendMeshes.get('ruined_vending_cans_gold')!.geometry, srgbHex: 0xd4a634, texWeight: 0.0 },
      { geometry: vendMeshes.get('ruined_vending_shattered_glass')!.geometry, srgbHex: 0x6890ac, texWeight: 0.0 },
      { geometry: vendMeshes.get('ruined_vending_rear_compressor_and_feet')!.geometry, srgbHex: 0x4c545a, texWeight: 0.0 },
    ]),
    0.095,
  );

  // 4. Voronoi-Fractured Heaved Concrete Platform Slabs + Bonded Tactile Tiles (-18mm mortar embed) + Bent Rebar
  const slabGrp = kit.createRuinedProp('ruinedConcreteSlabs');
  prebakePrefabInternalAo(slabGrp);
  const slabMeshes = findMeshMap(slabGrp);
  const tactileBondMat = new THREE.Matrix4().makeTranslation(0, -0.018, 0);
  const ruinedConcreteSlabs = mergeCompoundParts([
    { geometry: slabMeshes.get('ruined_fractured_concrete_slabs')!.geometry, srgbHex: 0x8e968c },
    {
      geometry: slabMeshes.get('ruined_heaved_tactile_tiles')!.geometry,
      matrix: tactileBondMat,
      srgbHex: 0xc2b638,
    },
    { geometry: slabMeshes.get('ruined_exposed_bent_rebar')!.geometry, srgbHex: 0x7e4e38 },
  ]);

  // 5. Gnarled Flared-Root Leaning Hero Tree Trunk (`ruined_hero_gnarled_tree`, 3,212 tris)
  const treeGrp = kit.createRuinedProp('gnarledTreeTrunk');
  const treeMeshes = findMeshMap(treeGrp);
  const gnarledTreeTrunk = mergeCompoundParts([
    { geometry: treeMeshes.get('ruined_hero_gnarled_tree')!.geometry, srgbHex: 0x665240 },
  ]);

  // 6. Half-Height Platform Screen Door Bay (`jr-screen-door-bay.glb`, exact 1.100m height!)
  //    Tuck base plinth, top bullnose cap, warning stripes & gate glass 10mm into cabinet body so minThickness >= 16mm!
  const psdGrp = kit.createScreenDoorBay();
  prebakePrefabInternalAo(psdGrp);
  const psdMeshes = findMeshMap(psdGrp);
  const screenDoorBay = mergeCompoundParts([
    {
      geometry: psdMeshes.get('psd_floor_guide_track')!.geometry,
      srgbHex: 0x384046,
      componentFilter: (info) => info.size.y >= 0.025,
      componentTransform: (info) =>
        new THREE.Matrix4()
          .makeTranslation(0, info.box.min.y, 0)
          .multiply(new THREE.Matrix4().makeScale(1, 1.35, 1))
          .multiply(new THREE.Matrix4().makeTranslation(0, -info.box.min.y, 0)),
    },
    { geometry: psdMeshes.get('psd_cabinet_housings')!.geometry, srgbHex: 0xa8b0a4 },
    {
      geometry: psdMeshes.get('psd_bullnose_stainless_top_cap')!.geometry,
      srgbHex: 0x929ea4,
      componentTransform: (info) =>
        new THREE.Matrix4()
          .makeTranslation(0, info.box.max.y, 0)
          .multiply(new THREE.Matrix4().makeScale(1, 1.35, 1))
          .multiply(new THREE.Matrix4().makeTranslation(0, -info.box.max.y, 0)),
    },
    {
      geometry: psdMeshes.get('psd_chuo_warning_stripes')!.geometry,
      srgbHex: 0xc25a32,
      componentTransform: (info) =>
        new THREE.Matrix4().makeTranslation(info.center.x >= 0 ? -0.012 : 0.012, 0, 0),
    },
    {
      geometry: psdMeshes.get('psd_sliding_gate_frames')!.geometry,
      srgbHex: 0x7e8a90,
      componentTransform: (info) => scaleAroundPointMatrix(info.center, 1.0, 1.0, 1.03),
    },
    {
      geometry: psdMeshes.get('psd_sliding_gate_glass')!.geometry,
      srgbHex: 0x4c6e84,
      componentTransform: (info) => scaleAroundPointMatrix(info.center, 1.45, 1.08, 1.08),
    },
    { geometry: psdMeshes.get('psd_rear_conduit_and_hatches')!.geometry, srgbHex: 0x5a666e },
    { geometry: psdMeshes.get('psd_recessed_sensors_and_latches')!.geometry, srgbHex: 0x3e4850 },
    { geometry: psdMeshes.get('psd_rubber_bumper_strips')!.geometry, srgbHex: 0x343c42 },
    { geometry: psdMeshes.get('psd_status_indicator_leds')!.geometry, srgbHex: 0xd06a38 },
  ]);

  // 7. Curved-Slat Wooden/Steel Waiting Bench (`prop_waiting_bench`)
  const benchGrp = kit.createCleanProp('waitingBench');
  prebakePrefabInternalAo(benchGrp);
  const benchMeshes = findMeshMap(benchGrp);
  const waitingBench = mergeCompoundParts([
    { geometry: benchMeshes.get('bench_cast_metal_frame')!.geometry, srgbHex: 0x3c444a },
    { geometry: benchMeshes.get('bench_curved_wood_slats')!.geometry, srgbHex: 0x7e5e44 },
  ]);

  // 8. Steel Catenary Mast + Transformers + Ribbed White Ceramic Insulators (`prop_catenary_mast`)
  //    Split strictly by closed connected components:
  //    - `catenaryMastLower`: base plate + vertical tapered column + twin pole transformers & transformer bushings (`box.min.x > -0.35`)
  //    - `catenaryMastUpper`: cantilevered horizontal cross-arms, stay rods, upper collars & suspension insulators (`box.min.x <= -0.35 || box.min.y >= 4.35`)
  const mastGrp = kit.createCleanProp('catenaryMast');
  prebakePrefabInternalAo(mastGrp);
  const mastMeshes = findMeshMap(mastGrp);
  const mastSteelG = mastMeshes.get('catenary_mast_and_transformers')!.geometry;
  const mastInsG = mastMeshes.get('catenary_ceramic_insulators')!.geometry;

  const isLowerMastComp = (info: ComponentBoundsInfo): boolean =>
    info.box.min.x > -0.30 && info.box.min.y < 4.30;

  const catenaryMastLower = mergeCompoundParts([
    { geometry: mastSteelG, srgbHex: 0x6e7e8a, componentFilter: isLowerMastComp, flatFacetNormals: true },
    { geometry: mastInsG, srgbHex: 0xdce2e6, componentFilter: (info) => info.box.max.y <= 4.10, flatFacetNormals: true },
  ]);

  const catenaryMastUpper = mergeCompoundParts([
    { geometry: mastSteelG, srgbHex: 0x6e7e8a, componentFilter: (info) => !isLowerMastComp(info), flatFacetNormals: true },
    { geometry: mastInsG, srgbHex: 0xdce2e6, componentFilter: (info) => info.box.max.y > 4.10, flatFacetNormals: true },
  ]);

  return {
    ruinedHangingSign,
    ruinedRecyclingBin,
    ruinedVendingMachine,
    ruinedConcreteSlabs,
    gnarledTreeTrunk,
    screenDoorBay,
    waitingBench,
    catenaryMastLower,
    catenaryMastUpper,
  };
}

export interface AdaptedOverpassGeometries {
  readonly westPier: THREE.BufferGeometry;
  readonly eastPier: THREE.BufferGeometry;
  readonly stairwellCore: THREE.BufferGeometry;
  readonly concourseUpper: THREE.BufferGeometry;
}

export function buildAdaptedOverpassGeometries(kit: StationKitBundle): AdaptedOverpassGeometries {
  const ov = kit.createOverpassConcourse();
  prebakePrefabInternalAo(ov);
  const byName = findMeshMap(ov);

  const getG = (name: string): THREE.BufferGeometry => {
    const m = byName.get(name);
    if (!m) throw new Error(`StationKit overpass mesh "${name}" missing`);
    return m.geometry;
  };

  const westPier = mergeCompoundParts([
    {
      geometry: getG('overpass_piers_concrete'),
      srgbHex: 0x9aa29c,
      componentFilter: (info) => info.center.x < 0,
    },
    {
      geometry: getG('overpass_piers_seismic_steel'),
      srgbHex: 0x5c6a76,
      componentFilter: (info) => info.center.x < 0,
    },
  ]);

  const eastPier = mergeCompoundParts([
    {
      geometry: getG('overpass_piers_concrete'),
      srgbHex: 0x9aa29c,
      componentFilter: (info) => info.center.x > 0,
    },
    {
      geometry: getG('overpass_piers_seismic_steel'),
      srgbHex: 0x5c6a76,
      componentFilter: (info) => info.center.x > 0,
    },
  ]);

  const stSpecsRaw: CompoundPartSpec[] = [
    { geometry: getG('overpass_stairwell_concrete'), srgbHex: 0x9aa29c },
    { geometry: getG('overpass_stairwell_cladding'), srgbHex: 0xaeb8bc },
    { geometry: getG('overpass_stairwell_mullions_and_doors'), srgbHex: 0x46525c },
    { geometry: getG('overpass_stairwell_glass'), srgbHex: 0x3d6a8c },
    { geometry: getG('overpass_stairwell_interior'), srgbHex: 0x32404c },
  ];
  const stBox = new THREE.Box3();
  for (const sp of stSpecsRaw) {
    if (!sp.geometry.boundingBox) sp.geometry.computeBoundingBox();
    if (sp.geometry.boundingBox) stBox.union(sp.geometry.boundingBox);
  }
  const stCx = 0.5 * (stBox.min.x + stBox.max.x);
  const stCz = 0.5 * (stBox.min.z + stBox.max.z);
  const stCenterMat = new THREE.Matrix4().makeTranslation(-stCx, -stBox.min.y, -stCz);

  const stairwellCore = mergeCompoundParts(
    stSpecsRaw.map((sp) => ({ ...sp, matrix: stCenterMat })),
  );

  const concourseUpper = mergeCompoundParts([
    { geometry: getG('overpass_steel_girder_soffit'), srgbHex: 0x54626e },
    { geometry: getG('overpass_corrugated_cladding'), srgbHex: 0xb2bcc0 },
    { geometry: getG('overpass_chuo_accent_band'), srgbHex: 0xc86438 },
    { geometry: getG('overpass_clerestory_mullions'), srgbHex: 0x44505a },
    { geometry: getG('overpass_clerestory_glass'), srgbHex: 0x3c6b8e },
    { geometry: getG('overpass_interior_concourse'), srgbHex: 0x34424e },
    { geometry: getG('overpass_roof_parapet'), srgbHex: 0xa6b0b4 },
    { geometry: getG('overpass_roof_coping'), srgbHex: 0x687680 },
    { geometry: getG('overpass_roof_deck'), srgbHex: 0x8c948c },
    { geometry: getG('overpass_rooftop_hvac'), srgbHex: 0x9aa49e },
    { geometry: getG('overpass_rooftop_piping_and_louvers'), srgbHex: 0x4e5a64 },
  ]);

  return {
    westPier,
    eastPier,
    stairwellCore,
    concourseUpper,
  };
}

export interface AdaptedTokyoBuildingsGeometries {
  readonly shopfront3f: THREE.BufferGeometry;
  readonly apartment4f: THREE.BufferGeometry;
  readonly clinic3f: THREE.BufferGeometry;
  readonly office5f: THREE.BufferGeometry;
}

export function buildAdaptedTokyoBuildingsGeometries(
  kit: StationKitBundle,
): AdaptedTokyoBuildingsGeometries {
  const buildFromPalette = (
    id:
      | 'building_shopfront_3f'
      | 'building_apartment_4f'
      | 'building_clinic_karaoke_3f'
      | 'building_corner_office_5f',
    palette: Readonly<Record<string, number>>,
  ): THREE.BufferGeometry => {
    const grp = kit.createTokyoBuilding(id);
    prebakePrefabInternalAo(grp);
    const byName = findMeshMap(grp);
    const specs: CompoundPartSpec[] = [];
    for (const [mName, mesh] of byName.entries()) {
      const hex = palette[mName] ?? 0xa6b0b6;
      specs.push({
        geometry: mesh.geometry,
        srgbHex: hex,
        texWeight: 0.0,
      });
    }
    return mergeCompoundParts(specs);
  };

  return {
    shopfront3f: buildFromPalette('building_shopfront_3f', {
      shopfront3f_concrete_plinth_and_belts: 0x9ea49c,
      shopfront3f_stucco_upper: 0xc8c4b6,
      shopfront3f_fabric_awning: 0x446e48,
      shopfront3f_glazing: 0x3b6688,
      shopfront3f_interior_backing: 0x303c48,
      shopfront3f_mullions_shutter_and_coping: 0x4e5a64,
      shopfront3f_hvac_condensers: 0x9aa49e,
      shopfront3f_roof_deck: 0x8c948a,
    }),
    apartment4f: buildFromPalette('building_apartment_4f', {
      apartment4f_tiled_facade: 0xbac2c8,
      apartment4f_balcony_slabs_and_plinth: 0x9ca49e,
      apartment4f_balustrades_and_fire_escape: 0x52606c,
      apartment4f_glazing: 0x3c688a,
      apartment4f_interior_backing: 0x323e4a,
      apartment4f_roof_deck: 0x8a928a,
      apartment4f_rooftop_water_tank: 0xc0c8c4,
    }),
    clinic3f: buildFromPalette('building_clinic_karaoke_3f', {
      clinic3f_stucco_body: 0xc4c0b4,
      clinic3f_terracotta_bands: 0xa86c52,
      clinic3f_glazing: 0x3a6486,
      clinic3f_interior_backing: 0x303c48,
      clinic3f_mullions_downspout_armature: 0x4c5862,
      clinic3f_roof_deck: 0x8a928a,
      clinic3f_rooftop_hvac_bank: 0x96a09a,
      clinic3f_rooftop_sign_white: 0xd6d4ca,
      clinic3f_rooftop_sign_accent: 0x508a62,
    }),
    office5f: buildFromPalette('building_corner_office_5f', {
      office5f_slate_curtain_wall: 0x7c90a4,
      office5f_concrete_slabs_and_plinth: 0xa2aaa6,
      office5f_glazing: 0x38668a,
      office5f_interior_backing: 0x2e3c4a,
      office5f_mullions_rails_and_coping: 0x485662,
      office5f_roof_deck: 0x86908a,
      office5f_rooftop_chiller_bank: 0x949e98,
    }),
  };
}
