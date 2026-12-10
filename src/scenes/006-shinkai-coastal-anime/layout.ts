import * as THREE from 'three/webgpu';
import briefJson from './brief.json';
import { MaterialLibrary } from '@/assets/anime6r/materials';
import { buildWhitebox } from './whitebox';

export type Brief = typeof briefJson;
export const brief: Brief = briefJson;
export type Round = 'r1' | 'r2' | 'r3' | 'r4' | 'r5' | 'r6' | 'r7';

export function roundStage(round: Round): number {
  return Number(round.slice(1));
}

export type ModularWorldBuilder = (brief: Brief, lib: MaterialLibrary) => THREE.Group;

let modularBuilder: ModularWorldBuilder | null = null;

/** Registered by R2 modular assembly so R1 stays pure whitebox and R2+ swaps in real parametric assets. */
export function registerModularBuilder(fn: ModularWorldBuilder): void {
  modularBuilder = fn;
}

export function buildWorld(round: Round, lib: MaterialLibrary): THREE.Group {
  if (round === 'r1' || !modularBuilder) {
    return buildWhitebox(brief, lib);
  }
  return modularBuilder(brief, lib);
}
