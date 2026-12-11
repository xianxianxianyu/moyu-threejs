import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import type { Wheel6DOFState } from '@/runtime';

/**
 * Canonical 10+ material slots exposed by `StandardCarRig` so any Q3 style operator pack
 * (`photoreal-cinematic`, `photoreal-gritty`, `anime-painterly`) can override any car's
 * entire appearance in one call without knowing internal GLB node names.
 */
export interface CarMaterialSlots {
  bodyPaint: THREE.Material;
  carbonTrim: THREE.Material;
  glass: THREE.Material;
  rim: THREE.Material;
  brakeRotor: THREE.Material;
  brakeCaliper: THREE.Material;
  tire: THREE.Material;
  headlight: THREE.Material;
  taillight: THREE.Material;
  interiorLeather: THREE.Material;
  /** Optional secondary slots (fall back cleanly to primary slots when omitted). */
  chrome?: THREE.Material;
  darkTrim?: THREE.Material;
  badgeYellow?: THREE.Material;
  interiorAccent?: THREE.Material;
  interiorCarpet?: THREE.Material;
  engineRed?: THREE.Material;
  engineAlloy?: THREE.Material;
}

export type CarMaterialSlotName = keyof CarMaterialSlots;

export interface WheelRig {
  readonly id: 'fl' | 'fr' | 'rl' | 'rr';
  readonly isFront: boolean;
  readonly isLeft: boolean;
  readonly radius: number;
  /** Static road-contact mount Y coordinate (metres). */
  readonly restMountY: number;
  /** Outer mount positioned at the wheel center in car-local space. */
  readonly mount: THREE.Group;
  /** Steers around local +Y (front wheels only; identity on rear). Holds non-spinning Brembo caliper. */
  readonly steerPivot: THREE.Group;
  /** Spins cleanly around local +X (`spinHub.rotation.x -= ds / radius` for forward `-Z` motion). */
  readonly spinHub: THREE.Group;
  /** Sculpted Brembo caliper (mounted on `steerPivot`, stays stationary while rotor spins). */
  readonly caliper: THREE.Group;
}

export interface StandardCarRig {
  /** Vehicle model identifier (`ferrari458` | `moyu-gt01-apex`). */
  readonly modelId: string;
  /** Top-level car group (`-Z` forward, `+Y` up, tires grounded at exact `minY === 0.000 m`). */
  readonly root: THREE.Group;
  /** Sprung chassis group (body, glass, interior, lights, steering wheel) for pitch/roll/heave animation. */
  readonly chassisSpringGroup: THREE.Group;
  /** Four articulated wheel rigs (`fl`, `fr`, `rl`, `rr`). */
  readonly wheels: {
    readonly fl: WheelRig;
    readonly fr: WheelRig;
    readonly rl: WheelRig;
    readonly rr: WheelRig;
  };
  /** Interior steering wheel pivot (rotates proportionally to front steering input). */
  readonly steeringWheel: THREE.Object3D | null;
  /** Real-world bounding dimensions `[width, height, length]` in metres. */
  readonly realDims: [number, number, number];
  /** Wheelbase (m) and front track width (m) for Ackermann steering math. */
  readonly wheelbase: number;
  readonly trackWidth: number;
  /** Every mesh grouped by its semantic `CarMaterialSlotName`. */
  readonly slotMeshes: Readonly<Record<CarMaterialSlotName, THREE.Mesh[]>>;
  /** Total triangle count across the rigged vehicle. */
  readonly triangleCount: number;
  /** Apply any complete Q3 style material pack across all car meshes in one call. */
  applyMaterialPack(slots: CarMaterialSlots): void;
  /** Simple kinematic update (backward-compatible with static poses & showcase hero framing). */
  updateKinematics(params: {
    steerAngle: number;
    wheelSpinRad: number;
    pitchRad: number;
    rollRad: number;
    heaveMeters: number;
  }): void;
  /** Full 6-DOF per-wheel suspension, camber, independent wheel spin & chassis spring update. */
  updateSuspension6DOF(params: {
    wheels: readonly [Wheel6DOFState, Wheel6DOFState, Wheel6DOFState, Wheel6DOFState];
    steerAngle: number;
    pitchRad: number;
    rollRad: number;
    heaveMeters: number;
  }): void;
}

const VALID_SLOTS = new Set<CarMaterialSlotName>([
  'bodyPaint',
  'carbonTrim',
  'glass',
  'rim',
  'brakeRotor',
  'brakeCaliper',
  'tire',
  'headlight',
  'taillight',
  'interiorLeather',
  'chrome',
  'darkTrim',
  'badgeYellow',
  'interiorAccent',
  'interiorCarpet',
  'engineRed',
  'engineAlloy',
]);

const bytesCache = new Map<string, ArrayBuffer>();

/**
 * Decode Vite-inlined `data:...;base64,...` URI directly in JS (ZERO `fetch()` calls over `file://`)
 * or fetch from local Vite dev server during development.
 */
export async function loadGlbBytes(url: string): Promise<ArrayBuffer> {
  const cached = bytesCache.get(url);
  if (cached) return cached;

  if (url.startsWith('data:')) {
    const commaIdx = url.indexOf(',');
    const b64 = url.slice(commaIdx + 1);
    const bin = atob(b64);
    const arr = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) {
      arr[i] = bin.charCodeAt(i);
    }
    bytesCache.set(url, arr.buffer);
    return arr.buffer;
  }

  const resp = await fetch(url);
  if (!resp.ok) {
    throw new Error(`Failed to load normalized car GLB (${resp.status}): ${url}`);
  }
  const buf = await resp.arrayBuffer();
  bytesCache.set(url, buf);
  return buf;
}

/**
 * Fallback procedural 6-piston Brembo caliper builder for GLBs that do not ship modeled calipers
 * (e.g. MIT Ferrari 458). Cars that include `CALIPER_FL/FR/RL/RR` (e.g. Blender Moyu GT-01) use their own!
 */
function createProceduralBremboCaliper(
  isLeft: boolean,
  isFront: boolean,
): { group: THREE.Group; bodyMeshes: THREE.Mesh[]; hardwareMeshes: THREE.Mesh[] } {
  const group = new THREE.Group();
  group.name = `brembo_caliper_${isFront ? 'f' : 'r'}_${isLeft ? 'l' : 'r'}`;

  const dirZ = isFront ? 1 : -1;
  const sideX = isLeft ? -0.014 : 0.014;
  const radiusMid = 0.168;
  const arcSpan = isFront ? 1.12 : 0.92;

  const bodyMeshes: THREE.Mesh[] = [];
  const hardwareMeshes: THREE.Mesh[] = [];

  const segs = 24;
  const shape = new THREE.Shape();
  const rInner = radiusMid - 0.032;
  const rOuter = radiusMid + 0.036;
  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    const a = -arcSpan * 0.5 + t * arcSpan;
    const bulge = 0.005 * Math.sin(t * Math.PI) * (0.7 + 0.3 * Math.cos(t * Math.PI * 6));
    const ro = rOuter + bulge;
    const z = Math.cos(a) * ro * dirZ;
    const y = Math.sin(a) * ro;
    if (i === 0) shape.moveTo(z, y);
    else shape.lineTo(z, y);
  }
  for (let i = segs; i >= 0; i--) {
    const a = -arcSpan * 0.5 + (i / segs) * arcSpan;
    shape.lineTo(Math.cos(a) * rInner * dirZ, Math.sin(a) * rInner);
  }
  shape.closePath();

  const extrudeGeom = new THREE.ExtrudeGeometry(shape, {
    depth: 0.056,
    bevelEnabled: true,
    bevelThickness: 0.010,
    bevelSize: 0.008,
    bevelSegments: 3,
    curveSegments: 12,
  });
  extrudeGeom.rotateY(Math.PI / 2);
  extrudeGeom.translate(sideX - 0.028, 0, 0);
  extrudeGeom.computeVertexNormals();

  const caliperBody = new THREE.Mesh(extrudeGeom);
  caliperBody.name = 'caliper_monobloc';
  caliperBody.castShadow = true;
  caliperBody.receiveShadow = true;
  group.add(caliperBody);
  bodyMeshes.push(caliperBody);

  const pinGeom = new THREE.CylinderGeometry(0.0055, 0.0055, 0.082, 10);
  pinGeom.rotateZ(Math.PI / 2);
  for (const angleFrac of [-0.30, 0.0, 0.30]) {
    const a = angleFrac * arcSpan;
    const pin = new THREE.Mesh(pinGeom);
    pin.position.set(sideX, Math.sin(a) * (radiusMid + 0.004), Math.cos(a) * (radiusMid + 0.004) * dirZ);
    pin.name = 'caliper_pin';
    group.add(pin);
    hardwareMeshes.push(pin);
  }
  const badgeGeom = new THREE.BoxGeometry(0.005, 0.058, 0.016);
  const badge = new THREE.Mesh(badgeGeom);
  badge.position.set(sideX + (isLeft ? -0.038 : 0.038), 0, radiusMid * dirZ);
  badge.name = 'caliper_badge';
  group.add(badge);
  hardwareMeshes.push(badge);

  return { group, bodyMeshes, hardwareMeshes };
}

function classifyMeshSlot(mesh: THREE.Mesh): CarMaterialSlotName {
  const mat = mesh.material as (THREE.Material & { userData?: { moyuSlot?: string } }) | undefined;
  const tagged = mat?.userData?.moyuSlot as CarMaterialSlotName | undefined;
  if (tagged && VALID_SLOTS.has(tagged)) {
    return tagged;
  }

  // Normalize Blender GLTF duplicate suffixes (`brake.001` / `brake001` / `brake_1`) cleanly
  const rawName = mesh.name.toLowerCase().replace(/(?:\.\d+|_\d+|\d{3})$/, '');
  // Strip Level 2 rigid-cluster prefixes so separated OEM meshes classify identically to main body meshes
  const n = rawName.replace(
    /^(?:door_l|door_r|hood|engine_deck|wing_active|engine_v8|suspension_fl|suspension_fr|suspension_rl|suspension_rr|chassis_l2_internals)_(?:int_)?/,
    '',
  );
  const matName = (mat?.name ?? '').toLowerCase();

  if (matName.startsWith('mat_') || matName.startsWith('slot:')) {
    const key = matName.replace(/^(?:mat_|slot:)/, '');
    for (const s of VALID_SLOTS) {
      if (s.toLowerCase() === key) return s;
    }
    if (key === 'underbody') return 'darkTrim';
    if (key === 'chrometrim') return 'chrome';
    if (key === 'interiortrim') return 'interiorAccent';
    if (key === 'enginered') return 'engineRed';
    if (key === 'enginealloy') return 'engineAlloy';
  }

  if (n === 'body' || n === 'body_shell' || matName === 'body_color') return 'bodyPaint';
  if (n.includes('carbon') || matName === 'carbon_fiber') return 'carbonTrim';
  if (n === 'glass' || n.includes('canopy_glass') || matName === 'glass_gray') return 'glass';
  if (n.includes('caliper')) return 'brakeCaliper';
  if (n === 'tire' || n.includes('_tire')) return 'tire';
  if (n === 'brake' || n.includes('rotor')) return 'brakeRotor';
  if (n === 'wheel' || n.startsWith('rim_') || n.includes('_rim')) return 'rim';
  if (n === 'lights' || n === 'leds' || n.includes('headlight') || matName === 'projector_glass' || matName === 'turn_signal_led') {
    return 'headlight';
  }
  if (n === 'lights_red' || n === 'brakes' || n.includes('taillight') || n === 'steering_red_lights' || matName === 'taillight_glass') {
    return 'taillight';
  }
  if (n === 'yellow_trim' || n === 'centre' || n === 'steering_centre' || n.includes('badge') || n.includes('_cap') || matName === 'ferrari_yellow') {
    return 'badgeYellow';
  }
  if (n === 'chrome' || n === 'metal' || n === 'nuts' || n.includes('exhaust') || n.includes('lugs') || n.includes('pins') || n === 'steering_metal' || n === 'blue' || matName === 'metal_chrome') {
    return 'chrome';
  }
  if (n === 'grills' || n === 'plastic_gray' || n === 'wipers' || n.includes('underbody') || n.includes('pillars')) {
    return 'darkTrim';
  }
  if (n === 'carpet' || n.includes('carpet') || matName === 'carpet') return 'interiorCarpet';
  if (n === 'trim' || n === 'steering_trim' || n.includes('cockpit_trim') || matName === 'leather_red') return 'interiorAccent';
  return 'interiorLeather';
}

function findObjectByNames(root: THREE.Object3D, names: string[]): THREE.Object3D | null {
  for (const name of names) {
    const exact = root.getObjectByName(name);
    if (exact) return exact;
  }
  const lowerSet = new Set(names.map((x) => x.toLowerCase()));
  let found: THREE.Object3D | null = null;
  root.traverse((o) => {
    if (!found && lowerSet.has(o.name.toLowerCase())) found = o;
  });
  return found;
}

export interface LoadCarRigOptions {
  readonly modelId: string;
  readonly glbUrl: string;
  /** Axis around which interior steering wheel rotates (Ferrari uses local +Y, Blender STEER uses local -Z/+Y). */
  readonly steerSpinAxis?: THREE.Vector3;
}

/**
 * Generalized `StandardCarRig` loader that binds ANY normalized car GLB (Ferrari 458 OR
 * Blender SubD `Moyu GT-01 Apex` OR future MIT/CC-BY cars) into one unified 6-DOF rig contract!
 */
export async function loadStandardCarRigFromUrl(opts: LoadCarRigOptions): Promise<StandardCarRig> {
  const bytes = await loadGlbBytes(opts.glbUrl);
  const loader = new GLTFLoader();

  const gltf = await new Promise<{ scene: THREE.Group }>((resolve, reject) => {
    loader.parse(bytes, '', resolve, reject);
  });

  const parsedRoot = gltf.scene;
  parsedRoot.updateMatrixWorld(true);

  const root = new THREE.Group();
  root.name = `${opts.modelId}_rig`;

  const chassisSpringGroup = new THREE.Group();
  chassisSpringGroup.name = 'chassisSpringGroup';
  root.add(chassisSpringGroup);

  // Locate wheel, caliper & steering nodes across both Ferrari & Blender naming conventions
  const wheelDefs: Array<{
    id: 'fl' | 'fr' | 'rl' | 'rr';
    names: string[];
    caliperNames: string[];
    isFront: boolean;
    isLeft: boolean;
  }> = [
    { id: 'fl', names: ['wheel_fl', 'WHEEL_FL', 'WHEEL_LF'], caliperNames: ['caliper_fl', 'CALIPER_FL'], isFront: true, isLeft: true },
    { id: 'fr', names: ['wheel_fr', 'WHEEL_FR', 'WHEEL_RF'], caliperNames: ['caliper_fr', 'CALIPER_FR'], isFront: true, isLeft: false },
    { id: 'rl', names: ['wheel_rl', 'WHEEL_RL', 'WHEEL_LR'], caliperNames: ['caliper_rl', 'CALIPER_RL'], isFront: false, isLeft: true },
    { id: 'rr', names: ['wheel_rr', 'WHEEL_RR'], caliperNames: ['caliper_rr', 'CALIPER_RR'], isFront: false, isLeft: false },
  ];

  const slotMeshes: Record<CarMaterialSlotName, THREE.Mesh[]> = {
    bodyPaint: [],
    carbonTrim: [],
    glass: [],
    rim: [],
    brakeRotor: [],
    brakeCaliper: [],
    tire: [],
    headlight: [],
    taillight: [],
    interiorLeather: [],
    chrome: [],
    darkTrim: [],
    badgeYellow: [],
    interiorAccent: [],
    interiorCarpet: [],
    engineRed: [],
    engineAlloy: [],
  };

  const builtWheels = {} as Record<'fl' | 'fr' | 'rl' | 'rr', WheelRig>;
  const extraRearWheels: Array<{ rig: WheelRig; mirrorIdx: 2 | 3 }> = [];
  const worldPos = new THREE.Vector3();
  const wheelBox = new THREE.Box3();
  const wheelSize = new THREE.Vector3();

  for (const wd of wheelDefs) {
    const srcNode = findObjectByNames(parsedRoot, wd.names);
    if (!srcNode) {
      throw new Error(`Missing wheel node (${wd.names.join('/')}) in ${opts.modelId} GLB.`);
    }
    srcNode.updateMatrixWorld(true);
    srcNode.getWorldPosition(worldPos);
    wheelBox.setFromObject(srcNode);
    wheelBox.getSize(wheelSize);
    const measuredRadius = Number(((wheelSize.y + wheelSize.z) * 0.25).toFixed(4)) || 0.35;

    const mount = new THREE.Group();
    mount.name = `mount_${wd.id}`;
    mount.position.copy(worldPos);
    root.add(mount);

    const steerPivot = new THREE.Group();
    steerPivot.name = `steerPivot_${wd.id}`;
    mount.add(steerPivot);

    const spinHub = new THREE.Group();
    spinHub.name = `spinHub_${wd.id}`;
    steerPivot.add(spinHub);

    // Reparent wheel node cleanly into spinHub preserving its local rotation/scale at origin (0,0,0)
    const worldQuat = new THREE.Quaternion();
    const worldScale = new THREE.Vector3();
    srcNode.getWorldQuaternion(worldQuat);
    srcNode.getWorldScale(worldScale);
    srcNode.removeFromParent();
    srcNode.position.set(0, 0, 0);
    srcNode.quaternion.copy(worldQuat);
    srcNode.scale.copy(worldScale);
    spinHub.add(srcNode);

    // Attach either the GLB's own modeled non-spinning caliper OR our procedural Brembo caliper!
    const existingCaliper = findObjectByNames(parsedRoot, wd.caliperNames);
    let caliperGroup: THREE.Group;
    if (existingCaliper) {
      const calQuat = new THREE.Quaternion();
      const calScale = new THREE.Vector3();
      const calPos = new THREE.Vector3();
      existingCaliper.updateMatrixWorld(true);
      existingCaliper.getWorldPosition(calPos);
      existingCaliper.getWorldQuaternion(calQuat);
      existingCaliper.getWorldScale(calScale);
      existingCaliper.removeFromParent();
      caliperGroup = new THREE.Group();
      caliperGroup.name = `caliper_${wd.id}`;
      existingCaliper.position.copy(calPos).sub(worldPos);
      existingCaliper.quaternion.copy(calQuat);
      existingCaliper.scale.copy(calScale);
      caliperGroup.add(existingCaliper);
      steerPivot.add(caliperGroup);
    } else {
      const proc = createProceduralBremboCaliper(wd.isLeft, wd.isFront);
      caliperGroup = proc.group;
      steerPivot.add(caliperGroup);
      slotMeshes.brakeCaliper.push(...proc.bodyMeshes);
      slotMeshes.chrome.push(...proc.hardwareMeshes);
    }

    builtWheels[wd.id] = {
      id: wd.id,
      isFront: wd.isFront,
      isLeft: wd.isLeft,
      radius: measuredRadius,
      restMountY: mount.position.y,
      mount,
      steerPivot,
      spinHub,
      caliper: caliperGroup,
    };
  }

  // Optional 6x6 tandem rear axle support (e.g. Titan-6x6 Heavy Expedition Rig: TANDEM_RL / TANDEM_RR)
  const tandemDefs: Array<{
    id: 'rl' | 'rr';
    mirrorIdx: 2 | 3;
    names: string[];
    caliperNames: string[];
    isLeft: boolean;
  }> = [
    { id: 'rl', mirrorIdx: 2, names: ['TANDEM_RL', 'tandem_rl'], caliperNames: ['TANDEM_CAL_TANDEM_RL', 'CALIPER_TANDEM_RL'], isLeft: true },
    { id: 'rr', mirrorIdx: 3, names: ['TANDEM_RR', 'tandem_rr'], caliperNames: ['TANDEM_CAL_TANDEM_RR', 'CALIPER_TANDEM_RR'], isLeft: false },
  ];
  for (const td of tandemDefs) {
    const srcNode = findObjectByNames(parsedRoot, td.names);
    if (!srcNode) continue;
    srcNode.updateMatrixWorld(true);
    srcNode.getWorldPosition(worldPos);
    wheelBox.setFromObject(srcNode);
    wheelBox.getSize(wheelSize);
    const measuredRadius = Number(((wheelSize.y + wheelSize.z) * 0.25).toFixed(4)) || builtWheels[td.id].radius;

    const mount = new THREE.Group();
    mount.name = `mount_tandem_${td.id}`;
    mount.position.copy(worldPos);
    root.add(mount);

    const steerPivot = new THREE.Group();
    steerPivot.name = `steerPivot_tandem_${td.id}`;
    mount.add(steerPivot);

    const spinHub = new THREE.Group();
    spinHub.name = `spinHub_tandem_${td.id}`;
    steerPivot.add(spinHub);

    const worldQuat = new THREE.Quaternion();
    const worldScale = new THREE.Vector3();
    srcNode.getWorldQuaternion(worldQuat);
    srcNode.getWorldScale(worldScale);
    srcNode.removeFromParent();
    srcNode.position.set(0, 0, 0);
    srcNode.quaternion.copy(worldQuat);
    srcNode.scale.copy(worldScale);
    spinHub.add(srcNode);

    const existingCaliper = findObjectByNames(parsedRoot, td.caliperNames);
    const caliperGroup = new THREE.Group();
    caliperGroup.name = `caliper_tandem_${td.id}`;
    if (existingCaliper) {
      const calQuat = new THREE.Quaternion();
      const calScale = new THREE.Vector3();
      const calPos = new THREE.Vector3();
      existingCaliper.updateMatrixWorld(true);
      existingCaliper.getWorldPosition(calPos);
      existingCaliper.getWorldQuaternion(calQuat);
      existingCaliper.getWorldScale(calScale);
      existingCaliper.removeFromParent();
      existingCaliper.position.copy(calPos).sub(worldPos);
      existingCaliper.quaternion.copy(calQuat);
      existingCaliper.scale.copy(calScale);
      caliperGroup.add(existingCaliper);
    }
    steerPivot.add(caliperGroup);

    extraRearWheels.push({
      mirrorIdx: td.mirrorIdx,
      rig: {
        id: td.id,
        isFront: false,
        isLeft: td.isLeft,
        radius: measuredRadius,
        restMountY: mount.position.y,
        mount,
        steerPivot,
        spinHub,
        caliper: caliperGroup,
      },
    });
  }

  // Locate steering wheel before moving remaining chassis subtree into chassisSpringGroup
  const steeringWheel = findObjectByNames(parsedRoot, ['steering_wheel', 'STEER']);

  // Move everything left in parsedRoot (body, glass, aero, interior, steering) into chassisSpringGroup!
  while (parsedRoot.children.length > 0) {
    chassisSpringGroup.add(parsedRoot.children[0]);
  }

  // Classify every mesh into semantic material slots & configure clean shadow flags
  let triangleCount = 0;
  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh) return;

    const geom = mesh.geometry;
    if (geom.index) triangleCount += Math.round(geom.index.count / 3);
    else if (geom.attributes.position) triangleCount += Math.round(geom.attributes.position.count / 3);

    if (slotMeshes.brakeCaliper.includes(mesh) || slotMeshes.chrome.includes(mesh)) return;

    const slot = classifyMeshSlot(mesh);
    slotMeshes[slot].push(mesh);

    mesh.castShadow = slot !== 'glass' && slot !== 'headlight' && slot !== 'taillight';
    mesh.receiveShadow = slot !== 'headlight' && slot !== 'taillight' && slot !== 'brakeRotor';
    if (slot === 'glass') {
      mesh.renderOrder = 3;
    }
  });

  // Measure real-world dims & wheelbase/track
  root.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(root);
  const size = new THREE.Vector3();
  box.getSize(size);

  const wheelbase = Math.abs(builtWheels.rl.mount.position.z - builtWheels.fl.mount.position.z);
  const trackWidth = Math.abs(builtWheels.fr.mount.position.x - builtWheels.fl.mount.position.x);
  const baseSteerQuat = steeringWheel ? steeringWheel.quaternion.clone() : null;
  const steerAxis = (opts.steerSpinAxis ?? new THREE.Vector3(0, 1, 0)).clone().normalize();
  const tmpQuat = new THREE.Quaternion();

  const applyMaterialPack = (slots: CarMaterialSlots): void => {
    const resolved: Record<CarMaterialSlotName, THREE.Material> = {
      bodyPaint: slots.bodyPaint,
      carbonTrim: slots.carbonTrim,
      glass: slots.glass,
      rim: slots.rim,
      brakeRotor: slots.brakeRotor,
      brakeCaliper: slots.brakeCaliper,
      tire: slots.tire,
      headlight: slots.headlight,
      taillight: slots.taillight,
      interiorLeather: slots.interiorLeather,
      chrome: slots.chrome ?? slots.rim,
      darkTrim: slots.darkTrim ?? slots.carbonTrim,
      badgeYellow: slots.badgeYellow ?? slots.brakeCaliper,
      interiorAccent: slots.interiorAccent ?? slots.bodyPaint,
      interiorCarpet: slots.interiorCarpet ?? slots.interiorLeather,
      engineRed: slots.engineRed ?? slots.bodyPaint,
      engineAlloy: slots.engineAlloy ?? slots.rim,
    };

    for (const [slotName, meshes] of Object.entries(slotMeshes) as Array<[CarMaterialSlotName, THREE.Mesh[]]>) {
      const mat = resolved[slotName];
      for (const m of meshes) {
        m.material = mat;
      }
    }
  };

  const updateKinematics: StandardCarRig['updateKinematics'] = ({
    steerAngle,
    wheelSpinRad,
    pitchRad,
    rollRad,
    heaveMeters,
  }) => {
    let leftAngle = steerAngle;
    let rightAngle = steerAngle;
    if (Math.abs(steerAngle) > 1e-4) {
      const turnRadius = wheelbase / Math.tan(Math.abs(steerAngle));
      const inner = Math.atan(wheelbase / Math.max(1.2, turnRadius - trackWidth * 0.5));
      const outer = Math.atan(wheelbase / (turnRadius + trackWidth * 0.5));
      if (steerAngle > 0) {
        leftAngle = inner;
        rightAngle = outer;
      } else {
        leftAngle = -outer;
        rightAngle = -inner;
      }
    }

    builtWheels.fl.mount.position.y = builtWheels.fl.restMountY;
    builtWheels.fr.mount.position.y = builtWheels.fr.restMountY;
    builtWheels.rl.mount.position.y = builtWheels.rl.restMountY;
    builtWheels.rr.mount.position.y = builtWheels.rr.restMountY;

    builtWheels.fl.steerPivot.rotation.set(0, leftAngle, 0);
    builtWheels.fr.steerPivot.rotation.set(0, rightAngle, 0);
    builtWheels.rl.steerPivot.rotation.set(0, 0, 0);
    builtWheels.rr.steerPivot.rotation.set(0, 0, 0);

    builtWheels.fl.spinHub.rotation.x = wheelSpinRad;
    builtWheels.fr.spinHub.rotation.x = wheelSpinRad;
    builtWheels.rl.spinHub.rotation.x = wheelSpinRad;
    builtWheels.rr.spinHub.rotation.x = wheelSpinRad;
    for (const extra of extraRearWheels) {
      extra.rig.mount.position.y = extra.rig.restMountY;
      extra.rig.steerPivot.rotation.set(0, 0, 0);
      extra.rig.spinHub.rotation.x = wheelSpinRad;
    }

    chassisSpringGroup.rotation.x = pitchRad;
    chassisSpringGroup.rotation.z = rollRad;
    chassisSpringGroup.position.y = heaveMeters;

    if (steeringWheel && baseSteerQuat) {
      tmpQuat.setFromAxisAngle(steerAxis, steerAngle * 2.2);
      steeringWheel.quaternion.copy(baseSteerQuat).multiply(tmpQuat);
    }
  };

  const wheelList: readonly WheelRig[] = [builtWheels.fl, builtWheels.fr, builtWheels.rl, builtWheels.rr];

  const updateSuspension6DOF: StandardCarRig['updateSuspension6DOF'] = ({
    wheels,
    steerAngle,
    pitchRad,
    rollRad,
    heaveMeters,
  }) => {
    for (let i = 0; i < 4; i++) {
      const wr = wheelList[i];
      const ws = wheels[i];
      // Clamp visual suspension excursion slightly inside wheel arch clearance so tire never clips fender!
      const visualOffset = Math.max(-0.045, Math.min(0.032, ws.hubOffsetY));
      wr.mount.position.y = wr.restMountY + visualOffset;
      const camberSign = wr.isLeft ? -1 : 1;
      wr.steerPivot.rotation.set(0, ws.steerRad, ws.camberRad * camberSign);
      wr.spinHub.rotation.x = ws.rotationRad;
    }
    for (const extra of extraRearWheels) {
      const ws = wheels[extra.mirrorIdx];
      const visualOffset = Math.max(-0.045, Math.min(0.032, ws.hubOffsetY));
      extra.rig.mount.position.y = extra.rig.restMountY + visualOffset;
      const camberSign = extra.rig.isLeft ? -1 : 1;
      extra.rig.steerPivot.rotation.set(0, 0, ws.camberRad * camberSign);
      extra.rig.spinHub.rotation.x = ws.rotationRad;
    }

    chassisSpringGroup.rotation.x = pitchRad;
    chassisSpringGroup.rotation.z = rollRad;
    chassisSpringGroup.position.y = heaveMeters;

    if (steeringWheel && baseSteerQuat) {
      tmpQuat.setFromAxisAngle(steerAxis, steerAngle * 2.4);
      steeringWheel.quaternion.copy(baseSteerQuat).multiply(tmpQuat);
    }
  };

  return {
    modelId: opts.modelId,
    root,
    chassisSpringGroup,
    wheels: builtWheels,
    steeringWheel,
    realDims: [Number(size.x.toFixed(3)), Number(size.y.toFixed(3)), Number(size.z.toFixed(3))],
    wheelbase,
    trackWidth,
    slotMeshes,
    triangleCount,
    applyMaterialPack,
    updateKinematics,
    updateSuspension6DOF,
  };
}
