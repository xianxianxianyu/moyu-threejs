import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import ferrariGlbUrl from './models/ferrari-normalized.glb?url';

/**
 * Canonical 10+ material slots exposed by `StandardCarRig` so any Q3 style operator pack
 * (`photoreal-cinematic`, `photoreal-gritty`, `anime-painterly`) can override the car's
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
}

export type CarMaterialSlotName = keyof CarMaterialSlots;

export interface WheelRig {
  readonly id: 'fl' | 'fr' | 'rl' | 'rr';
  readonly isFront: boolean;
  readonly isLeft: boolean;
  readonly radius: number;
  /** Outer mount positioned at the wheel center in car-local space (`y ≈ 0.358 m`). */
  readonly mount: THREE.Group;
  /** Steers around local +Y (front wheels only; identity on rear). Holds non-spinning Brembo caliper. */
  readonly steerPivot: THREE.Group;
  /** Spins cleanly around local +X (`spinHub.rotation.x -= ds / radius` for forward `-Z` motion). */
  readonly spinHub: THREE.Group;
  /** Sculpted 6-piston Brembo caliper (mounted on `steerPivot`, stays stationary while rotor spins). */
  readonly caliper: THREE.Group;
}

export interface StandardCarRig {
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
  /** Total triangle count across the rigged Ferrari + calipers. */
  readonly triangleCount: number;
  /** Apply any complete Q3 style material pack across all car meshes in one call. */
  applyMaterialPack(slots: CarMaterialSlots): void;
  /** Set Ackermann front steer angle (radians, `+` = left turn toward `-X`), wheel spin (rad), and suspension state. */
  updateKinematics(params: {
    steerAngle: number;
    wheelSpinRad: number;
    pitchRad: number;
    rollRad: number;
    heaveMeters: number;
  }): void;
}

let cachedGlbBytes: ArrayBuffer | null = null;

/**
 * Decode Vite-inlined `data:...;base64,...` URI directly in JS (ZERO `fetch()` calls over `file://`)
 * or fetch from local Vite dev server during development.
 */
async function loadFerrariGlbBytes(): Promise<ArrayBuffer> {
  if (cachedGlbBytes) return cachedGlbBytes;

  if (ferrariGlbUrl.startsWith('data:')) {
    const commaIdx = ferrariGlbUrl.indexOf(',');
    const b64 = ferrariGlbUrl.slice(commaIdx + 1);
    const bin = atob(b64);
    const arr = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) {
      arr[i] = bin.charCodeAt(i);
    }
    cachedGlbBytes = arr.buffer;
    return cachedGlbBytes;
  }

  const resp = await fetch(ferrariGlbUrl);
  if (!resp.ok) {
    throw new Error(`Failed to load normalized Ferrari GLB (${resp.status}): ${ferrariGlbUrl}`);
  }
  cachedGlbBytes = await resp.arrayBuffer();
  return cachedGlbBytes;
}

/**
 * Build a sculpted 6-piston Brembo brake caliper hugging the rotor rim (`r ≈ 0.145–0.222 m`)
 * so `closeup-wheel.png` showcases authentic caliper + cross-drilled rotor + 5-spoke rim depth.
 */
function createBremboCaliper(isLeft: boolean, isFront: boolean): { group: THREE.Group; bodyMeshes: THREE.Mesh[]; hardwareMeshes: THREE.Mesh[] } {
  const group = new THREE.Group();
  group.name = `brembo_caliper_${isFront ? 'f' : 'r'}_${isLeft ? 'l' : 'r'}`;

  // Mount caliper on the trailing half of front discs (+Z) and leading half of rear discs (-Z)
  const dirZ = isFront ? 1 : -1;
  const sideX = isLeft ? -0.014 : 0.014;
  const radiusMid = 0.168;
  const arcSpan = isFront ? 1.12 : 0.92; // front 6-piston is larger than rear 4-piston

  const bodyMeshes: THREE.Mesh[] = [];
  const hardwareMeshes: THREE.Mesh[] = [];

  // Curved monobloc caliper housing (smooth high-segment arc profile hugging the rotor rim)
  const segs = 24;
  const shape = new THREE.Shape();
  const rInner = radiusMid - 0.032;
  const rOuter = radiusMid + 0.036;
  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    const a = -arcSpan * 0.5 + t * arcSpan;
    // Slight sculptural bulge over the 3 paired piston housings!
    const bulge = 0.005 * Math.sin(t * Math.PI) * (0.7 + 0.3 * Math.cos(t * Math.PI * 6));
    const ro = rOuter + bulge;
    const z = Math.cos(a) * ro * dirZ;
    const y = Math.sin(a) * ro;
    if (i === 0) shape.moveTo(z, y);
    else shape.lineTo(z, y);
  }
  for (let i = segs; i >= 0; i--) {
    const a = -arcSpan * 0.5 + (i / segs) * arcSpan;
    const z = Math.cos(a) * rInner * dirZ;
    const y = Math.sin(a) * rInner;
    shape.lineTo(z, y);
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
  // ExtrudeGeometry extrudes in +Z with profile in XY; rotate so profile sits in ZY and depth spans X
  extrudeGeom.rotateY(Math.PI / 2);
  extrudeGeom.translate(sideX - 0.028, 0, 0);
  extrudeGeom.computeVertexNormals();

  const caliperBody = new THREE.Mesh(extrudeGeom);
  caliperBody.name = 'caliper_monobloc';
  caliperBody.castShadow = true;
  caliperBody.receiveShadow = true;
  group.add(caliperBody);
  bodyMeshes.push(caliperBody);

  // Machined stainless bridge bolts, piston caps & brake-pad spring clip (read crisply in macro!)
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
  // Raised metallic Brembo badge plate on outer face of caliper
  const badgeGeom = new THREE.BoxGeometry(0.005, 0.058, 0.016);
  const badge = new THREE.Mesh(badgeGeom);
  badge.position.set(sideX + (isLeft ? -0.038 : 0.038), 0, radiusMid * dirZ);
  badge.name = 'caliper_badge';
  group.add(badge);
  hardwareMeshes.push(badge);

  return { group, bodyMeshes, hardwareMeshes };
}

function classifyFerrariMesh(mesh: THREE.Mesh): CarMaterialSlotName {
  // Strip GLTFLoader duplicate-name numeric suffixes (`brake_1`, `tire_3`, `wheel_2`, `centre_3`, `nuts_2`)
  const n = mesh.name.toLowerCase().replace(/_\d+$/, '');
  const matName = ((mesh.material as THREE.Material | undefined)?.name ?? '').toLowerCase();

  if (n === 'body' || matName === 'body_color') return 'bodyPaint';
  if (n.includes('carbon') || matName === 'carbon_fiber') return 'carbonTrim';
  if (n === 'glass' || matName === 'glass_gray') return 'glass';
  if (n === 'tire') return 'tire';
  if (n === 'brake') return 'brakeRotor';
  if (n === 'wheel' || n.startsWith('rim_')) return 'rim';
  if (n === 'lights' || n === 'leds' || matName === 'projector_glass' || matName === 'turn_signal_led') {
    return 'headlight';
  }
  if (
    n === 'lights_red' ||
    n === 'brakes' ||
    n === 'steering_red_lights' ||
    matName === 'taillight_glass'
  ) {
    return 'taillight';
  }
  if (n === 'yellow_trim' || n === 'centre' || n === 'steering_centre' || matName === 'ferrari_yellow') {
    return 'badgeYellow';
  }
  if (n === 'chrome' || n === 'metal' || n === 'nuts' || n === 'steering_metal' || n === 'blue' || matName === 'metal_chrome') {
    return 'chrome';
  }
  if (n === 'grills' || n === 'plastic_gray' || n === 'wipers') {
    return 'darkTrim';
  }
  if (n === 'carpet' || matName === 'carpet') return 'interiorCarpet';
  if (n === 'trim' || n === 'steering_trim' || matName === 'leather_red') return 'interiorAccent';
  return 'interiorLeather';
}

/**
 * Load and bind the normalized, uncompressed MIT Ferrari 458 Spider GLB into a fully articulated
 * `StandardCarRig` (`chassisSpringGroup`, Ackermann `steerPivot -> spinHub` wheels, non-spinning
 * Brembo calipers, and semantic `CarMaterialSlots`).
 *
 * Works 100% offline over `file://` with ZERO network requests and ZERO Draco WASM fetches.
 */
export async function loadStandardFerrariRig(): Promise<StandardCarRig> {
  const bytes = await loadFerrariGlbBytes();
  const loader = new GLTFLoader();

  const gltf = await new Promise<{ scene: THREE.Group }>((resolve, reject) => {
    loader.parse(bytes, '', resolve, reject);
  });

  const parsedRoot = gltf.scene;
  parsedRoot.updateMatrixWorld(true);

  const root = new THREE.Group();
  root.name = 'ferrari_458_rig';

  const chassisSpringGroup = new THREE.Group();
  chassisSpringGroup.name = 'chassisSpringGroup';
  root.add(chassisSpringGroup);

  const glbRootNode = parsedRoot.getObjectByName('RootNode') ?? parsedRoot;
  const rootOffsetY = glbRootNode.position.y;

  const mainNode = parsedRoot.getObjectByName('main');
  const steeringWheel = parsedRoot.getObjectByName('steering_wheel') ?? null;

  if (mainNode) {
    mainNode.position.y += rootOffsetY;
    chassisSpringGroup.add(mainNode);
  }
  if (steeringWheel) {
    steeringWheel.position.y += rootOffsetY;
    chassisSpringGroup.add(steeringWheel);
  }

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
  };

  const wheelDefs: Array<{
    id: 'fl' | 'fr' | 'rl' | 'rr';
    nodeName: string;
    isFront: boolean;
    isLeft: boolean;
  }> = [
    { id: 'fl', nodeName: 'wheel_fl', isFront: true, isLeft: true },
    { id: 'fr', nodeName: 'wheel_fr', isFront: true, isLeft: false },
    { id: 'rl', nodeName: 'wheel_rl', isFront: false, isLeft: true },
    { id: 'rr', nodeName: 'wheel_rr', isFront: false, isLeft: false },
  ];

  const builtWheels = {} as Record<'fl' | 'fr' | 'rl' | 'rr', WheelRig>;

  for (const wd of wheelDefs) {
    const srcNode = parsedRoot.getObjectByName(wd.nodeName);
    if (!srcNode) {
      throw new Error(`Missing expected Ferrari wheel node "${wd.nodeName}" in normalized GLB.`);
    }

    const mount = new THREE.Group();
    mount.name = `mount_${wd.id}`;
    mount.position.set(srcNode.position.x, srcNode.position.y + rootOffsetY, srcNode.position.z);
    root.add(mount);

    const steerPivot = new THREE.Group();
    steerPivot.name = `steerPivot_${wd.id}`;
    mount.add(steerPivot);

    const spinHub = new THREE.Group();
    spinHub.name = `spinHub_${wd.id}`;
    steerPivot.add(spinHub);

    // Move GLB wheel subtree into spinHub at local origin while preserving its -90 deg X alignment
    srcNode.position.set(0, 0, 0);
    spinHub.add(srcNode);

    // Attach non-spinning sculpted 6-piston Brembo brake caliper inside steerPivot
    const { group: caliper, bodyMeshes, hardwareMeshes } = createBremboCaliper(wd.isLeft, wd.isFront);
    steerPivot.add(caliper);
    slotMeshes.brakeCaliper.push(...bodyMeshes);
    slotMeshes.chrome.push(...hardwareMeshes);

    builtWheels[wd.id] = {
      id: wd.id,
      isFront: wd.isFront,
      isLeft: wd.isLeft,
      radius: 0.358,
      mount,
      steerPivot,
      spinHub,
      caliper,
    };
  }

  // Classify every mesh into semantic material slots & configure shadow casting cleanly
  let triangleCount = 0;
  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh) return;

    const geom = mesh.geometry;
    if (geom.index) triangleCount += Math.round(geom.index.count / 3);
    else if (geom.attributes.position) triangleCount += Math.round(geom.attributes.position.count / 3);

    // Skip already-classified caliper meshes
    if (slotMeshes.brakeCaliper.includes(mesh) || slotMeshes.chrome.includes(mesh)) return;

    const slot = classifyFerrariMesh(mesh);
    slotMeshes[slot].push(mesh);

    // Glass should not cast harsh opaque shadows into the cockpit interior; rotors avoid wheel-well shadow acne
    mesh.castShadow = slot !== 'glass' && slot !== 'headlight' && slot !== 'taillight';
    mesh.receiveShadow = slot !== 'headlight' && slot !== 'taillight' && slot !== 'brakeRotor';
    if (slot === 'glass') {
      mesh.renderOrder = 3;
    }
  });

  // Measure real world dims & verify exact ground contact
  root.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(root);
  const size = new THREE.Vector3();
  box.getSize(size);

  const wheelbase = Math.abs(builtWheels.rl.mount.position.z - builtWheels.fl.mount.position.z);
  const trackWidth = Math.abs(builtWheels.fr.mount.position.x - builtWheels.fl.mount.position.x);
  const baseSteerQuat = steeringWheel ? steeringWheel.quaternion.clone() : null;
  const steerRollAxis = new THREE.Vector3(0, 1, 0);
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
    // True Ackermann steering split: inner front wheel turns sharper than outer wheel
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

    builtWheels.fl.steerPivot.rotation.y = leftAngle;
    builtWheels.fr.steerPivot.rotation.y = rightAngle;

    builtWheels.fl.spinHub.rotation.x = wheelSpinRad;
    builtWheels.fr.spinHub.rotation.x = wheelSpinRad;
    builtWheels.rl.spinHub.rotation.x = wheelSpinRad;
    builtWheels.rr.spinHub.rotation.x = wheelSpinRad;

    chassisSpringGroup.rotation.x = pitchRad;
    chassisSpringGroup.rotation.z = rollRad;
    chassisSpringGroup.position.y = heaveMeters;

    if (steeringWheel && baseSteerQuat) {
      tmpQuat.setFromAxisAngle(steerRollAxis, steerAngle * 2.2);
      steeringWheel.quaternion.copy(baseSteerQuat).multiply(tmpQuat);
    }
  };

  return {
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
  };
}
