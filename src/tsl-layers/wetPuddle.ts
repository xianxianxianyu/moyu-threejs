import { normalWorld, positionWorld, mx_noise_float, mix, float, smoothstep } from 'three/tsl';

export function wetPuddle(baseColorNode: any, baseRoughnessNode: any) {
    const pos = positionWorld.mul(0.5);
    const noiseVal = mx_noise_float(pos);
    const upMask = smoothstep(float(0.8), float(0.95), normalWorld.y);
    const puddleMask = smoothstep(float(0.3), float(0.6), noiseVal).mul(upMask);
    
    return {
        color: mix(baseColorNode, baseColorNode.mul(float(0.4)), puddleMask),
        roughness: mix(baseRoughnessNode, float(0.06), puddleMask)
    };
}
