import briefJson from './brief.json';

export type PhotorealCameraId = 'hero' | 'rear' | 'headlight' | 'wheel' | 'cockpit' | 'driver';
export type PhotorealEnvId = 'studio' | 'sunset';

export interface PhotorealCameraSpec {
  readonly id: PhotorealCameraId;
  readonly label: string;
  readonly fov: number;
  readonly pos: readonly [number, number, number];
  readonly target: readonly [number, number, number];
}

export const PHOTOREAL_CAMERAS = briefJson.cameras as unknown as Readonly<Record<PhotorealCameraId, PhotorealCameraSpec>>;

export const PHOTOREAL_CAMERA_ORDER: ReadonlyArray<PhotorealCameraId> = [
  'hero',
  'rear',
  'headlight',
  'wheel',
  'cockpit',
  'driver',
];

export const PHOTOREAL_ENV_LABELS: Readonly<Record<PhotorealEnvId, string>> = {
  studio: 'GT7 Concrete Studio',
  sunset: 'Sunset Coastal Highway',
};

export const BRIEF = briefJson;
