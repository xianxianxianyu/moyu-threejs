import briefJson from './brief.json';
import type { StairwaySpec, PedestalSpec, TerraceSpec } from '../../assets/wukong7r/stoneStairway';
import type { BambooSpec } from '../../assets/wukong7r/bambooGrove';

export type Vec3 = [number, number, number];
export type ViewName = 'hero' | 'top45' | 'closeup';
export const VIEWS: ViewName[] = ['hero', 'top45', 'closeup'];

export interface BriefElement {
  id: string; asset: string; count: number; support: string;
  dims?: Vec3 | null; pos?: Vec3; rotY?: number; contact?: 'flush' | 'rooted'; rule?: string; note?: string; since?: string;
  instances?: unknown[];
}
export interface LanternInstance { name: string; pos: Vec3 }
export interface PineInstance { name: string; pos: [number, null, number]; height: number; lean: [number, number]; seed: number }
export interface BoulderInstance { name: string; pos: [number, null, number]; scale: number; seed: number }
export type BambooInstance = BambooSpec & { name: string };
export interface CameraSpec { pos: Vec3; target: Vec3; fov: number }

export interface Brief {
  id: string;
  layout: { plaza: { y: number; zFront: number; halfWidth: number }; stairway: StairwaySpec; footPedestals: PedestalSpec; terrace: TerraceSpec };
  elements: BriefElement[];
  focalSet: string[];
  cameras: Record<ViewName, CameraSpec>;
}

/** The spatial brief, typed once at the JSON boundary. */
export const BRIEF = briefJson as unknown as Brief;
export const ELEMENT: Record<string, BriefElement> = Object.fromEntries(BRIEF.elements.map((e) => [e.id, e]));
