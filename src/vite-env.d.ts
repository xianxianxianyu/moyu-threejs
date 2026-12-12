/// <reference types="vite/client" />
import type { Node } from 'three/webgpu';

declare module '*.glb?url' {
  const src: string;
  export default src;
}

declare module '*.hdr?url' {
  const src: string;
  export default src;
}

declare module '*.png?url' {
  const src: string;
  export default src;
}

// NodeMaterial.setupOutgoingLight() adds `emissiveNode` for every node material (incl. Basic and
// Sprite), but @types/three only declares it on the lit subclasses.
declare module 'three/src/materials/nodes/NodeMaterial.js' {
  interface NodeMaterialNodeProperties {
    emissiveNode: Node | null;
  }
}
