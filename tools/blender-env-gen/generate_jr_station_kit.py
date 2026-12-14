#!/usr/bin/env python3
"""
Headless Blender 5.3 Modular JR Koenji Station GLB Kit Generator.

Run via:
  uv run --python 3.13 --with bpy python tools/blender-env-gen/generate_jr_station_kit.py

Exports 7 modular, watertight, beveled/curved Y-up `.glb` files (`minY = 0.000m`, total `<= 115,000` tris):
  1. src/assets/environments/jr-station/models/jr-e233-car-module.glb
  2. src/assets/environments/jr-station/models/jr-canopy-truss-bay.glb
  3. src/assets/environments/jr-station/models/jr-screen-door-bay.glb
  4. src/assets/environments/jr-station/models/jr-props-clean.glb
  5. src/assets/environments/jr-station/models/jr-props-ruined.glb
  6. src/assets/environments/jr-station/models/jr-overpass-concourse.glb
  7. src/assets/environments/jr-station/models/jr-tokyo-buildings-kit.glb
"""

from __future__ import annotations

import argparse
import json
import os
import sys

# Ensure sibling modules in tools/blender-env-gen/ resolve cleanly under both Python and Blender --python
THIS_DIR = os.path.dirname(os.path.abspath(__file__))
if THIS_DIR not in sys.path:
    sys.path.insert(0, THIS_DIR)

import bpy

from kit_builders_core import (
    audit_scene_meshes,
    create_station_materials,
    export_current_glb,
    reset_blender_scene,
)
from kit_arch_modules import (
    build_jr_canopy_truss_bay,
    build_jr_e233_car_module,
    build_jr_screen_door_bay,
)
from kit_hero_props import (
    build_jr_props_clean,
    build_jr_props_ruined,
)
from kit_urban_modules import (
    build_jr_overpass_concourse,
    build_jr_tokyo_buildings_kit,
)

MAX_TOTAL_KIT_TRIANGLES = 115_000


def parse_args() -> argparse.Namespace:
    argv = sys.argv
    if "--" in argv:
        argv = argv[argv.index("--") + 1 :]
    else:
        argv = argv[1:]

    p = argparse.ArgumentParser(description="Build Modular JR Koenji Station GLB Kit in Headless Blender 5.3")
    p.add_argument(
        "--out-dir",
        default="src/assets/environments/jr-station/models",
        help="Output directory for exported .glb files",
    )
    return p.parse_args(argv)


def main() -> None:
    args = parse_args()
    out_dir = os.path.abspath(args.out_dir)
    os.makedirs(out_dir, exist_ok=True)

    specs = [
        ("jr-e233-car-module.glb", build_jr_e233_car_module),
        ("jr-canopy-truss-bay.glb", build_jr_canopy_truss_bay),
        ("jr-screen-door-bay.glb", build_jr_screen_door_bay),
        ("jr-props-clean.glb", build_jr_props_clean),
        ("jr-props-ruined.glb", build_jr_props_ruined),
        ("jr-overpass-concourse.glb", build_jr_overpass_concourse),
        ("jr-tokyo-buildings-kit.glb", build_jr_tokyo_buildings_kit),
    ]

    reports: list[dict[str, object]] = []
    grand_total_tris = 0
    grand_total_verts = 0
    grand_total_bytes = 0
    grand_total_open_edges = 0

    print(f"=== JR Koenji Station Modular GLB Kit Build (Blender {bpy.app.version_string}) ===")

    for filename, builder_fn in specs:
        reset_blender_scene()
        mats = create_station_materials()
        builder_fn(mats)

        audit = audit_scene_meshes(filename, min_crease_density=0.60)
        glb_path = os.path.join(out_dir, filename)
        size_bytes = export_current_glb(glb_path)

        audit["file"] = filename
        audit["sizeBytes"] = size_bytes
        audit["sizeKB"] = round(size_bytes / 1024.0, 1)
        reports.append(audit)

        tris = int(audit["triangles"])
        verts = int(audit["vertices"])
        open_edges = int(audit["totalOpenEdges"])
        grand_total_tris += tris
        grand_total_verts += verts
        grand_total_bytes += size_bytes
        grand_total_open_edges += open_edges

        dims = audit["realDimsGltf"]
        print(
            f"  [PASS] {filename:28s} | {tris:6,d} tris | {verts:6,d} verts | "
            f"{size_bytes / 1024.0:6.1f} KB | open={open_edges} | dims={dims} m | "
            f"minY={audit['minYGltf']:+.4f}m | minCrease={audit['minBevelCreaseMPerM2']:.2f} m/m^2"
        )

    print("--------------------------------------------------------------------------------")
    print(
        f"  TOTAL KIT: {grand_total_tris:,d} tris (budget <= {MAX_TOTAL_KIT_TRIANGLES:,d}) | "
        f"{grand_total_verts:,d} verts | openEdges={grand_total_open_edges} | "
        f"{grand_total_bytes / (1024.0 * 1024.0):.2f} MB"
    )

    if grand_total_tris > MAX_TOTAL_KIT_TRIANGLES:
        raise RuntimeError(
            f"Total kit triangle count {grand_total_tris:,d} exceeds {MAX_TOTAL_KIT_TRIANGLES:,d} ceiling!"
        )
    if grand_total_open_edges > 0:
        raise RuntimeError(
            f"Total kit openEdges={grand_total_open_edges} must be 0!"
        )

    summary_path = os.path.join(out_dir, "kit-audit.json")
    with open(summary_path, "w", encoding="utf-8") as f:
        json.dump(
            {
                "blenderVersion": bpy.app.version_string,
                "totalTriangles": grand_total_tris,
                "maxTrianglesBudget": MAX_TOTAL_KIT_TRIANGLES,
                "totalVertices": grand_total_verts,
                "totalOpenEdges": grand_total_open_edges,
                "totalSizeBytes": grand_total_bytes,
                "modules": reports,
            },
            f,
            indent=2,
        )
    print(f"  Wrote geometry audit ledger -> {summary_path}")


if __name__ == "__main__":
    main()
