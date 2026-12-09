import { color, normalWorld, positionWorld, mx_noise_float, mix, float, smoothstep } from 'three/tsl';

export function bronzePatina(baseColorNode: any, baseRoughnessNode: any) {
    const noiseVal = mx_noise_float(positionWorld.mul(5.0));
    const patinaMask = smoothstep(float(0.3), float(0.7), float(1.0).sub(normalWorld.y).mul(noiseVal));
    const patinaColor = color('#3d6e5c'); // Verdigris
    
    return {
        color: mix(baseColorNode, patinaColor, patinaMask),
        roughness: mix(baseRoughnessNode, float(0.7), patinaMask)
    };
}
