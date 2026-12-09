import * as THREE from 'three';

type MapType = 'stone' | 'wood' | 'bronze' | 'roofTile' | 'bark';

const cache = new Map<MapType, { map: THREE.DataTexture, normalMap: THREE.DataTexture, roughnessMap: THREE.DataTexture }>();

// Simple PRNG
class PRNG {
  private seed: number;
  constructor(seed: number) { this.seed = seed; }
  next() {
    this.seed = (this.seed * 1664525 + 1013904223) % 4294967296;
    return this.seed / 4294967296;
  }
}

function generateNoise(size: number, octaves: number, persistence: number, scale: number): Float32Array {
  const data = new Float32Array(size * size);
  const prng = new PRNG(12345);
  
  const whiteNoise = new Float32Array(size * size);
  for (let i = 0; i < size * size; i++) whiteNoise[i] = prng.next();

  function sample(x: number, y: number, freq: number): number {
    const s = size / freq;
    const x0 = Math.floor(x / s) * s;
    const y0 = Math.floor(y / s) * s;
    const x1 = (x0 + s) % size;
    const y1 = (y0 + s) % size;
    
    const tx = (x - x0) / s;
    const ty = (y - y0) / s;
    
    const fx = tx * tx * (3 - 2 * tx);
    const fy = ty * ty * (3 - 2 * ty);
    
    const i00 = whiteNoise[(y0 * size + x0) % (size * size)];
    const i10 = whiteNoise[(y0 * size + x1) % (size * size)];
    const i01 = whiteNoise[(y1 * size + x0) % (size * size)];
    const i11 = whiteNoise[(y1 * size + x1) % (size * size)];
    
    const nx0 = i00 * (1 - fx) + i10 * fx;
    const nx1 = i01 * (1 - fx) + i11 * fx;
    
    return nx0 * (1 - fy) + nx1 * fy;
  }

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let amp = 1;
      let freq = scale;
      let totalAmp = 0;
      let val = 0;
      for (let o = 0; o < octaves; o++) {
        val += sample(x, y, freq) * amp;
        totalAmp += amp;
        amp *= persistence;
        freq *= 2;
      }
      data[y * size + x] = val / totalAmp;
    }
  }
  return data;
}

export function getProceduralMap(type: MapType) {
  if (cache.has(type)) return cache.get(type)!;

  const size = 512;
  const rgbData = new Uint8Array(size * size * 4);
  const normalData = new Uint8Array(size * size * 4);
  const roughnessData = new Uint8Array(size * size * 4);

  const heightMap = new Float32Array(size * size);
  const albedoMap = new Uint8Array(size * size * 4);
  const roughMap = new Uint8Array(size * size);

  if (type === 'stone') {
    const n = generateNoise(size, 6, 0.5, 8);
    for (let i = 0; i < size * size; i++) {
      const v = n[i];
      heightMap[i] = v;
      albedoMap[i*4] = 80 + v * 40;
      albedoMap[i*4+1] = 80 + v * 40;
      albedoMap[i*4+2] = 80 + v * 40;
      albedoMap[i*4+3] = 255;
      roughMap[i] = 180 + v * 50;
    }
  } else if (type === 'wood') {
    const n = generateNoise(size, 4, 0.5, 4);
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const nx = x;
        const ny = y * 8; 
        const val = n[(ny % size) * size + nx];
        const idx = y * size + x;
        heightMap[idx] = val;
        albedoMap[idx*4] = 70 + val * 30;
        albedoMap[idx*4+1] = 40 + val * 20;
        albedoMap[idx*4+2] = 20 + val * 10;
        albedoMap[idx*4+3] = 255;
        roughMap[idx] = 120 + val * 60;
      }
    }
  } else if (type === 'bronze') {
    const n = generateNoise(size, 4, 0.6, 32);
    for (let i = 0; i < size * size; i++) {
      const v = n[i];
      heightMap[i] = v;
      albedoMap[i*4] = 120 + v * 20;
      albedoMap[i*4+1] = 90 + v * 20;
      albedoMap[i*4+2] = 40 + v * 20;
      albedoMap[i*4+3] = 255;
      roughMap[i] = 80 + v * 100;
    }
  } else if (type === 'roofTile') {
    const n = generateNoise(size, 2, 0.5, 16);
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const px = (x / size) * 8 * Math.PI * 2; 
        const rib = (Math.sin(px) + 1) / 2;
        const v = n[y * size + x];
        const idx = y * size + x;
        heightMap[idx] = rib * 0.8 + v * 0.2;
        albedoMap[idx*4] = 50 + rib * 20;
        albedoMap[idx*4+1] = 60 + rib * 20;
        albedoMap[idx*4+2] = 65 + rib * 20;
        albedoMap[idx*4+3] = 255;
        roughMap[idx] = 100 + v * 50;
      }
    }
  } else if (type === 'bark') {
    const n = generateNoise(size, 6, 0.5, 8);
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const nx = x * 4;
        const ny = y;
        const v = n[(ny % size) * size + (nx % size)];
        const idx = y * size + x;
        heightMap[idx] = v;
        albedoMap[idx*4] = 40 + v * 20;
        albedoMap[idx*4+1] = 30 + v * 15;
        albedoMap[idx*4+2] = 20 + v * 10;
        albedoMap[idx*4+3] = 255;
        roughMap[idx] = 200 + v * 50;
      }
    }
  }

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const idx = y * size + x;
      
      const x0 = x === 0 ? size - 1 : x - 1;
      const x1 = x === size - 1 ? 0 : x + 1;
      const y0 = y === 0 ? size - 1 : y - 1;
      const y1 = y === size - 1 ? 0 : y + 1;

      const h00 = heightMap[y0 * size + x0];
      const h01 = heightMap[y * size + x0];
      const h02 = heightMap[y1 * size + x0];
      
      const h10 = heightMap[y0 * size + x];
      const h12 = heightMap[y1 * size + x];
      
      const h20 = heightMap[y0 * size + x1];
      const h21 = heightMap[y * size + x1];
      const h22 = heightMap[y1 * size + x1];

      const dzdx = (h20 + 2 * h21 + h22) - (h00 + 2 * h01 + h02);
      const dzdy = (h02 + 2 * h12 + h22) - (h00 + 2 * h10 + h20);

      const strength = 5.0; 
      const nx = -dzdx * strength;
      const ny = -dzdy * strength;
      const nz = 1.0;
      
      const len = Math.sqrt(nx*nx + ny*ny + nz*nz);
      
      normalData[idx*4] = (nx / len * 0.5 + 0.5) * 255;
      normalData[idx*4+1] = (ny / len * 0.5 + 0.5) * 255;
      normalData[idx*4+2] = (nz / len * 0.5 + 0.5) * 255;
      normalData[idx*4+3] = 255;

      rgbData[idx*4] = albedoMap[idx*4];
      rgbData[idx*4+1] = albedoMap[idx*4+1];
      rgbData[idx*4+2] = albedoMap[idx*4+2];
      rgbData[idx*4+3] = albedoMap[idx*4+3];

      roughnessData[idx*4] = roughMap[idx];
      roughnessData[idx*4+1] = roughMap[idx];
      roughnessData[idx*4+2] = roughMap[idx];
      roughnessData[idx*4+3] = 255;
    }
  }

  const map = new THREE.DataTexture(rgbData, size, size, THREE.RGBAFormat);
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.needsUpdate = true;
  map.generateMipmaps = true;
  map.minFilter = THREE.LinearMipmapLinearFilter;
  map.magFilter = THREE.LinearFilter;
  map.colorSpace = THREE.SRGBColorSpace;

  const normalMap = new THREE.DataTexture(normalData, size, size, THREE.RGBAFormat);
  normalMap.wrapS = THREE.RepeatWrapping;
  normalMap.wrapT = THREE.RepeatWrapping;
  normalMap.needsUpdate = true;
  normalMap.generateMipmaps = true;
  normalMap.minFilter = THREE.LinearMipmapLinearFilter;
  normalMap.magFilter = THREE.LinearFilter;
  normalMap.colorSpace = THREE.NoColorSpace;

  const roughnessMap = new THREE.DataTexture(roughnessData, size, size, THREE.RGBAFormat);
  roughnessMap.wrapS = THREE.RepeatWrapping;
  roughnessMap.wrapT = THREE.RepeatWrapping;
  roughnessMap.needsUpdate = true;
  roughnessMap.generateMipmaps = true;
  roughnessMap.minFilter = THREE.LinearMipmapLinearFilter;
  roughnessMap.magFilter = THREE.LinearFilter;
  roughnessMap.colorSpace = THREE.NoColorSpace;

  const result = { map, normalMap, roughnessMap };
  cache.set(type, result);
  return result;
}
