"""
Level 2 Surgical Articulation & Internal Mechanical Sub-Assembly Generator
for the MIT Ferrari 458 Spider (`tools/blender-car-gen/articulate_ferrari.py`).

Run via:
  uv run --python 3.13 --with bpy python tools/blender-car-gen/articulate_ferrari.py

Inputs:
  src/assets/hypercar12r/models/ferrari-normalized.glb

Outputs:
  src/assets/hypercar12r/models/ferrari-articulated.glb        (uncompressed FLOAT32, zero-WASM)
  src/assets/hypercar12r/models/ferrari-articulated.joints.json (Q2 IndustrialAssemblyManifest)

Architecture:
  - Performs clean, OEM shutline-preserving connected-island separation for:
      DOOR_L, DOOR_R, HOOD, ENGINE_DECK
  - Adds solid inner panel cards, weatherstrip seals, recessed door jambs,
    carpeted frunk tub + hydraulic gas struts, and recessed engine bay cradle
    so ZERO hollow/see-through gaps appear when panels open or explode.
  - Sculpts a hero-grade Ferrari F136 4.5L V8 Engine Assembly (`ENGINE_V8`),
    flush-integrated carbon-fiber Active Rear Aero Wing (`WING_ACTIVE`), and
    4-corner machined-aluminum Double-Wishbone + Coilover Suspension (`SUSPENSION_FL..RR`).
  - Batches meshes by material inside each Rigid Cluster (`<= 15` movable clusters)
    to preserve >= 60 FPS Native Retina (2x) on WebGPU and WebGL2.
"""

from __future__ import annotations

import argparse
import json
import math
import os
from pathlib import Path
from typing import Callable

import bpy
import bmesh
from mathutils import Euler, Matrix, Vector


# ---------------------------------------------------------------------------
# Coordinate conversion helpers: Blender (X right, +Y fwd, +Z up) <-> Three.js (X right, +Y up, -Z fwd)
# ---------------------------------------------------------------------------
def bl_to_three(v: tuple[float, float, float]) -> list[float]:
    return [round(v[0], 4), round(v[2], 4), round(-v[1], 4)]


# ---------------------------------------------------------------------------
# Material library (semantic names matched by carRigCore.ts)
# ---------------------------------------------------------------------------
def get_or_create_material(
    name: str,
    base_color: tuple[float, float, float, float],
    metallic: float = 0.0,
    roughness: float = 0.5,
) -> bpy.types.Material:
    mat = bpy.data.materials.get(name)
    if mat is None:
        mat = bpy.data.materials.new(name=name)
        if mat.node_tree is None:
            mat.use_nodes = True
        bsdf = mat.node_tree.nodes.get("Principled BSDF") if mat.node_tree else None
        if bsdf is not None:
            bsdf.inputs["Base Color"].default_value = base_color
            bsdf.inputs["Metallic"].default_value = metallic
            bsdf.inputs["Roughness"].default_value = roughness
    return mat


def ensure_mechanical_materials() -> dict[str, bpy.types.Material]:
    return {
        "engineRed": get_or_create_material("mat_engineRed", (0.71, 0.086, 0.086, 1.0), metallic=0.12, roughness=0.42),
        "engineAlloy": get_or_create_material("mat_engineAlloy", (0.68, 0.71, 0.75, 1.0), metallic=0.92, roughness=0.28),
        "carbonTrim": get_or_create_material("mat_carbonTrim", (0.09, 0.10, 0.12, 1.0), metallic=0.18, roughness=0.18),
        "chromeTrim": get_or_create_material("mat_chromeTrim", (0.86, 0.88, 0.92, 1.0), metallic=0.98, roughness=0.10),
        "darkTrim": get_or_create_material("mat_darkTrim", (0.045, 0.048, 0.056, 1.0), metallic=0.12, roughness=0.64),
        "carpet": get_or_create_material("Carpet", (0.04, 0.042, 0.05, 1.0), metallic=0.0, roughness=0.92),
        "caliperYellow": get_or_create_material("mat_brakeCaliper", (0.94, 0.72, 0.05, 1.0), metallic=0.22, roughness=0.20),
    }


# ---------------------------------------------------------------------------
# Mesh / BMesh geometry primitives (clean world-space construction -> parent-local)
# ---------------------------------------------------------------------------
class ClusterBuilder:
    """Accumulates procedural geometry grouped by material, then emits 1 batched mesh per material."""

    def __init__(self, prefix: str, parent: bpy.types.Object, pivot_world: Vector):
        self.prefix = prefix
        self.parent = parent
        self.pivot_world = pivot_world.copy()
        self.bms: dict[str, tuple[bpy.types.Material, bmesh.types.BMesh]] = {}

    def _bm(self, mat: bpy.types.Material) -> bmesh.types.BMesh:
        key = mat.name
        if key not in self.bms:
            self.bms[key] = (mat, bmesh.new())
        return self.bms[key][1]

    def _xform(self, mat4_world: Matrix) -> Matrix:
        return Matrix.Translation(-self.pivot_world) @ mat4_world

    def add_box(
        self,
        mat: bpy.types.Material,
        center: tuple[float, float, float],
        size: tuple[float, float, float],
        rot_euler: tuple[float, float, float] = (0.0, 0.0, 0.0),
        bevel: float = 0.0,
    ) -> None:
        bm = self._bm(mat)
        tmp = bmesh.new()
        bmesh.ops.create_cube(tmp, size=1.0)
        scale_m = Matrix.Diagonal((size[0], size[1], size[2], 1.0))
        bmesh.ops.transform(tmp, matrix=scale_m, verts=tmp.verts)
        if bevel > 0.0:
            bmesh.ops.bevel(
                tmp,
                geom=list(tmp.edges),
                offset=bevel,
                segments=2,
                affect="EDGES",
                clamp_overlap=True,
            )
        rot_m = Euler(rot_euler, "XYZ").to_matrix().to_4x4()
        tr_m = Matrix.Translation(Vector(center))
        bmesh.ops.transform(tmp, matrix=self._xform(tr_m @ rot_m), verts=tmp.verts)
        self._merge_tmp(bm, tmp)

    def add_cylinder(
        self,
        mat: bpy.types.Material,
        p0: tuple[float, float, float],
        p1: tuple[float, float, float],
        radius0: float,
        radius1: float | None = None,
        segments: int = 16,
        cap_ends: bool = True,
    ) -> None:
        v0 = Vector(p0)
        v1 = Vector(p1)
        delta = v1 - v0
        length = delta.length
        if length < 1e-5:
            return
        mid = (v0 + v1) * 0.5
        quat = Vector((0.0, 0.0, 1.0)).rotation_difference(delta.normalized())
        r1 = radius0 if radius1 is None else radius1

        bm = self._bm(mat)
        tmp = bmesh.new()
        bmesh.ops.create_cone(
            tmp,
            cap_ends=cap_ends,
            cap_tris=False,
            segments=segments,
            radius1=radius0,
            radius2=r1,
            depth=length,
        )
        m = Matrix.Translation(mid) @ quat.to_matrix().to_4x4()
        bmesh.ops.transform(tmp, matrix=self._xform(m), verts=tmp.verts)
        self._merge_tmp(bm, tmp)

    def add_tube_path(
        self,
        mat: bpy.types.Material,
        points: list[tuple[float, float, float]],
        radius: float,
        sides: int = 10,
        cap_ends: bool = True,
    ) -> None:
        if len(points) < 2:
            return
        vecs = [Vector(p) for p in points]
        bm = self._bm(mat)
        tmp = bmesh.new()

        rings: list[list[bmesh.types.BMVert]] = []
        prev_up = Vector((0.0, 0.0, 1.0))

        for i, p in enumerate(vecs):
            if i == 0:
                tangent = (vecs[1] - vecs[0]).normalized()
            elif i == len(vecs) - 1:
                tangent = (vecs[-1] - vecs[-2]).normalized()
            else:
                tangent = (vecs[i + 1] - vecs[i - 1]).normalized()
            if tangent.length < 1e-6:
                tangent = Vector((0.0, 1.0, 0.0))

            if abs(tangent.dot(prev_up)) > 0.96:
                ref = Vector((1.0, 0.0, 0.0))
            else:
                ref = prev_up
            binorm = tangent.cross(ref).normalized()
            norm = binorm.cross(tangent).normalized()
            prev_up = norm

            ring = []
            for s in range(sides):
                ang = (2.0 * math.pi * s) / sides
                offset = (norm * math.cos(ang) + binorm * math.sin(ang)) * radius
                ring.append(tmp.verts.new(p + offset))
            rings.append(ring)

        for i in range(len(rings) - 1):
            r0 = rings[i]
            r1 = rings[i + 1]
            for s in range(sides):
                sn = (s + 1) % sides
                tmp.faces.new((r0[s], r0[sn], r1[sn], r1[s]))

        if cap_ends:
            tmp.faces.new(list(reversed(rings[0])))
            tmp.faces.new(rings[-1])

        bmesh.ops.recalc_face_normals(tmp, faces=list(tmp.faces))
        bmesh.ops.transform(tmp, matrix=self._xform(Matrix.Identity(4)), verts=tmp.verts)
        self._merge_tmp(bm, tmp)

    def add_helix(
        self,
        mat: bpy.types.Material,
        p0: tuple[float, float, float],
        p1: tuple[float, float, float],
        coil_radius: float,
        wire_radius: float,
        turns: float = 6.5,
        steps_per_turn: int = 12,
        sides: int = 8,
    ) -> None:
        v0 = Vector(p0)
        v1 = Vector(p1)
        axis = v1 - v0
        length = axis.length
        if length < 1e-5:
            return
        z_dir = axis.normalized()
        ref = Vector((1.0, 0.0, 0.0)) if abs(z_dir.x) < 0.85 else Vector((0.0, 1.0, 0.0))
        x_dir = z_dir.cross(ref).normalized()
        y_dir = z_dir.cross(x_dir).normalized()

        total_steps = max(16, int(turns * steps_per_turn))
        pts: list[tuple[float, float, float]] = []
        for i in range(total_steps + 1):
            t = i / total_steps
            ang = t * turns * 2.0 * math.pi
            p = v0 + z_dir * (t * length) + (x_dir * math.cos(ang) + y_dir * math.sin(ang)) * coil_radius
            pts.append((p.x, p.y, p.z))
        self.add_tube_path(mat, pts, wire_radius, sides=sides, cap_ends=True)

    def add_loft(
        self,
        mat: bpy.types.Material,
        rings_world: list[list[tuple[float, float, float]]],
        cap_ends: bool = True,
    ) -> None:
        if len(rings_world) < 2:
            return
        n = len(rings_world[0])
        bm = self._bm(mat)
        tmp = bmesh.new()
        bm_rings = [[tmp.verts.new(Vector(p)) for p in ring] for ring in rings_world]
        for i in range(len(bm_rings) - 1):
            r0 = bm_rings[i]
            r1 = bm_rings[i + 1]
            for s in range(n):
                sn = (s + 1) % n
                tmp.faces.new((r0[s], r0[sn], r1[sn], r1[s]))
        if cap_ends:
            tmp.faces.new(list(reversed(bm_rings[0])))
            tmp.faces.new(bm_rings[-1])
        bmesh.ops.recalc_face_normals(tmp, faces=list(tmp.faces))
        bmesh.ops.transform(tmp, matrix=self._xform(Matrix.Identity(4)), verts=tmp.verts)
        self._merge_tmp(bm, tmp)

    @staticmethod
    def _merge_tmp(dst: bmesh.types.BMesh, src: bmesh.types.BMesh) -> None:
        vmap = [dst.verts.new(v.co) for v in src.verts]
        src.verts.index_update()
        for f in src.faces:
            try:
                dst.faces.new([vmap[v.index] for v in f.verts])
            except ValueError:
                pass
        src.free()

    def build(self, collection: bpy.types.Collection) -> list[bpy.types.Object]:
        created: list[bpy.types.Object] = []
        for mat_name, (mat, bm) in self.bms.items():
            if len(bm.faces) == 0:
                bm.free()
                continue
            bmesh.ops.recalc_face_normals(bm, faces=list(bm.faces))
            mesh = bpy.data.meshes.new(f"{self.prefix}_{mat_name}")
            bm.to_mesh(mesh)
            bm.free()
            mesh.materials.append(mat)
            # Smooth shading with sharp edges preserved via normal smoothing on curved faces
            for p in mesh.polygons:
                p.use_smooth = True
            obj = bpy.data.objects.new(f"{self.prefix}_{mat_name}", mesh)
            collection.objects.link(obj)
            obj.parent = self.parent
            obj.matrix_parent_inverse = Matrix.Identity(4)
            created.append(obj)
        self.bms.clear()
        return created


# ---------------------------------------------------------------------------
# Connected-island extraction engine (preserves exact OEM Ferrari shutlines!)
# ---------------------------------------------------------------------------
IslandPredicate = Callable[[str, int, tuple[float, float, float], tuple[float, float, float]], bool]


def extract_islands_to_cluster(
    source_meshes: list[bpy.types.Object],
    cluster_empty: bpy.types.Object,
    cluster_name: str,
    predicate: IslandPredicate,
    collection: bpy.types.Collection,
) -> int:
    """
    Moves matching connected mesh islands out of `source_meshes` into newly created
    child mesh objects under `cluster_empty`, preserving exact world coordinates,
    UVs, normals, and materials while keeping 1 mesh per source material!
    """
    pivot_world = cluster_empty.matrix_world.translation.copy()
    inv_pivot = Matrix.Translation(-pivot_world)
    extracted_faces_total = 0

    for src_obj in source_meshes:
        bm = bmesh.new()
        bm.from_mesh(src_obj.data)
        bm.faces.ensure_lookup_table()
        uv_layer = bm.loops.layers.uv.active
        mw = src_obj.matrix_world

        visited: set[int] = set()
        selected_faces: list[bmesh.types.BMFace] = []

        for f in bm.faces:
            if f.index in visited:
                continue
            stack = [f]
            comp: list[bmesh.types.BMFace] = []
            visited.add(f.index)
            while stack:
                cur = stack.pop()
                comp.append(cur)
                for e in cur.edges:
                    for lf in e.link_faces:
                        if lf.index not in visited:
                            visited.add(lf.index)
                            stack.append(lf)

            xs: list[float] = []
            ys: list[float] = []
            zs: list[float] = []
            for face in comp:
                for v in face.verts:
                    wp = mw @ v.co
                    xs.append(wp.x)
                    ys.append(wp.y)
                    zs.append(wp.z)
            mn = (min(xs), min(ys), min(zs))
            mx = (max(xs), max(ys), max(zs))

            if predicate(src_obj.name, len(comp), mn, mx):
                selected_faces.extend(comp)

        if not selected_faces:
            bm.free()
            continue

        extracted_faces_total += len(selected_faces)

        # Build destination bmesh in cluster-local coordinates
        dst_bm = bmesh.new()
        dst_uv = dst_bm.loops.layers.uv.new("UVMap") if uv_layer is not None else None
        vert_map: dict[int, bmesh.types.BMVert] = {}

        for face in selected_faces:
            new_verts = []
            for v in face.verts:
                nv = vert_map.get(v.index)
                if nv is None:
                    wp = mw @ v.co
                    nv = dst_bm.verts.new(inv_pivot @ wp)
                    vert_map[v.index] = nv
                new_verts.append(nv)
            try:
                nf = dst_bm.faces.new(new_verts)
                nf.smooth = face.smooth
                nf.material_index = face.material_index
                if uv_layer is not None and dst_uv is not None:
                    for src_loop, dst_loop in zip(face.loops, nf.loops):
                        dst_loop[dst_uv].uv = src_loop[uv_layer].uv.copy()
            except ValueError:
                pass

        # Remove extracted faces & loose verts/edges from source mesh cleanly
        bmesh.ops.delete(bm, geom=selected_faces, context="FACES")
        loose_edges = [e for e in bm.edges if len(e.link_faces) == 0]
        if loose_edges:
            bmesh.ops.delete(bm, geom=loose_edges, context="EDGES")
        loose_verts = [v for v in bm.verts if len(v.link_faces) == 0]
        if loose_verts:
            bmesh.ops.delete(bm, geom=loose_verts, context="VERTS")

        bm.to_mesh(src_obj.data)
        src_obj.data.update()
        bm.free()

        dst_mesh = bpy.data.meshes.new(f"{cluster_name}_{src_obj.name}")
        dst_bm.to_mesh(dst_mesh)
        dst_bm.free()
        for m in src_obj.data.materials:
            dst_mesh.materials.append(m)
        dst_mesh.update()

        dst_obj = bpy.data.objects.new(f"{cluster_name}_{src_obj.name}", dst_mesh)
        collection.objects.link(dst_obj)
        dst_obj.parent = cluster_empty
        dst_obj.matrix_parent_inverse = Matrix.Identity(4)

    return extracted_faces_total


def create_pivot_empty(
    name: str,
    pivot_world: tuple[float, float, float],
    parent: bpy.types.Object,
    collection: bpy.types.Collection,
) -> bpy.types.Object:
    empty = bpy.data.objects.new(name, None)
    collection.objects.link(empty)
    empty.parent = parent
    # Compute local translation inside parent cleanly
    parent_inv = parent.matrix_world.inverted()
    empty.location = parent_inv @ Vector(pivot_world)
    empty.rotation_euler = (0.0, 0.0, 0.0)
    empty.scale = (1.0, 1.0, 1.0)
    bpy.context.view_layer.update()
    return empty


def merge_cluster_children_by_material(
    cluster_empty: bpy.types.Object,
    cluster_name: str,
    collection: bpy.types.Collection,
) -> int:
    """
    Rigid-Cluster Batching: merges all child meshes under `cluster_empty` that share
    the same primary material into ONE mesh per material, minimizing draw calls!
    """
    children = [c for c in list(cluster_empty.children) if c.type == "MESH"]
    groups: dict[str, list[bpy.types.Object]] = {}
    for c in children:
        mat_name = c.data.materials[0].name if (c.data.materials and c.data.materials[0]) else "__none__"
        groups.setdefault(mat_name, []).append(c)

    kept_meshes = 0
    for mat_name, objs in groups.items():
        if len(objs) == 1:
            kept_meshes += 1
            continue
        merged_bm = bmesh.new()
        dst_uv = merged_bm.loops.layers.uv.new("UVMap")
        mat_ref = objs[0].data.materials[0] if objs[0].data.materials else None
        for obj in objs:
            src_bm = bmesh.new()
            src_bm.from_mesh(obj.data)
            src_uv = src_bm.loops.layers.uv.active
            # Transform into cluster_empty local space
            local_m = obj.matrix_local
            vmap: dict[int, bmesh.types.BMVert] = {}
            for v in src_bm.verts:
                vmap[v.index] = merged_bm.verts.new(local_m @ v.co)
            for f in src_bm.faces:
                try:
                    nf = merged_bm.faces.new([vmap[v.index] for v in f.verts])
                    nf.smooth = f.smooth
                    if src_uv is not None:
                        for sl, dl in zip(f.loops, nf.loops):
                            dl[dst_uv].uv = sl[src_uv].uv.copy()
                except ValueError:
                    pass
            src_bm.free()
            old_mesh = obj.data
            bpy.data.objects.remove(obj, do_unlink=True)
            if old_mesh.users == 0:
                bpy.data.meshes.remove(old_mesh)

        new_mesh = bpy.data.meshes.new(f"{cluster_name}_{mat_name}")
        merged_bm.to_mesh(new_mesh)
        merged_bm.free()
        if mat_ref is not None:
            new_mesh.materials.append(mat_ref)
        new_mesh.update()
        new_obj = bpy.data.objects.new(f"{cluster_name}_{mat_name}", new_mesh)
        collection.objects.link(new_obj)
        new_obj.parent = cluster_empty
        new_obj.matrix_parent_inverse = Matrix.Identity(4)
        kept_meshes += 1

    return kept_meshes


# ---------------------------------------------------------------------------
# Panel extraction predicates (tuned to exact Ferrari 458 Spider OEM islands!)
# ---------------------------------------------------------------------------
def is_door_island(side: int) -> IslandPredicate:
    """side = -1 for DOOR_L (X < 0), +1 for DOOR_R (X > 0)."""

    def pred(obj_name: str, polys: int, mn: tuple[float, float, float], mx: tuple[float, float, float]) -> bool:
        # Mirror coordinates to left side (X < 0) for unified symmetric tests
        x0 = mn[0] if side < 0 else -mx[0]
        x1 = mx[0] if side < 0 else -mn[0]
        y0, y1 = mn[1], mx[1]
        z0, z1 = mn[2], mx[2]

        # Must be strictly on the door's side of the cabin (never cross centerline or seats)
        if x1 > -0.66:
            return False

        if obj_name == "body":
            # 1. Outer painted door skin (1321 polys x2)
            if polys >= 800 and x0 > -0.98 and x1 < -0.74 and y0 > -0.58 and y1 < 0.745 and z0 < 0.35 and z1 < 0.96:
                return True
            # 2. Side mirror shell + stalk
            if x0 < -0.96 and y0 > 0.32 and y1 < 0.65 and z0 > 0.72 and z1 < 0.95:
                return True
            # 3. Exterior flush door handle & recessed handle cup
            if x0 > -0.97 and x1 < -0.87 and y0 > -0.50 and y1 < -0.36 and z0 > 0.64 and z1 < 0.82:
                return True
            return False

        if obj_name == "chrome":
            # Side mirror reflective glass plate
            if x0 < -1.00 and x1 < -0.92 and y0 > 0.36 and y1 < 0.49 and z0 > 0.79 and z1 < 0.93:
                return True
            return False

        if obj_name == "metal":
            # Exterior keyhole cylinder on door
            if x0 < -0.93 and y0 > -0.44 and y1 < -0.39 and z0 > 0.64 and z1 < 0.70:
                return True
            # Inner aluminum door pull handle
            if x0 > -0.79 and x1 < -0.68 and y0 > 0.02 and y1 < 0.29 and z0 > 0.51 and z1 < 0.60:
                return True
            return False

        if obj_name == "interior_dark":
            # Mirror inner bezel
            if x0 < -1.00 and x1 < -0.92 and y0 > 0.36 and y1 < 0.49 and z0 > 0.79 and z1 < 0.93:
                return True
            # Door top window beltline seal & inner door frame / shut edges (exclude A-pillar z1 > 0.96 & front sill y1 > 0.74)
            if x0 > -0.97 and x1 < -0.67 and y0 > -0.57 and y1 < 0.738 and z0 > 0.21 and z1 < 0.95:
                return True
            return False

        if obj_name in ("leather", "carbon_fibre_trim", "trim", "interior_light"):
            # Inner door card leather bolster, armrest, carbon strip & stitching (strictly outboard of seats X <= -0.665)
            if x0 > -0.84 and x1 < -0.665 and y0 > -0.43 and y1 < 0.645 and z0 > 0.32 and z1 < 0.94:
                return True
            return False

        return False

    return pred


def is_hood_island(obj_name: str, polys: int, mn: tuple[float, float, float], mx: tuple[float, float, float]) -> bool:
    x0, x1 = mn[0], mx[0]
    y0, y1 = mn[1], mx[1]
    z0, z1 = mn[2], mx[2]

    if obj_name == "body":
        # Main sculpted front bonnet (1344 polys x2)
        if polys >= 800 and x0 > -0.83 and x1 < 0.83 and y0 > 0.86 and y1 < 2.17 and z0 > 0.53 and z1 < 0.87:
            return True
        # Ferrari nose crest base pad
        if x0 > -0.04 and x1 < 0.04 and y0 > 2.05 and y1 < 2.14 and z0 > 0.56 and z1 < 0.62:
            return True
        return False

    if obj_name in ("chrome", "yellow_trim"):
        # Ferrari nose shield chrome bezel & yellow enamel crest
        if x0 > -0.04 and x1 < 0.04 and y0 > 2.05 and y1 < 2.14 and z0 > 0.56 and z1 < 0.62:
            return True
        return False

    if obj_name == "interior_dark":
        # Under-hood stiffening lip / front shut gasket
        if x0 > -0.62 and x1 < 0.62 and y0 > 1.18 and y1 < 2.16 and z0 > 0.54 and z1 < 0.77:
            return True
        return False

    return False


def is_engine_deck_island(obj_name: str, polys: int, mn: tuple[float, float, float], mx: tuple[float, float, float]) -> bool:
    x0, x1 = mn[0], mx[0]
    y0, y1 = mn[1], mx[1]
    z0, z1 = mn[2], mx[2]

    if obj_name == "body":
        # Main rear louvered engine decklid (2522 polys x2)
        if polys >= 800 and x0 > -0.60 and x1 < 0.60 and y0 > -2.05 and y1 < -1.23 and z0 > 0.85 and z1 < 1.04:
            return True
        # Left/right rear deck louver border strips (54 polys)
        if polys <= 80 and x0 > -0.58 and x1 < 0.58 and y0 > -2.03 and y1 < -1.80 and z0 > 0.92 and z1 < 0.97:
            return True
        # Front hinge center lip strip (8 polys at Y=-1.27)
        if polys <= 20 and x0 > -0.32 and x1 < 0.32 and y0 > -1.30 and y1 < -1.24 and z0 > 0.90 and z1 < 1.00:
            return True
        return False

    if obj_name == "grills":
        # 6 black perforated engine-cover louver mesh inserts sitting inside the decklid cutouts!
        if x0 > -0.49 and x1 < 0.49 and y0 > -1.65 and y1 < -1.35 and z0 > 0.90 and z1 < 0.99:
            return True
        return False

    if obj_name == "interior_dark":
        # Engine cover louver blades & inner rear grille backing
        if x0 > -0.59 and x1 < 0.59 and y0 > -2.04 and y1 < -1.23 and z0 > 0.85 and z1 < 1.03:
            return True
        return False

    if obj_name == "chrome":
        # "Ferrari" chrome script lettering & latch accent mounted on the engine decklid
        if x0 > -0.14 and x1 < 0.14 and y0 > -1.96 and y1 < -1.82 and z0 > 0.86 and z1 < 0.97:
            return True
        return False

    return False


def is_obsolete_engine_bay_blocker(
    obj_name: str, polys: int, mn: tuple[float, float, float], mx: tuple[float, float, float]
) -> bool:
    """Remove dummy closed-bay engine cap plates that float across our sculpted F136 V8."""
    x0, x1 = mn[0], mx[0]
    y0, y1 = mn[1], mx[1]
    z0, z1 = mn[2], mx[2]
    if obj_name == "plastic_gray":
        # Dummy dark plate floating right over center of V8 plenums (X=[-0.083,0.077], Y=[-1.745,-1.599])
        if x0 > -0.14 and x1 < 0.14 and y0 > -1.78 and y1 < -1.56 and z0 > 0.78 and z1 < 0.90:
            return True
    return False


def delete_islands_from_meshes(
    source_meshes: list[bpy.types.Object],
    predicate: IslandPredicate,
) -> int:
    removed = 0
    for src_obj in source_meshes:
        bm = bmesh.new()
        bm.from_mesh(src_obj.data)
        bm.faces.ensure_lookup_table()
        mw = src_obj.matrix_world
        visited: set[int] = set()
        to_delete: list[bmesh.types.BMFace] = []
        for f in bm.faces:
            if f.index in visited:
                continue
            stack = [f]
            comp: list[bmesh.types.BMFace] = []
            visited.add(f.index)
            while stack:
                cur = stack.pop()
                comp.append(cur)
                for e in cur.edges:
                    for lf in e.link_faces:
                        if lf.index not in visited:
                            visited.add(lf.index)
                            stack.append(lf)
            pts = [mw @ v.co for fc in comp for v in fc.verts]
            mn = (min(p.x for p in pts), min(p.y for p in pts), min(p.z for p in pts))
            mx = (max(p.x for p in pts), max(p.y for p in pts), max(p.z for p in pts))
            if predicate(src_obj.name, len(comp), mn, mx):
                to_delete.extend(comp)
        if to_delete:
            removed += len(to_delete)
            bmesh.ops.delete(bm, geom=to_delete, context="FACES")
            bm.to_mesh(src_obj.data)
            src_obj.data.update()
        bm.free()
    return removed


# ---------------------------------------------------------------------------
# Internal solid mechanical sub-assemblies (ZERO hollow/toy blocks!)
# ---------------------------------------------------------------------------
def build_door_solid_internals(
    cb: ClusterBuilder,
    mats: dict[str, bpy.types.Material],
    side: int,
) -> None:
    """Adds solid inner door card backing, shut-face perimeter boxing, weatherstrip & aluminum hinge arms."""
    s = float(side)
    dark = mats["darkTrim"]
    alloy = mats["engineAlloy"]
    chrome = mats["chromeTrim"]

    # Contoured inner door structural core plate (tucked snugly inside outer painted door skin!)
    cb.add_box(dark, (s * 0.810, 0.09, 0.555), (0.036, 1.06, 0.46), bevel=0.008)
    # Sleek satin-black rear vertical door shut-face (trimmed cleanly above bottom rocker bevel!)
    cb.add_box(dark, (s * 0.840, -0.505, 0.565), (0.088, 0.026, 0.50), bevel=0.005)
    # Front hinge-side vertical shut-face
    cb.add_box(dark, (s * 0.835, 0.682, 0.550), (0.085, 0.024, 0.48), bevel=0.005)
    # Bottom door sill shut-face tucked strictly inside door bottom curve (zero downward overhang!)
    cb.add_box(dark, (s * 0.835, 0.09, 0.292), (0.086, 1.12, 0.022), bevel=0.004)
    # Rear mechanical latch claw assembly (machined alloy)
    cb.add_box(alloy, (s * 0.835, -0.515, 0.59), (0.038, 0.022, 0.070), bevel=0.004)
    cb.add_box(chrome, (s * 0.835, -0.522, 0.59), (0.016, 0.014, 0.026), bevel=0.002)
    # Dual forged aluminum A-pillar hinge arms bridging into chassis
    for hz in (0.41, 0.68):
        cb.add_box(alloy, (s * 0.855, 0.698, hz), (0.048, 0.044, 0.028), bevel=0.004)
        cb.add_cylinder(chrome, (s * 0.880, 0.702, hz - 0.022), (s * 0.880, 0.702, hz + 0.022), 0.0075, segments=12)


def build_chassis_door_jambs(
    cb: ClusterBuilder,
    mats: dict[str, bpy.types.Material],
) -> None:
    """Adds OEM recessed door-jamb frames, aluminum sill kickplates, striker pins & weatherstrip to main body."""
    dark = mats["darkTrim"]
    alloy = mats["engineAlloy"]
    chrome = mats["chromeTrim"]
    carbon = mats["carbonTrim"]

    for side in (-1, 1):
        s = float(side)
        # Wide boxed rocker door sill step (tucked cleanly inboard of outer rocker so closed state is 100% seamless!)
        cb.add_box(dark, (s * 0.790, 0.08, 0.232), (0.14, 1.22, 0.062), bevel=0.008)
        # Brushed aluminum & carbon Ferrari door sill scuff plate
        cb.add_box(carbon, (s * 0.785, 0.06, 0.265), (0.110, 0.92, 0.008), bevel=0.002)
        cb.add_box(alloy, (s * 0.785, 0.06, 0.270), (0.050, 0.42, 0.005), bevel=0.0015)

        # Front A-pillar hinge bulkhead jamb (strictly inboard |X| <= 0.840m, never pokes outer fender!)
        cb.add_box(dark, (s * 0.780, 0.728, 0.530), (0.125, 0.052, 0.55), bevel=0.006)
        # Rear B-pillar latch bulkhead jamb (strictly inboard |X| <= 0.835m, never pokes side intake scoop!)
        cb.add_box(dark, (s * 0.775, -0.555, 0.525), (0.120, 0.055, 0.54), bevel=0.006)
        # Chrome U-bolt door latch striker on B-pillar jamb
        cb.add_box(alloy, (s * 0.818, -0.522, 0.59), (0.022, 0.018, 0.058), bevel=0.003)
        cb.add_cylinder(chrome, (s * 0.828, -0.522, 0.576), (s * 0.828, -0.522, 0.604), 0.005, segments=10)

        # Continuous tubular rubber weatherstrip gasket around jamb perimeter
        gasket_pts = [
            (s * 0.748, 0.700, 0.80),
            (s * 0.748, 0.700, 0.27),
            (s * 0.748, -0.525, 0.27),
            (s * 0.748, -0.525, 0.82),
        ]
        cb.add_tube_path(dark, gasket_pts, radius=0.010, sides=8, cap_ends=True)


def build_hood_solid_internals(
    cb: ClusterBuilder,
    mats: dict[str, bpy.types.Material],
) -> None:
    """Adds OEM stamped under-hood structural inner frame, sound liner & chrome latch hook to HOOD."""
    dark = mats["darkTrim"]
    chrome = mats["chromeTrim"]
    alloy = mats["engineAlloy"]

    # Sloped contoured under-hood inner liner following hood camber (Y=0.94..2.04)
    # Build 5 cross-section loft rings hugging right underneath the curved outer hood skin
    slices = [
        (0.95, 0.64, 0.808),
        (1.22, 0.62, 0.758),
        (1.52, 0.58, 0.692),
        (1.82, 0.51, 0.618),
        (2.04, 0.38, 0.558),
    ]
    rings = []
    for y, hw, z_top in slices:
        z_bot = z_top - 0.018
        rings.append([
            (-hw, y, z_top),
            (0.0, y, z_top + 0.008),
            (hw, y, z_top),
            (hw * 0.94, y, z_bot),
            (0.0, y, z_bot + 0.006),
            (-hw * 0.94, y, z_bot),
        ])
    cb.add_loft(dark, rings, cap_ends=True)

    # Diagonal structural stiffening ribs on the underside
    for sx in (-1.0, 1.0):
        cb.add_tube_path(
            dark,
            [(sx * 0.52, 1.00, 0.785), (sx * 0.16, 1.50, 0.682), (sx * 0.34, 1.96, 0.572)],
            radius=0.013,
            sides=8,
        )
    # Front chrome hood striker latch loop + rear forged aluminum hinge brackets
    cb.add_box(chrome, (0.0, 2.02, 0.542), (0.045, 0.025, 0.036), bevel=0.004)
    for sx in (-1.0, 1.0):
        cb.add_box(alloy, (sx * 0.56, 0.92, 0.805), (0.036, 0.085, 0.030), bevel=0.004)


def build_frunk_tub_and_struts(
    cb: ClusterBuilder,
    mats: dict[str, bpy.types.Material],
) -> None:
    """Adds deep charcoal carpeted Ferrari 458 frunk tub, cowl shroud, fluid caps & twin gas struts to main body."""
    carpet = mats["carpet"]
    dark = mats["darkTrim"]
    carbon = mats["carbonTrim"]
    alloy = mats["engineAlloy"]
    chrome = mats["chromeTrim"]
    red = mats["engineRed"]

    # Sloped upper deck perimeter collar sealing fender inner edges around the frunk opening
    # Left & right fender aprons (prevent seeing down into front wheel arches)
    for sx in (-1.0, 1.0):
        cb.add_box(dark, (sx * 0.65, 1.48, 0.57), (0.20, 1.06, 0.18), rot_euler=(-0.21, 0.0, 0.0), bevel=0.010)
        cb.add_box(carbon, (sx * 0.58, 1.46, 0.665), (0.11, 0.92, 0.022), rot_euler=(-0.21, 0.0, 0.0), bevel=0.005)

    # Front nose slam panel & latch receiver pocket
    cb.add_box(carbon, (0.0, 1.98, 0.540), (1.16, 0.20, 0.045), bevel=0.008)
    cb.add_box(alloy, (0.0, 1.99, 0.558), (0.09, 0.055, 0.024), bevel=0.004)

    # Rear cowl bulkhead & carbon battery/service access cover
    cb.add_box(carbon, (0.0, 1.02, 0.725), (1.28, 0.24, 0.14), bevel=0.010)
    # Authentic Ferrari yellow/red/alloy service caps tucked along rear cowl shelf
    cb.add_cylinder(alloy, (-0.38, 1.04, 0.785), (-0.38, 1.04, 0.810), 0.026, segments=14)
    cb.add_cylinder(red, (0.36, 1.04, 0.785), (0.36, 1.04, 0.808), 0.024, segments=14)

    # Deep recessed carpeted luggage tub (4 walls + recessed floor pan, zero bottom see-through!)
    cb.add_box(carpet, (0.0, 1.50, 0.265), (0.98, 0.82, 0.040), bevel=0.010)  # floor
    cb.add_box(carpet, (0.0, 1.11, 0.475), (0.98, 0.045, 0.42), bevel=0.008)  # rear wall
    cb.add_box(carpet, (0.0, 1.88, 0.405), (0.96, 0.045, 0.29), bevel=0.008)  # front wall
    for sx in (-1.0, 1.0):
        cb.add_box(carpet, (sx * 0.48, 1.50, 0.445), (0.045, 0.80, 0.36), bevel=0.008)  # side walls
    # Subtle leather luggage tie-down strap bars in tub floor
    for sy in (1.32, 1.68):
        cb.add_box(alloy, (0.0, sy, 0.289), (0.72, 0.018, 0.008), bevel=0.002)

    # Continuous rubber perimeter weatherstrip lip around frunk opening
    lip = [
        (-0.52, 1.12, 0.718),
        (0.52, 1.12, 0.718),
        (0.49, 1.88, 0.562),
        (-0.49, 1.88, 0.562),
        (-0.52, 1.12, 0.718),
    ]
    cb.add_tube_path(dark, lip, radius=0.011, sides=8, cap_ends=False)

    # Twin slender hydraulic gas struts on left & right sides (resting nicely inside the bay!)
    for sx in (-1.0, 1.0):
        p_base = (sx * 0.52, 1.48, 0.60)
        p_mid = (sx * 0.53, 1.32, 0.675)
        p_top = (sx * 0.54, 1.16, 0.745)
        cb.add_cylinder(dark, p_base, p_mid, 0.0105, segments=12)
        cb.add_cylinder(chrome, p_mid, p_top, 0.0055, segments=10)
        cb.add_box(alloy, p_base, (0.022, 0.026, 0.022), bevel=0.003)


def build_engine_deck_internals(
    cb: ClusterBuilder,
    mats: dict[str, bpy.types.Material],
) -> None:
    """Adds carbon underside frame & louver reinforcement ribs to ENGINE_DECK."""
    dark = mats["darkTrim"]
    carbon = mats["carbonTrim"]
    alloy = mats["engineAlloy"]

    # Underside perimeter reinforcement rails (so raised engine lid looks solid & finished!)
    for sx in (-1.0, 1.0):
        cb.add_box(carbon, (sx * 0.515, -1.64, 0.935), (0.055, 0.72, 0.022), rot_euler=(0.11, 0.0, 0.0), bevel=0.004)
    cb.add_box(carbon, (0.0, -1.29, 0.985), (1.06, 0.065, 0.024), bevel=0.004)
    cb.add_box(carbon, (0.0, -1.98, 0.918), (1.04, 0.065, 0.022), bevel=0.004)
    # Forward machined hinge brackets + rear latch pin
    for sx in (-1.0, 1.0):
        cb.add_box(alloy, (sx * 0.44, -1.275, 0.982), (0.036, 0.065, 0.028), bevel=0.004)
    cb.add_cylinder(alloy, (0.0, -1.99, 0.915), (0.0, -1.99, 0.880), 0.007, segments=10)


def build_engine_bay_cavity(
    cb: ClusterBuilder,
    mats: dict[str, bpy.types.Material],
) -> None:
    """
    Adds deep solid engine bay tub, heat shields, carbon bay shrouds, machined diagonal
    strut-tower brace & twin decklid gas struts to the main chassis (stays put during Exploded View!).
    """
    dark = mats["darkTrim"]
    carbon = mats["carbonTrim"]
    alloy = mats["engineAlloy"]
    chrome = mats["chromeTrim"]

    # Solid dark lower engine bay floor pan + front firewall + side walls + rear transom (ZERO ground see-through!)
    cb.add_box(dark, (0.0, -1.62, 0.34), (1.20, 0.84, 0.036), bevel=0.006)
    cb.add_box(dark, (0.0, -1.22, 0.64), (1.22, 0.045, 0.62), bevel=0.006)  # front cabin firewall
    cb.add_box(dark, (0.0, -2.02, 0.60), (1.18, 0.045, 0.54), bevel=0.006)  # rear transom bulkhead
    for sx in (-1.0, 1.0):
        cb.add_box(dark, (sx * 0.585, -1.62, 0.62), (0.045, 0.82, 0.56), bevel=0.006)

    # Reflective dimpled stainless heat-shield plates lining front firewall & side flanks
    cb.add_box(chrome, (0.0, -1.255, 0.62), (0.86, 0.012, 0.34), bevel=0.003)
    for sx in (-1.0, 1.0):
        cb.add_box(chrome, (sx * 0.545, -1.64, 0.56), (0.012, 0.62, 0.24), bevel=0.003)

    # Gloss 2x2 twill carbon-fiber Ferrari 458 engine bay perimeter shrouds (iconic visual framing!)
    for sx in (-1.0, 1.0):
        cb.add_box(carbon, (sx * 0.50, -1.63, 0.865), (0.14, 0.76, 0.026), rot_euler=(0.10, 0.0, 0.0), bevel=0.006)
    cb.add_box(carbon, (0.0, -1.26, 0.915), (1.10, 0.09, 0.026), bevel=0.005)
    cb.add_box(carbon, (0.0, -1.98, 0.845), (1.06, 0.09, 0.026), bevel=0.005)

    # Structural cast-aluminum longitudinal subframe rails & diagonal shock-tower cross-brace!
    for sx in (-1.0, 1.0):
        cb.add_box(alloy, (sx * 0.44, -1.62, 0.42), (0.055, 0.78, 0.065), bevel=0.006)
        # Rear strut tower aluminum casting domes
        cb.add_cylinder(alloy, (sx * 0.48, -1.495, 0.68), (sx * 0.48, -1.495, 0.83), 0.075, 0.062, segments=16)
        cb.add_cylinder(dark, (sx * 0.48, -1.495, 0.83), (sx * 0.48, -1.495, 0.842), 0.042, segments=14)
        # Diagonal machined aluminum engine-bay strut-tower braces
        cb.add_cylinder(alloy, (sx * 0.48, -1.495, 0.815), (sx * 0.14, -1.28, 0.875), 0.015, segments=12)
        cb.add_cylinder(alloy, (sx * 0.48, -1.495, 0.815), (sx * 0.32, -1.92, 0.815), 0.013, segments=12)

    # Twin slender hydraulic decklid gas struts flanking the rear bay
    for sx in (-1.0, 1.0):
        p0 = (sx * 0.515, -1.76, 0.78)
        pm = (sx * 0.515, -1.56, 0.855)
        p1 = (sx * 0.515, -1.38, 0.925)
        cb.add_cylinder(dark, p0, pm, 0.010, segments=12)
        cb.add_cylinder(chrome, pm, p1, 0.0055, segments=10)
        cb.add_box(alloy, p0, (0.020, 0.024, 0.020), bevel=0.003)


def build_ferrari_f136_v8_engine(
    cb: ClusterBuilder,
    mats: dict[str, bpy.types.Material],
) -> None:
    """
    Hero-grade sculpted Ferrari F136 4.5L 90-degree V8 Engine Assembly (`ENGINE_V8`):
    - Cast aluminum 90° V8 block, sump & rear 7-speed DCT transaxle
    - Iconic crinkle-red dual intake plenums with cast ribs & machined silver Ferrari plaques
    - Iconic crinkle-red canted dual valve covers + coil packs + billet oil filler cap
    - 8 curved brushed-aluminum individual intake runners + dual throttle bodies
    - Gloss 2x2 twill carbon-fiber twin airbox & cold-air intake snorkels
    - Tubular 4-into-1 stainless-steel exhaust headers
    - Front belt drive pulleys & ribbed belt
    """
    red = mats["engineRed"]
    alloy = mats["engineAlloy"]
    carbon = mats["carbonTrim"]
    chrome = mats["chromeTrim"]
    dark = mats["darkTrim"]

    # 1. Cast-Aluminum 90° V8 Crankcase Block, Dry-Sump Pan & Rear 7-Speed DCT Gearbox
    cb.add_box(alloy, (0.0, -1.56, 0.51), (0.34, 0.56, 0.22), bevel=0.018)
    cb.add_box(dark, (0.0, -1.56, 0.39), (0.28, 0.52, 0.06), bevel=0.010)  # sump pan
    # Rear Getrag 7-speed DCT transaxle bellhousing & finned casing
    cb.add_cylinder(alloy, (0.0, -1.80, 0.51), (0.0, -1.96, 0.49), 0.145, 0.105, segments=18)
    for k in range(5):
        fy = -1.82 - k * 0.028
        cb.add_box(alloy, (0.0, fy, 0.52), (0.25 - k * 0.012, 0.010, 0.18 - k * 0.010), bevel=0.002)

    # 2. Twin Canted Cylinder Heads (90° V-angle = ±45° roll) + Iconic Crinkle-Red Valve Covers!
    for sx in (-1.0, 1.0):
        # Aluminum cylinder head casting
        cb.add_box(alloy, (sx * 0.22, -1.56, 0.615), (0.16, 0.54, 0.13), rot_euler=(0.0, sx * 0.68, 0.0), bevel=0.014)
        # Crinkle-red Ferrari valve cover sitting prominently outboard
        cb.add_box(red, (sx * 0.295, -1.56, 0.685), (0.135, 0.52, 0.072), rot_euler=(0.0, sx * 0.68, 0.0), bevel=0.012)
        # 4 machined aluminum ignition coil-pack bosses & bolts along each valve cover
        for ci in range(4):
            cy = -1.37 - ci * 0.125
            cb.add_box(dark, (sx * 0.325, cy, 0.718), (0.045, 0.052, 0.018), rot_euler=(0.0, sx * 0.68, 0.0), bevel=0.003)
            cb.add_cylinder(
                chrome,
                (sx * 0.33, cy, 0.722),
                (sx * 0.345, cy, 0.735),
                0.006,
                segments=8,
            )

    # 3. Iconic High-Mount Ferrari F136 Crinkle-Red Twin Sculpted Intake Plenums!
    for sx in (-1.0, 1.0):
        # Tapered sculpted red plenum body (lofted for organic Italian casting silhouette!)
        plenum_rings = []
        for idx, (py, w_scale, h_scale, z_off) in enumerate([
            (-1.31, 0.72, 0.72, 0.012),
            (-1.39, 0.96, 0.96, 0.016),
            (-1.56, 1.00, 1.00, 0.010),
            (-1.74, 0.92, 0.94, -0.004),
            (-1.82, 0.66, 0.68, -0.014),
        ]):
            cx = sx * 0.145
            cz = 0.805 + z_off
            rx = 0.095 * w_scale
            rz = 0.058 * h_scale
            ring = []
            for a_i in range(10):
                ang = (2.0 * math.pi * a_i) / 10
                # Flattened top & rounded shoulders like real F136 casting
                px = cx + math.cos(ang) * rx
                pz = cz + math.sin(ang) * rz * (0.82 if math.sin(ang) > 0 else 1.05)
                ring.append((px, py, pz))
            plenum_rings.append(ring)
        cb.add_loft(red, plenum_rings, cap_ends=True)

        # Machined silver raised longitudinal script/fin ribs atop each red plenum!
        for rx_off in (-0.028, 0.0, 0.028):
            cb.add_box(chrome, (sx * 0.145 + rx_off, -1.56, 0.861), (0.008, 0.38, 0.007), rot_euler=(0.06, 0.0, 0.0), bevel=0.0015)
        # Transverse cast reinforcement ribs along red plenums
        for ri in range(4):
            ry = -1.39 - ri * 0.115
            cb.add_box(red, (sx * 0.145, ry, 0.850), (0.165, 0.016, 0.022), bevel=0.004)

    # Red central balance crossover manifold uniting left & right plenums!
    for by in (-1.40, -1.56, -1.72):
        cb.add_cylinder(red, (-0.11, by, 0.810), (0.11, by, 0.810), 0.026, segments=14)
        cb.add_cylinder(chrome, (-0.012, by, 0.810), (0.012, by, 0.810), 0.029, segments=14)

    # 4. 8 Sculpted Brushed-Aluminum Curved Intake Runners (4 per bank!)
    for sx in (-1.0, 1.0):
        for ci in range(4):
            cy = -1.375 - ci * 0.122
            pts = [
                (sx * 0.185, cy, 0.785),
                (sx * 0.245, cy, 0.768),
                (sx * 0.265, cy, 0.735),
                (sx * 0.240, cy, 0.695),
            ]
            cb.add_tube_path(alloy, pts, radius=0.021, sides=12, cap_ends=True)
            # Machined billet hose clamp collars on each runner
            cb.add_cylinder(chrome, (sx * 0.240, cy, 0.742), (sx * 0.252, cy, 0.752), 0.024, segments=12)

    # 5. Twin Brushed-Aluminum Throttle Bodies + Gloss 2x2 Carbon-Fiber Rear Airbox!
    cb.add_box(carbon, (0.0, -1.91, 0.755), (0.52, 0.13, 0.115), bevel=0.016)
    for sx in (-1.0, 1.0):
        # Aluminum throttle body throat connecting carbon airbox to each red plenum
        cb.add_cylinder(alloy, (sx * 0.145, -1.80, 0.790), (sx * 0.145, -1.875, 0.770), 0.044, 0.048, segments=16)
        cb.add_cylinder(chrome, (sx * 0.145, -1.825, 0.783), (sx * 0.145, -1.842, 0.779), 0.050, segments=16)
        # Carbon cold-air intake snorkel sweeping out toward side fender ducts
        snorkel = [
            (sx * 0.23, -1.91, 0.755),
            (sx * 0.36, -1.88, 0.765),
            (sx * 0.45, -1.78, 0.795),
        ]
        cb.add_tube_path(carbon, snorkel, radius=0.036, sides=12, cap_ends=True)

    # 6. Billet Oil Filler Cap, Coolant Expansion Tank & Front Accessory Belt Drive Pulleys
    cb.add_cylinder(alloy, (0.295, -1.34, 0.735), (0.295, -1.34, 0.765), 0.026, segments=16)
    cb.add_cylinder(red, (0.295, -1.34, 0.765), (0.295, -1.34, 0.774), 0.022, segments=16)
    # Billet aluminum dry-sump breather & coolant canister
    cb.add_cylinder(alloy, (-0.36, -1.34, 0.62), (-0.36, -1.34, 0.76), 0.046, segments=16)
    cb.add_cylinder(dark, (-0.36, -1.34, 0.76), (-0.36, -1.34, 0.782), 0.024, segments=14)
    # Front timing cover pulleys & serpentine drive belt (visible from front 3/4 & exploded view!)
    pulley_specs = [
        (0.0, 0.49, 0.068),
        (-0.14, 0.56, 0.044),
        (0.14, 0.56, 0.044),
        (0.0, 0.65, 0.038),
    ]
    for px, pz, pr in pulley_specs:
        cb.add_cylinder(alloy, (px, -1.275, pz), (px, -1.250, pz), pr, segments=18)
        cb.add_cylinder(chrome, (px, -1.250, pz), (px, -1.242, pz), pr * 0.42, segments=12)
    belt_pts = [
        (0.0, -1.262, 0.422),
        (-0.14, -1.262, 0.545),
        (0.0, -1.262, 0.688),
        (0.14, -1.262, 0.545),
        (0.0, -1.262, 0.422),
    ]
    cb.add_tube_path(dark, belt_pts, radius=0.0085, sides=8, cap_ends=False)

    # 7. Tubular 4-into-1 Stainless-Steel Exhaust Headers curving into rear collectors!
    for sx in (-1.0, 1.0):
        for ci in range(4):
            cy = -1.37 - ci * 0.12
            hdr = [
                (sx * 0.31, cy, 0.565),
                (sx * 0.43, cy - 0.04, 0.545),
                (sx * 0.44, cy - 0.12, 0.470),
                (sx * 0.34, -1.86, 0.435),
            ]
            cb.add_tube_path(chrome, hdr, radius=0.017, sides=10, cap_ends=True)
        # Rear exhaust merge collector
        cb.add_cylinder(chrome, (sx * 0.34, -1.84, 0.435), (sx * 0.18, -1.99, 0.420), 0.036, 0.030, segments=14)


def build_active_rear_wing(
    cb: ClusterBuilder,
    mats: dict[str, bpy.types.Material],
) -> None:
    """
    Sleek flush-integrated carbon-fiber active rear aero airfoil (`WING_ACTIVE`)
    with sculpted endplates & dual precision machined-aluminum hydraulic actuators.
    Stowed flush at 0°, pitches smoothly to 18° (Aero) and 42° (Airbrake!).
    """
    carbon = mats["carbonTrim"]
    alloy = mats["engineAlloy"]
    chrome = mats["chromeTrim"]
    dark = mats["darkTrim"]

    # Sculpted cambered Pininfarina active rear aero airfoil (12 spanwise stations, X=-0.55 to +0.55)
    # Leading edge cleanly seated at pivot Y = -2.012, chord = 0.195m sweeping flush along tail crest!
    chord_prof = [
        (0.00, 0.002),
        (0.035, 0.016),
        (0.095, 0.022),
        (0.160, 0.018),
        (0.195, 0.010),
        (0.155, 0.002),
        (0.065, -0.002),
        (0.010, -0.002),
    ]
    rings = []
    span_n = 12
    for i in range(span_n + 1):
        u = (i / span_n) * 2.0 - 1.0  # -1 .. +1
        x = u * 0.55
        # Subtle Ferrari tail deck crown arch + slight rearward sweep at center
        arch_z = 0.955 - 0.014 * (u * u)
        sweep_y = -2.012 + 0.018 * (u * u)
        chord_scale = 1.0 - 0.15 * (u * u)
        ring = []
        for cy, cz in chord_prof:
            ring.append((x, sweep_y - cy * chord_scale, arch_z + cz))
        rings.append(ring)
    cb.add_loft(carbon, rings, cap_ends=True)

    # Sleek beveled carbon-fiber aero endplates / winglets at wingtips
    for sx in (-1.0, 1.0):
        cb.add_box(carbon, (sx * 0.555, -2.085, 0.952), (0.011, 0.175, 0.038), rot_euler=(-0.08, 0.0, 0.0), bevel=0.003)

    # Subtle machined-aluminum gurney-flap trailing accent trim
    cb.add_box(alloy, (0.0, -2.198, 0.964), (1.02, 0.009, 0.008), bevel=0.002)

    # Dual CNC-machined brushed-aluminum hydraulic actuator pylons & chrome pistons underneath
    for sx in (-1.0, 1.0):
        ax = sx * 0.32
        # Upper wing-mount billet clevis
        cb.add_box(alloy, (ax, -2.080, 0.942), (0.034, 0.092, 0.022), bevel=0.004)
        # Dual telescopic hydraulic piston cylinders extending down into rear tail deck (dramatic when pitched 42°!)
        cb.add_cylinder(chrome, (ax, -2.075, 0.938), (ax, -2.055, 0.855), 0.0115, segments=12)
        cb.add_cylinder(alloy, (ax, -2.062, 0.895), (ax, -2.048, 0.845), 0.0175, segments=14)
        cb.add_box(dark, (ax, -2.050, 0.848), (0.042, 0.054, 0.016), bevel=0.003)


def build_wheel_well_liners(
    cb: ClusterBuilder,
    mats: dict[str, bpy.types.Material],
    wheel_centers: dict[str, Vector],
) -> None:
    """Adds solid matte-black inner wheel-arch splash liners on the main chassis behind each suspension."""
    dark = mats["darkTrim"]
    for key, wc in wheel_centers.items():
        side = -1.0 if wc.x < 0 else 1.0
        # Curved arch inner wall tucked cleanly inboard of suspension & fender arch (never peeks under rear droop!)
        cb.add_box(dark, (side * 0.44, wc.y, wc.z + 0.06), (0.032, 0.68, 0.44), bevel=0.012)
        cb.add_box(dark, (side * 0.54, wc.y, wc.z + 0.395), (0.20, 0.52, 0.022), bevel=0.006)


def build_double_wishbone_suspension(
    cb: ClusterBuilder,
    mats: dict[str, bpy.types.Material],
    wheel_center: Vector,
    is_front: bool,
) -> None:
    """
    Sculpted CNC-machined aluminum Double-Wishbone Upper/Lower A-Arms,
    cast upright knuckle, steering tie-rod / drive half-shaft, and
    true helical red Coilover Shock Spring inside each wheel well!
    """
    alloy = mats["engineAlloy"]
    red = mats["engineRed"]
    yellow = mats["caliperYellow"]
    chrome = mats["chromeTrim"]
    dark = mats["darkTrim"]

    side = -1.0 if wheel_center.x < 0 else 1.0
    wy = wheel_center.y
    wz = wheel_center.z

    x_in = side * 0.465
    x_out = side * 0.755

    # 1. Lower CNC-machined aluminum A-arm wishbone (wide triangular stance!)
    lb_front = (x_in, wy + 0.18, wz - 0.115)
    lb_rear = (x_in, wy - 0.18, wz - 0.115)
    lb_ball = (x_out, wy, wz - 0.125)
    cb.add_cylinder(alloy, lb_front, lb_ball, 0.017, 0.014, segments=12)
    cb.add_cylinder(alloy, lb_rear, lb_ball, 0.017, 0.014, segments=12)
    cb.add_cylinder(alloy, lb_front, lb_rear, 0.013, segments=10)
    # Billet chassis pivot bushings
    for bp in (lb_front, lb_rear):
        cb.add_cylinder(dark, (bp[0], bp[1] - 0.025, bp[2]), (bp[0], bp[1] + 0.025, bp[2]), 0.022, segments=12)

    # 2. Upper machined-aluminum A-arm wishbone
    ub_front = (x_in + side * 0.03, wy + 0.135, wz + 0.145)
    ub_rear = (x_in + side * 0.03, wy - 0.135, wz + 0.145)
    ub_ball = (x_out - side * 0.02, wy, wz + 0.140)
    cb.add_cylinder(alloy, ub_front, ub_ball, 0.014, 0.012, segments=12)
    cb.add_cylinder(alloy, ub_rear, ub_ball, 0.014, 0.012, segments=12)
    for bp in (ub_front, ub_rear):
        cb.add_cylinder(dark, (bp[0], bp[1] - 0.022, bp[2]), (bp[0], bp[1] + 0.022, bp[2]), 0.019, segments=12)

    # 3. Sculpted cast-aluminum hub upright / steering knuckle
    cb.add_box(alloy, (x_out - side * 0.015, wy, wz), (0.055, 0.105, 0.285), bevel=0.010)
    cb.add_cylinder(alloy, (x_out - side * 0.04, wy, wz), (x_out + side * 0.035, wy, wz), 0.058, 0.048, segments=16)

    # 4. Steering tie-rod (front) or heavy CV drive half-shaft with ribbed boots (rear)
    if is_front:
        cb.add_cylinder(dark, (x_in, wy - 0.10, wz - 0.04), (x_out - side * 0.02, wy - 0.07, wz - 0.03), 0.010, segments=10)
        cb.add_cylinder(alloy, (x_out - side * 0.05, wy - 0.075, wz - 0.03), (x_out - side * 0.01, wy - 0.07, wz - 0.03), 0.015, segments=10)
    else:
        cb.add_cylinder(dark, (x_in - side * 0.04, wy, wz), (x_out - side * 0.02, wy, wz), 0.018, segments=12)
        cb.add_cylinder(dark, (x_in - side * 0.02, wy, wz), (x_in + side * 0.06, wy, wz), 0.034, 0.022, segments=12)
        cb.add_cylinder(dark, (x_out - side * 0.08, wy, wz), (x_out - side * 0.02, wy, wz), 0.022, 0.034, segments=12)

    # 5. Performance Helical Coilover Shock Absorber (Yellow Bilstein/Ohlins body + Red Coil Spring + Chrome Shaft!)
    c_bot = (x_out - side * 0.085, wy + (0.04 if is_front else -0.04), wz - 0.110)
    c_top = (x_in + side * 0.060, wy + (0.02 if is_front else -0.02), wz + 0.295)
    c_v0 = Vector(c_bot)
    c_v1 = Vector(c_top)
    c_mid_bot = tuple(c_v0.lerp(c_v1, 0.16))
    c_mid_top = tuple(c_v0.lerp(c_v1, 0.84))
    c_body_top = tuple(c_v0.lerp(c_v1, 0.62))

    # Anodized gold/yellow damper cylinder + chrome piston shaft + machined top mount
    cb.add_cylinder(yellow, c_bot, c_body_top, 0.024, 0.024, segments=14)
    cb.add_cylinder(chrome, c_body_top, c_top, 0.011, 0.011, segments=12)
    cb.add_cylinder(alloy, c_mid_bot, tuple(c_v0.lerp(c_v1, 0.21)), 0.042, 0.042, segments=14)  # lower spring perch
    cb.add_cylinder(alloy, tuple(c_v0.lerp(c_v1, 0.81)), tuple(c_v0.lerp(c_v1, 0.87)), 0.044, 0.044, segments=14)  # upper perch
    # True 3D Helical Red Coilover Spring (6.5 turns!)
    cb.add_helix(red, c_mid_bot, c_mid_top, coil_radius=0.037, wire_radius=0.0075, turns=6.5, steps_per_turn=12, sides=8)


# ---------------------------------------------------------------------------
# Main surgical articulation pipeline
# ---------------------------------------------------------------------------
def main() -> None:
    parser = argparse.ArgumentParser(description="Level 2 Surgical Articulation for MIT Ferrari 458 Spider")
    parser.add_argument(
        "--in",
        dest="in_path",
        default="src/assets/hypercar12r/models/ferrari-normalized.glb",
        help="Input normalized Ferrari GLB path",
    )
    parser.add_argument(
        "--out",
        dest="out_path",
        default="src/assets/hypercar12r/models/ferrari-articulated.glb",
        help="Output articulated Level 2 Ferrari GLB path",
    )
    parser.add_argument(
        "--joints",
        dest="joints_path",
        default="src/assets/hypercar12r/models/ferrari-articulated.joints.json",
        help="Output Q2 IndustrialAssemblyManifest JSON path",
    )
    args = parser.parse_args()

    in_path = Path(args.in_path).resolve()
    out_path = Path(args.out_path).resolve()
    joints_path = Path(args.joints_path).resolve()

    if not in_path.exists():
        raise FileNotFoundError(f"Input GLB not found: {in_path}")

    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=str(in_path))
    bpy.context.view_layer.update()

    collection = bpy.context.scene.collection
    root_node = bpy.data.objects.get("RootNode")
    main_obj = bpy.data.objects.get("main")
    if root_node is None or main_obj is None:
        raise RuntimeError("Expected 'RootNode' and 'main' nodes inside ferrari-normalized.glb")

    mats = ensure_mechanical_materials()

    # Gather original chassis meshes under `main` (skipping taillight/brake LEDs for speed & safety)
    source_meshes = [
        c
        for c in list(main_obj.children)
        if c.type == "MESH" and c.name not in ("lights_red", "brakes", "lights", "leds", "glass", "wipers")
    ]

    # Measure exact wheel world centers (preserved untouched!)
    wheel_centers: dict[str, Vector] = {}
    for wk in ("wheel_fl", "wheel_fr", "wheel_rl", "wheel_rr"):
        wo = bpy.data.objects.get(wk)
        if wo is None:
            raise RuntimeError(f"Missing wheel node '{wk}' in input GLB")
        wheel_centers[wk] = wo.matrix_world.translation.copy()

    # Define exact Blender world-space hinge pivots (X right, +Y forward, +Z up)
    pivots_bl: dict[str, tuple[float, float, float]] = {
        "DOOR_L": (-0.892, 0.708, 0.560),
        "DOOR_R": (0.882, 0.708, 0.560),
        "HOOD": (0.0, 0.895, 0.832),
        "ENGINE_DECK": (0.0, -1.255, 1.005),
        "WING_ACTIVE": (0.0, -2.015, 0.952),
        "ENGINE_V8": (0.0, -1.580, 0.640),
        "SUSPENSION_FL": (-0.610, wheel_centers["wheel_fl"].y, wheel_centers["wheel_fl"].z),
        "SUSPENSION_FR": (0.610, wheel_centers["wheel_fr"].y, wheel_centers["wheel_fr"].z),
        "SUSPENSION_RL": (-0.610, wheel_centers["wheel_rl"].y, wheel_centers["wheel_rl"].z),
        "SUSPENSION_RR": (0.610, wheel_centers["wheel_rr"].y, wheel_centers["wheel_rr"].z),
    }

    # 1. Create rigid-cluster pivot empties parented cleanly under identity `RootNode`
    #    (`main` has a legacy CAD quaternion rotation; `RootNode` is exact identity car-local space!)
    pivots: dict[str, bpy.types.Object] = {
        name: create_pivot_empty(name, pos, root_node, collection)
        for name, pos in pivots_bl.items()
    }

    # 2. Surgically separate OEM Ferrari panels along real shutlines + clear obsolete closed-bay cap plates
    counts = {
        "DOOR_L": extract_islands_to_cluster(source_meshes, pivots["DOOR_L"], "DOOR_L", is_door_island(-1), collection),
        "DOOR_R": extract_islands_to_cluster(source_meshes, pivots["DOOR_R"], "DOOR_R", is_door_island(+1), collection),
        "HOOD": extract_islands_to_cluster(source_meshes, pivots["HOOD"], "HOOD", is_hood_island, collection),
        "ENGINE_DECK": extract_islands_to_cluster(source_meshes, pivots["ENGINE_DECK"], "ENGINE_DECK", is_engine_deck_island, collection),
    }
    cleared_blockers = delete_islands_from_meshes(source_meshes, is_obsolete_engine_bay_blocker)
    print("Extracted OEM panel faces:", counts, "| Cleared closed-bay blocker faces:", cleared_blockers)
    for k, v in counts.items():
        if v < 500:
            raise RuntimeError(f"Expected >= 500 OEM faces for {k}, got {v} — check island predicates!")

    # 3. Build solid OEM inner panels & mechanical internals for each movable cluster
    door_l_cb = ClusterBuilder("DOOR_L_INT", pivots["DOOR_L"], Vector(pivots_bl["DOOR_L"]))
    build_door_solid_internals(door_l_cb, mats, side=-1)
    door_l_cb.build(collection)

    door_r_cb = ClusterBuilder("DOOR_R_INT", pivots["DOOR_R"], Vector(pivots_bl["DOOR_R"]))
    build_door_solid_internals(door_r_cb, mats, side=+1)
    door_r_cb.build(collection)

    hood_cb = ClusterBuilder("HOOD_INT", pivots["HOOD"], Vector(pivots_bl["HOOD"]))
    build_hood_solid_internals(hood_cb, mats)
    hood_cb.build(collection)

    deck_cb = ClusterBuilder("ENGINE_DECK_INT", pivots["ENGINE_DECK"], Vector(pivots_bl["ENGINE_DECK"]))
    build_engine_deck_internals(deck_cb, mats)
    deck_cb.build(collection)

    wing_cb = ClusterBuilder("WING_ACTIVE", pivots["WING_ACTIVE"], Vector(pivots_bl["WING_ACTIVE"]))
    build_active_rear_wing(wing_cb, mats)
    wing_cb.build(collection)

    v8_cb = ClusterBuilder("ENGINE_V8", pivots["ENGINE_V8"], Vector(pivots_bl["ENGINE_V8"]))
    build_ferrari_f136_v8_engine(v8_cb, mats)
    v8_cb.build(collection)

    for cname, wkey, is_front in [
        ("SUSPENSION_FL", "wheel_fl", True),
        ("SUSPENSION_FR", "wheel_fr", True),
        ("SUSPENSION_RL", "wheel_rl", False),
        ("SUSPENSION_RR", "wheel_rr", False),
    ]:
        scb = ClusterBuilder(cname, pivots[cname], Vector(pivots_bl[cname]))
        build_double_wishbone_suspension(scb, mats, wheel_centers[wkey], is_front=is_front)
        scb.build(collection)

    # 4. Build solid chassis cavities (door jambs, frunk tub + struts, engine bay cradle + struts, wheel liners)
    chassis_cb = ClusterBuilder("CHASSIS_L2_INTERNALS", root_node, Vector((0.0, 0.0, 0.0)))
    build_chassis_door_jambs(chassis_cb, mats)
    build_frunk_tub_and_struts(chassis_cb, mats)
    build_engine_bay_cavity(chassis_cb, mats)
    build_wheel_well_liners(chassis_cb, mats, wheel_centers)
    chassis_cb.build(collection)

    # 5. Rigid-Cluster Material Batching inside every movable cluster (keeps draw calls lean for 60+ FPS Retina!)
    cluster_mesh_counts: dict[str, int] = {}
    for cname, empty in pivots.items():
        cluster_mesh_counts[cname] = merge_cluster_children_by_material(empty, cname, collection)
    print("Batched meshes per rigid cluster:", cluster_mesh_counts)

    bpy.context.view_layer.update()

    # Verify grounding (`minZ == 0.000m` in Blender == `minY == 0.000m` in Three.js)
    min_z = 1e9
    total_tris = 0
    for obj in bpy.data.objects:
        if obj.type != "MESH":
            continue
        mw = obj.matrix_world
        for corner in obj.bound_box:
            wz = (mw @ Vector(corner)).z
            if wz < min_z:
                min_z = wz
        for p in obj.data.polygons:
            total_tris += max(1, len(p.vertices) - 2)
    print(f"Total triangles: {total_tris:,} | Ground minY: {min_z:.4f} m")

    # 6. Export uncompressed FLOAT32 GLB (zero-WASM, 100% file:// compatible!)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    bpy.ops.export_scene.gltf(
        filepath=str(out_path),
        export_format="GLB",
        export_yup=True,
        export_apply=False,
        export_texcoords=True,
        export_normals=True,
        export_materials="EXPORT",
        export_draco_mesh_compression_enable=False,
    )

    # 7. Write Q2 IndustrialAssemblyManifest (`ferrari-articulated.joints.json`)
    rigid_clusters = [
        "DOOR_L",
        "DOOR_R",
        "HOOD",
        "ENGINE_DECK",
        "WING_ACTIVE",
        "ENGINE_V8",
        "SUSPENSION_FL",
        "SUSPENSION_FR",
        "SUSPENSION_RL",
        "SUSPENSION_RR",
        "wheel_fl",
        "wheel_fr",
        "wheel_rl",
        "wheel_rr",
        "steering_wheel",
    ]

    manifest = {
        "schema": "moyu-industrial-assembly/v1",
        "vehicleId": "ferrari-458-spider",
        "rigLevel": 2,
        "license": "MIT",
        "rigidClusters": rigid_clusters,
        "joints": [
            {
                "id": "doorL",
                "nodeName": "DOOR_L",
                "label": "Left Door",
                "kind": "hinge",
                "pivotLocal": bl_to_three(pivots_bl["DOOR_L"]),
                "axisLocal": [0, -1, 0],
                "minAngleRad": 0.0,
                "maxAngleRad": round(math.radians(62.0), 4),
                "explodeOffsetM": [-0.72, 0.08, 0.04],
                "hotspotLocal": bl_to_three((-0.965, -0.34, 0.76)),
                "stiffness": 34.0,
                "damping": 11.6,
                "closeOnDrive": True,
            },
            {
                "id": "doorR",
                "nodeName": "DOOR_R",
                "label": "Right Door",
                "kind": "hinge",
                "pivotLocal": bl_to_three(pivots_bl["DOOR_R"]),
                "axisLocal": [0, 1, 0],
                "minAngleRad": 0.0,
                "maxAngleRad": round(math.radians(62.0), 4),
                "explodeOffsetM": [0.72, 0.08, 0.04],
                "hotspotLocal": bl_to_three((0.955, -0.34, 0.76)),
                "stiffness": 34.0,
                "damping": 11.6,
                "closeOnDrive": True,
            },
            {
                "id": "hood",
                "nodeName": "HOOD",
                "label": "Front Frunk",
                "kind": "hinge",
                "pivotLocal": bl_to_three(pivots_bl["HOOD"]),
                "axisLocal": [1, 0, 0],
                "minAngleRad": 0.0,
                "maxAngleRad": round(math.radians(42.0), 4),
                "explodeOffsetM": [0.0, 0.44, -0.58],
                "hotspotLocal": bl_to_three((0.0, 1.88, 0.65)),
                "stiffness": 30.0,
                "damping": 11.0,
                "closeOnDrive": True,
            },
            {
                "id": "engineDeck",
                "nodeName": "ENGINE_DECK",
                "label": "V8 Engine Deck",
                "kind": "hinge",
                "pivotLocal": bl_to_three(pivots_bl["ENGINE_DECK"]),
                "axisLocal": [-1, 0, 0],
                "minAngleRad": 0.0,
                "maxAngleRad": round(math.radians(48.0), 4),
                "explodeOffsetM": [0.0, 0.72, 0.44],
                "hotspotLocal": bl_to_three((0.0, -1.72, 0.99)),
                "stiffness": 28.0,
                "damping": 10.6,
                "closeOnDrive": True,
            },
            {
                "id": "wingActive",
                "nodeName": "WING_ACTIVE",
                "label": "Active Rear Wing",
                "kind": "aero_flap",
                "pivotLocal": bl_to_three(pivots_bl["WING_ACTIVE"]),
                "axisLocal": [-1, 0, 0],
                "minAngleRad": 0.0,
                "maxAngleRad": round(math.radians(42.0), 4),
                "explodeOffsetM": [0.0, 0.46, 0.78],
                "hotspotLocal": bl_to_three((0.0, -2.14, 1.00)),
                "stiffness": 64.0,
                "damping": 16.0,
                "closeOnDrive": False,
            },
        ],
        "explodableClusters": [
            {
                "nodeName": "ENGINE_V8",
                "label": "Ferrari F136 4.5L V8",
                "explodeOffsetM": [0.0, 0.36, 0.14],
            },
            {
                "nodeName": "SUSPENSION_FL",
                "label": "FL Double-Wishbone Coilover",
                "explodeOffsetM": [-0.14, -0.08, 0.0],
            },
            {
                "nodeName": "SUSPENSION_FR",
                "label": "FR Double-Wishbone Coilover",
                "explodeOffsetM": [0.14, -0.08, 0.0],
            },
            {
                "nodeName": "SUSPENSION_RL",
                "label": "RL Double-Wishbone Coilover",
                "explodeOffsetM": [-0.14, -0.08, 0.0],
            },
            {
                "nodeName": "SUSPENSION_RR",
                "label": "RR Double-Wishbone Coilover",
                "explodeOffsetM": [0.14, -0.08, 0.0],
            },
        ],
    }

    joints_path.write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    glb_mb = out_path.stat().st_size / (1024 * 1024)
    print(f"Wrote {out_path} ({glb_mb:.2f} MB) and {joints_path} ({len(rigid_clusters)} rigid clusters)")


if __name__ == "__main__":
    main()
