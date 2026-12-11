import briefJson from './brief.json';

export interface CameraSpec {
  pos: [number, number, number];
  target: [number, number, number];
  fov: number;
}

export interface InventoryItem {
  id: string;
  asset: string;
  contact: 'flush' | 'rooted';
  pos: [number, number, number];
  dims: [number, number, number];
}

export interface ReferenceItem {
  id: string;
  path: string;
  resolution: string;
  angle: string;
  screened: boolean;
}

export interface BattlefieldBrief {
  id: string;
  title: string;
  styleProfile: string;
  units: string;
  references: ReferenceItem[];
  layout: {
    streetWidth: number;
    corridorLength: number;
    axisZ: Record<string, number>;
  };
  focalSet: string[];
  cameras: {
    hero: CameraSpec;
    closeup: CameraSpec;
    flank: CameraSpec;
    overlook: CameraSpec;
    overview: CameraSpec;
  };
  inventory: InventoryItem[];
}

export const BRIEF = briefJson as unknown as BattlefieldBrief;
