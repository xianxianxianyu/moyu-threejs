#!/usr/bin/env python3
"""
Headless Blender 5.3 Yuhuang Ming Fortress & Garrison Props GLB Generator (Wave 1D).

Run via:
  uv run --python 3.13 --with bpy --with pillow python3 tools/blender-yuhuang-gen/generate_yuhuang_fortress.py

Outputs:
  - src/assets/environments/yuhuang-bastion/textures/yh-masonry-trim-{albedo,normal,orm}.png
  - src/assets/environments/yuhuang-bastion/models/yh-citywall-bay.glb
  - src/assets/environments/yuhuang-bastion/models/yh-bastion-stair-gate.glb
  - src/assets/environments/yuhuang-bastion/models/yh-stone-moat-bridge.glb
  - src/assets/environments/yuhuang-bastion/models/yh-garrison-props.glb
  - src/assets/environments/yuhuang-bastion/models/fortress-audit.json
"""

from __future__ import annotations

import argparse
import json
import os
import sys

THIS_DIR = os.path.dirname(os.path.abspath(__file__))
if THIS_DIR not in sys.path:
    sys.path.insert(0, THIS_DIR)

import bpy

from fortress_builders import (
    audit_scene_meshes,
    build_masonry_trimsheet,
    build_yh_bastion_stair_gate,
    build_yh_citywall_bay,
    build_yh_garrison_props,
    build_yh_stone_moat_bridge,
    create_fortress_materials,
    export_current_glb,
    reset_blender_scene,
)

MAX_TOTAL_TRIANGLES = 155_000


def parse_args() -> argparse.Namespace:
    argv = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else sys.argv[1:]
    p = argparse.ArgumentParser(description="Build Yuhuang Ming Fortress GLB Kit in Headless Blender 5.3")
    p.add_argument(
        "--out-root",
        default="src/assets/environments/yuhuang-bastion",
        help="Output root folder containing textures/ and models/",
    )
    return p.parse_args(argv)


def main() -> None:
    args = parse_args()
    out_root = os.path.abspath(args.out_root)
    tex_dir = os.path.join(out_root, "textures")
    models_dir = os.path.join(out_root, "models")
    os.makedirs(tex_dir, exist_ok=True)
    os.makedirs(models_dir, exist_ok=True)

    print(f"=== Yuhuang Ming Fortress Kit Build (Blender {bpy.app.version_string}) ===")
    print("--- 1. Generating 1024x1024 D65 Neutral Masonry Trim Sheet ---")
    trim_audit = build_masonry_trimsheet(tex_dir)

    specs = [
        ("yh-citywall-bay.glb", build_yh_citywall_bay),
        ("yh-bastion-stair-gate.glb", build_yh_bastion_stair_gate),
        ("yh-stone-moat-bridge.glb", build_yh_stone_moat_bridge),
        ("yh-garrison-props.glb", build_yh_garrison_props),
    ]

    print("--- 2. Building & Exporting Watertight Manifold GLBs ---")
    reports: list[dict[str, object]] = []
    grand_tris = 0
    grand_verts = 0
    grand_bytes = 0
    grand_open = 0

    for filename, builder_fn in specs:
        reset_blender_scene()
        mats = create_fortress_materials(tex_dir)
        builder_fn(mats)

        audit = audit_scene_meshes(filename, min_crease_density=0.60)
        if filename == "yh-citywall-bay.glb":
            bx0, bx1 = audit["boundsXBlt"]  # type: ignore[misc]
            if abs(bx0 - (-10.0)) > 0.0005 or abs(bx1 - 10.0) > 0.0005:
                raise RuntimeError(f"yh-citywall-bay X bounds [{bx0}, {bx1}] must be exact [-10.000, +10.000]!")

        glb_path = os.path.join(models_dir, filename)
        size_bytes = export_current_glb(glb_path)

        audit["file"] = filename
        audit["sizeBytes"] = size_bytes
        audit["sizeKB"] = round(size_bytes / 1024.0, 1)
        reports.append(audit)

        tris = int(audit["triangles"])
        verts = int(audit["vertices"])
        open_e = int(audit["totalOpenEdges"])
        grand_tris += tris
        grand_verts += verts
        grand_bytes += size_bytes
        grand_open += open_e

        print(
            f"  [PASS] {filename:28s} | {tris:6,d} tris | {verts:6,d} verts | "
            f"{size_bytes / 1024.0:6.1f} KB | open={open_e} | dims={audit['realDimsGltf']} m | "
            f"minY={audit['minYGltf']:+.4f}m | minCrease={audit['minBevelCreaseMPerM2']:.2f} m/m^2"
        )

    print("--------------------------------------------------------------------------------")
    print(
        f"  TOTAL FORTRESS: {grand_tris:,d} tris (budget <= {MAX_TOTAL_TRIANGLES:,d}) | "
        f"{grand_verts:,d} verts | openEdges={grand_open} | {grand_bytes / (1024.0 * 1024.0):.2f} MB"
    )
    if grand_tris > MAX_TOTAL_TRIANGLES:
        raise RuntimeError(f"Total triangles {grand_tris:,d} exceed budget {MAX_TOTAL_TRIANGLES:,d}!")
    if grand_open > 0:
        raise RuntimeError(f"Total open edges {grand_open} must be 0!")

    audit_path = os.path.join(models_dir, "fortress-audit.json")
    with open(audit_path, "w", encoding="utf-8") as f:
        json.dump(
            {
                "blenderVersion": bpy.app.version_string,
                "trimSheet": trim_audit,
                "totalTriangles": grand_tris,
                "maxTrianglesBudget": MAX_TOTAL_TRIANGLES,
                "totalVertices": grand_verts,
                "totalOpenEdges": grand_open,
                "totalSizeBytes": grand_bytes,
                "modules": reports,
            },
            f,
            indent=2,
        )
    print(f"  Wrote audit ledger -> {audit_path}")


if __name__ == "__main__":
    main()
