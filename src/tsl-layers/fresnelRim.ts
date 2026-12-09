import { color, mix, normalView, positionView, dot, normalize, sub, clamp, pow } from 'three/tsl';

export function fresnelRim(baseColorNode: any, rimColorHex: string, intensity: number = 1.0, power: number = 3.0) {
    const viewDir = normalize(positionView.negate());
    const vDotN = dot(viewDir, normalView);
    const fresnel = pow(sub(1.0, clamp(vDotN, 0.0, 1.0)), power).mul(intensity);
    return mix(baseColorNode, color(rimColorHex), fresnel);
}
