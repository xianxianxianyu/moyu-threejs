import { color, normalWorld, positionWorld, mx_noise_float, mix, float, smoothstep } from 'three/tsl';

export function worldMoss(baseColorNode: any, baseRoughnessNode: any) {
    const scale = float(3.0);
    const pos = positionWorld.mul(scale);
    const noiseVal = mx_noise_float(pos);
    const mask = smoothstep(float(0.4), float(0.7), normalWorld.y.mul(0.7).add(noiseVal.mul(0.3)));
    
    const mossColor = color('#385228');
    
    return {
        color: mix(baseColorNode, mossColor, mask),
        roughness: mix(baseRoughnessNode, float(0.95), mask)
    };
}
