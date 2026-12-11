import briefJson from './brief.json';

export type AssemblyCameraId = 'hero' | 'engine' | 'exploded' | 'wheel' | 'headlight' | 'rear' | 'driver';
export type AssemblyEnvId = 'studio' | 'sunset';

export interface AssemblyCameraSpec {
  readonly id: AssemblyCameraId;
  readonly label: string;
  readonly fov: number;
  readonly pos: readonly [number, number, number];
  readonly target: readonly [number, number, number];
}

export const ASSEMBLY_CAMERAS = briefJson.cameras as unknown as Readonly<Record<AssemblyCameraId, AssemblyCameraSpec>>;

export const ASSEMBLY_CAMERA_ORDER: ReadonlyArray<AssemblyCameraId> = [
  'hero',
  'engine',
  'exploded',
  'wheel',
  'headlight',
  'rear',
  'driver',
];

export const ASSEMBLY_BRIEF = briefJson;
