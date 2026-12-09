import { color, normalWorld, positionWorld, mx_noise_float, mix, float } from 'three/tsl';

export function bronzePatina(baseColorNode: any, baseRoughnessNode: any) {
    const noiseVal = mx_noise_float(positionWorld.mul(10.0));
    const patinaMask = float(1.0).sub(normalWorld.y).mul(noiseVal);
    const patinaColor = color('#43b3ae'); // Verdigris
    
    return {
        color: mix(baseColorNode, patinaColor, patinaMask),
        roughness: mix(baseRoughnessNode, float(0.8), patinaMask)
    };
}
