import type * as THREE from 'three/webgpu';
import type { Node } from 'three/webgpu';

type F = Node<'float'>;
type V3 = Node<'vec3'>;

/**
 * Q3 Style Operator Contracts (`photoreal-gritty` — Battlefield / tactical realism archetype).
 *
 * Typed operator slot ready for Scene 007+. Implementations will be lifted here when a focused
 * Q3 craft worker proves them against R4 LookDev and R6/R7 dual-backend gates.
 */

export interface ConcreteSpallFractureParams {
  P: V3;
  N: V3;
  occ: F;
  curvature: F;
  albedo: V3;
  rebarColor: V3;
  damageIntensity: number;
}

export interface ConcreteSpallFractureResult {
  albedo: V3;
  roughness: F;
  metalness: F;
  height: F;
  spallMask: F;
}

export type ConcreteSpallFractureOp = (params: ConcreteSpallFractureParams) => ConcreteSpallFractureResult;

export interface SmokeMieScatterParams {
  worldPos: V3;
  cameraPos: V3;
  sunDir: V3;
  anisotropyG: number;
  smokeDensity: F;
  ashTint: V3;
  sunScatterTint: V3;
}

export interface SmokeMieScatterResult {
  color: V3;
  opacity: F;
}

export type SmokeMieScatterOp = (params: SmokeMieScatterParams) => SmokeMieScatterResult;

export interface RubbleScatterParams {
  seed: number;
  count: number;
  footprintRadius: number;
  heightField: (x: number, z: number) => number;
  chunkScaleRange: [number, number];
}

export interface RubbleScatterInstance {
  position: THREE.Vector3;
  quaternion: THREE.Quaternion;
  scale: THREE.Vector3;
  seed01: number;
}

export type RubbleScatterOp = (params: RubbleScatterParams) => RubbleScatterInstance[];

export interface PhotorealGrittyOpsContract {
  concreteSpallFracture: ConcreteSpallFractureOp;
  smokeMieScatter: SmokeMieScatterOp;
  rubbleScatter: RubbleScatterOp;
}

/** Planned Q3 operator catalog for the `photoreal-gritty` style profile (ready for Scene 007+). */
export const PHOTOREAL_GRITTY_PLANNED_OPS = [
  'concreteSpallFracture',
  'smokeMieScatter',
  'rubbleScatter',
] as const;

export type PhotorealGrittyOpName = (typeof PHOTOREAL_GRITTY_PLANNED_OPS)[number];
