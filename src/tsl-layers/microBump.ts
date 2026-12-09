import { mx_noise_vec3, positionLocal, float, bumpMap } from 'three/tsl';

export function microBump(scale: number = 100.0, strength: number = 0.5) {
  const noise = mx_noise_vec3(positionLocal.mul(scale));
  // Simple bump normal modification
  return bumpMap(noise, float(strength));
}
