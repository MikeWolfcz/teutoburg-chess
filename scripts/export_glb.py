"""
Teutoburg Chess — Export optimalizovaných 3D modelů (.glb) pro Three.js.

Exportuje:
  - public/assets/models/board.glb
  - public/assets/models/pieces/{faction}_{piece}.glb (18 unikátních tvarů)
  - public/assets/models/models_manifest.json
"""

from __future__ import annotations

import json
import math
import os
from pathlib import Path

import bmesh
import bpy
from mathutils import Matrix

ROOT_DIR = Path(__file__).resolve().parent.parent
MODELS_DIR = ROOT_DIR / "public" / "assets" / "models"
MODELS_PIECES_DIR = MODELS_DIR / "pieces"
MODELS_MANIFEST_PATH = MODELS_DIR / "models_manifest.json"

# Všechny římské a germánské figurky směřují v Blenderu podél -Y (v glTF Y-up = +Z).
# Klasický kůň a král jsou mírně pootočené kvůli 2.5D kameře, pro 3D je srovnáme na -Y (+Z v glTF).
PIECE_EXTRA_ROT_Z_DEG: dict[tuple[str, str], float] = {
    ("classic", "n"): -75.0,
    ("classic", "k"): 10.0,
}


def _make_pbr_material(
    name: str,
    base_color: tuple[float, float, float, float],
    metallic: float = 0.0,
    roughness: float = 0.5,
    specular_ior_level: float = 0.5,
    coat_weight: float = 0.0,
    coat_roughness: float = 0.16,
) -> bpy.types.Material:
    """Vytvoří čistý Principled BSDF materiál bez procedurálních uzlů pro spolehlivý glTF export."""
    mat = bpy.data.materials.new(name=name)
    if mat.node_tree is None:
        mat.use_nodes = True
    nt = mat.node_tree
    bsdf = nt.nodes.get("Principled BSDF")
    if bsdf is None:
        bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    bsdf.inputs["Base Color"].default_value = base_color
    bsdf.inputs["Metallic"].default_value = metallic
    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["Specular IOR Level"].default_value = specular_ior_level
    bsdf.inputs["Coat Weight"].default_value = coat_weight
    bsdf.inputs["Coat Roughness"].default_value = coat_roughness
    assert mat.name == name, f"Neočekávaný název materiálu: {mat.name} != {name}"
    return mat


def build_glb_board_materials() -> dict[str, bpy.types.Material]:
    return {
        "tile_light": _make_pbr_material(
            "board_tile_light",
            base_color=(0.57, 0.495, 0.365, 1.0),
            metallic=0.0,
            roughness=0.52,
            coat_weight=0.05,
        ),
        "tile_dark": _make_pbr_material(
            "board_tile_dark",
            base_color=(0.035, 0.039, 0.046, 1.0),
            metallic=0.0,
            roughness=0.42,
            coat_weight=0.10,
        ),
        "frame_wood": _make_pbr_material(
            "board_frame_wood",
            base_color=(0.044, 0.0245, 0.013, 1.0),
            metallic=0.0,
            roughness=0.44,
        ),
        "frame_stone": _make_pbr_material(
            "board_frame_stone",
            base_color=(0.08, 0.0735, 0.0675, 1.0),
            metallic=0.0,
            roughness=0.58,
        ),
        "frame_bronze": _make_pbr_material(
            "board_frame_bronze",
            base_color=(0.57, 0.40, 0.17, 1.0),
            metallic=0.90,
            roughness=0.28,
        ),
    }


def build_glb_piece_materials() -> tuple[dict[str, bpy.types.Material], list[bpy.types.Material]]:
    piece_body = _make_pbr_material(
        "piece_body",
        base_color=(0.76, 0.72, 0.65, 1.0),
        metallic=0.0,
        roughness=0.32,
        coat_weight=0.15,
    )
    piece_accent = _make_pbr_material(
        "piece_accent",
        base_color=(0.78, 0.58, 0.22, 1.0),
        metallic=0.88,
        roughness=0.26,
    )
    palette = {
        "body": piece_body,
        "trim": piece_body,
        "accent": piece_accent,
    }
    return palette, [piece_body, piece_accent]


def _select_only(objs: list[bpy.types.Object]) -> None:
    bpy.ops.object.select_all(action="DESELECT")
    for obj in objs:
        obj.select_set(True)
    if objs:
        bpy.context.view_layer.objects.active = objs[0]
    bpy.context.view_layer.update()


def _run_gltf_export(out_path: Path) -> None:
    bpy.ops.export_scene.gltf(
        filepath=str(out_path),
        export_format="GLB",
        use_selection=True,
        export_yup=True,
        export_apply=True,
        export_normals=True,
        export_texcoords=False,
        export_tangents=False,
        export_materials="EXPORT",
        export_cameras=False,
        export_lights=False,
        export_animations=False,
        export_extras=False,
        export_draco_mesh_compression_enable=False,
        export_meshopt_compression_enable=False,
    )


def _iter_exportable_meshes(src_col: bpy.types.Collection) -> list[bpy.types.Object]:
    return [
        obj
        for obj in src_col.objects
        if obj.type == "MESH" and not obj.hide_render and not obj.is_shadow_catcher
    ]


def export_board_glb(ga, src_col: bpy.types.Collection, export_col: bpy.types.Collection) -> dict:
    """Vyexportuje optimalizovanou 3D desku (board.glb) s hrací plochou v Y=0 (glTF)."""
    board_mats = build_glb_board_materials()
    ga.build_board(src_col, board_mats)
    bpy.context.view_layer.update()
    deps = bpy.context.evaluated_depsgraph_get()

    mat_to_obj_spec = [
        ("board_tile_light", "BoardTilesLight", board_mats["tile_light"]),
        ("board_tile_dark", "BoardTilesDark", board_mats["tile_dark"]),
        ("board_frame_wood", "BoardFrameWood", board_mats["frame_wood"]),
        ("board_frame_stone", "BoardFrameStone", board_mats["frame_stone"]),
        ("board_frame_bronze", "BoardFrameBronze", board_mats["frame_bronze"]),
    ]
    bms_by_mat: dict[str, bmesh.types.BMesh] = {mat_name: bmesh.new() for mat_name, _, _ in mat_to_obj_spec}

    for obj in _iter_exportable_meshes(src_col):
        eval_obj = obj.evaluated_get(deps)
        baked = bpy.data.meshes.new_from_object(eval_obj, preserve_all_data_layers=True, depsgraph=deps)
        baked.transform(eval_obj.matrix_world)
        mat_name = baked.materials[0].name if baked.materials else "board_frame_wood"
        for p in baked.polygons:
            p.material_index = 0
        bms_by_mat[mat_name].from_mesh(baked)
        bpy.data.meshes.remove(baked)

    ga.remove_collection_objects(src_col)

    export_objs: list[bpy.types.Object] = []
    min_x = min_y = min_z = float("inf")
    max_x = max_y = max_z = float("-inf")
    total_tris = 0
    exported_materials: list[str] = []

    for mat_name, obj_name, mat in mat_to_obj_spec:
        bm = bms_by_mat[mat_name]
        if len(bm.verts) == 0:
            bm.free()
            continue
        mesh = bpy.data.meshes.new(obj_name)
        bm.to_mesh(mesh)
        bm.free()
        mesh.materials.append(mat)
        mesh.calc_loop_triangles()
        total_tris += len(mesh.loop_triangles)
        exported_materials.append(mat_name)

        for v in mesh.vertices:
            min_x = min(min_x, v.co.x)
            max_x = max(max_x, v.co.x)
            min_y = min(min_y, v.co.y)
            max_y = max(max_y, v.co.y)
            min_z = min(min_z, v.co.z)
            max_z = max(max_z, v.co.z)

        out_obj = bpy.data.objects.new(obj_name, mesh)
        out_obj.location = (0.0, 0.0, 0.0)
        out_obj.rotation_euler = (0.0, 0.0, 0.0)
        out_obj.scale = (1.0, 1.0, 1.0)
        export_col.objects.link(out_obj)
        export_objs.append(out_obj)

    out_path = MODELS_DIR / "board.glb"
    _select_only(export_objs)
    _run_gltf_export(out_path)
    ga.remove_collection_objects(export_col)

    return {
        "file": "assets/models/board.glb",
        "width": round(max_x - min_x, 4),
        "depth": round(max_y - min_y, 4),
        "height": round(max_z - min_z, 4),
        "minY": round(min_z, 4),
        "maxY": round(max_z, 4),
        "triangles": total_tris,
        "fileSizeBytes": out_path.stat().st_size,
        "materials": exported_materials,
    }


def export_piece_glb(
    ga,
    faction: str,
    piece_type: str,
    piece_pal: dict[str, bpy.types.Material],
    ordered_slots: list[bpy.types.Material],
    src_col: bpy.types.Collection,
    export_col: bpy.types.Collection,
) -> dict:
    """Vyexportuje normalizovaný model jedné figurky se středem spodku podstavce v (0, 0, 0)."""
    builder_fn, tier_height = ga.PIECE_BUILDERS[(faction, piece_type)]
    base_z = ga.build_plinth(faction, tier_height, src_col, piece_pal)
    builder_fn(src_col, piece_pal, base_z)

    bpy.context.view_layer.update()
    deps = bpy.context.evaluated_depsgraph_get()

    rot_z_rad = math.radians(PIECE_EXTRA_ROT_Z_DEG.get((faction, piece_type), 0.0))
    prefix_mat = Matrix.Rotation(rot_z_rad, 4, "Z")
    mat_to_idx = {mat: idx for idx, mat in enumerate(ordered_slots)}

    merged_bm = bmesh.new()
    for obj in _iter_exportable_meshes(src_col):
        eval_obj = obj.evaluated_get(deps)
        baked = bpy.data.meshes.new_from_object(eval_obj, preserve_all_data_layers=True, depsgraph=deps)
        baked.transform(prefix_mat @ eval_obj.matrix_world)
        remap = {i: mat_to_idx[m] for i, m in enumerate(baked.materials) if m in mat_to_idx}
        for p in baked.polygons:
            p.material_index = remap.get(p.material_index, 0)
        merged_bm.from_mesh(baked)
        bpy.data.meshes.remove(baked)

    ga.remove_collection_objects(src_col)

    min_z = min(v.co.z for v in merged_bm.verts)
    if abs(min_z) > 1e-7:
        for v in merged_bm.verts:
            v.co.z -= min_z

    key = f"{faction}_{piece_type}"
    out_mesh = bpy.data.meshes.new(key)
    merged_bm.to_mesh(out_mesh)
    merged_bm.free()

    used_indices = sorted({p.material_index for p in out_mesh.polygons})
    compact_remap = {old_idx: new_idx for new_idx, old_idx in enumerate(used_indices)}
    for p in out_mesh.polygons:
        p.material_index = compact_remap[p.material_index]
    for old_idx in used_indices:
        out_mesh.materials.append(ordered_slots[old_idx])

    assert len(out_mesh.materials) <= 2, f"{key} má více než 2 materiály"
    assert all(m.name in {"piece_body", "piece_accent"} for m in out_mesh.materials)

    min_z_v = min(v.co.z for v in out_mesh.vertices)
    max_z_v = max(v.co.z for v in out_mesh.vertices)
    plinth_r = 0.0
    bounding_r = 0.0
    for v in out_mesh.vertices:
        r = math.hypot(v.co.x, v.co.y)
        bounding_r = max(bounding_r, r)
        if v.co.z <= 0.06:
            plinth_r = max(plinth_r, r)

    out_mesh.calc_loop_triangles()
    triangles = len(out_mesh.loop_triangles)
    materials = [m.name for m in out_mesh.materials]

    out_obj = bpy.data.objects.new(key, out_mesh)
    out_obj.location = (0.0, 0.0, 0.0)
    out_obj.rotation_euler = (0.0, 0.0, 0.0)
    out_obj.scale = (1.0, 1.0, 1.0)
    export_col.objects.link(out_obj)

    out_path = MODELS_PIECES_DIR / f"{key}.glb"
    _select_only([out_obj])
    _run_gltf_export(out_path)
    ga.remove_collection_objects(export_col)

    return {
        "faction": faction,
        "type": piece_type,
        "file": f"assets/models/pieces/{key}.glb",
        "height": round(max_z_v - min_z_v, 4),
        "radius": round(plinth_r, 4),
        "boundingRadius": round(bounding_r, 4),
        "triangles": triangles,
        "fileSizeBytes": out_path.stat().st_size,
        "materials": materials,
    }


def export_all_glb(
    ga,
    only_factions: set[str] | None = None,
    boards_only: bool = False,
) -> None:
    """Hlavní vstupní bod pro export 3D GLB desky, 18 unikátních figurek a models_manifest.json."""
    os.makedirs(MODELS_DIR, exist_ok=True)
    os.makedirs(MODELS_PIECES_DIR, exist_ok=True)
    ga.clear_scene()

    src_col = ga.get_or_create_collection("GlbSource")
    export_col = ga.get_or_create_collection("GlbExport")

    board_info = export_board_glb(ga, src_col, export_col)

    pieces_info: dict[str, dict] = {}
    if not boards_only:
        piece_pal, ordered_slots = build_glb_piece_materials()
        for faction in ga.FACTIONS:
            if only_factions is not None and faction not in only_factions:
                continue
            for piece_type in ga.PIECE_TYPES:
                key = f"{faction}_{piece_type}"
                pieces_info[key] = export_piece_glb(
                    ga,
                    faction,
                    piece_type,
                    piece_pal,
                    ordered_slots,
                    src_col,
                    export_col,
                )

    manifest = {
        "version": 1,
        "units": "meters",
        "coordinateSystem": "glTF_Y_UP",
        "tileSize": 1.0,
        "boardSurfaceY": 0.0,
        "boardBounds": {
            "playingField": {"minX": -4.0, "maxX": 4.0, "minZ": -4.0, "maxZ": 4.0},
            "a1Center": {"x": -3.5, "y": 0.0, "z": 3.5},
            "h8Center": {"x": 3.5, "y": 0.0, "z": -3.5},
            "a1IsDark": True,
        },
        "frontAxis": "+Z",
        "facingYawRad": {
            "white": round(math.pi, 6),
            "black": 0.0,
        },
        "pieceMaterialSlots": ["piece_body", "piece_accent"],
        "board": board_info,
        "pieces": pieces_info,
    }
    MODELS_MANIFEST_PATH.write_text(json.dumps(manifest, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")

    total_bytes = board_info["fileSizeBytes"] + sum(p["fileSizeBytes"] for p in pieces_info.values())
    total_mb = total_bytes / (1024 * 1024)
    print(
        f"GLB export hotov: board.glb ({board_info['fileSizeBytes']} B), "
        f"{len(pieces_info)} figurek, celkem {total_mb:.2f} MB -> {MODELS_MANIFEST_PATH}"
    )
