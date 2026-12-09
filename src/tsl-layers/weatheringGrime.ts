import { positionWorld, mx_noise_float, mix, float, smoothstep } from 'three/tsl';

export function weatheringGrime(baseColorNode: any) {
    const noiseVal = mx_noise_float(positionWorld.mul(3.0));
    const groundDist = smoothstep(float(2.0), float(0.0), positionWorld.y);
    const grimeMask = groundDist.mul(float(0.7).add(noiseVal.mul(0.3)));
    
    return {
        color: mix(baseColorNode, baseColorNode.mul(float(0.2)), grimeMask)
    };
}
