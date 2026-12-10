import * as THREE from 'three';
import type { WebGPURenderer } from 'three/webgpu';
import {
  bakeOcc,
  buildStaticMergeProxy,
  ensureContactOcclusion,
  type StaticMergeProxyStats,
} from '@/runtime';
import {
  chasmFloorHeight,
  createChasmCliffs,
  createManiPagoda,
  createPrisonWalkways,
  type LanternAnchor,
} from '@/assets/wukongPagoda';
import {
  buildPagodaMaterial,
  type PagodaMaterialRole,
} from '@/materials/wukongPagoda';
import {
  setupPagodaLighting,
  type PagodaLightingRig,
  type PagodaMood,
} from './lighting';
import {
  createPagodaAtmosphere,
  type PagodaAtmosphereHandle,
} from './atmosphere';

export type PagodaRound = 'r1' | 'r2' | 'r3' | 'r4' | 'r5' | 'r6' | 'r7';

export interface BuiltPagodaScene {
  round: PagodaRound;
  root: THREE.Group;
  sourceRoot: THREE.Group;
  placed: THREE.Object3D[];
  lanternAnchors: LanternAnchor[];
  brazierAnchors: THREE.Vector3[];
  lighting: PagodaLightingRig | null;
  atmosphere: PagodaAtmosphereHandle | null;
  mergeStats: StaticMergeProxyStats | null;
  materialRoles: string[];
}

const BLOCKOUT_COLOR: Record<PagodaMaterialRole, number> = {
  pagodaBronzeScroll: 0x3a524c,
  pagodaSutraDrum: 0x4c6860,
  pagodaCloudFrieze: 0x324743,
  pagodaUpperStupa: 0x526b68,
  pagodaGuardianBronze: 0x2a3b38,
  chasmRedRock: 0x874534,
  chasmFloorSlab: 0x4a2f28,
  prisonTimber: 0x4e372a,
  prisonIron: 0x2c2b2c,
  lanternEmissive: 0xffa648,
  curseRuneEmissive: 0xe64c2e,
  snowRim: 0xb7c6d4,
};

/** Build R1 metric whitebox matching `brief.json` exact dimensions & spatial layout. */
function buildR1Whitebox(): { root: THREE.Group; placed: THREE.Object3D[] } {
  const root = new THREE.Group();
  root.name = 'pagoda_r1_whitebox';
  const whiteMat = new THREE.MeshStandardMaterial({ color: 0xb8bec4, roughness: 0.85, metalness: 0 });
  const rockMat = new THREE.MeshStandardMaterial({ color: 0x998e89, roughness: 0.9, metalness: 0 });
  const woodMat = new THREE.MeshStandardMaterial({ color: 0x8a7c70, roughness: 0.85, metalness: 0 });

  // Pagoda whitebox stack
  const pag = new THREE.Group();
  pag.userData.briefId = 'maniPagoda';
  pag.userData.contact = 'rooted';
  const tiers: [number, number, number, number][] = [
    [9.2, 8.6, 3.6, 1.8],
    [7.2, 7.6, 6.2, 6.7],
    [6.1, 6.3, 5.2, 12.4],
    [5.5, 5.8, 6.6, 18.3],
    [2.3, 5.0, 20.0, 31.6],
    [0.4, 1.3, 4.2, 43.2],
  ];
  for (const [rt, rb, h, y] of tiers) {
    const m = new THREE.Mesh(new THREE.CylinderGeometry(rt, rb, h, 16), whiteMat);
    m.position.y = y;
    pag.add(m);
  }
  root.add(pag);

  // Surrounding canyon walls whitebox
  const cliffs = new THREE.Group();
  cliffs.userData.briefId = 'chasmCliffs';
  cliffs.userData.contact = 'rooted';
  const floor = new THREE.Mesh(new THREE.CylinderGeometry(28, 28, 0.5, 24), rockMat);
  floor.position.y = -0.25;
  cliffs.add(floor);
  for (let i = 0; i < 14; i++) {
    const a = (i / 14) * Math.PI * 2;
    if (Math.sin(a) > 0.65 && Math.abs(Math.cos(a)) < 0.45) continue;
    const w = new THREE.Mesh(new THREE.BoxGeometry(9.5, 42, 7.5), rockMat);
    w.position.set(Math.cos(a) * 18, 20, Math.sin(a) * 18);
    w.rotation.y = -a + Math.PI * 0.5;
    cliffs.add(w);
  }
  root.add(cliffs);

  // Prison walkways whitebox
  const walk = new THREE.Group();
  walk.userData.briefId = 'prisonWalkways';
  walk.userData.contact = 'rooted';
  for (const y of [7.6, 14.4, 21.6]) {
    const deck = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.4, 9.5), woodMat);
    deck.position.set(-11.4, y, 2.5);
    walk.add(deck);
  }
  const skyBeam = new THREE.Mesh(new THREE.BoxGeometry(10.5, 0.7, 1.8), woodMat);
  skyBeam.position.set(-10.5, 31.5, 4.2);
  skyBeam.rotation.z = 0.32;
  walk.add(skyBeam);
  root.add(walk);

  return { root, placed: [pag, cliffs, walk] };
}

/** Build R4 isolated Material LookDev studio showcasing all 8 core Pagoda Realm Q1+Q3+Q4 recipes. */
function buildR4LookdevStudio(): THREE.Group {
  const root = new THREE.Group();
  root.name = 'pagoda_r4_lookdev_studio';

  // Neutral dark studio backdrop floor
  const floor = new THREE.Mesh(
    new THREE.PlaneGeometry(40, 40),
    new THREE.MeshStandardMaterial({ color: 0x1a1e24, roughness: 0.88, metalness: 0.05 }),
  );
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = 0;
  floor.receiveShadow = true;
  root.add(floor);

  const roles: { role: PagodaMaterialRole; shape: 'cyl' | 'sphere' | 'box'; uvRepeat?: [number, number] }[] = [
    { role: 'pagodaBronzeScroll', shape: 'sphere', uvRepeat: [2, 2] },
    { role: 'pagodaSutraDrum', shape: 'cyl', uvRepeat: [2, 1] },
    { role: 'pagodaCloudFrieze', shape: 'cyl', uvRepeat: [2, 1] },
    { role: 'pagodaUpperStupa', shape: 'cyl', uvRepeat: [2, 2] },
    { role: 'pagodaGuardianBronze', shape: 'sphere' },
    { role: 'chasmRedRock', shape: 'box' },
    { role: 'prisonTimber', shape: 'box' },
    { role: 'prisonIron', shape: 'sphere' },
  ];

  const cols = 4;
  for (let i = 0; i < roles.length; i++) {
    const col = i % cols;
    const row = Math.floor(i / cols);
    const x = (col - 1.5) * 3.2;
    const z = (row - 0.5) * 3.4;

    let geo: THREE.BufferGeometry;
    if (roles[i].shape === 'cyl') {
      geo = new THREE.CylinderGeometry(1.05, 1.05, 2.1, 48, 1, false);
    } else if (roles[i].shape === 'box') {
      geo = new THREE.BoxGeometry(1.9, 1.9, 1.9, 8, 8, 8);
    } else {
      geo = new THREE.SphereGeometry(1.1, 48, 32);
    }
    ensureContactOcclusion(geo);
    const mat = buildPagodaMaterial(roles[i].role, { uvRepeat: roles[i].uvRepeat }).material;
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(x, 1.25, z);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    bakeOcc(mesh, (p) => THREE.MathUtils.lerp(0.42, 1.0, THREE.MathUtils.smoothstep(p.y, 0.0, 0.65)));
    root.add(mesh);
  }

  return root;
}

/** Bake physically grounded CPU vertex contact occlusion (`aOcc`) across pagoda, cliffs, and walkways. */
function bakeSceneContactOcclusion(root: THREE.Object3D): void {
  root.updateMatrixWorld(true);
  root.traverse((obj) => {
    if (!(obj as THREE.Mesh).isMesh) return;
    const mesh = obj as THREE.Mesh;
    if ((mesh as THREE.InstancedMesh).isInstancedMesh || mesh.userData.emissiveCore || mesh.userData.isSky) return;
    ensureContactOcclusion(mesh.geometry);
    const role = mesh.userData.role as PagodaMaterialRole | undefined;

    if (role === 'pagodaBronzeScroll' || role === 'pagodaSutraDrum' || role === 'pagodaCloudFrieze' || role === 'pagodaUpperStupa' || role === 'pagodaGuardianBronze') {
      bakeOcc(mesh, (p) => {
        // Brooding abyssal darkening near chasm base while preserving carved bronze relief legibility!
        const floorFade = THREE.MathUtils.lerp(0.32, 1.0, THREE.MathUtils.smoothstep(p.y, 0.0, 8.2));
        // Deep shadow cavity behind the openwork cast-bronze plinth cloud-scroll arches!
        const r = Math.hypot(p.x, p.z);
        const plinthVoid = p.y > 2.2 && p.y < 9.6
          ? THREE.MathUtils.lerp(0.20, 1.0, THREE.MathUtils.smoothstep(r, 5.4, 6.95))
          : 1.0;
        const tierShadow =
          Math.abs(p.y - 9.4) < 0.7 || Math.abs(p.y - 15.1) < 0.7 || Math.abs(p.y - 21.6) < 0.8
            ? 0.65
            : 1.0;
        return Math.min(1, floorFade * plinthVoid * tierShadow);
      });
    } else if (role === 'chasmRedRock' || role === 'chasmFloorSlab') {
      bakeOcc(mesh, (p) => {
        const fy = chasmFloorHeight(p.x, p.z);
        const baseSkirt = THREE.MathUtils.lerp(0.26, 1.0, THREE.MathUtils.smoothstep(p.y - fy, 0.0, 6.5));
        const rPag = Math.hypot(p.x, p.z);
        const pagSkirt = p.y < 2.5
          ? THREE.MathUtils.lerp(0.24, 1.0, THREE.MathUtils.smoothstep(rPag, 8.6, 11.4))
          : 1.0;
        // Deepen foreground-right overhanging cliff silhouette shadow
        const rightSilhouette = p.x > 8.5 && p.z > 3.5
          ? THREE.MathUtils.lerp(0.42, 0.85, THREE.MathUtils.smoothstep(p.y, 8.0, 34.0))
          : 1.0;
        return baseSkirt * pagSkirt * rightSilhouette;
      });
    } else if (role === 'prisonTimber' || role === 'prisonIron') {
      bakeOcc(mesh, (p) => {
        const r = Math.hypot(p.x, p.z);
        // Darken where corbel struts & prison bars root deeply into cliff rock
        return THREE.MathUtils.lerp(0.45, 1.0, THREE.MathUtils.smoothstep(14.5 - r, 0.0, 3.2));
      });
    }
  });
}

/**
 * Master 7-Round Scene Builder for `010-wukong-pagoda-realm` (`R1` → `R7`).
 * Guarantees clean stage separation so earlier rounds remain bit-reproducible for evolution strips!
 */
export async function buildPagodaScene(
  round: PagodaRound,
  scene: THREE.Scene,
  renderer: WebGPURenderer,
  mood: PagodaMood = 'skylight',
): Promise<BuiltPagodaScene> {
  if (round === 'r4') {
    const studio = buildR4LookdevStudio();
    scene.add(studio);
    scene.background = new THREE.Color('#13171d');
    const lighting = await setupPagodaLighting(scene, renderer, [], [], 'skylight');
    lighting.sky.visible = false;
    return {
      round,
      root: studio,
      sourceRoot: studio,
      placed: [studio],
      lanternAnchors: [],
      brazierAnchors: [],
      lighting,
      atmosphere: null,
      mergeStats: null,
      materialRoles: [
        'pagodaBronzeScroll',
        'pagodaSutraDrum',
        'pagodaCloudFrieze',
        'pagodaUpperStupa',
        'pagodaGuardianBronze',
        'chasmRedRock',
        'prisonTimber',
        'prisonIron',
      ],
    };
  }

  if (round === 'r1') {
    const wb = buildR1Whitebox();
    scene.add(wb.root);
    scene.background = new THREE.Color('#cfd8e0');
    renderer.toneMapping = THREE.AgXToneMapping;
    renderer.toneMappingExposure = 1.05;
    const key = new THREE.DirectionalLight(0xffffff, 2.2);
    key.position.set(-14, 48, 20);
    scene.add(key);
    scene.add(new THREE.HemisphereLight(0xdde8f2, 0x4a4542, 0.9));
    return {
      round,
      root: wb.root,
      sourceRoot: wb.root,
      placed: wb.placed,
      lanternAnchors: [],
      brazierAnchors: [],
      lighting: null,
      atmosphere: null,
      mergeStats: null,
      materialRoles: [],
    };
  }

  // R2–R7 share the EXACT modular asset graph (Zero-Detail-Loss Law!)
  const sourceRoot = new THREE.Group();
  sourceRoot.name = 'pagoda_realm_source_graph';

  const pagoda = createManiPagoda();
  const cliffs = createChasmCliffs();
  const walkways = createPrisonWalkways(cliffs.ledgeAnchors, pagoda.chainAnchors);

  sourceRoot.add(pagoda.group, cliffs.group, walkways.group);
  const placed: THREE.Object3D[] = [pagoda.group, cliffs.group, walkways.group];

  const materialRoles = new Set<string>();

  if (round === 'r2') {
    // R2: Distinct color-coded silhouette blockout + clean flat directional readability
    sourceRoot.traverse((obj) => {
      if (!(obj as THREE.Mesh).isMesh) return;
      const m = obj as THREE.Mesh;
      const role = (m.userData.role as PagodaMaterialRole) ?? 'chasmRedRock';
      const isEmissive = m.userData.emissiveCore === true;
      m.material = new THREE.MeshStandardMaterial({
        color: BLOCKOUT_COLOR[role],
        roughness: isEmissive ? 0.4 : 0.78,
        metalness: role.startsWith('pagoda') ? 0.35 : 0.0,
        emissive: isEmissive ? new THREE.Color(BLOCKOUT_COLOR[role]) : new THREE.Color(0x000000),
        emissiveIntensity: isEmissive ? 1.8 : 0,
      });
    });
    scene.add(sourceRoot);
    scene.background = new THREE.Color('#c6d6e4');
    renderer.toneMapping = THREE.AgXToneMapping;
    renderer.toneMappingExposure = 1.1;
    const key = new THREE.DirectionalLight(0xeef5ff, 2.6);
    key.position.set(-14, 52, 18);
    scene.add(key);
    scene.add(new THREE.HemisphereLight(0xd2e4f4, 0x4c352d, 0.95));
    return {
      round,
      root: sourceRoot,
      sourceRoot,
      placed,
      lanternAnchors: walkways.lanternAnchors,
      brazierAnchors: walkways.brazierAnchors,
      lighting: null,
      atmosphere: null,
      mergeStats: null,
      materialRoles: [],
    };
  }

  if (round === 'r3') {
    // R3: Neutral matte clay (#9a9a9a, roughness 0.78) value & lighting study
    const clayMat = new THREE.MeshStandardMaterial({ color: 0x9a9a9a, roughness: 0.78, metalness: 0.0 });
    const emberClay = new THREE.MeshStandardMaterial({
      color: 0xffb366,
      emissive: new THREE.Color(0xff9a3c),
      emissiveIntensity: 3.0,
      roughness: 0.5,
    });
    sourceRoot.traverse((obj) => {
      if (!(obj as THREE.Mesh).isMesh) return;
      const m = obj as THREE.Mesh;
      m.material = m.userData.emissiveCore ? emberClay : clayMat;
    });
    scene.add(sourceRoot);
    const lighting = await setupPagodaLighting(
      scene,
      renderer,
      walkways.lanternAnchors,
      walkways.brazierAnchors,
      mood,
    );
    return {
      round,
      root: sourceRoot,
      sourceRoot,
      placed,
      lanternAnchors: walkways.lanternAnchors,
      brazierAnchors: walkways.brazierAnchors,
      lighting,
      atmosphere: null,
      mergeStats: null,
      materialRoles: [],
    };
  }

  // R5, R6, R7: Full Q1+Q3+Q4 TSL PBR Material Integration + CPU Contact Occlusion!
  bakeSceneContactOcclusion(sourceRoot);
  sourceRoot.traverse((obj) => {
    if (!(obj as THREE.Mesh).isMesh) return;
    const m = obj as THREE.Mesh;
    if (m.userData.isSky) return;
    const role = (m.userData.role as PagodaMaterialRole) ?? 'chasmRedRock';
    const uvRepeat = m.userData.uvRepeat as readonly [number, number] | undefined;
    const side = m.userData.side as THREE.Side | undefined;
    const spec = buildPagodaMaterial(role, { uvRepeat, side });
    m.material = spec.material;
    materialRoles.add(role);
  });

  // R7 applies lossless non-destructive Q1 StaticMergeProxy (spatial 24 m chunks, 0 triangles lost!)
  let renderRoot: THREE.Group = sourceRoot;
  let mergeStats: StaticMergeProxyStats | null = null;

  if (round === 'r7') {
    const proxy = buildStaticMergeProxy(sourceRoot, {
      keepAttributes: ['position', 'normal', 'uv', 'aOcc'],
      getChunkKey: (_mesh, _layerMask, box) => {
        const c = box.getCenter(new THREE.Vector3());
        const cx = Math.floor(c.x / 24);
        const cy = Math.floor(c.y / 24);
        const cz = Math.floor(c.z / 24);
        return `${cx},${cy},${cz}`;
      },
      shouldSkip: (obj) => Boolean(obj.userData.isSky || obj.userData.fx),
    });
    renderRoot = proxy.root;
    mergeStats = proxy.stats;
  }

  scene.add(renderRoot);

  const lighting = await setupPagodaLighting(
    scene,
    renderer,
    walkways.lanternAnchors,
    walkways.brazierAnchors,
    mood,
  );

  // R6 & R7 add grounded rubble micro-dressing, chasm mist wisps, snow/ash motes & height fog
  const atmosphere =
    round === 'r6' || round === 'r7'
      ? createPagodaAtmosphere(scene, walkways.brazierAnchors, mood)
      : null;

  return {
    round,
    root: renderRoot,
    sourceRoot,
    placed,
    lanternAnchors: walkways.lanternAnchors,
    brazierAnchors: walkways.brazierAnchors,
    lighting,
    atmosphere,
    mergeStats,
    materialRoles: [...materialRoles],
  };
}
