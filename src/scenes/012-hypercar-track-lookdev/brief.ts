import briefJson from './brief.json';

export interface CameraSpec {
  readonly label: string;
  readonly pos: [number, number, number];
  readonly target: [number, number, number];
  readonly fov: number;
}

export interface SceneBrief {
  readonly id: string;
  readonly title: string;
  readonly units: string;
  readonly styleProfile: string;
  readonly references: ReadonlyArray<{ id: string; path: string; angle: string }>;
  readonly inventory: ReadonlyArray<{
    id: string;
    asset: string;
    realDims: [number, number, number];
    contact: 'flush' | 'rooted';
    support: string;
    anchor: [number, number, number];
  }>;
  readonly cameras: {
    readonly hero: CameraSpec;
    readonly chase: CameraSpec;
    readonly wheel: CameraSpec;
    readonly hood: CameraSpec;
    readonly overview: CameraSpec;
  };
}

export const BRIEF = briefJson as unknown as SceneBrief;
