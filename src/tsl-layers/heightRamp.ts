import { color, mix, positionLocal, float, smoothstep } from 'three/tsl';

export function heightRamp(baseColorNode: any, bottomColorHex: string, bottomY: number, topY: number) {
    const y = positionLocal.y;
    const factor = smoothstep(float(bottomY), float(topY), y);
    return mix(color(bottomColorHex), baseColorNode, factor);
}
