import briefJson from './brief.json';

export type Vec3 = [number, number, number];
export type Round = 'r1' | 'r2' | 'r3' | 'r4' | 'r5' | 'r6' | 'r7';
export type ViewName = 'hero' | 'closeup' | 'top45' | 'overview' | 'pagodaLow';

export interface CameraSpec {
  pos: Vec3;
  target: Vec3;
  fov: number;
}

export interface InventoryItem {
  id: string;
  asset: string;
  contact: 'flush' | 'rooted';
  pos: Vec3;
  dims: Vec3;
}

export interface ThunderclapBrief {
  id: string;
  title: string;
  styleProfile: string;
  units: string;
  references: Array<{
    id: string;
    path: string;
    resolution: string;
    angle: string;
    screened: boolean;
  }>;
  layout: {
    gateTerraceY: number;
    courtyardY: number;
    hallTerraceY: number;
    pagodaTerraceY: number;
    axisZ: Record<string, number>;
  };
  focalSet: string[];
  cameras: Record<ViewName, CameraSpec>;
  inventory: InventoryItem[];
}

export const BRIEF = briefJson as unknown as ThunderclapBrief;

const ROUND_NUM: Record<Round, number> = { r1: 1, r2: 2, r3: 3, r4: 4, r5: 5, r6: 6, r7: 7 };
export const atLeast = (round: Round, n: number): boolean => ROUND_NUM[round] >= n;
