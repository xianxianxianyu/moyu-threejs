import briefJson from './brief.json';

export interface CameraSpec {
  readonly label: string;
  readonly pos: readonly [number, number, number];
  readonly target: readonly [number, number, number];
  readonly fov: number;
}

export interface ReferenceSpec {
  readonly id: string;
  readonly role: string;
  readonly resolution: string;
  readonly path: string;
}

export interface InventorySpec {
  readonly id: string;
  readonly label: string;
  readonly dims: readonly [number, number, number];
  readonly support: string;
  readonly contact: 'flush' | 'rooted';
}

export interface PagodaBrief {
  readonly id: string;
  readonly title: string;
  readonly styleProfile: string;
  readonly units: string;
  readonly references: readonly ReferenceSpec[];
  readonly inventory: readonly InventorySpec[];
  readonly focalSet: readonly string[];
  readonly cameras: {
    readonly hero: CameraSpec;
    readonly closeup: CameraSpec;
    readonly walkway: CameraSpec;
    readonly top45: CameraSpec;
    readonly overview: CameraSpec;
  };
}

export const BRIEF = briefJson as unknown as PagodaBrief;
