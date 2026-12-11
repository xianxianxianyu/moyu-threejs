import * as THREE from 'three';
import type { StaticMergeProxy } from '@/runtime';
import type { BuiltHypercarScene } from './scene';
import type { TrackReflectorHandle } from './reflector';
import { BRIEF } from './brief';

export interface GateCheck {
  id: string;
  pass: boolean;
  detail: string;
}

export interface GateReport {
  round: string;
  pass: boolean;
  checks: GateCheck[];
}

/**
 * Programmatic R1–R7 geometric, contact, scale, reflector & lossless-proxy machine gates.
 */
export function runHypercarGates(
  built: BuiltHypercarScene,
  opts: {
    reflector?: TrackReflectorHandle | null;
    proxy?: StaticMergeProxy | null;
  } = {},
): GateReport {
  const checks: GateCheck[] = [];

  // 1. Inventory & realDims scale check (<= 5% error)
  const carSpec = BRIEF.inventory[0];
  const [w, h, l] = built.car.realDims;
  const maxDimErr = Math.max(
    Math.abs(w - carSpec.realDims[0]) / carSpec.realDims[0],
    Math.abs(h - carSpec.realDims[1]) / carSpec.realDims[1],
    Math.abs(l - carSpec.realDims[2]) / carSpec.realDims[2],
  );
  checks.push({
    id: 'car-real-dims',
    pass: maxDimErr <= 0.05,
    detail: `actual=[${w},${h},${l}]m vs brief=${JSON.stringify(carSpec.realDims)}m (err=${(maxDimErr * 100).toFixed(2)}%)`,
  });

  // 2. Four-wheel exact vertex-level ground contact check (|minY| <= 0.02 m — immune to rotated-OBB inflation)
  built.car.root.updateMatrixWorld(true);
  const wheelContactDetails: string[] = [];
  let maxWheelDy = 0;
  const tmpV = new THREE.Vector3();
  for (const wRig of Object.values(built.car.wheels)) {
    let tireMesh: THREE.Mesh | null = null;
    wRig.spinHub.traverse((o) => {
      if (!tireMesh && (o as THREE.Mesh).isMesh && /^tire(_\d+)?$/i.test(o.name)) {
        tireMesh = o as THREE.Mesh;
      }
    });
    if (!tireMesh) continue;
    const posAttr = (tireMesh as THREE.Mesh).geometry.attributes.position;
    const matW = (tireMesh as THREE.Mesh).matrixWorld;
    let minY = Infinity;
    for (let i = 0; i < posAttr.count; i++) {
      tmpV.fromBufferAttribute(posAttr, i).applyMatrix4(matW);
      if (tmpV.y < minY) minY = tmpV.y;
    }
    const dy = Math.abs(minY);
    if (dy > maxWheelDy) maxWheelDy = dy;
    wheelContactDetails.push(`${wRig.id}:${minY.toFixed(4)}m`);
  }
  checks.push({
    id: 'four-wheel-contact',
    pass: maxWheelDy <= 0.02 && wheelContactDetails.length === 4,
    detail: `${wheelContactDetails.join(', ')} (max|dy|=${maxWheelDy.toFixed(4)}m)`,
  });

  // 3. Semantic car material slot coverage (all 10 core slots populated)
  const coreSlots = [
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
  ] as const;
  const emptySlots = coreSlots.filter((s) => built.car.slotMeshes[s].length === 0);
  checks.push({
    id: 'car-slot-coverage',
    pass: emptySlots.length === 0,
    detail: emptySlots.length === 0 ? '10/10 core car material slots bound' : `Missing: ${emptySlots.join(',')}`,
  });

  // 4. Multi-receiver reflector WebGL2 safety (`receiverDrawsInPass === 0`)
  if (opts.reflector) {
    checks.push({
      id: 'reflector-no-feedback',
      pass: opts.reflector.stats.receiverDrawsInPass === 0 && opts.reflector.stats.receivers > 0,
      detail: `receivers=${opts.reflector.stats.receivers}, receiverDrawsInPass=${opts.reflector.stats.receiverDrawsInPass}`,
    });
  }

  // 5. Lossless StaticMergeProxy check (`sourceTriangles === proxyTriangles`)
  if (opts.proxy) {
    const s = opts.proxy.stats;
    checks.push({
      id: 'lossless-merge-proxy',
      pass: s.sourceTriangles === s.proxyTriangles,
      detail: `draws ${s.sourceDrawables}->${s.proxyDrawables}, tris ${s.sourceTriangles}===${s.proxyTriangles}`,
    });
  }

  return {
    round: built.round,
    pass: checks.every((c) => c.pass),
    checks,
  };
}
