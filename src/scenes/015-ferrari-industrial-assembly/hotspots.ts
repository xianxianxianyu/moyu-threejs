import * as THREE from 'three';
import { MeshBasicNodeMaterial } from 'three/webgpu';
import type { ArticulatedRigSolver } from '@/runtime';

export interface AssemblyHotspotsHandle {
  readonly root: THREE.Group;
  setVisible(visible: boolean): void;
  update(timeSec: number, solver: ArticulatedRigSolver, camera: THREE.Camera): void;
  /** Handle pointer move for hover glow & floating tooltip. Returns hovered jointId or null. */
  onPointerMove(clientX: number, clientY: number, camera: THREE.Camera, dom: HTMLElement): string | null;
  /** Handle click (only when pointer did not orbit-drag) to toggle clicked pin or 3D car panel. */
  onClick(clientX: number, clientY: number, camera: THREE.Camera, dom: HTMLElement): string | null;
  dispose(): void;
}

interface PinEntry {
  readonly id: string;
  readonly label: string;
  readonly baseLocal: THREE.Vector3;
  readonly explodeOffset: THREE.Vector3;
  readonly group: THREE.Group;
  readonly outerRing: THREE.Mesh;
  readonly innerCore: THREE.Mesh;
  readonly hitProxy: THREE.Mesh;
  readonly ringMat: MeshBasicNodeMaterial;
  readonly coreMat: MeshBasicNodeMaterial;
}

/**
 * Interactive 3D Raycast Hotspots for Level 2 Industrial Assembly Inspection:
 * - Clean subtle pulsing brushed-gold metallic pin markers hovering on Left Door, Right Door,
 *   Front Frunk, Rear V8 Engine Deck, and Active Rear Wing.
 * - Clicking either the 3D pin OR the articulated car panel mesh itself smoothly toggles it!
 * - Automatically hidden in Drive Mode or clean photographic `?hud=0` capture mode.
 */
export function createAssemblyHotspots(
  solver: ArticulatedRigSolver,
  carRoot: THREE.Object3D,
  manifestJoints: ReadonlyArray<{
    readonly id: string;
    readonly nodeName: string;
    readonly label: string;
    readonly hotspotLocal: readonly [number, number, number];
    readonly explodeOffsetM: readonly [number, number, number];
  }>,
  tooltipEl: HTMLElement | null,
): AssemblyHotspotsHandle {
  const root = new THREE.Group();
  root.name = 'level2_assembly_hotspots';

  const ringGeo = new THREE.RingGeometry(0.028, 0.042, 24);
  const coreGeo = new THREE.CircleGeometry(0.017, 18);
  const hitGeo = new THREE.SphereGeometry(0.095, 10, 10);

  const hitMat = new THREE.MeshBasicMaterial({ visible: false });
  const pins: PinEntry[] = [];
  const hitTargets: THREE.Object3D[] = [];
  const nodeNameToJointId = new Map<string, string>();
  const disposables: Array<{ dispose(): void }> = [ringGeo, coreGeo, hitGeo, hitMat];

  for (const j of manifestJoints) {
    nodeNameToJointId.set(j.nodeName, j.id);

    const ringMat = new MeshBasicNodeMaterial();
    ringMat.name = `hotspot/ring_${j.id}`;
    ringMat.color = new THREE.Color('#f0c878');
    ringMat.transparent = true;
    ringMat.opacity = 0.86;
    ringMat.side = THREE.DoubleSide;
    ringMat.depthTest = false;
    ringMat.depthWrite = false;
    disposables.push(ringMat);

    const coreMat = new MeshBasicNodeMaterial();
    coreMat.name = `hotspot/core_${j.id}`;
    coreMat.color = new THREE.Color('#ffffff');
    coreMat.transparent = true;
    coreMat.opacity = 0.94;
    coreMat.side = THREE.DoubleSide;
    coreMat.depthTest = false;
    coreMat.depthWrite = false;
    disposables.push(coreMat);

    const group = new THREE.Group();
    group.name = `hotspot_pin_${j.id}`;
    group.position.set(j.hotspotLocal[0], j.hotspotLocal[1], j.hotspotLocal[2]);

    const outerRing = new THREE.Mesh(ringGeo, ringMat);
    outerRing.renderOrder = 20;
    group.add(outerRing);

    const innerCore = new THREE.Mesh(coreGeo, coreMat);
    innerCore.renderOrder = 21;
    group.add(innerCore);

    const hitProxy = new THREE.Mesh(hitGeo, hitMat);
    hitProxy.userData.hotspotJointId = j.id;
    hitProxy.userData.hotspotLabel = j.label;
    group.add(hitProxy);

    root.add(group);
    hitTargets.push(hitProxy);

    pins.push({
      id: j.id,
      label: j.label,
      baseLocal: new THREE.Vector3(j.hotspotLocal[0], j.hotspotLocal[1], j.hotspotLocal[2]),
      explodeOffset: new THREE.Vector3(j.explodeOffsetM[0], j.explodeOffsetM[1], j.explodeOffsetM[2]),
      group,
      outerRing,
      innerCore,
      hitProxy,
      ringMat,
      coreMat,
    });
  }

  // Also collect direct car panel meshes for intuitive click-on-door / click-on-hood / click-on-deck interaction
  const panelMeshes: THREE.Object3D[] = [];
  for (const j of manifestJoints) {
    const pivot = carRoot.getObjectByName(j.nodeName);
    if (!pivot) continue;
    pivot.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        obj.userData.panelJointId = j.id;
        panelMeshes.push(obj);
      }
    });
  }

  const raycaster = new THREE.Raycaster();
  const ndc = new THREE.Vector2();
  let hoveredId: string | null = null;
  let visible = true;

  const setNdc = (clientX: number, clientY: number, dom: HTMLElement): void => {
    const rect = dom.getBoundingClientRect();
    ndc.x = ((clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1;
    ndc.y = -((clientY - rect.top) / Math.max(1, rect.height)) * 2 + 1;
  };

  const pickJoint = (clientX: number, clientY: number, camera: THREE.Camera, dom: HTMLElement): string | null => {
    if (!visible) return null;
    setNdc(clientX, clientY, dom);
    raycaster.setFromCamera(ndc, camera);

    // Priority 1: Direct hit on pulsing 3D metallic hotspot pin
    const pinHits = raycaster.intersectObjects(hitTargets, false);
    if (pinHits.length > 0) {
      return (pinHits[0].object.userData.hotspotJointId as string) ?? null;
    }

    // Priority 2: Direct click on the 3D panel mesh itself (door, hood, engine deck, active wing)
    const panelHits = raycaster.intersectObjects(panelMeshes, false);
    if (panelHits.length > 0) {
      const id = panelHits[0].object.userData.panelJointId as string | undefined;
      if (id) return id;
    }

    return null;
  };

  return {
    root,
    setVisible(v: boolean) {
      visible = v;
      root.visible = v;
      if (!v && tooltipEl) {
        tooltipEl.style.opacity = '0';
      }
    },
    update(timeSec: number, s: ArticulatedRigSolver, camera: THREE.Camera) {
      if (!visible) return;
      const explode = s.getExplodeValue();
      const chassisLift = explode * 0.28;

      for (let i = 0; i < pins.length; i++) {
        const pin = pins[i];
        const openVal = s.getJointValue(pin.id);
        const isHovered = hoveredId === pin.id;
        const isOpen = openVal > 0.35;

        pin.group.position.set(
          pin.baseLocal.x + pin.explodeOffset.x * explode,
          pin.baseLocal.y + pin.explodeOffset.y * explode + chassisLift,
          pin.baseLocal.z + pin.explodeOffset.z * explode,
        );
        // Billboard cleanly toward camera so rings always read crisp from every orbit angle
        pin.group.quaternion.copy(camera.quaternion);

        const pulse = 1.0 + Math.sin(timeSec * 3.1 + i * 1.15) * 0.14;
        const scale = (isHovered ? 1.28 : 1.0) * pulse;
        pin.outerRing.scale.setScalar(scale);
        pin.innerCore.scale.setScalar(isHovered ? 1.18 : 0.92);

        if (isHovered) {
          pin.ringMat.color.set('#ffffff');
          pin.coreMat.color.set('#ff4550');
          pin.ringMat.opacity = 0.98;
        } else if (isOpen) {
          pin.ringMat.color.set('#ff646d');
          pin.coreMat.color.set('#ffe4e6');
          pin.ringMat.opacity = 0.90;
        } else {
          pin.ringMat.color.set('#f0c878');
          pin.coreMat.color.set('#ffffff');
          pin.ringMat.opacity = 0.80;
        }
      }
    },
    onPointerMove(clientX: number, clientY: number, camera: THREE.Camera, dom: HTMLElement): string | null {
      const id = pickJoint(clientX, clientY, camera, dom);
      hoveredId = id;
      dom.style.cursor = id ? 'pointer' : '';
      if (tooltipEl) {
        if (id) {
          const pin = pins.find((p) => p.id === id);
          const open = solver.getJointTarget(id) > 0.5;
          tooltipEl.textContent = `${pin?.label ?? id} · Click to ${open ? 'Close' : 'Open'}`;
          tooltipEl.style.left = `${clientX + 14}px`;
          tooltipEl.style.top = `${clientY - 12}px`;
          tooltipEl.style.opacity = '1';
        } else {
          tooltipEl.style.opacity = '0';
        }
      }
      return id;
    },
    onClick(clientX: number, clientY: number, camera: THREE.Camera, dom: HTMLElement): string | null {
      const id = pickJoint(clientX, clientY, camera, dom);
      if (id) {
        solver.toggleJoint(id);
      }
      return id;
    },
    dispose() {
      for (const d of disposables) d.dispose();
    },
  };
}
