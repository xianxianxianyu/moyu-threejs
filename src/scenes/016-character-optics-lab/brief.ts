export type DisplayModeId = 'bust' | 'bench';
export type LightingRigId = 'rembrandt' | 'backlit' | 'softbox';
export type OpticsCameraId = 'portrait' | 'macro-eye' | 'macro-sss' | 'macro-cloth' | 'bench';

export interface OpticsCameraSpec {
  readonly id: OpticsCameraId;
  readonly label: string;
  readonly mode: DisplayModeId;
  readonly pos: readonly [number, number, number];
  readonly target: readonly [number, number, number];
  readonly fov: number;
  readonly lightingHint?: LightingRigId;
}

export const OPTICS_CAMERA_ORDER: readonly OpticsCameraId[] = [
  'portrait',
  'macro-eye',
  'macro-sss',
  'macro-cloth',
  'bench',
];

/**
 * 5 Curated 85mm-135mm Portrait & Macro Cameras (FOV 26°-30°, ZERO wide-angle distortion):
 * Bust height: 0.14m (plinth top) .. 0.56m (crown), eye level ~ 0.438m, facing +Z.
 */
export const OPTICS_CAMERAS: Readonly<Record<OpticsCameraId, OpticsCameraSpec>> = {
  portrait: {
    id: 'portrait',
    label: '1 · 85mm Hero Portrait',
    mode: 'bust',
    pos: [-0.24, 0.435, 0.98],
    target: [0.02, 0.355, 0.01],
    fov: 30,
  },
  'macro-eye': {
    id: 'macro-eye',
    label: '2 · 20cm Eye & Skin Pore Macro',
    mode: 'bust',
    pos: [-0.036, 0.442, 0.335],
    target: [0.0, 0.434, 0.094],
    fov: 26,
  },
  'macro-sss': {
    id: 'macro-sss',
    label: '3 · Backlit Ear SSS & Hair Rim',
    mode: 'bust',
    pos: [0.34, 0.455, 0.25],
    target: [0.048, 0.432, 0.012],
    fov: 28,
    lightingHint: 'backlit',
  },
  'macro-cloth': {
    id: 'macro-cloth',
    label: '4 · Silk Sheen & Gold Armor Macro',
    mode: 'bust',
    pos: [0.34, 0.305, 0.45],
    target: [0.105, 0.208, -0.015],
    fov: 28,
  },
  bench: {
    id: 'bench',
    label: '5 · 4-Specimen Optics Bench',
    mode: 'bench',
    pos: [0.0, 0.285, 1.50],
    target: [0.0, 0.190, 0.0],
    fov: 30,
  },
};

export const LIGHTING_RIG_LABELS: Readonly<Record<LightingRigId, string>> = {
  rembrandt: 'Warm Rembrandt Rim',
  backlit: 'Backlit SSS Stress',
  softbox: 'Cool Studio Softbox',
};

export const LIGHTING_RIG_ORDER: readonly LightingRigId[] = ['rembrandt', 'backlit', 'softbox'];
