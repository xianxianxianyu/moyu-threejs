import { normalWorld, positionWorld, mx_noise_float, mix, float, smoothstep } from 'three/tsl';

export function wetPuddle(baseColorNode: any, baseRoughnessNode: any) {
    const pos = positionWorld.mul(0.5);
    const noiseVal = mx_noise_float(pos);
    const upMask = smoothstep(float(0.82), float(0.9), normalWorld.y);
    const puddleMask = smoothstep(float(0.4), float(0.6), noiseVal).mul(upMask);
    
    return {
        color: mix(baseColorNode, baseColorNode.mul(float(0.5)), puddleMask),
        roughness: mix(baseRoughnessNode, float(0.07), puddleMask)
    };
}
