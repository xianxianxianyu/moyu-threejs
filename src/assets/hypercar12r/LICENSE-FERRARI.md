# Ferrari 458 Italia 3D Model Attribution & License

- **Assets**:
  - `models/ferrari-normalized.glb` (decompressed & grounded build-time derivative of `ferrari.glb`)
  - `textures/ferrari_ao.png` (official baked chassis + 4-tire contact ambient occlusion texture)
- **Upstream Source**: `mrdoob/three.js` (`examples/models/gltf/ferrari.glb` & `examples/models/gltf/ferrari_ao.png`)
  - Model URL: `https://raw.githubusercontent.com/mrdoob/three.js/dev/examples/models/gltf/ferrari.glb`
  - Contact AO URL: `https://raw.githubusercontent.com/mrdoob/three.js/dev/examples/models/gltf/ferrari_ao.png`
  - Original model credit: Sketchfab / Three.js `webgl_materials_car` example (included under Three.js repository MIT License)
- **License**: MIT License
- **Build-Time Processing (`scripts/ingest-ferrari-glb.mjs`)**:
  - Decompressed `KHR_draco_mesh_compression` at ingest time into a standard uncompressed binary GLB (`ferrari-normalized.glb`) so standalone offline HTML builds execute with **0 external network requests** and **0 runtime Draco WASM fetches** over `file://`.
  - Grounded `RootNode` so the lowest tire contact point sits cleanly at `minY === 0.000 m`.
  - Preserved original named node hierarchy (`main`, `wheel_fl`, `wheel_fr`, `wheel_rl`, `wheel_rr`, `steering_wheel`, and all named material groups).
  - Orientation: `-Z` forward (nose/headlights toward `-Z`, rear diffuser/taillights toward `+Z`), `+Y` up.

```text
The MIT License

Copyright © 2010-2026 three.js authors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in
all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
THE SOFTWARE.
```
