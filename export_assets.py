"""
Read-only headless Blender asset exporter for The Walnut Court / Kinetic Chess.
Reads EXPORT_ASSETS from royal_chess_final_v002.blend without saving or modifying
any original .blend files or source /textures/*.png files.
"""

import json
import math
import os
import sys

import bpy
from mathutils import Vector


PROJECT_DIR = "/Users/md_ayan/Programming/Projects/Chess"
OUT_DIR = os.path.join(PROJECT_DIR, "game", "public", "assets")
MANIFEST_PATH = os.path.join(OUT_DIR, "assets-manifest.json")

MAX_TEX_DIM = 2048

PIECE_MAP = [
    ("light_king", "WEB_W_KING", "light", "king", 2.2, 1500),
    ("light_queen", "WEB_W_QUEEN", "light", "queen", 2.4, 900),
    ("light_rook", "WEB_W_ROOK_A", "light", "rook", 2.8, 500),
    ("light_bishop", "WEB_W_BISHOP_C", "light", "bishop", 1.7, 300),
    ("light_knight", "WEB_W_KNIGHT_B", "light", "knight", 1.9, 300),
    ("light_pawn", "WEB_W_PAWN_A", "light", "pawn", 1.0, 100),
    ("dark_king", "WEB_B_KING", "dark", "king", 2.2, 1500),
    ("dark_queen", "WEB_B_QUEEN", "dark", "queen", 2.4, 900),
    ("dark_rook", "WEB_B_ROOK_A", "dark", "rook", 2.8, 500),
    ("dark_bishop", "WEB_B_BISHOP_C", "dark", "bishop", 1.7, 300),
    ("dark_knight", "WEB_B_KNIGHT_B", "dark", "knight", 1.9, 300),
    ("dark_pawn", "WEB_B_PAWN_A", "dark", "pawn", 1.0, 100),
]


def ensure_out_dir():
    os.makedirs(OUT_DIR, exist_ok=True)


def cap_large_images_in_memory():
    """
    Create scaled in-memory copies for any textures larger than MAX_TEX_DIM
    (such as 4096px board textures) so disk files under /textures stay untouched.
    """
    resized_map = {}
    for img in list(bpy.data.images):
        w, h = int(img.size[0]), int(img.size[1])
        if w > MAX_TEX_DIM or h > MAX_TEX_DIM:
            scale = min(MAX_TEX_DIM / w, MAX_TEX_DIM / h)
            nw = max(64, int(round(w * scale)))
            nh = max(64, int(round(h * scale)))
            copy_img = img.copy()
            copy_img.name = f"{img.name}_web_{nw}"
            copy_img.scale(nw, nh)
            copy_img.pack()
            resized_map[img] = copy_img
            print(f"[export] In-memory resized {img.name}: {w}x{h} -> {nw}x{nh}")

    if not resized_map:
        return

    for mat in bpy.data.materials:
        if not mat.name.startswith("MAT_WEB_") or not mat.node_tree:
            continue
        for node in mat.node_tree.nodes:
            if node.type == "TEX_IMAGE" and node.image in resized_map:
                node.image = resized_map[node.image]


def measure_world_bounds(mesh_objects):
    mins = Vector((1e9, 1e9, 1e9))
    maxs = Vector((-1e9, -1e9, -1e9))
    total_tris = 0
    total_verts = 0
    for obj in mesh_objects:
        mesh = obj.data
        total_verts += len(mesh.vertices)
        for p in mesh.polygons:
            total_tris += max(1, len(p.vertices) - 2)
        mw = obj.matrix_world
        for v in mesh.vertices:
            wv = mw @ v.co
            mins.x = min(mins.x, wv.x)
            mins.y = min(mins.y, wv.y)
            mins.z = min(mins.z, wv.z)
            maxs.x = max(maxs.x, wv.x)
            maxs.y = max(maxs.y, wv.y)
            maxs.z = max(maxs.z, wv.z)
    return mins, maxs, total_tris, total_verts


def select_only(objs):
    bpy.ops.object.select_all(action="DESELECT")
    for o in objs:
        o.select_set(True)
    if objs:
        bpy.context.view_layer.objects.active = objs[0]


def export_glb(filepath, objs):
    select_only(objs)
    bpy.ops.export_scene.gltf(
        filepath=filepath,
        export_format="GLB",
        use_selection=True,
        export_yup=True,
        export_apply=True,
        export_materials="EXPORT",
        export_image_format="WEBP",
        export_image_quality=90,
        export_texcoords=True,
        export_normals=True,
        export_tangents=False,
        export_animations=False,
        export_lights=False,
        export_cameras=False,
        export_extras=False,
    )


def export_board(export_col):
    board_root = bpy.data.objects.get("WEB_BOARD_ROOT")
    if board_root is None:
        raise RuntimeError("Missing WEB_BOARD_ROOT in EXPORT_ASSETS")

    board_meshes = [
        o for o in export_col.all_objects
        if o.type == "MESH" and (
            o.name.startswith("WEB_BRD_")
            or o.name.startswith("WEB_SQ_")
            or o.name.startswith("WEB_LBL_")
        )
    ]
    if len(board_meshes) != 123:
        raise RuntimeError(f"Expected 123 board meshes, found {len(board_meshes)}")

    mins, maxs, total_tris, total_verts = measure_world_bounds(board_meshes)
    sq_meshes = [o for o in board_meshes if o.name.startswith("WEB_SQ_")]
    sq_mins, sq_maxs, _, _ = measure_world_bounds(sq_meshes)

    board_path = os.path.join(OUT_DIR, "board.glb")
    export_glb(board_path, [board_root] + board_meshes)

    # Note: In Blender Z-up -> glTF Y-up: X->X, Z->Y, -Y->Z
    return {
        "file": "board.glb",
        "sizeBytes": os.path.getsize(board_path),
        "width": round(float(maxs.x - mins.x), 6),
        "depth": round(float(maxs.y - mins.y), 6),
        "height": round(float(maxs.z - mins.z), 6),
        "minY": round(float(mins.z), 6),
        "maxY": round(float(maxs.z), 6),
        "playingField": {
            "width": round(float(sq_maxs.x - sq_mins.x), 6),
            "depth": round(float(sq_maxs.y - sq_mins.y), 6),
            "surfaceY": round(float(sq_maxs.z), 6),
            "squareSize": 0.06,
            "fileCentersX": [-0.21, -0.15, -0.09, -0.03, 0.03, 0.09, 0.15, 0.21],
            "rankCentersZ": [0.21, 0.15, 0.09, 0.03, -0.03, -0.09, -0.15, -0.21],
        },
        "meshCount": len(board_meshes),
        "triCount": total_tris,
        "vertexCount": total_verts,
    }


def export_pieces(export_col):
    pieces_manifest = {}
    temp_col = bpy.data.collections.new("_TEMP_EXPORT_WORK")
    bpy.context.scene.collection.children.link(temp_col)

    try:
        for key, src_name, side, ptype, mass, points in PIECE_MAP:
            src_obj = bpy.data.objects.get(src_name)
            if src_obj is None:
                raise RuntimeError(f"Missing source piece object: {src_name}")

            dup = src_obj.copy()
            dup.data = src_obj.data.copy()
            dup.name = key
            dup.data.name = f"ME_{key}"
            dup.parent = None
            dup.location = (0.0, 0.0, 0.0)
            dup.rotation_euler = (0.0, 0.0, 0.0)
            dup.scale = (1.0, 1.0, 1.0)
            dup.hide_viewport = False
            dup.hide_render = False
            temp_col.objects.link(dup)
            bpy.context.view_layer.update()

            mins, maxs, tris, verts = measure_world_bounds([dup])
            if abs(mins.z) > 1e-6:
                shift_z = -mins.z
                for v in dup.data.vertices:
                    v.co.z += shift_z
                dup.data.update()
                bpy.context.view_layer.update()
                mins, maxs, tris, verts = measure_world_bounds([dup])

            # Measure base footprint radius strictly near Z <= 0.004m
            base_r = 0.0
            for v in dup.data.vertices:
                if v.co.z <= 0.004:
                    r = math.hypot(v.co.x, v.co.y)
                    if r > base_r:
                        base_r = r

            # Overall XY envelope radius
            max_xy_r = 0.0
            for v in dup.data.vertices:
                r = math.hypot(v.co.x, v.co.y)
                if r > max_xy_r:
                    max_xy_r = r

            out_path = os.path.join(OUT_DIR, f"{key}.glb")
            export_glb(out_path, [dup])

            pieces_manifest[key] = {
                "file": f"{key}.glb",
                "side": side,
                "type": ptype,
                "sizeBytes": os.path.getsize(out_path),
                "width": round(float(maxs.x - mins.x), 6),
                "depth": round(float(maxs.y - mins.y), 6),
                "height": round(float(maxs.z - mins.z), 6),
                "minX": round(float(mins.x), 6),
                "maxX": round(float(maxs.x), 6),
                "minY": round(float(mins.z), 6),
                "maxY": round(float(maxs.z), 6),
                # Note Blender +Y maps to Three.js -Z
                "minZ": round(float(-maxs.y), 6),
                "maxZ": round(float(-mins.y), 6),
                "baseRadius": round(float(base_r), 6),
                "maxRadius": round(float(max_xy_r), 6),
                "triCount": tris,
                "vertexCount": verts,
                "mass": mass,
                "points": points,
            }

            mesh_data = dup.data
            bpy.data.objects.remove(dup, do_unlink=True)
            bpy.data.meshes.remove(mesh_data)
    finally:
        bpy.data.collections.remove(temp_col)

    return pieces_manifest


def verify_glbs_roundtrip(manifest):
    print("[verify] Running clean Blender factory re-import check on all 13 GLBs...")
    all_files = [("board", manifest["board"]["file"], manifest["board"])] + [
        (k, v["file"], v) for k, v in manifest["pieces"].items()
    ]

    for key, filename, expected in all_files:
        glb_path = os.path.join(OUT_DIR, filename)
        if not os.path.isfile(glb_path) or os.path.getsize(glb_path) < 1024:
            raise RuntimeError(f"Missing or empty GLB: {glb_path}")

        bpy.ops.wm.read_factory_settings(use_empty=True)
        bpy.ops.import_scene.gltf(filepath=glb_path)
        bpy.context.view_layer.update()

        meshes = [o for o in bpy.data.objects if o.type == "MESH"]
        if not meshes:
            raise RuntimeError(f"No meshes imported from {filename}")

        # After import_scene.gltf, Blender converts glTF Y-up back into Blender Z-up
        mins, maxs, _, _ = measure_world_bounds(meshes)
        w = round(float(maxs.x - mins.x), 4)
        h = round(float(maxs.z - mins.z), 4)

        if key == "board":
            if abs(w - expected["width"]) > 0.002:
                raise RuntimeError(f"board width mismatch: got {w}, expected {expected['width']}")
            print(f"  [OK] {filename}: {len(meshes)} meshes, {expected['sizeBytes']//1024} KB, dims={w}x{h}")
        else:
            if abs(mins.z) > 1e-4:
                raise RuntimeError(f"{filename} bottom not at 0: minZ={mins.z}")
            if abs(h - expected["height"]) > 0.001:
                raise RuntimeError(f"{filename} height mismatch: got {h}, expected {expected['height']}")
            print(f"  [OK] {filename}: minY={round(mins.z, 6)}, height={h}, {expected['sizeBytes']//1024} KB")


def main():
    ensure_out_dir()
    export_col = bpy.data.collections.get("EXPORT_ASSETS")
    if export_col is None:
        raise RuntimeError("EXPORT_ASSETS collection not found")

    export_col.hide_viewport = False
    for obj in export_col.all_objects:
        obj.hide_viewport = False
        obj.hide_render = False
    bpy.context.view_layer.update()

    cap_large_images_in_memory()

    board_info = export_board(export_col)
    pieces_info = export_pieces(export_col)

    manifest = {
        "name": "The Walnut Court - Royal Chess Physics Assets",
        "units": "meters",
        "yUp": True,
        "sourceBlend": "royal_chess_final_v002.blend",
        "board": board_info,
        "pieces": pieces_info,
    }

    with open(MANIFEST_PATH, "w", encoding="utf-8") as f:
        json.dump(manifest, f, indent=2)
    print(f"[export] Wrote manifest: {MANIFEST_PATH}")

    verify_glbs_roundtrip(manifest)
    print("[export] All 13 GLBs exported and round-trip verified cleanly!")


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        print(f"EXPORT ERROR: {exc}", file=sys.stderr)
        sys.exit(1)
