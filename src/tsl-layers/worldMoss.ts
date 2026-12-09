import { color, normalWorld, positionWorld, mx_noise_float, mix, max, float } from 'three/tsl';

export function worldMoss(baseColorNode: any, baseRoughnessNode: any) {
    const scale = float(2.0);
    const pos = positionWorld.mul(scale);
    const noiseVal = mx_noise_float(pos);
    const mask = max(float(0), normalWorld.y.mul(0.8).add(noiseVal.mul(0.5)).sub(0.2));
    
    const mossColor = color('#2a3b20');
    
    return {
        color: mix(baseColorNode, mossColor, mask),
        roughness: mix(baseRoughnessNode, float(0.9), mask)
    };
}
